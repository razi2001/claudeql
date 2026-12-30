// The data the tree and the graph share (web/store.mjs): read once a minute, again after a change, and never lost to one failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, touchedBy } from '../web/store.mjs';

function fake() {
  const calls = [];
  const down = new Set();
  const answers = {
    world: {
      name: 'Acme',
      projects: ['api'],
      things: [{ kind: 'project', name: 'api', unit: 'usd', now: 5, before: 1, more: {}, in: { 0: [5, 1] } }],
      totals: { cost: { now: 5, before: 1 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
    },
    weeks: { weeks: ['2026-11-30', '2026-12-07'], running: true, projects: ['api'], total: [4, 1], things: [] },
    campaigns: { campaigns: [{ id: 'c1', name: 'Watch', active: true, runs: 3 }] },
    people: { people: [] },
    boards: {
      boards: [
        { id: 'old', name: 'Old', updatedAt: '2026-01-01' },
        { id: 'new', name: 'New', updatedAt: '2026-02-01' },
      ],
    },
  };
  const slow = new Map(); // a part → when it answers
  const api = async (path) => {
    const k = path.split('/')[3].split('?')[0];
    calls.push(path);
    await slow.get(k);
    if (down.has(k)) throw new Error(`${k} is down`);
    return structuredClone(answers[k]);
  };
  let t = 1000;
  return {
    calls,
    down,
    slow,
    answers,
    store: createStore({ api, now: () => t }),
    wait: (ms) => {
      t += ms;
    },
  };
}

test('one reading a minute for each period; the weeks and the views are the same in all of them', async () => {
  const f = fake();
  assert.equal(f.store.peek(30), null);
  const [a, b] = await Promise.all([f.store.mapOf(30), f.store.mapOf(30)]);
  assert.equal(f.calls.length, 5);
  assert.equal(a.graph, b.graph);
  assert.equal(f.store.peek(30).graph, a.graph, 'the same data is the same graph');
  assert.deepEqual(a.graph.byId.get('views').kids, ['views/new', 'views/old'], 'the last changed first');
  const c = await f.store.mapOf(7);
  assert.equal(f.calls.length, 8);
  assert.deepEqual([c.weeks, c.coming, await f.store.weeksOf()], [a.weeks, false, a.weeks]);
  assert.equal(f.calls.length, 8);
  f.wait(61000);
  assert.equal(f.store.young(30), false);
  await f.store.mapOf(30);
  assert.equal(f.calls.length, 13);
});

test('a long period has the months beside the weeks, and only a long one asks for them', async () => {
  const asked = [];
  const answers = {
    world: { projects: [], things: [], totals: {} },
    weeks: { weeks: ['2026-12-14'], things: [], projects: [], shifts: [], total: [1], running: true },
    months: { by: 'month', weeks: ['2026-12'], things: [], projects: [], total: [1], running: true },
    campaigns: { campaigns: [] },
    people: { people: [] },
    boards: { boards: [] },
  };
  const store = createStore({
    api: async (url) => {
      const part = url.split('/').pop().split('?')[0];
      asked.push(part);
      return answers[part];
    },
  });
  const a = await store.mapOf(90);
  assert.deepEqual([a.weeks.months, asked.includes('months')], [undefined, false]);
  const b = await store.mapOf(365);
  assert.deepEqual([b.weeks.months.by, b.coming, asked.filter((x) => x === 'weeks').length], ['month', false, 1]);
  assert.equal(await store.weeksOf(365), b.weeks, 'the same object for the same answers');
  assert.equal(await store.mapOf(365), b);
});

test('weeks that take long hold nothing up: the rest is there, says that they are coming, and who draws is told when they are', async () => {
  const f = fake();
  let come;
  f.slow.set(
    'weeks',
    new Promise((ok) => {
      come = ok;
    }),
  );
  const a = await f.store.mapOf(30);
  assert.deepEqual([a.weeks, a.coming, a.world.name], [null, true, 'Acme']);
  const seen = [];
  f.store.onMap((m) => seen.push([m.weeks?.total, m.coming]));
  come();
  await f.store.weeksOf();
  await null;
  assert.deepEqual(seen, [[[4, 1], false]]);
  assert.deepEqual(f.store.peek(30).weeks.total, [4, 1]);
  // Weeks that do not come: nobody waits for them any longer, and the next reading asks again.
  const g = fake();
  g.down.add('weeks');
  const b = await g.store.mapOf(30);
  assert.deepEqual([b.weeks, b.coming, b.failed], [null, false, null]);
  g.down.clear();
  assert.deepEqual((await g.store.mapOf(30)).weeks.total, [4, 1]);
});

test('after a change only what changed is read again, and who draws is told', async () => {
  const f = fake();
  await f.store.mapOf(30);
  const seen = [];
  const stop = f.store.onMap((m) => seen.push(m.graph.byId.has('campaigns/c2')));
  f.answers.campaigns.campaigns.push({ id: 'c2', name: 'Second', active: false });
  await f.store.refresh(...touchedBy('/api/app/campaigns/c2'));
  assert.deepEqual([f.calls.length, seen], [6, [true]]);
  f.store.put('boards', []);
  assert.equal(seen.length, 2);
  assert.deepEqual(f.store.peek(30).graph.byId.get('views').kids, []);
  stop();
  f.store.put('boards', [{ id: 'x', name: 'X' }]);
  assert.equal(seen.length, 2);
  assert.deepEqual(
    [
      touchedBy('/api/app/query'),
      touchedBy('/api/app/blocks'),
      touchedBy('/api/app/boards'),
      touchedBy('/api/app/people/u1'),
    ],
    [[], [], ['boards'], ['people']],
  );
});

test('a list that fails leaves its place empty; the usage that fails says why; what was read stays', async () => {
  const f = fake();
  f.down.add('campaigns');
  let m = await f.store.mapOf(30);
  assert.deepEqual([m.failed, m.campaigns, m.graph.byId.get('campaigns').missing], [null, null, true]);
  f.down.clear();
  f.down.add('world');
  m = await f.store.mapOf(7);
  assert.equal(m.failed.message, 'world is down');
  assert.equal(f.store.peek(7), null);
  f.wait(61000);
  m = await f.store.mapOf(30);
  assert.equal(m.failed, null, 'older figures stay');
  f.down.clear();
  assert.equal((await f.store.mapOf(7)).failed, null, 'it asks again at once after a failure');
});

test('a list read again that says the same is the same: nobody is told', async () => {
  const f = fake();
  const a = await f.store.mapOf(30);
  let told = 0;
  f.store.onMap(() => {
    told += 1;
  });
  f.store.put('boards', structuredClone(a.boards));
  await f.store.refresh('campaigns');
  assert.equal(told, 0);
  assert.equal(f.store.peek(30).graph, a.graph);
  f.store.put('boards', [{ id: 'x', name: 'X', updatedAt: '2026-03-01' }]);
  assert.equal(told, 1);
});

test('forget: nothing old is shown again; again: only what is older than a minute is read again', async () => {
  const f = fake();
  await f.store.mapOf(30);
  const n = f.calls.length;
  await f.store.again();
  assert.equal(f.calls.length, n, 'young: nothing is asked');
  f.wait(61000);
  await f.store.again();
  assert.ok(f.calls.length > n, 'old: asked');
  f.store.forget();
  assert.equal(f.store.peek(30), null);
  assert.equal(f.store.young(30), false);
});
