// Names hidden, on the screen: what cannot be answered any more is not offered. That nothing is answered is test/hidden.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { indexWorld, viewOf, stateOf } from '../web/world.mjs';
import { setLastDay } from '../web/period.mjs';
import { routeOf } from '../web/routes.mjs';
import { noteOf } from '../web/notes.mjs';
import { story } from '../web/story.mjs';
import { understand } from '../web/ask.mjs';
import { factsOf } from '../web/share.mjs';
import { createStore, touchedBy } from '../web/store.mjs';
import { findData, paletteEntries } from '../web/palette.mjs';
import { HIDDEN } from '../web/names.mjs';
import { mapOf } from './small-world.mjs';
import { worldOf, weeksOf } from './small-story.mjs';

before(() => setLastDay('2026-12-25'));
after(() => setLastDay(''));

const people = ['sara', 'adam', 'john'].map((name, i) => ({ id: `u${i + 1}`, name, teams: ['t1'] }));
/** What the server says to Sara: of the people only herself, and whether the sums are hers alone. */
const told = (alone = false) =>
  indexWorld(
    worldOf({ hidden: { alone }, things: worldOf().things.filter((t) => t.kind !== 'person' || t.uid === 'u1') }),
  );
const map = (alone) => mapOf({ world: told(alone), weeks: weeksOf(), campaigns: [], people, only: 'u1' });
const at = (href, w = told()) => {
  const r = routeOf(href);
  return viewOf(w, stateOf(r.args, r.query, 30));
};
const note = (m, id) => {
  const node = m.graph.byId.get(id);
  return noteOf(node, { node, g: m.graph, map: m, s: at(node.href, m.world).state, me: 'u1' });
};

test('there is no People to choose, and an old address of it opens the cost', () => {
  const choices = (v) => v.shows.map((x) => x.id);
  const shown = viewOf(indexWorld(worldOf()), stateOf([], new URLSearchParams(), 30));
  assert.ok(choices(shown).includes('people'));
  for (const href of ['#/home/usage', '#/home/usage?show=people', '#/home/project/checkout?show=people']) {
    assert.ok(!choices(at(href)).includes('people'), href);
    assert.equal(at(href).state.show, 'cost', href);
  }
  const his = at('#/home/person/u2');
  assert.ok(his.missing);
  assert.deepEqual(
    [his.title, his.path.at(-1).label],
    ['Person', 'Person'],
    'nor is the id of somebody else said again',
  );
});

test('the graph says how many are here, and has one dot: You', () => {
  const g = map().graph;
  const dots = g.nodes.filter((n) => ['person', 'team'].includes(n.kind));
  assert.deepEqual(
    dots.map((n) => [n.kind, n.label, n.now]),
    [['person', 'You', 1810]],
  );
  assert.equal(g.byId.get('team').people, 3);
  assert.ok(!g.links.some((l) => [l.from, l.to].some((x) => /u2|u3|t1/.test(x))));
});

test('the note of the team says it in one sentence; the whole says when it is only your own work', () => {
  const team = note(map(), 'team');
  assert.deepEqual([team.kind, team.text, team.parts, team.lists], ['3 people', HIDDEN, null, []]);
  assert.equal(note(map(), 'usage').kind, '');
  assert.equal(note(map(true), 'usage').kind, 'Only your own work');
});

test('neither the search nor the Ask line leads to somebody else', () => {
  const found = paletteEntries(findData(map()), 30).map((e) => JSON.stringify(e));
  assert.ok(found.some((e) => e.includes('u1')));
  assert.ok(!found.some((e) => /adam|john|u2|u3/.test(e)));
  const lens = (closed) =>
    ['people', 'who costs most', 'cost by person'].flatMap((t) =>
      understand(t, { about: 'your campaigns', at: '#/campaigns', places: [], shows: [], closed })
        .map((o) => o.href)
        .filter((x) => /show=people|person/.test(x)),
    );
  assert.ok(lens([]).length > 0);
  assert.deepEqual(lens(['show=people']), []);
});

test('one is not the whole because one is alone in the list', () => {
  const sum = (alone) =>
    story({ kind: 'person', name: 'sara', key: 'u1' }, { world: told(alone), weeks: weeksOf(), me: 'u1' }).line;
  assert.deepEqual(sum(false), ['+$798', 'was $1,012']);
  assert.notDeepEqual(sum(true), sum(false), 'with too few others at work the sums are of oneself');
});

test('a picture says how many are here, not how many worked, and is never "mine"', () => {
  const f = factsOf(map(), { me: 'u1' });
  assert.deepEqual([f.own, f.people, f.projects.map((p) => p.people)], [false, 3, [3, 3, 3]]);
  assert.ok(f.hidden.includes('adam') && f.hidden.includes('john'), 'the names it may not say are still known');
});

test('after the switch everything is read again', () => {
  assert.deepEqual(touchedBy('/api/app/names'), ['world', 'campaigns', 'people', 'boards']);
  let only = null;
  const store = createStore({ api: async () => ({}), only: () => only });
  return store.mapOf(30).then(async (m) => {
    assert.equal(m.only, null);
    only = 'u1';
    assert.equal((await store.mapOf(30)).only, 'u1');
  });
});
