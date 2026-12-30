// What fills the context window: read from the transcript, kept by the server, and turned into what to cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workspace, transcript, tempDir, mcp } from './helpers.mjs';
import { collectUsage, tokenGuess, contextScale } from '../plugin/lib/usage.mjs';
import { contextServer, appServer } from '../plugin/lib/core.mjs';
import { UPDATE_COMMAND } from '../web/context.mjs';

const LINEAR = 'aaaa1111-1111-4111-8111-111111111111';
const GMAIL = 'bbbb2222-2222-4222-8222-222222222222';
const tool = (name, description) => ({ name, description, input_schema: { type: 'object', properties: {} } });

/** What the first request of session() measured. */
const FIRST = 4400;
/** A session as Claude Code writes it: what it put in the context, then a little work. */
function session(file, sid = 's1') {
  const t = transcript(file, sid);
  const at = (o) => t.raw({ type: 'attachment', attachment: o });
  t.raw({
    type: 'api-request-shape',
    shape: {
      system: [{ type: 'text', text: 'x'.repeat(4000) }],
      tools: [
        tool('Bash', 'b'.repeat(800)),
        tool('mcp__claude-artifacts__get_artifact', 'a'.repeat(400)),
        tool(`mcp__${LINEAR}__save_issue`, 'l'.repeat(400)),
        { ...tool(`mcp__${GMAIL}__send`, 'never sent whole'), defer_loading: true },
      ],
    },
  });
  at({
    type: 'deferred_tools_delta',
    addedNames: ['CronCreate', `mcp__${GMAIL}__send`, `mcp__${GMAIL}__search`, 'mcp__ccd_session__start'],
    addedLines: ['CronCreate', `mcp__${GMAIL}__send`, `mcp__${GMAIL}__search`, 'mcp__ccd_session__start'],
  });
  at({ type: 'mcp_instructions_delta', addedNames: [LINEAR, GMAIL], addedBlocks: ['i'.repeat(200), 'g'.repeat(120)] });
  at({
    type: 'skill_listing',
    isInitial: true,
    names: ['ops:deploy', 'review', 'unused-one'],
    content: `- ops:deploy: ${'d'.repeat(100)}\n- review: ${'r'.repeat(60)}\n- unused-one: ${'u'.repeat(200)}`,
  });
  at({ type: 'agent_listing_delta', addedTypes: ['Explore'], addedLines: ['- Explore: reads'] });
  at({ type: 'instructions', files: [{ path: '/home/me/app/CLAUDE.md', type: 'Project', content: 'c'.repeat(2000) }] });
  t.prompt('go');
  t.raw({
    type: 'assistant',
    message: {
      id: `${sid}-a1`,
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: 5,
        cache_creation_input_tokens: FIRST - 1005,
        cache_read_input_tokens: 1000,
        output_tokens: 10,
      },
      content: [{ type: 'tool_use', id: 'u1', name: 'Skill', input: { skill: 'deploy' } }],
    },
  });
  t.raw({
    type: 'assistant',
    message: {
      id: `${sid}-a2`,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 5, cache_read_input_tokens: 10000, output_tokens: 10 },
      content: [{ type: 'tool_use', id: 'u2', name: `mcp__${LINEAR}__save_issue`, input: {} }],
    },
  });
  // A compaction lists the same things again: they count once.
  at({
    type: 'skill_listing',
    isInitial: true,
    names: ['ops:deploy', 'review', 'unused-one'],
    content: `- ops:deploy: ${'d'.repeat(100)}\n- review: ${'r'.repeat(60)}\n- unused-one: ${'u'.repeat(200)}`,
  });
  at({ type: 'instructions', files: [{ path: '/home/me/app/CLAUDE.md', type: 'Project', content: 'c'.repeat(2000) }] });
  t.raw({
    type: 'assistant',
    message: {
      id: `${sid}-a3`,
      model: 'claude-opus-5-5',
      usage: { input_tokens: 5, cache_read_input_tokens: 10000, output_tokens: 10 },
      content: [{ type: 'text', text: 'done' }],
    },
  });
  return t;
}

test("server names: connectors by id, the app's own servers as one, this plugin as claudeql", () => {
  assert.equal(contextServer(LINEAR), 'connector-aaaa1111');
  assert.equal(contextServer('ccd_session'), 'claude-app');
  assert.equal(contextServer('plugin_claudeql_claudeql'), 'claudeql');
  assert.equal(contextServer('linear'), 'linear');
  assert.ok(appServer('claude-app') && appServer('Claude_Browser') && !appServer('linear'));
});

test("plugin: what filled a session's context, each thing once, with its uses, and none of a sub-agent's", () => {
  const dir = tempDir();
  const file = path.join(dir, 's1.jsonl');
  session(file);
  // A sub-agent has its own context: it is not this session's.
  fs.mkdirSync(path.join(dir, 's1', 'subagents'), { recursive: true });
  const sub = path.join(dir, 's1', 'subagents', 'agent-1.jsonl');
  transcript(sub).raw({
    type: 'attachment',
    isSidechain: true,
    attachment: { type: 'instructions', files: [{ path: '/x/OTHER.md', type: 'Project', content: 'o'.repeat(4000) }] },
  });
  const { rows } = collectUsage([file, sub], 0);
  const c = rows[0].context;
  assert.equal(c.sessions, 1);
  assert.equal(c.requests, 3);
  // The first request measured twice what the parts and the prompt come to by a quarter of their characters: estimates are scaled by that.
  assert.ok(c.scale > 1.98 && c.scale <= 2, c.scale);
  assert.equal(c.start + c.prompt, FIRST, 'the first request, measured');
  const x = (n) => Math.round(n * c.scale);
  assert.equal(c.parts.system.tokens, x(1000));
  assert.equal(c.parts.memory.tokens, x(500), "CLAUDE.md once, though listed twice, and not the sub-agent's file");
  assert.equal(c.parts.memory.reads, 3 * x(500), 'read again at each of 3 requests');
  assert.deepEqual(Object.keys(c.memory), ['Project: CLAUDE.md'], 'a file name, never its folder');
  assert.equal(c.parts.tools.tokens, x(tokenGuess(tool('Bash', 'b'.repeat(800)))));
  // Gmail: two deferred names and its instructions, and no call.
  const gmail = c.servers['connector-bbbb2222'];
  assert.equal(gmail.tools, 2);
  assert.equal(gmail.calls, 0);
  assert.equal(gmail.tokens, x(tokenGuess(`mcp__${GMAIL}__send\n`)) + x(tokenGuess(`mcp__${GMAIL}__search\n`)) + x(30));
  // A skill whose name holds a colon is found by its whole name.
  assert.equal(c.skills['ops:deploy'].tokens, x(tokenGuess(`- ops:deploy: ${'d'.repeat(100)}\n`)));
  const linear = c.servers['connector-aaaa1111'];
  assert.equal(linear.calls, 1);
  assert.equal(linear.tools, 1);
  assert.ok(c.servers['claude-app'] && c.servers['claude-artifacts']);
  // A skill called by its short name is the one listed with its plugin's prefix.
  assert.equal(c.skills['ops:deploy'].uses, 1);
  assert.equal(c.skills['unused-one'].uses, 0);
  assert.equal(c.skills['unused-one'].sessions, 1);
});

test('plugin: a session counts on the day it started, and not when that day is not being sent', () => {
  const file = path.join(tempDir(), 's1.jsonl');
  const old = new Date(Date.now() - 3 * 86400000).toISOString();
  const t = transcript(file);
  t.raw({
    type: 'attachment',
    attachment: { type: 'instructions', files: [{ path: '/a/CLAUDE.md', type: 'Project', content: 'c'.repeat(400) }] },
  });
  t.raw({ type: 'user', timestamp: old, message: { role: 'user', content: 'go' } });
  t.raw({
    type: 'assistant',
    message: {
      id: 'b1',
      model: 'claude-opus-5-5',
      usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: 'ok' }],
    },
  });
  const { rows } = collectUsage([file], Date.now() - 86400000);
  assert.deepEqual(
    rows.map((r) => [r.context.sessions, r.context.start, r.context.requests]),
    [[0, 0, 1]],
    'it started before the days being sent: this day has its request alone',
  );
});

test('plugin: a Windows history read on Linux, as in WSL, still gives names and no folders', () => {
  const file = path.join(tempDir(), 's1.jsonl');
  const t = transcript(file, 's1', 'C:\\Users\\me\\shop');
  t.raw({
    type: 'attachment',
    attachment: {
      type: 'instructions',
      files: [{ path: 'C:\\Users\\me\\.claude\\CLAUDE.md', type: 'User', content: 'c'.repeat(400) }],
    },
  });
  t.raw({
    type: 'assistant',
    message: {
      id: 'b1',
      model: 'claude-opus-5-5',
      usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: 'ok' }],
    },
  });
  const [row] = collectUsage([file], 0).rows;
  assert.deepEqual([row.project, Object.keys(row.context.memory)], ['shop', ['User: CLAUDE.md']]);
});

test('server: keeps what each session loaded, prices carrying it, and says what to cut', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const today = new Date().toISOString().slice(0, 10);
  const x = (sessions, tokens, requests, more = {}) => ({ sessions, tokens, reads: tokens * requests, ...more });
  // 100 sessions of 50 requests. Cache reads on Opus 5.5 are $0.2 per million.
  const context = {
    sessions: 100,
    requests: 5000,
    start: 100 * 60000,
    parts: {
      system: x(100, 100 * 5000, 50),
      mcp_tools: x(100, 100 * 20000, 50),
      skills: x(100, 100 * 8000, 50),
      memory: x(100, 100 * 9000, 50),
    },
    servers: {
      'connector-bbbb2222': x(100, 100 * 4000, 50, { tools: 24, calls: 0 }),
      'connector-aaaa1111': x(100, 100 * 5000, 50, { tools: 110, calls: 900 }),
      'connector-c46b170f': x(100, 100 * 3000, 50, { tools: 100, calls: 2 }),
      Claude_Browser: x(100, 100 * 6000, 50, { tools: 30, calls: 0 }),
    },
    skills: { deploy: x(100, 100 * 60, 50, { uses: 12 }), 'unused-one': x(100, 100 * 3000, 50, { uses: 0 }) },
    memory: { 'Project: CLAUDE.md': x(100, 100 * 9000, 50) },
  };
  const row = {
    day: today,
    project: 'api',
    sessions: 100,
    minutes: 1,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out: 0, cr: 1e9, cw: 0 } },
    context,
  };
  assert.equal((await ws.send({ machine: 'm1', from: today, rows: [row] })).status, 200);
  ws.srv.app.db.run("UPDATE mcp_names SET name = 'Gmail' WHERE raw = 'connector-bbbb2222'");
  const d = (await ws.web.get('/api/app/context?days=7')).data;
  assert.equal(d.sessions, 100);
  assert.equal(d.startAvg, 60000);
  assert.equal(d.requestsAvg, 50);
  assert.equal(Number(d.readUsd.toFixed(9)), 2e-7);
  const other = d.parts.find((p) => p.name === 'other');
  assert.equal(other.tokens, 60000 - 42000, 'what the parts do not explain of the measured start');
  const byName = Object.fromEntries(d.servers.map((s) => [s.name, s]));
  assert.equal(byName.Gmail.status, 'unused');
  assert.equal(byName['connector-c46b170f'].status, 'rare');
  assert.equal(byName['connector-aaaa1111'].status, 'used');
  assert.equal(byName.Claude_Browser.status, 'app', "the app's own server is not something to cut");
  // Gmail: 4,000 tokens at each of 5,000 requests is 20M tokens read, $4.
  assert.equal(Number(byName.Gmail.cost.toFixed(2)), 4);
  assert.deepEqual(
    d.findings.map((f) => f.kind),
    ['server', 'server', 'skills'],
    'only what was never used is a saving',
  );
  assert.deepEqual(
    d.carry.map((f) => [f.kind, f.name]),
    [['memory', 'Project: CLAUDE.md']],
    'a memory file is what it costs to carry, not a saving',
  );
  assert.match(d.findings.find((f) => f.name === 'Gmail').text, /never called/);
  assert.ok(!d.findings.some((f) => f.name === 'Claude_Browser'));
  // Sending the day again replaces it.
  await ws.send({
    machine: 'm1',
    from: today,
    rows: [{ ...row, context: { ...context, sessions: 10, start: 10 * 60000 } }],
  });
  assert.equal((await ws.web.get('/api/app/context?days=7')).data.sessions, 10);
  // A plugin older than 0.14 sends the day with no context: the context stays.
  const { context: _, ...old } = row;
  await ws.send({ machine: 'm1', from: today, rows: [old] });
  assert.equal((await ws.web.get('/api/app/context?days=7')).data.sessions, 10);
  // Nothing sent for a project: an empty report.
  assert.equal((await ws.web.get('/api/app/context?days=7&project=none')).data.sessions, 0);
  // An agent reads the same, as text, through the plugin's tool.
  await ws.web.post(`/api/app/connections/${ws.connection}/agent`, { on: true });
  const tool = mcp({ CLAUDEQL_URL: ws.srv.origin, CLAUDEQL_TOKEN: ws.auth.authorization.slice(7) });
  try {
    const text = (await tool.tool('context', { days: 7 })).content[0].text;
    assert.match(text, /10 sessions/);
    assert.match(text, /What to cut/);
    assert.match(text, /\| Gmail \| unused \|/);
    assert.match(text, /never ran/);
  } finally {
    tool.close();
  }
});

test("plugin: two sessions add up their tokens and uses, and keep a server's tool count", () => {
  const dir = tempDir();
  const [a, b] = [path.join(dir, 's1.jsonl'), path.join(dir, 's2.jsonl')];
  session(a, 's1');
  session(b, 's2');
  const c = collectUsage([a, b], 0).rows[0].context;
  assert.equal(c.sessions, 2);
  assert.equal(c.requests, 6);
  const gmail = c.servers['connector-bbbb2222'];
  assert.equal(gmail.sessions, 2);
  assert.equal(gmail.tools, 2, 'a count, not a sum');
  assert.equal(c.servers['connector-aaaa1111'].calls, 2);
});

test('plugin: the scale is the median of measured over estimated, between 1 and 2, from sessions that sent their shape', () => {
  const c = (start, est, shaped = true) => ({ shaped, start, parts: { system: est } });
  assert.equal(contextScale([c(180, 100), c(170, 100), c(500, 100), c(900, 100, false)]), 1.8);
  assert.equal(contextScale([c(50, 100)]), 1);
  assert.equal(contextScale([c(1000, 100)]), 1, 'something stood in it that no line says');
  assert.equal(contextScale([c(1000, 100, false)]), 1);
});

test('server: the context report carries the period before, to set the start and its cost against', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const x = (sessions, tokens, requests) => ({ sessions, tokens, reads: tokens * requests });
  const row = (d, sessions, each) => ({
    day: d,
    project: 'api',
    sessions,
    minutes: 1,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out: 0, cr: 1e9, cw: 0 } },
    context: {
      sessions,
      requests: sessions * 10,
      start: sessions * each,
      parts: { system: x(sessions, sessions * each, 10) },
      servers: {},
      skills: {},
      memory: {},
    },
  });
  await ws.send({ machine: 'm1', from: day(1), to: day(1), rows: [row(day(1), 10, 40000)] });
  let d = (await ws.web.get('/api/app/context?days=7')).data;
  assert.equal(d.before, null, 'nothing was sent the week before');
  await ws.send({ machine: 'm1', from: day(9), to: day(9), rows: [row(day(9), 4, 30000)] });
  assert.equal(
    (await ws.web.get('/api/app/context?days=7')).data.before,
    null,
    'only a part of the week before is known',
  );
  await ws.send({ machine: 'm1', from: day(20), to: day(20), rows: [row(day(20), 1, 30000)] });
  d = (await ws.web.get('/api/app/context?days=7')).data;
  assert.deepEqual(
    [d.sessions, d.startAvg, d.before.sessions, d.before.startAvg, d.before.requestsAvg],
    [10, 40000, 4, 30000, 10],
  );
  assert.deepEqual(
    d.before.byDay.map((b) => b.day),
    [day(9)],
  );
  // 4 sessions × 30,000 tokens × 10 requests read from the cache at $0.2 per million.
  assert.equal(Number(d.before.carried.toFixed(4)), 0.24);
});

test('the update command brings the list of versions and then the plugin', () => {
  assert.match(
    UPDATE_COMMAND,
    /plugin marketplace update claudeql; claude plugin update claudeql@claudeql$/,
    'the list alone leaves the old plugin in place',
  );
});
