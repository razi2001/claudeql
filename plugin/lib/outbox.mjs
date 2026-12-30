// Tasks on their way to the server. A task's record is written to ~/.claudeql/tasks/ before it is sent and taken away once
// the server has it, so a server that is slow or away, or a hook that runs out of time, loses none: the next hook sends it.
// A task sent again is only recorded. Its questions are not asked: the turn they were about is over.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, call, readJsonFile, writeJsonFile, TOO_LARGE } from './client.mjs';

const DIR = path.join(HOME, 'tasks');
/** A record younger than this may still be on its way, from a hook that is running. */
const IN_FLIGHT_MS = 30000;
const KEEP_MS = 14 * 86400000;
/** A claim older than this was left by a hook that was stopped. */
const CLAIM_MS = 60000;
const nameOf = (taskId) =>
  `${String(taskId)
    .replace(/[^\w.-]/g, '_')
    .slice(0, 150)}.json`;

/** Writes a task down before it is sent. to: the server and token it is for; body: what the questions route is given. */
export function keepTask(to, taskId, body) {
  const file = path.join(DIR, nameOf(taskId));
  try {
    fs.mkdirSync(DIR, { recursive: true });
    writeJsonFile(file, { to, at: new Date().toISOString(), body });
  } catch {
    return null;
  }
  return file;
}

/** What a record says of its task. An older plugin kept it as the query of an address, in q. */
const bodyOf = (t) => t?.body ?? (typeof t?.q === 'string' ? Object.fromEntries(new URLSearchParams(t.q)) : null);

/** The server has it, or will never take it. */
export function dropTask(file) {
  try {
    if (file) fs.rmSync(file, { force: true });
  } catch {}
}

/** The most times a task is refused before it is dropped: one the server always refuses must not hold up the rest. */
const MAX_ATTEMPTS = 5;
/** Notes one more failed send of a task, and drops it after MAX_ATTEMPTS. */
function failed(file, t) {
  const attempts = (t.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) return dropTask(file);
  try {
    writeJsonFile(file, { ...t, attempts });
  } catch {}
}

/** The tasks that wait, oldest first. One that is too old goes, and a claim a stopped hook left is free again. */
function waitingTasks(now) {
  let names;
  try {
    names = fs.readdirSync(DIR);
  } catch {
    return [];
  }
  const files = [];
  for (const name of names) {
    const file = path.join(DIR, name);
    try {
      const age = now - fs.statSync(file).mtimeMs;
      const claimed = /^(.+\.json)\.sending-\d+$/.exec(name);
      if (claimed) {
        if (age > CLAIM_MS) fs.renameSync(file, path.join(DIR, claimed[1]));
        continue;
      }
      if (!name.endsWith('.json')) continue;
      if (age > KEEP_MS) fs.rmSync(file, { force: true });
      else if (age > IN_FLIGHT_MS) files.push({ file, age });
    } catch {}
  }
  return files.sort((a, b) => b.age - a.age).map((f) => f.file);
}

/** Takes a task for this hook, so two at once do not both send it. Returns its file, or null when another hook has it. */
function claim(file) {
  const mine = `${file}.sending-${process.pid}`;
  try {
    fs.renameSync(file, mine);
  } catch {
    return null;
  }
  try {
    const now = new Date(); // the claim's age is from now
    fs.utimesSync(mine, now, now);
  } catch {}
  return mine;
}
function giveBack(mine, file) {
  try {
    fs.renameSync(mine, file);
  } catch {}
}

/**
 * Sends the tasks an earlier hook could not, oldest first, until the time is up or the server does not answer.
 * left(): the milliseconds this may still take. onError: told of each error, to back off from a server that is away.
 * Returns how many were sent.
 */
export async function replayTasks(cfg, to, left, { each = 1500, now = Date.now(), onError = () => {} } = {}) {
  let sent = 0;
  // Tasks the server just failed on with a 5xx or a reply that is not its own. They count as refused only once a task after
  // them went through: a server that is down for everyone costs no task its place.
  let down = [];
  for (const file of waitingTasks(now)) {
    const ms = Math.min(each, left());
    if (ms < 400) break;
    const t = readJsonFile(file, null);
    const body = bodyOf(t);
    if (!body || t.to !== to) continue; // for another server or token: it waits for a hook of that one
    const mine = claim(file);
    if (!mine) continue;
    try {
      await call(cfg, 'POST', '/api/v1/questions', { ...body, ask: 0, replay: 1, at: t.at ?? '' }, ms);
      dropTask(mine);
      sent++;
      for (const d of down) failed(d.file, d.t);
      down = [];
    } catch (e) {
      onError(e);
      if ([400, 401, 403].includes(e.status)) {
        dropTask(mine); // ClaudeQL refused it: sending it again will not help
        continue;
      }
      giveBack(mine, file);
      if (e.network) break; // the server is away: the rest waits too
      // Too large, or not understood: that is about this task, and the next ones go on.
      if (TOO_LARGE.includes(e.status)) {
        failed(file, t);
        continue;
      }
      // Any other 4xx, such as 404 or 429, is about the server or what stands before it: every task waits.
      if (typeof e.status === 'number' && e.status < 500) break;
      // Several 5xx in a row: the server is in trouble.
      down.push({ file, t });
      if (down.length >= 2) break;
    }
  }
  return sent;
}
