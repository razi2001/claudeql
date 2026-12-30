// The folder of the local version, ~/.claudeql/local: its database, and run.json while it runs. Nothing of the team plugin's
// ~/.claudeql is read or written here. CLAUDEQL_LOCAL_HOME moves it.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { patient } from '../plugin/lib/patience.mjs';

export const dataHome = (env = process.env) =>
  path.resolve(env.CLAUDEQL_LOCAL_HOME || path.join(os.homedir(), '.claudeql', 'local'));
const RUN = 'run.json';
const runFile = (home) => path.join(home, RUN);
const readRun = (home) => {
  try {
    return JSON.parse(fs.readFileSync(runFile(home), 'utf8'));
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Makes this process the one that runs. False when another live one is. */
export function claim(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  for (let i = 0; i < 3; i += 1) {
    try {
      fs.writeFileSync(runFile(home), JSON.stringify({ pid: process.pid, at: Date.now() }), {
        flag: 'wx',
        mode: 0o600,
      });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const r = readRun(home);
    // A start takes a moment to say its port. One that said it and does not answer is gone: its number may be another program's now.
    if (r && alive(r.pid) && !r.port && Date.now() - r.at < patient(15000)) return false;
    fs.rmSync(runFile(home), { force: true });
  }
  return false;
}
/** Says where it runs. key: opens it, for the person's own next start. */
export const sayRunning = (home, r) =>
  fs.writeFileSync(runFile(home), JSON.stringify({ pid: process.pid, at: Date.now(), ...r }), { mode: 0o600 });
export const sayStopped = (home) => {
  if (readRun(home)?.pid === process.pid) fs.rmSync(runFile(home), { force: true });
};

/** One question to the one that runs, on this computer only. */
function ask(r, method, route) {
  return new Promise((resolve) => {
    const q = http.request(
      {
        host: '127.0.0.1',
        port: r.port,
        method,
        path: route,
        headers: { 'x-local-key': r.key },
        timeout: patient(3000),
        agent: false,
      },
      (res) => {
        let s = '';
        res.on('data', (d) => {
          s += d;
        });
        res.on('end', () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(s) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    q.on('timeout', () => q.destroy());
    q.on('error', () => resolve(null));
    q.end();
  });
}
/** The one that runs: { url, once, build, background }, or null. */
export async function running(home) {
  const r = readRun(home);
  if (!r?.port || !r.key) return null;
  const a = await ask(r, 'POST', '/local/hello');
  return a?.url ? { ...a, pid: r.pid, port: r.port, key: r.key } : null;
}
export async function askToStop(r, home) {
  await ask(r, 'POST', '/local/stop');
  for (let i = 0; i < 50 && readRun(home)?.pid === r.pid; i += 1) await new Promise((x) => setTimeout(x, 100));
}
/** Forgets what was read: the files made here, and no other. */
export function resetData(home) {
  for (const f of ['history.db', 'history.db-wal', 'history.db-shm', 'history.db-journal', 'projects.json'])
    fs.rmSync(path.join(home, f), { force: true, maxRetries: 20, retryDelay: 100 });
}
