// Where everything stands on the picture people post: the team in the middle, the projects round it, and round each project what grew out of
// it (cellOf() of web/share.mjs). One scale for all of them: the area of a dot is its cost. Plain sums and no dice, so the same figures always
// give the same picture. Tested in test/share.test.mjs.
import { clamp, sum, turn, curve, swayOf, lengthOf, pointOn, TAU } from './graph-math.mjs';

/** Half the width and the height of the room under a dot for its name and its amount, in px. It is kept whether they show or not: nothing moves when names come. */
const [HALF, HIGH] = [47, 37];
/** The least radius of a dot, in px: one has to see it. */
const LEAST = 2.2;
/** What stays free between two projects, in px, the most that has room; and how much further the largest one keeps from the middle, for the signal on its arm. */
const AIR = [30, 25, 21, 17, 14, 11, 8];
const WAY = 22;
/** The room of a name as circles, under a dot of radius r at [x, y]: x, y and radius of each, one after the other. */
const under = (x, y, r) => [-HALF + 17, 0, HALF - 17].flatMap((d) => [x + d, y + r + 3 + HIGH / 2, 17]);
/** The room of the middle and its name, and the box of both. */
const HUB = [0, 0, 16, -34, 21, 14, 0, 23, 14, 34, 21, 14];
const HUB_BOX = [-48, -16, 48, 37];

/** Math.hypot is many times slower, and the steps below ask it millions of times. */
const long = (x, y) => Math.sqrt(x * x + y * y);

/**
 * One project as large as `size` says, round its own middle: { r, things: [{ id, r, x, y }], round: [x, y, r, x, …] (all that needs room), far, box }.
 * to: where its arm comes in; low: the ringed one stands lower than its project, not beside it.
 */
function grow({ node, things }, size, gap, to, low) {
  const r = Math.max(LEAST, size(node.now));
  const ringed = things.find((t) => t.alert);
  const own = ringed && { id: ringed.id, r: Math.max(LEAST, size(ringed.now)) };
  if (own) {
    // It has a name too, and the two names never touch: it stands on the outer side, so low or so far out.
    const [x, y] = !node.roomy
      ? [HALF, 0]
      : low
        ? [HALF + own.r + 7, Math.max(8, r - own.r + HIGH + 2)]
        : [HALF * 2 + 1, 6];
    const far = Math.max(1, (r + own.r + gap * 1.2) / Math.hypot(x, y));
    own.x = x * far * (Math.cos(to) > 0.2 ? -1 : 1);
    own.y = y * far;
  }
  // The free directions, from below over the left, the top and the right: not where a name or the ringed one stands, and not where the arm comes in.
  const half = node.roomy ? Math.atan2(HALF, r + 8) : 0;
  const [at, wide] = own
    ? [Math.atan2(own.y, own.x), Math.asin(Math.min(1, (own.r + 7) / Math.hypot(own.x, own.y))) + 0.12]
    : [0, 0];
  const free = Array.from({ length: 180 }, (_, i) => Math.PI / 2 + (i / 180) * TAU).filter(
    (a) =>
      Math.abs(turn(a - Math.PI / 2)) >= half &&
      Math.abs(turn(a - to)) > 0.5 &&
      !(own && Math.abs(turn(a - at)) < wide),
  );
  const list = [];
  things.filter((t) => t !== ringed).forEach((t, i) => (i % 2 ? list.unshift(t) : list.push(t))); // the large ones at the top, the small ones at the sides
  const whole = (free.length / 180) * TAU;
  let set = [];
  for (let i = 0, more = 1; i < 16; i += 1, more *= 1.15) {
    set = list.map((t, j) => {
      const q = Math.max(LEAST, size(t.now));
      const d = r + q + gap * (j % 2 ? 0.9 : 1.75) * more;
      return { id: t.id, r: q, d, need: 2 * Math.asin(Math.min(1, (q + 3) / d)) };
    });
    if (sum(set.map((t) => t.need)) <= whole * 0.94) break;
  }
  const spare = Math.max(0, whole - sum(set.map((t) => t.need))) / (set.length || 1);
  let done = 0;
  for (const t of set) {
    const a = free[clamp(Math.floor(((done + (t.need + spare) / 2) / whole) * free.length), 0, free.length - 1)] ?? 0;
    done += t.need + spare;
    t.x = Math.cos(a) * t.d;
    t.y = Math.sin(a) * t.d;
  }
  // Between a small project and its things nobody else stands: two neighbours do not grow into each other. A named one has its name for that.
  const clear = node.roomy ? r : Math.max(r, ...set.map((t) => t.d));
  if (own) set.unshift(own);
  const round = [
    0,
    0,
    clear,
    ...set.flatMap((t) => [t.x, t.y, t.r]),
    ...(node.roomy ? under(0, 0, r) : []),
    ...(own ? under(own.x, own.y, own.r) : []),
  ];
  let far = 0;
  const box = [0, 0, 0, 0];
  for (let i = 0; i < round.length; i += 3) {
    const [x, y, q] = [round[i], round[i + 1], round[i + 2]];
    far = Math.max(far, Math.hypot(x, y) + q);
    box[0] = Math.min(box[0], x - q);
    box[1] = Math.min(box[1], y - q);
    box[2] = Math.max(box[2], x + q);
    box[3] = Math.max(box[3], y + q);
  }
  return { r, things: set, round: Float64Array.from(round), far, box };
}

/**
 * Parts the projects until nobody stands on anybody, nor on the middle, nor in the way of an arm. pull: how strongly the middle draws them,
 * [across, down]; [w, h]: the room, which goes with them: the middle need not be in the middle of it; air: what stays free between two. Answers
 * whether all of it has room. A step runs hundreds of times, so its circles are flat lists of numbers.
 */
function part(cells, steps, pull, [w, h], air) {
  let left = 0;
  for (let t = 0; t <= steps; t += 1) {
    const heat = Math.max(0, 1 - t / (steps * 0.7));
    const on = t < steps ? 0.6 : 0; // the last turn only looks
    left = 0;
    const [l, u, r, b] = edges(cells);
    const [mx, my] = [(l + r) / 2, (u + b) / 2];
    for (const c of cells) {
      if (r - l > w) c.x += (Math.max(0, mx - w / 2 - c.x - c.box[0]) - Math.max(0, c.x + c.box[2] - mx - w / 2)) * on;
      if (b - u > h) c.y += (Math.max(0, my - h / 2 - c.y - c.box[1]) - Math.max(0, c.y + c.box[3] - my - h / 2)) * on;
      c.x -= c.x * pull[0] * heat;
      c.y -= c.y * pull[1] * heat;
      const { round } = c;
      if (long(c.x, c.y) < c.far + 60 + air)
        for (let i = 0; i < round.length; i += 3)
          for (let j = 0; j < HUB.length; j += 3) {
            const dx = c.x + round[i] - HUB[j];
            const dy = c.y + round[i + 1] - HUB[j + 1];
            const d = long(dx, dy) || 0.01;
            const over = HUB[j + 2] + round[i + 2] + (c === cells[0] ? air + WAY : air) - d;
            if (over > 0) {
              c.x += (dx / d) * over * on;
              c.y += (dy / d) * over * on;
              left = Math.max(left, c === cells[0] ? over - WAY : over);
            }
          }
    }
    for (let m = 0; m < cells.length; m += 1)
      for (let n = m + 1; n < cells.length; n += 1) {
        const a = cells[m];
        const b = cells[n];
        const gx = b.x - a.x;
        const gy = b.y - a.y;
        if (long(gx, gy) < a.far + b.far + air) {
          let most = 0;
          let ux = 0;
          let uy = 0;
          for (let i = 0; i < a.round.length; i += 3)
            for (let j = 0; j < b.round.length; j += 3) {
              const dx = gx + b.round[j] - a.round[i];
              const dy = gy + b.round[j + 1] - a.round[i + 1];
              const reach = a.round[i + 2] + b.round[j + 2] + air;
              if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
              const d = long(dx, dy) || 0.01;
              if (reach - d > most) {
                most = reach - d;
                ux = dx / d;
                uy = dy / d;
              }
            }
          if (most > 0) {
            const f = most * on * 0.87;
            a.x -= ux * f;
            a.y -= uy * f;
            b.x += ux * f;
            b.y += uy * f;
            left = Math.max(left, most);
          }
        }
        // The straight way of an arm keeps off what belongs to another project.
        const inside = a.x * a.x + a.y * a.y < b.x * b.x + b.y * b.y;
        const near = inside ? a : b;
        const far = inside ? b : a;
        const l = far.x * far.x + far.y * far.y || 1;
        if (Math.abs(near.x * far.y - near.y * far.x) / Math.sqrt(l) > near.far + 6) continue;
        for (let i = 0; i < near.round.length; i += 3) {
          const px = near.x + near.round[i];
          const py = near.y + near.round[i + 1];
          const u = (px * far.x + py * far.y) / l;
          if (u < 0.08 || u > 0.98) continue;
          const dx = px - far.x * u;
          const dy = py - far.y * u;
          const d = long(dx, dy) || 0.01;
          const over = near.round[i + 2] + 6 - d;
          if (over > 0) {
            const f = (over / d) * on * 0.2 * (0.6 + 0.4 * heat);
            near.x += dx * f;
            near.y += dy * f;
            far.x -= dx * f;
            far.y -= dy * f;
          }
        }
      }
  }
  const [l, u, r, b] = edges(cells);
  return left <= air * 0.25 && r - l <= w + 1 && b - u <= h + 1;
}
/** [left, top, right, bottom] of all, with the middle. */
function edges(cells) {
  const e = [...HUB_BOX];
  for (const { x, y, box } of cells) {
    e[0] = Math.min(e[0], x + box[0]);
    e[1] = Math.min(e[1], y + box[1]);
    e[2] = Math.max(e[2], x + box[2]);
    e[3] = Math.max(e[3], y + box[3]);
  }
  return e;
}

/** The least angle between two arms: the more, the more evenly they go round the middle. */
function even(cells) {
  if (!cells.length) return TAU; // a project where nothing grew: it stands alone
  const a = cells.map((c) => Math.atan2(c.y, c.x)).sort((p, q) => p - q);
  return Math.min(...a.map((v, i) => (i ? v - a[i - 1] : v + TAU - a.at(-1))));
}

/** How far an arm may bend, the straightest first. */
const BENDS = [0.12, 0.2, 0.3, 0.4, 0.5, 0.62, 0.75].flatMap((b) => [b, -b]);
/**
 * The arms from the middle, at 0, 0, to the projects: { lines, behind (how much of them runs behind something) }. Each one is of a few arcs the
 * one that runs through the least of what stands there: a name hides a line, and at a dot it looks as if the two belong together.
 */
function armsOf(cells) {
  let behind = 0;
  const lines = cells.map((c) => {
    const own = Math.sign(swayOf(c.p.node.id));
    let [least, line, hid] = [Infinity, null, 0];
    for (const bend of BENDS) {
      const cost = Math.abs(bend) * 8;
      if (cost >= least) break; // no other can be better
      const l = curve(new Array(8), 0, 0, c.x, c.y, bend * own, bend * own * 0.45);
      const step = Math.min(8, lengthOf(l) / 24);
      let bad = 0;
      for (let i = 2; i < 24 && bad + cost < least; i += 1) {
        const [x, y] = pointOn(l, i / 24);
        if (long(x - c.x, y - c.y) < c.r + 1) break;
        for (const o of cells) {
          const [gx, gy] = [x - o.x, y - o.y];
          if (long(gx, gy) > o.far + 3) continue;
          // Of its own project it keeps off the things, not off the name: that is always in the way when the project stands above.
          for (let j = o === c ? 3 : 0; j < (o === c ? o.things.length * 3 + 3 : o.round.length); j += 3) {
            const deep = o.round[j + 2] + 3 - long(gx - o.round[j], gy - o.round[j + 1]);
            if (deep > 0) bad += deep * step * (j > o.things.length * 3 ? 0.7 : 1); // the room of a name is larger than most names
          }
        }
      }
      if (bad + cost < least) {
        least = bad + cost;
        line = l;
        hid = bad;
      }
    }
    behind += hid;
    return line;
  });
  return { lines, behind };
}

/** Where all of a cell stands: { cells, lines (their arms), box, mid: [x, y] }, as large as it can be in a room of w × h px with the middle of the room at 0, 0. */
function place(graph, { w, h, large }) {
  const hub = graph.byId.get('usage');
  const projects = hub.kids.map((id) => {
    const node = graph.byId.get(id);
    return { node, things: node.kids.map((k) => graph.byId.get(k)) };
  });
  const n = projects.length;
  const least = AIR.at(-1);
  const cap = large * Math.min(1, (7 / Math.max(1, n)) ** 0.35); // of many projects none is so large: it stays calm
  const most = Math.max(
    1e-9,
    ...projects.map((p) => p.node.now),
    ...projects.flatMap((p) => p.things.map((t) => t.now)),
  );
  const gap = clamp(26 / Math.sqrt(n), 3.4, 10);
  const pull = [0.045 * Math.min(1, h / w), 0.045 * Math.min(1, w / h)];
  const still = [0, 0];
  const copy = (cells) => cells.map((c) => ({ ...c }));
  const dress = (cells, q, low) => {
    for (const c of cells)
      Object.assign(
        c,
        grow(c.p, (v) => q * Math.sqrt(Math.max(0, v) / most), gap, Math.atan2(-c.y, -c.x), low),
      );
  };
  // Of a few ways to begin, the one in which the dots can become the largest: at once as large as they may be or, where that has no room, small
  // and growing until there is no more. Where more than one of them has room for the largest dots, the one with the most air between the projects
  // and the least of its arms behind something.
  const gold = 2.39996;
  let best = null;
  for (const [from, step, low] of [
    [0.72, gold, true],
    [0.4, gold, false],
    [0.5, -gold, true],
    [0.3, -gold, false],
    [1.1, gold, true],
    [0.1, gold, false],
  ]) {
    // The largest starts low on the right, where a reader ends; each next one a golden angle further, the small ones outside.
    const begin = projects.map((p, i) => {
      const a = from + i * step;
      const d = (60 + cap) * Math.sqrt(0.6 + i * 0.55);
      return { p, x: Math.cos(a) * d, y: Math.sin(a) * d };
    });
    let cells = copy(begin);
    dress(cells, cap, low);
    let kept = part(cells, 140, pull, [w, h], least) ? { q: cap, air: least, cells } : null;
    if (!kept) cells = begin;
    for (let q = cap * 0.4, more = 1.12, bad = 0, steps = 140; bad < 3 && kept?.q !== cap; steps = 60) {
      dress(cells, q, low);
      if (part(cells, steps, steps > 100 ? pull : still, [w, h], least)) {
        bad = 0;
        kept = { q, air: least, cells: copy(cells) };
        q = Math.min(cap, q * more);
      } else if (!kept && q > cap * 0.15) q *= 0.85;
      else if (kept && more > 1.04) {
        more = 1.04;
        q = Math.min(cap, kept.q * more);
        cells = copy(kept.cells);
      } // from the last that had room, in small steps
      else bad += 1;
    }
    if (!kept) {
      best ??= { q: 0, air: 0, good: -Infinity, cells, arms: armsOf(cells) };
      continue;
    }
    if (kept.q < (best?.q ?? 0)) continue;
    for (const air of AIR) {
      const wide = copy(kept.cells);
      if (air > least && !part(wide, 120, still, [w, h], air)) continue;
      const arms = armsOf(wide);
      const good = (kept.q / cap) * 4 + Math.min(1, air / 20) + (even(wide) * n) / TAU - Math.min(2, arms.behind / 150);
      if (good > (best?.good ?? -Infinity)) best = { q: kept.q, air, good, cells: wide, arms };
      if (n > 8) break;
    }
    if (n > 14 && best.q >= cap && best.arms.behind < 120) break;
  }
  const { cells, arms } = best;
  const [l, t, r, b] = edges(cells);
  const [mx, my] = [-(l + r) / 2, -(t + b) / 2];
  return {
    cells,
    lines: arms.lines.map((v) => v.map((p, i) => p + (i % 2 ? my : mx))),
    mid: [mx, my],
    box: [l + mx, t + my, r + mx, b + my],
    q: best.q,
    air: best.air,
  };
}

/** The places of what a picture is made of, for each room: a switch, another theme or a smaller window moves nothing. */
const known = new WeakMap();

/**
 * The layout of a picture, as the painter wants it (layoutOf() of web/graph-layout.mjs). graph: cellOf(); room: { w, h, large: the radius of
 * the largest dot at most }. Answers { graph, top, all, byId, cross, box }.
 */
export function layCell(graph, room) {
  if (!known.has(graph.of)) known.set(graph.of, new Map());
  const rooms = known.get(graph.of);
  const key = `${room.w} ${room.h} ${room.large}`;
  if (!rooms.has(key)) rooms.set(key, place(graph, room));
  const {
    cells,
    lines,
    mid: [mx, my],
    box,
    q,
    air,
  } = rooms.get(key);
  const byId = new Map();
  const all = [];
  const body = (id, parent, x, y, size) => {
    const node = graph.byId.get(id);
    const o = {
      id,
      node,
      kind: node.kind,
      depth: node.depth,
      parent,
      kids: [],
      leaf: node.kind !== 'region' && node.kind !== 'project',
      hx: x,
      hy: y,
      ax: x,
      ay: y,
      span: node.kind === 'project' ? 1 : 0,
      far: 0,
      size,
      radii: { cost: size },
      line: null,
      reach: 0,
      out: 1,
      dx: 0,
      dy: 0,
    };
    byId.set(id, o);
    parent?.kids.push(o);
    if (parent) {
      o.i = all.length;
      all.push(o);
    }
    return o;
  };
  const top = body('all', null, 0, 0, 0);
  const middle = body('usage', top, mx, my, 8);
  middle.line = curve(new Array(8), 0, 0, mx, my, 0, 0);
  for (const [i, c] of cells.entries()) {
    const dot = body(c.p.node.id, middle, mx + c.x, my + c.y, c.r);
    for (const t of c.things) {
      const o = body(t.id, dot, dot.hx + t.x, dot.hy + t.y, t.r);
      o.line = curve(new Array(8), dot.hx, dot.hy, o.hx, o.hy, 0, swayOf(o.id));
    }
    dot.line = lines[i];
    dot.end = all.length;
  }
  middle.end = all.length;
  for (const o of all) {
    o.end ??= o.i + 1;
    o.reach = lengthOf(o.line);
  }
  return { graph, top, all, byId, cross: [], box, q, air };
}
