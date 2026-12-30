#!/usr/bin/env node
// The plugin's one hook: counts what the agent did, and asks it your team's questions. Claude Code runs it when a session
// starts, when the agent stops and when the session ends (hooks/hooks.json).
//
//   reads   what Claude Code gives it on stdin, the transcript of this session and those of its sub-agents, and the name
//           of the repository from git (lib/project.mjs)
//   sends   to CLAUDEQL_URL only: the counts, names and ids of a task (taskBody below), the agent's answers, and what
//           asking cost. The files and commands of a task are matched with the team's rules here, and stay here
//   keeps   in ~/.claudeql: the counts of each session, what waits for the server, the questions of a held stop
//   prints  mostly nothing. At a start, a notice for the person; at a stop, the questions for the agent
//
// docs/data-and-privacy.md lists every field that is sent and every file that is kept.
//
// The agent is asked only after a turn that changed things: the stop is held once, with a ticket, and it answers through the
// ClaudeQL tool (mcp.mjs), so the chat shows the questions and a folded tool call. It is never asked twice in a row.
// Claude Code gives a hook ten seconds, and every call here gets what is left of them. A failure lets Claude stop as usual.
// It does not wait for the hook at the end of a session ("async" in hooks.json): there it gives all hooks together 1.5
// seconds, too little for a busy computer, and says so to the person who just closed it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  config,
  cloudCopyOnMachine,
  call,
  targetOf,
  sendAnswers,
  replayAnswers,
  readJsonFile,
  writeJsonFile,
  STATE_DIR,
  HOME,
  backingOff,
  noteFailure,
  mayNotice,
  setupProblem,
  awaySince,
  within,
} from '../lib/client.mjs';
import {
  readTranscript,
  addTokens,
  plainModel,
  lastStop,
  lastPrompt,
  firstFolder,
  activeMs,
  matchRules,
  stopReason,
  parseAnswers,
  holdKind,
  light,
  oneLine,
} from '../lib/core.mjs';
import { openTicket, readTicket, closeTicket, cleanTickets } from '../lib/tickets.mjs';
import { keepTask, dropTask, replayTasks } from '../lib/outbox.mjs';
import { sendsNow } from '../lib/due.mjs';
import { projectNames } from '../lib/project.mjs';
import { excludedSince } from '../lib/exclude.mjs';
import { proxyEnv, useProxy } from '../lib/proxy.mjs';
import { patient } from '../lib/patience.mjs';
import { routineByPrompt, readCloudSetup } from '../lib/routines.mjs';

useProxy();

// hooks.json gives the hook 10 seconds. Everything is done, and its answer written, this long after it started.
const DEADLINE = Date.now() + patient(8500);
const left = () => (DEADLINE - Date.now()) / patient(1);
/** The cloud routine this runs in, as its environment names it. A scheduled task of the desktop app says so in its prompt. */
const ROUTINE = process.env.CLAUDEQL_ROUTINE?.trim().slice(0, 80) || null;
/** A cloud run's machine is gone when the run ends: its usage is sent before the hook returns. */
const CLOUD = Boolean(process.env.CLAUDEQL_ROUTINE) || process.env.CLAUDE_CODE_REMOTE === 'true';
/** A run of claude -p or of the Agent SDK: a script reads its last reply, so its stop is never held. Cloud routines are. */
const HEADLESS = /^sdk-/.test(process.env.CLAUDE_CODE_ENTRYPOINT ?? '') && !CLOUD;
/** This plugin's name: claudeql, or claudeql-cloud for the cloud copy. Its skills are named after it. */
const MANIFEST = readJsonFile(fileURLToPath(new URL('../.claude-plugin/plugin.json', import.meta.url)), {}) ?? {};
const PLUGIN = MANIFEST.name ?? 'claudeql';
const VERSION = MANIFEST.version ?? '0.0.0';

async function readStdin() {
  let s = '';
  for await (const c of process.stdin) s += c;
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
}

// ---------- the rules of the team's campaigns ----------

const RULES = path.join(HOME, 'rules.json');
const RULES_MS = 10 * 60000;
/**
 * The file and command rules of a project, kept for ten minutes per server and project: a stop does not wait for them
 * each time. v: the server's version of this person's rules. Each reply about a task names the one of now: see freshRules.
 */
async function rulesOf(cfg, to, project) {
  const key = `${to}|${project ?? ''}`;
  const hit = (readJsonFile(RULES, {}) ?? {})[key];
  if (hit && within(hit.at, RULES_MS) && Array.isArray(hit.rules)) return hit.rules;
  if (left() < 4300) return hit?.rules ?? [];
  try {
    const ms = Math.min(2500, left() - 4000);
    const reply = (await call(cfg, 'POST', '/api/v1/rules', { project: project ?? '' }, ms)) ?? {};
    const { rules = [], v = null } = reply;
    const fresh = Object.entries(readJsonFile(RULES, {}) ?? {}).filter(([, x]) => within(x?.at, RULES_MS));
    writeRules({ ...Object.fromEntries(fresh), [key]: { at: Date.now(), rules, ...(v ? { v } : {}) } });
    return rules;
  } catch (e) {
    noteFailure(to, e);
    return hit?.rules ?? [];
  }
}
/** Drops the kept rules when the server has others: a campaign turned on or off acts at the next task. */
function freshRules(to, v) {
  if (!v) return;
  const cache = readJsonFile(RULES, {}) ?? {};
  const good = Object.entries(cache).filter(([key, x]) => !key.startsWith(`${to}|`) || x?.v === v);
  if (good.length < Object.keys(cache).length) writeRules(Object.fromEntries(good));
}
/**
 * A new session asks for the rules at its first task: somebody who just turned a campaign on tries it in one. The kept
 * ones stay, as too old, for a server that is away.
 */
function askRulesAnew(to) {
  const cache = readJsonFile(RULES, null);
  if (!cache) return;
  const aged = Object.entries(cache).map(([key, x]) => [key, key.startsWith(`${to}|`) ? { ...x, at: 0 } : x]);
  writeRules(Object.fromEntries(aged));
}
function writeRules(rules) {
  try {
    writeJsonFile(RULES, rules);
  } catch {}
}

// ---------- sending a task ----------

/**
 * The tokens by model, so the server can price the task. A model that only did what costs more (pricedParts) is named by its
 * own name too: a server from before those names still knows that the task used it.
 */
const modelList = (models) =>
  Object.entries({ ...Object.fromEntries(Object.keys(models).map((name) => [plainModel(name), {}])), ...models })
    .slice(0, 12)
    .map(([name, m]) => [name, ...['in', 'out', 'cr', 'cw', 'w1'].map((k) => m[k] ?? 0)].join(':'))
    .join(';');

/**
 * All that is sent of a task: counts, names and ids. done: what the agent did since its last stop. session: its totals so
 * far (s_…). matched: the ids of the rules its files and commands match. asked: the ids of the questions asked before.
 */
function taskBody({ taskId, project, done, session, asked }, matched) {
  return {
    project: project ?? '',
    edits: done.edits,
    commands: done.commands,
    // A turn inside a skill's run counts for that skill, whether or not the turn called it.
    skills: [...new Set([...done.skills, ...(session.job ? [session.job] : [])])].join(','),
    mcps: done.mcps.join(','),
    errors: done.errors,
    retries: done.retries,
    interrupts: done.interrupts,
    tokens: done.tokens,
    minutes: done.minutes,
    matched: matched.join(','),
    s_edits: session.edits,
    s_commands: session.commands,
    s_skills: session.skills.join(','),
    s_mcps: (session.mcps ?? []).join(','),
    s_errors: session.errors,
    s_retries: session.retries,
    s_interrupts: session.interrupts,
    s_tokens: session.tokens,
    s_minutes: sessionMinutes(session),
    s_matched: session.matched.join(','),
    s_tool_calls: session.toolCalls ?? 0,
    asked: asked.join(','),
    routine: session.routine ?? '',
    run: session.run ?? '',
    job: session.job ?? '',
    prompts: done.prompts ?? 0,
    sub_tokens: done.subTokens ?? 0,
    task: taskId,
    tool_calls: done.toolCalls,
    models: modelList(done.models),
  };
}

/**
 * Records a task on the server, which picks its questions from the work done. ask: false for a turn there is nothing to ask
 * about; it is still recorded. The record is written to ~/.claudeql/tasks first and taken away once the server has it.
 * Offline, slow or revoked: no questions, the agent stops as usual, and the record waits for the next hook.
 */
async function sendTask(cfg, task, ask) {
  const { taskId, project, done, session } = task;
  const to = targetOf(cfg);
  // A server that did not answer a moment ago is left alone: the record waits for a later hook.
  const away = backingOff(to);
  // Before the rules are asked for: a hook that is stopped while it waits for the server has lost nothing.
  let body = taskBody(task, []);
  let kept = keepTask(to, taskId, body);
  if (away) return null;
  if (done.files.length || done.commandLines.length) {
    const matched = matchRules(await rulesOf(cfg, to, project), done);
    if (matched.length) {
      session.matched = [...new Set([...session.matched, ...matched])].slice(-200);
      body = taskBody(task, matched);
      kept = keepTask(to, taskId, body) ?? kept;
    }
  }
  // The server did not answer for the rules: the agent does not wait for it a second time.
  if (backingOff(to)) return null;
  try {
    // In the body, never in the address: a proxy writes addresses in its log, and these are names of projects and skills.
    const record = ask ? body : { ...body, ask: 0 };
    const data = await call(cfg, 'POST', '/api/v1/questions', record, Math.min(3000, left() - 800));
    dropTask(kept);
    freshRules(to, data.rules_v);
    return data;
  } catch (e) {
    noteFailure(to, e);
    if ([400, 401, 403].includes(e.status)) dropTask(kept); // ClaudeQL refused it: sending it again will not help
    return null;
  }
}

// ---------- the session so far ----------

/** Adds one turn to the session's running totals. */
function addTurn(s, done) {
  for (const k of ['edits', 'commands', 'errors', 'interrupts', 'tokens']) s[k] += done[k];
  s.toolCalls = (s.toolCalls ?? 0) + done.toolCalls;
  if (s.activeMs != null) s.activeMs += done.activeMs ?? 0;
  s.retries = Math.max(s.retries, done.retries);
  s.skills = [...new Set([...s.skills, ...done.skills])];
  s.mcps = [...new Set([...(s.mcps ?? []), ...done.mcps])];
  s.routine ??= ROUTINE ?? done.routine ?? null;
  // job: the skill that holds the session. runs: which of its runs this is, as the usage reader counts them.
  for (const t of done.takeovers ?? []) {
    if (t.prompt) {
      if (light(s.job)) {
        s.job = null;
        s.runs = (s.runs ?? 0) + 1;
      }
    } else if (holdKind(s.job ?? null, t.skill, t.typed) === 'run') {
      s.job = t.skill;
      s.runs = (s.runs ?? 0) + 1;
    }
  }
  if (done.first) s.first ??= done.first;
  if (done.last) s.last = done.last;
}

/** Every transcript of the session's sub-agents: beside the session's own, and deeper for the agents of a workflow. */
function subagentFiles(dir, depth = 0, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (depth < 4) subagentFiles(p, depth + 1, out);
    } else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}
/**
 * Adds what the session's sub-agents did since the last read: their work is the task's, as if the agent had done it.
 * ticks: the moments of the active time, theirs are added. since: of a file seen for the first time when the session was
 * already going on, only what is after this time counts.
 */
function addSubagents(transcript, state, done, ticks, since) {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  state.subs ??= {}; // how far each file was read
  done.subTokens = 0;
  for (const file of subagentFiles(dir)) {
    const name = path.relative(dir, file).split(path.sep).join('/');
    const known = state.subs[name];
    try {
      if (known != null && fs.statSync(file).size === known) continue;
    } catch {
      continue;
    }
    const sub = readTranscript(file, known ?? 0, undefined, known == null && since ? { since } : {});
    state.subs[name] = sub.offset;
    done.tokens += sub.tokens;
    done.subTokens += sub.tokens;
    done.toolCalls += sub.toolCalls;
    done.errors += sub.errors;
    done.edits += sub.edits;
    done.commands += sub.commands;
    done.retries = Math.max(done.retries, sub.retries);
    done.skills = [...new Set([...done.skills, ...sub.skills])];
    done.mcps = [...new Set([...done.mcps, ...sub.mcps])];
    // Matched with the rules on this machine only, never sent.
    done.files = [...new Set([...done.files, ...sub.files])];
    done.commandLines = [...new Set([...done.commandLines, ...sub.commandLines])];
    for (const t of sub.ticks) ticks.add(t);
    for (const [model, m] of Object.entries(sub.models)) addTokens(done.models, model, m);
  }
  done.work = done.edits + done.commands + done.skills.length + done.mcps.length + done.interrupts;
}
/** Active minutes, as a task counts them. A session an older plugin began has none: the time from first line to last. */
const sessionMinutes = (s) =>
  s.activeMs != null ? Math.round(s.activeMs / 60000) : s.first && s.last ? Math.round((s.last - s.first) / 60000) : 0;
const newSession = () => ({
  edits: 0,
  commands: 0,
  errors: 0,
  interrupts: 0,
  tokens: 0,
  toolCalls: 0,
  activeMs: 0,
  retries: 0,
  skills: [],
  mcps: [],
  matched: [],
  first: null,
  last: null,
});

/**
 * One Stop of a session at a time: two copies of the plugin in one session (an old setup and the cloud copy) would
 * otherwise each write its state over the other's. Returns a function that lets it go, or null when another holds it.
 */
async function lockSession(file) {
  const lock = file.replace(/\.json$/, '.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const until = Date.now() + patient(2000);
  for (let refused = 0; ;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return () => {
        try {
          fs.rmSync(lock, { force: true });
        } catch {}
      };
    } catch (e) {
      // A folder that cannot be written, such as one made by sudo, is not waited for. On Windows EPERM can pass: a few tries.
      if (['EACCES', 'EPERM', 'EROFS'].includes(e.code) && (process.platform !== 'win32' || ++refused > 3)) return null;
    }
    // A lock left by a hook that was stopped is taken away: no hook lives longer than ten seconds.
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > patient(15000)) fs.rmSync(lock, { force: true });
    } catch {}
    if (Date.now() >= until) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
}

const stateFile = (sid) => path.join(STATE_DIR, `${String(sid).replace(/[^\w-]/g, '')}.json`);
/** A session's state, or null when there is none that can be read: a power cut can leave an empty or a cut file. */
const readState = (file) => {
  const s = readJsonFile(file, null);
  return Number.isFinite(s?.offset) ? s : null;
};
/** Whether the person left this folder out: a session that began there is not counted and not asked. */
const leftOut = (folder) => excludedSince()(folder) <= Date.now();
function projectAt(folder) {
  const names = projectNames();
  const project = names.projectOf(folder);
  names.save();
  return project;
}

/**
 * A session that starts now is counted from its first line. Without a state, its first stop would be taken for one of a
 * session from before the install, and a first turn that was interrupted would be lost.
 */
function startState(input) {
  if (!input.session_id || !['startup', 'clear'].includes(input.source) || leftOut(input.cwd)) return;
  const file = stateFile(input.session_id);
  if (!readState(file)) writeJsonFile(file, { offset: 0, tasks: 0, project: projectAt(input.cwd) });
}

// ---------- a stop ----------

/** Sub-agents that work in the background while the agent stops: the task is not over. Claude Code says which are running. */
const stillWorking = (input) =>
  input.hook_event_name === 'Stop' &&
  Array.isArray(input.background_tasks) &&
  input.background_tasks.some((t) => t?.type === 'subagent' && t.status === 'running');

async function stop(input, cfg) {
  if (!input.session_id || !input.transcript_path) return null;
  if (leftOut(firstFolder(input.transcript_path, input.session_id) ?? input.cwd)) return null;
  const file = stateFile(input.session_id);
  // At the end of a session, only work that waited for a sub-agent is left to record.
  if (input.hook_event_name === 'SessionEnd' && !readState(file)?.waiting) return null;
  const release = await lockSession(file);
  if (!release) return null;
  try {
    return await stopLocked(input, cfg, file);
  } finally {
    release();
  }
}

/** Counts the task that ends here, sends it, and holds the stop when the server has questions about it. */
async function stopLocked(input, cfg, file) {
  const { state, since } = openState(input, file);
  if (stillWorking(input) && !state.pending) {
    // Nothing is recorded or asked yet, and the place stays: the stop after the sub-agent reads the whole work as one task.
    state.waiting = true;
    if (since) state.at = since;
    writeJsonFile(file, state);
    return null;
  }
  delete state.waiting;
  const done = readOn(input, state, since);

  let ask = !input.stop_hook_active && Boolean(done.work) && !HEADLESS && input.hook_event_name === 'Stop';
  if (state.pending) {
    // The turn right after the questions: whatever it did, it is not asked about.
    ask = false;
    const { ticket } = state.pending;
    delete state.pending;
    writeJsonFile(file, state);
    if (await onlyAnswered(input, cfg, ticket, done)) return null;
  }
  await nameCloudRun(cfg, state.session, done);
  addTurn(state.session, done);
  state.session.run = `${input.session_id}:${state.session.runs ?? 0}`;

  // Every stop that used tokens is a task, asked about or not.
  if (!done.tokens && !done.work) {
    writeJsonFile(file, state);
    return null;
  }
  state.tasks += 1;
  const taskId = `${input.session_id}:${state.base ?? ''}${state.tasks}`;
  writeJsonFile(file, state);
  const task = { taskId, project: state.project, done, session: state.session, asked: state.asked };
  const data = await sendTask(cfg, task, ask);
  if (!ask || !data?.questions?.length) {
    writeJsonFile(file, state);
    return null;
  }
  state.asked = [...new Set([...state.asked, ...data.questions.map((q) => q.id)])].slice(-200);
  const asked = { intro: data.intro ?? '', questions: data.questions, themes: data.themes ?? [] };
  const ticket = openTicket({ taskId, project: state.project, ...asked });
  state.pending = { ticket };
  writeJsonFile(file, state);
  // The words every workspace starts with are in the answer tool already; those a team wrote itself are read with the questions.
  const says = data.own_intro === false ? { ...asked, intro: '' } : asked;
  return holdStop(stopReason(ticket, cfg.server, says), done.version);
}

/**
 * The state of this session, which says how far its transcript was read. since: a time. What a sub-agent's file that is seen
 * for the first time holds from before it was counted already; 0 when nothing was.
 */
function openState({ session_id: sid, transcript_path: transcript, cwd }, file) {
  const saved = readState(file);
  const state = saved ?? { offset: 0, tasks: 0 };
  // The project is that of the folder the session began in: the agent may stop in another one.
  if (!state.project) state.project = projectAt(firstFolder(transcript, sid) ?? cwd);
  state.session ??= newSession();
  state.asked ??= [];
  let size = 0;
  try {
    size = fs.statSync(transcript).size;
  } catch {}
  // Without a state, or with a transcript that was written anew, the place is looked for.
  if (!saved || size < state.offset) return { state, since: findPlace(state, transcript, sid, !saved) };
  let since = 0;
  if (state.offset > 0 && !state.subs) {
    // The state of a plugin that did not read sub-agents: what they did before its last stop is not this turn's.
    try {
      since = state.at ?? fs.statSync(file).mtimeMs;
    } catch {}
  }
  return { state, since };
}
/**
 * Where this task begins, when no state says so: the state was lost, the session was copied from another one, or it is from
 * before the plugin was installed. What is before the last stop was counted then. In a session that never stopped under
 * this plugin, the task is the last prompt and what followed. Returns since, see openState.
 */
function findPlace(state, transcript, sid, noState) {
  const last = lastStop(transcript, sid);
  state.offset = last?.offset ?? (noState ? lastPrompt(transcript, sid) : 0);
  if (!noState || !state.offset) return last?.at ?? 0;
  // The session so far, for its totals and for which run this is. None of it is counted as a task.
  const before = readTranscript(transcript, 0, undefined, { session: sid, until: state.offset });
  addTurn(state.session, before);
  state.turn = before.turn;
  if (!last) return before.last ?? 0;
  // Tasks 1, 2, 3... of this session are on the server already: these get names of their own.
  state.base = `r${Date.now().toString(36)}-`;
  return last.at;
}

/** What the agent and its sub-agents did since the last stop, from their transcripts. */
function readOn(input, state, since) {
  // Lines of another session, copied in when this one was resumed or forked, are that session's.
  const done = readTranscript(input.transcript_path, state.offset, state.turn, { session: input.session_id });
  state.offset = done.offset;
  state.turn = done.turn;
  const ticks = new Set(done.ticks);
  addSubagents(input.transcript_path, state, done, ticks, since);
  done.activeMs = activeMs(ticks);
  done.minutes = Math.round(done.activeMs / 60000);
  state.at = Date.now();
  return done;
}

/**
 * Closes the ticket after the turn the questions made. True when that turn only answered: that is not work, it is what
 * asking cost. A turn that did more, such as edits made after the stop or the person's next prompt after an Esc, is a task
 * of its own.
 */
async function onlyAnswered(input, cfg, ticket, done) {
  const to = targetOf(cfg);
  const t = readTicket(ticket);
  closeTicket(ticket);
  const away = backingOff(to);
  // If the tool was not used, the reply may hold an answer block.
  if (input.stop_hook_active && t && !t.answered && !t.saved) {
    const answers = parseAnswers(
      input.last_assistant_message ?? done.lastText,
      t.questions.map((q) => q.id),
      t.questions.map((q) => q.kind),
    );
    if (answers?.length) {
      const payload = {
        task_id: t.taskId,
        project: t.project,
        agent: 'claude-code',
        at: new Date().toISOString(),
        answers,
      };
      const r = await sendAnswers(cfg, payload, { deadline: away ? 0 : DEADLINE - 3000 });
      if (r.error) noteFailure(to, r.error);
    }
  }
  if (done.edits + done.commands + done.skills.length + done.mcps.length) return false;
  if (t && done.tokens && !away && left() > 700) {
    const cost = { task_id: t.taskId, tokens: done.tokens, models: modelList(done.models) };
    const ms = Math.min(2500, left() - 400);
    await call(cfg, 'POST', '/api/v1/asked', cost, ms).catch((e) => noteFailure(to, e));
  }
  return true;
}

/** A cloud run with no CLAUDEQL_ROUTINE: the fingerprint of its opening prompt says which routine it is. Once per session. */
async function nameCloudRun(cfg, session, done) {
  if (!CLOUD || ROUTINE || session.routine || session.named || !done.opening) return;
  if (left() <= 4000 || backingOff(targetOf(cfg))) return;
  session.named = true;
  done.routine ??= await routineByPrompt(cfg, call, done.opening, Math.min(1500, left() - 3000));
}

/**
 * What Claude Code is told, so that the agent goes on and answers. A blocked stop also shows the person an error, so newer
 * versions are only given the text. version: of Claude Code, as the transcript names it.
 */
const holdStop = (reason, version) =>
  takesContext(version)
    ? { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: reason } }
    : { decision: 'block', reason };
/** From 2.1.358 on, Claude Code goes on after a stop hook that adds context. */
function takesContext(version) {
  const v = /^(\d+)\.(\d+)\.(\d+)/
    .exec(version ?? '')
    ?.slice(1)
    .map(Number);
  if (!v) return false;
  const d = [2, 1, 358].map((n, i) => v[i] - n).find((n) => n !== 0) ?? 0;
  return d >= 0;
}

// ---------- the usage per day, sent by a script of its own ----------

const USAGE = fileURLToPath(new URL('./usage.mjs', import.meta.url));
/**
 * Starts it in the background, when it has something to do: at most every ten minutes, see lib/due.mjs. all: what is left goes
 * now, even right after a send. That is at the end of a session, and after its first task: the team sees a new session while
 * it goes on, and a run of claude -p, which has one task and whose end Claude Code may stop, is whole.
 */
function sendUsage(to, all = false) {
  if (CLOUD || !(all || sendsNow(to))) return;
  try {
    spawn(process.execPath, [USAGE], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, ...(all ? { CLAUDEQL_USAGE_FORCE: 'end' } : {}) },
    }).unref();
  } catch {}
}
/**
 * In a cloud run the hook waits for it, with the time it has left once its own calls are done. There the script sends at
 * most every two minutes, and always at the session's end.
 */
function sendUsageNow(force = false) {
  const ms = left() - 600;
  if (!CLOUD || ms < 1500) return;
  try {
    spawnSync(process.execPath, [USAGE], {
      stdio: 'ignore',
      timeout: patient(ms),
      windowsHide: true,
      env: {
        ...process.env,
        CLAUDEQL_USAGE_BUDGET_MS: String(ms - 400),
        ...(force ? { CLAUDEQL_USAGE_FORCE: '1' } : {}),
      },
    });
  } catch {}
}

// ---------- the start of a session ----------

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/**
 * Campaigns that reached their goal since the last session. The server names each one until the hook says it was shown, and
 * only to a machine with agent access. One that is slow to say so is not away: the questions go on.
 */
async function readyNote(cfg, notices) {
  try {
    const { ready } = await call(cfg, 'POST', '/api/v1/ready', { peek: true }, 1500);
    if (!ready?.length) return null;
    const list = ready.map((c) => ({ ...c, name: oneLine(c.name).replace(/"/g, "'") }));
    const one = list.length === 1;
    // What each found, in the words of the app: '"anything new to review?" is done: Nothing new, 26 of 30.' An older server does not say it.
    const found = list
      .map((c) => `"${c.name}" is done${c.says ? `: ${oneLine(c.says).slice(0, 120)}` : ''}.`)
      .join(' ');
    const details = list.map((c) => `"${c.name}" (${plural(c.collected, 'task')}, id ${c.id})`).join(', ');
    return {
      told: list.map((c) => c.id),
      systemMessage: `ClaudeQL: ${found} Ask /${PLUGIN}:why about ${one ? 'it' : 'them'}.`,
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: [
          `ClaudeQL: these campaigns reached their goal and have not been read yet: ${details}.`,
          'If the person asks about their Claude Code usage or about one of them, read its results with the claudeql campaigns tool (pass the id).',
          'Do not bring it up in the middle of unrelated work.',
        ].join(' '),
      },
    };
  } catch (e) {
    if (e.status === 401)
      notices.push([
        'refused',
        'ClaudeQL: this computer is not connected any more. Connect it again in ClaudeQL: Settings, Machines.',
      ]);
    else if (e.redirect)
      notices.push([
        'redirect',
        `ClaudeQL: CLAUDEQL_URL redirects to ${e.redirect}. Set it to that address.`,
        { version: e.redirect },
      ]);
    // A URL with a wrong path gets a 404 for a route every ClaudeQL server has.
    else if (e.status === 'bad-reply' || e.status === 404)
      notices.push(['bad-reply', `ClaudeQL: ${cfg.url} does not answer as ClaudeQL does. Check CLAUDEQL_URL.`]);
    return null;
  }
}

/** The oldest cloud copy that sends all a cloud run should. A copy never updates by itself: the person is told once. */
const CLOUD_COPY_GOOD = '0.20.0';
const older = (a, b) => {
  const [x, y] = [a, b].map((v) =>
    String(v)
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0),
  );
  const i = [0, 1, 2].find((k) => (x[k] ?? 0) !== (y[k] ?? 0));
  return i != null && (x[i] ?? 0) < (y[i] ?? 0);
};
/** The notice for a cloud copy that is too old, or null. A new copy has this plugin's version, never a newer one. */
function cloudCopyNotice() {
  const { at, version } = readCloudSetup(HOME);
  const good = older(VERSION, CLOUD_COPY_GOOD) ? VERSION : CLOUD_COPY_GOOD;
  if (!at || !older(version ?? '0.0.0', good)) return null;
  return [
    'cloud-copy',
    'ClaudeQL: your cloud copy is out of date. Ask Claude to run the cloud setup again.',
    { version: `${version ?? 'unknown'} < ${good}` },
  ];
}
/** A server not reached for a day or more is said once, until it answers again. */
function awayNotice(cfg, to) {
  const since = awaySince(to);
  if (!since) return null;
  const day = new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const check = `Check the network${proxyEnv() ? ' or HTTPS_PROXY' : ''}, or CLAUDEQL_URL.`;
  return [
    'away',
    `ClaudeQL: ${new URL(cfg.url).host} has not been reachable since ${day}. Your tasks wait here. ${check}`,
    { version: since },
  ];
}

/** Setup notices show at the start of a session only, at most once a day: never at resume, compact or clear. */
function noticeOut(out, notices, input) {
  const startup = !input.source || input.source === 'startup';
  const lines = notices.filter(([key, , opts]) => startup && mayNotice(key, opts)).map(([, line]) => line);
  if (!lines.length) return out;
  return { ...(out ?? {}), systemMessage: [...lines, ...(out?.systemMessage ? [out.systemMessage] : [])].join('\n') };
}

/** Removes the counts of sessions that are older than 14 days. */
function cleanSessions() {
  try {
    const cutoff = Date.now() - 14 * 86400000;
    for (const f of fs.readdirSync(STATE_DIR)) {
      const p = path.join(STATE_DIR, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { force: true });
    }
  } catch {}
}

async function sessionStart(cfg, input) {
  const notices = [];
  if (!cfg) {
    // The cloud copy on a machine has nothing to do: the machine's own plugin counts the session.
    if (cloudCopyOnMachine() || setupProblem() === 'unset') return null;
    notices.push(
      setupProblem() === 'bad-url'
        ? [
            'setup-bad-url',
            'ClaudeQL: CLAUDEQL_URL must start with https:// (or http://). Fix it in your Claude Code settings.',
          ]
        : [
            'setup-missing',
            'ClaudeQL: this computer is only half connected. Connect it again in ClaudeQL: Settings, Machines.',
          ],
    );
    return noticeOut(null, notices, input);
  }
  const to = targetOf(cfg);
  cleanTickets();
  sendUsage(to);
  try {
    startState(input);
  } catch {}
  if (['startup', 'clear'].includes(input.source)) askRulesAnew(to);
  cleanSessions();
  const old = CLOUD ? null : cloudCopyNotice();
  if (old) notices.push(old);
  const away = () => {
    const n = awayNotice(cfg, to);
    if (n) notices.push(n);
  };
  if (backingOff(to)) {
    away();
    return noticeOut(null, notices, input);
  }
  // A scheduled routine or a script has nobody to read the note: asking would use up the one time this person is told.
  const note = HEADLESS || ROUTINE ? null : await readyNote(cfg, notices);
  // Tasks and answers an earlier hook could not send.
  if (!backingOff(to)) {
    await replayAnswers(cfg, to, () => left() - (CLOUD ? 5000 : 3000)).catch(() => {});
    await replayTasks(cfg, to, () => left() - (CLOUD ? 4000 : 1500), { onError: (e) => noteFailure(to, e) }).catch(
      () => {},
    );
  }
  away();
  return noticeOut(note, notices, input);
}

// ---------- what Claude Code runs ----------

try {
  const input = await readStdin();
  const cfg = config();
  let out = null;
  if (input.hook_event_name === 'SessionStart') out = await sessionStart(cfg, input);
  else if (input.hook_event_name === 'Stop' && cfg) {
    const to = targetOf(cfg);
    const before = readState(stateFile(input.session_id));
    sendUsage(to, !before?.tasks && !before?.waiting);
    if (!backingOff(to)) {
      // Tasks and answers an earlier hook could not send go first, while this stop's own calls still have their time.
      await replayAnswers(cfg, to, () => left() - 6500).catch(() => {});
      await replayTasks(cfg, to, () => left() - 5500, { onError: (e) => noteFailure(to, e) }).catch(() => {});
    }
    out = await stop(input, cfg);
  } else if (input.hook_event_name === 'SessionEnd' && cfg) {
    // First what must not wait: the terminal may be closed at any moment.
    sendUsage(targetOf(cfg), true);
    await stop(input, cfg);
  }
  // The end of a cloud session: what is left of its usage goes now, as its machine goes away. Only the cloud copy is waited
  // for at the end (cloud-copy.mjs): in a cloud session with this plugin itself, any stop may be the last chance.
  const last = input.hook_event_name === 'SessionEnd' || (input.hook_event_name === 'Stop' && PLUGIN === 'claudeql');
  if (cfg) sendUsageNow(last);
  if (out) {
    const { told, ...said } = out;
    await new Promise((r) => process.stdout.write(JSON.stringify(said), r));
    // Only now were the campaigns told: a hook that ran out of time tells them at the next start.
    if (told && left() > 300)
      await call(cfg, 'POST', '/api/v1/ready', { told }, Math.min(1500, left())).catch(() => {});
  }
} catch (e) {
  if (process.env.CLAUDEQL_DEBUG) console.error(e);
}
process.exit(0);
