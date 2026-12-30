// What agents said, where the question arises (server/said.mjs): in a few plain words, only what at least half of the runs said, and the
// line of a campaign in a list.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { inShort, topSaid, saysOf } from '../server/said.mjs';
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
  await signUp(web, srv.origin, 'user_said', { deploy: false });
  const u = srv.app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_said'");
  me = u.id;
  ws = u.workspace_id;
});
after(() => srv.close());

let made = 0;
/** One run and what it answered: { yes, theme }, d days ago, in a project. twice: it answered again, later. */
function said(question, { yes = null, theme = null, d = 1, project = 'checkout', id = '' } = {}) {
  made += 1;
  id ||= `r${made}`;
  const task = `${id}:t${made}`;
  run(
    `INSERT INTO tasks (workspace_id, task_id, user_id, project, at, run, minutes, tokens, cost, tool_calls, edits, commands, errors, retries, interrupts, skills, mcps)
    VALUES (?,?,?,?,?,?,0,0,0,0,0,0,0,0,0,'','')`,
    ws,
    task,
    me,
    project,
    ago(d),
    id,
  );
  run(
    'INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, yes, text, theme, at) VALUES (?,?,?,?,?,?,?,?,?)',
    ws,
    task,
    question,
    me,
    project,
    yes,
    theme ? 'words' : null,
    theme,
    ago(d),
  );
}
async function make(name, conditions, items, more = {}) {
  const r = await web.post('/api/app/campaigns', {
    name,
    active: true,
    ...more,
    items: items.map((x) => ({ type: 'question', kind: 'yes_no', conditions, ...x })),
  });
  assert.ok(r.data.id, r.text);
  const d = (await web.get(`/api/app/campaigns/${r.data.id}`)).data;
  return { id: r.data.id, q: d.items.map((i) => i.id) };
}
const top = async (q) => (await web.get(`/api/app/said?days=30&${q}`)).data.top;
const says = async (id) => (await web.get('/api/app/campaigns?days=30')).data.campaigns.find((c) => c.id === id).says;

test('the answer nobody wants, as the head of a row', () => {
  for (const [question, yes, words] of [
    ['Was there a new commit to review since your last run?', false, 'No new commit'],
    ['Was there anything new to review since your last run?', false, 'Nothing new'],
    ['Did this run have anything to do?', false, 'Nothing to do'],
    ['Did you run the tests before you stopped?', false, 'Did not run the tests'],
    ['Did the skill have everything it needed?', false, 'Did not have everything they needed'],
    ['Would a smaller model have done this task as well?', true, 'Could have used a smaller model'],
    ['Was there enough context to start?', false, 'Was there enough context to start? No'],
  ])
    assert.equal(inShort(question, yes), words, question);
});

test('beside a number: what at least half of the runs that were asked said, and the campaign that asked', async () => {
  const c = await make(
    'why nightly?',
    [{ f: 'routine', v: 'nightly' }],
    [{ text: 'Was there a new commit to review since your last run?', good: 'yes' }],
  );
  for (let i = 0; i < 4; i += 1) said(c.q[0], { yes: 0 });
  assert.equal(await top('kind=routine&name=nightly'), null, 'four runs are not enough to say anything');
  said(c.q[0], { yes: 0, project: 'web' });
  for (let i = 0; i < 2; i += 1) said(c.q[0], { yes: 1 });
  const t = await top('kind=routine&name=nightly');
  assert.deepEqual(
    { ...t, at: typeof t.at },
    {
      n: 5,
      m: 7,
      words: 'No new commit',
      question: 'Was there a new commit to review since your last run?',
      campaign: { id: c.id, name: 'why nightly?' },
      at: 'string',
    },
  );
  assert.deepEqual([(await top('kind=routine&name=NIGHTLY&project=checkout')).n], [4], 'only the runs of that project');
  assert.equal(await top('kind=routine&name=nightly&project=web'), null);
  assert.equal(await top('kind=routine&name=other'), null);
  assert.equal(await top('kind=person&name=nightly'), null);
  for (let i = 0; i < 4; i += 1) said(c.q[0], { yes: 1 });
  assert.equal(await top('kind=routine&name=nightly'), null, '5 of 11 is less than half');
});

test('a run that answers twice counts once, and a theme is what a question in words says', async () => {
  const c = await make(
    'what costs',
    [{ f: 'skill', v: 'big:review' }],
    [{ text: 'What used the most tokens?', kind: 'text', problems: true }],
  );
  for (let i = 0; i < 5; i += 1) said(c.q[0], { theme: 'whole-diff-again', id: 'same' });
  assert.equal(await top('kind=skill&name=big:review'), null);
  for (let i = 0; i < 4; i += 1) said(c.q[0], { theme: 'whole-diff-again' });
  const t = await top('kind=skill&name=big:review');
  assert.deepEqual([t.n, t.m, t.words], [5, 5, 'Whole diff again']);
});

test('a question about a skill in one project is not about that project', async () => {
  const both = [
    { f: 'skill', v: 'fix' },
    { f: 'project', v: 'shop' },
  ];
  const c = await make('fix in shop', both, [{ text: 'Did you run the tests before you stopped?' }]);
  for (let i = 0; i < 6; i += 1) said(c.q[0], { yes: 0, project: 'shop' });
  assert.equal((await top('kind=skill&name=fix&project=shop')).words, 'Did not run the tests');
  assert.equal(await top('kind=project&name=shop'), null);
});

test('the line of a campaign: how far it is, then what it found, the same for every period', async () => {
  const yes = [{ text: 'Did you run the tests before you stopped?', good: 'yes' }];
  const every = [{ f: 'project', v: 'line' }];
  const draft = await make('a draft', every, yes, { active: false });
  assert.deepEqual(await says(draft.id), { text: 'Draft', n: 0, of: null, done: false });
  const c = await make('on its way', every, yes, { goal: 20 });
  assert.deepEqual(await says(c.id), { text: 'No answer yet', n: 0, of: 20, done: false });
  for (let i = 0; i < 12; i += 1) said(c.q[0], { yes: 1, d: 0.5 });
  assert.deepEqual(await says(c.id), { text: '12 of 20 tasks answered', n: 12, of: 20, done: false });
  for (let i = 0; i < 6; i += 1) said(c.q[0], { yes: 1, d: 0.4 });
  for (let i = 0; i < 2; i += 1) said(c.q[0], { yes: 0, d: 0.3 });
  assert.deepEqual(await says(c.id), { text: '90% yes', n: 18, of: 20, done: true });
  // Long over: no answer in the last week, and it still says what it found.
  run("UPDATE answers SET at = datetime('now', '-60 days') WHERE question_id = ?", c.q[0]);
  const week = (await web.get('/api/app/campaigns?days=7')).data.campaigns.find((x) => x.id === c.id);
  assert.equal(week.says.text, '90% yes');
});

test('few answers are counted, not turned into a share', () => {
  const o = { label: (x) => x };
  const yn = (n, yes, more = {}) => [
    {
      text: 'Did it work?',
      kind: 'yes_no',
      good: 'yes',
      n,
      themes: [],
      days: [{ day: '2026-12-01', n, yes }],
      ...more,
    },
  ];
  const on = (collected, goal = null, state = 'collecting') => ({ state, collected, goal });
  assert.equal(saysOf(on(3), yn(3, 2), o).text, '2 of 3 yes');
  assert.equal(saysOf(on(9, 20, 'paused'), yn(9, 9), o).text, '9 of 9 yes', 'turned off early keeps what it has');
  assert.equal(saysOf(on(30, 30), yn(30, 20), o).text, '67% yes');
  assert.equal(
    saysOf(on(30, 30), yn(30, 4, { text: 'Was there a new commit to review since your last run?' }), o).text,
    'No new commit, 26 of 30',
  );
  assert.equal(saysOf(on(1), [], o).text, '1 task');
  assert.equal(topSaid(null, 'w', { kind: 'person', name: 'x' }), null);
});
