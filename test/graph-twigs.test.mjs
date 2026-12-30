// What grows round an open leaf of the graph (web/graph-twigs.mjs): which runs and which answers, under which names, and where.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RUNS, ANSWERS, saying, twigsOf, layTwigs } from '../web/graph-twigs.mjs';

const hour = (h, day = 5) => new Date(2026, 4, day, h, 3).toISOString();
const run = (i, o = {}) => ({
  id: `aa:${i}`,
  start: hour(23 - (i % 24)),
  cost: 1 + i / 100,
  errors: 0,
  person: { id: 'u1', name: 'sara' },
  ...o,
});
const now = new Date(2026, 4, 5, 23, 30).getTime();

test('a routine: its last runs, named by their hour, the dearest the largest', () => {
  const [g, ...more] = twigsOf(
    { kind: 'routine', name: 'nightly-review' },
    { runs: Array.from({ length: 40 }, (_, i) => run(i)) },
    { people: 4, now },
  );
  assert.equal(more.length, 0);
  assert.equal(g.label, '');
  assert.equal(g.twigs.length, RUNS);
  assert.equal(g.twigs[0].name, '23:03');
  assert.match(g.twigs[0].says, /^Today · \$1\.00$/);
  assert.equal(g.twigs[0].href, '#/run/aa%3A0');
  assert.equal(Math.max(...g.twigs.map((t) => t.size)), 1);
});

test('runs that are days apart say the day; a skill in a team says who', () => {
  const far = Array.from({ length: 9 }, (_, i) => run(i, { start: hour(9, 5 - (i % 5)) }));
  assert.match(
    twigsOf({ kind: 'routine', name: 'r' }, { runs: far }, { people: 4, now })[0].twigs[1].name,
    /Yesterday|\d/,
  );
  assert.equal(twigsOf({ kind: 'skill', name: 's' }, { runs: [run(0)] }, { people: 4, now })[0].twigs[0].name, 'sara');
  assert.equal(twigsOf({ kind: 'skill', name: 's' }, { runs: [run(0)] }, { people: 1, now })[0].twigs[0].name, '23:03');
  assert.match(
    twigsOf({ kind: 'skill', name: 's' }, { runs: [run(0, { errors: 2 })] }, { people: 1, now })[0].twigs[0].says,
    /2 failed calls/,
  );
});

test('nothing to show grows nothing', () => {
  assert.equal(twigsOf({ kind: 'routine', name: 'r' }, { runs: [] }), null);
  assert.equal(twigsOf({ kind: 'routine', name: 'r' }, null), null);
  assert.equal(twigsOf({ kind: 'project', name: 'p' }, { runs: [run(0)] }), null);
  assert.equal(twigsOf({ kind: 'campaign' }, { items: [] }), null);
  assert.equal(
    twigsOf({ kind: 'campaign' }, { items: [{ id: 'q', type: 'question', kind: 'yes_no', data: { n: 0, rows: [] } }] }),
    null,
  );
});

const yes = (n, no) => ({
  id: 'q1',
  type: 'question',
  kind: 'yes_no',
  data: {
    n: n + no,
    pos: n,
    neg: no,
    rows: Array.from({ length: Math.min(30, n + no) }, (_, i) => ({
      task_id: `t${i}`,
      person: 'adam',
      yes: i < n ? 1 : 0,
    })),
  },
});
const words = (n) => ({
  id: 'q2',
  type: 'question',
  kind: 'text',
  data: {
    n,
    rows: Array.from({ length: n }, (_, i) => ({
      task_id: `t${i}`,
      text: 'No new commit. I read it all again.',
      theme: i % 2 ? 'again' : 'none',
    })),
    themes: [
      { slug: 'none', label: 'None', count: n / 2 },
      { slug: 'again', label: 'Read again', count: n / 2 },
    ],
  },
});

test('a campaign: yes and no, the larger first, with the words the same task said beside it', () => {
  const g = twigsOf({ kind: 'campaign' }, { items: [words(30), yes(4, 26)] });
  assert.deepEqual(
    g.map((x) => [x.label, x.says, x.twigs.length]),
    [
      ['No', '26 tasks, question 2', 26],
      ['Yes', '4 tasks, question 2', 4],
    ],
  );
  assert.deepEqual([g[0].twigs[0].name, g[0].twigs[0].says], ['No new commit.', 'I read it all again.']);
  // Asked of a routine it counts runs, as its own note does: nightly-review has 720 runs, not tasks.
  const on = { conditions: [{ f: 'routine', v: 'nightly-review' }] };
  const nightly = twigsOf(
    { kind: 'campaign' },
    {
      items: [
        { ...words(30), ...on },
        { ...yes(4, 26), ...on },
      ],
    },
  );
  assert.deepEqual(
    nightly.map((x) => x.says),
    ['26 runs, question 2', '4 runs, question 2'],
  );
  // A group opens its answers, one answer the session it was said in.
  assert.deepEqual(
    g.map((x) => x.href),
    ['#/i/q1?answer=no', '#/i/q1?answer=yes'],
  );
  const ran = yes(0, 2);
  ran.data.rows[0].run = 'r/1';
  const [no] = twigsOf({ kind: 'campaign' }, { items: [ran] });
  assert.deepEqual(
    no.twigs.map((t) => t.href),
    ['#/run/r%2F1', '#/i/q1?answer=no'],
  );
  // Where no is the good answer the server counts the noes first: they are still noes.
  const bad = { ...yes(3, 7), good: 'no' };
  bad.data.pos = 7;
  bad.data.neg = 3;
  assert.deepEqual(
    twigsOf({ kind: 'campaign' }, { items: [bad] }).map((x) => [x.label, x.says, x.twigs.length]),
    [
      ['No', '7 tasks', 7],
      ['Yes', '3 tasks', 3],
    ],
  );
  // Everybody said yes: one group. Without words, who said it.
  const one = twigsOf({ kind: 'campaign' }, { items: [yes(9, 0)] });
  assert.deepEqual([one.length, one[0].label, one[0].twigs[0].name], [1, 'Yes', 'adam']);
  // Its reason comes first: the server sends the words of a yes or a no there.
  const q = yes(1, 0);
  Object.assign(q.data.rows[0], { text: null, reason: 'The suite needs a database. None was running.' });
  assert.deepEqual(
    twigsOf({ kind: 'campaign' }, { items: [words(1), q] })[0].twigs.map((t) => [t.name, t.says]),
    [['The suite needs a database.', 'None was running.']],
  );
});

test('a campaign with an open question only: what agents name most, and the rest', () => {
  const g = twigsOf({ kind: 'campaign' }, { items: [words(20)] });
  assert.deepEqual(
    g.map((x) => [x.label, x.says]),
    [
      ['Read again', '10 tasks'],
      ['Other', '10 tasks'],
    ],
  );
  assert.deepEqual(
    g.map((x) => x.href),
    ['#/i/q2?theme=again', '#/i/q2'],
  );
  // A theme the team itself named "Other" is not the rest.
  const q = words(20);
  q.data.themes[1] = { slug: 'other', label: 'Other', count: 10 };
  assert.equal(new Set(twigsOf({ kind: 'campaign' }, { items: [q] }).map((x) => x.id)).size, 2);
});

test('of a huge campaign the last answers stand there, and the counts stay whole', () => {
  const g = twigsOf({ kind: 'campaign' }, { items: [yes(4000, 9000)] });
  assert.deepEqual(
    g.map((x) => x.says),
    ['9,000 tasks', '4,000 tasks'],
  );
  assert.ok(g.reduce((n, x) => n + x.twigs.length, 0) <= ANSWERS);
});

test('what an agent said: its first sentence, then the rest', () => {
  assert.deepEqual(saying('No new commit. I read the whole diff again.'), [
    'No new commit.',
    'I read the whole diff again.',
  ]);
  assert.deepEqual(saying('  Only  one\nline '), ['Only one line', '']);
  assert.deepEqual(saying(null), ['', '']);
});

const rooms = {
  wide: { w: 746, h: 790, r: 38 },
  flat: { w: 1190, h: 700, r: 38 },
  phone: { w: 390, h: 520, r: 30, narrow: true },
  small: { w: 320, h: 260, r: 30, narrow: true },
};
for (const [name, room] of Object.entries(rooms)) {
  test(`every dot has a place of its own and stays in the room: ${name}`, () => {
    const runs = twigsOf(
      { kind: 'routine', name: 'r' },
      { runs: Array.from({ length: 24 }, (_, i) => run(i)) },
      { now },
    );
    const rings = [
      { x: 150, y: -190 },
      { x: -90, y: 180 },
    ];
    for (const groups of [
      layTwigs(runs, { ...room, rings }),
      ...[
        [4, 26],
        [15, 15],
        [30, 0],
      ].map(([a, b]) =>
        layTwigs(twigsOf({ kind: 'campaign' }, { items: [yes(a, b)] }), { ...room, rings: [rings[0]], up: 0.1 }),
      ),
    ]) {
      const dots = groups.flatMap((g) => g.twigs);
      for (const [i, a] of dots.entries()) {
        assert.ok(Math.hypot(a.dx, a.dy) > room.r + a.r, 'not on the leaf');
        for (const b of dots.slice(i + 1))
          assert.ok(Math.hypot(a.dx - b.dx, a.dy - b.dy) > (a.r + b.r) * 0.95, 'not on another');
        if (name !== 'small')
          assert.ok(
            Math.abs(a.dx) < room.w / 2 && Math.abs(a.dy) < room.h / 2,
            `in the room: ${Math.round(a.dx)}, ${Math.round(a.dy)}`,
          );
      }
      // Two groups never lie over each other.
      const boxes = groups.filter((g) => g.label).map((g) => g.box);
      if (boxes.length === 2)
        assert.ok(
          boxes[0].x1 < boxes[1].x0 ||
            boxes[1].x1 < boxes[0].x0 ||
            boxes[0].y1 < boxes[1].y0 ||
            boxes[1].y1 < boxes[0].y0,
        );
    }
  });
}

test('the small projects stand round their one dot: the largest first, in the room, on no other and not on the way out', () => {
  for (const n of [2, 7, 9, 20])
    for (const [w, h, narrow] of [
      [820, 760, false],
      [380, 370, true],
    ]) {
      const list = Array.from({ length: n }, (_, i) => ({
        id: `p${i}`,
        name: `p${i}`,
        says: '$1',
        value: n - i,
        href: '#',
      }));
      const [g] = layTwigs(twigsOf({ kind: 'others' }, list), { w, h, narrow, up: 2 });
      assert.equal(g.twigs.length, n);
      assert.ok(g.twigs[0].r > g.twigs[n - 1].r);
      for (const [i, t] of g.twigs.entries()) {
        assert.ok(Math.abs(t.dx) + t.r < w / 2 && Math.abs(t.dy) + t.r < h / 2, `${n} in ${w}: ${t.id} is in the room`);
        assert.ok(Math.hypot(t.dx, t.dy) > (narrow ? 30 : 38) + t.r, 'not on the dot in the middle');
        for (const o of g.twigs.slice(i + 1))
          assert.ok(Math.hypot(o.dx - t.dx, o.dy - t.dy) > o.r + t.r + 4, `${n} in ${w}: ${t.id} and ${o.id}`);
      }
    }
  assert.equal(twigsOf({ kind: 'others' }, []), null);
  // The large ones say what they cost without the pointer, and with one ring no line goes down through the name under the dot.
  const [g] = twigsOf(
    { kind: 'others' },
    [55, 44, 32, 28, 27, 3, 2].map((value, i) => ({ id: `p${i}`, name: `p${i}`, says: `$${value}`, value, href: '#' })),
  );
  assert.deepEqual(
    g.twigs.map((t) => t.tells),
    [true, true, true, true, true, false, false],
  );
  layTwigs([g], { w: 820, h: 760, up: 2.3 });
  assert.ok(g.twigs.every((t) => t.dy < 0 || Math.abs(t.dx) > 60));
});
