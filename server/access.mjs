// Who is asking: the session of a browser or the token of a machine, what belongs to their workspace, and which day it is for them.
import crypto from 'node:crypto';
import { now, hashToken } from './db.mjs';
import { DAY } from './insights.mjs';
import { fail, since } from './http.mjs';
import { comparable, firstDayOf } from './world.mjs';
import { mondayOf, addDays, daysBetween } from './weeks.mjs';

/** With Clerk a person signs in again after 14 days. A link works once, so there a session lasts 60 days after its last use. */
const SESSION_DAYS = { clerk: 14, link: 60 };
/** How long an address that connects a computer works, and the longest its command is at work after that. */
export const CONNECTING_MS = 10 * 60000;
/** When a computer was last seen is written down again from this long on. */
const SEEN_MS = 60000;

/** The addresses of the app that take days, and so a week too (standOn below). test/weeks.test.mjs holds this list against the routes. */
const TAKES_DAYS = {
  GET: /^\/api\/app\/(start|home|find|orbit|world|said|related|browse|tool|usage|savings|cuts|routines|context|runs|insights|problems|campaigns|(campaigns|items|boards|themes)\/(?!ids$)[^/]+|questions\/[^/]+\/results)$/,
  POST: /^\/api\/app\/(query|blocks)$/,
};
export const takesDays = (method, pathname) => Boolean(TAKES_DAYS[method]?.test(pathname));

export const b64u = { enc: (buf) => Buffer.from(buf).toString('base64url') };

export const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter((p) => p[0]),
  );
/** Browsers can't send a custom header cross-site without a CORS preflight, which we never allow: only our own page passes. */
export const ownPage = (req) => {
  if (req.headers['x-claudeql'] !== '1') fail(403, 'Missing request header');
};

export function access(app) {
  const { db, secure, origin, readOnly, signIn } = app;

  const days = SESSION_DAYS[signIn] ?? SESSION_DAYS.clerk;
  const inDays = (n) => new Date(Date.now() + n * DAY).toISOString();
  // The names of the cookie, ai_session, and of the tokens of machines, ai_..., stay as they are: with others, everybody would be signed
  // out and every machine disconnected.
  const giveCookie = (res, token) =>
    res.setHeader(
      'set-cookie',
      `ai_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${days * 86400}${secure ? '; Secure' : ''}`,
    );
  function startSession(res, userId) {
    const token = b64u.enc(crypto.randomBytes(32));
    db.run(
      'INSERT INTO web_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      hashToken(token),
      userId,
      inDays(days),
    );
    giveCookie(res, token);
  }
  /** With links, the session of whoever asks goes on from today. Written down once a day at most. */
  function keepSession(req, res) {
    if (signIn !== 'link') return;
    const token = cookies(req).ai_session;
    if (
      db.get('SELECT 1 FROM web_sessions WHERE token_hash = ? AND expires_at < ?', hashToken(token), inDays(days - 1))
    ) {
      db.run('UPDATE web_sessions SET expires_at = ? WHERE token_hash = ?', inDays(days), hashToken(token));
      giveCookie(res, token);
    }
  }
  function currentUser(req) {
    const token = cookies(req).ai_session;
    if (!token) return null;
    const user =
      db.get(
        `SELECT u.*, w.name AS workspace_name, w.names_hidden_at FROM web_sessions s JOIN users u ON u.id = s.user_id
      JOIN workspaces w ON w.id = u.workspace_id WHERE s.token_hash = ? AND s.expires_at > ?`,
        hashToken(token),
        now(),
      ) ?? null;
    // In the live demo everybody is the same guest, who is nobody of the company: no run and no machine there is theirs.
    return user && readOnly
      ? { ...user, id: 'guest', name: 'Guest', role: 'member', email: null, clerk_id: null }
      : user;
  }
  function requireUser(req) {
    const user = currentUser(req);
    if (!user) fail(401, 'Sign in first');
    if (req.method !== 'GET') ownPage(req);
    return user;
  }

  function requireToken(req) {
    const token = String(req.headers.authorization ?? '')
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (!token) fail(401, 'Missing token');
    const row = db.get('SELECT * FROM connections WHERE token_hash = ? AND revoked_at IS NULL', hashToken(token));
    if (!row) fail(401, 'Unknown or revoked token');
    // A call of the plugin also says the plugin is installed and running. Claude Code's telemetry does not, nor does the command that connects.
    // Known to the minute: a computer at work calls all the time, and each time written down is a wait for the disk.
    const t = now();
    const old = (at) => !(Math.abs(Date.now() - Date.parse(at)) < SEEN_MS); // never yet, too
    const connecting = row.connected_at && !row.ready_at && Date.now() - Date.parse(row.connected_at) < CONNECTING_MS;
    if (String(req.url ?? '').startsWith('/api/v1/') && !connecting) {
      if (old(row.last_used_at) || old(row.plugin_at))
        db.run('UPDATE connections SET last_used_at = ?, plugin_at = ? WHERE id = ?', t, t, row.id);
    } else if (old(row.last_used_at)) db.run('UPDATE connections SET last_used_at = ? WHERE id = ?', t, row.id);
    return row;
  }
  /** A machine whose person let its agent read data and write boards and campaigns. Returns who it acts as. */
  function requireAgent(req) {
    const c = requireToken(req);
    if (!c.agent)
      fail(403, `Agent access is off for this machine. A person turns it on at ${origin}/#/settings/machines`);
    // Its periods end on the day of this machine, as it last said it.
    clock.zone =
      db.get(
        'SELECT tz FROM usage_sent WHERE workspace_id = ? AND user_id = ? AND connection_id = ? AND tz IS NOT NULL ORDER BY at DESC LIMIT 1',
        c.workspace_id,
        c.user_id,
        c.id,
      )?.tz ?? null;
    // unattended: a token of cloud routines, which nobody reads at the start of a session.
    return { id: c.user_id, workspace_id: c.workspace_id, unattended: Boolean(c.routine || c.cloud) };
  }
  const inWs = (table, id, ws) =>
    db.get(`SELECT * FROM ${table} WHERE id = ? AND workspace_id = ?`, String(id ?? ''), ws) ??
    fail(
      404,
      `${table.replace(/s$/, '')} not found`.replace(/^./, (c) => c.toUpperCase()),
    );
  const teamOrNull = (ws, id) => (id ? inWs('teams', id, ws).id : null);
  /**
   * 1 when a machine ahead of UTC has sent a day that has not begun here, else 0. Every period then ends on that day,
   * so its totals are the sum of the days it shows, and it covers as many days as it says.
   */
  const leadOf = (ws) =>
    db.get('SELECT 1 AS x FROM usage_days WHERE workspace_id = ? AND day > ? LIMIT 1', ws, since(0).slice(0, 10))
      ? 1
      : 0;
  /**
   * When a request stands, set for each one before its handler runs, which reads the data without a break.
   * - zone: minutes ahead of UTC of whoever asks, or null when they do not say: a browser sends its own with each call (x-claudeql-tz),
   *   an agent has its machine's.
   * - week: the week it names, or null: { from (its Monday), to, days, running, at }. A week that is over ends with its Sunday, and the
   *   period before it is the week before. The running one ends now, and there is no period before it: half a week is not set against
   *   a whole one.
   */
  const clock = { zone: null, week: null };
  /** Now, where the reader is. When they do not say where, tomorrow here when a machine is already there. */
  const nowOf = (ws) => (clock.zone == null ? Date.now() + leadOf(ws) * DAY : Date.now() + clock.zone * 60000);
  /** The last moment of a period, on the reader's own clock: now, or the end of the week the request stands on. */
  const todayOf = (ws) => clock.week?.at ?? nowOf(ws);
  /** The first day of a period of `days` days, its last one included, and the day after its last: what usage is read between. */
  const firstDay = (ws, days) => new Date(todayOf(ws) - (days - 1) * DAY).toISOString().slice(0, 10);
  const endDay = (ws) => new Date(todayOf(ws) + DAY).toISOString().slice(0, 10);
  /** The reader's midnight a day begins with, so what a campaign counts is what its dates say. */
  const midnight = (day) => new Date(Date.parse(`${day}T00:00:00.000Z`) - (clock.zone ?? 0) * 60000).toISOString();
  /** When a period of `days` days began, and when it ends: what answers, asks and tasks are read between. */
  const startOf = (ws, days) => midnight(firstDay(ws, days));
  const endOf = (ws) => midnight(endDay(ws));
  /** Whether there is a period before this one at all: not for the running week. */
  const compares = () => !clock.week?.running;
  /** Whether a period of `days` days can be set against the one before it (comparable in world.mjs). */
  const known = (ws, days) =>
    compares() &&
    comparable(db, ws, firstDay(ws, 2 * days), { from: firstDay(ws, days), to: endDay(ws), zone: clock.zone ?? 0 });
  /**
   * Puts a request on the week it names, by any day of it, or by the word last: the last one that is over; or on a month ('2026-11'), which is
   * read as a week is: the period before it has as many days. From here on every period is that week or month, and `days` in its address is how many days it has. What is no day, a week to come and one from before the first known day are left
   * out: the request keeps its plain period.
   */
  function standOn(ws, url, day) {
    const now = nowOf(ws);
    const today = new Date(now).toISOString().slice(0, 10);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(day);
    const from = month ? `${day}-01` : day === 'last' ? addDays(mondayOf(today), -7) : mondayOf(day);
    const first = from && firstDayOf(db, ws).any;
    const sunday = from && (month ? addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1) : addDays(from, 6)); // its last day
    if (!first || from > today || sunday < first) return;
    const running = sunday >= today;
    clock.week = {
      from,
      to: running ? today : sunday,
      days: daysBetween(from, running ? today : sunday) + 1,
      running,
      at: running ? now : Date.parse(`${sunday}T23:59:59.999Z`),
    };
    url.searchParams.set('week', from);
    url.searchParams.set('days', clock.week.days);
  }
  const teamsOf = (userId) =>
    db.all('SELECT team_id FROM team_members WHERE user_id = ?', userId).map((r) => r.team_id);

  return {
    startSession,
    keepSession,
    currentUser,
    requireUser,
    requireToken,
    requireAgent,
    inWs,
    teamOrNull,
    clock,
    standOn,
    nowOf,
    todayOf,
    firstDay,
    endDay,
    startOf,
    endOf,
    compares,
    known,
    teamsOf,
  };
}
