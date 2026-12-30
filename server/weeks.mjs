// Week by week: what every thing cost in each of the last weeks, Monday to Sunday, and what changed to stay (shifts.mjs).
// The money is counted as the world counts it (world.mjs), so the weeks of a period add up to what the period says.
import { costSqlOf } from './prices.mjs';
import { costRows } from './cost.mjs';
import { firstDayOf } from './world.mjs';
import { computersOf } from './computers.mjs';
import { LEAST, lastingChanges } from './shifts.mjs';

const DAY = 86400000;
/** So many whole weeks at most, and the running one: they hold 90 days. A longer period has months (months.mjs). */
export const WEEKS = 13;
/** A week is drawn when so much of the last whole one was known in it, and it is told apart below the second. */
export const KNOWN = { drawn: 2 / 3, whole: 0.9 };
/**
 * What a large company does not hear of: a thing under a dollar in every week (ten calls, one answer), and the part of a thing in a project
 * under what a change must be worth (shifts.mjs). Only what is under a thousandth of the company's largest week as well: a small company
 * hears of everything.
 */
export const SMALL = {
  thing: { usd: 1, calls: 10, answers: 1 },
  inside: { usd: LEAST.usd, calls: 50, answers: 1 },
  part: 0.001,
};
const r4 = (v) => Math.round(v * 1e4) / 1e4;
/** Inside a project a figure is told to the cent: these are most of the answer. */
const r2 = (v) => Math.round(v * 100) / 100;

/** The Monday of the week a day is in ("2026-12-24"), or null for what is no day. */
export function mondayOf(day) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(day ?? '') ? Date.parse(`${day}T00:00:00Z`) : NaN;
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== day) return null;
  return addDays(day, -((new Date(t).getUTCDay() + 6) % 7));
}
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/**
 * The weeks of a workspace: { weeks, part, running, projects, total, things, shifts, connected }.
 * - weeks: their Mondays, the oldest first: at most WEEKS whole ones, then the running one, which is there even when it is empty. A first
 *   week of which only a part is known is left out, and so is one before two thirds of the company were there: of what the last whole week
 *   cost, so much must come from computers that were known in that week (computers.mjs). part: whether it was less than nine tenths.
 *   running: the last one is not over, which is always so.
 * - projects: names, in the order `in` counts them. total: what each week cost, everything in it.
 * - things: [{ kind, name, uid?, unit, w, in, runs?, byItself?, late? }], those of the world with its kinds and units, but for the smallest (SMALL).
 *   w: a figure a week; in: the same inside each project. runs: how often a skill or a routine ran. byItself: the part of a person's cost
 *   that their routines made. late: one of the computers that are missing in a week did something of it, so its weeks are parts too (part).
 * - shifts: [{ kind, name, project, day, now, before, runs, rhythm }], the lasting changes of routines, skills and projects, the strongest
 *   first, each worth LEAST (shifts.mjs) at least. now, before: dollars a week since then and before. runs: how often
 *   { now, before, per: 'day' | 'week' }, and rhythm: the same in words, 'every hour', 'stopped', 'new', where a routine has another one, or
 *   null for a side without one; both null where there is nothing to say. day: since when. Without a rhythm it is the first day of what is
 *   new (before: 0), the last day of what has ended (now: 0), and the Monday of its week of any other change: no day is known of that.
 *   earlier: { day, now, before, runs, rhythm }, where a routine had changed before: it holds for the weeks between the two days.
 * - connected: { n, day, cost } | null, the computers that are missing in a week that is drawn: how many, when the first of them connected, and
 *   what they cost in these weeks.
 */
export function weeksData(db, ws, { today = Date.now(), zone = 0 } = {}) {
  const day = new Date(today).toISOString().slice(0, 10);
  const monday = mondayOf(day);
  const end = addDays(day, 1); // a day after the reader's own waits for them
  const first = firstDayOf(db, ws).usage;
  const oldest = addDays(monday, -7 * WEEKS);
  const whole = first ? mondayOf(addDays(first, 6)) : monday; // the first Monday from which on everything is known
  const start = [oldest, whole < monday ? whole : monday].sort().pop();
  // Every day that is read: its place in the list of a lasting change, which begins on the first known day, and its week, or -1.
  const from = first && first > oldest ? (first < start ? first : start) : oldest;
  const places = new Map();
  for (let d = from; d < end; d = addDays(d, 1)) places.set(d, [places.size, Math.floor(daysBetween(start, d) / 7)]);
  const days = places.size - 1; // the whole ones: today is not over
  let [dayBefore, placeBefore] = ['', null];
  const when = (d) => (d === dayBefore ? placeBefore : (placeBefore = places.get((dayBefore = d))));
  const weeks = [];
  for (let d = start; d <= monday; d = addDays(d, 7)) weeks.push(d);
  const zeros = () => new Array(weeks.length).fill(0);

  const things = {
    project: new Map(),
    model: new Map(),
    person: new Map(),
    skill: new Map(),
    server: new Map(),
    routine: new Map(),
    theme: new Map(),
  };
  const projects = [];
  const at = new Map();
  const place = (p) => {
    if (!at.has(p)) at.set(p, projects.push(p) - 1);
    return at.get(p);
  };
  const thing = (kind, name) => {
    let t = things[kind].get(name);
    if (!t) things[kind].set(name, (t = { kind, name, w: zeros(), in: new Map() }));
    return t;
  };
  const put = (kind, name, project, w, value, c = null) => {
    if (name == null || name === '' || !value || w < 0) return;
    const t = thing(kind, name);
    t.w[w] += value;
    if (c) (t.by ??= new Set()).add(c);
    if (project == null || project === '') return;
    let row = t.in.get(project);
    if (!row) t.in.set(project, (row = zeros()));
    row[w] += value;
  };
  /** One more figure of a thing, a week each: runs, byItself. */
  const also = (kind, name, what, w, value) => {
    if (value && w >= 0) (thing(kind, name)[what] ??= zeros())[w] += value;
  };

  // ---------- the computers ----------

  const people = computersOf(db, ws, zone);
  /** One computer: since which day of the list it is known (never, once it was taken back), and what it cost each week. */
  const computers = new Map();
  const computer = (uid, machine) => {
    const u = people.get(uid);
    const own = u?.computers.find((c) => c.machine === machine);
    const key = own ? `${uid} ${machine}` : uid;
    if (!computers.has(key)) {
      const c = own ?? u ?? { from: null, here: true };
      const since = c.from ? Math.max(0, daysBetween(from, c.from)) : 0;
      computers.set(key, { ...c, uid, own: Boolean(own), since: c.here ? since : Infinity, w: zeros() });
    }
    return computers.get(key);
  };
  const looked = new Map();
  let before = { uid: null, machine: null, c: null };
  const of = (uid, machine) => {
    if (before.machine === machine && before.uid === uid) return before.c;
    let mine = looked.get(uid);
    if (!mine) looked.set(uid, (mine = new Map()));
    let c = mine.get(machine);
    if (!c) mine.set(machine, (c = computer(uid, machine)));
    before = { uid, machine, c };
    return c;
  };
  // Day by day what can change to stay, one entry for all the computers known from the same day on.
  const daily = { routine: new Map(), skill: new Map(), project: new Map() };
  const onDay = (kind, name, c, i, what, value) => {
    if (!name || !value || i >= days || c.since === Infinity) return;
    let list = daily[kind].get(name);
    if (!list) daily[kind].set(name, (list = []));
    let g = list.find((o) => o.from === c.since);
    if (!g) {
      g = { from: c.since, cost: new Float64Array(days) };
      if (kind !== 'skill') g[kind === 'project' ? 'auto' : 'runs'] = new Float64Array(days);
      list.push(g);
    }
    g[what][i] += value;
  };

  // ---------- what is read ----------

  const span = [ws, from, end];
  const total = zeros();
  const price = costSqlOf(
    db
      .all('SELECT DISTINCT model FROM usage_models WHERE workspace_id = ? AND day >= ? AND day < ?', ...span)
      .map((r) => r.model),
  );
  const rows = costRows(ws, { from, to: end, price });
  for (const r of db.all(
    `SELECT project, model, user_id AS uid, machine, day, cost AS v FROM ${rows.sql} m`,
    ...rows.args,
  )) {
    if (!r.v) continue;
    const [i, w] = when(r.day);
    const c = of(r.uid, r.machine);
    if (w >= 0) {
      total[w] += r.v;
      c.w[w] += r.v;
    }
    put('project', r.project, r.project, w, r.v, c);
    put('model', r.model, r.project, w, r.v, c);
    put('person', r.uid, r.project, w, r.v, c);
    onDay('project', r.project, c, i, 'cost', r.v);
  }
  for (const r of db.all(
    `SELECT skill AS name, project, user_id AS uid, machine, day, ${price('k.')} AS v FROM usage_skills k
    WHERE workspace_id = ? AND day >= ? AND day < ?`,
    ...span,
  )) {
    const [i, w] = when(r.day);
    const c = of(r.uid, r.machine);
    put('skill', r.name, r.project, w, r.v, c);
    onDay('skill', r.name, c, i, 'cost', r.v);
  }
  const routines = db.all(
    `SELECT routine AS name, project, user_id AS uid, machine, day, ${price('x.')} AS v FROM usage_routines x
    WHERE workspace_id = ? AND day >= ? AND day < ?`,
    ...span,
  );
  for (const r of routines) {
    const [i, w] = when(r.day);
    const c = of(r.uid, r.machine);
    put('routine', r.name, r.project, w, r.v, c);
    onDay('routine', r.name, c, i, 'cost', r.v);
    onDay('project', r.project, c, i, 'auto', r.v);
    if (things.person.has(r.uid)) also('person', r.uid, 'byItself', w, r.v);
  }
  for (const r of db.all(
    `SELECT kind = 'mcp' AS mcp, name, project, day, uses AS v FROM usage_tools
    WHERE workspace_id = ? AND day >= ? AND day < ? AND kind IN ('mcp', 'skill') AND name != ''`,
    ws,
    start,
    end,
  )) {
    const w = when(r.day)[1];
    if (r.mcp) put('server', r.name, r.project, w, r.v);
    else also('skill', r.name, 'runs', w, r.v);
  }
  const ran = db.all(
    `SELECT routine AS name, user_id AS uid, machine, day, runs AS v FROM usage_routine_runs
    WHERE workspace_id = ? AND day >= ? AND day < ?`,
    ...span,
  );
  for (const r of ran) {
    const [i, w] = when(r.day);
    if (r.name) also('routine', r.name, 'runs', w, r.v);
    onDay('routine', r.name, of(r.uid, r.machine), i, 'runs', r.v);
  }
  // The day of an answer is the reader's.
  const midnight = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - zone * 60000).toISOString();
  const said = `strftime('%Y-%m-%d', a.at, '${zone > 0 ? '+' : ''}${Math.trunc(zone)} minutes')`;
  for (const r of db.all(
    `SELECT a.theme AS name, COALESCE(a.project, t.project) AS project, ${zone ? said : 'substr(a.at, 1, 10)'} AS day, COUNT(*) AS v
    FROM answers a LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id
    WHERE a.workspace_id = ? AND a.at >= ? AND a.at < ? AND a.theme IS NOT NULL AND a.theme != 'none' GROUP BY 1, 2, 3`,
    ws,
    midnight(start),
    midnight(end),
  ))
    put('theme', r.name, r.project, when(r.day)[1], r.v);

  // ---------- which weeks are known ----------

  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const last = total.slice(0, -1).findLastIndex((v) => v > 0);
  /** How much of the last whole week came from computers that were known in week i. */
  const share = (i) => {
    if (last < 0) return 1;
    let v = 0;
    for (const c of computers.values()) if (!c.from || c.from <= weeks[i]) v += c.w[last];
    return v / total[last];
  };
  const shares = weeks.map((_, i) => (i === weeks.length - 1 ? 1 : share(i)));
  const thin = shares.findLastIndex((v) => v < KNOWN.drawn - 1e-9) + 1; // so many weeks at the beginning are not drawn
  const part = shares.map((v) => v < KNOWN.whole - 1e-9);
  const missing = [...computers.values()].filter((c) => c.from > weeks[thin] && sum(c.w.slice(thin)) > 0);
  const counted = missing.filter((c) => c.own || !missing.some((o) => o.own && o.uid === c.uid));

  // ---------- what changed to stay ----------

  /** What a week costs, of a project or of the company: of those that are over and known whole. */
  const weekOf = (project) => {
    const w = (project == null ? total : things.project.get(project)?.w) ?? [];
    const known = w.filter((_, i) => i >= thin && i < weeks.length - 1 && !part[i]);
    return known.length ? sum(known) / known.length : sum(w) / Math.max(1, w.length);
  };
  /** The project most of a thing is in: of late, or ever where it has stopped. */
  const placeOf = (kind, name) => {
    const rows = [...(things[kind].get(name)?.in ?? [])];
    for (const since of [-5, 0]) {
      const [top] = rows.map(([p, w]) => [p, sum(w.slice(since))]).sort((a, b) => b[1] - a[1]);
      if (top?.[1] > 0) return top[0];
    }
    return null;
  };
  const dayOf = (r) => when(r.day)[0];
  /** The first and the last day on which anybody used a skill or a project, of all days there are. */
  const used = (kind, name) => {
    const [table, col] = kind === 'skill' ? ['usage_skills', 'skill'] : ['usage_models', 'project'];
    const { first: begin, last: end } = db.get(
      `SELECT MIN(day) AS first, MAX(day) AS last FROM ${table} WHERE workspace_id = ? AND ${col} = ?`,
      ws,
      name,
    );
    return [begin, end].map((d) => daysBetween(from, d));
  };
  const intoWeek = daysBetween(mondayOf(from), from);
  /** The runs know which skill ran inside which routine. */
  const inside = (name) =>
    db
      .all(
        `SELECT skill AS name, user_id AS uid, machine, day, SUM(cost) AS cost FROM runs
        WHERE workspace_id = ? AND day >= ? AND day < ? AND routine = ? AND skill IS NOT NULL GROUP BY 1, 2, 3, 4`,
        ...span,
        name,
      )
      .map((r) => ({ name: r.name, from: of(r.uid, r.machine).since, i: dayOf(r), cost: r.cost }))
      .filter((r) => r.i < days);
  /** The last day on which the computers were heard of on which a routine ran last. Its cloud runs are heard of through its person. */
  const heard = (name) => {
    const mine = ran.filter((r) => r.name === name && r.v > 0);
    const until = Math.max(...mine.map(dayOf));
    const lasts = mine
      .filter((r) => dayOf(r) > until - 14)
      .map((r) => {
        const c = of(r.uid, r.machine);
        const { used, sent } = db.get(
          `SELECT (SELECT MAX(day) FROM usage_models WHERE workspace_id = $ws AND user_id = $uid AND ($m IS NULL OR machine = $m)) AS used,
          (SELECT MAX(at) FROM usage_sent WHERE workspace_id = $ws AND user_id = $uid AND ($m IS NULL OR machine = $m)) AS sent`,
          { ws, uid: r.uid, m: c.own ? r.machine : null },
        );
        const days = [used, sent && new Date(Date.parse(sent) + zone * 60000).toISOString().slice(0, 10)];
        return c.since === Infinity ? -1 : Math.max(...days.filter(Boolean).map((d) => daysBetween(from, d)));
      });
    return Math.min(...lasts);
  };
  /** The first day on which a routine would have been seen: of a cloud run, the first of all cloud runs of its person. */
  const seen = (name) => {
    const mine = ran.filter((r) => r.name === name && r.v > 0);
    const firstRun = Math.min(...mine.map(dayOf));
    const ever = db.get(
      'SELECT MIN(day) AS d FROM usage_routine_runs WHERE workspace_id = ? AND routine = ? AND runs > 0',
      ws,
      name,
    ).d;
    if (ever < from) return Infinity; // it ran before the first day that is read: it only rested
    const since = mine
      .filter((r) => dayOf(r) === firstRun)
      .map((r) => {
        const c = of(r.uid, r.machine);
        if (c.own || !r.machine.startsWith('c-')) return c.since;
        const cloud = db.get(
          "SELECT MIN(day) AS d FROM usage_days WHERE workspace_id = ? AND user_id = ? AND machine GLOB 'c-*'",
          ws,
          r.uid,
        ).d;
        return Math.max(c.since, cloud ? daysBetween(from, cloud) : 0);
      });
    return Math.max(...since);
  };

  const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((u) => [u.id, u.name]));
  const UNIT = { server: 'calls', theme: 'answers' };
  const largest = (list) => Math.max(0, ...list);
  const most = {
    usd: largest(total),
    calls: largest(weeks.map((_, i) => sum([...things.server.values()].map((t) => t.w[i])))),
  };
  const small = (w, unit, least) => {
    const top = largest(w);
    return top < least[unit] && top < SMALL.part * (most[unit] ?? 0);
  };
  const drawn = (w) => w.slice(thin);
  return {
    weeks: drawn(weeks),
    part: drawn(part),
    running: true,
    projects,
    total: drawn(total).map(r4),
    things: Object.values(things)
      .flatMap((of) => [...of.values()])
      .map((t) => ({ ...t, unit: UNIT[t.kind] ?? 'usd', w: drawn(t.w) }))
      .filter((t) => t.w.some((v) => v) && !small(t.w, t.unit, SMALL.thing))
      .map((t) => ({
        kind: t.kind,
        name: t.kind === 'person' ? (names.get(t.name) ?? 'Someone') : t.name,
        ...(t.kind === 'person' ? { uid: t.name } : {}),
        unit: t.unit,
        w: t.w.map(r4),
        in: Object.fromEntries(
          [...t.in]
            .map(([p, w]) => [p, drawn(w)])
            .filter(([, w]) => w.some((v) => v) && !small(w, t.unit, SMALL.inside))
            .map(([p, w]) => [place(p), w.map(r2)]),
        ),
        ...(t.runs ? { runs: drawn(t.runs) } : {}),
        ...(missing.some((c) => t.by?.has(c)) ? { late: true } : {}),
        // What it cost can be what Claude Code reported, and a routine is counted at list prices: never more than all of it.
        ...(t.byItself ? { byItself: drawn(t.byItself).map((v, i) => r4(Math.min(v, t.w[i]))) } : {}),
      }))
      .sort((a, b) => sum(b.w) - sum(a.w) || a.name.localeCompare(b.name)),
    shifts: lastingChanges({
      ...{ things: daily, days, dayOf: (i) => addDays(from, i) },
      ...{ placeOf, weekOf, inside, used, heard, seen, monday: (i) => i - ((i + intoWeek) % 7) },
    }),
    connected: counted.length
      ? {
          n: counted.length,
          day: counted.map((c) => c.day).sort()[0],
          cost: r2(sum(missing.map((c) => sum(c.w.slice(thin))))),
        }
      : null,
  };
}
