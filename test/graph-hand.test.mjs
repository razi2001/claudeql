// One gesture is one level (web/graph-hand.mjs wheelReader), whatever it is made with: a wheel with notches, a trackpad that runs on
// by itself, a page that gets its events late and in bunches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wheelReader, bindHand, NEED } from '../web/graph-hand.mjs';

/** Plays events [[t, dy, more]] as bindHand does: what is pulled is in the hand, `full` is a level, and rest lets go. Answers the levels. */
function play(events) {
  const r = wheelReader();
  const levels = [];
  let held = null;
  let last = -1e9;
  for (const [t, dy, o = {}] of events) {
    if (held && t - last > 240) {
      if (held.part >= 0.5) {
        levels.push(held.dir);
        r.took(held.dir, last);
      }
      held = null;
    }
    const a = r.feed({ t, dy, ...o }, held);
    if (!a) continue;
    last = t;
    if (a.cancel) {
      held = null;
      continue;
    }
    held = { dir: a.dir, back: false, part: a.goal };
    if (a.full) {
      levels.push(a.dir);
      r.took(a.dir, t);
      held = null;
    }
  }
  if (held && held.part >= 0.5) levels.push(held.dir);
  return levels;
}
/** A flick on a trackpad: it swells, then runs on for a second by itself. */
const flick = (t0, dir, top = 60, n = 70, step = 14) =>
  Array.from({ length: n }, (_, i) => [
    t0 + i * step,
    dir * (i < 5 ? (top * (i + 1)) / 5 : Math.max(1, top * 0.94 ** (i - 5))),
  ]);

test('a notch is a level, and each further notch after a rest is one more', () => {
  assert.deepEqual(play([[0, -120]]), [1]);
  assert.deepEqual(play([[0, 120]]), [-1]);
  assert.deepEqual(
    play([
      [0, -120],
      [700, -120],
      [1400, -120],
    ]),
    [1, 1, 1],
  );
  assert.deepEqual(
    play([
      [0, -120],
      [60, -120],
      [120, -120],
    ]),
    [1],
    'a quick roll is one gesture',
  );
});
test('a flick on a trackpad is one level, however hard and however long it runs on', () => {
  for (const top of [30, 60, 120, 300])
    for (const dir of [1, -1]) assert.deepEqual(play(flick(0, dir, top, 110)), [-dir], `${top} pixels`);
  assert.deepEqual(play([...flick(0, -1), ...flick(1700, -1)]), [1, 1], 'two flicks are two');
});
test('events that come late and all at once count by when they were made', () => {
  const l = flick(0, -1, 60, 80);
  assert.deepEqual(play(l.map(([t, d], i) => [t + (i % 7 ? 0 : 0.01), d])), [1]);
  assert.deepEqual(play(l.filter((_, i) => i % 2)), [1]);
});
test('a small push is no level; the other way turns it back', () => {
  assert.deepEqual(
    play([
      [0, -10],
      [16, -12],
      [32, -10],
    ]),
    [],
  );
  const r = wheelReader();
  const a = r.feed({ t: 0, dy: -60 });
  assert.deepEqual([a.dir, a.full, a.cancel], [1, false, false]);
  assert.ok(a.goal > 0 && a.goal < 1);
  const b = r.feed({ t: 16, dy: 30 }, { dir: 1, back: false, part: a.goal });
  assert.ok(b.goal < a.goal && b.dir === 1);
  assert.equal(r.feed({ t: 32, dy: 40 }, { dir: 1, back: false, part: b.goal }).cancel, true);
});
test('slow scrolling reaches a level after NEED pixels; lines and pinches are counted as pixels', () => {
  const need = (dy, o) => {
    const r = wheelReader();
    let held = null;
    for (let i = 1; i < 200; i += 1) {
      const a = r.feed({ t: i * 16, dy, ...o }, held);
      if (a.full) return i;
      held = { dir: a.dir, back: false, part: a.goal };
    }
    return Infinity;
  };
  assert.equal(need(-20), NEED / 20);
  assert.ok(need(-1, { mode: 1 }) < 10);
  assert.ok(need(-5, { pinch: true }) < 10);
});
test('after a level the other way counts again soon', () => {
  assert.deepEqual(play([...flick(0, -1, 60, 20), ...flick(600, 1, 60, 20)]), [1, -1]);
});

/** A stage with one dot in the open place and nothing else: what the hand does with it is written down. */
function table(t) {
  const was = { window: globalThis.window, document: globalThis.document };
  t.after(() => Object.assign(globalThis, was));
  globalThis.window = new EventTarget();
  globalThis.document = { activeElement: null, querySelectorAll: () => [] };
  const stage = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    classList: { add() {}, remove() {}, toggle() {} },
    contains: () => true,
  });
  const s = {
    z: 1,
    calm: false,
    move: null,
    drag: null,
    hot: null,
    frame: 1,
    rings: [],
    shown: [],
    sight: [],
    twigs: [],
    fields: [],
    cam: { x: 0, y: 0, k: 1 },
  };
  const out = { id: 'all', parent: null, kids: [], x: 0, y: 0, r: 5 };
  s.at = { id: 'usage', parent: out, kids: [], x: 100, y: 100, r: 5 };
  const dot = {
    id: 'usage/checkout',
    parent: s.at,
    kids: [],
    x: 200,
    y: 100,
    r: 20,
    on: true,
    light: 1,
    seen: 1,
    kind: 'project',
    depth: 2,
  };
  s.at.kids = [dot];
  s.sight = [dot];
  const did = [];
  const motion = {
    push: (p) => {
      did.push(['push', Math.round(p * 100) / 100]);
    },
    settle: (to) => {
      did.push(['settle', to]);
      s.move = null;
    },
  };
  const on = {
    hold: (to, dir) => {
      did.push(['hold', to?.id ?? null, dir]);
      s.move = {
        hand: true,
        to,
        dir,
        get goal() {
          return did.findLast(([k]) => k === 'push')?.[1] ?? 0;
        },
      };
      return s.move;
    },
    wish: (b) => {
      did.push(['wish', b.id]);
      s.move = null;
    },
    wake() {},
    fly: () => did.push(['fly']),
    point() {},
  };
  const stop = new AbortController();
  t.after(() => stop.abort());
  bindHand(stage, s, motion, on, stop.signal);
  /** An event on the stage goes on to the window, as in a page. Answers whether the hand took it from the browser. */
  const send = (type, o = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), o);
    stage.dispatchEvent(e);
    if (type !== 'pointerdown')
      window.dispatchEvent(
        Object.assign(new Event(type, { cancelable: true }), o, { preventDefault: () => e.preventDefault() }),
      );
    return e.defaultPrevented;
  };
  return { s, did, send };
}
test('a pinch on the trackpad of a Mac is one level, and Safari does not enlarge the page', (t) => {
  const { did, send } = table(t);
  const pinch = (...scales) => {
    did.length = 0;
    const took = [
      send('gesturestart', { scale: 1, clientX: 200, clientY: 100 }),
      ...scales.map((scale) => send('gesturechange', { scale })),
      send('gestureend', { scale: scales.at(-1) }),
    ];
    assert.ok(took.every(Boolean), 'the browser gets nothing of it');
    return did;
  };
  assert.deepEqual(
    pinch(1.2, 1.9),
    [
      ['hold', 'usage/checkout', 1],
      ['push', 0.28],
      ['push', 1],
      ['wish', 'usage/checkout'],
    ],
    'apart goes into what is under the pointer',
  );
  assert.deepEqual(pinch(0.5).at(-1), ['wish', 'all'], 'together goes out');
  assert.deepEqual(pinch(1.1).at(-1), ['settle', 0], 'a little of it goes back');
  assert.deepEqual(pinch(1.01), [['fly']], 'a tremble is nothing');
});
test('two fingers do the same; the events an iPhone sends beside them do not count twice', (t) => {
  const { did, send } = table(t);
  const finger = (type, pointerId, clientX) =>
    send(type, { pointerId, clientX, clientY: 100, button: 0, pointerType: 'touch' });
  finger('pointerdown', 1, 150);
  finger('pointerdown', 2, 250);
  assert.equal(send('gesturestart', { scale: 1, clientX: 200, clientY: 100 }), true);
  finger('pointermove', 2, 340);
  send('gesturechange', { scale: 1.9 });
  assert.deepEqual(did, [
    ['hold', 'usage/checkout', 1],
    ['push', 1],
  ]);
  finger('pointerup', 1, 150);
  assert.deepEqual(did.at(-1), ['wish', 'usage/checkout']);
  const n = did.length;
  send('gestureend', { scale: 1.9 });
  finger('pointerup', 2, 340);
  assert.equal(did.length, n, 'one gesture is one level');
});
