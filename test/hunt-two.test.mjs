// Defects once found in the numbers, the server, the search and the Claude line, one test each. Invented data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb } from '../server/db.mjs';
import { worldData, comparable } from '../server/world.mjs';
import { contextReport } from '../server/context.mjs';
import { indexWorld } from '../web/world.mjs';
import { sumWords } from '../web/story.mjs';
import { understand } from '../web/ask.mjs';
import { costMost, paletteEntries, rankEntries, claudeEntry } from '../web/palette.mjs';
import { thingTable } from '../web/rank.mjs';
import { dataTo } from '../web/notes.mjs';
import { lastWeek } from '../web/period.mjs';
import { startServer, client, signUp, enter, workspace } from './helpers.mjs';

const TODAY = Date.UTC(2026, 5, 15, 12);
const day = (n, today = TODAY) => new Date(today - n * 86400000).toISOString().slice(0, 10);
function seed() {
  const db = openDb(':memory:');
  db.run("INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'Acme', '2026-01-01')");
  db.run(
    "INSERT INTO users (id, workspace_id, name, email, role, created_at) VALUES ('u1', 'w1', 'Ana', 'ana@x.io', 'owner', '2026-01-01')",
  );
  return db;
}
const model = (db, d, mtok) =>
  db.run(
    "INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write) VALUES ('w1','u1','m',?,'api','claude-sonnet-4-5',0,?,0,0)",
    d,
    mtok * 1e6,
  );
const calls = (db, d, kind, name, uses) =>
  db.run(
    "INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses) VALUES ('w1','u1','m',?,'api',?,?,?)",
    d,
    kind,
    name,
    uses,
  );
const context = (db, d, kind, name, uses = 0) =>
  db.run(
    "INSERT INTO usage_context (workspace_id, user_id, machine, day, project, kind, name, sessions, tokens, reads, uses, items) VALUES ('w1','u1','m',?,'api',?,?,5,100,100,?,1)",
    d,
    kind,
    name,
    uses,
  );

test('answers of a real task are counted for its skills and its servers: their names come as words with commas', () => {
  const db = seed();
  db.run("INSERT INTO campaigns (id, workspace_id, name, created_at) VALUES ('c1', 'w1', 'Watch', '2026-01-01')");
  db.run(
    "INSERT INTO questions (id, workspace_id, text, kind, created_at, campaign_id) VALUES ('q1', 'w1', 'What slowed you down?', 'text', '2026-01-01', 'c1')",
  );
  const said = (task, skills, mcps) => {
    db.run(
      "INSERT INTO tasks (workspace_id, task_id, user_id, project, at, minutes, tokens, cost, tool_calls, edits, commands, errors, retries, interrupts, skills, mcps) VALUES ('w1',?,'u1','api',?,1,1,0,1,0,0,0,0,0,?,?)",
      task,
      `${day(1)}T09:00:00Z`,
      skills,
      mcps,
    );
    db.run(
      "INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, text, at) VALUES ('w1', ?, 'q1', 'u1', 'api', 'Slow', ?)",
      task,
      `${day(1)}T09:01:00Z`,
    );
  };
  said('t1', 'team:ship,review', 'linear');
  said('t2', 'review', '');
  calls(db, day(1), 'skill', 'review', 2);
  calls(db, day(1), 'skill', 'team:ship', 1);
  calls(db, day(1), 'mcp', 'linear', 1);
  const w = indexWorld(worldData(db, 'w1', 7, { today: TODAY, name: 'Acme' }));
  const answers = (kind, name) => w.byKind[kind].find((t) => t.name === name)?.answers?.now;
  assert.deepEqual([answers('skill', 'review'), answers('skill', 'team:ship'), answers('server', 'linear')], [2, 1, 1]);
});

test('a period is compared with nothing unless all of the one before is known', () => {
  const db = seed();
  model(db, day(20), 1);
  model(db, day(1), 1);
  assert.equal(comparable(db, 'w1', day(6)), true);
  assert.equal(comparable(db, 'w1', day(29)), false);
  assert.equal(worldData(db, 'w1', 30, { today: TODAY, name: 'Acme' }).before, null);
  const w = worldData(db, 'w1', 14, { today: TODAY, name: 'Acme' });
  assert.equal(w.firstDay, day(20));
  assert.equal(w.before, null, 'known in part: the days that are missing would read as a rise');
  assert.equal(
    indexWorld({ ...w, before: { from: day(27), to: day(14) } }).before,
    null,
    'also from a server that still compares',
  );
  assert.match(dataTo({ ...w, lastDay: day(4) }), /^Data to 11 Jun$/);
  assert.equal(
    dataTo({ ...w, lastDay: day(4) }, lastWeek()),
    '',
    'a week without use, and use after it: not a broken connection',
  );
  assert.equal(worldData(db, 'w1', 7, { today: TODAY, name: 'Acme' }).machines, 0);
});

test('used at no cost is not gone, and stays in its list', () => {
  assert.deepEqual(sumWords(0, 14), ['', 'was $14'], 'its sum says what it was, not that it is gone');
  const html = thingTable([
    { name: 'a', now: 3 },
    { name: 'b', now: 0, ran: true },
    { name: 'c', now: 0 },
  ]);
  const names = (part) => [...part.matchAll(/class="rt-a" title="(\w)"/g)].map((m) => m[1]);
  const [list, folded] = html.split('<details');
  assert.deepEqual([names(list), names(folded)], [['a', 'b'], ['c']]);
});

test('agent context: a skill that ran and a server that was called are not "never" used, and the calls are those of the servers list', () => {
  const db = seed();
  context(db, day(1), 'session', '');
  context(db, day(1), 'skill', 'early');
  context(db, day(1), 'skill', 'unused');
  context(db, day(1), 'server', 'linear', 3);
  calls(db, day(40), 'skill', 'early', 2);
  calls(db, day(2), 'mcp', 'linear', 9);
  const r = contextReport(db, 'w1', 7, {}, {}, TODAY);
  assert.equal(r.servers.find((s) => s.name === 'linear').calls, 9);
  assert.deepEqual(r.skills.map((s) => [s.name, s.status]).sort(), [
    ['early', 'rare'],
    ['unused', 'unused'],
  ]);
});

test('one bad address never stops the server; the app is sent small, once', async () => {
  const srv = await startServer();
  try {
    const { port } = new URL(srv.origin);
    const raw = (path, headers = {}) =>
      new Promise((ok, no) => {
        http
          .get({ port, path, headers: { host: 'localhost', ...headers } }, (res) => {
            let n = 0;
            res.on('data', (b) => {
              n += b.length;
            });
            res.on('end', () => ok({ status: res.statusCode, headers: res.headers, n }));
          })
          .on('error', no);
      });
    assert.equal((await raw('//')).status, 400);
    const whole = await raw('/app.js');
    const small = await raw('/app.js', { 'accept-encoding': 'gzip' });
    assert.equal(small.headers['content-encoding'], 'gzip');
    assert.ok(small.n < whole.n / 2);
    const again = await raw('/app.js', { 'accept-encoding': 'gzip', 'if-none-match': small.headers.etag });
    assert.deepEqual([again.status, again.n], [304, 0]);
  } finally {
    await srv.close();
  }
});

test("only the owner revokes another person's machine; each person revokes their own", async () => {
  const srv = await startServer();
  try {
    const [owner, member] = [client(srv.origin), client(srv.origin)];
    await signUp(owner, srv.origin);
    const code = (await owner.get('/api/app/invite')).data.link.split('join/')[1];
    await enter(member, 'user_two', { inviteCode: code, name: 'Ben' });
    const make = async (c) => (await c.post('/api/app/connections', { label: 'PC' })).data.id;
    const [his, hers] = [await make(member), await make(owner)];
    assert.equal((await member.post(`/api/app/connections/${hers}/revoke`)).status, 403);
    assert.equal((await member.post(`/api/app/connections/${hers}/agent`, { on: true })).status, 403);
    assert.equal((await member.post(`/api/app/connections/${his}/revoke`)).status, 200);
    assert.equal((await owner.post(`/api/app/connections/${hers}/revoke`)).status, 200);
  } finally {
    await srv.close();
  }
});

test('the same days sent again under a new machine id are counted once; two machines that differ both count', async () => {
  const { srv, web, send } = await workspace();
  try {
    const d = day(1, Date.now());
    const rows = (out) => [
      {
        day: d,
        project: 'api',
        sessions: 2,
        minutes: 10,
        tool_calls: 1,
        edits: 0,
        commands: 0,
        errors: 0,
        models: { 'claude-sonnet-4-5': { in: 0, out, cr: 0, cw: 0 } },
      },
    ];
    const cost = async () => (await web.get('/api/app/usage?days=7')).data.totals.cost;
    await send({ machine: 'old-id', from: d, rows: rows(1e6) });
    const one = await cost();
    assert.ok(one > 0);
    await send({ machine: 'new-id', from: d, rows: rows(1e6) });
    assert.equal(await cost(), one);
    await send({ machine: 'laptop', from: d, rows: rows(2e6) });
    assert.ok(Math.abs((await cost()) - 3 * one) < 1e-6);
  } finally {
    await srv.close();
  }
});

test('the Claude line: a question about campaigns opens them, an order makes one', () => {
  const ctx = {
    at: '#/home/usage',
    places: [
      { text: 'log-failures', href: '#/home/skill/log-failures', sub: 'Skill' },
      { text: 'log-failures', href: '#/home/campaign/c1', sub: 'Campaign' },
    ],
  };
  const first = (t) => understand(t, ctx)[0];
  for (const t of ['which campaigns are live', 'what did the campaigns find', 'delete the old campaign'])
    assert.equal(first(t).href, '#/home/campaigns', t);
  assert.equal(first('how is the log-failures campaign going').href, '#/home/campaign/c1');
  for (const t of ['which campaigns are live', 'how do we measure cost'])
    assert.ok(!understand(t, ctx).some((o) => /Make a campaign/.test(o.label)), t);
  for (const t of ['make a campaign about deploys', 'ask the agents why deploys fail?', 'watch the deploy skill'])
    assert.match(first(t).prompt, /^\/claudeql:campaign /, t);
});

test('the search finds ordinary words, and leads on to Claude', () => {
  const list = paletteEntries(
    {
      things: [
        { kind: 'server', name: 'linear', now: 5, before: 1, unit: 'count' },
        { kind: 'skill', name: 'linear-notes', now: 5, before: 1, unit: 'usd' },
      ],
    },
    30,
  );
  const first = (q) => rankEntries(list, q)[0]?.text;
  assert.deepEqual(
    ['linear server', 'dark mode', 'sign out', 'connect a machine', 'invite someone', 'export my data']
      .map(first)
      .map((t) => String(t).toLowerCase()),
    ['linear', 'switch theme (light or dark)', 'sign out', 'machines', 'add people', 'export your usage'],
  );
  assert.deepEqual(rankEntries(list, 'why did my cost go up'), []);
  assert.deepEqual(
    costMost([
      { now: null, unit: 'usd' },
      { now: 0, unit: 'usd' },
      { now: 9, unit: 'count' },
      { now: 5, unit: 'usd' },
    ]).length,
    1,
    'only what costs something',
  );
  assert.equal(claudeEntry('  why  so much ').prompt, '/claudeql:why why so much');
});
