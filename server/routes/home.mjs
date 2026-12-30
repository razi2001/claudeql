// Home: the first steps, the figures of a period, the search, and the graph.
import { contextReport } from '../context.mjs';
import { routinesReport, NEEDS_LOOK } from '../routines.mjs';
import { runShow } from '../show.mjs';
import { homeRuns } from '../home.mjs';
import { orbitData } from '../orbit.mjs';
import { worldData, saidData } from '../world.mjs';
import { topSaid } from '../said.mjs';
import { monthsData } from '../months.mjs';
import { weeksData } from '../weeks.mjs';
import { parseShow } from '../../web/show.mjs';
import { eyes, hidden } from '../hidden.mjs';
import { int, period } from '../http.mjs';
import { boardDays } from '../board-store.mjs';

export function homeRoutes(app) {
  const {
    db,
    on,
    kept,
    requireUser,
    clock,
    nowOf,
    todayOf,
    firstDay,
    compares,
    known: knownBefore,
    campaignsOf,
    routinesSeen,
    itemsOf,
    talliesOf,
    statusOf,
    connectorNames,
    labeler,
  } = app;

  const daysOf = (url, fallback) => clock.week?.days ?? boardDays(url.searchParams.get('days'), fallback);

  /** Where this person stands: what is set up, which campaigns are waiting to be read, and what is worth asking about. */
  on('GET', '/api/app/start', ({ req, url }) => {
    const u = requireUser(req);
    const ws = u.workspace_id;
    const mine = db.all('SELECT last_used_at, agent FROM connections WHERE user_id = ? AND revoked_at IS NULL', u.id);
    // The figures a question quotes are those of the period the page shows.
    const days = daysOf(url, 30);
    // Every open page asks once a minute, and all but the steps is the same for the whole workspace.
    const { camps, skills, mcps, routines } = kept.part(
      ws,
      `${ws} ${clock.zone} start ${days} ${clock.week?.from}`,
      () => {
        const all = talliesOf(ws);
        const top = (ql) => {
          try {
            return runShow(db, ws, parseShow(ql), { days, today: todayOf(ws) }).rows;
          } catch {
            return [];
          }
        };
        return {
          camps: campaignsOf(ws).map((c) => ({
            id: c.id,
            name: c.name,
            active: Boolean(c.active),
            status: statusOf(c, itemsOf(ws, c.id), true, all.of(c.id)),
          })),
          skills: top('SHOW cost, uses BY skill TOP 3').filter((r) => r.cost > 0),
          mcps: top('SHOW uses BY mcp TOP 1').filter((r) => r.uses > 0),
          routines: routinesSeen(ws),
        };
      },
    );
    return {
      steps: {
        connected: mine.some((c) => c.last_used_at),
        agent: mine.some((c) => c.agent),
        team: db.get('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ?', ws).n > 1,
        // A view of your own: any view you made, the workspace's starter (its first "Overview") aside.
        view:
          db.get(
            `SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ? AND created_by = ?
          AND id IS NOT (SELECT id FROM boards WHERE workspace_id = ? AND name = 'Overview' ORDER BY created_at LIMIT 1)`,
            ws,
            u.id,
            ws,
          ).n > 0,
        campaign: camps.some((c) => c.active || c.status.state !== 'draft'), // one that is done asked them
        routines: routines.length > 0,
      },
      // Enough to read: the goal is reached and, when it asks questions, at least one was answered. One that was analyzed comes back with new runs.
      ready: camps
        .filter((c) => c.status.ready && !(c.status.analysis && !c.status.analysis.newRuns))
        .map(({ id, name, status: s }) => ({
          id,
          name,
          collected: s.collected,
          answers: s.answers,
          questions: s.questions,
        })),
      skills: skills.map((r) => ({ name: r.skill, cost: r.cost, uses: r.uses })),
      mcp: mcps[0]?.mcp ?? null,
      routine: routines[0] ?? null,
      watched: camps.length,
      days,
    };
  });

  /** The projects that cost the most in the period, each with what it cost in the period before. */
  const homeProjects = (ws, days, known) => {
    const by = (d) => {
      try {
        return runShow(db, ws, parseShow('SHOW cost BY project TOP 50'), { days: d, today: todayOf(ws) }).rows;
      } catch {
        return [];
      }
    };
    const both = new Map(by(days * 2).map((r) => [r.project, r.cost ?? 0]));
    return by(days)
      .filter((r) => r.cost > 0)
      .slice(0, 5)
      .map((r) => ({
        name: r.project,
        cost: r.cost,
        before: known ? Math.max(0, (both.get(r.project) ?? 0) - r.cost) : null,
      }));
  };
  /**
   * Home in one answer: what the period cost, what its runs add up to per skill, and what each skill's campaign is doing.
   * Cost and active time are those of the views (all usage); the run figures come from the runs themselves.
   */
  on('GET', '/api/app/home', ({ req, url }) => {
    const u = requireUser(req);
    const ws = u.workspace_id;
    const days = daysOf(url, 7);
    const usage = (d) => {
      try {
        return runShow(db, ws, parseShow('SHOW cost, minutes BY day'), { days: d, today: todayOf(ws) }).rows;
      } catch {
        return [];
      }
    };
    const add = (rows, k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);
    const [cur, both] = [usage(days), usage(days * 2)];
    const known = knownBefore(ws, days);
    const was = (k) => (known ? Math.max(0, add(both, k) - add(cur, k)) : null);
    const all = talliesOf(ws);
    const camps = campaignsOf(ws).map((c) => {
      const items = itemsOf(ws, c.id);
      const s = statusOf(c, items, true, all.of(c.id));
      return {
        id: c.id,
        name: c.name,
        active: Boolean(c.active),
        ready: s.ready && !(s.analysis && !s.analysis.newRuns),
        skills: [
          ...new Set(
            items.flatMap((x) =>
              x.conditions.filter((k) => k.f === 'skill' && k.v).map((k) => String(k.v).toLowerCase()),
            ),
          ),
        ],
        status: {
          state: s.state,
          collected: s.collected,
          goal: s.goal,
          answers: s.answers,
          questions: s.questions,
          newRuns: s.analysis?.newRuns ?? 0,
          written: s.analysis?.written ?? null,
        },
      };
    });
    const runs = homeRuns(db, ws, days, todayOf(ws), compares());
    const mine = db.all(
      'SELECT last_used_at FROM connections WHERE user_id = ? AND revoked_at IS NULL AND routine IS NULL AND cloud = 0',
      u.id,
    );
    // What loads before any work and is not used: the largest saving, over 30 days whatever the period, so it does not jump.
    const ctx = contextReport(db, ws, 30, {}, connectorNames(ws), todayOf(ws));
    return {
      days,
      // Somebody's machine has called: there is, or will be, something to show.
      connected: Boolean(
        db.get(
          'SELECT 1 AS ok FROM connections WHERE workspace_id = ? AND revoked_at IS NULL AND last_used_at IS NOT NULL LIMIT 1',
          ws,
        ),
      ),
      mine: mine.some((c) => c.last_used_at),
      cost: {
        now: add(cur, 'cost'),
        before: was('cost'),
        series: (days >= 7 || clock.week ? cur : usage(7)).map((r) => ({
          day: r.day,
          v: r.cost ?? 0,
          m: r.minutes ?? 0,
        })),
        // The days of the period before, oldest first: the ghost under the line of this period.
        beforeSeries: !known
          ? null
          : both
              .filter((r) => r.day < firstDay(ws, days))
              .map((r) => ({ day: r.day, v: r.cost ?? 0, m: r.minutes ?? 0 })),
      },
      minutes: { now: add(cur, 'minutes'), before: was('minutes') },
      runs: { now: runs.now, before: runs.before },
      context: ctx.unused.count ? { days: ctx.days, ...ctx.unused } : null,
      // What fills a session before any work, for the Context card: over 30 days, as the Next step above.
      start: ctx.sessions
        ? {
            days: ctx.days,
            tokens: Math.round(ctx.startAvg),
            carried: ctx.carried,
            sessions: ctx.sessions,
            cut: ctx.findings[0] ? { text: ctx.findings[0].text, cost: ctx.findings[0].cost } : null,
          }
        : null,
      projects: homeProjects(ws, days, known),
      routines: (() => {
        const r = routinesReport(db, ws, days, { week: clock.week }, todayOf(ws));
        return {
          total: r.counted,
          active: r.active,
          cost: r.totals.now.cost,
          before: known ? r.totals.before.cost : null,
          runs: r.totals.now.runs,
          look: r.routines
            .filter((x) => NEEDS_LOOK.has(x.state))
            .slice(0, 3)
            .map((x) => ({ name: x.name, state: x.state, lastDay: x.lastDay })),
        };
      })(),
      skills: runs.skills.map((k) => {
        const c = k.name ? camps.find((x) => x.skills.includes(k.name.toLowerCase())) : null;
        return { ...k, campaign: c ? { id: c.id, name: c.name, ...c.status } : null };
      }),
      ready: camps
        .filter((c) => c.ready)
        .map((c) => ({
          id: c.id,
          name: c.name,
          collected: c.status.collected,
          answers: c.status.answers,
          questions: c.status.questions,
        })),
      // Campaigns that were deployed at least once: a new workspace holds a starter one that never was.
      campaigns: camps.filter((c) => c.status.state !== 'draft').length,
    };
  });

  /**
   * Everything the command palette can jump to, for one period: each project, skill, MCP server and model with its
   * default measure now and before (cost; calls for a server), the views, the campaigns and the people. Names only.
   */
  on('GET', '/api/app/find', ({ req, url }) => {
    const u = requireUser(req);
    const ws = u.workspace_id;
    const days = daysOf(url, 30);
    const by = (ql, d) => {
      try {
        return runShow(db, ws, parseShow(ql), { days: d, today: todayOf(ws) }).rows;
      } catch {
        return [];
      }
    };
    const known = knownBefore(ws, days);
    const things = (kind, dim, measure, unit) => {
      const ql = `SHOW ${measure} BY ${dim} TOP 100`;
      const both = new Map(by(ql, days * 2).map((r) => [r[dim], r[measure] ?? 0]));
      return by(ql, days)
        .filter((r) => r[dim] && (r[measure] > 0 || r.priced === false))
        .map((r) => ({
          kind,
          name: String(r[dim]),
          now: r[measure],
          ...(r.priced === false ? { priced: false } : {}),
          before: known ? Math.max(0, (both.get(r[dim]) ?? 0) - r[measure]) : null,
          unit,
        }));
    };
    return {
      days,
      things: [
        ...things('project', 'project', 'cost', 'usd'),
        ...things('skill', 'skill', 'cost', 'usd'),
        ...things('server', 'mcp', 'uses', 'count'),
        ...things('model', 'model', 'cost', 'usd'),
      ],
      views: db.all('SELECT id, name FROM boards WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 100', ws),
      campaigns: campaignsOf(ws).map((c) => ({
        id: c.id,
        name: c.name,
        active: Boolean(c.active),
        draft: !c.deployed_at,
      })),
      people: db.all('SELECT id, name FROM users WHERE workspace_id = ? ORDER BY name LIMIT 200', ws),
    };
  });

  // Home's orbit: the workspace, its projects, and what each project uses, this period against the one before (orbit.mjs).
  on('GET', '/api/app/orbit', ({ req, url }) => {
    const u = requireUser(req);
    return orbitData(db, u.workspace_id, period(url, 30), {
      today: todayOf(u.workspace_id),
      name: u.workspace_name || 'Workspace',
      detail: url.searchParams.get('detail') === '1',
      compare: compares(),
      week: clock.week,
    });
  });

  // Home's world: every thing now and before, whole and inside each project (world.mjs).
  on('GET', '/api/app/world', ({ req, url }) => {
    const u = requireUser(req);
    const world = worldData(db, u.workspace_id, period(url, 30), {
      today: todayOf(u.workspace_id),
      zone: clock.zone ?? 0,
      name: u.workspace_name || 'Workspace',
      week: clock.week,
    });
    // Names are hidden: then the list of people has one's own row alone, and the sums are of everybody, or one's own too (alone).
    const at = hidden();
    return at ? { ...world, hidden: { alone: at.alone } } : world;
  });

  // The same things week by week, and what changed to stay (weeks.mjs). It takes no days: always the last 13 weeks and the running one.
  on('GET', '/api/app/weeks', ({ req }) => weeksOf(requireUser(req).workspace_id));
  // The same by month, for the bars of the long periods (months.mjs): at most the last 12 months and the running one.
  on('GET', '/api/app/months', ({ req }) => {
    const { workspace_id: ws } = requireUser(req);
    return monthsData(db, ws, { today: nowOf(ws), zone: clock.zone ?? 0 });
  });
  const shiftsAt = (ws) => `${eyes()} ${ws} ${clock.zone} shifts ${new Date(nowOf(ws)).toISOString().slice(0, 10)}`;
  function weeksOf(ws) {
    const began = performance.now();
    const all = weeksData(db, ws, { today: nowOf(ws), zone: clock.zone ?? 0 });
    const raw = Buffer.from(JSON.stringify(all.shifts));
    kept.put(shiftsAt(ws), performance.now() - began, { ws, raw, zip: null, over: true });
    return all;
  }
  /** What changed to stay, for who needs no more of the weeks (cuts.mjs): as the last answer above had it. */
  const shiftsOf = (ws) => {
    const had = kept.get(shiftsAt(ws));
    return had ? JSON.parse(had.raw) : weeksOf(ws).shifts;
  };

  // What agents answered about one thing: the answers, the latest first, and what at least half of its runs said (top).
  on('GET', '/api/app/said', ({ req, url }) => {
    const { workspace_id: ws } = requireUser(req);
    const q = (k) => url.searchParams.get(k);
    const [days, today] = [period(url, 30), todayOf(ws)];
    const day = (n) => new Date(today + n * 86400000).toISOString().slice(0, 10);
    const o = { kind: q('kind'), name: q('name'), project: q('project'), zone: clock.zone ?? 0 };
    return {
      top: topSaid(db, ws, { ...o, from: day(1 - days), end: day(1), label: labeler(ws) }),
      ...saidData(db, ws, days, { ...o, today, limit: Math.min(int(q('limit')) || 6, 200) }),
    };
  });
  return { shiftsOf };
}
