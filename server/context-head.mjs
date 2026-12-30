// What an agent has read before a person's first word: the few figures the Context note and its graph stand on (`head` of
// GET /api/app/context). Tokens are per session and the parts add up to the start.
//
// Three things keep them true:
// - The start is that of the last days with sessions (NOW_DAYS), so a change shows whole and not mixed with the days before it.
// - What it was compares the same person, computer and project with themselves: more sessions of a heavy project are no growth.
// - A part only grew, or was only cut, when the measured start moved with it (steps).
// A plugin from before `later_sessions` counted the first prompt into every part: its days are never held against newer ones.
import { appServer } from '../plugin/lib/core.mjs';
import { hidden } from './hidden.mjs';
import { mondayOf } from './weeks.mjs';

const DAY = 86400000;
const dayAgo = (n, today) => new Date(today - n * DAY).toISOString().slice(0, 10);
/** The start as it is now: the last seven days that had sessions. The same for what it was. */
const NOW_DAYS = 7;
/** Weeks of the chart, the running one included. */
const WEEKS = 13;
/** "Never used" says nothing of what was loaded in fewer sessions than this. */
const MIN_LOADED = 5;
/** A part changed when it moved by this many tokens and stayed there: the days on each side, and the fewest sessions in them. */
const MIN_STEP = 500;
const STEP_DAYS = 5;
const STEP_SESSIONS = 3;
/** The same change reaches the computers of a team over some days. */
const SAME_CHANGE_DAYS = 7;
const MOST_CUTS = 5;

const CLAUDE = 'Claude Code itself';
/** The parts that Claude Code brings by itself, and the ones its servers are in. */
const OWN_PARTS = ['system', 'tools', 'agents'];
/** The parts that can change by themselves: those of servers and files change with them. */
const MOVES = new Set([...OWN_PARTS, 'skills']);
const SERVER_PARTS = ['mcp_tools', 'deferred', 'mcp_instructions'];

const sum = (list, of) => list.reduce((a, x) => a + of(x), 0);
/** "Project: CLAUDE.md" → { kind, name, scope }. */
export function fileOf(raw) {
  const at = raw.indexOf(': ');
  const [type, name] = at < 0 ? ['', raw] : [raw.slice(0, at), raw.slice(at + 2)];
  const memory = /mem/i.test(type) || /^memory\.md$/i.test(name);
  return { kind: memory ? 'memory' : 'file', name, scope: type.toLowerCase() || null };
}

const EMPTY = {
  ready: false,
  start: 0,
  before: null,
  sessions: 0,
  since: null,
  parts: [],
  groups: [],
  weeks: [],
  cuts: [],
  projects: [],
};

/**
 * w, args: the filter on usage_context as x, whose first three values are the workspace, the first day and the day after the last.
 * names: { raw connector key: name }. rows: loadedRows of the period, loads: loadedDays since weeksFrom.
 * last: (kind, name) → the last day it was used, of the last 90. used: sessionsWith. Without a db: nothing was measured.
 */
export function contextHead(db, about) {
  return db ? headOf(db, about) : EMPTY;
}
/** The first of the last days with sessions, of days [{ day }], the oldest first. */
export const nowFrom = (days) => days.slice(-NOW_DAYS)[0].day;
/** The Monday that the chart of weeks begins on. */
export const weeksFrom = (today) =>
  new Date(Date.parse(mondayOf(dayAgo(0, today))) - (WEEKS - 1) * 7 * DAY).toISOString().slice(0, 10);

/** The parts, servers and files: what the indexes context_days and context_loads hold. Skills are most of the table, and are read alone. */
export const LOADS = "x.kind <> 'skill' AND x.kind <> 'session'";
const SUMS = `SUM(x.sessions) AS starts, SUM(x.tokens) AS atStart, SUM(x.sessions + COALESCE(x.later_sessions, 0)) AS sessions,
  SUM(x.tokens + COALESCE(x.later_tokens, 0)) AS tokens, SUM(x.later_tokens) AS later, SUM(x.reads) AS reads, SUM(x.uses) AS uses, MAX(x.items) AS items`;
/** The parts, servers and files of each day, summed: { kind, name, day, ... }. only: a condition more. */
export const loadedDays = (db, w, args, only = '', ...more) =>
  db.all(
    `SELECT x.kind AS kind, x.name AS name, x.day AS day, ${SUMS} FROM usage_context x WHERE ${w} AND ${LOADS} ${only}
    GROUP BY x.kind, x.name, x.day`,
    ...args,
    ...more,
  );
/**
 * All that was loaded in a period, by { kind, name }: sessions and tokens of every session that had it, starts and atStart of those that had it at
 * the start, its reads, uses and items; and since the day `now` n and t (at the start) and later (tokens that came after it). loads: loadedDays.
 */
export function loadedRows(db, w, args, now, loads) {
  const rows = new Map();
  for (const d of loads) {
    if (d.day < args[1]) continue;
    const id = `${d.kind} ${d.name}`;
    const zero = {
      kind: d.kind,
      name: d.name,
      starts: 0,
      atStart: 0,
      sessions: 0,
      tokens: 0,
      reads: 0,
      uses: 0,
      items: 0,
      n: 0,
      t: 0,
      later: 0,
    };
    const r = rows.get(id) ?? rows.set(id, zero).get(id);
    for (const k of ['starts', 'atStart', 'sessions', 'tokens', 'reads', 'uses']) r[k] += d[k] ?? 0;
    r.items = Math.max(r.items, d.items ?? 0);
    if (d.day < now) continue;
    r.n += d.starts;
    r.t += d.atStart;
    r.later += d.later ?? 0;
  }
  const skills = db.all(
    `SELECT x.kind AS kind, x.name AS name, ${SUMS}, SUM(CASE WHEN x.day >= ? THEN x.sessions ELSE 0 END) AS n,
      SUM(CASE WHEN x.day >= ? THEN x.tokens ELSE 0 END) AS t, SUM(CASE WHEN x.day >= ? THEN x.later_tokens ELSE 0 END) AS later
    FROM usage_context x WHERE ${w} AND x.kind = 'skill' GROUP BY x.name`.replace('SUM(x.later_tokens) AS later, ', ''),
    now,
    now,
    now,
    ...args,
  );
  return [...rows.values(), ...skills];
}

function headOf(
  db,
  { days, w, args, from, today, names = {}, compare = true, project = null, rows, loads, last, used },
) {
  const end = args[2];
  const since = weeksFrom(today);
  const wasFrom = new Date(Date.parse(from) - Math.max(days, 28) * DAY).toISOString().slice(0, 10);
  const oldest = since < wasFrom ? since : wasFrom;
  const span = (lo, hi = end) => [args[0], lo, hi, ...args.slice(3)];

  // ---------- the sessions of each person, computer and project, day by day ----------
  const all = db.all(
    `SELECT x.user_id AS u, x.machine AS m, x.project AS p, x.day AS day, x.sessions AS n, x.tokens AS t, x.later_sessions IS NOT NULL AS sharp
    FROM usage_context x WHERE ${w} AND x.kind = 'session' AND x.sessions > 0 ORDER BY x.day`,
    ...span(oldest),
  );
  const period = all.filter((r) => r.day >= from);
  const sessions = sum(period, (r) => r.n);
  const first = nowFrom([...new Set(period.map((r) => r.day))].map((day) => ({ day })));
  const now = period.filter((r) => r.day >= first);
  const start = sum(now, (r) => r.t) / sum(now, (r) => r.n);

  // Every cloud session is a computer of its own: a person's count as one.
  const machineOf = (r) => `${r.u} ${r.m.startsWith('c-') ? 'c-' : r.m}`;
  const sharp = new Set(all.filter((r) => r.sharp).map(machineOf));
  const fair = (r) => r.sharp || !sharp.has(machineOf(r));
  const keys = new Map(); // person, computer and project → { project, days: Map(day → { n, t }), parts }
  const keyOf = (r) => `${machineOf(r)} ${r.p}`;
  for (const r of all) {
    if (!fair(r)) continue;
    let k = keys.get(keyOf(r));
    if (!k) keys.set(keyOf(r), (k = { u: r.u, project: r.p, days: new Map(), parts: new Map() }));
    const d = k.days.get(r.day) ?? k.days.set(r.day, { n: 0, t: 0 }).get(r.day);
    d.n += r.n;
    d.t += r.t;
  }
  for (const k of keys.values()) {
    const rows = [...k.days].map(([day, d]) => ({ day, ...d }));
    k.recent = rows.filter((r) => r.day >= since).length;
    k.now = mean(rows.filter((r) => r.day >= first));
    k.was = mean(rows.filter((r) => r.day < from && r.day >= wasFrom).slice(-NOW_DAYS));
  }
  /** What it was: the start now, without what each person's own sessions gained. Null when most of today's sessions have no before. */
  const wasOf = (list, at) => {
    const known = list.filter((k) => k.now && k.was);
    const n = sum(list, (k) => k.now?.n ?? 0);
    if (!compare || !n || sum(known, (k) => k.now.n) < n / 2) return null;
    return Math.round(at) - Math.round(sum(known, (k) => k.now.n * (k.now.v - k.was.v)) / n);
  };

  // ---------- what the start is made of ----------
  const n = sum(now, (r) => r.n);
  const made = madeOf(rows, n, start);
  const parts = made.parts.map((p) => {
    const raw = p.raw;
    const at = ['server', 'skill'].includes(p.kind);
    const name = p.kind === 'server' ? (names[raw] ?? raw) : p.name;
    const lastUsed = at ? last(p.kind, name) : null;
    return {
      kind: p.kind,
      name,
      ...(p.scope ? { scope: p.scope } : {}),
      tokens: p.tokens,
      later: Math.round((p.later ?? 0) / n),
      sessions: Math.min(p.sessions ?? sessions, sessions),
      used: at ? Math.min(used(`${p.kind} ${name}`), p.sessions, sessions) : null,
      lastUsed,
      yours: p.kind !== 'claude' && p.kind !== 'other',
      unused: at && !lastUsed && !p.uses && p.sessions >= MIN_LOADED,
    };
  });

  // Without a plugin that was updated, or one that was not, all rows are measured alike: they are those that were read already.
  const alike = all.every((r) => r.sharp) || !sharp.size;
  const fairly = alike ? loads : loadedDays(db, w, span(since), ...onlyFair(sharp));
  const moved = compare ? changes(db, { w, args: span(since), keys, keyOf, fair, names }) : [];
  return {
    ready: true,
    start: Math.round(start),
    before: wasOf([...keys.values()], start),
    sessions,
    since: sinceOf(moved, keys, from, start),
    parts: joined(parts),
    groups: groupsOf(parts),
    weeks: weeksOf({ loads: fairly, all, fair, since }),
    cuts: cutsOf(moved),
    // Of the whole company: each project's own start, for the line under it.
    projects: project
      ? []
      : [...Map.groupBy(now, (r) => r.p)]
          .map(([name, list]) => {
            const s = sum(list, (r) => r.t) / sum(list, (r) => r.n);
            const mine = [...keys.values()].filter((k) => k.project === name);
            return { name, start: Math.round(s), before: wasOf(mine, s) };
          })
          .sort((a, b) => b.start - a.start || a.name.localeCompare(b.name)),
  };
}

/** Of days [{ n sessions, t tokens }]: { n, v tokens per session }, or null for none. */
function mean(rows) {
  const n = sum(rows, (r) => r.n);
  return n ? { n, v: sum(rows, (r) => r.t) / n } : null;
}

/**
 * The parts of a start of `start` tokens, over n sessions: whole numbers that add up to it. rows: { kind, name, n, t, ... } as they
 * are stored. What nobody can tell apart is "The rest".
 */
function madeOf(rows, n, start) {
  const of = (kind) => rows.filter((r) => r.kind === kind);
  const parts = Object.fromEntries(of('part').map((r) => [r.name, r]));
  const t = (name) => parts[name]?.t ?? 0;
  const list = [];
  const put = (kind, name, tokens, more = {}) => list.push({ kind, name, tokens: tokens / n, ...more });
  const servers = of('server');
  let own = sum(OWN_PARTS, t);
  for (const s of servers)
    if (appServer(s.name)) own += s.t;
    else put('server', s.name, s.t, { ...s, tokens: s.t / n, raw: s.name });
  // Names of tools that belong to no server are Claude Code's own.
  own += Math.max(0, sum(SERVER_PARTS, t) - sum(servers, (s) => s.t));
  for (const s of of('skill')) put('skill', s.name, s.t, { ...s, tokens: s.t / n });
  for (const m of of('memory')) put('memory', m.name, m.t, { ...m, ...fileOf(m.name), tokens: m.t / n });
  // A session that did not say its system prompt and tools has them all the same: as large as in the ones that did.
  const said = parts.system?.n ?? 0;
  const known = sum(list, (p) => p.tokens) + own / n;
  const more = said && said < n ? ((t('system') + t('tools')) / n) * (n / said - 1) : 0;
  const ours = own / n + Math.min(more, Math.max(0, start - known));
  list.push({ kind: 'claude', name: CLAUDE, tokens: ours });
  const total = sum(list, (p) => p.tokens);
  // About a quarter of the characters each: together they can come to more than what was measured.
  if (total > start) for (const p of list) p.tokens *= start / total;
  for (const p of list) p.tokens = Math.round(p.tokens);
  const left = Math.round(start) - sum(list, (p) => p.tokens);
  if (left > list.length) list.push({ kind: 'other', name: 'The rest', tokens: left });
  else if (left) list.reduce((a, b) => (b.tokens > a.tokens ? b : a)).tokens += left;
  return { parts: list };
}
/** Two connectors with one name are one part. The largest first. */
function joined(parts) {
  const out = new Map();
  for (const p of parts) {
    const id = `${p.kind} ${p.scope ?? ''} ${p.name}`;
    const had = out.get(id);
    if (!had) {
      out.set(id, { ...p });
      continue;
    }
    for (const k of ['tokens', 'later']) had[k] += p[k];
    had.sessions = Math.max(had.sessions, p.sessions);
    had.used = p.used == null ? null : Math.min(had.sessions, Math.max(had.used, p.used));
    had.unused &&= p.unused;
  }
  return [...out.values()].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
}
const groupsOf = (parts) =>
  [...Map.groupBy(parts, (p) => p.kind)]
    .map(([kind, list]) => ({ kind, tokens: sum(list, (p) => p.tokens) }))
    .sort((a, b) => b.tokens - a.tokens);

/** ("server linear") → in how many sessions of these days it was called. w, args: a filter on columns with the prefix x. */
export function sessionsWith(db, w, args) {
  const read = new Map(); // many runs say the same
  const keysOf = (json, kind) => {
    if (json === '{}') return [];
    const id = `${kind}${json}`;
    if (!read.has(id))
      read.set(
        id,
        Object.keys(JSON.parse(json)).map((k) => `${kind} ${k}`),
      );
    return read.get(id);
  };
  const seen = new Map();
  const add = (key, session) => (seen.get(key) ?? seen.set(key, new Set()).get(key)).add(session);
  for (const r of db.all(
    `SELECT x.session AS s, x.skill AS skill, x.steps AS steps, x.mcps AS mcps FROM runs x
    WHERE ${w} AND (x.skill IS NOT NULL OR x.steps <> '{}' OR x.mcps <> '{}')`,
    ...args,
  )) {
    if (r.skill) add(`skill ${r.skill}`, r.s);
    for (const k of keysOf(r.steps, 'skill')) add(k, r.s);
    for (const k of keysOf(r.mcps, 'server')) add(k, r.s);
  }
  return (key) => seen.get(key)?.size ?? 0;
}

/** machineOf in SQL. */
const MACHINE = "x.user_id || ' ' || CASE WHEN x.machine LIKE 'c-%' THEN 'c-' ELSE x.machine END";
/** fair of headOf, for loadedDays. */
const onlyFair = (sharp) => [
  `AND (x.later_sessions IS NOT NULL OR ${MACHINE} NOT IN (SELECT value FROM json_each(?)))`,
  JSON.stringify([...sharp]),
];

/** The start of each week that had sessions, and what it was made of. */
function weeksOf({ loads, all, fair, since }) {
  const number = (day) => Math.floor((Date.parse(day) - Date.parse(since)) / (7 * DAY));
  const weeks = new Map(); // the number of a week → { n, t, rows: Map }
  for (const r of all) {
    if (r.day < since || !fair(r)) continue;
    const week = number(r.day);
    const x = weeks.get(week) ?? weeks.set(week, { n: 0, t: 0, rows: new Map() }).get(week);
    x.n += r.n;
    x.t += r.t;
  }
  for (const r of loads) {
    const x = weeks.get(number(r.day));
    if (!x) continue;
    // The list of skills counts as one thing here.
    const kind = r.kind === 'part' && r.name === 'skills' ? 'skill' : r.kind;
    const id = `${kind} ${r.name}`;
    const had = x.rows.get(id) ?? x.rows.set(id, { kind, name: r.name, n: 0, t: 0 }).get(id);
    had.n += r.starts;
    had.t += r.atStart;
  }
  return [...weeks]
    .sort(([a], [b]) => a - b)
    .map(([week, x]) => {
      const start = x.t / x.n;
      const { parts } = madeOf([...x.rows.values()], x.n, start);
      return {
        week: new Date(Date.parse(since) + week * 7 * DAY).toISOString().slice(0, 10),
        start: Math.round(start),
        groups: Object.fromEntries(groupsOf(parts).map((g) => [g.kind, g.tokens])),
      };
    });
}

// ---------- what changed, and on which day ----------

/**
 * Every lasting change of a part, for each person, computer and project: { key, u, kind, name, scope, project, day, by (tokens per
 * session), before, after (the start of those sessions), n, now (what the part is today) }.
 */
function changes(db, { w, args, keys, keyOf, fair, names }) {
  // Only what differs between two days, or is not there on some, can have changed: the days of that are read, and of nothing else.
  // (A cloud session is a computer of its own: a person's are taken together.)
  const seen = new Map();
  for (const r of db.all(
    `SELECT x.kind AS kind, x.name AS name, x.project AS p, x.user_id AS u, x.machine AS m, COUNT(*) AS days,
      MIN(x.tokens * 1.0 / x.sessions) AS lo, MAX(x.tokens * 1.0 / x.sessions) AS hi
    FROM usage_context x WHERE ${w} AND ${LOADS} AND x.sessions > 0 GROUP BY x.kind, x.name, x.project, x.user_id, x.machine`,
    ...args,
  )) {
    if (r.kind === 'part' && !MOVES.has(r.name)) continue;
    const id = `${keyOf(r)} ${r.kind} ${r.name}`;
    const had = seen.get(id);
    if (!had) seen.set(id, r);
    else Object.assign(had, { days: had.days + r.days, lo: Math.min(had.lo, r.lo), hi: Math.max(had.hi, r.hi) });
  }
  const changed = new Map();
  for (const r of seen.values()) {
    const all = keys.get(keyOf(r))?.recent ?? 0;
    if (r.hi - (r.days < all ? 0 : r.lo) >= MIN_STEP) changed.set(`${r.kind} ${r.name}`, [r.kind, r.name]);
  }
  if (!changed.size) return [];
  const read = ([kind, name]) =>
    db.all(
      `SELECT x.user_id AS u, x.machine AS m, x.project AS p, x.day AS day, x.kind AS kind, x.name AS name, x.tokens AS t,
        x.later_sessions IS NOT NULL AS sharp
      FROM usage_context x WHERE ${w} AND ${LOADS} AND x.kind = ? AND x.name = ? AND x.sessions > 0`,
      ...args,
      kind,
      name,
    );
  // One part at a time: for a large team all of them together do not fit in the memory of a small server.
  for (const one of changed.values())
    for (const r of read(one)) {
      if (!fair(r)) continue;
      const k = keys.get(keyOf(r));
      if (!k) continue;
      const id = r.kind === 'part' && r.name !== 'skills' ? 'part own' : `${r.kind} ${r.name}`;
      const part = k.parts.get(id) ?? k.parts.set(id, { kind: r.kind, name: r.name, days: new Map() }).get(id);
      part.days.set(r.day, (part.days.get(r.day) ?? 0) + r.t);
    }
  const out = [];
  for (const [key, k] of keys) {
    const days = [...k.days].filter(([day]) => day >= args[1]).map(([day, d]) => ({ day, n: d.n, start: d.t / d.n }));
    for (const part of k.parts.values()) {
      const rows = days.map((d) => ({ ...d, v: (part.days.get(d.day) ?? 0) / d.n }));
      const found = steps(rows);
      if (!found.length) continue;
      const now = window(rows, rows.length, -1).v;
      for (const s of found) out.push({ key, u: k.u, project: k.project, ...said(part, names), ...s, now });
    }
  }
  return out;
}
/** How a stored part is named on the page. */
function said({ kind, name }, names) {
  if (kind === 'memory') return fileOf(name);
  if (kind === 'server')
    return appServer(name) ? { kind: 'claude', name: CLAUDE } : { kind, name: names[name] ?? name };
  return name === 'skills' ? { kind: 'skill', name: 'Skills' } : { kind: 'claude', name: CLAUDE };
}
/** The days on one side of the i-th: { n, v, start, apart (how far its days are from v) }. */
function window(rows, i, side) {
  const list = side < 0 ? rows.slice(Math.max(0, i - STEP_DAYS), i) : rows.slice(i, i + STEP_DAYS);
  const n = sum(list, (r) => r.n);
  if (!n) return { n: 0, v: 0, start: 0, apart: 0 };
  const v = sum(list, (r) => r.n * r.v) / n;
  return { n, v, start: sum(list, (r) => r.n * r.start) / n, apart: sum(list, (r) => r.n * Math.abs(r.v - v)) / n };
}
/** The days on which a part moved and stayed there, and the measured start with it. rows: { day, n, v, start }, the oldest first. */
export function steps(rows) {
  let [lo, hi] = [Infinity, -Infinity];
  for (const r of rows) [lo, hi] = [Math.min(lo, r.v), Math.max(hi, r.v)];
  if (hi - lo < MIN_STEP) return [];
  const found = [];
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = [window(rows, i, -1), window(rows, i, 1)];
    const by = b.v - a.v;
    const size = Math.abs(by);
    if (size < MIN_STEP || a.n < STEP_SESSIONS || b.n < STEP_SESSIONS || Math.max(a.apart, b.apart) > size / 4)
      continue;
    if ((b.start - a.start) * Math.sign(by) < size / 2) continue;
    found.push({ i, day: rows[i].day, by, was: a.v, before: a.start, after: b.start, n: b.n });
  }
  // Around a change the days beside it look like one too: the clearest is the change.
  return found.filter((s) => !found.some((o) => o !== s && Math.abs(o.i - s.i) < STEP_DAYS && clearer(o, s)));
}
const clearer = (a, b) => Math.abs(a.by) > Math.abs(b.by) || (Math.abs(a.by) === Math.abs(b.by) && a.i < b.i);

/** A project's own file changes in that project alone; a server or a person's file can change in many. */
const groupOf = (c) =>
  `${c.kind} ${c.scope ?? ''} ${c.name} ${['project', 'local'].includes(c.scope) ? c.project : ''}`;
const oneProject = (list) => {
  const all = new Set(list.map((c) => c.project));
  return all.size === 1 ? [...all][0] : null;
};

/** While names are hidden, whether these changes are of one other person alone: then their day and their figures are that person's. */
function ofOneOther(list) {
  const at = hidden();
  return Boolean(at) && new Set(list.map((c) => c.u).filter((u) => u !== at.id)).size === 1;
}

/**
 * What made the start grow in this period, the largest: { name, kind, day, tokens, each, project }. tokens: what it adds to a session of
 * all these, each: to a session of those that have it. Null when nothing did.
 */
function sinceOf(moved, keys, from, start) {
  const nowOf = (key) => keys.get(key).now?.n ?? 0;
  const n = sum([...keys.keys()], nowOf);
  if (!n) return null;
  const grew = [
    ...Map.groupBy(
      moved.filter((c) => c.day >= from),
      groupOf,
    ).values(),
  ].map((list) => {
    // From what it was before the first change of the period to what it is now, for each of them.
    const own = [...Map.groupBy(list, (c) => c.key)].map(([key, of]) => {
      const first = of.reduce((a, b) => (b.i < a.i ? b : a));
      return { n: nowOf(key), by: first.now - first.was };
    });
    const total = sum(own, (o) => o.n * o.by);
    const ups = list.filter((c) => c.by > 0);
    const big = ups.reduce((a, b) => (a && a.by >= b.by ? a : b), null);
    const near = ups.filter((c) => Math.abs(Date.parse(c.day) - Date.parse(big.day)) <= SAME_CHANGE_DAYS * DAY);
    const day = near.map((c) => c.day).sort()[0];
    return { list: ups, big, near, day, tokens: total / n, each: total / (sum(own, (o) => o.n) || 1) };
  });
  const top = grew.filter((g) => g.big && !ofOneOther(g.near)).sort((a, b) => b.tokens - a.tokens)[0];
  if (!top || top.tokens < Math.max(300, start / 100)) return null;
  return {
    ...{ name: top.big.name, kind: top.big.kind, day: top.day },
    ...{ tokens: Math.round(top.tokens), each: Math.round(top.each), project: oneProject(top.list) },
  };
}

/** What was taken out or made smaller, the newest first: { day, name, kind, before, after (the start of those sessions), tokens, project }. */
function cutsOf(moved) {
  const out = [];
  for (const list of Map.groupBy(
    moved.filter((c) => c.by < 0).sort((a, b) => a.day.localeCompare(b.day)),
    groupOf,
  ).values()) {
    let first = null;
    for (const c of list) {
      if (!first || Date.parse(c.day) - Date.parse(first.day) > SAME_CHANGE_DAYS * DAY)
        out.push((first = { ...c, of: [] }));
      first.of.push(c);
    }
  }
  return out
    .filter((c) => !ofOneOther(c.of))
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, MOST_CUTS)
    .map(({ day, name, kind, of }) => {
      const n = sum(of, (c) => c.n);
      const avg = (k) => Math.round(sum(of, (c) => c.n * c[k]) / n);
      return {
        day,
        name,
        kind,
        before: avg('before'),
        after: avg('after'),
        tokens: -avg('by'),
        project: oneProject(of),
      };
    });
}
