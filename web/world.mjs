// The usage as one state: an address and the data of /api/app/world give one view: the path, the number, the lens, the lists and what
// the Claude line talks about. They cannot disagree, because nothing is worked out twice. Plain functions, no document: tested in
// test/world.test.mjs. The addresses of the whole graph are read and written here too; web/graph-data.mjs turns the same data into
// nodes, web/graph-page.mjs holds the page.
import { fmt, fmtExact, shortSkill, modelName, displayName, plural } from './compare.mjs';
import { dayPlus, inPeriod, periodBefore, putPeriod } from './period.mjs';
import { cleanBlock, MAX_TITLE } from './boards.mjs';
import { showName } from './show.mjs';
import { quoted } from './claude.mjs';
import { askedOf, putAsked } from './what-if.mjs';

// ---------- the words of the world ----------

/** Each kind of thing: its place in an address (one, many), its titles, and what its value counts. */
export const KINDS = {
  project: { one: 'project', many: 'projects', title: 'Projects', word: 'project', unit: 'usd' },
  model: { one: 'model', many: 'models', title: 'Models', word: 'model', unit: 'usd' },
  skill: { one: 'skill', many: 'skills', title: 'Skills', word: 'skill', unit: 'usd' },
  server: { one: 'server', many: 'servers', title: 'MCP servers', word: 'MCP server', unit: 'calls' },
  routine: { one: 'routine', many: 'routines', title: 'Routines', word: 'routine', unit: 'usd' },
  person: { one: 'person', many: 'people', title: 'People', word: 'person', unit: 'usd' },
  theme: { one: 'theme', many: 'themes', title: 'What agents said', word: 'theme', unit: 'answers' },
};
const BY_ONE = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v.one, k]));
const BY_MANY = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v.many, k]));

/** What the drops can show, in the order of the control: [id, label]. Cost is the default and stays out of the address. */
export const SHOWS = [
  ['cost', 'Cost'],
  ['failures', 'Failures'],
  ['answers', 'Answers'],
  ['people', 'People'],
];
/**
 * What one chooses between over the graph: what it cost and what failed. A dot has no answers of its own (they are in Campaigns) and people are in Team:
 * these two are named only while an old address shows them.
 */
export const overGraph = (shows) => shows.filter((x) => x.on || ['cost', 'failures'].includes(x.id));
/** The vessels of a project, in order, for each thing to show. */
const VESSELS = {
  cost: ['model', 'skill', 'server', 'routine'],
  failures: ['skill', 'routine'],
  answers: ['theme', 'skill', 'server'],
  people: ['person'],
};
/** The kinds each figure is counted for. */
const COUNTED = {
  failures: ['project', 'skill', 'routine'],
  answers: ['project', 'skill', 'server', 'person', 'theme'],
};

/** Whether what the drops can show is counted for a kind. */
export const countsFor = (show, kind) => !COUNTED[show] || COUNTED[show].includes(kind);

/** The least a thing must have to be drawn: any real use, but not what is left of a subtraction. */
const SEEN = 1e-6;
/** What else a list can count for a kind, after its value: [id, label, unit]. The ids and their order are MORE of server/world.mjs. */
export const MORE = {
  project: [
    ['minutes', 'Active time', 'minutes'],
    ['sessions', 'Sessions', 'sessions'],
  ],
  person: [
    ['minutes', 'Active time', 'minutes'],
    ['sessions', 'Sessions', 'sessions'],
  ],
  skill: [
    ['uses', 'Uses', 'uses'],
    ['seconds', 'Time', 'seconds'],
  ],
  model: [['tokens', 'Tokens', 'tokens']],
  routine: [
    ['runs', 'Runs', 'runs'],
    ['minutes', 'Active time', 'minutes'],
  ],
};
/** The unit a number is written in (compare.mjs fmt): dollars, times and tokens have their own form, the rest is a count. */
const formOf = (unit) => (['usd', 'minutes', 'seconds', 'tokens'].includes(unit) ? unit : 'count');

/** The name of a thing as a person reads it. twins: short skill names two plugins share, which then keep their plugin. */
export function labelOf(kind, name, twins = null) {
  if (kind === 'skill') {
    const s = shortSkill(name);
    return twins?.has(s.short) && s.plugin ? `${s.short} (${s.plugin})` : s.short;
  }
  if (kind === 'model') return modelName(name);
  return kind === 'project' ? displayName(name) : String(name);
}
/** The unit of a count, as said after it: "1 answer", "2 answers", "1 failed". */
const nounOf = (v, unit) => (Math.abs(Math.round(v)) === 1 ? unit.replace(/s$/, '') : unit);
/** A value with its unit, short: "$2,300", "1,204 calls", "131 failed", "1 answer". */
export function amount(v, unit) {
  if (unit === 'usd' && v === 0) return '$0';
  if (['usd', 'minutes', 'seconds'].includes(unit)) return fmt(v, unit);
  if (unit === 'tokens') return `${fmt(v, 'tokens')} tokens`;
  return `${fmt(v, 'count')} ${nounOf(v, unit)}`;
}
/** "$12.00 now, $10.00 before", or the value alone where nothing is known of the period before. */
const nowAndBefore = (now, before, unit) =>
  `${exactly(now, unit)}${Number.isNaN(before) ? '' : ` now, ${exactly(before, unit)} before`}`;
/** The same in full, for a title: "$2,300.41", "1,204 calls". */
export const exactly = (v, unit) =>
  formOf(unit) === 'count' ? `${fmtExact(Math.round(v))} ${nounOf(v, unit)}` : fmtExact(v, unit);
/** Whether a figure is of something ClaudeQL has no price for (a model that is not on the list): its cost is unknown, which is not $0. */
export const noPrice = (f) => f?.priced === false && !(f.now > 0);
/** A figure of now, short; "no price" where its cost is not known. */
export const nowWords = (f) => (noPrice(f) ? 'no price' : amount(f.now, f.unit));

// ---------- the address ----------

const SORTS = ['name', 'now', 'before', 'change'];
/** The order a list opens in: the biggest first. */
const FIRST_SORT = 'now';
/**
 * The state an address stands for. args: the parts after #/home, decoded; query: URLSearchParams.
 *   #/home                          the whole: usage, campaigns, team, views   { at: 'home', all: true }
 *   #/home/usage                    the usage: its projects  { at: 'home', all: false }
 *   #/home/skills                   one kind, all projects   { at: 'kind', kind: 'skill', project: null }
 *   #/home/project/<name>           a project                { at: 'project', project }
 *   #/home/project/<name>/skills    one kind of that project { at: 'kind', kind: 'skill', project }
 *   #/home/<kind>/<name>?in=<name>  one thing, whole or in a project { at: 'thing', kind, name, project }
 *   …/details after a project or a thing: everything about it, as a page     { at: 'thing', details: true, … }
 *   #/home/person/<id>              one person               { at: 'thing', kind: 'person', name: id }
 *   #/home/context, #/home/project/<name>/context   what loads before the first word, of the company or of a project; then
 *       /details (its weeks and all its parts) or /<kind>/<name> (one part)   { at: 'context', project, kind, name, details }
 *   #/home/others                   the small projects       { at: 'others' }
 *   #/home/campaigns, /campaign/<id>, /team, /team/<id>, /views   { at: 'campaigns' | 'campaign' | 'team' | 'group' | 'views', id }
 * A place of the usage takes &who=<id>: what this person alone used there. One thing over all projects takes &from=<name>: the project one came from.
 * &back=<id> in its place is everybody's again, and the person whose usage one came from: the switch leads back to them.
 * with ?show= the lens, &list=1 the exact table, &m= what else it counts (MORE), &sort=&dir= its order, &days= or &week= the period,
 * &price= another price than today's with &cut= what one would cut (what-if.mjs).
 * #/home with list=1 or show=people is the usage: only it has a list and people. Old addresses still open: show=change is the cost, whose dots say
 * what came on top, and before=1 is now.
 */
export function stateOf(args = [], query = new URLSearchParams(), days = 30) {
  const s = placeOf(args, query, days);
  const who = query.get('who');
  if (who && ofOne(s)) return { ...s, who }; // at today's price
  const back = ofOne(s) && query.get('back') ? { back: query.get('back') } : {};
  const asked = pageOf(s) || s.at === 'context' ? null : askedOf(query); // a list and the details are always at today's price
  return asked ? { ...s, ...back, show: 'cost', ...asked } : { ...s, ...back };
}
/** Whether a place can show what one person alone used: the usage and all that is in it. */
export const ofOne = (s) =>
  (s.at === 'home' && !s.all) ||
  ['others', 'project', 'kind'].includes(s.at) ||
  (s.at === 'thing' && s.kind !== 'person');
function placeOf(args, query, days) {
  const q = (k) => query.get(k);
  const s = {
    at: 'home',
    all: false,
    details: false,
    id: null,
    kind: 'project',
    name: null,
    project: null,
    days,
    show: SHOWS.some(([id]) => id === q('show')) ? q('show') : 'cost',
    list: q('list') === '1',
    m: q('m') || null,
    sort: SORTS.includes(q('sort')) ? q('sort') : null,
    dir: ['asc', 'desc'].includes(q('dir')) ? q('dir') : null,
  };
  s.sort ??= FIRST_SORT;
  const [a, b, c] = args;
  const context = (project, [kind, ...name]) => ({
    ...s,
    ...{ at: 'context', project, list: false, m: null, details: kind === 'details' && !name.length },
    ...(name.length ? { kind, name: name.join('/') } : { kind: null, name: null }),
  });
  if (a === 'context') return context(null, args.slice(1));
  if (a === 'project' && b) {
    if (c === 'context') return context(b, args.slice(3));
    if (c === 'details') return { ...s, at: 'thing', kind: 'project', name: b, details: true, list: false };
    if (c === 'people') return { ...s, at: 'project', project: b, show: 'people' };
    if (BY_MANY[c] && BY_MANY[c] !== 'project') return { ...s, at: 'kind', kind: BY_MANY[c], project: b };
    return { ...s, at: 'project', project: b };
  }
  if (BY_ONE[a] && b)
    return {
      ...s,
      at: 'thing',
      kind: BY_ONE[a],
      name: b,
      project: q('in') || null,
      ...(!q('in') && q('from') ? { from: q('from') } : {}),
      details: c === 'details',
      list: false,
    };
  if (a === 'others') return { ...s, at: 'others', list: false, m: null };
  if (a === 'people') return { ...s, show: 'people' };
  if (BY_MANY[a] && a !== 'projects') return { ...s, at: 'kind', kind: BY_MANY[a] };
  const place = {
    campaigns: b ? null : 'campaigns',
    campaign: b ? 'campaign' : 'campaigns',
    team: b ? 'group' : 'team',
    views: 'views',
  }[a];
  if (place) return { ...s, at: place, id: b ?? null, list: false, m: null };
  return { ...s, all: !a && !s.list && s.show !== 'people' };
}
/**
 * What stands in the middle for a state that is no node of the graph: 'details' (everything about one thing), 'context' (the same of a
 * context), 'list' (the exact table), or null: the graph itself. A kind over all projects and a theme have no node, so they are always a page.
 */
export const pageOf = (s) =>
  s.at === 'context'
    ? s.details
      ? 'context'
      : null
    : s.details || (s.at === 'thing' && s.kind === 'theme')
      ? 'details'
      : s.list || (s.at === 'kind' && (!s.project || s.kind === 'theme'))
        ? 'list'
        : null;
/** The places that are not usage: their address is their own. */
const PLACES = { campaigns: 'campaigns', campaign: 'campaign', team: 'team', group: 'team', views: 'views' };
const enc = encodeURIComponent;
/** The address of a state, or of the state with `patch` on it: the other way round of stateOf. */
export function hrefOf(state, patch = {}) {
  const s = { ...state, ...patch };
  if (s.at === 'kind' && s.kind === 'person') Object.assign(s, { at: s.project ? 'project' : 'home', show: 'people' });
  if (s.at === 'home' && (s.list || s.show === 'people')) s.all = false; // only the usage has a list and people
  const path = PLACES[s.at]
    ? `/${PLACES[s.at]}${s.id ? `/${enc(s.id)}` : ''}`
    : s.at === 'home'
      ? s.all
        ? ''
        : '/usage'
      : s.at === 'others'
        ? '/others'
        : s.at === 'context'
          ? `${s.project == null ? '' : `/project/${enc(s.project)}`}/context${s.details ? '/details' : s.name ? `/${enc(s.kind)}/${enc(s.name)}` : ''}`
          : s.at === 'project'
            ? `/project/${enc(s.project)}`
            : s.at === 'kind'
              ? `${s.project ? `/project/${enc(s.project)}` : ''}/${KINDS[s.kind].many}`
              : s.at === 'thing'
                ? `/${KINDS[s.kind].one}/${enc(s.name)}${s.kind === 'project' || s.details ? '/details' : ''}`
                : '';
  const q = new URLSearchParams();
  if (s.at === 'thing' && s.kind !== 'project' && s.project) q.set('in', s.project);
  else if (s.at === 'thing' && s.from) q.set('from', s.from);
  if (s.who && ofOne(s)) q.set('who', s.who);
  else if (s.back && ofOne(s)) q.set('back', s.back);
  if (s.show && s.show !== 'cost') q.set('show', s.show);
  if (!['thing', 'context'].includes(s.at) && !PLACES[s.at]) {
    if (s.list) q.set('list', '1');
    if (s.list && s.m) q.set('m', s.m);
    if (s.list && s.sort && s.sort !== FIRST_SORT) q.set('sort', s.sort);
    if (s.list && s.dir) q.set('dir', s.dir);
  }
  if (s.days) putPeriod(q, s.days);
  if (s.price && !pageOf(s) && !s.who) putAsked(q, s);
  const qs = q.toString();
  return `#/home${path}${qs ? `?${qs}` : ''}`;
}
/** One person or everybody at the same place: { id, person, everyone }, whose and two addresses; null where one looks at nobody alone and did not just now. */
export const whoseAt = (s) => {
  const id = s.who ?? s.back;
  return id ? { id, person: hrefOf(s, { who: id, back: null }), everyone: hrefOf(s, { who: null, back: id }) } : null;
};
/** The key of a place: two states with the same key are the same place, shown another way. */
export const placeKey = (s) =>
  [
    s.at === 'home' && s.all ? 'all' : s.at,
    PLACES[s.at] ? (s.id ?? '') : s.at === 'project' ? s.project : s.at === 'home' ? '' : s.kind,
    ['thing', 'context'].includes(s.at) ? (s.name ?? '') : '',
    s.at === 'home' || s.at === 'project' ? '' : (s.project ?? ''),
    s.details ? 'details' : '',
    s.who ?? '',
  ].join('|');

// ---------- the data ----------

/** The answer of /api/app/world with what the views look up: the things of a kind, one thing, the twins of short names. */
export function indexWorld(world) {
  // A period before that is known in part is compared with nothing: the days that are missing would read as a rise.
  const part = Boolean(world.before && world.firstDay && world.firstDay > world.before.from);
  const data = world.before === null || part ? { ...unknownBefore(world), before: null } : world;
  const byKind = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []]));
  for (const t of data.things) byKind[t.kind]?.push(t);
  // What came without its project (NO_PROJECT of server/cost.mjs) is in every sum. It has a row and a dot of its own only when it is worth one.
  const all = byKind.project.reduce((a, t) => a + t.now, 0);
  byKind.project = byKind.project.filter((t) => t.name !== 'unknown' || t.now >= Math.max(1, all / 100));
  const seen = new Map();
  for (const t of byKind.skill) {
    const { short } = shortSkill(t.name);
    seen.set(short, (seen.get(short) ?? 0) + 1);
  }
  return {
    ...data,
    byKind,
    twins: new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k)),
    index: new Map(data.projects.map((p, i) => [p, i])),
  };
}
/**
 * The world of a week the server has not answered for yet, from the weeks that are here (/api/app/weeks): what everything cost in it and in the week
 * before, to the cent, and nothing else. world: the one at hand, for the names. null where that week is not among them.
 */
export function weekWorld(world, weeks, week) {
  const i = weeks?.weeks.indexOf(week) ?? -1;
  if (!world || i < 0) return null;
  const runs = weeks.running && i === weeks.weeks.length - 1; // it is compared with nothing
  const pair = (w) => [w[i] ?? 0, runs || !i ? NaN : (w[i - 1] ?? 0)];
  const cost = (w) => {
    const [now, before] = pair(w);
    return { now, before };
  };
  const labels = new Map(world.things.map((t) => [`${t.kind}:${idOf(t)}`, t]));
  const things = weeks.things.map((t) => {
    const { label, state } = labels.get(`${t.kind}:${idOf(t)}`) ?? {};
    const { kind, name, uid, unit } = t;
    return {
      kind,
      name,
      uid,
      label,
      state,
      unit,
      ...cost(t.w),
      in: Object.fromEntries(Object.entries(t.in ?? {}).map(([p, w]) => [p, pair(w)])),
    };
  });
  return indexWorld({
    name: world.name,
    hidden: world.hidden,
    one: world.one,
    firstDay: world.firstDay,
    lastDay: world.lastDay,
    from: week,
    to: dayPlus(week, 6),
    before: runs || !i ? null : { from: weeks.weeks[i - 1], to: dayPlus(week, -1) },
    projects: weeks.projects,
    totals: { cost: cost(weeks.total), errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
    things,
  });
}
/**
 * The same world with the project or the thing one stands on, when nothing ran there in the period but other weeks know it: at nothing (rested), so
 * that its note, its weeks and its dot still say when it stopped. s: the state of an address (stateOf). The world itself where nothing is to add.
 */
export function withRested(world, weeks, s) {
  if (!world || !weeks || !['project', 'thing'].includes(s.at)) return world;
  const known = (kind, name) =>
    (!find(world, kind, name) && weeks.things.find((t) => t.kind === kind && low(t.name) === low(name))) || null;
  const thing = s.at === 'thing' && s.kind !== 'person' ? known(s.kind, s.name) : null;
  // A thing stands in its projects: one that rests as well comes with it.
  const places = thing?.kind === 'project' ? [] : Object.keys(thing?.in ?? {}).map((p) => weeks.projects[p]);
  const asked = [...new Set([s.project, ...places].filter(Boolean))].map((name) => known('project', name));
  const gone = [...asked, thing].filter(Boolean);
  if (!gone.length) return world;
  const projects = [...world.projects, ...gone.filter((t) => t.kind === 'project').map((t) => t.name)];
  const nothing = (t) => ({
    ...{ kind: t.kind, name: t.name, unit: t.unit, now: 0, before: 0, rested: true },
    in: t === thing ? Object.fromEntries(places.map((name) => [projects.indexOf(name), [0, 0]])) : {},
  });
  return indexWorld({ ...world, projects, things: [...world.things, ...gone.map(nothing)] });
}
/** The same with every figure of the period before not a number, where ClaudeQL has no data that old: nothing is then new, gone or more. */
function unknownBefore(w) {
  const un = (f) => (f && typeof f === 'object' && !Array.isArray(f) ? { ...f, before: NaN } : f);
  const row = (r, n) => Array.from({ length: Math.max(n, r.length) }, (_, i) => (i % 2 ? NaN : (r[i] ?? 0)));
  const each = (o, fn) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, fn(v)]));
  return {
    ...w,
    totals: each(w.totals, un),
    placed: each(w.placed, (r) => row(r, 2)),
    answered: each(w.answered, (a) => ({ ...un(a), in: each(a.in, (r) => row(r, 2)) })),
    things: w.things.map((t) => ({
      ...un(t),
      ...(t.more ? { more: each(t.more, un) } : {}),
      ...(t.errors ? { errors: un(t.errors) } : {}),
      ...(t.answers ? { answers: un(t.answers) } : {}),
      in: each(t.in, (r) => row(r, 6 + 2 * (MORE[t.kind] ?? []).length)),
    })),
  };
}
/** A person is known by id in an address, everything else by name. */
const idOf = (t) => (t.kind === 'person' ? t.uid : t.name);
const low = (x) => String(x ?? '').toLowerCase();
/** By its name, or by the same name in other letters: an address one typed. */
const find = (w, kind, name) =>
  w.byKind[kind]?.find((t) => idOf(t) === name) ?? w.byKind[kind]?.find((t) => low(idOf(t)) === low(name)) ?? null;

/** What one thing counts for one thing to show, whole or inside project `p` (its index): { now, before, unit }. m: one of MORE instead. */
export function figureOf(t, show, p = null, m = null) {
  const row = p == null ? null : (t.in[p] ?? []);
  const i = m ? (MORE[t.kind] ?? []).findIndex(([id]) => id === m) : -1;
  if (i >= 0)
    return {
      now: (row ? row[6 + 2 * i] : t.more?.[m]?.now) ?? 0,
      before: (row ? row[7 + 2 * i] : t.more?.[m]?.before) ?? 0,
      unit: MORE[t.kind][i][2],
    };
  if (show === 'failures')
    return row
      ? { now: row[2] ?? 0, before: row[3] ?? 0, unit: 'failed' }
      : { now: t.errors?.now ?? 0, before: t.errors?.before ?? 0, unit: 'failed' };
  if (show === 'answers' || t.kind === 'theme')
    return row
      ? { now: row[4] ?? 0, before: row[5] ?? 0, unit: 'answers' }
      : { now: t.answers?.now ?? 0, before: t.answers?.before ?? 0, unit: 'answers' };
  const f = row
    ? { now: row[0] ?? 0, before: row[1] ?? 0, unit: t.unit }
    : { now: t.now, before: t.before, unit: t.unit };
  // Its model is not on the price list: the tokens are known, the cost is not.
  if (t.priced === false && !(f.now > 0) && (!row || t.kind !== 'model' || row[6] > 0))
    return { ...f, ran: true, priced: false };
  // A skill can be used at no cost of its own (it ran inside another): it costs nothing, and it is not gone.
  return !(f.now > 0) &&
    f.before > 0 &&
    (t.kind === 'skill' || t.kind === 'routine') &&
    ((row ? row[6] : t.more?.[MORE[t.kind][0][0]]?.now) ?? 0) > 0
    ? { ...f, ran: true }
    : f;
}
/** What the sheet of a thing says first: what the drop one came through said, where it is counted for the thing; else its own value. */
export function sheetShow(t, show, p = null) {
  if (t.kind === 'theme') return 'answers';
  const f = COUNTED[show] ? figureOf(t, show, p) : null;
  return f && (f.now || f.before) ? show : 'cost';
}
const add = (list) =>
  list.reduce((a, x) => ({ now: a.now + x.now, before: a.before + x.before }), { now: 0, before: 0 });

/** Something one can see here: it has a size, or a cost nobody knows. */
const there = (i) => i.area > SEEN || i.priced === false;
/** The items of one kind at a place, the biggest first by what is shown: what a drop and a row are made of. */
function itemsOf(w, s, kind, p) {
  const out = [];
  for (const t of w.byKind[kind]) {
    const all = figureOf(t, s.show, p, s.list ? s.m : null);
    const { priced, ...f } = { ...all };
    const free = s.show === 'cost' && noPrice(all);
    if (!f.now && !f.before && !free) continue;
    const label = t.label ?? labelOf(kind, t.name, w.twins);
    const text = free ? 'no price' : amount(f.now, f.unit);
    out.push({
      key: `${kind}:${idOf(t)}`,
      kind,
      name: idOf(t),
      label,
      full: t.name,
      ...f,
      ...(free ? { priced: false } : {}),
      area: f.now,
      text,
      alert: Boolean(t.alert),
      href: hrefOf(
        kind === 'project'
          ? { ...s, at: 'project', project: t.name, list: false, back: null }
          : { ...s, at: 'thing', kind, name: idOf(t), project: s.project, details: false, back: null },
      ),
      say: `${label}, ${KINDS[kind].word}: ${text}${f.before ? `, was ${amount(f.before, f.unit)}` : ''}`,
    });
  }
  return out.sort((a, b) => b.area - a.area || b.now - a.now || b.before - a.before || a.label.localeCompare(b.label));
}

/**
 * The drops of a group when at most `most` fit: the biggest, then one quiet drop that holds the rest ("9 more"): its
 * words say how much, its size does not. items: only those with something to show. href: where all of them are.
 */
export function cutItems(group, most) {
  const live = group.items.filter((i) => i.area > SEEN);
  if (live.length <= most) return live;
  const rest = live.slice(most - 1);
  const t = add(rest);
  const area = rest.reduce((a, i) => a + i.area, 0);
  const { unit } = rest[0];
  const text = amount(t.now, unit);
  return [
    ...live.slice(0, most - 1),
    {
      key: `more:${group.id}`,
      kind: group.kind,
      more: true,
      n: rest.length,
      label: `${rest.length} more`,
      ...t,
      unit,
      area,
      text,
      href: group.moreHref,
      say: `${rest.length} more ${KINDS[group.kind].title}: ${text}`,
    },
  ];
}

/** What a list can count here besides its value, for the one kind on it: MORE, less what is not known inside a project. */
function measuresOf(s) {
  const kind =
    s.show === 'people'
      ? 'person'
      : s.show !== 'cost'
        ? null
        : s.at === 'home'
          ? 'project'
          : s.at === 'kind'
            ? s.kind
            : null;
  return (MORE[kind] ?? []).filter(([id]) => !(kind === 'person' && s.project && id === 'sessions'));
}

/** Why a choice of the Show control has nothing here, or '' when it has. */
function whyNot(w, asked, show) {
  const s = { ...asked, m: null };
  const at = s.at === 'home' ? 'project' : s.at === 'project' ? null : s.kind;
  const p = s.project ? (w.index.get(s.project) ?? -1) : null;
  if (show === 'people') {
    if (s.at === 'kind') return `Not counted per ${KINDS[s.kind].word}`;
    return itemsOf(w, { ...s, show: 'people' }, 'person', p).length ? '' : 'Nobody in this period';
  }
  if (COUNTED[show] && at && !COUNTED[show].includes(at)) return `Not counted per ${KINDS[at].word}`;
  // Its own figure is there even when nothing inside it says where that comes from.
  if (!at && COUNTED[show] && figureOf(find(w, 'project', s.project), show).now > 0) return '';
  const kinds = at ? [at] : VESSELS[show];
  if (kinds.some((k) => itemsOf(w, { ...s, show }, k, p).some(there))) return '';
  return {
    cost: at === 'server' ? 'No calls in this period' : 'No cost in this period',
    failures: 'No failed calls',
    answers: 'No answers yet',
  }[show];
}

/** The failed calls of a project, and how many of them stand under the number: only those in a skill or a routine. */
function failedWords(s, w) {
  const all = figureOf(find(w, 'project', s.project), 'failures');
  const [n = 0] = w.placed?.[w.index.get(s.project)] ?? [];
  return n > 0 && n < all.now
    ? `Tool calls that failed, ${fmt(n)} of them in a skill or a routine`
    : 'Tool calls that failed';
}
/** What is on the screen, in words, under the number. */
function saysOf(s, w) {
  const who = s.at === 'home' ? 'project' : s.kind;
  const each = KINDS[who]?.word;
  if (s.at === 'thing') return '';
  if (s.list && s.m)
    return `${measuresOf(s).find(([id]) => id === s.m)[1]} of each ${s.show === 'people' ? 'person' : each}`;
  if (s.show === 'people') return s.project ? 'What each person’s agents cost here' : 'What each person’s agents cost';
  if (s.at === 'project') {
    return {
      cost: 'What it costs, by what runs in it',
      failures: failedWords(s, w),
      answers: 'What agents answered after their tasks',
    }[s.show];
  }
  if (s.show === 'failures')
    return who === 'project'
      ? 'Tool calls that failed, by project'
      : `Tool calls that failed, by ${each}, in recorded sessions`;
  if (s.show === 'answers') return `What agents answered, by ${each}`;
  if (who === 'server') return 'How often agents called each server';
  if (who === 'skill') return 'What each skill cost while it ran';
  return `What each ${each} cost`;
}

/**
 * The one view of a state. w: indexWorld(data). Answers
 * { state, missing, first (what a sheet says first: sheetShow), path: [{ label, href, kind }], title, up, prev, next, total: { now, before, unit, text, exact, change, was },
 *   says, shows: [{ id, label, href, on, off }], groups: [{ id, kind, title, href, total, items, moreHref }],
 *   rows, listHref, canList, about: { kind, name, label, unit, value, before, errors, state, alert } }.
 * A choice with nothing to show falls back to Cost, so an old address never opens on an empty screen. w.hidden: names are hidden, so there is no
 * choice of People.
 */
export function viewOf(w, asked) {
  let s = { ...asked };
  const thing = s.at === 'thing' ? find(w, s.kind, s.name) : s.project ? find(w, 'project', s.project) : null;
  if (thing && s.at === 'thing') s.name = idOf(thing);
  if (s.project) s.project = find(w, 'project', s.project)?.name ?? s.project;
  const p = s.project ? (w.index.get(s.project) ?? -1) : null;
  const missing = ((s.at === 'thing' || Boolean(s.project)) && !thing) || (Boolean(s.project) && p === -1);
  const shows =
    s.at === 'thing' || missing
      ? []
      : SHOWS.filter(([id]) => id !== 'people' || !w.hidden).map(([id, label]) => ({
          id,
          label: id === 'cost' && s.at === 'kind' && s.kind === 'server' ? 'Calls' : label,
          off: whyNot(w, s, id),
        }));
  if (shows.length && s.show !== 'cost' && shows.find((x) => x.id === s.show)?.off !== '') s = { ...s, show: 'cost' };
  if (s.m && !(s.list && measuresOf(s).some(([id]) => id === s.m))) s = { ...s, m: null };
  const kinds =
    s.at === 'thing'
      ? []
      : s.at === 'project'
        ? VESSELS[s.show]
        : [s.show === 'people' ? 'person' : s.at === 'home' ? 'project' : s.kind];
  for (const x of shows) {
    x.on = x.id === s.show;
    if (x.on) x.off = ''; // what one looks at is never greyed
    x.href = hrefOf(s, { show: x.id, m: null, sort: FIRST_SORT, dir: null });
  }

  /** What a kind adds up to here. One answer can count for several skills, so their answers are counted once, by the server. */
  const sumOf = (kind, items) => {
    // A session can work in two projects: the total counts it once.
    if (s.at === 'home' && s.list && s.m && w.totals[s.m]) return w.totals[s.m];
    const once = s.show === 'answers' && w.answered?.[kind];
    if (!once) return add(items);
    const row = p == null ? [once.now, once.before] : (once.in[p] ?? [0, 0]);
    return { now: row[0] ?? 0, before: row[1] ?? 0 };
  };
  // The groups of drops: one kind, or the vessels of a project. A group with nothing to show is left out.
  const group = (kind) => {
    const items = itemsOf(w, s, kind, p);
    const unit = items[0]?.unit ?? KINDS[kind].unit;
    const at =
      s.at === 'home' || (s.at === 'project' && s.show === 'people') ? null : { ...s, at: 'kind', kind, list: false };
    const sum = sumOf(kind, items);
    // A skill can run inside another, so its dollars count for both: where their sum is more than all there is, their number is said.
    const all =
      p != null && p >= 0
        ? figureOf(
            w.byKind.project.find((t) => t.name === s.project),
            'cost',
          )
        : w.totals.cost;
    const over =
      kind === 'skill' &&
      unit === 'usd' &&
      all &&
      !(s.list && s.m) &&
      (sum.now > all.now + 0.005 || sum.before > all.before + 0.005);
    const counted = over
      ? {
          ...totalOf(sum, unit),
          text: plural(items.filter((i) => i.area > SEEN).length, 'skill'),
          exact: 'A skill can run inside another, so their costs do not add up',
          was: '',
        }
      : null;
    return {
      id: kind,
      kind,
      title: KINDS[kind].title,
      items,
      unit,
      counted: Boolean(over),
      total: counted ?? totalOf(sum, unit),
      href: at ? hrefOf(at) : '',
      moreHref: s.at === 'project' && at ? hrefOf(at) : hrefOf(s, { list: true }),
    };
  };
  const groups = kinds.map(group).filter((g) => g.items.length);
  const shown = groups.filter((g) => g.items.some(there));

  const first = s.at === 'thing' && thing && !missing ? sheetShow(thing, s.show, p) : null;
  // The number of the place: the sum of what is on it, except a project, whose own figure holds more than its groups.
  const whole =
    s.at === 'thing'
      ? thing
        ? figureOf(thing, first, p != null && p >= 0 ? p : null)
        : null
      : s.at === 'project'
        ? thing
          ? figureOf(thing, s.show === 'people' ? 'cost' : s.show, null, s.m)
          : null
        : s.at === 'home' && s.m && groups[0]
          ? { ...groups[0].total }
          : s.at === 'home'
            ? {
                ...(s.show === 'failures'
                  ? w.totals.errors
                  : s.show === 'answers'
                    ? w.totals.answers
                    : { ...w.totals.cost, ...(w.totals.unpriced?.length ? { priced: false } : {}) }),
                unit: s.show === 'failures' ? 'failed' : s.show === 'answers' ? 'answers' : 'usd',
              }
            : {
                now: groups[0]?.total.now ?? 0,
                before: groups[0]?.total.before ?? 0,
                unit: groups[0]?.unit ?? KINDS[s.kind].unit,
                ...(groups[0]?.items.some((i) => i.priced === false) ? { priced: false } : {}),
              };
  const total = s.at === 'kind' && groups[0]?.counted ? groups[0].total : whole ? totalOf(whole, whole.unit) : null;

  // The path from the whole to here, and what stands beside this place: its brothers, in the order of what is shown.
  const calm = { list: false, m: null, sort: FIRST_SORT, dir: null, details: false, all: false, back: null };
  const top = {
    ...calm,
    at: 'home',
    project: null,
    show: s.at === 'home' || !whyNot(w, { ...s, at: 'home', project: null }, s.show) ? s.show : 'cost',
  };
  const path = [
    {
      label: w.name || 'Home',
      href: hrefOf(s, { ...top, all: true, show: top.show === 'people' ? 'cost' : top.show }),
    },
  ];
  if (s.at === 'thing' && s.kind === 'person' && !s.project)
    path.push({ label: 'Team', href: hrefOf(s, { ...top, at: 'team' }) });
  else if (!s.all) path.push({ label: 'Usage', href: hrefOf(s, top) });
  const projectOf = s.at === 'thing' && s.kind === 'project' ? s.name : s.project;
  if (projectOf)
    path.push({
      label: labelOf('project', projectOf),
      full: projectOf,
      href: hrefOf(s, { ...calm, at: 'project', project: projectOf }),
      kind: 'project',
    });
  if (s.at === 'kind' || (s.at === 'thing' && s.kind !== 'project' && !(s.kind === 'person' && !s.project)))
    path.push({ label: KINDS[s.kind].title, href: hrefOf(s, { ...calm, at: 'kind' }), kind: s.kind });
  if (s.at === 'thing' && s.kind !== 'project')
    path.push({
      // Names are hidden: of somebody else not even the id in the address is said again.
      label:
        thing?.label ?? (s.kind === 'person' && w.hidden ? 'Person' : labelOf(s.kind, thing?.name ?? s.name, w.twins)),
      full: thing?.name ?? s.name,
      href: hrefOf(s, { details: false }),
      kind: s.kind,
    });
  // On a phone the title stands alone, without the path that says of what: there it is the name.
  const it = path[path.length - 1];
  if (s.details)
    path.push({ label: 'Details', alone: it.label, full: `${it.full}, everything about it`, href: hrefOf(s) });
  if (s.list && s.at !== 'kind')
    path.push(
      groups.length === 1
        ? { label: KINDS[groups[0].kind].title, href: hrefOf(s) }
        : { label: 'List', alone: it.label, href: hrefOf(s) },
    );
  const beside =
    s.at === 'project'
      ? itemsOf(w, { ...s, at: 'home', project: null }, 'project', null).map((i) => ({
          ...i,
          href: hrefOf(s, { ...calm, project: i.name }),
        }))
      : s.at === 'kind' && s.project
        ? VESSELS[s.show]
            .map((k) => [k, itemsOf(w, s, k, p)])
            .filter(([, l]) => l.length)
            .map(([k]) => ({ name: k, label: KINDS[k].title, href: hrefOf(s, { ...calm, kind: k }) }))
        : s.at === 'kind'
          ? ['model', 'skill', 'server', 'routine']
              .filter((k) => w.byKind[k].length)
              .map((k) => ({
                name: k,
                label: KINDS[k].title,
                href: hrefOf(s, { ...calm, kind: k, show: whyNot(w, { ...s, kind: k }, s.show) ? 'cost' : s.show }),
              }))
          : s.at === 'thing' && s.kind !== 'project'
            ? itemsOf(w, { ...s, show: first ?? 'cost' }, s.kind, p)
            : [];
  const me = beside.findIndex((i) => i.name === (s.at === 'project' ? s.project : s.at === 'kind' ? s.kind : s.name));
  const near = (i) =>
    me >= 0 && beside[i]
      ? {
          name: beside[i].name,
          label: beside[i].label,
          href: s.at === 'thing' ? hrefOf(s, { name: beside[i].name }) : beside[i].href,
        }
      : null;

  const items = groups.flatMap((g) => g.items);
  const about =
    thing && !missing
      ? {
          kind: s.at === 'thing' ? s.kind : 'project',
          name: thing.name,
          label: thing.label ?? labelOf(thing.kind, thing.name, w.twins),
          unit: thing.unit === 'calls' ? 'calls' : 'usd',
          value: thing.now,
          before: thing.before,
          errors: thing.errors ?? null,
          state: thing.state,
          alert: thing.alert,
          ...(figureOf(thing, 'cost').ran ? { ran: true } : {}),
          ...(noPrice(figureOf(thing, 'cost')) ? { priced: false } : {}),
        }
      : {
          kind: 'workspace',
          name: w.name,
          label:
            s.at === 'kind'
              ? s.kind === 'theme'
                ? "your agents' answers"
                : `your ${KINDS[s.kind].title.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}`
              : 'your usage',
          unit: 'usd',
          value: w.totals.cost.now,
          before: w.totals.cost.before,
        };
  return {
    // The title names the place itself: its details and its list are the same place, seen another way.
    state: s,
    key: placeKey(s),
    missing: Boolean(missing),
    path,
    title: path[path.length - 1 - (s.details ? 1 : 0) - (s.list && s.at !== 'kind' ? 1 : 0)].label,
    up: path.length > 1 ? path[path.length - 2].href : null,
    prev: near(me - 1),
    next: near(me + 1),
    total,
    says: missing ? '' : saysOf(s, w),
    shows,
    groups: shown,
    all: groups,
    count: items.length,
    first,
    empty: s.at !== 'thing' && !(s.list ? items : shown).length,
    canList: s.at !== 'thing' && items.length > 0,
    listHref: hrefOf(s, { ...calm, list: !s.list }),
    measures:
      s.list && measuresOf(s).length
        ? [['', { usd: 'Cost', calls: 'Calls' }[KINDS[kinds[0]].unit]], ...measuresOf(s)].map(([id, label]) => ({
            id,
            label,
            on: (s.m ?? '') === id,
            href: hrefOf(s, { m: id || null, sort: 'now', dir: null }),
          }))
        : [],
    detailsHref: missing
      ? ''
      : s.at === 'project'
        ? hrefOf(s, { ...calm, at: 'thing', kind: 'project', name: s.project, project: null, details: true })
        : s.at === 'thing' && !s.details
          ? hrefOf(s, { details: true })
          : '',
    about,
    thing,
  };
}
/** A total as the header and a vessel's title say it. */
function totalOf({ now, before, priced }, unit) {
  const free = noPrice({ now, priced });
  return {
    now,
    before,
    unit,
    ...(free ? { priced: false } : {}),
    text: free ? 'no price' : amount(now, unit),
    exact: free ? 'no price' : nowAndBefore(now, before, unit),
    was: before > 0 ? `was ${fmt(before, formOf(unit))}` : '', // the unit is said once, by the number itself
  };
}

// ---------- keeping a place on a view ----------

/** The names of the kinds in a SHOW line (web/show.mjs). */
export const FIELD = {
  project: 'project',
  skill: 'skill',
  server: 'mcp',
  model: 'model',
  routine: 'routine',
  person: 'person',
};
/** The measure of a SHOW line that says what a place shows, with its words, or null (agents' answers are not in SHOW). */
const measureOf = (s, kind) =>
  s.show === 'answers'
    ? null
    : s.show === 'failures' && s.at !== 'thing'
      ? ['errors', 'Failed calls']
      : s.list && s.m
        ? [s.m, MORE[kind].find(([id]) => id === s.m)[1]]
        : kind === 'server'
          ? ['uses', 'Calls']
          : ['cost', 'Cost'];
/**
 * The card a view gets for what is on the screen ("Add to view"): { type, title, w, ql }, or null when a view cannot show it.
 * Drops become bars, a list a table, one thing or a project its line per day.
 */
export function blockOf(v) {
  if (v.state.who) return null; // a card is of everybody
  const s = v.state;
  if (v.missing || v.empty || s.who) return null; // a card is of everybody
  const kind =
    s.at === 'thing'
      ? s.kind
      : s.show === 'people'
        ? 'person'
        : s.at === 'home'
          ? 'project'
          : s.at === 'kind'
            ? s.kind
            : s.show === 'failures'
              ? 'skill'
              : 'project';
  const m = FIELD[kind] ? measureOf(s, kind) : null;
  if (!m) return null;
  const line = s.at === 'thing' || (s.at === 'project' && !['people', 'failures'].includes(s.show));
  const only = [
    ...(s.at === 'thing' ? [[FIELD[s.kind], v.thing.name]] : []),
    ...(s.project ? [['project', s.project]] : []),
  ]
    .map(([f, name]) => `${f} = "${showName(name)}"`)
    .join(' AND ');
  const where = only ? ` WHERE ${only}` : '';
  const about = s.at === 'thing' && s.kind !== 'project' ? v.title : labelOf('project', s.project ?? s.name ?? '');
  const title = line
    ? `${about}: ${m[1].toLowerCase()} per day`
    : `${m[1]} by ${KINDS[kind].word}${s.project ? ` in ${about}` : ''}`;
  const block = line
    ? { type: 'line', w: 6, ql: `SHOW ${m[0]} BY day${where}` }
    : s.list
      ? { type: 'table', w: 12, ql: `SHOW ${m[0]} BY ${FIELD[kind]}${where} TOP 30` }
      : { type: 'bars', w: 6, ql: `SHOW ${m[0]} BY ${FIELD[kind]}${where} TOP 8` };
  // The view's own check decides: a line it cannot read (a very long name) is not offered.
  try {
    return cleanBlock({ ...block, title: title.slice(0, MAX_TITLE) });
  } catch {
    return null;
  }
}

/** What a cost leaves out: "Without glm-5, which has no known price." '' when every model has one. names: the models without a price. */
export function withoutWords(names) {
  const l = names ?? [];
  return !l.length
    ? ''
    : l.length === 1
      ? `Without ${labelOf('model', l[0])}, which has no known price.`
      : `Without ${l.length === 2 ? l.map((n) => labelOf('model', n)).join(' and ') : `${l.length} models`}, which have no known price.`;
}
/** The models without a price, in the whole usage or in one project. */
export function unpricedIn(w, project = null) {
  if (!project)
    return w.totals?.unpriced ?? w.byKind.model.filter((t) => noPrice(figureOf(t, 'cost'))).map((t) => t.name);
  const p = w.index.get(project);
  return p == null ? [] : w.byKind.model.filter((t) => noPrice(figureOf(t, 'cost', p))).map((t) => t.name);
}

/** The questions suggested over the Claude line for a view, at most three. A question the data answers has a href; the rest a prompt. */
export function questionsOf(v, { days = v.state.days } = {}) {
  const s = v.state;
  const out = [];
  const go = (text, id) => {
    const x = v.shows.find((q) => q.id === id);
    if (x && !x.off && !x.on) out.push({ text, href: x.href });
  };
  if (s.at === 'thing' || v.missing || v.empty) return out;
  go('What fails?', 'failures');
  if (!v.shows.find((x) => x.id === 'answers')?.off)
    out.push({ text: 'What did agents say?', href: hrefOf({ at: 'campaigns', days }) });
  const who = v.about.kind === 'workspace' ? 'my agents' : `the project ${quoted(v.about.name)}`;
  const ask = {
    text: v.about.kind === 'workspace' ? 'Where can we save?' : 'How can it cost less?',
    prompt: `/claudeql:why Where can ${who} cost less with the same results? From what it cost ${inPeriod(days)}, against ${periodBefore(days)}, give the 3 biggest savings, each with the change to make and the saving in dollars.`,
  };
  // Two projects side by side are a question for Claude: here each is a place of its own.
  const other = s.at === 'project' ? (v.prev ?? v.next) : null;
  if (other)
    return [
      ...out.slice(0, 1),
      {
        text: `Compare with ${other.label}`,
        prompt: `/claudeql:why Compare the projects ${quoted(v.about.name)} and ${quoted(other.name)} ${inPeriod(days)}: cost, active time, sessions, skills and failed calls, each against ${periodBefore(days)}. What explains the difference?`,
      },
      ask,
    ];
  return [...out.slice(0, 2), ask];
}
export { plural };
