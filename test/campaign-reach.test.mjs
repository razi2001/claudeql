// Why a question has few answers or none: how many tasks fitted it, how often it was asked and answered (GET /api/app/campaigns/:id), and the words for
// that (web/campaign-words.mjs askWords). Through the real routes, as the plugin sends its tasks.
import './london.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, signUp } from './helpers.mjs';
import { askWords, askedWhen, asksDiffer, isHeldBack, limitWords, noneWords, ruleOf } from '../web/campaign-words.mjs';
import { answerRow } from '../web/campaign-note.mjs';
import { warned } from '../plugin/lib/replies.mjs';

let srv, web, plugin, auth;
before(async () => {
  srv = await startServer();
  web = client(srv.origin);
  await signUp(web, srv.origin, 'user_reach', { name: 'Sara', deploy: false });
  srv.app.db.run('UPDATE workspaces SET max_per_task = 10, daily_cap = 500');
  auth = { authorization: `Bearer ${(await web.post('/api/app/connections', { label: 'Laptop' })).data.token}` };
  plugin = client(srv.origin);
});
after(() => srv.close());

const SKILL = { f: 'skill', op: '=', v: 'write-migration' };
const BIG = { f: 'tool_calls', op: '>=', v: 20 };
const ask = (text, conditions, more = {}) => ({
  type: 'question',
  text,
  kind: 'yes_no',
  good: 'yes',
  conditions,
  ...more,
});
/** A live campaign with these questions, and no other one. */
async function live(items) {
  for (const c of (await web.get('/api/app/campaigns')).data.campaigns)
    await web.post(`/api/app/campaigns/${c.id}`, { active: false });
  const r = await web.post('/api/app/campaigns', { name: 'Migrations', active: true, items });
  assert.equal(r.status, 200, r.text);
  return r.data.id;
}
/** A turn of a session ends. asked: what the session was asked before, as the plugin keeps it. Returns the ids of its questions. */
async function turn(session, n, { calls = 3, skill = true, asked = [] } = {}) {
  const run = `${session}:${n}`;
  const did = { edits: '1', commands: '0', tool_calls: String(calls), skills: skill ? 'team:write-migration' : '' };
  const whole = { s_edits: '1', s_commands: '0', s_tool_calls: '40', s_skills: 'team:write-migration' };
  const body = {
    project: 'checkout',
    task: run,
    run,
    tokens: '900',
    minutes: '3',
    ...did,
    ...whole,
    asked: asked.join(','),
  };
  const r = await plugin.post('/api/v1/questions', body, auth);
  assert.equal(r.status, 200, r.text);
  return r.data.questions.map((q) => q.id);
}
const answer = async (task, ids) => {
  const answers = ids.map((id) => ({ question_id: id, answer: 'yes', reason: 'It was in the ticket' }));
  assert.equal((await plugin.post('/api/v1/answers', { task_id: task, answers }, auth)).data.saved, ids.length);
};
const itemsOf = async (id, q = '?days=all') => (await web.get(`/api/app/campaigns/${id}${q}`)).data.items;

test('one question per session, two after one rare task: the counts and the words say why', async () => {
  const id = await live([
    ask('Was it part of the migration?', [SKILL], { scope: 'session' }),
    ask('What took the most steps?', [SKILL, BIG]),
    ask('Did you redo a step?', [SKILL, BIG]),
    { type: 'measure', metric: 'tokens' },
  ]);
  const [one, two, three] = (await itemsOf(id)).map((x) => x.id);
  for (let i = 0; i < 6; i++) {
    const asked = await turn(`s${i}`, 1, { calls: i ? 3 : 30 });
    assert.deepEqual(asked, i ? [one] : [one, two, three]);
    await answer(`s${i}:1`, i ? [one] : [one, two]); // the third was asked once, and got no answer
  }
  const items = await itemsOf(id);
  assert.deepEqual(
    items.map((x) => x.reach),
    [
      { matched: 6, asked: 6, answered: 6 },
      { matched: 1, asked: 1, answered: 1 },
      { matched: 1, asked: 1, answered: 0 },
      undefined,
    ],
  );
  assert.deepEqual(
    items.slice(0, 3).map((x) => askWords(x, items)),
    [
      { when: 'Once per session with write-migration', why: '' },
      {
        when: 'After a task with write-migration and 20+ tool calls',
        why: 'Only 1 task with write-migration and 20+ tool calls so far',
      },
      { when: 'After a task with write-migration and 20+ tool calls', why: '' },
    ],
  );
  assert.deepEqual(noneWords(items[2], items), { state: 'Asked once, no answer yet', why: '' });
  assert.equal(answerRow(items[1], id, items).sub, 'Only 1 task with write-migration and 20+ tool calls so far');
  // The counts are of the whole time, and say nothing of who.
  assert.deepEqual((await itemsOf(id, '?days=7'))[0].reach, items[0].reach);
  assert.deepEqual(Object.keys(items[0].reach), ['matched', 'asked', 'answered']);
});

test('a session that is not asked at once is still one session, and a pace shows as matched and not asked', async () => {
  const id = await live([
    ask('Every third session?', [SKILL], { scope: 'session', every: 3 }),
    ask('Every fourth task?', [SKILL], { every: 4 }),
    ask('Never fits?', [{ ...SKILL, v: 'deploy' }]),
  ]);
  await turn('p1', 1);
  await turn('p1', 2);
  const items = await itemsOf(id);
  assert.deepEqual(
    items.map((x) => x.reach),
    [
      { matched: 1, asked: 0, answered: 0 },
      { matched: 2, asked: 0, answered: 0 },
      { matched: 0, asked: 0, answered: 0 },
    ],
  );
  assert.deepEqual(
    items.map((x) => noneWords(x, items).why),
    [
      'Once per session with write-migration, every 3rd time',
      'After one in four tasks with write-migration',
      'No task with deploy so far',
    ],
  );
});

test('a draft counted nothing, and older data never says a figure that another one contradicts', async () => {
  const draft = await web.post('/api/app/campaigns', { name: 'Draft', active: false, items: [ask('Ready?', [])] });
  const [q] = await itemsOf(draft.data.id);
  assert.deepEqual(q.reach, { matched: null, asked: 0, answered: 0 });
  assert.equal(askWords(q, [q]).why, '');

  const id = await live([ask('First?', []), ask('Second?', [BIG])]);
  const [a, b] = (await itemsOf(id)).map((x) => x.id);
  await turn('old', 1);
  await answer('old:1', [a]);
  await answer('old:2', [a]); // an older plugin: an answer with no ask
  assert.deepEqual(
    (await itemsOf(id)).map((x) => x.reach),
    [
      { matched: null, asked: null, answered: 2 },
      { matched: 0, asked: 0, answered: 0 },
    ],
  );
  srv.app.db.run('DELETE FROM query_state WHERE question_id IN (?, ?)', a, b); // from before matches were counted
  const items = await itemsOf(id);
  assert.deepEqual(items[1].reach, { matched: null, asked: 0, answered: 0 });
  assert.equal(noneWords(items[1], items).why, 'Only this one needs 20+ tool calls', 'no count: what is different');
});

test('the reason is the step where most answers were lost, and only where there are clearly fewer', () => {
  const q = (id, matched, asked, answered, more = {}) => ({
    ...ask(id, id === 'a' ? [SKILL] : []),
    ...{ id, reach: { matched, asked, answered }, data: { n: answered, asked } },
    ...more,
  });
  const many = q('many', 40, 40, 40);
  const why = (it, ...others) => askWords(it, [it, ...(others.length ? others : [many])]).why;
  assert.equal(why(q('a', 40, 38, 3)), 'Asked 38 times, answered 3');
  assert.equal(
    why(q('a', 5, 5, 3)),
    'Only 5 tasks with write-migration so far',
    'the two that got no answer are not the reason',
  );
  assert.equal(why(q('a', 5, 5, 3), q('b', 6, 6, 6)), 'Asked 5 times, answered 3');
  assert.equal(why(q('a', 39, 4, 4)), '39 tasks with write-migration, asked in 4');
  assert.equal(why(q('a', 39, 4, 4, { every: 9 })), 'After one in nine tasks with write-migration', 'its pace is why');
  assert.equal(askWords(q('a', 5, 5, 5), [q('a', 5, 5, 5), many], true, true).why, 'Only 5 such tasks so far');
  assert.equal(why(q('a', 39, 30, 30)), '', 'enough answers need no reason');
  assert.equal(why(q('a', 1, 1, 1), q('b', 2, 2, 2)), '');
  assert.equal(why(q('a', null, 4, 4)), '', 'not known, not said');
  assert.equal(why(q('a', null, null, 4)), '');
  assert.equal(why(q('a', 1, 1, 1, { active: false })), 'Off');
  assert.equal(why(q('a', 1, 1, 1, { active: false, offSince: '2026-12-20T12:00:00Z' })), 'Off since 20 Dec');
  assert.equal(why({ ...q('a', 1, 1, 1), reach: undefined }), '', 'an older server');
  const run = { conditions: [{ f: 'routine', v: 'nightly' }] };
  assert.equal(why(q('a', 1, 1, 1, run)), 'Only 1 run of the routine nightly so far');
});

test('a question without an answer: its state, when it is asked, and one reason, nothing twice', () => {
  const few = (more) => ({ ...ask('Few?', [SKILL, BIG]), id: 'few', data: { n: 0, asked: 0 }, ...more });
  const other = { ...ask('Other?', [SKILL]), id: 'other', data: { n: 3 } };
  const say = (more, live, ...rest) => noneWords(few(more), [few(more), other, ...rest], live);
  const work = 'with write-migration and 20+ tool calls';
  const reach = (matched, asked = 0) => ({ reach: { matched, asked, answered: 0 }, data: { n: 0, asked } });
  assert.deepEqual(say(), { state: 'Not asked yet', why: 'Only this one needs 20+ tool calls' });
  assert.deepEqual(say(reach(0)), { state: 'Not asked yet', why: `No task ${work} so far` });
  assert.deepEqual(say(reach(2)), { state: 'Not asked yet', why: `2 tasks ${work} so far` });
  assert.deepEqual(say(reach(2, 2)), { state: 'Asked 2 times, no answer yet', why: '' });
  // Over: nothing is "yet" or "so far".
  assert.deepEqual(say(reach(0), false), { state: 'Not asked', why: `No task ${work}` });
  assert.equal(say(reach(1, 1), false).state, 'Asked once, no answer');
  // It is not the only one, or nobody answered another one: then it says when it is asked, unless that is said above.
  assert.equal(say({}, true, { ...few(), id: 'third' }).why, `After a task ${work}`);
  const alone = [few(), { ...other, data: { n: 0 } }];
  assert.equal(noneWords(few(), alone).why, `After a task ${work}`);
  assert.equal(noneWords(few(), alone, true, true).why, '');
  assert.deepEqual(say({ active: false }), { state: 'Off', why: '' });
});

test('when a question is asked, in a few words', () => {
  const when = (conditions, more) => askedWhen({ conditions, ...more });
  assert.equal(when([]), 'After every task');
  assert.equal(when([], { scope: 'session' }), 'Once per session');
  assert.equal(when([{ f: 'skill', v: 'team:ship' }, BIG]), 'After a task with ship and 20+ tool calls');
  assert.equal(when([], { every: 4 }), 'After one in four tasks');
  assert.equal(when([SKILL], { chance: 25 }), 'After about one in four tasks with write-migration');
  assert.equal(when([], { chance: 30, cooldown: 4 }), 'After about 30% of tasks, at most once in 4 h');
  assert.equal(when([], { every: 12, chance: 50 }), 'After one in 12 tasks, 50% of the time');
  assert.equal(when([SKILL], { scope: 'session', every: 3 }), 'Once per session with write-migration, every 3rd time');
  assert.equal(
    when([
      { f: 'routine', v: 'nightly' },
      { f: 'project', v: 'checkout' },
      { f: 'errors', v: 1 },
      { f: 'interrupted' },
    ]),
    'After a run of the routine nightly in the project checkout with 1+ failed calls that the person stopped',
  );
  assert.equal(
    when([
      { f: 'mcp', v: 'linear' },
      { f: 'files', v: '*.sql' },
      { f: 'command', v: 'npm test' },
    ]),
    'After a task with the linear server and an edited file like *.sql and a command like npm test',
  );
  assert.equal(asksDiffer([ask('a', [SKILL]), ask('b', [SKILL]), { type: 'measure', conditions: [] }]), false);
  assert.equal(asksDiffer([ask('a', [SKILL]), ask('b', [SKILL], { scope: 'session' })]), true);
});

test('an agent that saves questions asked at different times is told', async () => {
  const save = async (path, items) => {
    const r = await plugin.post(`/api/v1/campaigns${path}`, { name: 'Compared', items }, auth);
    assert.equal(r.status, 200, r.text);
    return r.data;
  };
  const W = 'WHEN skill = "write-migration"';
  const same = await save('', [
    { ql: `ASK yes/no "One?" ${W} AND tool_calls >= 20` },
    { ql: `ASK text "Two?" WHEN tool_calls >= 20 AND skill = "Write-Migration" EVERY 2 TASKS` },
    { metric: 'tokens' },
  ]);
  assert.equal(same.warning, undefined, 'the order, the case, the pace and the measures are no difference');
  assert.equal(warned(same), '');
  const mixed = [{ ql: `ASK yes/no "One?" ${W} IN SESSION` }, { ql: `ASK text "Two?" ${W}` }];
  for (const path of ['', `/${same.id}`])
    assert.match(warned(await save(path, mixed)), /^\nIts questions are not asked after the same tasks/);
  const renamed = await plugin.post(`/api/v1/campaigns/${same.id}`, { name: 'Other name' }, auth);
  assert.equal(renamed.data.warning, undefined);
});

test('a question added to a running campaign says when it was added, not that no task came', async () => {
  const id = await live([ask('First?', [SKILL])]);
  const [first] = await itemsOf(id);
  for (let i = 0; i < 8; i++) await answer(`add${i}:1`, await turn(`add${i}`, 1));
  srv.app.db.run("UPDATE questions SET created_at = '2026-12-01T12:00:00.000Z' WHERE id = ?", first.id);
  const items = [
    { ...ask('First?', [SKILL]), id: first.id },
    ask('Later?', [SKILL]),
    ask('Later and big?', [SKILL, BIG]),
  ];
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { items })).status, 200);
  const later = (await itemsOf(id))[1];
  srv.app.db.run("UPDATE questions SET created_at = '2026-12-21T12:00:00.000Z' WHERE id = ?", later.id);
  let now = await itemsOf(id);
  assert.deepEqual(noneWords(now[1], now), { state: 'Not asked yet', why: 'Added 21 Dec' });
  assert.equal(noneWords(now[2], now).why, 'No task with write-migration and 20+ tool calls so far');
  for (let i = 8; i < 10; i++) await answer(`add${i}:1`, await turn(`add${i}`, 1));
  now = await itemsOf(id);
  assert.deepEqual([now[0].reach.matched, now[1].reach.matched], [10, 2]);
  assert.equal(askWords(now[1], now).why, 'Added 21 Dec');
  // Off, and on again: the day is of that, and it was asked before.
  await web.post(`/api/app/questions/${later.id}`, { active: false });
  now = await itemsOf(id);
  assert.match(askWords(now[1], now).why, /^Off since \d+ \w+$/);
  srv.app.db.run("UPDATE questions SET state_at = '2099-12-22T12:00:00.000Z', active = 1 WHERE id = ?", later.id);
  now = await itemsOf(id);
  assert.equal(askWords(now[1], now).why, 'Asked again since 22 Dec');
  assert.equal(askWords({ ...now[1], since: now[0].since }, now).why, '', 'no day explains it: nothing is said');
});

test('where the limits hold all questions back alike, the page says the limits once', async () => {
  srv.app.db.run('UPDATE workspaces SET max_per_task = 3, daily_cap = 20');
  srv.app.db.run('DELETE FROM asks');
  const id = await live(['A?', 'B?', 'C?', 'D?', 'E?', 'F?'].map((x) => ask(x, [SKILL])));
  for (let i = 0; i < 14; i++) {
    const ids = await turn(`cap${i}`, 1);
    if (ids.length) await answer(`cap${i}:1`, ids);
  }
  const d = (await web.get(`/api/app/campaigns/${id}?days=all`)).data;
  srv.app.db.run('UPDATE workspaces SET max_per_task = 10, daily_cap = 500');
  assert.equal(d.collected, 7);
  assert.ok(isHeldBack(d.items));
  assert.equal(
    limitWords(d.limits),
    'Some tasks were not asked: the limit is 3 questions a task, and 20 a day for each person.',
  );
  const paced = d.items.map((x) => ({ ...x, every: 4 }));
  assert.ok(!isHeldBack(paced), 'it waits for its turn');
  assert.ok(!isHeldBack(d.items.map((x) => ({ ...x, reach: { matched: null, asked: 3, answered: 3 } }))));
});

test('the rule of a question comes in parts: each condition is a tag, and how often it was so', () => {
  const skill = { f: 'skill', v: 'team:write-migration' };
  const calls = { f: 'tool_calls', v: 20 };
  assert.deepEqual(ruleOf({ conditions: [skill, calls], reach: { matched: 1, asked: 1, answered: 1 } }), {
    head: 'After a task with',
    tags: ['skill write-migration', '20+ tool calls'],
    tail: 'both in the same task',
    count: 'Happened in 1 task, asked once so far',
  });
  const session = { scope: 'session', conditions: [skill], chance: 25, reach: { matched: 9, asked: 6, answered: 6 } };
  assert.deepEqual(ruleOf(session), {
    head: 'Once per session with',
    tags: ['skill write-migration'],
    tail: '25% of the time',
    count: 'Happened in 9 sessions, asked 6 times so far',
  });
  assert.equal(ruleOf({ ...session, conditions: [skill, calls] }).tail, 'anywhere in the session, 25% of the time');
  assert.deepEqual(ruleOf({ conditions: [] }), { head: 'After every task', tags: [], tail: '', count: '' });
  assert.equal(
    ruleOf({ conditions: [calls], reach: { matched: 0, asked: 0, answered: 0 } }).count,
    'Has not happened yet',
  );
  // What is not known is not said, and once it is over nothing is "so far".
  assert.equal(ruleOf({ conditions: [calls], reach: { matched: null, asked: 3, answered: 3 } }).count, '');
  assert.equal(
    ruleOf({ conditions: [calls], reach: { matched: 2, asked: 0, answered: 0 } }, false).count,
    'Happened in 2 tasks, not asked',
  );
});
