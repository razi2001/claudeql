// Campaigns are a place: the search palette finds the place, the action and every campaign by a few letters.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('a search lists only what contains it, pages first, then the things that cost most, and finds what one can do', async () => {
  const { rankEntries, paletteEntries } = await import('../web/palette.mjs');
  const skill = (name, now) => ({ kind: 'skill', name, now, before: 0, unit: 'usd' });
  const entries = paletteEntries(
    {
      things: [
        skill('t:ship-doc', 11),
        skill('t:ship-change', 2997),
        skill('t:investigate-slow-tests', 50),
        { kind: 'model', name: 'claude-opus-5-5', now: 9, before: 0, unit: 'usd' },
        { kind: 'project', name: 'api-gateway', now: 5, before: 0, unit: 'usd' },
      ],
      views: [],
      people: [],
      campaigns: [{ id: 'c1', name: 'Every task', active: true }],
    },
    30,
  );
  const find = (q) => rankEntries(entries, q).map((e) => e.text);
  assert.deepEqual(find('ship'), ['ship-change', 'ship-doc']);
  assert.deepEqual(find('api'), ['api-gateway'], 'not every campaign, whose word holds a, p and i');
  assert.equal(find('invite')[0], 'Add people');
  assert.ok(!find('invite').includes('investigate-slow-tests'));
  assert.equal(find('export')[0], 'Export your usage');
  assert.equal(find('opus')[0], 'opus-5-5', 'the name the pages say');
  assert.equal(find('sess')[0], 'Sessions');
  assert.ok(find('shpchg').includes('ship-change'), 'letters in order still find it when nothing contains them');
});

test('"compa" and "campa" find the Campaigns place, New campaign and every campaign, with where each stands', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const { rankEntries, paletteEntries } = await import('../web/palette.mjs');
  const entries = paletteEntries(
    {
      things: [],
      views: [],
      people: [],
      campaigns: [
        { id: 'c1', name: 'team:ship-change skill', active: true },
        { id: 'c2', name: 'Test Adam', active: false, status: { state: 'paused' } },
        { id: 'c3', name: 'Every task', active: false, status: { state: 'draft' } },
        { id: 'c4', name: 'Token names', active: false, status: { state: 'reached' }, says: { done: true } },
      ],
    },
    30,
  );
  for (const q of ['compa', 'campa', 'campaign']) {
    const found = rankEntries(entries, q).map((e) => e.text);
    for (const t of ['Campaigns', 'New campaign', 'ship-change', 'Test Adam', 'Every task'])
      assert.ok(found.includes(t), `${q} finds ${t}`);
  }
  assert.equal(rankEntries(entries, 'campa')[0].text, 'Campaigns', 'the place comes first');
  assert.equal(entries.find((e) => e.text === 'Campaigns').href, '#/home/campaigns?days=30');
  assert.deepEqual(
    entries.filter((e) => e.group === 'Campaigns').map((e) => e.sub),
    ['live', 'off', 'draft', 'done'],
  );
  assert.deepEqual(
    entries
      .filter((e) => e.group === 'Places')
      .slice(0, 5)
      .map((e) => e.text),
    ['Usage', 'Campaigns', 'Team', 'Views', 'Settings'],
    'the places in the tree order',
  );
  assert.ok(!entries.some((e) => e.text === 'Collect data'), 'the old name is a key, not an entry');
});
