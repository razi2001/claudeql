// The local version (local/): one command, one person, nothing leaves the computer. Every test has a home of its own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { PLUGIN_NODE, tempDir, startServer, client, signUp, until, freePort } from './helpers.mjs';
import { createApp } from '../server/app.mjs';
import { readArgs, nothingToRead } from '../local/main.mjs';
import { openerFor } from '../local/browser.mjs';
import { allowed, startLocal } from '../local/server.mjs';
import { packs, keepHistory } from '../local/history.mjs';
import { running as thereIs, askToStop } from '../local/home.mjs';
import { NAME, START_URL } from '../local/names.mjs';
import { doorOf } from '../local/door.mjs';
import { COMMAND } from '../plugin/lib/command.mjs';
import { hasPage, opensAt, graphHere, entriesHere, noteHere, keepOwn, startHref } from '../web/local.mjs';
import { READ, noteFirst, thoughts, startPlace } from '../web/local-home.mjs';
import { emptyState } from '../web/empty.mjs';
import { periodRange } from '../web/compare.mjs';
import { graphOf } from '../web/graph-data.mjs';
import { indexWorld } from '../web/world.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'local', 'cli.mjs');
const running = new Set();
const homes = [];
after(async () => {
  await Promise.all(
    [...running].map((p) => {
      const ended = new Promise((r) => p.once('exit', r));
      p.kill();
      return ended;
    }),
  );
  for (const h of homes) fs.rmSync(h, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A home with a Claude Code history: `n` sessions in the project shop, the last one now. */
function makeHome(n = 2) {
  const home = tempDir();
  homes.push(home);
  const dir = path.join(home, '.claude', 'projects', 'shop');
  if (n != null) fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  for (let i = 0; i < (n ?? 0); i += 1) addSession(dir, home, i);
  return home;
}
function addSession(dir, home, i, tokens = 100000) {
  fs.mkdirSync(dir, { recursive: true });
  const at = (s) => new Date(Date.now() - i * 86400000 - 60000 + s * 1000).toISOString();
  const base = { sessionId: `s-${i}`, cwd: path.join(home, 'shop'), version: '2.1.0' };
  fs.writeFileSync(
    path.join(dir, `s-${i}.jsonl`),
    `${[
      {
        ...base,
        uuid: `u${i}`,
        type: 'user',
        timestamp: at(0),
        message: { role: 'user', content: 'SECRET-PROMPT fix the total' },
      },
      {
        ...base,
        uuid: `a${i}`,
        type: 'assistant',
        timestamp: at(5),
        message: {
          id: `m${i}`,
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [{ type: 'text', text: 'done' }],
          usage: { input_tokens: tokens, output_tokens: 5000 },
        },
      },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n')}\n`,
  );
}
const envOf = (home, more = {}) => ({
  PATH: process.env.PATH,
  SYSTEMROOT: process.env.SYSTEMROOT,
  TEMP: process.env.TEMP,
  TMPDIR: process.env.TMPDIR,
  TZ: 'UTC',
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, 'roaming'),
  LOCALAPPDATA: path.join(home, 'appdata'),
  BROWSER: 'none',
  CLAUDEQL_PATIENCE: process.env.CLAUDEQL_PATIENCE,
  ...more,
});

/** Starts the command and waits for its address. */
async function start(home, args = [], env = {}) {
  const p = spawn(
    process.execPath,
    [CLI, '--no-open', ...(args.includes('--port') ? [] : ['--port', String(await freePort())]), ...args],
    { env: envOf(home, env) },
  );
  running.add(p);
  const s = { p, out: '', err: '' };
  p.stdout.on('data', (d) => {
    s.out += d;
  });
  p.stderr.on('data', (d) => {
    s.err += d;
  });
  s.ended = new Promise((r) =>
    p.on('exit', (code) => {
      running.delete(p);
      s.code = code;
      r(code);
    }),
  );
  s.url = await until(
    () => /http:\/\/\S+key=\S+/.exec(s.out)?.[0] ?? (p.exitCode != null ? 'none' : ''),
    `an address, only ${s.err}`,
  );
  if (s.url === 'none') throw new Error(s.err);
  s.port = Number(/:(\d+)\//.exec(s.url)?.[1]);
  return s;
}
const run = (home, args, env = {}) =>
  spawnSync(process.execPath, [CLI, ...args], { env: envOf(home, env), encoding: 'utf8', timeout: 120000 });
/** One request as it is, with any Host. */
const ask = (port, route, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port, path: route, method, headers, agent: false }, (res) => {
      let t = '';
      res.on('data', (d) => {
        t += d;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: t }));
    });
    q.on('error', reject);
    q.end(body);
  });
/** Follows the address of the command as a browser does. Answers a get that carries the cookie. */
async function enter(s) {
  const r = await ask(s.port, new URL(s.url).pathname + new URL(s.url).search);
  assert.equal(r.status, 302, r.text);
  const cookie = r.headers['set-cookie'][0];
  const get = (route, o = {}) => ask(s.port, route, { ...o, headers: { cookie: cookie.split(';')[0], ...o.headers } });
  const json = async (route) => JSON.parse((await get(route)).text);
  return {
    first: r,
    cookie,
    get,
    json,
    settled: () =>
      until(async () => {
        const x = await json('/local/status');
        return !x.reading && x.at && x;
      }, 'the end of the reading'),
  };
}
const costOf = async (b) => (await b.json('/api/app/world?days=30')).totals.cost.now;

test('the options, and what is wrong with them in one sentence', () => {
  assert.deepEqual(readArgs([]), { port: 4340, days: 90, open: true });
  assert.equal(readArgs(['--port=5000', '--days', '7', '--no-open']).days, 7);
  assert.match(readArgs(['--port', 'x']).error, /^--port takes a number/);
  assert.match(readArgs(['--days', '900']).error, /1 to 90/);
  assert.match(readArgs(['--dayz']).error, /no option --dayz/);
  const home = makeHome(null);
  assert.match(run(home, ['--help']).stdout, /--reset/);
  assert.match(run(home, ['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
  assert.equal(fs.existsSync(path.join(home, '.claudeql')), false, 'asking makes no folder');
});

test('nothing to read: one plain sentence that says what to do', () => {
  const none = run(makeHome(null), []);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /^Claude Code has not been used on this computer yet\. .*\n$/);
  const old = makeHome(1);
  const f = path.join(old, '.claude', 'projects', 'shop', 's-0.jsonl');
  fs.utimesSync(f, new Date(Date.now() - 40 * 86400000), new Date(Date.now() - 40 * 86400000));
  assert.match(nothingToRead(path.join(old, '.claude'), 7), /in the last 7 days\. Run it with --days 90/);
  assert.equal(nothingToRead(path.join(old, '.claude'), 90), null);
  assert.equal(
    nothingToRead(path.join(makeHome(0), '.claude'), 90),
    null,
    'with no session at all the page opens, and waits',
  );
});

test('an old Node gets a sentence, not a stack', () => {
  const pre = path.join(makeHome(null), 'old.mjs');
  fs.writeFileSync(pre, "Object.defineProperty(process.versions, 'node', { value: '18.19.0' });");
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(pre).href, CLI], {
    env: envOf(homes.at(-1)),
    encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.equal(
    r.stderr,
    `${NAME} needs Node 22.13 or later, and this is 18.19.0. Get it from https://nodejs.org, then run this again.\n`,
  );
});

test('reads the history, shows it, goes on with it after a restart, and never writes to ~/.claude', async () => {
  const home = makeHome(3);
  const look = () =>
    fs
      .readdirSync(path.join(home, '.claude'), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => {
        const p = path.join(e.parentPath, e.name);
        return `${p} ${fs.statSync(p).mtimeMs} ${fs.readFileSync(p, 'utf8')}`;
      });
  const before = look();
  const s = await start(home);
  await until(() => /stops it/.test(s.out), 'the second line');
  assert.equal(s.out.trim().split('\n').length, 2, s.out);
  assert.match(s.out, /Nothing leaves this computer until you add your team\. Ctrl\+C stops it\./);
  const b = await enter(s);
  await b.settled();
  const cost = await costOf(b);
  assert.ok(cost > 0.5, `cost ${cost}`);
  assert.equal(JSON.parse((await b.get('/api/auth/state')).text).signedIn, true, 'signed in with no form');
  assert.match((await b.get('/')).text, /<html lang="en" data-local>/);
  s.p.kill();
  await s.ended;
  const t = await start(home, ['--port', String(s.port)]);
  const again = await ask(t.port, '/api/app/world?days=30', { headers: { cookie: b.cookie.split(';')[0] } });
  assert.equal(again.status, 200, 'a page left open goes on after a restart');
  assert.equal(JSON.parse(again.text).totals.cost.now, cost, 'the old numbers are there at once');
  // Something new: it comes in by itself with the next reading, and twice the same is counted once.
  const c = await enter(t);
  await c.settled();
  addSession(path.join(home, '.claude', 'projects', 'shop'), home, 0, 900000);
  before[before.findIndex((x) => x.includes('s-0.jsonl'))] = look().find((x) => x.includes('s-0.jsonl'));
  assert.equal((await c.get('/local/read', { method: 'POST' })).status, 404, 'not without the header of the page');
  assert.equal((await c.get('/local/read', { method: 'POST', headers: { 'x-claudeql': '1' } })).status, 200);
  await until(async () => (await costOf(c)) > cost + 1, 'the new session');
  assert.deepEqual(look(), before, '~/.claude is as it was');
  assert.deepEqual(fs.readdirSync(path.join(home, '.claudeql')), ['local'], 'nothing in the folder of the team plugin');
  const db = fs
    .readdirSync(path.join(home, '.claudeql', 'local'))
    .map((f) => fs.readFileSync(path.join(home, '.claudeql', 'local', f), 'latin1'))
    .join('');
  assert.ok(!db.includes('SECRET-PROMPT'), 'no prompt is kept');
});

test('no session yet: the page waits, and the first one shows by itself', async () => {
  const home = makeHome(0);
  const b = await enter(await start(home));
  assert.equal((await b.settled()).empty, true);
  assert.equal(await costOf(b), 0);
  assert.match(emptyState({ connected: true }, true), /Waiting for your first session.*It shows here by itself\./);
  addSession(path.join(home, '.claude', 'projects', 'shop'), home, 0);
  await until(async () => !(await b.json('/local/status')).empty, 'the first session');
  await until(async () => (await costOf(b)) > 0, 'its cost, which the page asks for again once all of it is in');
});

test('a large history: its last days are there first and are said to be that, and each reading is one change', async () => {
  const home = makeHome(2);
  const old = path.join(home, '.claude', 'projects', 'shop', 's-20.jsonl');
  addSession(path.dirname(old), home, 20);
  fs.truncateSync(old, 90 * 1048576); // only its size counts
  const at = new Date(Date.now() - 20 * 86400000);
  fs.utimesSync(old, at, at);
  fs.mkdirSync(path.join(home, 'local'));
  const app = createApp({
    dbFile: ':memory:',
    origin: 'http://127.0.0.1:1',
    webDir: path.join(ROOT, 'web'),
    usageDays: 100,
  });
  const user = app.db.get(
    'SELECT * FROM users WHERE id = ?',
    app.db.tx(() => app.createWorkspace('This computer', 'You')),
  );
  const said = [];
  const h = keepHistory({
    app,
    home: path.join(home, 'local'),
    claude: path.join(home, '.claude'),
    user,
    days: 90,
    onChange: () => said.push(h.status()),
  });
  assert.deepEqual([h.status().empty, h.status().part], [true, 0]);
  await h.read();
  assert.deepEqual(
    said.map((s) => [s.part, s.moves, s.first, s.empty]),
    [
      [3, 1, true, false],
      [0, 2, true, false],
    ],
  );
  await h.close();
});

test('a page that is opened while the history is read for the first time is told so', async () => {
  const home = makeHome(1);
  fs.mkdirSync(path.join(home, 'local'));
  const s = await startLocal({
    home: path.join(home, 'local'),
    claude: path.join(home, '.claude'),
    port: await freePort(),
    days: 90,
    version: '0.0.0',
    build: 'x',
  });
  const b = await enter(s);
  const says = async (reading, first) => {
    s.history.status = () => ({ reading, first });
    return /<html lang="en" (data-local[^>]*)>/.exec((await b.get('/')).text)?.[1];
  };
  assert.deepEqual(
    [await says(true, true), await says(false, true), await says(true, false)],
    ['data-local="first"', 'data-local', 'data-local'],
  );
  await s.close();
});

test('what costs more has its price here too, and a history that an older version read is read once more', async () => {
  const home = makeHome(0);
  const dir = path.join(home, 'local');
  fs.mkdirSync(dir);
  // A session of five days ago, as the last two are read again each time: an answer in fast mode, $4, and one to a prompt of 200,000 tokens, $0.10.
  const file = path.join(home, '.claude', 'projects', 'shop', 's-5.jsonl');
  addSession(path.dirname(file), home, 5);
  const [prompt, answer] = fs
    .readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const says = (id, model, usage) => ({ ...answer, uuid: id, message: { ...answer.message, id, model, usage } });
  fs.writeFileSync(
    file,
    [
      prompt,
      says('f', 'claude-opus-5-5', { output_tokens: 100000, speed: 'fast' }),
      says('l', 'claude-haiku-5-5', { input_tokens: 200000 }),
    ]
      .map((l) => `${JSON.stringify(l)}\n`)
      .join(''),
  );
  const cost = async () => {
    const s = await startLocal({
      home: dir,
      claude: path.join(home, '.claude'),
      port: await freePort(),
      days: 90,
      version: '0.0.0',
      build: 'x',
    });
    const b = await enter(s);
    await b.settled();
    const c = await costOf(b);
    await s.close();
    return Number(c.toFixed(4));
  };
  assert.equal(await cost(), 4.1);
  // As the version before left it: one price for each model, $2.02.
  const db = new DatabaseSync(path.join(dir, 'history.db'));
  db.exec(
    "UPDATE local_read SET reader = 1; UPDATE usage_models SET model = replace(replace(model, '-fast', ''), '-over-100k', '')",
  );
  db.close();
  assert.equal(await cost(), 4.1);
});

test('nothing goes out, also with the settings and token of the team plugin around', async () => {
  const home = makeHome(2);
  const hits = [];
  const team = http.createServer((q, r) => {
    hits.push(q.url);
    r.end('{}');
  });
  team.unref();
  await new Promise((r) => team.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${team.address().port}`;
  fs.writeFileSync(
    path.join(home, '.claude', 'settings.json'),
    JSON.stringify({ env: { CLAUDEQL_URL: url, CLAUDEQL_TOKEN: 'ai_team' } }),
  );
  // Every way out of Node is watched, in the reader's thread too.
  const log = path.join(home, 'out.log');
  const watch = path.join(home, 'watch.mjs');
  fs.writeFileSync(
    watch,
    `import net from 'node:net'; import dns from 'node:dns'; import dgram from 'node:dgram'; import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const no = (what) => function () { fs.appendFileSync(${JSON.stringify(log)}, what + '\\n'); throw new Error('no network'); };
    fs.appendFileSync(${JSON.stringify(log)}, 'watching\\n');
    net.Socket.prototype.connect = no('connect'); const look = dns.lookup; dns.lookup = (h, ...a) => (h === '127.0.0.1' ? look(h, ...a) : no('dns ' + h)()); dgram.createSocket = no('udp'); globalThis.fetch = no('fetch'); syncBuiltinESMExports();`,
  );
  const s = await start(home, [], {
    NODE_OPTIONS: `--import ${pathToFileURL(watch).href}`,
    CLAUDEQL_URL: url,
    CLAUDEQL_TOKEN: 'ai_team',
    CLAUDEQL_HOME: path.join(home, 'team'),
    CLAUDEQL_TRANSCRIPTS: path.join(home, 'elsewhere'),
  });
  const b = await enter(s);
  await b.settled();
  assert.ok((await costOf(b)) > 0, 'it read ~/.claude, not where the plugin was sent');
  assert.equal((await b.json('/local/status')).team, url, 'it only says where the plugin sends to');
  assert.match(
    (await b.get('/')).headers['content-security-policy'],
    /default-src 'self'.*connect-src 'self'/,
    'the page cannot send anything elsewhere',
  );
  // From its start to its end: what it would have tried late counts too.
  s.p.kill();
  await s.ended;
  const tried = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(tried.length >= 2, 'the server and the reader are watched');
  assert.deepEqual([...new Set(tried)], ['watching'], 'no connection was tried');
  assert.deepEqual(hits, []);
  assert.equal(fs.existsSync(path.join(home, 'team')), false);
  team.close();
});

test('only this browser gets in: the key, the Host, other sites', async () => {
  const home = makeHome(1);
  const s = await start(home);
  const b = await enter(s);
  assert.match(b.first.headers.location, /^\/#own=[\w-]{32}$/, 'the key leaves the address bar');
  assert.match(b.cookie, /HttpOnly; SameSite=Strict/);
  const cookie = b.cookie.split(';')[0];
  assert.equal((await ask(s.port, '/')).status, 401);
  assert.equal((await ask(s.port, '/?key=wrong')).status, 401);
  for (const route of ['/api/app/world?days=30', '/local/status', '/api/auth/state'])
    assert.equal((await ask(s.port, route)).status, 401, route);
  // DNS rebinding: the browser comes with another name.
  for (const host of ['evil.test', `evil.test:${s.port}`, `127.0.0.1.evil.test:${s.port}`, '127.0.0.1:1'])
    assert.equal((await b.get('/api/app/me', { headers: { host } })).status, 403, `host ${host}`);
  // Another site, or a page of another program on this computer (same site, other port).
  for (const headers of [
    { origin: 'https://evil.test' },
    { origin: 'http://127.0.0.1:9' },
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
  ])
    assert.equal((await b.get('/api/app/me', { headers })).status, 403, JSON.stringify(headers));
  const ok = await b.get('/api/app/me', {
    headers: { origin: `http://127.0.0.1:${s.port}`, 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(ok.status, 200);
  assert.equal(
    Object.keys(ok.headers).some((h) => h.startsWith('access-control')),
    false,
  );
  assert.equal(ok.headers['set-cookie'], undefined, 'the session inside never comes out');
  assert.equal(
    (await ask(s.port, '/local/hello', { method: 'POST', headers: { cookie } })).status,
    403,
    'the cookie is not the key of the command',
  );
  // What only a team has is not there.
  for (const route of ['/api/auth/logout', '/api/app/connections', '/api/v1/usage', '/api/app/campaigns'])
    assert.equal(
      (await b.get(route, { method: 'POST', headers: { 'x-claudeql': '1' }, body: '{}' })).status,
      404,
      route,
    );
  assert.equal((await b.get('/api/app/invite')).status, 404);
  for (const route of ['/%2e%2e/package.json', '/..%5cpackage.json', '/nothing.js'])
    assert.equal((await b.get(route)).status, 404, route);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, '.claudeql', 'local')).mode & 0o77, 0);
});

test('started twice, a port that is taken, reset, and stopping', async () => {
  const home = makeHome(1);
  const taken = http.createServer();
  await new Promise((r) => taken.listen(0, '127.0.0.1', r));
  const { port } = taken.address();
  const s = await start(home, ['--port', String(port)]);
  assert.notEqual(s.port, port);
  assert.match(s.out, new RegExp(`Port ${port} is taken\\.`));
  taken.close();
  const two = run(home, ['--no-open']);
  assert.equal(two.status, 0);
  assert.equal(two.stdout, `${NAME} runs already: ${s.url}\n`);
  assert.match(run(home, ['--reset']).stderr, /Stop it first/);
  // Killed with no word: what it left behind does not stop the next start.
  s.p.kill('SIGKILL');
  await s.ended;
  const other = path.join(home, '.claudeql', 'local', 'mine.txt');
  fs.writeFileSync(other, 'x');
  const t = await start(home, ['--reset']);
  await (await enter(t)).settled();
  assert.ok(fs.existsSync(other), 'reset takes only its own files');
  if (process.platform !== 'win32') {
    // Windows has no signal to send from here: Ctrl+C is the same handler
    t.p.kill('SIGINT');
    assert.equal(await t.ended, 0);
    assert.equal(fs.existsSync(path.join(home, '.claudeql', 'local', 'run.json')), false);
  }
});

test('/claudeql: leaves one running, says one line, and it stops by itself when nobody looks', async () => {
  const home = makeHome(1);
  // For the one that runs it is an hour later as soon as this file is there: it stops after half an hour with nobody.
  const later = path.join(home, 'later');
  const clock = `import fs from 'node:fs'; const now = Date.now;
    Date.now = () => now() + (fs.existsSync(${JSON.stringify(later)}) ? 3600000 : 0);`;
  const open = () =>
    spawnSync(process.execPath, [path.join(ROOT, 'plugin', 'scripts', 'open.mjs')], {
      env: envOf(home, { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(clock)}` }),
      encoding: 'utf8',
      timeout: 120000,
    });
  const a = open();
  assert.match(a.stdout, new RegExp(`^${NAME} is open: http://127\\.0\\.0\\.1:\\d+/\\?key=\\S+\\n$`), a.stderr);
  const file = path.join(home, '.claudeql', 'local', 'run.json');
  const { pid } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(open().stdout, a.stdout, 'the same one');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, pid);
  fs.writeFileSync(later, '');
  await until(() => !fs.existsSync(file), 'it stops by itself');
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 'its process ends');
  const cloud = spawnSync(process.execPath, [path.join(ROOT, 'plugin', 'scripts', 'open.mjs')], {
    env: envOf(home, { CLAUDE_CODE_REMOTE: 'true' }),
    encoding: 'utf8',
  });
  assert.match(cloud.stdout, /own computer/);
});

test(
  'on a Node that is too old for the app, /claudeql says so in one line',
  { skip: PLUGIN_NODE === process.execPath && 'with PLUGIN_NODE, the path of an older Node' },
  () => {
    const r = spawnSync(PLUGIN_NODE, [path.join(ROOT, 'plugin', 'scripts', 'open.mjs')], {
      env: envOf(makeHome(1)),
      encoding: 'utf8',
    });
    assert.match(r.stdout, new RegExp(`^${NAME} needs Node 22\\.13 or later, and this is [\\d.]+\\. .*\\n$`));
    assert.deepEqual([r.stderr, r.status], ['', 0]);
  },
);

test('installed by Claude Code, /claudeql starts the app of the repository the plugin came from, the new one after an update, and ends when that is removed', async () => {
  const home = makeHome(1);
  const plugins = path.join(home, '.claude', 'plugins');
  // The folders Claude Code makes: the plugin alone, and beside it the whole repository.
  const plugin = path.join(plugins, 'cache', 'claudeql', 'claudeql', '1.2.3');
  const repository = path.join(plugins, 'marketplaces', 'claudeql');
  fs.cpSync(path.join(ROOT, 'plugin'), plugin, { recursive: true });
  for (const f of JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files.concat('package.json'))
    fs.cpSync(path.join(ROOT, f), path.join(repository, f), { recursive: true });
  const open = () =>
    spawnSync(process.execPath, [path.join(plugin, 'scripts', 'open.mjs')], {
      env: envOf(home, { CLAUDEQL_LOCAL_IDLE_MS: '300000' }),
      encoding: 'utf8',
      timeout: 120000,
    }).stdout;
  const data = path.join(home, '.claudeql', 'local');
  const pid = async () => (await thereIs(data)).pid;
  const stop = async () => askToStop(await thereIs(data), data);
  assert.match(open(), new RegExp(`^${NAME} is open: http://127\\.0\\.0\\.1:\\d+/\\?key=\\S+\\n$`));
  const first = await pid();
  open();
  assert.equal(await pid(), first, 'nothing changed: the same one');
  fs.utimesSync(path.join(repository, 'web', 'app.js'), new Date(), new Date(Date.now() + 5000));
  assert.match(open(), / is open: /);
  const second = await pid();
  assert.notEqual(second, first, 'its files changed: a new one');
  const ends = (id, what) =>
    until(() => {
      try {
        process.kill(id, 0);
        return false;
      } catch {
        return true;
      }
    }, what);
  await ends(first, 'the old one ends');
  // Removed while it runs: it ends by itself, and what it read can be deleted. Windows keeps a file that is open.
  const folder = path.join(home, 'claudeql');
  fs.renameSync(repository, folder);
  await ends(second, 'the one that was removed ends');
  fs.rmSync(data, { recursive: true, maxRetries: 20 }); // Windows lets go of a file a moment after the process that had it
  // A marketplace that is a folder of this computer stays where it is.
  assert.ok(open().split('\n').includes(`The app of ClaudeQL is not here. Run ${COMMAND} in a terminal instead.`));
  fs.writeFileSync(
    path.join(plugins, 'known_marketplaces.json'),
    JSON.stringify({ claudeql: { source: { source: 'directory', path: folder }, installLocation: folder } }),
  );
  assert.match(open(), / is open: /);
  await stop();
});

test('the way to a browser on each system', () => {
  const url = 'http://127.0.0.1:1/?key=a';
  assert.deepEqual(openerFor(url, { platform: 'darwin', env: {}, release: '' }), ['open', [url]]);
  assert.equal(openerFor(url, { platform: 'win32', env: {}, release: '' })[1][1], url);
  assert.deepEqual(openerFor(url, { platform: 'linux', env: { DISPLAY: ':0' }, release: '' }), ['xdg-open', [url]]);
  assert.equal(
    openerFor(url, { platform: 'linux', env: {}, release: '' }),
    null,
    'no screen: the address is said instead',
  );
  assert.equal(openerFor(url, { platform: 'linux', env: { DISPLAY: ':0', SSH_CONNECTION: 'x' }, release: '' }), null);
});

test('days and sessions go in whole, in calls that fit', () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ day: `d${i % 5}`, x: 'y'.repeat(100) }));
  const runs = Array.from({ length: 30 }, (_, i) => ({ session: `s${i % 6}` }));
  const p = packs(rows, runs, { bytes: 2500, most: 10 });
  assert.equal(p.rows.flat().length, 50);
  assert.equal(p.runs.flat().length, 30);
  for (const d of ['d0', 'd4']) assert.equal(p.rows.filter((l) => l.some((r) => r.day === d)).length, 1);
  for (const l of p.runs) assert.ok(l.length <= 10);
});

test('the app alone: no page, search entry or button of a team', () => {
  assert.equal(allowed('GET', '/api/app/world'), true);
  assert.equal(allowed('POST', '/api/app/workspace'), false);
  for (const p of ['campaigns', 'c', 'new', 'team', 'person', 'welcome', 'join']) {
    assert.equal(hasPage(p, true), false, p);
    assert.equal(hasPage(p, false), true);
  }
  const nodes = [
    { id: 'usage', kids: ['project/a'] },
    { id: 'project/a', kids: [] },
    { id: 'campaigns', kids: ['campaigns/x'] },
    { id: 'campaigns/x', kids: [] },
    { id: 'team', kids: [] },
    { id: 'views', kids: [] },
  ];
  const g = graphHere(
    {
      nodes,
      byId: new Map(),
      links: [
        { a: 'project/a', b: 'campaigns/x' },
        { a: 'usage', b: 'project/a' },
      ],
      days: 30,
    },
    true,
  );
  assert.deepEqual([...g.byId.keys()], ['usage', 'project/a', 'views']);
  assert.equal(g.links.length, 1);
  assert.equal(g.byId.get('views').away, true, 'no island for views while there is none');
  const withViews = (...names) => {
    const list = names.map((label) => ({ id: `views/${label}`, label, kids: [] }));
    const all = [{ id: 'views', kids: list.map((n) => n.id) }, ...list];
    return graphHere({ nodes: all, byId: new Map(all.map((n) => [n.id, n])), links: [] }, true).byId.get('views').away;
  };
  assert.equal(withViews('Overview'), true, 'nor while there is only the one that the app makes by itself');
  assert.equal(withViews('Overview', 'What my skills cost'), false, 'with the first of one’s own it is there');
  assert.equal(withViews('What my skills cost'), false);
  assert.deepEqual(
    entriesHere(
      [
        { group: 'Actions', action: 'out' },
        { group: 'Actions', href: '#/new' },
        { group: 'Go to', href: '#/home/team' },
        { group: 'Go to', href: '#/sessions' },
      ],
      true,
    ).map((e) => e.href),
    ['#/sessions'],
  );
  assert.deepEqual([opensAt(''), opensAt('#/sessions'), opensAt('#/home')], ['#/home/usage', null, null]);
  const n = noteHere(
    {
      buttons: [
        { label: 'Why', prompt: 'x' },
        { label: 'Details', href: '#/home' },
      ],
      menu: [{ prompt: 'x' }, null, { label: 'Sessions', href: '#/sessions' }, null, { href: '#/person/1' }],
    },
    true,
  );
  assert.deepEqual([n.buttons.length, n.menu.length], [1, 1]);
});

test('the first screen: what the number is, and what is worth a look, which comes a moment later', async () => {
  const s = { show: 'cost', before: false, days: 30 };
  const node = { id: 'usage' };
  const map = { world: {}, days: 30, graph: null };
  const note = {
    text: 'Data to 3 May',
    buttons: [{ label: 'Why', prompt: 'x' }],
    lists: [
      { title: 'Costs most', rows: [{}] },
      { title: '', rows: [{ label: 'Sessions' }] },
    ],
  };
  const first = noteFirst(note, node, { map, s }, true);
  assert.equal(first.text, 'Data to 3 May', 'what the number is stands beside it (notes.mjs)');
  assert.deepEqual(
    first.lists.map((l) => [l.title, l.wait ?? 0]),
    [
      ['Costs most', 0],
      ['', 0],
      ['Worth a look', 1],
    ],
    'it comes a moment later: no list stands under it',
  );
  assert.equal(noteFirst({ ...note, text: '' }, node, { map, s }, true).text, '', 'nothing more to say, no line');
  READ.part = 3;
  assert.equal(first.text && noteFirst(note, node, { map, s }, true).text, 'The last 3 days so far. Data to 3 May');
  assert.equal(
    noteFirst({ ...note, text: '' }, node, { map, s }, true).text,
    'The last 3 days so far',
    'while the rest is read',
  );
  // A team has the same place for it, and no reading of one computer.
  const ours = noteFirst(note, node, { map, s }, false);
  assert.deepEqual([ours.lists, ours.text], [first.lists, 'Data to 3 May']);
  READ.part = 0;
  // Of a week nothing is asked.
  const week = noteFirst(note, node, { map, s: { ...s, days: '2026-05-04' } }, false);
  assert.deepEqual([week.lists, week.ask], [note.lists, null]);
  // Who has one project starts in it (startPlace, below): the question of the price stands there too.
  const shop = { id: 'project/shop', now: 5 };
  const one = {
    ...map,
    graph: {
      byId: new Map([
        ['usage', { kids: [shop.id] }],
        [shop.id, shop],
      ]),
    },
  };
  assert.deepEqual(noteFirst(note, shop, { map: one, s }, true).ask, {
    label: 'What if Claude cost twice as much?',
    href: '#/home/usage?days=30&price=2',
  });
  assert.equal(noteFirst(note, { ...shop, now: 0 }, { map: one, s }, true).ask, null, 'nothing to ask about');
  assert.equal(noteFirst(note, shop, { map: one, s }, false), note, 'a team starts at all of the usage');
  for (const [at, ctx] of [
    [{ id: 'project/a' }, { map, s }],
    [node, { map, s: { ...s, show: 'failures' } }],
    [node, { map, s: { ...s, show: 'people' } }],
  ])
    assert.equal(noteFirst(note, at, ctx, true).lists, note.lists, 'another place or lens keeps its lists');

  // The same figures are read once, and a failure leaves no empty head behind.
  let asked = 0;
  const next = async () => {
    asked += 1;
    throw new Error('no answer');
  };
  const none = { asked: [], followups: false };
  assert.deepEqual(
    [await thoughts(node, { map, s }, next, true), await thoughts(node, { map, s }, next, true), asked],
    [none, none, 1],
  );
  // One for a team, whose note says more; three for one person alone.
  const line = (fact) => ({ kind: 'server', fact, win: 'b', href: '#/c' });
  const said = async (local, away = {}) => {
    const lines = ['a', 'c', 'd', 'e'].map(line);
    Object.assign(lines[0], away);
    const found = async () => ({ lines, followups: true });
    const p = await thoughts(node, { map: { ...map, world: {} }, s }, found, local);
    return [p.asked.map((r) => [r.label, r.text, r.href]), p.followups];
  };
  const row = (fact) => [fact, 'b', '#/c'];
  assert.deepEqual(await said(false), [[row('a')], true]);
  assert.deepEqual(await said(false, { cut: null }), [[row('a'), row('c')], true], 'what runs away takes no place');
  assert.deepEqual(await said(true), [[row('a'), row('c'), row('d')], true]);
  assert.equal(thoughts({ id: 'usage/api' }, { map, s }, next, false), null);
});

test('opened with no address, it starts where there is something to see; a place or a period one chose stays', () => {
  const to = '2026-06-30';
  const at = (last, days = 30, projects = ['shop', 'docs']) => {
    const thing = (name) => ({ kind: 'project', name, now: 5, before: 0, unit: 'usd' });
    const world = indexWorld({
      from: periodRange(days, to).from,
      to,
      firstDay: '2026-04-05',
      lastDay: last,
      projects,
      things: [],
      totals: { cost: { now: 5, before: 0 } },
      byKind: {},
    });
    return {
      days,
      world,
      graph: graphOf({ world: { ...world, byKind: { ...world.byKind, project: projects.map(thing) } }, days }),
    };
  };
  assert.deepEqual(
    startPlace(at('2026-05-21'), '#/home/usage', true),
    { hash: '#/home/usage', days: 90 },
    'after a quiet month',
  );
  assert.deepEqual(startPlace(at('2026-06-20', 7), '#/home', true), { hash: '#/home', days: 30 });
  assert.equal(startPlace(at('2026-06-29'), '#/home/usage', true), null, 'there is work in it');
  assert.equal(startPlace(at('2026-05-21'), '#/home/usage?days=30', true), null, 'one chose it');
  assert.equal(startPlace(at('2026-05-21'), '#/home/usage', false), null);
  assert.equal(
    startPlace({ days: 30, world: { from: '2026-06-01', to, firstDay: null, lastDay: null } }, '#/home/usage', true),
    null,
    'no work at all: the page waits',
  );
  const one = at('2026-06-29', 30, ['shop']);
  assert.deepEqual(
    startPlace(one, '#/home/usage', true),
    { hash: '#/home/project/shop?days=30', days: 30 },
    'the only project is open',
  );
  for (const hash of ['#/home/usage?days=30', '#/home']) assert.equal(startPlace(one, hash, true), null, hash);
  for (const part of [3, null]) {
    READ.part = part;
    assert.equal(startPlace(one, '#/home/usage', true), null, 'there may be more of them in the rest');
  }
  READ.part = 0;
});

// ---------- from here to the graph of a team ----------

const ONCE = { error: 'This link works once, for 30 minutes.' };
const wordOf = (address) => /&word=([\w-]{32})$/.exec(address)[1];

/** The window at that first address, as the app sees it when it starts. */
function pageOf(address) {
  const kept = new Map();
  const { hash } = new URL(address, 'http://127.0.0.1');
  const page = {
    location: { hash },
    history: { replaceState: (a, b, to) => (page.at = to) },
    localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
  };
  keepOwn(page);
  return page;
}

test('what only the page knows leaves its address and stays in the browser, or the way to a team is the command', () => {
  const page = pageOf('/#own=abc');
  assert.deepEqual([page.at, startHref(page)], ['/', '/local/start?own=abc']);
  assert.equal(pageOf('/#/home').at, undefined, 'any other address stays');
  const blocked = {
    location: { hash: '#own=abc' },
    history: page.history,
    get localStorage() {
      throw new Error('blocked');
    },
  };
  keepOwn(blocked);
  assert.equal(startHref(blocked), '/local/start?own=');
});

test('of two tabs that press "Connect" at once one connects, and both open the graph', async () => {
  const good = `${new URL(START_URL).host}/c/${'a1'.repeat(16)}`;
  const ran = [];
  const ends = [];
  const run = (address) => {
    ran.push(address);
    return new Promise((r) => ends.push(r));
  };
  const end = (said) => ends.splice(0).forEach((r) => r(said));
  const door = doorOf(4340, { run });
  const word = () => wordOf(door.start());
  const both = [door.connect(good, word()), door.connect(good.replace('a1', 'b2'), word())];
  end(null);
  const to = `${new URL(START_URL).origin}/#/home`;
  assert.deepEqual(await Promise.all(both), [{ to }, { to }]);
  assert.deepEqual(ran, [good]);
  const next = door.connect(good, word());
  end('It does not answer.');
  assert.equal((await next).error, 'It does not answer.', 'and the next one runs again');
});

test('the word of "Start free" is good once, for 30 minutes, and for the app it opened', async () => {
  const { host } = new URL(START_URL);
  const good = `${host}/c/${'a1'.repeat(16)}`;
  const ran = [];
  let now = 0;
  let fails = null;
  const door = doorOf(4340, {
    now: () => now,
    run: async (address) => {
      ran.push(address);
      return fails;
    },
  });
  const word = () => wordOf(door.start());
  assert.ok(door.start().startsWith(`${START_URL}?here=4340&word=`));
  for (const wrong of ['x'.repeat(32), '', null]) assert.deepEqual(await door.connect(good, wrong), ONCE, wrong);
  const late = word();
  now += 30 * 60000;
  assert.deepEqual(await door.connect(good, late), ONCE, 'half an hour later');
  for (const other of [
    good.replace(host, 'evil.test'),
    good.replace(host, `${host}.evil.test`),
    good.replace(host, `${host}:444`),
    `http://${good}`,
    `me@${good}`,
    `--${good}`,
    `${good}/more`,
    good.slice(0, -1),
    host,
    null,
  ]) {
    const w = word();
    assert.deepEqual(await door.connect(other, w), ONCE, other);
    assert.deepEqual(await door.connect(good, w), ONCE, 'and the word is gone');
  }
  assert.deepEqual(ran, [], 'nothing ran');

  const [one, two] = [word(), word()];
  now += 30 * 60000 - 1;
  assert.deepEqual(await door.connect(good, two), { to: `${new URL(START_URL).origin}/#/home` });
  assert.deepEqual(await door.connect(good, two), ONCE, 'a second time');
  fails = 'It does not answer.';
  // Only what went wrong: a command with this address would be told that it was used. "Try again" leads to a new one, and to the command.
  assert.deepEqual(await door.connect(good, one), { error: fails });
  assert.deepEqual(ran, [good, good]);
});

test('"Connect" on the page of the team: this computer is in its graph, by a POST of its own page alone', async () => {
  const team = await startServer();
  try {
    const lead = client(team.origin);
    await signUp(lead, team.origin, undefined, { deploy: false });
    const made = async () => (await lead.post('/api/app/connect')).data.address;
    const home = makeHome(2);
    const settings = path.join(home, '.claude', 'settings.json');
    // PATH: the real Claude Code of this computer is not asked to add the plugin.
    // The page has its answer before the command is through: that goes on with the plugin, and writes the settings once more.
    const through = path.join(home, 'through');
    const tell = `import fs from 'node:fs';
      if (process.argv.includes('connect')) process.on('exit', () => fs.writeFileSync(${JSON.stringify(through)}, ''));`;
    const s = await start(home, [], {
      CLAUDEQL_START_URL: `${team.origin}/#/welcome`,
      PATH: home,
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(tell)}`,
    });
    const b = await enter(s);
    const page = pageOf(b.first.headers.location);
    const begin = async () => (await b.get(startHref(page))).headers.location;
    assert.equal((await ask(s.port, startHref(page))).status, 401);
    // The browser gives the cookie to every port of this computer. A program that has it, and only it, gets no word.
    for (const route of ['/local/start', '/local/start?own=', `/local/start?own=${'x'.repeat(32)}`])
      assert.equal((await b.get(route)).headers.location, `${team.origin}/#/welcome`, route);
    const read = await Promise.all(['/', '/local/status', '/api/app/me'].map((r) => b.get(r)));
    const own = page.localStorage.getItem('cq_own');
    assert.ok(
      !read.some((r) => (r.text + JSON.stringify(r.headers)).includes(own)),
      'and nothing it can read says more',
    );
    const out = await begin();
    assert.equal(out, `${team.origin}/#/welcome?here=${s.port}&word=${wordOf(out)}`);
    const asked = (address, address2) => `?${new URLSearchParams({ connect: address, word: wordOf(address2) })}`;
    const link = asked(await made(), out);

    // The link as a browser follows it from another site, without the cookie: the page loads once more from here, and that is all.
    const site = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
    const again = (to) => `<!DOCTYPE html><meta http-equiv="refresh" content="0;url=/${to}">`;
    assert.equal((await ask(s.port, `/${link}`, { headers: site })).text, again(link.replace('&', '&amp;')));
    assert.equal(
      (await ask(s.port, '/?connect="><script>x</script>', { headers: site })).text,
      again('?connect=%22%3E%3Cscript%3Ex%3C/script%3E'),
    );
    assert.match((await b.get(`/${link}`, { headers: site })).text, /<html lang="en" data-local/);
    const post = (headers) => b.get(`/local/connect${link}`, { method: 'POST', headers });
    const mine = { 'x-claudeql': '1' };
    assert.equal((await b.get(`/local/connect${link}`, { headers: mine })).status, 404, 'a GET changes nothing');
    assert.equal((await post({})).status, 404, 'not without the header of the page');
    assert.equal((await post({ ...mine, cookie: '' })).status, 401, 'another browser');
    for (const from of [{ origin: team.origin }, { origin: 'http://127.0.0.1:9' }, site])
      assert.equal((await post({ ...mine, ...from })).status, 403, JSON.stringify(from));
    assert.equal(fs.existsSync(settings), false, 'nothing ran');
    assert.equal((await b.json('/local/status')).team, null);

    const connect = async (q) =>
      JSON.parse((await b.get(`/local/connect${q}`, { method: 'POST', headers: mine })).text);
    assert.deepEqual(await connect(link), { to: `${team.origin}/#/home` });
    assert.ok((await lead.get('/api/app/world?days=30')).data.totals.cost.now > 0.5, 'its last 30 days are there');
    assert.equal((await b.json('/local/status')).team, team.origin, 'and the row says "Open your team"');
    assert.deepEqual(await connect(link), ONCE);

    await until(() => fs.existsSync(through), 'the end of the command');
    fs.writeFileSync(settings, '{ not json');
    const no = await connect(asked(await made(), await begin()));
    assert.match(no.error, /settings\.json is not valid JSON\. Correct it first: nothing was changed\.$/);
  } finally {
    await team.close();
  }
});

test('"Open your team" knows the address the plugin sends to: where that is for agents alone, it leads on to the app', async () => {
  const team = await startServer({ apiUrl: 'http://127.0.0.1:1' });
  try {
    const at = (p) => fetch(team.origin.replace('localhost', '127.0.0.1') + p, { redirect: 'manual' });
    const r = await at('/');
    assert.deepEqual([r.status, r.headers.get('location')], [302, team.origin]);
    assert.equal((await at('/app.js')).status, 404);
  } finally {
    await team.close();
  }
});
