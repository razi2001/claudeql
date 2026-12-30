// Where everything stands: every dot of the graph has one place in one plane, and going somewhere only moves the camera. layoutOf()
// makes the plane from the data of web/graph-data.mjs: a group lays out its things, a project its groups, a region its projects or
// people, and each finished picture is put, smaller, where its parent has room for it. The place of a dot is its place in every period: it has the
// room of its largest week, and what a period does not have keeps its room. No document: tested in test/graph.test.mjs.
import { sizeOf, figure, moveAt } from './graph-data.mjs';
import { clamp, lerp, sum, curve, lengthOf, swayOf, turn } from './graph-math.mjs';

/** Every way to size the dots; a dot keeps the room of its largest one, so the lens can turn and nobody has to move. */
const LENSES = ['cost', 'failures', 'answers'];
/** The way a lens sizes: who works where is shown over the cost. */
export const lensKey = (lens) => (LENSES.includes(lens) ? lens : 'cost');
/** How much more than usual, a day, the largest dot of a hub may stand for before the others get smaller for it. */
const PEAK = 2.25;
/** What has no size in the weeks (failed calls, answers, tasks) gets so much more room than it needs now. */
const AIR = 1.2;
/** The regions in the whole: [x, y, radius]. A tall window has them under each other. */
const WIDE = {
  usage: [0, 0, 372],
  context: [-452, -120, 28],
  campaigns: [462, -196, 158],
  team: [-452, 150, 112],
  views: [446, 216, 112],
};
const TALL = {
  usage: [0, -210, 330],
  context: [-215, 160, 28],
  campaigns: [112, 350, 205],
  team: [-215, 215, 118],
  views: [-190, 470, 108],
};
/**
 * The side of a project each kind of thing is on: the same in every project, so one finds it again. Between skills and routines, at the right, there is
 * room for the name of the project; where the line to the usage goes out there, that room is at the left, between models and servers.
 */
const SIDE = {
  right: { model: -2.6, context: -1.65, skill: -0.5, routine: 1.24, server: 2.75 },
  left: { model: -2.65, context: -1.5, skill: -0.55, routine: 0.4, server: 1.9 },
};
/** The arc of a thing in the picture of a group that its name needs, and the air beside the line that comes in. */
const [CORNER, BESIDE] = [Math.PI / 4 + 0.05, 0.36];
/** The side of a context each kind of part is on, and how large all of it would be as one dot. */
const HELD = { claude: -2.5, other: -1.7, file: -0.75, memory: -0.2, skill: 0.55, server: 2.45 };
const HEAD = 104;
/** So many things of each group a project shows. */
const SHOWN = 5;
/** The room of a context in its project: it is a knot, however much is in it, so that nothing moves when its parts come. */
const KNOT = 40;
const isContext = (b) => b.kind === 'context';
/** A picture is never drawn larger than one of this radius: the one project of a new workspace stays a dot. */
const LEAST = { usage: 260, campaigns: 104, team: 92, views: 92 };
const NEVER = 1e9;
/** So many projects are drawn as large as they need; what else a large company has is small beside them. */
const DEAREST = 12;
/** So many of a region stand in the whole at most. Where another region than the usage has more, three stand for them. */
const FEW = 6;
/** Everybody is as large as everybody else: the graph ranks nobody. A team is the hub of its people, and a little larger. */
const [PERSON, TEAM] = [15, 20];
/** Of more things than MANY in one group most have no name: they find their places in fewer steps, or a large company would wait for seconds. */
const [SOME, MANY] = [12, 40];

/**
 * graph: graphOf() of web/graph-data.mjs. tall: a window that is higher than wide. measure(text, size, weight): the width of a name.
 * was: the layout before this one, of other days or of older data: who stays keeps its place to the pixel, and what is new finds a free one. Only a hub
 * that is mostly new is laid out again (stays: false). Answers { top, all, byId, idle, cross, box, tall, stays, tops }: all has every body but the top,
 * each parent before its kids, and body.end is the index after its last one; idle: the bodies that only keep their room; tops: what the largest dot
 * of a hub stands for, a day.
 *
 * body: { id, node, kind, depth, parent, kids, leaf · hx, hy (its dot) · ax, ay, span (the middle and radius of all that is in it) ·
 *   far (from its middle to the outermost dot of it) · radii { lens key: radius } · size (the radius now) · back (the radius of what it cost before, or null) ·
 *   most (the radius of its room) · usual { lens key: the radius it mostly has } · nth (its rank among its brothers by its room) · sees (what the camera shows
 *   there) · line (its curve from the parent), reach (its length) }, all in the plane ·
 *   shown (seen from the usage too: what one cut, and the way to it) · leads (the way to what one points at).
 */
export function layoutOf(graph, { tall = false, measure = (s, size) => s.length * size * 0.54, was = null } = {}) {
  const byId = new Map();
  const idle = new Map();
  const tops = new Map(was?.tops);
  const here = was?.tall === tall ? was : null;
  const oldOf = (id) => here?.byId.get(id) ?? here?.idle.get(id) ?? null;
  const other = Boolean(was) && (was.graph.who ?? null) !== (graph.who ?? null); // the usage of somebody else
  const again = !other && was?.graph.days === graph.days && !was.graph.early; // newer figures of the same days
  const body = (node, parent) => {
    const had = oldOf(node.id);
    const old = had && had.parent?.id === parent?.id ? had : null; // who went to another team has no place there yet
    const b = {
      id: node.id,
      node,
      kind: node.kind,
      depth: node.depth,
      parent,
      kids: [],
      leaf: false,
      hx: 0,
      hy: 0,
      ax: 0,
      ay: 0,
      span: 1,
      radii: {},
      size: 0,
      line: null,
      reach: 0,
      shown: false,
      leads: false,
      idle: Boolean(node.idle),
      old,
    };
    (b.idle ? idle : byId).set(b.id, b);
    const kids = [...node.kids.map((id) => graph.byId.get(id)), ...(graph.idle?.get(node.id) ?? [])];
    const has = new Set(kids.map((n) => n.id));
    // What stood there in other days keeps its room, although this period does not have it.
    for (const k of old?.rooms ?? [])
      if (!has.has(k.id) && !(k.kind === 'person' && graph.byId.has(k.id)))
        kids.push({ ...k.node, kids: [], idle: true });
    b.kids = kids.map((n) => body(n, b));
    b.leaf = !b.kids.some((k) => !k.idle) && b.depth > 1 && !isContext(b);
    return b;
  };
  const top = body(graph.byId.get('all'), null);
  const wide = (b) => clamp(measure(b.node.label, 12, 400), 56, 124) + 16;
  /** The dearest of the last weeks first, whatever the period, and whatever failed in it or was asked about it; where no week tells it, the largest. */
  const late = (b) => graph.rates?.get(b.id)?.late ?? 0;
  const dearest = (a, b) => late(b) - late(a) || b.room - a.room || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  /** Who comes first in a place: the dearest, a context after them, and the teams before who is in none, in the order of their names. */
  const inRank = (a, b) =>
    a.kind === 'team' || a.kind === 'person'
      ? (b.kind === 'team') - (a.kind === 'team') || a.node.label.localeCompare(b.node.label) || (a.id < b.id ? -1 : 1)
      : isContext(a) - isContext(b) || dearest(a, b);
  /** In the order in which they find their places. */
  const inOrder = (list) =>
    graph.rates || list.some(isContext)
      ? [...list].sort((a, b) => isContext(a) - isContext(b) || (graph.rates ? dearest(a, b) : 0))
      : list;
  /** Finds the places round a hub, or takes the ones there are; then nothing about the hub changes. least: how far its picture goes at least. */
  const lay = (hub, near, spread, name, least, rough = false, arc = null) => {
    const list = inOrder(hub.kids);
    const even = hub.id === 'usage' ? (tall ? 'tall' : 'wide') : Boolean(hub.teams);
    hub.kept = settle(list, near, spread, name, rough, even, arc);
    if (hub.kept && hub.old?.wide) for (const k of ['mx', 'my', 'ex', 'ey', 'wide']) hub[k] = hub.old[k];
    else frame(hub, least);
    return hub.wide;
  };

  /** Those of a group that its project shows: the dearest, whatever the period. */
  const shownOf = (g) => [...g.kids].sort(inRank).slice(0, SHOWN);
  /** What nobody whose usage this is used in any week: it only keeps the room it had in the usage of others. */
  const unused = (k) => k.idle && !graph.rates?.has(k.id);
  /** How far apart those stand that the project shows, from each other and from the dot of the group, as a part of how far the group goes. */
  const airOf = (g, { wide, at }) => {
    const l = [{ x: 0, y: 0 }];
    for (const k of shownOf(g)) if (!unused(k) && at(k)) l.push(at(k));
    return Math.min(1, ...l.flatMap((a, i) => l.slice(0, i).map((b) => Math.hypot(a.x - b.x, a.y - b.y) / wide)));
  };
  /**
   * Whether a group stays as it was: most of it was there, no dot has outgrown its room, and those that the project shows now stand about as far apart
   * as those it showed then. The dearest of one person can be any of everybody's: they would stand in a clump, in a field that is mostly empty.
   */
  const holds = (g) => {
    const known = g.kids.filter((k) => k.old?.p);
    if (!g.old?.inner || known.length < 0.6 * g.kids.length) return false;
    // One that the project shows now, and that had no place, would get the one nearest to the middle.
    if (other && (known.some((k) => k.often.cost > k.room * 1.2) || shownOf(g).some((k) => !k.old?.p))) return false;
    return airOf(g, { wide: g.old.wide, at: (k) => k.old?.p }) >= g.old.air * 0.9;
  };
  /** The things of a kind round its middle. scale: how much larger they are drawn here than one level further out. rough: only to know how far they go. */
  const layGroup = (g, scale, rough) => {
    inOrder(g.kids).forEach((k, i) => {
      k.p = { c: k.room * scale, w: i < 40 ? wide(k) : 0, leg: 46 + (i % 3) * 34 };
    }); // of many, only the first ones ever show their name
    const arc = arcOf(g.parent.sides[g.node.of]);
    if (g.kids.length > SHOWN) Object.assign(arc, { first: shownOf(g).map((k) => k.p), had: (g.had ??= new Map()) });
    lay(g, 26, 1.3, 46, 120, rough, arc);
    g.air = g.kept ? g.old.air : airOf(g, { wide: g.wide, at: (k) => k.p });
    return g.wide;
  };
  /**
   * What is in a context: its parts round the middle, each kind on its side, and under them in rows what was never used, which is no part of the head. All
   * of them in one scale: the area of a dot is its tokens.
   */
  const layContext = (c) => {
    const loose = c.kids.find((k) => k.node.ghost);
    const held = c.kids.filter((k) => k !== loose);
    const key = `${c.id} tokens`;
    const now = sum([...held, ...(loose?.kids ?? [])].filter((k) => !k.idle).map((k) => k.node.now));
    if (!tops.has(key) && now > 0) tops.set(key, now);
    for (const k of [...held, ...(loose?.kids ?? [])]) {
      const r = Math.max(7, HEAD * Math.sqrt(k.node.now / (tops.get(key) ?? 1)));
      Object.assign(k, { r: every(r), often: every(r), past: null, moves: Boolean(k.old?.room && r > k.old.room) });
      k.room = k.old?.room && !k.moves ? k.old.room : r * 1.1;
    }
    const nth = {};
    for (const k of held) {
      const { of } = k.node;
      const i = (nth[of] = (nth[of] ?? -1) + 1);
      k.p = { c: k.room, w: wide(k), leg: 20, a: (HELD[of] ?? 1.6) + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 0.62 };
    }
    // In a tall window it is wider than high: the names stand beside each other, and under it there is room for the rest.
    if (!settle(held, 40, 0.8, 46) && tall) for (const { p } of held) p.x *= 1.45;
    const box = [-60, -20, 60, 46];
    const hold = (x, y, r, w) => {
      box[0] = Math.min(box[0], x - Math.max(r, w / 2));
      box[1] = Math.min(box[1], y - r);
      box[2] = Math.max(box[2], x + Math.max(r, w / 2));
      box[3] = Math.max(box[3], y + r + (w ? 36 : 0));
    };
    for (const { p } of held) hold(p.x, p.y, p.c, p.w);
    if (loose) {
      const list = loose.kids;
      const cell = Math.max(...list.map((k) => Math.max(k.room * 2, wide(k)))) + 18;
      const high = Math.max(...list.map((k) => k.room)) * 2 + 34;
      const row = Math.max(3, Math.min(4, Math.floor((box[2] - box[0]) / cell)));
      const rows = Math.ceil(list.length / row);
      list.forEach((k, i) => {
        const j = Math.floor(i / row);
        const n = j < rows - 1 ? row : list.length - row * (rows - 1);
        k.p = { c: k.room, w: wide(k), leg: 0, x: ((i % row) - (n - 1) / 2) * cell, y: (j - (rows - 1) / 2) * high };
      });
      const [ex, ey] = [(Math.min(row, list.length) * cell) / 2, (rows * high) / 2];
      Object.assign(loose, {
        mx: 0,
        my: 0,
        ex,
        ey,
        wide: Math.max(ex, ey),
        inner: Math.max(ex, ey),
        scale: 1,
        room: 3,
      });
      loose.p = { c: 0, w: 0, leg: 0, x: (box[0] + box[2]) / 2, y: box[3] + (tall ? 100 : 74) + ey };
      hold(loose.p.x, loose.p.y, ey, ex * 2);
    }
    const [ex, ey] = [(box[2] - box[0]) / 2, (box[3] - box[1]) / 2];
    Object.assign(c, { mx: box[0] + ex, my: box[1] + ey, ex, ey, wide: Math.max(ex, ey) });
  };
  /** away: where its line to the usage goes out, as an angle. */
  const layProject = (project, rough, away) => {
    const all = project.kids.filter((g) => !isContext(g));
    sizes(
      all.flatMap((g) => g.kids),
      30,
      2.4,
      project.id,
    );
    // A kind stays on its side, unless one comes that had none, or the line to the usage goes out somewhere else now.
    const old = project.old?.sides;
    const same = tall || Math.abs(turn((old?.way ?? away) - away)) < 0.3;
    const kept = same && old && all.every((g) => old[g.node.of] != null);
    const drop = (list, gone) => {
      for (const k of list.filter(gone)) for (const x of [k, ...k.kids]) idle.delete(x.id);
      return list.filter((k) => !gone(k));
    };
    if (project.old && !kept) project.kids = drop(project.kids, (g) => g.idle && !isContext(g) && g.kids.every(unused));
    const groups = project.kids.filter((g) => !isContext(g));
    const anew = project.old ? groups.filter((g) => !kept || !holds(g)) : [];
    for (const g of anew) {
      g.anew = true;
      if (!g.idle) g.kids = drop(g.kids, unused);
      for (const k of g.kids) Object.assign(k, { moves: true, room: k.fresh });
    }
    // One group that is laid out again is as large as it needs now: all find their seats again.
    if (anew.length) for (const g of project.kids) g.moves = true;
    project.anew = anew.length > 0;
    const ways =
      tall || kept
        ? []
        : sidesOf(
            groups.map((g) => g.node.of),
            away,
          );
    const side = (project.sides = kept
      ? old
      : (ways[0] ?? { ...SIDE[Math.cos(away) > 0 ? 'left' : 'right'], way: away }));
    for (const c of project.kids.filter(isContext)) {
      layContext(c);
      Object.assign(c, { inner: KNOT, room: 3, p: { c: KNOT, w: 0, leg: 14, a: side.context, dot: true } });
    }
    const seat = (g) => {
      const had = g.anew ? null : g.old;
      g.inner = had?.inner ?? 44 + 25 * Math.sqrt(Math.min(g.kids.length, SOME));
      // How much larger it is drawn from close by follows from how far it goes, so it takes two goes; an old group keeps its scale.
      g.scale = had?.scale;
      if (!g.scale) {
        g.scale = 200 / g.inner;
        g.scale = layGroup(g, g.scale, rough || g.kids.length > SOME) / g.inner;
      }
      layGroup(g, g.scale, rough);
      g.room = g.inner;
      g.p = { c: g.inner, a: side[g.node.of], ox: (g.mx / g.wide) * g.inner, oy: (g.my / g.wide) * g.inner };
      Object.assign(g.p, { w: 0, leg: 14, many: g.kids.length > DEAREST });
      // From its dot: the box of all its things, and of those that the project shows.
      const u = g.inner / g.wide;
      const box = (list) =>
        list.reduce(
          (q, { p }) => [
            Math.min(q[0], (p.x - p.c) * u),
            Math.min(q[1], (p.y - p.c) * u),
            Math.max(q[2], (p.x + p.c) * u),
            Math.max(q[3], (p.y + p.c) * u),
          ],
          [-3, -3, 3, 3],
        );
      Object.assign(g.p, { all: box(g.kids), seen: box([...g.kids].sort(inRank).slice(0, SHOWN)) });
    };
    const settled = (list, off) => {
      list.forEach(seat);
      for (const { p } of project.kids) if (p.dot) p.a = side.context;
      const arc = tall ? RAYS : { ways: [away], name: side.name, off, rough };
      lay(project, 74, 0.3, 0, 150, false, arc);
      return arc.cost ?? 0;
    };
    if (!ways.length) settled(groups, 0.35);
    // In a wide window a group may end a little beside its angle, where all has more room: then its things turn with it, and it looks again near there.
    // The best stays. One of many things does not turn, and a project that hardly counts is fine as it is.
    const few = groups.filter((g) => g.kids.length <= DEAREST);
    let [least, best] = [NEVER, null];
    for (const way of rough ? ways.slice(0, 1) : ways) {
      Object.assign(side, way);
      settled(groups, 0.35);
      for (let turns = 0, last = NEVER; turns < (rough ? 0 : 3); turns += 1) {
        for (const { p, node } of few) side[node.of] = Math.atan2(p.y - p.oy, p.x - p.ox);
        const now = settled(few, 0.1);
        if (now < least - 1e-6) [least, best] = [now, { ...side }];
        if (now > last - 1e-6) break;
        last = now;
      }
    }
    if (best && !rough) {
      Object.assign(side, best);
      settled(groups, 0.1);
    }
    const near = ({ p }) => {
      if (!tall && p.dot) return NEVER; // its context is seen from close by only, where its own dot is small
      if (tall || !p.all) return Math.hypot(p.x, p.y) - p.c;
      const [x, y] = [p.x - p.ox, p.y - p.oy];
      return Math.hypot(Math.max(0, x + p.all[0], -x - p.all[2]), Math.max(0, y + p.all[1], -y - p.all[3]));
    };
    project.hole = (Math.min(...project.kids.map(near)) / project.wide) * 0.95;
  };
  /** A team with its people round it, all as large as elsewhere; the side of its line to Team stays free. away: where that goes out, as an angle. */
  const layTeam = (k, away) => {
    for (const p of k.kids) p.p = { c: p.room, w: wide(p), leg: 26 };
    lay(k, 18, 1, 40, 0, false, [away + 0.8, away + 2 * Math.PI - 0.8]);
    k.inner = k.wide;
    k.moves = Boolean(k.old) && k.old.inner !== k.inner; // the first of it needs more room than its dot had
    // Over many stands the name of the team.
    k.p = { c: k.inner + (k.kids.length > 3 ? 12 : 0), w: 0, leg: 22, ox: k.mx, oy: k.my };
  };
  for (const region of top.kids) {
    if (isContext(region)) {
      layContext(region);
      Object.assign(region, { radii: every(3), usual: every(3), most: 3, kept: true });
      const [x, y, span] = (tall ? TALL : WIDE).context;
      region.span = span;
      hang(region, x, y);
      continue;
    }
    const kids = region.kids;
    const usage = region.id === 'usage';
    region.teams = kids.some((k) => k.kind === 'team' && k.kids.length);
    if (region.id === 'team')
      for (const k of kids.flatMap((x) => [x, ...x.kids])) {
        k.room = k.kind === 'team' ? TEAM : PERSON;
        k.r = every(k.room);
        k.often = every(k.room);
      }
    else
      sizes(kids, usage ? 40 : region.id === 'views' ? 13 : 25, usage ? 3.4 : region.id === 'views' ? 7 : 4, region.id);
    const order = inOrder(kids);
    const out = usage || region.teams ? directions(order.length, usage && !tall) : [];
    order.forEach((k, i) => {
      if (!k.kids.length) {
        const r = k.room;
        k.p = { c: r, w: wide(k), leg: usage ? 60 : 34 + (i % 2) * 26 };
        return;
      }
      if (region.teams) {
        layTeam(k, out[i] + Math.PI);
        return;
      }
      const from = k.old?.p; // one that stood there: the way its line went
      const way = from ? Math.atan2(from.oy - from.y, from.ox - from.x) : out[i] + Math.PI;
      layProject(k, i >= DEAREST || (!tall && kids.length > DEAREST), way); // of many it is done again, below
      // For somebody else its dot can be larger: in the hole between its groups there may be room for that, or it looks for another place.
      if (other && from && k.fresh > k.room) {
        if ((k.fresh / Math.max(0.08, k.hole)) * 1.12 <= k.old.inner) k.room = k.fresh;
        else if (k.often.cost > k.room * 1.2) Object.assign(k, { room: k.fresh, moves: true });
      }
      const r = k.room;
      k.weight = clamp((r - 4) / 8, 0.3, 1); // from afar what is in it is no louder than it is itself
      /** Its room, and how far its dot is from the middle of that. */
      const held = () => ({ c: k.inner, w: 0, leg: 22, ox: (k.mx / k.wide) * k.inner, oy: (k.my / k.wide) * k.inner });
      if (k.old?.inner && !k.moves) {
        k.inner = k.old.inner;
        k.p = held();
        return;
      }
      // Its own dot fits in the hole between its groups, and what is in it has a room by its number; a project that hardly counts is
      // drawn smaller, so that thirty of them do not hide the three that matter.
      k.inner = Math.max(
        (r / Math.max(0.08, k.hole)) * 1.12,
        (24 + 14 * Math.sqrt(sum(k.kids.map((g) => (isContext(g) ? 0 : g.kids.length))))) *
          clamp(0.5 + (r - 4) / 16, 0.5, 1),
      );
      // Of a large company the dearest have the room of a small one, and the rest hardly any: else no dot would show what it costs.
      if (kids.length > DEAREST) k.inner = Math.min(k.inner, i < DEAREST ? 130 : 26);
      // With one or two groups its dot is not in the middle of its room: the room holds it whole all the same.
      k.inner = Math.max(k.inner, (r + 2) / (1 - Math.min(0.75, Math.hypot(k.mx, k.my) / k.wide)));
      k.p = held();
    });
    lay(region, usage ? 12 : 18, usage ? 0.5 : 1, usage ? 0 : 40, LEAST[region.id] ?? 92);
    // What is in a project was laid out again: its dot stays where it was, and its room goes round it.
    for (const { old, p, anew, moves } of kids)
      if (anew && old?.p && !moves && region.kept) {
        p.x += p.ox - old.p.ox;
        p.y += p.oy - old.p.oy;
      }
    // Of many projects, and of a new one, only now one knows where it stands: in it the way back is where its line really goes.
    if (usage && !tall)
      order.forEach((k, i) => {
        if (!k.kids.length || (k.old?.sides && !k.moves && region.kept)) return;
        const a = Math.atan2(k.p.y - k.p.oy, k.p.x - k.p.ox);
        if (Math.abs(turn(a + Math.PI - (k.sides.way ?? NEVER))) < 0.05) return;
        layProject(k, i >= DEAREST, a + Math.PI);
        const [ox, oy] = [(k.mx / k.wide) * k.inner, (k.my / k.wide) * k.inner];
        Object.assign(k.p, { x: k.p.x + ox - k.p.ox, y: k.p.y + oy - k.p.oy, ox, oy }); // its dot stays there
      });
    Object.assign(region, { radii: every(3), usual: every(3), most: 3 }); // its dot is a knot, whatever it stands for
    [region.ax, region.ay, region.span] = (tall ? TALL : WIDE)[region.id] ?? [0, 0, 100];
    put(region);
  }
  // How many of a region the whole shows. Of a crowd three dots stand for all, and nobody is named: any three would be a choice.
  for (const r of top.kids) {
    const teams = Math.min(FEW, r.kids.filter((k) => k.kind === 'team').length); // each stands for its people there
    const n = r.kids.filter((k) => k.kind !== 'team').length;
    const few = Math.max(2, FEW - teams);
    r.first = r.id === 'usage' ? FEW : isContext(r) ? 0 : n <= few ? teams + n : teams || 3; // of a context the whole shows its dot alone, and beside teams no crowd
    r.crowd = r.id === 'team' && n > few && !teams;
  }
  // Where the regions stand follows from what is in them: while that is so, they stay.
  if (top.kids.every((r) => r.old && r.kept))
    for (const r of top.kids) {
      if (isContext(r)) {
        hang(r, r.old.hx, r.old.hy);
        continue;
      }
      [r.ax, r.ay] = [r.old.ax, r.old.ay];
      put(r);
    }
  else spread(top.kids, tall, inRank);

  const rooms = [];
  const add = (list) => (b) => {
    b.i = list.length;
    list.push(b);
    b.kids.forEach(add(list));
    b.end = list.length;
  };
  top.kids.forEach(add(rooms));
  weave(rooms);
  for (const p of [top, ...rooms]) {
    p.rooms = p.kids;
    [...p.kids].sort(inRank).forEach((k, i) => {
      k.nth = i;
    });
  }
  // What the camera has in sight at the whole, at a region and at a project: always the same, whatever the period.
  top.sees = top.kids.flatMap((r) => (r.node.away ? [] : [r, ...r.kids.filter((k) => k.nth < r.first)]));
  for (const b of rooms)
    if (isContext(b)) b.sees = [b, ...b.kids.flatMap((k) => (k.node.ghost ? k.kids : [k]))];
    else if (b.depth === 1) b.sees = [b, ...b.kids, ...(b.teams ? b.kids.flatMap((k) => k.kids) : [])];
    else if (b.kind === 'team') b.sees = [b, ...b.kids];
    else if (b.kind === 'project')
      b.sees = [b, ...b.kids, ...b.kids.flatMap((g) => (isContext(g) ? [] : g.kids.filter((k) => k.nth < SHOWN)))];
  // From here on only those are there that this period has.
  for (const p of [top, ...rooms]) p.kids = p.kids.filter((k) => !k.idle);
  const all = [];
  top.kids.forEach(add(all));
  const stays =
    Boolean(here) && all.every(({ old, hx, hy }) => !old || Math.abs(old.hx - hx) + Math.abs(old.hy - hy) < 1e-6);
  // A thing can stand a little outside the room of what it is in: this is how far they really go.
  for (const b of all) {
    b.far = 0;
    for (let i = b.i; i < b.end; i += 1) {
      const k = all[i];
      b.far = Math.max(b.far, Math.hypot(k.hx - b.ax, k.hy - b.ay) + k.most);
    }
  }
  const box = top.kids.reduce(
    (q, r) => {
      const u = r.span / r.wide;
      return [
        Math.min(q[0], r.ax - u * r.ex),
        Math.min(q[1], r.ay - u * r.ey),
        Math.max(q[2], r.ax + u * r.ex),
        Math.max(q[3], r.ay + u * r.ey),
      ];
    },
    [NEVER, NEVER, -NEVER, -NEVER],
  );
  const cross = [];
  // The same thing in two projects is joined only when one looks at it: drawn all at once these lines would say nothing.
  for (const l of graph.links)
    if (l.kind !== 'same' && byId.has(l.a) && byId.has(l.b) && byId.get(l.b).parent.id !== l.a)
      cross.push({ a: byId.get(l.a), b: byId.get(l.b), kind: l.kind, now: l.now, line: null });
  for (const x of cross) {
    const s = swayOf(`${x.a.id}~${x.b.id}`) * 0.8;
    x.line = curve(new Array(8), x.a.hx, x.a.hy, x.b.hx, x.b.hy, s * 1.6, -s);
  }
  for (const b of [top, ...rooms]) b.old = null; // or every layout would keep all those before it
  return { graph, top, all, byId, idle, cross, box, tall, stays, tops };

  /**
   * The area is the figure of a day: r = most × √(figure / largest), one scale for brothers that count in one unit, and for every period: `largest` is what
   * the largest of them mostly is a day (graph.rates), or, where no week tells it, what it was when one first looked. A week can be larger than that, up to
   * PEAK. Never under `least`. room: the radius of its largest day in any week, which it keeps free.
   */
  function sizes(list, most, least, hub) {
    for (const b of list) Object.assign(b, { r: {}, often: {}, room: least, past: null });
    for (const lens of LENSES) {
      const rate = (b) => (lens === 'cost' ? graph.rates?.get(b.id) : null);
      const day = (b, v) => (v ?? 0) / (b.kind === 'view' ? 1 : (graph.span ?? 1));
      const unit = (b) => figure(b.node, lens)?.unit ?? '';
      const top = {};
      const told = {};
      for (const b of list) {
        const u = b.idle && !b.node.unit ? '' : unit(b);
        const w = rate(b);
        if (w) told[u] = Math.max(told[u] ?? 0, w.usual, w.most / PEAK);
        if (!b.idle) top[u] = Math.max(top[u] ?? 1e-9, day(b, sizeOf(b.node, lens)));
      }
      for (const u of Object.keys(top)) {
        const key = `${hub} ${lens} ${u}`;
        if (told[u]) top[u] = told[u];
        else if (tops.has(key)) top[u] = Math.max(tops.get(key), top[u] / PEAK);
        tops.set(key, top[u]);
      }
      for (const b of list) {
        const of = top[unit(b)] ?? 1e-9;
        const r = (v) => Math.max(least, most * Math.sqrt(Math.min(v / of, PEAK * 1.3)));
        const w = rate(b);
        b.r[lens] = r(day(b, sizeOf(b.node, lens)));
        b.often[lens] = w ? r(w.usual) : (b.old?.often?.[lens] ?? b.r[lens]);
        b.room = Math.max(b.room, w ? Math.max(b.r[lens], r(w.most)) : b.r[lens] * AIR);
        const m = lens === 'cost' && !b.idle ? moveAt(b.node) : null;
        if (m && !m.first)
          b.past = most * Math.sqrt(Math.max(0, Math.min(day(b, sizeOf(b.node, lens) - m.delta) / of, PEAK * 1.3)));
      }
    }
    for (const b of list) {
      b.fresh = b.room; // what it would have if nothing had been there
      if (!b.old?.room) continue;
      // Other days and other lenses never move a dot. In newer figures of the same days its cost can outgrow its room: then it looks for another place.
      if (again && b.r.cost > Math.max(b.old.room * 1.2, b.old.r.cost)) b.moves = true;
      else b.room = b.old.room;
    }
  }
}
const every = (r) => Object.fromEntries(LENSES.map((k) => [k, r]));

/**
 * Finds the places round a hub: springs to the middle, a push between all, and nobody on anybody or on the name under another one.
 * The same answer each time. `b.p`: c its radius, w the width of its name (0: none), leg how far out, a its angle. name: half the room the hub's own name
 * needs. even ('tall' or 'wide', the window): up to DEAREST of them stand like the ribs of a fan (fan()). arc: they stand on that side of the hub only, [from, to], up to DEAREST of them
 * as a fan too; RAYS: each on the ray of its own angle; { ways, name, off }: the same in a wide window, for seats(). Where most of them have a place they keep it, and who is new gets the nearest
 * free one: then it answers true.
 */
function settle(bodies, hub, spread = 1, name = 0, rough = false, even = false, arc = null) {
  const n = bodies.length;
  if (!n) return true;
  const l = bodies.map((b) => b.p);
  const known = bodies.filter((b) => b.old?.p && !b.moves);
  if (known.length >= 0.6 * n) {
    for (const b of known) Object.assign(b.p, { x: b.old.p.x, y: b.old.p.y, c: b.old.p.c });
    const there = known.map((b) => b.p);
    for (const b of bodies)
      if (!known.includes(b)) {
        findRoom(b.p, there, even ? hub + LINE : hub, name);
        there.push(b.p);
      }
    return true;
  }
  if (arc === RAYS) {
    rays(l, hub);
    return false;
  }
  if (arc?.ways) {
    arc.cost = seats(l, arc);
    return false;
  }
  if (n === 1) {
    const p = l[0];
    const a = arc ? (arc[0] + arc[1]) / 2 : (p.a ?? (even === 'wide' ? Math.PI : 2.2));
    const d = hub + p.c + 26;
    p.x = Math.cos(a) * d;
    p.y = Math.sin(a) * d;
    return false;
  }
  if (even && n <= DEAREST) {
    fan(l, hub, null, even === 'wide');
    return false;
  }
  if (arc?.first) {
    round(l, hub, name, arc);
    return false;
  }
  if (arc && n <= DEAREST) {
    fan(l, hub, arc);
    return false;
  }
  /** Turns one out of the side that stays free, to the end of the arc that is nearer. */
  const stay = (p) => {
    const off = turn(Math.atan2(p.y, p.x) - (arc[0] + arc[1]) / 2);
    const over = Math.abs(off) - (arc[1] - arc[0]) / 2;
    if (over <= 0) return;
    const d = Math.hypot(p.x, p.y);
    const a = Math.atan2(p.y, p.x) - Math.sign(off) * over;
    p.x = Math.cos(a) * d;
    p.y = Math.sin(a) * d;
  };
  l.forEach((p, i) => {
    const a = arc ? arc[0] + (((i + 0.5) * 0.618034) % 1) * (arc[1] - arc[0]) : (p.a ?? i * 2.39996 + 0.6);
    const d = hub + p.c + 40 * spread * Math.sqrt(i / 4 + 0.4);
    p.x = Math.cos(a) * d;
    p.y = Math.sin(a) * d;
  });
  const steps = rough ? 30 : n > MANY ? 120 : n > SOME ? 220 : 420;
  const cool = steps * 0.786; // the last fifth only parts what still touches
  for (let t = 0; t < steps; t += 1) {
    const heat = t < cool ? 1 - t / cool : 0;
    for (const p of l) {
      const d = Math.hypot(p.x, p.y) || 1;
      const least = hub + p.c;
      const q = ((d - least - p.leg) / d) * (0.05 * heat + 0.012);
      p.x -= p.x * q;
      p.y -= p.y * q;
      if (d < least) {
        p.x *= least / d;
        p.y *= least / d;
      }
      if (arc) stay(p);
      if (name && !arc) {
        const ex = name + Math.max(p.c, 0) - Math.abs(p.x);
        const over = p.y + p.c - 2;
        const under = 46 - (p.y - p.c);
        if (ex > 0 && over > 0 && under > 0) {
          if (ex < Math.min(over, under)) p.x += Math.sign(p.x || 1) * ex * 0.5;
          else if (p.y > 16) p.y += under * 0.5;
          else p.y -= over * 0.5;
        }
      }
    }
    for (let i = 0; i < n; i += 1)
      for (let j = i + 1; j < n; j += 1) {
        const a = l[i],
          b = l[j];
        let dx = b.x - a.x,
          dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const o = a.c + b.c + 5 - d;
        if (!heat && o <= 0 && !(a.w && b.w)) continue;
        const push = (260 * spread * heat) / (d * d + 60);
        dx /= d;
        dy /= d;
        a.x -= dx * push;
        a.y -= dy * push;
        b.x += dx * push;
        b.y += dy * push;
        if (o > 0) {
          const wa = b.c / (a.c + b.c);
          const m = o * 0.6;
          a.x -= dx * m * wa;
          a.y -= dy * m * wa;
          b.x += dx * m * (1 - wa);
          b.y += dy * m * (1 - wa);
        }
        if (a.w && b.w) {
          const ex = (a.w + b.w) / 2 - Math.abs(b.x - a.x);
          if (ex <= 0) continue;
          const ey = Math.min(a.y + a.c, b.y + b.c) + 32 - Math.max(a.y - a.c, b.y - b.c);
          if (ey <= 0) continue;
          if (ex < ey * 1.4) {
            const s = Math.sign(b.x - a.x || 1) * ex * 0.26;
            a.x -= s;
            b.x += s;
          } else {
            const s = Math.sign(b.y - a.y || 1) * ey * 0.26;
            a.y -= s;
            b.y += s;
          }
        }
      }
  }
  // Names may give way later; dots may not. Whoever still touches is parted, whatever it does to the names.
  for (let t = 0, hit = true; hit && t < 400; t += 1) {
    hit = false;
    for (const p of l) {
      const d = Math.hypot(p.x, p.y) || 1;
      const least = hub + p.c;
      if (d < least - 1e-3) {
        p.x *= least / d;
        p.y *= least / d;
        hit = true;
      }
      if (arc && t < 300) stay(p);
    }
    for (let i = 0; i < n; i += 1)
      for (let j = i + 1; j < n; j += 1) {
        const a = l[i],
          b = l[j];
        const dx = b.x - a.x,
          dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const o = a.c + b.c + 0.5 - d;
        if (o <= 1e-3) continue;
        hit = true;
        const m = (o * 0.55) / d;
        a.x -= dx * m;
        a.y -= dy * m;
        b.x += dx * m;
        b.y += dy * m;
      }
  }
  return false;
}
/** The shortest line from the middle to the room of a project. */
const LINE = 60;
/**
 * A few round a hub: the angles between them are the same, and one side, at the right under the hub, stays free for the hub's own name. Each stands as far
 * as it can from those that count more. A small one has a long line too: near the middle its name would lie on those of the others. It is the dot of a
 * project that stands there, and its room goes with it.
 */
function fan(l, hub, arc = null, beside = false) {
  const n = l.length;
  const gap = Math.max(1.92, (2 * Math.PI) / n);
  // On an arc a few do not go to its ends: they stand round the middle of it, away from the line that comes in.
  const step = arc ? Math.min(1.15, (arc[1] - arc[0]) / (n - 1)) : (2 * Math.PI - gap) / (n - 1);
  const start = arc ? (arc[0] + arc[1] - step * (n - 1)) / 2 : beside && n === 2 ? Math.PI : Math.PI / 4 + gap / 2;
  const [line, near, least] = arc ? [34, 62, 120] : [LINE, 115, 200];
  const out = Math.max(least, ...l.map((p) => hub + p.c + line));
  const reach = n > 6 ? [0.68, 0.96, 0.82] : [0.74, 0.96];
  const free = l.map((_, i) => i);
  const middle = Math.floor(n * 0.4);
  // In a wide window the dearest of a few stands beside the usage: then its line leaves it between two corners, and each kind of thing in it has a corner of its own.
  const level = free
    .filter((i) => Math.abs(Math.sin(start + i * step)) < 0.5)
    .reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a), n - 1);
  const there = [];
  const apart = (i, j) => Math.min(Math.abs(i - j) * step, 2 * Math.PI - Math.abs(i - j) * step);
  const alone = (i) => Math.min(...there.map((o) => apart(i, o.slot)));
  /** Puts one on its ray, d or farther from the middle: its room on no other, and its dot with room for a name beside each. */
  const put = (o, d) => {
    for (; ; d += 6) {
      const [x, y] = [Math.cos(o.a) * d, Math.sin(o.a) * d];
      const { p } = o;
      Object.assign(o, { x, y, d });
      [p.x, p.y] = [x + (p.ox ?? 0), y + (p.oy ?? 0)];
      const clear = (q) =>
        q === o || (Math.hypot(q.p.x - p.x, q.p.y - p.y) > q.p.c + p.c + 5 && Math.hypot(q.x - x, q.y - y) > near);
      if (Math.hypot(p.x, p.y) > hub + p.c && there.every(clear)) return;
    }
  };
  for (const p of l) {
    const slot = there.length
      ? free.reduce((best, i) => (alone(i) > alone(best) + 1e-9 ? i : best))
      : beside && n <= 6
        ? level
        : middle;
    free.splice(free.indexOf(slot), 1);
    const o = { p, slot, a: start + slot * step };
    put(o, Math.max(hub + p.c + line, out * reach[slot % reach.length]));
    there.push(o);
  }
  // The picture is as large as the longest line: beside it no other is short.
  const longest = Math.max(...there.map((o) => o.d));
  const short = longest * (arc ? 0.6 : 0.45);
  for (const o of there) if (o.d < short) put(o, short);
}
/**
 * A group with more than its project shows: arc.first, those it shows, stand like the ribs of a fan and as far out as anybody, or they would be a clump in
 * the middle of an empty field. All the others find room between them, off their lines.
 */
function round(l, hub, name, arc) {
  const { first, had } = arc;
  // A project tries its groups on the same side more than once.
  const key = `${arc[0]} ${l.map((p) => p.c)}`;
  if (had.has(key)) {
    l.forEach((p, i) => ([p.x, p.y] = had.get(key)[i]));
    return;
  }
  const rest = l.filter((p) => !first.includes(p));
  const [from, to] = [arc[0] + 0.08, arc[1] - 0.08]; // the group can stand a little beside its side
  fan(first, hub, [from, to]);
  const at = first.map(({ x, y }) => [x, y]);
  const reach = (p) => Math.hypot(p.x, p.y) + p.c;
  const edge = Math.max(...first.map(reach));
  // About what the others and their names need, so that few tries are enough.
  const area = sum(rest.map((p) => (p.w ? (p.w + 6) * (2 * p.c + 34) : (2 * p.c + 6) ** 2)));
  const need = Math.sqrt(hub * hub + (2 * area) / 0.62 / (to - from));
  for (let far = Math.max(1, need / edge); ; far *= 1.12) {
    first.forEach((p, i) => {
      [p.x, p.y] = at[i].map((v) => v * far);
    });
    const there = [...first];
    const fits = rest.every((p) => {
      findRoom(p, there, hub, name, arc);
      there.push(p);
      return far > 40 || reach(p) <= edge * far;
    });
    if (fits) break;
  }
  had.set(
    key,
    l.map((p) => [p.x, p.y]),
  );
}
/** Where fan() puts each of n round the usage, as angles: what is in a project turns the side for its name away from its line to the usage. */
function directions(n, wide) {
  if (n < 2) return [wide ? Math.PI : 2.2];
  const l = Array.from({ length: n }, () => ({ c: 1 }));
  if (n > DEAREST) return l.map((_, i) => i * 2.39996 + 0.6);
  fan(l, 12, null, wide);
  return l.map((p) => Math.atan2(p.y, p.x));
}
/** Each on the ray of its own angle, as near as the others let it: the dot of a group stands on the ray, and its room goes with it. */
const RAYS = 'rays';
function rays(l, hub) {
  const there = [];
  for (const p of [...l].sort((a, b) => b.c - a.c)) {
    for (let d = hub; ; d += 4) {
      p.x = Math.cos(p.a) * d + (p.ox ?? 0);
      p.y = Math.sin(p.a) * d + (p.oy ?? 0);
      if (Math.hypot(p.x, p.y) > hub + p.c && there.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > q.c + p.c + 5))
        break;
    }
    there.push(p);
  }
}
/**
 * Two ways for the kinds to stand round their project in a wide window, in the order of SIDE; the way back to the usage (an angle) has a gap of its own in
 * both. Each on its usual side, and only who is near the way goes aside; or all with even gaps. Beside the angles of the kinds that of the context, in the
 * gap that is highest, and of the project's name.
 */
function sidesOf(kinds, way) {
  const round = Object.entries({ skill: -0.785, routine: 0.785, server: 2.356, model: 3.927 }).filter(([k]) =>
    kinds.includes(k),
  );
  const n = round.length;
  const aside = (a) => {
    const d = turn(a - way);
    return Math.abs(d) < 0.8 ? way + (d < 0 ? -0.8 : 0.8) : a;
  };
  const free = [0, 2.4, 2.6, 2.2, 1.82][n];
  const step = n > 1 ? (2 * Math.PI - free) / (n - 1) : 0;
  const at = (j) => way + free / 2 + j * step;
  const turned = (by) => round.map((_, j) => [round[(j + by) % n][0], at(j), round[(j + by) % n][1]]);
  const off = (list) => sum(list.map(([, a, usual]) => turn(a - usual) ** 2));
  const even = round.map((_, by) => turned(by)).reduce((a, b) => (off(b) < off(a) - 1e-9 ? b : a), turned(0));
  return [round.map(([k, a]) => [k, aside(a)]), even].map((list) => {
    const from = (a) => (((a - way) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const angles = list.map(([, a]) => from(a)).sort((a, b) => a - b);
    const gaps =
      n > 2
        ? angles.slice(1).map((a, j) => way + (a + angles[j]) / 2)
        : n === 2
          ? [1 / 3, 2 / 3].map((q) => way + lerp(angles[0], angles[1], q))
          : [way + Math.PI / 2, way - Math.PI / 2];
    const context = gaps.reduce((a, b) => (Math.sin(b) < Math.sin(a) - 1e-9 ? b : a));
    const name = gaps
      .filter((a) => a !== context)
      .reduce((a, b) => (Math.abs(Math.cos(b)) > Math.abs(Math.cos(a)) ? b : a));
    return { ...Object.fromEntries(list), context, name, way };
  });
}
/**
 * What a field has round its dots in a wide window (web/graph-draw.mjs), the gap between two (names make a field wider), and the room for the dots of a
 * project there, in pixels.
 */
const FIELD = { x: 62, y: 48, foot: 16, gapX: 56, gapY: 36, w: 540, h: 570 };
/** Half the side of the hole for the dot of the project itself, in pixels: from afar that dot is large. */
const HOLE = 84;
/**
 * Puts the groups of a project round it: each near the ray of its angle (off: so far from it at most, and hardly one of many things, which does not turn
 * with it), with the way back to the usage free, which lies
 * between two angles, and room for the context and for the name of the project. All together are about as high as wide, like the room they are shown in,
 * and as large there as can be. Answers how good it is, the less the better.
 */
function seats(l, { ways, name, off, rough }) {
  const groups = l.filter((p) => p.all);
  const rays = ways.map((a) => [Math.cos(a) * 4000, Math.sin(a) * 4000]);
  const dot = l.find((p) => p.dot);
  let k = 1.2; // pixels a unit: how large the fields are follows from how far all of it goes, and that from the fields
  let [hold, hole] = [[], null];
  /** Whether two boxes [l, t, r, b] meet, the first with its dot at x, y, the second at u, v. */
  const meet = (a, x, y, b, u, v) =>
    a[0] + x < b[2] + u && a[2] + x > b[0] + u && a[1] + y < b[3] + v && a[3] + y > b[1] + v;
  /** The boxes for this k, from the dot of each: its field, that with half the gap round it, and that with the air beside the way back. */
  const measureAll = () => {
    for (const p of groups) {
      const s = p.seen;
      const grown = (part, by = 0) => {
        const [x, y] = [(FIELD.x + FIELD.gapX * part + by) / k, (FIELD.y + FIELD.gapY * part + by) / k];
        return [s[0] - x, s[1] - y, s[2] + x, s[3] + y + FIELD.foot / k];
      };
      Object.assign(p, { field: grown(0), wide: grown(0.5), aside: grown(0.5, 22) });
    }
    const spot = (a, near, w, h) => {
      const [x, y] = [Math.cos(a) * (near + w), Math.sin(a) * (near + h)];
      return [(x - w) / k, (y - h) / k, (x + w) / k, (y + h) / k];
    };
    hold = [spot(name, 16, 54, 19), [-14 / k, -14 / k, 14 / k, 14 / k]];
    // From afar its own dot is large: it needs a hole between all the things.
    hole = [-HOLE / k, -HOLE / k, HOLE / k, HOLE / k];
    if (!dot) return;
    const d = Math.max(74 / k, 44);
    Object.assign(dot, { x: Math.cos(dot.a) * d, y: Math.sin(dot.a) * d });
    hold.push([dot.x - 34 / k, dot.y - 44 / k, dot.x + 34 / k, dot.y + 44 / k]);
  };
  const clear = (p) => {
    const { u, v } = p;
    if (meet(p.all, u, v, hole, 0, 0)) return false;
    for (const b of hold) if (meet(p.wide, u, v, b, 0, 0)) return false;
    for (const q of groups)
      if (q !== p && (meet(p.wide, u, v, q.wide, q.u, q.v) || meet(p.all, u, v, q.all, q.u, q.v))) return false;
    return !rays.some(([x, y]) => onRay(x, y, p.aside, u, v));
  };
  /** Its line goes where it should, and through no other group. */
  const straight = (p) =>
    Math.abs(turn(Math.atan2(p.v, p.u) - p.a)) <= (p.many ? 0.02 : off) &&
    groups.every((q) => q === p || !(onRay(p.u, p.v, q.field, q.u, q.v) || onRay(q.u, q.v, p.field, p.u, p.v)));
  const size = () => {
    const o = [NEVER, NEVER, -NEVER, -NEVER];
    for (const { u, v, seen } of groups) {
      o[0] = Math.min(o[0], u + seen[0]);
      o[1] = Math.min(o[1], v + seen[1]);
      o[2] = Math.max(o[2], u + seen[2]);
      o[3] = Math.max(o[3], v + seen[3]);
    }
    return [o[2] - o[0], o[3] - o[1]];
  };
  const inTurn = [...groups].sort((a, b) => turn(a.a - ways[0] - Math.PI) - turn(b.a - ways[0] - Math.PI));
  /** How small all has to be drawn, how much of the room stays empty, how uneven the gaps between neighbours are, and how far all is from the project. */
  const cost = () => {
    const [w, h] = size();
    let [least, most, far] = [NEVER, 0, 0];
    inTurn.forEach((p, i) => {
      far += Math.hypot(p.u, p.v);
      if (!i) return;
      const q = inTurn[i - 1];
      const [a, b] = [p.wide, q.wide];
      const [x, y] = [p.u - q.u, p.v - q.v];
      const gap = Math.max(a[0] + x - b[2], b[0] - a[2] - x, a[1] + y - b[3], b[1] - a[3] - y) * k;
      least = Math.min(least, gap);
      most = Math.max(most, gap);
    });
    const uneven = inTurn.length > 2 ? most - least : 0;
    const [x, y] = [(w * k) / FIELD.w, (h * k) / FIELD.h];
    return Math.max(x, y) + 0.3 * Math.abs(x - y) + 0.0004 * (uneven + (k * far) / groups.length);
  };
  /** From where they are, each goes step by step to where all of it can be drawn larger. */
  const settleAll = (steps) => {
    let now = cost();
    for (const step of steps)
      for (let moved = true, n = 0; moved && n < 30; n += 1) {
        moved = false;
        for (const p of groups)
          for (let i = 0; i < 8; i += 1) {
            const { u, v } = p;
            p.u += Math.cos((i * Math.PI) / 4) * step;
            p.v += Math.sin((i * Math.PI) / 4) * step;
            const then = cost();
            if (then < now - 1e-5 && clear(p) && straight(p)) {
              now = then;
              moved = true;
            } else [p.u, p.v] = [u, v];
          }
      }
  };
  // The larger it is drawn, the less room its fields take of it: the first size at which all of it fits is the one.
  for (k = rough ? 1.3 : 1.7; ; k *= rough ? 0.85 : 0.92) {
    measureAll();
    let d = 30;
    do {
      d += 8;
      for (const p of groups) [p.u, p.v] = [Math.cos(p.a) * d, Math.sin(p.a) * d];
    } while (d < 1500 && !groups.every(clear));
    settleAll(rough ? [30] : [40, 16]);
    const [w, h] = size();
    if (Math.max(w / FIELD.w, h / FIELD.h) * k < 1.03 || k < 0.5) break;
  }
  if (!rough) settleAll([12, 5]);
  for (const p of groups) [p.x, p.y] = [p.u + p.ox, p.v + p.oy];
  return cost() - k; // the larger the better
}
/** Whether the ray from 0, 0 to x, y goes through a box [l, t, r, b] that hangs at u, v. */
function onRay(x, y, box, u, v) {
  const [dx, dy] = [x || 1e-9, y || 1e-9];
  const [a, b, c, d] = [(box[0] + u) / dx, (box[2] + u) / dx, (box[1] + v) / dy, (box[3] + v) / dy];
  return Math.max(0, Math.min(a, b), Math.min(c, d)) < Math.min(1, Math.max(a, b), Math.max(c, d));
}
/**
 * The side of a group its things stand on, [from, to]: not where the line to its project goes out, and not on the corner beside that, where its own name has
 * room. side: the angle of the group in its project.
 */
function arcOf(side = 0) {
  const back = side + Math.PI;
  const way = [0, 1, 2, 3]
    .map((i) => turn(Math.PI / 4 + (i * Math.PI) / 2 - back))
    .filter((x) => Math.abs(x) > CORNER + 0.1)
    .reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  const [from, to] = way > 0 ? [way + CORNER, 2 * Math.PI - BESIDE] : [BESIDE, 2 * Math.PI + way - CORNER];
  return [back + from, back + to];
}
/**
 * The free place for p that is nearest to the hub: on no other dot (there), under no other name and on no name. arc: only on that side of the hub, and on
 * no line to one of arc.first.
 */
function findRoom(p, there, hub, name, arc = null) {
  const lines = (arc?.first ?? []).map((o) => {
    const d = Math.hypot(o.x, o.y);
    return [o.x / d, o.y / d, d];
  });
  const onLine = (x, y) =>
    lines.some(([u, v, d]) => {
      const along = x * u + y * v;
      return along > 0 && along < d && Math.abs(x * v - y * u) < p.c + 5;
    });
  const free = (x, y) =>
    !onLine(x, y) &&
    !(name && Math.abs(x) < name + p.c && y + p.c > 2 && y - p.c < 46) &&
    there.every((o) => {
      if ((o.x - x) ** 2 + (o.y - y) ** 2 < (o.c + p.c + 5) ** 2) return false;
      if (!(o.w && p.w) || Math.abs(o.x - x) >= (o.w + p.w) / 2) return true;
      return Math.min(o.y + o.c, y + p.c) + 32 <= Math.max(o.y - o.c, y - p.c);
    });
  for (let d = hub + p.c + 12, i = 0; ; d += 9, i += 1) {
    const n = 14 + i;
    for (let j = 0; j < n; j += 1) {
      // From the side it would have, a step to the left and one to the right of it in turn.
      const a = arc
        ? arc[0] + 0.12 + ((j + 0.5) / n) * (arc[1] - arc[0] - 0.24)
        : (p.a ?? 0.6 + there.length * 2.39996) + ((j % 2 ? 1 : -1) * Math.ceil(j / 2) * 2 * Math.PI) / n;
      [p.x, p.y] = [Math.cos(a) * d, Math.sin(a) * d];
      if (i > 240 || free(p.x, p.y)) return;
    }
  }
}

/** The true middle of a finished picture and how far it goes, so that it fills the room it gets. */
function frame(b, least = 0) {
  const e = b.kids.reduce(
    (q, { p }) => {
      const w = Math.max(p.c, p.w * 0.36);
      return [
        Math.min(q[0], p.x - w),
        Math.min(q[1], p.y - p.c),
        Math.max(q[2], p.x + w),
        Math.max(q[3], p.y + p.c + (p.w ? 26 : 0)),
      ];
    },
    [-12, -12, 12, 26],
  );
  b.mx = (e[0] + e[2]) / 2;
  b.my = (e[1] + e[3]) / 2;
  b.ex = (e[2] - e[0]) / 2;
  b.ey = (e[3] - e[1]) / 2;
  b.wide = Math.max(b.ex, b.ey, least);
  return b.wide;
}

/** From the picture a body has of its own to the one plane, down to the last leaf. */
function put(b) {
  const u = b.span / b.wide;
  b.hx = b.ax - b.mx * u;
  b.hy = b.ay - b.my * u;
  for (const k of b.kids) {
    k.hx = k.ax = b.hx + k.p.x * u;
    k.hy = k.ay = b.hy + k.p.y * u;
    const s = b.kind === 'group' ? u * b.scale : u; // what settle() made room for
    k.most = (b.kind === 'project' ? 3 : (k.room ?? 3)) * s;
    k.radii = Object.fromEntries(LENSES.map((key) => [key, Math.min(k.most, (k.r?.[key] ?? 3) * s)]));
    k.usual = Object.fromEntries(LENSES.map((key) => [key, Math.min(k.most, (k.often?.[key] ?? 3) * s)]));
    k.back = k.past == null ? null : Math.min(k.most * 1.1, k.past * s);
    if (!k.kids.length && k.kind !== 'context') k.span = b.span * 0.2;
    else {
      k.span = k.inner * u;
      if (k.kids.length) put(k);
    }
  }
}

/** Puts a context with its dot at x, y: what is in it can come later, and its dot stays where it is. */
function hang(b, x, y) {
  const u = b.span / b.wide;
  [b.ax, b.ay] = [x + b.mx * u, y + b.my * u];
  put(b);
}

/**
 * The fields round boxes of dots: each box { x0, y0, x1, y1, v (how much it is there, 0 to 1) } with px and py of air round it and `foot` more
 * under it. Where two would meet, they part in the middle between their dots.
 */
export function partBoxes(list, px, py, foot = 0) {
  const out = list.map((b) => ({ ...b, x0: b.x0 - px, y0: b.y0 - py, x1: b.x1 + px, y1: b.y1 + py + foot }));
  return partAt(out, list);
}
/** Parts the boxes of `out` where two meet, in the middle between what they hold: the boxes of `list`. */
export function partAt(out, list) {
  for (let i = 0; i < list.length; i += 1)
    for (let j = i + 1; j < list.length; j += 1) {
      const [a, b] = [list[i], list[j]];
      if (
        Math.min(out[i].x1, out[j].x1) <= Math.max(out[i].x0, out[j].x0) ||
        Math.min(out[i].y1, out[j].y1) <= Math.max(out[i].y0, out[j].y0)
      )
        continue;
      // Between the dots themselves, on the side where there is most room.
      const [gx, gy] = [Math.max(b.x0 - a.x1, a.x0 - b.x1), Math.max(b.y0 - a.y1, a.y0 - b.y1)];
      const [lo, hi, gap] = gx >= gy ? ['x0', 'x1', gx] : ['y0', 'y1', gy];
      const [f, l] = a[lo] + a[hi] < b[lo] + b[hi] ? [i, j] : [j, i];
      const mid = (list[f][hi] + list[l][lo]) / 2;
      const air = Math.max(0, Math.min(3, gap / 4));
      out[f][hi] = lerp(out[f][hi], Math.min(out[f][hi], mid - air), Math.min(1, (list[l].v ?? 1) * 1.5));
      out[l][lo] = lerp(out[l][lo], Math.max(out[l][lo], mid + air), Math.min(1, (list[f].v ?? 1) * 1.5));
    }
  return out;
}

/** Moves the regions beside the usage out until the whole has room for the field of each. first: who of them the whole shows (a way to sort). */
function spread(regions, tall, first) {
  const box = (r) => {
    const l = [...r.kids].sort(first).slice(0, r.first);
    const o = [NEVER, NEVER, -NEVER, -NEVER];
    for (const k of [r, ...l]) {
      const q = k.most ?? 0;
      o[0] = Math.min(o[0], k.hx - q);
      o[1] = Math.min(o[1], k.hy - q);
      o[2] = Math.max(o[2], k.hx + q);
      o[3] = Math.max(o[3], k.hy + q);
    }
    return o;
  };
  const boxes = regions.map(box);
  const whole = boxes.reduce((a, b) => [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ]);
  // How many units a pixel is there, in a window of a usual size.
  const u = tall
    ? Math.max((whole[2] - whole[0]) / 300, (whole[3] - whole[1]) / 600)
    : Math.max((whole[2] - whole[0]) / 1000, (whole[3] - whole[1]) / 720);
  const [ax, ay, foot] = tall ? [38 * u, 32 * u, 16 * u] : [92 * u, 60 * u, 16 * u];
  // Of a context the whole shows one dot, and its name is wider than that.
  regions.forEach((r, i) => {
    if (r.kind === 'context') boxes[i] = [boxes[i][0] - 36 * u, boxes[i][1], boxes[i][2] + 36 * u, boxes[i][3]];
  });
  for (let i = 1; i < regions.length; i += 1)
    for (let turn = 0; turn < 12; turn += 1) {
      const b = boxes[i];
      const o = boxes
        .slice(0, i)
        .find((a) => b[0] - a[2] < ax && a[0] - b[2] < ax && b[1] - a[3] < ay + foot && a[1] - b[3] < ay + foot);
      if (!o) break;
      const [right, down] = [b[0] + b[2] > o[0] + o[2], b[1] + b[3] > o[1] + o[3]];
      const dx = right ? o[2] + ax - b[0] : o[0] - ax - b[2];
      const dy = down ? o[3] + ay + foot - b[1] : o[1] - ay - foot - b[3];
      const [mx, my] = Math.abs(dx) <= Math.abs(dy) ? [dx * 1.001, 0] : [0, dy * 1.001];
      regions[i].ax += mx;
      regions[i].ay += my;
      put(regions[i]);
      boxes[i] = [b[0] + mx, b[1] + my, b[2] + mx, b[3] + my];
    }
}

/** Gives every line its one shape: the arms of a body leave it in bundles of neighbours, like the arms of a nerve cell. A line that was there stays as it is. */
function weave(all) {
  const stays = (b, k) =>
    b.kept &&
    k.old?.line &&
    Math.hypot(k.old.line[0] - b.hx, k.old.line[1] - b.hy, k.old.line[6] - k.hx, k.old.line[7] - k.hy) < 1e-6;
  for (const b of all) {
    for (const k of b.kids) if (stays(b, k)) k.line = [...k.old.line];
    const n = b.kids.filter((k) => !k.line).length;
    if (!n) continue;
    const arms = b.kids
      .filter((k) => !k.line)
      .map((k) => ({ k, a: Math.atan2(k.hy - b.hy, k.hx - b.hx) }))
      .sort((p, q) => p.a - q.a);
    let first = 0;
    let gap = -1;
    for (let i = 0; i < n; i += 1) {
      const g = n === 1 ? 7 : turn(arms[(i + 1) % n].a - arms[i].a);
      const wide = g < 0 ? g + 2 * Math.PI : g;
      if (wide > gap) {
        gap = wide;
        first = i + 1;
      }
    }
    let bundle = [];
    const tie = () => {
      const mean = Math.atan2(sum(bundle.map((q) => Math.sin(q.a))), sum(bundle.map((q) => Math.cos(q.a))));
      for (const q of bundle)
        q.k.line = curve(
          new Array(8),
          b.hx,
          b.hy,
          q.k.hx,
          q.k.hy,
          clamp(turn(mean - q.a), -0.5, 0.5) * 0.62,
          swayOf(`${b.id}>${q.k.id}`),
        );
      bundle = [];
    };
    for (let i = 0; i < n; i += 1) {
      const q = arms[(first + i) % n];
      if (bundle.length && (bundle.length >= 5 || Math.abs(turn(q.a - bundle[0].a)) > 0.95)) tie();
      bundle.push(q);
    }
    tie();
  }
  for (const b of all) b.reach = b.line ? lengthOf(b.line) : 0;
}

// ---------- the camera, and who belongs to whom ----------

/** The camera that shows a body in a room { x, y, w, h } of the window: { x, y, k (window px per unit), cx, cy (the middle of the room) }. */
export function eyeOf(layout, b, room) {
  const cx = room.x + room.w / 2;
  const cy = room.y + room.h / 2;
  const air = room.w < 560 ? 12 : 28;
  // The whole, a region and a project fill the room with what stands there in any period, each as large as it ever is: the camera never moves with time.
  const drawn =
    b.depth === 1 && layout.far ? [...b.sees, ...layout.far.filter((x) => within(x, b))] : b.leaf ? null : b.sees;
  if (drawn?.length > 1) {
    let [x0, y0, x1, y1] = [NEVER, NEVER, -NEVER, -NEVER];
    for (const k of drawn) {
      const r = k.most || 3;
      x0 = Math.min(x0, k.hx - r);
      y0 = Math.min(y0, k.hy - r);
      x1 = Math.max(x1, k.hx + r);
      y1 = Math.max(y1, k.hy + r);
    }
    const [side, air0] = room.w < 560 ? [44, 40] : [90, 64];
    const foot = air0 + (b.teams && b.kids.some((x) => x.kids.length > 3) ? 14 : 0); // the names of the teams stand over their people
    const k = Math.min(
      Math.max(60, room.w - side * 2) / Math.max(1, x1 - x0),
      Math.max(60, room.h - foot * 2) / Math.max(1, y1 - y0),
    );
    const far = b === layout.top ? 0 : Math.max(60, Math.min(room.w, room.h) / 2 - air * 0.7) / b.span;
    return {
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      k: Math.max(0.02, far ? Math.min(k, far * 2) : Math.min(k, 3)),
      cx,
      cy,
    };
  }
  if (b === layout.top) {
    const [x0, y0, x1, y1] = layout.box;
    return {
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      k: Math.max(0.02, Math.min((room.w - air * 2) / (x1 - x0), (room.h - air) / (y1 - y0))),
      cx,
      cy,
    };
  }
  return { x: b.ax, y: b.ay, k: Math.max(60, Math.min(room.w, room.h) / 2 - air * 0.7) / b.span, cx, cy };
}
/** Whether b is p, or somewhere in it. */
export const within = (b, p) => {
  for (let q = b; q; q = q.parent) if (q === p) return true;
  return false;
};
/** The nearest body that both are in. */
export const common = (a, b) => {
  let p = a,
    q = b;
  while (p !== q)
    if (p.depth >= q.depth && p.parent) p = p.parent;
    else q = q.parent;
  return p;
};
/** Whether a dot is on the field of f: what was never used is in a context and not on its field. */
export const onField = (b, f) =>
  within(b, f) && (f.node.ghost || f.kind !== 'context' || !(b.node?.ghost || b.parent?.node.ghost));
/** Where one is one level further out: what was never used in a context has no place of its own. */
export const upOf = (b) => (b.parent?.node?.ghost ? b.parent.parent : b.parent);
/** The same thing in the other projects, the biggest first. */
export const sameAs = (layout, b) => {
  if (b.kind === 'part') return [];
  layout.same ??= Map.groupBy(
    layout.all.filter((x) => x.depth > 3 && x.kind !== 'part'),
    (x) => `${x.kind}:${x.node.name}`,
  );
  return b.depth > 3
    ? layout.same
        .get(`${b.kind}:${b.node.name}`)
        .filter((x) => x !== b)
        .sort((x, y) => y.node.now - x.node.now)
    : [];
};
/** So many times larger the dots of a group can be, all by the same measure, before one is on another or on the dot of the group. */
export function airIn(g, key) {
  const had = (g.loud ??= {});
  if (had[key]) return had[key];
  const list = g.kids.filter((k) => !k.idle).map((k) => [k.hx, k.hy, Math.max(k.usual[key], k.radii[key])]);
  let most = 9;
  list.forEach(([x, y, r], i) => {
    most = Math.min(most, (0.7 * Math.hypot(x - g.hx, y - g.hy)) / r);
    for (const [x1, y1, r1] of list.slice(0, i)) most = Math.min(most, (0.8 * Math.hypot(x - x1, y - y1)) / (r + r1));
  });
  return (had[key] = most);
}
/**
 * What stands round an open leaf, as rings one can press: eight at most, [{ to, rx, ry (-1 to 1 in its room), name, now, size }]. The projects of a person
 * are dots: now is what the person cost there, size how large that is beside the dearest of them (0 to 1).
 */
export function ringsOf(layout, b) {
  if (b.rings) return b.rings;
  const seen = new Map();
  const add = (to, name = to.node.label, now = 0) => {
    if (to !== b && !seen.has(to)) seen.set(to, { name, now });
  };
  // Where it has a figure, as in the list of the note; where it only stands idle is no place to go.
  const others = sameAs(layout, b).filter((o) => o.node.now || o.node.before || !(b.node.now || b.node.before));
  if (b.kind === 'part') {
    // Its project, and the server or the skill itself: what it does there when it is used.
    if (b.node.project != null) add(upOf(b).parent);
    if (layout.byId.has(b.node.thing)) add(layout.byId.get(b.node.thing));
  } else if (b.depth > 3) add(b.parent.parent);
  for (const o of others) add(o, o.parent.parent.node.label);
  const joined = [];
  for (const x of layout.cross)
    for (const [me, to] of [
      [x.a, x.b],
      [x.b, x.a],
    ])
      if (me === b || others.includes(me)) joined.push({ to, now: b.kind === 'person' ? x.now : 0 });
  for (const { to, now } of joined.sort((p, q) => q.now - p.now || q.to.node.now - p.to.node.now))
    add(to, to.node.label, now);
  const most = Math.max(...joined.map((j) => j.now), 0) || 1;
  const list = [...seen].slice(0, 8).map(([to, { name, now }]) => ({ to, name, now, size: Math.sqrt(now / most) }));
  const start = -Math.PI / 2 + (list.length === 1 ? 0.7 : list.length === 2 ? 0.5 : 0.32);
  list.forEach((r, i) => {
    const a = start + (i * 2 * Math.PI) / list.length;
    const d = 0.66 + (list.length > 5 && i % 2 ? 0.1 : 0);
    r.rx = Math.cos(a) * d;
    r.ry = Math.sin(a) * d;
  });
  return (b.rings = list);
}
