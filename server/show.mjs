// Runs a SHOW query: turns it into SQL over one workspace's usage tables and returns columns and rows.
// Every table and column name here comes from the fixed lists below; what a person or an agent wrote only ever reaches SQL as a bound value.
import { costSql, isPriced } from './prices.mjs';
import { costRows } from './cost.mjs';
import { findNames, unknownName } from './names.mjs';
import { sessionsSql } from './runs.mjs';
import { HIDDEN, aboutPeople } from './hidden.mjs';
import { MEASURES, DIMENSIONS, MAX_HOUR_DAYS, cleanShow, planShow, toShow } from '../web/show.mjs';

const TOK = 'x.input + x.output + x.cache_read + x.cache_write';
const TOKENS = {
  tokens: TOK,
  input: 'x.input',
  output: 'x.output',
  cache_read: 'x.cache_read',
  cache_write: 'x.cache_write',
};
/** An hour as rows carry it: 2026-12-17T14. */
const HOUR = "x.day || 'T' || printf('%02d', x.hour)";
/** Where measures are read from. sum: the expression added up for each measure. dims: the splits this table has besides the common ones. */
const SOURCES = {
  // Its rows come from cost.mjs costRows.
  usage: { table: 'usage', sum: { cost: 'x.cost', ...TOKENS }, dims: { model: 'x.model' } },
  skill_cost: {
    table: 'usage_skills',
    sum: { cost: costSql('x.'), ...TOKENS },
    dims: { model: 'x.model', skill: 'x.skill' },
  },
  work: {
    table: 'usage_days',
    sum: {
      sessions: 'x.sessions',
      minutes: 'x.minutes',
      tool_calls: 'x.tool_calls',
      edits: 'x.edits',
      commands: 'x.commands',
      errors: 'x.errors',
    },
    dims: {},
  },
  tools: { table: 'usage_tools', sum: { uses: 'x.uses' }, dims: { skill: 'x.name', mcp: 'x.name' } },
  routine_cost: {
    table: 'usage_routines',
    sum: { cost: costSql('x.'), ...TOKENS },
    dims: { model: 'x.model', routine: 'x.routine' },
  },
  routine_runs: {
    table: 'usage_routine_runs',
    sum: { runs: 'x.runs', minutes: 'x.minutes' },
    dims: { routine: 'x.routine' },
  },
  skill_time: { table: 'usage_skill_time', sum: { seconds: 'x.seconds' }, dims: { skill: 'x.skill' } },
  // One row per run of a skill, or per session that used none.
  runs_log: {
    table: 'runs',
    sum: {
      runs: '1',
      minutes: 'x.minutes',
      tool_calls: 'x.tool_calls',
      edits: 'x.edits',
      commands: 'x.commands',
      errors: 'x.errors',
      turns: 'x.turns',
      subagents: 'x.subagents',
    },
    dims: { skill: 'x.skill' },
  },
  hours: { table: 'usage_hours', sum: { cost: costSql('x.'), ...TOKENS }, dims: { model: 'x.model', hour: HOUR } },
  hour_work: {
    table: 'usage_hour_work',
    sum: { minutes: 'x.minutes', tool_calls: 'x.tool_calls', errors: 'x.errors' },
    dims: { hour: HOUR },
  },
};
/** Splits every table has. A week is named by its Monday. */
const COMMON = { day: 'x.day', week: "date(x.day, 'weekday 0', '-6 days')", person: 'x.user_id', project: 'x.project' };

export const DEFAULT_DAYS = 30;
const MAX_ROWS = 500;
// A split by time and something else: 90 days of 13 names, or 14 days of hours, do not fit in 500 rows.
const MAX_TIME_ROWS = 2000;
/** The name of what a split by time leaves out, added up. */
const OTHER = 'Other';
const HOUR_MS = 3600000;
const hourOf = (ms) => new Date(ms).toISOString().slice(0, 13);
const SEP = '\u0001';
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86400000;
const mondayOf = (day) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return dayOf(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS);
};

/**
 * q: a query as parseShow or cleanShow returns it. days: the period when the query names none.
 * grain 'hour': a query split by day is read by hour instead, when all it asks for is known per hour.
 * before: a day the period stops short of, for the same total over an earlier period.
 * ids: true adds `uid` to the rows split by person: two people can have one name.
 * notes: true says what a reader of the bare figures cannot see: how much of the usage the recorded runs cover.
 * alone: true reads a model named in full without its requests that cost more, as a page about that one row does (names.mjs).
 * Returns { ql, days, from, columns: [{ key, label, type, unit? }], rows: [{ key: value }] }, with hourly: true when it is split by hour, and
 * - note: what to know before reading it, such as a name nobody knows here;
 * - total: split by day or week, the first measure over the `days` days asked. Sessions that lasted two days count once in it, and a week
 *   that began before the period counts only its days inside;
 * - partial: true on the row of a week that is not over. A split by week starts on a Monday, so its first week is whole: from is that Monday;
 * - unpriced: the models without a known price in it, which its cost leaves out. A row of such a model has priced: false.
 */
export function runShow(
  db,
  ws,
  query,
  {
    days: fallback = DEFAULT_DAYS,
    today = Date.now(),
    grain = null,
    before = null,
    ids: withIds = false,
    notes: withNotes = false,
    alone = false,
  } = {},
) {
  const asked = cleanShow(query);
  if (aboutPeople(asked)) throw new Error(HIDDEN);
  let q = asked;
  if (grain === 'hour' && q.by.includes('day')) {
    try {
      q = cleanShow({ ...q, by: q.by.map((d) => (d === 'day' ? 'hour' : d)) });
    } catch {
      /* not known per hour: it stays by day */
    }
  }
  const hourly = q.by.includes('hour');
  const plan = planShow(q);
  const days = hourly ? Math.min(q.days ?? fallback, MAX_HOUR_DAYS) : (q.days ?? fallback);
  const asks = dayOf(today - (days - 1) * DAY_MS);
  const from = q.by.includes('week') ? mondayOf(asks) : asks;
  const end = dayOf(today + DAY_MS); // a day after the reader's own waits for them
  const notes = [];
  const kind = q.by.includes('mcp') || q.where.some((w) => w.f === 'mcp') ? 'mcp' : 'skill';

  // Names in a filter become ids once, for every table.
  const ids = (sql, v) => db.all(sql, ws, v.toLowerCase(), v, v.toLowerCase()).map((r) => r.id);
  const people = (v) =>
    ids('SELECT id FROM users WHERE workspace_id = ? AND (lower(name) = ? OR id = ? OR lower(email) = ?)', v);
  const teams = (v) =>
    ids('SELECT id FROM teams WHERE workspace_id = ? AND (lower(name) = ? OR id = ? OR lower(name) = ?)', v);
  const found = new Map();
  for (const { f, v } of q.where) {
    const list = f === 'person' ? people(v) : f === 'team' ? teams(v) : findNames(db, ws, f, v, alone);
    found.set(`${f}=${v}`, list);
    if (!list.length) notes.push(unknownName(db, ws, f, v));
  }
  const marks = (n) => Array.from({ length: n }, () => '?').join(',');

  const bySource = new Map();
  q.measures.forEach((m, i) => bySource.set(plan[i], [...(bySource.get(plan[i]) ?? []), m]));

  const merged = new Map();
  const unpriced = new Set();
  let total = null;
  for (const [name, measures] of bySource) {
    const src = SOURCES[name];
    const col = (d) => src.dims[d] ?? COMMON[d];
    const where = ['x.workspace_id = ?', 'x.day >= ?', 'x.day < ?'];
    const args = [ws, from, before && before < end ? before : end];
    if (name === 'tools') {
      where.push('x.kind = ?');
      args.push(kind);
    }
    // A session that used no skill is a run with no skill: it has no row of its own in a split by skill.
    if (name === 'runs_log' && q.by.includes('skill')) where.push('x.skill IS NOT NULL');
    for (const { f, v } of q.where) {
      const list = found.get(`${f}=${v}`);
      if (!list.length) {
        where.push('0');
        continue;
      }
      if (f === 'person' || f === 'team') {
        where.push(
          f === 'person'
            ? `x.user_id IN (${marks(list.length)})`
            : `x.user_id IN (SELECT user_id FROM team_members WHERE team_id IN (${marks(list.length)}))`,
        );
      } else where.push(`${col(f)} IN (${marks(list.length)})`);
      args.push(...list);
    }
    const dims = q.by.map((d, i) => `${col(d)} AS d${i}`);
    const group = q.by.length ? ` GROUP BY ${q.by.map((_, i) => `d${i}`).join(', ')}` : '';
    const cost = name === 'usage' ? costRows(ws, { from, to: args[2] }) : null;
    const table = cost?.sql ?? src.table;
    const read = (sums, names) => {
      for (const r of db.all(
        `SELECT ${[...dims, ...sums].join(', ')} FROM ${table} x WHERE ${where.join(' AND ')}${group}`,
        ...(cost?.args ?? []),
        ...args,
      )) {
        const key = q.by.map((_, i) => r[`d${i}`] ?? '').join(SEP);
        if (!merged.has(key))
          merged.set(
            key,
            Object.fromEntries([...q.by.map((d, i) => [d, r[`d${i}`] ?? '']), ...q.measures.map((m) => [m, 0])]),
          );
        for (const m of names) merged.get(key)[m] = r[`m_${m}`] ?? 0;
      }
    };
    read(
      measures.map((m) => `SUM(${src.sum[m]}) AS m_${m}`),
      measures,
    );
    // usage_days counts a session once per day and project, so its sum counts one that lasted two days twice. The runs know each session.
    if (name === 'work' && measures.includes('sessions')) {
      for (const r of merged.values()) r.sessions = 0;
      const once = sessionsSql(ws, {
        where: where.join(' AND '),
        args,
        cols: dims,
        names: q.by.map((_, i) => `d${i}`),
      });
      for (const r of db.all(once.sql, ...once.args)) {
        const row = merged.get(q.by.map((_, i) => r[`d${i}`] ?? '').join(SEP));
        if (row) row.sessions = r.n ?? 0;
      }
    }
    const span = [ws, asks, end];
    if (q.by.some((d) => DIMENSIONS[d].time) && !hourly && measures.includes(q.measures[0])) {
      if (q.measures[0] === 'sessions') {
        const once = sessionsSql(ws, {
          where: where.join(' AND '),
          args: [...span, ...args.slice(3)],
          cols: ["'all' AS k"],
          names: ['k'],
        });
        total = db.get(once.sql, ...once.args)?.n ?? 0;
      } else if (q.by.includes('week')) {
        total =
          db.get(
            `SELECT SUM(${src.sum[q.measures[0]]}) AS v FROM ${table} x WHERE ${where.join(' AND ')}`,
            ...(cost?.args ?? []),
            ...span,
            ...args.slice(3),
          ).v ?? 0;
        if (q.measures[0] === 'cost') total = Math.round(total * 1e4) / 1e4;
      }
    }
    // Tokens of a model without a known price cost something nobody knows: the cost says so.
    if (measures.includes('cost') && src.dims.model) {
      for (const r of db.all(
        `SELECT x.model AS model, SUM(${TOK}) AS n, SUM(${src.sum.cost}) AS cost FROM ${table} x WHERE ${where.join(' AND ')} GROUP BY x.model`,
        ...(cost?.args ?? []),
        ...args,
      )) {
        if (r.n > 0 && !r.cost && !isPriced(r.model)) unpriced.add(r.model);
      }
    }
  }

  /** What the recorded runs cover of the usage, when some of the measures come from them alone; null when that is nearly all of it. */
  const covered = () => {
    const from1 = bySource.get('runs_log');
    if (!from1) return null;
    const u = costRows(ws, { from, to: end });
    const all = db.get(`SELECT SUM(cost) AS v FROM ${u.sql} x`, ...u.args).v ?? 0;
    const some =
      db.get('SELECT SUM(cost) AS v FROM runs WHERE workspace_id = ? AND day >= ? AND day < ?', ws, from, end).v ?? 0;
    if (!(all > 0) || some >= 0.95 * all) return null;
    const usd = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
    const list = from1.length > 1 ? `${from1.slice(0, -1).join(', ')} and ${from1.at(-1)}` : from1[0];
    const skill = q.by.includes('skill') || q.where.some((w) => w.f === 'skill');
    const many = from1.length > 1 || from1[0].endsWith('s');
    const counts = `${list} ${skill ? 'per skill ' : ''}${many ? 'count' : 'counts'} only those.`;
    return `Sessions recorded one by one: ${usd(some)} of ${usd(all)}. ${counts}`;
  };

  let rows = [...merged.values()];
  const first = q.measures[0];
  const time = q.by.find((d) => DIMENSIONS[d].time);
  const others = q.by.filter((d) => d !== time);
  // A lone split by hour gets every hour of the period up to this one, so a chart has no holes.
  if (hourly && !others.length) {
    const have = new Map(rows.map((r) => [r.hour, r]));
    // Machines send their local hour, which can be ahead of this server's.
    const last = [hourOf(today), ...have.keys()].sort().pop();
    rows = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); hourOf(t) <= last; t += HOUR_MS) {
      rows.push(have.get(hourOf(t)) ?? { hour: hourOf(t), ...Object.fromEntries(q.measures.map((m) => [m, 0])) });
    }
  } else if (time && !others.length) {
    // The same for a lone split by day or week.
    const have = new Map(rows.map((r) => [r[time], r]));
    // Machines send their local day, which can be a day ahead of this server's.
    const last = [before ? dayOf(Date.parse(before) - DAY_MS) : dayOf(today), ...have.keys()].sort().pop();
    rows = [];
    const step = time === 'week' ? 7 : 1;
    for (let t = Date.parse(`${from}T00:00:00Z`); dayOf(t) <= last; t += step * DAY_MS) {
      rows.push(have.get(dayOf(t)) ?? { [time]: dayOf(t), ...Object.fromEntries(q.measures.map((m) => [m, 0])) });
    }
  } else if (time) {
    // A split by time and something else: TOP keeps the biggest of the something else, over the whole period.
    // With no TOP the rest is added up as Other, so the chart holds the same total as the list beside it.
    const total = new Map();
    for (const r of rows) total.set(r[others[0]], (total.get(r[others[0]]) ?? 0) + r[first]);
    const keep = new Set(
      [...total]
        .sort((a, b) => b[1] - a[1])
        .slice(0, q.top ?? 12)
        .map(([k]) => k),
    );
    if (!q.top && total.size > keep.size) {
      const rest = new Map();
      for (const r of rows) {
        if (keep.has(r[others[0]])) continue;
        const o = rest.get(r[time]) ?? {
          ...r,
          [others[0]]: OTHER,
          ...Object.fromEntries(q.measures.map((m) => [m, 0])),
        };
        for (const m of q.measures) o[m] += r[m];
        rest.set(r[time], o);
      }
      rows = rows.filter((r) => keep.has(r[others[0]])).concat([...rest.values()]);
      keep.add(OTHER);
    }
    rows = rows
      .filter((r) => keep.has(r[others[0]]))
      .sort((a, b) =>
        a[time] < b[time]
          ? -1
          : a[time] > b[time]
            ? 1
            : (total.get(b[others[0]]) ?? 0) - (total.get(a[others[0]]) ?? 0),
      );
  } else {
    rows.sort((a, b) => b[first] - a[first]);
    if (q.top) rows = rows.slice(0, q.top);
  }
  // Rows in time order are cut at the old end: the newest days are the ones a person looks at.
  const max = hourly || (time && others.length) ? MAX_TIME_ROWS : MAX_ROWS;
  rows = time ? rows.slice(-max) : rows.slice(0, max);

  if (q.by.includes('person')) {
    const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((u) => [u.id, u.name]));
    for (const r of rows) {
      if (withIds) r.uid = r.person;
      r.person = r.person === OTHER ? OTHER : (names.get(r.person) ?? 'Someone');
    }
  }
  if (unpriced.size && q.by.includes('model')) for (const r of rows) if (unpriced.has(r.model)) r.priced = false;
  if (time === 'week') {
    const now = mondayOf(dayOf(today + 1000)); // the last second of a Sunday: that week is over
    for (const r of rows) if (r.week === now && !before) r.partial = true;
  }
  if (withNotes) {
    const said = covered();
    if (said) notes.push(said);
  }
  for (const r of rows) if ('cost' in r) r.cost = Math.round(r.cost * 1e4) / 1e4;

  return {
    // ql stays the line as it was asked, also when grain turned its days into hours.
    ql: toShow(asked),
    days,
    from,
    ...(hourly ? { hourly: true } : {}),
    ...(total != null ? { total } : {}),
    ...(unpriced.size ? { unpriced: [...unpriced].sort() } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
    columns: [
      ...q.by.map((d) => ({
        key: d,
        label: DIMENSIONS[d].label,
        type: 'split',
        ...(DIMENSIONS[d].time ? { time: true } : {}),
      })),
      ...q.measures.map((m) => ({ key: m, label: MEASURES[m].label, type: 'measure', unit: MEASURES[m].unit })),
    ],
    rows,
  };
}
