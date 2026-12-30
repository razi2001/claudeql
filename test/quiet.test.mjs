// No questions for me (server/routes/quiet.mjs): the server asks nothing more, whatever the plugin, and the others are told how many answer.
// That no address says who does not is in test/hidden.test.mjs, which asks them all.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { startServer, client, enter, signUp, everyTask, runHook, transcript, tempDir } from './helpers.mjs';

/** A company: its owner Sara and whoever else is named, each with a computer that is connected. */
async function company(...names) {
  const s = await startServer();
  const all = {};
  for (const name of ['Sara', ...names]) {
    const c = client(s.origin);
    const mail = { email: `${name.toLowerCase()}@mail.test`, email_verified: true };
    if (name === 'Sara') await signUp(c, s.origin, 'user_sara', { name, deploy: false });
    else {
      const inviteCode = (await all.sara.get('/api/app/invite')).data.link.split('/join/')[1];
      assert.equal((await enter(c, `user_${name}`, { name, inviteCode }, mail)).status, 200);
    }
    const { token } = (await c.post('/api/app/connections', { label: 'Laptop' })).data;
    const auth = { authorization: `Bearer ${token}` };
    let n = 0;
    all[name.toLowerCase()] = Object.assign(c, {
      /** A task ends: what the agent is asked. The plugin says what it did in a body, an older one in the address. */
      async stop(old = false) {
        const id = `${name}-${(n += 1)}:1`;
        const did = { project: 'api', edits: '1', task: id, run: id, tokens: '900', minutes: '3' };
        const r = old
          ? await client(s.origin).get(`/api/v1/questions?${new URLSearchParams(did)}`, auth)
          : await client(s.origin).post('/api/v1/questions', did, auth);
        assert.equal(r.status, 200, r.text);
        return r.data.questions.length;
      },
      /** The same with the plugin itself, as Claude Code runs it: whether it holds the agent back to answer. */
      async held() {
        const [dir, id] = [tempDir(), `held-${name}-${(n += 1)}`];
        const file = path.join(dir, `${id}.jsonl`);
        const t = transcript(file, id, dir);
        t.prompt('Fix the tax on the order page');
        t.tool('Edit', { file_path: path.join(dir, 'order.js') });
        t.say('Done.');
        const r = await runHook(
          { hook_event_name: 'Stop', session_id: id, transcript_path: file, cwd: dir, stop_hook_active: false },
          { CLAUDEQL_URL: s.origin, CLAUDEQL_TOKEN: token, CLAUDEQL_HOME: path.join(dir, 'home') },
        );
        assert.equal(r.code, 0, r.err);
        return r.json?.decision === 'block';
      },
      rules: async () => (await client(s.origin).post('/api/v1/rules', { project: 'api' }, auth)).data.rules,
      say: async (on) => (await c.post('/api/app/my-questions', { on })).data,
      told: async () => {
        const { mine, n: many, of, most } = (await c.get('/api/app/me')).data.answers;
        return [mine, many, of, most];
      },
    });
  }
  return { ...s, ...all };
}

test('from the next task on no campaign asks my agents, and the others are still asked', async () => {
  const co = await company('Adam', 'John', 'Lina');
  try {
    const { sara, adam, john } = co;
    const id = await everyTask(sara);
    const item = {
      type: 'question',
      text: 'Why this file?',
      kind: 'text',
      conditions: [{ f: 'files', op: '~', v: '*.sql' }],
    };
    assert.equal((await sara.post('/api/app/campaigns', { name: 'Files', active: true, items: [item] })).status, 200);
    assert.ok((await adam.stop()) > 0 && (await adam.stop(true)) > 0);
    const rules = (await adam.rules()).length;

    assert.equal((await adam.say(false)).mine, false);
    assert.deepEqual([await adam.stop(), await adam.stop(true)], [0, 0], 'neither this plugin nor an older one');
    assert.deepEqual([rules, (await adam.rules()).length], [1, 0], 'and nothing is looked for on his computer');
    assert.ok((await john.stop()) > 0);
    // One made after that, by the owner and for him alone, does not reach him either.
    const him = (await sara.get('/api/app/people')).data.people.find((p) => p.name === 'Adam').id;
    const only = await sara.post('/api/app/campaigns', {
      ...{ name: 'Only Adam', active: true, targets: { everyone: false, teams: [], people: [him] } },
      items: [{ type: 'question', text: 'Did it work?', kind: 'yes_no', good: 'yes' }],
    });
    assert.equal(only.status, 200);
    assert.equal(await adam.stop(), 0);
    // What is counted goes on: the counts of his tasks come with his usage.
    const measured = (await sara.get(`/api/app/campaigns/${id}`)).data.items.find((x) => x.metric === 'tokens');
    assert.equal(co.app.db.get('SELECT COUNT(*) AS n FROM samples WHERE measure_id = ?', measured.id).n, 6);

    assert.equal((await adam.say(true)).mine, true);
    assert.ok((await adam.stop()) > 0);
    assert.equal((await adam.post('/api/app/my-questions', { on: 'no' })).status, 400);
    assert.equal((await client(co.origin).post('/api/app/my-questions', { on: false })).status, 401);
  } finally {
    await co.close();
  }
});

test('the plugin itself: Claude is held back to answer, and from the next task on it just stops', async () => {
  const co = await company('Adam');
  try {
    await everyTask(co.sara);
    assert.deepEqual([await co.sara.held(), await co.adam.held()], [true, true]);
    await co.adam.say(false);
    assert.deepEqual([await co.sara.held(), await co.adam.held()], [true, false]);
    // His task is recorded as before.
    const tasks = 'SELECT COUNT(*) AS n FROM tasks t JOIN users u ON u.id = t.user_id WHERE u.name = ?';
    assert.equal(co.app.db.get(tasks, 'Adam').n, 2);
    await co.adam.say(true);
    assert.equal(await co.adam.held(), true);
  } finally {
    await co.close();
  }
});

test('the others read how many people answer, and never who does not', async () => {
  const co = await company('Adam', 'John', 'Lina');
  try {
    const { sara, adam, john, lina } = co;
    const all = { mine: [true, null, null, false], few: (mine, n) => [mine, n, 4, true] };
    for (const p of [sara, adam, john, lina]) assert.deepEqual(await p.told(), all.mine, 'all answer: nothing is said');
    await adam.say(false);
    assert.deepEqual(await adam.told(), [false, 3, 4, false]);
    for (const p of [sara, john, lina]) assert.deepEqual(await p.told(), [true, 3, 4, false]);
    // While fewer than two others answer, the exact number would say what each of them chose.
    await john.say(false);
    assert.deepEqual([await sara.told(), await lina.told()], [all.few(true, 2), all.few(true, 2)]);
    assert.deepEqual(await adam.told(), [false, 2, 4, false], 'two others answer, one of three does not');
    await lina.say(false);
    assert.deepEqual(await sara.told(), all.few(true, 2), 'the same words, whether one other answers or none');
    assert.deepEqual(await adam.told(), all.few(false, 1));
  } finally {
    await co.close();
  }
});

test('in a workspace of two nothing is said, as it would say who', async () => {
  const co = await company('Adam');
  try {
    await co.adam.say(false);
    assert.deepEqual(await co.sara.told(), [true, null, null, false]);
    assert.deepEqual(await co.adam.told(), [false, null, null, false]);
  } finally {
    await co.close();
  }
});

test('a campaign that reaches fewer people says so in the same words', async () => {
  // The page around it is a stand-in: these screens look for it when they are read.
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const nothing = {
    addEventListener() {},
    querySelector: () => null,
    getElementById: () => null,
    documentElement: { dataset: {} },
  };
  for (const [k, value] of Object.entries({
    ...{ window: globalThis, document: nothing, localStorage: store, sessionStorage: store, addEventListener() {} },
    ...{ matchMedia: () => ({ matches: false, addEventListener() {} }), history: { replaceState() {} } },
    ...{ HTMLDialogElement: class {}, location: { hash: '#/home', origin: 'https://app.claudeql.test' } },
  }))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const { reachCount } = await import('../web/campaign-deploy.mjs');
  const { setME, whoAnswers } = await import('../web/api.mjs');
  const say = (n, most, { everyone = true, asks = true } = {}) => {
    setME({ answers: { mine: true, n, of: n ? 4 : null, most } });
    const reach = everyone ? [1, 2, 3, 4] : [1, 2];
    return reachCount({ t: { everyone }, reach, off: [1] }, asks);
  };
  assert.equal(say(null, false), '4 people, 3 connected');
  assert.equal(whoAnswers(), '');
  assert.equal(say(3, false), '3 of 4 people answer, 3 connected');
  assert.equal(whoAnswers(), '3 of 4 people answer');
  assert.equal(say(2, true), '2 or fewer of 4 people answer, 3 connected');
  assert.equal(say(3, false, { asks: false }), '4 people, 3 connected', 'one that only measures');
  // Of a campaign for two of them it says how many of all four answer: how many of the two could say who.
  assert.equal(say(3, false, { everyone: false }), '2 people, 1 connected, 3 of 4 people in the workspace answer');
});
