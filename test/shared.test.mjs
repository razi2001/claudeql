// The shared pieces of the frame: the words for each kind, the setup that leaves, a quiet connection said honestly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KIND_WORD } from '../web/routes.mjs';

test('every kind a campaign can watch has its word: no "undefined" on a suggestion chip', () => {
  for (const k of ['skill', 'mcp', 'routine', 'project', 'model']) assert.equal(typeof KIND_WORD[k], 'string', k);
  assert.equal(KIND_WORD.mcp, 'server');
});

test('the sidebar shows the next step of the setup alone, and its button does it; a week after somebody came it leaves', async (t) => {
  const kept = new Map();
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
  });
  t.after(() => {
    if (was) Object.defineProperty(globalThis, 'localStorage', was);
    else delete globalThis.localStorage;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { setupShows, mountSetup } = await import('../web/onboarding.mjs');

  const did = [];
  const steps = { connected: false, team: false, campaign: false };
  let who = { id: 'usr_1', since: new Date().toISOString() };
  const kit = {
    user: () => who,
    start: async () => ({ steps }),
    icon: () => '',
    act: { connected: () => did.push('connect'), campaign: () => did.push('campaign') },
    invite: async () => ({
      go: 'Copy link',
      run: (button, sent) => {
        did.push('invite');
        sent();
      },
    }),
  };
  const slot = {
    isConnected: true,
    dataset: {},
    innerHTML: '',
    x: {},
    querySelector: () => slot.x,
    querySelectorAll: () => [(slot.go = { dataset: { step: slot.dataset.step.split('|')[0] } })],
  };
  const shown = async () => {
    await mountSetup(slot, kit);
    return [...slot.innerHTML.matchAll(/<b>(.*?)<\/b><small>(.*?)<\/small>.*?data-step[^>]*>(.*?)</g)].flatMap((m) =>
      m.slice(1),
    );
  };

  assert.deepEqual(
    await shown(),
    ['Connect Claude Code', 'Your last 30 days, then every session', 'Connect'],
    'one step, no list and no count',
  );
  slot.go.onclick();
  steps.connected = true;
  assert.deepEqual(await shown(), ['Add your team', 'Their agents show in this graph', 'Copy link']);
  slot.go.onclick();
  assert.deepEqual(
    await shown(),
    ['Ask your agents', 'A question when a task ends', 'Turn on'],
    'the link is copied: nobody has to join first',
  );
  slot.go.onclick();
  assert.deepEqual(did, ['connect', 'invite', 'campaign']);
  steps.campaign = true;
  assert.deepEqual([await shown(), slot.innerHTML], [[], ''], 'all done: nothing stays');

  // Hidden for the one who hid it, and gone after a week.
  steps.campaign = false;
  await shown();
  slot.x.onclick();
  assert.deepEqual([slot.innerHTML, await shown()], ['', []]);
  who = { ...who, id: 'usr_2' };
  assert.equal((await shown())[0], 'Add your team', 'another person in the same browser');
  const now = Date.parse('2026-12-20T12:00:00Z');
  assert.deepEqual(
    ['2026-12-18T00:00:00Z', '2026-12-01T00:00:00Z', null].map((since) => setupShows(since, now)),
    [true, false, true],
  );
});

test('the palette finds things by a few letters, best match first, and knows the period', async () => {
  const { fuzzyScore, rankEntries, paletteEntries, costMost } = await import('../web/palette.mjs');
  assert.ok(fuzzyScore('log', 'log-failures') > fuzzyScore('log', 'catalog'), 'a start beats the middle');
  assert.ok(fuzzyScore('lf', 'log-failures') > 0, 'letters in order, at word starts');
  assert.equal(fuzzyScore('xyz', 'log-failures'), 0);
  const entries = paletteEntries(
    {
      things: [
        { kind: 'skill', name: 'team:log-failures', now: 66, before: 10, unit: 'usd' },
        { kind: 'project', name: 'api-gateway', now: 1500, before: 200, unit: 'usd' },
        { kind: 'server', name: 'Linear', now: 40, before: 30, unit: 'count' },
        { kind: 'model', name: 'claude-opus-5-5', now: 1566, before: 210, unit: 'usd' },
        { kind: 'skill', name: 'fix-tests', now: 90, before: 90, unit: 'usd' },
        { kind: 'skill', name: 'rested', now: null, unit: 'usd' },
      ],
      views: [
        { id: 'b1', name: 'Overview', days: 30 },
        { id: 'b2', name: 'monday review', days: 7 },
      ],
      campaigns: [],
      people: [{ id: 'u1', name: 'Adam' }],
    },
    30,
  );
  const [first] = rankEntries(entries, 'log');
  assert.deepEqual([first.text, first.href], ['log-failures', '#/home/skill/team%3Alog-failures?days=30']);
  assert.equal(rankEntries(entries, 'team:log')[0].text, 'log-failures', 'the full name finds it too');
  assert.equal(entries.find((e) => e.text === 'Team').href, '#/home/team?days=30');
  assert.deepEqual(
    entries.filter((e) => e.group === 'Views').map((e) => e.href),
    ['#/board/b1?days=30', '#/board/b2?week=last'],
    'a view made for a week opens on last week',
  );
  assert.deepEqual(
    costMost(entries).map((e) => e.text),
    ['api-gateway', 'fix-tests', 'log-failures'],
    'the dearest first, whatever moved, and never a model',
  );
  assert.ok(entries.some((e) => e.action === 'theme'));
});
