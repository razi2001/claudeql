// The drawing of the graph: dots, the lines between them like the arms of a nerve cell, the signal of a move, the names. One canvas,
// everything in one go, nothing new made while a move runs. Flat: one colour for each kind, one accent for the open place and what is
// under the pointer. survey() says where every dot is in the window now; draw() puts it on the canvas.
import { sizeOf } from './graph-data.mjs';
import { amount } from './world.mjs';
import { TAU, clamp, lerp, smooth, easeOut, lengthOf, slice, curve, taper, swayOf } from './graph-math.mjs';
import { airIn, ringsOf, within, partBoxes } from './graph-layout.mjs';
import { layTwigs } from './graph-twigs.mjs';
import { PACE, lightAt } from './graph-motion.mjs';
import { nameLight } from './graph-names.mjs';
import { PARTS } from './context-graph.mjs';

const TOKENS = [
  'bg',
  'ink',
  'strong',
  'muted',
  'faint',
  'acc',
  'acc-ink',
  'edge',
  'fibre',
  'off',
  'warn',
  'k-region',
  'k-project',
  'k-model',
  'k-skill',
  'k-server',
  'k-routine',
  'k-campaign',
  'k-person',
  'k-team',
  'k-view',
  'k-claude',
  'k-rest',
];
/** The colours of the theme, worked out by the browser on an element: a canvas does not know light-dark() or a variable. */
export function colours(el) {
  const out = {};
  el.style.setProperty('transition', 'none', 'important'); // with less motion style.css gives everything a tiny one, and it would read the old colour
  for (const name of TOKENS) {
    el.style.color = `var(--${name})`;
    out[name] = getComputedStyle(el).color;
  }
  el.style.color = '';
  el.style.removeProperty('transition');
  return out;
}
/** The colour of a body by its kind, as in the tree: a group has the one of its things. */
export const toneOf = (b) => {
  const { kind, of } = b.node;
  if (kind === 'part') return `k-${PARTS[of].tone}`;
  if (kind === 'context') return 'k-region';
  if (kind === 'others') return 'k-project';
  if (of === 'unused') return 'off';
  return kind === 'group' ? `k-${of}` : `k-${kind}`;
};

/** Whether people stand under teams there: then each team has a field, and not all of them together. */
const hasTeams = (b) => b.kids.some((k) => k.kind === 'team' && k.kids.length);

/** How far out what an open leaf is joined to stands, when its runs grow round it. */
const RINGS = 1.24;
/** The least radius of a dot in full light, in pixels. */
const LEAST = 6;
/** In a group the dot that mostly costs most is so large, and all others in proportion: beside a model of the same project every skill would be a speck. */
const LOUD = [28, 20]; // px in a wide window, in a narrow one
/** What came on top of a thing: a ring of its colour, so strong, round what it cost before, with so many pixels of the ground between. No core gets smaller than that. */
const TOP = { light: 0.7, gap: 1.5, core: 4 };
/** A name stands clear of its dot in the largest week, but no further than this from where it mostly ends. */
const ROOM = 12;
const DASH = [2.5, 2.5];
const SOLID = [];
/** How light a line is, in twelfths: lines of one strength are one stroke. */
const STEPS = 12;

/**
 * s: the state the parts of the engine share (web/graph.mjs). motion: makeMotion(); names: makeNames(), set later on `s.names`.
 * room(body) → the margins of the window there; says(body) → the words under a dot; rolled(body, words) → the same in parts while an amount rolls, else null;
 * left(body) → the part of its area a dot still has.
 * still(pen): only for a picture to share (web/share-draw.mjs), where nothing answers to a pointer: all is in full light and as large as its
 *   figure, without a field, and no line leaves a stub over a name. It draws what goes over the lines and under the dots.
 */
export function makePainter(s, pen, motion, { room, radius, says, rolled = () => null, left = () => 1, still = null }) {
  const lightOf = still ? () => 1 : lightAt;
  const a = new Float64Array(8);
  const c = new Float64Array(8);
  const disc = (x, y, r) => {
    pen.beginPath();
    pen.arc(x, y, r, 0, TAU);
  };
  /** From the plane to the window, into o. dx, dy: how far the ends are from their own places just now. */
  const project = (line, o, dx = 0, dy = 0, ex = dx, ey = dy) => {
    const { k } = s.cam;
    const x = s.cam.cx - s.cam.x * k;
    const y = s.cam.cy - s.cam.y * k;
    o[0] = (line[0] + dx) * k + x;
    o[1] = (line[1] + dy) * k + y;
    o[2] = (line[2] + dx) * k + x;
    o[3] = (line[3] + dy) * k + y;
    o[4] = (line[4] + ex) * k + x;
    o[5] = (line[5] + ey) * k + y;
    o[6] = (line[6] + ex) * k + x;
    o[7] = (line[7] + ey) * k + y;
    return o;
  };
  /** Moves a number of a body towards a value, softly; says that there is more to do while it is not there. */
  const chase = (b, key, to, dt, tau) => {
    const v = b[key] ?? to;
    if (Math.abs(to - v) < 0.01) {
      b[key] = to;
      return to;
    }
    s.moving = true;
    return (b[key] = v + (to - v) * (1 - Math.exp(-dt / tau)));
  };
  /** What the pointer is on. Only that answers: nothing else gets darker, larger or another place. */
  const overOf = () => (s.hot && !s.hot.to && !s.drag ? s.hot : null);

  /** How much larger the dots of a group are drawn while one is in it: as far as they leave each other room. px: pixels a unit. */
  const loudOf = (g, px) => {
    const usual = Math.max(...g.kids.map((q) => (q.idle ? 0 : (q.usual?.[s.key] ?? 0))));
    return usual > 0 ? Math.max(1, Math.min(LOUD[s.narrow ? 1 : 0] / (usual * px), airIn(g, s.key))) : 1;
  };
  /** Where every body is in the window now, how large and how light. ahead: as it will be at rest here, for the names of a destination. */
  function survey(dt, ahead = false) {
    s.frame += 1;
    const m = ahead ? null : s.move;
    const {
      cam,
      view,
      layout: { top, all },
    } = s;
    const { k } = cam;
    const grow = (k / s.k0) ** -0.25; // close by, a dot grows less than its room does
    const edge = room(view);
    const reach = m ? motion.radiusNow() : radius(view);
    const large = s.narrow ? 30 : 38;
    const [x0, x1] = [(m ? 0 : edge.l) - 60, s.W - (m ? 0 : edge.r) + 60];
    const over = ahead ? null : overOf();
    const aim = over && !over.twig ? over.i : -1;
    const deep = aim >= 0 && view.depth < 2 && within(over, view) ? aim : -1;
    const X = cam.cx - cam.x * k;
    const Y = cam.cy - cam.y * k;
    const half = Math.hypot(s.W, s.H) / 2;
    let n = 0;
    let inside = null; // the project whose things are looked at now, and whether one of them has light
    let lit = false;
    const closed = () => {
      if (inside) inside.dim = lit ? null : view;
    };
    for (let i = 0; i < all.length;) {
      const b = all[i];
      const up = b.parent;
      const out = m ? b.out : 1;
      let [wx, wy] = [b.hx, b.hy];
      if (up !== top) {
        if (out < 1) {
          const f = b.line;
          const v = 1 - out;
          const [p, q, r, t] = [v * v * v, 3 * v * v * out, 3 * v * out * out, out * out * out];
          wx = p * f[0] + q * f[2] + r * f[4] + t * f[6];
          wy = p * f[1] + q * f[3] + r * f[5] + t * f[7];
        }
        wx += up.dx;
        wy += up.dy;
      }
      b.dx = wx - b.hx;
      b.dy = wy - b.hy;
      const x = wx * k + X;
      const y = wy * k + Y;
      const near = (b.span * k) / reach; // 1: one is there
      const open = smooth(0.45, 0.95, near);
      const small = up === top ? 1 : up.kind === 'project' ? lerp(0.62, 1, smooth(0.25, 0.8, up.nearBy)) : up.small;
      const near1 = up.kind === 'group' && b.leaf ? smooth(0.45, 0.95, up.nearBy) : 0;
      const px = k * grow * small * (out < 1 ? out ** 0.75 : 1) * (near1 ? lerp(1, loudOf(up, k * grow), near1) : 1);
      let r = b.size * px;
      let fair = (b.usual?.[s.key] ?? b.size) * px; // as large as it mostly is, and as it is in its largest week
      let most = (b.most ?? b.size) * px;
      let shut = 0; // how much of its size does not count any more
      if (up === top) r = fair = most = 8;
      else if (b.kind === 'group' || b.kind === 'context') r = fair = most = lerp(5, 8, smooth(0.2, 0.9, near));
      else if (b.leaf) {
        const wide = Math.min(large, b.span * k * 0.3);
        r = lerp(r, wide, open);
        fair = lerp(fair, wide, open);
        most = lerp(most, wide, open);
      } else {
        // A project is a small hub once one is in it or on the way there; seen from outside it is as large as its figure, however near.
        const hub = m ? lerp(b.hub0, b.hub1, smooth(0, 0.6, m.c)) : within(view, b) ? 1 : 0;
        if (!ahead) b.hub = hub;
        shut = smooth(0.4, 0.85, near) * hub;
        const cap = s.narrow ? 34 : 60;
        r = lerp(Math.min(r, cap), 7, shut);
        fair = lerp(Math.min(fair, cap), 7, shut);
        most = lerp(Math.min(most, cap), 7, shut);
      }
      // What it cost before is a part of the dot, whatever the dot is drawn at: a small one that is lifted takes it along.
      const part = b.was == null ? 1 : lerp(b.size > 0 ? b.was / b.size : 1, 1, shut);
      // What one leaves and what one goes to never swell on the way: straight from the one size to the other.
      if (m && (b === m.from || b === m.to) && b.r1 != null)
        r = Math.min(r, lerp(b.r0 ?? b.r1, b.r1, smooth(0, 0.9, m.c)));
      if (m && b === m.from && m.src) r *= 1 + 0.1 * smooth(0.14, 0.4, m.c) * (1 - smooth(0.4, 0.78, m.c));
      const leads = i < deep && deep < b.end && b.depth > view.depth; // the one under the pointer is in it: then one sees the way there
      if (ahead) b.light = lightOf(b, view, top);
      else if (!m) b.light = chase(b, 'light', b === over || leads ? 1 : b.hid ? 0 : lightOf(b, view, top), dt, 70);
      else b.light = b.lit;
      if (!ahead && (leads || b.leads)) b.leads = leads || (!m && b.light > 0.02);
      // What one can go to is never too small to hit; what is faint stays small.
      if (!still) r = Math.max(r, LEAST * smooth(0.4, 0.95, b.light) * (out < 1 ? out : 1));
      const far = (b.shown || b.leads) && up !== top; // what one cut (what-if.mjs) or points at, and the way to it: from the usage its group is only a knot
      if (far && b.kind === 'group' && b !== over) r = lerp(1.8, r, smooth(0.25, 0.8, up.nearBy));
      // What is in a small project speaks up when one comes near.
      b.voice =
        b.depth < 3 || far ? 1 : b.depth === 3 ? lerp(up.weight ?? 1, 1, smooth(0.2, 0.6, up.nearBy)) : up.voice;
      b.small = small;
      b.x = x;
      b.y = y;
      b.r = r;
      let back = b.was > 0 && !(b.size > 0) ? Math.max(r, b.was * px) : r * part;
      // One that shrank to nearly nothing is lifted, and the line where it was is not: it would go round its neighbours, and send the name after it.
      if (part > 1 && r <= LEAST) back = Math.min(back, Math.max(r + 3, b.was * px));
      b.back1 = Math.abs(back - r) < 0.3 ? r : back;
      b.fair = Math.max(fair, r > LEAST ? 0 : r);
      b.q = Math.max(r, b.back1, Math.min(most, fair + ROOM)); // where its name begins: the same in every week
      b.nearBy = near;
      b.open = open;
      b.seen = s.frame;
      b.on = x > x0 - r && x < x1 + r && y > -60 - r && y < s.H + 60 + r;
      s.sight[n] = b;
      n += 1;
      if (b.depth > 2) lit ||= b.light > 0.01 || Boolean(b.shown || b.leads);
      else {
        closed();
        [inside, lit] = [b.depth === 2 ? b : null, Boolean(m || ahead)];
        // From here nothing in this project has light, and nobody points into it: a large company has thousands of such things.
        if (inside && !lit && b.dim === view && !(i < aim && aim < b.end)) {
          inside = null;
          i = b.end;
          continue;
        }
      }
      // All that is in it is out of sight with it.
      i = b.on || Math.hypot(b.ax * k + X - (x0 + x1) / 2, b.ay * k + Y - s.H / 2) < b.far * k + half ? i + 1 : b.end;
    }
    closed();
    s.sight.length = n;
    ringed(m, k);
    budded(m, dt, ahead);
  }
  /** The rings round an open leaf: what it is joined to. They fold in while one comes or goes. */
  function ringed(m, k) {
    s.rings.length = 0;
    const other = m ? (m.to !== s.view ? m.to : m.from !== s.view ? m.from : null) : null;
    for (const b of [s.view, other]) {
      const moves = m && m.kind !== 'cam';
      if (!b?.leaf || b.seen !== s.frame || (b.open < 0.02 && !moves)) continue;
      const list = ringsOf(s.layout, b);
      const far = b.span * k;
      // In a low, wide room (a phone on its side) they stand along its width.
      const { l, r } = room(b);
      const wide = Math.max(far, Math.min(far * 2.8, (s.W - l - r) / 2 - 130, 240));
      const all = !moves ? 1 : b === m.to ? smooth(0.34, 0.97, m.c) : 1 - smooth(0.02, 0.42, m.c);
      const light = (moves ? 1 : smooth(0.5, 0.95, b.open)) * b.light;
      list.forEach((f, i) => {
        const g = clamp(all * 1.45 - (0.45 * i) / Math.max(1, list.length - 1), 0, 1);
        f.sway ??= swayOf(f.name);
        // Two that read the same (a skill and the campaign on it) say what they are.
        f.says ??= f.now
          ? amount(f.now, 'usd')
          : f.to.kind === b.kind && sizeOf(f.to.node, s.lens) > 0
            ? says(f.to)
            : [b, ...list].some(
                  (x) => x !== f && (x.to ? x.name : x.node.label) === f.name && (x.to ?? x).kind !== f.to.kind,
                )
              ? f.to.kind
              : '';
        const [out, down] = b.twigs ? [RINGS, RINGS] : [s.narrow ? 0.94 : 1, 0.92]; // round its runs they stand further out
        f.line = curve(
          f.line ?? new Float64Array(8),
          b.x,
          b.y,
          b.x + f.rx * wide * out,
          b.y + f.ry * far * down,
          f.sway * 1.4,
          f.sway,
        );
        if (g < 1) slice(f.line, 0, g, f.line);
        f.of = b;
        f.grown = g;
        f.arm = light;
        f.light = light * smooth(0, 0.45, g);
        f.r = f.now ? Math.max(3.5, Math.min(26, far * 0.16) * f.size) : 6;
        f.x = f.line[6];
        f.y = f.line[7];
        f.seen = s.frame;
        s.rings.push(f);
      });
    }
  }

  /**
   * What grows round an open leaf (graph-twigs.mjs): runs on arms of its own, answers in their groups. In a move they fold in and grow out with
   * it; when the server answers late, they grow while one looks. Every one keeps its object, so that the pointer finds it again.
   */
  function budded(m, dt, ahead) {
    s.twigs.length = 0;
    const other = m ? (m.to !== s.view ? m.to : m.from !== s.view ? m.from : null) : null;
    for (const b of [s.view, other]) {
      const grown = b?.twigs;
      const moves = m && m.kind !== 'cam';
      if (!grown || b.seen !== s.frame || (b.open < 0.02 && !moves)) continue;
      const edge = room(b);
      const [w, h] = [s.W - edge.l - edge.r, s.H - edge.t - edge.b];
      const far = Math.max(60, Math.min(w, h) / 2 - 20);
      const key = `${Math.round(w)} ${Math.round(h)}`;
      if (grown.key !== key) {
        grown.key = key;
        const wide = Math.max(far, Math.min(far * 2.8, w / 2 - 130, 240));
        const line = b.line ?? [0, 0, 0, 0, -1, 0, 0, 0];
        layTwigs(grown.groups, {
          w,
          h,
          narrow: s.narrow,
          r: Math.min(s.narrow ? 30 : 38, far * 0.3),
          rings: ringsOf(s.layout, b).map((f) => ({ x: f.rx * wide * RINGS, y: f.ry * far * RINGS })),
          up: Math.atan2(line[5] - line[7], line[4] - line[6]),
        });
      }
      const own = ahead ? 1 : chase(grown, 'grow', 1, dt, 260);
      const all = own * (!moves ? 1 : b === m.to ? smooth(0.3, 1, m.c) : 1 - smooth(0.02, 0.42, m.c));
      const light = (moves ? 1 : smooth(0.5, 0.95, b.open)) * b.light;
      const near = Math.min(1.2, (b.span * s.cam.k) / far);
      const count = Math.max(1, grown.groups.reduce((n, g) => n + g.twigs.length, 0) - 1);
      let nth = 0;
      /** Grows one from its root to its place, dx and dy further: g of the way. */
      const bud = (f, root, dx, dy, g) => {
        const { x, y } = root;
        f.sway ??= swayOf(f.id);
        f.line = curve(f.line ?? new Float64Array(8), x, y, x + dx * near, y + dy * near, f.sway * 1.6, f.sway * 1.5);
        if (g < 1) slice(f.line, 0, g, f.line);
        f.twig = true;
        f.on = true;
        f.of = b;
        f.root = root;
        f.grown = g;
        f.arm = light;
        f.light = light * smooth(0, 0.4, g);
        f.x = f.line[6];
        f.y = f.line[7];
        f.seen = s.frame;
        s.twigs.push(f);
      };
      for (const g of grown.groups) {
        const hub = Boolean(g.label);
        if (hub) {
          g.hub = true;
          g.name = g.label;
          bud(g, b, g.dx, g.dy, smooth(0, 0.55, all));
          const [px, py] = s.narrow ? [15, 13] : [34, 26];
          const [x, y] = [b.x + ((g.box.x0 + g.box.x1) / 2) * near, b.y + ((g.box.y0 + g.box.y1) / 2) * near];
          const [wide, high] = [((g.box.x1 - g.box.x0) / 2) * near + px, ((g.box.y1 - g.box.y0) / 2) * near + py];
          g.area = { x0: x - wide, y0: y - high - 30, x1: x + wide, y1: y + high }; // over the dots stands its name
          g.head = { x, y: g.area.y0 + 8 };
        }
        for (const t of g.twigs) {
          const v = smooth(0, 1, all * 1.75 - (0.5 * nth) / count - (hub ? 0.25 : 0));
          nth += 1;
          if (hub) bud(t, g, t.dx - g.dx, t.dy - g.dy, v);
          else bud(t, b, t.dx, t.dy, v);
        }
      }
    }
  }

  // ---------- the lines ----------
  /** A line to what one is in, or from there to another of its things, that would leave the picture: it leads to nothing one sees, and the crumbs say where one is. */
  const loose = (b) => {
    const { view, layout } = s;
    const up = b.parent;
    if (still || up === layout.top || up === view || !within(view, up)) return false;
    const edge = room(view);
    const by = s.narrow ? 40 : 0; // at the edge of a phone a dot has no room for its name
    const seen = (q) =>
      q.seen === s.frame && q.x > edge.l + by && q.x < s.W - edge.r - by && q.y > edge.t && q.y < s.H - edge.b;
    return !seen(b) || !seen(up);
  };
  // Buckets of lines by strength: arms under the pointer, arms, joins under the pointer, joins, who works where.
  const buckets = Array.from({ length: 5 * (STEPS + 1) }, () => ({ l: [], n: 0 }));
  const drop = (group, o, x) => {
    const b = buckets[group * (STEPS + 1) + Math.min(STEPS, Math.round(o * STEPS))];
    b.l[b.n] = x;
    b.n += 1;
  };
  function lines(over, dt) {
    const {
      C,
      view,
      move: m,
      layout: { top, cross },
    } = s;
    const arms = m ? lerp(motion.between('arms'), 1, m.kin * 0.8) : view.leaf ? 0.35 : 1;
    const joins = 0; // who is joined to what shows for the one under the pointer, and in the lens People
    for (const b of buckets) b.n = 0;
    for (const b of s.sight) {
      const up = b.parent;
      if (up === top || (!b.on && !up.on && up.seen !== s.frame)) continue;
      if (b.node.ghost || up.node.ghost) continue; // tied to nothing: it was never used
      const hot = b === over || (b.leads && b.depth > 2);
      // At rest only: in a move the signal runs on it.
      const gone = chase(b, 'loose', !m && loose(b) ? 1 : 0, dt, 90);
      const o =
        Math.min(b.light, up.light) *
        (b !== view && !hot ? arms : 1) *
        (b.depth > 3 ? lerp(0.62, 1, smooth(0.2, 0.7, up.parent.nearBy)) : 1) *
        (hot ? 1 : b.voice) *
        (1 - (b.alone ?? 0)) *
        (hot ? 1 : 1 - gone);
      if (o >= 0.03) drop(hot ? 0 : 1, o, b);
    }
    for (const x of cross) {
      if (x.a.seen !== s.frame || x.b.seen !== s.frame || (!x.a.on && !x.b.on)) continue;
      const hot = over && (over === x.a || over === x.b);
      const works = s.lens === 'people' && x.kind === 'works';
      const o = Math.min(x.a.light, x.b.light) * (hot || x.kind === 'in' ? 1 : works ? 0.8 : joins); // who is in two teams
      if (o >= 0.03) drop(hot ? 2 : works ? 4 : 3, o, x);
    }
    for (let j = buckets.length - 1; j >= 0; j -= 1) {
      const bucket = buckets[j];
      if (!bucket.n) continue;
      const group = Math.floor(j / (STEPS + 1));
      pen.globalAlpha = Math.min(1, (j % (STEPS + 1)) / STEPS) * (group === 0 || group === 2 ? 0.8 : 1);
      pen.beginPath();
      if (group > 1) {
        pen.lineWidth = 0.8;
        pen.strokeStyle = group === 2 ? C.acc : group === 4 ? C['k-person'] : C.edge;
        for (let i = 0; i < bucket.n; i += 1) {
          const x = bucket.l[i];
          const q = project(x.line, a, x.a.dx, x.a.dy, x.b.dx, x.b.dy);
          pen.moveTo(q[0], q[1]);
          pen.bezierCurveTo(q[2], q[3], q[4], q[5], q[6], q[7]);
        }
        pen.stroke();
      } else {
        pen.fillStyle = group === 0 ? C.acc : C.fibre;
        for (let i = 0; i < bucket.n; i += 1) {
          const b = bucket.l[i];
          project(b.line, a, b.parent.dx, b.parent.dy);
          if (m && b.out < 1) slice(a, 0, b.out, a);
          taper(pen, a, clamp(0.72 + Math.max(b.r, b.parent.r * 0.5) * 0.035, 0.72, 1.75), 0.27);
        }
        pen.fill();
      }
    }
    pen.lineWidth = 1;
  }
  // ---------- the ground under what belongs together ----------
  /** Between an ellipse and a rectangle: it has room for what stands in its corners. */
  function soft(x, y, a, b) {
    const [u, v] = [a * 0.8, b * 0.8];
    pen.moveTo(x + a, y);
    pen.bezierCurveTo(x + a, y + v, x + u, y + b, x, y + b);
    pen.bezierCurveTo(x - u, y + b, x - a, y + v, x - a, y);
    pen.bezierCurveTo(x - a, y - v, x - u, y - b, x, y - b);
    pen.bezierCurveTo(x + u, y - b, x + a, y - v, x + a, y);
  }
  /** Which bodies stand on a field of their own: the regions of the whole, the kinds of a project, the teams with somebody in them, and the one that is open. */
  const hasField = (b) => {
    const {
      view,
      layout: { top },
    } = s;
    return still
      ? false
      : b.kind === 'group'
        ? view === b.parent || view === b
        : b.kind === 'context' && b.depth > 1
          ? view === b
          : b.kind === 'team'
            ? b.kids.length > 0 && (view === b.parent || view === b)
            : b.depth === 1 && (view === top || (view === b && !hasTeams(b)));
  };
  /** The box of the dots of a body as they are drawn now: { x0, y0, x1, y1, v }. */
  function coreOf(b, v) {
    const { ghost } = b.node;
    let [x0, y0, x1, y1] = ghost ? [Infinity, Infinity, -Infinity, -Infinity] : [b.x, b.y, b.x, b.y];
    for (const k of b.kids) {
      if (k.seen !== s.frame || k.node.ghost) continue;
      const w = Math.min(1, k.light * 2);
      const [x, y, r] = [b.x + (k.x - b.x) * w, b.y + (k.y - b.y) * w, k.r * w];
      x0 = Math.min(x0, x - r);
      y0 = Math.min(y0, y - r);
      x1 = Math.max(x1, x + r);
      y1 = Math.max(y1, y + r);
    }
    // It has no dot of its own in the middle; its name stands over what it holds.
    if (ghost) return x0 < x1 ? { x0, y0: y0 - 24, x1, y1, v } : { x0: b.x, y0: b.y, x1: b.x, y1: b.y, v };
    // Among many people the name of their team stands over them (graph-names.mjs).
    return { x0, y0: b.kind === 'team' && b.kids.length > 3 && s.view !== b ? y0 - 24 : y0, x1, y1, v };
  }
  /** With the air round them; under a dot stands its name. */
  const part = (boxes) => (s.narrow ? partBoxes(boxes, 30, 26, 16) : partBoxes(boxes, 62, 48, 16));
  /** The fields there are at rest here, for the names: [{ body, core (the box of its dots), box }]. */
  function fieldBoxes() {
    const l = s.sight.filter((b) => hasField(b) && b.light > 0.3);
    const cores = l.map((b) => coreOf(b, 1));
    return part(cores).map((box, j) => ({ body: l[j], core: cores[j], box }));
  }
  /** A soft field under a region, or under a kind in a project: it holds the dots together and says by its colour what they are. A click in it
      opens it (graph-hand.mjs), so no two lie over each other. */
  function fields(dt) {
    const { C, fields: list } = s;
    list.length = 0;
    for (const b of s.sight) {
      if (!['group', 'context', 'team'].includes(b.kind) && b.depth !== 1) continue;
      // Who stands in a context has nothing to do with where it hangs: that line would go through all its parts.
      if (b.kind === 'context') b.alone = chase(b, 'alone', within(s.view, b) ? 1 : 0, dt, 90);
      const v = chase(b, 'field', hasField(b) ? 1 : 0, dt, 90) * b.light;
      if (v < 0.02) continue;
      b.box = coreOf(b, v);
      list.push(b);
    }
    part(list.map((b) => b.box)).forEach((box, i) => {
      const b = list[i];
      // At rest it goes round its names too (graph-names.mjs).
      ['x0', 'y0', 'x1', 'y1'].forEach((k, j) => {
        box[k] += chase(b, `hold${k}`, s.move ? 0 : (b.holds?.[j] ?? 0), dt, 90);
      });
      const { x0, y0, x1, y1, v } = (b.box = box);
      if (b.node.ghost) {
        // What was never used is not in the head: a dashed line holds it together.
        pen.strokeStyle = C.off;
        pen.globalAlpha = v;
        pen.setLineDash(DASH);
        pen.beginPath();
        soft((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2);
        pen.stroke();
        pen.setLineDash(SOLID);
        return;
      }
      pen.fillStyle =
        C[
          b.id === 'usage'
            ? 'k-project'
            : b.id === 'campaigns'
              ? 'k-campaign'
              : b.id === 'team'
                ? 'k-person'
                : b.id === 'views'
                  ? 'k-view'
                  : toneOf(b)
        ];
      pen.globalAlpha = 0.085 * v;
      pen.beginPath();
      soft((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2);
      pen.fill();
    });
    // Low over the sheet of a phone, a project one is not in can stand where the open one has its skills: there it would read as one of them.
    const covers = ({ x0, y0, x1, y1 }, b) => b.x > x0 && b.x < x1 && b.y > y0 && b.y < y1;
    for (const b of s.sight)
      if (b.depth === 2) b.hid = !s.move && !within(s.view, b) && list.some((f) => !within(b, f) && covers(f.box, b));
    for (const { hub, area, kind, light, grown } of s.twigs) {
      if (!hub) continue;
      const q = smooth(0.3, 1, grown);
      pen.fillStyle = C[`k-${kind}`];
      pen.globalAlpha = 0.085 * light * q;
      pen.beginPath();
      soft(
        (area.x0 + area.x1) / 2,
        (area.y0 + area.y1) / 2,
        ((area.x1 - area.x0) / 2) * lerp(0.6, 1, q),
        ((area.y1 - area.y0) / 2) * lerp(0.6, 1, q),
      );
      pen.fill();
    }
    pen.globalAlpha = 1;
  }
  /** The arms of what grows round an open leaf; its dots come with the others. */
  function arms() {
    if (!s.twigs.length) return;
    const { C, hot } = s;
    for (const f of s.twigs) {
      if (f.grown < 0.01) continue;
      pen.fillStyle = f === hot ? C.acc : C.fibre;
      pen.globalAlpha = f.arm;
      pen.beginPath();
      taper(pen, f.line, f.hub ? 1.3 : 0.9, 0.27);
      pen.fill();
    }
    pen.globalAlpha = 1;
  }
  function twigs() {
    const { C, hot } = s;
    for (const f of s.twigs) {
      const r = f.r * lerp(0.5, 1, f.grown);
      if (f.light < 0.02) continue;
      pen.globalAlpha = 1;
      pen.fillStyle = C.bg;
      disc(f.x, f.y, r + 1);
      pen.fill();
      pen.globalAlpha = f.light;
      pen.fillStyle = f === hot ? C.acc : C[`k-${f.kind}`];
      disc(f.x, f.y, r);
      pen.fill();
      if (f === hot) {
        pen.strokeStyle = C.acc;
        pen.lineWidth = 1.5;
        disc(f.x, f.y, r + 3);
        pen.stroke();
      }
    }
    pen.globalAlpha = 1;
    pen.lineWidth = 1;
  }
  function rings() {
    if (!s.rings.length) return;
    const { C } = s;
    pen.fillStyle = C.fibre;
    for (const f of s.rings)
      if (f.grown > 0.01) {
        pen.globalAlpha = f.arm;
        pen.beginPath();
        taper(pen, f.line, 1.3, 0.3);
        pen.fill();
      }
    if (s.hot?.to) {
      const q = s.hot.line;
      pen.strokeStyle = C.acc;
      pen.globalAlpha = 1;
      pen.beginPath();
      pen.moveTo(q[0], q[1]);
      pen.bezierCurveTo(q[2], q[3], q[4], q[5], q[6], q[7]);
      pen.stroke();
    }
    for (const f of s.rings) {
      if (f.light < 0.02) continue;
      const [tone, hot] = [C[toneOf(f.to)], s.hot === f];
      pen.globalAlpha = f.light;
      pen.fillStyle = f.now ? tone : C.bg;
      disc(f.x, f.y, lerp(3, f.r, f.grown));
      pen.fill();
      if (f.now && !hot) continue;
      if (f.now) disc(f.x, f.y, f.r + 3);
      pen.lineWidth = 1.5;
      pen.strokeStyle = hot ? C.acc : tone;
      pen.stroke();
    }
    pen.lineWidth = 1;
  }

  // ---------- the signal of a move ----------
  /** A short bright thread on one line, from ua to ub (its head). behind: how far its head is behind the head of the whole, of `whole` px. */
  function thread(line, ua, ub, long, behind, whole, colour, alpha, width) {
    const n = Math.max(1, Math.round(long / 9));
    pen.fillStyle = colour;
    for (let i = 0; i < n; i += 1) {
      const t = 1 - (behind + long * (1 - (i + 0.5) / n)) / whole;
      if (t <= 0) continue;
      slice(line, lerp(ua, ub, i / n), lerp(ua, ub, Math.min(1, (i + 1.06) / n)), c);
      const h = (width * (0.22 + 0.78 * t)) / 2;
      pen.globalAlpha = alpha * t ** 1.7;
      pen.beginPath();
      taper(pen, c, h, h);
      pen.fill();
    }
  }
  /** The signal on the real lines, and the way that it has come, warm for a while. */
  function signal() {
    const { move: m, C } = s;
    if (!m?.ways.length) return;
    const long = s.narrow ? 90 : 150;
    const colour = C['acc-ink'];
    const end = smooth(0.8, 0.97, m.c);
    const trace = 0.55 * smooth(0.02, 0.2, m.c) * (1 - smooth(0.72, 1, m.c));
    const rise = smooth(0, 0.08, m.c);
    for (const w of m.ways) {
      if (w.x <= 0) continue;
      const x = w.x * w.sum;
      let i = 0;
      while (i < w.steps.length - 1 && x > w.steps[i].at + w.steps[i].w) i += 1;
      const here = w.steps[i];
      const u = clamp(here.from + ((1 - here.from) * (x - here.at)) / here.w, 0, 1);
      if (trace > 0.01) {
        pen.fillStyle = C.acc;
        pen.globalAlpha = trace;
        pen.beginPath();
        for (let j = 0; j <= i; j += 1) {
          const e = w.steps[j];
          const b = j < i ? 1 : u;
          if (b <= e.from) continue;
          project(e.of.line, a);
          slice(a, e.back ? 1 - b : e.from, e.back ? 1 - e.from : b, c);
          taper(pen, c, 0.8, 0.8);
        }
        pen.fill();
      }
      if (end >= 1) continue;
      let left = long * (1 - end);
      let behind = 0;
      let head = u;
      const whole = left;
      for (let j = i; j >= 0 && left > 1; j -= 1) {
        const e = w.steps[j];
        project(e.of.line, a);
        const px = Math.max(1, lengthOf(a));
        const tail = Math.max(e.from, head - left / px);
        const part = (head - tail) * px;
        if (part > 0.3)
          thread(a, e.back ? 1 - tail : tail, e.back ? 1 - head : head, part, behind, whole, colour, rise, 2.8);
        left -= part;
        behind += part;
        if (tail > e.from) break;
        head = 1;
      }
      const t = here.back ? 1 - u : u;
      project(here.of.line, a);
      slice(a, t, t, c);
      pen.globalAlpha = rise * (1 - end);
      pen.fillStyle = colour;
      disc(c[0], c[1], 2.3);
      pen.fill();
    }
    // What folds or opens has a small light at its tip.
    for (const b of s.sight) {
      if (!b.job || !b.on || b.depth - (b.job === 1 ? m.src : m.dst).depth > 2) continue;
      const v = b.done * (1 - b.done) * 4;
      const px = b.reach * s.cam.k;
      if (v < 0.04 || b.out * px < 12) continue;
      project(b.line, a, b.parent.dx, b.parent.dy);
      const from = Math.max(0, b.out - 40 / px);
      thread(a, from, b.out, (b.out - from) * px, 0, 40, C[toneOf(b)], v * 0.8 * b.light, 1.8);
    }
  }
  /** The bodies on the way brighten; the one that lets go closes a ring, the one that is reached opens one; the one one left keeps a mark. */
  function fires() {
    const { move: m, C, mark } = s;
    if (mark.body?.seen === s.frame) {
      const b = mark.body;
      const v = (m?.kind === 'out' && m.from === b ? smooth(0.45, 0.75, m.c) : 1) * (1 - mark.t / PACE.mark) ** 1.4;
      if (v > 0.01) {
        pen.strokeStyle = pen.fillStyle = C.acc;
        pen.globalAlpha = v * 0.15;
        disc(b.x, b.y, b.r);
        pen.fill();
        pen.globalAlpha = v * 0.85;
        pen.lineWidth = 1.3;
        disc(b.x, b.y, b.r + 4.5);
        pen.stroke();
      }
    }
    if (m && m.kind !== 'cam') {
      pen.fillStyle = pen.strokeStyle = C['acc-ink'];
      for (const w of m.ways)
        for (let j = 0; j < w.steps.length - 1; j += 1) {
          const e = w.steps[j];
          const q = w.x - (e.at + e.w) / w.sum;
          if (e.b.seen !== s.frame || q < -0.03 || q > 0.2) continue;
          const v = q < 0 ? 1 + q / 0.03 : 1 - q / 0.2;
          pen.globalAlpha = v * lerp(1, 0.22, smooth(6, 12, e.b.r));
          disc(e.b.x, e.b.y, e.b.r);
          pen.fill();
          if (e.b.r > 8) {
            pen.globalAlpha = v * 0.9;
            pen.lineWidth = 1.4;
            disc(e.b.x, e.b.y, e.b.r + 2.8);
            pen.stroke();
          }
        }
      if (m.src && m.from.seen === s.frame) {
        const q = clamp((m.c - 0.08) / (m.kind === 'out' ? 0.44 : 0.3), 0, 1);
        if (q > 0 && q < 1) {
          pen.lineWidth = lerp(0.6, 1.6, q);
          pen.globalAlpha = Math.sin(q * Math.PI) ** 0.8 * 0.75;
          disc(m.from.x, m.from.y, m.from.r + 3 + (1 - q) ** 2 * 26);
          pen.stroke();
        }
      }
      const at = PACE.signal[m.kind][1] - 0.03;
      const q = clamp((m.c - at) / (0.995 - at), 0, 1);
      if (q > 0 && q < 1)
        for (const b of m.to === s.layout.top ? s.layout.top.kids.filter((x) => x !== m.src) : [m.to]) {
          if (!b || b.seen !== s.frame) continue;
          pen.lineWidth = lerp(1.7, 0.5, easeOut(q));
          pen.globalAlpha = (1 - q) * 0.9;
          disc(b.x, b.y, b.r + 2 + easeOut(q) * clamp(b.r * 0.5, 11, 17));
          pen.stroke();
        }
    }
    pen.lineWidth = 1;
    pen.globalAlpha = 1;
  }

  // ---------- the dots ----------
  const isHollow = (b) =>
    b.node.hollow || (b.depth > 1 && !['group', 'team'].includes(b.kind) && !(sizeOf(b.node, s.lens) > 0));
  /** Who is not in this period any more gets smaller where it stood, and its line and its name go with it. */
  function gone() {
    const { C, cam } = s;
    for (const f of s.gone) {
      const o = f.light * (1 - smooth(0.2, 1, f.q));
      f.x = (f.hx - cam.x) * cam.k + cam.cx;
      f.y = (f.hy - cam.y) * cam.k + cam.cy;
      if (o < 0.02) continue;
      if (f.line) {
        pen.globalAlpha = o * (f.voice ?? 1);
        pen.fillStyle = C.fibre;
        pen.beginPath();
        taper(pen, project(f.line, a), 0.72, 0.27);
        pen.fill();
      }
      pen.globalAlpha = o;
      pen.fillStyle = C[toneOf(f)];
      disc(f.x, f.y, f.r * (1 - f.q));
      pen.fill();
    }
    pen.globalAlpha = 1;
  }
  function dots(dt) {
    const { C, move: m, view, hot } = s;
    gone();
    for (const b of s.sight) {
      if (!b.on || b.node.ghost) continue;
      const { x, y, r } = b;
      let o = b.light * smooth(0.25, 1, r) * (b === hot ? 1 : b.voice);
      if (b === view.parent) o *= 1 - (view.loose ?? 0); // it goes with its line
      if (r < 7 && b !== view && !b.tell)
        for (const q of s.shown)
          if (q.lax && (r <= 3.4 || q.lax > 1) && x > q.l && x < q.r && y > q.t && y < q.b) o *= 1 - q.light;
      if (o < 0.02) continue;
      const pointed = b === hot && r < 10;
      // The open place is violet, unless it is a leaf: that one is large, and keeps the colour of its kind.
      const violet = (b.violet = b.leaf
        ? 0
        : m
          ? b === (m.to ?? m.from)
            ? Math.max(b.violet0, smooth(0.8, 0.92, m.c))
            : b.violet0 * (1 - smooth(0.1, 0.4, m.c))
          : b === view
            ? 1
            : 0);
      pen.globalAlpha = 1;
      if (r > 3) {
        pen.fillStyle = C.bg;
        disc(x, y, r + (r > 5 ? 1.5 : 1));
        pen.fill();
      }
      pen.globalAlpha = o;
      const colour = pointed || violet >= 1 ? C.acc : C[toneOf(b)];
      // What one cut is gone from the dot (what-if.mjs), and a dashed line says how large it was. A project one is in has no size to lose.
      const part = b.leaf || b.kind === 'project' ? lerp(left(b), 1, b.leaf ? 0 : (b.hub ?? 0)) : 1;
      if (part < 0.995) {
        const core = r * Math.sqrt(part);
        if (core > 0.5) {
          pen.fillStyle = colour;
          disc(x, y, core);
          pen.fill();
        }
        pen.strokeStyle = colour;
        pen.lineWidth = 1.25;
        pen.setLineDash(DASH);
        disc(x, y, Math.max(2, r - 0.6));
        pen.stroke();
        pen.setLineDash(SOLID);
      } else {
        const empty = chase(b, 'empty', isHollow(b) ? 1 : 0, dt, 90);
        const back = b.back1 ?? r;
        if (empty < 1) {
          pen.fillStyle = colour;
          pen.globalAlpha = o * (1 - empty);
          const core = Math.max(TOP.core, back);
          const over = r - core;
          if (over > 0.3) {
            // What it cost before is solid, and what came on top is a ring round it: together they are as large as it is now.
            disc(x, y, core);
            pen.fill();
            pen.globalAlpha *= TOP.light;
            disc(x, y, r);
            pen.arc(x, y, core + Math.min(TOP.gap, over / 2), 0, TAU, true);
            pen.fill();
          } else {
            disc(x, y, r);
            pen.fill();
          }
          if (violet > 0 && violet < 1) {
            pen.fillStyle = C.acc;
            pen.globalAlpha = o * violet;
            pen.fill();
          }
        }
        if (empty > 0) {
          pen.globalAlpha = o * empty;
          pen.strokeStyle = pointed ? C.acc : C.off;
          pen.lineWidth = r > 3 ? 1.5 : 1;
          disc(x, y, Math.max(0.8, r - 0.7));
          pen.stroke();
        }
        if (back > r + 0.6) {
          // It shrank: a fine line where it was.
          pen.globalAlpha = o * 0.6 * smooth(0.6, 1.6, back - r);
          pen.strokeStyle = C[toneOf(b)];
          pen.lineWidth = 1.25;
          disc(x, y, back);
          pen.stroke();
        }
      }
      if (b === hot && !pointed) {
        pen.globalAlpha = o;
        pen.strokeStyle = C.acc;
        pen.lineWidth = 2;
        disc(x, y, Math.max(r, b.back1 ?? r) + 3);
        pen.stroke();
      }
      if (b.node.alert) {
        // A warning is a small dot at its shoulder.
        const [d, w] = [r * 0.74, clamp(r * 0.45, 2.5, 4.25)];
        pen.globalAlpha = o;
        pen.fillStyle = C.bg;
        disc(x + d, y - d, w + 1.75);
        pen.fill();
        pen.fillStyle = C.warn;
        disc(x + d, y - d, w);
        pen.fill();
      }
      pen.lineWidth = 1;
    }
  }

  // ---------- the names ----------
  /** A line stops short of a name, so that nothing ever runs through a word. */
  function plates(dt) {
    const m = s.move;
    pen.fillStyle = s.C.bg;
    for (const q of s.shown) {
      if (!m) q.light = chase(q.body, 'named', 1, dt, 50);
      const o = nameLight(q);
      if (o < 0.02 || q.top) continue;
      const w = (m ? q.wnNow : q.wn) / 2 + 3;
      pen.globalAlpha = o;
      pen.beginPath();
      pen.roundRect(q.cx - w, q.t + 1, w * 2, 16, 5);
      if (still) {
        const { x, y, r, depth } = q.body;
        const v = depth > 1 ? r * 0.6 + 4 : 5;
        pen.moveTo(x - v, y + r * 0.75);
        pen.lineTo(x + v, y + r * 0.75);
        pen.lineTo(x + (depth > 1 ? w : v), q.t + 6);
        pen.lineTo(x - (depth > 1 ? w : v), q.t + 6);
        pen.closePath();
      }
      if (q.says && !(m && q.says0 !== q.says)) {
        const v = q.ws / 2 + 3;
        pen.roundRect(q.cx - v, q.t + 16, v * 2, 16, 5);
      }
      pen.fill();
    }
  }
  const fonts = new Map();
  const type = (weight, size) => {
    const key = weight * 1000 + Math.round(size * 10);
    if (!fonts.has(key)) fonts.set(key, `${weight} ${Math.round(size * 10) / 10}px ${s.font}`);
    return fonts.get(key);
  };
  /** The halo round a word is drawn once and kept as a picture: Safari takes twenty times as long for one as for the word, half of every frame. */
  const halos = new Map();
  let haloOf = '';
  function halo(words, x, y, weight, size) {
    const px = Math.ceil(size);
    const key = `${weight} ${px} ${words}`;
    let h = halos.get(key);
    if (!h) {
      const [w, up, down] = [Math.ceil(s.width(words, px, weight)) + 8, px + 6, Math.ceil(px / 2) + 4];
      const c = document.createElement('canvas');
      c.width = Math.ceil(w * s.dpr);
      c.height = Math.ceil((up + down) * s.dpr);
      const own = c.getContext('2d');
      own.scale(s.dpr, s.dpr);
      own.font = type(weight, px);
      own.textAlign = 'center';
      own.lineJoin = 'round';
      own.lineWidth = 4;
      own.strokeStyle = s.C.bg;
      own.strokeText(words, w / 2, up);
      halos.set(key, (h = { c, x: w / 2, y: up, w: c.width / s.dpr, h: c.height / s.dpr }));
    }
    const k = size / px;
    pen.drawImage(h.c, x - h.x * k, y - h.y * k, h.w * k, h.h * k);
  }
  /** like: the words whose halo it has, when it changes in every frame (one more picture each time would be half of the frame). */
  const text = (words, x, y, colour, alpha, weight, size, like = words) => {
    if (!words || alpha < 0.02) return;
    pen.globalAlpha = alpha;
    halo(like, x, y, weight, size);
    pen.font = type(weight, size);
    pen.fillStyle = colour;
    pen.fillText(words, x, y);
  };
  function say() {
    const { C, move: m, hot } = s;
    pen.textAlign = 'center';
    pen.textBaseline = 'alphabetic';
    const look = `${s.dpr} ${C.bg} ${s.font}`;
    if (look !== haloOf || halos.size > 300) {
      halos.clear();
      haloOf = look;
    }
    for (const { named: n, q, x, y, light } of s.gone) {
      const o = n ? light * (1 - smooth(0, 0.5, q)) : 0;
      if (o < 0.02) continue;
      text(n.name, x + n.dx, y + n.dy + 13, C[s.names.inkOf(n)], o, n.bold, n.size);
      text(n.says, x + n.dx, y + n.dy + 29, C.muted, o, 400, 12);
    }
    // The one under the pointer comes last, on a plate over whatever is there.
    const [first] = s.shown;
    for (const q of first?.top ? [...s.shown.slice(1), first] : s.shown) {
      const o = nameLight(q);
      if (o < 0.02) continue;
      if (q.top) {
        const w = q.w / 2 + 6;
        pen.globalAlpha = o;
        pen.beginPath();
        pen.roundRect(q.cx - w, q.t - 3, w * 2, q.h + 6, 6);
        pen.fillStyle = C.bg;
        pen.fill();
        pen.lineWidth = 1;
        pen.strokeStyle = C.edge;
        pen.stroke();
      }
      const x = q.cx;
      const y = q.t + 13;
      const ink = s.names.inkOf(q);
      const size = m ? q.sizeNow : q.size;
      const parts = q.says ? rolled(q.body.to ?? q.body, q.says) : null;
      const turns = m && q.p < 1 && (q.name0 !== q.name || q.bold0 !== q.bold || q.ink0 !== ink);
      if (turns) text(q.name0, x, y, C[q.ink0], o * (1 - smooth(0.4, 0.66, q.p)), q.bold0, size);
      text(q.name, x, y, q.body === hot ? C['acc-ink'] : C[ink], turns ? o * smooth(0.34, 0.6, q.p) : o, q.bold, size);
      if (m && m.kind !== 'cam' && q.says0 !== q.says) {
        text(q.says0, x, y + 16, C.muted, o * (1 - smooth(0, 0.4, q.p)), 400, 12);
        text(q.says, x, y + 16, C.muted, o * smooth(0.6, 1, q.p), 400, 12);
      } else if (parts) for (const p of parts) text(p.text, x + p.dx, y + 16, C.muted, o * p.light, 400, 12, p.like);
      else text(q.says, x, y + 16, C.muted, o, 400, 12);
    }
    pen.lineWidth = 1;
    pen.globalAlpha = 1;
  }

  /** One picture. dt: the ms since the last one. */
  function draw(dt) {
    s.moving = false;
    survey(dt);
    pen.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    pen.globalAlpha = 1;
    pen.fillStyle = s.C.bg;
    pen.fillRect(0, 0, s.W, s.H);
    lines(overOf(), dt);
    arms();
    rings();
    signal();
    still?.(pen);
    if (s.move) s.names.carry(dt);
    else s.names.rest();
    plates(dt);
    fields(dt); // over the plates of the names, so these have its colour
    twigs();
    dots(dt);
    fires();
    say();
  }
  return {
    survey,
    draw,
    fieldBoxes,
    loose,
    forget() {
      fonts.clear();
    },
  };
}
