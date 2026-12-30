// Runs: one row per stretch of a session, from the moment a skill took it over to the next such moment or the end.
// A session that used no skill is one run with no skill. Reading only: the usage route writes them.
import { numStats } from './campaigns.mjs';
import { findNames, unknownName } from './names.mjs';

const DAY_MS = 86400000;
/** The ways to sort a list of runs, the most first. */
export const SORTS = { cost: 'x.cost', errors: 'x.errors', minutes: 'x.minutes' };
const json = (v) => {
  try {
    return JSON.parse(v) ?? {};
  } catch {
    return {};
  }
};
const money = (v) => Math.round(v * 1e4) / 1e4;
const asRun = (r) => ({
  id: r.id,
  session: r.session,
  person: { id: r.user_id, name: r.person ?? 'Someone' },
  project: r.project,
  skill: r.skill,
  routine: r.routine,
  start: r.start_at,
  end: r.end_at,
  minutes: r.minutes,
  turns: r.turns,
  tool_calls: r.tool_calls,
  edits: r.edits,
  commands: r.commands,
  errors: r.errors,
  interrupts: r.interrupts,
  subagents: r.subagents,
  compactions: r.compactions,
  tokens: r.tokens,
  sub_tokens: r.sub_tokens,
  cost: money(r.cost),
  models: json(r.models),
  steps: json(r.steps),
  mcps: json(r.mcps),
  remote: r.remote ?? null,
});

/**
 * The one way to count sessions: SQL for { sql, args } with a row per group and `n`, each session once in it.
 * A machine's runs know each session, so they count from its first run on. The days before that run have only their own counts,
 * which are added up. where, args: the filters, on columns with the prefix x (workspace_id must be one of them).
 * cols: the columns to group by, on x, such as "x.project AS k"; empty for one total. names: their names in the answer.
 */
export function sessionsSql(ws, { where, args, cols = [], names = [] }) {
  const pick = cols.length ? `${cols.join(', ')}, ` : '';
  const by = names.length ? ` GROUP BY ${names.join(', ')}` : '';
  return {
    args: [ws, ...args, ...args],
    sql: `WITH began AS MATERIALIZED (SELECT user_id, machine, MIN(day) AS day FROM runs WHERE workspace_id = ? GROUP BY user_id, machine)
      SELECT ${[...names, 'SUM(n) AS n'].join(', ')} FROM (
        SELECT ${pick}COUNT(DISTINCT x.user_id || '|' || x.session) AS n FROM runs x WHERE ${where}
          AND EXISTS (SELECT 1 FROM usage_days y WHERE y.workspace_id = x.workspace_id AND y.user_id = x.user_id
          AND y.machine = x.machine AND y.day = x.day)${by}
        UNION ALL SELECT ${pick}SUM(x.sessions) AS n FROM usage_days x LEFT JOIN began b ON b.user_id = x.user_id AND b.machine = x.machine
          WHERE ${where} AND (b.day IS NULL OR x.day < b.day)${by})${by}`,
  };
}

/**
 * Sessions from day `from` (to `to`, excluded), each once, per value of `col` (user_id or project; null: one total under 'all').
 * A session on two days counts once; in two projects, once in each. where/args narrow both tables (columns unprefixed).
 */
export function sessionsOnce(db, ws, { from, to = null, col = null, where = '', args = [] }) {
  const q = sessionsSql(ws, {
    where: `x.workspace_id = ? AND x.day >= ?${to ? ' AND x.day < ?' : ''}${where ? ` AND ${where.replace(/(?<![.\w])(user_id|project)\b/g, 'x.$1')}` : ''}`,
    args: [ws, from, ...(to ? [to] : []), ...args],
    cols: [`${col ? `x.${col}` : "'all'"} AS k`],
    names: ['k'],
  });
  return new Map(db.all(q.sql, ...q.args).map((r) => [r.k, r.n]));
}

/**
 * The same of two periods that meet, in one reading: [this one, the one before], each { all, project, user_id }: a number and two maps. For a year the
 * runs are read once, not six times. prev, from, to: the first day of the one before and of this one, and the day after the last.
 */
export function sessionsTwice(db, ws, { prev, from, to }) {
  const out = [0, 1].map(() => ({ all: 0, project: new Map(), user_id: new Map() }));
  const days = 'x.workspace_id = ? AND x.day >= ? AND x.day < ?';
  for (const r of db.all(
    `WITH began AS MATERIALIZED (SELECT user_id, machine, MIN(day) AS day FROM runs WHERE workspace_id = ? GROUP BY user_id, machine),
      had AS MATERIALIZED (SELECT user_id, machine, day FROM usage_days x WHERE ${days} GROUP BY 1, 2, 3),
      s AS MATERIALIZED (
        SELECT DISTINCT x.day < ? AS w, x.user_id AS user_id, x.session AS session, x.project AS project FROM runs x
        JOIN had y ON y.user_id = x.user_id AND y.machine = x.machine AND y.day = x.day WHERE ${days}
      ),
      old AS MATERIALIZED (
        SELECT x.day < ? AS w, x.user_id AS user_id, x.project AS project, SUM(x.sessions) AS n FROM usage_days x
        LEFT JOIN began b ON b.user_id = x.user_id AND b.machine = x.machine
        WHERE ${days} AND (b.day IS NULL OR x.day < b.day) GROUP BY 1, 2, 3
      ),
      own AS (SELECT w, user_id, COUNT(DISTINCT session) AS n FROM s GROUP BY 1, 2)
    SELECT 'project' AS col, w, project AS k, COUNT(*) AS n FROM s GROUP BY w, project
    UNION ALL SELECT 'project', w, project, SUM(n) FROM old GROUP BY w, project
    UNION ALL SELECT 'user_id', w, user_id, n FROM own
    UNION ALL SELECT 'user_id', w, user_id, SUM(n) FROM old GROUP BY w, user_id`,
    ...[ws, ws, prev, to],
    ...[from, ws, prev, to],
    ...[from, ws, prev, to],
  )) {
    const o = out[r.w];
    o[r.col].set(r.k, (o[r.col].get(r.k) ?? 0) + r.n);
    if (r.col === 'user_id') o.all += r.n; // a session is one person's
  }
  return out;
}

/** A claude.ai session id, as a cloud session names itself. */
export const REMOTE_RE = /^(cse|session)_[A-Za-z0-9]{8,64}$/;

/**
 * What a run says to one viewer. Only its owner can open it: mine is true, and a cloud run has its claude.ai link.
 * Another person's run keeps neither, though both would only open for its owner.
 */
export function ownRun(r, viewer) {
  const mine = r.person.id === viewer;
  const id = mine && REMOTE_RE.test(r.remote ?? '') ? r.remote.replace(/^(cse|session)_/, '') : null;
  const { remote, ...rest } = r;
  return { ...rest, mine, open: id ? `https://claude.ai/code/session_${id}` : null };
}

/**
 * The runs of a workspace, newest first.
 * f: { skill ('-' for runs with no skill), project, person (a user id), routine, failed (only those with a failed call),
 *   q (part of a skill or project name), days, limit, before (ISO), sort: cost | errors | minutes (the most first; left out, the newest) }.
 * total and summary are over every run that matches in the period, not only the page.
 * The period is whole days, today included, by the day each machine wrote: the days the page names, and the ones Home counts.
 * today: now, as the last day of a period sees it. compare: false when there is no period before.
 */
export function listRuns(db, ws, f, { today = Date.now(), compare = true } = {}) {
  const dayAgo = (n) => new Date(today - n * DAY_MS).toISOString().slice(0, 10);
  const since = dayAgo(f.days - 1);
  const end = dayAgo(-1);
  const where = ['x.workspace_id = ?', 'x.day >= ?', 'x.day < ?'];
  const args = [ws, since, end];
  // A name is read as a campaign reads it: case ignored, a skill with or without its plugin. One nobody knows is said.
  const notes = [];
  const among = (kind, col, v) => {
    const names = findNames(db, ws, kind, v);
    if (!names.length) notes.push(unknownName(db, ws, kind, v));
    where.push(names.length ? `${col} IN (${names.map(() => '?').join(',')})` : '0');
    args.push(...names);
  };
  if (f.skill === '-') where.push('x.skill IS NULL');
  else if (f.skill) among('skill', 'x.skill', f.skill);
  if (f.project) among('project', 'x.project', f.project);
  // A person by id, or by name, as a view's bar links to them.
  const people = f.person
    ? db
        .all(
          'SELECT id FROM users WHERE workspace_id = ? AND (id = ? OR lower(name) = lower(?))',
          ws,
          f.person,
          f.person,
        )
        .map((u) => u.id)
    : [];
  const theirs = people.length ? `user_id IN (${people.map(() => '?').join(',')})` : '0';
  if (f.person) {
    where.push(people.length ? `x.${theirs}` : '0');
    args.push(...people);
    if (!people.length) notes.push(unknownName(db, ws, 'person', f.person));
  }
  if (f.routine) among('routine', 'x.routine', f.routine);
  if (f.failed) where.push('x.errors > 0');
  if (f.q) {
    where.push("(instr(lower(COALESCE(x.skill, '')), ?) > 0 OR instr(lower(x.project), ?) > 0)");
    args.push(f.q.toLowerCase(), f.q.toLowerCase());
  }
  const cols = 'x.cost, x.minutes, x.tokens, x.errors, x.turns, x.day, x.skill, x.user_id, x.session';
  const all = db.all(`SELECT ${cols} FROM runs x WHERE ${where.join(' AND ')}`, ...args);
  const page = db.all(
    `SELECT x.*, u.name AS person FROM runs x LEFT JOIN users u ON u.id = x.user_id
    WHERE ${where.join(' AND ')}${f.before ? ' AND x.start_at < ?' : ''}
    ORDER BY ${SORTS[f.sort] ? `${SORTS[f.sort]} DESC, ` : ''}x.start_at DESC, x.id DESC LIMIT ?`,
    ...args,
    ...(f.before ? [f.before] : []),
    f.limit,
  );
  const out = {
    runs: page.map(asRun),
    total: all.length,
    summary: summarize(all),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  };
  if (!all.length) out.recorded = Boolean(db.get('SELECT 1 FROM runs WHERE workspace_id = ? LIMIT 1', ws)); // none here, or none anywhere
  // The first page also carries the period before, of the same length and with the same filters, and both day by day:
  // what the page sets each figure against, and draws as a ghost.
  if (f.before) return out;
  // How many sessions the usage counts for the same filters: only some machines send theirs one by one.
  if (!f.skill && !f.routine && !f.failed && !f.q) {
    const only = [
      ...(f.project
        ? [
            [
              `project IN (${findNames(db, ws, 'project', f.project)
                .map(() => '?')
                .join(',')})`,
              ...findNames(db, ws, 'project', f.project),
            ],
          ]
        : []),
      ...(f.person ? [[theirs, ...people]] : []),
    ];
    out.counted =
      sessionsOnce(db, ws, {
        from: since,
        to: end,
        where: only.map(([w]) => w).join(' AND '),
        args: only.flatMap(([, ...a]) => a),
      }).get('all') ?? 0;
  }
  // Sessions recorded for a part of the period before, or none of it, are nothing to compare with: nothing is said of it.
  const prevDay = dayAgo(2 * f.days - 1);
  const first = db.get('SELECT MIN(day) AS d FROM runs WHERE workspace_id = ?', ws).d;
  if (!compare || !first || first > prevDay)
    return { ...out, before: null, daily: { ...daily(all, [], f.days, today), first }, bySkill: bySkill(all, []) };
  const prev = db.all(
    `SELECT ${cols} FROM runs x WHERE ${where.join(' AND ')}`,
    ...args.map((a, i) => (i === 1 ? prevDay : i === 2 ? since : a)),
  );
  // first: the first day anything is known of, for a chart: before it there is nothing to draw, not even a zero.
  return {
    ...out,
    before: summarize(prev),
    daily: { ...daily(all, prev, f.days, today), first },
    bySkill: bySkill(all, prev),
  };
}

/** What each session cost in these runs: a session is one row per skill that took it over. */
function perSession(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = `${r.user_id}|${r.session}`;
    by.set(k, (by.get(k) ?? 0) + r.cost);
  }
  return [...by.values()];
}

/** The figures of a list of runs: totals, the sessions they are part of, and the median and the slowest tenth of their cost and time. */
function summarize(rows) {
  const each = perSession(rows);
  const [cost, minutes] = [numStats(rows.map((r) => r.cost)), numStats(rows.map((r) => r.minutes))];
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return {
    runs: rows.length,
    sessions: each.length,
    session_cost: each.length ? money(numStats(each).median) : null,
    cost: money(sum('cost')),
    tokens: sum('tokens'),
    minutes: sum('minutes'),
    errors: sum('errors'),
    turns: sum('turns'),
    median_cost: cost.n ? money(cost.median) : null,
    median_minutes: minutes.median,
    p90_cost: cost.n ? money(cost.p90) : null,
  };
}

/**
 * Runs, sessions and cost per day, this period and the one before, step for step: step i of before is `days` days before step i.
 */
function daily(rows, prev, n, now) {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  const at = (day, shift) => n - 1 - Math.round((today - Date.parse(day)) / DAY_MS) + shift;
  const fill = (list, shift) => {
    const runs = Array(n).fill(0);
    const cost = Array(n).fill(0);
    const seen = Array.from({ length: n }, () => new Set());
    for (const r of list) {
      const i = at(r.day, shift);
      if (i >= 0 && i < n) {
        runs[i] += 1;
        cost[i] += r.cost;
        seen[i].add(`${r.user_id}|${r.session}`);
      }
    }
    return { runs, sessions: seen.map((s) => s.size), cost: cost.map(money) };
  };
  const day = (i) => new Date(today - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10);
  const cur = fill(rows, 0);
  const was = fill(prev, n);
  return {
    days: Array.from({ length: n }, (_, i) => day(i)),
    runs: cur.runs,
    sessions: cur.sessions,
    cost: cur.cost,
    beforeRuns: was.runs,
    beforeSessions: was.sessions,
    beforeCost: was.cost,
  };
}

/** Runs and cost by skill, this period and the one before, the costliest first. A run with no skill is under "-". */
function bySkill(rows, prev) {
  const map = new Map();
  const add = (r, k) => {
    const key = r.skill ?? '-';
    if (!map.has(key)) map.set(key, { skill: key, runs: 0, cost: 0, before: { runs: 0, cost: 0 } });
    const o = k === 'now' ? map.get(key) : map.get(key).before;
    o.runs += 1;
    o.cost += r.cost;
  };
  for (const r of rows) add(r, 'now');
  for (const r of prev) add(r, 'before');
  return [...map.values()]
    .map((o) => ({ ...o, cost: money(o.cost), before: { runs: o.before.runs, cost: money(o.before.cost) } }))
    .sort((a, b) => b.cost - a.cost || b.before.cost - a.before.cost || a.skill.localeCompare(b.skill))
    .slice(0, 30);
}

/**
 * One run with the tasks that ended in it, and what the agent answered after each. label: a theme's slug to its words.
 * Returns null when this workspace has no such run.
 */
export function readRun(db, ws, id, label = (slug) => slug) {
  const r = db.get(
    'SELECT x.*, u.name AS person FROM runs x LEFT JOIN users u ON u.id = x.user_id WHERE x.workspace_id = ? AND x.id = ?',
    ws,
    id,
  );
  if (!r) return null;
  // A task is named "<session>:<n>". Its record is written when it stops, which can be a moment after the run's last line.
  const prefix = `${r.session}:`;
  const until = new Date(Date.parse(r.end_at) + 2 * 60000).toISOString();
  // A task that names its run is that run's. One from a plugin that names none is placed by its session and its time.
  const tasks = db.all(
    `SELECT * FROM tasks WHERE workspace_id = ? AND user_id = ?
    AND (run = ? OR (run IS NULL AND substr(task_id, 1, ?) = ? AND at >= ? AND at <= ?)) ORDER BY at`,
    ws,
    r.user_id,
    r.id,
    prefix.length,
    prefix,
    r.start_at,
    until,
  );
  const names = (v) =>
    String(v ?? '')
      .split(',')
      .filter(Boolean);
  return {
    ...asRun(r),
    tasks: tasks.map((t) => ({
      id: t.task_id,
      at: t.at,
      minutes: t.minutes,
      tokens: t.tokens,
      cost: money(t.cost),
      tool_calls: t.tool_calls,
      edits: t.edits,
      commands: t.commands,
      errors: t.errors,
      retries: t.retries,
      interrupts: t.interrupts,
      skills: names(t.skills),
      mcps: names(t.mcps),
      answers: db
        .all(
          `SELECT a.question_id, q.text AS question, q.kind, a.yes, a.text, a.theme FROM answers a JOIN questions q ON q.id = a.question_id
        WHERE a.workspace_id = ? AND a.task_id = ? ORDER BY q.position, q.created_at, q.rowid`,
          ws,
          t.task_id,
        )
        .map((a) => ({
          question_id: a.question_id,
          question: a.question,
          kind: a.kind,
          answer: a.kind === 'yes_no' ? (a.yes ? 'yes' : 'no') : a.text,
          reason: a.kind === 'yes_no' ? a.text || null : null,
          theme: a.theme,
          theme_label: a.theme ? label(a.theme) : null,
        })),
    })),
  };
}
