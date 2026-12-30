// Two hundred people at once: what keeps a small server from running out of time and memory.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { keptAnswers } from '../server/kept.mjs';
import { openDb, hashToken } from '../server/db.mjs';
import { tallies } from '../server/followups.mjs';
import { startServer, client, signUp, tempDir } from './helpers.mjs';

const answer = (ws = 'w', more = {}) => ({ ws, raw: Buffer.from('1'), zip: null, ...more });

test('a large team hears of what came in once in a while, a small one at once', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T10:00:00Z') });
  try {
    const k = keptAnswers();
    assert.equal(k.news('w', 'a'), 'a');
    k.put('world', 300, answer());
    assert.equal(k.news('w', 'b'), 'b', 'worked out in less than half a second: at once');
    assert.equal(k.get('world'), null);

    k.put('world', 900, answer());
    k.put('weeks', 600, answer());
    k.put('other', 9000, answer('v'));
    mock.timers.tick(10000);
    assert.equal(k.news('w', 'c'), 'b', 'a second and a half of work: not yet');
    assert.ok(k.get('world') && k.get('weeks'), 'and whoever asks gets the answer from before');
    mock.timers.tick(20000);
    assert.equal(k.news('w', 'd'), 'd', 'twenty times as long as it took');

    k.put('world', 60000, answer());
    mock.timers.tick(59000);
    assert.equal(k.news('w', 'e'), 'd');
    mock.timers.tick(1000);
    assert.equal(k.news('w', 'e'), 'e', 'a minute at most');
    assert.equal(k.get('world'), null, 'and all of it is read anew');

    k.put('world', 60000, answer());
    assert.equal(k.news('w', 'f', 'one more person'), 'f', 'a person or a computer that came is said at once');
    k.put('world', 60000, answer());
    k.forget('w');
    assert.equal(k.news('w', 'g', 'one more person'), 'g', 'somebody changed something: nothing is held back');
    k.put('cuts', 60000, answer('w', { over: true }));
    assert.equal(k.news('w', 'h', 'one more person'), 'h', 'days that are over are not worked out again');
  } finally {
    mock.timers.reset();
  }
});

test('when a computer was last seen is written down once a minute, and its first call at once', async (tc) => {
  const { origin, app, close } = await startServer();
  tc.after(close);
  const sara = client(origin);
  await signUp(sara, origin, 'user_sara');
  const { token } = (await sara.post('/api/app/connections', { label: 'Laptop' })).data;
  const seen = () =>
    app.db.get(
      'SELECT last_used_at AS used, plugin_at AS plugin FROM connections WHERE token_hash = ?',
      hashToken(token),
    );
  const set = (used, plugin) =>
    app.db.run(
      'UPDATE connections SET last_used_at = ?, plugin_at = ? WHERE token_hash = ?',
      used,
      plugin,
      hashToken(token),
    );
  const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
  const calls = async (path, body = {}) =>
    assert.equal((await client(origin).post(path, body, { authorization: `Bearer ${token}` })).status, 200);
  const metrics = () => calls('/api/otel/v1/metrics', { resourceMetrics: [] });
  const rules = () => calls('/api/v1/rules', { project: 'api' });

  assert.deepEqual({ ...seen() }, { used: null, plugin: null });
  await metrics();
  assert.ok(seen().used && !seen().plugin);
  await rules();
  assert.ok(seen().plugin, 'the first call of the plugin is written down, though the computer was just seen');

  const [near, far] = [ago(30), ago(90)];
  set(near, near);
  await metrics();
  await rules();
  assert.deepEqual({ ...seen() }, { used: near, plugin: near }, 'half a minute ago: it stays');
  set(far, far);
  await metrics();
  assert.ok(seen().used > far && seen().plugin === far);
  await rules();
  assert.ok(seen().plugin > far);
  const ahead = ago(-86400);
  set(ahead, ahead);
  await rules();
  assert.ok(seen().used < ahead, 'a clock that was wrong does not stay');
});

test('what all requests hold in memory has a limit: who comes then sends again later, and the server goes on', async (tc) => {
  const { origin, close } = await startServer({ mostHeld: 300000 });
  tc.after(close);
  const sara = client(origin);
  await signUp(sara, origin, 'user_sara');
  const { token } = (await sara.post('/api/app/connections', { label: 'Laptop' })).data;
  const send = (size) =>
    client(origin)
      .post(
        '/api/v1/usage',
        { machine: 'm', from: new Date().toISOString().slice(0, 10), rows: [], more: 'x'.repeat(size) },
        { authorization: `Bearer ${token}` },
      )
      .then((r) => r.status);
  assert.equal(await send(200000), 200);
  // One stands half sent, so the server holds 200,000 of it for as long as the test wants: a second does not fit.
  const text = JSON.stringify({
    machine: 'm',
    from: new Date().toISOString().slice(0, 10),
    rows: [],
    more: 'x'.repeat(250000),
  });
  const slow = http.request(`${origin}/api/v1/usage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': text.length, authorization: `Bearer ${token}` },
  });
  const ended = new Promise((done, failed) =>
    slow.on('response', (r) => done(r.resume().statusCode)).on('error', failed),
  );
  slow.write(text.slice(0, 200000));
  let second = 200;
  for (let i = 0; i < 200 && second === 200; i++) {
    second = await send(200000); // fits until the first part of the other is there
    if (second === 200) await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(second, 503, 'two of them do not fit: who comes second is told so');
  slow.end(text.slice(200000));
  assert.equal(await ended, 200, 'and the first is taken');
  assert.equal(await send(400000), 503, 'nor does one that is larger than all may be');
  assert.equal(await send(200000), 200, 'what was refused is not counted any more');
  assert.equal((await sara.get('/api/auth/state')).status, 200);
});

test('what campaigns collected is read without a whole task, and one export of telemetry writes each sum once', async (tc) => {
  const file = path.join(tempDir(), 'load.db');
  const db = openDb(file);
  const asked = [];
  tallies({ ...db, all: (sql, ...args) => (asked.push([sql, args]), db.all(sql, ...args)) }, 'w');
  db.close();
  const raw = new DatabaseSync(file);
  const plan = asked
    .flatMap(([sql, args]) => raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args))
    .map((r) => r.detail);
  raw.close();
  assert.ok(
    plan.some((d) => /SEARCH t USING COVERING INDEX tasks_answered/.test(d)),
    plan.join('\n'),
  );

  const { origin, app, close } = await startServer();
  tc.after(close);
  const sara = client(origin);
  await signUp(sara, origin, 'user_sara');
  const { token } = (await sara.post('/api/app/connections', { label: 'Laptop' })).data;
  let writes = 0;
  const { run } = app.db;
  app.db.run = (sql, ...args) => {
    if (/INSERT INTO otel_cost/.test(sql)) writes += 1;
    return run(sql, ...args);
  };
  const now = Date.now();
  const points = (name, values) => ({
    name,
    sum: {
      aggregationTemporality: 1,
      dataPoints: values.map(([model, type, asDouble]) => ({
        asDouble,
        startTimeUnixNano: `${now - 60000}000000`,
        timeUnixNano: `${now}000000`,
        attributes: Object.entries({ model, type, 'session.id': 's' }).map(([key, v]) => ({
          key,
          value: { stringValue: v },
        })),
      })),
    },
  });
  const [opus, haiku] = ['claude-opus-4-5', 'claude-haiku-4-5'];
  const metrics = [
    points('claude_code.cost.usage', [
      [opus, 'a', 0.5],
      [opus, 'b', 0.25],
      [haiku, 'a', 2],
    ]),
    points('claude_code.token.usage', [
      [opus, 'input', 10],
      [opus, 'output', 5],
      [haiku, 'input', 7],
    ]),
  ];
  const send = () =>
    client(origin).post(
      '/api/otel/v1/metrics',
      { resourceMetrics: [{ scopeMetrics: [{ metrics }] }] },
      { authorization: `Bearer ${token}` },
    );
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200, 'the same again');
  assert.equal(writes, 4, 'two models in two tables');
  for (const table of ['otel_cost', 'otel_cost_by'])
    assert.deepEqual(
      app.db.all(`SELECT model, cost, tokens FROM ${table} ORDER BY model`).map((r) => ({ ...r })),
      [
        { model: haiku, cost: 2, tokens: 7 },
        { model: opus, cost: 0.75, tokens: 15 },
      ],
    );
});
