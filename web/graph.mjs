// The graph engine: mountGraph() draws the graph of web/graph-data.mjs on a canvas and moves one through it. It never changes the
// address: a click or a gesture is a wish, the page (web/graph-page.mjs) sets the address and show(id) comes back.
// This file ties the parts together and has the clock: graph-layout (where things stand), graph-ways (over which lines one goes),
// graph-motion (the one move), graph-names, graph-draw, graph-rest (the faint impulses), graph-hand (scroll, pinch, drag, click).
import { fmt } from './compare.mjs';
import { weekOf } from './period.mjs';
import { ROLL, moneyOf } from './motion.mjs';
import { figure, moveAt, saysOf } from './graph-data.mjs';
import { layoutOf, eyeOf, lensKey, upOf } from './graph-layout.mjs';
import { curve, easeInOut, easeOut, lerp, smooth, swayOf, lengthOf } from './graph-math.mjs';
import { makeMotion, PACE, lightAt } from './graph-motion.mjs';
import { makeNames, measurer } from './graph-names.mjs';
import { makePainter, colours } from './graph-draw.mjs';
import { makeRest } from './graph-rest.mjs';
import { bindHand } from './graph-hand.mjs';

/** ms in which the dots take the size of another lens, and go to their places in newer data. */
const TURN = 320;
const SHIFT = 480;
/** ms in which they take the size of another period: a little longer for each week it is further away. */
export const wayTo = (a, b) => {
  const [x, y] = [a, b].map((d) => (weekOf(d) ? Date.parse(d) / 6048e5 : null));
  return Math.min(900, SHIFT + 45 * (x == null || y == null ? 0 : Math.max(0, Math.round(Math.abs(x - y)) - 1)));
};
/** What stands between an amount and what came on top of it, under a dot. */
const GAP = '  ';
/** The last layout, so that the graph is the same when one comes back from a page, and what stays keeps its place in newer data. */
let kept = null;

/** What of the data can be seen: while it is the same, nothing has to move. */
const looksOf = (g) => {
  const marks = (n) => [
    n.off ? 1 : 0,
    n.alert ? 1 : 0,
    figure(n, 'failures')?.now,
    figure(n, 'answers')?.now,
    n.move?.delta,
    n.data?.says?.text,
  ];
  const nodes = g.nodes.map((n) => [n.id, n.label, n.now, n.before, ...marks(n)].join('|'));
  return `${nodes.join('\n')}\n${g.links.length} ${g.days} ${Boolean(g.rates)}`;
};

/**
 * stage: an element as big as the window. on: { onOpen(id), onUp(), onPoint(id | null), onTwig(href): wishes and news for the page;
 * roomAt(id) → the free rectangle there will be at a node, so that a move already goes to its middle }. Answers the calls of the
 * engine; what each one does is said at the object it returns.
 */
export function mountGraph(
  stage,
  { onOpen = () => {}, onUp = () => {}, onPoint = () => {}, onTwig = () => {}, roomAt = null } = {},
) {
  const canvas = document.createElement('canvas');
  const veil = document.createElement('canvas'); // over it: the impulses, and the old picture while it fades
  for (const c of [canvas, veil]) c.setAttribute('aria-hidden', 'true');
  veil.className = 'veil';
  stage.replaceChildren(canvas, veil);
  const off = new AbortController();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  /** What the parts share. at: the open place; view: the place the picture is laid out for (it turns over in the middle of a move). */
  const s = {
    graph: null,
    layout: null,
    at: null,
    view: null,
    move: null,
    hot: null,
    drag: null,
    panned: false,
    mark: { body: null, t: 0 },
    cam: { x: 0, y: 0, k: 1, cx: 0, cy: 0 },
    k0: 1,
    W: 1,
    H: 1,
    z: 1,
    dpr: 1,
    narrow: false,
    calm: calm.matches,
    lens: 'cost',
    key: 'cost',
    C: {},
    font: 'sans-serif',
    width: (t, size) => t.length * size * 0.54,
    frame: 0,
    moving: false,
    sight: [],
    fields: [],
    rings: [],
    twigs: [],
    shown: [],
    gone: [],
    names: null,
  };
  let room = { x: 0, y: 0, w: innerWidth, h: innerHeight };
  let given = room; // the same in px of the window
  /** From px of the window to those the engine draws in: in a large window everything is drawn larger. */
  const inner = (r) => ({ x: r.x / s.z, y: r.y / s.z, w: r.w / s.z, h: r.h / s.z });
  let page = null; // the id the page asked for last
  let asked = null; // the body a wish is out for: { body, t }
  let moved = false; // the room changed and nobody has gone there yet
  let next = null; // newer data that waits for the end of a move
  let looks = '';
  let turn = null; // the dots take another size, for another lens, other amounts or another period: { t, ms, ease, list (changing()) }
  let shift = null; // the dots go to their places in newer data: { t, from: Map }
  let stand = null; // a node said with other figures: a thing looked at over all projects says all of it
  let raf = 0;
  let last = 0;
  let idle = 0;

  const roomOf = (b) => (b === s.at && !asked ? room : roomAt ? inner(roomAt(b.id)) : room);
  const margins = (b) => {
    const r = roomOf(b);
    return { l: r.x, r: s.W - r.x - r.w, t: r.y, b: s.H - r.y - r.h };
  };
  const eye = (b) => eyeOf(s.layout, b, roomOf(b));
  const wordsOf = (n) => {
    const { text, plus } = saysOf(n, s.lens);
    return plus ? text + GAP + plus : text;
  };
  /** Of many projects the whole draws the largest alone: then its sum says how many it is of, or it would not add up. */
  const projectsIn = (b) => b.kids.filter((k) => k.kind === 'project').length;
  const ofMany = (b) => b.id === 'usage' && s.view?.id === 'all' && projectsIn(b) > b.first;
  const says = (b) => {
    if (b.node.whole && s.view?.depth === 1) return wordsOf(b.node.whole);
    if (!ofMany(b) || b.node.missing) return (b.says ??= wordsOf(stand?.id === b.id ? stand : b.node));
    const { text, plus } = saysOf(b.node, s.lens);
    return `${text} in ${projectsIn(b)} projects${plus && GAP + plus}`;
  };
  /** The same in fewer words, for a tight place: the figure alone, without what came on top and of how many projects it is the sum. */
  const brief = (b) =>
    says(b)
      .split(GAP)[0]
      .replace(/ in \d+ projects$/, '');
  const turned = () => (turn ? (turn.ease ?? easeOut)(Math.min(1, turn.t / turn.ms)) : 1);
  /** An amount or a count as a number, and how it is written: "$1,214", "1,204 calls". null for any other words. */
  const readOf = (text) => {
    const v = moneyOf(text);
    if (v != null) return { v, as: '$', write: (x) => fmt(x, 'usd') };
    const m = /^([\d,]+)( [a-z ]+)$/.exec(text);
    return m && { v: Number(m[1].replaceAll(',', '')), as: m[2], write: (x) => fmt(x, 'count') + m[2] };
  };
  /**
   * What stands under a dot while its amount rolls to another one, as parts [{ text, like (what it ends as), dx (from the middle), light }], or null when nothing
   * rolls: said0 is what it said before. What came on top goes first and comes last, and the amount makes room for it.
   */
  const rolled = (b, words) => {
    if (!turn || b.said0 == null || b.said0 === words) return null;
    const q = turned();
    const [[a0, p0 = ''], [a1, p1 = '']] = [b.said0, words].map((t) => t.split(GAP));
    const wide = (t) => (t ? s.width(GAP + t, 12) : 0);
    const [w0, w1] = [wide(p0), wide(p1)];
    const mid = -lerp(w0, w1, q) / 2;
    const [from, to] = [readOf(a0), readOf(a1)];
    const out = [];
    let half = s.width(a1, 12) / 2;
    if (from && to && from.as === to.as) {
      const text = to.write(lerp(from.v, to.v, q));
      half = s.width(text, 12) / 2;
      out.push({ text, like: a1, dx: mid, light: 1 });
    } else if (a0 === a1) out.push({ text: a1, like: a1, dx: mid, light: 1 });
    else
      out.push(
        { text: a0, like: a0, dx: mid, light: 1 - smooth(0, 0.45, q) },
        { text: a1, like: a1, dx: mid, light: smooth(0.5, 1, q) },
      );
    if (p0 && p0 !== p1)
      out.push({ text: GAP + p0, like: GAP + p0, dx: mid + half + w0 / 2, light: 1 - smooth(0, 0.4, q) });
    if (p1)
      out.push({ text: GAP + p1, like: GAP + p1, dx: mid + half + w1 / 2, light: p0 === p1 ? 1 : smooth(0.6, 1, q) });
    return out;
  };
  /** What a dot says at this moment, on its way too. */
  const saidNow = (b) => {
    const parts = b.says == null ? null : rolled(b, b.says);
    return parts
      ? parts
          .filter((p) => p.light > 0.5)
          .map((p) => p.text)
          .join('')
      : b.says;
  };
  /** How large a dot was before what the app says of it, in the plane: as large as it is when it says nothing. */
  const backOf = (b) => (b.back != null && moveAt(b.node, s.lens) ? b.back : b.radii[s.key]);
  /** How much of a dot is left after one cut a part of what it cost, 0 to 1 (what-if.mjs graphAt), while that changes too. */
  const left = (b) => lerp(b.left0 ?? 1, b.node.left ?? 1, turned());
  const radius = (b) => {
    const r = roomOf(b);
    return Math.max(60, Math.min(r.w, r.h) / 2 - 20);
  };

  const pen = canvas.getContext('2d', { alpha: false });
  const motion = makeMotion(s, {
    eye,
    radius,
    room: margins,
    foresee: (m) => {
      s.names.foresee(m);
    },
  });
  const paint = makePainter(s, pen, motion, { room: margins, radius, says, rolled, left });
  s.names = makeNames(s, {
    survey: paint.survey,
    fields: paint.fieldBoxes,
    loose: paint.loose,
    room: margins,
    says,
    brief,
  });
  const busy = () => Boolean(s.move || turn || shift || s.drag || s.mark.body || moved);
  const rest = makeRest(s, veil.getContext('2d'), busy);

  // ---------- the clock ----------
  const wake = () => {
    if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
  };
  function tick(t) {
    raf = 0;
    // A late frame at the start holds a move back a little; it does not make it jump.
    const dt = s.calm ? 1000 : Math.min(s.move && s.move.age < 40 ? 17 : 48, last ? t - last : 8);
    last = t;
    if (!s.layout || !s.at) return;
    step(dt);
    const waits = s.move?.hand && s.move.c === s.move.goal;
    if ((s.move && !waits) || turn || shift || s.moving || s.mark.body) {
      idle = 0;
      wake();
    } else {
      idle += 1;
      last = 0;
      rest.plan();
    }
  }
  /** Who takes another size now: [body, its size, its size of before]. Whoever is not in sight has it at once: a large company has thousands. */
  function changing() {
    const list = [];
    for (const b of s.layout.all) {
      const [size, was] = [b.radii[s.key], backOf(b)];
      const seen = b.light > 0.02 || lightAt(b, s.at, s.layout.top) > 0;
      if (seen && (b.size0 !== size || b.was0 !== was)) list.push([b, size, was]);
      else [b.size, b.was, b.size0, b.was0] = [size, was, size, was];
    }
    return list;
  }
  /** One step of time, and one picture. */
  function step(dt) {
    if (moved) {
      moved = false;
      if (!s.drag) goBack();
    }
    if (turn) {
      turn.t += dt;
      const q = turned();
      for (const [b, size, was] of turn.list) {
        b.size = lerp(b.size0, size, q);
        b.was = lerp(b.was0, was, q);
      }
      for (const f of s.gone) f.q = q;
      if (turn.t >= turn.ms) {
        turn = null;
        s.gone = [];
      }
    }
    if (shift) shiftBy(dt);
    const { mark, move: m } = s;
    if (mark.body && !(m?.kind === 'out' && m.from === mark.body && m.c < 0.7)) {
      mark.t += dt;
      if (mark.t >= PACE.mark) mark.body = null;
    }
    if (m) {
      const ended = motion.advance(dt);
      // In the middle of the way the place one goes to takes over.
      if (m.to && m.sure) s.view = m.c > (s.view === m.to ? 0.45 : 0.55) ? m.to : m.from;
      if (ended) finish(m);
    }
    motion.clock(dt);
    if (!s.move && !s.drag) motion.still();
    paint.draw(dt);
  }
  function finish(m) {
    motion.cut();
    s.names.landed();
    s.view = s.at;
    if (m.back) {
      if (s.mark.body === s.at) s.mark.body = null;
      if (!s.panned && !m.free) goBack();
    } else if (!s.panned && !m.free && m.to) Object.assign(s.cam, eye(s.at));
    if (next) {
      const g = next;
      next = null;
      take(g);
    }
    // A wish the page did not follow: back to where the page is.
    if (asked)
      setTimeout(() => {
        if (!asked || off.signal.aborted) return;
        asked = null;
        const b = s.layout.byId.get(page);
        if (b && b !== s.at) go(b);
      }, 400);
  }

  // ---------- going ----------
  /** Everything that moves the camera without a hand goes through here. */
  function fly(from, to = eye(s.at)) {
    if (s.calm) {
      motion.cut();
      s.names.landed();
      s.view = s.at;
      Object.assign(s.cam, to);
      picture();
      return;
    }
    const m = s.move;
    let start = from;
    if (m?.to && m.from !== m.to && start === s.at) start = m.to === s.at ? m.from : s.at;
    const { cam } = s;
    if (
      !m &&
      start === s.at &&
      Math.abs(cam.k / to.k - 1) < 1e-4 &&
      Math.hypot(cam.x - to.x, cam.y - to.y) * cam.k < 0.3 &&
      Math.hypot(cam.cx - to.cx, cam.cy - to.cy) < 0.5
    ) {
      Object.assign(cam, to);
      wake();
      return;
    }
    rest.stop();
    motion.go(start, s.at, to).sure = true;
    wake();
  }
  const same = (a, b) =>
    Math.abs(a.k / b.k - 1) < 2e-3 &&
    Math.hypot(a.x - b.x, a.y - b.y) * b.k < 1 &&
    Math.hypot(a.cx - b.cx, a.cy - b.cy) < 1;
  /** The camera to the open place again, if it is not there. */
  function goBack() {
    s.panned = false;
    const to = eye(s.at);
    if (same(s.move && s.move.to === s.at ? s.move.eye : s.cam, to)) return;
    endShift();
    fly(s.at);
  }
  function go(b) {
    if (!b) return;
    const m = s.move;
    const arrives = m && !m.back && m.to === b && (m.sure || m.hand);
    const leaves = b !== s.at;
    const was = s.panned;
    let from = s.at;
    // It had hardly left: then it goes from there, not from the place it was on the way to.
    if (leaves && m && !m.hand && m.kind !== 'cam' && m.to === s.at && m.c < 0.4 && m.from !== b) from = m.from;
    s.at = b;
    s.panned = false;
    hand.settle();
    if (arrives) {
      if (m.hand) {
        motion.settle(1);
        m.sure = true;
      }
      if (!same(m.eye, eye(b))) fly(m.from);
      wake();
    } else if (leaves || was || !m || m.to !== b) fly(from);
  }
  /** At once: the first picture, another window, less motion. */
  function jump() {
    motion.cut();
    motion.still();
    s.names.forget();
    rest.stop();
    turn = null;
    s.gone = [];
    shift = null;
    moved = false;
    s.hot = null;
    s.mark.body = null;
    s.panned = false;
    s.view = s.at;
    for (const b of s.layout.all) {
      b.light = undefined;
      b.named = 1;
      b.violet = 0;
      b.size = b.radii[s.key];
      b.was = backOf(b);
    }
    s.k0 = eyeOf(s.layout, s.layout.top, roomOf(s.layout.top)).k;
    Object.assign(s.cam, eye(s.at));
    motion.clock(0);
    picture();
  }
  /** Two pictures without a wait: the first finds the names, the second has them at full light. */
  function picture() {
    if (s.at) {
      paint.draw(1000);
      paint.draw(1000);
      wake();
    }
  }
  /** The old picture fades over the new one. */
  function fade() {
    rest.stop();
    const over = veil.getContext('2d');
    over.setTransform(1, 0, 0, 1, 0, 0);
    over.clearRect(0, 0, veil.width, veil.height);
    over.globalAlpha = 1;
    over.drawImage(canvas, 0, 0);
    const gone = () => {
      over.setTransform(1, 0, 0, 1, 0, 0);
      over.clearRect(0, 0, veil.width, veil.height);
    };
    if (!veil.animate) {
      gone();
      return;
    }
    const a = veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' });
    a.onfinish = gone;
    a.oncancel = gone;
  }

  // ---------- the data ----------
  const nearest = (id) => {
    for (let i = id; i; i = i.includes('/') ? i.slice(0, i.lastIndexOf('/')) : i === 'all' ? null : 'all')
      if (s.layout.byId.has(i)) return s.layout.byId.get(i);
    return s.layout.top;
  };
  const lay = (graph, tall) => {
    if (kept?.graph !== graph || kept.tall !== tall) kept = layoutOf(graph, { tall, measure: s.width, was: kept });
    return kept;
  };
  /** The bodies stand for the nodes of this graph. far: what the camera keeps in sight too (what-if.mjs), all that one could cut: then a tick moves nothing. */
  const dress = (graph) => {
    const { all, top } = s.layout;
    for (const b of [top, ...all]) {
      b.node = graph.byId.get(b.id);
      b.shown = Boolean(b.node.far);
      b.dim = null;
    }
    s.layout.far = graph.base ? all.filter((b) => b.node.told) : null;
  };
  /** Other amounts in the same places, at another price or with one more cut: the sums roll to them. */
  function revalue(graph) {
    for (const b of [s.layout.top, ...s.layout.all]) {
      b.said0 = saidNow(b);
      b.left0 = left(b);
      b.size0 = b.size;
      b.was0 = b.was;
      b.says = null;
      for (const f of b.rings ?? []) f.says = null;
    }
    dress(graph);
    if (!s.at) return;
    turn = s.calm || document.hidden ? null : { t: 0, ms: ROLL, list: changing() };
    if (turn) wake();
    else picture();
    if (!s.panned && !s.drag) goBack(); // what one could cut may stand further out than the rest
  }
  function take(graph) {
    const base = graph.base ?? graph; // at another price everything stands where it stands today
    const now = looksOf(base);
    const old = s.layout;
    const priced = Boolean(graph.base || s.graph?.base);
    const days = s.graph?.days;
    s.graph = graph;
    if (old && now === looks) {
      old.graph = base;
      kept = old;
      if (priced) revalue(graph);
      else dress(graph);
      return;
    }
    looks = now;
    if (old && s.at) for (const b of old.all) b.heard = saidNow(b);
    s.layout = lay(base, s.H > s.W / 0.9);
    const { all, top } = s.layout;
    dress(graph);
    top.dx = 0;
    top.dy = 0;
    top.light = 1;
    top.small = 1;
    top.nearBy = 1;
    for (const b of all) {
      const o = old?.byId.get(b.id);
      Object.assign(b, {
        out: 1,
        dx: 0,
        dy: 0,
        behind: 0,
        light: o?.light,
        named: o?.named ?? 0,
        side: o?.side,
        sideIn: o?.sideIn,
        violet: o?.violet ?? 0,
        empty: o?.empty,
        violet0: 0,
        size: b.radii[s.key],
        was: backOf(b),
        says: null,
        said0: null,
        left0: o ? left(o) : 1,
        near: null,
        rings: null,
        twigs: o?.twigs,
      });
    }
    if (!old || !s.at) {
      s.at = null;
      s.view = null;
      return;
    }
    // The same place in the newer picture; the page says if it is another one now.
    const lost = old.all.filter((b) => !s.layout.byId.has(b.id));
    const hot = s.hot && !s.hot.to && !s.hot.twig ? (s.layout.byId.get(s.hot.id) ?? null) : null;
    s.at = nearest(s.at.id);
    s.view = s.at;
    s.hot = null;
    s.mark.body = null;
    if (asked) asked.body = nearest(asked.body.id);
    if (s.calm || document.hidden) {
      s.names.forget();
      jump();
      return;
    }
    if (s.layout.stays && !shift) {
      travel(old, lost, wayTo(days, graph.days), turn && days === graph.days);
      s.hot = hot;
      return;
    }
    s.names.forget();
    if (lost.length) fade();
    const from = new Map();
    for (const b of [top, ...all]) {
      const o = old.byId.get(b.id);
      const p = o ?? from.get(b.parent);
      b.far = Math.max(b.far ?? 0, o?.far ?? 0); // while they are on their way
      from.set(b, {
        hx: p.hx,
        hy: p.hy,
        ax: o?.ax ?? p.hx,
        ay: o?.ay ?? p.hy,
        span: o?.span ?? b.span * 0.2,
        size: o ? o.size : 0,
        was: o ? (o.was ?? o.size) : 0,
        line: b.line && (o?.line ? [...o.line] : [p.hx, p.hy, p.hx, p.hy, p.hx, p.hy, p.hx, p.hy]),
      });
    }
    const goal = new Map(
      [top, ...all].map((b) => [
        b,
        { hx: b.hx, hy: b.hy, ax: b.ax, ay: b.ay, span: b.span, line: b.line && [...b.line] },
      ]),
    );
    // Where the camera is in the place one sees: it keeps that while the plane changes under it.
    const view = { from: eyeOf(old, old.byId.get(s.at.id), room), cam: { ...s.cam } };
    shift = { t: 0, from, goal, view, box0: old.box, box1: s.layout.box };
    turn = null;
    shiftBy(0);
    wake();
  }
  /**
   * Another period, or newer figures, in the same places: every dot grows or shrinks to what it costs there, and its amount rolls along. Who is new grows
   * where it stands, and who is gone gets smaller there. Whoever is on the way already goes on from where it is.
   * on: the figures are of the days one is on the way to (first the dollars that were here, then all of it from the server): the way goes on as it was.
   */
  function travel(old, lost, ms, on = false) {
    const q = on ? turned() : 0;
    on = on && q < 0.85;
    // Where it had to start to be where it is now, had this been its goal from the start.
    const since = (now, goal) => (on ? (now - goal * q) / (1 - q) : now);
    for (const b of s.layout.all) {
      const o = old.byId.get(b.id);
      const f = o ? null : s.gone.find((x) => x.id === b.id); // it was leaving
      b.size = o ? o.size : f ? f.size * (1 - f.q) : 0;
      b.was = o ? (o.was ?? o.size) : b.size;
      b.size0 = since(b.size, b.radii[s.key]);
      b.was0 = since(b.was, backOf(b));
      b.said0 = !o ? null : on ? (o.said0 ?? o.heard) : o.heard;
      if (!o) b.light = f ? f.light * (1 - f.q) : 0;
    }
    s.gone = [
      ...s.gone.filter((f) => f.q < 0.9 && !s.layout.byId.has(f.id)),
      ...lost
        .filter((b) => b.on && b.seen === s.frame && (b.light ?? 0) > 0.05)
        .map((b) => {
          const q = s.shown.find((x) => x.body === b);
          return { ...b, q: 0, named: q && { ...q, dx: q.cx - b.x, dy: q.t - b.y } };
        }),
    ].map((f) => ({ ...f, r: f.r * (1 - f.q), light: f.light * (1 - f.q), q: 0 }));
    if (!on) turn = { t: 0, ms, ease: easeInOut };
    turn.list = changing();
    s.k0 = eyeOf(s.layout, s.layout.top, roomOf(s.layout.top)).k;
    if (!s.panned && !s.drag && !s.move) goBack();
    wake();
  }
  /** One step of the way from the old places to the new ones. A graph that is refreshed must not look as if it was. */
  function shiftBy(dt) {
    shift.t += dt;
    const q = smooth(0, SHIFT, shift.t);
    const { from, goal, view, box0, box1 } = shift;
    for (const [b, g] of goal) {
      const f = from.get(b);
      b.hx = lerp(f.hx, g.hx, q);
      b.hy = lerp(f.hy, g.hy, q);
      b.ax = lerp(f.ax, g.ax, q);
      b.ay = lerp(f.ay, g.ay, q);
      b.span = lerp(f.span, g.span, q);
      if (b !== s.layout.top) {
        b.size = lerp(f.size, b.radii[s.key], q);
        b.was = lerp(f.was, backOf(b), q);
      }
      if (g.line) {
        for (let i = 0; i < 8; i += 1) b.line[i] = lerp(f.line[i], g.line[i], q);
        b.reach = lengthOf(b.line);
      }
    }
    for (const x of s.layout.cross) {
      const w = swayOf(`${x.a.id}~${x.b.id}`) * 0.8;
      curve(x.line, x.a.hx, x.a.hy, x.b.hx, x.b.hy, w * 1.6, -w);
    }
    s.layout.box = box0.map((v, i) => lerp(v, box1[i], q));
    s.k0 = eyeOf(s.layout, s.layout.top, roomOf(s.layout.top)).k;
    if (!s.move && !s.drag) {
      const now = eyeOf(s.layout, s.at, room);
      const { from: f, cam } = view;
      s.cam.k = (now.k * cam.k) / f.k;
      s.cam.x = now.x + (cam.x - f.x);
      s.cam.y = now.y + (cam.y - f.y);
    }
    if (shift.t >= SHIFT) {
      s.layout.lines = null;
      shift = null;
    }
  }
  /** Ends the way to the new places now: a move is about to start, and it needs the plane at rest. */
  const endShift = () => {
    if (shift) shiftBy(SHIFT);
  };

  // ---------- the pointer ----------
  const idOf = (h) => (h ? (h.to ?? h).id : null);
  function point(h, tell = true) {
    if (h === s.hot) return;
    const was = idOf(s.hot);
    s.hot = h;
    stage.classList.toggle('hit', Boolean(h) && tell);
    if (tell && idOf(h) !== was) onPoint(idOf(h));
    wake();
  }
  const wish = (b) => {
    if (!b || b.node?.ghost) return;
    if (b.twig) {
      point(null);
      onTwig(b.href);
      return;
    } // a run, or what agents said: a page of its own
    // A press on what is open brings it back to the middle.
    if (b === s.at) {
      if (s.panned && !s.move?.hand) goBack();
      return;
    }
    point(null);
    endShift();
    asked = { body: b };
    const up = b === upOf(s.at);
    // What is in the hand goes on at once; the page's answer finds it on its way.
    if (s.move?.hand && s.move.to === b) go(b);
    if (up) onUp();
    else onOpen(b.id);
  };
  const hand = bindHand(
    stage,
    s,
    motion,
    {
      eye,
      wake,
      point,
      wish,
      fly: (to) => fly(s.at, to),
      /** Takes hold of the way to a body; without one the picture only gives a little. */
      hold(to, dir) {
        endShift();
        rest.stop();
        point(null);
        const m = motion.hold(s.at, to, to ? eye(to) : { ...s.cam, k: s.cam.k * (dir > 0 ? 1.04 : 0.96) });
        m.dir = dir;
        m.sure = false;
        return m;
      },
    },
    off.signal,
  );

  // ---------- the window ----------
  function measure() {
    const [w, h] = [stage.clientWidth || innerWidth, stage.clientHeight || innerHeight];
    s.narrow = w <= 900;
    s.z = s.narrow ? 1 : Math.max(1, Math.min(1.6, w / 1440, h / 820));
    s.W = w / s.z;
    s.H = h / s.z;
    s.dpr = Math.min(3, devicePixelRatio || 1) * s.z;
    for (const c of [canvas, veil]) {
      c.width = Math.round(s.W * s.dpr);
      c.height = Math.round(s.H * s.dpr);
    }
    room = inner(given);
  }
  function read() {
    s.C = colours(stage);
    const font = getComputedStyle(stage).fontFamily || 'sans-serif';
    s.font = font;
    s.width = measurer(font);
    paint.forget();
  }
  const resized = () => {
    const [w, h, d] = [s.W, s.H, s.dpr];
    measure();
    if (!s.layout || (w === s.W && h === s.H && d === s.dpr)) return;
    const id = s.at?.id;
    if (next) {
      s.graph = next;
      next = null;
    }
    looks = '';
    s.at = null;
    take(s.graph);
    if (id) {
      s.at = nearest(id);
      jump();
    }
  };
  addEventListener('resize', resized, { signal: off.signal });
  calm.addEventListener(
    'change',
    () => {
      s.calm = calm.matches;
      if (s.calm) {
        rest.off();
        if (s.at) jump();
      } else wake();
    },
    { signal: off.signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      last = 0;
      if (document.hidden) {
        rest.off();
        cancelAnimationFrame(raf);
        raf = 0;
      } else wake();
    },
    { signal: off.signal },
  );
  measure();
  read();

  return {
    /** New data: the picture goes over to it, after the move that runs. */
    setData(graph) {
      if (graph === s.graph && !next) return;
      if (s.move || s.drag) {
        next = graph;
        wake();
        return;
      } // the plane does not change under a move
      take(graph);
    },
    /** Goes to a node: how is 'fly', or 'none' to stand there at once. */
    show(id, how = 'fly') {
      page = id;
      if (next && !s.layout.byId.has(id)) {
        const g = next;
        next = null;
        motion.cut();
        take(g);
      }
      const b = s.layout?.byId.get(id);
      if (!b) return;
      const answered = asked?.body === b;
      if (asked && (answered || how === 'none')) asked = null;
      moved = false;
      if (how === 'none' || !s.at) {
        endShift();
        s.at = b;
        jump();
        return;
      }
      if (b !== s.at || !shift) {
        endShift();
        asked = null;
        s.hot = null;
        go(b);
      }
    },
    /** What the dots are sized and named by: 'cost', 'failures', … */
    setLens(lens) {
      if (s.lens === lens) return;
      const key = lensKey(lens);
      s.lens = lens;
      for (const b of s.layout?.all ?? []) {
        b.says = null;
        b.said0 = null;
        b.left0 = b.node.left ?? 1;
        b.rings = null;
        b.size0 = b.size;
        b.was0 = b.was;
      }
      const turns = s.key !== key;
      s.key = key;
      const there = () => {
        for (const b of s.layout?.all ?? []) {
          b.size = b.radii[key];
          b.was = backOf(b);
        }
      };
      if (turns && s.at && !shift) {
        if (s.calm) {
          there();
          picture();
        } else turn = { t: 0, ms: TURN, list: changing() };
      }
      if (turns && !s.at) there();
      wake();
    },
    /** What grows round an open leaf (graph-twigs.mjs), or null. It may come while one looks at it: then it grows there. */
    setTwigs(id, groups) {
      const b = s.layout?.byId.get(id);
      if (!b || (b.twigs?.groups ?? null) === groups) return;
      const there = b === s.at && !s.move;
      b.twigs = groups && { groups, key: '', grow: s.calm || !there || b.twigs ? 1 : 0 };
      if (s.hot?.twig) point(null);
      wake();
    },
    /** What has grown round the open leaf: [{ id, name, says, x, y }], the first group first. */
    twigs: () =>
      s.twigs.filter((f) => !f.hub && f.grown === 1).map(({ id, name, says, x, y }) => ({ id, name, says, x, y })),
    /** The node that stands for more than its own place (graph-data.mjs), or null. */
    setStand(node) {
      const [was, now] = [stand, node];
      stand = node;
      if (was?.id === now?.id && was?.now === now?.now) return;
      for (const n of [was, now]) {
        const b = n && s.layout?.byId.get(n.id);
        if (b) b.says = null;
      }
      wake();
    },
    /** The part of the window that is free for the graph: what is open lies in its middle. */
    setRoom(r) {
      if (Math.abs(r.x - given.x) + Math.abs(r.y - given.y) + Math.abs(r.w - given.w) + Math.abs(r.h - given.h) < 0.5)
        return;
      given = { ...r };
      room = inner(given);
      if (s.at) {
        moved = true;
        wake();
      }
    },
    /** The open place back in the middle, after it was dragged aside. */
    centre() {
      if (s.at && s.panned) goBack();
    },
    /** Marks a node as if the pointer stood on it (a row of the tree or of the note); null: none. */
    point(id) {
      point(id ? (s.layout?.byId.get(id) ?? s.twigs.find((f) => f.id === id) ?? null) : null, false);
    },
    /** One impulse along the line of a node, now, or along the fibre to it from the open leaf. back: from it to what it is in. */
    fire(id, back = false) {
      const b = s.rings.find((f) => f.of === s.view && f.to.id === id) ?? s.layout?.byId.get(id);
      if (b?.line && s.at && !s.calm && !document.hidden && !busy()) rest.fire(b, back);
    },
    /** Reads the colours and the type of the page again: another theme, or a font that came in. */
    recolour() {
      read();
      if (s.at) wake();
    },
    /** Everything that runs is at its end at once. */
    settle() {
      if (!s.at) return;
      if (next) {
        const g = next;
        next = null;
        motion.cut();
        take(g);
      }
      endShift();
      asked = null;
      jump();
      s.moving = false;
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    },
    /** Off the page: no frame, no listener and no canvas stays. */
    destroy() {
      endShift();
      off.abort();
      hand.settle();
      cancelAnimationFrame(raf);
      rest.off();
      motion.cut();
      stage.classList.remove('hit', 'in', 'drag');
      stage.replaceChildren();
      s.layout = null;
      s.at = null;
      s.graph = null;
    },
    /** For tests on localhost: what the engine does now. */
    probe: () => ({
      at: s.at?.id ?? null,
      lens: s.lens,
      turning: Boolean(turn),
      moving: Boolean(busy() || s.moving || raf),
      frame: Boolean(raf) && idle > 3,
      room,
      nodes: s.layout?.all.length ?? 0,
      impulses: rest.live(),
      cam: { ...s.cam },
      kind: s.move?.kind ?? null,
      c: s.move?.c ?? null,
    }),
    /** Where a dot is in the window: [x, y, radius] in pixels of the canvas, or null when it is not drawn. */
    xy: (id) => {
      const b = s.layout?.byId.get(id);
      return b && b.seen === s.frame ? [b.x * s.z, b.y * s.z, b.r * s.z] : null;
    },
    /** The names that are drawn now. */
    labels: () => s.shown.map((q) => q.name),
    /** For tests on localhost: every name and dot as it is drawn now, with its light. */
    seen: () => ({
      names: s.shown.map((q) => ({
        id: (q.body.to ? '*' : '') + (q.body.to ?? q.body).id,
        text: q.name,
        says: q.says,
        light: q.light * (q.body.light ?? 1),
        l: q.cx - q.w / 2,
        r: q.cx + q.w / 2,
        t: q.t,
        b: q.t + q.h,
      })),
      dots: s.sight
        .filter((b) => b.on)
        .map((b) => ({ id: b.id, light: b.light * Math.min(1, b.r / 1.5), x: b.x, y: b.y, r: b.r })),
    }),
  };
}
