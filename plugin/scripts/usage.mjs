#!/usr/bin/env node
// Sends this machine's usage per day: counts, names and ids from the transcripts of Claude Code (lib/usage.mjs), to
// CLAUDEQL_URL only. The hook starts it in the background at the start of a session, after a task and at the end, so a
// session never waits for it.
// The first send holds the last 30 days. After that, at most every ten minutes: today, the days since the last send, and the
// day before, which was not over when it was sent. The first task of a session and its end send what is left at once. A new
// server or token starts over, so a machine that moves to another workspace sends its 30 days there too. A failure ends
// quietly, and is tried again after ten minutes.
//
// What it keeps in ~/.claudeql:
//   machine             this machine's id, written before the first scan
//   usage.json          what was sent when, per server and token
//   routines-sent.json  which list of cloud routines was sent
//   projects.json       the project of each working folder
// It reads excluded.json there: the folders the person left out.
//   usage.lock          one sender at a time
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { config, call, targetOf, readJsonFile, writeJsonFile, backingOff, HOME } from '../lib/client.mjs';
import { USAGE, ROUTINES, ROUTINES_SENT, EVERY, justSent, justFailed } from '../lib/due.mjs';
import {
  transcriptsRoot,
  listTranscripts,
  collectUsage,
  connectorNames,
  dayOf,
  dayStart,
  scheduledTasks,
} from '../lib/usage.mjs';
import { projectNames } from '../lib/project.mjs';
import { excludedSince } from '../lib/exclude.mjs';
import { useProxy } from '../lib/proxy.mjs';
import { patient } from '../lib/patience.mjs';
import { readTranscript } from '../lib/core.mjs';
import { routineByPrompt, readCloudRoutines, cloudSetupAt } from '../lib/routines.mjs';

useProxy();

const MACHINE = path.join(HOME, 'machine');
const LOCK = path.join(HOME, 'usage.lock');

const DAYS = 30;
/** A cloud session sends more often, as its machine goes away, but not at every turn: its end sends it all. */
const EVERY_SHORT = 120000;
/**
 * The version of what a send holds. It goes up when the reader counts something else or counts it otherwise: each machine
 * then sends its 30 days once more. A version that finds fewer tokens than the one before it goes into READS_LESS of
 * server/routes/plugin-usage.mjs too: the server keeps the larger count of a finished day otherwise.
 */
const SHAPE = 9;
/** The cloud routine this runs in, as its environment names it. */
const ROUTINE = (process.env.CLAUDEQL_ROUTINE ?? '').trim().slice(0, 80) || null;
/** A cloud session lives in a machine that is thrown away after the run: it sends only its own days. */
const SHORT_LIVED =
  Boolean(ROUTINE) || process.env.CLAUDEQL_SHORT_LIVED === '1' || process.env.CLAUDE_CODE_REMOTE === 'true';
/** The claude.ai session of a cloud run. */
const REMOTE = (SHORT_LIVED && process.env.CLAUDE_CODE_REMOTE_SESSION_ID) || null;
const WAIT_MS = SHORT_LIVED ? EVERY_SHORT : EVERY;
/** Set by the hook: 'end' at the end of a session and after its first task, which sends what is left even right after a send. */
const FORCE = Boolean(process.env.CLAUDEQL_USAGE_FORCE);
const ENDING = process.env.CLAUDEQL_USAGE_FORCE === 'end';
/** The hook that waits for this script says how long it has. What goes on after Claude Code was closed has a minute at most. */
const BUDGET_MS = Number(process.env.CLAUDEQL_USAGE_BUDGET_MS) || (ENDING ? 60000 : Infinity);
const DEADLINE = Date.now() + patient(BUDGET_MS);
/** What the server takes in one call. */
const MAX_ROWS = 3000;
const MAX_RUNS = Number(process.env.CLAUDEQL_MAX_RUNS) || 1500;
/** A lock older than this was left by a sender that died. */
const STALE_MS = 10 * 60000;

// ---------- this machine ----------

const shortHash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
/**
 * An id made from the machine, the person, their home folder and the folder of the transcripts, hashed: a reinstall that
 * loses ~/.claudeql gets the same id back, so its 30 days replace what the server has instead of being stored twice. Two
 * Claude Code config folders of one person are two machines.
 */
function derivedMachineId() {
  let user = process.env.USER ?? process.env.USERNAME ?? '';
  try {
    user = os.userInfo().username;
  } catch {}
  return shortHash(`${os.hostname()}\n${user}\n${os.homedir()}\n${path.resolve(transcriptsRoot())}`);
}
/** This machine's id. It is written before anything is read, so two senders that start together share one. */
function machineId(saved) {
  try {
    const id = fs.readFileSync(MACHINE, 'utf8').trim();
    if (id) return id;
  } catch {}
  const id = typeof saved.machine === 'string' && saved.machine ? saved.machine : derivedMachineId();
  fs.mkdirSync(HOME, { recursive: true });
  try {
    fs.writeFileSync(MACHINE, id, { flag: 'wx' });
    return id;
  } catch {
    return fs.readFileSync(MACHINE, 'utf8').trim() || id;
  }
}

/**
 * One sender at a time. Returns false when another one is at work. wait: how long to wait for it to finish, when this send
 * has to happen.
 */
async function lock(wait = 0) {
  fs.mkdirSync(HOME, { recursive: true });
  const until = Math.min(Date.now() + patient(wait), DEADLINE - patient(2000));
  for (let stale = 0; ;) {
    try {
      fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
      return true;
    } catch {}
    try {
      const pid = Number(fs.readFileSync(LOCK, 'utf8'));
      let alive = true;
      try {
        process.kill(pid, 0);
      } catch (e) {
        alive = e.code === 'EPERM';
      }
      // A lock a dead sender left is taken away, a few times at most: another sender may be doing the same.
      if ((!alive || Date.now() - fs.statSync(LOCK).mtimeMs >= STALE_MS) && stale++ < 3) {
        fs.rmSync(LOCK, { force: true });
        continue;
      }
    } catch {
      /* it was given back just now */
    }
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

// ---------- what is sent ----------

/**
 * The person's cloud routines, as Claude listed them in ~/.claudeql/routines.json, when that list is newer than the last one
 * sent here. It does not wait for the usage: the person who just set them up looks for them now.
 */
async function sendRoutines(cfg, to, always = false) {
  const clouds = readCloudRoutines(HOME); // takes the prompts out of the file
  if (!clouds) return;
  const at = fs.statSync(ROUTINES).mtimeMs;
  if (!always && readJsonFile(ROUTINES_SENT, {})?.[to] === at) return;
  // setupAt: only for a copy that sends to this server with this token. A copy made for another one is not set up here.
  const list = { kind: 'cloud', routines: clouds, setupAt: cloudSetupAt(HOME, to) };
  await call(cfg, 'POST', '/api/v1/routines', list, 8000);
  writeJsonFile(ROUTINES_SENT, { ...readJsonFile(ROUTINES_SENT, {}), [to]: at });
}

/** This machine's scheduled tasks, by name, so each shows before its first run. */
async function sendScheduledTasks(cfg) {
  const tasks = scheduledTasks(path.join(path.dirname(transcriptsRoot()), 'scheduled-tasks'));
  if (tasks) await call(cfg, 'POST', '/api/v1/routines', { kind: 'scheduled', routines: tasks }, 8000).catch(() => {});
}

/** Reads the transcripts from this day on. What a cloud session did names its routine and its claude.ai session. */
async function readUsage(cfg, from, contextFrom) {
  const projects = projectNames();
  const files = listTranscripts(transcriptsRoot(), from);
  let routine = ROUTINE;
  if (REMOTE && !routine) {
    // Its opening prompt says which routine it is: a fingerprint of it is sent, see routines.mjs.
    const opening = files.map((f) => readTranscript(f, 0).opening).find(Boolean);
    routine = await routineByPrompt(cfg, call, opening, 3000);
  }
  const { rows, runs } = collectUsage(files, from, projects.projectOf, {
    routine,
    contextFrom,
    outSince: excludedSince(),
  });
  // So the person who ran it can open it from ClaudeQL.
  if (REMOTE) for (const r of runs) r.remote = REMOTE;
  projects.save();
  return { rows, runs };
}

/** The names of the connectors that were used, or that sat in a session's context. Of no others. */
function namesOfConnectors(rows) {
  const used = new Set(rows.flatMap((r) => [...Object.keys(r.mcps), ...Object.keys(r.context?.servers ?? {})]));
  return connectorNames(new Set([...used].filter((k) => k.startsWith('connector-'))));
}

/**
 * The calls of a send, a week each, so a heavy month stays under the server's size limit. A session's runs go in one call,
 * whole: the server replaces a session's runs with what a call holds. The call is the one of the week its first run
 * started in; a session that started before the first week goes with the first.
 */
function weeks(from, today, rows, runs) {
  const fromDay = dayOf(from);
  const clamp = (d) => (d < fromDay ? fromDay : d > today ? today : d);
  const bySession = new Map();
  for (const r of runs) bySession.set(r.session, [...(bySession.get(r.session) ?? []), r]);
  const sessions = [...bySession.values()].map((list) => ({ day: list.map((r) => clamp(r.day)).sort()[0], list }));
  const calls = [];
  // Counted from the middle of a day: one of 23 or 25 hours moves no border.
  for (let start = from; dayOf(start) <= today; start = dayStart(start + 36 * 3600000, -6)) {
    const a = dayOf(start);
    const end = dayOf(dayStart(start + 12 * 3600000, -6));
    const b = end > today ? today : end;
    const slices = [[]];
    for (const s of sessions.filter((x) => x.day >= a && x.day <= b)) {
      if (slices.at(-1).length && slices.at(-1).length + s.list.length > MAX_RUNS) slices.push([]);
      slices.at(-1).push(...s.list);
    }
    const mine = rows.filter((r) => r.day >= a && r.day <= b);
    // A week with nothing in it is not sent, but for the last one: the server learns the machine is alive.
    if (!mine.length && !slices[0].length && b !== today) continue;
    slices.forEach((slice, i) => calls.push({ from: a, to: b, rows: i ? [] : mine, runs: slice }));
  }
  return calls;
}

/**
 * One call. The server replaces the days it gets rows for, so rows are only ever split between days. Too many rows, or too
 * large: half the days at a time; one day that is too large goes compressed.
 * The server says how many rows it kept: fewer than were sent is a failure, not a success.
 */
async function post(cfg, body) {
  const { rows } = body;
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const halves = async () => {
    const middle = days[Math.floor(days.length / 2)];
    await post(cfg, { ...body, rows: rows.filter((r) => r.day < middle) });
    await post(cfg, { ...body, rows: rows.filter((r) => r.day >= middle), runs: [] });
  };
  if (rows.length > MAX_ROWS && days.length > 1) return halves();
  const ms = () => Math.min(30000, (DEADLINE - Date.now()) / patient(1));
  let res;
  try {
    res = await call(cfg, 'POST', '/api/v1/usage', body, ms());
  } catch (e) {
    if (e.status !== 413) throw e;
    if (days.length > 1) return halves();
    res = await call(cfg, 'POST', '/api/v1/usage', body, ms(), { gzip: true });
  }
  if (Number.isFinite(res?.saved) && res.saved !== rows.length)
    throw new Error(`the server kept ${res.saved} of ${rows.length} rows`);
}

// ---------- when, and from which day on ----------

/**
 * What was sent where: { machine, targets: { <server and token>: { sentDay, sentAt, shape, zone, contextFrom, failedAt, refused } } }.
 * contextFrom: see contextSince.
 * The file of an older plugin held one target.
 */
function readState() {
  const saved = readJsonFile(USAGE, {}) ?? {};
  const targets =
    saved.targets && typeof saved.targets === 'object'
      ? saved.targets
      : saved.to
        ? { [saved.to]: { sentDay: saved.sentDay, sentAt: saved.sentAt, shape: saved.shape } }
        : {};
  return { saved, targets };
}

/** Whether it is time to send to this server with this token, and what was sent there. */
function due(to, now) {
  const { saved, targets } = readState();
  const t = targets[to] ?? {};
  // older: another version of the reader has sent here, or has begun to.
  const state = t.shape === SHAPE ? t : { older: Boolean(t.shape || t.sentDay || t.contextFrom) };
  const wait = (!FORCE || (ENDING && t.refused)) && justFailed(t, now, WAIT_MS);
  // Another sender that began after this one was asked for has read all of it.
  const allRead = ENDING && state.sentAt >= now;
  return { saved, state, go: !wait && (FORCE || !justSent(state, now, WAIT_MS)) && !allRead };
}

/** Where a send starts: the day before the last one. All 30 days for the first send, and when moved to another time zone. */
function firstDay(state, now, moved) {
  if (SHORT_LIVED) return dayStart(now, 1);
  const oldest = dayStart(now, DAYS - 1);
  const sent = state.sentDay ? new Date(`${state.sentDay}T00:00:00`).getTime() : NaN;
  return Number.isFinite(sent) && !moved ? Math.max(oldest, dayStart(sent, 1)) : oldest;
}

/**
 * The day from which sessions count in the context. Up to version 8 the reader counted all requests of a session on its first day; since then
 * each is on its own day. An update sends its 30 days again: the sessions that began before them stay as they were counted, for good, so that
 * no request is there twice. Null for a machine that never sent with such a reader.
 */
const contextSince = (state, from) => (state.older ? dayOf(from) : (state.contextFrom ?? null));

/** Reads the days that are due, sends them, and writes down that they were sent, or that it failed. */
async function sendUsage(cfg, { to, now, state, machine }) {
  const keep = (t) => writeJsonFile(USAGE, { machine, targets: { ...readState().targets, [to]: t } });
  let contextFrom = null;
  try {
    const today = dayOf(now);
    // The name of the time zone, not its offset: summer time is no journey.
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    // Another time zone cuts the days elsewhere: they are all sent again, and the server takes them as they are now.
    const moved = !SHORT_LIVED && Boolean(state.zone && zone && state.zone !== zone);
    const from = firstDay(state, now, moved);
    contextFrom = contextSince(state, from);
    const { rows, runs } = await readUsage(
      cfg,
      from,
      contextFrom ? new Date(`${contextFrom}T00:00:00`).getTime() : undefined,
    );
    if (!REMOTE) {
      await sendScheduledTasks(cfg);
      await sendRoutines(cfg, to, true).catch(() => {});
    }
    const head = { machine, shape: SHAPE, ...(moved ? { replace: true } : {}) };
    const names = namesOfConnectors(rows);
    // This machine's minutes ahead of UTC, so the server puts what Claude Code's telemetry reports on the machine's day.
    const tz = -new Date().getTimezoneOffset();
    for (const w of weeks(from, today, rows, runs))
      await post(cfg, { ...head, from: w.from, to: w.to, tz, mcp_names: names, rows: w.rows, runs: w.runs });
    // A send with nothing in it starts no wait: the first task of a new machine goes out when it ends.
    keep({
      sentDay: today,
      sentAt: rows.length ? now : 0,
      shape: SHAPE,
      zone,
      ...(contextFrom ? { contextFrom } : {}),
    });
  } catch (e) {
    const { older, ...had } = state;
    keep({
      ...had,
      ...(contextFrom ? { contextFrom } : {}),
      failedAt: now,
      refused: e?.status === 401 || e?.status === 403,
    });
    throw e;
  }
}

async function main() {
  const cfg = config();
  if (!cfg) return;
  const to = targetOf(cfg);
  const now = Date.now();
  if (!SHORT_LIVED && !backingOff(to)) await sendRoutines(cfg, to).catch(() => {});
  if (!due(to, now).go) return;
  if (!(await lock(ENDING ? 30000 : FORCE || SHORT_LIVED ? 5000 : 0))) return;
  try {
    // Another sender may have finished while this one waited for its turn.
    const { saved, state, go } = due(to, now);
    // A cloud session that is resumed in a new machine keeps its id, so what it sends again replaces what it sent.
    const machine = REMOTE ? `c-${shortHash(REMOTE)}` : machineId(saved);
    if (go) await sendUsage(cfg, { to, now, state, machine });
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
}

try {
  await main();
} catch (e) {
  if (process.env.CLAUDEQL_DEBUG) console.error(e);
}
process.exit(0);
