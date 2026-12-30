// What leaves a machine, shown instead of promised.
//
//   npm run proof              a made-up session, the real plugin, and every byte it sent
//   npm run proof -- --all     also prints each request, whole
//
// It makes an empty home folder with one made-up session of Claude Code in it, starts a server on this computer, puts a
// recorder between the two, and runs the plugin as Claude Code does: a stop, a question, an answer, the usage. Then it
// looks for the contents of the session in what the recorder kept. It never reads your own ~/.claude. It ends with 1 if
// something got out.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { createApp } from '../server/app.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const HOST = '127.0.0.1';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-proof-'));
const work = path.join(home, 'clients', 'northwind', 'checkout');

// What is in the session. The left word is what the table calls it.
const PRIVATE = {
  'What you typed': 'refund order 8841',
  "Claude's reply": 'The rounding was wrong',
  'Code it wrote': 'const REFUND_LIMIT = 4200',
  'File it edited': 'src/billing/refund.ts',
  'Command it ran': 'psql -h db.northwind',
  'What came back': 'relation "refunds" does not exist',
  'The folder': 'northwind',
  'A key in an answer': 'sk-made-up-0123456789abcdef',
  'An email in an answer': 'kim@northwind.example',
};
const SENT = {
  Project: 'checkout',
  Skill: 'fix-flaky-tests',
  'MCP server': 'linear',
  Model: 'claude-opus-5-5',
  "The agent's answer": 'Suite needs a database',
  Tokens: '267240',
};

// ---------- the server, and the recorder in front of it ----------

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => resolve(server.address().port));
  });
const base = Number(process.env.PORT) || 0;
const inner = http.createServer((req, res) => app.handle(req, res));
const innerPort = await listen(inner, base && base + 1);
const app = createApp({
  dbFile: ':memory:',
  origin: `http://${HOST}:${innerPort}`,
  devLogin: true,
  webDir: path.join(ROOT, 'web'),
});

const requests = [];
const recorder = http.createServer(async (req, res) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  const raw = Buffer.concat(parts);
  const body = req.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(raw) : raw;
  const { authorization, ...headers } = req.headers; // the token of this machine; everything else is kept
  requests.push({
    method: req.method,
    url: req.url,
    headers,
    body: body.toString('utf8'),
    bytes: raw.length + req.url.length,
  });
  const r = await fetch(`http://${HOST}:${innerPort}${req.url}`, {
    method: req.method,
    headers: { authorization, 'content-type': 'application/json' },
    body: raw.length ? body : undefined,
  });
  res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
});
const url = `http://${HOST}:${await listen(recorder, base)}`;

let cookie = '';
async function web(route, body = {}) {
  const res = await fetch(`http://${HOST}:${innerPort}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-claudeql': '1', cookie },
    body: JSON.stringify(body),
  });
  cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const data = await res.json();
  if (!res.ok) throw new Error(`${route}: ${data.error}`);
  return data;
}

// ---------- the made-up session ----------

fs.mkdirSync(work, { recursive: true });
const lines = [];
let n = 0;
const began = Date.now() - 240000;
const line = (o) => lines.push({ cwd: work, timestamp: new Date(began + n * 15000).toISOString(), ...o });
const agent = (content) =>
  line({
    type: 'assistant',
    message: {
      id: `msg_${++n}`,
      model: SENT.Model,
      usage: {
        input_tokens: 40,
        output_tokens: 900,
        cache_read_input_tokens: 41000,
        cache_creation_input_tokens: 2600,
      },
      content: [content],
    },
  });
const tool = (name, input, result, failed = false) => {
  agent({ type: 'tool_use', id: `t${n}`, name, input });
  line({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: `t${n - 1}`, content: result, is_error: failed }],
    },
  });
};
line({ type: 'user', message: { role: 'user', content: `Please ${PRIVATE['What you typed']}.` } });
tool('Skill', { skill: SENT.Skill }, 'Launching skill');
// An agent that is not careful: its whole command stands where only the name of a skill belongs.
tool('Skill', { skill: `${SENT.Skill} ${PRIVATE['What you typed']}` }, 'Unknown skill', true);
tool('mcp__linear__get_issue', { id: 'PAY-12' }, PRIVATE['What you typed']);
tool(
  'Edit',
  {
    file_path: path.join(work, ...PRIVATE['File it edited'].split('/')),
    old_string: 'x',
    new_string: PRIVATE['Code it wrote'],
  },
  'ok',
);
tool('Bash', { command: PRIVATE['Command it ran'] }, PRIVATE['What came back'], true);
agent({ type: 'text', text: PRIVATE["Claude's reply"] });

/** Writes it down as the only session there is, and gives its file. */
function write(sessionId) {
  const folder = path.join(home, '.claude', 'projects', '-clients-northwind-checkout');
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${sessionId}.jsonl`);
  fs.writeFileSync(file, lines.map((l) => `${JSON.stringify({ sessionId, ...l })}\n`).join(''));
  return file;
}

// ---------- the real plugin, started as Claude Code starts it ----------

// A home of its own, and none of the settings of the Claude Code this may run in.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|OTEL)/i.test(k)));
Object.assign(env, {
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, 'appdata'),
  LOCALAPPDATA: path.join(home, 'appdata'),
  XDG_CONFIG_HOME: path.join(home, 'appdata'),
  CLAUDEQL_PATIENCE: '20', // on a busy computer too the plugin waits for its server: this shows what is sent, not when
});

// Every address the plugin tries to reach is written down before it connects, also one that does not answer: a request
// that goes around the recorder shows here.
const dialled = path.join(home, 'dialled.txt');
const watch = `import net from 'node:net'; import fs from 'node:fs';
const go = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : typeof a[0] === 'object' ? a[0] : { port: a[0], host: a[1] };
  fs.appendFileSync(${JSON.stringify(dialled)}, (o.path ?? (o.host ?? 'localhost') + ':' + o.port) + '\\n');
  return go.apply(this, a);
};`;
env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(watch)}`;

const run = (script, extra, input) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'plugin', 'scripts', script)], {
      env: { ...env, ...extra },
      cwd: home,
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.on('exit', () => resolve(out));
    child.stdin.end(input ?? '');
  });

let shown = false;
try {
  await web('/api/auth/dev-login');
  const { token } = await web('/api/app/connections', { label: 'Laptop' });
  await web('/api/app/campaigns', {
    name: 'tests before done',
    active: true,
    targets: { everyone: true },
    items: [
      {
        type: 'question',
        text: 'Did you run the tests before you stopped?',
        kind: 'yes_no',
        good: 'yes',
        conditions: [{ f: 'files', v: 'src/**' }],
      },
    ],
  });
  const cfg = { CLAUDEQL_URL: url, CLAUDEQL_TOKEN: token };

  // The plugin does not hold Claude up for a server that takes 3 seconds. On a very busy computer that happens here too:
  // then it starts over, as another session, because a task is asked about only once.
  let stop, ticket;
  for (let i = 1; !ticket && i <= 3; i += 1) {
    const id = `00000000-0000-4000-8000-00000000000${i}`;
    // In a folder of its own: what the plugin sends in the background may still write in the one from before.
    env.CLAUDEQL_HOME = path.join(home, `.claudeql-${i}`);
    requests.length = 0;
    stop = { hook_event_name: 'Stop', session_id: id, transcript_path: write(id), cwd: work, stop_hook_active: false };
    const held = JSON.parse((await run('hook.mjs', cfg, JSON.stringify(stop))) || '{}');
    ticket = /ticket "([^"]+)"/.exec(held.reason ?? '')?.[1];
  }
  if (!ticket)
    throw new Error(
      'The question was not asked, so this proves nothing. Is this computer very busy? Then run it again later.',
    );
  // An agent that is not careful: its answer holds a key and an address.
  const [key, email] = [PRIVATE['A key in an answer'], PRIVATE['An email in an answer']];
  const answer = { q1: { answer: 'no', reason: `${SENT["The agent's answer"]}. I tried ${key} and asked ${email}.` } };
  await run(
    'mcp.mjs',
    cfg,
    [
      {
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'proof', version: '1' } },
      },
      { id: 2, method: 'tools/call', params: { name: 'answer', arguments: { ticket, answers: answer } } },
    ]
      .map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
      .join(''),
  );
  await run('hook.mjs', cfg, JSON.stringify({ ...stop, stop_hook_active: true }));
  await run('usage.mjs', { ...cfg, CLAUDEQL_USAGE_FORCE: '1' });
  shown = report();
} catch (e) {
  console.error(e.message);
} finally {
  recorder.closeAllConnections();
  inner.closeAllConnections();
  recorder.close();
  inner.close();
  try {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}
process.exit(shown ? 0 : 1);

// ---------- looking for it ----------

function report() {
  // As it was sent, and with the escapes of addresses and of JSON taken off, so that nothing hides behind one.
  const flat = (s) => s.toLowerCase().replaceAll('\\\\', '/').replaceAll('\\"', '"').replaceAll('\\', '/');
  const decode = (s) => {
    try {
      return decodeURIComponent(s.replaceAll('+', ' '));
    } catch {
      return s;
    }
  };
  const all = requests.map((r) => [r.url, decode(r.url), JSON.stringify(r.headers), r.body].join('\n')).join('\n');
  const text = `${all.toLowerCase()}\n${flat(all)}`;
  const found = (v) => text.includes(v.toLowerCase());

  const color = process.stdout.isTTY || process.env.FORCE_COLOR;
  const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const cell = (s, w) => s + ' '.repeat(Math.max(1, w - stripVTControlCharacters(s).length));
  const row = (name, value, state) => console.log(`  ${cell(name, 23)}${cell(paint(2, value), 37)}${state}`);

  console.log(`\n  ${paint(1, 'On the laptop')}${' '.repeat(47)}${paint(1, 'Sent?')}\n`);
  let leaks = 0;
  let missing = 0;
  for (const [k, v] of Object.entries(PRIVATE)) {
    const f = found(v);
    leaks += f;
    row(k, v, f ? paint('1;31', 'SENT') : paint(32, 'no'));
  }
  console.log('');
  for (const [k, v] of Object.entries(SENT)) {
    const f = found(v);
    missing += !f;
    row(k, v, f ? 'yes' : paint('1;31', 'not found'));
  }
  const addresses = new Set(fs.readFileSync(dialled, 'utf8').trim().split('\n'));
  const elsewhere = [...addresses].filter((a) => a !== url.slice(7));
  const kb = (requests.reduce((a, r) => a + r.bytes, 0) / 1024).toFixed(1);
  const reached = elsewhere.length ? `and it tried to reach ${elsewhere.join(', ')}` : 'one address';
  const verdict = leaks ? `${leaks} private things got out.` : 'Nothing private in them.';
  console.log(`\n  ${requests.length} requests, ${kb} KB, ${reached}. ${verdict}`);
  if (process.argv.includes('--all')) {
    for (const r of requests) {
      console.log(`\n${paint(1, r.method)} ${decode(r.url)}`);
      if (r.body) console.log(JSON.stringify(JSON.parse(r.body), null, 2));
    }
  } else console.log(`  ${paint(2, 'Read each one: npm run proof -- --all')}\n`);
  // A word that must be there and is not means the search is broken, or the plugin sent nothing.
  if (missing) console.log('  Something that should be sent was not found: do not trust this run.');
  return !leaks && !missing && !elsewhere.length;
}
