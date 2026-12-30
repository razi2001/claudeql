// What the estimate rests on: the price list against the official page, each request priced by itself as Claude Code prices it, and
// what cost more (fast mode, long prompts) told apart from the transcript to the screen, also next to Claude Code's own cost counter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { workspace, client, transcript, tempDir, runHook, runUsage } from './helpers.mjs';
import { openDb } from '../server/db.mjs';
import { PRICES, PRICED_APART, plainModel, plainSql, estimate, costSql, isPriced, modelId } from '../server/prices.mjs';
import { pricedParts, readTranscript } from '../plugin/lib/core.mjs';
import { collectUsage } from '../plugin/lib/usage.mjs';
import { sameModel } from '../server/pick.mjs';
import { modelName } from '../web/compare.mjs';

/**
 * https://platform.claude.com/docs/en/about-claude/pricing, read on 25 December 2026, in dollars per million tokens:
 * input, cache write for 5 minutes, for an hour, cache read, output. Change it with PRICES, from the page.
 */
const PAGE = {
  'claude-fable-5-2': [8, 10, 16, 0.2, 40],
  'claude-mythos-5-2': [8, 10, 16, 0.2, 40],
  'claude-fable-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-mythos-5-1': [10, 12.5, 20, 0.25, 50],
  'claude-fable-5': [10, 12.5, 20, 1, 50],
  'claude-mythos-5': [10, 12.5, 20, 1, 50],
  'claude-opus-5-6': [4, 5, 8, 0.2, 20],
  'claude-opus-5-5': [4, 5, 8, 0.2, 20],
  'claude-opus-5': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-8': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-7': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-6': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-5-20251101': [5, 6.25, 10, 0.5, 25],
  'claude-opus-4-1-20250805': [15, 18.75, 30, 1.5, 75],
  'claude-opus-4-20250514': [15, 18.75, 30, 1.5, 75],
  'claude-opus-4-0': [15, 18.75, 30, 1.5, 75],
  'claude-sonnet-5-6': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5-5': [2, 2.5, 4, 0.1, 10],
  'claude-sonnet-5': [2, 2.5, 4, 0.2, 10],
  'claude-sonnet-4-6': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4-5-20250929': [3, 3.75, 6, 0.3, 15],
  'claude-sonnet-4-20250514': [3, 3.75, 6, 0.3, 15],
  'claude-haiku-5-5': [0.1, 0.125, 0.2, 0.01, 0.5],
  'claude-haiku-5-5-over-100k': [0.5, 0.625, 1, 0.05, 2.5],
  'claude-haiku-4-5-20251001': [1, 1.25, 2, 0.1, 5],
  // Fast mode: the page gives input and output, and says that the cache multipliers of the model apply on top.
  'claude-fable-5-2-fast': [16, 20, 32, 0.4, 80],
  'claude-mythos-5-2-fast': [16, 20, 32, 0.4, 80],
  'claude-opus-5-6-fast': [8, 10, 16, 0.4, 40],
  'claude-opus-5-5-fast': [8, 10, 16, 0.4, 40],
  'claude-opus-5-fast': [10, 12.5, 20, 1, 50],
};
const M = 1e6;
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a}, not ${b}`);

test('the list is the official page: every model and its five prices, in JavaScript and in SQL, whoever served it', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE t (model TEXT, input INTEGER, output INTEGER, cache_read INTEGER, cache_write INTEGER, cache_write_1h INTEGER)',
  );
  const inSql = (model, ...t) => {
    db.exec('DELETE FROM t');
    db.prepare('INSERT INTO t VALUES (?,?,?,?,?,?)').run(model, ...t);
    return db.prepare(`SELECT ${costSql()} AS c, ${plainSql('model')} AS own FROM t`).get();
  };
  for (const [name, [input, write, hour, read, output]] of Object.entries(PAGE)) {
    for (const [what, price, js, sql] of [
      ['input', input, { input: M }, [M, 0, 0, 0, 0]],
      ['output', output, { output: M }, [0, M, 0, 0, 0]],
      ['cache read', read, { cacheRead: M }, [0, 0, M, 0, 0]],
      ['cache write', write, { cacheWrite: M }, [0, 0, 0, M, 0]],
      ['cache write for an hour', hour, { cacheWrite: M, cacheWrite1h: M }, [0, 0, 0, M, M]],
    ]) {
      near(estimate(name, js), price, `${name}, ${what}`);
      near(inSql(name, ...sql).c, price, `${name}, ${what}, in SQL`);
    }
    assert.equal(inSql(name, 0, 0, 0, 0, 0).own, plainModel(name));
  }
  // The names of other clouds and the long context mark are the same model, with what cost more still said at the end.
  for (const [said, id] of [
    ['us.anthropic.claude-opus-5-5-v1:0', 'claude-opus-5-5'],
    ['claude-opus-5-5@20260922-fast', 'claude-opus-5-5-20260922-fast'],
    ['anthropic.claude-haiku-5-5-v1:0-over-100k', 'claude-haiku-5-5-over-100k'],
    ['claude-opus-5-5[1m]', 'claude-opus-5-5'],
  ])
    assert.equal(modelId(said), id);
  assert.equal(isPriced('glm-5-fast'), false);
  assert.equal(plainModel('glm-5-fast'), 'glm-5-fast', 'only Claude has a price apart');
  // A fast row costs twice its model in every column: the multipliers of the cache come on top of the price of fast mode.
  for (const p of PRICES.filter(([x]) => x.endsWith('-fast'))) {
    const own = PRICES.find(
      ([x]) => !x.endsWith('-fast') && new RegExp(`^${x.replaceAll('*', '.*')}$`).test(p[0].replace('*-fast', '')),
    );
    assert.deepEqual(
      p.slice(1),
      own.slice(1).map((v) => v * 2),
      p[0],
    );
  }
});

const none = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const MIXED = {
  input_tokens: 1234,
  output_tokens: 3456,
  cache_read_input_tokens: 45678,
  cache_creation_input_tokens: 2345,
  cache_creation: { ephemeral_1h_input_tokens: 1234, ephemeral_5m_input_tokens: 1111 },
};
const asked = (n, out = 0, more = {}) => ({ type: 'message', ...none, input_tokens: n, output_tokens: out, ...more });
const advice = (model) => ({ type: 'advisor_message', model, ...none, input_tokens: 100000, output_tokens: 1000 });
const HAIKU = 'claude-haiku-5-5';
const OPUS = 'claude-opus-5-5';
/** What Claude Code 2.1.358 itself charged for an answer with this usage. */
const CHARGED = [
  [OPUS, MIXED, 0.0986186],
  [OPUS, { ...MIXED, speed: 'standard' }, 0.0986186],
  [OPUS, { ...MIXED, speed: 'fast' }, 0.1972372],
  ['claude-fable-5-2', { ...MIXED, speed: 'fast' }, 0.3762032],
  ['claude-opus-5', { ...MIXED, speed: 'fast' }, 0.2693855],
  ['claude-opus-4-8', { ...MIXED, speed: 'fast' }, 0.2693855],
  // A model that has no price for fast mode pays its own.
  ['claude-sonnet-5-5', { ...MIXED, speed: 'fast' }, 0.0493093],
  ['claude-haiku-4-5', { ...MIXED, speed: 'fast' }, 0.02693855],
  // More than 100,000 tokens, cache reads and writes too. 100,000 is not more.
  [HAIKU, MIXED, 0.002693855],
  [HAIKU, { ...none, input_tokens: 100000 }, 0.01],
  [HAIKU, { ...none, input_tokens: 10, cache_read_input_tokens: 99991 }, 0.00500455],
  // One answer made of several requests: each is priced alone. A list that is not the whole is not used.
  [HAIKU, { ...none, input_tokens: 120000, iterations: [asked(60000), asked(60000)] }, 0.012],
  [HAIKU, { ...none, input_tokens: 180000, iterations: [asked(60000), asked(120000)] }, 0.066],
  [
    HAIKU,
    { ...none, input_tokens: 180000, output_tokens: 1000, iterations: [asked(60000, 500), asked(120000, 500)] },
    0.0675,
  ],
  [HAIKU, { ...none, input_tokens: 240000, iterations: [asked(120000), asked(120000)] }, 0.12],
  [HAIKU, { ...none, input_tokens: 60000, iterations: [asked(60000), asked(60000)] }, 0.006],
  [HAIKU, { ...none, input_tokens: 120000, iterations: [asked(60000), asked(120000)] }, 0.06],
  // The advisor is in no other number, at its own price and never in fast mode. A summary of the context and a model that stood in are not charged.
  [OPUS, { ...none, input_tokens: 50000, iterations: [asked(50000), advice('claude-fable-5-2')] }, 1.04],
  [OPUS, { ...none, input_tokens: 50000, speed: 'fast', iterations: [asked(50000), advice('claude-fable-5-2')] }, 1.24],
  [HAIKU, { ...none, input_tokens: 121000, iterations: [asked(60000), advice(OPUS), asked(61000)] }, 0.4321],
  [
    OPUS,
    { ...none, input_tokens: 50000, iterations: [asked(100000, 1000, { type: 'compaction' }), asked(50000)] },
    0.2,
  ],
  [
    OPUS,
    { ...none, input_tokens: 50000, iterations: [asked(50000), asked(100000, 1000, { type: 'fallback_message' })] },
    0.2,
  ],
];

test('each request is priced by itself, as Claude Code itself charged it', () => {
  for (const [model, usage, dollars] of CHARGED) {
    const cost = pricedParts(model, usage).reduce(
      (a, [name, t]) =>
        a + estimate(name, { input: t.in, output: t.out, cacheRead: t.cr, cacheWrite: t.cw, cacheWrite1h: t.w1 }),
      0,
    );
    near(cost, dollars, `${model} ${JSON.stringify(usage)}`);
  }
  // A line that says things nobody expects is read as far as it goes.
  for (const iterations of [
    null,
    'x',
    [null, 3, { type: 'advisor_message' }, { type: 'advisor_message', model: '<none>' }],
  ])
    assert.equal(pricedParts(OPUS, { ...none, input_tokens: 5, iterations }).length, 1);
});

/** A session of a skill: Opus standard ($2) and fast ($4), Haiku with 100,000 tokens ($0.01) and with 200,000 ($0.10). $6.11 in all. */
function session(file) {
  const t = transcript(file, 's1');
  const answer = (id, model, usage) =>
    t.raw({
      type: 'assistant',
      message: { id, model, usage: { ...none, ...usage }, content: [{ type: 'text', text: id }] },
    });
  t.command('deploy');
  t.tool('Edit', { file_path: '/work/app/a.js' });
  answer('a1', OPUS, { output_tokens: 100000, speed: 'standard' });
  answer('a2', OPUS, { output_tokens: 100000, speed: 'fast' });
  answer('a2', OPUS, { output_tokens: 100000, speed: 'fast' }); // a message is written once for each of its parts
  answer('a3', HAIKU, { input_tokens: 100000 });
  answer('a4', HAIKU, { input_tokens: 200000 });
  // All of it at one moment: a session that goes on over midnight is on two days.
  const at = new Date().toISOString();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/"timestamp":"[^"]+"/g, `"timestamp":"${at}"`));
  return file;
}
const T = (o) => ({ in: 0, out: 0, cr: 0, cw: 0, w1: 0, ...o });
const SENT = {
  [OPUS]: { ...T({ out: 200000 }), parts: { fast: T({ out: 100000 }) } },
  [HAIKU]: { ...T({ in: 300000 }), parts: { 'over-100k': T({ in: 200000 }) } },
};
/** The same, as a plugin from before the parts sends it. */
const whole = (models) => Object.fromEntries(Object.entries(models).map(([k, { parts, ...m }]) => [k, m]));
const FOUND = { [OPUS]: 2, [`${OPUS}-fast`]: 4, [HAIKU]: 0.01, [`${HAIKU}-over-100k`]: 0.1 };
const show = async (ws, ql, more = {}) => (await ws.web.post('/api/app/query', { ql, days: 30, ...more })).data;
const byModel = async (ws, ql = 'SHOW cost BY model') =>
  Object.fromEntries((await show(ws, ql)).rows.map((r) => [r.model, Number(r.cost.toFixed(6))]));
const total = async (ws, ql = 'SHOW cost') => Number((await show(ws, ql)).rows[0].cost.toFixed(6));

test('from the transcript to the screen: the same dollars in the day, the hour, the skill, the run and the task', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const [home, root] = [tempDir(), tempDir()];
  fs.mkdirSync(path.join(root, 'app'));
  const file = session(path.join(root, 'app', 's1.jsonl'));
  const { rows, runs } = collectUsage([file], 0);
  assert.deepEqual(rows[0].models, SENT, 'the model holds all of its tokens, and parts say which cost more');
  for (const models of [rows[0].skill_models.deploy, runs[0].models]) assert.deepEqual(models, SENT);
  assert.deepEqual(Object.keys(readTranscript(file, 0).models), [OPUS, `${OPUS}-fast`, HAIKU, `${HAIKU}-over-100k`]);

  const env = {
    CLAUDEQL_URL: ws.srv.origin,
    CLAUDEQL_TOKEN: ws.auth.authorization.slice(7),
    CLAUDEQL_HOME: home,
    CLAUDEQL_TRANSCRIPTS: root,
  };
  const made = (
    await ws.web.post('/api/app/campaigns', {
      name: 'Haiku',
      items: [{ type: 'measure', metric: 'tokens', conditions: [{ f: 'model', v: 'haiku-5-5' }] }],
    })
  ).data;
  const hook = await runHook(
    {
      hook_event_name: 'Stop',
      session_id: 's1',
      transcript_path: file,
      cwd: path.dirname(file),
      stop_hook_active: false,
    },
    env,
  );
  assert.equal(hook.code, 0, hook.err);
  assert.equal((await runUsage({ ...env, CLAUDEQL_USAGE_FORCE: '1' })).err, '');
  assert.deepEqual(await byModel(ws), FOUND);
  assert.equal(await total(ws), 6.11);
  assert.equal(await total(ws, 'SHOW cost WHERE skill = "deploy"'), 6.11);
  assert.deepEqual(
    await byModel(ws, 'SHOW cost BY hour, model LAST 2d').then((m) => Object.keys(m).sort()),
    Object.keys(FOUND).sort(),
  );
  const { db } = ws.srv.app;
  near(db.get('SELECT cost FROM runs').cost, 6.11, 'the run');
  near(db.get('SELECT cost FROM tasks').cost, 6.11, 'the task');
  assert.equal((await ws.web.get(`/api/app/campaigns/${made.id}`)).data.runs, 1, 'the campaign on haiku-5-5 has it');
});

test("next to Claude Code's own counter: with telemetry, without, for half a day, and for one machine of two", async (tc) => {
  // Noon of yesterday: the same day for everybody, at any hour this runs.
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const noon = Date.parse(`${day}T12:00:00Z`);
  const row = (models) => ({
    day,
    project: 'api',
    sessions: 1,
    minutes: 1,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models,
  });
  // As Claude Code sends them: the steps of one export share their start and end, and a running total has a start of its own.
  const point = (model, dollars, tokens, { speed, late = 0, running } = {}) => {
    const attributes = Object.entries({
      model,
      'session.id': 's',
      query_source: 'main',
      ...(speed ? { speed } : {}),
    }).map(([key, v]) => ({ key, value: { stringValue: v } }));
    const [start, end] = [running ?? noon + (late - 1) * 60000, noon + late * 60000].map((ms) => `${ms}000000`);
    const sum = (v, more = []) => ({
      aggregationTemporality: running ? 2 : 1,
      dataPoints: [{ asDouble: v, startTimeUnixNano: start, timeUnixNano: end, attributes: [...attributes, ...more] }],
    });
    return {
      resourceMetrics: [
        {
          scopeMetrics: [
            {
              metrics: [
                { name: 'claude_code.cost.usage', sum: sum(dollars) },
                {
                  name: 'claude_code.token.usage',
                  sum: sum(tokens, [{ key: 'type', value: { stringValue: 'output' } }]),
                },
              ],
            },
          ],
        },
      ],
    };
  };
  // 1M tokens each way. Fast: $20 and $40, told apart by their speed. Long: $0.50 and $2.50, of which it says nothing; here they come a minute later.
  for (const { model, part, plain, dear, as } of [
    { model: OPUS, part: 'fast', plain: 20, dear: 40, as: { speed: 'fast' } },
    { model: HAIKU, part: 'over-100k', plain: 0.5, dear: 2.5, as: { late: 1 } },
  ]) {
    const models = (n) => ({ [model]: { ...T({ out: 2 * n * M }), parts: { [part]: T({ out: n * M }) } } });
    const costs = async (points, second) => {
      const ws = await workspace();
      const api = client(ws.srv.origin);
      try {
        assert.equal((await ws.send({ machine: 'm1', from: day, rows: [row(models(1))] })).status, 200);
        if (second) {
          const { token } = (await ws.web.post('/api/app/connections', { label: 'Second' })).data;
          await api.post(
            '/api/v1/usage',
            { machine: 'm2', from: day, rows: [row(models(second))] },
            { authorization: `Bearer ${token}` },
          );
        }
        for (const p of points) assert.equal((await api.post('/api/otel/v1/metrics', p, ws.auth)).status, 200);
        const m = await byModel(ws);
        assert.deepEqual(Object.keys(m).sort(), [model, `${model}-${part}`], 'and no row for dollars nobody can place');
        near(await total(ws), m[model] + m[`${model}-${part}`], 'the total is its rows');
        return [m[model], m[`${model}-${part}`]];
      } finally {
        await ws.srv.close();
      }
    };
    const [S, F] = [(by = 1, n = M) => point(model, plain * by, n), (by = 1, n = M) => point(model, dear * by, n, as)];
    assert.deepEqual(await costs([]), [plain, dear], 'without telemetry: the estimate');
    assert.deepEqual(await costs([S(), F()]), [plain, dear], 'with telemetry: counted once');
    assert.deepEqual(await costs([S(), F(), S(), F()]), [plain, dear], 'an export that is sent again');
    const R = (by) => [
      point(model, plain * by, M * by, { running: 1 }),
      point(model, dear * by, M * by, { ...as, running: 2 }),
    ];
    assert.deepEqual(await costs([...R(0.5), ...R(1)]), [plain, dear], 'running totals');
    assert.deepEqual(
      await costs([S(0.9), F(0.9)]),
      [plain * 0.9, dear * 0.9],
      "a price of one's own that Claude Code knows",
    );
    // Half the day, whichever half it was: the rest keeps its estimate, so the day is whole.
    for (const half of [[S()], [F()], [S(0.5, M / 2), F(0.5, M / 2)]])
      assert.deepEqual(await costs(half), [plain, dear], 'half a day');
    // The second machine did twice the work and sends no telemetry: it keeps its estimate.
    assert.deepEqual(await costs([S(0.9), F(0.9)], 2), [plain * 2.9, dear * 2.9], 'one machine of two');
  }
});

test('the name of a model means all of its requests, and a name with what cost more only those', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const day = new Date().toISOString().slice(0, 10);
  assert.equal(
    (
      await ws.send({
        machine: 'm1',
        from: day,
        rows: [
          {
            day,
            project: 'api',
            sessions: 1,
            minutes: 1,
            tool_calls: 0,
            edits: 0,
            commands: 0,
            errors: 0,
            models: { ...SENT, 'claude-opus-5': T({ out: 1000000 }) },
          },
        ],
      })
    ).status,
    200,
  );
  const cost = (v, more) =>
    show(ws, `SHOW cost WHERE model = "${v}"`, more).then((d) => Number(d.rows[0].cost.toFixed(6)));
  for (const v of ['haiku-5-5', HAIKU, 'Claude-Haiku-5-5']) assert.equal(await cost(v), 0.11, v);
  for (const v of ['haiku-5-5-over-100k', `${HAIKU}-over-100k`, '*over-100k']) assert.equal(await cost(v), 0.1, v);
  assert.equal(await cost('opus-5-5'), 6);
  assert.equal(await cost('opus-5'), 25, 'not the ones whose name goes on');
  assert.equal(await cost('*opus*'), 31);
  assert.equal(await cost(HAIKU, { alone: true }), 0.01, 'the page of a row counts that row');
  assert.match((await show(ws, 'SHOW cost WHERE model = "haiku-9"')).note, /No model is called/);
  // The conditions of a campaign. What the hook sends names the model alone too.
  for (const [used, wanted, yes] of [
    [`${OPUS}-fast`, 'opus-5-5', true],
    [`${OPUS}-fast`, OPUS, true],
    [`${OPUS}-fast`, 'opus-5-5-fast', true],
    [OPUS, 'opus-5-5-fast', false],
    [`${OPUS}-fast`, 'opus-5', false],
    ['claude-opus-5-5-20260922-fast', 'opus-5-5', true],
    [`${HAIKU}-over-100k`, HAIKU, true],
    ['glm-5-fast', 'glm-5', false],
  ])
    assert.equal(sameModel(used, wanted), yes, `${used}, ${wanted}`);
  // The app offers each model once.
  const offered = JSON.stringify((await ws.web.get('/api/app/names')).data.models ?? []);
  assert.doesNotMatch(offered, /fast|over-100k/);
});

test('what cost more reads well: every kind has words, and only behind the name of a Claude', () => {
  assert.equal(modelName(`${HAIKU}-over-100k`), 'haiku-5-5, prompts over 100K');
  assert.equal(modelName(`${OPUS}-fast`), 'opus-5-5, fast mode');
  for (const p of PRICED_APART) {
    const said = modelName(`${OPUS}-${p}`);
    assert.ok(said.startsWith('opus-5-5, ') && !said.includes('undefined') && !said.includes(`-${p}`), said);
  }
  for (const [name, said] of [
    [OPUS, 'opus-5-5'],
    ['glm-5-fast', 'glm-5-fast'],
    ['claude-haiku-4-5-20251001', 'haiku-4-5-20251001'],
    [null, ''],
    ['', ''],
  ])
    assert.equal(modelName(name), said);
});

test('a plugin and a server of different ages: the numbers of the model are whole, and an update tells past days apart but never makes one smaller', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const day = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
  const send = (models, shape) =>
    ws.send({
      machine: 'm1',
      from: day,
      shape,
      rows: [{ day, project: 'api', sessions: 1, minutes: 1, tool_calls: 0, edits: 0, commands: 0, errors: 0, models }],
    });
  // A plugin from before the parts: one price for each model, as it was.
  await send(whole(SENT), 7);
  assert.deepEqual(await byModel(ws), { [OPUS]: 4, [HAIKU]: 0.03 });
  // The new one sends the same tokens and says which cost more. A server that does not read parts has the same rows as before.
  assert.equal((await send(SENT, 8)).data.kept, undefined);
  assert.deepEqual(await byModel(ws), FOUND);
  assert.equal(ws.srv.app.db.get('SELECT SUM(input + output) AS n FROM usage_models').n, 500000, 'no token twice');
  // Some transcripts of that day are gone since: the day stays.
  assert.deepEqual((await send({ [OPUS]: T({ out: 100000 }) }, 8)).data.kept, [day]);
  await send(whole(SENT), 7);
  ws.srv.app.db.run('UPDATE usage_sent SET shape = 7, shape_at = NULL');
  assert.deepEqual(
    (await send({ [OPUS]: T({ out: 100000 }) }, 8)).data.kept,
    [day],
    'also in the very send of the update',
  );
  // Parts that say more than there is, or nothing that can be read, change no total.
  await send(
    {
      [OPUS]: { ...T({ out: 200000 }), parts: { fast: { out: 9e9, in: 5 }, odd: { out: 7 }, 'over-100k': 'x' } },
      [HAIKU]: { ...T({ in: 300000 }), parts: 'x' },
    },
    8,
  );
  assert.deepEqual(await byModel(ws), { [`${OPUS}-fast`]: 8, [HAIKU]: 0.03 });
});

test('another price list: the runs and tasks of a file are priced again, once, and what was never told apart stays one row', async () => {
  const dbFile = path.join(tempDir(), 'c.db');
  const ws = await workspace({ dbFile });
  const at = new Date(Date.now() - 60000).toISOString();
  await ws.send({
    machine: 'm1',
    from: at.slice(0, 10),
    rows: [],
    runs: [
      { id: 'r:0', session: 'r', project: 'api', start: at, end: at, models: SENT },
      { id: 'o:0', session: 'o', project: 'api', start: at, end: at, models: whole(SENT) },
    ],
  });
  await client(ws.srv.origin).post(
    '/api/v1/questions',
    { project: 'api', edits: 1, task: 'r:1', run: 'r:0', models: `${OPUS}-fast:0:100000:0:0:0` },
    ws.auth,
  );
  const cost = (db, table, id) => db.get(`SELECT cost FROM ${table} WHERE ${id}`).cost;
  near(cost(ws.srv.app.db, 'tasks', "task_id = 'r:1'"), 4, 'the task');
  // As if another list had priced them: everything at half.
  ws.srv.app.db.run('UPDATE runs SET cost = cost / 2');
  ws.srv.app.db.run('UPDATE tasks SET cost = cost / 2');
  ws.srv.app.db.run("UPDATE meta SET v = 'an older list' WHERE k = 'prices'");
  ws.srv.app.db.close();
  await ws.srv.close();
  for (const again of [false, true]) {
    const db = openDb(dbFile);
    near(cost(db, 'runs', "id = 'r:0'"), 6.11, 'a run whose parts are known');
    near(cost(db, 'runs', "id = 'o:0'"), 4.03, 'an old one at one price for each model');
    near(cost(db, 'tasks', "task_id = 'r:1'"), 4, again ? 'not twice' : 'its task');
    db.close();
  }
});
