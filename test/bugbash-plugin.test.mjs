// One test for each defect that a first hunt for bugs found in the plugin. The ids, such as P2, only tell them apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  workspace,
  everyTask,
  runHook,
  runUsage,
  transcript,
  tempDir,
  mcp,
  until,
  skipWaits,
  AS_USUAL,
  ROOT,
} from './helpers.mjs';

// The plugin's libraries read their home when they load: this file's own.
const HOME = tempDir();
process.env.CLAUDEQL_HOME = HOME;
process.env.CLAUDEQL_SETTINGS = path.join(HOME, 'no-settings.json');
delete process.env.CLAUDEQL_URL;
delete process.env.CLAUDEQL_TOKEN;
const { call, sendAnswers, replayAnswers, targetOf, config } = await import('../plugin/lib/client.mjs');
const { keepTask, replayTasks } = await import('../plugin/lib/outbox.mjs');
const { readTranscript, contextServer, mcpServer } = await import('../plugin/lib/core.mjs');
const { collectUsage } = await import('../plugin/lib/usage.mjs');
const { projectNames, sideFolder } = await import('../plugin/lib/project.mjs');

const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
const tokenOf = (ws) => ws.auth.authorization.slice(7);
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
const toolUse = (id, name, input = {}, more = {}) => ({
  type: 'assistant',
  message: {
    id: `m-${id}`,
    model: 'claude-opus-5-5',
    usage: { input_tokens: 0, output_tokens: 10 },
    content: [{ type: 'tool_use', id, name, input }],
  },
  ...more,
});
const hookFor =
  (origin, token, home, env = {}) =>
  (sid, file, extra = {}) =>
    runHook(
      {
        hook_event_name: 'Stop',
        session_id: sid,
        transcript_path: file,
        cwd: path.dirname(file),
        stop_hook_active: false,
        ...extra,
      },
      { CLAUDEQL_URL: origin, CLAUDEQL_TOKEN: token, CLAUDEQL_HOME: home, CLAUDE_CODE_ENTRYPOINT: 'cli', ...env },
    );
const start = (env, source = 'startup') =>
  runHook(
    { hook_event_name: 'SessionStart', source, session_id: 'x', cwd: HOME },
    { CLAUDE_CODE_ENTRYPOINT: 'cli', ...env },
  );

/** A server that answers every request with what `reply` says to its body, and keeps them: "/address body". */
async function fake(reply) {
  const hits = [];
  const server = http.createServer(async (req, res) => {
    let said = '';
    for await (const c of req) said += c;
    hits.push(`${req.url} ${said}`);
    const [status, body, type = 'application/json'] = await reply(said);
    if (status == null) return; // never answers
    res.writeHead(status, { 'content-type': type });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, r));
  return {
    hits,
    origin: `http://localhost:${server.address().port}`,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(r);
      }),
  };
}

/** The questions a task was asked, through the route the hook uses, with a ticket the tool can answer. */
async function ticketFor(ws, home, taskId) {
  await ws.web.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
  const q = new URLSearchParams({ project: 'app', edits: '1', tool_calls: '1', tokens: '10', task: taskId });
  const { questions } = await (await fetch(`${ws.srv.origin}/api/v1/questions?${q}`, { headers: ws.auth })).json();
  const ticket = `t${Math.random().toString(16).slice(2, 10)}`;
  fs.mkdirSync(path.join(home, 'tickets'), { recursive: true });
  fs.writeFileSync(
    path.join(home, 'tickets', `${ticket}.json`),
    JSON.stringify({ taskId, project: 'app', intro: '', questions, themes: [] }),
  );
  return { ticket, questions };
}

test("P1: the cloud copy on a machine lists no tools, and a call still made sends with the machine's own server", async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await everyTask(ws.web);
  const home = tempDir();
  const cloud = path.join(home, 'cloud.json');
  fs.writeFileSync(cloud, JSON.stringify({ url: 'http://127.0.0.1:9', token: 'ai_cloud_token' }));
  const tool = mcp({
    CLAUDEQL_HOME: home,
    CLAUDEQL_CLOUD_FILE: cloud,
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: tokenOf(ws),
  });
  tc.after(() => tool.close());
  assert.deepEqual((await tool.request('tools/list', {})).result.tools, []);
  const { ticket, questions } = await ticketFor(ws, home, 'p1:1');
  const r = await tool.tool('answer', { ticket, answers: { q1: { answer: 'yes', reason: 'it worked' } } });
  assert.match(r.content[0].text, /^1 saved\. q2, .* have no answer: send them with the same ticket/);
  assert.equal(ws.srv.app.db.all("SELECT * FROM answers WHERE task_id = 'p1:1'").length, 1);
  assert.equal(questions.length > 0, true);
  // With no settings at all, it says which tool to use, and the ticket stays open for it.
  const bare = mcp({ CLAUDEQL_HOME: home, CLAUDEQL_CLOUD_FILE: cloud });
  tc.after(() => bare.close());
  const t2 = await ticketFor(ws, home, 'p1:2');
  const r2 = await bare.tool('answer', { ticket: t2.ticket, answers: { q1: 'yes' } });
  assert.equal(r2.isError, true);
  assert.match(r2.content[0].text, /claudeql(-cloud)? answer tool/);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(home, 'tickets', `${t2.ticket}.json`), 'utf8')).answered,
    undefined,
  );
});

test('P2, P3b: answers that cannot be sent are queued per task with their server, sent at the next start, and refused ones are said', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const home = tempDir();
  const { ticket, questions } = await ticketFor(ws, home, 'p2:1');
  const yesNo = questions.findIndex((q) => q.kind === 'yes_no');
  assert.ok(yesNo >= 0);
  // A server that is away: the tool says the answers wait, not that they were saved.
  const away = mcp({ CLAUDEQL_HOME: home, CLAUDEQL_URL: 'http://127.0.0.1:9', CLAUDEQL_TOKEN: tokenOf(ws) });
  tc.after(() => away.close());
  const r = await away.tool('answer', {
    ticket,
    answers: { [`q${yesNo + 1}`]: { answer: 'yes', reason: 'tests passed' } },
  });
  assert.match(r.content[0].text, /^Queued/);
  const kept = JSON.parse(fs.readFileSync(path.join(home, 'answers', 'p2_1.json'), 'utf8'));
  assert.equal(kept.to, targetOf({ url: 'http://127.0.0.1:9', token: tokenOf(ws) }), 'it keeps the server it is for');
  // An answer of an old plugin's queue, with no server, goes to the one set now, once.
  fs.writeFileSync(
    path.join(home, 'queue.jsonl'),
    `${JSON.stringify({ task_id: 'p2:old', project: 'app', answers: [{ question_id: questions[yesNo].id, answer: 'no' }] })}\n`,
  );
  // The next session start of another server leaves it; the one of its own server sends it.
  const other = await fake(() => [200, '{"ready":[]}']);
  tc.after(() => other.close());
  await start({ CLAUDEQL_HOME: home, CLAUDEQL_URL: other.origin, CLAUDEQL_TOKEN: 'ai_other_token' });
  assert.equal(other.hits.filter((u) => u.startsWith('/api/v1/answers ')).length, 1, 'only the old queue went there');
  assert.ok(fs.existsSync(path.join(home, 'answers', 'p2_1.json')));
  assert.ok(!fs.existsSync(path.join(home, 'queue.jsonl')));
  // As if the server it is for were back: the same file, for the server's address now.
  fs.writeFileSync(
    path.join(home, 'answers', 'p2_1.json'),
    JSON.stringify({ ...kept, to: targetOf({ url: ws.srv.origin, token: tokenOf(ws) }) }),
  );
  await start({ CLAUDEQL_HOME: home, CLAUDEQL_URL: ws.srv.origin, CLAUDEQL_TOKEN: tokenOf(ws) });
  assert.equal(ws.srv.app.db.all("SELECT * FROM answers WHERE task_id = 'p2:1'").length, 1);
  assert.deepEqual(fs.readdirSync(path.join(home, 'answers')), []);

  // P3b: an answer the server cannot read is said, and the ticket stays open for a second try.
  const t2 = await ticketFor(ws, home, 'p2:2');
  const tool = mcp({ CLAUDEQL_HOME: home, CLAUDEQL_URL: ws.srv.origin, CLAUDEQL_TOKEN: tokenOf(ws) });
  tc.after(() => tool.close());
  const bad = await tool.tool('answer', { ticket: t2.ticket, answers: { [`q${yesNo + 1}`]: 'perhaps' } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, new RegExp(`q${yesNo + 1}: .*must start with yes or no`));
  const good = await tool.tool('answer', { ticket: t2.ticket, answers: { [`q${yesNo + 1}`]: 'yes' } });
  assert.match(good.content[0].text, /^1 saved\. .*no answer/);
  // Asked for once: with the second call the ticket is closed, whatever is still missing.
  const last = await tool.tool('answer', {
    ticket: t2.ticket,
    answers: { [`q${questions.findIndex((q) => q.kind === 'text') + 1}`]: { answer: 'nothing', theme: 'none' } },
  });
  assert.equal(last.content[0].text, 'Saved. Thanks. You can stop now.');
});

test('P2: two senders at once keep both their answers', async () => {
  const srv = await fake(() => [null]);
  const cfg = { url: srv.origin, token: 'ai_race_token' };
  const four = [1, 2, 3, 4].map((i) =>
    sendAnswers(cfg, { task_id: `race:${i}`, answers: [{ question_id: 'q', answer: 'yes' }] }),
  );
  // All four are on their way at the same moment when the server goes.
  await until(() => srv.hits.length === 4, 'four senders at once');
  await srv.close();
  assert.deepEqual(
    (await Promise.all(four)).map((r) => [r.sent, r.queued]),
    [1, 2, 3, 4].map(() => [false, true]),
  );
  assert.equal(fs.readdirSync(path.join(HOME, 'answers')).filter((f) => f.startsWith('race_')).length, 4);
  const ok = await fake(() => [200, '{"saved":1,"dropped":[]}']);
  try {
    const there = { url: ok.origin, token: 'ai_race_token' };
    assert.equal(
      await replayAnswers(there, targetOf(there), () => 5000),
      0,
      'they are for another server: not sent here',
    );
    assert.equal(ok.hits.length, 0);
  } finally {
    await ok.close();
  }
});

test("P6: a reply that is not ClaudeQL's is a failure; a task refused for its own reasons does not hold up the others", async () => {
  const html = await fake(() => [200, '<html>login</html>', 'text/html']);
  await assert.rejects(
    call({ url: html.origin, token: 'ai_x_token' }, 'GET', '/api/v1/questions'),
    (e) => e.status === 'bad-reply',
  );
  await html.close();
  await assert.rejects(call({ url: 'http://127.0.0.1:9', token: 'ai_x_token' }, 'GET', '/'), (e) => e.network === true);

  const to = 'poison-target';
  const cfgFor = (origin) => ({ url: origin, token: 'ai_poison' });
  const old = new Date(Date.now() - 120000);
  for (const id of ['a-first', 'b-second', 'c-third']) {
    const f = keepTask(to, `poison:${id}`, { task: id });
    fs.utimesSync(f, old, old);
  }
  // The oldest one is too large for the server, every time; a gateway's own 404 says nothing about the task. The others go through.
  const srv = await fake((said) =>
    said.includes('a-first')
      ? [431, '{"error":"too large"}']
      : said.includes('b-second')
        ? [404, 'not here', 'text/html']
        : [200, '{}'],
  );
  try {
    for (let i = 0; i < 5; i++) {
      await replayTasks(cfgFor(srv.origin), to, () => 5000, { now: Date.now() + 120000 });
      for (const f of fs.readdirSync(path.join(HOME, 'tasks'))) fs.utimesSync(path.join(HOME, 'tasks', f), old, old);
    }
    const left = fs.readdirSync(path.join(HOME, 'tasks')).filter((f) => f.startsWith('poison'));
    assert.deepEqual(
      left,
      ['poison_b-second.json'],
      'the third went through at once; the first was dropped after five tries; only ClaudeQL itself can refuse the second',
    );
    assert.equal(srv.hits.filter((u) => u.includes('c-third')).length, 1);
    assert.equal(srv.hits.filter((u) => u.includes('a-first')).length, 5);
  } finally {
    await srv.close();
  }
});

test("P7: ClaudeQL's own skills and servers, of the plugin and of its cloud copy, are not the team's work", () => {
  const file = path.join(tempDir(), 'own.jsonl');
  const t = transcript(file);
  t.prompt('<command-message>claudeql:why</command-message>\n<command-name>/claudeql:why</command-name>');
  t.raw(toolUse('s1', 'Skill', { skill: 'claudeql-cloud:why' }));
  t.raw(toolUse('m1', 'mcp__plugin_claudeql-cloud_claudeql__query', { ql: 'SHOW cost' }));
  const r = readTranscript(file, 0);
  assert.deepEqual([r.work, r.skills, r.mcps], [0, [], []]);
  assert.equal(mcpServer('mcp__plugin_claudeql-cloud_claudeql__query'), null);
  assert.equal(contextServer('plugin_claudeql-cloud_claudeql'), 'claudeql');
  const { rows, runs } = collectUsage([file], 0);
  assert.deepEqual([rows[0].skills, rows[0].mcps, runs.map((x) => x.skill)], [{}, {}, [null]]);
});

test("P9: what sub-agents edit and run is the task's: it is asked about and measured", async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const dir = tempDir();
  const file = path.join(dir, 'sub.jsonl');
  const t = transcript(file, 'sub');
  t.prompt('fix it with an agent');
  t.raw(toolUse('a1', 'Agent', { prompt: 'edit the file' }));
  t.raw(used('m1', 100));
  const subs = path.join(dir, 'sub', 'subagents');
  fs.mkdirSync(subs, { recursive: true });
  const s = transcript(path.join(subs, 'agent-1.jsonl'), 'sub');
  s.raw(toolUse('e1', 'Edit', { file_path: '/work/app/a.js' }, { isSidechain: true, agentId: 'x1' }));
  s.raw(toolUse('b1', 'Bash', { command: 'npm test' }, { isSidechain: true, agentId: 'x1' }));
  const r = await hookFor(ws.srv.origin, tokenOf(ws), path.join(dir, 'home'))('sub', file);
  assert.equal(r.json?.decision, 'block');
  const task = ws.srv.app.db.get("SELECT edits, commands FROM tasks WHERE task_id = 'sub:1'");
  assert.deepEqual([task.edits, task.commands], [1, 1]);
});

test('P8: the turn that answers is what asking cost; work done after the stop is a task of its own, never asked', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const hook = hookFor(ws.srv.origin, tokenOf(ws), home);
  const file = path.join(dir, 'ans.jsonl');
  const t = transcript(file, 'ans');
  t.prompt('do it');
  t.raw(toolUse('e1', 'Edit', { file_path: '/a' }));
  assert.equal((await hook('ans', file)).json?.decision, 'block');
  const before = JSON.parse(fs.readFileSync(path.join(home, 'sessions', 'ans.json'), 'utf8')).session;
  t.raw(toolUse('q1', 'mcp__plugin_claudeql_claudeql__answer', { ticket: 'x' }));
  t.raw(used('m2', 70));
  assert.equal((await hook('ans', file, { stop_hook_active: true })).out, '');
  const after = JSON.parse(fs.readFileSync(path.join(home, 'sessions', 'ans.json'), 'utf8')).session;
  assert.deepEqual(
    [after.tokens, after.toolCalls],
    [before.tokens, before.toolCalls],
    'the answer is not in the session totals',
  );
  assert.equal(
    ws.srv.app.db.get("SELECT ask_tokens FROM tasks WHERE task_id = 'ans:1'").ask_tokens,
    80,
    'the answer call and the reply',
  );
  // Another session: this time the agent edits after the stop, as it answers.
  const ws2 = await workspace();
  tc.after(() => ws2.srv.close());
  const hook2 = hookFor(ws2.srv.origin, tokenOf(ws2), path.join(dir, 'home2'));
  const file2 = path.join(dir, 'ans2.jsonl');
  const t2 = transcript(file2, 'ans2');
  t2.prompt('do it');
  t2.raw(toolUse('e2', 'Edit', { file_path: '/b' }));
  assert.equal((await hook2('ans2', file2)).json?.decision, 'block');
  t2.raw(toolUse('q2', 'mcp__plugin_claudeql_claudeql__answer', { ticket: 'x' }));
  t2.raw(toolUse('e3', 'Edit', { file_path: '/c' }));
  assert.equal((await hook2('ans2', file2, { stop_hook_active: true })).out, '');
  const tasks = ws2.srv.app.db.all('SELECT task_id, edits FROM tasks ORDER BY task_id');
  assert.deepEqual(
    tasks.map((x) => [x.task_id, x.edits]),
    [
      ['ans2:1', 1],
      ['ans2:2', 1],
    ],
  );
  assert.equal(ws2.srv.app.db.all("SELECT * FROM asks WHERE task_id = 'ans2:2'").length, 0);
});

test('P4: a routine run across midnight counts once, on the day it began', () => {
  const file = path.join(tempDir(), 'r.jsonl');
  const t = transcript(file, 'night');
  // The next midnight: the file is made before its lines, as a real one is (an older line would read as a copy, see P15).
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const at = (ms) => new Date(midnight.getTime() + ms).toISOString();
  t.raw({
    type: 'user',
    timestamp: at(-120000),
    message: { role: 'user', content: '<scheduled-task name="nightly">go' },
  });
  t.raw(used('n1', 100, { timestamp: at(-60000) }));
  t.raw(used('n2', 100, { timestamp: at(60000) }));
  const yesterday = collectUsage([file], midnight.getTime() - 86400000).rows;
  assert.deepEqual(
    yesterday.map((r) => r.routines.nightly.runs),
    [1, 0],
  );
  const today = collectUsage([file], midnight.getTime()).rows;
  assert.deepEqual(
    today.map((r) => r.routines.nightly.runs),
    [0],
    'the day before sent it',
  );
});

test('P5, P24b: a machine that lost ~/.claudeql keeps its id, and every send says its shape', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  transcript(path.join(root, 'proj', 'a.jsonl'), 'a').raw(used('u1', 100));
  const env = (home) => ({
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: tokenOf(ws),
    CLAUDEQL_HOME: home,
    CLAUDEQL_TRANSCRIPTS: root,
  });
  const one = tempDir();
  const two = tempDir();
  assert.equal((await runUsage(env(one))).err, '');
  assert.equal((await runUsage(env(two))).err, '');
  assert.equal(fs.readFileSync(path.join(one, 'machine'), 'utf8'), fs.readFileSync(path.join(two, 'machine'), 'utf8'));
  const sent = ws.srv.app.db.all('SELECT machine, shape FROM usage_sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].shape, 9);
  // An id already on disk stays.
  const three = tempDir();
  fs.writeFileSync(path.join(three, 'machine'), 'kept-id');
  await runUsage(env(three));
  assert.equal(fs.readFileSync(path.join(three, 'machine'), 'utf8'), 'kept-id');
});

test('P10: a headless run is recorded and never held', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const dir = tempDir();
  const file = path.join(dir, 'h.jsonl');
  const t = transcript(file, 'headless');
  t.prompt('do it');
  t.raw(toolUse('e1', 'Edit', { file_path: '/a' }));
  const r = await hookFor(ws.srv.origin, tokenOf(ws), path.join(dir, 'home'), { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })(
    'headless',
    file,
  );
  assert.equal(r.out, '');
  assert.equal(ws.srv.app.db.all("SELECT * FROM tasks WHERE task_id = 'headless:1'").length, 1);
});

test('P11: a server that does not answer is left alone for ten minutes, and the stop does not wait for it', async (tc) => {
  const srv = await fake(() => [null]);
  tc.after(() => srv.close());
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const file = path.join(dir, 's.jsonl');
  const t = transcript(file, 'slow');
  t.prompt('go');
  t.raw(toolUse('e1', 'Edit', { file_path: '/a' }));
  // What the hook asks itself: the sender it starts in the background calls when it gets to it, and nobody waits for that.
  const asked = () => srv.hits.filter((u) => !/^\/api\/v1\/(usage|routines) /.test(u)).length;
  const { env, waited } = skipWaits();
  const hook = hookFor(srv.origin, 'ai_slow_token', home, env);
  await hook('slow', file);
  assert.equal(waited().length, 1, 'it gave up on the first call');
  const { since, until: later } = JSON.parse(fs.readFileSync(path.join(home, 'backoff.json'), 'utf8'));
  assert.ok(Math.abs(later - since - 10 * 60000) < 60000, 'ten minutes');
  const n = asked();
  t.prompt('more');
  t.raw(toolUse('e2', 'Edit', { file_path: '/b' }));
  assert.equal((await hook('slow', file)).out, '');
  assert.equal(waited().length, 1, 'nothing more was waited for');
  assert.equal(asked(), n, 'no call');
  assert.equal(fs.readdirSync(path.join(home, 'tasks')).length, 2, 'both tasks wait');
});

test('P12: setup problems are said at startup only, once a day', async () => {
  const home = tempDir();
  assert.equal(
    (await start({ CLAUDEQL_HOME: tempDir() })).out,
    '',
    'nothing set: a person who only uses it on this computer',
  );
  const env = { CLAUDEQL_HOME: home, CLAUDEQL_URL: 'https://q.test' };
  assert.match(
    (await start(env)).json?.systemMessage ?? '',
    /this computer is only half connected\. Connect it again in ClaudeQL: Settings, Machines\./,
  );
  assert.equal((await start(env)).out, '', 'not again the same day');
  assert.equal((await start({ ...env, CLAUDEQL_HOME: tempDir() }, 'resume')).out, '', 'not at a resume');
  assert.match(
    (await start({ CLAUDEQL_HOME: tempDir(), CLAUDEQL_URL: 'api.claudeql.test', CLAUDEQL_TOKEN: 'ai_x_token' })).json
      ?.systemMessage ?? '',
    /must start with https:\/\//,
  );
  assert.equal(config(), null);
  const refused = await fake(() => [401, '{"error":"bad token"}']);
  try {
    const r = await start({ CLAUDEQL_HOME: tempDir(), CLAUDEQL_URL: refused.origin, CLAUDEQL_TOKEN: 'ai_revoked' });
    assert.match(r.json?.systemMessage ?? '', /this computer is not connected any more\. Connect it again in ClaudeQL/);
  } finally {
    await refused.close();
  }
});

test('P13: the cloud copy never mixes servers and never removes a folder that is not a copy', () => {
  const home = tempDir();
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(
    path.join(home, '.claude', 'settings.json'),
    JSON.stringify({ env: { CLAUDEQL_URL: 'https://a.test', CLAUDEQL_TOKEN: 'ai_settings_token' } }),
  );
  const run = (...args) =>
    spawnSync(process.execPath, [path.join(ROOT, 'plugin', 'scripts', 'cloud-copy.mjs'), ...args], {
      env: {
        ...process.env,
        CLAUDEQL_URL: '',
        CLAUDEQL_TOKEN: '',
        CLAUDEQL_SETTINGS: '',
        CLAUDEQL_HOME: '',
        CLAUDE_CONFIG_DIR: '',
        HOME: home,
        USERPROFILE: home,
      },
      encoding: 'utf8',
    });
  const out = path.join(home, 'out');
  assert.equal(run('--url', 'http://127.0.0.1:9', '--out', out).status, 2, 'a URL alone takes no token from elsewhere');
  assert.ok(!fs.existsSync(out));
  const victim = path.join(home, 'victim');
  fs.mkdirSync(path.join(victim, 'src'), { recursive: true });
  assert.equal(run('--out', victim).status, 2);
  assert.ok(fs.existsSync(path.join(victim, 'src')));
  assert.equal(run('--out', out).status, 0);
  assert.equal(run('--out', out).status, 0, 'an earlier copy is replaced');
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'cloud.json'), 'utf8')).url, 'https://a.test');
});

test('P14, P38: tool arguments that make no sense are refused, never read as nothing', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const home = tempDir();
  fs.writeFileSync(path.join(home, 'routines.json'), JSON.stringify({ cloud: [{ name: 'nightly', fp: null }] }));
  const tool = mcp({ CLAUDEQL_HOME: home, CLAUDEQL_URL: ws.srv.origin, CLAUDEQL_TOKEN: tokenOf(ws) });
  tc.after(() => tool.close());
  const r = await tool.tool('save_routines', { routines: 'notalist' });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'routines.json'), 'utf8')).cloud[0].name, 'nightly');
  const named = await tool.tool('save_routines', { routines: [{ name: 'a' }, { schedule: 'x' }] });
  assert.match(named.content[0].text, /^Saved 1 cloud routine\. 1 left out: no name\./);
  assert.doesNotMatch(
    named.content[0].text,
    new RegExp(ws.srv.origin.replace(/[.:/]/g, '\\$&')),
    'no link made up on the API host',
  );
  // P38
  const nul = (await tool.request('tools/call', { name: 'answer', arguments: null })).result;
  assert.equal(nul.isError, true);
  assert.match((await tool.tool('nope', {})).content[0].text, /^Unknown tool nope/);
  assert.equal((await tool.request('initialize', {})).result.serverInfo.version, VERSION);
});

test("P15: a forked session's run leaves out the lines it copied from the session it came from", () => {
  const file = path.join(tempDir(), 'fork.jsonl');
  const old = Date.now() - 3 * 86400000;
  const t = transcript(file, 'fork');
  for (let i = 0; i < 5; i++)
    t.raw(used(`old${i}`, 1000, { uuid: `o${i}`, timestamp: new Date(old + i * 60000).toISOString() }));
  t.prompt('new');
  t.raw(used('new', 10, { uuid: 'n1' }));
  const { runs } = collectUsage([file], Date.now() - 86400000);
  const tokens = runs.reduce((n, r) => n + Object.values(r.models).reduce((a, m) => a + m.out, 0), 0);
  assert.equal(tokens, 10);
});

test("P16: the app's side notes are the session's own project", () => {
  const notes =
    'C:\\Users\\x\\AppData\\Roaming\\Claude\\side-session-notes\\local_f1b54fc3-1111-2222-3333-444455556666';
  assert.equal(sideFolder(notes), true);
  assert.equal(projectNames({ file: path.join(tempDir(), 'p.json'), git: () => null }).projectOf(notes), null);
  const file = path.join(tempDir(), 'side.jsonl');
  const t = transcript(file, 'side');
  t.raw(used('a', 10, { cwd: '/work/app' }));
  t.raw(used('b', 10, { cwd: notes }));
  assert.deepEqual(
    collectUsage([file], 0).rows.map((r) => r.project),
    ['app'],
  );
});

test('P25: the first stop of a session from before the install is its last prompt, not its whole history', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const dir = tempDir();
  const file = path.join(dir, 'pre.jsonl');
  const t = transcript(file, 'pre');
  for (let i = 0; i < 5; i++) {
    t.prompt(`old ${i}`);
    t.raw(toolUse(`e${i}`, 'Edit', { file_path: `/f${i}` }));
    t.raw(used(`o${i}`, 100000));
  }
  t.prompt('now');
  t.raw(toolUse('enew', 'Edit', { file_path: '/new' }));
  await hookFor(ws.srv.origin, tokenOf(ws), path.join(dir, 'home'))('pre', file);
  const task = ws.srv.app.db.get("SELECT edits, tokens FROM tasks WHERE task_id = 'pre:1'");
  assert.deepEqual([task.edits, task.tokens], [1, 10]);
});

test('P35: two hooks replaying at once send each task once', async () => {
  const to = 'claim-target';
  const old = new Date(Date.now() - 120000);
  for (let i = 0; i < 6; i++) fs.utimesSync(keepTask(to, `claim:${i}`, { task: `claim${i}` }), old, old);
  const srv = await fake(async () => {
    await new Promise((r) => setTimeout(r, 30));
    return [200, '{}'];
  });
  try {
    const cfg = { url: srv.origin, token: 'ai_claim' };
    await Promise.all([replayTasks(cfg, to, () => 5000), replayTasks(cfg, to, () => 5000)]);
    assert.equal(srv.hits.length, 6);
  } finally {
    await srv.close();
  }
});

test("P37: a day's context depends only on its own sessions", () => {
  const dir = tempDir();
  const session = (name, measured) => {
    const file = path.join(dir, `${name}.jsonl`);
    const t = transcript(file, name);
    t.raw({
      type: 'attachment',
      attachment: {
        type: 'instructions',
        files: [{ path: '/a/CLAUDE.md', type: 'Project', content: 'c'.repeat(4000) }],
      },
    });
    t.raw({ type: 'api-request-shape', shape: { system: [{ text: 's'.repeat(4000) }], tools: [] } });
    t.raw({
      type: 'assistant',
      message: {
        id: `${name}-1`,
        model: 'claude-opus-5-5',
        usage: { input_tokens: measured, output_tokens: 1 },
        content: [],
      },
    });
    return file;
  };
  const a = session('ctx-a', 4000);
  const b = session('ctx-b', 3000);
  const alone = collectUsage([a], 0).rows[0].context;
  const both = collectUsage([a, b], 0).rows[0].context;
  assert.equal(alone.parts.memory.tokens, 2000, 'session a: 4,000 measured over 2,000 estimated, twice the estimate');
  assert.equal(both.parts.memory.tokens, 2000 + 1500, 'session b keeps its own scale');
});

test('P39: a call copied into a forked sub-agent counts once, and a bare skill name counts under its listed one', () => {
  const dir = tempDir();
  const main = path.join(dir, 'dup.jsonl');
  const t = transcript(main, 'dup');
  t.raw({
    type: 'attachment',
    attachment: {
      type: 'skill_listing',
      content: '- team:ship-change: ships\n- other: x',
      names: ['team:ship-change', 'other'],
    },
  });
  t.prompt('go');
  t.raw(toolUse('call-1', 'Agent', { prompt: 'x' }));
  t.raw(toolUse('sk-1', 'Skill', { skill: 'ship-change' }));
  const subs = path.join(dir, 'dup', 'subagents');
  fs.mkdirSync(subs, { recursive: true });
  transcript(path.join(subs, 'agent-f.jsonl'), 'dup').raw(
    toolUse('call-1', 'Agent', { prompt: 'x' }, { isSidechain: true, agentId: 'f1', uuid: 'copy' }),
  );
  const { rows, runs } = collectUsage([main, path.join(subs, 'agent-f.jsonl')], 0);
  assert.equal(rows[0].tool_calls, 2);
  assert.deepEqual(rows[0].skills, { 'team:ship-change': 1 });
  assert.deepEqual(runs[0].steps, { 'team:ship-change': 1 });
});

test('P44, P32b: an old cloud copy is told once; the ready note counts tasks', async () => {
  const home = tempDir();
  fs.writeFileSync(
    path.join(home, 'routines.json'),
    JSON.stringify({ cloud: [], cloudSetupAt: '2026-12-19T10:00:00.000Z' }),
  );
  const srv = await fake(() => [200, JSON.stringify({ ready: [{ id: 'c1', name: 'Deploy', collected: 1 }] })]);
  try {
    const env = { CLAUDEQL_HOME: home, CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: 'ai_ready_token' };
    const r = await start(env);
    assert.match(r.json.systemMessage, /your cloud copy is out of date/);
    // A server from before does not say what it found.
    assert.match(r.json.systemMessage, /ClaudeQL: "Deploy" is done\. Ask \/claudeql:why about it\./);
    assert.match(r.json.hookSpecificOutput.additionalContext, /"Deploy" \(1 task, id c1\)/);
    assert.doesNotMatch((await start(env)).json.systemMessage, /out of date/, 'once');
  } finally {
    await srv.close();
  }
});

test('P45: a second hook of the same session records nothing while the first holds it', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const dir = tempDir();
  const home = path.join(dir, 'home');
  const file = path.join(dir, 'two.jsonl');
  const t = transcript(file, 'two');
  t.prompt('go');
  t.raw(toolUse('e1', 'Edit', { file_path: '/a' }));
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  const lock = path.join(home, 'sessions', 'two.lock');
  fs.writeFileSync(lock, '1');
  // The first one works on, however long this computer takes: a lock of 15 seconds ago would be one that was left behind.
  const ahead = new Date(Date.now() + 3600000);
  fs.utimesSync(lock, ahead, ahead);
  assert.equal((await hookFor(ws.srv.origin, tokenOf(ws), home, AS_USUAL)('two', file)).out, '');
  assert.equal(ws.srv.app.db.all("SELECT * FROM tasks WHERE task_id LIKE 'two:%'").length, 0);
  fs.rmSync(lock);
  assert.equal((await hookFor(ws.srv.origin, tokenOf(ws), home)('two', file)).json?.decision, 'block');
});

test('P36: a cloud session sends its usage at most every two minutes, and always at its end', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'proj'));
  transcript(path.join(root, 'proj', 'c.jsonl'), 'c').raw(used('u1', 100));
  const env = {
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: tokenOf(ws),
    CLAUDEQL_HOME: tempDir(),
    CLAUDEQL_TRANSCRIPTS: root,
    CLAUDE_CODE_REMOTE: 'true',
    CLAUDE_CODE_REMOTE_SESSION_ID: 'session_bb36',
  };
  const at = () => ws.srv.app.db.get('SELECT at FROM usage_sent')?.at;
  await runUsage(env);
  const first = at();
  assert.ok(first);
  await runUsage(env);
  assert.equal(at(), first, 'not again within two minutes');
  await runUsage({ ...env, CLAUDEQL_USAGE_FORCE: '1' });
  assert.notEqual(at(), first, 'the end of the session sends');
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin', 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.ok(hooks.SessionEnd);
});

test('QA: a yes or a no is sent bare, with what followed it as the reason, so a server that reads only a bare yes or no keeps it', async () => {
  const { answersFrom, parseAnswers } = await import('../plugin/lib/core.mjs');
  const one = (answer, kind = 'yes_no') => answersFrom({ q1: { answer } }, ['q'], [kind])[0];
  assert.deepEqual(one('Yes it worked'), { question_id: 'q', answer: 'yes', reason: 'it worked' });
  assert.deepEqual(one('nope'), { question_id: 'q', answer: 'no' });
  assert.deepEqual(one(true), { question_id: 'q', answer: 'yes' });
  assert.equal(one('no idea').answer, 'no idea', 'not a no');
  assert.equal(one('maybe').answer, 'maybe', 'left for the server to refuse');
  assert.equal(one('No thanks', 'text').answer, 'No thanks', 'a text answer is left as it is');
  assert.deepEqual(
    answersFrom({ q1: { answer: 'yes, mostly', reason: 'given' } }, ['q'], ['yes_no'])[0],
    { question_id: 'q', answer: 'yes', reason: 'given' },
    'a reason given wins',
  );
  assert.deepEqual(parseAnswers('```claudeql\n{"q1":"Y - fine"}\n```', ['q'], ['yes_no']), [
    { question_id: 'q', answer: 'yes', reason: 'fine' },
  ]);
});

test('QA (P19a): save_campaign shows the refusal to drop items holding data, and forwards drop: true', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await ws.web.post(`/api/app/connections/${ws.connection}/agent`, { on: true });
  const db = ws.srv.app.db;
  const { id } = (
    await ws.web.post('/api/app/campaigns', {
      name: 'qa-drop',
      active: true,
      targets: { everyone: true },
      items: [{ type: 'measure', metric: 'tokens', conditions: [] }],
    })
  ).data;
  const m = db.get('SELECT id FROM measures WHERE campaign_id = ?', id).id;
  db.run(
    'INSERT INTO samples (workspace_id, measure_id, user_id, project, value, at) SELECT workspace_id, ?, ?, ?, 5, ? FROM campaigns WHERE id = ?',
    m,
    db.get('SELECT id FROM users LIMIT 1').id,
    'p',
    new Date().toISOString(),
    id,
  );
  const tool = mcp({ CLAUDEQL_HOME: tempDir(), CLAUDEQL_URL: ws.srv.origin, CLAUDEQL_TOKEN: tokenOf(ws) });
  tc.after(() => tool.close());
  const items = [{ metric: 'edits' }];
  const refused = await tool.tool('save_campaign', { id, items });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /holds: 1 samples/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM samples').n, 1, 'nothing deleted');
  const dropped = await tool.tool('save_campaign', { id, items, drop: true });
  assert.notEqual(dropped.isError, true, dropped.content[0].text);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM samples').n, 0);
});

test('QA (P32a): a scheduled routine or a script never asks for the note on a campaign that is done; a wrong path gets a setup line', async (tc) => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/api/v1/ready') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ready: [{ id: 'c1', name: 'Deploy', collected: 3 }] }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"Not found"}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  tc.after(() => new Promise((r) => srv.close(r)));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const start = (env) =>
    runHook(
      { hook_event_name: 'SessionStart', source: 'startup', session_id: 'x' },
      {
        CLAUDEQL_URL: url,
        CLAUDEQL_TOKEN: 'ai_test',
        CLAUDEQL_HOME: tempDir(),
        CLAUDEQL_CLOUD_FILE: path.join(tempDir(), 'none.json'),
        ...env,
      },
    );
  assert.equal((await start({ CLAUDEQL_ROUTINE: 'nightly' })).out, '');
  assert.equal((await start({ CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' })).out, '');
  assert.equal(seen.filter((u) => u === '/api/v1/ready').length, 0);
  assert.match((await start({})).json.systemMessage, /"Deploy" is done/);
  const wrong = await start({ CLAUDEQL_URL: `${url}/api` });
  assert.match(wrong.json.systemMessage, /does not answer as ClaudeQL does/);
});
