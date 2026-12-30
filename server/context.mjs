// What fills the context window before any work, from what each machine sends per day.
// Every session starts with the system prompt, the tools, the MCP servers' tools and instructions, the listed skills and
// the CLAUDE.md files. The model reads all of it again at every request, from the cache. What is loaded and never used
// is paid for at every request of every session: that is where this page finds savings.
// Token counts are estimates (a quarter of the characters); the first request's tokens are measured.
import { estimate } from './prices.mjs';
import { findNames, unknownName } from './names.mjs';
import { appServer } from '../plugin/lib/core.mjs';
import { contextHead, LOADS, loadedDays, loadedRows, nowFrom, sessionsWith, weeksFrom } from './context-head.mjs';

const DAY = 86400000;
/** 7,011 tokens as 7k, 474 as 474. */
const toks = (n) =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '')}k` : String(Math.round(n));
const dayAgo = (n, today) => new Date(today - n * DAY).toISOString().slice(0, 10);

/** The parts of the context, as the page names them. */
export const PART_LABELS = {
  system: 'System prompt',
  tools: 'Built-in tools',
  mcp_tools: 'MCP tools, loaded',
  deferred: 'Deferred tool names',
  mcp_instructions: 'MCP instructions',
  skills: 'Skill list',
  agents: 'Agent list',
  memory: 'CLAUDE.md and memory',
  other: 'Conversation start and the rest',
};
/** What a session says of its first request, or leaves out whole. */
const SHAPE = new Set(['system', 'tools']);
/** A server is rarely used when it is called in fewer than this share of the sessions it was loaded in. */
const RARE = 0.05;
/** So long the context of a day is kept (cleanup.mjs). */
export const CONTEXT_DAYS = 180;
/** A finding worth a line: this many dollars over the period. */
const MIN_USD = 0.5;

/**
 * The context report for a workspace over `days` days. f: { team, person, project }; a person is
 * an id or a name. note: said when a filter names nobody or nothing here.
 * names: { raw connector key: name } so connectors read as their names. compare: false when there is no period before.
 * head: also what the note and the graph stand on (context-head.mjs).
 */
export function contextReport(db, ws, days, f = {}, names = {}, today = Date.now(), compare = true, head = false) {
  const from = dayAgo(days - 1, today);
  const where = ['x.workspace_id = ?', 'x.day >= ?', 'x.day < ?'];
  const args = [ws, from, dayAgo(-1, today)];
  let note = null;
  if (f.team) {
    where.push('x.user_id IN (SELECT user_id FROM team_members WHERE team_id = ?)');
    args.push(f.team);
  }
  if (f.person) {
    const ids = db
      .all('SELECT id FROM users WHERE workspace_id = ? AND (id = ? OR lower(name) = lower(?))', ws, f.person, f.person)
      .map((u) => u.id);
    if (!ids.length) note = unknownName(db, ws, 'person', f.person);
    where.push(ids.length ? `x.user_id IN (${ids.map(() => '?').join(',')})` : '0');
    args.push(...ids);
  }
  if (f.project) {
    const names = findNames(db, ws, 'project', f.project);
    if (!names.length) note = unknownName(db, ws, 'project', f.project);
    where.push(names.length ? `x.project IN (${names.map(() => '?').join(',')})` : '0');
    args.push(...names);
  }
  const w = where.join(' AND ');

  // What a token read from the cache costs here: the cache reads of the same people and days, priced by model.
  const mw = w.replaceAll('x.', 'm.');
  const reads = db.all(
    `SELECT m.model AS model, SUM(m.cache_read) AS n FROM usage_models m WHERE ${mw} GROUP BY m.model`,
    ...args,
  );
  const readTokens = reads.reduce((a, r) => a + r.n, 0);
  const readUsd = readTokens ? reads.reduce((a, r) => a + estimate(r.model, { cacheRead: r.n }), 0) / readTokens : 0;
  const usd = (tokens) => tokens * readUsd;

  const all = db.get(
    `SELECT SUM(x.sessions) AS sessions, SUM(x.tokens) AS start, SUM(x.uses) AS requests FROM usage_context x WHERE ${w} AND x.kind = 'session'`,
    ...args,
  );
  const sessions = all?.sessions ?? 0;
  // What is older than CONTEXT_DAYS is deleted: a period before one of six months is known for a few days at most.
  const before = compare && 2 * days <= CONTEXT_DAYS ? previous(db, ws, days, w, args, from, today) : null;
  if (!sessions)
    return {
      days,
      sessions: 0,
      parts: [],
      servers: [],
      skills: [],
      memory: [],
      byDay: [],
      findings: [],
      unused: { cost: 0, count: 0, top: null },
      carry: [],
      readUsd,
      before,
      ...(note ? { note } : {}),
      ...(head ? { head: contextHead(null) } : {}),
    };
  const requests = all.requests ?? 0;
  const startAvg = all.start / sessions;
  const per = (n) => n / sessions;

  const byDay = db
    .all(
      `SELECT x.day AS day, SUM(x.sessions) AS sessions, SUM(x.tokens) AS start FROM usage_context x
      WHERE ${w} AND x.kind = 'session' GROUP BY x.day HAVING SUM(x.sessions) > 0 ORDER BY x.day`,
      ...args,
    )
    .map((d) => ({ day: d.day, sessions: d.sessions, start: d.start / d.sessions }));
  // All that was loaded: sessions and tokens of every session that had it, starts and atStart of those that had it at the start.
  const since = head && weeksFrom(today) < from ? weeksFrom(today) : from;
  const loads = loadedDays(db, w, [args[0], since, ...args.slice(2)]);
  const rows = loadedRows(db, w, args, nowFrom(byDay), loads);
  const group = (kind) => rows.filter((r) => r.kind === kind && r.sessions);

  // Parts: about what a session holds of each, and what is left of the measured first request.
  // A session that did not say its system prompt and tools has them too: as large as in the sessions that did.
  const held = group('part').filter((p) => p.starts);
  const said = held.find((p) => p.name === 'system')?.starts || sessions;
  const least = held.reduce((a, p) => a + per(p.atStart), 0);
  const unsaid = held.reduce((a, p) => a + (SHAPE.has(p.name) ? per(p.atStart) * (sessions / said - 1) : 0), 0);
  const share = unsaid > 0 ? Math.max(0, Math.min(1, (startAvg - least) / unsaid)) : 0;
  const parts = held.map((p) => ({
    name: p.name,
    label: PART_LABELS[p.name] ?? p.name,
    tokens: per(p.atStart) * (SHAPE.has(p.name) ? 1 + (sessions / said - 1) * share : 1),
    cost: usd(p.reads),
  }));
  const known = parts.reduce((a, p) => a + p.tokens, 0);
  if (startAvg > known) parts.push({ name: 'other', label: PART_LABELS.other, tokens: startAvg - known, cost: null });
  parts.sort((a, b) => b.tokens - a.tokens);
  for (const p of parts) p.share = startAvg ? p.tokens / startAvg : 0;

  // How often each was used comes from the tools themselves, as every other page counts it: a session that began before the
  // period, or a plugin that sent no context, used it all the same. ever: over 90 days, so "never" is not only this week.
  const wide = db.all(
    `SELECT x.kind AS kind, x.name AS name, SUM(CASE WHEN x.day >= ? THEN x.uses ELSE 0 END) AS uses, SUM(x.uses) AS ever, MAX(CASE WHEN x.uses > 0 THEN x.day END) AS last
    FROM usage_tools x WHERE ${w} GROUP BY x.kind, x.name`,
    from,
    args[0],
    dayAgo(Math.max(days, 90) - 1, today),
    ...args.slice(2),
  );
  const tools = new Map(wide.map((r) => [`${r.kind}:${r.name}`, r]));
  const lastOf = (kind, name) => tools.get(`${kind === 'server' ? 'mcp' : kind}:${name}`)?.last ?? null;
  /** The uses of the period and of the last 90 days. s: the row of the context. alone: no other row reads as the same name. */
  const usesOf = (kind, name, s, alone = true) => {
    const t = alone ? tools.get(`${kind}:${name}`) : null;
    return { uses: t?.uses || s.uses, ever: Math.max(t?.ever ?? 0, s.uses) };
  };

  // Servers and skills: what each holds in a session that loads it, how often it was used, and what it cost to carry.
  // Calls are no sessions: one session with ninety calls is one that used it. Without the runs of an older plugin the calls are all there is.
  const inSessions = sessionsWith(db, w, args);
  const loaded = group('server').map((s) => ({ ...s, shown: names[s.name] ?? s.name }));
  const servers = loaded
    .map((s) => {
      const name = s.shown;
      const { uses, ever } = usesOf('mcp', name, s, loaded.filter((x) => x.shown === name).length === 1);
      const used = Math.min(s.sessions, inSessions(`server ${name}`) || uses);
      const usedShare = used / s.sessions;
      const status = appServer(s.name) ? 'app' : !ever ? 'unused' : usedShare < RARE ? 'rare' : 'used';
      return {
        raw: s.name,
        name,
        sessions: s.sessions,
        tokens: s.tokens / s.sessions,
        tools: s.items,
        calls: uses,
        used,
        cost: usd(s.reads),
        status,
      };
    })
    .sort((a, b) => b.cost - a.cost);
  const skills = group('skill')
    .map((s) => {
      const { uses, ever } = usesOf('skill', s.name, s);
      return {
        name: s.name,
        sessions: s.sessions,
        tokens: s.tokens / s.sessions,
        uses,
        cost: usd(s.reads),
        status: uses ? 'used' : ever ? 'rare' : 'unused',
      };
    })
    .sort((a, b) => b.cost - a.cost);
  const memory = group('memory')
    .map((m) => ({ name: m.name, sessions: m.sessions, tokens: m.tokens / m.sessions, cost: usd(m.reads) }))
    .sort((a, b) => b.cost - a.cost);

  // What to do, the largest first.
  const findings = [];
  const idle = servers.filter((s) => s.status === 'unused' || s.status === 'rare');
  for (const s of idle) {
    if (s.cost < MIN_USD) continue;
    findings.push({
      kind: 'server',
      name: s.name,
      unused: s.status === 'unused',
      cost: s.cost,
      tokens: s.tokens,
      text:
        s.status === 'unused'
          ? `${s.name} was in ${s.sessions} sessions and never called: about ${toks(s.tokens)} tokens each time. ` +
            'Turn it off where it is not needed, or keep it for the projects that use it.'
          : `${s.name} was in ${s.sessions} sessions and ${s.calls ? `called in ${s.used} of them` : 'not called in this period'}: ` +
            `about ${toks(s.tokens)} tokens each time. Load it only in the projects that use it.`,
    });
  }
  const unusedSkills = skills.filter((s) => s.status === 'unused');
  const skillCost = unusedSkills.reduce((a, s) => a + s.cost, 0);
  if (unusedSkills.length && skillCost >= MIN_USD) {
    findings.push({
      kind: 'skills',
      name: `${unusedSkills.length} skills`,
      unused: true,
      cost: skillCost,
      tokens: unusedSkills.reduce((a, s) => a + s.tokens, 0),
      text: `${unusedSkills.length} listed skills never ran, such as ${unusedSkills
        .slice(0, 3)
        .map((s) => s.name)
        .join(', ')}. Remove them or shorten their descriptions.`,
    });
  }
  // A memory file is read by every session: nobody would take it out. This is what it costs to carry, not a saving.
  const carry = [];
  for (const m of memory.slice(0, 3)) {
    if (m.tokens < 3000 || m.cost < MIN_USD) continue;
    carry.push({
      kind: 'memory',
      name: m.name,
      cost: m.cost,
      tokens: m.tokens,
      text: `${m.name} is about ${toks(m.tokens)} tokens in every session that loads it. Move what is rarely needed into files read on demand.`,
    });
  }
  findings.sort((a, b) => b.cost - a.cost);
  // What can go: only what was never used.
  const idleCost = findings.filter((x) => x.unused);

  return {
    days,
    sessions,
    requests,
    readUsd,
    startAvg,
    requestsAvg: requests / sessions,
    // What carrying the start of the context cost: every request reads it again.
    carried: parts.reduce((a, p) => a + (p.cost ?? 0), 0),
    parts,
    servers,
    skills,
    memory,
    byDay,
    findings: findings.slice(0, 8),
    carry,
    unused: { cost: idleCost.reduce((a, x) => a + x.cost, 0), count: idleCost.length, top: idleCost[0]?.name ?? null },
    before,
    ...(head
      ? {
          head: contextHead(db, {
            days,
            w,
            args,
            from,
            today,
            names,
            compare,
            project: f.project,
            rows,
            loads: loads.filter((r) => r.day >= weeksFrom(today)),
            last: lastOf,
            used: inSessions,
          }),
        }
      : {}),
  };
}

/**
 * The same figures over the period before, of the same length: { sessions, startAvg, requestsAvg, carried, byDay }, or null
 * unless sessions sent their context since its first day. w, args: the filters of the period (then its first day and its end).
 */
function previous(db, ws, days, w, args, from, today) {
  const pw = w;
  const pa = [args[0], dayAgo(2 * days - 1, today), from, ...args.slice(3)];
  const first = db.get("SELECT MIN(day) AS d FROM usage_context WHERE workspace_id = ? AND kind = 'session'", ws).d;
  if (!first || first > pa[1]) return null;
  const all = db.get(
    `SELECT SUM(x.sessions) AS sessions, SUM(x.tokens) AS start, SUM(x.uses) AS requests FROM usage_context x WHERE ${pw} AND x.kind = 'session'`,
    ...pa,
  );
  if (!all?.sessions) return null;
  const reads = db.all(
    `SELECT m.model AS model, SUM(m.cache_read) AS n FROM usage_models m WHERE ${pw.replaceAll('x.', 'm.')} GROUP BY m.model`,
    ...pa,
  );
  const readTokens = reads.reduce((a, r) => a + r.n, 0);
  const readUsd = readTokens ? reads.reduce((a, r) => a + estimate(r.model, { cacheRead: r.n }), 0) / readTokens : 0;
  const parts = db.get(
    `SELECT SUM(x.reads) AS reads FROM usage_context x WHERE ${pw} AND ${LOADS} AND x.kind = 'part'`,
    ...pa,
  );
  const byDay = db
    .all(
      `SELECT x.day AS day, SUM(x.sessions) AS sessions, SUM(x.tokens) AS start FROM usage_context x
      WHERE ${pw} AND x.kind = 'session' GROUP BY x.day HAVING SUM(x.sessions) > 0 ORDER BY x.day`,
      ...pa,
    )
    .map((d) => ({ day: d.day, sessions: d.sessions, start: d.sessions ? d.start / d.sessions : 0 }));
  return {
    sessions: all.sessions,
    startAvg: all.start / all.sessions,
    requestsAvg: (all.requests ?? 0) / all.sessions,
    carried: (parts?.reads ?? 0) * readUsd,
    byDay,
  };
}
