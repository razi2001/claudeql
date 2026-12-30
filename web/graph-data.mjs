// The graph as data: what the server knows, as nodes with a parent and links between them. The tree at the left, the drawing in the
// middle and the note at the right are all made from this, so they cannot disagree. Plain functions, no document: tested in
// test/graph-data.test.mjs. web/store.mjs fetches the data, web/graph.mjs draws the nodes.
import { plural, withDays } from './compare.mjs';
import { dayPlus, periodRange, today, viewPeriod, weekOf } from './period.mjs';
import { KINDS, figureOf, labelOf, hrefOf, amount, noPrice, nowWords, weekWorld } from './world.mjs';
import { movesAt, story, moveWords } from './story.mjs';
import { graphHere } from './local.mjs';
import { contextNode, tokens } from './context-graph.mjs';
import { YOU, ones } from './names.mjs';

const enc = encodeURIComponent;
/** The kinds a project holds as groups, in the order they are drawn and listed. */
export const GROUPS = ['model', 'skill', 'server', 'routine'];
/** The lenses that are figures. 'people' lights links, over the cost. */
const FIGURES = ['cost', 'failures', 'answers'];
const worth = (f) => f && (f.now > 0 || f.before > 0 || noPrice(f));
/** Whether a thing was used in the period: it cost something, or ran at a cost nobody knows. A project also counts when its agents only worked. What one would cut was used too. */
export const usedNow = (n) => {
  const f = n.f?.cost;
  return (
    !f ||
    n.cut ||
    f.now > 0 ||
    Boolean(f.ran) ||
    (n.kind === 'project' &&
      ((n.f.failures?.now ?? 0) > 0 ||
        (n.f.answers?.now ?? 0) > 0 ||
        Object.values(n.more ?? {}).some((x) => x?.now > 0)))
  );
};

/** Every figure of a thing, in project p (its index) or over all of them (null): { cost, failures, answers }, those that are counted for it. */
function figures(thing, p) {
  const f = {};
  for (const lens of FIGURES) {
    if (lens === 'failures' && !['project', 'skill', 'routine'].includes(thing.kind)) continue;
    if (lens === 'answers' && !['project', 'skill', 'server'].includes(thing.kind)) continue;
    f[lens] = figureOf(thing, lens, p);
  }
  return f;
}
/** The node of a thing of a graph with its figures over all projects, for when one looks at it there: its dot is only its biggest place. */
export const wholeOf = (node, thing, g) => {
  const f = figures(thing, null);
  return { ...node, ...f.cost, f, move: g?.moveOf?.(thing, f, null) ?? null };
};
/** How many days a period has figures of, from the first day the app knows on; today counts by its hours. Never less than one: a morning is no measure. */
export function spanOf(period, { first = null, now = new Date() } = {}) {
  const { from, to } = periodRange(period);
  const start = first && first > from ? first : from;
  const days = Math.round((Date.parse(to) - Date.parse(start)) / 86400000) + 1;
  return Math.max(1, days - (to === today() ? 1 - (now.getHours() + now.getMinutes() / 60) / 24 : 0));
}
/** So many of the last whole weeks say what is usual. */
const USUAL = 4;
/** So many places of one hub are kept for what this period does not have, the largest first. */
const IDLE = 8;
/** Beside so many projects, or under this part of what all of them cost, a project stands with the other small ones: a crowd of dots says nothing. */
const [BIG, SMALL] = [8, 0.02];
/** The place of the small projects. No project has this id: in a name the colon is written %3A. */
export const OTHERS = 'usage/:others';
/** From which one on the projects of a list, the dearest first, are small. One alone stands for itself. */
const smallFrom = (list) => {
  const least = SMALL * list.reduce((a, x) => a + x.f.cost.now, 0);
  const i = list.findIndex((x, n) => n >= BIG || x.f.cost.now < least);
  return i > 0 && list.length - i > 1 ? i : list.length;
};
const weekly = new WeakMap();
/**
 * What the weeks say of every place of the usage and of every person, by its id: { usual, most }, dollars (or calls) a day: in the last whole weeks, and
 * in its largest one; and late, all of those weeks and of the running one. The graph sizes every period with these, so a dot is as large as what it costs
 * a day, whatever the period, and with `late` it knows who is dearest.
 */
function ratesOf(weeks, first) {
  if (!weeks?.weeks?.length) return null;
  if (weekly.has(weeks)) return weekly.get(weeks);
  const days = weeks.weeks.map((w) => spanOf(w, { first }));
  const whole = weeks.running ? weeks.weeks.length - 1 : weeks.weeks.length;
  const [a, b] = whole ? [Math.max(0, whole - USUAL), whole] : [0, weeks.weeks.length];
  const rate = (w) => {
    let [usual, most, late] = [0, 0, 0];
    for (let i = 0; i < w.length; i += 1) {
      const v = (w[i] ?? 0) / days[i];
      if (i >= a && i < b) usual += v / (b - a);
      if (i >= a) late += w[i] ?? 0;
      if (v > most) most = v;
    }
    return { usual, most, late };
  };
  const by = new Map();
  for (const t of weeks.things) {
    if (t.kind === 'project') by.set(idOf.project(t.name), rate(t.w));
    else if (t.kind === 'person') by.set(idOf.person(t.uid), rate(t.w));
    else if (GROUPS.includes(t.kind))
      for (const [p, w] of Object.entries(t.in ?? {}))
        by.set(idOf.thing(weeks.projects[p], t.kind, t.name), { ...rate(w), of: t, p: Number(p) });
  }
  weekly.set(weeks, by);
  return by;
}
/** The places that other weeks have and this period does not: Map of the id of a hub to its nodes. Their room stays free (web/graph-layout.mjs), so a week moves nobody. */
function idleOf(rates, byId, twins) {
  const out = new Map();
  if (!rates || !byId.has('usage')) return out;
  const put = (id, n) => {
    const parent = parentOf(id);
    if (!out.has(parent)) out.set(parent, []);
    const unit = n.kind === 'server' ? 'calls' : 'usd';
    out
      .get(parent)
      .push({ ...n, id, parent, idle: true, kids: [], now: 0, before: 0, unit, most: rates.get(id)?.most ?? 0 });
  };
  for (const [id, r] of rates) {
    if (byId.has(id) || !(r.most > 0) || !id.startsWith('usage/')) continue;
    const name = decodeURIComponent(id.slice(id.lastIndexOf('/') + 1));
    if (!r.of) {
      put(id, { kind: 'project', name, label: labelOf('project', name) });
      continue;
    }
    const { kind } = r.of;
    const gid = parentOf(id);
    if (!byId.has(gid) && !out.get(parentOf(gid))?.some((g) => g.id === gid))
      put(gid, { kind: 'group', of: kind, name: KINDS[kind].title, label: KINDS[kind].title });
    put(id, { kind, name, label: labelOf(kind, name, twins) });
  }
  for (const [parent, list] of out)
    if (list[0].kind !== 'group') out.set(parent, list.sort((x, y) => y.most - x.most).slice(0, IDLE));
  return out;
}
/**
 * What came on top of a thing since the period before, when the app says so (movesAt() of web/story.mjs): moveOf(thing, its figures, the index of the
 * project one stands in, or null for the company) is { delta (dollars, under 0 when it shrank), first (nothing is known of it before) }, or null. Without the weeks nothing
 * is said: only they know the date of a change, and a cut that worked still reads as a rise in the sum of 30 days.
 */
function mover(world, weeks, days) {
  if (!world || !weeks) return () => null;
  const from = periodRange(days).beforeFrom;
  // Something is new when it did not cost anything for four weeks that the app knows, or never since somebody began.
  const since = [weeks.weeks[0], from].filter(Boolean).sort()[0];
  const sure =
    world.firstDay && (world.firstDay >= since || Date.parse(periodRange(days).from) - Date.parse(since) >= 28 * 864e5);
  const all = new Map(weeks.things.map((t) => [`${t.kind}:${t.name}`, t]));
  const places = new Map(); // one judge for the company, and one for each project
  const movesIn = (project) => {
    if (!places.has(project)) places.set(project, movesAt({ world, weeks, project, period: days }));
    return places.get(project);
  };
  /** Whether a week that was over before both periods has it: then it is back, not new. */
  const known = (thing, project) => {
    const t = all.get(`${thing.kind}:${thing.name}`);
    const list = project == null ? t?.w : t?.in?.[weeks.projects.indexOf(project)];
    return (list ?? []).some((v, i) => v > 0 && dayPlus(weeks.weeks[i], 6) < from);
  };
  return (thing, f, p) => {
    const project = p == null ? null : world.projects[p];
    const m = movesIn(project)(thing);
    return m && { ...m, first: Boolean(sure) && !(f.cost.before > 0) && !known(thing, project) };
  };
}

/**
 * The graph of a week the server has not answered for yet, from the weeks that are here: every dollar of it is known to the cent, and what cost little is
 * still missing (early). map: of the store. null: it has to wait.
 */
export function weekGraph(map, week) {
  const world = weekOf(week) && weekWorld(map?.world, map?.weeks, week);
  return world ? { ...graphOf({ ...map, world, days: week }), early: true } : null;
}

/** The id of a place: idOf.project('api') is 'usage/api'. The one spelling of ids. */
export const idOf = {
  project: (p) => `usage/${enc(p)}`,
  group: (p, kind) => `usage/${enc(p)}/${KINDS[kind].many}`,
  thing: (p, kind, name) => `usage/${enc(p)}/${KINDS[kind].many}/${enc(name)}`,
  campaign: (id) => `campaigns/${enc(id)}`,
  person: (id) => `team/p:${enc(id)}`,
  team: (id) => `team/t:${enc(id)}`,
  view: (id) => `views/${enc(id)}`,
};
/** 'usage/api/skills' is in 'usage/api'; a region is in 'all'; 'all' is in nothing. */
export const parentOf = (id) => (id === 'all' ? null : id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'all');

/** A campaign's short name: "team:ship-change skill" reads "ship-change". The whole name is in its title and in Edit. */
export const shortCampaign = (name) => {
  const m = /^[\w-]+:(\S.*?)( skill)?$/.exec(name);
  return m ? m[1] : name;
};

/**
 * world: indexWorld(/api/app/world); campaigns, boards: the lists of /api/app/campaigns and /api/app/boards; people: of /api/app/people;
 * teams: of /api/app/me. Any of them may be missing (null): its part of the graph is then empty and says so (`missing: true` on its
 * region). whole: the world of everybody, where `world` is what one person used: the team and the workspace are of it. weeks: of /api/app/weeks, or null: then no node says what came on top (move). only: where names are hidden the id of who looks: the team
 * says how many people it has, and only they have a dot, "You"; else null. who: the id of the one person `world` is of, or null: the dot of the usage says so.
 * Answers { nodes, byId (Map), links, days, who, span (days there are figures of), rates (ratesOf()), idle (idleOf()), moveOf }. Brothers stand in the order of
 * their size, the biggest first.
 */
export function graphOf({
  world = null,
  whole = null,
  campaigns = null,
  people = null,
  teams = null,
  boards = null,
  weeks = null,
  only = null,
  who = null,
  days = 30,
}) {
  const nodes = [];
  const byId = new Map();
  const links = [];
  const put = (n) => {
    const parent = n.parent ?? parentOf(n.id);
    const node = {
      ...n,
      parent,
      depth: parent == null ? 0 : byId.get(parent).depth + (parent === OTHERS ? 0 : 1), // drawn, a small project stands round the usage: drawn()
      kids: [],
      now: n.now ?? 0,
      before: n.before ?? 0,
      unit: n.unit ?? 'count',
    };
    nodes.push(node);
    byId.set(node.id, node);
    if (parent != null) byId.get(parent).kids.push(node.id);
    return node;
  };
  /** now: what a person cost in a project they work in. */
  const link = (a, b, kind, now = 0) => {
    if (byId.has(a) && byId.has(b)) links.push({ a, b, kind, now });
  };
  // The period is in every address, and it is written once: in a large company it took as long as all the rest.
  const [, period] = hrefOf({ at: 'home', all: false, show: 'cost', days }).split('?');
  const at = (patch) => {
    const href = hrefOf({ at: 'home', all: false, show: 'cost', ...patch });
    return { state: patch, href: `${href}${href.includes('?') ? '&' : '?'}${period}` };
  };
  const usd = (t) => ({ now: t?.now ?? 0, before: t?.before ?? 0, unit: 'usd' });

  put({
    id: 'all',
    kind: 'all',
    name: (whole ?? world)?.name || 'Workspace',
    label: (whole ?? world)?.name || 'Workspace',
    ...at({ at: 'home', all: true }),
    ...usd((whole ?? world)?.totals.cost),
  });

  // ---------- usage ----------
  const w = world;
  const whose =
    who &&
    (who === only
      ? YOU
      : ((people ?? []).find((x) => x.id === who) ?? (whole ?? w)?.byKind.person.find((x) => x.uid === who))?.name);
  const t = w?.totals;
  const moveOf = mover(w, weeks, days);
  const week = weekOf(days);
  const sum = w && weeks ? story({ kind: 'all' }, { world: w, weeks, week, days: week ? null : days }).delta : null;
  put({
    id: 'usage',
    kind: 'region',
    name: 'Usage',
    label: whose ? `${ones(whose)} usage` : 'Usage',
    ...at({ at: 'home' }),
    missing: !w,
    ...usd(t?.cost),
    f: {
      cost: { ...usd(t?.cost), ...(t?.unpriced?.length ? { priced: false } : {}) },
      ...(t ? { failures: { ...t.errors, unit: 'failed' }, answers: { ...t.answers, unit: 'answers' } } : {}),
    },
    move: sum ? { delta: sum, first: false } : null,
  });
  const bySize = (list) =>
    list.sort(
      (a, b) => b.f.cost.now - a.f.cost.now || b.f.cost.before - a.f.cost.before || a.name.localeCompare(b.name),
    );
  const projects = bySize(
    (w?.byKind.project ?? [])
      .map((x) => ({ thing: x, name: x.name, f: figures(x, null) }))
      .filter((x) => x.thing.rested || Object.values(x.f).some(worth)), // one stands on what rested (world.mjs withRested): its dot is there
  );
  const from = smallFrom(projects);
  for (const [i, { thing, f }] of projects.entries()) {
    if (i === from) {
      const f = {};
      for (const lens of FIGURES)
        f[lens] = projects
          .slice(from)
          .reduce((a, x) => ({ ...a, now: a.now + x.f[lens].now, before: a.before + x.f[lens].before }), {
            now: 0,
            before: 0,
            unit: projects[from].f[lens].unit,
          });
      put({
        id: OTHERS,
        kind: 'others',
        name: 'Other projects',
        label: 'Other projects',
        ...at({ at: 'others' }),
        ...f.cost,
        f,
      });
    }
    const p = w.index.get(thing.name);
    const pid = idOf.project(thing.name);
    put({
      id: pid,
      ...(i >= from ? { parent: OTHERS } : {}),
      kind: 'project',
      name: thing.name,
      label: labelOf('project', thing.name),
      ...at({ at: 'project', project: thing.name }),
      ...f.cost,
      f,
      more: thing.more,
      move: moveOf(thing, f, null),
    });
    for (const kind of GROUPS) {
      const items = bySize(
        w.byKind[kind]
          .map((x) => ({ thing: x, name: x.name, f: figures(x, p) }))
          .filter((x) => (x.thing.rested && x.thing.in[p]) || Object.values(x.f).some(worth)),
      );
      if (!items.length) continue;
      const sum = {};
      for (const lens of FIGURES)
        if (items[0].f[lens])
          sum[lens] = items.reduce(
            (a, x) => ({ now: a.now + x.f[lens].now, before: a.before + x.f[lens].before, unit: a.unit }),
            { now: 0, before: 0, unit: items[0].f[lens].unit },
          );
      if (!(sum.cost.now > 0) && items.some((x) => noPrice(x.f.cost))) sum.cost.priced = false;
      // One answer can count for several skills: the server counts it once.
      const once = w.answered?.[kind]?.in?.[p];
      if (sum.answers && w.answered?.[kind])
        sum.answers = { now: once?.[0] ?? 0, before: once?.[1] ?? 0, unit: 'answers' };
      // A skill can run inside another: where the sum of their dollars is more than the project cost, the group says how many they are.
      const counted =
        kind === 'skill' && (sum.cost.now > f.cost.now + 0.005 || sum.cost.before > f.cost.before + 0.005);
      const gid = idOf.group(thing.name, kind);
      put({
        id: gid,
        kind: 'group',
        of: kind,
        name: KINDS[kind].title,
        label: KINDS[kind].title,
        ...at({ at: 'kind', kind, project: thing.name }),
        ...sum.cost,
        f: sum,
        counted,
        live: items.filter(usedNow).length,
      });
      for (const x of items) {
        put({
          id: idOf.thing(thing.name, kind, x.name),
          kind,
          name: x.name,
          label: x.thing.label ?? labelOf(kind, x.name, w.twins),
          project: thing.name,
          ...at({ at: 'thing', kind, name: x.name, project: thing.name }),
          ...x.f.cost,
          f: x.f,
          alert: Boolean(x.thing.alert),
          move: moveOf(x.thing, x.f, p),
        });
      }
    }
  }
  /** Where a thing stands: its dot in every project it was used in, the biggest first. */
  const spots = new Map();
  for (const n of nodes)
    if (GROUPS.includes(n.kind)) {
      const k = `${n.kind}:${n.name}`;
      if (!spots.has(k)) spots.set(k, []);
      spots.get(k).push(n);
    }
  for (const list of spots.values()) {
    list.sort((a, b) => b.now - a.now || b.before - a.before);
    for (const n of list.slice(1)) link(list[0].id, n.id, 'same');
  }

  // ---------- campaigns ----------
  const camps = campaigns ?? [];
  const live = camps.filter((c) => c.active && c.status?.state !== 'draft'); // the figure of the Campaigns page: what the live ones heard
  put({
    id: 'campaigns',
    kind: 'region',
    name: 'Campaigns',
    label: 'Campaigns',
    ...at({ at: 'campaigns' }),
    missing: !campaigns,
    now: live.reduce((a, c) => a + (c.runs ?? 0), 0),
    before: live.reduce((a, c) => a + (c.trend?.before ?? 0), 0),
    unit: 'tasks',
    live: live.length,
  });
  for (const c of [...camps].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      (b.runs ?? 0) - (a.runs ?? 0) ||
      (b.collected ?? 0) - (a.collected ?? 0) ||
      a.name.localeCompare(b.name),
  )) {
    const id = idOf.campaign(c.id);
    put({
      id,
      kind: 'campaign',
      name: c.name,
      label: shortCampaign(c.name),
      key: c.id,
      ...at({ at: 'campaign', id: c.id }),
      now: c.runs ?? 0,
      before: c.trend?.before ?? 0,
      unit: 'tasks',
      off: !c.active,
      hollow: !c.active && !c.says?.done, // one that has its answer is as full as one that is live
      data: c,
    });
    const seen = new Set();
    for (const [field, kind] of [
      ['project', 'project'],
      ['skill', 'skill'],
      ['mcp', 'server'],
      ['routine', 'routine'],
      ['model', 'model'],
    ]) {
      for (const name of c.covers?.[field] ?? []) {
        const low = String(name).toLowerCase();
        // covers are written in lower case: "*" is any, which is no thing one can point at.
        const n =
          low === '*'
            ? null
            : kind === 'project'
              ? nodes.find((x) => x.kind === 'project' && x.name.toLowerCase() === low)
              : [...spots].find(([k]) => k.toLowerCase() === `${kind}:${low}`)?.[1][0];
        if (n && !seen.has(n.id)) {
          seen.add(n.id);
          link(id, n.id, 'covers');
        }
      }
    }
  }

  // ---------- team ----------
  const everybody = whole ?? w;
  const used = new Map((everybody?.byKind.person ?? []).map((x) => [x.uid, x]));
  const seen = (x) => !only || x.id === only;
  const all = new Map((people ?? []).filter(seen).map((x) => [x.id, x]));
  for (const x of used.values()) if (!all.has(x.uid)) all.set(x.uid, { id: x.uid, name: x.name, teams: [] });
  put({
    id: 'team',
    kind: 'region',
    name: 'Team',
    label: 'Team',
    ...at({ at: 'team' }),
    missing: !people && !used.size,
    ...usd(everybody?.totals.cost),
    people: Math.max(all.size, people?.length ?? 0),
  });
  const cost = (id) => usd(used.get(id));
  const inTeam = (tm) => [...all.values()].filter((x) => (x.teams ?? []).includes(tm.id));
  const groups = only ? [] : (teams ?? []);
  for (const tm of groups) {
    const members = inTeam(tm);
    put({
      id: idOf.team(tm.id),
      kind: 'team',
      name: tm.name,
      label: tm.name,
      key: tm.id,
      ...at({ at: 'group', id: tm.id }),
      unit: 'usd',
      now: members.reduce((a, x) => a + cost(x.id).now, 0),
      before: members.reduce((a, x) => a + cost(x.id).before, 0),
      people: members.length,
      hollow: !members.length,
    });
  }
  for (const x of [...all.values()].sort(
    (a, b) => cost(b.id).now - cost(a.id).now || cost(b.id).before - cost(a.id).before || a.name.localeCompare(b.name),
  )) {
    const id = idOf.person(x.id);
    // One dot a person: under the first of their teams, and joined to the others by a line. Who is in none stands under Team itself.
    const mine = groups.filter((tm) => (x.teams ?? []).includes(tm.id)).map((tm) => idOf.team(tm.id));
    put({
      id,
      parent: mine[0] ?? 'team',
      kind: 'person',
      name: x.name,
      label: only ? YOU : x.name,
      key: x.id,
      ...at({ at: 'thing', kind: 'person', name: x.id }),
      ...cost(x.id),
      data: x,
    });
    for (const tm of mine) link(tm, id, 'in');
    const rows = Object.entries(used.get(x.id)?.in ?? {}).filter(([, r]) => r[0] > 0 || r[1] > 0);
    for (const [p, r] of rows) link(id, idOf.project(everybody.projects[p]), 'works', r[0]);
  }

  // ---------- views ----------
  put({
    id: 'views',
    kind: 'region',
    name: 'Views',
    label: 'Views',
    ...at({ at: 'views' }),
    missing: !boards,
    now: boards?.length ?? 0,
    before: boards?.length ?? 0,
    unit: 'views',
  });
  for (const b of boards ?? [])
    put({
      id: idOf.view(b.id),
      kind: 'view',
      name: b.name,
      label: b.name,
      key: b.id,
      href: withDays(`#/board/${enc(b.id)}`, viewPeriod(b.days, days)),
      now: b.blocks ?? 0,
      before: b.blocks ?? 0,
      unit: 'cards',
      data: b,
    });
  const first = w?.firstDay ?? null;
  const rates = ratesOf(weeks, first);
  return graphHere({
    nodes,
    byId,
    links,
    days,
    who,
    span: spanOf(days, { first }),
    rates,
    idle: idleOf(rates, byId, w?.twins),
    moveOf,
  });
}

// ---------- what a dot says ----------

/**
 * What a node counts for a lens: { now, before, unit }, or null where it is not counted. Regions and places outside the usage have
 * one figure, whatever the lens.
 */
export function figure(n, lens = 'cost') {
  if (!n.f) return { now: n.now, before: n.before, unit: n.unit };
  return n.f[FIGURES.includes(lens) ? lens : 'cost'] ?? null;
}
/** What the size of a dot stands for: its square root is the radius. null: not counted. */
export const sizeOf = (n, lens = 'cost') => {
  const f = figure(n, lens);
  return f && (f.now || 0); // what is not known (NaN) has no size
};
/** What came on top of a node, as its dot shows it: only over the cost, and at today's price (at another one web/what-if.mjs says what is left). */
export const moveAt = (n, lens = 'cost') =>
  n.move && n.left == null && !['failures', 'answers'].includes(lens) ? n.move : null;
/** The words under a dot: { text, plus }. plus: what came on top since the period before ("+$924", "−$210", "new"), or ''. */
export function saysOf(n, lens = 'cost') {
  const say = (text, plus = '') => ({ text, plus });
  if (n.kind === 'all') return say('');
  if (n.missing) return say('Did not load');
  if (n.id === 'team' || n.kind === 'team') return say(n.people ? plural(n.people, 'person', 'people') : 'Nobody yet');
  if (n.id === 'campaigns') return say(n.live ? `${n.live} live` : ''); // none live: no false zero over campaigns that heard some
  if (n.kind === 'region' && !n.f) return say(amount(n.now, n.unit));
  if (n.kind === 'campaign' && n.data?.says?.text) return say(n.data.says.text);
  // Of a context the tokens, once they are known; what was never used is hollow, and its size says how much it is.
  if (n.kind === 'context' || n.kind === 'part')
    return say(n.now > 0 ? `${tokens(n.now)}${n.parent === 'all' ? ' tokens' : ''}` : ''); // on the opening map it stands among dollars
  if (n.ghost) return say(n.now > 0 ? tokens(n.now) : '');
  const f = figure(n, lens);
  if (!f) return say('not counted');
  if (n.counted && !['failures', 'answers'].includes(lens)) return say(plural(n.kids.length, 'skill'));
  if (n.kind === 'person' && !worth(f)) return say('');
  const m = moveAt(n, lens);
  return say(nowWords(f), !m ? '' : m.first ? 'new' : moveWords(m.delta));
}
/** The kids of a node in the order of a lens, the biggest first. */
export function kidsOf(g, id, lens = 'cost') {
  const list = (g.byId.get(id)?.kids ?? []).map((k) => g.byId.get(k));
  if (['all', 'team', 'views', 'campaigns'].includes(id) || ['project', 'team'].includes(g.byId.get(id)?.kind))
    return list;
  return list.sort((a, b) => (sizeOf(b, lens) ?? -1) - (sizeOf(a, lens) ?? -1));
}

// ---------- places and nodes ----------

/** The node a state stands on (world.mjs stateOf), or null when the state is a page or its thing is gone. A thing with no project stands on its biggest dot. */
export function nodeOf(s, g) {
  if (s.at === 'context') return contextNode(s, g);
  if (s.at === 'others') return g.byId.get(OTHERS) ?? g.byId.get('usage'); // this period has none
  const id =
    s.at === 'home'
      ? s.all
        ? 'all'
        : 'usage'
      : s.at === 'project'
        ? idOf.project(s.project)
        : s.at === 'kind'
          ? s.project
            ? idOf.group(s.project, s.kind)
            : 'usage'
          : s.at === 'campaign'
            ? idOf.campaign(s.id)
            : s.at === 'group'
              ? idOf.team(s.id)
              : s.at === 'thing'
                ? thingId(s, g)
                : s.at;
  const exact = g.byId.get(id);
  if (exact || !id || (!s.name && !s.project)) return exact ?? null;
  // The same name in other letters: an address one typed.
  const low = id.toLowerCase();
  return g.nodes.find((n) => n.id.toLowerCase() === low) ?? null;
}
function thingId(s, g) {
  if (s.kind === 'person') return idOf.person(s.name);
  if (s.kind === 'project') return idOf.project(s.name);
  if (s.project) return idOf.thing(s.project, s.kind, s.name);
  const there = s.from && idOf.thing(s.from, s.kind, s.name);
  if (g.byId.has(there)) return there; // over all projects one stays at the dot one came from
  let best = null;
  const low = String(s.name).toLowerCase();
  const same = g.nodes.some((n) => n.kind === s.kind && n.name === s.name)
    ? (n) => n.name === s.name
    : (n) => n.name.toLowerCase() === low;
  for (const n of g.nodes)
    if (n.kind === s.kind && same(n) && (!best || n.now > best.now || (n.now === best.now && n.before > best.before)))
      best = n;
  return best?.id ?? null;
}
/** The address of a node that keeps the lens and the period one looks through, and the price one asks about. */
export function hrefAt(n, { show = 'cost', days, price, cut, who } = {}) {
  if (!n.state) return withDays(n.href, days);
  const lens = show === 'people' && !['usage', 'project'].includes(n.id === 'usage' ? 'usage' : n.kind) ? 'cost' : show;
  return hrefOf({ all: false, ...n.state, show: lens, days, price, cut, who });
}
const drawings = new WeakMap();
/**
 * The graph as it is drawn: the small projects are one dot, and only the one that one is in (id: the node one stands on) stands beside it.
 * The same object for the same graph and place.
 */
export function drawn(g, id = null) {
  if (!g.byId.has(OTHERS)) return g;
  const mine = pathOf(g, id).find((n) => n.parent === OTHERS)?.id ?? null;
  const had = drawings.get(g) ?? drawings.set(g, new Map()).get(g);
  if (had.has(mine)) return had.get(mine);
  const others = g.byId.get(OTHERS);
  const gone = others.kids.filter((k) => k !== mine);
  const usage = g.byId.get('usage');
  const own = new Map([
    ['usage', { ...usage, kids: [...usage.kids, ...(mine ? [mine] : [])] }],
    [OTHERS, { ...others, kids: [] }],
    ...(mine ? [[mine, { ...g.byId.get(mine), parent: 'usage' }]] : []),
  ]);
  const nodes = g.nodes
    .filter((n) => !gone.some((k) => n.id === k || n.id.startsWith(`${k}/`)))
    .map((n) => own.get(n.id) ?? n);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // A small project of other weeks keeps no room either.
  const idle = new Map(g.idle);
  const most = Math.max(0, ...usage.kids.map((k) => g.rates?.get(k)?.most ?? 0));
  if (idle.has('usage'))
    idle.set(
      'usage',
      idle.get('usage').filter((n) => n.most >= SMALL * most),
    );
  const links = g.links.filter((l) => byId.has(l.a) && byId.has(l.b));
  // Who works in small projects works in the one dot of them, with what they cost there together.
  const small = new Map();
  const isGone = new Set(gone);
  for (const l of g.links) if (l.kind === 'works' && isGone.has(l.b)) small.set(l.a, (small.get(l.a) ?? 0) + l.now);
  for (const [a, now] of small) if (byId.has(a)) links.push({ a, b: OTHERS, kind: 'works', now });
  const out = { ...g, nodes, byId, links, idle, ...(g.base ? { base: drawn(g.base, id) } : {}) };
  had.set(mine, out);
  return out;
}
/** The nodes from the outermost to this one: the crumbs. */
export function pathOf(g, id) {
  const out = [];
  for (let n = g.byId.get(id); n; n = n.parent == null ? null : g.byId.get(n.parent)) out.unshift(n);
  return out;
}
/** The node a full page belongs to, so the tree can light it: nodeOfPage('c', ['c1']) is 'campaigns/c1'. null: none. person: the one whose sessions are listed. */
export function nodeOfPage(page, args = [], { person = null } = {}) {
  const id = args[0];
  return (
    {
      campaigns: 'campaigns',
      new: 'campaigns',
      c: id && idOf.campaign(id),
      edit: id && idOf.campaign(id),
      add: id && idOf.campaign(id),
      i: 'campaigns',
      team: id ? idOf.team(id) : 'team',
      person: id && idOf.person(id),
      views: 'views',
      vnew: 'views',
      board: id && idOf.view(id),
      sessions: person ? idOf.person(person) : 'usage',
      run: 'usage',
      routines: 'usage',
    }[page] ?? null
  );
}
/** The nodes a node is joined to across the tree: [{ node, kind }]. */
export const linksOf = (g, id) =>
  g.links
    .filter((l) => l.a === id || l.b === id)
    .map((l) => ({ node: g.byId.get(l.a === id ? l.b : l.a), kind: l.kind }));
