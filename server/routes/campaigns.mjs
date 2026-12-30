// Campaigns and their items: each question or measure of one.
import { now } from '../db.mjs';
import { DEFAULT_DAYS } from '../show.mjs';
import { trendOf, analysisOf } from '../followups.mjs';
import { fail, filters, period } from '../http.mjs';
import { asCampaign, inPeriod } from '../campaign-store.mjs';
import { answersIn, leadOf, resultOf, saysOf, spanOf as askedOn } from '../said.mjs';
import { DEFAULT_DAILY_CAP, DEFAULT_MAX_PER_TASK, sameModel, sameSkill } from '../pick.mjs';
import { namedSince, timeOf } from '../../web/question-time.mjs';

const DAY = 86400000;

export function campaignRoutes(app) {
  const {
    db,
    on,
    readOnly,
    requireUser,
    inWs,
    todayOf,
    compares,
    spanOf,
    campaignsOf,
    answerRows,
    dropQuestion,
    heldBy,
    dropMeasure,
    saveItems,
    itemsOf,
    talliesOf,
    statusOf,
    followups,
    teamsWithMembers,
    withData,
    withBlockData,
    createCampaign,
    updateCampaign,
    itemOf,
    labeler,
    askCostOf,
    reachOfQuestions,
    clock,
  } = app;

  on('GET', '/api/app/campaigns', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const days = period(url, 30);
    const today = todayOf(ws);
    const all = talliesOf(ws, { days });
    const [said, label] = [answersIn(db, ws, { zone: clock.zone ?? 0 }), labeler(ws)];
    const day0 = new Date(today).toISOString().slice(0, 10);
    return {
      campaigns: campaignsOf(ws).flatMap((c) => {
        // One campaign that cannot be read never takes the others with it.
        try {
          const items = itemsOf(ws, c.id);
          const t = all.of(c.id);
          const status = statusOf(c, items, true, t);
          const lead = leadOf(said.get(c.id) ?? []);
          // The skills, servers, routines, projects and models its triggers name ('*' for any), so the app can suggest the ones nothing watches yet.
          const named = (f) => [
            ...new Set(
              items.flatMap((x) =>
                x.conditions.filter((k) => k.f === f).map((k) => (k.v ? String(k.v).toLowerCase() : '*')),
              ),
            ),
          ];
          return [
            {
              ...asCampaign(c),
              covers: {
                skill: named('skill'),
                mcp: named('mcp'),
                routine: named('routine'),
                project: named('project'),
                model: named('model'),
              },
              measures: items.filter((x) => x.type === 'measure').length,
              questions: items.filter((x) => x.type === 'question').length,
              ...inPeriod(t),
              trend: trendOf(t.times, { days, now: today, compare: compares() }),
              collected: t.collected,
              status,
              says: saysOf(status, said.get(c.id) ?? [], { label }),
              // The question that line is about with its number, and its own time: the days it was answered on, and a yes or no week by week.
              lead: lead && {
                ...{ id: lead.id, text: lead.text, good: lead.good },
                no: items.filter((x) => x.type === 'question').findIndex((x) => x.id === lead.id) + 1,
              },
              span: askedOn(said.get(c.id) ?? []),
              time: timeOf(lead?.days ?? [], day0),
            },
          ];
        } catch (e) {
          console.error(`Campaign ${c.id} could not be read:`, e);
          return [];
        }
      }),
    };
  });
  /** The ids of the campaigns, newest first: what a page waiting for a new one asks every few seconds. */
  on('GET', '/api/app/campaigns/ids', ({ req }) => ({
    ids: db
      .all(
        'SELECT id FROM campaigns WHERE workspace_id = ? ORDER BY created_at DESC, rowid DESC',
        requireUser(req).workspace_id,
      )
      .map((c) => c.id),
  }));
  on('POST', '/api/app/campaigns', ({ req, body }) => {
    const u = requireUser(req);
    return createCampaign(u.workspace_id, body, u.id);
  });

  /**
   * How often what a campaign is about came up lately, so that its page can say when it will have its answers: { tasks, days }.
   * f, v: what it is about, as a condition, f left out for every task; in: only in this project; teams, people: ids, else everyone.
   * asks: how many questions it asks after one task. A person is asked so many a day at most, so on a busy day not every task counts.
   */
  on('GET', '/api/app/ask-pace', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const q = (k) => String(url.searchParams.get(k) ?? '').slice(0, 200);
    const [f, v, place] = [q('f'), q('v').toLowerCase(), q('in').toLowerCase()];
    const [teams, people] = ['teams', 'people'].map((k) => q(k).split(',').filter(Boolean));
    const reach = new Set([
      ...people,
      ...teamsWithMembers(ws)
        .filter((t) => teams.includes(t.id))
        .flatMap((t) => [...t.members]),
    ]);
    const names = (json) => {
      try {
        return Object.keys(JSON.parse(json));
      } catch {
        return [];
      }
    };
    const is = {
      skill: (r) => (v ? [r.skill, ...names(r.steps)].some((s) => s && sameSkill(s, v)) : Boolean(r.skill)),
      project: (r) => !v || r.project?.toLowerCase() === v,
      routine: (r) => (v ? r.routine?.toLowerCase() === v : Boolean(r.routine)),
      mcp: (r) => names(r.mcps).some((m) => !v || m.toLowerCase() === v),
      model: (r) => names(r.models).some((m) => !v || sameModel(m, v)),
    }[f];
    const rows = db.all(
      `SELECT user_id AS uid, day, project, skill, routine, steps, mcps, models, COUNT(*) AS n FROM runs
      WHERE workspace_id = ? AND start_at >= ? GROUP BY 1, 2, 3, 4, 5, 6, 7, 8`,
      ws,
      new Date(todayOf(ws) - 30 * DAY).toISOString(),
    );
    const mine = rows.filter(
      (r) => (!reach.size || reach.has(r.uid)) && (!place || r.project?.toLowerCase() === place) && (!is || is(r)),
    );
    const asks = Math.max(0, Math.round(Number(url.searchParams.get('asks'))) || 0);
    const w = db.get('SELECT max_per_task AS most, daily_cap AS cap FROM workspaces WHERE id = ?', ws);
    const each = Math.min(asks, w.most ?? DEFAULT_MAX_PER_TASK);
    const aDay = each ? Math.ceil((w.cap ?? DEFAULT_DAILY_CAP) / each) : Infinity;
    const days = new Map();
    for (const r of mine) days.set(`${r.uid} ${r.day}`, (days.get(`${r.uid} ${r.day}`) ?? 0) + r.n);
    return { tasks: [...days.values()].reduce((a, n) => a + Math.min(n, aDay), 0), days: 30 };
  });

  /** How many days hold all a campaign has, up to today: its page and its note read it since it was first asked, never over a period. */
  const allDays = (ws, id) => {
    const { at } = db.get(
      `SELECT MIN(at) AS at FROM (
        SELECT MIN(a.at) AS at FROM questions q CROSS JOIN answers a ON a.workspace_id = q.workspace_id AND a.question_id = q.id WHERE q.campaign_id = ?
        UNION ALL SELECT MIN(s.at) FROM measures m CROSS JOIN samples s ON s.measure_id = m.id WHERE m.campaign_id = ?)`,
      id,
      id,
    );
    return at ? Math.max(1, Math.ceil((Date.parse(spanOf(ws, 1).to) - Date.parse(at)) / DAY)) : 1;
  };
  on('GET', '/api/app/campaigns/([^/]+)', ({ req, url, params }) => {
    const u = requireUser(req);
    const ws = u.workspace_id;
    const c = inWs('campaigns', params[0], ws);
    const whole = url.searchParams.get('days') === 'all';
    const days = whole ? allDays(ws, c.id) : period(url, 30);
    const f = filters(url);
    const items = itemsOf(ws, c.id);
    // Whoever opens it is told when it reaches its goal.
    if (!readOnly)
      db.run('INSERT OR IGNORE INTO campaign_seen (campaign_id, user_id, at) VALUES (?,?,?)', c.id, u.id, now());
    const tally = talliesOf(ws, { only: c.id, days }).of(c.id);
    const status = statusOf(c, items, false, tally);
    const a = analysisOf(c);
    // only=status: what a page that waits for an analysis asks for every few seconds.
    if (url.searchParams.get('only') === 'status')
      return { campaign: asCampaign(c), collected: status.collected, status, analysis: status.analysis };
    const questions = items.filter((x) => x.type === 'question').map((x) => x.id);
    const { prevFrom, to } = spanOf(ws, days);
    const answers = questions.length ? answerRows(ws, prevFrom, { ...f, questions, to }) : [];
    const teams = teamsWithMembers(ws);
    const zone = clock.zone ?? 0;
    const today = new Date(todayOf(ws)).toISOString().slice(0, 10);
    const said = answersIn(db, ws, { only: c.id, zone }).get(c.id) ?? [];
    const time = new Map(said.map((q) => [q.id, q.kind === 'yes_no' ? timeOf(q.days, today) : null]));
    const result = new Map(said.map((q) => [q.id, resultOf(q)?.text]));
    const reach = questions.length ? reachOfQuestions(ws, c, items) : new Map();
    // The reasons below a yes or no, since the day it turned. That day is one of the whole time, so a shorter period has none.
    const since = new Map();
    let turn = null;
    for (const q of whole ? said : []) {
      const its = () => answers.filter((r) => r.question_id === q.id);
      if (q.kind === 'yes_no') turn = time.get(q.id)?.turn;
      else since.set(q.id, namedSince(turn, its(), zone));
    }
    const w = db.get('SELECT max_per_task AS most, daily_cap AS cap FROM workspaces WHERE id = ?', ws);
    return {
      days,
      limits: { task: w.most ?? DEFAULT_MAX_PER_TASK, day: w.cap ?? DEFAULT_DAILY_CAP },
      says: saysOf(status, said, { label: labeler(ws) }),
      lead: leadOf(said)?.id ?? null, // the question that line is about
      span: askedOn(said),
      cost: askCostOf(ws, c.id),
      campaign: asCampaign(c),
      ...inPeriod(tally),
      trend: trendOf(tally.times, { days, now: todayOf(ws), compare: compares() }),
      collected: tally.collected,
      status,
      // The analysis as a view's brief: each slide with the data of its line.
      analysis: a && {
        ...status.analysis,
        slides: (a.slides ?? []).map((s) => {
          const camp = s.campaign
            ? db.get('SELECT id, name, active FROM campaigns WHERE id = ? AND workspace_id = ?', s.campaign, ws)
            : null;
          return {
            ...(s.ql ? withBlockData(ws, s, DEFAULT_DAYS) : s),
            campaign: camp ? { id: camp.id, name: camp.name, active: Boolean(camp.active) } : undefined,
          };
        }),
      },
      // n: what each item holds, all time, so the page can warn before a save removes it.
      // time: what a yes or no was answered week by week since it was first asked, whatever the period. says: that, in the words of the list.
      // reach: how many tasks fitted a question, how often it was asked and answered, since it was first asked, whatever the period.
      // sinceDay: what the reasons below it are since the day it turned.
      items: items.map((it) => ({
        ...withData(ws, it, { days, f, limit: whole ? 500 : 30, answers, teams, series: !whole }),
        n: heldBy(it),
        ...(reach.get(it.id) ? { reach: reach.get(it.id) } : {}),
        ...(time.get(it.id) ? { time: time.get(it.id), says: result.get(it.id) } : {}),
        ...(since.get(it.id) ? { sinceDay: since.get(it.id) } : {}),
      })),
    };
  });
  on('POST', '/api/app/campaigns/([^/]+)', ({ req, params, body }) =>
    updateCampaign(requireUser(req).workspace_id, params[0], body),
  );

  on('POST', '/api/app/campaigns/([^/]+)/delete', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    const c = inWs('campaigns', params[0], ws);
    db.tx(() => {
      saveItems(ws, c.id, []);
      for (const t of ['campaign_seen', 'campaign_told']) db.run(`DELETE FROM ${t} WHERE campaign_id = ?`, c.id);
      db.run('DELETE FROM campaigns WHERE id = ?', c.id);
    });
    followups.drop(ws, 'campaign', c.id);
    return { ok: true };
  });

  /** One piece of data on its own page: the chart and every row behind it. */
  on('GET', '/api/app/items/([^/]+)', ({ req, url, params }) => {
    const ws = requireUser(req).workspace_id;
    const { row, item } = itemOf(ws, params[0]);
    const days = period(url, 30);
    const c = row.campaign_id ? db.get('SELECT * FROM campaigns WHERE id = ?', row.campaign_id) : null;
    return {
      days,
      campaign: c ? asCampaign(c) : null,
      item: withData(ws, item, { days, f: filters(url), limit: 500 }),
    };
  });

  on('POST', '/api/app/items/([^/]+)/view', ({ req, params, body }) => {
    const ws = requireUser(req).workspace_id;
    const { table, row } = itemOf(ws, params[0]);
    const view = /^[a-z]{1,20}$/.test(String(body.view ?? '')) ? body.view : fail(400, 'Unknown view');
    db.run(`UPDATE ${table} SET view = ? WHERE id = ?`, view, row.id);
    return { ok: true };
  });

  on('POST', '/api/app/items/([^/]+)/delete', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    const { table, row } = itemOf(ws, params[0]);
    db.tx(() => (table === 'measures' ? dropMeasure(row.id) : dropQuestion(ws, row.id)));
    return { ok: true };
  });
}
