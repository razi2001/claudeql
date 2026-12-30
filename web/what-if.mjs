// "What if Claude cost twice as much? What would you cut first?": the usage at another price, less what one would cut. The same places
// and the same data in another state, which is in the address and nowhere else (?price=2&cut=routine.nightly). Plain functions, no
// document, tested in test/what-if.test.mjs: web/world.mjs reads the address with them, web/what-if-page.mjs puts them on the screen,
// server/cuts.mjs says what could go.
//
// No dollar goes twice. The server puts each dollar of a routine or a skill into one piece that names every line it belongs to. What goes
// is every piece that a ticked line holds, once, and never more than its project costs. Of some a part stays: of a routine that runs once a
// day, and of a project that does the same work on Sonnet.
//
// Every amount of the list is at the price one asks about, so a line can be worked out by hand: 93 runs, $11.14 each. What the cuts save at the price one
// pays stands once, under the list: that one can win whatever Claude costs tomorrow.
import { fmt, plural, shortSkill, displayName } from './compare.mjs';
import { dayWords } from './period.mjs';

/** The prices an address can ask for: [times today's, in the question, over the graph, over the graph on a phone]. The screen offers SIDES. */
export const PRICES = [
  [2, 'twice as much', 'At twice today’s price', 'Twice the price'],
  [1.5, '1.5 times as much', 'At 1.5 times today’s price', '1.5 times the price'],
  [1, 'the same as today', 'At today’s price', 'Today’s price'],
  [0.5, 'half as much', 'At half today’s price', 'Half the price'],
];
const wordsOf = (price) => PRICES.find(([p]) => p === price);
/** The question and its other side: the same list at the price one pays. */
export const SIDES = [
  [2, 'Twice the price'],
  [1, 'Today’s price'],
];
const CUT_FIRST = 'What would you cut first?';
/** The question, as the note, the search and the Usage note say it. At today's price one only asks what to cut. */
export const question = (price) => (price === 1 ? CUT_FIRST : `What if Claude cost ${wordsOf(price)[1]}?`);
/** Over the list: the second half of the question, or what the list is where the question said that already. */
export const listTitle = (price) => (price === 1 ? 'What saves most' : CUT_FIRST);

// ---------- the address ----------

/** The line a cut is of: a routine that runs once a day is still the line of that routine. */
export const lineOf = (id) => id.replace(/^daily\./, 'routine.');
/** What an address asks: { price, cut } or null. cut: what one ticked, in that order; daily.<routine> lets a routine run once a day instead of never. */
export function askedOf(query) {
  const price = Number(query.get('price'));
  if (!wordsOf(price)) return null;
  const cut = [];
  for (const id of query.getAll('cut')) if (id && !cut.some((x) => lineOf(x) === lineOf(id))) cut.push(id);
  return { price, cut: cut.slice(0, 20) };
}
/** Writes it back. */
export function putAsked(query, { price, cut }) {
  query.set('price', String(price));
  for (const id of cut ?? []) query.append('cut', id);
}

// ---------- what goes ----------

/** What one ticked, as bits of the lines: those that stop, the routines that run once a day, and the projects that work on the cheaper model. */
const tickedOf = (lines, cut) => {
  const bits = (ok) => lines.reduce((all, l, i) => (ok(l) ? all | (1 << i) : all), 0);
  return {
    stop: bits((l) => l.kind !== 'cheaper' && cut.includes(l.id)),
    daily: bits((l) => l.daily != null && cut.includes(`daily.${l.name}`)),
    cheaper: bits((l) => l.kind === 'cheaper' && cut.includes(l.id)),
  };
};
/** What goes of a piece: all of it with a line that stops, else all but what stays: once a day (once), on the cheaper model (next), or with both. */
const goes = ({ stop, daily, cheaper }, mask, usd, once = usd, next = usd, both = once) =>
  mask & stop ? usd : usd - (mask & cheaper ? (mask & daily ? both : next) : mask & daily ? once : usd);

/** What goes with some cuts, in dollars at today's price: { total, of(kind, name, project) }. Claude Code can have reported less for a project than list
    prices say of its pieces: then all of them give way. The same for one model or person of it: then more goes from the others, and it still adds up. */
function goneOf(world, cuts, cut) {
  const ticked = tickedOf(cuts?.lines ?? [], cut);
  if (!ticked.stop && !ticked.daily && !ticked.cheaper) return { total: 0, of: () => 0 };
  const { parts, projects, models, people } = cuts;
  const pieces = parts.map(([mask, , , , ...usd]) => goes(ticked, mask, ...usd));
  const whole = projects.map(() => 0);
  parts.forEach(([, p], i) => {
    whole[p] += pieces[i];
  });
  const costs = new Map(world.byKind.project.map((t) => [t.name, t.now]));
  const fits = whole.map((usd, p) => (usd > 0 ? Math.min(1, (costs.get(projects[p]) ?? 0) / usd) : 1));
  whole.forEach((usd, p) => {
    whole[p] = usd * fits[p];
  });
  const key = (kind, name, project) => `${kind}\n${name}\n${project}`;
  /** Every thing in every project, and what goes of it. */
  const things = () => {
    const by = new Map();
    const add = (k, usd) => by.set(k, (by.get(k) ?? 0) + usd);
    whole.forEach((usd, p) => add(key('project', projects[p], projects[p]), usd));
    parts.forEach(([, p, m, u], i) => {
      for (const [kind, name] of [
        ['model', models[m]],
        ['person', people[u]],
      ])
        add(key(kind, name, projects[p]), pieces[i] * fits[p]);
    });
    for (const [kind, name, mask, p, ...usd] of cuts.loses)
      add(key(kind, name, projects[p]), goes(ticked, mask, ...usd));
    whole.forEach((usd, p) => {
      const at = world.projects.indexOf(projects[p]);
      for (const kind of ['model', 'person']) {
        const rows = world.byKind[kind]
          .map((t) => ({ k: key(kind, kind === 'person' ? t.uid : t.name, projects[p]), has: t.in[at]?.[0] ?? 0 }))
          .filter((r) => r.has > 0);
        for (const r of rows) r.goes = Math.min(r.has, by.get(r.k) ?? 0);
        const more = usd - rows.reduce((a, r) => a + r.goes, 0);
        const room = rows.reduce((a, r) => a + r.has - r.goes, 0);
        if (more > 0.005 && room > 0)
          for (const r of rows) by.set(r.k, r.goes + (Math.min(more, room) * (r.has - r.goes)) / room);
      }
    });
    return by;
  };
  let all = null;
  return {
    total: whole.reduce((a, usd) => a + usd, 0),
    of: (kind, name, project) => (all ??= things()).get(key(kind, name, project)) ?? 0,
  };
}

/** A sum as it is written (compare.mjs fmt): whole dollars from 100 on, cents below. What stands on the screen then adds up by hand. */
const written = (v) => (Math.abs(v) >= 99.995 ? Math.round(v) : Math.round(v * 100) / 100);

/**
 * The answer to the question, as the screen says it. world: today's (world.mjs indexWorld); cuts: of /api/app/cuts, or null while they are on their way.
 * Answers { price, days, today, full (all of it at that price), total (after the cuts), n (how many cuts), lines: [{ …of the server, label, costs (at that price),
 * on (null, 'stop' or 'daily'), once (what it costs once a day, or null), saves (what goes with it: with it ticked, or if one ticked it now), also (what of it goes with
 * a line that was ticked before, or null), now, alsoNow (what a ticked one saves at today's price, and what of it is gone there) }], now (what all of them save at today's price), moved (the ids of the models whose work Sonnet does then: a Set of "<project> <model>") }.
 */
export function answerOf(world, cuts, { price, cut }) {
  const today = world.totals.cost.now;
  const full = written(price * today);
  const gone = (list) => price * goneOf(world, cuts, list).total;
  const lines = (cuts?.lines ?? []).map((l) => ({
    ...l,
    label: labelOf(l),
    costs: written(price * l.usd),
    once: l.daily == null ? null : written(price * l.daily),
    on: null,
    saves: 0,
    also: null,
  }));
  const at = new Map(lines.map((l) => [l.id, l]));
  const done = [];
  const bit = (l) => 1 << lines.indexOf(l);
  /** What a line takes along, over what is gone already. What it holds together with a line ticked before it went with that one. */
  const take = (l, id) => {
    const more = gone([...done, id]) - gone(done);
    const stays = id === l.id ? (l.next ?? 0) : l.daily;
    const [own, whole] = [l.costs - written(price * stays), price * (l.usd - stays)];
    if (whole - more < 0.02) return { saves: own, also: null };
    const saves = Math.min(own, written(more));
    const others = done
      .map((x) => at.get(lineOf(x)))
      .filter((o) => cuts.parts.some(([mask]) => mask & bit(l) && mask & bit(o)));
    return {
      saves,
      also:
        others.length && own - saves >= Math.max(1, own * 0.01)
          ? { usd: written(own - saves), with: others.map((o) => o.label) }
          : null,
    };
  };
  for (const id of cut) {
    const l = at.get(lineOf(id));
    if (!l || (id !== l.id && l.once == null)) continue;
    Object.assign(l, { on: id === l.id ? 'stop' : 'daily', ...take(l, id) });
    done.push(id);
  }
  for (const l of lines) if (!l.on) Object.assign(l, take(l, l.id));
  const total = Math.max(
    0,
    lines.reduce((a, l) => (l.on ? a - l.saves : a), full),
  );
  const { cheaper } = tickedOf(lines, done);
  const moved = new Set(
    (cuts?.parts ?? []).filter(([mask]) => mask & cheaper).map(([, p, m]) => `${cuts.projects[p]} ${cuts.models[m]}`),
  );
  // The same cuts at the price one pays: they add up there too, by themselves.
  const base = price === 1 || !done.length ? null : answerOf(world, cuts, { price: 1, cut: done });
  for (const [i, l] of lines.entries())
    if (l.on) [l.now, l.alsoNow] = base ? [base.lines[i].saves, base.lines[i].also] : [l.saves, l.also];
  const now = done.length ? (base?.now ?? written(full - total)) : 0;
  return {
    price,
    days: cuts?.days ?? null,
    today,
    full,
    total,
    now,
    n: done.length,
    cut: done,
    lines,
    moved,
    waits: !cuts,
  };
}

/** The world at that price, less what goes: only dollars change. What it was before is then what it is today. What was not used stays as it is. */
export function worldAt(world, cuts, { price, cut }) {
  const a = answerOf(world, cuts, { price, cut });
  const gone = goneOf(world, cuts, a.cut);
  const things = world.things.map((t) => {
    if (t.unit !== 'usd' || !(t.now > 0)) return t;
    const id = t.kind === 'person' ? t.uid : t.name;
    const left = (v, project) => {
      const rest = v - gone.of(t.kind, id, project);
      return rest < 0.005 && rest < v ? 0 : price * rest;
    }; // less than a cent is the rounding of the parts
    if (t.kind === 'project') return { ...t, now: left(t.now, t.name), before: t.now };
    const rows = Object.fromEntries(
      Object.entries(t.in).map(([p, r]) => [p, r[0] > 0 ? [left(r[0], world.projects[p]), r[0], ...r.slice(2)] : r]),
    );
    const now = Object.entries(t.in).reduce((sum, [p, r]) => sum + (r[0] > 0 ? rows[p][0] : 0), 0);
    return { ...t, now, before: t.now, in: rows };
  });
  const byKind = Object.fromEntries(Object.keys(world.byKind).map((k) => [k, []]));
  for (const t of things) byKind[t.kind]?.push(t);
  return {
    ...world,
    totals: { ...world.totals, cost: { ...world.totals.cost, now: a.total, before: world.totals.cost.now } },
    things,
    byKind,
  };
}

/** Whether a dot is of the thing a line is about. A project on the cheaper model is that project. */
const isOf = (n, l) => n.kind === (l.kind === 'cheaper' ? 'project' : l.kind) && n.name === l.name;
/** The largest dot of a line in a graph, or null: a server that was never called has none. */
export function dotOf(graph, l) {
  let best = null;
  for (const n of graph.nodes) if (isOf(n, l) && (!best || n.now > best.now)) best = n;
  return best;
}
/**
 * The graph of that world, in the order and the places of today's graph (base). A price alone makes no dot larger: sizes are against each other. What lost
 * a part of what it cost keeps that share of its area (left, 0 to 1); what is cut keeps nothing and is hollow (cut). From the usage one sees one dot of
 * each line one ticked, its largest, and the way to it (far): there it says what all of them cost, as the list does (whole). told: a line points at it, or it
 * is on the way there. A model whose work Sonnet does then says so.
 */
export function graphAt(graph, base, { price, lines, moved }) {
  for (const n of graph.nodes) {
    if (n.kind === 'model' && moved.has(`${n.project} ${n.name}`)) n.label += ` ${ON_SONNET}`;
    const was = base.byId.get(n.id);
    Object.assign(n, { kids: was.kids, live: was.live, counted: was.counted, left: 1 });
    if (n.unit !== 'usd' || !(was.now > 0) || n.kind === 'group') continue;
    n.left = Math.min(1, n.now / (price * was.now));
    n.cut = n.off = !(n.now > 0);
    if (n.left < 1) n.alert = false; // one did something about it
  }
  for (const l of lines) {
    const dot = graph.byId.get(dotOf(base, l)?.id);
    if (!dot) continue;
    const now = graph.nodes.reduce((a, n) => (isOf(n, l) ? a + n.now : a), 0);
    dot.whole = { ...dot, now, f: { ...dot.f, cost: { ...dot.f.cost, now } } };
    for (let n = dot; n && n.depth > 1; n = graph.byId.get(n.parent)) {
      n.told = true;
      n.far ||= Boolean(l.on);
    }
  }
  return { ...graph, links: base.links, base };
}

// ---------- the words ----------

const count = (n) => fmt(n, 'count');
const capital = (words) => words[0].toUpperCase() + words.slice(1);
/** What a project does its work on, once it goes to the cheaper model. */
export const ON_SONNET = 'on Sonnet';
/** The name of a line as a stranger reads it. */
function labelOf(l) {
  if (l.kind === 'idle') return plural(l.why.many, 'unused skill');
  if (l.kind === 'cheaper') return `${displayName(l.name)} ${ON_SONNET}`;
  return l.kind === 'skill' ? shortSkill(l.name).short : l.kind === 'project' ? displayName(l.name) : l.name;
}
/** Families of models as one says them: "Opus", "Opus and Fable". */
export const familiesOf = (names) =>
  names.length > 2 ? 'dearer models' : names.map((n) => n[0].toUpperCase() + n.slice(1)).join(' and ');
/** The one fact that decides about a line, in a few words that come from the data. price: what its dollars are at. l: a line of answerOf(). */
export function reasonOf(l, { price = 1 } = {}) {
  const { why, runs } = l;
  const each = (n) => `${fmt((price * l.usd) / n, 'usd')} each`;
  if (why.of === 'since')
    return why.often
      ? `${capital(why.often)} since ${dayWords(why.day)}`
      : `${fmt(price * why.week, 'usd')} a week since the week of ${dayWords(why.day)}`;
  if (why.of === 'said') {
    // Only the runs that were asked can say it, and there are many more: so it says how many were.
    const of = `Asked ${plural(why.m, 'run')}: ${count(why.n)}`;
    if (why.had) return `${of} ${why.had}`;
    return why.theme ? `${of} said "${why.theme}"` : `${of} said ${why.yes ? 'yes' : 'no'} to "${why.ask}"`;
  }
  if (why.of === 'often') return capital(why.words);
  if (why.of === 'cheaper') return `${fmt(price * l.usd, 'usd')} on ${familiesOf(why.from)}`;
  if (why.of === 'idle')
    return l.kind === 'server'
      ? `MCP server, loaded in ${plural(why.n, 'session')}, never called`
      : `Loaded in ${plural(why.n, 'session')}, never used`;
  if (why.of === 'sessions') return why.n > 1 ? `${count(why.n)} sessions, ${each(why.n)}` : 'Project';
  if (runs > 1) return `${count(runs)} runs, ${each(runs)}`;
  return runs === 1 ? '1 run' : l.kind === 'routine' ? 'Routine' : 'Skill';
}
/** What of a line is gone already: "$50.00 already cut with nightly". Between two amounts in whole dollars it has no cents either: nobody knows them. */
export function alsoOf(l) {
  if (!l.also) return '';
  const name = l.also.with.length === 1 ? ` with ${l.also.with[0]}` : '';
  const usd = fmt(l.also.usd, 'usd');
  return l.saves > 0 ? `${l.saves >= 100 ? usd.replace(/\.\d+$/, '') : usd} already cut${name}` : `Already cut${name}`;
}

/** Over the graph, wherever amounts show: that these are not today's. short: for a phone. */
export function signOf({ price, n }) {
  const [, , long, short] = wordsOf(price);
  return { long: n ? `${long}, ${plural(n, 'cut')}` : long, short };
}
/** What the cuts did to one thing, before what it costs today: "Cut", "Once a day", "After 2 cuts", or '' where it lost nothing. now: at that price, was: today. */
export function lostOf(a, { kind, name }, now, was) {
  if (!(written(now) < written(a.price * was))) return '';
  const l = a.lines.find((x) => x.on && x.kind === kind && x.name === name);
  return l ? (l.on === 'daily' ? 'Once a day' : 'Cut') : `After ${plural(a.n, 'cut')}`;
}
/** What the cuts win at the price one pays today, whatever the price one asks about: ['$1,163', 'saved at today’s price'], or null without a cut. */
export const savedOf = (a) => (a.n ? [fmt(a.now, 'usd'), a.price === 1 ? 'saved' : 'saved at today’s price'] : null);
/** What a screen reader hears when the price or a cut changed. */
export const heardOf = (a) =>
  a.n
    ? `After ${a.n === 1 ? 'this cut' : 'these cuts'} ${fmt(a.total, 'usd')}, ${savedOf(a).join(' ')}.`
    : `${wordsOf(a.price)[2]} ${fmt(a.full, 'usd')}.${a.price === 1 ? '' : ` Today ${fmt(a.today, 'usd')}.`}`;
/**
 * A few lines for a chat: the question, and each cut with what it saves at the price one pays, and why it is there, or what of it is gone already: so each line
 * can be worked out by hand. when: the dates of it; link: the way back to the list, with all that is ticked.
 */
export function copyOf(a, { when, link = '' } = {}) {
  const [full, today] = [a.full, a.today].map((v) => fmt(v, 'usd'));
  const small = (words) => words.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase());
  const cuts = a.cut
    .map((id) => a.lines.find((l) => l.id === lineOf(id)))
    .map((l) => {
      const how = l.on === 'daily' ? ', once a day instead' : l.kind === 'cheaper' ? ', the same tokens' : '';
      const why = alsoOf({ saves: l.now, also: l.alsoNow }) || reasonOf(l);
      return `- ${l.label}${how}: ${fmt(l.now, 'usd')} (${small(why)})`;
    });
  return [
    question(a.price),
    `${a.price === 1 ? today : `${full} instead of ${today}`}, ${when ?? plural(a.days, 'day')}, estimated at API list prices.`,
    ...(cuts.length ? ['Cut first, with what it saves today:', ...cuts] : []),
    ...(cuts.length > 1 ? [`Together ${fmt(a.now, 'usd')} of ${today}.`] : []),
    ...(link ? ['', link] : []),
  ].join('\n');
}
