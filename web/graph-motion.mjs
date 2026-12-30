// How one goes from place to place in the graph. There is one move at a time, and its progress c goes from 0 to 1, driven by time or by
// the hand. The camera, the folding of what one leaves, the opening of what one comes to, the signal on the lines and the light of
// every dot are all read from c: so it runs the same both ways, and can stop, turn or change its aim anywhere.
// No document and no clock: tested in test/graph-motion.test.mjs.
import { clamp, lerp, smooth, hash, pointOn } from './graph-math.mjs';
import { within, common } from './graph-layout.mjs';
import { wayOver, waysOf, trail, where } from './graph-ways.mjs';

/** Every number of the movement. in: to something one is in the middle of; out: to what one is in; over: to anything else; cam: the camera alone. */
export const PACE = {
  rise: { near: 1.35, far: 1.6 }, // how readily the camera goes up on the way (van Wijk found 1.42 the most pleasant)
  time: { in: [390, 105, 500, 720], out: [320, 75, 440, 620], over: [380, 100, 500, 900], cam: [240, 90, 260, 520] }, // ms: base, for each unit of way, least, most
  start: { in: 0.2, out: 0.15, over: 0.2, cam: 0.2 },
  slow: 0.3, // the full speed is reached at `start`; from `slow` on it only gets less
  left: 320, // ms in which the speed of an interrupted move fades
  reach: 0.8, // how far the hand itself brings one; the rest is the runway for its speed
  hand: 1 / 26, // how tightly c follows the hand (1/ms)
  signal: { in: [0.02, 0.86], out: [0.14, 0.92], over: [0.04, 0.9] }, // the part of the move in which the signal is on its way
  fold: { from: 0.24, long: 0.4, least: 0.75, tuck: 0.24, light: 0.34 }, // the farthest tips first; least: how far it folds when the camera hardly goes up, light: the same on the way out
  open: { from: 0.26, far: 0.3, long: 0.4, least: 0.45 }, // the nearest first
  wave: { from: 0.06, far: 0.44, long: 0.3 }, // the light comes back as a wave from where one was
  family: 0.8, // how much of its light the family of a far thing gets on the way
  mark: 1000, // ms that the place one left keeps its mark
};
const ZOOM = 420; // what growing e times as large weighs in pixels, when speeds are compared

/**
 * The even way for the eye between two views of a map (van Wijk and Nuij, 2003): at(c, o) writes the view at c into o. length: how much
 * way it is; top: where on it the camera is highest, and low its scale there (its logarithm, as l0 and l1 at the ends).
 */
export function route(a, b, size, rho = PACE.rise.near) {
  const from = { ...a };
  const to = { ...b };
  const rho2 = rho * rho;
  const w0 = size / a.k;
  const w1 = size / b.k;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const u = Math.hypot(dx, dy);
  const l0 = Math.log(a.k);
  const l1 = Math.log(b.k);
  const straight = u < 1e-5 * Math.min(w0, w1);
  let length = Math.abs(l1 - l0) / rho;
  let r0 = 0;
  let ch = 1;
  let sh = 0;
  if (!straight) {
    const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * u * u) / (2 * w0 * rho2 * u);
    const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * u * u) / (2 * w1 * rho2 * u);
    r0 = -Math.asinh(b0);
    length = (-Math.asinh(b1) - r0) / rho;
    ch = Math.cosh(r0);
    sh = Math.sinh(r0);
  }
  const at = (c, o) => {
    o.cx = lerp(from.cx, to.cx, c);
    o.cy = lerp(from.cy, to.cy, c);
    if (c >= 1) {
      o.x = to.x;
      o.y = to.y;
      o.k = to.k;
      return o;
    }
    if (straight || c <= 0) {
      o.x = lerp(from.x, to.x, c);
      o.y = lerp(from.y, to.y, c);
      o.k = Math.exp(lerp(l0, l1, c));
      return o;
    }
    const s = c * length;
    const f = ((w0 / rho2) * (ch * Math.tanh(rho * s + r0) - sh)) / u;
    o.x = from.x + dx * f;
    o.y = from.y + dy * f;
    o.k = (size * Math.cosh(rho * s + r0)) / (w0 * ch);
    return o;
  };
  let low = Math.min(l0, l1);
  let top = l0 <= l1 ? 0 : 1;
  if (!straight) {
    const c = -r0 / (rho * length);
    if (c > 0 && c < 1) {
      top = c;
      low = Math.log(size / (w0 * ch));
    }
  }
  return { length, at, top, low, l0, l1 };
}

/**
 * The way done after the part x of the time, from speed s0 to the even speed v, and softly to rest: { p, v }, all in parts of one. a:
 * when the speed is reached, b: when it begins to fall. At the end speed and slowing are both nothing, so one does not feel it stop.
 */
export function profile(o, x, s0, v, a, b) {
  if (x >= 1) {
    o.p = 1;
    o.v = 0;
    return o;
  }
  if (x < a) {
    const y = x / a;
    o.p = s0 * x + (v - s0) * a * (y * y * y - (y * y * y * y) / 2);
    o.v = s0 + (v - s0) * y * y * (3 - 2 * y);
    return o;
  }
  const p1 = (a * (s0 + v)) / 2;
  if (x < b) {
    o.p = p1 + v * (x - a);
    o.v = v;
    return o;
  }
  const y = (x - b) / (1 - b);
  o.p = p1 + v * (b - a) + v * (1 - b) * (y - y * y * y + (y * y * y * y) / 2);
  o.v = v * (1 - y) * (1 - y) * (1 + 2 * y);
  return o;
}

/** So many of a place stand in full light: in a place, and of what is in the groups of a project. In the whole each region has its own number (graph-layout.mjs). */
const FIRST = { here: 12, group: 5 };
/**
 * How much of its light a body has when one is at `at`: the big things first, and what is in them only once one is there. b.nth is its rank
 * among its brothers (rankAll in graph-layout). What is small stays a faint dot in its own place, and is not there at all from further out.
 */
export function lightAt(b, at, top) {
  if (within(at, b)) return 1;
  const nth = b.nth ?? 0;
  if (at === top) return b.depth === 1 ? (b.node.away ? 0 : 1) : b.depth === 2 && nth < b.parent.first ? 1 : 0;
  if (within(b, at)) {
    if (b.shown) return 1;
    const deep = b.depth - at.depth;
    if (deep === 1) return ['group', 'context'].includes(b.kind) || nth < FIRST.here ? 1 : 0.35;
    if (deep === 2 && b.parent.kind === 'team') return nth < FIRST.here ? 1 : 0.35;
    return deep === 2 && b.parent.kind === 'group' && (nth < FIRST.group || b.parent.node.ghost) ? 1 : 0;
  }
  // Beside it: only its largest brothers, as a hint of where one is.
  return b.parent === at.parent && nth < FIRST.group ? 0.2 : 0;
}

/**
 * The moves of one graph. s is the state the parts of the engine share (web/graph.mjs): cam, layout, view, W, H, frame, move.
 * on: { eye(body) → the camera that shows it, radius(body) → half its room, room(body) → { l, r, t, b } the margins of the window there,
 *   foresee(move) → the names at its end are laid out }.
 */
export function makeMotion(s, on) {
  const speed = { x: 0, y: 0, l: 0, cx: 0, cy: 0 };
  const last = { x: 0, y: 0, k: 1, cx: 0, cy: 0 };
  const drive = { p: 0, v: 0 };
  const e0 = { x: 0, y: 0, k: 1, cx: 0, cy: 0 };
  const e1 = { ...e0 };

  /** Lets c run in time to c1, in t ms, from the speed that it has. */
  function inTime(m, c1, t) {
    const way = c1 - m.c;
    m.hand = false;
    if (Math.abs(way) < 1e-6) {
      m.run = { t: 0, long: 1, c0: m.c, way: 0, s0: 0, v: 1 };
      return;
    }
    const v = m.v * Math.sign(way);
    const long = v > 0 ? Math.max(120, Math.min(t, (1.6 * Math.abs(way)) / v)) : t;
    const a = PACE.start[m.kind];
    const s0 = clamp((m.v * long) / way, -2, 5);
    m.run = { t: 0, long, c0: m.c, way, s0, v: (1 - (s0 * a) / 2) / (PACE.slow - a / 2 + (1 - PACE.slow) / 2) };
  }

  /** A new way begins where the camera is, with the speed that it has: what of it points along the way goes on, the rest fades. */
  function begin(from, to, eye, hand) {
    const meet = common(from, to ?? from);
    const kind = !to || from === to ? 'cam' : to === meet ? 'out' : from === meet ? 'in' : 'over';
    const path = route(s.cam, eye, Math.hypot(s.W, s.H) * 0.6, kind === 'over' ? PACE.rise.far : PACE.rise.near);
    const [base, each, least, most] = PACE.time[kind];
    const m = {
      from,
      to,
      kind,
      path,
      eye,
      c: 0,
      v: 0,
      hand: false,
      goal: 0,
      back: false,
      free: false,
      age: 0,
      l: path.l0,
      rest: null,
      time: clamp(base + path.length * each, least, most),
      run: null,
      ways: [],
    };
    if (Math.hypot(speed.x, speed.y, speed.l * ZOOM, speed.cx, speed.cy) > 0.01) {
      const d = 1e-3;
      path.at(0, e0);
      path.at(d, e1);
      const g = {
        x: ((e1.x - e0.x) * s.cam.k) / d,
        y: ((e1.y - e0.y) * s.cam.k) / d,
        l: Math.log(e1.k / e0.k) / d,
        cx: (e1.cx - e0.cx) / d,
        cy: (e1.cy - e0.cy) / d,
      };
      const own = g.x * g.x + g.y * g.y + g.l * g.l * ZOOM * ZOOM + g.cx * g.cx + g.cy * g.cy;
      m.v =
        own > 1
          ? clamp(
              (speed.x * g.x + speed.y * g.y + speed.l * g.l * ZOOM * ZOOM + speed.cx * g.cx + speed.cy * g.cy) / own,
              0,
              3 / m.time,
            )
          : 0;
      m.rest = Object.fromEntries(Object.keys(speed).map((k) => [k, speed[k] - m.v * g[k]]));
    }
    const old = s.move;
    score(m, meet, old);
    s.move = m;
    if (hand) m.hand = true;
    else inTime(m, 1, m.time);
    play(m, 0, 0);
    return m;
  }

  // What is drawn lies between the two places: how strong the lines are, how much room there is.
  const between = (m, key) => lerp(m[`${key}0`], m[`${key}1`], smooth(0.05, 0.75, clamp(m.c, 0, 1)));
  const radiusNow = (m) => lerp(m.radius0, m.radius1, clamp(m.c, 0, 1));

  /** Who does what in this move, worked out before it starts. */
  function score(m, meet, old) {
    const { from, to, kind } = m;
    const { top, all } = s.layout;
    const goal = to ?? from;
    for (const b of all) {
      b.behind = b.out - 1;
      b.job = 0;
      b.family = false;
      b.violet0 = b.violet;
      b.light0 = b.seen === s.frame ? b.light : old ? b.lit : lightAt(b, from, top);
      b.hub0 = b.hub ?? 0;
      b.hub1 = within(goal, b) ? 1 : 0;
    }
    // How large the two are at the start; foresee() finds how large they are at the end.
    for (const b of [from, goal]) b.r0 = b.seen === s.frame ? b.r : null;
    m.radius0 = old ? radiusNow(old) : on.radius(s.view);
    m.radius1 = on.radius(goal);
    m.arms0 = old ? between(old, 'arms') : from.leaf ? 0.35 : 1;
    m.arms1 = goal.leaf ? 0.35 : 1;

    const passed = new Set();
    if (kind !== 'cam') {
      m.ways = takeOver(old, from, to) ?? waysOf(s.layout, from, to);
      for (const w of m.ways)
        for (const e of w.steps) {
          passed.add(e.a);
          passed.add(e.b);
        }
      aim(m);
    }
    // What one leaves folds back to its dot, ahead of the camera; what one comes to opens on its lines, late.
    const under = (b) => {
      let q = b;
      while (q.parent !== meet && q.depth > 2) q = q.parent;
      return q;
    };
    m.src = kind === 'out' || kind === 'over' ? under(from) : null;
    m.dst = kind === 'in' || kind === 'over' ? under(to) : null;
    const cast = (whole, job, mid) => {
      let far = 1e-9;
      for (let i = whole.i + 1; i < whole.end; i += 1)
        far = Math.max(far, Math.hypot(all[i].hx - mid.hx, all[i].hy - mid.hy));
      for (let i = whole.i + 1; i < whole.end; i += 1) {
        const b = all[i];
        if (passed.has(b) || b === to || b === from) continue;
        const d = Math.hypot(b.hx - mid.hx, b.hy - mid.hy) / far;
        b.job = job;
        b.due = job === 1 ? PACE.fold.from * (1 - d) : PACE.open.from + PACE.open.far * d + 0.04 * hash(b.id);
      }
    };
    if (m.src) cast(m.src, 1, from.leaf ? m.src : from);
    if (m.dst) cast(m.dst, 2, to);
    // The family of the thing one goes to is seen on the way, though it is dim at the end.
    const home = m.dst && to.leaf ? (m.dst === to && kind === 'over' && meet !== top ? meet : m.dst) : null;
    m.home = Boolean(home) && kind === 'over';
    if (home) for (let i = home.i; i < home.end; i += 1) all[i].family = true;
    const p = m.path;
    m.rise = p.l0 - p.low;
    m.fall = p.l1 - p.low;
    m.riseMore =
      kind === 'out' ? Math.max(PACE.fold.tuck, PACE.fold.light - m.rise) : Math.max(0, PACE.fold.least - m.rise);
    m.fallMore = Math.max(0, PACE.open.least - m.fall);

    // What one comes to wakes, going out as a wave from where one was; what one leaves goes dim behind one.
    const off = (b) => Math.hypot(b.hx - from.hx, b.hy - from.hy);
    let far = 1e-9;
    if (kind === 'out') for (const b of all) if (within(b, to)) far = Math.max(far, off(b));
    for (const b of all) {
      b.light1 = lightAt(b, goal, top);
      if (b.light1 <= b.light0) {
        b.lightAt = kind === 'over' ? 0.22 : 0.08;
        b.lightFor = 0.5;
      } else if (kind === 'out') {
        b.lightAt = PACE.wave.from + PACE.wave.far * Math.min(1, off(b) / far) ** 0.8;
        b.lightFor = PACE.wave.long;
      } else {
        b.lightAt = 0.06;
        b.lightFor = 0.4;
      }
    }
    if (kind === 'out') {
      s.mark.body = from;
      s.mark.t = 0;
    } else if (s.mark.body === to) s.mark.body = null;
    on.foresee(m);
  }

  /** Every body at this moment of the move: how far out on its line it is, and how light. */
  function play(m, c) {
    const top = m.path.top;
    const up = m.rise > 1e-3 && c < top ? clamp((m.l - m.path.low) / m.rise, 0, 1) : 0;
    const down = m.fall > 1e-3 && c > top ? clamp((m.l - m.path.low) / m.fall, 0, 1) : 0;
    const folds = m.rise * up + m.riseMore * (1 - smooth(0.55, 1, c));
    const opens = m.fall * down + m.fallMore * smooth(0, 0.4, c);
    const gone = 1 - smooth(0, 0.4, c);
    const kin = PACE.family * smooth(0.1, 0.38, c) * (1 - smooth(0.6, 0.97, c));
    m.kin = m.home ? kin : 0;
    for (const b of s.layout.all) {
      let out = 1;
      if (b.job === 1) {
        b.done = smooth(b.due, b.due + PACE.fold.long, c);
        out = Math.exp(-b.done * folds);
      } else if (b.job === 2) {
        b.done = smooth(b.due, b.due + PACE.open.long, c);
        out = Math.exp(-(1 - b.done) * opens);
      }
      b.out = clamp(out + b.behind * gone, 0.02, 1);
      b.lit = lerp(b.light0, b.light1, smooth(b.lightAt, b.lightAt + b.lightFor, c));
      if (b.family) b.lit += (1 - b.lit) * kin;
    }
    for (const w of m.ways) {
      const [t0, t1] = PACE.signal[m.kind];
      const q = clamp((c - t0) / (t1 - t0), 0, 1) * (w.map.length - 1);
      const i = Math.min(w.map.length - 2, Math.floor(q));
      w.x = lerp(w.map[i], w.map[i + 1], q - i);
    }
  }

  /** A new move takes the signal over from where it is. */
  function takeOver(old, from, to) {
    if (!old || old.ways.length !== 1 || to === s.layout.top) return null;
    const w = old.ways[0];
    if (w.x < 0.02 || w.x > 0.985) return null;
    const { step: e, u } = where(w, w.x);
    const on1 = wayOver(s.layout, e.a, to);
    const on2 = wayOver(s.layout, e.b, to);
    if (on1[0]?.of === e.of) return [trail([{ ...on1[0], from: u }, ...on1.slice(1)])];
    if (to !== e.a || on2.length)
      return [
        trail([
          { a: e.b, b: e.a, of: e.of, back: !e.back, from: 1 - u },
          ...(on2[0]?.of === e.of ? on2.slice(1) : on1),
        ]),
      ];
    return null;
  }

  /** Where the signal is at each moment: evenly along its way, a little ahead of the middle, and never out of the picture. */
  function aim(m) {
    const N = 40;
    const P = 100;
    const edge = on.room(m.to);
    const [l, r, t, b] = [edge.l + 70, s.W - edge.r - 70, edge.t + 50, s.H - edge.b - 50];
    const [t0, t1] = PACE.signal[m.kind];
    const eye = { ...e0 };
    for (const w of m.ways) {
      const spots = Array.from({ length: P + 1 }, (_, i) => {
        const { step, u } = where(w, i / P);
        return pointOn(step.of.line, step.back ? 1 - u : u);
      });
      const map = [];
      let was = 0;
      for (let i = 0; i <= N; i += 1) {
        const q = i / N;
        m.path.at(t0 + (t1 - t0) * q, eye);
        let best = Math.round(was * P);
        let low = Infinity;
        for (let j = best; j <= P; j += 1) {
          const x = (spots[j][0] - eye.x) * eye.k + eye.cx;
          const y = (spots[j][1] - eye.y) * eye.k + eye.cy;
          const cost = Math.hypot(Math.max(0, l - x, x - r), Math.max(0, t - y, y - b)) * 4 + Math.abs(j / P - q) * 260;
          if (cost < low) {
            low = cost;
            best = j;
          }
        }
        was = i === N ? 1 : best / P;
        map.push(was);
      }
      for (let k = 0; k < 6; k += 1)
        for (let i = 1, a = map[0]; i < N; i += 1) {
          const v = (a + map[i] * 2 + map[i + 1]) / 4;
          a = map[i];
          map[i] = v;
        }
      w.map = map;
      w.x = 0;
    }
  }

  return {
    speed,
    between: (key) => between(s.move, key),
    radiusNow: () => radiusNow(s.move),
    /** Goes there in time. */
    go: (from, to, eye) => begin(from, to, eye, false),
    /** The same way, but the hand moves one along it: push(), then settle(). to may be null: there is nothing, the picture only gives a little. */
    hold: (from, to, eye) => begin(from, to, eye, true),
    /** Where the hand wants c to be. */
    push(goal) {
      const m = s.move;
      m.goal = goal;
      m.back = false;
      m.hand = true;
    },
    /** Let go: on to the end (1), or back to where it began (0). */
    settle(c1) {
      const m = s.move;
      const way = Math.abs(c1 - m.c);
      const v = m.v * Math.sign(c1 - m.c);
      const t = Math.max(170, m.time * way ** 0.3);
      m.back = c1 === 0;
      inTime(m, c1, v > 0 ? clamp((1.54 * way) / v, t, m.time * 0.9) : t); // 1.54: so long that it does not get faster again
    },
    /** Drops the move where it is. */
    cut() {
      s.move = null;
      for (const b of s.layout?.all ?? []) {
        b.out = 1;
        b.dx = 0;
        b.dy = 0;
      }
    },
    /** One step of time. True when the move has just ended. */
    advance(dt) {
      const m = s.move;
      if (m.hand) {
        const w = PACE.hand;
        const x = m.c - m.goal;
        const a = (m.v + w * x) * dt;
        const e = Math.exp(-w * dt);
        m.c = m.goal + (x + a) * e;
        m.v = (m.v - w * a) * e;
        if (Math.abs(m.c - m.goal) < 5e-4 && Math.abs(m.v) < 1e-5) {
          m.c = m.goal;
          m.v = 0;
        }
      } else {
        const r = m.run;
        r.t += dt;
        profile(drive, clamp(r.t / r.long, 0, 1), r.s0, r.v, PACE.start[m.kind], PACE.slow);
        m.c = r.c0 + r.way * drive.p;
        m.v = (r.way * drive.v) / r.long;
      }
      const c = clamp(m.c, 0, 1);
      const eye = m.free ? e0 : s.cam; // under a finger that drags, the camera is the finger's
      m.path.at(c, eye);
      m.l = Math.log(eye.k);
      m.age += dt;
      if (m.rest && !m.free && m.age < PACE.left) {
        const h = m.age * (1 - m.age / PACE.left) ** 2;
        s.cam.k *= Math.exp(m.rest.l * h);
        s.cam.x += (m.rest.x * h) / s.cam.k;
        s.cam.y += (m.rest.y * h) / s.cam.k;
        s.cam.cx += m.rest.cx * h;
        s.cam.cy += m.rest.cy * h;
      }
      play(m, c);
      return !m.hand && m.run.t >= m.run.long;
    },
    /** Measures the speed of the camera as it was drawn, also under a finger. */
    clock(dt) {
      const { cam } = s;
      if (dt > 0.5) {
        speed.x = ((cam.x - last.x) * cam.k) / dt;
        speed.y = ((cam.y - last.y) * cam.k) / dt;
        speed.l = Math.log(cam.k / last.k) / dt;
        speed.cx = (cam.cx - last.cx) / dt;
        speed.cy = (cam.cy - last.cy) / dt;
      }
      Object.assign(last, cam);
    },
    still() {
      speed.x = 0;
      speed.y = 0;
      speed.l = 0;
      speed.cx = 0;
      speed.cy = 0;
    },
  };
}
