// What the command does: reads its options, opens the one that runs already or starts a new one, says two or three lines.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { NAME, COMMAND } from './names.mjs';
import { dataHome, running, askToStop, resetData, claim } from './home.mjs';
import { openBrowser } from './browser.mjs';
import { patient } from '../plugin/lib/patience.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
/** The version, and the time of the newest file: an update of the plugin changes the files under one that runs. */
const build = () =>
  `${VERSION} ${Math.max(
    ...['local', 'server', 'web', 'plugin/lib']
      .flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => fs.statSync(path.join(e.parentPath, e.name)).mtimeMs),
  )}`;
/** How far back the app can show. Claude Code itself keeps 30 days unless told otherwise. */
const DAYS = 90;
const PORT = 4340;
const HELP = `${COMMAND} [options]

Shows what your Claude Code agents did and cost, from the history on this computer. Nothing leaves it
until you add your team.

  --port <n>    use this port (${PORT})
  --days <n>    read only the last n days (${DAYS})
  --no-open     do not open the browser
  --reset       forget what was read, and read it again
  --version     say the version
  --help        say this`;

/** The options that take no value, and what each one says. */
const SWITCHES = {
  '--no-open': { open: false },
  '--reset': { reset: true },
  '--background': { background: true }, // what the plugin's command starts it with
  '--child': { child: true }, // the process that --background leaves behind
  '--version': { version: true },
  '-v': { version: true },
  '--help': { help: true },
  '-h': { help: true },
};

/** The options, or { error } in words. */
export function readArgs(argv) {
  const o = { port: PORT, days: DAYS, open: true };
  const number = (name, v, lo, hi) => {
    const n = /^\d+$/.test(v ?? '') ? Number(v) : NaN;
    if (!(n >= lo && n <= hi)) throw new Error(`${name} takes a number from ${lo} to ${hi}.`);
    return n;
  };
  try {
    for (let i = 0; i < argv.length; i += 1) {
      const [name, inline] = argv[i].split(/=(.*)/s); // --port=80 is --port 80
      const value = () => inline ?? argv[(i += 1)];
      if (name === '--port') {
        o.port = number(name, value(), 1, 65535);
        o.portAsked = true;
      } else if (name === '--days') {
        o.days = number(name, value(), 1, DAYS);
        o.daysAsked = true;
      } else if (Object.hasOwn(SWITCHES, name)) Object.assign(o, SWITCHES[name]);
      else throw new Error(`There is no option ${argv[i]}. See ${COMMAND} --help.`);
    }
  } catch (e) {
    return { error: e.message };
  }
  return o;
}

/** Where Claude Code keeps its history: read, never written. */
export const claudeDir = (env = process.env) =>
  path.resolve(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));

/**
 * Why there is nothing to open for, as one sentence that says what to do, or null when there is something. With no session at all it is
 * null too: the page waits for the first one.
 */
export function nothingToRead(dir, days, now = Date.now()) {
  const root = path.join(dir, 'projects');
  if (!fs.existsSync(dir))
    return 'Claude Code has not been used on this computer yet. Use it once, then run this again.';
  const since = now - days * 86400000;
  let any = false;
  const fresh = (folder, depth) => {
    let list;
    try {
      list = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return false;
    }
    return list.some((e) => {
      const p = path.join(folder, e.name);
      if (e.isDirectory()) return depth < 6 && fresh(p, depth + 1);
      if (!e.name.endsWith('.jsonl')) return false;
      any = true;
      try {
        return fs.statSync(p).mtimeMs >= since;
      } catch {
        return false;
      }
    });
  };
  return !fresh(root, 0) && any && days < DAYS
    ? `No Claude Code session in the last ${days} days. Run it with --days ${DAYS} to look further back.`
    : null;
}

const say = (line = '') => process.stdout.write(`${line}\n`);
const stopWith = (line) => {
  process.stderr.write(`${line}\n`);
  process.exitCode = 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function main(argv) {
  const o = readArgs(argv);
  if (o.error) return stopWith(o.error);
  if (o.help) return say(HELP);
  if (o.version) return say(VERSION);
  const home = dataHome();

  let there = await running(home);
  // The files changed since it started (the plugin was updated): it goes, when nobody holds it in a terminal.
  if (there && there.background && there.build !== build()) {
    await askToStop(there, home);
    there = null;
  }
  if (there) {
    if (o.reset)
      return stopWith(
        there.background
          ? await resetRunning(there, home)
          : `${NAME} is running. Stop it first with Ctrl+C, then reset.`,
      );
    return showRunning(there, o);
  }
  if (o.reset) resetData(home);
  const nothing = nothingToRead(claudeDir(), o.days);
  // What was read before still shows, also when Claude Code has cleaned its history up since.
  if (nothing && !fs.existsSync(path.join(home, 'history.db'))) return stopWith(nothing);

  if (o.background && !o.child) return leaveBehind(argv, home, o);

  if (!claim(home)) {
    // another start is a moment ahead of this one
    for (let i = 0; i < patient(60) && !there; i += 1) {
      await sleep(150);
      there = await running(home);
    }
    return there ? showRunning(there, o) : stopWith(`${NAME} is starting already. Try again in a moment.`);
  }
  const { startLocal } = await import('./server.mjs');
  const app = await startLocal({
    home,
    claude: claudeDir(),
    port: o.port,
    days: o.days,
    daysAsked: o.daysAsked,
    version: VERSION,
    build: build(),
    background: Boolean(o.child),
  });
  let ending = false;
  const end = async () => {
    if (ending) return;
    ending = true;
    await app.close();
    if (!o.child && process.stdout.isTTY) say();
    process.exit(0);
  };
  app.onIdle = end;
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, end);
  if (o.child) return;
  if (o.portAsked && app.port !== o.port) say(`Port ${o.port} is taken.`);
  await show(app.freshUrl(), app.url, o, `${NAME} is on `);
  say('Nothing leaves this computer until you add your team. Ctrl+C stops it.');
}

/** Opens an address in the browser, and says it. once: works one time, for the browser; full: the one that can be pasted. */
async function show(once, full, o, words) {
  const opened = o.open && (await openBrowser(once));
  // Opened: the browser has its key, the plain address is enough to come back. Else the whole one, to paste.
  say(`${words}${opened ? new URL(full).origin : full}`);
}
const showRunning = (there, o) =>
  show(there.once, there.url, o, there.background || o.background ? `${NAME} is open: ` : `${NAME} runs already: `);

async function resetRunning(there, home) {
  await askToStop(there, home);
  resetData(home);
  return `${NAME} forgot what it read. Open it again to read it anew.`;
}

/** Starts it on its own, so it outlives the command that started it, waits until it answers, and opens the browser. */
async function leaveBehind(argv, home, o) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 }); // its folder holds no project of the person open
  spawn(
    process.execPath,
    [path.join(import.meta.dirname, 'cli.mjs'), ...argv.filter((a) => a !== '--reset'), '--child'],
    { detached: true, stdio: 'ignore', windowsHide: true, cwd: home },
  )
    .on('error', () => {})
    .unref();
  let there = null;
  for (let i = 0; i < patient(100) && !there; i += 1) {
    await sleep(100);
    there = await running(home);
  }
  return there ? showRunning(there, o) : stopWith(`${NAME} did not start. Run ${COMMAND} in a terminal to see why.`);
}
