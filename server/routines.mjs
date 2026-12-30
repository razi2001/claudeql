// Routines: what each one did in a period, next to the period before, and whether it still runs.
// A routine is a scheduled task of the desktop app (it names itself in its first prompt) or a cloud routine (its connection or
// CLAUDEQL_ROUTINE names it). Its runs and minutes come from usage_routine_runs, its cost from usage_routines, its errors and its
// last run from the runs themselves.
import { costSql } from './prices.mjs';
import { REMOTE_RE } from './runs.mjs';

const DAY = 86400000;
const dayAgo = (n, today = Date.now()) => new Date(today - n * DAY).toISOString().slice(0, 10);

/**
 * days: the period. Answers { days, from, before: { from, to }, routines, totals } where each routine is
 * { name, kind: cloud | scheduled, people, now: { runs, minutes, cost, errors }, before: {...}, lastRun, lastDay, series, state }.
 * state: ok (ran this period), stopped (ran the period before, not this one), waiting (connected, never ran), idle (nothing in either).
 * f.week: the week the request stands on (clock in access.mjs), or null. A week that is over lists what ran in it or in the week before,
 * and nothing that is only known today. In the running one there is no period before: whether a routine still runs is read from its last
 * seven days and the seven before them, so on a Monday morning none has stopped.
 */
export function routinesReport(db, ws, days, f = {}, today = Date.now()) {
  const from = dayAgo(days - 1, today);
  const running = Boolean(f.week?.running);
  const beforeFrom = running ? from : dayAgo(days * 2 - 1, today);
  // The days its state is read from, and all that is read.
  const stateFrom = running ? dayAgo(6, today) : from;
  const oldest = running ? dayAgo(13, today) : beforeFrom;
  const end = dayAgo(-1, today); // a day after the reader's own waits for them
  const who = f.person ? ' AND x.user_id = ?' : '';
  const args = (a) => (f.person ? [...a, f.person] : a);
  const map = new Map();
  const get = (name) => {
    const k = name.toLowerCase();
    if (!map.has(k))
      map.set(k, {
        name,
        kind: 'scheduled',
        people: new Map(),
        now: zero(),
        before: zero(),
        ran: { now: 0, before: 0 },
        lastRun: null,
        lastDay: null,
        series: new Map(),
        prev: new Map(),
        connected: null,
      });
    return map.get(k);
  };
  const zero = () => ({ runs: 0, minutes: 0, cost: 0, errors: 0 });
  const half = (day) => (day >= from ? 'now' : 'before');

  for (const r of db.all(
    `SELECT x.routine AS name, x.day AS day, x.machine AS machine, x.user_id AS uid, u.name AS person, SUM(x.runs) AS runs, SUM(x.minutes) AS minutes
    FROM usage_routine_runs x LEFT JOIN users u ON u.id = x.user_id WHERE x.workspace_id = ? AND x.day >= ? AND x.day < ?${who}
    GROUP BY x.routine, x.day, x.machine, x.user_id`,
    ...args([ws, oldest, end]),
  )) {
    const o = get(r.name);
    o.ran[r.day >= stateFrom ? 'now' : 'before'] += r.runs;
    if (!o.lastDay || r.day > o.lastDay) o.lastDay = r.day;
    // A cloud session's machine is c-<hash>: it ran in the cloud.
    if (String(r.machine).startsWith('c-')) o.kind = 'cloud';
    o.people.set(r.uid, r.person ?? 'Someone');
    if (r.day < beforeFrom) continue;
    o[half(r.day)].runs += r.runs;
    o[half(r.day)].minutes += r.minutes;
    const bucket = r.day >= from ? o.series : o.prev;
    bucket.set(r.day, (bucket.get(r.day) ?? 0) + r.runs);
  }
  for (const r of db.all(
    `SELECT x.routine AS name, x.day AS day, SUM(${costSql('x.')}) AS cost FROM usage_routines x
    WHERE x.workspace_id = ? AND x.day >= ? AND x.day < ?${who} GROUP BY x.routine, x.day`,
    ...args([ws, beforeFrom, end]),
  )) {
    get(r.name)[half(r.day)].cost += r.cost ?? 0;
  }
  for (const r of db.all(
    `SELECT x.routine AS name, x.day AS day, SUM(x.errors) AS errors, MAX(x.start_at) AS last FROM runs x
    WHERE x.workspace_id = ? AND x.routine IS NOT NULL AND x.day >= ? AND x.day < ?${who} GROUP BY x.routine, x.day`,
    ...args([ws, beforeFrom, end]),
  )) {
    const o = get(r.name);
    o[half(r.day)].errors += r.errors;
    if (!o.lastRun || r.last > o.lastRun) o.lastRun = r.last;
  }
  // The viewer's own latest run of each routine, which they can open.
  if (f.viewer) {
    for (const r of db.all(
      `SELECT x.routine AS name, x.id, x.session, x.remote, MAX(x.start_at) AS at FROM runs x
      WHERE x.workspace_id = ? AND x.user_id = ? AND x.routine IS NOT NULL AND x.day >= ? AND x.day < ? GROUP BY x.routine`,
      ws,
      f.viewer,
      oldest,
      end,
    )) {
      const id = REMOTE_RE.test(r.remote ?? '') ? r.remote.replace(/^(cse|session)_/, '') : null;
      get(r.name).mine = {
        id: r.id,
        session: r.session,
        at: r.at,
        open: id ? `https://claude.ai/code/session_${id}` : null,
      };
    }
  }
  // A cloud routine connected by name shows even before its first run.
  for (const c of db.all(
    `SELECT c.routine AS name, c.created_at AS since, c.last_used_at AS seen, c.user_id AS uid, u.name AS person
    FROM connections c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.workspace_id = ? AND c.revoked_at IS NULL AND c.routine IS NOT NULL${f.person ? ' AND c.user_id = ?' : ''}`,
    ...args([ws]),
  )) {
    const o = get(c.name);
    o.kind = 'cloud';
    o.connected = { since: c.since, seen: c.seen };
    o.people.set(c.uid, c.person ?? 'Someone');
  }

  // When each person's cloud runs first reached ClaudeQL: a cloud routine that last ran before then was not set up yet.
  const cloudSince = new Map();
  // Runs that came with a token revoked since say nothing: the cloud copy that holds it sends no more.
  const live = (t) =>
    `NOT EXISTS (SELECT 1 FROM usage_sent s JOIN connections c ON c.id = s.connection_id
    WHERE s.workspace_id = ${t}.workspace_id AND s.user_id = ${t}.user_id AND s.machine = ${t}.machine
    AND c.revoked_at IS NOT NULL)`;
  for (const r of db.all(
    `SELECT user_id AS uid, MIN(start_at) AS at FROM runs WHERE workspace_id = ? AND remote IS NOT NULL AND ${live('runs')} GROUP BY user_id`,
    ws,
  ))
    cloudSince.set(r.uid, r.at);
  for (const r of db.all(
    `SELECT user_id AS uid, MIN(day) AS at FROM usage_days WHERE workspace_id = ? AND machine LIKE 'c-%' AND ${live('usage_days')} GROUP BY user_id`,
    ws,
  )) {
    if (!cloudSince.has(r.uid) || r.at < cloudSince.get(r.uid)) cloudSince.set(r.uid, r.at);
  }
  // A person who saved the cloud copy of the plugin set it up then, even before any cloud run.
  for (const r of db.all(
    'SELECT id AS uid, cloud_setup_at AS at FROM users WHERE workspace_id = ? AND cloud_setup_at IS NOT NULL',
    ws,
  )) {
    if (!cloudSince.has(r.uid) || r.at < cloudSince.get(r.uid)) cloudSince.set(r.uid, r.at);
  }
  // Every routine its owner's machine or agent listed shows, even one that never sent anything.
  for (const k of db.all(
    `SELECT k.*, u.name AS person FROM routines_known k LEFT JOIN users u ON u.id = k.user_id
    WHERE k.workspace_id = ?${f.person ? ' AND k.user_id = ?' : ''}`,
    ...args([ws]),
  )) {
    const o = get(k.name);
    if (k.kind === 'cloud') o.kind = 'cloud';
    o.known = {
      kind: k.kind,
      schedule: k.schedule ?? o.known?.schedule ?? null,
      enabled: k.enabled ?? o.known?.enabled ?? null,
      ranAt: k.last_run_at ?? o.known?.ranAt ?? null,
      ref: k.ref ?? o.known?.ref ?? null,
    };
    o.people.set(k.user_id, k.person ?? 'Someone');
    if (k.kind === 'cloud' && cloudSince.has(k.user_id)) o.cloudSince = cloudSince.get(k.user_id);
  }

  const dayList = Array.from({ length: days }, (_, i) => dayAgo(days - 1 - i, today));
  const round = (o) => ({ runs: o.runs, minutes: o.minutes, cost: Math.round(o.cost * 1e4) / 1e4, errors: o.errors });
  const routines = [...map.values()]
    .map((o) => ({
      name: o.name,
      kind: o.kind,
      people: [...o.people.values()].sort(),
      now: round(o.now),
      before: round(o.before),
      lastRun: o.lastRun,
      lastDay: o.lastDay,
      connected: o.connected,
      mine: o.mine ?? null,
      schedule: o.known?.schedule ?? null,
      enabled: o.known?.enabled ?? null,
      ranAt: o.known?.ranAt ?? null,
      ref: o.known?.ref ?? null,
      series: dayList.map((d) => ({ day: d, runs: o.series.get(d) ?? 0 })),
      // The runs of the period before, step for step: step i is `days` days before step i of series.
      beforeSeries: running ? null : dayList.map((d) => o.prev.get(dayAgo(days, Date.parse(`${d}T12:00:00Z`))) ?? 0),
      state: stateOf(o, stateFrom, Boolean(f.week) && !running),
      setUp: Boolean(o.cloudSince),
    }))
    .filter((o) => o.state !== 'idle')
    .sort(
      (a, b) =>
        STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
        b.now.cost - a.now.cost ||
        b.now.runs - a.now.runs ||
        a.name.localeCompare(b.name),
    );
  const sum = (k, key) => Math.round(routines.reduce((a, r) => a + r[k][key], 0) * 1e4) / 1e4;
  const totals = Object.fromEntries(
    ['now', 'before'].map((k) => [
      k,
      { runs: sum(k, 'runs'), minutes: sum(k, 'minutes'), cost: sum(k, 'cost'), errors: sum(k, 'errors') },
    ]),
  );
  // f.known === false: the data does not reach back to the start of the period before, so it is not known (null), as on every page: 0 would read as "new".
  if (f.known === false) totals.before = null;
  // A paused routine, and a scheduled task that has not run in either period, are listed and not counted.
  const counted = routines.filter((r) => r.state !== 'paused' && r.state !== 'quiet').length;
  return {
    days,
    from,
    before: running ? null : { from: beforeFrom, to: dayAgo(days, today) },
    routines,
    totals,
    active: routines.filter((r) => r.state === 'ok').length,
    counted,
  };
}

/**
 * ok: ran this period. stopped: ran the period before, not this one. off: a cloud routine that does not load the plugin, so it sends nothing.
 * waiting: set up or connected, no run yet. paused: turned off on claude.ai. quiet: a scheduled task with no run in either period.
 * idle: nothing at all, not shown. over: the period is a week that is over, about which what is known today says nothing.
 */
function stateOf(o, from, over) {
  if (o.ran.now) return 'ok';
  if (over) return o.ran.before ? 'stopped' : 'idle';
  if (o.known?.enabled === 0) return 'paused';
  if (o.ran.before) return 'stopped';
  // claude.ai ran it in this period and ClaudeQL counted nothing: it does not load the plugin, or cannot reach ClaudeQL.
  // A run before the owner's cloud setup sent its first data says nothing: it waits for its next run.
  if (o.known && o.kind === 'cloud') {
    const ran = o.known.ranAt;
    if (!ran || ran.slice(0, 10) < from) return 'waiting';
    return o.cloudSince && ran < o.cloudSince ? 'waiting' : 'off';
  }
  if (o.connected) return 'waiting';
  if (o.known) return 'quiet';
  return 'idle';
}
/** The states a person should act on. */
export const NEEDS_LOOK = new Set(['stopped', 'off', 'waiting']);
// What needs a look comes first.
const STATE_ORDER = { stopped: 0, off: 1, waiting: 2, ok: 3, paused: 4, quiet: 5 };
