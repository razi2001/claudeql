// What the plugin collects, end to end: nothing lost, nothing counted twice, when the server is away, when two senders
// run at once, when a session is copied or its state is gone, and when a campaign counts a run of many turns.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { workspace, client, everyTask, runHook, runUsage, transcript, tempDir, skipWaits } from './helpers.mjs';
import { readTranscript, lastStop } from '../plugin/lib/core.mjs';
import { collectUsage, listTranscripts } from '../plugin/lib/usage.mjs';
import { projectNames } from '../plugin/lib/project.mjs';
import { estimate, modelId } from '../server/prices.mjs';

const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const day = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const used = (id, out, more = {}) => ({
  type: 'assistant',
  message: {
    id,
    model: 'claude-opus-5-5',
    usage: { input_tokens: 0, output_tokens: out },
    content: [{ type: 'text', text: 'ok' }],
  },
  ...more,
});
const typed = (name, more = {}) => ({
  type: 'user',
  message: {
    role: 'user',
    content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>`,
  },
  ...more,
});
const stopped = (t) => t.raw({ type: 'system', subtype: 'stop_hook_summary', hookCount: 1 });
const tokenOf = (ws) => ws.auth.authorization.slice(7);
/** Pauses every campaign, so a hook records tasks and asks nothing. */
async function quiet(web) {
  for (const c of (await web.get('/api/app/campaigns?days=7')).data.campaigns)
    await web.post(`/api/app/campaigns/${c.id}`, { active: false });
}
const show = async (web, ql, days = 30) => (await web.post('/api/app/query', { ql, days })).data;
/** A stand-in for the network between the plugin and a server: it passes requests on, refuses them, or never answers. */
async function proxy(origin) {
  const state = { mode: 'up' };
  const server = http.createServer(async (req, res) => {
    if (state.mode === 'down') return req.socket.destroy();
    if (state.mode === 'hang') return;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    // A background sender can still call when its test is over and the server is closed.
    const r = await fetch(origin + req.url, {
      method: req.method,
      headers: { authorization: req.headers.authorization ?? '', 'content-type': 'application/json' },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    }).catch(() => null);
    if (!r) return req.socket.destroy();
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(await r.text().catch(() => ''));
  });
  await new Promise((r) => server.listen(0, r));
  return {
    state,
    origin: `http://localhost:${server.address().port}`,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(r);
      }),
  };
}
const hookFor =
  (origin, token, home) =>
  (sid, file, extra = {}, env = {}) =>
    runHook(
      {
        hook_event_name: 'Stop',
        session_id: sid,
        transcript_path: file,
        cwd: path.dirname(file),
        stop_hook_active: false,
        ...extra,
      },
      { CLAUDEQL_URL: origin, CLAUDEQL_TOKEN: token, CLAUDEQL_HOME: home, ...env },
    );

test("readers: a line is what its type says, a command is typed only in the person's own message, and hour writes are told apart", () => {
  const file = path.join(tempDir(), 'r.jsonl');
  const t = transcript(file);
  t.prompt('go');
  // A tool call whose input holds the words of a user line is still the agent's.
  t.raw({
    type: 'assistant',
    message: {
      id: 'a1',
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_creation_input_tokens: 100,
        cache_creation: { ephemeral_5m_input_tokens: 40, ephemeral_1h_input_tokens: 60 },
      },
      content: [
        { type: 'tool_use', id: 'x1', name: 'mcp__linear__save', input: { body: '{"type":"user","text":"hello"}' } },
      ],
    },
  });
  // A file that quotes a typed command, read back as a tool result, and the same text in a line of another kind.
  t.raw({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'x1', content: '<command-name>/deploy</command-name>' }],
    },
  });
  t.raw({ type: 'api-request-blob', body: '{"content":"<command-name>/deploy</command-name>"}' });
  const r = readTranscript(file, 0);
  assert.equal(r.tokens, 115);
  assert.equal(r.toolCalls, 1);
  assert.deepEqual(r.mcps, ['linear']);
  assert.deepEqual(r.skills, [], 'nobody typed /deploy');
  assert.deepEqual(r.models['claude-opus-5-5'], { in: 10, out: 5, cr: 0, cw: 100, w1: 60 });
  const { rows, runs } = collectUsage([file], 0);
  assert.deepEqual(rows[0].models['claude-opus-5-5'], { in: 10, out: 5, cr: 0, cw: 100, w1: 60 });
  assert.equal(rows[0].tool_calls, 1);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].models['claude-opus-5-5'].w1, 60);
});

test("prices: an hour write costs twice the input price, and a provider's name for a model is priced as the model", () => {
  // 1M written to the cache on Opus 5.5 ($4 input): $5 for five minutes, $8 for an hour.
  assert.equal(estimate('claude-opus-5-5', { cacheWrite: 1e6 }), 5);
  assert.equal(estimate('claude-opus-5-5', { cacheWrite: 1e6, cacheWrite1h: 1e6 }), 8);
  assert.equal(estimate('claude-opus-5-5', { cacheWrite: 1e6, cacheWrite1h: 250000 }), 5.75);
  for (const name of [
    'us.anthropic.claude-opus-5-5-v1:0',
    'anthropic.claude-opus-5-5-20260101-v1:0',
    'claude-opus-5-5@20260101',
    'Claude-Opus-5-5',
    'claude-opus-5-5[1m]',
    'claude-opus-5-5-v1-0',
  ]) {
    assert.equal(estimate(name, { input: 1e6 }), 4, name);
  }
  assert.equal(modelId('us.anthropic.claude-opus-5-5-v1:0'), 'claude-opus-5-5');
  assert.equal(estimate('claude-3-5-haiku-20241022', { input: 1e6 }), 0.8);
  assert.equal(estimate('gpt-9', { input: 1e6 }), 0);
});

test('project names: a worktree is its repository, a folder that is gone keeps its name, and git is asked once', () => {
  const file = path.join(tempDir(), 'projects.json');
  const asked = [];
  const there = new Set(['/src/api', '/src/other']);
  const git = (dir) => {
    asked.push(dir);
    return dir === '/src/api' ? 'api-gateway' : null;
  };
  let names = projectNames({ file, git, exists: (d) => there.has(d) });
  assert.equal(names.projectOf('/src/api'), 'api-gateway');
  assert.equal(
    names.projectOf('/src/api/.claude/worktrees/fix-login'),
    'api-gateway',
    'a worktree that is still there',
  );
  assert.equal(
    names.projectOf('C:\\src\\web\\.claude\\worktrees\\gone-1\\packages\\ui'),
    'web',
    'a worktree that is gone, of a repository never seen',
  );
  assert.equal(names.projectOf('/src/other'), 'other', 'no remote: the folder');
  assert.equal(names.projectOf(null), null);
  names.save();
  // Later: the folder is gone, and nothing is asked again.
  there.clear();
  asked.length = 0;
  names = projectNames({ file, git, exists: (d) => there.has(d) });
  assert.equal(names.projectOf('/src/api'), 'api-gateway');
  assert.equal(names.projectOf('/src/api/.claude/worktrees/another'), 'api-gateway');
  assert.deepEqual(asked, []);
});

test("sender: a session's runs stay whole across the weekly calls and the slices of a call", async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  // One session that ran three skills over three weeks, and three short ones this week.
  const a = transcript(path.join(root, 'proj', 'sa.jsonl'), 'sa');
  [
    [16 * 1440, 'plan'],
    [9 * 1440, 'build'],
    [60, 'deploy'],
  ].forEach(([min, skill], i) => {
    a.raw(typed(skill, { timestamp: ago(min) }));
    a.raw(used(`a${i}`, 100, { timestamp: ago(min - 1) }));
  });
  for (const s of ['sb', 'sc', 'sd']) {
    const t = transcript(path.join(root, 'proj', `${s}.jsonl`), s);
    t.raw(typed('plan', { timestamp: ago(50) }));
    t.raw(used(`${s}1`, 10, { timestamp: ago(49) }));
    t.raw(typed('deploy', { timestamp: ago(40) }));
    t.raw(used(`${s}2`, 10, { timestamp: ago(39) }));
  }
  const local = collectUsage(listTranscripts(root, 0), 0)
    .runs.map((r) => r.id)
    .sort();
  assert.equal(local.length, 9);
  const env = {
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: tokenOf(ws),
    CLAUDEQL_HOME: path.join(root, 'home'),
    CLAUDEQL_TRANSCRIPTS: root,
    CLAUDEQL_MAX_RUNS: '2',
  };
  assert.equal((await runUsage(env)).err, '');
  const got = () => ws.srv.app.db.all('SELECT id FROM runs ORDER BY id').map((r) => r.id);
  assert.deepEqual(got(), local, 'every run of every session, from several calls');
  // Sent again in full: still whole.
  fs.rmSync(path.join(root, 'home', 'usage.json'));
  assert.equal((await runUsage(env)).err, '');
  assert.deepEqual(got(), local);
  assert.equal((await show(ws.web, 'SHOW tokens')).rows[0].tokens, 360);
});

test('sender: two at once are one machine and send once; a machine keeps its id', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  transcript(path.join(root, 'proj', 's.jsonl'), 's').raw(used('m1', 500));
  const home = path.join(root, 'home');
  const env = {
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: tokenOf(ws),
    CLAUDEQL_HOME: home,
    CLAUDEQL_TRANSCRIPTS: root,
    CLAUDEQL_USAGE_FORCE: '1',
  };
  const all = await Promise.all([runUsage(env), runUsage(env), runUsage(env)]);
  assert.deepEqual(
    all.map((r) => r.err),
    ['', '', ''],
  );
  const machines = ws.srv.app.db.all('SELECT machine FROM usage_sent');
  assert.equal(machines.length, 1);
  assert.equal(fs.readFileSync(path.join(home, 'machine'), 'utf8'), machines[0].machine);
  assert.equal((await show(ws.web, 'SHOW tokens')).rows[0].tokens, 500);
  assert.ok(!fs.existsSync(path.join(home, 'usage.lock')), 'the lock is given back');
  // A lock a dead sender left does not stop the next one.
  fs.writeFileSync(path.join(home, 'usage.lock'), '999999999');
  transcript(path.join(root, 'proj', 's.jsonl'), 's').raw(used('m2', 500));
  await runUsage(env);
  assert.equal((await show(ws.web, 'SHOW tokens')).rows[0].tokens, 1000);
});

test('sender: sending a month again does not wipe the days whose transcripts are gone', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  const file = path.join(root, 'proj', 's.jsonl');
  // Read once: a minute before midnight, two readings would be two days.
  const [seven, five, now] = [7, 5, 0].map((n) => ago(n * 1440));
  const t = transcript(file, 's');
  t.raw(used('d7', 700, { timestamp: seven }));
  t.raw(used('d5a', 300, { timestamp: five }));
  t.raw(used('d5b', 200, { timestamp: five }));
  t.raw(used('d0', 50, { timestamp: now }));
  const env = {
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: tokenOf(ws),
    CLAUDEQL_HOME: path.join(root, 'home'),
    CLAUDEQL_TRANSCRIPTS: root,
  };
  await runUsage(env);
  const perDay = async () =>
    Object.fromEntries(
      (await show(ws.web, 'SHOW tokens BY day')).rows.filter((r) => r.tokens).map((r) => [r.day, r.tokens]),
    );
  const [d7, d5, d0] = [seven, five, now].map(day);
  assert.deepEqual(await perDay(), { [d7]: 700, [d5]: 500, [d0]: 50 });
  // Claude Code cleaned up: the day a week ago is gone, the one five days ago lost a session, today went on.
  fs.rmSync(file);
  const u = transcript(file, 's');
  u.raw(used('d5a', 300, { timestamp: five }));
  u.raw(used('d0', 50, { timestamp: now }));
  u.raw(used('d0b', 25, { timestamp: now }));
  fs.rmSync(path.join(root, 'home', 'usage.json'));
  assert.equal((await runUsage(env)).err, '');
  assert.deepEqual(await perDay(), { [d7]: 700, [d5]: 500, [d0]: 75 });
});

test('sender: a body that is too large is cut by days, rows the server did not keep are a failure, and each token has its own state', async (tc) => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  const t = transcript(path.join(root, 'proj', 's.jsonl'), 's');
  for (const d of [3, 2, 1, 0]) t.raw(used(`m${d}`, 10, { timestamp: ago(d * 1440) }));
  const posts = [];
  let mode = 'split';
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const days = [...new Set(body.rows.map((r) => r.day))];
    const answer = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (mode === 'revoked') {
      posts.push('401');
      return answer(401, { error: 'Unknown or revoked token' });
    }
    if (mode === 'split' && days.length > 1) {
      posts.push(`413 ${days.length}`);
      return answer(413, { error: 'Request too large' });
    }
    posts.push(`${req.headers.authorization.slice(7)} ${days.join(',')}`);
    answer(200, { saved: mode === 'drops' ? body.rows.length - 1 : body.rows.length, runs: 0 });
  });
  await new Promise((r) => server.listen(0, r));
  tc.after(() => new Promise((r) => server.close(r)));
  const home = path.join(root, 'home');
  const env = (token) => ({
    CLAUDEQL_URL: `http://localhost:${server.address().port}`,
    CLAUDEQL_TOKEN: token,
    CLAUDEQL_HOME: home,
    CLAUDEQL_TRANSCRIPTS: root,
  });
  const state = () => JSON.parse(fs.readFileSync(path.join(home, 'usage.json'), 'utf8'));
  await runUsage(env('tok-a'));
  const sentDays = posts
    .filter((p) => p.startsWith('tok-a'))
    .map((p) => p.split(' ')[1])
    .filter(Boolean);
  assert.deepEqual(sentDays.sort(), [3, 2, 1, 0].map((d) => day(ago(d * 1440))).sort(), 'each day went once, alone');
  assert.ok(posts.some((p) => p.startsWith('413')));
  assert.equal(Object.values(state().targets).length, 1);
  // Another token: its own month, and the first one's state stays.
  mode = 'ok';
  posts.length = 0;
  await runUsage(env('tok-b'));
  assert.ok(posts.length > 0 && posts.every((p) => p.startsWith('tok-b')));
  posts.length = 0;
  await runUsage(env('tok-a'));
  assert.deepEqual(posts, [], 'back on the first token: it was sent today');
  assert.equal(Object.values(state().targets).length, 2);
  // The server kept fewer rows than it was sent: not marked as sent.
  mode = 'drops';
  const failed = await runUsage(env('tok-c'));
  assert.match(failed.err, /kept \d+ of \d+ rows/);
  assert.ok(Object.values(state().targets).some((x) => x.failedAt && !x.sentDay));
  // A token the server refuses is not tried again at every stop.
  mode = 'revoked';
  posts.length = 0;
  await runUsage(env('tok-d'));
  await runUsage(env('tok-d'));
  assert.deepEqual(posts, ['401']);
});

test('hook: a task the server did not take is kept and sent by the next hook, without questions', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const net = await proxy(ws.srv.origin);
  tc.after(() => net.close());
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const hook = hookFor(net.origin, tokenOf(ws), home);
  const file = path.join(dir, 's.jsonl');
  const t = transcript(file, 'off');
  t.prompt('do it');
  t.tool('Edit');
  t.raw(used('m1', 400));
  net.state.mode = 'down';
  assert.equal((await hook('off', file)).out, '', 'the agent stops as usual');
  const kept = fs.readdirSync(path.join(home, 'tasks'));
  assert.equal(kept.length, 1);
  assert.equal(ws.srv.app.db.all('SELECT * FROM tasks').length, 0);
  // The server is back. The record is old enough not to be on its way from a hook that is still running.
  net.state.mode = 'up';
  // The hooks left it alone for ten minutes after it did not answer: they are over.
  assert.ok(fs.existsSync(path.join(home, 'backoff.json')));
  fs.rmSync(path.join(home, 'backoff.json'));
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(path.join(home, 'tasks', kept[0]), old, old);
  t.prompt('and this');
  t.tool('Edit');
  t.raw(used('m2', 100));
  const second = await hook('off', file);
  assert.equal(second.json?.decision, 'block', 'the turn that just ended is asked about');
  const tasks = ws.srv.app.db.all('SELECT task_id, tokens FROM tasks ORDER BY task_id');
  assert.deepEqual(
    tasks.map((x) => [x.task_id, x.tokens]),
    [
      ['off:1', 400],
      ['off:2', 100],
    ],
  );
  assert.deepEqual(fs.readdirSync(path.join(home, 'tasks')), []);
  assert.ok(
    ws.srv.app.db.all('SELECT task_id FROM asks').every((a) => a.task_id === 'off:2'),
    'nothing was asked for the task that came late',
  );
  // The same record sent again changes nothing.
  const q = 'project=x&edits=1&tokens=400&task=off:1&run=off:0&models=claude-opus-5-5:0:400:0:0:0';
  await client(ws.srv.origin).get(`/api/v1/questions?${q}&ask=0&replay=1`, ws.auth);
  assert.equal(ws.srv.app.db.get("SELECT COUNT(*) AS n, SUM(tokens) AS t FROM tasks WHERE task_id = 'off:1'").t, 400);
});

test('server: a task is the same in the body of a POST and in the address, as a plugin before 0.21.0 says it', async (tc) => {
  const task = {
    project: 'shop & co',
    edits: 2,
    commands: 1,
    tool_calls: 5,
    errors: 1,
    retries: 3,
    interrupts: 0,
    tokens: 1200,
    minutes: 3,
    skills: 'deploy,team:review',
    mcps: 'linear',
    matched: 'q_1.0',
    s_edits: 4,
    s_commands: 2,
    s_skills: 'deploy',
    s_mcps: '',
    s_errors: 1,
    s_retries: 3,
    s_interrupts: 0,
    s_tokens: 9000,
    s_minutes: 9,
    s_matched: '',
    s_tool_calls: 9,
    asked: '',
    routine: 'Nightly review',
    task: 's:1',
    run: 's:0',
    job: 'deploy',
    prompts: 2,
    sub_tokens: 10,
    models: 'claude-opus-5-5:100:1000:50:50:0',
  };
  const ways = {
    address: (api, h) => api.get(`/api/v1/questions?${new URLSearchParams(task)}`, h),
    body: (api, h) => api.post('/api/v1/questions', task, h),
    lists: (api, h) =>
      api.post(
        '/api/v1/questions',
        { ...task, skills: task.skills.split(','), mcps: ['linear'], extra: { a: 1 }, none: null },
        h,
      ),
  };
  const seen = {};
  for (const [way, say] of Object.entries(ways)) {
    const ws = await workspace();
    tc.after(() => ws.srv.close());
    await everyTask(ws.web);
    await ws.web.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
    const api = client(ws.srv.origin);
    assert.equal((await say(api)).status, 401);
    const r = await say(api, ws.auth);
    const rows = (table, but) =>
      ws.srv.app.db
        .all(`SELECT * FROM ${table}`)
        .map((x) =>
          Object.fromEntries(
            Object.entries(x).filter(
              ([k]) => !/^(workspace_id|user_id|at|last_at|question_id|measure_id)$/.test(k) && k !== but,
            ),
          ),
        );
    seen[way] = {
      asked: r.data.questions.map((q) => q.text).sort(),
      rest: [r.data.intro, r.data.themes],
      tasks: rows('tasks'),
      samples: rows('samples'),
      skills: rows('skills_seen'),
      mcps: rows('mcps_seen'),
      asks: rows('asks').length,
    };
    // To record only, and one that comes late: nothing is asked.
    const late = ago(120);
    const more = [
      { task: 's:2', ask: 0 },
      { task: 's:3', ask: false },
      { task: 's:4', replay: 1, at: late },
    ].map((x) => ({ project: 'shop', edits: 1, run: 's:9', ...x }));
    for (const x of more)
      assert.deepEqual(
        (
          await (way === 'address'
            ? api.get(
                `/api/v1/questions?${new URLSearchParams({ ...x, ...(x.ask === false ? { ask: 0 } : {}) })}`,
                ws.auth,
              )
            : api.post('/api/v1/questions', x, ws.auth))
        ).data.questions,
        [],
      );
    assert.equal(ws.srv.app.db.get("SELECT at FROM tasks WHERE task_id = 's:4'").at, late);
    const rules =
      way === 'address'
        ? await api.get('/api/v1/rules?project=shop', ws.auth)
        : await api.post('/api/v1/rules', { project: 'shop' }, ws.auth);
    assert.deepEqual([rules.status, rules.data.rules, typeof rules.data.v], [200, [], 'string']);
  }
  assert.ok(seen.address.asked.length > 1 && seen.address.samples.length > 1);
  assert.deepEqual(
    [seen.address.tasks[0].project, seen.address.tasks[0].skills, seen.address.tasks[0].tokens],
    ['shop & co', 'deploy,team:review', 1200],
  );
  assert.deepEqual(seen.body, seen.address);
  assert.deepEqual(seen.lists, seen.address);
});

test("hook: lines of another session are not this one's, and a session whose state is gone starts after its last stop", async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await quiet(ws.web);
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const hook = hookFor(ws.srv.origin, tokenOf(ws), home);
  const file = path.join(dir, 's.jsonl');
  // A resumed session begins with the lines of the one it came from.
  const before = transcript(file, 'origin');
  before.prompt('old work');
  before.tool('Edit');
  before.raw(used('old', 5000));
  stopped(before);
  const t = transcript(file, 'copy');
  t.prompt('one');
  t.tool('Edit');
  t.raw(used('m1', 100));
  await hook('copy', file);
  stopped(t);
  t.prompt('two');
  t.raw(used('m2', 200));
  await hook('copy', file);
  stopped(t);
  const tasks = () => ws.srv.app.db.all('SELECT task_id, tokens FROM tasks ORDER BY at, task_id');
  assert.deepEqual(
    tasks().map((x) => [x.task_id, x.tokens]),
    [
      ['copy:1', 100],
      ['copy:2', 200],
    ],
  );
  // The state is lost. The next stop is one task of its own turn, and the tasks already sent keep their figures.
  fs.rmSync(path.join(home, 'sessions', 'copy.json'));
  t.prompt('three');
  t.raw(used('m3', 400));
  await hook('copy', file);
  const after = tasks();
  assert.equal(after.length, 3);
  assert.deepEqual(
    after.slice(0, 2).map((x) => x.tokens),
    [100, 200],
  );
  assert.equal(after[2].tokens, 400);
  assert.match(after[2].task_id, /^copy:r\w+-1$/);
  assert.equal(lastStop(file, 'copy').offset < fs.statSync(file).size, true);
});

test('hook: a turn that only read is a task with no questions; sub-agents count wherever their files are; minutes are active time', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const hook = hookFor(ws.srv.origin, tokenOf(ws), home);
  const file = path.join(dir, 's.jsonl');
  const t = transcript(file, 'ro');
  // Ten minutes of work in lines four minutes apart or less, then a long wait for the person.
  t.raw({ type: 'user', timestamp: ago(60), message: { role: 'user', content: 'what does this do?' } });
  for (const [i, min] of [57, 54, 50].entries())
    t.raw({
      type: 'assistant',
      timestamp: ago(min),
      message: {
        id: `r${i}`,
        model: 'claude-opus-5-5',
        usage: { input_tokens: 0, output_tokens: 10 },
        content: [{ type: 'tool_use', id: `t${i}`, name: 'Read', input: {} }],
      },
    });
  t.raw(used('late', 20, { timestamp: ago(20) }));
  // Its sub-agents: one next to the session, one of a workflow, a folder deeper.
  const subs = path.join(dir, 's', 'subagents');
  fs.mkdirSync(path.join(subs, 'workflows', 'w1'), { recursive: true });
  const sub = (p, id, out, at) =>
    transcript(p, 'ro').raw(used(id, out, { isSidechain: true, agentId: id, timestamp: at }));
  sub(path.join(subs, 'agent-a.jsonl'), 'sa', 30, ago(56));
  sub(path.join(subs, 'workflows', 'w1', 'agent-b.jsonl'), 'sb', 70, ago(55));
  const r = await hook('ro', file);
  assert.equal(r.out, '', 'nothing changed: nothing to ask');
  const [task] = ws.srv.app.db.all('SELECT * FROM tasks');
  assert.deepEqual(
    [task.task_id, task.tokens, task.sub_tokens, task.tool_calls, task.minutes, task.run],
    ['ro:1', 150, 100, 3, 10, 'ro:0'],
  );
  assert.equal(ws.srv.app.db.all('SELECT * FROM asks').length, 0);
  // A turn where only a sub-agent did something is still counted, once.
  sub(path.join(subs, 'agent-a.jsonl'), 'sa2', 5, ago(1));
  await hook('ro', file);
  await hook('ro', file);
  assert.deepEqual(
    ws.srv.app.db.all('SELECT task_id, tokens FROM tasks ORDER BY task_id').map((x) => [x.task_id, x.tokens]),
    [
      ['ro:1', 150],
      ['ro:2', 5],
    ],
  );
  // The state of a version that kept no place in the sub-agents' files: what they did before is not counted again.
  const stateFile = path.join(home, 'sessions', 'ro.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  delete state.subs;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  sub(path.join(subs, 'agent-a.jsonl'), 'sa3', 7, new Date(Date.now() + 2000).toISOString());
  await hook('ro', file);
  assert.equal(ws.srv.app.db.get("SELECT tokens FROM tasks WHERE task_id = 'ro:3'").tokens, 7);
});

test('hook: answers are written down before they are sent, and a server that never answers does not cost the hook its time limit', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const net = await proxy(ws.srv.origin);
  tc.after(() => net.close());
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const hook = hookFor(net.origin, tokenOf(ws), home);
  const file = path.join(dir, 's.jsonl');
  const t = transcript(file, 'ans');
  t.prompt('do it');
  t.tool('Edit');
  const first = await hook('ans', file);
  assert.equal(first.json?.decision, 'block');
  const [, id] = /(q\w+) \(yes or no\)/.exec(first.json.reason) ?? [];
  const reply = `\`\`\`claudeql\n{"${id ?? 'q1'}": "yes"}\n\`\`\``;
  t.say(reply);
  t.raw(used('answering', 50));
  net.state.mode = 'hang';
  const { env, waited } = skipWaits();
  assert.equal((await hook('ans', file, { stop_hook_active: true, last_assistant_message: reply }, env)).out, '');
  const ms = waited().reduce((n, x) => n + x, 0);
  assert.ok(ms > 0 && ms < 8500, `the hook waits ${ms} ms in all, and Claude Code ends it after ten seconds`);
  assert.match(fs.readFileSync(path.join(home, 'answers', 'ans_1.json'), 'utf8'), /"task_id":"ans:1"/);
});

test('campaigns count runs: three turns under one skill are one sample with their sum, one question, one run', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await quiet(ws.web);
  const skill = [{ f: 'skill', v: 'ship-change-v2' }];
  const made = (
    await ws.web.post('/api/app/campaigns', {
      name: 'Ship',
      base: 'skill',
      baseValue: 'ship-change-v2',
      items: [
        { type: 'measure', metric: 'tokens', conditions: skill },
        { type: 'measure', metric: 'tool_calls', conditions: skill },
        { type: 'measure', metric: 'retries', conditions: skill },
        { type: 'question', text: 'Did the skill have what it needed?', kind: 'yes_no', conditions: skill },
      ],
    })
  ).data;
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  const home = path.join(root, 'home');
  const hook = hookFor(ws.srv.origin, tokenOf(ws), home);
  const page = async () => (await ws.web.get(`/api/app/campaigns/${made.id}`)).data;
  const figure = (p, metric) => p.items.find((x) => x.metric === metric).data;
  const run = async (sid) => {
    const file = path.join(root, 'proj', `${sid}.jsonl`);
    const t = transcript(file, sid);
    // The person types the skill: it holds the session from here.
    t.command('ship-change-v2');
    t.tool('Edit');
    for (let i = 0; i < 3; i++) t.tool('Bash', { command: 'npm test' });
    t.raw(used(`${sid}-1`, 1000));
    const first = await hook(sid, file);
    assert.equal(first.json?.decision, 'block', 'asked at the first turn of the run');
    t.say('I have no answer.');
    await hook(sid, file, { stop_hook_active: true, last_assistant_message: 'I have no answer.' });
    // The person goes on, twice. The run is the same: nothing more is asked, and the figures add up.
    t.prompt('go on');
    t.tool('Edit');
    t.tool('Bash', { command: 'npm test' });
    t.raw(used(`${sid}-2`, 2000));
    assert.equal((await hook(sid, file)).out, '', 'the same run is not asked twice');
    t.prompt('and tell me what you did');
    t.tool('Read');
    t.raw(used(`${sid}-3`, 3000));
    assert.equal((await hook(sid, file)).out, '');
  };
  await run('b1');
  let p = await page();
  assert.deepEqual(
    [figure(p, 'tokens').n, figure(p, 'tokens').sum],
    [1, 6000],
    'one sample: the sum of the three turns',
  );
  assert.deepEqual([figure(p, 'tool_calls').n, figure(p, 'tool_calls').sum], [1, 7], 'every tool call, reads too');
  assert.deepEqual(
    [figure(p, 'retries').n, figure(p, 'retries').sum],
    [1, 3],
    'the most repeats of one turn, not their sum',
  );
  assert.equal(p.runs, 1);
  assert.equal(ws.srv.app.db.all('SELECT * FROM asks').length, 1);
  const tasks = ws.srv.app.db.all('SELECT task_id, run, job, prompts FROM tasks ORDER BY task_id');
  assert.deepEqual(
    tasks.map((x) => [x.task_id, x.run, x.job]),
    [
      ['b1:1', 'b1:1', 'ship-change-v2'],
      ['b1:2', 'b1:1', 'ship-change-v2'],
      ['b1:3', 'b1:1', 'ship-change-v2'],
    ],
  );
  await run('b2');
  p = await page();
  assert.deepEqual([figure(p, 'tokens').n, figure(p, 'tokens').sum, p.runs], [2, 12000, 2]);
  assert.equal((await ws.web.get('/api/app/campaigns')).data.campaigns.find((c) => c.id === made.id).runs, 2);
  // The usage reader gives the run the same id, so the run's page finds its tasks, and an answer its run.
  // Forced: the hook's own sender ran a moment ago, over no transcripts.
  assert.equal(
    (
      await runUsage({
        CLAUDEQL_URL: ws.srv.origin,
        CLAUDEQL_TOKEN: tokenOf(ws),
        CLAUDEQL_HOME: home,
        CLAUDEQL_TRANSCRIPTS: root,
        CLAUDEQL_USAGE_FORCE: '1',
      })
    ).err,
    '',
  );
  const one = (await ws.web.get('/api/app/runs/b1:1')).data;
  assert.equal(one.skill, 'ship-change-v2');
  assert.deepEqual(
    one.tasks.map((x) => x.id),
    ['b1:1', 'b1:2', 'b1:3'],
  );
});

test('campaigns: a task sent twice counts once, EVERY moves once per run, and questions that never reached the hook can be asked again', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await quiet(ws.web);
  const made = (
    await ws.web.post('/api/app/campaigns', {
      name: 'Deploys',
      items: [
        { type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: 'deploy' }] },
        { type: 'question', ql: 'ASK "What blocked the deploy?" WHEN skill = "deploy" EVERY 2 TASKS' },
      ],
    })
  ).data;
  assert.ok(made.id, JSON.stringify(made));
  const api = client(ws.srv.origin);
  const turn = async (task, run, more = '') =>
    (
      await api.get(
        `/api/v1/questions?project=x&edits=1&skills=deploy&tokens=100&task=${task}&run=${run}${more}`,
        ws.auth,
      )
    ).data.questions.length;
  const samples = () => ws.srv.app.db.all('SELECT value, run FROM samples ORDER BY rowid').map((s) => [s.run, s.value]);
  // Run one: the first of every two. Its turns do not move the count.
  assert.equal(await turn('s1:1', 's1:1'), 0);
  assert.equal(await turn('s1:1', 's1:1'), 0, 'the same task again');
  assert.deepEqual(samples(), [['s1:1', 100]]);
  assert.equal(await turn('s1:2', 's1:1'), 0);
  assert.equal(await turn('s1:3', 's1:1'), 0);
  assert.deepEqual(samples(), [['s1:1', 300]]);
  // Run two: the second. Asked once.
  assert.equal(await turn('s2:1', 's2:1'), 1);
  assert.equal(await turn('s2:2', 's2:1'), 0);
  assert.equal(
    (await ws.web.get(`/api/app/campaigns/${made.id}`)).data.runs,
    2,
    'a run with a figure and a question is one run',
  );
  // Runs three and four. The hook never got the answer of the fourth: its record comes again later, and the question is free again.
  assert.equal(await turn('s3:1', 's3:1'), 0);
  assert.equal(await turn('s4:1', 's4:1'), 1);
  assert.equal(ws.srv.app.db.all("SELECT * FROM asks WHERE run = 's4:1'").length, 1);
  assert.equal(await turn('s4:1', 's4:1', '&ask=0&replay=1'), 0);
  assert.equal(ws.srv.app.db.all("SELECT * FROM asks WHERE run = 's4:1'").length, 0);
  assert.equal(await turn('s4:2', 's4:1'), 1, 'asked in the next turn of that run');
  assert.deepEqual(samples().at(-1), ['s4:1', 200]);
  // A plugin that names no run: one sample per task, as before.
  await api.get('/api/v1/questions?project=x&edits=1&skills=deploy&tokens=7&task=old:1', ws.auth);
  await api.get('/api/v1/questions?project=x&edits=1&skills=deploy&tokens=7&task=old:2', ws.auth);
  assert.equal(samples().filter(([run]) => run === null).length, 2);
});

test("cost: telemetry from one machine does not shrink the other's, a model with no list price takes what was reported, hour writes are priced", async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const second = (await ws.web.post('/api/app/connections', { label: 'Second machine' })).data;
  const auth2 = { authorization: `Bearer ${second.token}` };
  const api = client(ws.srv.origin);
  const today = new Date().toISOString().slice(0, 10);
  const row = (models) => ({
    day: today,
    project: 'api',
    sessions: 1,
    minutes: 1,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models,
  });
  // 1M output on Opus 5.5 is $20 at list price, on each of two machines.
  assert.deepEqual(
    (
      await api.post(
        '/api/v1/usage',
        {
          machine: 'm1',
          from: today,
          rows: [
            row({ 'claude-opus-5-5': { in: 0, out: 1e6, cr: 0, cw: 0 }, 'gpt-9': { in: 0, out: 500, cr: 0, cw: 0 } }),
          ],
        },
        ws.auth,
      )
    ).data,
    { saved: 1, runs: 0, unpriced: ['gpt-9'] },
  );
  await api.post(
    '/api/v1/usage',
    {
      machine: 'm2',
      from: today,
      rows: [row({ 'us.anthropic.claude-opus-5-5-v1:0': { in: 0, out: 1e6, cr: 0, cw: 0 } })],
    },
    auth2,
  );
  const cost = async () => Number((await ws.web.get('/api/app/usage?days=30')).data.totals.cost.toFixed(4));
  assert.equal(await cost(), 40);
  const point = (model, v, temporality = 1) => ({
    resourceMetrics: [
      {
        scopeMetrics: [
          {
            metrics: [
              {
                name: 'claude_code.cost.usage',
                sum: {
                  aggregationTemporality: temporality,
                  dataPoints: [
                    {
                      asDouble: v,
                      timeUnixNano: `${Date.now()}000000`,
                      startTimeUnixNano: '1',
                      attributes: [
                        { key: 'model', value: { stringValue: model } },
                        { key: 'session.id', value: { stringValue: 's' } },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  });
  // Only the first machine has telemetry: it reports $5 for what the estimate put at $20.
  await api.post('/api/otel/v1/metrics', point('claude-opus-5-5', 5), ws.auth);
  assert.equal(await cost(), 25, 'the first machine at what was reported, the second at its estimate');
  // A model with no list price, and $50 reported for it.
  await api.post('/api/otel/v1/metrics', point('gpt-9', 50), ws.auth);
  assert.equal(await cost(), 75);
  // The second machine reports running totals: 3, then 4, is $4 in all.
  await api.post('/api/otel/v1/metrics', point('claude-opus-5-5', 3, 2), auth2);
  await api.post('/api/otel/v1/metrics', point('claude-opus-5-5', 4, 2), auth2);
  assert.equal(await cost(), 59, 'the second machine now reports too: $5 + $4 + $50');
  // Cache writes kept for an hour: 1M of them on Opus 5.5 is $8, not $5. In the day, the hour, the skill, the run and the task.
  const w = { 'claude-opus-5-5': { in: 0, out: 0, cr: 0, cw: 1e6, w1: 1e6 } };
  const start = new Date(Date.now() - 60000).toISOString();
  await api.post(
    '/api/v1/usage',
    {
      machine: 'm3',
      from: today,
      rows: [{ ...row(w), project: 'cache', hours: { 10: { models: w } }, skill_models: { deploy: w } }],
      runs: [{ id: 'w:0', session: 'w', project: 'cache', skill: 'deploy', start, end: start, models: w }],
    },
    ws.auth,
  );
  const by = async (ql) => (await show(ws.web, ql)).rows[0].cost;
  assert.equal(await by('SHOW cost BY skill WHERE project = "cache"'), 8);
  assert.equal(ws.srv.app.db.get("SELECT cost FROM runs WHERE id = 'w:0'").cost, 8);
  assert.equal(ws.srv.app.db.get("SELECT SUM(cache_write_1h) AS n FROM usage_hours WHERE project = 'cache'").n, 1e6);
  assert.equal(ws.srv.app.db.get("SELECT SUM(cache_write_1h) AS n FROM usage_models WHERE project = 'cache'").n, 1e6);
  await api.get(
    '/api/v1/questions?project=cache&edits=1&task=w:1&models=claude-opus-5-5:0:0:0:1000000:1000000',
    ws.auth,
  );
  assert.equal(ws.srv.app.db.get("SELECT cost FROM tasks WHERE task_id = 'w:1'").cost, 8);
});

test('SHOW: a split by day keeps every day and adds up what it does not name, and sessions are counted once where the runs can tell', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const api = client(ws.srv.origin);
  const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const rows = [];
  for (let d = 0; d < 44; d++)
    for (let p = 0; p < 14; p++)
      rows.push({
        day: dayAgo(d),
        project: `p${p}`,
        sessions: 1,
        minutes: 1,
        tool_calls: 0,
        edits: 0,
        commands: 0,
        errors: 0,
        models: { 'claude-opus-5-5': { in: 0, out: 100 + p, cr: 0, cw: 0 } },
      });
  assert.equal((await api.post('/api/v1/usage', { machine: 'm1', from: dayAgo(43), rows }, ws.auth)).data.saved, 616);
  const cut = await show(ws.web, 'SHOW tokens BY day, project LAST 90d');
  assert.equal(cut.rows.length, 44 * 13, 'twelve projects and Other, for every day');
  const sum = (d) => d.rows.reduce((a, r) => a + r.tokens, 0);
  assert.equal(
    sum(cut),
    sum(await show(ws.web, 'SHOW tokens BY project LAST 90d')),
    'the chart and the list say the same total',
  );
  assert.equal(cut.rows.filter((r) => r.project === 'Other')[0].tokens, 201, 'the two smallest');
  assert.ok(
    (await show(ws.web, 'SHOW tokens BY day, project LAST 90d TOP 3')).rows.every((r) => r.project !== 'Other'),
    'TOP names what it keeps',
  );
  assert.equal(cut.rows.at(-1).day, dayAgo(0), 'today is there');
  assert.equal(cut.rows[0].day, dayAgo(43), 'and the first');

  // One session that lasted two days in two projects is one session, once its machine sends runs.
  const b = await workspace();
  tc.after(() => b.srv.close());
  const api2 = client(b.srv.origin);
  const r = (d, project) => ({
    day: d,
    project,
    sessions: 1,
    minutes: 1,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: {},
  });
  await api2.post(
    '/api/v1/usage',
    { machine: 'm1', from: dayAgo(1), rows: [r(dayAgo(1), 'a'), r(dayAgo(0), 'a'), r(dayAgo(0), 'b')] },
    b.auth,
  );
  assert.equal(
    (await show(b.web, 'SHOW sessions')).rows[0].sessions,
    3,
    'an older plugin: per day and project, as before',
  );
  const at = new Date(Date.now() - 86400000).toISOString();
  await api2.post(
    '/api/v1/usage',
    {
      machine: 'm1',
      from: dayAgo(0),
      rows: [],
      runs: [
        { id: 's:0', session: 's', project: 'a', start: at, end: at, day: dayAgo(1), models: {} },
        { id: 's:1', session: 's', project: 'b', skill: 'x', start: at, end: at, day: dayAgo(1), models: {} },
      ],
    },
    b.auth,
  );
  assert.equal((await show(b.web, 'SHOW sessions')).rows[0].sessions, 1);
  assert.equal(
    (await show(b.web, 'SHOW sessions, minutes')).rows[0].minutes,
    3,
    'the other figures still come from the days',
  );
});

test('usage: the period before comes day by day, in step with the period, and adds up to its total', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const api = client(ws.srv.origin);
  const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const row = (d, out) => ({
    day: dayAgo(d),
    project: 'api',
    sessions: 1,
    minutes: 5,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } },
  });
  // Now: 2 days ago. Before: 9 and 12 days ago. Out of both: 20 days ago.
  await api.post(
    '/api/v1/usage',
    { machine: 'm1', from: dayAgo(20), rows: [row(2, 1000), row(9, 300), row(12, 200), row(20, 7)] },
    ws.auth,
  );
  const d = (await ws.web.get('/api/app/usage?days=7')).data;
  assert.equal(d.beforeByDay.length, d.byDay.length);
  assert.equal(
    d.beforeByDay.reduce((a, x) => a + x.tokens, 0),
    d.before.tokens,
  );
  assert.equal(d.before.tokens, 500);
  assert.equal(
    d.beforeByDay.reduce((a, x) => a + x.sessions, 0),
    2,
  );
  const i = d.beforeByDay.findIndex((x) => x.day === dayAgo(9));
  assert.equal(d.byDay[i].day, dayAgo(2), 'each day of the period before sits under the same day of the period');
  assert.equal(d.beforeByDay[i].tokens, 300);
  const cost = d.beforeByDay.reduce((a, x) => a + x.cost, 0);
  assert.ok(cost > 0);
  assert.equal(
    Number(d.beforeCostBy.project.api.toFixed(6)),
    Number(cost.toFixed(6)),
    'the cost before, by project, adds up to the cost before',
  );
  assert.equal(Number(d.beforeCostBy.person[d.byPerson[0].id].toFixed(6)), Number(d.before.cost.toFixed(6)));
  assert.equal(
    (await ws.web.get(`/api/app/usage?days=7&day=${dayAgo(2)}`)).data.beforeByDay,
    null,
    'one day opened: no period before',
  );
});
