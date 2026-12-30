// Usage as the pages read it: cost and tokens, savings, routines, context and runs.
import { costSql, isPriced } from '../prices.mjs';
import { savings } from '../savings.mjs';
import { contextReport } from '../context.mjs';
import { routinesReport } from '../routines.mjs';
import { DAY } from '../insights.mjs';
import { costRows } from '../cost.mjs';
import { cutsData } from '../cuts.mjs';
import { listRuns, readRun, ownRun, sessionsSql } from '../runs.mjs';
import { fail, filters, period, runFilters } from '../http.mjs';

export function usageRoutes(app) {
  const {
    db,
    on,
    requireUser,
    inWs,
    nowOf,
    todayOf,
    firstDay,
    endDay,
    compares,
    known,
    labeler,
    connectorNames,
    clock,
    shiftsOf,
  } = app;

  /** Usage per day, as each machine reports it: tokens, sessions, active time, by person, model, project, skill and server. */
  on('GET', '/api/app/usage', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const days = period(url, 30);
    const f = filters(url);
    // One day opened from the chart: everything below is for that day alone.
    const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') ?? '') ? url.searchParams.get('day') : null;
    const from = day ?? firstDay(ws, days);
    const end = day ? new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10) : endDay(ws);
    const cond = (a, lo = from, hi = end) => {
      const where = [`${a}.workspace_id = ?`, `${a}.day >= ?`, `${a}.day < ?`];
      const args = [ws, lo, hi];
      if (f.team) {
        where.push(`${a}.user_id IN (SELECT user_id FROM team_members WHERE team_id = ?)`);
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
    const [wd, ad] = cond('d');
    const [wt, at] = cond('t');
    // The dollars are read once per period, then added up by person, model, project and day.
    const SUMS = ['tokens', 'output', 'input', 'cacheRead', 'cacheWrite', 'cost', 'costReported'];
    const read = (lo, hi) => {
      const [w, args] = cond('m', lo, hi);
      const u = costRows(ws, { from: lo, to: hi });
      return db.all(
        `SELECT m.user_id, m.project, m.model, m.day, SUM(m.input + m.output + m.cache_read + m.cache_write) AS tokens,
        SUM(m.output) AS output, SUM(m.input) AS input, SUM(m.cache_read) AS cacheRead, SUM(m.cache_write) AS cacheWrite,
        SUM(m.cost) AS cost, SUM(CASE WHEN m.official THEN m.cost ELSE 0 END) AS costReported FROM ${u.sql} m WHERE ${w}
        GROUP BY m.user_id, m.project, m.model, m.day`,
        ...u.args,
        ...args,
      );
    };
    const add = (rows, key) => {
      const out = new Map();
      for (const r of rows) {
        const k = key(r);
        if (!out.has(k)) out.set(k, { k, ...Object.fromEntries(SUMS.map((x) => [x, 0])) });
        const o = out.get(k);
        for (const x of SUMS) o[x] += r[x] ?? 0;
      }
      return [...out.values()].sort((a, b) => b.tokens - a.tokens);
    };
    const cur = read(from, end);
    const tok = (key) => add(cur, key);
    /** Sessions over a span, each once, by the one rule (runs.mjs sessionsSql). group: a column on d, or 'all'. */
    const sessionsBy = (group, lo = from, hi = end) => {
      const [w, args] = cond('x', lo, hi);
      const q = sessionsSql(ws, { where: w, args, cols: [`${group.replaceAll('d.', 'x.')} AS k`], names: ['k'] });
      return new Map(db.all(q.sql, ...q.args).map((r) => [r.k, r.n]));
    };
    const work = (group) => {
      const list = db.all(
        `SELECT ${group} AS k, SUM(d.sessions) AS sessions, SUM(d.minutes) AS minutes, SUM(d.tool_calls) AS toolCalls,
        SUM(d.errors) AS errors, MAX(d.day) AS lastDay
        FROM usage_days d WHERE ${wd} GROUP BY k`,
        ...ad,
      );
      const once = sessionsBy(group);
      return list.map((x) => ({ ...x, sessions: once.get(x.k) ?? x.sessions }));
    };
    const join = (toks, works) => {
      const by = new Map(works.map((x) => [x.k, x]));
      const out = toks.map((t) => ({ ...t, sessions: 0, minutes: 0, toolCalls: 0, errors: 0, ...by.get(t.k) }));
      for (const x of works)
        if (!toks.some((t) => t.k === x.k))
          out.push({ tokens: 0, output: 0, input: 0, cacheRead: 0, cacheWrite: 0, cost: 0, costReported: 0, ...x });
      return out;
    };
    const dayRows = new Map(
      join(
        tok((r) => r.day),
        work('d.day'),
      ).map((r) => [r.k, r]),
    );
    const byDay = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = firstDay(ws, i + 1);
      const r = dayRows.get(day);
      byDay.push({
        day,
        tokens: r?.tokens ?? 0,
        cost: r?.cost ?? 0,
        output: r?.output ?? 0,
        sessions: r?.sessions ?? 0,
        minutes: r?.minutes ?? 0,
      });
    }
    const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((x) => [x.id, x.name]));
    const all = join(
      tok(() => 'all'),
      work("'all'"),
    )[0] ?? {
      tokens: 0,
      output: 0,
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
      costReported: 0,
      sessions: 0,
      minutes: 0,
      toolCalls: 0,
      errors: 0,
    };
    const tools = (kind) =>
      db.all(
        `SELECT t.name, SUM(t.uses) AS uses, COUNT(DISTINCT t.user_id) AS people FROM usage_tools t WHERE ${wt} AND t.kind = ?
        GROUP BY t.name ORDER BY uses DESC`,
        ...at,
        kind,
      );
    const byPerson = join(
      tok((r) => r.user_id),
      work('d.user_id'),
    )
      .map(({ k, ...r }) => ({ id: k, name: names.get(k) ?? 'Someone', ...r }))
      .sort((a, b) => b.tokens - a.tokens);
    // The detail under the charts: one line per person and project.
    const rows = join(
      tok((r) => `${r.user_id}|${r.project}`),
      work("d.user_id || '|' || d.project"),
    )
      .map(({ k, ...r }) => {
        const at = k.indexOf('|');
        return {
          personId: k.slice(0, at),
          person: names.get(k.slice(0, at)) ?? 'Someone',
          project: k.slice(at + 1),
          ...r,
        };
      })
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 200);
    let before = null;
    let beforeBy = null;
    let beforeByDay = null;
    let beforeCostBy = null;
    let beforeTools = null;
    const prev = firstDay(ws, 2 * days);
    if (!day && known(ws, days)) {
      const was = read(prev, from);
      const [pd, ad2] = cond('d', prev, from);
      const all = add(was, () => 'all')[0];
      before = {
        tokens: all?.tokens ?? 0,
        cost: all?.cost ?? 0,
        sessions: sessionsBy("'all'", prev, from).get('all') ?? 0,
        minutes: db.get(`SELECT SUM(d.minutes) AS n FROM usage_days d WHERE ${pd}`, ...ad2)?.n ?? 0,
      };
      // The same period before, per person and project: what moved. And what each cost then, so a page can say what moved the cost, in dollars.
      const by = (key, x) => Object.fromEntries(add(was, key).map((r) => [r.k, r[x]]));
      beforeBy = { person: by((r) => r.user_id, 'tokens'), project: by((r) => r.project, 'tokens') };
      beforeCostBy = { person: by((r) => r.user_id, 'cost'), project: by((r) => r.project, 'cost') };
      // And each skill (what it cost) and MCP server (how often it was called).
      const [pk, ak2] = cond('k', prev, from);
      const [pt, at2] = cond('t', prev, from);
      beforeTools = {
        skill: Object.fromEntries(
          db
            .all(
              `SELECT k.skill AS k, SUM(${costSql('k.')}) AS cost FROM usage_skills k WHERE ${pk} GROUP BY k.skill`,
              ...ak2,
            )
            .map((r) => [r.k, r.cost ?? 0]),
        ),
        mcp: Object.fromEntries(
          db
            .all(
              `SELECT t.name AS k, SUM(t.uses) AS uses FROM usage_tools t WHERE ${pt} AND t.kind = 'mcp' GROUP BY t.name`,
              ...at2,
            )
            .map((r) => [r.k, r.uses]),
        ),
      };
      // The period before, day by day, in step with byDay: its i-th day is byDay's i-th day minus the period. A chart draws it as a ghost.
      const prevTok = new Map(add(was, (r) => r.day).map((r) => [r.k, r]));
      const once = sessionsBy('d.day', prev, from);
      const prevWork = new Map(
        db
          .all(`SELECT d.day AS k, SUM(d.minutes) AS minutes FROM usage_days d WHERE ${pd} GROUP BY k`, ...ad2)
          .map((r) => [r.k, { ...r, sessions: once.get(r.k) ?? 0 }]),
      );
      const back = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
      beforeByDay = byDay.map(({ day: at }) => {
        const k = back(at);
        const t = k < from ? prevTok.get(k) : null;
        const w = k < from ? prevWork.get(k) : null;
        return {
          day: k,
          cost: t?.cost ?? 0,
          tokens: t?.tokens ?? 0,
          sessions: w?.sessions ?? 0,
          minutes: w?.minutes ?? 0,
        };
      });
    }
    // A model with tokens and no known price: its cost is not 0, it is not known.
    const silent = (r) => r.tokens > 0 && !r.cost && !isPriced(r.k);
    const models = tok((r) => r.model);
    const unpriced = models
      .filter(silent)
      .map((r) => r.k)
      .sort();
    const mcps = tools('mcp');
    // What each skill cost: the tokens used while it ran, at list prices.
    const [wk, ak] = cond('k');
    const spent = new Map(
      db
        .all(
          `SELECT k.skill, SUM(k.input + k.output + k.cache_read + k.cache_write) AS tokens, SUM(${costSql('k.')}) AS cost
          FROM usage_skills k WHERE ${wk} GROUP BY k.skill`,
          ...ak,
        )
        .map((x) => [x.skill, x]),
    );
    // A skill that ran on from the days before has a cost and no use in the period: it is listed too, so the costs are all there.
    const ran = tools('skill');
    const ranToo = [...spent.keys()]
      .filter((k) => !ran.some((x) => x.name === k))
      .map((k) => ({ name: k, uses: 0, people: 0 }));
    const named = new Map(
      db.all('SELECT raw, name, tools FROM mcp_names WHERE workspace_id = ?', ws).map((r) => [r.name ?? r.raw, r]),
    );
    return {
      days,
      day,
      rows,
      before,
      beforeBy,
      beforeByDay,
      beforeCostBy,
      beforeTools,
      totals: { ...all, people: byPerson.length, ...(unpriced.length ? { unpriced } : {}) },
      byDay,
      byPerson,
      byModel: models.map(({ k, ...r }) => ({ name: k, ...r, ...(unpriced.includes(k) ? { priced: false } : {}) })),
      byProject: join(
        tok((r) => r.project),
        work('d.project'),
      )
        .map(({ k, ...r }) => ({ name: k, ...r, ...(r.tokens > 0 && !r.cost ? { priced: false } : {}) }))
        .sort((a, b) => b.tokens - a.tokens),
      skills: [...ran, ...ranToo].map((x) => ({
        ...x,
        tokens: spent.get(x.name)?.tokens ?? 0,
        cost: spent.get(x.name)?.cost ?? 0,
      })),
      mcps: mcps.map((m) => {
        const c = named.get(m.name);
        return c ? { ...m, raw: c.raw, named: Boolean(c.name), tools: c.tools ? c.tools.split(',') : [] } : m;
      }),
      projects: db
        .all('SELECT DISTINCT project FROM usage_days WHERE workspace_id = ? ORDER BY project', ws)
        .map((r) => r.project),
      reporting: db.get(
        'SELECT COUNT(DISTINCT user_id) AS n, MAX(at) AS last FROM usage_sent WHERE workspace_id = ?',
        ws,
      ),
      connected: db.get(
        'SELECT COUNT(*) AS n FROM connections WHERE workspace_id = ? AND revoked_at IS NULL AND last_used_at IS NOT NULL',
        ws,
      ).n,
    };
  });

  /** Where money and time go: failed tool calls, what costs more than last week, and what a smaller model would save. */
  on('GET', '/api/app/savings', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    return savings(db, ws, period(url, 30), filters(url), todayOf(ws), { zone: clock.zone ?? 0, compare: compares() });
  });
  /** What could be cut first, what speaks against it, and how much goes with it (cuts.mjs). cut: a line that an address names, as often as there are. */
  on('GET', '/api/app/cuts', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    return cutsData(db, ws, period(url, 30), {
      asked: url.searchParams.getAll('cut').slice(0, 20),
      names: connectorNames(ws),
      label: labeler(ws),
      today: todayOf(ws),
      now: nowOf(ws),
      zone: clock.zone ?? 0,
      shifts: () => shiftsOf(ws),
    });
  });
  /** Every routine: what it did this period and the one before, and whether it still runs. */
  on('GET', '/api/app/routines', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const person = url.searchParams.get('person');
    const days = period(url, 30);
    return routinesReport(
      db,
      ws,
      days,
      {
        person: person ? inWs('users', person, ws).id : null,
        viewer: requireUser(req).id,
        known: known(ws, days),
        week: clock.week,
      },
      todayOf(ws),
    );
  });

  /** What fills the context window before any work, what of it is used, and what carrying the rest costs. */
  on('GET', '/api/app/context', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    return contextReport(db, ws, period(url, 30), filters(url), connectorNames(ws), todayOf(ws), compares(), true);
  });
  on('GET', '/api/app/runs', ({ req, url }) => {
    const u = requireUser(req);
    const d = listRuns(db, u.workspace_id, runFilters(url, 100), {
      today: todayOf(u.workspace_id),
      compare: compares(),
    });
    return { ...d, runs: d.runs.map((r) => ownRun(r, u.id)) };
  });
  on('GET', '/api/app/runs/([^/]+)', ({ req, params }) => {
    const u = requireUser(req);
    const r = readRun(db, u.workspace_id, params[0], labeler(u.workspace_id));
    return r ? ownRun(r, u.id) : fail(404, 'Run not found');
  });
}
