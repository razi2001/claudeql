// The figures of the context say what is so: what stood there before the first word, and not the first prompt, a copied history or a file that
// came later; each day its own requests; a use by its sessions; and growth by the session.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workspace, tempDir, runUsage, mcp } from './helpers.mjs';
import { collectUsage } from '../plugin/lib/usage.mjs';
import { steps } from '../server/context-head.mjs';

const DAY = 86400000;
const NOON = new Date(new Date().setHours(12, 0, 0, 0)).getTime();
const day = (n) => {
  const d = new Date(NOON - n * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ---------- the plugin ----------

let made = 0;
/** The lines of a session. The start has 5,000 tokens of system prompt, 9,000 of tools and 6,000 of CLAUDE.md, by a quarter of the characters. */
function lines(sid, at = NOON) {
  const list = [];
  let t = at;
  const add = (o) =>
    list.push({
      sessionId: sid,
      cwd: '/work/shop',
      uuid: `u${(made += 1)}`,
      timestamp: new Date(t).toISOString(),
      ...o,
    });
  const me = {
    list,
    at: (ms) => ((t = ms), me),
    shape: () => {
      const tools = [{ name: 'Bash', description: 'b'.repeat(36000 - 32) }];
      add({ type: 'api-request-shape', shape: { system: [{ text: 's'.repeat(20000) }], tools } });
      return me;
    },
    file: (file = '/work/shop/CLAUDE.md', size = 24000) => {
      const files = [{ path: file, type: 'Project', content: 'c'.repeat(size) }];
      add({ type: 'attachment', attachment: { type: 'instructions', files } });
      return me;
    },
    server: (name, size) => {
      add({
        type: 'attachment',
        attachment: { type: 'mcp_instructions_delta', addedNames: [name], addedBlocks: ['i'.repeat(size)] },
      });
      return me;
    },
    user: (text = 'go') => (add({ type: 'user', message: { role: 'user', content: text } }), me),
    ask: (read, { cached = 0, tool = null } = {}) => {
      t += 1000;
      const content = tool
        ? [{ type: 'tool_use', id: `t${made}`, name: tool, input: {} }]
        : [{ type: 'text', text: 'ok' }];
      const usage = {
        input_tokens: 0,
        cache_read_input_tokens: cached,
        cache_creation_input_tokens: read - cached,
        output_tokens: 9,
      };
      add({ type: 'assistant', message: { id: `m${made}`, model: 'claude-opus-5-5', usage, content } });
      return me;
    },
  };
  return me;
}
const save = (dir, name, list) => {
  const file = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(file, list.map((x) => `${JSON.stringify(x)}\n`).join(''));
  return file;
};
const contexts = (files, since = 0, more = {}) =>
  Object.fromEntries(
    collectUsage(files, since, undefined, more)
      .rows.filter((r) => r.context)
      .map((r) => [r.day, r.context]),
  );
const about = (n, want, what) => assert.ok(Math.abs(n - want) <= want * 0.02 + 2, `${what ?? ''} ${n}, not ${want}`);

test('a long first prompt is not in the start, and makes no part larger', () => {
  const dir = tempDir();
  const l = lines('a').shape().file().user('p'.repeat(160000)).ask(60000);
  const c = contexts([save(dir, 'a', l.list)])[day(0)];
  about(c.start, 20000, 'the start');
  about(c.prompt, 40000, 'the first prompt');
  about(c.memory['Project: CLAUDE.md'].tokens, 6000, 'CLAUDE.md');
});

test('what nobody can see in the first request, such as a picture, makes no part larger either', () => {
  const l = lines('a').shape().file().user('x').ask(60000);
  const c = contexts([save(tempDir(), 'a', l.list)])[day(0)];
  about(c.memory['Project: CLAUDE.md'].tokens, 6000);
  about(c.start, 60000, 'measured, so it stays');
});

test('a forked session is no new start: its copied history counts nowhere, its requests carry the start it copied', () => {
  const dir = tempDir();
  const a = lines('a').shape().file().user().ask(20000).ask(150000);
  const fa = save(dir, 'a', a.list);
  const b = lines('b')
    .at(NOON + 60000)
    .user('and now')
    .ask(151000)
    .ask(152000);
  const fb = save(dir, 'b', [...a.list.map((x) => ({ ...x, sessionId: 'b' })), ...b.list]);
  const { rows, runs } = collectUsage([fa, fb], 0);
  const c = rows[0].context;
  assert.deepEqual([c.sessions, c.requests], [1, 4]);
  about(c.start, 20000);
  about(c.memory['Project: CLAUDE.md'].reads, 4 * 6000);
  const fork = runs.find((r) => r.session === 'b');
  about(fork.start_tokens, 20000);
  assert.deepEqual([fork.requests, fork.top_tokens], [2, 152000]);
  // The copy can have new line ids: the answers keep theirs.
  const c2 = [...a.list, ...b.list].map((x, i) => ({ ...x, sessionId: 'b', uuid: `n${i}` }));
  assert.equal(contexts([fa, save(tempDir(), 'b', c2)])[day(0)].sessions, 1);
});

test('a session over several days counts once, on its first day, and its requests each on their own', () => {
  const l = lines('a', NOON - 3 * DAY)
    .shape()
    .file()
    .user()
    .ask(20000)
    .at(NOON)
    .user('more');
  for (let i = 0; i < 50; i += 1) l.ask(40000);
  const file = save(tempDir(), 'a', l.list);
  const whole = contexts([file]);
  assert.deepEqual([whole[day(3)].sessions, whole[day(3)].requests], [1, 1]);
  assert.deepEqual([whole[day(0)].sessions, whole[day(0)].start, whole[day(0)].requests], [0, 0, 50]);
  about(whole[day(0)].memory['Project: CLAUDE.md'].reads, 50 * 6000);
  assert.equal(whole[day(0)].memory['Project: CLAUDE.md'].sessions, 0);
  // Read from yesterday on, today says the very same: so a day can be sent again and again.
  assert.deepEqual(contexts([file], NOON - DAY)[day(0)], whole[day(0)]);
});

test('a file that came later is said apart, and read only by the requests after it', () => {
  const l = lines('a').shape().file().user().ask(20000);
  for (let i = 0; i < 20; i += 1) l.ask(30000);
  l.file('/work/shop/api/AGENTS.md').ask(36000);
  const m = contexts([save(tempDir(), 'a', l.list)])[day(0)].memory;
  about(m['Project: CLAUDE.md'].tokens, 6000);
  const late = m['Project: AGENTS.md'];
  assert.deepEqual([late.sessions, late.tokens, late.later_sessions], [0, 0, 1]);
  about(late.later_tokens, 6000);
  about(late.reads, 6000);
});

test('a run says what its context did: requests, the largest, and how often the start was written again', () => {
  const l = lines('a')
    .shape()
    .file()
    .user('x'.repeat(4000))
    .ask(21000)
    .ask(30000, { cached: 21000 })
    .ask(31000)
    .ask(32000, { cached: 31000 });
  const [run] = collectUsage([save(tempDir(), 'a', l.list)], 0).runs;
  about(run.start_tokens, 20000);
  assert.deepEqual([run.requests, run.top_tokens, run.rewrites], [4, 32000, 1]);
});

test('numbers only: nothing that is sent names a folder', () => {
  const l = lines('a')
    .shape()
    .file('/work/shop/very-secret/CLAUDE.md')
    .user()
    .ask(20000)
    .file('/work/shop/hush/CLAUDE.md')
    .ask(26000);
  const sent = JSON.stringify(collectUsage([save(tempDir(), 'a', l.list)], 0));
  assert.doesNotMatch(sent, /very-secret|hush|\/work/);
});

// ---------- the server ----------

const part = (sessions, tokens, requests, more = {}) => ({
  sessions,
  tokens: sessions * tokens,
  reads: sessions * tokens * requests,
  ...more,
});
/** One day of a machine: sessions of one project with these parts: { memory: { name: tokens }, servers: { name: [tokens, calls] } }. */
function rowOf(
  d,
  sessions,
  { project = 'api', memory = {}, servers = {}, own = 14000, old = false, start = null } = {},
) {
  const all = own + [...Object.values(memory), ...Object.values(servers).map(([t]) => t)].reduce((a, b) => a + b, 0);
  const of = (list, f) => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, f(v)]));
  const later = old ? {} : { later_sessions: 0, later_tokens: 0 };
  return {
    ...{ day: d, project, sessions, minutes: 1, tool_calls: 0, edits: 0, commands: 0, errors: 0 },
    models: { 'claude-opus-5-5': { in: 0, out: 0, cr: 1e6 * sessions, cw: 0 } },
    mcps: Object.fromEntries(Object.entries(servers).flatMap(([k, [, calls]]) => (calls ? [[k, calls]] : []))),
    context: {
      ...{ sessions, requests: sessions * 10, start: sessions * (start ?? all) },
      ...(old ? {} : { prompt: 0 }),
      parts: {
        system: part(sessions, 5000, 10, later),
        tools: part(sessions, own - 5000, 10, later),
        memory: part(
          sessions,
          Object.values(memory).reduce((a, b) => a + b, 0),
          10,
          later,
        ),
        mcp_tools: part(
          sessions,
          Object.values(servers).reduce((a, [t]) => a + t, 0),
          10,
          later,
        ),
      },
      servers: of(servers, ([t, calls]) => part(sessions, t, 10, { tools: 9, calls, ...later })),
      skills: {},
      memory: of(memory, (t) => part(sessions, t, 10, later)),
    },
  };
}
const runOf = (id, d, mcps, project = 'api') => ({
  ...{ id: `${id}:0`, session: id, project, skill: null, start: `${d}T09:00:00Z`, end: `${d}T09:10:00Z`, day: d },
  ...{
    minutes: 5,
    turns: 1,
    tool_calls: 1,
    edits: 0,
    commands: 0,
    errors: 0,
    interrupts: 0,
    subagents: 0,
    compactions: 0,
  },
  ...{ models: { 'claude-opus-5-5': { in: 0, out: 9, cr: 100, cw: 0 } }, sub_tokens: 0, steps: {}, mcps },
});
const ask = async (ws, q) => (await ws.web.get(`/api/app/context?${q}`)).data;
/** Rows one send at a time takes: one per day. */
const sendDays = async (ws, rows, more = {}) => {
  const days = rows.map((r) => r.day).sort();
  const r = await ws.send({ machine: 'm1', shape: 9, from: days[0], to: days.at(-1), rows, ...more });
  assert.equal(r.status, 200, r.text);
};
const adds = (h) => {
  assert.equal(
    h.parts.reduce((a, p) => a + p.tokens, 0),
    h.start,
    'the parts add up to the start',
  );
  assert.equal(
    h.groups.reduce((a, g) => a + g.tokens, 0),
    h.start,
    'the groups too',
  );
  for (const w of h.weeks)
    assert.equal(
      Object.values(w.groups).reduce((a, b) => a + b, 0),
      w.start,
      'and each week',
    );
};

test('a server with many calls in one session of a hundred is rare, and says in how many it was used', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const servers = { figma: [2000, 90], sentry: [900, 0] };
  const runs = [runOf('s1', day(1), { figma: 90 }), runOf('s2', day(1), {})];
  await sendDays(ws, [rowOf(day(1), 100, { servers })], { runs });
  const d = await ask(ws, 'days=30');
  const figma = d.servers.find((s) => s.name === 'figma');
  assert.deepEqual([figma.status, figma.used, figma.calls], ['rare', 1, 90]);
  const p = d.head.parts.find((x) => x.name === 'figma');
  assert.deepEqual([p.used, p.sessions, p.lastUsed, p.unused], [1, 100, day(1), false]);
  const s = d.head.parts.find((x) => x.name === 'sentry');
  assert.deepEqual([s.used, s.lastUsed, s.unused, s.yours], [0, null, true, true]);
  adds(d.head);
});

test('never used is said of the project that is asked for, and not of two sessions', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await sendDays(ws, [
    rowOf(day(1), 40, { servers: { figma: [2000, 0], fresh: [500, 0] } }),
    rowOf(day(1), 9, { project: 'design', servers: { figma: [2000, 4] } }),
    rowOf(day(2), 3, { project: 'tiny', servers: { figma: [2000, 0] } }),
  ]);
  const unused = async (p) =>
    (await ask(ws, `days=30&project=${p}`)).head.parts.filter((x) => x.unused).map((x) => x.name);
  assert.deepEqual(await unused('api'), ['figma', 'fresh']);
  assert.deepEqual(await unused('design'), []);
  assert.deepEqual(await unused('tiny'), [], 'three sessions say nothing');
  const all = (await ask(ws, 'days=30')).head;
  assert.equal(all.parts.find((x) => x.name === 'figma').unused, false);
  assert.deepEqual(all.projects.map((p) => p.name).sort(), ['api', 'design', 'tiny']);
});

test('growth is by the session: more sessions of a heavy project are none, a heavier file is, with its day', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const file = (t) => ({ memory: { 'Project: CLAUDE.md': t } });
  const rows = (web) =>
    Array.from({ length: 60 }, (_, i) => 59 - i).flatMap((n) => [
      rowOf(day(n), n < 30 ? 20 : 4, { project: 'heavy', own: 30000 }),
      rowOf(day(n), 4, { project: 'web', own: 14000, ...file(web(n)) }),
    ]);
  await sendDays(
    ws,
    rows(() => 2000),
  );
  let h = (await ask(ws, 'days=30')).head;
  assert.equal(h.before, h.start, 'five times the sessions of the heavy project');
  assert.deepEqual([h.since, h.cuts], [null, []]);
  // Then web's CLAUDE.md gets 4,000 tokens more, twelve days ago.
  await sendDays(
    ws,
    rows((n) => (n <= 12 ? 6000 : 2000)),
    { replace: true },
  );
  h = (await ask(ws, 'days=30&project=web')).head;
  assert.deepEqual([h.start, h.before], [20000, 16000]);
  assert.deepEqual(h.since, {
    name: 'CLAUDE.md',
    kind: 'file',
    day: day(12),
    tokens: 4000,
    each: 4000,
    project: 'web',
  });
  adds(h);
  const all = (await ask(ws, 'days=30')).head;
  assert.deepEqual([all.since.tokens, all.since.each, all.since.project], [667, 4000, 'web']);
  assert.equal(all.start - all.before, 667);
  // And is cut again, four days ago.
  await sendDays(
    ws,
    rows((n) => (n <= 4 ? 1000 : n <= 12 ? 6000 : 2000)),
    { replace: true },
  );
  h = (await ask(ws, 'days=30&project=web')).head;
  assert.equal(h.since, null, 'it did not stay');
  assert.deepEqual(h.cuts, [
    { day: day(4), name: 'CLAUDE.md', kind: 'file', before: 20000, after: 15000, tokens: 5000, project: 'web' },
  ]);
});

test('a part that only looks larger, while the measured start did not move, is no change', () => {
  const rows = (start) =>
    Array.from({ length: 12 }, (_, i) => ({ day: `d${i}`, n: 5, v: i < 6 ? 1000 : 5000, start: start(i) }));
  assert.equal(steps(rows(() => 40000)).length, 0);
  const [s, ...more] = steps(rows((i) => (i < 6 ? 36000 : 40000)));
  assert.deepEqual([s.day, s.by, more.length], ['d6', 4000, 0]);
  // One odd day is no change, and neither is a server that is there every other day.
  const bumpy = (v) => Array.from({ length: 12 }, (_, i) => ({ day: `d${i}`, n: 5, v: v(i), start: 30000 + v(i) }));
  assert.equal(steps(bumpy((i) => (i === 6 ? 5000 : 0))).length, 0);
  assert.equal(steps(bumpy((i) => (i % 2 ? 5000 : 0))).length, 0);
});

test('days of an older plugin keep working, and are never held against newer ones, which count otherwise', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const file = { memory: { 'Project: CLAUDE.md': 6000 } };
  // It counted the first prompt into every part: 20,000 tokens read as 35,000.
  const old = (n) => rowOf(day(n), 5, { old: true, own: 21000, memory: { 'Project: CLAUDE.md': 14000 } });
  const days = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
  await sendDays(ws, days(60, 1).map(old), { shape: 8 });
  let h = (await ask(ws, 'days=30&project=api')).head;
  assert.deepEqual([h.ready, h.start, h.before, h.weeks.length >= 7], [true, 35000, 35000, true]);
  adds(h);
  // The update sends its 30 days once more, in the place of the old ones.
  await sendDays(
    ws,
    days(29, 0).map((n) => rowOf(day(n), 5, file)),
  );
  const d = await ask(ws, 'days=30&project=api');
  h = d.head;
  assert.deepEqual([d.sessions, h.start, h.before], [150, 20000, null], 'no fall of 15,000 that nobody made');
  assert.deepEqual([h.since, h.cuts], [null, []]);
  assert.ok(h.weeks.length <= 6 && h.weeks.every((w) => w.start === 20000), 'the chart has one measure');
});

test('a day with only later requests of earlier sessions keeps them, and starts nothing', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const today = rowOf(day(0), 1, { memory: { 'Project: CLAUDE.md': 6000 } });
  const c = today.context;
  Object.assign(c, { sessions: 0, start: 0, requests: 50 });
  for (const list of [c.parts, c.memory])
    for (const x of Object.values(list)) Object.assign(x, { sessions: 0, tokens: 0, reads: x.reads * 5 });
  await sendDays(ws, [rowOf(day(3), 1, { memory: { 'Project: CLAUDE.md': 6000 } }), today]);
  const d = await ask(ws, 'days=7');
  assert.deepEqual([d.sessions, d.requests, d.startAvg], [1, 60, 20000]);
  assert.equal(d.memory[0].tokens, 6000);
  assert.deepEqual(
    d.byDay.map((x) => x.day),
    [day(3)],
  );
  adds(d.head);
});

test('nothing measured, or all of it by nobody: not ready, and no figure', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const empty = { ready: false, start: 0, before: null, sessions: 0, since: null };
  const lists = { parts: [], groups: [], weeks: [], cuts: [], projects: [] };
  assert.deepEqual((await ask(ws, 'days=30')).head, { ...empty, ...lists });
});

test('an update of the plugin sends its days once more, and leaves the sessions from before them to the figures they have', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const root = tempDir();
  const home = tempDir();
  fs.mkdirSync(path.join(root, 'p'));
  // Two sessions that go on until today: one from before the 30 days, one from inside them.
  const l = (sid, n) =>
    lines(sid, NOON - n * DAY)
      .shape()
      .file()
      .user()
      .ask(20000)
      .at(Date.now() - 5000)
      .user('more')
      .ask(30000)
      .ask(30000).list;
  save(path.join(root, 'p'), 'old', l('old', 40));
  save(path.join(root, 'p'), 'new', l('new', 9));
  const env = {
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: ws.auth.authorization.slice(7),
    CLAUDEQL_TRANSCRIPTS: root,
    CLAUDEQL_HOME: home,
  };
  const send = async () => assert.equal((await runUsage({ ...env, CLAUDEQL_USAGE_FORCE: '1' })).err, '');
  const requests = async () => (await ask(ws, 'days=90')).requests;
  // What the older plugin had sent of the first one: all three requests on its first day.
  await ws.send({
    ...{ machine: 'm1', shape: 8, from: day(40), to: day(40) },
    rows: [
      {
        ...rowOf(day(40), 1, { project: 'shop', old: true }),
        context: { ...rowOf(day(40), 1, { old: true }).context, requests: 3 },
      },
    ],
  });
  fs.writeFileSync(path.join(home, 'machine'), 'm1');
  const state = path.join(home, 'usage.json');
  await send(); // finds out how this server is named in the file
  const saved = JSON.parse(fs.readFileSync(state, 'utf8'));
  const [to] = Object.keys(saved.targets);
  saved.targets[to] = { sentDay: day(1), sentAt: 1, shape: 8 };
  fs.writeFileSync(state, JSON.stringify(saved));
  await send();
  assert.equal(await requests(), 3 + 3, 'three of each session');
  await send();
  assert.equal(await requests(), 6, 'and no more on the next send');
});

test('the tool says in how many sessions a server was used', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  await sendDays(ws, [rowOf(day(1), 100, { servers: { figma: [2000, 90] } })], {
    runs: [runOf('s1', day(1), { figma: 90 })],
  });
  await ws.web.post(`/api/app/connections/${ws.connection}/agent`, { on: true });
  const tool = mcp({ CLAUDEQL_URL: ws.srv.origin, CLAUDEQL_TOKEN: ws.auth.authorization.slice(7) });
  try {
    assert.match((await tool.tool('context', { days: 7 })).content[0].text, /figma \| rare \|.*\| 1 of 100 \| 90 \|/);
  } finally {
    tool.close();
  }
});
