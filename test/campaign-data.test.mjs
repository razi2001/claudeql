// What the page of one campaign reads from the server: when it started and stopped, its own problems,
// and each item's split by person and by team with the period before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, signUp } from './helpers.mjs';

let srv;
let web;
let ws;
let me;
const ago = (d) => new Date(Date.now() - d * 86400000).toISOString();
const run = (sql, ...a) => srv.app.db.run(sql, ...a);

before(async () => {
  srv = await startServer();
  web = client(srv.origin);
  await signUp(web, srv.origin, 'user_cdata', { deploy: false });
  const u = srv.app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_cdata'");
  me = u.id;
  ws = u.workspace_id;
});
after(() => srv.close());

/** A campaign with a yes/no question, a problem question and an errors measure. */
async function make(name, active = true) {
  const r = await web.post('/api/app/campaigns', {
    name,
    active,
    items: [
      { ql: 'ASK yes/no "Had everything?"', kind: 'yes_no' },
      { ql: 'ASK text "What blocked you?"', problems: true },
      { type: 'measure', metric: 'errors' },
    ],
  });
  assert.ok(r.data.id, r.text);
  const id = r.data.id;
  const items = (await web.get(`/api/app/campaigns/${id}?days=30`)).data.items;
  return { id, yn: items[0].id, txt: items[1].id, m: items[2].id };
}
const answer = (task, q, at, { yes = null, theme = null, user = me } = {}) =>
  run(
    'INSERT INTO answers (workspace_id, task_id, question_id, user_id, yes, text, theme, at) VALUES (?,?,?,?,?,?,?,?)',
    ws,
    task,
    q,
    user,
    yes,
    theme ? 'words' : null,
    theme,
    at,
  );

test('startedAt is set the first time a campaign is turned on and kept after; offSince while off', async () => {
  const draft = (
    await web.post('/api/app/campaigns', {
      name: 'Draft one',
      active: false,
      items: [{ type: 'measure', metric: 'tokens' }],
    })
  ).data.id;
  const get = async (id) => (await web.get(`/api/app/campaigns/${id}?days=30`)).data.campaign;
  let c = await get(draft);
  assert.equal(c.startedAt, null, 'a draft has not started');
  assert.equal(c.offSince, null, 'a draft was never turned off');
  await web.post(`/api/app/campaigns/${draft}`, { active: true });
  c = await get(draft);
  assert.ok(c.startedAt, 'turning it on starts it');
  assert.equal(c.offSince, null);
  const started = c.startedAt;
  run('UPDATE campaigns SET state_at = ? WHERE id = ?', ago(3), draft);
  await web.post(`/api/app/campaigns/${draft}`, { active: false });
  c = await get(draft);
  assert.ok(c.offSince && c.offSince > ago(1), 'off since it was turned off');
  await web.post(`/api/app/campaigns/${draft}`, { active: true });
  c = await get(draft);
  assert.equal(c.startedAt, started, 'turning it on again keeps the first start');
  const created = (
    await web.post('/api/app/campaigns', {
      name: 'On at once',
      active: true,
      items: [{ type: 'measure', metric: 'tokens' }],
    })
  ).data.id;
  assert.ok((await get(created)).startedAt, 'made on, it starts at once');
});

test('the started_at fill takes the earliest ask, answer, sample or deployment', async () => {
  const { openDb } = await import('../server/db.mjs');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const os = await import('node:os');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-start-')), 'db.sqlite');
  const db = openDb(file);
  db.run(
    "INSERT INTO campaigns (id, workspace_id, name, active, state_at, created_at, deployed_at) VALUES ('c1','w','A',1,?,?,?)",
    ago(5),
    ago(90),
    ago(5),
  );
  db.run("INSERT INTO campaigns (id, workspace_id, name, active, created_at) VALUES ('c2','w','Draft',0,?)", ago(90));
  db.run(
    "INSERT INTO questions (id, workspace_id, campaign_id, text, kind, created_at) VALUES ('q1','w','c1','Q','text',?)",
    ago(90),
  );
  db.run("INSERT INTO answers (workspace_id, task_id, question_id, user_id, at) VALUES ('w','t','q1','u',?)", ago(60));
  db.run('UPDATE campaigns SET started_at = NULL');
  db.close?.();
  // Drop the column so the next open fills it again.
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(file);
  raw.exec('ALTER TABLE campaigns DROP COLUMN started_at');
  raw.close();
  const again = openDb(file);
  const rows = Object.fromEntries(again.all('SELECT id, started_at FROM campaigns').map((r) => [r.id, r.started_at]));
  assert.equal(rows.c1.slice(0, 10), ago(60).slice(0, 10), 'its first answer, before the last deployment');
  assert.equal(rows.c2, null, 'a draft stays null');
  again.close?.();
});

test("problems?campaign keeps that campaign's themes, and by=campaign gives each one's top problem", async () => {
  const a = await make('Ship');
  const b = await make('Other');
  for (let i = 0; i < 4; i++) answer(`a${i}`, a.txt, ago(2 + i), { theme: 'flaky-env' });
  answer('a-old', a.txt, ago(40), { theme: 'flaky-env' });
  answer('a9', a.yn, ago(3), { yes: 1 });
  for (let i = 0; i < 3; i++) answer(`b${i}`, b.txt, ago(2 + i), { theme: 'auth-expired' });
  const one = (await web.get(`/api/app/problems?campaign=${a.id}&days=30`)).data;
  assert.deepEqual(
    one.problems.map((p) => [p.slug, p.count, p.before, p.question_id]),
    [['flaky-env', 4, 1, a.txt]],
  );
  assert.equal(one.tasks, 5, "share counts that campaign's tasks alone");
  assert.equal(one.problems[0].share, 0.8);
  const all = (await web.get('/api/app/problems?by=campaign&days=30')).data;
  assert.equal(all.days, 30);
  assert.deepEqual(all.campaigns[a.id].top, {
    slug: 'flaky-env',
    label: 'Flaky env',
    count: 4,
    before: 1,
    question_id: a.txt,
  });
  assert.equal(all.campaigns[b.id].top.slug, 'auth-expired');
  assert.equal(all.campaigns[b.id].tasks, 3);
  const empty = await make('Nothing');
  assert.equal(all.campaigns[empty.id], undefined, 'made after the call');
  assert.equal((await web.get('/api/app/problems?by=campaign&days=30')).data.campaigns[empty.id].top, null);
  assert.equal((await web.get('/api/app/problems?campaign=c_nope&days=30')).status, 404);
});

test('items split by person with ids and before, by team, with the series before; measures carry p90 before and hits', async () => {
  const c = await make('People');
  run(
    "INSERT INTO users (id, workspace_id, name, email, created_at) VALUES ('usr_b', ?, 'Bea', 'bea@x.test', ?)",
    ws,
    ago(1),
  );
  run(
    "INSERT INTO teams (id, workspace_id, name, emoji, created_at) VALUES ('team_a', ?, 'Alpha', '🦊', ?)",
    ws,
    ago(1),
  );
  run("INSERT INTO team_members (team_id, user_id) VALUES ('team_a', ?)", me);
  answer('p1', c.yn, ago(2), { yes: 1 });
  answer('p2', c.yn, ago(3), { yes: 0 });
  answer('p3', c.yn, ago(4), { yes: 1, user: 'usr_b' });
  answer('p0', c.yn, ago(40), { yes: 1 });
  answer('t1', c.txt, ago(2), { theme: 'slow-ci' });
  answer('t2', c.txt, ago(3), { theme: 'slow-ci' });
  for (const [v, d] of [
    [0, 2],
    [3, 3],
    [0, 4],
    [5, 40],
    [0, 41],
    [9, 42],
  ]) {
    run(
      'INSERT INTO samples (workspace_id, measure_id, user_id, value, at) VALUES (?,?,?,?,?)',
      ws,
      c.m,
      me,
      v,
      ago(d),
    );
  }
  const item = async (id) => (await web.get(`/api/app/items/${id}?days=30`)).data.item.data;
  const yn = await item(c.yn);
  assert.deepEqual(
    yn.people.map((p) => [p.id, p.name, p.n, p.rate, p.before]),
    [
      [me, 'Adam', 2, 0.5, 1],
      ['usr_b', 'Bea', 1, 1, null],
    ],
  );
  assert.deepEqual(
    yn.teams.map((t) => [t.id, t.name, t.emoji, t.n, t.rate, t.before]),
    [['team_a', 'Alpha', '🦊', 2, 0.5, 1]],
  );
  assert.equal(yn.beforeSeries.length, yn.series.length);
  assert.equal(
    yn.beforeSeries.reduce((s, b) => s + b.n, 0),
    1,
    'the series before holds the answer of 40 days ago',
  );
  const txt = await item(c.txt);
  assert.deepEqual(txt.people[0].top, { slug: 'slow-ci', label: 'Slow ci', count: 2 });
  const m = await item(c.m);
  assert.deepEqual([m.hit, m.beforeHit, m.beforeP90, m.median], [1, 2, 9, 0]);
  assert.deepEqual(
    m.people.map((p) => [p.id, p.median, p.before]),
    [[me, 0, 5]],
  );
  // The campaign page reads the same fields.
  const page = (await web.get(`/api/app/campaigns/${c.id}?days=30`)).data.items;
  assert.equal(page[0].data.teams[0].name, 'Alpha');
});
