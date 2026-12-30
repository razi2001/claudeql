// A folder left out: everything is counted until somebody asks, then nothing of that folder leaves the computer, and its cost does not land on
// another project.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, PLUGIN_NODE, runHook, runUsage, tempDir, transcript } from './helpers.mjs';
import { excludedSince, readExcluded } from '../plugin/lib/exclude.mjs';
import { withKeys, withoutCounter } from '../plugin/scripts/connect.mjs';

const HOUR = 3600000;

/** A stand-in for the server that keeps what it was sent. */
async function listener() {
  const got = [];
  const server = http.createServer(async (req, res) => {
    let s = '';
    for await (const c of req) s += c;
    got.push({ url: req.url, text: s, body: JSON.parse(s || '{}') });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    got,
    usage: () => got.filter((x) => x.url === '/api/v1/usage').map((x) => x.body),
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => (server.closeAllConnections(), server.close()),
  };
}
/** A computer with two projects, work and secret, one session each. Their last answer is `ago` ms old, or now. */
function computer(ago = 0) {
  const home = tempDir();
  const files = {};
  for (const name of ['work', 'secret']) {
    const cwd = path.join(home, 'code', name);
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(path.join(home, '.claude', 'projects', name), { recursive: true });
    files[name] = path.join(home, '.claude', 'projects', name, `${name}-1.jsonl`);
    const at = { timestamp: new Date(Date.now() - ago).toISOString() };
    const t = transcript(files[name], `${name}-1`, cwd);
    t.raw({ type: 'user', message: { role: 'user', content: 'go' }, ...at });
    const usage = { input_tokens: 10, output_tokens: name === 'work' ? 100 : 7000 };
    const content = [{ type: 'tool_use', id: `t-${name}`, name: 'Edit', input: {} }];
    t.raw({ type: 'assistant', message: { id: `m-${name}`, model: 'claude-opus-5-5', usage, content }, ...at });
  }
  const kept = path.join(home, '.claudeql');
  const env = { CLAUDEQL_HOME: kept, CLAUDEQL_TRANSCRIPTS: path.join(home, '.claude', 'projects') };
  const list = (folders) => {
    fs.mkdirSync(kept, { recursive: true });
    fs.writeFileSync(path.join(kept, 'excluded.json'), JSON.stringify({ folders }));
  };
  return { home, files, env, list, kept, dir: (name) => path.join(home, 'code', name) };
}
/** The command, in this home. */
const run = (home, ...args) =>
  new Promise((done) => {
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') };
    for (const k of Object.keys(env)) if (k.startsWith('CLAUDEQL_')) delete env[k];
    const c = spawn(PLUGIN_NODE, [path.join(ROOT, 'local', 'cli.mjs'), ...args], { env });
    let out = '';
    for (const s of [c.stdout, c.stderr]) s.on('data', (d) => (out += d));
    c.on('close', (code) => done({ code, out }));
  });
const projects = (s) => [...new Set(s.usage().flatMap((b) => [...b.rows, ...b.runs].map((r) => r.project)))].sort();

test('every folder is counted until one is left out; then its usage, its runs and its name stay here', async () => {
  const s = await listener();
  try {
    const all = computer();
    const env = { CLAUDEQL_URL: s.origin, CLAUDEQL_TOKEN: 'token-1234' };
    await runUsage({ ...all.env, ...env });
    assert.deepEqual(projects(s), ['secret', 'work'], 'nobody asked for anything: all is counted');

    s.got.length = 0;
    const some = computer();
    some.list([{ path: some.dir('secret'), since: 0 }]);
    await runUsage({ ...some.env, ...env });
    assert.deepEqual(projects(s), ['work']);
    assert.ok(!s.got.some((x) => x.text.includes('secret')), 'not in any request');
    const out = s.usage().flatMap((b) => b.rows.map((r) => r.models['claude-opus-5-5'].out));
    assert.deepEqual(out, [100], 'and its tokens are on no other project');
  } finally {
    s.close();
  }
});

test('what was done before a folder was left out stays counted, so the days the server has do not change', async () => {
  const s = await listener();
  try {
    const c = computer(HOUR);
    c.list([{ path: c.dir('secret'), since: Date.now() - HOUR / 2 }]);
    const t = transcript(c.files.secret, 'secret-1', c.dir('secret'));
    const usage = { input_tokens: 0, output_tokens: 50000 };
    t.raw({ type: 'assistant', message: { id: 'later', model: 'claude-opus-5-5', usage, content: [] } });
    await runUsage({ ...c.env, CLAUDEQL_URL: s.origin, CLAUDEQL_TOKEN: 'token-1234' });
    const rows = s.usage().flatMap((b) => b.rows.filter((r) => r.project === 'secret'));
    assert.equal(
      rows.reduce((n, r) => n + r.models['claude-opus-5-5'].out, 0),
      7000,
    );
  } finally {
    s.close();
  }
});

test('the hook sends no task of a folder that is left out, and still those of the others', async () => {
  const s = await listener();
  try {
    const c = computer();
    c.list([{ path: path.dirname(c.dir('secret')) + path.sep + 'secret', since: 0 }]);
    const stop = (name) =>
      runHook(
        { hook_event_name: 'Stop', session_id: `${name}-1`, transcript_path: c.files[name], cwd: c.dir('work') },
        { ...c.env, CLAUDEQL_URL: s.origin, CLAUDEQL_TOKEN: 'token-1234' },
      );
    const tasks = () => s.got.filter((x) => x.url === '/api/v1/questions').length;
    await stop('secret');
    assert.equal(tasks(), 0, 'the folder the session began in decides, not the one it stops in');
    assert.ok(!s.got.some((x) => x.text.includes('secret')));
    await stop('work');
    assert.equal(tasks(), 1);
  } finally {
    s.close();
  }
});

test('a list that cannot be read sends nothing', async () => {
  const s = await listener();
  try {
    const c = computer();
    c.list([]);
    fs.writeFileSync(path.join(c.kept, 'excluded.json'), '{ "folders": [');
    await runUsage({ ...c.env, CLAUDEQL_URL: s.origin, CLAUDEQL_TOKEN: 'token-1234' });
    assert.deepEqual(s.usage(), []);
  } finally {
    s.close();
  }
});

test('a folder is left out with all that is in it, and with nothing beside it', () => {
  const windows = excludedSince({ folders: [{ path: 'C:\\Code\\Secret', since: 5 }] }, 'win32');
  assert.equal(windows('c:\\code\\secret'), 5);
  assert.equal(windows('C:/Code/Secret/.claude/worktrees/x'), 5);
  assert.equal(windows('C:\\Code\\Secret-two'), Infinity);
  const linux = excludedSince({ folders: [{ path: '/code/secret/', since: 5 }] }, 'linux');
  assert.equal(linux('/code/secret/sub'), 5);
  assert.equal(linux('/code/Secret'), Infinity, 'capitals count on Linux');
  assert.equal(linux(undefined), Infinity);
  assert.equal(excludedSince({ folders: [] })('/code'), Infinity);
});

test('exclude turns the cost counter off, as its dollars name no project, and the last include brings it back', async () => {
  const c = computer();
  const settings = path.join(c.home, '.claude', 'settings.json');
  const read = () => JSON.parse(fs.readFileSync(settings, 'utf8'));
  const connected = withKeys({ model: 'opus' }, 'https://app.example.com', 'token-1234', {});
  fs.writeFileSync(settings, JSON.stringify(connected));

  assert.equal((await run(c.home, 'exclude')).out, 'Every folder is counted.\n');
  const began = Date.now();
  const r = await run(c.home, 'exclude', c.dir('secret'));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /What was sent before stays/);
  assert.match(r.out, /cost counter is off/);
  assert.deepEqual(read(), withoutCounter(connected));
  assert.deepEqual(Object.keys(read().env), ['CLAUDEQL_URL', 'CLAUDEQL_TOKEN']);
  const file = path.join(c.kept, 'excluded.json');
  assert.ok(readExcluded(file).folders[0].since >= began);

  assert.match((await run(c.home, 'exclude', c.dir('secret'))).out, /left out already/);
  await run(c.home, 'exclude', c.dir('work'));
  assert.match((await run(c.home, 'exclude')).out, /secret[\s\S]*work/);
  await run(c.home, 'include', c.dir('work'));
  assert.deepEqual(read(), withoutCounter(connected), 'one is still left out');
  await run(c.home, 'include', c.dir('secret'));
  assert.deepEqual(read(), connected);
  assert.ok(!fs.existsSync(file));
});

test('a folder left out before connecting never goes, and telemetry of your own is left alone', async () => {
  const c = computer();
  const settings = path.join(c.home, '.claude', 'settings.json');
  const own = JSON.stringify({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://metrics.example.com' } });
  fs.writeFileSync(settings, own);
  await run(c.home, 'exclude', c.dir('secret'));
  assert.equal(readExcluded(path.join(c.kept, 'excluded.json')).folders[0].since, 0);
  await run(c.home, 'include', c.dir('secret'));
  assert.equal(fs.readFileSync(settings, 'utf8'), own);
  assert.equal((await run(c.home, 'exclude', path.join(c.home, 'nowhere'))).code, 1);
  assert.equal((await run(c.home, 'include', c.dir('work'))).code, 1);
});
