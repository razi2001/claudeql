// What an agent may read and write, on a machine whose person turned agent access on.
import { now } from '../db.mjs';
import { contextReport } from '../context.mjs';
import { DAY } from '../insights.mjs';
import { METRICS } from '../../web/presets.mjs';
import { parseQL, toQL } from '../../web/ql.mjs';
import { stateWord } from '../../web/analysis.mjs';
import { themeSlug } from '../text.mjs';
import { closestName } from '../names.mjs';
import { runShow, DEFAULT_DAYS } from '../show.mjs';
import { listRuns, readRun, ownRun } from '../runs.mjs';
import { MAX_DAYS, parseShow } from '../../web/show.mjs';
import { analysisOf } from '../followups.mjs';
import { answersIn, saysOf } from '../said.mjs';
import { fail, str, int, ql, filters, period, runFilters } from '../http.mjs';
import { targetsOf, inPeriod, mixedWarning } from '../campaign-store.mjs';
import { grainOf, ALL_DAYS } from '../board-store.mjs';

/** A piece of data as an agent writes it: a question is one ASK line, a measure is a metric with an optional WHEN line. */
const agentItems = (items) =>
  (Array.isArray(items) ? items : fail(400, 'items is a list')).map((it) => {
    if (it?.metric !== undefined || it?.type === 'measure') {
      const p = it.when ? ql(() => parseQL(`WHEN ${String(it.when).replace(/^\s*WHEN\s+/i, '')}`)) : null;
      // A measure counts every run that matches: pacing is for questions, and would be lost without a word.
      if (p && (p.scope !== 'turn' || p.every !== 1 || p.chance !== 100 || p.cooldown !== 0))
        fail(400, 'A measure takes conditions only: IN SESSION, EVERY, CHANCE and COOLDOWN are for questions');
      return { type: 'measure', id: it.id, metric: it.metric, conditions: p ? p.conditions : (it.conditions ?? []) };
    }
    return {
      type: 'question',
      id: it?.id,
      ql: it?.ql,
      text: it?.text,
      kind: it?.kind,
      good: it?.good,
      problems: it?.problems,
    };
  });

export function agentRoutes(app) {
  const {
    db,
    on,
    requireAgent,
    inWs,
    todayOf,
    startOf,
    labeler,
    campaignsOf,
    answerRows,
    heldBy,
    itemsOf,
    talliesOf,
    statusOf,
    followups,
    withData,
    connectorNames,
    briefIn,
    listBoards,
    createBoard,
    readBoard,
    updateBoard,
    createCampaign,
    updateCampaign,
    campaignUrl,
  } = app;

  // ---------- what was used ----------

  on('GET', '/api/v1/context', ({ req, url }) => {
    const ws = requireAgent(req).workspace_id;
    return contextReport(db, ws, period(url, 30), filters(url), connectorNames(ws), todayOf(ws));
  });

  on('POST', '/api/v1/query', ({ req, body }) => {
    const ws = requireAgent(req).workspace_id;
    const asked = Number(body.days);
    const days = Number.isInteger(asked) && asked >= 1 && asked <= MAX_DAYS ? asked : DEFAULT_DAYS;
    return ql(() =>
      runShow(db, ws, parseShow(body.ql), { days, grain: grainOf(body.grain), today: todayOf(ws), notes: true }),
    );
  });
  on('GET', '/api/v1/runs', ({ req, url }) => {
    const u = requireAgent(req);
    const d = listRuns(db, u.workspace_id, runFilters(url, 50), { today: todayOf(u.workspace_id) });
    return { ...d, runs: d.runs.map((r) => ownRun(r, u.id)) };
  });
  on('GET', '/api/v1/runs/([^/]+)', ({ req, params }) => {
    const u = requireAgent(req);
    const r = readRun(db, u.workspace_id, params[0], labeler(u.workspace_id)) ?? fail(404, 'Run not found');
    return ownRun(r, u.id);
  });

  // ---------- views ----------

  on('GET', '/api/v1/boards', ({ req }) => listBoards(requireAgent(req).workspace_id));
  // followups: the changes a brief or an analysis asks for. The list replaces the open ones of that view or campaign; it is checked before anything is saved.
  on('POST', '/api/v1/boards', ({ req, body }) => {
    const u = requireAgent(req);
    const rows = followups.check(u.workspace_id, body.followups);
    const r = createBoard(u, body);
    return { ...r, followups: followups.put(u.workspace_id, u.id, 'view', r.id, rows) };
  });
  on('GET', '/api/v1/boards/([^/]+)', ({ req, url, params }) =>
    readBoard(requireAgent(req).workspace_id, params[0], url.searchParams.get('days'), url.searchParams.get('grain')),
  );
  on('POST', '/api/v1/boards/([^/]+)', ({ req, params, body }) => {
    const u = requireAgent(req);
    const rows = followups.check(u.workspace_id, body.followups);
    const r = updateBoard(u.workspace_id, params[0], body);
    return { ...r, followups: followups.put(u.workspace_id, u.id, 'view', r.id, rows) };
  });
  /** Every follow-up with its state and its number before and now, so an agent sees what was done and whether it worked. */
  on('GET', '/api/v1/followups', ({ req }) => ({ followups: followups.list(requireAgent(req).workspace_id) }));

  // ---------- campaigns ----------

  /** Who a campaign asks, in words: "everyone in the workspace", "Adam, team Web", "nobody: ...". */
  const reachOf = (c) => {
    const t = targetsOf(c);
    if (t.everyone) return 'everyone in the workspace';
    const names = [
      ...t.teams
        .map((id) => db.get('SELECT name FROM teams WHERE id = ? AND workspace_id = ?', id, c.workspace_id))
        .filter(Boolean)
        .map((x) => `team ${x.name}`),
      ...t.people
        .map((id) => db.get('SELECT name FROM users WHERE id = ? AND workspace_id = ?', id, c.workspace_id))
        .filter(Boolean)
        .map((x) => x.name),
    ];
    return names.length ? names.join(', ') : 'nobody: the people it asked are gone';
  };
  /** The people and teams an agent names as ids. A name nobody has, or two people share, is refused: it never falls back to everyone. */
  const targetsNamed = (ws, body) => {
    if (body.people === undefined && body.teams === undefined) return null;
    const ids = (list, table, what) =>
      (Array.isArray(list ?? [])
        ? (list ?? [])
        : fail(400, `${table === 'users' ? 'people' : 'teams'} is a list of names`)
      ).map((raw) => {
        const v = String(raw ?? '').trim();
        const all = db.all(
          `SELECT id, name${table === 'users' ? ', email' : ''} FROM ${table} WHERE workspace_id = ?`,
          ws,
        );
        const found = all.filter((x) => x.id === v || x.email?.toLowerCase() === v.toLowerCase());
        const hits = found.length ? found : all.filter((x) => x.name.toLowerCase() === v.toLowerCase());
        if (hits.length > 1) {
          const [those, by] = table === 'users' ? ['people', 'an email'] : ['teams', 'an id'];
          fail(400, `Two ${those} are called "${v}". Use ${by}: ${hits.map((x) => x.email ?? x.id).join(', ')}`);
        }
        const near = hits.length
          ? null
          : closestName(
              all.map((x) => x.name),
              v,
            );
        return hits[0]?.id ?? fail(400, `No ${what} is called "${v}".${near ? ` Closest: ${near}.` : ''}`);
      });
    const [people, teams] = [ids(body.people, 'users', 'person'), ids(body.teams, 'teams', 'team')];
    return { everyone: !people.length && !teams.length, people, teams };
  };
  on('GET', '/api/v1/campaigns', ({ req }) => {
    const ws = requireAgent(req).workspace_id;
    const all = talliesOf(ws);
    return {
      metrics: Object.keys(METRICS),
      campaigns: campaignsOf(ws).map((c) => {
        const items = itemsOf(ws, c.id);
        return {
          id: c.id,
          name: c.name,
          active: Boolean(c.active),
          state: stateWord({ ...c, collected: all.of(c.id).collected, draft: !c.deployed_at }),
          url: campaignUrl(c.id),
          goal: c.goal ?? null,
          collected: all.of(c.id).collected,
          reach: reachOf(c),
          items: items.map((x) =>
            x.type === 'measure'
              ? { id: x.id, metric: x.metric, when: toQL({ conditions: x.conditions }).replace(/^WHEN /, '') }
              : { id: x.id, ql: x.ql },
          ),
        };
      }),
    };
  });
  /**
   * What one campaign has collected, short enough for an agent to read: the figures of each measure, the rate or the themes of each
   * question, the latest written answers, and the latest reasons given with a yes or a no.
   */
  on('GET', '/api/v1/campaigns/([^/]+)', ({ req, url, params }) => {
    const ws = requireAgent(req).workspace_id;
    const c = inWs('campaigns', params[0], ws);
    // With no days asked: all of it since it was turned on, which is what its goal counts. A draft has the last 30 days.
    const asked = Number(url.searchParams.get('days'));
    const started = c.started_at ?? c.deployed_at;
    const since = !(Number.isInteger(asked) && asked > 0) && started ? started : null;
    const days = Math.min(
      ALL_DAYS,
      since ? Math.ceil((todayOf(ws) - Date.parse(since)) / DAY) + 1 : asked > 0 ? Math.trunc(asked) || 30 : 30,
    );
    const was = (v) => (since ? null : v);
    // answer: only the answers that say yes, or no, or carry this theme.
    const only = str(url.searchParams.get('answer'), 60)?.trim() || null;
    const limit = Math.min(200, int(url.searchParams.get('limit')) || 25);
    const wants = (r, kind) =>
      !only ||
      (kind === 'yes_no'
        ? /^(yes|no)$/i.test(only) && Boolean(r.yes) === (only.toLowerCase() === 'yes')
        : r.theme != null && (r.theme === themeSlug(only) || r.themeLabel?.toLowerCase() === only.toLowerCase()));
    const items = itemsOf(ws, c.id);
    const questions = items.filter((x) => x.type === 'question').map((x) => x.id);
    const answers = questions.length ? answerRows(ws, startOf(ws, days * 2), { questions }) : [];
    const tally = talliesOf(ws, { only: c.id, days }).of(c.id);
    const a = analysisOf(c);
    return {
      id: c.id,
      name: c.name,
      active: Boolean(c.active),
      state: stateWord({ ...c, collected: tally.collected, draft: !c.deployed_at }),
      url: campaignUrl(c.id),
      days,
      since,
      reach: reachOf(c),
      goal: c.goal ?? null,
      collected: tally.collected,
      ...inPeriod(tally),
      analysis: a && { ...statusOf(c, items, true, tally).analysis, slides: a.slides ?? [] },
      items: items.map((it) => {
        const { data: d, ...x } = withData(ws, it, { days, f: {}, limit: 1e9, answers, series: false });
        if (x.type === 'measure')
          return {
            id: x.id,
            type: 'measure',
            metric: x.metric,
            text: x.text,
            unit: x.unit,
            when: toQL({ conditions: x.conditions }).replace(/^WHEN /, ''),
            n: d.n,
            avg: d.avg,
            median: d.median,
            p90: d.p90,
            max: d.max,
            sum: d.sum,
            before: was(d.before),
          };
        const rows = d.rows.filter((r) => wants(r, x.kind));
        // total: the answers behind the ones listed, so a part never passes for all of them.
        const base = { id: x.id, type: 'question', kind: x.kind, ql: x.ql, asked: d.asked, n: d.n, total: rows.length };
        if (x.kind === 'yes_no')
          return {
            ...base,
            good: x.good,
            rate: d.rate,
            pos: d.pos,
            neg: d.neg,
            before: was(d.before),
            reasons: rows
              .filter((r) => r.reason)
              .slice(0, limit)
              .map((r) => ({ answer: r.yes ? 'yes' : 'no', reason: r.reason, project: r.project, at: r.at })),
          };
        return {
          ...base,
          themes: d.themes.map((t) => ({ label: t.label, count: t.count })),
          answers: rows
            .filter((r) => r.text)
            .slice(0, limit)
            .map((r) => ({ text: r.text, theme: r.themeLabel, project: r.project, at: r.at })),
        };
      }),
    };
  });
  /** Campaigns of this person's workspace that reached their goal since the agent was last told. Each is told once. */
  on('POST', '/api/v1/ready', ({ req, body }) => {
    const u = requireAgent(req);
    const ws = u.workspace_id;
    // A cloud routine runs with nobody to read it: it is never the one told.
    if (u.unattended) return { ready: [] };
    const tell = (c) =>
      c.created_by
        ? db.run('INSERT OR IGNORE INTO campaign_told (campaign_id, user_id, at) VALUES (?,?,?)', c.id, u.id, now())
        : db.run('UPDATE campaigns SET told_at = ? WHERE id = ?', now(), c.id);
    // told: the plugin showed these. Only then are they marked, so a reply that came too late is said the next time.
    if (Array.isArray(body.told)) {
      const ids = new Set(body.told.map(String));
      for (const c of campaignsOf(ws)) if (ids.has(c.id)) tell(c);
      return { ok: true };
    }
    // Each person who made the campaign or opened it is told once, on the first of their machines to start. A campaign from
    // before its maker was kept has nobody of its own: it is told once in the workspace.
    const mine = (c) =>
      c.created_by
        ? (c.created_by === u.id ||
            Boolean(db.get('SELECT 1 AS x FROM campaign_seen WHERE campaign_id = ? AND user_id = ?', c.id, u.id))) &&
          !db.get('SELECT 1 AS x FROM campaign_told WHERE campaign_id = ? AND user_id = ?', c.id, u.id)
        : !c.told_at;
    // The same rule as the chip on Home: the goal is reached and, when the campaign asks questions, at least one was answered.
    const waiting = campaignsOf(ws).filter((c) => c.goal && mine(c));
    const all = waiting.length ? talliesOf(ws) : null;
    const ready = waiting
      .map((c) => ({ c, s: statusOf(c, itemsOf(ws, c.id), true, all.of(c.id)) }))
      .filter((x) => x.s.ready);
    // peek: only looks. An older plugin says nothing, and is told once.
    if (body.peek !== true) for (const { c } of ready) tell(c);
    const [said, label] = ready.length ? [answersIn(db, ws), labeler(ws)] : [];
    return {
      // says: what it found, in the words of the list of campaigns.
      ready: ready.map(({ c, s }) => ({
        id: c.id,
        name: c.name,
        says: saysOf(s, said.get(c.id) ?? [], { label }).text,
        goal: c.goal,
        collected: s.collected,
        answers: s.answers,
        url: campaignUrl(c.id),
      })),
    };
  });
  // What a campaign asks reaches other people's agents, so only a person deploys one: a campaign an agent makes starts paused,
  // and one whose items an agent changes is paused until a person deploys it again. A new name alone leaves it as it is.
  on('POST', '/api/v1/campaigns', ({ req, body }) => {
    const u = requireAgent(req);
    const ws = u.workspace_id;
    const rows = followups.check(ws, body.followups);
    // An analysis sent along is checked first, so a campaign is never made without what was asked of it.
    if (body.analysis !== undefined && body.analysis !== null) briefIn(ws, body.analysis);
    const targets = targetsNamed(ws, body);
    const { id } = createCampaign(
      ws,
      {
        name: body.name,
        ...(targets ? { targets } : {}),
        items: agentItems(body.items ?? []),
        active: false,
        // One that names no goal would ask for ever: 20 answers are enough to see what most say. 0 is a goal left out on purpose.
        goal: body.goal === undefined ? 20 : body.goal,
      },
      u.id,
    );
    if (body.analysis !== undefined) updateCampaign(ws, id, { analysis: body.analysis });
    const warning = mixedWarning(itemsOf(ws, id));
    return {
      id,
      url: campaignUrl(id),
      active: false,
      reach: reachOf(inWs('campaigns', id, ws)),
      ...(warning ? { warning } : {}),
      followups: followups.put(ws, u.id, 'campaign', id, rows),
    };
  });
  // analysis: what the agent found, as slides. Writing it, or follow-ups, reaches nobody's agent, so it leaves a deployed campaign deployed.
  on('POST', '/api/v1/campaigns/([^/]+)', ({ req, params, body }) => {
    const u = requireAgent(req);
    const ws = u.workspace_id;
    const cur = inWs('campaigns', params[0], ws);
    const targets = targetsNamed(ws, body);
    // Who it asks, like what it asks, is for a person to turn on again.
    const paused = (body.items !== undefined || targets !== null) && Boolean(cur.active);
    // Items left out of the list are deleted with their data. An agent says so with drop: true; a list with no ids is new items.
    if (body.items !== undefined && body.drop !== true) {
      const keep = new Set((Array.isArray(body.items) ? body.items : []).map((it) => String(it?.id ?? '')));
      const lost = itemsOf(ws, cur.id)
        .filter((it) => !keep.has(it.id))
        .map((it) => ({ it, n: heldBy(it) }))
        .filter((x) => x.n);
      if (lost.length) {
        const holds = lost.map(({ it, n }) =>
          it.type === 'measure'
            ? `${it.id} (${it.metric}) holds: ${n} samples`
            : `${it.id} (${JSON.stringify(it.text)}) holds: ${n} answers`,
        );
        fail(
          400,
          `This would delete what ${holds.join('; ')}. ` +
            'Keep their ids in items to keep them, or send drop: true to delete them.',
        );
      }
    }
    const rows = followups.check(ws, body.followups);
    updateCampaign(ws, cur.id, {
      ...(body.name === undefined ? {} : { name: body.name }),
      ...(body.goal === undefined ? {} : { goal: body.goal }),
      ...(body.items === undefined ? {} : { items: agentItems(body.items), active: false }),
      ...(targets ? { targets, active: false } : {}),
      ...(body.analysis === undefined ? {} : { analysis: body.analysis }),
    });
    const warning = body.items === undefined ? null : mixedWarning(itemsOf(ws, cur.id));
    return {
      ok: true,
      id: cur.id,
      url: campaignUrl(cur.id),
      paused,
      ...(targets ? { reach: reachOf(inWs('campaigns', cur.id, ws)) } : {}),
      ...(warning ? { warning } : {}),
      followups: followups.put(ws, u.id, 'campaign', cur.id, rows),
    };
  });
}
