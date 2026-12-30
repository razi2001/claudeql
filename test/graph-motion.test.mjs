// How one goes through the graph (web/graph-motion.mjs, web/graph-ways.mjs): the camera never jumps, a move can be stopped, turned and
// taken over anywhere, and the signal runs over lines that are really there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { route, profile, makeMotion, PACE } from '../web/graph-motion.mjs';
import { wayOver, waysOf, trail, where } from '../web/graph-ways.mjs';
import { layoutOf, eyeOf } from '../web/graph-layout.mjs';
import { mapOf } from './small-world.mjs';

const ROOM = { x: 248, y: 44, w: 816, h: 790 };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e * Math.max(1, Math.abs(a), Math.abs(b));
const apart = (a, b) =>
  Math.hypot(a.x - b.x, a.y - b.y) * Math.min(a.k, b.k) +
  Math.abs(Math.log(a.k / b.k)) * 420 +
  Math.hypot(a.cx - b.cx, a.cy - b.cy);

function stage(at = 'all') {
  const layout = layoutOf(mapOf().graph);
  const body = (id) => layout.byId.get(id);
  for (const b of [layout.top, ...layout.all]) Object.assign(b, { out: 1, dx: 0, dy: 0, violet: 0, light: 1, seen: 0 });
  const s = {
    layout,
    cam: { ...eyeOf(layout, body(at), ROOM) },
    W: 1440,
    H: 900,
    frame: 0,
    view: body(at),
    move: null,
    mark: { body: null, t: 0 },
  };
  const seen = [];
  const eye = (b) => eyeOf(layout, b, ROOM);
  const motion = makeMotion(s, {
    eye,
    radius: () => 375,
    room: () => ({ l: 248, r: 376, t: 44, b: 66 }),
    foresee: (m) => seen.push(m.to?.id),
  });
  /** Runs the move in steps of ms and hands over every camera. */
  const run = (ms = 8, until = () => false) => {
    const cams = [{ ...s.cam }];
    for (let i = 0; i < 2000 && s.move; i += 1) {
      const ended = motion.advance(ms);
      motion.clock(ms);
      cams.push({ ...s.cam });
      if (ended) {
        motion.cut();
        break;
      }
      if (until(s.move)) break;
    }
    return cams;
  };
  return { s, motion, body, eye, run, seen, layout };
}

test('the way of the camera begins and ends exactly where it should, and is even on the way', () => {
  const views = [
    { x: 0, y: 0, k: 1, cx: 800, cy: 400 },
    { x: 500, y: -300, k: 6, cx: 600, cy: 400 },
    { x: 500, y: -300, k: 0.4, cx: 600, cy: 420 },
    { x: 510, y: -302, k: 40, cx: 600, cy: 400 },
  ];
  for (const a of views)
    for (const b of views)
      if (a !== b) {
        const r = route(a, b, 900);
        const o = {};
        r.at(0, o);
        for (const k of Object.keys(a)) assert.ok(near(o[k], a[k]), `starts at ${k}`);
        r.at(1, o);
        assert.deepEqual({ ...o }, b);
        let was = { ...r.at(0, {}) };
        const steps = [];
        for (let i = 1; i <= 400; i += 1) {
          const now = { ...r.at(i / 400, {}) };
          steps.push(apart(was, now));
          was = now;
        }
        const mean = steps.reduce((x, y) => x + y, 0) / steps.length;
        assert.ok(Math.max(...steps) < mean * 4 + 0.5, 'no step is a jump');
      }
});

test('the time of a move: it only goes on, reaches the end, and comes to rest without a jolt', () => {
  for (const s0 of [0, 0.6, 2]) {
    const [a, b] = [0.2, PACE.slow];
    const v = (1 - (s0 * a) / 2) / (b - a / 2 + (1 - b) / 2);
    let was = 0;
    for (let i = 1; i <= 500; i += 1) {
      const o = profile({}, i / 500, s0, v, a, b);
      assert.ok(o.p >= was - 1e-9 && o.p <= 1 + 1e-9, `at ${i}`);
      assert.ok(o.p - was < 0.012, 'no jump');
      was = o.p;
    }
    assert.ok(near(was, 1));
    assert.ok(profile({}, 0.999, s0, v, a, b).v < 0.02);
  }
});

test('every move ends on the camera of the place, and no frame is a jump', () => {
  const ids = ['all', 'usage', 'usage/api', 'usage/api/skills', 'usage/a%2Fb', 'campaigns', 'campaigns/c2', 'team'];
  for (const a of ids)
    for (const b of ids)
      if (a !== b) {
        const { s, motion, body, eye, run, seen } = stage(a);
        motion.go(body(a), body(b), eye(body(b)));
        assert.deepEqual(seen, [b], 'the names of the destination are laid out once');
        const cams = run();
        for (const k of ['x', 'y', 'k', 'cx', 'cy'])
          assert.ok(near(s.cam[k], eye(body(b))[k], 1e-6), `${a} to ${b}: ${k}`);
        const ms = cams.length * 8;
        assert.ok(ms >= 200 && ms <= 1000, `${a} to ${b} takes ${ms} ms`);
        const total = cams.slice(1).reduce((q, c, i) => q + apart(cams[i], c), 0);
        for (let i = 1; i < cams.length; i += 1)
          assert.ok(apart(cams[i - 1], cams[i]) < total * 0.06 + 1, `${a} to ${b}: a jump at ${i * 8} ms`);
        assert.ok(
          s.layout.all.every((x) => x.out === 1),
          'all stand at their place again',
        );
      }
});

test('another place in the middle of a move: the camera goes on with the speed it had', () => {
  for (const c of [0.1, 0.3, 0.5, 0.8]) {
    const { s, motion, body, eye, run } = stage('all');
    motion.go(body('all'), body('usage/api'), eye(body('usage/api')));
    const one = run(4, (m) => m.c > c);
    const speed = apart(one.at(-2), one.at(-1));
    const before = { ...s.cam };
    motion.go(body('usage/api'), body('campaigns'), eye(body('campaigns')));
    assert.ok(apart(before, s.cam) < 1e-6, 'it begins where the camera is');
    motion.advance(4);
    assert.ok(apart(before, s.cam) < speed * 2 + 2, `no kick at ${c}`);
    run(4);
    for (const k of ['x', 'y', 'k']) assert.ok(near(s.cam[k], eye(body('campaigns'))[k]));
  }
});

test('in the hand: a move follows it both ways, let go early it is back where it began, let go late it arrives', () => {
  const { s, motion, body, eye, run } = stage('usage');
  const start = { ...s.cam };
  motion.hold(body('usage'), body('usage/api'), eye(body('usage/api')));
  motion.push(0.6);
  for (let i = 0; i < 60; i += 1) motion.advance(8);
  assert.ok(near(s.move.c, 0.6, 1e-3));
  motion.push(0.2);
  for (let i = 0; i < 60; i += 1) motion.advance(8);
  assert.ok(near(s.move.c, 0.2, 1e-3));
  motion.settle(0);
  run();
  for (const k of ['x', 'y', 'k']) assert.ok(near(s.cam[k], start[k], 1e-6), `back at ${k}`);
  motion.hold(body('usage'), body('usage/api'), eye(body('usage/api')));
  motion.push(0.7);
  for (let i = 0; i < 40; i += 1) motion.advance(8);
  motion.settle(1);
  run();
  for (const k of ['x', 'y', 'k']) assert.ok(near(s.cam[k], eye(body('usage/api'))[k], 1e-6), `there at ${k}`);
});

test('the way of the signal is one chain over real lines, from any place to any other', () => {
  const { layout } = stage();
  let joined = 0;
  for (const a of layout.all)
    for (const b of layout.all) {
      const l = wayOver(layout, a, b);
      if (a === b) {
        assert.equal(l.length, 0);
        continue;
      }
      if (!l.length) continue;
      joined += 1;
      assert.equal(l[0].a, a);
      assert.equal(l.at(-1).b, b);
      for (let i = 1; i < l.length; i += 1) assert.equal(l[i].a, l[i - 1].b, 'each step begins where the last ended');
      for (const e of l)
        assert.ok(e.of.line && (e.of === e.a || e.of === e.b || layout.cross.includes(e.of)), 'a line that is there');
    }
  assert.ok(joined > layout.all.length);
  assert.deepEqual(wayOver(layout, layout.top, layout.all[0]), []);
});

test('how far along a way: from its first dot to its last, never back', () => {
  const { layout } = stage();
  const w = trail(wayOver(layout, layout.byId.get('usage/api/skills').kids[0], layout.byId.get('usage/a%2Fb')));
  assert.deepEqual([where(w, 0).i, where(w, 0).u], [0, 0]);
  assert.equal(where(w, 1).i, w.steps.length - 1);
  assert.ok(near(where(w, 1).u, 1));
  let was = -1;
  for (let i = 0; i <= 100; i += 1) {
    const { i: n, u } = where(w, i / 100);
    assert.ok(n + u >= was - 1e-9);
    was = n + u;
  }
  for (const w2 of waysOf(layout, layout.top, layout.byId.get('usage'))) assert.equal(w2.steps.at(-1).b.id, 'usage');
});
