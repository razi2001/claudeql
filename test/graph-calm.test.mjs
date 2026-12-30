// The graph is calm: the big things first, the rest once one is there, and brothers ranked by the lens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutOf, within } from '../web/graph-layout.mjs';
import { lightAt } from '../web/graph-motion.mjs';
import { indexWorld } from '../web/world.mjs';
import { crowd as graphOf, thing } from './small-world.mjs';

const projects = Array.from({ length: 30 }, (_, i) => `project ${i}`);
const things = [
  ...projects.map((p, i) => thing('project', p, { [i]: [3000 / (i + 1), 1] })),
  ...Array.from({ length: 20 }, (_, i) => thing('skill', `skill ${i}`, { 0: [100 / (i + 1), 1] })),
];
const zero = { now: 0, before: 0 };
const world = indexWorld({
  name: 'Acme',
  days: 30,
  projects,
  placed: {},
  totals: { cost: { now: 1, before: 0 }, errors: zero, answers: zero, sessions: zero },
  people: [],
  days_list: [],
  things,
});
const l = layoutOf(graphOf({ world, days: 30 }));
const at = (id) => l.byId.get(id);
const seen = (place, least = 0.01) => l.all.filter((b) => lightAt(b, place, l.top) >= least);

test('the whole shows the regions and the six largest projects, and nothing of what is in them', () => {
  const usage = seen(l.top).filter((b) => b.depth === 2 && b.parent.id === 'usage');
  assert.deepEqual(usage.map((b) => b.node.name).sort(), projects.slice(0, 6).sort());
  assert.equal(
    seen(l.top).some((b) => b.depth > 2),
    false,
  );
});
test('a region shows twelve in full; the small ones stay as faint dots; the inside of a project is not drawn', () => {
  const usage = at('usage');
  assert.equal(usage.kids.filter((b) => lightAt(b, usage, l.top) === 1).length, 12);
  assert.ok(usage.kids.every((b) => lightAt(b, usage, l.top) > 0));
  assert.equal(
    seen(usage).some((b) => b.depth > 2),
    false,
  );
});
test('a project shows its groups with the five largest of each, a group all it has', () => {
  const group = l.all.find((b) => b.kind === 'group' && b.node.of === 'skill' && b.kids.length > 12);
  assert.equal(lightAt(group, group.parent, l.top), 1);
  assert.equal(group.kids.filter((b) => lightAt(b, group.parent, l.top) > 0).length, 5);
  assert.ok(group.kids.every((b) => lightAt(b, group, l.top) > 0));
});
test('what one is in is always in full light', () => {
  for (const b of l.all) for (let p = b; p; p = p.parent) if (p !== l.top) assert.equal(lightAt(p, b, l.top), 1);
  assert.ok(within(at('usage'), l.top));
});
