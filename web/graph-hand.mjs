// The hand on the graph: scroll, pinch, drag, click and tap. Scrolling or pinching holds a move of web/graph-motion.mjs and brings one
// along it; let go early and it goes back, go on and it goes there by itself. One gesture is one level: wheelReader() decides that from
// the events alone, with no document, and is tested in test/graph-hand.test.mjs.
import { clamp, lerp } from './graph-math.mjs';
import { PACE } from './graph-motion.mjs';
import { upOf, within } from './graph-layout.mjs';

/** So many pixels of scrolling are one level. */
export const NEED = 260;
/** ms without an event after which a gesture is over; a slow device gets four times its usual gap, but never more than SLOWEST. */
const REST = 320;
const SLOWEST = 520;
/** So many pixels beside a dot still are the dot: what lights up under the pointer is what a click or a scroll opens. */
const NEAR = 12;
/** ms and pixels in which a second press belongs to the first one: a double click. */
const TWICE = 500;
/** Whether the press at { t, x, y } is the second one of a double click on something the first one (`was`, or null) already opened. */
export const isSecond = (was, now) =>
  Boolean(was) && now.t - was.t < TWICE && Math.hypot(now.x - was.x, now.y - was.y) < 10;
/** How far a pinch is along its level, from how many times wider it is than at its start: 1 is a level in, -1 one out. */
export const pinched = (ratio) => Math.log(Math.max(1e-3, ratio)) / Math.log(1.9);
/** Whether a point is in a field: softer than a rectangle, fuller than an ellipse, as graph-draw.mjs draws it. box: { x0, y0, x1, y1 }. */
export const inField = ({ x0, y0, x1, y1 }, x, y) =>
  Math.abs((2 * x - x0 - x1) / (x1 - x0)) ** 2.8 + Math.abs((2 * y - y0 - y1) / (y1 - y0)) ** 2.8 < 1;

/**
 * Reads wheel events as gestures. feed({ t, dy, mode, pinch }, held) answers null (it does not count) or { dir (1 in, -1 out), goal (0 to 1: how
 * far the hand is along the level), full (that is a level), cancel (turned all the way back) }. held: { dir, back, part } of the move in the
 * hand, or null. After took(dir, t) nothing counts until the wheel has rested, turned round, or is clearly pushed anew. All times are the
 * ones the events were made at, never the clock of a page that may be late.
 */
export function wheelReader(need = NEED) {
  const T = new Float64Array(32).fill(-1e9);
  const A = new Float64Array(32);
  let at = 0;
  let last = -1e9;
  let gesture = null;
  let done = null;
  let way = 0;
  /** How hard it is turned: pixels for each ms in the last 160 ms. One event says nothing: a busy page gets several at once. */
  const force = (t, a) => {
    T[at] = t;
    A[at] = a;
    at = (at + 1) % 32;
    let s = 0;
    for (let i = 0; i < 32; i += 1) if (t - T[i] < 160) s += A[i];
    return s / 160;
  };
  return {
    took(dir, t) {
      done = { dir, t, low: Infinity };
      way = 0;
    },
    feed({ t, dy, mode = 0, pinch = false }, held = null) {
      const d = -dy * (mode === 1 ? 33 : mode === 2 ? 400 : 1) * (pinch ? 7 : 1);
      const a = Math.abs(d);
      const dir = Math.sign(d);
      const gap = t - last;
      last = t;
      if (!a) return null;
      const rate = force(t, a);
      const fresh = !gesture || gap > clamp(gesture.gap * 4, REST, SLOWEST);
      if (fresh) gesture = { notch: !pinch && a >= 80, gap: 0 };
      else gesture.gap = gesture.gap ? lerp(gesture.gap, gap, 0.3) : gap;
      if (done) {
        const again =
          fresh ||
          (dir !== done.dir && t - done.t > 260) ||
          (!gesture.notch && rate > 2.4 && rate > done.low * 3 && t - done.t > 450);
        done.low = Math.min(done.low, rate);
        if (!again) return null;
        done = null;
      }
      if (held && held.dir !== dir) {
        if (held.back) return null;
        way -= a;
        if (way <= 0) {
          way = 0;
          return { dir: held.dir, goal: 0, full: false, cancel: true };
        }
        return { dir: held.dir, goal: clamp(way / need, 0, 1), full: false, cancel: false };
      }
      if (!held) way = 0;
      else if (held.back) way = clamp(held.part, 0, 1) * need;
      way += Math.min(a, 90);
      // A notch of a mouse wheel is a decision: it goes there at once.
      return { dir, goal: clamp(way / need, 0, 1), full: gesture.notch || way >= need, cancel: false };
    },
  };
}

/**
 * Binds the stage. s: the shared state (web/graph.mjs). on: { hold(to | null, dir), push(goal), letGo(), wake(), wish(body) (go there: the page
 * is asked), point(body | ring | null), fly() (the camera back to its place), quiet() (less motion is wanted) }.
 */
export function bindHand(stage, s, motion, on, signal) {
  const bind = (el, type, fn, o = {}) => el.addEventListener(type, fn, { ...o, signal });
  const wheel = wheelReader();
  const held = () => (s.move && (s.move.hand || s.move.back) ? s.move : null);
  let timer = 0; // the wheel says nothing when it stops
  const down = new Map(); // the pointers that are down
  let pinch = null;
  let press = null;
  const place = (e) => {
    const r = stage.getBoundingClientRect();
    return [(e.clientX - r.left) / s.z, (e.clientY - r.top) / s.z];
  };

  /** What the pointer is on: a ring, a name, a dot, or a twig round an open leaf. pad: how far beside a dot still counts. */
  function hit(x, y, pad = NEAR) {
    for (const f of s.rings) if (Math.hypot(x - f.x, y - f.y) < Math.max(20, f.r + 6)) return f;
    for (const q of s.shown)
      if (q.light > 0.3 && Math.abs(x - q.cx) < q.w / 2 + 3 && y > q.t - 2 && y < q.t + q.h + 2) return q.body;
    let best = null;
    let least = pad;
    for (const l of [s.sight, s.twigs])
      for (const b of l) {
        if (!b.on || b.light < 0.15 || b.node?.ghost || (s.view?.loose > 0.5 && b === s.view.parent)) continue;
        const d = Math.hypot(x - b.x, y - b.y) - b.r;
        if (d < least && (b.r > 1.1 || d < 3)) {
          least = d;
          best = b;
        }
      }
    return best;
  }
  const bodyOf = (h) => (h?.to ? h.to : h);
  /** The region or the kind whose field a point is in, or null. */
  const fieldAt = (x, y) => (s.move ? null : (s.fields.find((b) => inField(b.box, x, y)) ?? null));
  /** The pointer has to stay on a thing for a moment before it answers: passing over the graph changes nothing. */
  let aimed = null;
  let waits = 0;
  function aim(h) {
    if (h === aimed && waits) return;
    clearTimeout(waits);
    waits = 0;
    aimed = h;
    if (h === s.hot) return;
    waits = setTimeout(
      () => {
        waits = 0;
        if (!signal.aborted && !s.move && !s.drag && !down.size) on.point(h);
      },
      h ? 90 : 140,
    );
  }
  /** The kid of the open place nearest to a point, by the dots one sees: where scrolling in goes. */
  function kidAt(x, y) {
    let best = null;
    let least = Infinity;
    for (const k of s.at.leaf ? [] : s.at.kids) {
      // Never into one that is only a faint dot: that takes the pointer on it.
      if (k.seen !== s.frame || !k.on || k.light < 0.5 || k.node?.ghost) continue;
      let d = Math.hypot(x - k.x, y - k.y) - k.r;
      if (['group', 'team'].includes(k.kind) || k.depth === 1)
        for (const q of k.kids)
          if (q.seen === s.frame && q.on && q.light > 0.5) d = Math.min(d, Math.hypot(x - q.x, y - q.y) - q.r);
      if (d < least) {
        least = d;
        best = k;
      }
    }
    return best;
  }
  /** Lets go of the move in the hand: past `need` it goes there. */
  function release(need) {
    clearTimeout(timer);
    const m = s.move;
    if (!m?.hand) return;
    if (m.to && m.goal >= need) {
      wheel.took(m.dir, m.when ?? 0);
      on.wish(m.to);
    } else {
      motion.settle(0);
      on.wake();
    }
  }
  /** Where a pull leads: into what is under the pointer, or out. */
  function goalOf(dir, x, y) {
    if (dir <= 0) return upOf(s.at);
    // Straight to what the pointer is on, however deep it is.
    const b = s.move ? null : bodyOf(hit(x, y));
    return b && b !== s.at && within(b, s.at) ? b : kidAt(x, y);
  }

  bind(
    stage,
    'wheel',
    (e) => {
      e.preventDefault();
      if (!s.at || pinch) return;
      let m = held();
      const r = wheel.feed(
        { t: e.timeStamp, dy: e.deltaY, mode: e.deltaMode, pinch: e.ctrlKey },
        m && { dir: m.dir, back: m.back, part: m.c / PACE.reach },
      );
      if (!r) return;
      clearTimeout(timer);
      if (r.cancel) {
        motion.settle(0);
        on.wake();
        return;
      }
      if (s.calm) {
        const to = goalOf(r.dir, ...place(e));
        if (to && (r.full || r.goal > 0.2)) {
          wheel.took(r.dir, e.timeStamp);
          on.wish(to);
        }
        return;
      }
      if (!m) {
        const to = goalOf(r.dir, ...place(e));
        if (!to && s.move) return;
        m = on.hold(to, r.dir);
      }
      m.when = e.timeStamp;
      if (m.to && r.full) {
        wheel.took(r.dir, e.timeStamp);
        on.wish(m.to);
        return;
      }
      motion.push(m.to ? r.goal * PACE.reach : Math.sqrt(r.goal) * 0.8);
      timer = setTimeout(() => release(0.5 * PACE.reach), 240);
      on.wake();
    },
    { passive: false },
  );

  // ---------- fingers and the mouse ----------
  /** A drag takes the camera from the move that runs; the rest of the move goes on under it. */
  const loose = () => {
    clearTimeout(timer);
    const m = s.move;
    if (!m) return;
    if (m.hand) motion.settle(m.to && m.c > 0.5 ? 1 : 0);
    m.free = true;
  };

  /** The pinch is so many times wider than at its start: the graph follows it. */
  function spread(ratio) {
    const q = pinched(ratio);
    const dir = Math.sign(q);
    let m = held();
    if (s.calm) {
      pinch.q = q;
      return;
    }
    if (Math.abs(q) < 0.04 && !m) return;
    if (!m || m.back || (m.dir !== dir && Math.abs(q) > 0.04)) m = on.hold(goalOf(dir, pinch.x, pinch.y), dir);
    motion.push(clamp(Math.abs(q), 0, 1) * (m.to ? 1 : 0.6));
    on.wake();
  }
  function parted() {
    const { q = 0, x, y } = pinch;
    pinch = null;
    press = null;
    if (s.calm) {
      const to = Math.abs(q) > 0.3 ? goalOf(Math.sign(q), x, y) : null;
      if (to) on.wish(to);
    } else if (s.move?.hand) release(0.3);
    else if (!s.move || s.move.free) on.fly();
  }
  // On a Mac, Safari tells a pinch on the trackpad with events of its own (the others send a wheel with Ctrl), and enlarges the page if
  // nobody takes them. An iPhone sends them too, for fingers that are down: those are read as pointers.
  bind(stage, 'gesturestart', (e) => {
    e.preventDefault();
    if (down.size || !s.at) return;
    const [x, y] = place(e);
    pinch = { x, y };
    loose();
  });
  bind(window, 'gesturechange', (e) => {
    if (!pinch || down.size) return;
    e.preventDefault();
    spread(e.scale);
  });
  bind(window, 'gestureend', (e) => {
    if (!pinch || down.size) return;
    e.preventDefault();
    parted();
  });

  bind(stage, 'pointerdown', (e) => {
    if (e.button || !s.at) return;
    // A press on the graph takes the keyboard back from a field, so that Escape and the arrows are the graph's again.
    if (document.activeElement?.matches?.('input, textarea')) document.activeElement.blur();
    const [x, y] = place(e);
    down.set(e.pointerId, { x, y });
    if (down.size === 2) {
      const [a, b] = [...down.values()];
      s.drag = null;
      press = null;
      stage.classList.remove('drag');
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      loose();
      return;
    }
    press = { id: e.pointerId, x, y };
  });
  bind(window, 'pointermove', (e) => {
    const [x, y] = place(e);
    if (!down.has(e.pointerId)) {
      if (e.pointerType !== 'touch' && stage.contains(e.target)) {
        const h = s.move ? null : hit(x, y);
        aim(h);
        const f = h ? null : fieldAt(x, y);
        stage.classList.toggle('in', Boolean(f && f !== s.at));
      }
      return;
    }
    const p = down.get(e.pointerId);
    const [dx, dy] = [x - p.x, y - p.y];
    p.x = x;
    p.y = y;
    if (pinch && down.size === 2) {
      const [a, b] = [...down.values()];
      spread(Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(20, pinch.d));
      return;
    }
    if (press?.id !== e.pointerId) return;
    if (!s.drag && Math.hypot(x - press.x, y - press.y) > 6) {
      loose();
      on.point(null);
      s.drag = { vx: 0, vy: 0, t: e.timeStamp };
      stage.classList.add('drag');
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        /* the pointer is gone already */
      }
    }
    if (!s.drag) return;
    const dt = Math.max(1, e.timeStamp - s.drag.t);
    s.drag.t = e.timeStamp;
    s.drag.vx = lerp(s.drag.vx, dx / dt, 0.4);
    s.drag.vy = lerp(s.drag.vy, dy / dt, 0.4);
    s.cam.x -= dx / s.cam.k;
    s.cam.y -= dy / s.cam.k;
    on.wake();
  });
  let went = null; // the last press that opened something
  let closes = false; // this press only closes a menu
  let leaves = false; // or leaves a field
  bind(
    window,
    'pointerdown',
    () => {
      closes = Boolean(
        [...document.querySelectorAll(':popover-open, dialog[open], .fb-menu')].some((x) => x.getClientRects().length),
      );
      leaves = Boolean(document.activeElement?.matches('input, textarea, select'));
    },
    { capture: true },
  );
  const up = (e) => {
    if (!down.delete(e.pointerId)) return;
    if (pinch) {
      if (down.size <= 1) parted();
      return;
    }
    const p = press;
    press = null;
    if (s.drag) {
      const g = s.drag;
      s.drag = null;
      stage.classList.remove('drag');
      land(e.type === 'pointercancel' || e.timeStamp - g.t > 90 ? { vx: 0, vy: 0 } : g);
      return;
    }
    const [x, y] = place(e);
    if (!p || e.type === 'pointercancel' || Math.hypot(x - p.x, y - p.y) > 8) return;
    const b = bodyOf(hit(x, y, e.pointerType === 'touch' ? 22 : NEAR));
    if (closes) return;
    // The second press of a double click meets whatever the move brings under it: it is not meant.
    const now = { t: e.timeStamp, x, y };
    if (isSecond(went, now)) return;
    const from = document.activeElement;
    if (leaves) from.blur();
    // In a field it opens what the field is of; beside all of them it goes one level out.
    const field = b ? null : fieldAt(x, y);
    const to = b ?? (leaves || s.move ? null : field ? (field === s.at ? null : field) : s.at?.parent);
    if (!to) return;
    went = now;
    on.wish(to);
  };
  bind(window, 'pointerup', up);
  // The note can open right under the pointer: the second press of a double click is not for a row of it either.
  bind(
    window,
    'click',
    (e) => {
      const [x, y] = place(e);
      if (!stage.contains(e.target) && isSecond(went, { t: e.timeStamp, x, y })) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    { capture: true },
  );
  bind(window, 'pointercancel', up);
  bind(stage, 'pointerleave', (e) => {
    if (!down.size && e.pointerType !== 'touch') aim(null);
  });

  /** After a drag the graph stays where it was put, or rests on the neighbour that is now in the middle. */
  function land({ vx, vy }) {
    const { cam, at } = s;
    if (!vx && !vy) motion.still();
    if (at.leaf) {
      on.fly();
      return;
    }
    const eye = on.eye(at);
    const to = { x: cam.x - (vx * 120) / cam.k, y: cam.y - (vy * 120) / cam.k };
    const off = Math.hypot(eye.x - to.x, eye.y - to.y) * eye.k;
    const whole = at === s.layout.top;
    const reach = whole ? Math.min(s.W, s.H) / 2 : at.span * eye.k;
    if (!whole && off >= reach * 0.7) {
      const next = at.parent.kids
        .filter((k) => k !== at && !k.node?.ghost)
        .map((k) => ({ k, d: Math.hypot(k.ax - to.x, k.ay - to.y) - k.span }))
        .sort((p, q) => p.d - q.d)[0];
      if (next) {
        on.wish(next.k);
        return;
      }
    }
    const part = Math.min(1, (reach * 0.5) / Math.max(1, off));
    s.panned = true;
    on.fly({ ...eye, x: lerp(eye.x, to.x, part), y: lerp(eye.y, to.y, part) });
  }
  return { hit, settle: () => clearTimeout(timer) };
}
