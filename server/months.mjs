// Month by month: what every thing cost in each of the last months of the calendar, for the bars of a long period. Written as the weeks are (weeks.mjs), so
// that one drawing does for both, and counted as the world counts (world.mjs). The database adds the days up: a year of them is never read one by one.
import { costSqlOf } from './prices.mjs';
import { costRows } from './cost.mjs';
import { firstDayOf } from './world.mjs';
import { computersOf, rowsOf } from './computers.mjs';
import { KNOWN, SMALL, addDays, daysBetween } from './weeks.mjs';

/** So many whole months at most, and the running one. */
export const MONTHS = 12;
const r2 = (v) => Math.round(v * 100) / 100;
const sum = (list) => list.reduce((a, b) => a + b, 0);
const UNIT = { server: 'calls', theme: 'answers' };

/** The first day of the month n months after the one a day is in. */
const monthStart = (day, n = 0) => {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
};

/**
 * The months of a workspace: { by: 'month', weeks, part, running, projects, total, things }.
 * - weeks: the months ('2026-11'), the oldest first, the running one last. A month at the beginning of which less than two thirds was known is left out:
 *   of what the last whole month cost, so much must come from computers known all of that month, each counted for the part of it in which it was. part:
 *   whether it was less than nine tenths.
 * - projects, total, things: as in weeksData(), a figure a month. No runs and no lasting changes: those are told by the weeks.
 */
export function monthsData(db, ws, { today = Date.now(), zone = 0 } = {}) {
  const day = new Date(today).toISOString().slice(0, 10);
  const end = addDays(day, 1); // a day after the reader's own waits for them
  const first = firstDayOf(db, ws).usage ?? day;
  const start = [monthStart(day, -MONTHS), monthStart(first)].sort()[1];
  const months = [];
  for (let d = start; d <= day; d = monthStart(d, 1)) months.push(d.slice(0, 7));
  const last = months.length - 1;
  const at = new Map(months.map((m, i) => [m, i]));
  // On the last day of a month a computer ahead of UTC can be in the next one already: its rows are of the running month.
  const slot = (m) => at.get(m) ?? last;
  const zeros = () => new Array(months.length).fill(0);

  const things = new Map();
  const projects = [];
  const places = new Map();
  const place = (p) => {
    if (!places.has(p)) places.set(p, projects.push(p) - 1);
    return places.get(p);
  };
  const thing = (kind, name) => {
    const id = `${kind}:${name}`;
    if (!things.has(id)) things.set(id, { kind, name, w: zeros(), in: new Map() });
    return things.get(id);
  };
  const put = (kind, name, project, m, value, late = false) => {
    if (name == null || name === '' || !value) return;
    const t = thing(kind, name);
    const i = slot(m);
    t.w[i] += value;
    if (late) t.late = true;
    if (project == null || project === '') return;
    if (!t.in.has(project)) t.in.set(project, zeros());
    t.in.get(project)[i] += value;
  };

  // ---------- which months are known ----------

  const span = [ws, start, end];
  const price = costSqlOf(
    db
      .all('SELECT DISTINCT model FROM usage_models WHERE workspace_id = ? AND day >= ? AND day < ?', ...span)
      .map((r) => r.model),
  );
  const computers = [...computersOf(db, ws, zone).values()].flatMap((u) =>
    u.computers.length ? u.computers : [{ uid: u.uid, machine: null, from: u.from }],
  );
  const lateOnes = computers.filter((c) => c.from > start);
  const theirs = lateOnes.length ? rowsOf(lateOnes) : null;
  const late = theirs ? `MAX(${theirs.sql('')})` : '0';
  const flag = theirs ? [theirs.arg] : [];
  /** What each of them cost in the last whole month: by how much of it a month is known. */
  const cost = new Map();
  if (last > 0)
    for (const r of db.all(
      `SELECT user_id AS uid, machine, SUM(${price('m.')}) AS v FROM usage_models m
      WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY user_id, machine`,
      ws,
      `${months[last - 1]}-01`,
      `${months[last]}-01`,
    ))
      cost.set(`${r.uid} ${r.machine}`, r.v);
  const whole = sum([...cost.values()]);
  /** How much of a month is missing: of each late computer the days before it was known. */
  const share = (i) => {
    if (i === last) return 1;
    const from = `${months[i]}-01`;
    const next = monthStart(from, 1);
    const days = daysBetween(from, next);
    const before = (known) => Math.min(1, Math.max(0, daysBetween(from, known)) / days);
    const all = before(first);
    if (!(whole > 0)) return 1 - all;
    const gone = sum(lateOnes.map((c) => (cost.get(`${c.uid} ${c.machine ?? ''}`) ?? 0) * before(c.from)));
    return 1 - Math.max(all, gone / whole);
  };
  const shares = months.map((_, i) => share(i));
  const thin = shares.findLastIndex((v) => v < KNOWN.drawn - 1e-9) + 1;
  const part = shares.map((v) => v < KNOWN.whole - 1e-9);

  // ---------- what is read ----------

  const total = zeros();
  const month = 'substr(day, 1, 7)';
  const rows = costRows(ws, { from: start, to: end, price });
  for (const r of db.all(
    `SELECT project, model, user_id AS uid, ${month} AS m, ${late} AS late, SUM(cost) AS v FROM ${rows.sql} m GROUP BY 1, 2, 3, 4`,
    ...flag,
    ...rows.args,
  )) {
    if (!r.v) continue;
    total[slot(r.m)] += r.v;
    put('project', r.project, r.project, r.m, r.v, r.late);
    put('model', r.model, r.project, r.m, r.v, r.late);
    put('person', r.uid, r.project, r.m, r.v, r.late);
  }
  for (const r of db.all(
    `SELECT skill AS name, project, ${month} AS m, ${late} AS late, SUM(${price('k.')}) AS v FROM usage_skills k
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY 1, 2, 3`,
    ...flag,
    ...span,
  ))
    put('skill', r.name, r.project, r.m, r.v, r.late);
  const byItself = new Map();
  for (const r of db.all(
    `SELECT routine AS name, project, user_id AS uid, ${month} AS m, ${late} AS late, SUM(${price('x.')}) AS v FROM usage_routines x
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY 1, 2, 3, 4`,
    ...flag,
    ...span,
  )) {
    put('routine', r.name, r.project, r.m, r.v, r.late);
    if (!byItself.has(r.uid)) byItself.set(r.uid, zeros());
    byItself.get(r.uid)[slot(r.m)] += r.v;
  }
  for (const r of db.all(
    `SELECT name, project, ${month} AS m, ${late} AS late, SUM(uses) AS v FROM usage_tools
    WHERE workspace_id = ? AND day >= ? AND day < ? AND kind = 'mcp' GROUP BY 1, 2, 3`,
    ...flag,
    ...span,
  ))
    put('server', r.name, r.project, r.m, r.v, r.late);
  // The day of an answer is the reader's.
  const midnight = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - zone * 60000).toISOString();
  const said = `strftime('%Y-%m', a.at, '${zone < 0 ? '' : '+'}${Math.trunc(zone)} minutes')`;
  for (const r of db.all(
    `SELECT a.theme AS name, COALESCE(a.project, t.project) AS project, ${said} AS m, COUNT(*) AS v
    FROM answers a LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id
    WHERE a.workspace_id = ? AND a.at >= ? AND a.at < ? AND a.theme IS NOT NULL AND a.theme != 'none' GROUP BY 1, 2, 3`,
    ws,
    midnight(start),
    midnight(end),
  ))
    put('theme', r.name, r.project, r.m, r.v);

  // ---------- the answer ----------

  const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((u) => [u.id, u.name]));
  const drawn = (w) => w.slice(thin);
  const most = {
    usd: Math.max(0, ...total),
    calls: Math.max(
      0,
      ...months.map((_, i) => sum([...things.values()].filter((t) => t.kind === 'server').map((t) => t.w[i]))),
    ),
  };
  const small = (w, unit, least) => {
    const top = Math.max(0, ...w);
    return top < least[unit] && top < SMALL.part * (most[unit] ?? 0);
  };
  return {
    by: 'month',
    weeks: drawn(months),
    part: drawn(part),
    running: true,
    projects,
    total: drawn(total).map(r2),
    things: [...things.values()]
      .map((t) => ({ ...t, unit: UNIT[t.kind] ?? 'usd', w: drawn(t.w) }))
      .filter((t) => t.w.some((v) => v) && !small(t.w, t.unit, SMALL.thing))
      .map((t) => ({
        kind: t.kind,
        name: t.kind === 'person' ? (names.get(t.name) ?? 'Someone') : t.name,
        ...(t.kind === 'person' ? { uid: t.name } : {}),
        unit: t.unit,
        w: t.w.map(r2),
        in: Object.fromEntries(
          [...t.in]
            .map(([p, w]) => [p, drawn(w)])
            .filter(([, w]) => w.some((v) => v) && !small(w, t.unit, SMALL.inside))
            .map(([p, w]) => [place(p), w.map(r2)]),
        ),
        ...(t.late ? { late: true } : {}),
        ...(t.kind === 'person' && byItself.has(t.name)
          ? { byItself: drawn(byItself.get(t.name)).map((v, i) => r2(Math.min(v, t.w[i]))) }
          : {}),
      }))
      .sort((a, b) => sum(b.w) - sum(a.w) || a.name.localeCompare(b.name)),
  };
}
