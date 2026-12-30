// The graph at rest: now and then a faint impulse runs along a line, more often where more was spent. It ends at the dot without a mark, since a
// ring round a dot says what came on top. It is drawn on a canvas of its own over the graph, so the picture itself is not drawn again. Two at
// most at a time; none in a hidden tab, with less motion, while something moves, or while one points, types or reads elsewhere on the page.
import { sizeOf } from './graph-data.mjs';
import { clamp, lerp, sum, lengthOf, slice, taper } from './graph-math.mjs';
import { within } from './graph-layout.mjs';
import { toneOf } from './graph-draw.mjs';

const BUSY = '#note:hover, #side:hover, #ask:hover, dialog[open]';

/** s: the shared state (web/graph.mjs); pen: of the canvas on top. busy(): something moves. Answers { plan, stop, off, live, fire(body, back) }. */
export function makeRest(s, pen, busy) {
  let timer = 0;
  let frame = 0;
  let last = 0;
  let runs = [];
  let large = []; // the dots a thread must not cross
  let box = null; // what the last frame painted, so that only this is wiped
  const line = new Float64Array(8);
  const bit = new Float64Array(8);

  const quiet = () =>
    document.hidden ||
    s.calm ||
    !s.layout ||
    busy() ||
    s.hot ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') ||
    Boolean(document.querySelector(BUSY));
  const wipe = () => {
    if (box) {
      pen.clearRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      box = null;
    }
  };
  /** What stands round an open leaf (a ring, a twig) has its line in the window already; the others have theirs in the world. */
  const near = (b) => Boolean(b.twig || b.to);
  const shown = (b) => {
    if (near(b)) {
      line.set(b.line);
      return line;
    }
    const { k } = s.cam;
    for (let i = 0; i < 8; i += 2) {
      line[i] = (b.line[i] - s.cam.x) * k + s.cam.cx;
      line[i + 1] = (b.line[i + 1] - s.cam.y) * k + s.cam.cy;
    }
    return line;
  };

  /** One line, as often as its thing's part of all that is in sight (its square root, so that the small ones live too). */
  function pick() {
    // Round an open leaf its runs fire into it, one now and then.
    if (s.view.leaf) {
      const l = s.twigs.filter((f) => f.of === s.view && !f.hub && f.grown === 1 && f.light > 0.5);
      return l[Math.floor(Math.random() * l.length)] ?? null;
    }
    const list = s.sight.filter(
      (b) =>
        b.on &&
        b.light > 0.5 &&
        b.depth > 1 &&
        !b.node.ghost &&
        !b.parent.node.ghost &&
        b !== s.view &&
        within(b, s.view) &&
        b.depth - s.view.depth <= 3 &&
        b.parent.on &&
        b.reach * s.cam.k >= 46 &&
        sizeOf(b.node, s.lens) > 0,
    );
    if (!list.length) return null;
    const most = {};
    const value = (b) => sizeOf(b.node, s.lens);
    for (const b of list) most[b.node.unit] = Math.max(most[b.node.unit] ?? 0, value(b));
    const weights = list.map((b) => Math.sqrt(value(b) / most[b.node.unit]));
    let r = Math.random() * sum(weights);
    return list.find((b, i) => (r -= weights[i]) <= 0) ?? list[0];
  }
  /** Short where a day costs much, long where nearly nothing happens. */
  function pause() {
    const all = s.layout.byId.get('usage')?.node.now ?? 0;
    const here = s.view.node.unit === 'usd' && s.view.node.f ? s.view.node.now : all / 2;
    return lerp(5200, 1900, all > 0 ? Math.sqrt(clamp(here / all, 0, 1)) : 0) * (0.6 + Math.random() * 0.8);
  }
  const clear = (x, y) =>
    !large.some((b) => Math.hypot(x - b.x, y - b.y) < b.r + 2) &&
    !s.shown.some((q) => x > q.l - 3 && x < q.r + 3 && y > q.t - 3 && y < q.b + 2);

  function step(t) {
    frame = 0;
    if (quiet()) {
      stop();
      plan();
      return;
    }
    if (t - last < 15) {
      frame = requestAnimationFrame(step);
      return;
    }
    last = t;
    wipe();
    pen.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const mark = (x, y, r) => {
      b[0] = Math.min(b[0], x - r);
      b[1] = Math.min(b[1], y - r);
      b[2] = Math.max(b[2], x + r);
      b[3] = Math.max(b[3], y + r);
    };
    runs = runs.filter((q) => {
      q.t0 ??= t;
      const e = (t - q.t0) / q.ms;
      if (e >= 1.22) return false;
      const { body, back } = q;
      const up = body.twig ? body.root : body.to ? body.of : body.parent;
      const [from, to] = back ? [body, up] : [up, body];
      shown(body);
      const long = lengthOf(line);
      const u = clamp(e, 0, 1);
      const fade = e > 1 ? 1 - (e - 1) / 0.22 : 1;
      const start = (from.r + 2) / long;
      const head = lerp(start, 1 - (to.r + 2) / long, u * u * (3 - 2 * u));
      const tail = Math.max(start, head - (74 / long) * Math.min(1, u * 5) * fade);
      pen.fillStyle = body.twig
        ? s.C[`k-${body.kind}`]
        : body.to
          ? s.C[toneOf(body.to)]
          : body.depth > 2 || body.kind !== 'project'
            ? s.C[toneOf(body)]
            : s.C.acc;
      for (let i = 0; i < 10; i += 1) {
        const a0 = lerp(tail, head, i / 10);
        const a1 = lerp(tail, head, (i + 1.06) / 10);
        slice(line, back ? 1 - a0 : a0, back ? 1 - a1 : Math.min(1, a1), bit);
        if (!clear(bit[0], bit[1]) || !clear(bit[6], bit[7])) continue;
        pen.globalAlpha = ((i + 1) / 10) ** 1.5 * fade;
        pen.beginPath();
        taper(pen, bit, 1.1, 1.2);
        pen.fill();
        mark(bit[0], bit[1], 4);
        mark(bit[6], bit[7], 4);
      }
      return true;
    });
    if (b[2] > b[0]) box = b;
    if (runs.length) frame = requestAnimationFrame(step);
  }
  /** One impulse along the line of a body, now. back: from it to what it is in. */
  function fire(body, back = false) {
    large = s.sight.filter((b) => b.on && b.r > 4);
    runs.push({ body, back, ms: clamp((near(body) ? lengthOf(body.line) : body.reach * s.cam.k) * 5, 620, 1500) });
    if (!frame) frame = requestAnimationFrame(step);
  }
  function send() {
    timer = 0;
    if (!quiet() && runs.length < 2) {
      const body = pick();
      if (body && !runs.some((q) => q.body === body)) fire(body, body.twig || Math.random() < 0.35);
    }
    plan();
  }
  const plan = () => {
    if (!timer && !document.hidden && !s.calm && s.layout) timer = setTimeout(send, pause());
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    runs = [];
    wipe();
  };
  return {
    plan,
    stop,
    fire,
    off() {
      clearTimeout(timer);
      timer = 0;
      stop();
    },
    live: () => runs.length,
  };
}
