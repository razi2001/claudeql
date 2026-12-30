// The names in the graph: who says its name, and where round its dot. A name never lies on another name or on a dot; one that has no
// free place stays silent until the pointer asks. In a move the names of the destination are laid out before it starts, and both sets
// go with their dots and give way to each other. placeNames() is plain and tested in test/graph.test.mjs.
import { moveAt, sizeOf } from './graph-data.mjs';
import { clamp, lerp, smooth } from './graph-math.mjs';
import { onField, partAt, within } from './graph-layout.mjs';
import { inField } from './graph-hand.mjs';
import { lightAt } from './graph-motion.mjs';

/** The widest a name may be before it is cut, except under the pointer. */
const WIDEST = 132;
/** So many names of one level stand at once; the rest say theirs under the pointer, and are in the tree. */
const NAMED = 14;
/** A name with its figure under it, and one alone, in pixels. */
const TWO = 33;
const ONE = 17;

/** Measures text, once for each word and size: width(text, size, weight). In the size it is drawn in: the letters of a Mac, and Segoe UI in Firefox, are
 *  wider when they are small, and a sentence measured large would run into the next one. */
export function measurer(family, pen = document.createElement('canvas').getContext('2d')) {
  const known = new Map();
  return (text, size = 12, weight = 400) => {
    const px = Math.max(1, Math.round(size));
    const key = `${weight} ${px} ${text}`;
    if (!known.has(key)) {
      pen.font = `${weight} ${px}px ${family}`;
      known.set(key, pen.measureText(text).width / px);
    }
    return known.get(key) * size;
  };
}
/** A name that has to be shorter ends after a whole word, or inside its one long word. */
export function fitName(name, most, width) {
  if (width(name) <= most) return name;
  const ends = [...name.matchAll(/[-_ /.·]+/g)]
    .map((m) => m.index)
    .filter((i) => i > 3)
    .reverse();
  for (const i of ends) {
    const short = `${name.slice(0, i)}…`;
    if (width(short) <= most) {
      if (width(short) > most * 0.45) return short;
      break;
    }
  }
  let [a, b] = [1, name.length];
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (width(`${name.slice(0, mid)}…`) <= most) a = mid;
    else b = mid - 1;
  }
  return `${name.slice(0, a)}…`;
}

/**
 * Brothers whose names would read the same once they are cut say how they differ instead: "…wave1-check", "…wave2-check". names: the full ones;
 * answers a Map of those that are cut, each with its short form.
 */
export function shortNames(names, most, width) {
  const out = new Map();
  const heads = [];
  for (const name of new Set(names)) {
    const s = fitName(name, most, width);
    if (s !== name) {
      out.set(name, s);
      heads.push([name, s.slice(0, -1)]);
    }
  }
  heads.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  for (let i = 0; i < heads.length;) {
    let j = i + 1;
    while (j < heads.length && heads[j][1].startsWith(heads[i][1])) j += 1;
    const twins = heads.slice(i, j).map(([name]) => name);
    i = j;
    if (twins.length < 2) continue;
    let n = 0;
    while (twins.every((t) => n < t.length && t[n] === twins[0][n])) n += 1;
    // Back to the start of a word, and one that ends where the others go on keeps its last word.
    while (n > 0 && (twins.some((t) => n >= t.length) || !/[-_ /.·:]/.test(twins[0][n - 1]))) n -= 1;
    if (n) for (const t of twins) out.set(t, fitName(`…${t.slice(n)}`, most, width));
  }
  return out;
}

/** How far out the names of a dot begin: outside the largest it gets in any week, so that no name moves with time. What has no weeks has its radius. */
const far = (d) => d.q ?? d.r;
const at = { x: 0, y: 0 };
/** One of the eight places of a name of w × h round a dot of radius r, as its middle and top from the dot, in `at`: under it first. */
function side(i, r, w, h) {
  const d = r + 4;
  if (i === 0) {
    at.x = 0;
    at.y = d;
  } else if (i === 1) {
    at.x = 0;
    at.y = -d - h;
  } else if (i === 2) {
    at.x = d + w / 2 + 2;
    at.y = -h / 2;
  } else if (i === 3) {
    at.x = -d - w / 2 - 2;
    at.y = -h / 2;
  } else {
    at.x = (i % 2 ? -1 : 1) * (d * 0.7 + w / 2);
    at.y = i < 6 ? d * 0.7 : -d * 0.7 - h;
  }
  return at;
}
/** Whether a line of points [x, y, x, y, …] goes through a box, less the air round its words. */
export function onLine(l, b) {
  const [x0, y0, x1, y1] = [b.l + 4, b.t + 2, b.r - 4, b.b - 2];
  for (let i = 0; i + 3 < l.length; i += 2) {
    const [x, y, dx, dy] = [l[i], l[i + 1], l[i + 2] - l[i], l[i + 3] - l[i + 1]];
    let [from, to] = [0, 1];
    for (const [d, lo, hi] of [
      [dx, x0 - x, x1 - x],
      [dy, y0 - y, y1 - y],
    ]) {
      if (Math.abs(d) < 1e-9) {
        if (lo >= 0 || hi <= 0) to = -1;
        continue;
      }
      from = Math.max(from, Math.min(lo / d, hi / d));
      to = Math.min(to, Math.max(lo / d, hi / d));
    }
    if (from < to) return true;
  }
  return false;
}
const SIDES = [0, 1, 2, 3, 4, 5, 6, 7];
/** The sixteen places round a dot, each with the one of the eight it is nearest to: under the dot first, then to both sides and up. */
const AROUND = [4, 3, 5, 2, 6, 1, 7, 0, 8, 15, 9, 14, 10, 13, 11, 12].map((k) => [
  k,
  [2, 4, 0, 5, 3, 7, 1, 6][((k + 1) >> 1) & 7],
]);
/** How a name gets clear of the lines: [near, slid] of find(). */
const CLEAR = [
  [2, 0],
  [0, 0],
  [2, -0.3],
  [2, 0.3],
];
/** So much farther out than usual the name of a hub or of a large dot may stand to get clear of them. */
const FARTHER = [7, 14, 22];
/** The same places in their order round the dot, and where each stands in it. */
const ROUND = [2, 6, 0, 4, 1, 3, 7, 5];
const NTH = ROUND.map((_, i) => ROUND.indexOf(i));

/**
 * Finds a place for each name. want: [{ body: { x, y, r }, prio, w, h, only (under the dot or nowhere), side (where it was), keeps (it stays there,
 * whatever its words are now), says and wn (its figure, and the width without it), brief (its figure in fewer words: { says, ws, w }), cut (a shorter form
 * for a tight place: { name, wn, w }), hub, lead (the largest of its group: it may look over the border of another), told (its figure
 * is worth a place farther out), must (named on a line rather than not at all), head
 * ({ x, y }: where the name of a hub with no room round it stands, over all that is in it), first (it stands there whatever the room), not (boxes that
 * belong to others), whole (with all its words or not at all), away (so much further from its dot) }], the most important first; dots: [{ x, y, r }],
 * every dot in sight; edge: { l, t, r, b } the box names stay in; there: the boxes of names that stand already; lines: [[x, y, x, y, …]], what no name
 * lies on: with fewer of its words, a little farther out, or not at all. Answers [{ …want, i, cx, t, l, r, b }] without the ones that found no place.
 */
export function placeNames(want, dots, edge, there = [], lines = []) {
  const taken = [...there];
  const large = dots.filter((d) => d.r > 3.4);
  const tiny = dots.filter((d) => d.r <= 3.4);
  /** For one that must be named (near < 0) a dot is as large as it is drawn, not as the largest it gets. */
  const wide = (d, near) => (near < 0 ? d.r : far(d));
  const free = (b, own, lax, near) =>
    !taken.some((o) => b.l < o.r && b.r > o.l && b.t < o.b && b.b > o.t) &&
    !large.some(
      (d) =>
        d !== own &&
        !(lax > 1 && d.r < 7) &&
        b.l < d.x + wide(d, near) &&
        b.r > d.x - wide(d, near) &&
        b.t < d.y + wide(d, near) &&
        b.b > d.y - wide(d, near),
    ) &&
    // Never nearer to the dot of another than to its own: it would be read as that one's name.
    !(lax < 2 && large.some((d) => d !== own && apart(d, b, lax) < apart(own, b, lax) + near)) &&
    (lax || !tiny.some((d) => d !== own && b.l + 3 < d.x && b.r - 3 > d.x && b.t < d.y && b.b > d.y));
  /** How far a dot is from the words in a box, less the air round them: the largest it gets, or in a tight place (now) as it is drawn. */
  const apart = (d, b, now) =>
    Math.hypot(Math.max(b.l + 5 - d.x, 0, d.x - b.r + 5), Math.max(b.t + 2 - d.y, 0, d.y - b.b + 2)) -
    (now ? d.r : far(d));
  const boxed = lines.map((l) => {
    const [x, y] = [l.filter((_, i) => !(i % 2)), l.filter((_, i) => i % 2)];
    return { l, x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) };
  });
  const crossed = (b) => boxed.some((o) => o.x0 < b.r && o.x1 > b.l && o.y0 < b.b && o.y1 > b.t && onLine(o.l, b));
  const out = [];
  for (const q of want) {
    const d = q.body;
    const order = q.side ? [q.side, ...SIDES.filter((i) => i !== q.side)] : SIDES;
    /** At the head of all that is in it; where a dot stands there, beside that dot. clear: on no dot and no line, or not at all. less: without its figure. */
    const atHead = (clear = false, less = false) => {
      const [w, h] = less ? [q.wn + 2, ONE] : [q.w, q.h];
      const half = w / 2 + 5;
      const box = (x) => ({ l: x - half, r: x + half, t: q.head.y - 2, b: q.head.y + h + 2 });
      const room = (b) =>
        b.l > edge.l &&
        b.r < edge.r &&
        b.t > edge.t &&
        b.b < edge.b &&
        !taken.some((o) => b.l < o.r && b.r > o.l && b.t < o.b && b.b > o.t);
      const under = (b) =>
        large.filter((o) => b.l < o.x + far(o) && b.r > o.x - far(o) && b.t < o.y + far(o) && b.b > o.y - far(o));
      const off = (x) => Math.abs(x - q.head.x);
      const bar = box(q.head.x);
      // The first one keeps clear of the names there are, and dots go dim under it.
      const inWay = q.first
        ? taken.filter((o) => bar.l < o.r && bar.r > o.l && bar.t < o.b && bar.b > o.t).map((o) => [o.l, o.r])
        : under(bar).map((o) => [o.x - far(o), o.x + far(o)]);
      const cx =
        inWay
          .flatMap(([l, r]) => [l - half - 1, r + half + 1])
          .sort((a, b) => off(a) - off(b))
          .find((x) => off(x) < half && room(box(x)) && (q.first || !under(box(x)).length)) ?? q.head.x;
      const b = box(cx);
      if (!room(b) || (clear && (under(b).length || crossed(b)))) return false;
      taken.push(b);
      side(1, far(d), w, h);
      out.push({
        ...q,
        ...(less && { w, h, says: '', ws: 0 }),
        i: 1,
        cx,
        t: q.head.y,
        l: b.l,
        r: b.r,
        b: b.b,
        lax: 1,
        fx: cx - d.x - at.x,
        fy: q.head.y - d.y - at.y,
      });
      return true;
    };
    if (q.first && q.head && atHead()) continue;
    /** cut: other words, those of q.cut or q.brief. clear: on no line. near: so much farther from the dot of another than from its own.
     *  slid: so much of its width beside the middle, over or under the dot. off: so much farther out. at16:
     *  at this sixteenth of the way round the dot, from the right by the bottom; sides says from which of the eight places it is counted. */
    const find = (lax, less, cut, sides = order, clear = false, near = 2, slid = 0, off = q.away ?? 0, at16 = null) => {
      const [w, h] = less ? [(cut?.wn ?? q.wn) + 2, ONE] : [cut ? cut.w : q.w, q.h];
      for (const i of sides) {
        if ((q.only && i) || (slid && i > 1)) continue;
        side(i, far(d), w, h);
        const { x, y } = at;
        if (off) side(i, far(d) + off, w, h);
        if (at16 != null) {
          const a = (at16 * Math.PI) / 8;
          at.x = Math.cos(a) * (far(d) + off + 4 + w / 2);
          at.y = Math.sin(a) * (far(d) + off + 4 + h / 2) - h / 2;
        }
        // Beside the middle it goes as far as the window lets it.
        if (slid) at.x = clamp(d.x + slid * w, edge.l + w / 2 + 8, edge.r - w / 2 - 8) - d.x;
        const cx = d.x + at.x;
        const t = d.y + at.y;
        const b = { l: cx - w / 2 - 5, r: cx + w / 2 + 5, t: t - 2, b: t + h + 2 };
        if (
          b.l < edge.l + 2 ||
          b.r > edge.r - 2 ||
          b.t < edge.t + 2 ||
          b.b > edge.b + 6 ||
          (lax < (q.lead ? 1 : 2) &&
            q.not?.some((o) => b.l < o.x1 - 16 && b.r > o.x0 + 16 && b.t < o.y1 - 16 && b.b > o.y0 + 16)) ||
          !free(b, d, lax, near) ||
          (clear && crossed(b))
        )
          continue;
        taken.push(b);
        out.push({
          ...q,
          ...(cut && { ...cut }),
          ...(less && { w, h, says: '', ws: 0 }),
          i,
          cx,
          t,
          l: b.l,
          r: b.r,
          b: b.b,
          lax,
          ...((off || slid || at16 != null) && { fx: at.x - x, fy: at.y - y }),
        });
        return true;
      }
      return false;
    };
    // On no line: a little nearer to the dot of another or beside the middle if it must, then with its figure in fewer words. At last
    // without it, or cut; but a hub always says how much.
    const forms = [[false], ...(q.brief ? [[false, q.brief]] : [])];
    const fewer = [...(q.says ? [[true]] : []), ...(q.cut ? [[false, q.cut], ...(q.says ? [[true, q.cut]] : [])] : [])];
    const offLines = (list, sides) =>
      lines.length > 0 &&
      list.some(([less, cut]) => CLEAR.some(([near, slid]) => find(0, less, cut, sides, true, near, slid)));
    if ((q.keeps && offLines(forms, [q.side])) || offLines(q.whole ? [[false]] : q.hub ? forms : [...forms, ...fewer]))
      continue;
    if (lines.length) {
      // No name lies on a line: what is large says less, or stands a little farther out, and all others come when one goes closer.
      const large = q.prio >= 5 || q.hub || q.lead || (d.fair ?? d.r) >= 12;
      if (!large || q.whole) continue;
      const farther = (all) =>
        [0, ...FARTHER].some((off) =>
          [0, -0.15, 0.15, -0.3, 0.3].some((slid) =>
            all.some(([less, cut]) => find(1, less, cut, slid ? [0, 1] : order, true, 0, slid, off)),
          ),
        );
      // Between the eight places too, the nearest to where it would stand first.
      const round = (all, by) =>
        by.some((off) =>
          all.some(([less, cut]) => AROUND.some(([k, i]) => find(1, less, cut, [i], true, 0, 0, off, k))),
        );
      // The open place says its figure too, if need be from farther away.
      if (q.told && (farther(forms) || round(forms, [0, FARTHER[1], 28, 42]))) continue;
      const all = [...forms, ...fewer];
      const out = farther(all) || round(all, [0, FARTHER[1]]);
      const tight = q.prio >= 5 ? all : fewer; // the largest of a group: its name alone, as near to its dot as it can be
      if (!out && q.hub && q.head && !atHead(true)) atHead(true, true);
      else if (!out && q.must)
        [0, -0.3, 0.3].some((slid) => tight.some(([less, cut]) => find(1, less, cut, order, false, -1, slid)));
      continue;
    }
    if (q.keeps && [0, 1, 2].some((lax) => find(lax, false, null, [q.side]))) continue;
    // An important name may lie on the smallest dots: they go dim under it.
    // Without room for both the name goes before its figure; and a hub is always named, on small dots if it must.
    const matters = q.prio >= 5 || (d.fair ?? d.r) >= 12;
    if (find(0) || (!matters && !q.hub)) continue;
    if (find(1) || (q.hub && q.head && q.says && atHead(true))) continue;
    // One that matters and has no room for its whole name says the start of it, without its figure if it must: a large dot is not left without a word.
    const shorter = () =>
      (q.says && find(1, true)) || (q.cut && (find(1, false, q.cut) || (q.says && find(1, true, q.cut))));
    if ((!q.whole && shorter()) || !q.hub) continue;
    if (q.head && atHead()) continue;
    if (!find(2)) find(2, true);
  }
  return out;
}

/** How much air a field has round its dots and names at least. */
const AIR = 12;
/**
 * The same fields with the names of what stands on them: no name crosses the border of its own field, and where two fields meet then, they part between
 * their dots and names. fields: [{ box (of partBoxes), core (the box of its dots), names: [{ l, t, r, b }] }]; edge: { l, t, r, b }, the window. Answers the boxes.
 */
export function holdNames(fields, edge) {
  const round = (o, q, by) => ({
    x0: Math.min(o.x0, q.l - by),
    y0: Math.min(o.y0, q.t - by),
    x1: Math.max(o.x1, q.r + by),
    y1: Math.max(o.y1, q.b + by),
  });
  const out = fields.map(({ box, names }) => {
    const o = names.reduce((a, q) => round(a, q, AIR), box);
    // The border is round: it goes on until no corner of a name looks over it.
    for (let turn = 0; turn < 24; turn += 1) {
      const over = names.flatMap((q) =>
        [q.l, q.r].flatMap((x) => [q.t, q.b].map((y) => [x, y, x === q.l ? 'x0' : 'x1', y === q.t ? 'y0' : 'y1'])),
      );
      const sides = new Set(over.filter(([x, y]) => !inField(o, x, y)).flatMap(([, , a, b]) => [a, b]));
      if (!sides.size) break;
      for (const k of sides) o[k] += k.endsWith('0') ? -2 : 2;
    }
    // Not out of the window, unless its dots go there.
    return {
      x0: Math.min(box.x0, Math.max(o.x0, edge.l + 4)),
      y0: Math.min(box.y0, Math.max(o.y0, edge.t + 4)),
      x1: Math.max(box.x1, Math.min(o.x1, edge.r - 4)),
      y1: Math.max(box.y1, Math.min(o.y1, edge.b - 4)),
      v: 1,
    };
  });
  const held = fields.map(({ core: c, names }) =>
    names.reduce((o, q) => round(o, q, 0), { x0: c.x0 - AIR, y0: c.y0 - AIR, x1: c.x1 + AIR, y1: c.y1 + AIR }),
  );
  return partAt(out, held);
}

/** In a room lower than this, over the sheet of a phone, a figure stands only where something moved: the sheet says the others. */
const LOW = 250;

const inkOf = (q) => (q.prio >= 5 ? 'strong' : q.prio >= 3 ? 'ink' : 'muted');

/**
 * s: the state the parts of the engine share (web/graph.mjs). on: { survey(dt, ahead), fields() (the bodies with a field and its box, as it is now), loose(body) → its line is not drawn, room(body) → the margins of the window, says(body) →
 * the words under its dot, brief(body) → fewer of them }. s.shown is what draw() writes: [{ body, name, says, cx, t, light, … }]; a ring round an open thing is a body too.
 */
export function makeNames(s, on) {
  let own = false; // in a move, and right after it, the names have their own light
  let low = false; // the room is lower than LOW
  const isRing = (body) => Boolean(body.to || body.twig); // it stands round an open leaf, and has a name of its own
  const edgeOf = (v) => {
    const p = on.room(v);
    return { l: p.l, r: s.W - p.r, t: p.t, b: s.H - p.b };
  };
  /** The short form of a name, one that its brothers do not have. */
  const cutName = (body, full, most, size, bold) => {
    const width = (t) => s.width(t, size, bold);
    if (isRing(body) || !body.parent?.kids.length || width(full) <= most) return fitName(full, most, width);
    const { parent } = body;
    if (parent.cuts?.w !== s.width) parent.cuts = { w: s.width };
    const list = (parent.cuts[`${most} ${size} ${bold}`] ??= shortNames(
      parent.kids.map((k) => k.node.label),
      most,
      width,
    ));
    return list.get(full) ?? fitName(full, most, width);
  };
  const words = (body, prio, said) => {
    const near = prio >= 5;
    const size = near ? 13 : 12;
    const bold =
      body.hub ||
      (!isRing(body) &&
        (body.depth === 1 ||
          ['group', 'context'].includes(body.kind) ||
          (body.kind === 'team' && s.view.depth) ||
          prio >= 6))
        ? 600
        : 400;
    const full = isRing(body) ? body.name : body.node.label;
    const name =
      prio >= 8
        ? fitName(full, 300, (t) => s.width(t, size, bold))
        : cutName(body, full, body.area ? Math.max(WIDEST, body.area.x1 - body.area.x0 - 20) : WIDEST, size, bold);
    // What really moved always says so. Nothing is not worth a figure: the dot is hollow already.
    const tells = !isRing(body) && prio >= 3 && Boolean(moveAt(body.node, s.lens));
    const none =
      !tells && !isRing(body) && prio < 6 && body.depth > 1 && body.kind !== 'team' && !(sizeOf(body.node, s.lens) > 0);
    const fair = body.fair ?? body.r;
    // Of the people the graph says the names: what each one cost is in their list, and on the page of each.
    const nameless = body.kind === 'person' && body !== s.view;
    // Of the parts of a context only those that weigh say how much, and of itself the note does.
    const quiet = prio < 8 && (body === s.view ? body.kind === 'context' : Boolean(body.node?.quiet));
    const speaks = quiet ? false : low ? tells && body !== s.view : tells || (!none && (near || fair > 13));
    const says = said ?? (speaks && !nameless ? on.says(body) : '');
    const wn = s.width(name, size, bold);
    const ws = says ? s.width(says, 12) : 0;
    const less = says && said == null ? on.brief?.(body) : '';
    const lessW = less && less !== says ? s.width(less, 12) : 0;
    const start = prio < 8 && (near || fair >= 10) && wn > 88 ? cutName(body, full, 88, size, bold) : '';
    const cutW = start ? s.width(start, size, bold) : 0;
    return {
      body,
      prio,
      name,
      size,
      bold,
      says,
      wn,
      ws,
      brief: lessW ? { says: less, ws: lessW, w: Math.max(wn, lessW) + 2 } : null,
      cut: start ? { name: start, wn: cutW, w: Math.max(cutW, ws) + 2 } : null,
      w: Math.max(wn, ws) + 2,
      h: says ? TWO : ONE,
      only: prio < 3,
      hub: bold > 400,
      lead: prio === 3 && body.nth === 0,
      side: body.side,
    };
  };

  /** As large as it mostly is, or as it is now: who has a name does not change from week to week, unless something grew. */
  const weight = (b) => Math.max(b.usual?.[s.key] ?? 0, b.size);
  /** One level further in only a few speak: of many brothers the largest, and none that counts nothing. */
  const worthy = (b) =>
    b.parent.kids.length <= NAMED ||
    (sizeOf(b.node, s.lens) > 0 && b.parent.kids.filter((k) => weight(k) > weight(b)).length < NAMED / 2);

  /** People in the order of their names. */
  const counts = (b) => (b.kind === 'person' ? -b.nth : (sizeOf(b.node, s.lens) ?? -1));
  /** Who wants to say its name where one is now: the nearest level first, then by size. */
  function wish() {
    const { view } = s;
    const out = [];
    const many =
      view.kids.length > NAMED
        ? new Set([...view.kids].sort((a, b) => weight(b) - weight(a) || counts(b) - counts(a)).slice(0, NAMED))
        : null;
    for (const b of s.sight) {
      b.tell = 0;
      if (!b.on) continue;
      const inside = within(b, view);
      const deep = b.depth - view.depth;
      let p = 0;
      if (b.depth === 1 && view.depth === 1 && b !== view)
        p = 1; // the way to the other regions
      else if (lightAt(b, view, s.layout.top) < 0.5) p = 0;
      else if (b === view)
        p = b.kind === 'context' ? 0 : 6; // the title says it, and all round it are its parts
      else if (inside && deep === 2 && b.parent.crowd && b.kind === 'person') p = 0;
      else if (inside && deep === 1) p = !many || many.has(b) || b.kind === 'context' ? 5 : 0;
      else if (inside && b.leaf && b.shown) p = 4;
      else if (inside && deep === 2 && b.parent.kind === 'team') p = 3;
      else if (inside && deep === 2 && (view.depth !== 1 || view.kind === 'context')) p = worthy(b) ? 3 : 0;
      if (!p || (p === 3 && b.depth > 3 && b.r < 2.5)) continue;
      out.push(b);
      b.tell = p;
    }
    // Of two that look the same size, the one that counts more. A context chooses first: its dot is the smallest, and without its name nobody knows it.
    // In the little room of a phone the largest of each group goes before the names of the groups: they have a place at the head of theirs.
    const first = (b) => (s.narrow && b.tell === 3 && b.nth === 0 ? 5.5 : b.tell);
    const rank = (b) => first(b) + (b.kind === 'context' ? 0.5 : Math.min(0.49, (b.fair ?? b.r) / 100));
    return out.sort((a, b) => rank(b) - rank(a) || counts(b) - counts(a));
  }

  /** The lines one sees at rest, as points in the window: a name goes to a side where none runs through it. */
  function linesNow() {
    const { cam, view, layout } = s;
    const [X, Y] = [cam.cx - cam.x * cam.k, cam.cy - cam.y * cam.k];
    const out = [];
    for (const b of s.sight) {
      if (!b.line || !b.on || b.node.ghost || on.loose?.(b) || lightAt(b, view, layout.top) < 0.5) continue;
      const f = b.line;
      const l = [];
      for (let i = 0; i <= 16; i += 1) {
        const t = i / 16;
        const v = 1 - t;
        const [p, q, r, u] = [v * v * v, 3 * v * v * t, 3 * v * t * t, t * t * t];
        l.push(
          (p * f[0] + q * f[2] + r * f[4] + u * f[6]) * cam.k + X,
          (p * f[1] + q * f[3] + r * f[5] + u * f[7]) * cam.k + Y,
        );
      }
      out.push(l);
    }
    return out;
  }
  /** The names at rest. ahead: only to know them, nothing changes. */
  function rest(ahead = false) {
    const want = [];
    const edge = edgeOf(s.view);
    low = s.narrow && edge.b - edge.t < LOW;
    for (const r of s.rings) if (r.of === s.view) want.push(words(r, 5, low ? '' : r.says));
    const twigs = s.twigs.filter((f) => f.of === s.view);
    for (const f of twigs) if (f.hub) want.push({ ...words(f, 5, f.says), head: f.head, first: true });
    // The name of the open place does not go to another side because its amount is longer in this week.
    for (const b of wish())
      want.push({ ...words(b, b.tell), keeps: b === s.view && b.sideIn === b.id, told: b === s.view && !s.narrow });
    // What is open says its name before all that is round it.
    if (s.narrow) {
      want.sort((a, b) => (b.body === s.view) - (a.body === s.view));
      for (const q of want) if (q.body === s.view || q.lead) q.lead = q.must = true;
    }
    for (const f of twigs.filter((x) => x.told).slice(0, s.narrow ? 9 : NAMED))
      want.push(words(f, 2.5, f.tells ? f.says : ''));
    // A name stays out of the field of another group, and a group that is full has its name at the head of its own.
    const fields = on.fields();
    if (fields.length > 1)
      for (const q of want)
        if (!isRing(q.body))
          q.not = fields.filter((f) => !onField(q.body, f.body) && !within(f.body, q.body)).map((f) => f.box);
    for (const { body, box } of fields) {
      const q = want.find((x) => x.body === body && x.hub);
      if (q && body !== s.view) q.head = { x: (box.x0 + box.x1) / 2, y: box.y0 + 8 };
      // What was never used has no dot to stand at, and round the dot of a team stand its people.
      if (q?.head && (body.node.ghost || (body.kind === 'team' && body.kids.length > 3))) q.first = true;
      if (q?.first && s.narrow && body.kind === 'team') Object.assign(q, { says: '', ws: 0, w: q.wn + 2, h: ONE });
    }
    const dots = [
      ...s.sight.filter(
        (b) =>
          b.on &&
          !b.node.ghost &&
          b.r > 0.9 &&
          lightAt(b, s.view, s.layout.top) > 0.3 &&
          !(b === s.view.parent && on.loose?.(s.view)), // not drawn either
      ),
      ...s.rings.filter((f) => f.of === s.view),
      ...twigs,
    ];
    let list = placeNames(want, dots, edge, [], linesNow());
    if (ahead) return list;
    // A field takes in the names of what stands on it, those at rest (graph-draw.mjs draws it).
    const boxes = fields.map((f) => ({ ...f, names: list.filter((q) => !isRing(q.body) && onField(q.body, f.body)) }));
    holdNames(boxes, edge).forEach((box, i) => {
      const { body, box: was } = fields[i];
      body.holds = [box.x0 - was.x0, box.y0 - was.y0, box.x1 - was.x1, box.y1 - was.y1];
    });
    // The one under the pointer says its whole name, on a plate of its own: beside the others where there is room, else over them, and those step aside as long.
    const over = s.hot && !s.hot.to && s.hot.on && !s.drag ? s.hot : null;
    const mine = over ? list.findIndex((q) => q.body === over) : -1;
    if (over && (mine < 0 || over.twig || list[mine].name !== over.node.label)) {
      const under = over.twig ? fitName(over.says ?? '', 300, (t) => s.width(t, 12)) : undefined;
      // The plate begins outside the ring that such a dot has (web/graph-draw.mjs dots).
      const says = {
        ...words(over, 9, under),
        away: over.twig || over.r >= 10 ? 5 : 0,
        ...(mine >= 0 && { side: list[mine].i }),
      };
      const others = list.filter((o) => o.body !== over);
      const all = [...dots, ...s.sight.filter((b) => b.leads && b.kind === 'group')]; // the way to it too
      const box = (o) => ({ l: o.l, t: o.t - 2, r: o.r, b: o.b });
      const q =
        placeNames([{ ...says, hub: false, whole: true }], all, edge, others.map(box))[0] ??
        // Where there is no room for that it may lie over the dots; what an agent said stands there whole or not at all.
        placeNames([{ ...says, hub: true, whole: Boolean(over.twig) }], all, edge)[0] ??
        placeNames([{ ...says, hub: true, whole: Boolean(over.twig) }], [], edge)[0];
      if (q) {
        const near = far(over) + 2;
        const dot = { l: over.x - near, t: over.y - near, r: over.x + near, b: over.y + near };
        const stay = others.filter(
          (o) => ![box(q), dot].some((p) => o.l < p.r && o.r > p.l && o.t - 2 < p.b && o.b > p.t),
        );
        const covered = want.filter(
          (w) => others.some((o) => o.body === w.body) && !stay.some((o) => o.body === w.body),
        );
        const moved = placeNames(covered, [...all, over], edge, [q, ...stay].map(box));
        list = [{ ...q, top: true }, ...stay, ...moved.map((o) => ({ ...o, aside: true }))];
      }
    }
    const said = new Set();
    for (const q of list) {
      const b = q.body;
      // One that changes its side comes back softly at the new one. Where it stands because of the pointer is not its place.
      const place = q.top || q.aside ? 'plate' : 'side';
      if (b[place] !== q.i && !isRing(b)) b.named = Math.min(b.named ?? 0, 0.1);
      b[place] = q.i;
      if (place === 'side') b.sideIn = s.view.id;
      q.light = 0;
      said.add(b);
    }
    for (const l of [s.sight, s.twigs]) for (const b of l) if (!said.has(b) && b.named > 0) b.named = 0;
    for (const q of s.shown) if (isRing(q.body) && !said.has(q.body)) q.body.named = 0;
    s.shown = list;
    return list;
  }

  /** The place of a name on the ring of its eight while it goes from its first side to its last, the short way round. */
  const roundAt = (q, t) => {
    const a = ROUND[q.i0];
    let d = ROUND[q.i] - a;
    if (d > 4) d -= 8;
    else if (d < -4) d += 8;
    return a + d * t + 8;
  };
  const sideAt = (q, t) => NTH[Math.round(roundAt(q, t)) & 7];

  /**
   * Before a move: the names there will be at its end, joined with those that are there now. here: it is up now; there: it is up at the end;
   * way: it stands on the way of the signal and says who it is while one passes. What ends in 0 is how it looks at the start.
   */
  function foresee(m) {
    const goal = m.to ?? m.from;
    const now = s.shown.filter((q) => (q.light = own ? q.light : (q.body.named ?? 1)) > 0.02);
    own = true;
    const [view, cam, shown] = [s.view, { ...s.cam }, s.shown];
    s.view = goal;
    Object.assign(s.cam, m.eye);
    on.survey(0, true);
    for (const b of [m.from, goal]) b.r1 = b.r;
    const then = rest(true);
    Object.assign(s.cam, cam);
    s.view = view;
    s.shown = shown;
    for (const b of s.layout.all) b.light = b.light0;

    const late = (q) => (q.p ?? 1) > 0.5;
    const out = [];
    const used = new Set();
    for (const q of then) {
      const o = now.find((x) => !used.has(x) && x.body === q.body);
      q.i0 = q.i;
      q.name0 = q.name;
      q.bold0 = q.bold;
      q.w0 = q.w;
      q.wn0 = q.wn;
      q.ex = o?.fx ?? 0;
      q.ey = o?.fy ?? 0;
      q.light = o ? o.light : 0;
      q.size0 = o ? (o.sizeNow ?? o.size) : q.size;
      q.says0 = o ? o.says : q.says;
      q.ws0 = o ? o.ws : q.ws;
      q.h0 = o ? (o.hNow ?? o.h) : q.h;
      q.ink0 = o ? (late(o) ? inkOf(o) : o.ink0) : inkOf(q);
      q.held = Boolean(o);
      q.gone = false;
      q.here = Boolean(o) && m.c === 0;
      q.there = true;
      if (o) {
        used.add(o);
        const l = late(o);
        q.i0 = o.p == null ? o.i : sideAt(o, o.p);
        q.name0 = l ? o.name : o.name0;
        q.bold0 = l ? o.bold : o.bold0;
        q.w0 = o.wNow ?? o.w;
        q.wn0 = o.wnNow ?? o.wn;
        if (o.dx != null) {
          side(q.i0, o.rNow, q.w0, o.hNow ?? o.h);
          q.ex = o.dx - at.x;
          q.ey = o.dy - at.y;
        }
      }
      out.push(q);
    }
    for (const q of now) {
      if (used.has(q)) continue;
      q.here = true;
      q.there = false;
      q.way = false;
      q.gone = false;
      q.size0 = q.sizeNow ?? q.size;
      q.says0 = q.says;
      q.ws0 = q.ws;
      q.h0 = q.h;
      q.ink0 = inkOf(q);
      if (q.p != null) {
        q.i = sideAt(q, q.p);
        if (!late(q)) {
          q.name = q.name0;
          q.bold = q.bold0;
        }
      }
      q.i0 = q.i;
      q.name0 = q.name;
      q.bold0 = q.bold;
      q.w0 = q.w = q.wNow ?? q.w;
      q.wn0 = q.wn = q.wnNow ?? q.wn;
      q.ex = q.fx ?? 0;
      q.ey = q.fy ?? 0;
      q.top = false;
      out.push(q);
    }
    if (m.kind !== 'cam')
      for (const w of m.ways)
        for (const { b } of w.steps) {
          if (
            b === goal ||
            b === m.from ||
            b.leaf ||
            (m.kind !== 'over' && !within(m.from, b) && !within(goal, b)) ||
            out.some((q) => q.body === b && (q.there || q.way))
          )
            continue;
          const old = out.find((q) => q.body === b);
          if (old) {
            old.way = true;
            continue;
          }
          const q = words(b, 4, '');
          out.push({
            ...q,
            i: 0,
            i0: 0,
            cx: 0,
            t: 0,
            l: 0,
            r: 0,
            b: 0,
            light: 0,
            here: false,
            there: false,
            way: true,
            size0: q.size,
            says0: '',
            ws0: 0,
            h0: q.h,
            ink0: 'ink',
            name0: q.name,
            bold0: q.bold,
            w0: q.w,
            wn0: q.wn,
            ex: 0,
            ey: 0,
          });
        }
    out.sort((p, q) => (q.here && q.there) - (p.here && p.there) || q.there - p.there || q.prio - p.prio);
    for (const q of out) q.body.tell = q.prio;
    m.names = out;
    s.shown = out;
  }

  /** In a move the names go with their dots. One that has no room yet, or no more, fades where it is; one that is up stays up. */
  function carry(dt) {
    const m = s.move;
    const { c, names: list } = m;
    const edge = edgeOf(s.view);
    const [fall, rise, quick] = [30, 55, 28].map((tau) => 1 - Math.exp(-dt / tau));
    const onward = m.v >= 0;
    const p = smooth(0.1, 0.8, c);
    for (let i = 0; i < list.length; i += 1) {
      const q = list[i];
      const b = q.body;
      const ring = isRing(b);
      const there = ring ? b.seen === s.frame && b.light > 0.02 : b.seen === s.frame && b.on;
      const leaves = ring
        ? b.grown > 0.72
        : b.job === 1
          ? b.done < (b.kids.length ? 0.5 : 0.16)
          : c < (b === m.from ? 0.5 : 0.34);
      let up =
        there && (q.here && q.there ? true : q.there ? c > 0.04 : (q.here && leaves) || (q.way && c > 0.04 && c < 0.8));
      q.p = q.there ? p : 0;
      q.sizeNow = lerp(q.size0, q.size, q.p);
      q.hNow = lerp(q.h0, q.h, q.p);
      if (there) {
        q.wNow = lerp(q.w0, q.w, q.p);
        q.wnNow = lerp(q.wn0, q.wn, q.p);
        const a = roundAt(q, q.p);
        const a0 = Math.floor(a);
        side(NTH[a0 & 7], far(b), q.wNow, q.hNow);
        const [x, y] = [at.x, at.y];
        side(NTH[(a0 + 1) & 7], far(b), q.wNow, q.hNow);
        q.dx = lerp(x, at.x, a - a0) + lerp(q.ex, q.there ? (q.fx ?? 0) : 0, q.p);
        q.dy = lerp(y, at.y, a - a0) + lerp(q.ey, q.there ? (q.fy ?? 0) : 0, q.p);
        q.rNow = far(b);
        q.cx = b.x + q.dx;
        q.t = b.y + q.dy;
        q.l = q.cx - q.wNow / 2 - 5;
        q.r = q.cx + q.wNow / 2 + 5;
        q.b = q.t + q.hNow + 2;
        // Two that stay the whole way and meet on it: the lesser steps over or under the other and comes back.
        let step = 0;
        if (q.here && q.there)
          for (let j = 0; j < i; j += 1) {
            const o = list[j];
            const w = Math.min(q.r, o.r) - Math.max(q.l, o.l);
            if (!o.here || !o.there || o.light < 0.1 || w <= -16 || q.b <= o.t || q.t >= o.b) continue;
            if (q.over !== o) {
              q.over = o;
              q.way1 = q.t + q.b < o.t + o.b ? -1 : 1;
              // Not to the side where a third stands close.
              const room = (way) =>
                list.reduce(
                  (least, x, n) =>
                    n >= i || x === o || !x.here || !x.there || x.l > q.r + 60 || x.r < q.l - 60
                      ? least
                      : Math.min(least, way < 0 ? (x.t < o.t ? o.t - x.b : least) : x.b > o.b ? x.t - o.b : least),
                  1e3,
                );
              if (room(q.way1) < 60 && room(-q.way1) > room(q.way1)) q.way1 = -q.way1;
            }
            step += (q.way1 < 0 ? o.t - q.b : o.b - q.t) * smooth(-16, 6, w);
          }
        q.step = lerp(step * smooth(0, 0.1, c) * (1 - smooth(0.85, 1, c)), q.step ?? 0, Math.exp(-dt / 12));
        q.t += q.step;
        q.b += q.step;
        if (q.l < edge.l || q.r > edge.r || q.t < edge.t || q.b > edge.b + 8) up = false;
      }
      if (!onward) {
        q.held = q.here && q.there;
        q.gone = false;
      }
      if (q.gone) up = false;
      const fresh = up && !q.held;
      if (up)
        for (let j = 0; j < list.length; j += 1) {
          const o = list[j];
          if (o === q || !(j < i ? o.up || o.light > 0.35 : o.held && o.light > 0.1)) continue;
          const w = Math.min(q.r, o.r) - Math.max(q.l, o.l);
          const h = fresh
            ? Math.min(q.t + q.h, o.t + o.h) - Math.max(q.t, o.t)
            : Math.min(q.b, o.b) - Math.max(q.t, o.t);
          if (w <= (fresh ? -2 : 4) || h <= (fresh ? -1 : 2)) continue;
          const small = Math.min((q.r - q.l) * (q.b - q.t), (o.r - o.l) * (o.b - o.t));
          if (fresh || (!(o.held && j > i) && w * h > 0.5 * small)) {
            up = false;
            break;
          }
        }
      if (up && fresh)
        for (const d of s.sight)
          if (
            d !== b &&
            d.r > 5 &&
            d.light > 0.3 &&
            d.x + d.r > q.l + 4 &&
            d.x - d.r < q.r - 4 &&
            d.y + d.r > q.t + 2 &&
            d.y - d.r < q.b - 2
          ) {
            up = false;
            break;
          }
      if (onward && !up && q.up && !q.there && q.here) q.gone = true;
      q.up = up;
      if (up && q.light > 0.2 && (q.there || q.way)) q.held = true;
      if (!there) {
        q.light = 0;
        continue;
      }
      const to = up ? 1 : 0;
      q.light += (to - q.light) * (up ? (b === m.to ? quick : rise) : fall);
      if (Math.abs(to - q.light) < 0.01) q.light = to;
    }
  }
  /** After a move the names keep the light and the side that they have. */
  function landed() {
    if (!own) return;
    for (const b of s.layout.all) b.named = 0;
    for (const q of s.shown) if (q.there) [q.body.side, q.body.sideIn] = [q.i, s.at.id];
    for (const q of s.shown) q.body.named = isRing(q.body) ? q.light : Math.max(q.body.named ?? 0, q.light);
    own = false;
  }

  return {
    rest,
    foresee,
    carry,
    landed,
    inkOf,
    forget() {
      own = false;
      s.shown = [];
    },
  };
}
/** How light a name is: as light as its dot, but a far one stays readable. */
export const nameLight = (q) =>
  (q.body.to ? (q.body.light ?? 1) : clamp((q.body.light ?? 1) * (q.prio < 3 ? 2.2 : 1), 0, 1)) * q.light;
