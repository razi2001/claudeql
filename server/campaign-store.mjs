// Campaigns, their questions and measures in the database: read, checked, saved, matched to people, and with what they collected.
import { now, newId, DEFAULT_THEMES } from './db.mjs';
import { DEFAULT_DAILY_CAP } from './pick.mjs';
import { measureData, answerData } from './campaigns.mjs';
import { METRICS } from '../web/presets.mjs';
import { cleanConditions, cleanPace, parseQL, toQL } from '../web/ql.mjs';
import { oneLine } from './text.mjs';
import { cleanBrief } from '../web/boards.mjs';
import { campaignStatus, tallies, followupStore } from './followups.mjs';
import { MAX_QUESTION_LENGTH, fail, str, ql, name, project } from './http.mjs';
import { eyes } from './hidden.mjs';

/** "slow-tests" reads as "Slow tests" until someone names it. */
const fromSlug = (slug) => slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

export const conditionsOf = (q) => {
  try {
    return JSON.parse(q.conditions ?? '[]');
  } catch {
    return [];
  }
};
export const asQuestion = (q) => {
  const pace = {
    conditions: conditionsOf(q),
    every: q.every_n ?? 1,
    chance: q.chance ?? 100,
    cooldown: q.cooldown_h ?? 0,
    scope: q.scope ?? 'turn',
  };
  return {
    id: q.id,
    type: 'question',
    campaignId: q.campaign_id ?? null,
    view: q.view ?? null,
    text: q.text,
    kind: q.kind,
    teamId: q.team_id,
    project: q.project,
    good: q.good,
    problems: Boolean(q.problems),
    active: Boolean(q.active),
    since: q.state_at ?? q.created_at,
    offSince: q.active ? null : (q.state_at ?? null),
    ...pace,
    ql: toQL({ ...pace, kind: q.kind, text: q.text }),
  };
};
/** A query as the hook and the picker read it. */
export const asQuery = (q) => ({
  id: q.id,
  text: q.text,
  kind: q.kind,
  conditions: conditionsOf(q),
  every: q.every_n ?? 1,
  chance: q.chance ?? 100,
  cooldown: q.cooldown_h ?? 0,
  scope: q.scope ?? 'turn',
});

const MAX_ITEMS = 12;
const EVERYONE = { everyone: true, teams: [], people: [] };
export const targetsOf = (c) => {
  try {
    const t = JSON.parse(c.targets);
    return { everyone: Boolean(t.everyone), teams: t.teams ?? [], people: t.people ?? [] };
  } catch {
    return EVERYONE;
  }
};
/** Why a campaign as saved reaches nobody, or null. */
const nobodyWarning = (targets) => {
  const t = JSON.parse(targets);
  return t.everyone || t.teams.length || t.people.length
    ? null
    : 'It reaches nobody: its team or person no longer exists. Pick who it asks.';
};
/** Why its questions cannot be compared, or null: asked at other times, one gets many answers and another almost none. items: of itemsOf. */
export const mixedWarning = (items) => {
  const when = (q) => JSON.stringify([q.scope, ...q.conditions.map((k) => `${k.f} ${k.v ?? ''}`.toLowerCase()).sort()]);
  const questions = items.filter((x) => x.type === 'question');
  return new Set(questions.map(when)).size > 1
    ? 'Its questions are not asked after the same tasks, so one can get many answers and another almost none. To compare them, give them the same WHEN, and IN SESSION on all or on none.'
    : null;
};
const BASES = ['skill', 'mcp', 'routine', 'project', 'model', 'files', 'command'];
export const asCampaign = (c) => ({
  id: c.id,
  name: c.name,
  active: Boolean(c.active),
  since: c.state_at ?? c.created_at,
  base: c.base ?? null,
  baseValue: c.base_value ?? null,
  targets: targetsOf(c),
  goal: c.goal ?? null,
  // startedAt: the first time it was turned on (null for a draft). offSince: when it was last turned off, null while on.
  startedAt: c.started_at ?? null,
  offSince: c.active ? null : (c.state_at ?? null),
});
/** "Ask 20 more". */
const ASK_MORE = 20;
const MAX_GOAL = 10000;
/** A goal is a number of tasks, or nothing: with questions, tasks with an answer. */
const cleanGoal = (v) => {
  if (v === null || v === '' || v === 0) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_GOAL
    ? n
    : fail(400, `A goal is a number of tasks, from 1 to ${MAX_GOAL}`);
};
const asMeasure = (m) => ({
  id: m.id,
  type: 'measure',
  campaignId: m.campaign_id,
  metric: m.metric,
  text: METRICS[m.metric]?.label ?? m.metric,
  unit: METRICS[m.metric]?.unit ?? '',
  flag: Boolean(METRICS[m.metric]?.flag),
  conditions: conditionsOf(m),
  view: m.view ?? null,
});
/** Does this campaign reach this person? */
const reaches = (c, userId, teams) => {
  const t = targetsOf(c);
  return t.everyone || t.people.includes(userId) || t.teams.some((id) => teams.has(id));
};
export const inPeriod = (t) => ({ runs: t.now, lastData: t.lastData });

export function campaignStore(app) {
  const { db, origin, inWs, teamOrNull, clock, todayOf, startOf, endOf, compares, teamsOf } = app;

  const labeler = (ws) => {
    const named = new Map(
      db.all('SELECT slug, label FROM themes WHERE workspace_id = ?', ws).map((r) => [r.slug, r.label]),
    );
    return (slug) => named.get(slug) ?? DEFAULT_THEMES[slug] ?? fromSlug(slug);
  };
  const questionsOf = (ws) =>
    db.all('SELECT * FROM questions WHERE workspace_id = ? ORDER BY position, created_at', ws);
  const campaignsOf = (ws) =>
    db.all('SELECT * FROM campaigns WHERE workspace_id = ? ORDER BY position, created_at', ws);
  const measuresOf = (ws) => db.all('SELECT * FROM measures WHERE workspace_id = ? ORDER BY position, created_at', ws);

  /** Answers since `from`, with the names of who gave them and the run they were said in, where its session is known. f: the filters of the page, and `questions`, the ids to keep to, if any. */
  /** f.to: the moment they end, excluded; left out, there is no end. */
  function answerRows(ws, from, f = {}) {
    const where = ['a.workspace_id = ?', 'a.at >= ?'];
    const args = [ws, from];
    if (f.to) {
      where.push('a.at < ?');
      args.push(f.to);
    }
    if (f.team) {
      where.push('a.user_id IN (SELECT user_id FROM team_members WHERE team_id = ?)');
      args.push(f.team);
    }
    if (f.person) {
      where.push('a.user_id = ?');
      args.push(f.person);
    }
    if (f.project) {
      where.push('a.project = ?');
      args.push(f.project);
    }
    if (f.theme) {
      where.push('a.theme = ?');
      args.push(f.theme);
    }
    if (f.questions) {
      where.push(`a.question_id IN (${f.questions.map(() => '?').join(',')})`);
      args.push(...f.questions);
    }
    return db.all(
      `SELECT a.task_id, a.question_id, a.user_id, a.project, a.yes, a.text, a.theme, a.at, u.name AS person, r.id AS run
      FROM answers a JOIN users u ON u.id = a.user_id
      LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id
      LEFT JOIN runs r ON r.workspace_id = a.workspace_id AND r.id = t.run
      WHERE ${where.join(' AND ')} ORDER BY a.at`,
      ...args,
    );
  }

  function questionFields(ws, b, cur = {}) {
    // A whole ClaudeQL line can set the question, its kind, conditions and pacing at once.
    if (b.ql !== undefined) {
      const p = ql(() => parseQL(str(b.ql, 2000)));
      b = { ...b, conditions: p.conditions, every: p.every, chance: p.chance, cooldown: p.cooldown, scope: p.scope };
      if (p.text !== undefined) b.text = p.text;
      if (b.kind === undefined || b.kind === null) b.kind = p.kind ?? (cur.id ? undefined : 'text');
    }
    // One line: a line break could pass for the end of what quotes the question to an agent.
    const text = b.text === undefined ? cur.text : str(oneLine(b.text), MAX_QUESTION_LENGTH + 1);
    if (!text) fail(400, 'Write the question');
    if (text.length > MAX_QUESTION_LENGTH) fail(400, `Questions are ${MAX_QUESTION_LENGTH} characters at most`);
    const kind = b.kind === undefined ? cur.kind : b.kind;
    if (!['yes_no', 'text'].includes(kind)) fail(400, 'A question is yes/no or text');
    const conditions =
      b.conditions === undefined ? (cur.id ? conditionsOf(cur) : []) : ql(() => cleanConditions(b.conditions));
    const pace = ql(() =>
      cleanPace({
        every: b.every === undefined ? cur.every_n : b.every,
        chance: b.chance === undefined ? cur.chance : b.chance,
        cooldown: b.cooldown === undefined ? cur.cooldown_h : b.cooldown,
        scope: b.scope === undefined ? cur.scope : b.scope,
      }),
    );
    return {
      text,
      kind,
      conditions: JSON.stringify(conditions),
      every_n: pace.every,
      chance: pace.chance,
      cooldown_h: pace.cooldown,
      scope: pace.scope,
      team_id: b.teamId === undefined ? (cur.team_id ?? null) : teamOrNull(ws, b.teamId),
      project: b.project === undefined ? (cur.project ?? null) : project(b.project),
      good: b.good === undefined ? (cur.good ?? 'yes') : b.good === 'no' ? 'no' : 'yes',
      problems: b.problems === undefined ? (cur.problems ?? 0) : b.problems ? 1 : 0,
      active: b.active === undefined ? (cur.active ?? 1) : b.active ? 1 : 0,
    };
  }
  /**
   * Who a campaign reaches. Everyone only when asked for, or when nobody in particular was named. A team or a person that
   * no longer exists never widens it: with none left it reaches nobody, and the save says why.
   */
  function cleanTargets(ws, t) {
    const sent = (list) => (Array.isArray(list) ? list.length : 0);
    const ids = (list, table) =>
      [...new Set(Array.isArray(list) ? list.map(String) : [])]
        .filter((id) => db.get(`SELECT 1 AS ok FROM ${table} WHERE id = ? AND workspace_id = ?`, id, ws))
        .slice(0, 50);
    const teams = ids(t?.teams, 'teams');
    const people = ids(t?.people, 'users');
    const named = sent(t?.teams) + sent(t?.people) > 0;
    const everyone = t?.everyone === true || (!named && t?.everyone !== false);
    return JSON.stringify(everyone ? EVERYONE : { everyone: false, teams, people });
  }
  const liveCampaigns = (c) => {
    const teams = new Set(teamsOf(c.user_id));
    return new Set(
      campaignsOf(c.workspace_id)
        .filter((x) => x.active && reaches(x, c.user_id, teams))
        .map((x) => x.id),
    );
  };
  function dropQuestion(ws, id) {
    db.run('DELETE FROM answers WHERE workspace_id = ? AND question_id = ?', ws, id);
    db.run('DELETE FROM query_state WHERE question_id = ?', id);
    db.run('DELETE FROM asks WHERE question_id = ?', id);
    db.run('DELETE FROM question_runs WHERE question_id = ?', id);
    db.run('DELETE FROM questions WHERE id = ?', id);
  }
  /** How much an item holds, all time: its answers, or its samples. What removing it would delete. */
  const heldBy = (item) =>
    db.get(
      item.type === 'measure'
        ? 'SELECT COUNT(*) AS n FROM samples WHERE measure_id = ?'
        : 'SELECT COUNT(*) AS n FROM answers WHERE question_id = ?',
      item.id,
    ).n;
  function dropMeasure(id) {
    db.run('DELETE FROM samples WHERE measure_id = ?', id);
    db.run('DELETE FROM measures WHERE id = ?', id);
  }
  /**
   * Makes the campaign hold exactly these pieces, in this order. A piece with a known id is kept with its data.
   * known: the ids the form was loaded with. Only those can go: what someone else added meanwhile stays, after the rest. What holds data then
   * goes only with drop: true. Without known, all that is not in the list goes.
   */
  function saveItems(ws, cid, items, { known = null, drop = false } = {}) {
    talliesKept.delete(ws);
    if (!Array.isArray(items)) fail(400, 'The data to collect is a list');
    if (items.length > MAX_ITEMS) fail(400, `${MAX_ITEMS} pieces of data per campaign at most`);
    const curQ = new Map(db.all('SELECT * FROM questions WHERE campaign_id = ?', cid).map((r) => [r.id, r]));
    const curM = new Map(db.all('SELECT * FROM measures WHERE campaign_id = ?', cid).map((r) => [r.id, r]));
    const keep = new Set();
    const t = now();
    items.forEach((it, i) => {
      if (it?.type === 'measure') {
        if (!METRICS[it.metric]) fail(400, `Unknown measure. One of: ${Object.keys(METRICS).join(', ')}`);
        const conditions = JSON.stringify(ql(() => cleanConditions(it.conditions ?? [])));
        const cur = curM.get(String(it.id ?? ''));
        if (cur) {
          if (it.metric !== cur.metric && db.get('SELECT 1 AS ok FROM samples WHERE measure_id = ? LIMIT 1', cur.id))
            fail(400, 'A measure keeps its metric. Add a new one instead.');
          db.run(
            'UPDATE measures SET metric = ?, conditions = ?, position = ? WHERE id = ?',
            it.metric,
            conditions,
            i,
            cur.id,
          );
          keep.add(cur.id);
          return;
        }
        db.run(
          'INSERT INTO measures (id, workspace_id, campaign_id, metric, conditions, position, created_at) VALUES (?,?,?,?,?,?,?)',
          newId('m'),
          ws,
          cid,
          it.metric,
          conditions,
          i,
          t,
        );
        return;
      }
      const cur = curQ.get(String(it?.id ?? ''));
      // A new question is text unless it says otherwise, in its kind or its ASK line.
      const q = questionFields(ws, cur || it?.ql !== undefined ? it : { kind: 'text', ...it }, cur ?? {});
      if (cur) {
        if (q.kind !== cur.kind && db.get('SELECT 1 AS ok FROM answers WHERE question_id = ? LIMIT 1', cur.id))
          fail(400, 'A question with answers keeps its kind. Add a new one instead.');
        db.run(
          `UPDATE questions SET text = ?, kind = ?, good = ?, problems = ?, conditions = ?, every_n = ?, chance = ?,
          cooldown_h = ?, scope = ?, position = ? WHERE id = ?`,
          q.text,
          q.kind,
          q.good,
          q.problems,
          q.conditions,
          q.every_n,
          q.chance,
          q.cooldown_h,
          q.scope,
          i,
          cur.id,
        );
        keep.add(cur.id);
        return;
      }
      db.run(
        `INSERT INTO questions (id, workspace_id, campaign_id, text, kind, good, problems, active, conditions, every_n, chance,
        cooldown_h, scope, position, created_at) VALUES (?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)`,
        newId('q'),
        ws,
        cid,
        q.text,
        q.kind,
        q.good,
        q.problems,
        q.conditions,
        q.every_n,
        q.chance,
        q.cooldown_h,
        q.scope,
        i,
        t,
      );
    });
    const seen = Array.isArray(known) ? new Set(known.map(String)) : null;
    const gone = [...curQ.values(), ...curM.values()].filter((x) => !keep.has(x.id));
    const lost = seen ? gone.filter((x) => seen.has(x.id)) : gone;
    if (seen && !drop) {
      const held = lost
        .map((x) => ({ x, n: heldBy({ id: x.id, type: curM.has(x.id) ? 'measure' : 'question' }) }))
        .find((h) => h.n);
      if (held) {
        const { x, n } = held;
        const name = x.text ?? METRICS[x.metric]?.label ?? x.metric;
        const what = curM.has(x.id) ? 'sample' : 'answer';
        fail(409, `"${name}" holds ${n} ${n === 1 ? what : `${what}s`}. Removing it deletes them.`);
      }
    }
    if (seen)
      gone
        .filter((x) => !seen.has(x.id))
        .forEach((x, i) =>
          db.run(
            `UPDATE ${curM.has(x.id) ? 'measures' : 'questions'} SET position = ? WHERE id = ?`,
            items.length + i,
            x.id,
          ),
        );
    for (const x of lost) curM.has(x.id) ? dropMeasure(x.id) : dropQuestion(ws, x.id);
  }
  function campaignFields(ws, b, cur = {}) {
    const base = b.base === undefined ? (cur.base ?? null) : BASES.includes(b.base) ? b.base : null;
    return {
      name: b.name === undefined ? cur.name : name(b.name, 'campaign'),
      base,
      base_value: base
        ? b.baseValue === undefined
          ? (cur.base_value ?? null)
          : str(b.baseValue, 200)?.trim() || null
        : null,
      targets: b.targets === undefined ? (cur.targets ?? JSON.stringify(EVERYONE)) : cleanTargets(ws, b.targets),
      active: b.active === undefined ? (cur.active ?? 1) : b.active ? 1 : 0,
      goal: b.goal === undefined ? (cur.goal ?? null) : cleanGoal(b.goal),
    };
  }
  const itemsOf = (ws, cid) =>
    [
      ...db
        .all('SELECT * FROM questions WHERE workspace_id = ? AND campaign_id = ?', ws, cid)
        .map((q) => ({ ...asQuestion(q), position: q.position, row: q })),
      ...db
        .all('SELECT * FROM measures WHERE workspace_id = ? AND campaign_id = ?', ws, cid)
        .map((m) => ({ ...asMeasure(m), position: m.position, row: m })),
    ].sort((a, b) => a.position - b.position || a.type.localeCompare(b.type));
  /** What campaigns collected, read once for all of them (followups.mjs tallies). only: one campaign. days: a period, for the runs in it and their trend. */
  const talliesOf = (ws, { only = null, days = 30 } = {}) => {
    const [from, to] = [startOf(ws, days), endOf(ws)];
    const key = [only, days, from, to, clock.zone ?? 0, eyes()].join('|');
    const had = talliesKept.get(ws)?.get(key);
    if (had && Date.now() < had.until) return had.all;
    const t = performance.now();
    const all = tallies(db, ws, { only, days, from, to, now: todayOf(ws), zone: clock.zone ?? 0 });
    const took = performance.now() - t;
    // Three pages read this, and one of them every few seconds. A slow reading is kept twenty times as long as it took, a minute at
    // most, so a large team never keeps the server busy with it. A quick one is not kept, and a change to a campaign drops them.
    if (took > 150) {
      if (!talliesKept.has(ws)) talliesKept.set(ws, new Map());
      const kept = talliesKept.get(ws);
      for (const [k, v] of kept) if (Date.now() >= v.until) kept.delete(k);
      kept.set(key, { all, until: Date.now() + Math.min(60000, took * 20) });
    }
    return all;
  };
  const talliesKept = new Map();
  /** A campaign that has what it asked for stops by itself: it asks nobody more, and keeps what it found. ids: those that got data, or a goal. */
  function stopAtGoal(ws, ids) {
    for (const id of new Set(ids)) {
      const c = db.get(
        'SELECT id, goal FROM campaigns WHERE id = ? AND workspace_id = ? AND active = 1 AND goal > 0',
        id,
        ws,
      );
      const t = c && tallies(db, ws, { only: id }).of(id);
      if (!t || t.collected < c.goal) continue;
      db.run('UPDATE campaigns SET active = 0, state_at = ? WHERE id = ?', t.reachedAt ?? now(), id);
      talliesKept.delete(ws);
    }
  }
  /**
   * What asking cost one campaign: { usd, of (the tasks it asked in), measured } or null where none was measured. A task that was asked for two
   * campaigns is shared between them, by their questions.
   */
  function askCostOf(ws, id) {
    const r = db.get(
      `WITH k AS (SELECT a.task_id, SUM(q.campaign_id = ?) AS mine, COUNT(*) AS n FROM asks a JOIN questions q ON q.id = a.question_id
        WHERE a.workspace_id = ? AND a.task_id IN (SELECT x.task_id FROM questions y CROSS JOIN asks x ON x.question_id = y.id WHERE y.campaign_id = ?)
        GROUP BY a.task_id)
      SELECT COUNT(*) AS n, COUNT(t.ask_cost) AS measured, SUM(t.ask_cost * k.mine / k.n) AS usd FROM k
      LEFT JOIN tasks t ON t.workspace_id = ? AND t.task_id = k.task_id`,
      id,
      ws,
      id,
      ws,
    );
    return r.measured ? { usd: r.usd, of: r.n, measured: r.measured } : null;
  }
  /**
   * How far each question of a campaign came, since it was first asked, as counts alone: id → { matched, asked, answered }.
   * matched: the tasks that fitted it while it was live; of a question IN SESSION, the sessions. asked: how often it was asked.
   * One that is not known is null: older data has answers with no ask, or asks with no match, and a campaign never turned on counted nothing.
   */
  function reachOfQuestions(ws, c, items) {
    const rows = db.all(
      `SELECT q.id, q.scope,
        (SELECT COUNT(*) FROM answers a WHERE a.workspace_id = q.workspace_id AND a.question_id = q.id) AS answered,
        (SELECT COUNT(*) FROM asks a WHERE a.question_id = q.id) AS asked
      FROM questions q WHERE q.workspace_id = ? AND q.campaign_id = ?`,
      ws,
      c.id,
    );
    const count = (sql) => new Map(db.all(sql, ws, c.id).map((r) => [r.id, r.n]));
    const OF = 'IN (SELECT id FROM questions WHERE workspace_id = ? AND campaign_id = ?) GROUP BY question_id';
    const hits = count(`SELECT question_id AS id, SUM(hits) AS n FROM query_state WHERE question_id ${OF}`);
    // A question IN SESSION matches again at each turn until it is asked: its sessions are counted. A run is "<session>:<n>".
    const sessions = items.some((x) => x.scope === 'session')
      ? count(`SELECT question_id AS id, COUNT(DISTINCT user_id || ' ' || rtrim(rtrim(run, '0123456789'), ':')) AS n
          FROM question_runs WHERE question_id ${OF}`)
      : new Map();
    // Asked or answered, and not one match written down: this data is from before they were counted, so none is no news.
    const counted = Boolean(c.started_at) && !rows.some((r) => (r.asked || r.answered) && !hits.get(r.id));
    return new Map(
      rows.map(({ id, scope, asked, answered }) => {
        const matched = (scope === 'session' ? sessions : hits).get(id) ?? 0;
        const known = asked >= answered;
        return [
          id,
          { matched: counted && known && matched >= asked ? matched : null, asked: known ? asked : null, answered },
        ];
      }),
    );
  }
  const collectedOf = (c) => talliesOf(c.workspace_id, { only: c.id }).of(c.id).collected;
  /** Where a campaign stands: never deployed, deployed with nothing yet and why, collecting, at its goal, or analyzed. */
  const statusOf = (c, items, brief = false, tally = null) => {
    const teams = new Map();
    const reach = (userId) => {
      if (!teams.has(userId)) teams.set(userId, new Set(teamsOf(userId)));
      return reaches(c, userId, teams.get(userId));
    };
    return campaignStatus(db, c, items, {
      reaches: reach,
      brief,
      tally,
      cap: db.get('SELECT daily_cap FROM workspaces WHERE id = ?', c.workspace_id)?.daily_cap ?? DEFAULT_DAILY_CAP,
    });
  };
  const followups = followupStore(db, fail);
  function sampleRows(measureId, from, f = {}) {
    const where = ['s.measure_id = ?', 's.at >= ?'];
    const args = [measureId, from];
    if (f.to) {
      where.push('s.at < ?');
      args.push(f.to);
    }
    if (f.team) {
      where.push('s.user_id IN (SELECT user_id FROM team_members WHERE team_id = ?)');
      args.push(f.team);
    }
    if (f.person) {
      where.push('s.user_id = ?');
      args.push(f.person);
    }
    if (f.project) {
      where.push('s.project = ?');
      args.push(f.project);
    }
    return db.all(
      `SELECT s.value, s.at, s.project, s.user_id, u.name AS person FROM samples s JOIN users u ON u.id = s.user_id
      WHERE ${where.join(' AND ')} ORDER BY s.at`,
      ...args,
    );
  }
  /** The workspace's teams with their members, for the split by team. */
  const teamsWithMembers = (ws) => {
    const members = new Map();
    for (const r of db.all(
      'SELECT m.team_id, m.user_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE t.workspace_id = ?',
      ws,
    )) {
      (members.get(r.team_id) ?? members.set(r.team_id, new Set()).get(r.team_id)).add(r.user_id);
    }
    return db
      .all('SELECT id, name, emoji FROM teams WHERE workspace_id = ? ORDER BY created_at', ws)
      .map((t) => ({ ...t, members: members.get(t.id) ?? new Set() }));
  };
  /** What a campaign's charts read: from the first day of the period before, or of this one where there is none, to the end of this one. */
  const spanOf = (ws, days) => ({ prevFrom: startOf(ws, compares() ? days * 2 : days), to: endOf(ws) });
  /** One piece of data with what its chart draws. to: null for all there is, whatever period the request stands on. */
  function withData(ws, item, { days, f, limit, answers, series = true, teams, to = endOf(ws) }) {
    const from = startOf(ws, days);
    const { prevFrom } = spanOf(ws, days);
    f = { ...f, to };
    const { row, position, ...out } = item;
    teams ??= teamsWithMembers(ws);
    if (item.type === 'measure')
      return {
        ...out,
        data: measureData(sampleRows(item.id, prevFrom, f), {
          from,
          days,
          limit,
          series,
          teams,
          now: todayOf(ws),
          zone: clock.zone ?? 0,
        }),
      };
    const rows = (answers ?? answerRows(ws, prevFrom, { ...f, questions: [item.id] })).filter(
      (r) => r.question_id === item.id,
    );
    return {
      ...out,
      data: {
        ...answerData(row, rows, {
          from,
          days,
          limit,
          label: labeler(ws),
          series,
          teams,
          now: todayOf(ws),
          zone: clock.zone ?? 0,
        }),
        asked: db.get(
          'SELECT COUNT(*) AS n FROM asks WHERE question_id = ? AND at >= ? AND at < ?',
          item.id,
          from,
          to ?? '9999',
        ).n,
      },
    };
  }
  /** A brief as it is stored: checked, its campaigns known to this workspace, and dated now. */
  function briefIn(ws, v) {
    const brief = ql(() => cleanBrief(v));
    if (!brief) return null;
    brief.slides.forEach((s, i) => {
      if (s.campaign && !db.get('SELECT 1 FROM campaigns WHERE id = ? AND workspace_id = ?', s.campaign, ws))
        fail(400, `Slide ${i + 1}: no campaign has the id ${s.campaign}`);
    });
    return JSON.stringify({ written: now(), ...brief });
  }

  /** createdBy: the person who made it, told when it reaches its goal. */
  function createCampaign(ws, body, createdBy = null) {
    const c = campaignFields(ws, body);
    if (!c.name) fail(400, 'Name the campaign');
    const id = newId('c');
    db.tx(() => {
      const position = (db.get('SELECT MAX(position) AS p FROM campaigns WHERE workspace_id = ?', ws).p ?? -1) + 1;
      db.run(
        `INSERT INTO campaigns (id, workspace_id, name, active, base, base_value, targets, goal, position, created_at,
        deployed_at, started_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        ws,
        c.name,
        c.active,
        c.base,
        c.base_value,
        c.targets,
        c.goal,
        position,
        now(),
        c.active ? now() : null,
        c.active ? now() : null,
        createdBy,
      );
      saveItems(ws, id, body.items ?? []);
      if (c.active && !itemsOf(ws, id).length) fail(400, 'Add a question or a measure before you turn it on');
    });
    const warning = nobodyWarning(c.targets);
    return { id, ...(warning ? { warning } : {}) };
  }

  function updateCampaign(ws, id, body) {
    const cur = inWs('campaigns', id, ws);
    // One that is done and turned on again asks as many more: at its old goal it would stop at the next answer.
    if (body.active === true && !cur.active && cur.goal && body.goal === undefined) {
      const had = collectedOf(cur);
      if (had >= cur.goal) body = { ...body, goal: Math.min(MAX_GOAL, had + ASK_MORE) };
    }
    const c = campaignFields(ws, body, cur);
    // analysis: left out keeps it, null removes it, a list of slides replaces it. It is dated now and keeps how many runs it read.
    const analysis =
      body.analysis === undefined
        ? undefined
        : body.analysis === null
          ? null
          : JSON.stringify({
              written: now(),
              runs: collectedOf(cur),
              slides: JSON.parse(briefIn(ws, body.analysis)).slides,
            });
    db.tx(() => {
      db.run(
        'UPDATE campaigns SET name = ?, active = ?, base = ?, base_value = ?, targets = ?, goal = ? WHERE id = ?',
        c.name,
        c.active,
        c.base,
        c.base_value,
        c.targets,
        c.goal,
        cur.id,
      );
      talliesKept.delete(ws);
      if (analysis !== undefined) db.run('UPDATE campaigns SET analysis = ? WHERE id = ?', analysis, cur.id);
      if (c.active && !cur.active)
        db.run(
          'UPDATE campaigns SET deployed_at = ?, started_at = COALESCE(started_at, ?) WHERE id = ?',
          now(),
          now(),
          cur.id,
        );
      // A new goal is a new wait: the agent is told again when it is reached.
      if ((c.goal ?? null) !== (cur.goal ?? null)) {
        db.run('UPDATE campaigns SET told_at = NULL WHERE id = ?', cur.id);
        db.run('DELETE FROM campaign_told WHERE campaign_id = ?', cur.id);
      }
      if (Boolean(c.active) !== Boolean(cur.active))
        db.run('UPDATE campaigns SET state_at = ? WHERE id = ?', now(), cur.id);
      if (body.items !== undefined) saveItems(ws, cur.id, body.items, { known: body.known, drop: body.drop === true });
      if (c.active && !cur.active && !itemsOf(ws, cur.id).length)
        fail(400, 'Add a question or a measure before you turn it on');
    });
    if (c.active && c.goal) stopAtGoal(ws, [cur.id]);
    const warning = body.targets === undefined ? null : nobodyWarning(c.targets);
    return { ok: true, ...(warning ? { warning } : {}) };
  }

  const itemOf = (ws, id) => {
    const table = String(id).startsWith('m_') ? 'measures' : 'questions';
    const row = inWs(table, id, ws);
    return {
      table,
      row,
      item: { ...(table === 'measures' ? asMeasure(row) : asQuestion(row)), position: row.position, row },
    };
  };
  const campaignUrl = (id) => `${origin}/#/c/${id}`;

  return {
    labeler,
    questionsOf,
    campaignsOf,
    measuresOf,
    answerRows,
    questionFields,
    liveCampaigns,
    dropQuestion,
    heldBy,
    dropMeasure,
    saveItems,
    itemsOf,
    talliesOf,
    statusOf,
    stopAtGoal,
    askCostOf,
    reachOfQuestions,
    followups,
    teamsWithMembers,
    spanOf,
    withData,
    briefIn,
    createCampaign,
    updateCampaign,
    itemOf,
    campaignUrl,
  };
}
