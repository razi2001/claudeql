// What a row of the note or of the tree points at in the graph (web/graph-draw.mjs, web/graph-names.mjs): one sees its dot, the way to it and its whole
// name, on nobody else's; and when the pointer goes, everybody stands where they stood.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutOf, eyeOf, within } from '../web/graph-layout.mjs';
import { makeMotion } from '../web/graph-motion.mjs';
import { makePainter } from '../web/graph-draw.mjs';
import { makeNames } from '../web/graph-names.mjs';
import { mapOf } from './small-world.mjs';

/** The engine of web/graph.mjs without a window: draw() paints on nothing. far: what the camera keeps in sight too. */
function engine(at, room, far = null) {
  const measure = (t, size) => t.length * size * 0.54;
  const layout = layoutOf(mapOf().graph, { measure });
  for (const b of [layout.top, ...layout.all])
    Object.assign(b, { out: 1, dx: 0, dy: 0, named: 0, violet: 0, small: 1, nearBy: 1, size: b.radii?.cost ?? 0 });
  layout.far = far && layout.all.filter((b) => far(b));
  const [W, H] = [room.x + room.w + 340, room.h + 100];
  const margins = () => ({ l: room.x, r: W - room.x - room.w, t: room.y, b: H - room.y - room.h });
  const radius = () => Math.min(room.w, room.h) / 2 - 20;
  const eye = (b) => eyeOf(layout, b, room);
  const view = layout.byId.get(at);
  const s = {
    layout,
    view,
    at: view,
    cam: { ...eye(view) },
    W,
    H,
    k0: eye(layout.top).k,
    frame: 0,
    move: null,
    drag: null,
    hot: null,
    narrow: false,
    calm: false,
    moving: false,
    dpr: 1,
    lens: 'cost',
    key: 'cost',
    C: {},
    font: 'x',
    width: measure,
    mark: { body: null, t: 0 },
    sight: [],
    fields: [],
    rings: [],
    twigs: [],
    shown: [],
    gone: [],
    names: null,
  };
  const paper = () =>
    new Proxy(
      {},
      {
        get: (o, k) => o[k] ?? (() => {}),
        set: (o, k, v) => {
          o[k] = v;
          return true;
        },
      },
    );
  const pen = paper();
  globalThis.document = { createElement: () => ({ getContext: paper }) }; // the halo of a word is a picture of its own
  const says = (b) => `$${Math.round(b.node.now ?? 0)}`;
  const motion = makeMotion(s, { eye, radius, room: margins, foresee: () => {} });
  const paint = makePainter(s, pen, motion, {
    room: margins,
    radius,
    says,
    rolled: (b, words) => words,
    left: () => 1,
  });
  s.names = makeNames(s, { survey: paint.survey, fields: paint.fieldBoxes, room: margins, says });
  /** The names at rest, with the pointer on a body or on none. */
  const rest = (hot = null) => {
    s.hot = hot;
    for (let i = 0; i < 60; i += 1) paint.draw(16);
    return s.shown.map((q) => ({
      body: q.body,
      name: q.name,
      says: q.says,
      side: q.i,
      l: q.l,
      r: q.r,
      t: q.t - 2,
      b: q.b,
      light: q.light,
      top: Boolean(q.top),
    }));
  };
  return { layout, view, rest, s };
}
const ROOMS = [
  { x: 248, y: 44, w: 746, h: 790 },
  { x: 248, y: 44, w: 510, h: 580 },
  { x: 0, y: 48, w: 820, h: 540 },
  { x: 0, y: 48, w: 390, h: 400 },
  { x: 0, y: 48, w: 300, h: 250 },
];
const deep = (b) => b.leaf && b.depth === 4 && b.id.startsWith('usage/');
const inRoom = (b, room) =>
  b.x - b.r >= room.x && b.x + b.r <= room.x + room.w && b.y - b.r >= room.y && b.y + b.r <= room.y + room.h;

/** How far the plate of a name is from the middle of a dot: its corners are round. */
const plateFrom = (b, q) =>
  Math.hypot(Math.max(q.l + 5 - b.x, 0, b.x - q.r + 5), Math.max(q.t + 5 - b.y, 0, b.y - q.b + 5)) - 6;

test('from the usage one points at a thing in a project: its dot, the way to it and its whole name, on no other name', () => {
  let moved = 0;
  let ringed = 0;
  for (const room of ROOMS) {
    const { layout, rest } = engine('usage', room, deep);
    const before = rest();
    assert.ok(before.length > 2 && !before.some((q) => deep(q.body)), 'nobody speaks of what is in the projects');
    for (const b of layout.all.filter(deep)) {
      const [me, ...others] = rest(b);
      assert.ok(inRoom(b, room), `${b.id} is whole and in the room`);
      assert.deepEqual(
        [b.light, b.parent.light, b.parent.leads],
        [1, 1, true],
        `${b.id} and the way to it are in full light`,
      );
      assert.deepEqual([me.body, me.name, me.top], [b, b.node.label, true], 'its whole name');
      assert.ok(me.light > 0.98, `${b.id} is said in full light`);
      if (b.r >= 10) {
        ringed += 1;
        assert.ok(plateFrom(b, me) >= b.r + 4, `the name covers the ring of ${b.id}`);
      }
      for (const o of others)
        assert.ok(o.l >= me.r || o.r <= me.l || o.t >= me.b || o.b <= me.t, `${o.name} lies under ${me.name}`);
      moved += others.filter((o) => before.some((q) => q.body === o.body && q.side !== o.side)).length;
      const after = rest();
      assert.deepEqual(
        after.map((q) => [q.name, q.side, q.l, q.t]),
        before.map((q) => [q.name, q.side, q.l, q.t]),
        'the pointer is gone: all is as it was',
      );
      assert.ok(!b.parent.leads && b.light < 0.02 && b.parent.light < 0.02);
    }
  }
  assert.ok(moved > 0, 'a name in the way went to another side of its dot');
  assert.ok(ringed > 0, 'some are large enough for a ring');
});

test('for what is in sight anyway only the dot under the pointer answers', () => {
  const { layout, rest } = engine('usage', ROOMS[0]);
  const project = layout.byId.get('usage').kids[0];
  rest(project);
  assert.ok(
    layout.all.every((b) => !b.leads),
    'nothing in a project comes up',
  );
  const inside = engine(project.id, ROOMS[0]);
  for (const b of inside.layout.all.filter((x) => deep(x) && within(x, inside.view))) {
    inside.rest(b);
    assert.ok(
      inside.layout.all.every((x) => !x.leads),
      'in a project the groups are there already',
    );
  }
});

test('one points at a group of answers and at one answer: it says so, and everything else stays drawn', () => {
  const { layout, rest, s } = engine('campaigns', ROOMS[0]);
  const b = layout.all.find((x) => x.kind === 'campaign');
  Object.assign(s, { view: b, at: b, cam: { ...eyeOf(layout, b, ROOMS[0]) } });
  const twigs = [{ id: 'task/1', kind: 'campaign', href: '#', size: 0.4, told: false, name: 'Yes, it was.', says: '' }];
  b.twigs = {
    groups: [{ id: 'said/yes', label: 'Yes', says: '1 task', kind: 'campaign', href: '#', twigs }],
    key: '',
    grow: 1,
  };
  const names = rest().map((q) => q.name);
  assert.ok(names.includes('Yes'), names.join());
  for (const f of [...s.twigs]) {
    const shown = rest(f); // it threw here, and the picture stopped half way
    assert.ok(
      shown.some((q) => q.body === f && q.top),
      f.id,
    );
    assert.ok(
      shown.some((q) => q.body === b),
      'the campaign keeps its name',
    );
  }
});

test('in a group the dots are as large as what they cost beside each other, and none is on another', () => {
  for (const room of ROOMS.slice(0, 4)) {
    const { layout, rest } = engine('usage', room);
    for (const g of layout.all.filter((b) => b.kind === 'group' && b.kids.filter((k) => !k.idle).length > 2)) {
      const e = engine(g.id, room);
      e.rest();
      const kids = e.layout.byId.get(g.id).kids.filter((k) => !k.idle && k.on && k.node.now > 0);
      const [first, ...others] = [...kids].sort((a, b) => b.size - a.size);
      assert.ok(first.r > 12, `${first.id} is ${first.r}`);
      for (const b of others)
        if (b.r > 6.5)
          assert.ok(Math.abs(b.r / first.r - b.size / first.size) < 0.02, `${b.id} is in proportion to ${first.id}`);
      for (const [i, a] of kids.entries())
        for (const b of kids.slice(i + 1))
          assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.r + b.r, `${a.id} is on ${b.id}`);
    }
    rest();
  }
});
