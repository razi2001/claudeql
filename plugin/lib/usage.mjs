// Usage per day, read from the transcripts Claude Code keeps on this machine.
// Only counts, names and ids come out: tokens by model, sessions, minutes, tool calls, skills and MCP servers. Never a
// prompt, a path or a command. Two kinds of names come from other files of Claude: those of claude.ai connectors
// (connectorNames) and of scheduled tasks (scheduledTasks).
// Nothing here reaches the network: scripts/usage.mjs sends what collectUsage returns.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  addTokens,
  pricedParts,
  plainModel,
  EDIT_TOOLS,
  COMMAND_TOOLS,
  mcpServer,
  typedSkills,
  calledSkill,
  modelOf,
  stopCounter,
  refusedResult,
  ownTool,
  SCHEDULED,
  CONTINUED,
  neutralTool,
  takesOver,
  holdKind,
  light,
  personPrompt,
  ownSkill,
  textOf,
  IDLE_MS,
  TICK,
} from './core.mjs';
import {
  newContext,
  contextLine,
  addContext,
  firstRequest,
  readOf,
  startOf,
  serverCalled,
  skillUsed,
  listedName,
  serverOfTool,
} from './context.mjs';
import { sideFolder } from './project.mjs';

export { tokenGuess, contextScale } from './context.mjs';

const CHUNK = 4 * 1024 * 1024;

export const transcriptsRoot = () =>
  process.env.CLAUDEQL_TRANSCRIPTS ??
  path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects');

/** Where the Claude desktop app keeps its Code sessions, per platform. A session file lists its connectors, by id and name. */
function appSessionDirs() {
  if (process.env.CLAUDEQL_APP_SESSIONS) return [process.env.CLAUDEQL_APP_SESSIONS];
  const home = os.homedir();
  const out = [
    path.join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions'),
    path.join(home, '.config', 'Claude', 'claude-code-sessions'),
  ];
  if (process.env.APPDATA) out.push(path.join(process.env.APPDATA, 'Claude', 'claude-code-sessions'));
  const local = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Claude-Data');
  try {
    for (const d of fs.readdirSync(local)) out.push(path.join(local, d, 'claude-code-sessions'));
  } catch {}
  return out;
}

/**
 * The names of this person's claude.ai connectors, as { 'connector-<start of the id>': name }.
 * A transcript only has the id; the desktop app's session files have both. Best effort: no file, no names.
 * wanted: the keys to look for. Reading stops once each has a name, newest sessions first.
 */
export function connectorNames(wanted, limit = 300) {
  const files = [];
  const walk = (dir, depth) => {
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3) walk(full, depth + 1);
      } else if (/^local_.*\.json$/.test(e.name)) {
        try {
          files.push([fs.statSync(full).mtimeMs, full]);
        } catch {}
      }
    }
  };
  for (const d of appSessionDirs()) walk(d, 0);
  const names = {};
  for (const [, file] of files.sort((a, b) => b[0] - a[0]).slice(0, limit)) {
    if (![...wanted].some((k) => !names[k])) break;
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8')).remoteMcpServersConfig;
      for (const c of Array.isArray(list) ? list : []) {
        const key = typeof c?.uuid === 'string' && `connector-${c.uuid.slice(0, 8).toLowerCase()}`;
        if (key && wanted.has(key) && typeof c.name === 'string' && c.name.trim() && !names[key])
          names[key] = c.name.trim().slice(0, 40);
      }
    } catch {}
  }
  return names;
}

/** The local calendar day of a time, as YYYY-MM-DD. */
export function dayOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Local midnight, `back` days before the day of `ms`. */
export function dayStart(ms, back = 0) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

/**
 * The transcript files of every session that changed since `sinceMs`. A session is its own file plus the files of its
 * sub-agents, in a folder named after it: when one of them changed, all are read, so a run is always counted whole.
 */
export function listTranscripts(root, sinceMs) {
  const groups = new Map(); // project folder + session -> { files, fresh }
  const walk = (dir, depth, session) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      // Depth 1 is a project folder: what is in it belongs to the session it is named after.
      const key = depth === 1 ? path.join(dir, e.name.replace(/\.jsonl$/, '')) : session;
      if (e.isDirectory()) {
        if (depth < 6) walk(p, depth + 1, key); // a workflow's agents sit four folders down
        continue;
      }
      if (!e.name.endsWith('.jsonl')) continue;
      let g = groups.get(key ?? p);
      if (!g) groups.set(key ?? p, (g = { files: [], fresh: false }));
      g.files.push(p);
      try {
        if (fs.statSync(p).mtimeMs >= sinceMs) g.fresh = true;
      } catch {}
    }
  };
  walk(root, 0, null);
  return [...groups.values()].filter((g) => g.fresh).flatMap((g) => g.files);
}

/**
 * The scheduled tasks of the desktop app on this machine: a folder each in ~/.claude/scheduled-tasks, named in its SKILL.md.
 * Names only. null when the folder is missing, so nothing is sent and nothing is removed.
 */
export function scheduledTasks(
  dir = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'scheduled-tasks'),
) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    let name = e.name;
    try {
      const head = fs.readFileSync(path.join(dir, e.name, 'SKILL.md'), 'utf8').slice(0, 2000);
      name = head.match(/^---[\s\S]*?^name:\s*(.+?)\s*$/m)?.[1]?.replace(/^["']|["']$/g, '') || name;
    } catch {
      continue;
    }
    out.push({ name: name.slice(0, 80) });
  }
  return out.slice(0, 200);
}

/** Calls fn with each line of a file. A line fn cannot read costs itself only, not the file. */
function eachLine(file, fn) {
  const one = (l) => {
    try {
      fn(l);
    } catch {}
  };
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(CHUNK, Math.max(size, 1)));
    let pos = 0;
    let rest = '';
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - pos), pos);
      if (!n) break;
      pos += n;
      const lines = (rest + buf.subarray(0, n).toString('utf8')).split('\n');
      rest = lines.pop();
      for (const l of lines) one(l);
    }
    if (rest) one(rest);
  } finally {
    fs.closeSync(fd);
  }
}

/** Where the transcripts of a session's sub-agents are: a folder beside the session's own file. */
const SUB = `${path.sep}subagents${path.sep}`;
/** A skill whose call takes longer than this to return ran apart, in a fork: it ends when it returns. */
const FORK_MS = 5000;
const tokensOf = (t) => t.in + t.out + t.cr + t.cw;
/**
 * The tokens by model as they are sent. What cost more (see pricedParts) stays in its model's numbers and is said apart in parts,
 * as { 'over-100k': { in, out, cr, cw, w1 } }: a server from before the parts reads the model as it did.
 */
function asSent(models) {
  const out = {};
  for (const [name, t] of Object.entries(models)) {
    const model = plainModel(name);
    addTokens(out, model, t);
    if (model !== name) addTokens((out[model].parts ??= {}), name.slice(model.length + 1), t);
  }
  return out;
}
/** Adds one to a count of each of these, where there is one. */
const count = (key, ...into) => {
  for (const x of into) if (x) x[key]++;
};
const bump = (o, k, n = 1) => {
  o[k] = (o[k] ?? 0) + n;
};

// ---------- sessions, and the runs they are made of ----------

/** What is known of a session while its lines are read. */
const newSession = (id) => ({
  id,
  project: null,
  outSince: Infinity, // from this moment on the person left its folder out
  routine: null,
  runs: [],
  cur: null, // the run that goes on now
  step: null, // the skill called inside that run, while it lasts
  sticky: false, // that skill is a phase of the run: it outlives the person's next prompt
  pending: null, // the call of a skill that may run apart, until it returns: { id, at, before }
  timeline: [], // from each moment on, the run and the step
  turn: null, // the counts since the person's last prompt
  skillsThisTurn: 0,
  callsThisTurn: 0,
  ticks: new Map(), // the moments with a line, for the active time: tick -> the row and the hour, or null
  parts: new Map(), // the time and the tokens of the session in each row
  inScope: false, // it has a line in the days being counted
  first: null, // the row of its first line; '-' when that day is not one being counted
  copy: false, // it goes on from another session, whose lines its file repeats
  began: Infinity, // its first line
  startAt: Infinity, // its first answer
  ctx: newContext(),
  tools: new Set(), // the tool calls counted
  own: new Set(), // the calls of ClaudeQL's own tools
  stops: new Map(), // agent -> its stopCounter
});

/** Starts a run in session s. skill: the one that took over, or null. */
function newRun(s, skill, at, project) {
  const run = {
    n: s.runs.length,
    skill,
    project,
    start: at,
    end: at,
    ms: 0,
    turns: 0,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    interrupts: 0,
    compactions: 0,
    models: {},
    sub_tokens: 0,
    steps: {},
    mcps: {},
    agents: new Set(),
    asked: [], // the requests of its own thread: { at, read, again (the start was written into the cache once more) }
  };
  s.runs.push(run);
  s.cur = run;
  return run;
}
const mark = (s, at) => s.timeline.push({ at, run: s.cur, step: s.step });

/** The run and the step a moment of the session belongs to: a sub-agent's line is counted where its parent was. */
function where(s, at, project) {
  let lo = 0;
  let hi = s.timeline.length - 1;
  let hit = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.timeline[mid].at <= at) {
      hit = s.timeline[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return hit ?? { run: s.runs[0] ?? newRun(s, null, at, project), step: null };
}

/**
 * A skill was called on the session's own thread. One that opens the turn may start a run or a phase of the run;
 * any other is a step, counted until the next skill, the person's next prompt, or its own return when it ran in a fork.
 */
function skillCalled(s, name, at, project, typed, callId = null) {
  const opens = typed ? s.skillsThisTurn === 0 : takesOver(s.skillsThisTurn, s.callsThisTurn);
  s.skillsThisTurn++;
  const kind = opens ? holdKind(s.cur.skill, name, typed) : 'step';
  const before = { step: s.step, sticky: s.sticky };
  if (kind === 'run') {
    const from = s.cur;
    s.step = null;
    s.sticky = false;
    moveTurn(s, from, newRun(s, name, s.turn?.start ?? at, project));
  } else if (kind === 'same') {
    s.step = null;
    s.sticky = false;
  } else {
    s.step = name;
    s.sticky = kind === 'phase';
    bump(s.cur.steps, name);
  }
  s.pending = callId && kind === 'step' ? { id: callId, at, before } : null;
  mark(s, at);
}
/** The turn a skill opens is part of its run: the prompt that asked for it, and the message that called it. */
function moveTurn(s, from, to) {
  const t = s.turn;
  if (!t) return;
  for (const k of ['turns', 'tool_calls', 'edits', 'commands', 'errors', 'interrupts']) {
    from[k] -= t[k];
    to[k] += t[k];
  }
  for (const [model, m] of Object.entries(t.models)) {
    const left = from.models[model];
    for (const k of Object.keys(m)) left[k] -= m[k];
    addTokens(to.models, model, m);
    if (!tokensOf(left)) delete from.models[model];
  }
  to.asked = from.asked.filter((x) => x.at >= t.start);
  from.asked = from.asked.filter((x) => x.at < t.start);
  if (from.end > t.start) from.end = Math.max(from.start, t.start);
  s.turn = null;
}
/** The time and the tokens of session s in one row. */
function partOf(s, key) {
  let p = s.parts.get(key);
  if (!p) s.parts.set(key, (p = { key, ms: 0, models: {} }));
  return p;
}

// ---------- reading the lines ----------

/**
 * A session's own file first: where its sub-agents count depends on what it was doing at the time.
 * Then the oldest first: a fork's file starts with copies of the lines of the session it came from, and that one is
 * read before it, whatever their ids. So each copied line counts with the session that wrote it.
 */
function inReadingOrder(files) {
  const age = new Map(
    files.map((f) => {
      try {
        const s = fs.statSync(f);
        return [f, s.birthtimeMs || s.mtimeMs];
      } catch {
        return [f, 0];
      }
    }),
  );
  return [...files].sort((a, b) => Number(a.includes(SUB)) - Number(b.includes(SUB)) || age.get(a) - age.get(b));
}

/** The session of this id, in what was read so far (all: see collectUsage). */
function sessionOf(all, id) {
  let s = all.sessions.get(id);
  if (!s) all.sessions.set(id, (s = newSession(id)));
  return s;
}
/** The row of a day and a project. */
function rowOf(all, key, day, project) {
  let row = all.rows.get(key);
  if (!row) {
    row = {
      day,
      project,
      sessions: new Set(),
      ms: 0,
      tool_calls: 0,
      edits: 0,
      commands: 0,
      errors: 0,
      models: {},
      skills: {},
      mcps: {},
      hours: {},
    };
    all.rows.set(key, row);
  }
  return row;
}

const CONTEXT_LINE = ['"type":"attachment"', '"type":"api-request-shape"'];
const MESSAGE_LINE = ['"type":"user"', '"type":"assistant"'];
const holds = (line, marks) => marks.some((m) => line.includes(m));

/** Reads one transcript. */
function readFile(all, file) {
  // A line that names no session is of the one the file is named after: never the file's path.
  const sid = path.basename(file, '.jsonl');
  // A sub-agent has a context of its own: what fills a session's is read from the session's file.
  const main = !file.includes(SUB);
  let born = 0;
  try {
    born = fs.statSync(file).birthtimeMs || 0;
  } catch {}
  eachLine(file, (line) => {
    const context = main && holds(line, CONTEXT_LINE);
    const message = holds(line, MESSAGE_LINE);
    if (!context && !message) return;
    const o = JSON.parse(line);
    // The line's own type decides: a tool call can hold "type":"user" in what it was given.
    if (context && (o.type === 'attachment' || o.type === 'api-request-shape'))
      contextLine(sessionOf(all, o.sessionId ?? sid).ctx, o);
    else if (message && (o.type === 'user' || o.type === 'assistant')) readMessage(all, o, sid, born);
  });
}

/** Counts one line of a person or an agent. sid: the session the file is named after; born: when the file was made. */
function readMessage(all, o, sid, born) {
  const at = Date.parse(o.timestamp);
  if (!at) return;
  const s = sessionOf(all, o.sessionId ?? sid);
  const side = Boolean(o.isSidechain || o.agentId); // a sub-agent's line
  if (!side) firstRequest(s.ctx, o, modelOf(o.message?.model) && o.message.usage);
  if (o.uuid) {
    const of = all.lines.get(o.uuid);
    if (of) {
      if (!side && of !== s.id) s.copy = true;
      return;
    }
    all.lines.set(o.uuid, s.id);
  }
  const scope = at >= all.sinceMs;
  if (!side && at < s.began) s.began = at;
  // A forked session's file starts with copies of the earlier session's lines, which keep their times. A line written well
  // before the file was made is such a copy. From before the days being counted, it was sent with the session it came from:
  // here it only says when this session began, for its context.
  if (born && at < born - 60000 && !scope) {
    if (!side) s.first ??= '-';
    return;
  }
  const project = projectOf(all, s, o.cwd);
  if (at >= s.outSince) return;
  if (!side && !s.cur) {
    newRun(s, null, at, project);
    mark(s, at);
  }
  const { run, step } = side ? where(s, at, project) : { run: s.cur, step: s.step };
  if (at < run.start) run.start = at;
  if (at > run.end) run.end = at;
  if (side && o.agentId) run.agents.add(o.agentId);

  const day = dayOf(at);
  const key = `${day}|${project}`;
  const hour = String(new Date(at).getHours()).padStart(2, '0');
  // A session's context counts once, on the day and project it started in, when that day is one being counted.
  if (!side && !s.first) s.first = scope ? key : '-';

  // The row and its hour, or null for a line before the days being counted: it is only part of its run.
  const row = scope ? rowOf(all, key, day, project) : null;
  const inHour = row ? (row.hours[hour] ??= { models: {}, ms: 0, tool_calls: 0, errors: 0 }) : null;
  if (row) {
    s.inScope = true;
    row.sessions.add(s.id);
  }
  s.ctx.row = row ? key : null;
  const tick = Math.floor(at / TICK);
  if (!s.ticks.has(tick)) s.ticks.set(tick, scope ? { key, hour } : null);

  const agent = side ? (o.agentId ?? 'side') : '';
  let stops = s.stops.get(agent);
  if (!stops) s.stops.set(agent, (stops = stopCounter()));
  const spot = { s, at, side, project, key, run, step, row, hour: inHour, stops };
  if (o.type === 'user') userLine(spot, o);
  else agentLine(all, spot, o.message);
}
/**
 * The project is that of the session's first folder: an agent that goes into a subfolder, or into another one, still
 * works for it. The app's side notes run in a folder of their own, which is no project.
 */
function projectOf(all, s, cwd) {
  if (!s.project && typeof cwd === 'string' && cwd && !sideFolder(cwd)) {
    if (!all.projects.has(cwd)) all.projects.set(cwd, all.projectOf(cwd) || 'unknown');
    s.project = all.projects.get(cwd);
    s.outSince = all.outSince(cwd);
  }
  return s.project ?? 'unknown';
}

/** What the person wrote, or what the agent's tool calls gave back. spot: where the line counts, from readMessage. */
function userLine(spot, o) {
  const { s, at, side, project, row, hour, stops } = spot;
  const content = o.message?.content;
  const text = textOf(content);
  if (!side) {
    if (o.isCompactSummary || text.trimStart().startsWith(CONTINUED)) spot.run.compactions++;
    if (personPrompt(o, content, text)) newTurn(spot);
    const scheduled = s.routine ? null : SCHEDULED.exec(text);
    if (scheduled) s.routine = scheduled[1].trim().slice(0, 80);
    for (const typed of typedSkills(text)) {
      const name = listedName(s.ctx.skills, typed.slice(0, 80));
      skillUsed(s.ctx, name);
      if (ownSkill(name)) continue; // asking ClaudeQL is not the team's work
      if (row) bump(row.skills, name);
      skillCalled(s, name, at, project, true);
    }
  }
  const turn = side ? null : s.turn;
  const results = Array.isArray(content) ? content.filter((c) => c?.type === 'tool_result') : [];
  if (stops.line(text, results)) count('interrupts', spot.run, turn);
  for (const c of results) {
    if (!side) skillReturned(s, c, at);
    if (c.is_error && !refusedResult(c) && !s.own.has(c.tool_use_id)) count('errors', spot.run, turn, row, hour);
  }
}
/** A new prompt of the person. It ends the step of the turn before. The run goes on, unless a light skill held it. */
function newTurn(spot) {
  const { s, at, project, stops } = spot;
  stops.goesOn();
  if (light(s.cur.skill)) {
    s.step = null;
    s.sticky = false;
    spot.run = newRun(s, null, at, project);
    mark(s, at);
  }
  spot.run.turns++;
  s.turn = { start: at, turns: 1, tool_calls: 0, edits: 0, commands: 0, errors: 0, interrupts: 0, models: {} };
  s.skillsThisTurn = 0;
  s.callsThisTurn = 0;
  if (s.step && !s.sticky) {
    s.step = null;
    mark(s, at);
  }
}
/** A result of the skill that may run apart. When it took long, it did: the step before it goes on. */
function skillReturned(s, result, at) {
  if (!s.pending || result.tool_use_id !== s.pending.id) return;
  if (at - s.pending.at > FORK_MS) {
    s.step = s.pending.before.step;
    s.sticky = s.pending.before.sticky;
    mark(s, at);
  }
  s.pending = null;
}

/** An answer of the model: its tokens, then its tool calls. */
function agentLine(all, spot, message) {
  spot.stops.goesOn();
  const id = message?.id;
  const model = modelOf(message?.model);
  const of = id && all.messages.get(id);
  if (of && of !== spot.s.id && !spot.side) spot.s.copy = true;
  if (message?.usage && model && !of) {
    if (id) all.messages.set(id, spot.s.id);
    countTokens(spot, model, message.usage);
  }
  if (!Array.isArray(message?.content)) return;
  for (const c of message.content) if (c?.type === 'tool_use' && typeof c.name === 'string') toolCall(spot, c);
}
function countTokens({ s, at, side, key, run, step, row, hour }, model, usage) {
  if (at < s.startAt) s.startAt = at;
  if (!side) {
    // After the first request the start comes from the cache. When most of it is written again, the cache was gone, or something in it changed.
    const { start, asked } = s.ctx;
    const [read, wrote] = [usage.cache_read_input_tokens ?? 0, usage.cache_creation_input_tokens ?? 0];
    run.asked.push({ at, read: readOf(usage), again: asked.length > 0 && read < start / 2 && wrote >= start / 2 });
    asked.push(row ? key : null);
  }
  for (const [name, t] of pricedParts(model, usage)) {
    addTokens(run.models, name, t);
    if (side) run.sub_tokens += tokensOf(t);
    else if (s.turn) addTokens(s.turn.models, name, t);
    if (!row) continue;
    addTokens(row.models, name, t);
    addTokens(hour.models, name, t);
    addTokens(partOf(s, key).models, name, t);
    // What the model used in a skill's run, and in the turn of a skill called as a step.
    for (const skill of new Set([run.skill, step]))
      if (skill) addTokens(((row.skill_models ??= {})[skill] ??= {}), name, t);
  }
}

/** One tool call. Of what the tool was given, only the name of a skill is read. */
function toolCall({ s, at, side, project, run, row, hour }, c) {
  // A forked sub-agent starts with a copy of its parent's call, under a new line: a call counts once.
  if (c.id) {
    if (s.tools.has(c.id)) return;
    s.tools.add(c.id);
  }
  const called = c.name === 'Skill' ? calledSkill(c.input) : null;
  const skill = called && listedName(s.ctx.skills, called);
  const loaded = serverOfTool(c.name);
  if (loaded) serverCalled(s.ctx, loaded);
  if (skill) skillUsed(s.ctx, skill);
  // Answering ClaudeQL is not the team's work: its tokens are counted, the call and its errors are not.
  if (ownTool(c.name)) {
    s.own.add(c.id);
    return;
  }
  const ofTeam = skill && !ownSkill(skill);
  // Before the call is counted: a skill that opens a run has its own call in it.
  if (ofTeam && !side) skillCalled(s, skill, at, project, false, c.id);
  const into = side ? run : s.cur;
  const turn = side ? null : s.turn;
  count('tool_calls', into, turn, row, hour);
  if (c.name.startsWith('mcp__')) mcpCall(into, row, c.name);
  else if (EDIT_TOOLS.has(c.name)) count('edits', into, turn, row);
  else if (COMMAND_TOOLS.has(c.name)) count('commands', into, turn, row);
  else if (ofTeam) {
    if (row) bump(row.skills, skill);
    if (side) bump(into.steps, skill);
  }
  if (!side && !neutralTool(c.name)) s.callsThisTurn++;
}
function mcpCall(run, row, tool) {
  const server = mcpServer(tool);
  if (!server) return;
  bump(run.mcps, server.slice(0, 80));
  if (!row) return;
  bump(row.mcps, server.slice(0, 80));
  // A connector has no name: a few of its tools help the team recognise it.
  if (!server.startsWith('connector-')) return;
  const seen = ((row.mcp_tools ??= {})[server] ??= []);
  const name = tool.split('__').slice(2).join('__').slice(0, 60);
  if (name && seen.length < 4 && !seen.includes(name)) seen.push(name);
}

// ---------- once every line is read ----------

/** Active time: the time between two lines of a session, its sub-agents included, when they are close enough. */
function addActiveTime(all) {
  for (const s of all.sessions.values()) {
    const ticks = [...s.ticks.keys()].sort((a, b) => a - b);
    for (let i = 1; i < ticks.length; i++) {
      const gap = ticks[i] - ticks[i - 1];
      if (gap > IDLE_MS / TICK) continue;
      const ms = gap * TICK;
      const { run, step } = where(s, ticks[i] * TICK + TICK - 1, null);
      run.ms += ms;
      const at = s.ticks.get(ticks[i]);
      if (!at) continue;
      const row = all.rows.get(at.key);
      row.ms += ms;
      row.hours[at.hour].ms += ms;
      partOf(s, at.key).ms += ms;
      for (const skill of new Set([run.skill, step])) if (skill) bump((row.skill_ms ??= {}), skill, ms);
    }
  }
}

/**
 * What each routine used: the sessions it started, whole. A run counts once, on the day its first line is in. When that
 * day is before the days being counted, it was counted by an earlier send: its later days add minutes and tokens, no run.
 */
function addRoutines(all) {
  for (const s of all.sessions.values()) {
    const name = all.routine ?? s.routine;
    if (!name) continue;
    const startDay = Number.isFinite(s.startAt) ? `${dayOf(s.startAt)}|` : null;
    let first = true;
    for (const p of [...s.parts.values()].sort((a, b) => a.key.localeCompare(b.key))) {
      const x = ((all.rows.get(p.key).routines ??= {})[name] ??= { runs: 0, ms: 0, models: {} });
      if (first && startDay && p.key.startsWith(startDay)) {
        first = false;
        x.runs += 1;
      }
      x.ms += p.ms;
      for (const [model, m] of Object.entries(p.models)) addTokens(x.models, model, m);
    }
  }
}

/**
 * What filled each session's context: its start on the row of the day it began, its requests on their own days. Each session has its own
 * scale: a day's rows depend on that day's lines only, not on what else one send happened to read.
 */
function addContexts(all) {
  const context = (key) =>
    (all.rows.get(key).context ??= {
      ...{ sessions: 0, requests: 0, start: 0, prompt: 0, scale: null },
      ...{ parts: {}, servers: {}, skills: {}, memory: {} },
    });
  for (const s of all.sessions.values()) {
    // An older plugin counted all of a session on its first day. One from before the days it left stays as that day has it.
    if (s.began < all.contextFrom) continue;
    // A skill can be called before the list that has its full name.
    const uses = new Map();
    for (const [name, by] of s.ctx.uses) {
      const listed = listedName(s.ctx.skills, name);
      const had = uses.get(listed) ?? uses.set(listed, new Map()).get(listed);
      for (const [row, n] of by) had.set(row, (had.get(row) ?? 0) + n);
    }
    s.ctx.uses = uses;
    addContext(s.ctx, s.copy || s.first === '-' ? null : s.first, context);
  }
}

const minutes = (ms) => Math.round(ms / 60000);
/** { name: value } with fn applied to each value. */
const mapValues = (o, fn) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(v)]));

/** The runs as they are sent, the oldest first. */
function runsToSend(all) {
  const out = [];
  for (const s of all.sessions.values()) {
    if (!s.inScope) continue;
    for (const run of s.runs) {
      const tokens = Object.values(run.models).reduce((n, m) => n + tokensOf(m), 0);
      if (!tokens && !run.tool_calls) continue; // nothing before the first skill: the prompt that asked for it is in its run
      out.push({
        id: `${s.id}:${run.n}`,
        session: s.id,
        project: run.project ?? 'unknown',
        skill: run.skill,
        routine: all.routine ?? s.routine ?? null,
        start: new Date(run.start).toISOString(),
        end: new Date(run.end).toISOString(),
        day: dayOf(run.start),
        minutes: minutes(run.ms),
        turns: run.turns,
        tool_calls: run.tool_calls,
        edits: run.edits,
        commands: run.commands,
        errors: run.errors,
        interrupts: run.interrupts,
        subagents: run.agents.size,
        compactions: run.compactions,
        // How it used its context: the start of its session, then its own requests.
        start_tokens: startOf(s.ctx),
        requests: run.asked.length,
        top_tokens: run.asked.reduce((most, x) => Math.max(most, x.read), 0),
        rewrites: run.asked.filter((x) => x.again).length,
        models: asSent(run.models),
        sub_tokens: run.sub_tokens,
        steps: run.steps,
        mcps: run.mcps,
      });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** The rows as they are sent, by day and project. */
function rowsToSend(all) {
  return [...all.rows.values()]
    .map(({ sessions, ms, skill_ms, hours, ...row }) => {
      if (row.routines)
        row.routines = mapValues(row.routines, (x) => ({
          runs: x.runs,
          models: asSent(x.models),
          minutes: minutes(x.ms),
        }));
      return {
        ...row,
        models: asSent(row.models),
        sessions: sessions.size,
        minutes: minutes(ms),
        ...(row.skill_models ? { skill_models: mapValues(row.skill_models, asSent) } : {}),
        ...(skill_ms ? { skill_seconds: mapValues(skill_ms, (x) => Math.round(x / 1000)) } : {}),
        hours: Object.fromEntries(
          Object.entries(hours)
            .sort()
            .map(([k, h]) => [
              k,
              { models: asSent(h.models), minutes: minutes(h.ms), tool_calls: h.tool_calls, errors: h.errors },
            ]),
        ),
      };
    })
    .sort((a, b) => a.day.localeCompare(b.day) || a.project.localeCompare(b.project));
}

/**
 * Reads the transcripts and returns { rows, runs }: everything scripts/usage.mjs sends of them.
 *
 * rows: one per day and project since `sinceMs`:
 * { day, project, sessions, minutes, tool_calls, edits, commands, errors,
 *   models: { name: { in, out, cr, cw, w1 } } (w1: the part of cw written for an hour; parts: see asSent),
 *   skills: { name: uses }, skill_models: { skill: { model: { in, out, cr, cw } } }, skill_seconds: { skill: seconds it ran },
 *   mcps: { name: uses }, mcp_tools: { connector: [a few tool names] },
 *   routines: { name: { runs, minutes, models } }, hours: { 'HH': { models, minutes, tool_calls, errors } },
 *   context: see addContext }
 *
 * runs: one per stretch of a session, for every session that has a line since `sinceMs`, each counted whole:
 * { id: 'session:n', session, project, skill, routine, start, end, day, minutes, turns, tool_calls, edits, commands, errors, interrupts,
 *   subagents, compactions, start_tokens, requests, top_tokens, rewrites, models, sub_tokens, steps: { skill: uses }, mcps: { name: uses } }
 * A run starts when a skill takes over the session (see takesOver) and ends when another does, or with the session.
 * What came before the first skill, or a session with none, is a run with no skill.
 *
 * What a skill used: everything in its run, its sub-agents included. A skill called as a step also counts its own turn.
 * projectOf turns a working folder into the project's name.
 * routine: the name of the routine every session here belongs to, for a cloud run that has no marker of its own.
 * outSince(folder): from when on the work of a session that began there is left out, see exclude.mjs.
 * onFile is called with each file before it is read. contextFrom: sessions that began before this moment count in no context, see addContexts.
 */
export function collectUsage(
  files,
  sinceMs,
  projectOf = (cwd) => (cwd ? path.win32.basename(cwd) : null),
  { routine = null, onFile = null, contextFrom = -Infinity, outSince = () => Infinity } = {},
) {
  const all = {
    sinceMs,
    projectOf,
    routine,
    contextFrom,
    outSince,
    rows: new Map(), // 'day|project' -> row
    sessions: new Map(), // id -> session
    projects: new Map(), // working folder -> project
    messages: new Map(), // a resumed session repeats earlier messages: each message id counts once, for the session that is its value
    lines: new Map(), // a forked session copies earlier lines whole: each line counts once, for the session that is its value
  };
  for (const file of inReadingOrder(files)) {
    onFile?.(file);
    readFile(all, file);
  }
  addActiveTime(all);
  addRoutines(all);
  addContexts(all);
  return { rows: rowsToSend(all), runs: runsToSend(all) };
}

/** The rows of collectUsage alone. */
export const dailyUsage = (...args) => collectUsage(...args).rows;
