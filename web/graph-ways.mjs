// The way of a signal through the graph: from the place one leaves to the place one goes to, over lines that are really there. Inside a
// region it goes over the parents, from region to region over what is truly joined (a person and a project, a campaign and what it
// watches). No document: tested in test/graph-motion.test.mjs.
import { common } from './graph-layout.mjs';
import { clamp, lengthOf, sum } from './graph-math.mjs';

const weight = (b) => Math.sqrt(lengthOf(b.line));
const regionOf = (b) => {
  let q = b;
  while (q.depth > 1) q = q.parent;
  return q;
};

/** The steps from a to b: [{ a, b, of (what has the line: a body or a cross link), back (against the line) }]. Empty when nothing joins them. */
export function wayOver(layout, a, b) {
  if (a === b || a === layout.top || b === layout.top) return [];
  if (regionOf(a) === regionOf(b)) {
    const meet = common(a, b);
    const up = [];
    const down = [];
    for (let p = a; p !== meet; p = p.parent) up.push({ a: p, b: p.parent, of: p, back: true });
    for (let q = b; q !== meet; q = q.parent) down.unshift({ a: q.parent, b: q, of: q, back: false });
    return [...up, ...down];
  }
  if (!layout.lines) {
    layout.lines = new Map(layout.all.map((x) => [x, []]));
    const add = (p, q, of) => {
      const w = weight(of);
      layout.lines.get(p).push({ a: p, b: q, of, back: false, w });
      layout.lines.get(q).push({ a: q, b: p, of, back: true, w });
    };
    for (const x of layout.all) if (x.depth > 1) add(x.parent, x, x);
    for (const x of layout.cross) add(x.a, x.b, x);
  }
  // The shortest way; a long line counts little more than a short one, so it does not go round over many small ones.
  const far = new Map([[a, 0]]);
  const by = new Map();
  const open = new Set([a]);
  while (open.size) {
    let u = null;
    for (const x of open) if (!u || far.get(x) < far.get(u)) u = x;
    open.delete(u);
    if (u === b) break;
    for (const e of layout.lines.get(u)) {
      const d = far.get(u) + e.w;
      if (d < (far.get(e.b) ?? Infinity)) {
        far.set(e.b, d);
        by.set(e.b, e);
        open.add(e.b);
      }
    }
  }
  const out = [];
  for (let x = b; x !== a;) {
    const e = by.get(x);
    if (!e) return [];
    out.unshift(e);
    x = e.a;
  }
  return out;
}

/** Steps as one way of length `sum`: { steps: [{ …step, from (where on the line it begins), w, at }], sum, x (how far the signal is, 0 to 1), map }. */
export function trail(list) {
  let at = 0;
  const steps = list.map((e) => {
    const from = e.from ?? 0;
    const w = Math.max(1e-6, weight(e.of) * (1 - from));
    const step = { ...e, from, w, at };
    at += w;
    return step;
  });
  return { steps, sum: at, x: 0, map: null };
}
/** All the ways of one move. The whole has no dot of its own: from there the regions send, and to there they receive. */
export function waysOf(layout, from, to) {
  const { top } = layout;
  if (from !== top && to !== top) {
    const l = wayOver(layout, from, to);
    return l.length ? [trail(l)] : [];
  }
  const end = from === top ? to : from;
  const home = regionOf(end);
  const long = (l) => sum(l.map((e) => weight(e.of)));
  const list = top.kids
    .filter((r) => r !== home)
    .map((r) => (from === top ? wayOver(layout, r, end) : wayOver(layout, end, r)))
    .filter((l) => l.length)
    .sort((p, q) => long(p) - long(q));
  return (to === top || end.id === 'usage' ? list : list.slice(0, 1)).map(trail);
}
/** The step a way is on after the part s of it, and how far along that step. */
export function where(way, s) {
  const x = clamp(s, 0, 1) * way.sum;
  let i = 0;
  while (i < way.steps.length - 1 && x > way.steps[i].at + way.steps[i].w) i += 1;
  const e = way.steps[i];
  return { i, step: e, u: clamp(e.from + ((1 - e.from) * (x - e.at)) / e.w, 0, 1) };
}
