// Own work and routines, the two amounts of every person (web/split.mjs): they add up to what the usage says, nobody is ranked, and one's own page
// is the only one that compares.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitOf, splitList, together, byName } from '../web/split.mjs';
import { worldData } from '../server/world.mjs';
import { team, day, TODAY } from './small-team.mjs';

const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.01, `${why ?? ''} ${a} is not ${b}`);

test('a person in two parts, which add up to what they cost', () => {
  assert.deepEqual(splitOf({ now: 1810, byItself: { now: 1296, before: 500, top: { name: 'nightly', now: 1214 } } }), {
    own: 514,
    runs: 1296,
    top: { name: 'nightly', now: 1214 },
  });
  assert.deepEqual(splitOf({ now: 20 }), { own: 20, runs: 0, top: null });
  assert.deepEqual(splitOf(undefined), { own: 0, runs: 0, top: null }, 'somebody who used nothing');
  // A routine that cost more than all of it (a price that came later) leaves no amount below nothing.
  assert.deepEqual(splitOf({ now: 5, byItself: { now: 7, top: null } }), { own: 0, runs: 5, top: null });
});

test('several people as one: the sums, and the largest of their routines', () => {
  const all = together([
    { own: 514, runs: 1296, top: { name: 'nightly', now: 1214 } },
    { own: 1208, runs: 114, top: { name: 'digest', now: 88 } },
    { own: 3, runs: 0, top: null },
  ]);
  assert.deepEqual(all, { own: 1725, runs: 1410, top: { name: 'nightly', now: 1214 } });
  assert.deepEqual(together([]), { own: 0, runs: 0, top: null });
});

test('by name, as one looks for oneself: not by what they cost', () => {
  const people = [
    { id: 'u3', name: 'sara', own: 900 },
    { id: 'u1', name: 'Adam', own: 1 },
    { id: 'u2', name: 'lina', own: 5000 },
    { id: 'u0', name: 'adam', own: 7 },
  ];
  assert.deepEqual(
    [...people].sort(byName).map((p) => p.id),
    ['u0', 'u1', 'u2', 'u3'],
  );
});

test('what the server says of the people adds up: the two amounts of all of them are the cost of the usage', () => {
  const t = team();
  t.work(100, { ago: 2 });
  t.work(40, { ago: 2, uid: 'u2' });
  for (const ago of [1, 2, 3]) {
    t.routine('nightly', 10, { ago });
    t.ran('nightly', 10, { ago });
  }
  const world = worldData(t.db, 'w1', 7, { today: TODAY, name: 'Acme' });
  const people = world.things.filter((x) => x.kind === 'person');
  const all = together(people.map(splitOf));
  near(all.own + all.runs, world.totals.cost.now, day(1));
  near(all.runs, 30, 'three nights of ten runs at a dollar');
  assert.equal(all.top.name, 'nightly');
});

test('the list: every row on one scale, no rank, no change and no red', () => {
  const rows = [
    { id: 'u1', name: 'adam', own: 1208, runs: 114, top: { name: 'crash-digest', now: 88 }, href: '#/person/u1' },
    { id: 'u2', name: 'sara', own: 514, runs: 1296, top: { name: 'nightly-review', now: 1214 }, href: '#/person/u2' },
    { id: 'u3', name: '<b>zoe</b>', own: 0, runs: 0, top: null, href: '#/person/u3' },
  ];
  const html = splitList(rows, { total: together(rows), label: 'People' });
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const words of [
    'Own work',
    '$1,722',
    'Routines',
    '$1,410',
    '$1,208',
    'crash-digest',
    '$1,296',
    'nightly-review',
  ])
    assert.ok(text.includes(words), `${words} in: ${text}`);
  assert.doesNotMatch(text, /[%↑↓−+]|\bwas\b|\bmost\b|#\d/, 'nothing compares and nothing ranks');
  assert.doesNotMatch(html, /<b>zoe<\/b>|style=/, 'a name is text, and no style the page forbids');
  // The bars: the longest is the whole width, and the others are what they are of it.
  const widths = [...html.matchAll(/<rect class="([^"]+)" x="([\d.]+)%" width="([\d.]+)%"/g)].map((m) => +m[3]);
  assert.deepEqual(
    widths,
    [1208, 114, 514, 1296].map((v) => +((v / 1810) * 100).toFixed(2)),
  );
});
