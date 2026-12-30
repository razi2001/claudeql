// Where the money and the time go, from the usage each machine sends per day.
// Two findings come from the record of each task (plugin 0.7.0 on):
//   tasks   per project, what a task with 3 or more failed calls costs against one with fewer
//   themes  what agents report in their answers, with the cost and the time of the tasks that said it
// Three are estimates from daily totals:
//   errors  how many of a project's tool calls failed, the most first, and that share of its cost
//   up      a skill or a project that costs more per use in the period asked than in the period before it
//   model   what a project spends on a large model, and what each 10% moved one size down would save
import { costSql, estimate } from './prices.mjs';
import { costRows } from './cost.mjs';
import { sessionsOnce } from './runs.mjs';

const DAY = 86400000;
const dayAgo = (n, today) => new Date(today - n * DAY).toISOString().slice(0, 10);

/** One size down, for work that does not need the largest model. Sonnet has no suggestion: it is the everyday model. */
const SMALLER = [
  [/^claude-(fable|mythos)-/, 'claude-opus-5-5', 'Opus 5.5'],
  [/^claude-opus-/, 'claude-sonnet-5-5', 'Sonnet 5.5'],
];
const family = (model) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(model);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length < 3 ? `.${m[3]}` : ''}` : model;
};

const MIN_CALLS = 50;
const MIN_ERRORS = 5;
const MIN_RATE = 0.03;
const MIN_USES = 3;
/** Failed calls that make a task a hard one: the same line the starter question uses. */
const HARD = 3;
const UP = 1.25;

/** zone: the reader's minutes ahead of UTC, where `today` is their local time. compare: false when there is no period before. */
export function savings(db, ws, days, f = {}, today = Date.now(), { zone = 0, compare = true } = {}) {
  /** WHERE for a usage table with alias a, between two days (to excluded). */
  const cond = (a, from, to = null) => {
    const where = [`${a}.workspace_id = ?`, `${a}.day >= ?`];
    const args = [ws, from];
    if (to) {
      where.push(`${a}.day < ?`);
      args.push(to);
    }
    if (f.team) {
      where.push(`${a}.user_id IN (SELECT team_members.user_id FROM team_members WHERE team_id = ?)`);
      args.push(f.team);
    }
    if (f.person) {
      where.push(`${a}.user_id = ?`);
      args.push(f.person);
    }
    if (f.project) {
      where.push(`${a}.project = ?`);
      args.push(f.project);
    }
    return [where.join(' AND '), args];
  };
  const from = dayAgo(days - 1, today);
  const end = dayAgo(-1, today);
  const used = costRows(ws, { from, to: end });

  // ---- failed tool calls, per project
  const [wd, ad] = cond('d', from, end);
  const [wm, am] = cond('m', from, end);
  const work = db.all(
    `SELECT d.project AS project, SUM(d.tool_calls) AS calls, SUM(d.errors) AS errors FROM usage_days d WHERE ${wd} GROUP BY d.project`,
    ...ad,
  );
  const spent = new Map(
    db
      .all(
        `SELECT m.project AS project, SUM(m.cost) AS cost FROM ${used.sql} m WHERE ${wm} GROUP BY m.project`,
        ...used.args,
        ...am,
      )
      .map((r) => [r.project, r.cost ?? 0]),
  );
  const errors = work
    .filter((r) => r.calls >= MIN_CALLS && r.errors >= MIN_ERRORS && r.errors / r.calls >= MIN_RATE)
    .map((r) => {
      const rate = r.errors / r.calls;
      return { project: r.project, calls: r.calls, errors: r.errors, rate, cost: rate * (spent.get(r.project) ?? 0) };
    })
    .sort((a, b) => b.errors - a.errors || b.rate - a.rate)
    .slice(0, 6);

  // ---- a large model, per project
  const model = [];
  const rows = db.all(
    `SELECT m.project AS project, m.model AS model, SUM(m.input) AS input, SUM(m.output) AS output,
    SUM(m.cache_read) AS cacheRead, SUM(m.cache_write) AS cacheWrite, SUM(m.cost) AS cost
    FROM ${used.sql} m WHERE ${wm} GROUP BY m.project, m.model`,
    ...used.args,
    ...am,
  );
  const merged = new Map();
  for (const r of rows) {
    const step = SMALLER.find(([re]) => re.test(r.model));
    const list = estimate(r.model, r);
    if (!step || !list || !r.cost) continue;
    // The cost may come from Claude Code's own counter: keep its ratio to list prices for the smaller model too.
    const smaller = r.cost * (estimate(step[1], r) / list);
    const key = `${r.project}|${family(r.model)}`;
    const cur = merged.get(key) ?? { project: r.project, model: family(r.model), to: step[2], cost: 0, smaller: 0 };
    cur.cost += r.cost;
    cur.smaller += smaller;
    merged.set(key, cur);
  }
  for (const m of merged.values()) {
    const per10 = (m.cost - m.smaller) / 10;
    if (per10 >= 1) model.push({ project: m.project, model: m.model, to: m.to, cost: m.cost, per10 });
  }
  model.sort((a, b) => b.per10 - a.per10);

  // ---- costs more per use than the period before: the period asked (days), against the same number of days before it
  const now = dayAgo(days - 1, today);
  const before = dayAgo(2 * days - 1, today);
  const up = [];
  const climb = (kind, name, uses, cost, usesB, costB, unit) => {
    if (uses < MIN_USES || usesB < MIN_USES || !costB || !cost) return;
    const [each, eachB] = [cost / uses, costB / usesB];
    const extra = (each - eachB) * uses;
    if (each >= UP * eachB && extra >= 0.5) up.push({ kind, name, uses, unit, each, eachBefore: eachB, extra });
  };
  const week = (a, b) => {
    const [wk, ak] = cond('k', a, b);
    const [wt, at] = cond('t', a, b);
    const [w1, a1] = cond('m', a, b);
    const u = costRows(ws, { from: a, to: b });
    const [w2, a2] = cond('d', a, b);
    return {
      skillCost: new Map(
        db
          .all(
            `SELECT k.skill AS k, SUM(${costSql('k.')}) AS cost FROM usage_skills k WHERE ${wk} GROUP BY k.skill`,
            ...ak,
          )
          .map((r) => [r.k, r.cost ?? 0]),
      ),
      skillUses: new Map(
        db
          .all(
            `SELECT t.name AS k, SUM(t.uses) AS uses FROM usage_tools t WHERE ${wt} AND t.kind = 'skill' GROUP BY t.name`,
            ...at,
          )
          .map((r) => [r.k, r.uses ?? 0]),
      ),
      projCost: new Map(
        db
          .all(
            `SELECT m.project AS k, SUM(m.cost) AS cost FROM ${u.sql} m WHERE ${w1} GROUP BY m.project`,
            ...u.args,
            ...a1,
          )
          .map((r) => [r.k, r.cost ?? 0]),
      ),
      projSessions: sessionsOnce(db, ws, {
        from: a,
        to: b,
        col: 'project',
        where: w2.split(' AND ').slice(3).join(' AND ').replaceAll('d.', ''),
        args: a2.slice(3),
      }),
    };
  };
  if (compare) {
    const [w, wb] = [week(now, end), week(before, now)];
    for (const [skill, uses] of w.skillUses)
      climb(
        'skill',
        skill,
        uses,
        w.skillCost.get(skill) ?? 0,
        wb.skillUses.get(skill) ?? 0,
        wb.skillCost.get(skill) ?? 0,
        'use',
      );
    for (const [proj, n] of w.projSessions)
      climb(
        'project',
        proj,
        n,
        w.projCost.get(proj) ?? 0,
        wb.projSessions.get(proj) ?? 0,
        wb.projCost.get(proj) ?? 0,
        'session',
      );
    up.sort((a, b) => b.extra - a.extra);
  }

  // ---- per task: 3 or more failed calls against fewer, per project
  const [wx, ax] = cond('x', from, end);
  const midnight = (day) => new Date(Date.parse(`${day}T00:00:00.000Z`) - zone * 60000).toISOString();
  const [since, until] = [midnight(from), midnight(end)];
  const taskWhere = wx.replace('x.day >= ?', 'x.at >= ?').replace('x.day < ?', 'x.at < ?');
  const taskArgs = [ax[0], since, until, ...ax.slice(3)];
  const tasks = db
    .all(
      `SELECT x.project AS project,
      SUM(x.errors >= ${HARD}) AS hard, SUM(x.errors < ${HARD}) AS easy,
      SUM(CASE WHEN x.errors >= ${HARD} THEN x.cost ELSE 0 END) AS hardCost, SUM(CASE WHEN x.errors < ${HARD} THEN x.cost ELSE 0 END) AS easyCost,
      SUM(CASE WHEN x.errors >= ${HARD} THEN x.minutes ELSE 0 END) AS hardMin, SUM(CASE WHEN x.errors < ${HARD} THEN x.minutes ELSE 0 END) AS easyMin
    FROM tasks x WHERE ${taskWhere} GROUP BY x.project`,
      ...taskArgs,
    )
    .filter((r) => r.hard >= MIN_USES && r.easy >= MIN_USES)
    .map((r) => {
      const [each, eachEasy] = [r.hardCost / r.hard, r.easyCost / r.easy];
      return {
        project: r.project ?? 'unknown',
        tasks: r.hard + r.easy,
        hard: r.hard,
        each,
        eachEasy,
        cost: (each - eachEasy) * r.hard,
        minutes: Math.round((r.hardMin / r.hard - r.easyMin / r.easy) * r.hard),
      };
    })
    .filter((r) => r.cost >= 1 || r.minutes >= 10)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 6);

  // ---- per task: what agents reported, and what those tasks cost
  const themes = db
    .all(
      `SELECT a.theme AS theme, COUNT(DISTINCT a.task_id) AS tasks, COUNT(DISTINCT a.user_id) AS people, SUM(x.cost) AS cost,
      SUM(x.minutes) AS minutes
    FROM (SELECT DISTINCT workspace_id, task_id, user_id, theme FROM answers
    WHERE workspace_id = ? AND at >= ? AND at < ? AND theme IS NOT NULL AND theme != 'none') a
    JOIN tasks x ON x.workspace_id = a.workspace_id AND x.task_id = a.task_id WHERE ${taskWhere} GROUP BY a.theme`,
      ws,
      since,
      until,
      ...taskArgs,
    )
    .filter((r) => r.tasks >= 2)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 6);

  return {
    days,
    tasks,
    themes,
    spend: [...spent.values()].reduce((a, b) => a + b, 0),
    errors,
    up: up.slice(0, 6),
    model: model.slice(0, 6),
  };
}
