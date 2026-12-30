// What a computer sends of its usage (POST /api/v1/usage): tokens, sessions, tools, runs and context, as counts and names. The plugin
// has read them from the transcripts. The top of this file reads such a send, the rest writes it down, all of it or nothing.
import { now, MOST } from '../db.mjs';
import { estimate, modelId, isPriced, plainSql, PRICED_APART } from '../prices.mjs';
import { DAY } from '../insights.mjs';
import { cleanName } from '../text.mjs';
import { REMOTE_RE } from '../runs.mjs';
import { fail, str, int, DAY_MINUTES, isoOrNull, project, since } from '../http.mjs';

/** The tokens of a day from which two machines of a person that say the very same are one machine under two ids. */
const COPY_TOKENS = 10000;

/** The last version of the plugin's reader (SHAPE in plugin/scripts/usage.mjs) that found fewer tokens in the same transcripts than the one before. */
const READS_LESS = 7;
/** The first version of the reader that says what each day's requests carried, so a day it sends without context has none. */
const CONTEXT_BY_DAY = 9;
/** A machine sends its days in several calls: for this long after its first call with a newer reader, they all count as one send. */
const ONE_SEND_MS = 15 * 60000;

/** The tables that hold a machine's days. A new send of a day replaces its rows in all of them. */
const DAY_TABLES = [
  'usage_days',
  'usage_models',
  'usage_tools',
  'usage_skills',
  'usage_skill_time',
  'usage_routines',
  'usage_routine_runs',
  'usage_hours',
  'usage_hour_work',
  'usage_context',
];

// ---------- reading a send ----------

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const RUN_ID = /^[\w:-]+$/;
const isObject = (v) => Boolean(v) && typeof v === 'object';
/** The first `most` pairs of an object, or none when it is not one. */
const pairs = (v, most) => Object.entries(isObject(v) ? v : {}).slice(0, most);

/** The days a send is about. A long history comes in several calls, each for its own days. */
function readDays(body, usageDays) {
  const latest = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
  const from = DAY_RE.test(body.from) ? body.from : fail(400, 'from must be a day');
  const to = DAY_RE.test(body.to) ? body.to : null;
  return { from, to, oldest: since(usageDays).slice(0, 10), latest };
}

/** Its minutes ahead of UTC. */
const minutesAhead = (tz) => (Number.isInteger(tz) && Math.abs(tz) <= 900 ? tz : null);
/** A machine sends its weeks from the oldest on: the call that goes up to its own today is the last one. */
const endsToday = ({ to, tz }) =>
  DAY_RE.test(to) && to >= new Date(Date.now() + (minutesAhead(tz) ?? 0) * 60000).toISOString().slice(0, 10);

/** Its rows, one per day and project: those of the days it says it is about. */
function readRows(body, { from, to, oldest, latest }) {
  if (!Array.isArray(body.rows)) fail(400, 'rows must be a list');
  const inside = (day) => day >= from && day >= oldest && day <= latest && (!to || day <= to);
  return body.rows.slice(0, 3000).filter((r) => r && DAY_RE.test(r.day) && inside(r.day));
}

/**
 * Its runs, from plugins that send them. One that cannot be read has no start: it is not saved, and the older rows of its session
 * still go, as a session comes whole.
 */
function readRuns(body) {
  const when = (v) => {
    const t = isoOrNull(v);
    return t && Date.parse(t) <= Date.now() + 2 * DAY && Date.parse(t) >= Date.now() - 400 * DAY ? t : null;
  };
  return (Array.isArray(body.runs) ? body.runs.slice(0, 2000) : [])
    .map((r) => {
      const [id, session] = [String(r?.id ?? ''), String(r?.session ?? '')];
      if (!session || session.length > 80 || !RUN_ID.test(session)) return null;
      const [start, end] = [when(r.start), when(r.end)];
      const ok = id.length <= 80 && RUN_ID.test(id) && id.startsWith(`${session}:`) && start && end;
      return { ...r, id, session, start: ok ? start : null, end: ok && end < start ? start : end };
    })
    .filter(Boolean);
}

/** Tokens as a send names them: read, written, read from the cache, written to it, and the part of that kept for an hour. */
const KINDS = ['in', 'out', 'cr', 'cw', 'w1'];
const allTokens = (m) => m.in + m.out + m.cr + m.cw;
/** The same as the columns of a table. */
const tokenColumns = (m) => ({ input: m.in, output: m.out, cache_read: m.cr, cache_write: m.cw, cache_write_1h: m.w1 });

/**
 * Tokens per model under the names the price list knows: [[name, { in, out, cr, cw, w1 }]]. What cost more than its model's price
 * (parts, by PRICED_APART) goes under a name of its own, and the rest under the model's. unpriced: a set that collects the names
 * the price list does not know.
 */
function readModels(models, unpriced) {
  const out = {};
  const add = (name, m) => {
    const t = (out[name] ??= { in: 0, out: 0, cr: 0, cw: 0, w1: 0 });
    for (const k of KINDS) t[k] = Math.min(MOST.tokens, t[k] + m[k]);
    t.w1 = Math.min(t.cw, t.w1);
    if (!isPriced(name)) unpriced.add(name);
  };
  for (const [raw, m] of pairs(models, 40)) {
    const name = modelId(raw);
    if (!name) continue;
    const rest = Object.fromEntries(KINDS.map((k) => [k, int(m?.[k], MOST.tokens)]));
    const parts = name.startsWith('claude-') && isObject(m?.parts) ? m.parts : {};
    let apart = false;
    for (const p of PRICED_APART) {
      const part = Object.fromEntries(KINDS.map((k) => [k, Math.min(rest[k], int(parts[p]?.[k], MOST.tokens))]));
      if (!KINDS.some((k) => part[k])) continue;
      for (const k of KINDS) rest[k] -= part[k];
      add(`${name}-${p}`, part);
      apart = true;
    }
    if (!apart || KINDS.some((k) => rest[k])) add(name, rest);
  }
  return Object.entries(out);
}

// ---------- writing it down ----------

export function pluginUsageRoutes(app) {
  const { db, on, usageDays, mcpName, renameMcp, requireToken } = app;

  /**
   * One machine's usage per day and project. It replaces what that machine sent before for the days it has rows for, so sending
   * twice is safe. A day it has no rows for stays, and so does a day that is over and comes back with fewer tokens: its
   * transcripts were cleaned up.
   * Answers { saved: the rows taken, runs }, with kept: the days left as they were, and unpriced: the models with no list price,
   * when there are any.
   */
  function takeUsage({ req, body }) {
    const connection = requireToken(req);
    const machine = str(body.machine, 40) || fail(400, 'machine is required');
    const days = readDays(body, usageDays);
    const rows = readRows(body, days);
    const unpriced = new Set();
    const { workspace_id: ws, user_id: user, routine } = connection;
    /** What the steps below share. key: whose days these are; routine: the one this token was made for; first: each day's first row. */
    const send = {
      ws,
      user,
      key: { workspace_id: ws, user_id: user, machine },
      routine,
      rows,
      first: new Map(),
      hasRuns: Array.isArray(body.runs),
      runs: readRuns(body),
      modelsOf: (models) => readModels(models, unpriced),
    };
    for (const r of rows) if (!send.first.has(r.day)) send.first.set(r.day, r);
    send.sessions = new Set(send.runs.map((r) => r.session));
    const reader = readerOf(send, body.shape);
    // replace: the machine changed its time zone, so its days have other borders and some come back smaller.
    const replace = body.replace === true;
    let kept = [];
    let runs = 0;
    db.tx(() => {
      nameConnectors(send, body.mcp_names);
      kept = clearDays(send, replace || reader.corrects, reader.shape);
      for (const r of rows) if (!kept.includes(r.day)) saveRow(send, r);
      if (!routine)
        dropCopies(
          send,
          [...send.first.keys()].filter((day) => !kept.includes(day)),
        );
      if (replace) dropMovedDays(send, days);
      runs = saveRuns(send);
      if (routine && send.hasRuns) countRoutineRuns(send, kept);
      saveSender(send, connection.id, body.tz, reader);
      if (endsToday(body)) allIn(connection.id);
    });
    return {
      saved: rows.length,
      runs,
      ...(kept.length ? { kept } : {}),
      ...(unpriced.size ? { unpriced: [...unpriced].slice(0, 20) } : {}),
    };
  }
  on('POST', '/api/v1/usage', takeUsage, { heavy: true });

  /** Writes one row, its values under their columns. onConflict: what to do with a row that is there already; without it, that one is replaced. */
  function write(table, row, onConflict = '') {
    const cols = Object.keys(row);
    return db.run(
      `INSERT ${onConflict ? '' : 'OR REPLACE '}INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ${onConflict}`,
      ...Object.values(row),
    );
  }
  const OF_MACHINE = 'workspace_id = $workspace_id AND user_id = $user_id AND machine = $machine';

  /**
   * The version of the plugin's reader that counted these rows (shape), beside the one this machine sent with before. A newer one
   * reads past days right, so for that send a finished day is replaced even when it comes back smaller (corrects). A machine that is
   * past READS_LESS already has the right days: one that comes back smaller has lost transcripts, and stays.
   */
  function readerOf({ key }, said) {
    const shape = Number.isInteger(said) && said > 0 && said < 1000 ? said : null;
    const before = db.get(`SELECT shape, shape_at FROM usage_sent WHERE ${OF_MACHINE}`, key);
    const had = before?.shape ?? 0;
    const newer = shape != null && before != null && shape > had && had < READS_LESS;
    const sameSend =
      shape != null &&
      shape === before?.shape &&
      before.shape_at &&
      Date.now() - Date.parse(before.shape_at) < ONE_SEND_MS;
    return { shape, before, newer, corrects: Boolean(newer || sameSend) };
  }

  /** The names the machine knows for its connectors. A name the team gave stays. */
  function nameConnectors({ ws }, names) {
    for (const [raw, given] of pairs(names, 40)) {
      const name = str(given, 40)
        ?.trim()
        .replace(/[^\w.-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!name || !/^connector-[0-9a-f]{8}$/.test(raw)) continue;
      mcpName(ws, raw);
      const known = db.get('SELECT raw, name FROM mcp_names WHERE workspace_id = ? AND raw = ?', ws, raw);
      if (!known.name) renameMcp(ws, known, name);
    }
  }

  /** Takes out what the machine sent before for these days. Answers the days that stay: finished ones that come back with fewer tokens. */
  function clearDays({ key, rows, first, modelsOf }, replaceAll, shape) {
    // A day that ended two days ago or more is complete: it only comes back smaller when its transcripts are gone.
    const complete = since(2).slice(0, 10);
    // An older plugin sends no context: what a newer one sent for those days stays.
    const tables =
      rows.some((r) => r.context) || shape >= CONTEXT_BY_DAY
        ? DAY_TABLES
        : DAY_TABLES.filter((t) => t !== 'usage_context');
    const stored = (day) =>
      db.get(
        `SELECT COALESCE(SUM(input + output + cache_read + cache_write), 0) AS n FROM usage_models WHERE ${OF_MACHINE} AND day = $day`,
        { ...key, day },
      ).n;
    const sent = (day) =>
      rows
        .filter((r) => r.day === day)
        .flatMap((r) => modelsOf(r.models))
        .reduce((a, [, m]) => a + allTokens(m), 0);
    const kept = [];
    for (const day of first.keys()) {
      if (day < complete && !replaceAll && stored(day) > sent(day)) kept.push(day);
      else dropDay(key, day, tables);
    }
    return kept;
  }

  /** One row of a send: all a machine did in one project on one day. */
  function saveRow(send, r) {
    const at = { ...send.key, day: r.day, project: project(r.project) ?? 'unknown' };
    write('usage_days', {
      ...at,
      sessions: int(r.sessions),
      minutes: int(r.minutes, DAY_MINUTES),
      tool_calls: int(r.tool_calls),
      edits: int(r.edits),
      commands: int(r.commands),
      errors: int(r.errors),
    });
    saveTokens(send, 'usage_models', at, r.models);
    saveHours(send, at, r.hours);
    for (const [raw, sec] of Object.entries(r.skill_seconds ?? {}).slice(0, 200)) {
      const skill = cleanName(raw, 80);
      const seconds = int(sec, MOST.seconds);
      if (skill && seconds) write('usage_skill_time', { ...at, skill, seconds });
    }
    saveRoutines(send, at, r);
    for (const [raw, models] of Object.entries(r.skill_models ?? {}).slice(0, 200)) {
      const skill = cleanName(raw, 80);
      if (skill) saveTokens(send, 'usage_skills', { ...at, skill }, models);
    }
    saveContext(send, at, r.context);
    saveUses(send, at, 'skill', r.skills);
    saveUses(send, at, 'mcp', r.mcps, r.mcp_tools);
  }

  /** The tokens of each model, into one of the tables that hold them. */
  function saveTokens({ modelsOf }, table, at, models) {
    for (const [model, m] of modelsOf(models)) write(table, { ...at, model, ...tokenColumns(m) });
  }

  /** The same day by the hour, from plugins that send it. */
  function saveHours(send, at, hours) {
    for (const [h, of] of Object.entries(hours ?? {}).slice(0, 24)) {
      if (!/^([01]\d|2[0-3])$/.test(h) || !isObject(of)) continue;
      const then = { ...at, hour: Number(h) };
      saveTokens(send, 'usage_hours', then, of.models);
      const work = { minutes: int(of.minutes, MOST.minutes), tool_calls: int(of.tool_calls), errors: int(of.errors) };
      if (work.minutes || work.tool_calls || work.errors) write('usage_hour_work', { ...then, ...work });
    }
  }

  /**
   * What each routine did. A routine's own token names the routine: all it sends is that routine, whatever the machine says. Its runs
   * are counted once, on the first project of the day: from the runs sent (countRoutineRuns), or from the day's sessions for a
   * plugin that sends none.
   */
  function saveRoutines(send, at, r) {
    const once = send.first.get(r.day) === r && !send.hasRuns;
    const routines = send.routine
      ? { [send.routine]: { runs: once ? r.sessions : 0, minutes: r.minutes, models: r.models } }
      : r.routines;
    for (const [raw, did] of Object.entries(routines ?? {}).slice(0, 40)) {
      const routine = cleanName(raw, 80);
      if (!routine || !isObject(did)) continue;
      write('usage_routine_runs', { ...at, routine, runs: int(did.runs), minutes: int(did.minutes, DAY_MINUTES) });
      saveTokens(send, 'usage_routines', { ...at, routine }, did.models);
    }
  }

  /**
   * What filled the context of the sessions that started here, and the requests of this day that carried it: a day can have requests of
   * earlier sessions alone. Connectors stay under their raw key: the page names them.
   */
  function saveContext({ ws }, at, context) {
    if (!isObject(context) || !(int(context.sessions) || int(context.requests))) return;
    // An older plugin says no first prompt: it counted that, and what came later, as the start.
    const apart = Number.isFinite(context.prompt);
    const put = (kind, name, x) =>
      write('usage_context', {
        ...at,
        kind,
        name,
        sessions: Math.min(int(x.sessions), int(context.sessions)),
        tokens: int(x.tokens, MOST.tokens),
        reads: int(x.reads, MOST.tokens),
        uses: int(x.uses ?? x.calls),
        items: int(x.tools),
        later_sessions: apart ? int(x.later_sessions) : null,
        later_tokens: apart ? int(x.later_tokens, MOST.tokens) : null,
      });
    put('session', 'all', { sessions: context.sessions, tokens: context.start, reads: 0, uses: context.requests });
    for (const [kind, list, most] of [
      ['part', context.parts, 20],
      ['server', context.servers, 120],
      ['skill', context.skills, 400],
      ['memory', context.memory, 60],
    ]) {
      for (const [raw, x] of pairs(list, most)) {
        const name = cleanName(raw, 80);
        if (!name || !isObject(x) || !(int(x.sessions) || int(x.later_sessions) || int(x.reads))) continue;
        // A connector that was loaded and never called still gets a row the team can name.
        if (kind === 'server') mcpName(ws, name);
        put(kind, name, x);
      }
    }
  }

  /** How often each skill or MCP server was used (kind: skill or mcp), and when it was last seen. tools: a few tools of a server, to recognise it by. */
  function saveUses({ ws }, at, kind, list, tools) {
    const noon = `${at.day}T12:00:00.000Z`;
    for (const [raw, n] of Object.entries(list ?? {}).slice(0, 200)) {
      const said = cleanName(raw, 80);
      const uses = int(n);
      if (!said || !uses) continue;
      const name = kind === 'mcp' ? mcpName(ws, said, tools?.[raw]) : said;
      // Two of its names can be one server here: their uses add up. What it sent before for this day is gone already.
      write('usage_tools', { ...at, kind, name, uses }, 'ON CONFLICT DO UPDATE SET uses = uses + excluded.uses');
      write(
        kind === 'mcp' ? 'mcps_seen' : 'skills_seen',
        { workspace_id: ws, name, last_at: noon < now() ? noon : now() },
        'ON CONFLICT(workspace_id, name) DO UPDATE SET last_at = MAX(last_at, excluded.last_at)',
      );
    }
  }

  /** A session's runs come whole each time, and their number can change: what this person sent for it before goes first. Answers how many are saved. */
  function saveRuns({ ws, user, key, routine, runs, sessions, modelsOf }) {
    for (const session of sessions)
      db.run('DELETE FROM runs WHERE workspace_id = ? AND user_id = ? AND session = ?', ws, user, session);
    const counts = (list, rename = (n) => n) => {
      const out = {};
      for (const [raw, uses] of Object.entries(list ?? {}).slice(0, 40)) {
        const name = cleanName(raw, 80);
        if (name && int(uses)) out[rename(name)] = (out[rename(name)] ?? 0) + int(uses);
      }
      return JSON.stringify(out);
    };
    let saved = 0;
    for (const r of runs) {
      if (!r.start) continue;
      const models = modelsOf(r.models);
      const row = {
        ...key,
        id: r.id,
        session: r.session,
        project: project(r.project) ?? 'unknown',
        skill: cleanName(r.skill, 80),
        routine: routine ?? cleanName(r.routine, 80),
        start_at: r.start,
        end_at: r.end,
        day: DAY_RE.test(r.day) ? r.day : r.start.slice(0, 10),
        minutes: int(r.minutes),
        turns: int(r.turns),
        tool_calls: int(r.tool_calls),
        edits: int(r.edits),
        commands: int(r.commands),
        errors: int(r.errors),
        interrupts: int(r.interrupts),
        subagents: int(r.subagents),
        compactions: int(r.compactions),
        // An older plugin does not say these: nothing is no zero.
        start_tokens: r.start_tokens == null ? null : int(r.start_tokens, MOST.tokens),
        requests: r.requests == null ? null : int(r.requests),
        top_tokens: r.top_tokens == null ? null : int(r.top_tokens, MOST.tokens),
        rewrites: r.rewrites == null ? null : int(r.rewrites),
        // w1 is kept only where there is some: most rows have none.
        models: JSON.stringify(Object.fromEntries(models.map(([name, { w1, ...m }]) => [name, w1 ? { ...m, w1 } : m]))),
        tokens: models.reduce((a, [, m]) => a + allTokens(m), 0),
        sub_tokens: int(r.sub_tokens, MOST.tokens),
        cost: models.reduce(
          (a, [name, m]) =>
            a + estimate(name, { input: m.in, output: m.out, cacheRead: m.cr, cacheWrite: m.cw, cacheWrite1h: m.w1 }),
          0,
        ),
        steps: counts(r.steps),
        mcps: counts(r.mcps, (n) => mcpName(ws, n)),
        updated_at: now(),
        remote: REMOTE_RE.test(r.remote ?? '') ? r.remote : null,
      };
      // Another person's run keeps its id: a row that is already there is theirs.
      saved += write('runs', row, 'ON CONFLICT DO NOTHING').changes;
    }
    return saved;
  }

  /** A routine's runs on each day it sent: the runs this machine sent that started that day, on the day's first project. */
  function countRoutineRuns({ key, routine, first }, kept) {
    for (const [day, r] of first) {
      if (kept.includes(day)) continue;
      db.run(
        `UPDATE usage_routine_runs SET runs = (SELECT COUNT(*) FROM runs WHERE ${OF_MACHINE} AND day = $day)
        WHERE ${OF_MACHINE} AND day = $day AND project = $project AND routine = $routine`,
        { ...key, day, project: project(r.project) ?? 'unknown', routine },
      );
    }
  }

  /** Which token this machine sends with, and its minutes ahead of UTC: Claude Code's telemetry comes with the token alone. */
  function saveSender({ key }, connection, tz, { shape, before, newer }) {
    const rose = shape != null && shape > (before?.shape ?? 0);
    write('usage_sent', {
      ...key,
      at: now(),
      connection_id: connection,
      tz: minutesAhead(tz),
      shape: rose ? shape : (before?.shape ?? shape),
      shape_at: rose ? (newer ? now() : null) : (before?.shape_at ?? null),
    });
  }

  /** A computer connected by the prompt has its 30 days in. The command says so itself (/api/v1/connected). */
  const allIn = (connection) =>
    db.run(
      'UPDATE connections SET ready_at = ? WHERE id = ? AND connected_at IS NULL AND ready_at IS NULL',
      now(),
      connection,
    );

  // ---------- days that are there twice, or have moved ----------

  function dropDay(key, day, tables = DAY_TABLES) {
    for (const t of tables) db.run(`DELETE FROM ${t} WHERE ${OF_MACHINE} AND day = $day`, { ...key, day });
  }

  /**
   * Whether every session a machine had on a day is in this send. A machine that never sent the runs of that day says nothing. Its
   * day is local and a run ends in UTC, so there is one day of room.
   */
  function cameAgain(key, day, sessions) {
    const had = db.all(`SELECT DISTINCT session FROM runs WHERE ${OF_MACHINE} AND day <= $day AND end_at >= $since`, {
      ...key,
      day,
      since: new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString(),
    });
    return had.length > 0 && had.every((r) => sessions.has(r.session));
  }

  /** With other borders, a day can have nothing left: it goes when all its sessions came on other days of this send. */
  function dropMovedDays({ key, first, sessions }, { from, to, latest }) {
    const stored = db.all(`SELECT DISTINCT day FROM usage_days WHERE ${OF_MACHINE} AND day >= $from AND day <= $to`, {
      ...key,
      from,
      to: to && to >= from ? to : latest,
    });
    for (const { day } of stored) if (!first.has(day) && cameAgain(key, day, sessions)) dropDay(key, day);
  }

  /**
   * A machine can come back under another id (a new install). The days it sent then come a second time, equal to the token, and
   * two machines never use the same tokens in the same projects on one day: the other copy goes. So does a day whose sessions are
   * all in this send: a computer that got a new id in the middle of a day sends all of that day's sessions with the new one.
   */
  function dropCopies({ ws, user, key, sessions }, days) {
    // By the model itself: one id may have sent what cost more apart, and the other not.
    const dayOf = (machine, day) =>
      JSON.stringify(
        db.all(
          `SELECT project, ${plainSql('model')} AS own, SUM(input) AS i, SUM(output) AS o, SUM(cache_read) AS r, SUM(cache_write) AS w
          FROM usage_models WHERE ${OF_MACHINE} AND day = $day GROUP BY project, own ORDER BY project, own`,
          { ...key, machine, day },
        ),
      );
    for (const day of days) {
      const machines = db.all(
        `SELECT machine, SUM(input + output + cache_read + cache_write) AS n FROM usage_models
        WHERE workspace_id = ? AND user_id = ? AND day = ? GROUP BY machine`,
        ws,
        user,
        day,
      );
      const mine = machines.find((m) => m.machine === key.machine)?.n ?? 0;
      for (const { machine, n } of machines) {
        if (machine === key.machine) continue;
        // A small round day can be the same by chance; a day of real work cannot.
        const same = n === mine && mine >= COPY_TOKENS && dayOf(machine, day) === dayOf(key.machine, day);
        const other = { ...key, machine };
        if (same || (mine >= n && cameAgain(other, day, sessions))) dropDay(other, day);
      }
    }
  }
}
