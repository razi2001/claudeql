// Test helpers: a stand-in for Clerk, a server on a random port, a cookie-keeping client, a plugin runner and transcripts.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from '../server/app.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..');
/** The Node that runs the plugin and the connect command. A team's computer needs 18.17, the server 22.13: PLUGIN_NODE=<path of an older node> tries it. */
export const PLUGIN_NODE = process.env.PLUGIN_NODE || process.execPath;

// The tests can run inside Claude Code, on a connected computer, behind a proxy or from a git hook: nothing of that reaches
// what they start.
for (const k of Object.keys(process.env))
  if (
    /^(CLAUDE|ANTHROPIC_|OTEL_)|^(https?|all|no)_proxy$|^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|PREFIX)$/i.test(
      k,
    )
  )
    delete process.env[k];
/**
 * The plugin gives up on a server after a few seconds, so that it never holds Claude up. Here that would only say that this
 * computer is busy: it waits 20 times as long (plugin/lib/patience.mjs). A test about giving up says AS_USUAL.
 */
process.env.CLAUDEQL_PATIENCE = '20';
/** The plugin's own limits, as people have them. */
export const AS_USUAL = { CLAUDEQL_PATIENCE: '1' };

/**
 * For hooks whose server never answers. Each limit they give a call is over at once, and is written down: env goes to the
 * hooks, waited() gives the limits in milliseconds. So a test sees how long they would wait, and not how fast this computer is.
 */
export function skipWaits() {
  const dir = tempDir();
  const file = path.join(dir, 'skip.cjs').replaceAll('\\', '/');
  const log = path.join(dir, 'waited');
  fs.writeFileSync(log, '');
  // Not in the sender that the hook starts in the background: nobody waits for that one.
  fs.writeFileSync(
    file,
    `if (/hook\\.mjs$/.test(process.argv[1])) {
      const { readFileSync, appendFileSync } = require('node:fs');
      const log = ${JSON.stringify(log)};
      const now = Date.now;
      // The clock goes on from where the hook before left it.
      let ahead = readFileSync(log, 'utf8').split('\\n').reduce((n, ms) => n + Number(ms), 0);
      Date.now = () => now() + ahead;
      AbortSignal.timeout = (ms) => {
        const c = new AbortController();
        setTimeout(() => {
          ahead += ms;
          appendFileSync(log, ms + '\\n');
          c.abort(new DOMException('too late', 'TimeoutError'));
        }, 50);
        return c.signal;
      };
    }`,
  );
  return {
    env: { ...AS_USUAL, NODE_OPTIONS: `--require "${file}"` },
    waited: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(Number),
  };
}

/** Waits for what is promised, however long this computer takes. After two minutes it will not come any more. */
export async function until(promised, what) {
  for (const end = Date.now() + 120000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const v = await promised();
    if (v) return v;
  }
  throw new Error(`never: ${what}`);
}

let port = 5120 + (process.pid % 300) * 20;
/**
 * A port that nobody has. It is below those that the system gives to whoever asks for any one: no other test gets it in the
 * moment before it is used.
 */
export async function freePort() {
  for (;;) {
    port += 3; // a start that finds it taken looks at the next ones
    const s = http.createServer();
    const free = await new Promise((r) => {
      s.once('error', () => r(false));
      s.listen(port, '127.0.0.1', () => r(true));
    });
    if (free) return new Promise((r) => s.close(() => r(port)));
  }
}
/**
 * Waits until no other day (UTC) begins in the next minute and a half: what was made on one day has other figures on the next.
 * turn: what changes, when that is more than the day.
 */
export const awayFromMidnight = (turn = (t) => t.toISOString().slice(0, 10)) =>
  until(() => turn(new Date()) === turn(new Date(Date.now() + 90000)), 'the next day');

// A stand-in for Clerk: one signing key, and session tokens made with it.
const CLERK_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
export const fakeClerk = {
  key: 'pk_test_x',
  host: 'clerk.test',
  issuer: 'https://clerk.test',
  jwks: { keys: [{ ...CLERK_KEYS.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] },
};
/** A session token as Clerk would sign it for `sub`. `claims` adds or overrides, `key` signs with another key. */
export function clerkToken(sub, claims = {}, { key = CLERK_KEYS.privateKey, kid = 'k1' } = {}) {
  const t = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: 'RS256', typ: 'JWT', kid })}.${b64({ sub, iss: fakeClerk.issuer, iat: t, nbf: t - 5, exp: t + 60, ...claims })}`;
  return `${data}.${crypto.sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`;
}
/** Signs a Clerk person in here: body is what the page sends (workspaceName, inviteCode, name). */
export const enter = (c, sub, body = {}, claims = {}) =>
  c.post('/api/auth/clerk', body, { authorization: `Bearer ${clerkToken(sub, claims)}` });

export async function startServer(opts = {}) {
  const server = http.createServer();
  server.keepAliveTimeout = 65000; // as server/index.mjs: a client that uses its connection again must not find it closed
  await new Promise((r, no) => {
    server.once('error', no);
    server.listen(0, r);
  });
  const origin = `http://localhost:${server.address().port}`;
  // slowAnswer: no answer is kept for later, as a test writes and reads faster than a person (server/kept.mjs).
  const app = createApp({
    dbFile: ':memory:',
    origin,
    clerk: fakeClerk,
    invites: true,
    slowAnswer: Infinity,
    webDir: path.join(ROOT, 'web'),
    ...opts,
  });
  server.on('request', app.handle);
  return { origin, app, close: () => new Promise((r) => server.close(r)) };
}

export function client(origin) {
  let cookie = '';
  async function req(method, route, body, headers = {}) {
    const res = await fetch(origin + route, {
      method,
      headers: { 'content-type': 'application/json', 'x-claudeql': '1', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {}
    return {
      status: res.status,
      data,
      text,
      type: res.headers.get('content-type'),
      disposition: res.headers.get('content-disposition'),
    };
  }
  return { get: (r, h) => req('GET', r, undefined, h), post: (r, b = {}, h) => req('POST', r, b, h) };
}

/** Creates a workspace and deploys its starter campaign, which starts paused. `deploy: false` leaves it as a new workspace is. */
export async function signUp(
  c,
  origin,
  sub = `user_${crypto.randomBytes(6).toString('hex')}`,
  { workspaceName = 'Acme', name = 'Adam', deploy = true } = {},
) {
  const r = await enter(c, sub, { workspaceName, name });
  if (deploy && r.data.ok)
    for (const x of (await c.get('/api/app/campaigns?days=7')).data.campaigns)
      await c.post(`/api/app/campaigns/${x.id}`, { active: true });
  return r;
}

/** A campaign as a team makes one: five questions and two measures, on every task. */
const EVERY_TASK = [
  { type: 'question', text: 'Did you have everything you needed to finish this task?', kind: 'yes_no', good: 'yes' },
  { type: 'question', text: 'What information or doc was missing, if any?', kind: 'text', problems: true },
  { type: 'question', text: 'What slowed you down the most?', kind: 'text', problems: true },
  { type: 'question', text: 'Was the request clear on the first read?', kind: 'yes_no', good: 'yes' },
  { type: 'question', text: 'Which skill, doc or file helped you the most?', kind: 'text' },
  { type: 'measure', metric: 'tokens' },
  { type: 'measure', metric: 'minutes' },
];
/** Puts it, turned on, in the place of what a workspace starts with. */
export async function everyTask(c) {
  for (const x of (await c.get('/api/app/campaigns?days=7')).data.campaigns)
    await c.post(`/api/app/campaigns/${x.id}/delete`);
  return (await c.post('/api/app/campaigns', { name: 'Every task', active: true, items: EVERY_TASK })).data.id;
}

export const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-test-'));

/** Runs the plugin hook as Claude Code would. */
export function runHook(stdin, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(PLUGIN_NODE, [path.join(ROOT, 'plugin', 'scripts', 'hook.mjs')], {
      env: {
        ...process.env,
        CLAUDEQL_URL: '',
        CLAUDEQL_TOKEN: '',
        CLAUDEQL_HOME: env.CLAUDEQL_HOME ?? tempDir(), // never the ~/.claudeql of who runs the tests
        CLAUDEQL_SETTINGS: path.join(ROOT, 'test', 'no-settings.json'),
        CLAUDEQL_TRANSCRIPTS: path.join(ROOT, 'test', 'no-transcripts'),
        ...env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('exit', (code) =>
      resolve({
        code,
        out,
        err,
        json: (() => {
          try {
            return JSON.parse(out);
          } catch {
            return null;
          }
        })(),
      }),
    );
    child.stdin.end(JSON.stringify(stdin));
  });
}

/** Talks to the claudeql tool over stdio as Claude Code does: one JSON-RPC message per line. */
export function mcp(env = {}) {
  const child = spawn(PLUGIN_NODE, [path.join(ROOT, 'plugin', 'scripts', 'mcp.mjs')], {
    env: {
      ...process.env,
      CLAUDEQL_URL: '',
      CLAUDEQL_TOKEN: '',
      CLAUDEQL_HOME: env.CLAUDEQL_HOME ?? tempDir(),
      CLAUDEQL_SETTINGS: path.join(ROOT, 'test', 'no-settings.json'),
      ...env,
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiting = new Map();
  let buf = '';
  let next = 1;
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      waiting.get(msg.id)?.(msg);
    }
  });
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  return {
    request,
    tool: async (name, args) => (await request('tools/call', { name, arguments: args })).result,
    close: () => child.kill(),
  };
}

/** A transcript file with the line shapes Claude Code writes. cwd: the folder the session works in, as each line says it. */
export function transcript(file, sessionId = 's1', cwd = '/work/app') {
  const base = () => ({ sessionId, cwd, timestamp: new Date().toISOString() });
  const add = (o) => fs.appendFileSync(file, `${JSON.stringify({ ...base(), ...o })}\n`);
  const id = () => crypto.randomBytes(4).toString('hex');
  return {
    prompt: (text) => add({ type: 'user', message: { role: 'user', content: text } }),
    say: (text) => add({ type: 'assistant', message: { id: id(), content: [{ type: 'text', text }] } }),
    tool: (name, input = {}) =>
      add({ type: 'assistant', message: { id: id(), content: [{ type: 'tool_use', id: id(), name, input }] } }),
    /** What Claude Code writes when the person types /name. */
    command: (name) =>
      add({
        type: 'user',
        message: {
          role: 'user',
          content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>`,
        },
      }),
    /** A tool result that failed, as Claude Code writes it back to the agent. */
    error: (text) =>
      add({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id(), content: text, is_error: true }] },
      }),
    interrupt: () =>
      add({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] },
      }),
    /** Any line, to set a timestamp or token usage. */
    raw: add,
  };
}

/** Runs the daily usage sender the way the session-start hook starts it, and waits for it. */
export function runUsage(env = {}) {
  return new Promise((resolve) => {
    const child = spawn(PLUGIN_NODE, [path.join(ROOT, 'plugin', 'scripts', 'usage.mjs')], {
      env: {
        ...process.env,
        CLAUDEQL_HOME: env.CLAUDEQL_HOME ?? tempDir(),
        CLAUDEQL_SETTINGS: path.join(ROOT, 'test', 'no-settings.json'),
        CLAUDEQL_DEBUG: '1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.on('exit', (code) => resolve({ code, err }));
  });
}

/** A server of its own with one person signed in and one machine connected. send posts that machine's usage. */
export async function workspace(opts = {}) {
  const srv = await startServer(opts);
  const web = client(srv.origin);
  await signUp(web, srv.origin);
  const { id, token } = (await web.post('/api/app/connections', { label: 'Test' })).data;
  const auth = { authorization: `Bearer ${token}` };
  return { srv, web, auth, connection: id, send: (body) => client(srv.origin).post('/api/v1/usage', body, auth) };
}
