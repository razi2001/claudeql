// A campaign has its own time: its page and its note read everything it was ever answered, it stops by itself at its goal and keeps what it
// found, and a new one says how long it will take from what came up in the last 30 days.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, client, signUp } from './helpers.mjs';
import { namedOf } from '../web/campaign-words.mjs';
import { dayWords } from '../web/period.mjs';

let srv;
let web;
let ws;
let me;
let auth;
const DAY = 86400000;
const dayAgo = (d) => new Date(Date.now() - d * DAY).toISOString().slice(0, 10);
const run = (sql, ...a) => srv.app.db.run(sql, ...a);
before(async () => {
  srv = await startServer();
  web = client(srv.origin);
  await signUp(web, srv.origin, 'user_time', { deploy: false });
  const u = srv.app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_time'");
  me = u.id;
  ws = u.workspace_id;
  const { token } = (await web.post('/api/app/connections', { label: 'Laptop' })).data;
  auth = { authorization: `Bearer ${token}` };
});
after(() => srv.close());

const question = (text, conditions = [], more = {}) => ({
  type: 'question',
  kind: 'yes_no',
  text,
  conditions,
  ...more,
});
async function make(name, items, more = {}) {
  const r = await web.post('/api/app/campaigns', { name, items, active: true, ...more });
  assert.ok(r.data.id, r.text);
  return r.data.id;
}
const page = async (id, days = 'all') => (await web.get(`/api/app/campaigns/${id}?days=${days}`)).data;
/** n answers d days ago at noon UTC, so many of them a yes, each in a run of its own when `runs`. theme: what an open question named. */
let made = 0;
function answered(question_id, d, n, yes, { runs = false, project = 'checkout', cost = null, theme = null } = {}) {
  const at = `${dayAgo(d)}T12:00:00.000Z`;
  for (let i = 0; i < n; i += 1) {
    made += 1;
    const id = `s${made}:0`;
    if (runs)
      run(
        `INSERT INTO runs (workspace_id, id, session, user_id, machine, project, start_at, end_at, day, minutes, turns, tool_calls, edits, commands,
        errors, interrupts, subagents, compactions, models, tokens, sub_tokens, cost, steps, mcps, updated_at)
        VALUES (?,?,?,?,'m',?,?,?,?,1,1,1,0,0,0,0,0,0,'{}',1,0,1,'{}','{}',?)`,
        ws,
        id,
        `s${made}`,
        me,
        project,
        at,
        at,
        at.slice(0, 10),
        at,
      );
    run(
      `INSERT INTO tasks (workspace_id, task_id, user_id, project, at, run, minutes, tokens, cost, tool_calls, edits, commands, errors, retries,
      interrupts, skills, mcps, ask_cost) VALUES (?,?,?,?,?,?,0,0,0,0,0,0,0,0,0,'','',?)`,
      ws,
      `t${made}`,
      me,
      project,
      at,
      id,
      cost,
    );
    run(
      'INSERT INTO asks (workspace_id, user_id, question_id, task_id, at) VALUES (?,?,?,?,?)',
      ws,
      me,
      question_id,
      `t${made}`,
      at,
    );
    run(
      'INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, yes, text, theme, at) VALUES (?,?,?,?,?,?,?,?,?)',
      ws,
      `t${made}`,
      question_id,
      me,
      project,
      theme ? null : i < yes ? 1 : 0,
      null,
      theme,
      at,
    );
  }
}

test('the whole time of a question comes with its campaign, and the list says what its page says', async () => {
  const id = await make('mobile tests', [question('Did you run the tests?')]);
  const [q] = (await page(id)).items;
  assert.equal(q.time, undefined, 'nothing was answered');
  assert.equal((await page(id)).days, 1);
  // Ten a day: half said yes for twelve days, then nine in ten, for twelve more. The last of them was forty days ago.
  for (let d = 63; d > 51; d -= 1) answered(q.id, d, 10, 5);
  for (let d = 51; d > 39; d -= 1) answered(q.id, d, 10, 9, { project: 'web' });
  const d = await page(id);
  const { time } = d.items[0];
  assert.deepEqual([time.n, time.yes, time.first, time.last], [240, 168, dayAgo(63), dayAgo(40)]);
  assert.deepEqual(time.turn, {
    day: dayAgo(51),
    now: { n: 120, yes: 108 },
    from: dayAgo(63),
    before: { n: 120, yes: 60 },
  });
  assert.deepEqual(d.span, [dayAgo(63), dayAgo(40)], 'the days it was answered on');
  assert.equal(
    time.weeks.reduce((a, w) => a + w.n, 0),
    240,
    'every answer is in one week',
  );
  assert.ok(
    time.weeks.every((w) => new Date(`${w.from}T00:00:00Z`).getUTCDay() === 1),
    'weeks begin on a Monday',
  );
  assert.equal(d.items[0].data.n, 240, 'its answers are all there');
  assert.equal(d.says.text, '90% yes');
  assert.deepEqual(
    d.items[0].data.projects.map((p) => [p.name, p.n, p.pos]),
    [
      ['checkout', 120, 60],
      ['web', 120, 108],
    ],
  );
  const row = (await web.get('/api/app/campaigns?days=7')).data.campaigns.find((c) => c.id === id);
  assert.equal(row.says.text, '90% yes', 'whatever the period');
  assert.deepEqual([row.time, row.span, row.lead], [time, d.span, { id: q.id, text: q.text, good: 'yes', no: 1 }]);
  // A period still answers for that period alone: the note of a person and older pages ask so.
  assert.equal((await page(id, 30)).items[0].data.n, 0);
});

test('where the answer turned on a day, the reasons below it are counted since that day, and what was before says so', async () => {
  const why = { type: 'question', kind: 'text', text: 'What stopped you?', problems: true };
  const id = await make('reasons', [question('Did you run the tests?'), why, { ...why, text: 'Anything else?' }]);
  const [yn, open, other] = (await page(id)).items;
  for (let d = 23; d > 11; d -= 1) answered(yn.id, d, 10, 5);
  for (let d = 11; d >= 0; d -= 1) answered(yn.id, d, 10, 9);
  // The simulator stopped nearly everybody before that day, and hardly anybody since: it is no longer what one repairs first.
  answered(open.id, 20, 41, 0, { theme: 'simulator' });
  answered(open.id, 13, 13, 0, { theme: 'slow-tests' });
  answered(open.id, 5, 2, 0, { theme: 'simulator' });
  answered(open.id, 3, 5, 0, { theme: 'slow-tests' });
  answered(other.id, 3, 4, 0, { theme: 'none' });
  const { items } = await page(id);
  assert.equal(items[0].time.turn.day, dayAgo(11));
  assert.deepEqual(items[1].sinceDay, { day: dayAgo(11), n: 7, themes: { simulator: 2, 'slow-tests': 5 } });
  assert.deepEqual(
    namedOf(items[1]).list.map((t) => [t.slug, t.says, t.before]),
    [
      ['slow-tests', '5 of 7', '13 of 54 before'],
      ['simulator', '2 of 7', '41 of 54 before'],
    ],
  );
  assert.equal(namedOf(items[1]).head, `7 answers since ${dayWords(dayAgo(11))}, 54 before`);
  // Everything it was told lies on one side of the day: there is no before to say.
  assert.equal(items[2].sinceDay, undefined);
  assert.deepEqual([namedOf(items[2]).head, namedOf(items[2]).list[0].says], ['4 answers', '4 of 4']);
  assert.equal((await page(id, 30)).items[1].sinceDay, undefined, 'a period has no day of its own');
});

test('every answer knows the run it was said in, when that session is known', async () => {
  const id = await make('with runs', [question('Was it needed?')]);
  const [q] = (await page(id)).items;
  answered(q.id, 2, 2, 1, { runs: true });
  answered(q.id, 1, 1, 1);
  const rows = (await page(id)).items[0].data.rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => Boolean(r.run)),
    [false, true, true],
    'the newest first; the last one has no session on the server',
  );
});

test('what asking cost: the tasks it asked in, shared with the other campaigns that asked there', async () => {
  const [a, b] = [await make('cost a', [question('One?')]), await make('cost b', [question('Two?')])];
  const [qa, qb] = [(await page(a)).items[0].id, (await page(b)).items[0].id];
  assert.equal((await page(a)).cost, null, 'nothing was asked');
  answered(qa, 1, 3, 3, { cost: 0.04 });
  answered(qa, 1, 1, 1);
  assert.deepEqual((await page(a)).cost, { usd: 0.12, of: 4, measured: 3 });
  const shared = srv.app.db.get('SELECT task_id AS id FROM asks WHERE question_id = ? LIMIT 1', qa).id;
  run(
    'INSERT INTO asks (workspace_id, user_id, question_id, task_id, at) VALUES (?,?,?,?,?)',
    ws,
    me,
    qb,
    shared,
    new Date().toISOString(),
  );
  assert.equal(Math.round((await page(a)).cost.usd * 100) / 100, 0.1);
  assert.deepEqual((await page(b)).cost, { usd: 0.02, of: 1, measured: 1 });
});

test('at its goal a campaign stops by itself, says so, and asks 20 more when it is turned on again', async () => {
  run('UPDATE campaigns SET active = 0'); // a task answers three questions at most, picked at random
  run('DELETE FROM asks'); // before noon the answers above, all at noon, fill the most a person is asked in 24 hours
  const id = await make('stops', [question('Did it work?', [{ f: 'skill', v: 'stopper' }])], { goal: 2 });
  const task = async (n) => {
    const q = new URLSearchParams({
      project: 'api',
      skills: 'stopper',
      edits: '1',
      task: `stop-${n}`,
      run: `stop${n}:0`,
    });
    return (await web.get(`/api/v1/questions?${q}`, auth)).data.questions.filter((x) => x.text === 'Did it work?');
  };
  const answer = async (n) => {
    const [q] = await task(n);
    assert.ok(q, `asked after task ${n}`);
    const r = await web.post(
      '/api/v1/answers',
      { task_id: `stop-${n}`, project: 'api', answers: [{ question_id: q.id, answer: 'yes' }] },
      auth,
    );
    assert.equal(r.data.saved, 1);
  };
  await answer(1);
  assert.deepEqual([(await page(id)).campaign.active, (await page(id)).says.text], [true, '1 of 2 tasks answered']);
  await answer(2);
  let d = await page(id);
  assert.deepEqual(
    [d.campaign.active, d.status.state, d.says],
    [false, 'reached', { text: '2 of 2 yes', n: 2, of: 2, done: true }],
  );
  assert.equal((await task(3)).length, 0, 'it asks nobody more');
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { active: true })).status, 200);
  d = await page(id);
  assert.deepEqual([d.campaign.active, d.campaign.goal, d.says.text], [true, 22, '2 of 22 tasks answered']);
  await answer(4);
  assert.equal((await page(id)).campaign.active, true);
});

test('one that had its goal before campaigns stopped by themselves stops when the server starts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-goal-'));
  const dbFile = path.join(dir, 'data.db');
  const [here, there] = [srv, web];
  try {
    srv = await startServer({ dbFile });
    web = client(srv.origin);
    await signUp(web, srv.origin, 'user_old', { deploy: false });
    const u = srv.app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_old'");
    const was = [me, ws];
    [me, ws] = [u.id, u.workspace_id];
    const id = await make('from before', [question('Old?')], { goal: 5 });
    const other = await make('no goal', [question('Old too?')]);
    answered((await page(id)).items[0].id, 3, 6, 6);
    answered((await page(other)).items[0].id, 3, 6, 6);
    [me, ws] = was;
    assert.equal((await page(id)).campaign.active, true);
    await srv.close();
    srv.app.db.close?.();
    srv = await startServer({ dbFile });
    const on = (x) => srv.app.db.get('SELECT active, state_at FROM campaigns WHERE id = ?', x);
    assert.deepEqual([on(id).active, on(other).active], [0, 1], 'one with no goal asks on');
    assert.equal(on(id).state_at.slice(0, 10), dayAgo(3), 'it was done when it had them');
    await srv.close();
    srv.app.db.close?.();
  } finally {
    [srv, web] = [here, there];
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('how often a thing came up in the last 30 days', async () => {
  const at = (d) => `${dayAgo(d)}T12:00:00.000Z`;
  const ran = (id, d, more) => {
    const r = { project: 'shop', skill: null, routine: null, steps: '{}', mcps: '{}', models: '{}', ...more };
    run(
      `INSERT INTO runs (workspace_id, id, session, user_id, machine, project, skill, routine, start_at, end_at, day, minutes, turns, tool_calls, edits,
      commands, errors, interrupts, subagents, compactions, models, tokens, sub_tokens, cost, steps, mcps, updated_at)
      VALUES (?,?,?,?,'m',?,?,?,?,?,?,1,1,1,0,0,0,0,0,0,?,1,0,1,?,?,?)`,
      ws,
      id,
      id,
      me,
      r.project,
      r.skill,
      r.routine,
      at(d),
      at(d),
      at(d).slice(0, 10),
      r.models,
      r.steps,
      r.mcps,
      at(d),
    );
  };
  for (let i = 0; i < 6; i += 1) ran(`pace-${i}`, i + 1, { skill: 'team:mend', project: i % 2 ? 'shop' : 'store' });
  ran('pace-inside', 2, { steps: '{"mend":2}', mcps: '{"tickets":3}' });
  ran('pace-old', 40, { skill: 'team:mend' });
  ran('pace-routine', 1, { routine: 'nightly-sweep' });
  const tasks = async (q) => (await web.get(`/api/app/ask-pace?${q}`)).data.tasks;
  assert.equal(await tasks('f=skill&v=mend'), 7, 'by its short name, and inside another skill');
  assert.equal(await tasks('f=skill&v=team%3Amend&in=store'), 3);
  assert.equal(await tasks('f=mcp&v=tickets'), 1);
  assert.equal(await tasks('f=routine&v=nightly-sweep'), 1);
  assert.equal(await tasks('f=project&v=store'), 3);
  assert.equal(await tasks('f=skill&v=nothing'), 0);
  assert.equal(await tasks(`f=skill&v=mend&people=${me}`), 7);
  assert.equal(await tasks('f=skill&v=mend&people=u_other'), 0);
  assert.ok((await tasks('')) >= 9, 'no condition is every task');
  // Thirty in one day by one person: with 20 questions a day, ten tasks get two and seven get three.
  for (let i = 0; i < 30; i += 1) ran(`pace-busy-${i}`, 3, { routine: 'every-hour' });
  assert.equal(await tasks('f=routine&v=every-hour'), 30, 'one that only measures counts every task');
  assert.equal(await tasks('f=routine&v=every-hour&asks=1'), 20);
  assert.equal(await tasks('f=routine&v=every-hour&asks=2'), 10);
  assert.equal(await tasks('f=routine&v=every-hour&asks=5'), 7, 'a task gets 3 at most');
});
