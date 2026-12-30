// The analysis loop on the server: where a campaign stands (its status), and follow-ups tracked against the data.
// A follow-up is one change to make after a brief or an analysis. With a SHOW line, its number is kept from before the change and read again after.
import { now, newId } from './db.mjs';
import { runShow } from './show.mjs';
import { unknownName, findNames } from './names.mjs';
import { MEASURES, parseShow, toShow } from '../web/show.mjs';
import { statusLine, statusShort } from '../web/analysis.mjs';
import { namesSomebody } from './hidden.mjs';

const DAY = 86400000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOf = (day) => Date.parse(`${day}T00:00:00Z`);
const round = (n) => Math.round(n * 1e4) / 1e4;

export const MAX_FOLLOWUPS = 8;
export const MAX_FOLLOWUP_TITLE = 140;
export const MAX_FOLLOWUP_TEXT = 400;
export const FOLLOWUP_DAYS = 7;
const MAX_FOLLOWUP_DAYS = 90;
const STATES = ['open', 'done', 'dropped'];
/** How many of the skills, routines and servers a campaign watches are named in its status. */
const MAX_REASONS = 3;

/** What was found in a campaign, or null. Where names are hidden, a slide about somebody is left out. */
export const analysisOf = (c) => {
  try {
    const a = c.analysis ? JSON.parse(c.analysis) : null;
    return a && { ...a, slides: (a.slides ?? []).filter((s) => !namesSomebody(s)) };
  } catch {
    return null;
  }
};

/**
 * Runs per bucket of a period and of the period before it, from the times of the runs: [{ t (ms), n (how many) }], in any order.
 * Day buckets up to 30 days, week buckets past that, whole days up to the day of `now`, as the campaign's charts cut them.
 * Returns { before, spark, beforeSpark }: before is the count of the period before; the sparks hold one count per bucket, oldest first.
 * compare: false when there is no period before, which is then null in both.
 */
export function trendOf(times, { days, now = Date.now(), compare = true }) {
  const step = (days > 30 ? 7 : 1) * DAY;
  const n = Math.max(1, Math.round((days * DAY) / step));
  const end = (Math.floor(now / DAY) + 1) * DAY;
  const from = end - n * step;
  const spark = new Array(n).fill(0);
  const beforeSpark = new Array(n).fill(0);
  // The count before is cut on the exact period, as the count of runs is: the buckets may reach a few days further.
  const cut = end - days * DAY;
  let before = 0;
  for (const { t, n: k } of times) {
    if (t < cut && t >= cut - days * DAY) before += k;
    if (t >= end || t < from - n * step) continue;
    if (t >= from) spark[Math.floor((t - from) / step)] += k;
    else beforeSpark[Math.floor((t - (from - n * step)) / step)] += k;
  }
  return { before: compare ? before : null, spark, beforeSpark: compare ? beforeSpark : null };
}

/**
 * What campaigns collected, read once for all of them: a Map of campaign id to its tally. only: one campaign, else every one of the workspace.
 * Each: { runs, lastData, now, times, collected, answers, week, reachedAt }.
 * - runs: the runs it asked or counted something in, and lastData, when it last did. A run with a figure and a question is one run;
 *   rows from plugins that name no run count one per turn. now: those from `from` until `to` (the figure next to the charts of a period).
 *   times: [{ t, n }], runs per day over the last `days` days and the ones before, for trendOf. None of them is compared with the goal.
 * - collected: the runs that count toward the goal. A campaign with questions is there to get answers: a run where a question was asked
 *   and never answered is no step toward it. One of measures alone counts the runs it measured. week: those of the last 7 days.
 *   reachedAt: when the one that reached the goal first counted. answers: every answer, all time.
 */
export function tallies(
  db,
  ws,
  { only = null, from = '9999', to = '9999', days = 30, now = Date.now(), zone = 0, today = Date.now() } = {},
) {
  const empty = () => ({
    runs: 0,
    lastData: null,
    now: 0,
    times: [],
    collected: 0,
    answers: 0,
    week: 0,
    reachedAt: null,
  });
  const out = new Map();
  const get = (id) => {
    if (!out.has(id)) out.set(id, empty());
    return out.get(id);
  };
  const scope = (a) => `${a}.workspace_id = ?${only ? ` AND ${a}.campaign_id = ?` : ''}`;
  const args = only ? [ws, only] : [ws];
  const since = new Date(now - 2 * days * DAY - 7 * DAY).toISOString();
  const local = zone
    ? `strftime('%Y-%m-%d', at, '${zone > 0 ? '+' : ''}${Math.trunc(zone)} minutes')`
    : 'substr(at, 1, 10)';
  for (const r of db.all(
    `WITH r AS MATERIALIZED (SELECT cid, user_id, k, MAX(at) AS at FROM (
      SELECT q.campaign_id AS cid, a.user_id, COALESCE(a.run, a.at) AS k, a.at FROM questions q CROSS JOIN asks a ON a.question_id = q.id WHERE ${scope('q')}
      UNION ALL SELECT m.campaign_id, s.user_id, COALESCE(s.run, s.at), s.at FROM measures m CROSS JOIN samples s ON s.measure_id = m.id WHERE ${scope('m')}
    ) GROUP BY cid, user_id, k)
    SELECT cid, NULL AS day, COUNT(*) AS n, SUM(at >= ? AND at < ?) AS inside, MAX(at) AS last FROM r GROUP BY cid
    UNION ALL SELECT cid, ${local} AS day, COUNT(*), 0, NULL FROM r WHERE at >= ? GROUP BY cid, 2`,
    ...args,
    ...args,
    from,
    to,
    since,
  )) {
    const t = get(r.cid);
    if (r.day == null) Object.assign(t, { runs: r.n, now: r.inside, lastData: r.last });
    else t.times.push({ t: Date.parse(r.day), n: r.n });
  }
  const week = new Date(today - 7 * DAY).toISOString();
  for (const r of db.all(
    `WITH g AS MATERIALIZED (
      SELECT q.campaign_id AS cid, a.user_id, COALESCE(t.run, a.task_id) AS k, MIN(a.at) AS at, COUNT(*) AS said FROM questions q
        CROSS JOIN answers a ON a.workspace_id = q.workspace_id AND a.question_id = q.id
        LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id AND t.user_id = a.user_id WHERE ${scope('q')} GROUP BY 1, 2, 3
      UNION ALL SELECT m.campaign_id, s.user_id, COALESCE(s.run, s.at), MIN(s.at), 0 FROM measures m CROSS JOIN samples s ON s.measure_id = m.id
        WHERE ${scope('m')} AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.campaign_id = m.campaign_id) GROUP BY 1, 2, 3)
    SELECT cid, 'n' AS what, COUNT(*) AS n, SUM(said) AS said, SUM(at >= ?) AS week, NULL AS at FROM g GROUP BY cid
    UNION ALL SELECT cid, 'goal', 0, 0, 0, at FROM (SELECT g.cid, g.at, c.goal, ROW_NUMBER() OVER (PARTITION BY g.cid ORDER BY g.at) AS nth
      FROM campaigns c CROSS JOIN g ON g.cid = c.id WHERE c.workspace_id = ? AND c.goal > 0) WHERE nth = goal`,
    ...args,
    ...args,
    week,
    ws,
  )) {
    const t = get(r.cid);
    if (r.what === 'goal') t.reachedAt = r.at;
    else Object.assign(t, { collected: r.n, answers: r.said, week: r.week });
  }
  return { of: (id) => out.get(id) ?? empty() };
}

/** The skills, routines and MCP servers a campaign's conditions name. */
function watched(items) {
  const out = new Map();
  for (const it of items) {
    for (const k of it.conditions ?? [])
      if (['skill', 'routine', 'mcp'].includes(k.f) && k.v)
        out.set(`${k.f}:${String(k.v).toLowerCase()}`, { f: k.f, name: String(k.v) });
  }
  return [...out.values()].slice(0, MAX_REASONS);
}

/** When a skill, a routine or an MCP server was last seen at work. A time known to the day only comes at noon. */
function lastRan(db, ws, { f, name }) {
  const low = name.toLowerCase();
  const latest = (...list) => list.filter(Boolean).sort().pop() ?? null;
  if (f === 'mcp')
    return (
      db.get('SELECT MAX(last_at) AS at FROM mcps_seen WHERE workspace_id = ? AND lower(name) = ?', ws, low).at ?? null
    );
  if (f === 'routine') {
    const day = db.get(
      'SELECT MAX(day) AS d FROM usage_routine_runs WHERE workspace_id = ? AND lower(routine) = ?',
      ws,
      low,
    ).d;
    return (
      db.get('SELECT MAX(end_at) AS at FROM runs WHERE workspace_id = ? AND lower(routine) = ?', ws, low).at ??
      (day ? `${day}T12:00:00.000Z` : null)
    );
  }
  // "deploy" is also "team:deploy": a skill may come from a plugin.
  const tail = [low, low.length + 1, `:${low}`];
  return latest(
    db.get(
      'SELECT MAX(end_at) AS at FROM runs WHERE workspace_id = ? AND (lower(skill) = ? OR substr(lower(skill), -?) = ?)',
      ws,
      ...tail,
    ).at,
    db.get(
      'SELECT MAX(last_at) AS at FROM skills_seen WHERE workspace_id = ? AND (lower(name) = ? OR substr(lower(name), -?) = ?)',
      ws,
      ...tail,
    ).at,
  );
}

/**
 * Where a campaign stands. c: its row. items: its pieces, each { id, type, conditions }.
 * reaches(userId): does the campaign reach this person; it narrows the machines counted.
 * brief: for a list, without the reasons. tally: what it collected, from tallies. cap: the questions one person gets in a day.
 * tz: the time zone of the dates in `line`; the page writes its own with the reader's.
 * Returns { state, at, collected, runs, goal, answers, questions, pace, reasons, analysis: { written, runs, newRuns } | null, ready, line, short }.
 * collected: the runs that count toward the goal, as in tallies. pace: those runs a day.
 * runs: every run it asked or counted something in: it says whether there is data to show, and nothing about the goal.
 * state: draft (never deployed), waiting (deployed, nothing yet), collecting, paused, reached (its goal), analyzed.
 * ready: its goal is reached and, when it asks questions, at least one was answered.
 */
export function campaignStatus(
  db,
  c,
  items,
  { reaches = () => true, brief = false, tally = null, cap = null, today = Date.now(), tz = 'UTC' } = {},
) {
  const questions = items.filter((x) => x.type === 'question');
  const week = new Date(today - 7 * DAY).toISOString();
  // A campaign that measured runs and has not asked yet has data to show: it is collecting, at 0 of its goal.
  const {
    runs,
    collected,
    answers,
    week: inWeek,
    reachedAt,
  } = tally ?? tallies(db, c.workspace_id, { only: c.id, today }).of(c.id);
  const goal = c.goal ?? null;
  const full = Boolean(goal) && collected >= goal;
  const a = analysisOf(c);
  const state = a
    ? 'analyzed'
    : !c.deployed_at
      ? 'draft'
      : full
        ? 'reached'
        : !c.active
          ? 'paused'
          : runs || collected
            ? 'collecting'
            : 'waiting';
  const out = {
    state,
    at: null,
    collected,
    runs,
    goal,
    answers,
    questions: questions.length,
    pace: null,
    reasons: [],
    analysis: a ? { written: a.written, runs: a.runs ?? 0, newRuns: Math.max(0, collected - (a.runs ?? 0)) } : null,
    ready: full && (!questions.length || answers > 0),
  };
  if (state === 'analyzed') out.at = a.written;
  else if (state === 'reached') {
    // An answer sent late keeps the time of its task, which can be before the campaign began: it was never reached before it began.
    const at = reachedAt;
    const began = c.started_at ?? c.deployed_at;
    out.at = at && began && at < began ? began : at;
  } else if (state === 'paused') out.at = c.state_at ?? c.deployed_at;
  else if (state !== 'draft') out.at = c.deployed_at;
  if (state === 'collecting' && inWeek >= 3) {
    // Runs a day over the last 7 days, or since it began when that is shorter: one that was changed and deployed again kept its runs.
    const span = Math.min(7, Math.max(1, (today - Date.parse(c.started_at ?? c.deployed_at)) / DAY));
    out.pace = Math.round((inWeek / span) * 100) / 100;
  }
  if (state === 'waiting' && !brief) {
    for (const w of watched(items)) {
      const at = lastRan(db, c.workspace_id, w);
      out.reasons.push(at && at > c.deployed_at ? { kind: 'ran', name: w.name, at } : { kind: 'idle', name: w.name });
    }
    const used = db
      .all(
        'SELECT user_id FROM connections WHERE workspace_id = ? AND revoked_at IS NULL AND last_used_at >= ?',
        c.workspace_id,
        week,
      )
      .filter((x) => reaches(x.user_id));
    out.reasons.push({ kind: 'machines', n: used.length });
  }
  // The line says what it has always said: the two reasons below are for the page, which has its own words for them. They hold as well when a task
  // was counted and no agent was asked: it no longer waits for a task, and still nothing comes.
  const line = statusLine(out, tz);
  if ((state === 'waiting' || (state === 'collecting' && questions.length && !answers)) && !brief) {
    const t = (() => {
      try {
        return JSON.parse(c.targets);
      } catch {
        return { everyone: true };
      }
    })();
    const there = (table, ids) =>
      (ids ?? []).some((id) =>
        db.get(`SELECT 1 AS x FROM ${table} WHERE id = ? AND workspace_id = ?`, id, c.workspace_id),
      );
    if (!t.everyone && !there('users', t.people) && !there('teams', t.teams)) out.reasons.push({ kind: 'nobody' });
    else if (cap && questions.length) {
      const day = new Date(today - DAY).toISOString();
      // Whose tasks fitted it since it began, asked or not. Before the first one: whoever it reaches and was here this week.
      const began = c.started_at ?? c.deployed_at;
      const had = db.all(
        `SELECT r.user_id FROM questions q CROSS JOIN question_runs r ON r.question_id = q.id WHERE q.campaign_id = ? AND r.at >= ?
        UNION SELECT s.user_id FROM measures m CROSS JOIN samples s ON s.measure_id = m.id WHERE m.campaign_id = ? AND s.at >= ?`,
        c.id,
        began,
        c.id,
        began,
      );
      const here = () =>
        db.all(
          'SELECT DISTINCT user_id FROM connections WHERE workspace_id = ? AND revoked_at IS NULL AND last_used_at >= ?',
          c.workspace_id,
          week,
        );
      const people = (had.length ? had : here()).map((x) => x.user_id).filter(reaches);
      if (
        people.length &&
        people.every((id) => db.get('SELECT COUNT(*) AS n FROM asks WHERE user_id = ? AND at >= ?', id, day).n >= cap)
      )
        out.reasons.push({ kind: 'cap', n: cap });
    }
  }
  return { ...out, line, short: statusShort(out) };
}

/** Follow-ups of one workspace's views and campaigns. fail(status, message) answers the request with an error. */
export function followupStore(db, fail) {
  /** The one number of a line over the days from `from` to `to`, both included. runShow adds up from a day on, so it is one total less another. */
  function total(ws, q, from, to, today = Date.now()) {
    const m = q.measures[0];
    const since = (day) => {
      const n = Math.round((startOf(dayOf(today)) - startOf(day)) / DAY) + 1;
      return n < 1 ? 0 : (runShow(db, ws, q, { days: n, today }).rows[0]?.[m] ?? 0);
    };
    return round(since(from) - since(dayOf(startOf(to) + DAY)));
  }
  /** The last `days` days, today included. */
  const lately = (ws, q, days, today = Date.now()) =>
    total(ws, q, dayOf(today - (days - 1) * DAY), dayOf(today), today);

  /**
   * Checks what an agent sent and takes each line's number as it is now. Returns the rows to keep, or null when nothing was sent.
   * Nothing is written here, so a list with a mistake leaves everything as it was.
   */
  function check(ws, list) {
    if (list === undefined) return null;
    if (list !== null && !Array.isArray(list)) fail(400, 'followups is a list');
    if ((list ?? []).length > MAX_FOLLOWUPS) fail(400, `${MAX_FOLLOWUPS} follow-ups at most`);
    const titles = new Set();
    return (list ?? []).map((f, i) => {
      const where = `Follow-up ${i + 1}`;
      const title = String(f?.title ?? '').trim();
      if (!title) fail(400, `${where}: a follow-up needs a title that says what to change`);
      if (title.length > MAX_FOLLOWUP_TITLE)
        fail(400, `${where}: the title is ${MAX_FOLLOWUP_TITLE} characters at most`);
      if (titles.has(title.toLowerCase())) fail(400, `${where}: "${title}" is there twice`);
      titles.add(title.toLowerCase());
      // Left out keeps what the follow-up had; an empty one clears it.
      const said = (v) => (v === undefined || v === null ? undefined : String(v).trim() || null);
      const text = String(f.text ?? '').trim();
      if (text.length > MAX_FOLLOWUP_TEXT) fail(400, `${where}: text is ${MAX_FOLLOWUP_TEXT} characters at most`);
      const ask = String(f.ask ?? '').trim();
      if (ask.length > 400) fail(400, `${where}: ask is 400 characters at most`);
      const out = {
        title,
        text: said(f.text),
        ask: said(f.ask),
        ql: null,
        days: FOLLOWUP_DAYS,
        baseline: null,
        unit: null,
      };
      let q = null;
      if (f.ql) {
        try {
          q = parseShow(f.ql);
        } catch (e) {
          fail(400, `${where}: ${e.message}`);
        }
        if (q.by.length)
          fail(
            400,
            `${where}: the line of a follow-up gives one number, so it has no BY. Narrow it with WHERE, as in SHOW cost WHERE skill = "deploy"`,
          );
        if (q.measures.length > 1)
          fail(400, `${where}: the line of a follow-up shows one measure, as in SHOW cost WHERE skill = "deploy"`);
      }
      const days = f.days ?? q?.days ?? FOLLOWUP_DAYS;
      if (!Number.isInteger(days) || days < 1 || days > MAX_FOLLOWUP_DAYS)
        fail(400, `${where}: days is 1 to ${MAX_FOLLOWUP_DAYS}`);
      out.days = days;
      if (q) {
        // The period is `days`: a LAST in the line would freeze the window.
        q = { ...q, days: null, top: null };
        // A line on a name nobody knows would be followed at 0 for ever.
        for (const w of q.where)
          if (!findNames(db, ws, w.f, w.v).length) fail(400, `${where}: ${unknownName(db, ws, w.f, w.v)}`);
        out.ql = toShow(q);
        out.unit = MEASURES[q.measures[0]].unit;
        try {
          out.baseline = lately(ws, q, days);
        } catch (e) {
          fail(400, `${where}: ${e.message}`);
        }
      }
      return out;
    });
  }

  /**
   * Makes the open follow-ups of one view or campaign be this list. Done and dropped ones stay, and a title that is already done or dropped is not added again.
   * An open one sent again with the same title and line keeps its number from before, and one sent
   * without its text or its ask keeps them. Returns { saved, skipped, removed: the titles of the open ones that are gone }, or null when rows is null.
   */
  function put(ws, userId, source, sourceId, rows) {
    if (!rows) return null;
    return db.tx(() => {
      const cur = db.all(
        'SELECT * FROM followups WHERE workspace_id = ? AND source = ? AND source_id = ?',
        ws,
        source,
        sourceId,
      );
      const closed = new Set(cur.filter((r) => r.state !== 'open').map((r) => r.title.toLowerCase()));
      const open = cur.filter((r) => r.state === 'open' && !namesSomebody(r));
      const kept = new Set();
      let [saved, skipped] = [0, 0];
      const t = now();
      for (const f of rows) {
        if (closed.has(f.title.toLowerCase())) {
          skipped += 1;
          continue;
        }
        const was = open.find((r) => r.title.toLowerCase() === f.title.toLowerCase());
        const [text, ask] = [
          f.text === undefined ? (was?.text ?? null) : f.text,
          f.ask === undefined ? (was?.ask ?? null) : f.ask,
        ];
        const same = open.find((r) => r.title === f.title && (r.ql ?? null) === f.ql && r.days === f.days);
        if (same) {
          db.run('UPDATE followups SET text = ?, ask = ? WHERE id = ?', text, ask, same.id);
          kept.add(same.id);
        } else {
          db.run(
            `INSERT INTO followups (id, workspace_id, source, source_id, title, text, ql, days, baseline, unit, ask, state,
            created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'open',?,?)`,
            newId('fu'),
            ws,
            source,
            sourceId,
            f.title,
            text,
            f.ql,
            f.days,
            f.baseline,
            f.unit,
            ask,
            userId,
            t,
          );
        }
        saved += 1;
      }
      for (const r of open) if (!kept.has(r.id)) db.run('DELETE FROM followups WHERE id = ?', r.id);
      const sent = new Set(rows.map((f) => f.title.toLowerCase()));
      return { saved, skipped, removed: open.filter((r) => !sent.has(r.title.toLowerCase())).map((r) => r.title) };
    });
  }

  /**
   * Follow-ups with their numbers read again: open first, then done, then dropped. source and sourceId narrow to one view or campaign.
   * Each: { id, source, sourceId, sourceName, title, text, ql, days, baseline, unit, ask, state, createdAt, stateAt, now, since }.
   * now: the line over the last `days`. since: for a done one, the line over the `days` after the day it was done, once they have all passed; null before.
   */
  function list(ws, { source = null, sourceId = null, today = Date.now() } = {}) {
    const where = ['workspace_id = ?'];
    const args = [ws];
    if (source) {
      where.push('source = ?');
      args.push(source);
    }
    if (sourceId) {
      where.push('source_id = ?');
      args.push(sourceId);
    }
    const names = {
      view: new Map(db.all('SELECT id, name FROM boards WHERE workspace_id = ?', ws).map((r) => [r.id, r.name])),
      campaign: new Map(db.all('SELECT id, name FROM campaigns WHERE workspace_id = ?', ws).map((r) => [r.id, r.name])),
    };
    const order = (r) => STATES.indexOf(r.state);
    return db
      .all(`SELECT * FROM followups WHERE ${where.join(' AND ')} ORDER BY created_at, rowid`, ...args)
      .filter((r) => !namesSomebody(r))
      .sort(
        (a, b) =>
          order(a) - order(b) || (a.state === 'open' ? 0 : String(b.state_at).localeCompare(String(a.state_at))),
      )
      .map((r) => {
        let [cur, since] = [null, null];
        if (r.ql) {
          try {
            const q = parseShow(r.ql);
            cur = lately(ws, q, r.days, today);
            if (r.state === 'done' && r.state_at) {
              const from = startOf(r.state_at.slice(0, 10)) + DAY;
              const to = from + (r.days - 1) * DAY;
              if (startOf(dayOf(today)) > to) since = total(ws, q, dayOf(from), dayOf(to), today);
            }
          } catch {
            /* a line that no longer reads has no number */
          }
        }
        return {
          id: r.id,
          source: r.source,
          sourceId: r.source_id,
          sourceName: names[r.source]?.get(r.source_id) ?? null,
          title: r.title,
          text: r.text ?? '',
          ql: r.ql,
          days: r.days,
          baseline: r.baseline,
          unit: r.unit,
          ask: r.ask,
          state: r.state,
          createdAt: r.created_at,
          stateAt: r.state_at,
          now: cur,
          since,
        };
      });
  }

  const one = (ws, id) =>
    db.get('SELECT * FROM followups WHERE id = ? AND workspace_id = ?', String(id ?? ''), ws) ??
    fail(404, 'Follow-up not found');
  /** Done, dropped, or open again. The moment is kept: a done one is measured from it. */
  function setState(ws, id, state) {
    const r = one(ws, id);
    if (!STATES.includes(state)) fail(400, `state is one of: ${STATES.join(', ')}`);
    if (r.state !== state) db.run('UPDATE followups SET state = ?, state_at = ? WHERE id = ?', state, now(), r.id);
    return { ok: true };
  }
  function remove(ws, id) {
    db.run('DELETE FROM followups WHERE id = ?', one(ws, id).id);
    return { ok: true };
  }
  /** A view or a campaign that is deleted takes its follow-ups with it. */
  const drop = (ws, source, sourceId) =>
    db.run('DELETE FROM followups WHERE workspace_id = ? AND source = ? AND source_id = ?', ws, source, sourceId);

  return { check, put, list, setState, remove, drop };
}
