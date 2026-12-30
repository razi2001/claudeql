// Any week of the past, and the weeks side by side: week= on every address that takes days (server/access.mjs), /api/app/weeks
// (server/weeks.mjs), and which computers are new (server/computers.mjs). The rule under test: a week says what it said on its Sunday night.
import './london.mjs';
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hashToken, openDb } from '../server/db.mjs';
import { takesDays } from '../server/access.mjs';
import { worldData } from '../server/world.mjs';
import { mondayOf, addDays, weeksData } from '../server/weeks.mjs';
import { fillDemo } from '../scripts/demo-data.mjs';
import { ROOT, startServer, client, tempDir } from './helpers.mjs';
import { flat } from './source.mjs';

// A Thursday noon, the same on every run. The demo has its days from the real clock, so there the moment this file was read stands still.
const REAL = Date.now();
const NOW = Date.parse('2026-12-17T12:00:00Z');
const at = (time) => mock.timers.setTime(time);
before(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
after(() => mock.timers.reset());
const day = (n, from = NOW) => new Date(from - n * 86400000).toISOString().slice(0, 10);
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.006, `${why}: ${a} is not ${b}`);

/** A server on this database, asked as its first person. It ends with the test. */
async function open(t, opts) {
  const s = await startServer(opts);
  t.after(s.close);
  const user = s.app.db.get('SELECT * FROM users ORDER BY rowid LIMIT 1');
  if (user)
    s.app.db.run(
      "INSERT OR REPLACE INTO web_sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2099-01-01')",
      hashToken('t'),
      user.id,
    );
  const headers = (zone) => ({ cookie: 'ai_session=t', ...(zone == null ? {} : { 'x-claudeql-tz': String(zone) }) });
  const c = client(s.origin);
  const ok = (r, p) => (assert.equal(r.status, 200, `${p}: ${r.text.slice(0, 200)}`), r.data);
  return {
    ...s,
    db: s.app.db,
    get: async (p, zone) => ok(await c.get(`/api/app/${p}`, headers(zone)), p),
    post: async (p, body, zone) => ok(await c.post(`/api/app/${p}`, body, headers(zone)), p),
  };
}
const insert = (db, table, row) =>
  db.run(
    `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`,
    ...Object.values(row),
  );

/** A company of 100 days with a little of everything each day, and never twice the same. */
const company = (db) => db.tx(() => fill(db));
function fill(db) {
  let s = 5;
  const int = (n) => ((s = (s * 16807) % 2147483647) % n) + 1;
  insert(db, 'workspaces', { id: 'w', name: 'Acme', created_at: '2026-01-01' });
  for (const id of ['u1', 'u2'])
    insert(db, 'users', {
      id,
      workspace_id: 'w',
      name: id === 'u1' ? 'Ana' : 'Ben',
      role: 'owner',
      created_at: '2026-01-01',
    });
  insert(db, 'campaigns', { id: 'c', workspace_id: 'w', name: 'Asks', created_at: '2026-01-01', active: 1 });
  insert(db, 'questions', {
    id: 'q',
    workspace_id: 'w',
    text: 'What slowed you down?',
    kind: 'text',
    campaign_id: 'c',
    problems: 1,
    created_at: '2026-01-01',
  });
  for (let n = 100; n >= 0; n -= 1)
    for (const user_id of ['u1', 'u2']) {
      const base = { workspace_id: 'w', user_id, machine: `m-${user_id}`, day: day(n) };
      const spent = () => ({ input: 0, output: int(900000), cache_read: 0, cache_write: 0 });
      for (const project of ['app', 'api']) {
        const here = { ...base, project };
        insert(db, 'usage_days', {
          ...here,
          sessions: 1,
          minutes: int(50),
          tool_calls: int(40),
          edits: 1,
          commands: 1,
          errors: int(5),
        });
        for (const model of ['claude-sonnet-4-5', 'claude-opus-4-5'])
          insert(db, 'usage_models', { ...here, model, ...spent() });
        insert(db, 'usage_skills', { ...here, skill: 'ship', model: 'claude-sonnet-4-5', ...spent() });
        insert(db, 'usage_tools', { ...here, kind: 'skill', name: 'ship', uses: int(4) });
        insert(db, 'usage_tools', { ...here, kind: 'mcp', name: 'github', uses: int(30) });
        const id = `${user_id}-${n}-${project}`;
        insert(db, 'runs', {
          ...{
            workspace_id: 'w',
            id: `${id}:0`,
            session: id,
            user_id,
            machine: base.machine,
            project,
            skill: 'ship',
            routine: null,
          },
          ...{
            start_at: `${day(n)}T09:00:00.000Z`,
            end_at: `${day(n)}T09:20:00.000Z`,
            day: day(n),
            minutes: 20,
            turns: 1,
            tool_calls: 3,
          },
          ...{
            edits: 0,
            commands: 0,
            errors: int(3),
            interrupts: 0,
            subagents: 0,
            compactions: 0,
            models: '{}',
            tokens: 1000,
          },
          ...{ sub_tokens: 0, cost: int(300) / 100, steps: '{}', mcps: '{}', updated_at: day(n) },
        });
        if (int(3) > 1)
          insert(db, 'answers', {
            ...{
              workspace_id: 'w',
              task_id: id,
              question_id: 'q',
              user_id,
              project,
              text: 'The tests',
              theme: int(2) > 1 ? 'slow-tests' : 'no-docs',
            },
            at: `${day(n)}T09:30:00.000Z`,
          });
      }
      if (user_id === 'u1') {
        insert(db, 'usage_routines', {
          ...base,
          project: 'app',
          routine: 'night',
          model: 'claude-sonnet-4-5',
          ...spent(),
        });
        insert(db, 'usage_routine_runs', { ...base, project: 'app', routine: 'night', runs: int(3), minutes: 5 });
      }
    }
}
const WEEKS = Array.from({ length: 13 }, (_, i) => addDays('2026-09-14', 7 * i));
const USD = "SUM(output * CASE model WHEN 'claude-opus-4-5' THEN 25 ELSE 15 END) / 1e6";

test('a week is a Monday to a Sunday, and a date that is none is none', () => {
  for (const d of ['2026-12-14', '2026-12-17', '2026-12-20']) assert.equal(mondayOf(d), '2026-12-14');
  assert.equal(mondayOf('2027-01-01'), '2026-12-28');
  for (const d of [null, undefined, '', 'yesterday', '2026-02-31', '2026-13-01', '2026-12', "2026-12-14'"])
    assert.equal(mondayOf(d), null);
});

test('every address that takes days takes a week', () => {
  let n = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'server/routes'))) {
    const code = flat(fs.readFileSync(path.join(ROOT, 'server/routes', f), 'utf8'));
    for (const part of code.split(/\bon\((?='(?:GET|POST)', ?'\/api\/app\/)/).slice(1)) {
      const [, method, route] = /^'(GET|POST)', ?'([^']+)'/.exec(part);
      const uses = /\b(period|daysOf|runFilters)\(url|\bboardDays\(|\bboardWithData\(|\breadBoard\(/.test(
        part.split(/\n? on\('/)[0],
      );
      const url = route.replaceAll('([^/]+)', 'x');
      if (uses) n += 1;
      assert.equal(takesDays(method, url), uses, `${method} ${route} (${f}): TAKES_DAYS of server/access.mjs`);
    }
  }
  assert.ok(n > 15, `${n} addresses found`);
});

test('each month is what its days add up to, and month= stands on it on every address that takes days', async (t) => {
  const file = path.join(tempDir(), 'months.db');
  const db = openDb(file);
  company(db); // known since 8 September
  const s = await open(t, { dbFile: file });
  const all = await s.get('months');
  assert.deepEqual([all.by, all.running], ['month', true]);
  assert.deepEqual(
    all.weeks,
    ['2026-09', '2026-10', '2026-11', '2026-12'],
    'the first is there: 23 of its 30 days are known',
  );
  assert.deepEqual(all.part, [true, false, false, false], 'and is told apart');
  const ENDS = { '2026-10': '2026-10-31', '2026-11': '2026-11-30' };
  for (const [i, month] of all.weeks.entries()) {
    const world = await s.get(`world?month=${month}`);
    if (ENDS[month]) assert.deepEqual([world.from, world.to], [`${month}-01`, ENDS[month]]);
    near(all.total[i], world.totals.cost.now, `the cost of ${month}`);
    for (const x of world.things) {
      const w = all.things.find((o) => o.kind === x.kind && (o.uid ?? o.name) === (x.uid ?? x.name));
      near(w?.w[i] ?? 0, x.now, `${x.kind} ${x.name} in ${month}`);
      for (const [p, v] of Object.entries(x.in))
        near(w?.in[all.projects.indexOf(world.projects[p])]?.[i] ?? 0, x.kind === 'theme' ? (v[4] ?? 0) : v[0], x.name);
    }
    const usage = await s.get(`usage?month=${month}`);
    near(
      usage.rows.reduce((a, r) => a + r.cost, 0),
      all.total[i],
      'the usage',
    );
    const query = await s.post('query', { ql: 'SHOW cost BY project', month });
    near(
      query.rows.reduce((a, r) => a + r.cost, 0),
      all.total[i],
      'the view',
    );
  }
  const nov = await s.get('world?month=2026-11');
  assert.deepEqual([nov.days, nov.before], [30, { from: '2026-10-02', to: '2026-10-31' }], 'as many days before it');
  const dec = await s.get('world?month=2026-12');
  assert.deepEqual(
    [dec.days, dec.to, dec.before],
    [17, '2026-12-17', null],
    'the running one is compared with nothing',
  );
  assert.equal((await s.get('world?month=2027-01')).days, 30, 'one to come is no month');
  const ana = all.things.find((x) => x.uid === 'u1');
  assert.ok(ana.byItself.every((v, i) => v > 0 && v <= ana.w[i]));
});

test('the long periods are answered for as many days as they say, and are compared only where the time before is known', async (t) => {
  const file = path.join(tempDir(), 'long.db');
  const db = openDb(file);
  company(db);
  const s = await open(t, { dbFile: file });
  for (const days of [180, 365]) {
    for (const p of [
      'world',
      'usage',
      'routines',
      'browse',
      'context',
      'savings',
      'campaigns',
      'runs',
      'problems',
      'orbit',
    ])
      await s.get(`${p}?days=${days}`);
    const world = await s.get(`world?days=${days}`);
    assert.deepEqual([world.days, world.before], [days, null], 'nothing is known of the time before');
    near(world.totals.cost.now, db.get(`SELECT ${USD} AS n FROM usage_models`).n, 'all there is');
    const said = await s.post('query', { ql: 'SHOW cost BY project', days });
    assert.equal(said.days, days);
  }
});

test('each whole week is what the days of that week add up to, and the thirteen are the 91 days', async (t) => {
  const file = path.join(tempDir(), 'weeks.db');
  const db = openDb(file);
  company(db);
  const s = await open(t, { dbFile: file });
  const all = await s.get('weeks');
  assert.deepEqual(all.weeks, [...WEEKS, '2026-12-14'], 'thirteen whole weeks and the running one');
  assert.equal(all.running, true);
  const sql = (q, from, to) => db.get(q, from, to).n ?? 0;
  const cost = (from, to) => sql(`SELECT ${USD} AS n FROM usage_models WHERE day BETWEEN ? AND ?`, from, to);
  const count = (table, from, to, what = 'COUNT(*)', col = 'day') =>
    sql(`SELECT ${what} AS n FROM ${table} WHERE substr(${col}, 1, 10) BETWEEN ? AND ?`, from, to);
  for (const [i, monday] of WEEKS.entries()) {
    const sunday = addDays(monday, 6);
    const q = `week=${addDays(monday, i % 7)}`; // any day of it
    const [world, usage, runs, routines, insights, results, query] = [
      await s.get(`world?${q}`),
      await s.get(`usage?days=90&${q}`),
      await s.get(`runs?${q}`),
      await s.get(`routines?${q}`),
      await s.get(`insights?${q}`),
      await s.get(`questions/q/results?${q}`),
      await s.post('query', { ql: 'SHOW cost, sessions BY project', week: monday }),
    ];
    assert.deepEqual([world.days, world.from, world.to], [7, monday, sunday]);
    const say = (what) => `${what} of the week of ${monday}`;
    near(world.totals.cost.now, cost(monday, sunday), say('the cost'));
    near(all.total[i], cost(monday, sunday), say('the cost beside the others'));
    near(
      usage.rows.reduce((a, r) => a + r.cost, 0),
      cost(monday, sunday),
      say('the usage'),
    );
    near(
      query.rows.reduce((a, r) => a + r.cost, 0),
      cost(monday, sunday),
      say('the view'),
    );
    assert.equal(world.totals.minutes.now, count('usage_days', monday, sunday, 'SUM(minutes)'), say('the minutes'));
    assert.equal(world.totals.errors.now, count('usage_days', monday, sunday, 'SUM(errors)'), say('the failed calls'));
    assert.equal(world.totals.answers.now, count('answers', monday, sunday, 'COUNT(*)', 'at'), say('the answers'));
    assert.equal(
      insights.questions[0].answers,
      count('answers', monday, sunday, 'COUNT(*)', 'at'),
      say('the answers of a question'),
    );
    assert.equal(results.result.answers, count('answers', monday, sunday, 'COUNT(*)', 'at'), say('its results'));
    assert.equal(runs.total, count('runs', monday, sunday), say('the sessions'));
    assert.equal(
      routines.totals.now.runs,
      count('usage_routine_runs', monday, sunday, 'SUM(runs)'),
      say('the runs of routines'),
    );
    // The week before it, where all of that is known.
    if (i) near(world.totals.cost.before, cost(WEEKS[i - 1], addDays(WEEKS[i - 1], 6)), say('the cost before'));
    assert.deepEqual(world.before, i ? { from: WEEKS[i - 1], to: addDays(monday, -1) } : null);
    // Every thing, whole and inside each project.
    for (const x of world.things) {
      const w = all.things.find((o) => o.kind === x.kind && (o.uid ?? o.name) === (x.uid ?? x.name));
      near(w?.w[i] ?? 0, x.now, `${x.kind} ${x.name}, ${say('its week')}`);
      for (const [p, v] of Object.entries(x.in)) {
        const inside = w?.in[all.projects.indexOf(world.projects[p])]?.[i] ?? 0;
        near(inside, x.kind === 'theme' ? (v[4] ?? 0) : v[0], `${x.kind} ${x.name} in ${world.projects[p]}`);
      }
      const often = x.more?.uses ?? x.more?.runs;
      if (often && w) assert.equal(w.runs?.[i] ?? 0, often.now, `how often ${x.name} ran`);
    }
  }
  // Thirteen weeks are the 91 days, to the cent, thing by thing.
  const [from, to] = [WEEKS[0], addDays(WEEKS[12], 6)];
  const sum = (list) => list.slice(0, 13).reduce((a, b) => a + b, 0);
  near(sum(all.total), cost(from, to), 'the 13 weeks');
  const long = worldData(db, 'w', 91, { today: Date.parse(`${to}T23:59:59.999Z`) });
  assert.deepEqual([long.from, long.to], [from, to]);
  near(sum(all.total), long.totals.cost.now, 'the 13 weeks and the 91 days');
  for (const x of long.things)
    near(sum(all.things.find((o) => o.kind === x.kind && (o.uid ?? o.name) === (x.uid ?? x.name)).w), x.now, x.name);
  // What a person's routines cost is a part of what the person cost.
  const ana = all.things.find((x) => x.uid === 'u1');
  const night = all.things.find((x) => x.name === 'night');
  ana.byItself.forEach((v, i) => near(v, Math.min(night.w[i], ana.w[i]), 'by itself'));
  assert.equal(all.things.find((x) => x.uid === 'u2').byItself, undefined);
});

test('last is the last week that is over where the reader is, in an address and in the body of a call', async (t) => {
  const file = path.join(tempDir(), 'last.db');
  company(openDb(file));
  const s = await open(t, { dbFile: file });
  const span = async (zone) => {
    const w = await s.get('world?days=30&week=last', zone);
    return [w.days, w.from, w.to, w.before];
  };
  assert.deepEqual(await span(), [7, '2026-12-07', '2026-12-13', { from: '2026-11-30', to: '2026-12-06' }]);
  assert.deepEqual(await s.get('world?week=last'), await s.get('world?days=90&week=2026-12-09'));
  const ql = 'SHOW cost, sessions BY project';
  assert.deepEqual(await s.post('query', { ql, week: 'last' }), await s.post('query', { ql, week: '2026-12-07' }));
  // Half past eleven on Sunday evening here is Monday in Paris.
  at(Date.parse('2026-12-20T23:30:00Z'));
  assert.deepEqual([(await span(0))[1], (await span(60))[1]], ['2026-12-07', '2026-12-14']);
  at(NOW);
  // There is none in the first week of a team: its 30 days stay.
  const young = path.join(tempDir(), 'young.db');
  const db = openDb(young);
  company(db);
  for (const { name } of db.all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const cols = db.all(`SELECT name FROM pragma_table_info('${name}')`).map((c) => c.name);
    for (const col of ['day', 'at']) if (cols.includes(col)) db.run(`DELETE FROM ${name} WHERE ${col} < '2026-12-14'`);
  }
  const first = await open(t, { dbFile: young });
  assert.deepEqual(await first.get('world?days=30&week=last'), await first.get('world?days=30'));
});

test('of a person the world tells what ran by itself, and the largest of it', async (t) => {
  const file = path.join(tempDir(), 'itself.db');
  const db = openDb(file);
  company(db);
  // A second routine of Ana's, on one day, in another project: a small one.
  insert(db, 'usage_routines', {
    ...{ workspace_id: 'w', user_id: 'u1', machine: 'm-u1', day: day(3), project: 'api', routine: 'tidy' },
    ...{ model: 'claude-sonnet-4-5', input: 0, output: 1e5, cache_read: 0, cache_write: 0 },
  });
  const s = await open(t, { dbFile: file });
  const sum = (from, to, name = '%') =>
    db.get(
      'SELECT SUM(output) * 15 / 1e6 AS n FROM usage_routines WHERE day BETWEEN ? AND ? AND routine LIKE ?',
      from,
      to,
      name,
    ).n;
  const of = (world, uid) => world.things.find((x) => x.uid === uid).byItself;
  const world = await s.get('world?days=30');
  const { now, before, top } = of(world, 'u1');
  near(now, sum(day(29), day(0)), 'now');
  near(before, sum(day(59), day(30)), 'before');
  assert.equal(top.name, 'night');
  near(top.now, sum(day(29), day(0), 'night'), 'the largest');
  assert.deepEqual(of(world, 'u2'), { now: 0, before: 0, top: null }, 'who has no routine');
  assert.ok(world.things.every((x) => (x.kind === 'person') === 'byItself' in x));
  const week = of(await s.get('world?week=2026-12-07'), 'u1');
  near(week.now, sum('2026-12-07', '2026-12-13'), 'in a week');
  near(week.before, sum('2026-11-30', '2026-12-06'), 'and in the one before');
  assert.equal(of(await s.get('world?week=2026-12-16'), 'u1').before, 0, 'the running one has none before');
  // Claude Code reports less than list prices say: what ran by itself is never more than all of it.
  db.run(
    "INSERT INTO otel_cost (workspace_id, user_id, day, model, cost, at) SELECT DISTINCT 'w', user_id, day, model, 0.01, day FROM usage_models",
  );
  const told = (await s.get('world?days=30')).things.find((x) => x.uid === 'u1');
  assert.ok(
    told.now < 1 && told.byItself.now === told.now && told.byItself.top.now <= told.now,
    JSON.stringify(told.byItself),
  );
});

test('the running week goes from Monday to now and is held against nothing', async (t) => {
  const file = path.join(tempDir(), 'running.db');
  company(openDb(file));
  const s = await open(t, { dbFile: file });
  for (const d of ['2026-12-14', '2026-12-17', '2026-12-20']) {
    const world = await s.get(`world?days=30&week=${d}`);
    assert.deepEqual([world.days, world.from, world.to, world.before], [4, '2026-12-14', '2026-12-17', null]);
    assert.ok(world.things.every((x) => x.before === 0 && !x.since) && world.totals.cost.before === 0);
  }
  const w = 'week=2026-12-17';
  assert.equal((await s.get(`runs?${w}`)).before, null);
  assert.equal((await s.get(`usage?${w}`)).before, null);
  assert.equal((await s.get(`orbit?${w}`)).before, null);
  assert.equal((await s.get(`home?${w}`)).cost.before, null);
  const routines = await s.get(`routines?${w}`);
  assert.deepEqual([routines.before, routines.totals.before, routines.routines[0].state], [null, null, 'ok']);
  assert.ok((await s.get(`campaigns?${w}`)).campaigns.every((c) => c.trend.before === null));
  // What is no week leaves the days that were asked for.
  const plain = await s.get('world?days=30');
  for (const d of ['nonsense', '2026-02-31', '2026-12-21', '2020-01-01', ''])
    assert.deepEqual(await s.get(`world?days=30&week=${d}`), plain, `week=${d}`);
});

test('a week says what it said on its Sunday night, on every address and in every field', async (t) => {
  const dir = tempDir();
  const files = ['now', 'then'].map((n) => path.join(dir, `${n}.db`));
  at(REAL);
  await fillDemo(files[0]);
  fs.copyFileSync(files[0], files[1]);
  // The last week that is over.
  const monday = addDays(mondayOf(day(0, REAL)), -7);
  const sunday = addDays(monday, 6);
  const old = openDb(files[1]);
  // Then nothing later had come in.
  for (const { name } of old.all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const cols = old.all(`SELECT name FROM pragma_table_info('${name}')`).map((c) => c.name);
    if (cols.includes('day')) old.run(`DELETE FROM ${name} WHERE day > ?`, sunday);
    else if (cols.includes('at') && name !== 'usage_sent')
      old.run(`DELETE FROM ${name} WHERE at > ?`, `${sunday}T23:59:59.999Z`);
  }
  const [now, then] = [await open(t, { dbFile: files[0] }), await open(t, { dbFile: files[1] })];
  const id = (q) => now.db.get(q).id;
  const question = id('SELECT question_id AS id FROM answers GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1');
  const board = now.db.get('SELECT * FROM boards LIMIT 1');
  const GET = [
    ...[
      'start',
      'home',
      'find',
      'orbit',
      'orbit?detail=1',
      'world',
      'usage',
      'usage?project=checkout',
      'savings',
      'cuts',
      'routines',
    ],
    ...[
      'context',
      'runs',
      'insights',
      'problems',
      'campaigns',
      'browse?kind=skills',
      'browse?kind=projects',
      'browse?kind=mcp',
    ],
    ...['said?kind=project&name=checkout', 'said?kind=server&name=github', 'related?kind=project&name=checkout'],
    ...[
      'tool?kind=skill&name=fix-flaky-tests',
      'tool?kind=mcp&name=github',
      `campaigns/${id('SELECT id FROM campaigns LIMIT 1')}`,
    ],
    ...[`items/${question}`, `questions/${question}/results`, `boards/${board.id}`],
    `themes/${id("SELECT theme AS id FROM answers WHERE theme != 'none' LIMIT 1")}`,
  ];
  const POST = [
    ['query', { ql: 'SHOW cost, sessions BY day' }],
    ['query', { ql: 'SHOW cost, uses BY skill', compare: true }],
    ['blocks', { blocks: JSON.parse(board.blocks) }],
  ];
  // What a campaign is, and when something was seen last, is said as it is today, whatever week one looks at. A campaign has its own time,
  // and stops by itself at its goal: on that Sunday night it was still asked. What asking cost is on its page only, of the same time.
  const OWN = ['active', 'since', 'offSince', 'says', 'lead', 'span', 'time', 'reach'];
  const TODAY = new Set(['lastData', 'lastAsk', 'lastDay', 'collected', 'status', 'ready', 'url', 'n', ...OWN]);
  const differs = (a, b, where) => {
    if (a && b && typeof a === 'object' && typeof b === 'object')
      return [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .filter((k) => !TODAY.has(k) || (k === 'n' && !/^campaigns/.test(where)))
        .filter((k) => k !== 'cost' || !/^campaigns\/[^.]+$/.test(where))
        .flatMap((k) => differs(a[k], b[k], `${where}.${k}`));
    const same = a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6);
    return same ? [] : [`${where}: ${JSON.stringify(a)} then ${JSON.stringify(b)}`];
  };
  const asked = [...GET.map((p) => ['get', p]), ...POST.map(([p, b]) => ['post', p, b])];
  for (const [how, p, body] of asked) {
    const q = how === 'get' ? `${p}${p.includes('?') ? '&' : '?'}` : p;
    const [a, b] = how === 'get' ? [`${q}days=30&week=${addDays(monday, 2)}`, `${q}days=7`] : [q, q];
    at(REAL);
    const today = await now[how](a, body && { ...body, days: 30, week: monday });
    at(Date.parse(`${sunday}T23:59:59.500Z`));
    const sundayNight = await then[how](b, body && { ...body, days: 7 });
    let out = differs(today, sundayNight, p);
    if (p === 'home') out = out.filter((x) => !/\.campaign\.answers/.test(x));
    // Where a project works mostly on a dear model is said of its last seven days, whatever week one looks at: it is a thing to do now.
    if (p === 'cuts') out = out.filter((x) => !/\.why\.most: /.test(x));
    // One that was live and had heard nobody yet stood there on that night; now it is done.
    if (p.startsWith('related')) out = out.filter((x) => !/: undefined then .*"active":true.*"runs":0,/.test(x));
    assert.deepEqual(out.slice(0, 5), []);
  }
  at(REAL);
  const own = async (q) =>
    (await now.get(`campaigns?${q}`)).campaigns.map((c) => [c.id, ...OWN.map((k) => c[k] ?? null)]);
  const all = await own('days=30');
  assert.ok(all.some(([, active, , , says]) => !active && says.done && says.n >= 20));
  const page = all.find(([, active]) => !active)[0];
  const cost = async (q) => (await now.get(`campaigns/${page}?${q}`)).cost;
  const whole = await cost('days=all');
  assert.ok(whole.usd > 0 && whole.of === whole.measured);
  for (const q of ['days=7', 'days=90', `days=30&week=${monday}`]) {
    assert.deepEqual(await own(q), all, q);
    assert.deepEqual(await cost(q), whole, `what asking cost, ${q}`);
  }
  at(NOW);
});

test('a week ends at midnight where the reader is', async (t) => {
  const file = path.join(tempDir(), 'zone.db');
  const db = openDb(file);
  company(db);
  const answer = (id, time) =>
    insert(db, 'answers', {
      workspace_id: 'w',
      task_id: id,
      question_id: 'q',
      user_id: 'u1',
      project: 'app',
      text: 'x',
      theme: 'late',
      at: time,
    });
  answer('sunday', '2026-12-13T21:30:00.000Z');
  answer('monday', '2026-12-13T23:30:00.000Z'); // half past midnight in Paris
  const s = await open(t, { dbFile: file });
  const late = async (week, zone) => {
    const [world, said] = [
      await s.get(`world?week=${week}`, zone),
      await s.get(`said?kind=theme&name=late&week=${week}`, zone),
    ];
    const one = world.things.find((x) => x.kind === 'theme' && x.name === 'late')?.now ?? 0;
    assert.equal(
      said.rows.reduce((n, r) => n + r.times, 0),
      one,
    );
    const all = await s.get('weeks', zone);
    assert.equal(all.things.find((x) => x.name === 'late').w[all.weeks.indexOf(week)], one);
    return one;
  };
  assert.deepEqual([await late('2026-12-07', 0), await late('2026-12-14', 0)], [2, 0]);
  assert.deepEqual([await late('2026-12-07', 60), await late('2026-12-14', 60)], [1, 1]);
});

test('an answer that is kept for the next one who asks knows its week', async (t) => {
  const file = path.join(tempDir(), 'kept.db');
  company(openDb(file));
  const [fast, slow] = [await open(t, { dbFile: file }), await open(t, { dbFile: file, slowAnswer: 0 })];
  for (const p of ['world', 'usage', 'cuts', 'campaigns', 'start', 'orbit'])
    for (const q of [
      'days=30',
      'days=30&week=2026-12-07',
      'days=30&week=2026-11-30',
      'days=30&week=2026-12-14',
      'days=7&week=2026-12-09',
      'days=30',
    ])
      assert.deepEqual(await slow.get(`${p}?${q}`), await fast.get(`${p}?${q}`), `${p}?${q}`);
});

/** A workspace in which computers connect: { db, person, computer, spend, tool }. */
function office() {
  const db = openDb(':memory:');
  insert(db, 'workspaces', { id: 'w', name: 'Acme', created_at: '2026-01-01' });
  const person = (id, name) =>
    insert(db, 'users', { id, workspace_id: 'w', name, role: 'member', created_at: '2026-01-01' });
  /** A computer of somebody, connected n days ago. */
  const computer = (user_id, machine, n) => {
    const id = `con-${machine}`;
    insert(db, 'connections', {
      ...{ id, workspace_id: 'w', user_id, token_hash: id, label: 'x', created_by: user_id },
      created_at: `${day(n)}T09:00:00.000Z`,
    });
    insert(db, 'usage_sent', { workspace_id: 'w', user_id, machine, at: `${day(0)}T09:00:00.000Z`, connection_id: id });
  };
  const row = (user_id, machine, n, project) => ({ workspace_id: 'w', user_id, machine, day: day(n), project });
  /** So many dollars on a day. */
  const spend = (user_id, machine, n, project, usd) =>
    insert(db, 'usage_models', {
      ...row(user_id, machine, n, project),
      ...{ model: 'claude-sonnet-4-5', input: 0, output: (usd / 15) * 1e6, cache_read: 0, cache_write: 0 },
    });
  const tool = (user_id, machine, n, name, uses) =>
    insert(db, 'usage_tools', { ...row(user_id, machine, n, 'app'), kind: 'mcp', name, uses });
  return { db, person, computer, spend, tool, world: (days, o) => worldData(db, 'w', days, { today: NOW, ...o }) };
}

test('a computer that is new is told apart, in the sum and in every thing, and what is new says since when', () => {
  const { db, person, computer, spend, tool, world } = office();
  person('u1', 'Ana');
  person('u2', 'Nora');
  computer('u1', 'ana', 138);
  computer('u2', 'nora', 10); // her days begin on 8 November, in the middle of the period before
  for (let n = 130; n >= 0; n -= 10) spend('u1', 'ana', n, 'app', 45);
  for (const n of [39, 35, 20, 5]) spend('u2', 'nora', n, 'app', 30);
  spend('u1', 'ana', 100, 'rested', 15);
  spend('u1', 'ana', 6, 'rested', 15);
  spend('u1', 'ana', 4, 'fresh', 15);
  tool('u1', 'ana', 50, 'github', 5);
  tool('u2', 'nora', 5, 'github', 7);
  const d = world(30);
  const of = (name) => d.things.find((x) => x.name === name);
  assert.deepEqual(d.connected, { n: 1, day: '2026-12-07', cost: 60 });
  assert.deepEqual(d.totals.cost, { now: 225, before: 195, fresh: 60, freshBefore: 60 });
  assert.deepEqual([of('app').fresh, of('app').freshBefore, of('app').freshIn], [60, 60, { 0: [60, 60] }]);
  assert.deepEqual([of('github').fresh, of('github').freshBefore], [7, undefined]);
  assert.deepEqual([of('Nora').fresh, of('Ana').fresh], [60, undefined]);
  assert.deepEqual([of('fresh').since, of('rested').since, of('app').since], [day(4), day(100), undefined]);
  // Over the last 90 days it is not known either; over 7 it is, and then nothing is new.
  assert.deepEqual([world(7).connected, world(7).totals.cost.fresh], [null, undefined]);
  // Where nothing is known before, nothing is new.
  assert.deepEqual([world(90).before, world(90).connected], [null, null]);

  // Ana gets a second computer eight days ago, with days of its own from before: only what it did is told apart.
  computer('u1', 'desk', 8);
  for (const n of [37, 12, 3]) spend('u1', 'desk', n, 'app', 6);
  const two = world(30);
  assert.deepEqual(two.connected, { n: 2, day: '2026-12-07', cost: 72 });
  assert.deepEqual(two.totals.cost, { now: 237, before: 201, fresh: 72, freshBefore: 66 });
  assert.deepEqual(
    two.things.filter((x) => x.kind === 'person').map((x) => [x.name, x.now, x.fresh, x.freshBefore]),
    [
      ['Ana', 177, 12, 6],
      ['Nora', 60, 60, 60],
    ],
  );
  // The cloud runs of Ana are known as long as she is, and those of Nora as short: they are no computer of their own.
  spend('u1', 'c-1', 9, 'app', 20);
  spend('u2', 'c-2', 9, 'app', 10);
  assert.deepEqual(world(30).connected, { n: 2, day: '2026-12-07', cost: 82 });
  assert.equal(world(30).totals.cost.fresh, 82);
  // A computer that did nothing in the period is not one of them.
  computer('u2', 'idle', 2);
  assert.equal(world(30).connected.n, 2);
  assert.equal(world(30, { week: { running: true } }).connected, null);
  db.run("DELETE FROM usage_models WHERE machine IN ('nora', 'desk')");
  assert.deepEqual(
    world(30).connected,
    { n: 1, day: '2026-12-07', cost: 10 },
    'somebody whose runs are all in the cloud',
  );
});

test('a new laptop in the place of the old one, and a computer from before they had names, are as old as their person', () => {
  const { person, computer, spend, world } = office();
  person('u1', 'Ana');
  computer('u1', 'old', 200);
  for (let n = 80; n > 12; n -= 1) spend('u1', n > 60 ? '' : 'old', n, 'app', 10);
  computer('u1', 'new', 12);
  for (let n = 12; n >= 0; n -= 1) spend('u1', 'new', n, 'app', 5);
  assert.deepEqual([world(30).connected, world(30).totals.cost], [null, { now: 235, before: 300 }]);
  // Both in use: the second one is new.
  spend('u1', 'old', 11, 'api', 10);
  assert.deepEqual(world(30).connected, { n: 1, day: day(12), cost: 65 });
});

test('with less than two thirds known over both periods nothing is compared, on no page', async (t) => {
  const file = path.join(tempDir(), 'third.db');
  company(openDb(file));
  const s = await open(t, { dbFile: file });
  const known = async (q = 'days=30') => {
    const [world, usage, home, orbit] = [
      await s.get(`world?${q}`),
      await s.get(`usage?${q}`),
      await s.get(`home?${q}`),
      await s.get(`orbit?${q}`),
    ];
    const all = [world.before, usage.before, home.cost.before, orbit.before].map((b) => b != null);
    assert.equal(new Set(all).size, 1, `${q}: ${all}`);
    return [all[0], world.connected?.n ?? 0, 'fresh' in world.totals.cost];
  };
  /** The computer of Ben costs so many times as much and connected n days ago; what it did before its first 30 days is not there. */
  const ben = (n, times) => {
    s.db.run(`UPDATE usage_models SET output = output * ${times} WHERE user_id = 'u2'`);
    for (const table of ['usage_models', 'usage_days'])
      s.db.run(`DELETE FROM ${table} WHERE user_id = 'u2' AND day < ?`, day(n + 29));
    s.db.run("DELETE FROM connections WHERE user_id = 'u2'");
    insert(s.db, 'connections', {
      ...{ id: 'con', workspace_id: 'w', user_id: 'u2', token_hash: 'x', label: 'x', created_by: 'u2' },
      created_at: `${day(n)}T09:00:00.000Z`,
    });
  };
  assert.deepEqual(await known(), [true, 0, false]);
  ben(12, 0.4);
  assert.deepEqual(await known(), [true, 1, true], 'a third and less of it is new');
  assert.deepEqual(await known('week=2026-12-07'), [true, 0, false], 'both weeks are known');
  ben(12, 3);
  assert.deepEqual(await known(), [false, 0, false], 'more than half of it');
  assert.deepEqual(await known('week=2026-12-07'), [true, 0, false]);
  const w = await s.get('weeks');
  // He is known from 6 November on: two thirds of the last week are, from the ninth on.
  assert.deepEqual([w.weeks[0], w.weeks.length, w.part.some(Boolean), w.connected], ['2026-11-09', 6, false, null]);
  assert.equal(w.total.length, 6);
  assert.ok(w.things.every((x) => x.w.length === 6 && Object.values(x.in).every((v) => v.length === 6)));
  assert.deepEqual(w.shifts, []);
  // With a fifth of it his, all weeks are there, and those without him are pale.
  ben(12, 0.2);
  const pale = await s.get('weeks');
  assert.equal(pale.weeks.length, 14);
  assert.deepEqual(
    pale.part,
    pale.weeks.map((d) => d < '2026-11-06'),
  );
  assert.deepEqual([pale.connected.n, pale.connected.day], [1, day(12)]);
  // Told of each thing he did something of, and of nothing else: elsewhere nobody is missing.
  const his = (kind) =>
    new Set(
      s.db
        .all(`SELECT DISTINCT ${kind === 'person' ? 'user_id' : kind} AS name FROM usage_models WHERE user_id = 'u2'`)
        .map((r) => r.name),
    );
  for (const kind of ['project', 'model', 'person'])
    for (const x of pale.things.filter((t) => t.kind === kind))
      assert.equal(Boolean(x.late), his(kind).has(x.uid ?? x.name), `${kind} ${x.name}`);
  assert.ok(pale.things.some((x) => x.kind === 'person' && !x.late));
  near(
    pale.connected.cost,
    s.db.get(`SELECT ${USD} AS n FROM usage_models WHERE user_id = 'u2' AND day >= ?`, WEEKS[0]).n,
    'what it cost in these weeks',
  );
});

/** Its days are those of the clock of this computer, so it is asked as a browser on it asks: the hours that clock is ahead count. */
const here = (now) => now - new Date(now).getTimezoneOffset() * 60000;
const clockOf = () => ({ today: here(Date.now()), zone: -new Date().getTimezoneOffset() });
/** The made-up company as it is at a moment, on a disk of its own: { db, ws, weeks }. */
async function madeUp(now) {
  const file = path.join(tempDir(), 'demo.db');
  at(now);
  await fillDemo(file);
  const db = openDb(file);
  const ws = db.get('SELECT id FROM workspaces').id;
  return { db, ws, weeks: () => weeksData(db, ws, clockOf()) };
}
const told = ({ shifts }) => shifts.map((s) => [s.kind, s.name, s.project, s.day, s.rhythm?.now, s.rhythm?.before]);
const everyHour = (now) => [
  ...['routine', 'nightly-review', 'checkout', day(29, here(now))],
  ...['every hour', '8 times a day'],
];

test('the made-up company has one lasting change on every day of the week, early and late, and its first day has none', async () => {
  for (let i = 0; i < 7; i += 1) {
    const now = Date.parse(`2026-12-${21 + i}T${i % 2 ? '23:55' : '00:05'}:00Z`);
    const { weeks } = await madeUp(now);
    const all = weeks();
    assert.deepEqual(told(all), [everyHour(now)], new Date(now).toISOString());
    const [{ now: since, before, runs }] = all.shifts;
    assert.ok([24, 25].includes(runs.now) && runs.before === 8 && runs.per === 'day', JSON.stringify(runs));
    assert.ok(since > 270 && since < 300 && before > 85 && before < 100, `$${since} a week, was $${before}`);
    assert.deepEqual([all.weeks.length, all.part.some(Boolean), all.connected], [14, false, null]);
  }
  const { db, ws, weeks } = await madeUp(REAL);
  assert.deepEqual(told(weeks()), [everyHour(REAL)]);
  // A new workspace knows thirty days, all of which arrived at once.
  for (const { name } of db.all("SELECT name FROM sqlite_master WHERE type = 'table'"))
    if (db.all(`SELECT name FROM pragma_table_info('${name}')`).some((c) => c.name === 'day'))
      db.run(`DELETE FROM ${name} WHERE day < ?`, day(29, here(REAL)));
  db.run('UPDATE connections SET created_at = ?', new Date(REAL).toISOString());
  const young = weeksData(db, ws, clockOf());
  assert.deepEqual(young.shifts, []);
  assert.ok(
    young.weeks[0] >= day(29, here(REAL)) && [4, 5].includes(young.weeks.length),
    'a first week known in part is left out',
  );
  // And one that has nothing yet has the running week, empty.
  at(NOW);
  const empty = openDb(':memory:');
  insert(empty, 'workspaces', { id: 'w', name: 'New', created_at: day(0) });
  assert.deepEqual(weeksData(empty, 'w'), {
    ...{ weeks: ['2026-12-14'], part: [false], running: true, projects: [], total: [0] },
    ...{ things: [], shifts: [], connected: null },
  });
});

test('a cut is found, a routine that was switched off has stopped, and a holiday stops nothing', async () => {
  const { db, weeks } = await madeUp(NOW);
  const night = ['usage_routines', 'usage_routine_runs', 'usage_models', 'usage_days', 'usage_skills', 'runs'];
  const cloud = "machine LIKE 'c-%'"; // the machine on which it runs, and nothing else does
  const of = () => weeks().shifts.find((s) => s.name === 'nightly-review');
  db.run('BEGIN');
  // Since two weeks ago it runs once a day.
  db.run('UPDATE usage_routine_runs SET runs = 1 WHERE routine = ? AND day >= ?', 'nightly-review', day(14));
  for (const table of ['usage_routines', 'usage_models'])
    db.run(
      `UPDATE ${table} SET input = input / 24, output = output / 24, cache_read = cache_read / 24,
      cache_write = cache_write / 24, cache_write_1h = cache_write_1h / 24 WHERE ${cloud} AND day >= ?`,
      day(14),
    );
  assert.deepEqual(told(weeks()), [['routine', 'nightly-review', 'checkout', day(14), 'once a day', 'every hour']]);
  assert.ok(of().now < 15 && of().before > 250, JSON.stringify(of()));
  db.run('ROLLBACK');
  // It is switched off: told after three days without it, not after two.
  const off = (n) => night.forEach((table) => db.run(`DELETE FROM ${table} WHERE ${cloud} AND day >= ?`, day(n)));
  db.run('BEGIN');
  off(2);
  assert.deepEqual(of().day, day(29));
  off(3);
  assert.deepEqual([of().day, of().now, of().rhythm], [day(3), 0, { now: 'stopped', before: 'every hour' }]);
  db.run('ROLLBACK');
  // The last week is a holiday: the people are away, the cloud goes on. Then the cloud is silent too, and nobody knows why.
  db.run('BEGIN');
  for (const table of night.filter((x) => x !== 'runs'))
    db.run(`DELETE FROM ${table} WHERE NOT ${cloud} AND day >= ?`, day(7));
  assert.deepEqual(told(weeks()), [everyHour(NOW)]);
  off(7);
  db.run('UPDATE usage_sent SET at = ?', `${day(8)}T18:00:00.000Z`);
  // What it costs says that there is more since then, and not on which day: it has the Monday of that week.
  assert.ok(
    weeks().shifts.every((s) => s.day === mondayOf(day(29)) && s.now > 0 && !s.rhythm),
    JSON.stringify(weeks().shifts),
  );
  db.run('ROLLBACK');
});

test('a new project has the day of its first use, one that ended the day of its last, of anybody and of all days there are', () => {
  const { person, computer, spend, db } = office();
  person('u1', 'Ana');
  person('u2', 'Nora');
  computer('u1', 'ana', 200);
  computer('u2', 'nora', 5); // so what she did is known from day 34 on
  const wobble = (n) => 1 + ((n * 7) % 5) / 20;
  const work = (n, project, usd) =>
    ![0, 6].includes(new Date(day(n)).getUTCDay()) && spend('u1', 'ana', n, project, usd);
  for (let n = 100; n >= 0; n -= 1) {
    work(n, 'app', 40 * wobble(n));
    // Day 23 is a Tuesday. The first two days of the one, and the last two of the other, are small.
    if (n <= 23) work(n, 'billing', n > 21 ? 1 : 20 * wobble(n));
    if (n >= 23) work(n, 'docs', n < 25 ? 1 : 20 * wobble(n));
    // Day 27 is a Friday: from then on three times as much.
    work(n, 'api', (n > 27 ? 10 : 30) * wobble(n));
  }
  const told = () =>
    Object.fromEntries(
      weeksData(db, 'w', { today: NOW }).shifts.map((s) => [s.name, [s.day, s.before > 0, s.now > 0, s.rhythm]]),
    );
  assert.deepEqual(
    [23, 27].map((n) => new Date(day(n)).getUTCDay()),
    [2, 5],
  );
  const all = told();
  assert.deepEqual(all, {
    billing: [day(23), false, true, null],
    docs: [day(23), true, false, null],
    api: [mondayOf(day(27)), true, true, null],
  });
  const without = (n, ...row) => {
    spend(...row);
    const now = told();
    db.run('DELETE FROM usage_models WHERE day = ? AND user_id = ? AND project = ?', day(row[2]), row[0], row[3]);
    assert.deepEqual(now, Object.fromEntries(Object.entries(all).filter(([k]) => k !== n)));
  };
  without('billing', 'u1', 'ana', 150, 'billing', 5); // it was used five months ago: it is not new
  without('billing', 'u2', 'nora', 32, 'billing', 1); // a colleague had it before, whose computer is not counted that far back
  without('docs', 'u1', 'ana', 0, 'docs', 1); // it is used again, today
  without('docs', 'u2', 'nora', 3, 'docs', 1);
});

test('of made-up companies whose days are put in another order, two of a hundred at most name any day', async () => {
  const { db, ws } = await madeUp(NOW);
  // Every row with a day gets another one of the same weekday, all rows of a day the same: nothing changes to stay any more.
  const days = Array.from({ length: 91 }, (_, i) => day(91 - i));
  const read = new Map();
  let order = new Map();
  const all = (sql, ...args) => {
    const key = sql + JSON.stringify(args);
    if (!read.has(key)) read.set(key, db.all(sql, ...args));
    const rows = read.get(key);
    return rows[0]?.day === undefined ? rows : rows.map((r) => ({ ...r, day: order.get(r.day) ?? r.day }));
  };
  let seed = 11;
  const rnd = (n) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);
  const names = [];
  for (let n = 0; n < 100; n += 1) {
    const to = [...days];
    for (let i = days.length - 1; i > 6; i -= 1) {
      const j = (i % 7) + 7 * rnd(Math.floor(i / 7) + 1);
      [to[i], to[j]] = [to[j], to[i]];
    }
    order = new Map(days.map((d, i) => [d, to[i]]));
    const { shifts } = weeksData({ ...db, all }, ws);
    if (shifts.length) names.push(shifts.map((s) => `${s.name} ${s.day}`).join(', '));
  }
  assert.ok(names.length <= 2, `${names.length} of 100: ${names.join('; ')}`);
});

test('a large company does not hear of cents, a small one does, and the sums are whole either way', () => {
  const { person, computer, spend, tool, db } = office();
  person('u1', 'Ana');
  computer('u1', 'm', 138);
  for (let n = 120; n >= 0; n -= 1) {
    spend('u1', 'm', n, 'app', 10);
    if (n % 7 === 1) {
      spend('u1', 'm', n, 'cents', 0.5);
      spend('u1', 'm', n, 'some', 3);
    }
  }
  tool('u1', 'm', 1, 'rare', 3);
  tool('u1', 'm', 2, 'github', 700);
  const names = (w, kind) => w.things.filter((t) => t.kind === kind).map((t) => t.name);
  const inside = (w) => {
    const ana = w.things.find((t) => t.kind === 'person');
    return Object.keys(ana.in).map((i) => w.projects[i]);
  };
  const add = (list) => list.reduce((a, b) => a + b, 0);
  const small = weeksData(db, 'w', { today: NOW });
  assert.deepEqual(
    [names(small, 'project'), names(small, 'server')],
    [
      ['app', 'some', 'cents'],
      ['github', 'rare'],
    ],
  );
  assert.deepEqual(inside(small).sort(), ['app', 'cents', 'some']);
  // A thousand times as large: cents are left out everywhere, and three dollars a week are, inside of what they are in.
  db.run("UPDATE usage_models SET output = output * 1000 WHERE project = 'app'");
  db.run("UPDATE usage_tools SET uses = uses * 1000 WHERE name = 'github'");
  const large = weeksData(db, 'w', { today: NOW });
  assert.deepEqual([names(large, 'project'), names(large, 'server')], [['app', 'some'], ['github']]);
  assert.deepEqual(inside(large), ['app']);
  const all = db.get(`SELECT ${USD} AS n FROM usage_models WHERE day >= ?`, large.weeks[0]).n;
  near(add(large.total), all, 'the weeks hold what is not named as well');
  near(add(large.things.find((t) => t.kind === 'person').w), all, 'and so does a person');
});
