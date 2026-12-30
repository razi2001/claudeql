// The graph shows what changed: on the made-up company of the demo, on Friday 25 December 2026. What it cost before is solid, what came on
// top a ring round it, on one scale for 30 days and for every week, and nothing but sizes and amounts moves with time.
import './london.mjs';
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../server/db.mjs';
import { worldData } from '../server/world.mjs';
import { weeksData } from '../server/weeks.mjs';
import { fillDemo } from '../scripts/demo-data.mjs';
import { tempDir } from './helpers.mjs';
import { indexWorld } from '../web/world.mjs';
import { moved } from '../web/story.mjs';
import { setLastDay } from '../web/period.mjs';
import { graphOf, weekGraph, saysOf, moveAt, sizeOf } from '../web/graph-data.mjs';
import { layoutOf, eyeOf, ringsOf } from '../web/graph-layout.mjs';
import { makePainter } from '../web/graph-draw.mjs';
import { makeMotion } from '../web/graph-motion.mjs';
import { makeNames } from '../web/graph-names.mjs';
import { wayTo } from '../web/graph.mjs';
import { company, MAIN } from './person-world.mjs';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const WEEKS = ['2026-12-14', '2026-12-07', '2026-11-30', '2026-11-16', '2026-11-02'];
const ROOM = { x: 248, y: 44, w: 746, h: 790 };
let weeks;
const worlds = new Map();
const world = (days) => worlds.get(days);
const graph = (days, o = {}) => graphOf({ world: world(days), weeks, days, ...o });
/** The largest thing of a kind called so, in its project. */
const node = (g, name) => g.nodes.find((n) => n.label === name && n.kind !== 'group');

before(async () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  setLastDay('2026-12-25');
  const file = path.join(tempDir('cq-graph-weeks-'), 'demo.db');
  await fillDemo(file);
  const db = openDb(file);
  const ws = db.get('SELECT id FROM workspaces LIMIT 1').id;
  weeks = weeksData(db, ws, { today: NOW });
  for (const days of [30, 90]) worlds.set(days, indexWorld(worldData(db, ws, days, { today: NOW })));
  for (const week of WEEKS) {
    const end = Date.parse(`${week}T00:00:00Z`) + 7 * 864e5 - 1;
    worlds.set(week, indexWorld(worldData(db, ws, 7, { today: end, week })));
  }
  db.close();
});
after(() => {
  setLastDay('');
  mock.timers.reset();
});

test('what really moved says so under its dot, and nothing else does', () => {
  const g = graph(30);
  const say = (name) => {
    const s = saysOf(node(g, name));
    return [s.text, s.plus];
  };
  assert.deepEqual(say('Usage'), ['$4,600', '+$794'], 'the company says what every dot says');
  assert.deepEqual(say('checkout'), ['$2,104', '+$924']);
  assert.deepEqual(say('nightly-review'), ['$1,214', '+$812']);
  assert.deepEqual(say('data-pipeline'), ['$688', '−$214']);
  assert.deepEqual(say('mobile-app'), ['$1,046', ''], 'one that is about the same is a plain dot');
  // moved() of web/story.mjs is the one judge: the place one stands in is the company for a project, the project for what is in it.
  let some = 0;
  for (const n of g.nodes.filter((x) => ['project', 'skill', 'routine', 'model', 'server'].includes(x.kind))) {
    const inside = n.kind !== 'project';
    const project = inside ? n.project : null;
    const place = inside
      ? world(30).byKind.project.find((p) => p.name === project).before
      : world(30).totals.cost.before;
    const said = moved({ kind: n.kind, name: n.name, project, ...n.f.cost }, { placeBefore: place, days: 30, weeks });
    assert.equal(moveAt(n)?.delta ?? null, said?.delta ?? null, n.id);
    assert.equal(moveAt(n, 'failures'), null, 'a ring is of dollars');
    if (said) some += 1;
  }
  assert.ok(some >= 4 && some <= 8, `${some} of ${g.nodes.length} dots say it`);
});

test('a dated change that goes the other way wins, and without a period before there is no ring', () => {
  const cut = {
    ...weeks,
    shifts: [
      {
        kind: 'routine',
        name: 'nightly-review',
        project: 'checkout',
        day: '2026-12-11',
        now: 12,
        before: 294,
        runs: null,
        rhythm: { now: 'once a day', before: 'every hour' },
        each: null,
      },
    ],
  };
  const g = graph(30, { weeks: cut });
  const n = node(g, 'nightly-review');
  assert.deepEqual([moveAt(n), saysOf(n).plus], [null, ''], 'it was cut on 11 Dec: its sum is no rise');
  const first = indexWorld({ ...world(30), before: null, firstDay: '2026-11-26' });
  const young = graphOf({ world: first, weeks, days: 30 });
  assert.ok(
    young.nodes.every((x) => !moveAt(x) && !saysOf(x).plus),
    'nothing is known of before: nothing is said of it',
  );
  assert.equal(saysOf(young.byId.get('usage')).text, '$4,600');
});

test('one scale: the area is dollars a day, in 30 days and in every week', () => {
  const perDay = new Map(); // of a depth of the graph: how much area a dollar a day has
  let was = null;
  for (const days of [30, 90, ...WEEKS]) {
    const g = graph(days);
    const l = (was = layoutOf(g, { was }));
    const long = typeof days === 'number' ? days : 7;
    for (const b of l.all.filter((x) => ['project', 'skill', 'routine'].includes(x.kind))) {
      const dollars = sizeOf(b.node) / long;
      const r = b.radii.cost;
      if (r < 6 || !(dollars > 0)) continue; // the smallest have a least size, or nobody could hit them
      const hub = b.kind === 'project' ? 'usage' : b.parent.id;
      const k = (r * r) / dollars;
      if (!perDay.has(hub)) perDay.set(hub, k);
      assert.ok(Math.abs(k / perDay.get(hub) - 1) < 0.02, `${b.id} in ${days}: ${k} is not ${perDay.get(hub)}`);
    }
  }
  assert.ok(perDay.size >= 4, 'the projects, and the groups in them');
});

test('from week to week no dot, no line and no camera moves', () => {
  let l = layoutOf(graph(30));
  const at = new Map(l.all.map((b) => [b.id, [b.hx, b.hy, String(b.line)]]));
  const eyes = (x) =>
    ['all', 'usage', 'usage/checkout'].map((id) => eyeOf(x, id === 'all' ? x.top : x.byId.get(id), ROOM));
  const eye = eyes(l);
  for (const days of [...WEEKS, 90, 30, '2026-11-02', '2026-12-14']) {
    l = layoutOf(graph(days), { was: l });
    assert.equal(l.stays, true, `${days}: the places are those that were there`);
    for (const b of l.all)
      if (at.has(b.id)) assert.deepEqual([b.hx, b.hy, String(b.line)], at.get(b.id), `${b.id} in ${days}`);
    assert.deepEqual(eyes(l), eye, `${days}: the camera`);
  }
});

test('a pressed week that comes in two goes, from the weeks and then from the server, moves nothing either', () => {
  // Of a large company the weeks tell only of what is dear; of the rest one knows what it cost in the period one was in.
  const few = { ...weeks, things: weeks.things.filter((t) => t.kind === 'project') };
  const map = { world: world(30), weeks: few, days: 30 };
  let l = layoutOf(graph(30, { weeks: few }));
  const at = new Map(l.all.map((b) => [b.id, [b.hx, b.hy]]));
  for (const week of WEEKS)
    for (const [how, g] of [
      ['from the weeks', weekGraph(map, week)],
      ['from the server', graph(week, { weeks: few })],
      ['read again', graph(week, { weeks: few })],
    ]) {
      l = layoutOf(g, { was: l });
      assert.equal(l.stays, true, `${week}, ${how}`);
      for (const b of l.all)
        if (at.has(b.id)) assert.deepEqual([b.hx, b.hy], at.get(b.id), `${b.id} in ${week}, ${how}`);
    }
});

test('a pressed week is there at once: what the weeks say of it is what the server says', () => {
  const map = { world: world(30), weeks, days: 30 };
  for (const week of WEEKS) {
    const [now, then] = [weekGraph(map, week), graph(week)];
    assert.equal(now.days, week);
    const costs = (g) =>
      new Map(
        g.nodes
          .filter((n) => ['region', 'project', 'skill', 'routine', 'model'].includes(n.kind) && n.f?.cost?.now > 0)
          .map((n) => [n.id, [n.f.cost.now, saysOf(n).plus]]),
      );
    const [first, last] = [costs(now), costs(then)];
    assert.ok(last.size > 20);
    assert.deepEqual([...first.keys()].sort(), [...last.keys()].sort(), week);
    for (const [id, [dollars, plus]] of last) {
      assert.ok(Math.abs(first.get(id)[0] - dollars) < 0.0101, `${id} in ${week}: ${first.get(id)[0]}, not ${dollars}`);
      assert.equal(first.get(id)[1], plus, `${id} in ${week}`);
    }
  }
  assert.equal(weekGraph(map, '2020-01-06'), null, 'a week nobody knows has to wait for the server');
  assert.equal(weekGraph({ world: null, weeks: null }, WEEKS[0]), null);
});

test('the way to another week takes a little longer the further it is, and never long', () => {
  assert.equal(wayTo('2026-12-14', '2026-12-07'), 480);
  assert.equal(wayTo('2026-12-07', '2026-12-14'), 480, 'there and back');
  assert.equal(wayTo('2026-12-14', '2026-11-30'), 525);
  assert.equal(wayTo('2026-12-14', '2026-09-21'), 900, 'at most');
  assert.ok(wayTo(30, '2026-12-14') >= 480 && wayTo('2026-12-14', 30) <= 900);
});

/** What the painter draws of the dots at rest: for each fill its colour, how light it is, and the circles in it; and the names that stand. right, under:
 *  what the note covers beside the room, or the sheet of a phone below it. moves: [a, b], a stands where b does. layout: this one, not that of the days. */
function painted(days, at = 'usage', o = {}) {
  const { room = ROOM, right = 340, under = 100, narrow = false, moves = null } = o;
  const { layout = layoutOf(graph(days), { tall: narrow }) } = o;
  if (moves)
    Object.assign(layout.byId.get(moves[0]), { hx: layout.byId.get(moves[1]).hx, hy: layout.byId.get(moves[1]).hy });
  const view = layout.byId.get(at) ?? layout.top;
  const radius = () => Math.min(room.w, room.h) / 2 - 20;
  const margins = () => ({ l: room.x, r: right, t: room.y, b: under });
  const eye = (b) => eyeOf(layout, b, room);
  const fills = [];
  const quiet = () => new Proxy({}, { get: (o, k) => o[k] ?? (() => {}), set: (o, k, v) => ((o[k] = v), true) });
  globalThis.document = { createElement: () => ({ getContext: quiet }) }; // the halo of a word is a picture of its own
  const pen = new Proxy(
    { arcs: [] },
    {
      get: (o, k) => {
        if (k === 'beginPath') return () => (o.arcs = []);
        if (k === 'arc') return (x, y, r) => o.arcs.push([x, y, r]);
        if (k === 'fill' || k === 'stroke')
          return () =>
            o.arcs.length &&
            fills.push({
              how: k,
              colour: o[k === 'fill' ? 'fillStyle' : 'strokeStyle'],
              light: o.globalAlpha,
              arcs: [...o.arcs],
            });
        return o[k] ?? (() => {});
      },
      set: (o, k, v) => ((o[k] = v), true),
    },
  );
  for (const b of [layout.top, ...layout.all])
    Object.assign(b, { out: 1, dx: 0, dy: 0, named: 0, violet: 0, small: 1, nearBy: 1, size: b.radii?.cost ?? 0 });
  for (const b of layout.all) b.was = b.back != null && moveAt(b.node) ? b.back : b.size; // as in web/graph.mjs
  const C = new Proxy({}, { get: (_, k) => String(k) });
  const s = {
    layout,
    view,
    at: view,
    cam: { ...eye(view) },
    W: room.x + room.w + right,
    H: room.y + room.h + under,
    k0: eye(layout.top).k,
    frame: 0,
    move: null,
    drag: null,
    hot: null,
    narrow,
    calm: false,
    moving: false,
    dpr: 1,
    lens: 'cost',
    key: 'cost',
    C,
    font: 'x',
    width: (t) => t.length * 6,
    mark: { body: null, t: 0 },
    sight: [],
    fields: [],
    rings: [],
    twigs: [],
    shown: [],
    gone: [],
    names: null,
  };
  const motion = makeMotion(s, { eye, radius, room: margins, foresee: () => {} });
  const paint = makePainter(s, pen, motion, { room: margins, radius, says: () => '' });
  const says = (b) => [saysOf(b.node).text, saysOf(b.node).plus].filter(Boolean).join('  ');
  s.names = makeNames(s, { survey: paint.survey, fields: paint.fieldBoxes, room: margins, says });
  for (let i = 0; i < 60; i += 1) {
    fills.length = 0;
    paint.draw(16);
  }
  return { fills, body: (id) => layout.byId.get(id), names: s.shown, sight: s.sight, fields: s.fields };
}

test('a dot is solid as large as it was, with a ring of what came on top; one that shrank has a fine line where it was; the rest is plain', () => {
  const { fills, body } = painted(30);
  /** What is drawn round the middle of a body, in the colour of its kind. */
  const of = (id) => {
    const b = body(id);
    return fills.filter((f) => f.colour === 'k-project' && Math.hypot(f.arcs[0][0] - b.x, f.arcs[0][1] - b.y) < 0.5);
  };
  const [core, ring, ...more] = of('usage/checkout');
  const b = body('usage/checkout');
  assert.equal(more.length, 0);
  assert.deepEqual([core.how, core.light, ring.how], ['fill', 1, 'fill']);
  assert.ok(Math.abs(ring.light - 0.7) < 1e-6, 'what came on top is lighter');
  assert.ok(Math.abs(core.arcs[0][2] / b.r - Math.sqrt(1180 / 2104)) < 0.01, 'the solid part is what it cost before');
  assert.ok(
    Math.abs(ring.arcs[0][2] - b.r) < 1e-6 && Math.abs(ring.arcs[1][2] - core.arcs[0][2] - 1.5) < 1e-6,
    'a little ground between',
  );
  const less = of('usage/data-pipeline');
  assert.deepEqual(
    less.map((f) => f.how),
    ['fill', 'stroke'],
  );
  assert.ok(less[1].arcs[0][2] > less[0].arcs[0][2] + 2, 'the line is where it was');
  for (const id of ['usage/mobile-app', 'usage/docs-site', 'usage/design-system', 'usage/infra'])
    assert.deepEqual(
      of(id).map((f) => [f.how, f.arcs.length, f.light]),
      [['fill', 1, 1]],
      `${id} is a plain dot`,
    );
  // Small dots are lifted to a size one can hit, with all that is in them: that is no ring.
  const inside = painted(30, 'usage/checkout');
  const small = inside.fills.filter((f) => ['k-skill', 'k-model', 'k-server'].includes(f.colour));
  assert.ok(
    small.length > 6 && small.every((f) => f.how === 'fill' && f.arcs.length === 1),
    'in checkout only a routine moved',
  );
  const week = painted('2026-12-07');
  assert.ok(
    week.fills.filter((f) => f.colour === 'k-project').every((f) => f.how === 'fill' && f.arcs.length === 1),
    'a week like the one before has no ring',
  );
});

test('in the low room over the sheet of a phone a figure stands only where something moved: the sheet says the others', () => {
  const figures = (h, at) => {
    const { names } = painted(30, at, { room: { x: 0, y: 48, w: 390, h }, right: 0, under: 344, narrow: true });
    assert.ok(names.length > 3, 'the names are there');
    return names.flatMap((q) => (q.says ? [`${q.name} ${q.says}`] : [])).sort();
  };
  assert.deepEqual(figures(210), ['checkout $2,104  +$924', 'data-pipeline $688  −$214']);
  assert.deepEqual(figures(210, 'usage/checkout'), ['nightly-review $1,214  +$812'], 'and not one of its own');
  assert.ok(
    figures(400).some((t) => t.startsWith('mobile-app $1,046')),
    'where there is room it stands',
  );
});

test('no other project shines through what the open one is made of', () => {
  const low = { room: { x: 0, y: 48, w: 390, h: 210 }, right: 0, under: 344, narrow: true };
  let covered = 0;
  const all = ['checkout', 'mobile-app', 'data-pipeline', 'docs-site', 'design-system', 'infra'];
  for (const [i, name] of all.entries()) {
    // Few places have one there; here each has the next one right on its models.
    const moves = [`usage/${all[(i + 1) % all.length]}`, `usage/${name}/models`];
    const { sight, fields, body } = painted(30, `usage/${name}`, { ...low, moves });
    assert.ok(body(`usage/${name}`).light > 0.9, name);
    for (const b of sight.filter((x) => x.kind === 'project' && x.node.name !== name))
      if (fields.some(({ box: q }) => b.x > q.x0 && b.x < q.x1 && b.y > q.y0 && b.y < q.y1)) {
        covered += 1;
        assert.ok(b.light < 0.02, `${b.node.name} in ${name}: ${b.light}`);
      }
  }
  assert.ok(covered > 0, 'there is one to hide');
});

test('round a person stand the projects they work in, as large as what the person cost there, with that amount', () => {
  const layout = layoutOf(graph(30));
  const person = (name) => layout.all.find((b) => b.kind === 'person' && b.node.name === name);
  const rings = (name) => ringsOf(layout, person(name)).filter((f) => f.to.kind === 'project');
  const sara = world(30).byKind.person.find((x) => x.name === 'sara');
  assert.deepEqual(
    rings('sara').map((f) => [f.name, f.now]),
    Object.entries(sara.in)
      .filter(([, r]) => r[0] > 0)
      .sort((a, b) => b[1][0] - a[1][0])
      .map(([p, r]) => [world(30).projects[p], r[0]]),
  );
  const [most, less] = rings('sara');
  assert.ok(most.size === 1 && Math.abs(less.size ** 2 - less.now / most.now) < 1e-9, 'the area is the dollars');
  const { names, fills } = painted(30, person('sara').id);
  const said = names.find((q) => q.name === 'checkout');
  assert.equal(said.says, '$1,654', 'not what the project cost');
  const dots = fills.filter((f) => f.colour === 'k-project' && f.how === 'fill');
  assert.ok(
    dots.some((f) => Math.hypot(f.arcs[0][0] - said.body.x, f.arcs[0][1] - said.body.y) < 0.5),
    'full, no ring',
  );
});

test('campaigns say their answer, and the region how many are live', () => {
  const c = (id, active, says, runs = 10) => ({
    id,
    name: id,
    active,
    runs,
    status: { state: active ? 'live' : 'paused' },
    says,
  });
  const g = graph(30, {
    campaigns: [
      c('a', true, { text: '12 of 20 tasks answered', done: false }),
      c('b', false, { text: '86% yes', done: true }),
      c('d', false, { text: '3 tasks answered', done: false }),
      c('e', true, undefined),
    ],
  });
  const of = (id) => g.byId.get(`campaigns/${id}`);
  assert.deepEqual(
    ['a', 'b', 'd', 'e'].map((id) => saysOf(of(id)).text),
    ['12 of 20 tasks answered', '86% yes', '3 tasks answered', '10 tasks'],
  );
  assert.equal(saysOf(g.byId.get('campaigns')).text, '2 live');
  assert.deepEqual(
    ['a', 'b', 'd'].map((id) => Boolean(of(id).hollow)),
    [false, false, true],
    'one that has its answer is no empty dot',
  );
});

/** Every way to the project of one person, and back to everybody's: the graphs one sees one after the other, [who, days, more]. */
const WEEK = '2026-12-14';
const WAYS = {
  everybody: [[null, 30]],
  'the address of a person': [['adam', 30]],
  'the switch': [
    [null, 30],
    ['adam', 30],
  ],
  'the switch, and back': [
    ['adam', 30],
    [null, 30],
  ],
  'somebody else': [
    ['adam', 30],
    ['john', 30],
  ],
  'another period': [
    ['adam', 30],
    ['adam', WEEK],
  ],
  'from a week of everybody': [
    [null, WEEK],
    ['adam', 30],
  ],
  'before the weeks are here': [
    [null, 30],
    ['adam', 30, { late: true }],
    ['adam', 30],
  ],
};
const SCREENS = [
  { room: { x: 248, y: 44, w: 925, h: 900 } },
  { room: ROOM },
  { room: { x: 0, y: 48, w: 390, h: 400 }, right: 0, under: 344, narrow: true },
];
for (const [way, steps] of Object.entries(WAYS))
  test(`the dots of a project stand well apart, with their names beside them: ${way}`, () => {
    for (const seed of [1, 2, 3, 4]) {
      const graphs = company(seed);
      for (const { narrow = false, ...screen } of SCREENS) {
        const layout = steps.reduce((was, step) => layoutOf(graphs(...step), { tall: narrow, was }), null);
        const { names, body } = painted(0, MAIN, { ...screen, narrow, layout });
        const at = `${seed}, ${screen.room.w} wide`;
        const project = body(MAIN);
        assert.ok(project, at);
        for (const g of project.kids.filter((x) => x.kind === 'group')) {
          const dots = [g, ...g.kids.filter((k) => k.nth < 5)];
          for (const [i, a] of dots.entries())
            for (const b of dots.slice(i + 1)) {
              const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
              assert.ok(gap > (narrow ? 1 : 8), `${at}: ${a.id} and ${b.id}: ${gap}`);
            }
          // Five in a clump have an empty field round them.
          const far = Math.max(...dots.map((k) => Math.hypot(k.x - g.x, k.y - g.y)));
          if (!narrow && dots.length === 6) assert.ok(far > 62, `${at}: all of ${g.id} is within ${far}`);
        }
        for (const q of names.filter((x) => x.body.parent?.kind === 'group')) {
          const [b, half] = [q.body, q.w / 2];
          const aside = Math.max(0, Math.abs(b.x - q.cx) - half);
          const over = Math.max(0, q.t - b.y, b.y - q.t - 36);
          assert.ok(Math.hypot(aside, over) - b.r < 45, `${at}: the name of ${b.id} is far from its dot`);
        }
      }
    }
  });

test('from one period of a person to another nothing in the project moves', () => {
  for (const seed of [1, 3, 5]) {
    const graphs = company(seed);
    let was = layoutOf(graphs('adam', 30), { was: layoutOf(graphs(null, 30)) });
    for (const days of [WEEK, '2026-11-23', 30]) {
      const next = layoutOf(graphs('adam', days), { was });
      was = next.byId.get('usage').kept ? was : null; // mostly other projects than before: all of them find their places again
      for (const b of next.all.filter((x) => x.id.startsWith(`${MAIN}/`))) {
        const o = was?.byId.get(b.id) ?? was?.idle.get(b.id);
        if (o) assert.ok(Math.hypot(o.hx - b.hx, o.hy - b.hy) < 1e-6, `${seed}, ${days}: ${b.id}`);
      }
      was = next;
    }
  }
});
