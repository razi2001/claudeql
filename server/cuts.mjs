// What a team could cut first (web/what-if.mjs asks): the dearest routines and skills of a period, what speaks against each, and how
// much of the cost goes when several of them go.
//
// No dollar goes twice. A skill runs inside a routine, a skill runs as a step of another one, and all of them are in a project, a
// model and a person. So each dollar of a routine or a skill is put into one piece, and the piece names all that hold it: the routine
// it ran in, the skill that had the run, the skill used as a step of it. What some lines save together is the sum of the pieces that
// at least one of them holds, each piece once (goneOf in web/what-if.mjs): that is what would really go.
// What a thing costs is what every page says it costs, its daily tokens at list prices, and its pieces add up to that. Where a skill
// ran is read from the recorded runs, for each model: the same skill can run in a routine in fast mode, and by hand without it. Where no
// run says it, the skill counts as inside the routine of the same person, project and model: what goes together may then be a little
// less than the truth, and never more.
//
// Beside what one can stop there is the model: a project "on Sonnet" is the same tokens at the list price of Sonnet, for what Opus and
// dearer models did there. A part of each dollar stays, as with once a day. The lines compete by what goes with them, whatever they are.
//
// What was cut already is not proposed again for what it cost before: a routine that runs once a day since a week ago counts at what it
// costs since (weeks.mjs says since when), and the dollars before that day belong to no line. A project that went back to the everyday
// model has no line either (dearNow).
import { costSql, estimate, isPriced, EVERYDAY } from './prices.mjs';
import { costRows } from './cost.mjs';
import { contextReport } from './context.mjs';
import { sessionsOnce } from './runs.mjs';
import { sameSkill } from './pick.mjs';
import { weeksData } from './weeks.mjs';
import { rhythmOf as inWords } from './shifts.mjs';
import { hidden } from './hidden.mjs';

const DAY = 86400000;
const dayAgo = (n, today) => new Date(today - n * DAY).toISOString().slice(0, 10);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const sum = (list, of = (x) => x) => list.reduce((a, x) => a + of(x), 0);
const read = (text) => {
  try {
    return JSON.parse(text) ?? null;
  } catch {
    return null;
  }
};
/** Adds v to one number of a Map, or starts it. */
const add = (map, k, v) => map.set(k, (map.get(k) ?? 0) + v);
/** Less than this is what is left of a subtraction. */
const TINY = 1e-6;
/** The tokens of some rows, as estimate() takes them. */
const TOKENS =
  'SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead, SUM(cache_write) AS cacheWrite, SUM(cache_write_1h) AS cacheWrite1h';
/**
 * Opus and above: what the everyday model could do for less. Sonnet itself has no line. Haiku is for small tasks, not for all the work of a
 * project, and what it would cost is not known: it asks five times as much for a long prompt, and usage of Sonnet does not say which were long.
 */
const dear = (model) => isPriced(model) && !/sonnet|haiku/.test(model);
/** "opus" of claude-opus-5-5-fast, and of claude-3-opus. */
const family = (model) => /^claude-[\d-]*([a-z]+)/.exec(model)[1];
/** The most lines. */
export const LINES = 5;
/** A line costs at least this share of the whole, and this many dollars. */
const SHARE = 0.01,
  DOLLARS = 0.5;
/** A skill of which this share runs inside a line above it goes with that line: it is no choice of its own. */
const INSIDE = 0.8;
/** What agents answered is said from this many runs on. */
const FEW = 5;

/**
 * The dollars of one person in one project and one model, each in one piece. routines, skills: Maps of a name to its dollars. places:
 * Map of a skill to where it ran, [{ routine, step (a step of another run), skill (that had this run), share }]; a skill without
 * places ran where nobody knows. Answers [{ routine, skill, step, usd }].
 */
export function piecesOf(routines, skills, places = new Map()) {
  const out = [...routines].map(([routine, usd]) => ({ routine, skill: null, step: null, usd }));
  /** Names a skill on this many dollars of the pieces that fit. Answers what does not fit in them. */
  const fill = (as, usd, fits) => {
    for (const p of out.filter(fits)) {
      const part = Math.min(p.usd, usd);
      if (part < TINY) continue;
      p.usd -= part;
      usd -= part;
      out.push({ ...p, ...as, usd: part });
    }
    return usd;
  };
  /** The same, and what does not fit was somewhere else. */
  const put = (as, usd, fits) => {
    const rest = fill(as, usd, fits);
    if (rest >= TINY) out.push({ routine: null, skill: null, step: null, ...as, usd: rest });
  };
  const free = (p) => !p.skill && !p.step;
  for (const [skill, usd] of skills) {
    const at = places.get(skill);
    if (!at) put({ skill }, usd, (p) => p.routine && free(p));
    else for (const x of at) if (!x.step) put({ skill }, usd * x.share, (p) => p.routine === x.routine && free(p));
  }
  // The steps come when every run has its skill: they are inside those runs. A step costs no more than the run it was in, so what is too
  // much for one was in the others that used it. A run with no routine and no skill holds nothing here: there the step is a piece of its own.
  for (const [step, usd] of skills) {
    const at = (places.get(step) ?? []).filter((x) => x.step);
    const hosts = at.filter((x) => x.routine || x.skill);
    const inside = (x) => (p) => p.routine === x.routine && p.skill === x.skill && !p.step;
    const alone = sum(at, (x) => (hosts.includes(x) ? 0 : usd * x.share));
    const rest = sum(hosts, (x) => fill({ step }, usd * x.share, inside(x)));
    put({ step }, alone, () => false);
    put({ step }, rest, (p) => hosts.some((x) => inside(x)(p)));
  }
  return out.filter((p) => p.usd >= TINY);
}

/** What a recorded run cost with each model, { model: dollars }. Nothing where it does not say. */
const spentOf = (r) =>
  (r.spent ??= Object.fromEntries(
    Object.entries(read(r.models) ?? {}).map(([model, t]) => [
      model,
      estimate(model, { input: t.in, output: t.out, cacheRead: t.cr, cacheWrite: t.cw, cacheWrite1h: t.w1 }),
    ]),
  ));
/**
 * Where the skills of one person in one project ran: a function of a model and its skills (Map of a name to its dollars) that answers a
 * Map of a skill to its places (piecesOf). runs: [{ routine, skill, steps: { name: uses }, cost, models }]; all: every skill's dollars with
 * all models.
 */
function placesOf(runs, all) {
  const [ran, helped] = [new Map(), new Map()]; // a skill → the runs it had, and the runs of others that used it as a step
  const put = (map, k, r) => {
    if (map.has(k)) map.get(k).push(r);
    else map.set(k, [r]);
  };
  for (const r of runs) {
    if (r.skill) put(ran, r.skill, r);
    for (const step of Object.keys(r.steps)) if (step !== r.skill && r.steps[step] > 0) put(helped, step, r);
  }
  return (model, skills) => {
    const out = new Map();
    for (const [skill, usd] of skills) {
      const every = [ran.get(skill) ?? [], helped.get(skill) ?? []];
      if (!every[0].length && !every[1].length) continue;
      const [own, hosts] = every.map((list) => list.filter((r) => spentOf(r)[model] != null));
      const says = own.length + hosts.length > 0; // the runs name their models; else each counts with all it cost
      const weight = (r) => (says ? spentOf(r)[model] : r.cost) || TINY; // a model without a price ran somewhere too
      const [mine, others] = says ? [own, hosts] : every;
      const [had, used] = [sum(mine, weight), sum(others, (r) => r.steps[skill])];
      // Its own runs say what they cost; the rest of its dollars it used as a step of others.
      const share = others.length ? Math.min(1, had / (says ? usd : all.get(skill))) : 1;
      const at = new Map();
      const add = (r, step, part) => {
        const k = `${step}\n${r.routine}\n${step && r.skill}`;
        if (!at.has(k)) at.set(k, { step, routine: r.routine, skill: step ? r.skill : skill, share: 0 });
        at.get(k).share += part;
      };
      for (const r of mine) add(r, false, (share * weight(r)) / had);
      for (const r of others) add(r, true, ((1 - share) * r.steps[skill]) / used);
      out.set(skill, [...at.values()]);
    }
    return out;
  };
}

/** The names of what holds a piece. */
const holders = (p) =>
  [p.routine && `routine.${p.routine}`, p.skill && `skill.${p.skill}`, p.step && `skill.${p.step}`].filter(Boolean);
/**
 * The work of one person in one project and one dear model, done by the everyday model: puts next, what the same tokens cost there, on its pieces and on
 * the rest of it. A cache read is cheaper there by another share than an answer, so each piece takes the share of the innermost
 * thing that holds it, and what is around it has the rest. list: Map of the id of a thing to { usd, next }.
 */
function onEveryday(r, pieces, list) {
  const deep = (p) => (p.step ? 2 : p.skill ? 1 : 0);
  for (const p of [...pieces].sort((a, b) => deep(b) - deep(a))) {
    const id = p.ids.at(-1);
    const all = list.get(id);
    const inside = pieces.filter((x) => deep(x) > deep(p) && x.ids.includes(id));
    const usd = all.usd - sum(inside, (x) => x.usd);
    const share = usd > TINY ? (all.next - sum(inside, (x) => x.next)) / usd : all.next / all.usd;
    p.next = p.usd * Math.min(1, Math.max(0, share));
  }
  // What Claude Code reported can be other dollars than list prices say: the same share of them goes. The rest gives what the pieces do not, and where
  // that is not in it, they give more or less.
  const goes = r.usd * (1 - estimate(EVERYDAY, r) / estimate(r.model, r));
  const held = sum(pieces, (p) => p.usd - p.next);
  const rest = Math.max(0, Math.min(r.rest, goes - held));
  for (const p of pieces) p.next = p.usd - ((p.usd - p.next) * (goes - rest)) / held;
  r.next = r.rest - rest;
}
const split = (id) => {
  const i = id.indexOf('.');
  return { kind: id.slice(0, i), name: id.slice(i + 1) };
};

/**
 * today: the last day of the period; now: the day it is, which knows of a cut after a week that is over.
 * shifts: () → what changed to stay (weeks.mjs), where it is worked out already.
 * asked: lines an address names ("routine.nightly-review"): they are there however little they cost, if they cost anything.
 * Answers { days, from, lines, projects, models, people, parts, loses }:
 * - lines: [{ id, kind, name, usd, runs, daily, why }], at most LINES, first the one with which most goes. kind: routine | skill | server (loaded and
 *   never called) | idle (all skills listed and never used) | cheaper (a project on the everyday model), and project only where there is nothing else.
 *   usd: what it costs in the period, at list prices, and after a cut what it costs since, for as many days; of a cheaper line what its dear models
 *   cost, and next what the same tokens cost there. daily: what a routine would cost if whoever runs it several times a day ran it once a day, in
 *   each project, or null; then often says how often that is in words, or null.
 *   why: the one fact that decides, of { of: 'since', day, often (words, or null: then day is the Monday of its week), week (dollars) } (it was cut
 *   then), { of: 'said', n, m,
 *   had | theme | ask, yes } (n of m runs answered what nobody wants, see answersOf), { of: 'often', words } ('every hour'), { of: 'idle', n, many }
 *   (n sessions loaded it, many things in one line), { of: 'runs' }, { of: 'sessions', n }, { of: 'cheaper', from (the families of its
 *   dear models), most (they cost more than half of its last seven days) };
 * - parts: [lines, project, model, person, usd, once, next, both], disjoint: lines has bit i for lines[i], the others are indexes. What stays of it: once
 *   when its routine runs once a day, next when its project works on the everyday model, both with both. The last ones are left out where that is all of it;
 * - loses: [kind, name, lines, project, usd, once, next, both]: what every routine and every skill holds of the parts of the lines, as it goes with them.
 */
export function cutsData(
  db,
  ws,
  days,
  {
    today = Date.now(),
    now = today,
    zone = 0,
    shifts = () => weeksData(db, ws, { today: now, zone }).shifts,
    asked = [],
    names = {},
    label = (x) => x,
  } = {},
) {
  const [from, end] = [dayAgo(days - 1, today), dayAgo(-1, today)];
  const span = [ws, from, end];

  // ---------- each dollar of a routine and a skill, in one piece ----------
  const cells = new Map(); // a person in a project: { project, uid, runs, skill: Map (all models), by: Map(model → { routine, skill }) }
  const cell = (project, uid) => {
    const k = `${project}\n${uid}`;
    if (!cells.has(k)) cells.set(k, { project, uid, runs: [], skill: new Map(), by: new Map() });
    return cells.get(k);
  };
  for (const [kind, table] of [
    ['routine', 'usage_routines'],
    ['skill', 'usage_skills'],
  ]) {
    for (const r of db.all(
      `SELECT ${kind} AS name, project, user_id AS uid, model, SUM(${costSql('k.')}) AS usd, ${TOKENS} FROM ${table} k
      WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY ${kind}, project, user_id, model`,
      ...span,
    )) {
      if (!(r.usd >= TINY)) continue;
      const c = cell(r.project, r.uid);
      if (!c.by.has(r.model)) c.by.set(r.model, { routine: new Map(), skill: new Map(), list: new Map() });
      add(c.by.get(r.model)[kind], r.name, r.usd);
      c.by.get(r.model).list.set(`${kind}.${r.name}`, { usd: r.usd, next: estimate(EVERYDAY, r) });
      if (kind === 'skill') add(c.skill, r.name, r.usd);
    }
  }
  const counts = { routine: new Map(), skill: new Map() }; // how many runs
  for (const r of db.all(
    `SELECT project, user_id AS uid, routine, skill, steps, models, cost FROM runs
    WHERE workspace_id = ? AND day >= ? AND day < ? AND (routine IS NOT NULL OR skill IS NOT NULL OR length(steps) > 2)`,
    ...span,
  )) {
    const steps = r.steps.length > 2 ? read(r.steps) : null;
    r.steps = steps && !Array.isArray(steps) ? steps : {};
    cell(r.project, r.uid).runs.push(r);
    for (const kind of ['routine', 'skill']) if (r[kind]) add(counts[kind], r[kind], 1);
  }
  // Since when a routine or a skill is what it is now, by its id, and of those that were cut: { day, share (what it costs since, of what it cost in the
  // period), often, week }. named: how often it runs since then, in the words that stand beside that day everywhere.
  const [turns, past, named] = [new Map(), new Map(), new Map()];
  for (const x of cells.size ? shifts() : []) {
    if (x.kind === 'project') continue;
    const id = `${x.kind}.${x.name}`;
    if (x.day < end && x.now > 0 && x.rhythm) named.set(id, x.rhythm.now);
    if (x.day <= from) continue;
    turns.set(id, x.day);
    const usd = sum([...cells.values()], (c) => sum([...c.by.values()], (m) => m[x.kind].get(x.name) ?? 0));
    if (x.now < x.before && usd > TINY)
      past.set(id, {
        day: x.day,
        share: Math.min(1, ((x.now / 7) * days) / usd),
        often: x.rhythm?.now ?? null,
        week: x.now,
      });
  }
  const rhythm = rhythmOf(db, span, { turns, past, named, today: dayAgo(0, now) });
  const pieces = [];
  for (const { project, uid, runs, skill, by } of cells.values()) {
    const places = placesOf(runs, skill);
    for (const [model, m] of by)
      for (const p of piecesOf(m.routine, m.skill, places(model, m.skill)))
        pieces.push({ ...p, project, uid, model, ids: holders(p), next: p.usd });
  }

  // ---------- the lines ----------
  const things = new Map(); // id → { id, usd, with: Map(id → dollars they share) }
  const thing = (id, usd, o = {}) => {
    if (!things.has(id)) things.set(id, { id, ...split(id), usd: 0, with: new Map(), ...o });
    things.get(id).usd += usd;
    return things.get(id);
  };
  // All the work there is, by person, project and model.
  const all = costRows(ws, { from, to: end });
  const work = db
    .all(
      `SELECT project, user_id AS uid, model, SUM(cost) AS usd, ${TOKENS} FROM ${all.sql} m GROUP BY project, user_id, model`,
      ...all.args,
    )
    .filter((r) => r.usd > 0);
  const total = sum(work, (r) => r.usd);
  const projects = new Map();
  for (const r of work) add(projects, r.project, r.usd);
  for (const [name, usd] of projects) thing(`project.${name}`, usd);
  // What of it is in no routine and no skill goes only with its project. Where a dear model did the work, the everyday one could.
  const cellOf = (x) => JSON.stringify([x.project, x.model, x.uid]);
  const inside = Map.groupBy(pieces, cellOf);
  for (const r of work) {
    const mine = inside.get(cellOf(r)) ?? [];
    r.rest = r.usd - sum(mine, (p) => p.usd);
    r.next = r.rest;
    if (dear(r.model) && estimate(r.model, r) > 0) {
      r.dear = true;
      onEveryday(r, mine, cell(r.project, r.uid).by.get(r.model)?.list);
    }
  }
  // Of what was cut already only the part counts that it costs since.
  for (const p of pieces) {
    const share = Math.min(...p.ids.map((id) => past.get(id)?.share ?? 1));
    p.usd *= share;
    p.next *= share;
    p.once = p.routine ? p.usd * (rhythm.get(p.routine)?.keeps(p.project, p.uid) ?? 1) : p.usd;
    for (const id of p.ids) {
      const t = thing(id, p.usd);
      for (const o of p.ids) if (o !== id) add(t.with, o, p.usd);
    }
  }
  const lately = dearNow(db, ws, { from, to: dayAgo(-1, now) });
  for (const r of work) {
    const id = `cheaper.${r.project}`;
    if (!r.dear || (lately.get(r.project)?.back && !asked.includes(id))) continue;
    const mine = inside.get(cellOf(r)) ?? [];
    const usd = r.rest + sum(mine, (p) => p.usd);
    const t = thing(id, usd, { next: 0, from: new Map() });
    t.next += r.next + sum(mine, (p) => p.next);
    add(t.from, family(r.model), usd);
  }
  // What is loaded into every session and never used is read again at every request: each server for itself, the skills together.
  const context = contextReport(db, ws, days, {}, names, today);
  const [servers, never] = [context.servers, context.skills].map((l) => l.filter((s) => s.status === 'unused'));
  const marksOf = (list) => list.map(() => '?').join(',');
  const reads = Map.groupBy(
    servers.length || never.length
      ? db.all(
          `SELECT CASE kind WHEN 'server' THEN name ELSE '' END AS server, project, user_id AS uid, SUM(reads) AS reads FROM usage_context
          WHERE workspace_id = ? AND day >= ? AND day < ?
          AND (kind = 'server' AND name IN (${marksOf(servers)}) OR kind = 'skill' AND name IN (${marksOf(never)}))
          GROUP BY 1, 2, 3`,
          ...span,
          ...servers.map((s) => s.raw),
          ...never.map((s) => s.name),
        )
      : [],
    (r) => r.server,
  );
  const idle = (id, server, o) => {
    const rows = (reads.get(server) ?? [])
      .map((r) => ({ ...r, usd: r.reads * context.readUsd }))
      .filter((r) => r.usd >= TINY);
    if (rows.length)
      thing(
        id,
        sum(rows, (r) => r.usd),
        { rows, ...o },
      );
  };
  for (const s of servers) idle(`server.${s.name}`, s.raw, { sessions: s.sessions, many: 1 });
  idle('idle.skills', '', { sessions: Math.max(0, ...never.map((s) => s.sessions)), many: never.length });

  const least = Math.max(DOLLARS, total * SHARE);
  /** What goes with a line. */
  const goes = (t) => t.usd - (t.next ?? 0);
  const order = (a, b) => goes(b) - goes(a) || a.id.localeCompare(b.id);
  const sorted = [...things.values()].filter((t) => goes(t) >= 0.005).sort(order);
  const lines = sorted.filter((t) => asked.includes(t.id)).slice(0, LINES);
  const fill = (ok) => {
    for (const t of sorted) if (lines.length < LINES && goes(t) >= least && !lines.includes(t) && ok(t)) lines.push(t);
  };
  fill(
    (t) =>
      t.kind !== 'project' &&
      !(t.kind === 'skill' && lines.some((l) => order(l, t) < 0 && (t.with.get(l.id) ?? 0) >= INSIDE * t.usd)),
  );
  // Nobody stops a whole project for its price: that is said only where nothing else is.
  if (projects.size > 1 && lines.every((l) => l.kind === 'project')) fill((t) => t.kind === 'project');
  lines.sort(order);

  // ---------- what goes with which lines ----------
  const bit = new Map(lines.map((l, i) => [l.id, 1 << i]));
  const marks = (ids, { project, model }) =>
    [...ids, `project.${project}`, dear(model) ? `cheaper.${project}` : ''].reduce(
      (a, id) => a | (bit.get(id) ?? 0),
      0,
    );
  /** What stays of some dollars: with nothing done, with their routine once a day, on the everyday model where that is a line, with both. */
  const stays = (x, usd, once) => {
    const next = bit.has(`cheaper.${x.project}`) ? x.next : usd;
    return [usd, once, next, (once * next) / usd];
  };
  const more = (map, at, usd) => {
    const k = JSON.stringify(at);
    const x = map.get(k)?.usd ?? [0, 0, 0, 0];
    map.set(k, { at, usd: x.map((v, i) => v + usd[i]) });
  };
  const parts = new Map();
  const loses = new Map();
  for (const p of pieces) {
    if (p.usd < TINY) continue;
    const mark = marks(p.ids, p);
    const usd = stays(p, p.usd, p.once);
    more(parts, [mark, p.project, p.model, p.uid], usd);
    if (mark) for (const id of p.ids) more(loses, [split(id).kind, split(id).name, mark, p.project], usd);
  }
  for (const r of work)
    if (r.rest >= TINY) more(parts, [marks([], r), r.project, r.model, r.uid], stays(r, r.rest, r.rest));
  // A thing that is loaded for nothing lies evenly over all the work of a person in a project: what goes anyway takes its share of it along.
  const even = Map.groupBy(parts.values(), ({ at }) => `${at[1]}\n${at[3]}`);
  for (const l of lines)
    for (const row of l.rows ?? []) {
      const here = even.get(`${row.project}\n${row.uid}`) ?? [];
      const whole = sum(here, (x) => x.usd[0]);
      for (const { at, usd } of here) {
        const share = Math.min(1, row.usd / whole);
        more(
          parts,
          at,
          usd.map((v) => -v * share),
        );
        more(
          parts,
          [at[0] | bit.get(l.id), ...at.slice(1)],
          usd.map((v) => v * share),
        );
      }
    }

  // ---------- the answer ----------
  const daily = new Map();
  for (const p of pieces) if (p.routine) add(daily, `routine.${p.routine}`, p.once);
  // Where names are hidden, what several people did in one project with one model is one part.
  const told = hidden() ? new Map() : parts;
  if (hidden()) for (const { at, usd } of parts.values()) more(told, [...at.slice(0, 3), ''], usd);
  const why = evidence(db, ws, { lines, counts, rhythm, daily, past, lately, from, end, zone, label });
  const list = { project: [], model: [], uid: [] };
  const at = (k, v) => {
    const i = list[k].indexOf(v);
    return i >= 0 ? i : list[k].push(v) - 1;
  };
  const amounts = (x) => {
    const [usd, once, next, both] = x.usd.map(r4);
    return next < usd ? [usd, once, next, both] : once < usd ? [usd, once] : [usd];
  };
  return {
    days,
    from,
    lines: lines.map((l) => ({
      id: l.id,
      kind: l.kind,
      name: l.name,
      usd: r4(l.usd),
      ...(l.kind === 'cheaper' ? { next: r4(l.next) } : {}),
      ...why(l),
    })),
    parts: [...told.values()]
      .filter((x) => x.at[0] && x.usd[0] >= TINY)
      .map((x) => {
        const [mark, project, model, uid] = x.at;
        return [mark, at('project', project), at('model', model), at('uid', uid), ...amounts(x)];
      }),
    loses: [...loses.values()].map((x) => {
      const [kind, name, mark, project] = x.at;
      return [kind, name, mark, at('project', project), ...amounts(x)];
    }),
    projects: list.project,
    models: list.model,
    people: list.uid,
  };
}

/**
 * What each project works on now, by the last seven days it worked in: Map of its name to { back (it went back to the everyday model: the dear ones cost less than
 * half of the part of these days that they cost of all days in the span), most (they cost more than half) }.
 */
function dearNow(db, ws, span) {
  const rows = costRows(ws, span);
  const days = db.all(
    `SELECT project, day, model, SUM(cost) AS usd FROM ${rows.sql} m GROUP BY project, day, model HAVING usd > 0`,
    ...rows.args,
  );
  const part = (list) => sum(list, (r) => (dear(r.model) ? r.usd : 0)) / sum(list, (r) => r.usd);
  return new Map(
    [...Map.groupBy(days, (r) => r.project)].map(([project, all]) => {
      const since = dayAgo(6, Date.parse(all.reduce((a, r) => (r.day > a ? r.day : a), '')));
      const week = part(all.filter((r) => r.day >= since));
      return [project, { back: week < part(all) / 2, most: week > 0.5 }];
    }),
  );
}

/**
 * How often each routine runs: Map of its name to { n (runs), days, words ('every hour', or null), keeps(project, person): the share of its cost there that
 * stays when it runs once a day }. A day counts for each person and each project: two people who run it once a day do not run it twice, and what one run
 * costs is theirs. Of what was cut (past) only the runs since count. The words are those of its last change (named), else of the days that are over since
 * then (turns), when there are three: nine runs on a Monday morning are not nine a day, and one wild day is no rhythm. What runs once on most days and
 * sixty times on one has none either. once: it has no such words, and ran once on most of its days, so once a day is what it does already, whatever one day did.
 */
function rhythmOf(db, span, { turns, past, named, today }) {
  const out = new Map();
  for (const r of db.all(
    `SELECT routine AS name, project, user_id AS uid, day, SUM(runs) AS n FROM usage_routine_runs
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY routine, project, user_id, day HAVING n > 0 ORDER BY day`,
    ...span,
  )) {
    const id = `routine.${r.name}`;
    if (r.day < (past.get(id)?.day ?? '')) continue;
    if (!out.has(r.name)) out.set(r.name, { n: 0, days: 0, counts: [], each: [], by: new Map() });
    const x = out.get(r.name);
    x.each.push(r.n);
    const own = x.by.get(`${r.project}\n${r.uid}`) ?? { n: 0, days: 0 };
    for (const o of [x, own]) {
      o.n += r.n;
      o.days += 1;
    }
    x.by.set(`${r.project}\n${r.uid}`, own);
    if (r.day >= (turns.get(id) ?? '') && r.day < today) x.counts.push(r.n);
  }
  for (const [name, x] of out) {
    const steady = inWords(x.counts);
    x.words =
      named.get(`routine.${name}`) ??
      (x.counts.length >= 3 && steady.per === 'day' && steady.n >= 2 ? steady.words : null);
    x.once = !x.words && x.each.sort((a, b) => a - b)[x.each.length >> 1] <= 1;
    x.keeps = (project, uid) => {
      const own = x.by.get(`${project}\n${uid}`) ?? x;
      return own.days / own.n;
    };
  }
  return out;
}

/** The one fact that decides about a line: that it was cut already, what its agents said, how often it runs. Only what the data holds. */
function evidence(db, ws, { lines, counts, rhythm, daily, past, lately, from, end, zone, label }) {
  const uses = new Map(
    db
      .all(
        "SELECT name, SUM(uses) AS n FROM usage_tools WHERE workspace_id = ? AND kind = 'skill' AND day >= ? AND day < ? GROUP BY name",
        ws,
        from,
        end,
      )
      .map((r) => [r.name, r.n]),
  );
  const sessions = lines.some((l) => l.kind === 'project')
    ? sessionsOnce(db, ws, { from, to: end, col: 'project' })
    : new Map();
  const said = answersOf(db, ws, lines, { from, end, zone, label });
  return (l) => {
    const r = l.kind === 'routine' ? rhythm.get(l.name) : null;
    const runs = (l.kind === 'skill' ? uses.get(l.name) : r?.n) || (counts[l.kind]?.get(l.name) ?? 0); // as the page of each says it
    const often = r ? r.n / r.days >= 2 && !r.once : false;
    const was = past.get(l.id);
    const why = () => {
      if (l.rows) return { of: 'idle', n: l.sessions, many: l.many };
      if (l.from) {
        const from = [...l.from].sort((a, b) => b[1] - a[1]).map(([name]) => name);
        return { of: 'cheaper', from, most: Boolean(lately.get(l.name)?.most) };
      }
      if (was) return { of: 'since', day: was.day, often: was.often, week: was.week };
      if (said.has(l.id)) return said.get(l.id).why;
      if (often && r.words) return { of: 'often', words: r.words };
      return l.kind === 'project' ? { of: 'sessions', n: sessions.get(l.name) ?? 0 } : { of: 'runs' };
    };
    return { runs, daily: often ? r4(daily.get(l.id)) : null, ...(often ? { often: r.words } : {}), why: why() };
  };
}

/**
 * A yes/no question with the answer nobody wants, as what a run had or did: "Was there anything new to review?" and no is "had nothing new",
 * "Did you run the tests?" and no is "did not run the tests". Null where the words do not turn that simply.
 */
export function turned(question, yes) {
  const q = question.trim().replace(/[\s?]+$/, '');
  const [who, does] = [
    '(?:you|(?:this|the) (?:run|task|skill|routine|agent))',
    /^would a (smaller|cheaper) model have done\b/i,
  ];
  const there = new RegExp(
    `^(?:(?:was|were|is|are) there|did ${who} have) (?:(an?|any) |(?=anything\\b))(.+)$`,
    'i',
  ).exec(q);
  const did = new RegExp(`^did ${who} (.+)$`, 'i').exec(q);
  let out = null;
  if (yes && does.test(q)) out = `could have used a ${does.exec(q)[1].toLowerCase()} model`;
  else if (there) {
    const what = there[2].replace(/,? (?:since|during|before|after|when|while|that|which|for you)\b.*$/i, '');
    if (/^anything\b/i.test(what))
      out = `had ${yes ? 'something' : 'nothing'}${what.slice(8).replace(/^( new)\b.*$/i, '$1')}`;
    else if (yes) out = `had ${/^an?$/i.test(there[1]) ? `${there[1].toLowerCase()} ` : ''}${what}`;
    else out = /^new\b/i.test(what) ? 'had nothing new' : `had no ${what}`;
  } else if (did && !yes)
    out = `did not ${did[1]
      .replace(/\byou\b/g, 'they')
      .replace(/\byour\b/g, 'their')
      .replace(/\byourself\b/g, 'themselves')
      .replace(/\bit needed\b/g, 'they needed')}`;
  return out && out.length <= 60 ? out : null;
}

/** What a question can be about, by its conditions. One about a skill, a routine or a server may also keep to one project. */
const ABOUT = ['skill', 'routine', 'mcp', 'model', 'files', 'command', 'project'];
/**
 * What the agents of a line answered when they were asked about it, where at least half of its runs said the same: Map of a line's id to
 * { why, question, yes (the answer nobody wants), campaign (its id), at (the last of these answers) }. why: { of: 'said', n, m } with what they said, the plainest words there
 * are: had ("had nothing new"), theme (the label of what they named) or ask and yes (the question, and the answer nobody wants).
 * lines: [{ id, kind, name }]. project: only the answers from there. server/said.mjs asks the same for the note of one thing.
 */
export function answersOf(db, ws, lines, { from, end, zone, label, project = null }) {
  const same = (l, c) =>
    c.f === (l.kind === 'server' ? 'mcp' : l.kind) &&
    c.v &&
    (l.kind === 'skill' ? sameSkill(l.name, String(c.v)) : l.name.toLowerCase() === String(c.v).toLowerCase());
  // A question about one skill in checkout is not about checkout.
  const about = (l, list) =>
    list.some((c) => same(l, c)) &&
    list.every((c) => same(l, c) || !ABOUT.includes(c.f) || (c.f === 'project' && l.kind !== 'project'));
  const [since, until] = [from, end].map((d) => new Date(Date.parse(`${d}T00:00:00Z`) - zone * 60000).toISOString());
  const found = new Map(); // a line → the best there is, with its rank
  for (const q of db.all(
    "SELECT id, text, kind, good, conditions, campaign_id FROM questions WHERE workspace_id = ? AND (kind = 'yes_no' OR problems)",
    ws,
  )) {
    const line = lines.find((l) => about(l, read(q.conditions) ?? []));
    if (!line) continue;
    const runs = new Map(); // each run once, with what it said last
    let at = null;
    for (const a of db.all(
      `SELECT a.yes, a.theme, a.at, a.user_id AS uid, COALESCE(t.run, a.task_id) AS run FROM answers a
      LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id
      WHERE a.workspace_id = ? AND a.question_id = ? AND a.at >= ? AND a.at < ?${project ? ' AND COALESCE(a.project, t.project) = ?' : ''}
      ORDER BY a.at`,
      ws,
      q.id,
      since,
      until,
      ...(project ? [project] : []),
    )) {
      runs.set(`${a.uid}|${a.run}`, a);
      at = a.at;
    }
    const m = runs.size;
    if (m < FEW) continue;
    const yes = (q.good ?? 'yes') !== 'yes';
    const by = new Map();
    for (const a of runs.values()) {
      if (q.kind !== 'yes_no') {
        if (a.theme && a.theme !== 'none') add(by, a.theme, 1);
      } else if (a.yes != null && Boolean(a.yes) === yes) add(by, '', 1);
    }
    const [theme, n] = [...by].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (n * 2 < m) continue;
    const had = q.kind === 'yes_no' ? turned(q.text, yes) : null;
    const [rank, words] = had ? [0, { had }] : theme ? [1, { theme: label(theme) }] : [2, { ask: q.text, yes }];
    if (rank < (found.get(line.id)?.rank ?? 3))
      found.set(line.id, {
        rank,
        why: { of: 'said', n, m, ...words },
        question: q.text,
        yes,
        campaign: q.campaign_id,
        at,
      });
  }
  return found;
}
