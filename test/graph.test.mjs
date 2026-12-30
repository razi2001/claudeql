// Where the dots stand (web/graph-layout.mjs): each has one place for good, none on another, what one opens in the middle of its room,
// whatever the place, the lens and the size; and names that never lie on each other (web/graph-names.mjs placeNames).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { layoutOf, eyeOf, lensKey, ringsOf, within } from '../web/graph-layout.mjs';
import { lightAt } from '../web/graph-motion.mjs';
import { holdNames, onLine, placeNames, fitName } from '../web/graph-names.mjs';
import { inField } from '../web/graph-hand.mjs';
import { sizeOf } from '../web/graph-data.mjs';
import { pointOn } from '../web/graph-math.mjs';
import { indexWorld } from '../web/world.mjs';
import { withContext } from '../web/context-graph.mjs';
import { crowd as graphOf, mapOf, thing } from './small-world.mjs';

const ROOMS = [
  { x: 248, y: 44, w: 816, h: 790 },
  { x: 248, y: 44, w: 570, h: 570 },
  { x: 0, y: 48, w: 390, h: 400 },
];
const LENSES = ['cost', 'failures', 'answers', 'people'];
const width = (t, size = 12) => t.length * size * 0.54;
const worldOf = (projects, things, o = {}) =>
  graphOf({
    world: indexWorld({
      name: 'Acme',
      days: 30,
      projects,
      placed: {},
      totals: { cost: { now: 1, before: 0 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
      answered: {},
      things,
    }),
    campaigns: [],
    people: [],
    teams: [],
    boards: [],
    days: 30,
    ...o,
  });
const skills200 = () =>
  worldOf(
    ['main', 'a-name-so-long-that-no-room-in-any-window-would-ever-hold-it'],
    [
      thing('project', 'main', { 0: [900, 100] }),
      thing('project', 'a-name-so-long-that-no-room-in-any-window-would-ever-hold-it', { 1: [50, 0] }),
      thing('model', 'claude-opus-5', { 0: [900, 100], 1: [50, 0] }),
      ...Array.from({ length: 200 }, (_, i) => thing('skill', `x:skill-${i}`, { 0: [900 / (i + 1), i] })),
    ],
  );
const projects40 = () =>
  worldOf(
    Array.from({ length: 40 }, (_, i) => `project ${i}`),
    [
      ...Array.from({ length: 40 }, (_, i) => thing('project', `project ${i}`, { [i]: [4000 / (i + 1) ** 2, 1] })),
      thing(
        'model',
        'claude-opus-5',
        Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i, [4000 / (i + 1) ** 2, 1]])),
      ),
    ],
  );
const camps60 = () =>
  graphOf({
    campaigns: Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, name: `C ${i}`, active: true, runs: 200 - i * 3 })),
    days: 30,
  });
const WORLDS = {
  small: () => mapOf().graph,
  'one project': () =>
    worldOf(['solo'], [thing('project', 'solo', { 0: [12, 3] }), thing('skill', 'ship', { 0: [6, 1] })]),
  empty: () => worldOf([], []),
  'nothing at all': () => graphOf({ days: 30 }),
  '200 skills': skills200,
  '40 projects': projects40,
  '60 campaigns': camps60,
};

for (const [name, make] of Object.entries(WORLDS))
  test(`${name}: every node has a place, and in no lens does a dot lie on its neighbour`, () => {
    const g = make();
    for (const tall of [false, true]) {
      const l = layoutOf(g, { tall, measure: width });
      assert.equal(l.all.length + 1, g.nodes.length, 'every node is there, and the whole');
      for (const b of l.all)
        for (const v of [b.hx, b.hy, b.ax, b.ay, b.span, b.size]) assert.ok(Number.isFinite(v), `${b.id} has a place`);
      for (const lens of LENSES) {
        const key = lensKey(lens);
        for (const p of l.all)
          for (let i = 0; i < p.kids.length; i += 1)
            for (let j = i + 1; j < p.kids.length; j += 1) {
              const [a, b] = [p.kids[i], p.kids[j]];
              if (!a.leaf || !b.leaf) continue;
              assert.ok(
                Math.hypot(a.hx - b.hx, a.hy - b.hy) >= Math.max(a.radii[key], a.most) + Math.max(b.radii[key], b.most),
                `${a.id} and ${b.id} touch in ${key}, or in their largest week`,
              );
            }
      }
    }
  });

test('one that opens is in the middle of its room, and all that is drawn of it is in the room', () => {
  for (const make of Object.values(WORLDS))
    for (const room of ROOMS) {
      const l = layoutOf(make(), { tall: room.w < room.h, measure: width });
      for (const b of l.all) b.size = b.radii.cost;
      for (const b of [l.top, ...l.all]) {
        const e = eyeOf(l, b, room);
        assert.deepEqual([e.cx, e.cy], [room.x + room.w / 2, room.y + room.h / 2]);
        for (const k of l.all)
          if (within(k, b) && lightAt(k, b, l.top) > 0) {
            const [x, y] = [(k.hx - e.x) * e.k + e.cx, (k.hy - e.y) * e.k + e.cy];
            assert.ok(
              x >= room.x && x <= room.x + room.w && y >= room.y && y <= room.y + room.h,
              `${k.id} is in the room of ${b.id}`,
            );
          }
      }
    }
});

test('a bigger figure is a bigger dot; an unknown node has none', () => {
  const l = layoutOf(mapOf().graph, { measure: width });
  assert.ok(l.byId.get('usage/api').radii.cost > l.byId.get('usage/a%2Fb').radii.cost);
  assert.equal(l.byId.get('nope'), undefined);
});

/** A company of `n` projects that cost less and less, each with 60 skills, and what its weeks say of them; the cheapest four fail most and are asked about most. */
const company = (n) => {
  const cost = (i) => 18000 / (i + 1) ** 1.3;
  const names = Array.from({ length: n }, (_, i) => `project ${i}`);
  const loud = (i) => (i >= n - 4 ? 900 : 3);
  const part = [1, 1, 1, 1, 0.5].map((x) => x * 0.22);
  const weeks = {
    weeks: ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'],
    running: true,
    projects: names,
    total: part.map((x) => x * names.reduce((sum, _, i) => sum + cost(i), 0)),
    things: names.map((name, i) => ({ kind: 'project', name, w: part.map((x) => x * cost(i)) })),
    shifts: [],
  };
  return worldOf(
    names,
    [
      ...names.map((name, i) =>
        thing('project', name, { [i]: [cost(i)] }, { errors: { now: loud(i) }, answers: { now: loud(i) } }),
      ),
      ...Array.from({ length: 60 }, (_, k) =>
        thing('skill', `skill ${k}`, Object.fromEntries(names.map((_, i) => [i, [cost(i) / (k + 4), 0]]))),
      ),
    ],
    { weeks },
  );
};
test('the whole shows the dearest projects, whatever failed in the others or was asked about them', () => {
  for (const tall of [false, true]) {
    const l = layoutOf(company(40), { tall, measure: width });
    const seen = l.top.sees.filter((b) => b.kind === 'project').map((b) => b.node.name);
    assert.deepEqual(seen.sort(), ['project 0', 'project 1', 'project 2', 'project 3', 'project 4', 'project 5']);
    for (const b of l.byId.get('usage').kids)
      assert.equal(lightAt(b, l.top, l.top), seen.includes(b.node.name) ? 1 : 0, `${b.node.name} has light, or not`);
  }
});
test('in a project beyond the dearest, laid out in fewer steps, no dot lies on another either', () => {
  const l = layoutOf(company(20), { measure: width });
  const skills = l.byId.get('usage/project%2019').kids.find((g) => g.kids.length === 60);
  for (const [i, a] of skills.kids.entries()) {
    assert.ok(Math.hypot(a.hx - skills.hx, a.hy - skills.hy) > a.most, 'nor on the middle');
    for (const b of skills.kids.slice(i + 1))
      assert.ok(Math.hypot(a.hx - b.hx, a.hy - b.hy) >= a.most + b.most, `${a.id} and ${b.id} touch`);
  }
});
test('beside a crowd of projects Context has room round it, so that its name stands at no other dot', () => {
  for (const tall of [false, true]) {
    const l = layoutOf(withContext(company(96)), { tall, measure: width });
    const context = l.byId.get('context');
    const next = Math.min(
      ...l.byId.get('usage').kids.map((k) => Math.hypot(k.hx - context.hx, k.hy - context.hy) - k.most),
    );
    assert.ok(next > 37, `${next} to the next dot`);
  }
});
test('two large projects and a few small ones: even angles, no short line, and a free side for the name of the middle', () => {
  const costs = [4000, 3700, 730, 45, 30, 22, 18, 12, 9, 7, 5, 3];
  for (let n = 2; n <= costs.length; n += 1) {
    const names = costs.slice(0, n).map((_, i) => `project ${i}`);
    const things = [
      ...names.map((name, i) => thing('project', name, { [i]: [costs[i]] })),
      ...[0, 1, 2, 3, 4].map((k) =>
        thing('skill', `skill ${k}`, Object.fromEntries(names.map((_, i) => [i, [costs[i] / (k + 2), 0]]))),
      ),
    ];
    for (const tall of [false, true]) {
      const usage = layoutOf(worldOf(names, things), { tall, measure: width }).byId.get('usage');
      const away = (b) => Math.hypot(b.hx - usage.hx, b.hy - usage.hy);
      const angles = usage.kids.map((b) => Math.atan2(b.hy - usage.hy, b.hx - usage.hx)).sort((a, b) => a - b);
      const gaps = angles
        .map((a, i) => (i ? a - angles[i - 1] : a - angles.at(-1) + 2 * Math.PI))
        .sort((a, b) => a - b);
      assert.ok(gaps.at(-1) > 1.9, `${n}: the name of the middle has a side`);
      assert.ok(gaps.at(-2) - gaps[0] < 1e-6, `${n}: the others are even`);
      for (const b of usage.kids) assert.ok(away(b) > 130, `${n}: ${b.node.name} is near the middle`); // the usage goes 372 far
      for (const [i, a] of usage.kids.entries())
        for (const b of usage.kids.slice(i + 1))
          assert.ok(Math.hypot(a.hx - b.hx, a.hy - b.hy) > a.most + b.most + 20, `${n}: ${a.id} and ${b.id} are close`);
    }
  }
});
test('a name goes to a side without a line; where each side has one it is not there, nor on the line', () => {
  const dot = { body: { x: 100, y: 100, r: 8 }, prio: 5, w: 60, h: 17, wn: 60 };
  const edge = { l: 0, t: 0, r: 300, b: 300 };
  const place = (lines) => placeNames([dot], [dot.body], edge, [], lines)[0];
  assert.equal(place([]).i, 0);
  const under = place([[100, 100, 100, 200]]);
  assert.notEqual(under.i, 0);
  assert.ok(!onLine([100, 100, 100, 200], under));
  const all = Array.from({ length: 16 }, (_, i) => [
    100,
    100,
    100 + 90 * Math.cos(i * 0.39),
    100 + 90 * Math.sin(i * 0.39),
  ]);
  assert.equal(place(all), undefined);
  // A large one stands a little farther out before it says nothing: where the lines are short it is beyond them.
  const near = all.map((l) => l.map((v) => 100 + (v - 100) * 0.3));
  const [q] = placeNames([{ ...dot, hub: true }], [dot.body], edge, [], near);
  assert.ok(near.every((l) => !onLine(l, q)));
});
test('on the map of a phone no line goes through the name of the usage, however long its figure is', () => {
  // The usage of twelve projects in a window of 390 px, and the six of them that the whole draws.
  const usage = { x: 213.5, y: 256.7, r: 8 };
  const dots = [
    [129, 240, 17],
    [292, 242, 17.4],
    [201, 325, 10],
    [115, 324, 6],
    [197, 175, 8],
    [280, 159, 7],
  ].map(([x, y, r]) => ({ x, y, r }));
  const lines = dots.map((d) => [usage.x, usage.y, d.x, d.y]);
  const name = { body: usage, prio: 5, hub: true, w: 134, h: 33, wn: 40, ws: 132, says: '$5,375 in 12 projects' };
  const brief = { says: '$5,375', ws: 40, w: 42 };
  const place = (q, r = 390) => placeNames([q], [usage, ...dots], { l: 0, t: 0, r, b: 440 }, [], lines)[0];
  const clear = (q) => lines.every((l) => !onLine(l, q));
  const whole = place({ ...name, w: 110, ws: 108, brief });
  assert.ok(clear(whole), 'on no line');
  assert.equal(whole.says, name.says, 'with all its words where they have room');
  const short = place({ ...name, brief }, 300);
  assert.ok(clear(short), 'on no line in a tight place');
  assert.equal(short.says, brief.says, 'in fewer words then');
  const again = place({ ...name, brief, keeps: true, side: short.i }, 300);
  assert.deepEqual([again.i, again.says], [short.i, short.says], 'it stays as it is in the next picture');
});
test('a name goes a little beside the middle of its dot before a line runs through it', () => {
  // The campaigns of a wide window: a line to the left, one up to the right and one down to the right.
  const hub = { x: 200, y: 200, r: 8 };
  const lines = [
    [90, 214],
    [240, 142],
    [265, 240],
  ].map(([x, y]) => [hub.x, hub.y, x, y]);
  const [q] = placeNames(
    [{ body: hub, prio: 5, hub: true, w: 66, h: 33, wn: 64, says: '1 live' }],
    [hub],
    { l: 138, t: 0, r: 250, b: 400 },
    [],
    lines,
  );
  assert.ok(lines.every((l) => !onLine(l, q)));
  assert.ok(q.l < hub.x && q.r > hub.x && q.says === '1 live', 'still under its dot, with its figure');
});
/** The fields of a project in a wide window, as boxes in pixels: its dots with the air that web/graph-draw.mjs gives them. Beside them the camera. */
const fieldsOf = (l, project, room) => {
  const e = eyeOf(l, project, room);
  const at = (b) => [(b.hx - e.x) * e.k + e.cx, (b.hy - e.y) * e.k + e.cy];
  const fields = project.kids
    .filter((g) => g.kind === 'group')
    .map((g) => {
      const o = { id: g.id, x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
      for (const b of [g, ...g.kids.filter((k) => k.nth < 5)]) {
        const [[x, y], r] = [at(b), b.usual.cost * e.k];
        [o.x0, o.y0] = [Math.min(o.x0, x - r - 62), Math.min(o.y0, y - r - 48)];
        [o.x1, o.y1] = [Math.max(o.x1, x + r + 62), Math.max(o.y1, y + r + 64)];
      }
      return o;
    });
  return { fields, at, e };
};
const COMPUTERS = [
  { x: 248, y: 44, w: 635, h: 610 }, // 1280 × 720
  { x: 248, y: 44, w: 746, h: 790 }, // 1440 × 900
  { x: 188, y: 33, w: 818, h: 736 }, // 1920 × 1080, drawn larger
];
/** A company of so many projects, each with 4 skills, 4 servers, 2 routines and 3 models. */
const wideOf = (n) => {
  const names = Array.from({ length: n }, (_, i) => `p${i}`);
  const cost = (i) => 4000 / (i + 1);
  return withContext(
    worldOf(names, [
      ...names.map((name, i) => thing('project', name, { [i]: [cost(i), 5] })),
      ...Object.entries({ skill: 4, server: 4, routine: 2, model: 3 }).flatMap(([kind, many]) =>
        Array.from({ length: many }, (_, k) =>
          thing(kind, `${kind} name ${k}`, Object.fromEntries(names.map((_, i) => [i, [cost(i) / (k + 2), 5]]))),
        ),
      ),
    ]),
  );
};
test('on a computer a project stands in the middle and fills its room, and its fields do not touch', () => {
  const worlds = [
    ...Object.values(PROJECTS).map((c) => [oneOf(c), ['main']]),
    [wideOf(6), [0, 1, 2, 3, 4, 5].map((i) => `p${i}`)],
  ];
  for (const [world, names] of worlds) {
    const l = layoutOf(world, { measure: width });
    for (const name of names)
      for (const room of COMPUTERS) {
        const { fields } = fieldsOf(l, l.byId.get(`usage/${name}`), room);
        const [x0, y0] = [Math.min(...fields.map((f) => f.x0)), Math.min(...fields.map((f) => f.y0))];
        const [x1, y1] = [Math.max(...fields.map((f) => f.x1)), Math.max(...fields.map((f) => f.y1))];
        const said = `${name}, ${fields.length} fields, in ${room.w} × ${room.h}`;
        assert.ok(
          Math.abs((x0 + x1) / 2 - room.x - room.w / 2) < 0.05 * room.w,
          `${said}: in the middle from side to side`,
        );
        assert.ok(
          Math.abs((y0 + y1) / 2 - room.y - room.h / 2) < 0.05 * room.h,
          `${said}: in the middle from top to bottom`,
        );
        const full = ((x1 - x0) * (y1 - y0)) / (room.w * room.h);
        assert.ok(full > 0.62, `${said}: it fills ${full}`);
        for (const [i, a] of fields.entries())
          for (const b of fields.slice(i + 1))
            assert.ok(
              Math.max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1) > 0,
              `${said}: ${a.id} and ${b.id} touch`,
            );
      }
  }
});
test('on a computer the dot of a project tells its cost in the usage, whatever is in it', () => {
  const graph = wideOf(12);
  const usage = layoutOf(graph, { measure: width }).byId.get('usage');
  const phone = layoutOf(graph, { measure: width, tall: true }).byId.get('usage');
  assert.ok(usage.kids.some((p) => p.kids.some((k) => k.kind === 'context')));
  const largest = (u) => Math.max(...u.kids.map((p) => p.usual.cost)) / u.far;
  assert.ok(largest(usage) > 0.75 * largest(phone), `${largest(usage)} is small beside ${largest(phone)}`);
});
test('on a computer the usage and the line to it lie in no field of the open project', () => {
  for (const n of [2, 6, 12, 30]) {
    const l = layoutOf(wideOf(n), { measure: width });
    const usage = l.byId.get('usage');
    for (const project of usage.kids.filter((p) => p.nth < 12))
      for (const room of COMPUTERS) {
        const { fields, at, e } = fieldsOf(l, project, room);
        const line = Array.from({ length: 61 }, (_, i) => pointOn(project.line, i / 60)).map(([x, y]) => [
          (x - e.x) * e.k + e.cx,
          (y - e.y) * e.k + e.cy,
        ]);
        for (const [x, y] of [at(usage), ...line])
          for (const f of fields)
            assert.ok(
              !(x > f.x0 && x < f.x1 && y > f.y0 && y < f.y1),
              `${n}: ${project.id} has its way back in ${f.id}`,
            );
      }
  }
});
/** One project with so many things: skills, servers, routines and models. */
const PROJECTS = { 3: [1, 1, 0, 1], 8: [3, 2, 1, 2], 15: [6, 4, 3, 2], 40: [17, 11, 9, 3] };
const oneOf = (counts) =>
  worldOf(
    ['main', 'other'],
    [
      thing('project', 'main', { 0: [900, 100] }),
      thing('project', 'other', { 1: [500, 10] }),
      ...['skill', 'server', 'routine', 'model'].flatMap((kind, k) =>
        Array.from({ length: counts[k] }, (_, i) => thing(kind, `${kind} name ${i}`, { 0: [400 / (i + 1), 5] })),
      ),
    ],
  );
test('in a project no line of one group goes over the dots of another, and beside the way to each group there is room for its name', () => {
  for (const [n, counts] of Object.entries(PROJECTS))
    for (const tall of [false, true]) {
      const project = layoutOf(oneOf(counts), { tall, measure: width }).byId.get('usage/main');
      const groups = project.kids;
      const angle = (a, b) => Math.atan2(b.hy - a.hy, b.hx - a.hx);
      const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
      for (const [i, a] of groups.entries())
        for (const b of groups.slice(i + 1))
          assert.ok(off(angle(project, a), angle(project, b)) > 0.75, `${n}: ${a.id} and ${b.id} are on one side`);
      for (const g of groups) {
        const back = angle(g, project);
        const gaps = g.kids.map((k) => off(angle(g, k), back));
        assert.ok(Math.min(...gaps) > 0.28, `${n}: ${g.id} has a thing on its way in: ${Math.min(...gaps)}`);
        // One corner of its dot, where a name of any width stands, has nothing in it.
        const free = [1, 3, 5, 7].some((q) => {
          const a = (q * Math.PI) / 4;
          return off(a, back) > 0.75 && g.kids.every((k) => off(angle(g, k), a) > 0.75);
        });
        assert.ok(free, `${n}: ${g.id} has a corner for its name`);
      }
    }
});
test('in a large company a dot still says what it costs', () => {
  const [few, many] = [layoutOf(company(6), { measure: width }), layoutOf(company(96), { measure: width })];
  const r = (l, i) => l.byId.get(`usage/project%20${i}`).radii.cost;
  assert.ok(r(many, 0) > r(few, 0) * 0.6, 'the dearest is not a speck');
  for (const i of [1, 3, 5]) {
    const [area, dollars] = [(r(many, 0) / r(many, i)) ** 2, (i + 1) ** 1.3];
    assert.ok(Math.abs(area / dollars - 1) < 0.02, `project ${i}: its area is its cost`);
  }
});

test('the graph ranks nobody: all people of a small team stand in the whole, as large as each other, and of a crowd in no team three dots without a name', () => {
  const team = (n, teams = []) =>
    worldOf(['api'], [thing('project', 'api', { 0: [900, 100] })], {
      people: Array.from({ length: n }, (_, i) => ({
        id: `u${i}`,
        teams: teams.length ? [teams[i % teams.length].id] : [],
        name: `Person ${String.fromCharCode(97 + ((i * 7) % 26))}${i}`,
        usage: { cost: 1000 / (i + 1), sessions: 1 },
      })),
      teams,
    });
  for (const [n, seen] of [
    [4, 4],
    [6, 6],
    [7, 3],
    [60, 3],
  ]) {
    const l = layoutOf(team(n), { measure: width });
    const region = l.byId.get('team');
    const lit = region.kids.filter((b) => lightAt(b, l.top, l.top) === 1);
    assert.deepEqual(
      [lit.length, lit.every((b) => b.kind === 'person'), region.crowd, new Set(lit.map((b) => b.radii.cost)).size],
      [seen, true, n > 6, 1],
      `${n} people`,
    );
    const names = [...region.kids].filter((b) => b.kind === 'person').sort((a, b) => a.nth - b.nth);
    const labels = names.map((b) => b.node.label);
    assert.deepEqual(
      labels,
      [...labels].sort((a, b) => a.localeCompare(b)),
      'by their names, not by what they cost',
    );
  }
  // Where there are teams they stand for their people in the whole, and who goes to Team sees everybody round them.
  const l = layoutOf(
    team(
      30,
      ['Design', 'Platform', 'Research', 'Data', 'Web'].map((name, i) => ({ id: `t${i}`, name })),
    ),
    { measure: width },
  );
  const region = l.byId.get('team');
  const people = region.kids.flatMap((k) => k.kids);
  const lit = (list, at) => list.filter((b) => lightAt(b, at, l.top) === 1).length;
  assert.deepEqual([region.kids.length, people.length], [5, 30]);
  assert.deepEqual([lit(region.kids, l.top), lit(people, l.top)], [5, 0], 'the whole stays calm');
  assert.deepEqual([lit(region.kids, region), lit(people, region)], [5, 30]);
  assert.equal(new Set(people.map((b) => Math.round(b.radii.cost * 1e6))).size, 1, 'all as large as each other');
  for (const [i, a] of people.entries())
    for (const b of people.slice(i + 1))
      assert.ok(Math.hypot(a.hx - b.hx, a.hy - b.hy) > a.radii.cost + b.radii.cost, `${a.id} ${b.id}`);
});
test('no name crosses the border of its field, and two fields part between their names', () => {
  const edge = { l: 0, t: 0, r: 700, b: 500 };
  const core = { x0: 100, y0: 100, x1: 200, y1: 200 };
  const air = (c, n = 40) => ({ x0: c.x0 - n, y0: c.y0 - n, x1: c.x1 + n, y1: c.y1 + n });
  const far = { l: 210, t: 140, r: 270, b: 156 }; // 30 px over the border at the right
  const low = { l: 60, t: 215, r: 130, b: 248 }; // over the round corner at the left
  const holds = (o, q) => [q.l, q.r].every((x) => [q.t, q.b].every((y) => inField(o, x, y)));
  const [one] = holdNames([{ core, box: air(core), names: [far, low] }], edge);
  assert.ok(holds(one, far) && holds(one, low));
  assert.ok(one.x1 >= far.r + 12 && one.y0 <= 60, JSON.stringify(one));
  // Its neighbour stands close: the border is between the name and the dots of the other one.
  const next = { x0: 300, y0: 100, x1: 400, y1: 200 };
  const [a, b] = holdNames(
    [
      { core, box: { ...air(core), x1: 240 }, names: [far] },
      { core: next, box: { ...air(next), x0: 262 }, names: [] },
    ],
    edge,
  );
  assert.ok(a.x1 <= b.x0 && a.x1 > far.r && b.x0 < next.x0, `${a.x1} ${b.x0}`);
  // Nothing to hold, nothing changes; and it stays in the window.
  const { v, ...same } = holdNames([{ core, box: air(core), names: [] }], edge)[0];
  assert.deepEqual([same, v], [air(core), 1]);
  const [cut] = holdNames([{ core, box: air(core), names: [{ l: 640, t: 140, r: 695, b: 156 }] }], edge);
  assert.equal(cut.x1, 696);
});
test('where the sum of a place has no room at its dot it stands at the head of the field, on no dot, before it is left out', () => {
  const body = { x: 150, y: 150, r: 6 };
  const wall = Array.from({ length: 24 }, (_, i) => ({
    x: 150 + 30 * Math.cos((i * Math.PI) / 12),
    y: 150 + 30 * Math.sin((i * Math.PI) / 12),
    r: 6,
  }));
  const over = { x: 170, y: 48, r: 14 }; // a dot stands in the middle of the head
  const q = { body, prio: 6, w: 80, wn: 40, h: 33, says: '$4,600', hub: true, head: { x: 150, y: 40 } };
  const [said] = placeNames([q], [body, over, ...wall], { l: 0, t: 0, r: 300, b: 300 });
  assert.deepEqual([said.says, said.t], ['$4,600', 40]);
  assert.ok(said.r <= over.x - over.r || said.l >= over.x + over.r, 'beside that dot');
});

test('newer data: what stays keeps its place, to the pixel when nothing is new', () => {
  for (const make of [WORLDS.small, skills200, projects40]) {
    const was = layoutOf(make(), { measure: width });
    const now = layoutOf(make(), { measure: width, was });
    for (const b of now.all) {
      const o = was.byId.get(b.id);
      assert.ok(Math.hypot(b.hx - o.hx, b.hy - o.hy) < 1, `${b.id} moved`);
    }
  }
});

test('one more campaign does not throw the others about', () => {
  const make = (n) =>
    graphOf({
      campaigns: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C ${i}`, active: true, runs: 100 - i })),
      days: 30,
    });
  const was = layoutOf(make(20), { measure: width });
  const now = layoutOf(make(21), { measure: width, was });
  const { span } = now.byId.get('campaigns');
  for (const b of was.byId.get('campaigns').kids) {
    const n = now.byId.get(b.id);
    assert.ok(Math.hypot(b.hx - n.hx, b.hy - n.hy) < span * 0.25, `${b.id} jumped`);
  }
});

test('the rings of a leaf: where else it is, each once, itself never', () => {
  const l = layoutOf(mapOf().graph, { measure: width });
  const ship = l.byId.get('usage/api/skills/x%3Aship') ?? l.all.find((b) => b.leaf && b.node.name === 'x:ship');
  const rings = ringsOf(l, ship);
  assert.ok(rings.length > 0 && rings.length <= 8);
  assert.equal(new Set(rings.map((r) => r.to)).size, rings.length);
  assert.ok(!rings.some((r) => r.to === ship));
  for (const r of rings) assert.ok(Math.abs(r.rx) <= 1 && Math.abs(r.ry) <= 1);
});

// ---------- names ----------
const random = (seed) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
test('names never lie on each other, on a dot that counts, or outside the room', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const r = random(seed * 7919);
    const dots = Array.from({ length: 5 + Math.floor(r() * 90) }, () => ({
      x: r() * 800,
      y: r() * 600,
      r: 0.5 + r() ** 3 * 40,
    }));
    const want = dots
      .map((body) => {
        const says = r() < 0.5 ? '$12' : '';
        const wn = 20 + r() * 120;
        return {
          body,
          prio: Math.floor(r() * 7),
          w: wn + 2,
          wn,
          h: says ? 33 : 17,
          says,
          only: r() < 0.2,
          hub: r() < 0.1,
          side: Math.floor(r() * 8),
        };
      })
      .sort((a, b) => b.prio - a.prio);
    const edge = { l: 0, t: 0, r: 800, b: 600 };
    const out = placeNames(want, dots, edge);
    assert.ok(out.length > 0);
    for (let i = 0; i < out.length; i += 1) {
      const a = out[i];
      assert.ok(a.l >= edge.l && a.r <= edge.r && a.t >= edge.t && a.b <= edge.b + 8, 'in the room');
      for (let j = i + 1; j < out.length; j += 1) {
        const b = out[j];
        assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, 'two names touch');
      }
      const small = a.lax > 1 ? 7 : a.lax ? 3.4 : 0;
      for (const d of dots)
        if (d !== a.body && d.r > Math.max(3.4, small))
          assert.ok(
            a.l >= d.x + d.r || a.r <= d.x - d.r || a.t >= d.y + d.r || a.b <= d.y - d.r,
            'a name lies on a dot',
          );
      if (a.lax > 1) assert.ok(a.hub, 'only a hub may cover what is not tiny');
    }
  }
});
test('the important name gets its place first, and a figure gives way before a name does', () => {
  const body = { x: 100, y: 100, r: 6 };
  const q = { body, prio: 6, w: 60, wn: 58, h: 33, says: '$1', hub: true };
  const [free] = placeNames([q], [body], { l: 0, t: 0, r: 200, b: 200 });
  assert.equal(free.says, '$1');
  const [tight] = placeNames([q], [body], { l: 60, t: 80, r: 140, b: 130 });
  assert.equal(tight.says, '');
  assert.equal(tight.h, 17);
});
test('the name at the head of a region stands beside the dot that is there, never half under it', () => {
  // The campaigns of the made-up company on a phone: "1 live" lay under the dot of one of them.
  const hub = { x: 271, y: 540, r: 8 };
  const dots = [hub, { x: 294, y: 497, r: 11 }, { x: 200, y: 549, r: 15 }, { x: 325, y: 552, r: 18 }];
  const q = { body: hub, prio: 5, w: 68, wn: 66, h: 33, says: '1 live', hub: true, head: { x: 271, y: 469 } };
  const edge = { l: 0, t: 48, r: 390, b: 780 };
  const [b] = placeNames([q], dots, edge);
  assert.equal(b.t, 469, 'at the head');
  for (const d of dots) assert.ok(b.l >= d.x + d.r || b.r <= d.x - d.r || b.t >= d.y + d.r || b.b <= d.y - d.r);
  assert.ok(Math.abs(b.cx - 271) < 40, 'and still over what it names');
  const [middle] = placeNames([q], [...dots.filter((d) => d.y !== 497), { x: 294, y: 520, r: 9 }], edge);
  assert.equal(middle.cx, 271, 'in the middle where nothing is in its way');
});
test('a long name is cut after a word, never beyond its width', () => {
  const w = (t) => t.length * 7;
  assert.equal(fitName('short', 100, w), 'short');
  assert.equal(fitName('weekly-housekeeping-1f4711', 170, w), 'weekly-housekeeping…');
  assert.ok(w(fitName('x'.repeat(300), 100, w)) <= 100);
});

test('nothing of a place stands farther from its middle than it says, or the place is left out of the picture when one is in it', () => {
  for (const make of Object.values(WORLDS))
    for (const tall of [false, true]) {
      const l = layoutOf(make(), { tall, measure: width });
      for (const b of l.all)
        for (const k of l.all.slice(b.i, b.end))
          assert.ok(Math.hypot(k.hx - b.ax, k.hy - b.ay) <= b.far + 1e-6, `${k.id} is within ${b.id}`);
    }
});

test('a period before of which nothing is known gives no size, and never a graph without places', () => {
  const g = mapOf().graph;
  for (const n of g.nodes) if (n.f) for (const f of Object.values(n.f)) if (f && 'before' in f) f.before = NaN;
  for (const n of g.nodes) for (const lens of LENSES) assert.ok(!Number.isNaN(sizeOf(n, lens)), `${n.id} in ${lens}`);
  for (const b of layoutOf(g, { measure: width }).all)
    assert.ok(Number.isFinite(b.far) && Number.isFinite(b.hx) && Object.values(b.radii).every(Number.isFinite), b.id);
});

test('a large dot without room for its whole name says the start of it', () => {
  const body = { x: 93, y: 232, r: 14 };
  const want = [
    { body, prio: 5, w: 122, wn: 120, h: 33, says: '23 tasks', ws: 46, cut: { name: 'review-pr…', wn: 62, w: 64 } },
  ];
  const wall = [
    { x: 185, y: 262, r: 40 },
    { x: 93, y: 189, r: 6 },
    { x: 185, y: 200, r: 40 },
  ];
  const [q] = placeNames(want, [body, ...wall], { l: 0, t: 48, r: 390, b: 400 });
  assert.deepEqual([q?.name, q?.says], ['review-pr…', '23 tasks']);
  // On a phone the campaign of the story had no word at all: its figure goes before the name does.
  const low = { l: 0, t: 48, r: 390, b: 268 };
  const [short] = placeNames(want, [body, ...wall, { x: 20, y: 232, r: 30 }], low);
  assert.deepEqual([short?.name, short?.says], ['review-pr…', '']);
});

test('the name of the open place keeps its side when its amount is longer in another week', () => {
  const body = { x: 100, y: 100, r: 6 };
  const small = { x: 142, y: 118, r: 4 };
  const q = { body, prio: 6, w: 60, wn: 40, h: 33, says: '$900', hub: true };
  const edge = { l: 0, t: 0, r: 300, b: 300 };
  const [first] = placeNames([q], [body, small], edge);
  assert.equal(first.i, 0, 'under its dot');
  const wider = { ...q, w: 96, says: '$12,345  +$4,900', side: first.i };
  assert.notEqual(placeNames([wider], [body, small], edge)[0].i, 0, 'left alone it goes where nothing is covered');
  const [kept] = placeNames([{ ...wider, keeps: true }], [body, small], edge);
  assert.deepEqual([kept.i, kept.says], [0, wider.says]);
});

test('a team has a colour of its own, in light and dark: not the one of its people, and strong enough to see', () => {
  const css = fs.readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [, light, dark] = /--k-team: light-dark\((#\w{6}), (#\w{6})\)/.exec(css);
  assert.ok(1.05 / (lum(light) + 0.05) > 4.5);
  assert.ok((lum(dark) + 0.05) / (lum('#1c1c1f') + 0.05) > 4.5);
  for (const kind of ['person', 'project', 'campaign', 'view'])
    assert.ok(!new RegExp(`--k-${kind}: [^;]*(${light}|${dark})`).test(css), kind);
  assert.match(css, /\.k-team \{ --k: var\(--k-team\)/, 'the tree and the note take the same');
  assert.match(fs.readFileSync(new URL('../web/graph-draw.mjs', import.meta.url), 'utf8'), /'k-team'/);
});
