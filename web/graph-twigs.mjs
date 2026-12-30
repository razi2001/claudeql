// What grows round an open leaf of the graph: the last runs of a routine or a skill, each a dot on its own arm, and in a campaign the
// agents that answered, gathered by what they said, and the small projects round the dot that stands for them. twigsOf() makes them from what the server answered already for the lists and the
// note; layTwigs() finds their places. Plain functions, no document: tested in test/graph-twigs.test.mjs.
import { fmt, plural } from './compare.mjs';
import { clock, dayHeading, localDay, runHref } from './runs.mjs';
import { clamp, turn } from './graph-math.mjs';
import { unitOf, yesOf } from './campaign-words.mjs';

/** So many runs stand round a dot, and so many answers in a campaign: enough to see a habit, few enough to press one. */
export const RUNS = 24;
export const ANSWERS = 30;
/** So many groups of answers are told apart; the rest is "Other". */
const GROUPS = 3;
/** The angle between two seeds of a sunflower: whatever their number, they stand evenly. */
const SEED = 2.39996;
const enc = encodeURIComponent;

/** What an agent said, as a name and the line under it: its first sentence, and the rest. */
export function saying(text) {
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^(.{8,}?[.!?]) (.+)$/.exec(t);
  return m ? [m[1], m[2]] : [t, ''];
}

/**
 * node: the open leaf (graph-data.mjs). d: the answer of /api/app/runs for a routine or a skill, of /api/app/campaigns/:id for a campaign.
 * people: how many people the workspace has. Answers groups, or null when nothing grows here:
 * [{ id, label, says, kind, href, twigs: [{ id, name, says, kind, size (0 to 1), href, told (its name may stand there without the pointer) }] }]
 * A group without a label has no dot of its own: its twigs grow out of the leaf itself.
 */
export function twigsOf(node, d, { people = 1, days = 30, now = Date.now() } = {}) {
  if (node.kind === 'others') return projectsOf(d);
  if (node.kind === 'campaign') return answersOf(d);
  if (!['routine', 'skill'].includes(node.kind) || !d?.runs?.length) return null;
  const runs = d.runs.slice(0, RUNS);
  const most = Math.max(...runs.map((r) => r.cost ?? 0), 0);
  const by = (r) => (people > 1 && node.kind === 'skill' ? (r.person?.name ?? '') : '');
  // Runs of one day say the hour; when they are days apart, the hour alone says nothing.
  const oneDay = new Set(runs.slice(0, 8).map((r) => localDay(r.start))).size < 3;
  return [
    {
      id: 'runs',
      label: '',
      says: '',
      kind: node.kind,
      href: '',
      twigs: runs.map((r) => ({
        id: `run/${r.id}`,
        kind: node.kind,
        href: runHref(r.id),
        size: most > 0 ? (r.cost ?? 0) / most : 0,
        told: true,
        name: by(r) || (oneDay ? clock(r.start) : dayHeading(r.start, now)),
        says: [
          by(r) || !oneDay ? clock(r.start) : dayHeading(r.start, now),
          r.cost > 0 ? fmt(r.cost, 'usd') : '',
          r.errors ? plural(r.errors, 'failed call') : '',
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    },
  ];
}

/** The small projects round their one dot, even all the way round. d: [{ id, name, says, value, href }], the largest first. */
function projectsOf(d) {
  const most = Math.max(...d.map((x) => x.value), 0);
  const twigs = d.slice(0, RUNS).map(({ id, name, says, value, href }) => ({
    ...{ id, name, says, href, kind: 'project', told: true },
    size: most > 0 ? value / most : 0,
    tells: value >= most * TELLS, // the large ones say what they cost without the pointer
  }));
  return twigs.length ? [{ id: 'projects', label: '', says: '', kind: 'project', href: '', round: true, twigs }] : null;
}

/** From this part of the largest on, a small project says its amount. */
const TELLS = 0.2;
/** So many stand on one ring; with more there are two. */
const RING = 9;
/** Places on a ring or two that fill the room; the line to what the leaf is in goes out between two of them. */
function layRound(g, { w, h, narrow, up }) {
  const n = g.twigs.length;
  const rings = n > RING ? [Math.floor(n * 0.38), n - Math.floor(n * 0.38)] : [n];
  const far = rings.length > 1 ? [0.46, 0.82] : [0.66];
  let i = 0;
  // Turned so that no line goes where the way out goes, nor down through the name under the dot.
  const inner = (2 * Math.PI) / rings[0];
  const free = (a) =>
    Math.min(
      ...Array.from({ length: rings[0] }, (_, j) => a + j * inner).flatMap((x) => [
        Math.abs(turn(x - up)),
        Math.abs(turn(x - Math.PI / 2)),
      ]),
    );
  const ways = rings.length > 1 ? [] : Array.from({ length: 24 }, (_, j) => up + (j * inner) / 24);
  const first = ways.reduce((a, b) => (free(b) > free(a) + 0.01 ? b : a), up + inner / 2);
  rings.forEach((many, k) => {
    const [rx, ry] = [Math.min((w / 2) * far[k], h * far[k]), Math.min((h / 2) * far[k], w * far[k])];
    for (let j = 0; j < many; j += 1, i += 1) {
      const t = g.twigs[i];
      const a = k ? up + ((j + 0.5) * 2 * Math.PI) / many : first + j * inner;
      t.r = narrow ? 4 + Math.sqrt(t.size) * 9 : 6 + Math.sqrt(t.size) * 16;
      t.dx = Math.cos(a) * rx;
      t.dy = Math.sin(a) * ry;
    }
  });
  Object.assign(g, { r: 6, dx: 0, dy: 0, out: Math.max(w, h) / 2 });
}

/** The answers of the first question one can count: yes and no, else what agents name most. */
function answersOf(d) {
  const items = (d?.items ?? []).filter((i) => i.type === 'question' && i.data?.n > 0);
  const it = items.find((i) => i.kind === 'yes_no') ?? items.find((i) => i.data.themes?.some((t) => t.slug !== 'none'));
  if (!it) return null;
  const { rows = [], themes = [], n: all } = it.data;
  // Of several questions it is this one that they answer.
  const asks = d.items.filter((i) => i.type === 'question');
  const which = asks.length > 1 ? `, question ${asks.indexOf(it) + 1}` : '';
  const yes = it.kind === 'yes_no' ? yesOf(it.data, it) : 0;
  const top = themes.filter((t) => t.slug !== 'none').slice(0, GROUPS);
  const left = all - top.reduce((a, t) => a + t.count, 0);
  const groups =
    it.kind === 'yes_no'
      ? [
          ['yes', 'Yes', yes, (r) => r.yes === 1 || r.yes === true, 'answer=yes'],
          ['no', 'No', all - yes, (r) => r.yes === 0 || r.yes === false, 'answer=no'],
        ]
      : [
          ...top.map((t) => [`theme/${t.slug}`, t.label, t.count, (r) => r.theme === t.slug, `theme=${enc(t.slug)}`]),
          ['other', 'Other', left, (r) => !top.some((t) => t.slug === r.theme)],
        ];
  // A group opens its answers in the campaign, one answer the session it was said in.
  const list = (only) => `#/i/${enc(it.id)}${only ? `?${only}` : ''}`;
  // The words of a yes or a no are its reason, or what the same task said to the open question beside it.
  const beside = new Map(
    items
      .filter((i) => i !== it && i.kind === 'text')
      .flatMap((i) => i.data.rows ?? [])
      .filter((r) => r.text)
      .map((r) => [r.task_id, r.text]),
  );
  const out = groups
    .filter(([, , n]) => n > 0)
    .sort((a, b) => b[2] - a[2])
    .map(([id, label, n, is, only]) => ({
      id: `said/${id}`,
      label,
      says: plural(n, unitOf(d.items)) + which,
      kind: 'campaign',
      href: list(only),
      twigs: rows
        .slice(0, ANSWERS)
        .filter(is)
        .map((r) => {
          const [name, says] = saying(r.reason || r.text || beside.get(r.task_id) || r.person);
          const href = r.run ? runHref(r.run) : list(only);
          return { id: `task/${r.task_id}`, kind: 'campaign', href, size: 0.4, told: false, name, says };
        }),
    }));
  return out.length ? out : null;
}

/** Where the groups of answers stand round the campaign, by how many there are: the largest first, and never under it, where its name is. */
const ANGLES = { 1: [-0.6], 2: [-2.5, 0.5], 3: [-2.6, -0.5, 0.6], 4: [-2.6, -0.5, 2.6, 0.5] };
const between = (a, b) => Math.abs(turn(a - b));

/**
 * The places of the twigs, in px from the middle of the leaf: every twig gets dx, dy and r; a group with a label gets dx, dy, r and box
 * { x0, y0, x1, y1 } round its dots. room: { w, h, narrow, r (the radius of the leaf), rings: [{ x, y }] (what stands round it already), up (the
 * angle of the line to what it is in) }.
 */
export function layTwigs(groups, { w, h, narrow = false, r = 38, rings = [], up = 0 }) {
  const flat = w > h * 1.1;
  // The lines that leave the leaf keep a lane of their own: no dot stands on one.
  const lanes = [...rings, { x: Math.cos(up) * 999, y: Math.sin(up) * 999 }];
  const onLane = (x, y, gap) =>
    lanes.some((q) => x * q.x + y * q.y > 0 && Math.abs(x * q.y - y * q.x) / Math.hypot(q.x, q.y) < gap);
  for (const g of groups) {
    if (g.round) {
      layRound(g, { w, h, narrow, up });
      continue;
    }
    const free = !g.label; // round the leaf itself
    const each = free ? (narrow ? 34 : 50) : narrow ? 17.5 : 26; // from one dot to the next
    const from = free ? r + (narrow ? 21 : 32) : narrow ? 17 : 22; // from the middle to the first
    const [sx, sy] = free && flat ? [1.12, 0.96] : [1, 1];
    const area = (each * each * 0.866) / Math.PI;
    g.r = 6;
    g.dx = 0;
    g.dy = 0;
    g.out = g.r;
    let i = 0;
    for (const t of g.twigs) {
      const big = Math.sqrt(clamp(t.size, 0, 1));
      t.r = free ? (narrow ? 3 : 3.4) + big * (narrow ? 3 : 3.8) : narrow ? 3.6 : 4.4;
      for (; ; i += 1) {
        const far = Math.sqrt(from * from + area * i);
        t.dx = Math.cos(i * SEED + 0.9) * far * sx;
        t.dy = Math.sin(i * SEED + 0.9) * far * sy;
        // Not on the name under the leaf, and not on what stands round it already.
        if (
          free &&
          ((Math.abs(t.dx) < 62 && t.dy > 0 && t.dy < r + 44 + t.r) ||
            rings.some((q) => Math.hypot(q.x - t.dx, (q.y - t.dy) * 0.8) < 34) ||
            onLane(t.dx, t.dy, t.r + (narrow ? 4 : 6)))
        )
          continue;
        g.out = Math.max(g.out, far + t.r);
        i += 1;
        break;
      }
    }
  }
  const hubs = groups.filter((g) => g.label);
  if (!hubs.length) return groups;
  // Of the four ways to turn the picture over, the one that stays clear of the line to what it is in and of what stands round it.
  const taken = [up, ...rings.map((q) => Math.atan2(q.y, q.x))];
  const angles = [(a) => a, (a) => Math.PI - a, (a) => -a, (a) => a + Math.PI]
    .map((f) => ANGLES[Math.min(4, hubs.length)].map(f))
    .map((l) => ({ l, free: Math.min(1, ...l.flatMap((a) => taken.map((q) => between(a, q)))) }))
    .reduce((a, b) => (b.free > a.free + 0.05 ? b : a)).l;
  hubs.forEach((g, k) => {
    const far = r + g.out + (narrow ? 28 : 60);
    g.dx = Math.cos(angles[k % 4]) * far * (flat ? 1.12 : 1);
    g.dy = Math.sin(angles[k % 4]) * far;
  });
  // The room holds them all, with their fields: they come nearer together in a small one, and take some of a large one.
  const pad = narrow ? 14 : 44;
  const q = clamp(
    1 /
      Math.max(
        ...hubs.map((g) =>
          Math.max((Math.abs(g.dx) + g.out + pad) / (w / 2), (Math.abs(g.dy) + g.out + pad) / (h / 2)),
        ),
      ),
    0.55,
    1.2,
  );
  for (const g of hubs) {
    g.dx *= q;
    g.dy *= q;
    for (const t of g.twigs) {
      t.dx = g.dx + t.dx * q;
      t.dy = g.dy + t.dy * q;
    }
    const all = [g, ...g.twigs];
    g.box = {
      x0: Math.min(...all.map((t) => t.dx - t.r)),
      y0: Math.min(...all.map((t) => t.dy - t.r)),
      x1: Math.max(...all.map((t) => t.dx + t.r)),
      y1: Math.max(...all.map((t) => t.dy + t.r)),
    };
  }
  return groups;
}
