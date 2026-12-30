// What changed to stay (server/shifts.mjs): the day of a new rhythm, the day of another level, and above all the silence everywhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepOfRuns, stepOfWeeks, rhythmOf, rhythmWords, lastingChanges } from '../server/shifts.mjs';

/** Numbers that look random and are the same on every run. */
const dice = (seed = 7) => {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
const days = (n, f) => Array.from({ length: n }, (_, i) => f(i));
/** Dollars a day of ordinary work: less on two days of seven, never twice the same. */
const work = (n, usd, rnd, wild = 0.5) => days(n, (i) => usd * (i % 7 > 4 ? 0.35 : 1) * (1 + wild * (rnd() - 0.5) * 2));

test('a new rhythm is named with its exact day, three whole days later', () => {
  for (const [was, now, words] of [
    [8, 24, ['8 times a day', 'every hour']],
    [24, 1, ['every hour', 'once a day']],
    [1, 2, ['once a day', '2 times a day']],
    [2, 48, ['2 times a day', 'every 30 minutes']],
  ]) {
    const runs = days(60, (i) => (i < 40 ? was : now));
    const cost = runs.map((n) => n * 5);
    const s = stepOfRuns(runs, cost);
    assert.equal(s.k, 40, words.join(' to '));
    assert.deepEqual([rhythmOf(runs.slice(0, 40)).words, rhythmOf(runs.slice(40)).words], words);
    assert.deepEqual(
      [s.rhythm, s.runs],
      [
        { now: words[1], before: words[0] },
        { now, before: was, per: 'day' },
      ],
    );
    assert.ok(Math.abs(s.before - was * 35) < 0.01 && Math.abs(s.now - now * 35) < 0.01);
    assert.equal(stepOfRuns(runs.slice(0, 43), cost.slice(0, 43)).k, 40, 'three whole days are enough');
    assert.equal(stepOfRuns(runs.slice(0, 42), cost.slice(0, 42)), null, 'two are not');
  }
});

test('one more run, a day off and a cheap change are no new rhythm', () => {
  const flat = (f) => {
    const runs = days(60, f);
    return stepOfRuns(
      runs,
      runs.map((n) => n * 5),
    );
  };
  assert.equal(
    flat(() => 24),
    null,
  );
  assert.equal(
    flat((i) => (i < 40 ? 25 : 24)),
    null,
    '25 and 24 runs a day are the same',
  );
  assert.equal(
    flat((i) => (i < 40 ? 5 : 7)),
    null,
    'less than twice as many',
  );
  assert.equal(
    flat((i) => (i === 50 ? 0 : 24)),
    null,
    'a computer that was off for a day',
  );
  assert.equal(
    flat((i) => (i === 59 ? 90 : 1)),
    null,
    'one wild day',
  );
  assert.equal(
    flat((i) => (i < 40 ? 24 : i < 47 ? 0 : 24)),
    null,
    'it rested for a week and came back as it was',
  );
  assert.equal(
    stepOfRuns(
      days(60, (i) => (i < 40 ? 1 : 3)),
      days(60, (i) => (i < 40 ? 0.1 : 0.3)),
    ),
    null,
    '$1.40 a week',
  );
});

/** Working days of one rhythm and then of another, with $2 a run. */
const working = (n, k, was, now) => days(n, (i) => (i % 7 > 4 ? 0 : i < k ? was : now));

test('what runs on working days only is found on its day, and one slept day does not silence it', () => {
  for (const [was, now, words] of [
    [8, 24, { now: 'every hour', before: '8 times a day' }],
    [24, 1, { now: 'once a day', before: 'every hour' }],
  ])
    for (const k of [35, 38, 39]) {
      const runs = working(56, k, was, now);
      const ask = (r) =>
        stepOfRuns(
          r,
          r.map((n) => n * 2),
        );
      const s = ask(runs);
      assert.deepEqual([s?.k, s?.rhythm], [k, words], `${was} to ${now} on day ${k}`);
      // Ten working days are in two weeks: so many dollars a week were before.
      assert.ok(Math.abs(s.before - was * 10) < 0.01, `${s.before}`);
      for (const i of [21, 30, 43, 50, 52]) {
        const slept = [...runs];
        slept[i] = 3;
        assert.deepEqual([ask(slept)?.k, ask(slept)?.rhythm], [k, words], `3 runs on day ${i}`);
      }
      assert.equal(ask(runs.slice(0, k)), null, 'nothing before its day');
    }
  // The last two changes are not one: what it did before the last is what it is held against.
  const twice = days(70, (i) => (i < 30 ? 1 : i < 50 ? 8 : 24));
  assert.deepEqual(
    [stepOfRuns(twice, twice).k, stepOfRuns(twice, twice).rhythm],
    [50, { now: 'every hour', before: '8 times a day' }],
  );
});

test('a day out of step does not hide the day of the change', () => {
  const runs = days(60, (i) => (i < 40 ? 8 : 24));
  for (const i of [20, 45, 52]) runs[i] = 0;
  runs[25] = 30;
  assert.equal(
    stepOfRuns(
      runs,
      runs.map((n) => n * 2),
    ).k,
    40,
  );
});

test('a routine that rests on two days of the week keeps its rhythm, and has its change on a working day', () => {
  const runs = days(63, (i) => (i % 7 > 4 ? 0 : i < 42 ? 1 : 24));
  const cost = runs.map((n) => n * 2);
  assert.equal(stepOfRuns(runs, cost).k, 42);
  for (const n of [47, 48, 49, 50, 54, 55, 56])
    assert.equal(stepOfRuns(runs.slice(0, n), cost.slice(0, n))?.k, 42, `on day ${n}`);
  assert.equal(stepOfRuns(runs.slice(0, 42), cost.slice(0, 42)), null, 'weekends are no change');
});

test('a routine that is new says since when, and one that was switched off has stopped, three days later', () => {
  const fresh = days(60, (i) => (i < 50 ? 0 : 2));
  const born = stepOfRuns(
    fresh,
    fresh.map((n) => n * 3),
  );
  assert.deepEqual([born.k, born.before, born.rhythm], [50, 0, { now: '2 times a day', before: 'new' }]);
  assert.equal(
    stepOfRuns(fresh.slice(40), fresh.slice(40)),
    null,
    'ten days of nothing before it do not say that it is new',
  );
  assert.equal(
    stepOfRuns(
      fresh,
      fresh.map((n) => n * 3),
      { seen: () => 45 },
    ),
    null,
    'nor does its first day, when it could not have been seen much earlier',
  );
  const gone = days(60, (i) => (i < 50 ? 2 : 0));
  assert.equal(
    stepOfRuns(
      gone,
      gone.map((n) => n * 3),
    ).k,
    50,
  );
  const after = (n, o) =>
    stepOfRuns(
      gone.slice(0, n),
      gone.slice(0, n).map((v) => v * 3),
      o,
    );
  assert.deepEqual(
    [after(53).k, after(53).now, after(53).rhythm],
    [50, 0, { now: 'stopped', before: '2 times a day' }],
  );
  assert.equal(after(52), null, 'two days are nothing');
  assert.equal(after(60, { heard: () => 50 }), null, 'its computer was not heard of since: it may be off');
  assert.equal(after(60, { heard: () => 51 }).k, 50);
  const weekdays = days(63, (i) => (i % 7 > 4 || i >= 47 ? 0 : 2));
  assert.equal(
    stepOfRuns(
      weekdays,
      weekdays.map((n) => n * 9),
    ).k,
    49,
    'missed on Monday, not on Saturday',
  );
  const mondays = days(63, (i) => (i % 7 || i >= 43 ? 0 : 1));
  for (const n of [55, 56])
    assert.equal(
      stepOfRuns(
        mondays.slice(0, n),
        mondays.slice(0, n).map((v) => v * 40),
      ),
      null,
      'one Monday missed',
    );
  assert.equal(
    stepOfRuns(
      mondays.slice(0, 57),
      mondays.slice(0, 57).map((n) => n * 40),
    ).k,
    49,
  );
  // On one day of four, now here and now there: ten days of nothing are no news.
  const now = [0, 3, 4, 11, 13, 14, 20, 27, 29, 33, 34, 40, 45];
  const there = (n) => days(n, (i) => (now.includes(i) ? 1 : 0));
  for (const n of [60, 66])
    assert.equal(
      stepOfRuns(
        there(n),
        there(n).map((v) => v * 40),
      ),
      null,
      `${n - 46} days of nothing`,
    );
  assert.equal(
    stepOfRuns(
      there(80),
      there(80).map((v) => v * 40),
    ).rhythm.now,
    'stopped',
  );
  // Once a week, but not always on the same day.
  const loose = days(70, (i) => ([1, 8, 16, 23, 32, 38, 46].includes(i) ? 1 : 0));
  assert.equal(
    stepOfRuns(
      loose.slice(0, 60),
      loose.slice(0, 60).map((n) => n * 40),
    ),
    null,
    'two weeks of nothing after a pause of nine days',
  );
  assert.ok(
    stepOfRuns(
      loose,
      loose.map((n) => n * 40),
    ),
  );
  // Nobody else worked either: that is a holiday. A weekend is none.
  const rest = days(60, (i) => (i < 50 ? 100 : 5));
  assert.equal(after(53, { rest: rest.map((v, i) => (i % 7 > 2 && i % 7 < 5 ? 0 : v || 100)) }), null);
  const weekend = days(53, (i) => (i % 7 === 1 || i % 7 === 2 ? 0 : 100)); // days 50 and 51
  assert.equal(after(53, { rest: weekend }).k, 50);
  assert.equal(
    stepOfRuns(
      gone,
      gone.map((n) => n * 3),
      { rest },
    ),
    null,
  );
});

test('another level is named when every week since lies above every week before', () => {
  const rnd = dice();
  const cost = work(70, 40, rnd, 0.1).map((v, i) => (i < 42 ? v : v * 2));
  const s = stepOfWeeks(cost);
  assert.equal(s.k, 42);
  assert.ok(s.now > 1.9 * s.before && s.now < 2.1 * s.before);
  assert.equal(stepOfWeeks(cost.slice(0, 53)), null, 'a change is lasting after two weeks');
  assert.equal(stepOfWeeks(cost.slice(0, 56)), null, 'nor when its day is not sure yet');
  for (const n of [57, 60, 65]) assert.equal(stepOfWeeks(cost.slice(0, n)).k, 42);
  assert.equal(stepOfWeeks(cost.map((v) => v / 100)), null, 'less than $5 a week');
  assert.equal(stepOfWeeks(work(70, 40, dice(3), 0.1).map((v, i) => (i < 42 ? v : v * 1.1))), null, 'a tenth more');
  assert.equal(stepOfWeeks(cost.slice(0, 34)), null, 'five weeks at least');
  // The gap is three times what the weeks differ among themselves, and more where there are few of them.
  const uneven = (n, k) => days(n, (i) => (i < k ? 20 : 40) * ((i % 14 < 7 ? 0.8 : 1.2) || 1));
  assert.equal(stepOfWeeks(uneven(91, 49)), null, '140 or so a week more, 112 apart');
  const calm = (n, k) => days(n, (i) => (i < k ? 20 : 40) * (i % 14 < 7 ? 0.94 : 1.06));
  assert.ok(Math.abs(stepOfWeeks(calm(91, 49))?.k - 49) <= 1);
  assert.equal(stepOfWeeks(calm(42, 21)), null, 'six weeks do not say as much as thirteen');
  // What is used now and then has no level: three sessions in two weeks, none in the six before.
  const now = days(70, (i) => ([57, 60, 66].includes(i) ? 60 : 0));
  assert.equal(stepOfWeeks(now), null);
  assert.equal(
    stepOfWeeks(days(70, (i) => (i >= 49 && i % 7 < 3 ? 20 : 0)))?.k,
    49,
    'on three days of every week it has',
  );
});

test('what is new has the day of its first use and what has ended that of its last, whatever their first and last days cost', () => {
  for (let day = 35; day < 42; day += 1) {
    const list = work(84, 40, dice(day), 0.4);
    const young = list.map((v, i) => (i < day ? 0 : i < day + 3 ? v / 10 : v));
    const old = list.map((v, i) => (i > day ? 0 : i > day - 3 ? v / 10 : v));
    const [begins, ends] = [young, old].map((cost) => stepOfWeeks(cost));
    assert.deepEqual([begins.k, begins.before, ends.k, ends.now], [day, 0, day, 0]);
    assert.ok(begins.now > 150 && ends.before > 150, `${begins.now} and ${ends.before} a week`);
    // Somebody used it long before, or on a computer that is not counted, or uses it again today: it is not new and has not ended.
    for (const used of [[-30, 83], [day - 9, 83], null])
      assert.equal(stepOfWeeks(young, { used: used && (() => used) }), null);
    for (const used of [[0, 84], [0, day + 9], null])
      assert.equal(stepOfWeeks(old, { used: used && (() => used) }), null);
    // On a computer that is not counted, a day earlier and a day later: that is its day.
    assert.equal(stepOfWeeks(young, { used: () => [day - 1, 83] }).k, day - 1);
    assert.equal(stepOfWeeks(old, { used: () => [0, day + 1] }).k, day + 1);
  }
});

test('another level has the Monday of its week, never a day, and none when the week is not sure', () => {
  // As regular as a clock: from a Tuesday on twice as much.
  const flat = days(70, (i) => (i < 43 ? 10 : 20));
  assert.deepEqual(stepOfWeeks(flat).k, 42);
  // Mondays are asked for: a list may begin on another day of the week.
  assert.equal(stepOfWeeks(flat, { monday: (i) => i - ((i + 3) % 7) }).k, 39);
  let [named, wrong, asked] = [0, 0, 0];
  for (let seed = 1; seed <= 60; seed += 1)
    for (const times of [2, 3, 0.4])
      for (let day = 42; day < 47; day += 1) {
        const cost = work(84, 40, dice(seed * 97 + day), 0.35).map((v, i) => (i < day ? v : v * times));
        const s = stepOfWeeks(cost);
        asked += 1;
        if (!s) continue;
        named += 1;
        assert.equal(s.k % 7, 0, 'a Monday');
        if (s.k !== 42) wrong += 1;
      }
  assert.ok(named > asked / 2, `${named} of ${asked}`);
  assert.ok(wrong / named < 0.03, `${wrong} of ${named} have another week`);
});

test('a holiday is no change, neither at the end nor in the middle, and does not hide one', () => {
  const rnd = dice(5);
  const holiday = (list, a, z) => list.map((v, i) => (i >= a && i < z ? v * 0.05 : v));
  const [mine, others] = [work(84, 30, rnd, 0.1), work(84, 200, rnd, 0.1)];
  for (const [a, z] of [
    [77, 84],
    [70, 84],
    [63, 84],
    [42, 49],
    [35, 49],
  ])
    assert.equal(stepOfWeeks(holiday(mine, a, z), { rest: holiday(others, a, z) }), null, `days ${a} to ${z}`);
  const doubled = mine.map((v, i) => (i < 56 ? v : v * 2));
  assert.equal(stepOfWeeks(holiday(doubled, 28, 35), { rest: holiday(others, 28, 35) }).k, 56);
  // Everybody works more: that is the company, not this project.
  const more = (list) => list.map((v, i) => (i < 56 ? v : v * 1.8));
  assert.equal(stepOfWeeks(more(mine), { rest: more(others) }), null);
  assert.ok(stepOfWeeks(more(mine), { rest: others }));
});

test('days in another order have no change: under 2 in 100', () => {
  const rnd = dice(11);
  /** The same days, each on another day with the same weekday. */
  const mixed = (n) => {
    const to = days(n, (i) => i);
    for (let i = n - 1; i >= 7; i -= 1) {
      const j = i - 7 * Math.floor(rnd() * (Math.floor(i / 7) + 1));
      [to[i], to[j]] = [to[j], to[i]];
    }
    return to;
  };
  let [asked, spoke] = [0, 0];
  for (const n of [60, 91]) {
    for (const [usd, wild] of [
      [4, 0.9],
      [30, 0.3],
      [30, 0.8],
      [900, 0.5],
    ])
      for (const often of [0, 1, 6, 24]) {
        const cost = work(n, usd, rnd, wild);
        const runs = days(n, () => Math.max(0, often + Math.round((rnd() - 0.5) * often * 0.6)));
        for (let i = 0; i < 100; i += 1) {
          const to = mixed(n);
          const [c, r] = [to.map((j) => cost[j]), to.map((j) => runs[j])];
          asked += 1;
          if ((often && stepOfRuns(r, c)) || stepOfWeeks(c)) spoke += 1;
        }
      }
  }
  assert.ok(spoke / asked < 0.02, `${spoke} of ${asked}`);
});

test('how often, in words', () => {
  for (const [n, per, words] of [
    [1, 'day', 'once a day'],
    [2, 'day', '2 times a day'],
    [8, 'day', '8 times a day'],
    [21, 'day', '21 times a day'],
    [22, 'day', 'every hour'],
    [24, 'day', 'every hour'],
    [26, 'day', 'every hour'],
    [36, 'day', 'every 40 minutes'],
    [47, 'day', 'every 30 minutes'],
    [48, 'day', 'every 30 minutes'],
    [96, 'day', 'every 15 minutes'],
    [144, 'day', 'every 10 minutes'],
    [288, 'day', 'every 5 minutes'],
    [1, 'week', 'once a week'],
    [5, 'week', '5 times a week'],
  ])
    assert.equal(rhythmWords(n, per), words);
  assert.equal(rhythmOf(days(28, (i) => (i % 7 === 0 ? 1 : 0))).words, 'once a week');
  assert.equal(rhythmOf(days(28, (i) => 1 + ((i * 7) % 11))).words, null, 'no rhythm at all');
});

/**
 * A company for lastingChanges: each thing a map of computer → dollars a day (or { cost, runs }); a routine or skill is in one project (home).
 * known: computer → the day since when it is known. both: [routine, skill], a skill that runs inside a routine.
 */
function company(n, { routine = {}, skill = {}, project = {}, home = {}, known = {}, both = [] }) {
  const in_ = (name) => home[name] ?? 'app';
  const table = (kind, o) =>
    new Map(
      Object.entries(o).map(([name, computers]) => [
        name,
        Object.entries(computers)
          .filter(([c]) => known[c] !== Infinity)
          .map(([c, v]) => {
            const { cost, runs } = Array.isArray(v) ? { cost: v } : v;
            const auto = Object.entries(routine)
              .filter(([r, of]) => in_(r) === name && of[c])
              .map(([, of]) => of[c].cost);
            return {
              from: known[c] ?? 0,
              cost: [...cost],
              ...(kind === 'project'
                ? { auto: cost.map((_, i) => auto.reduce((x, l) => x + l[i], 0)) }
                : { runs: runs ? [...runs] : cost.map((x) => (x ? 1 : 0)) }),
            };
          }),
      ]),
    );
  const things = {
    routine: table('routine', routine),
    skill: table('skill', skill),
    project: table('project', project),
  };
  const week = (p) => {
    const lists = Object.entries(project).flatMap(([name, of]) => (p == null || p === name ? Object.values(of) : []));
    return (7 * lists.flat().reduce((x, y) => x + y, 0)) / n;
  };
  /** The first and the last day of anybody, also of a computer that is not known. */
  const used = (kind, name) => {
    const lists = Object.values({ skill, project }[kind][name]).map((v) => (Array.isArray(v) ? v : v.cost));
    const on = days(n, (i) => i).filter((i) => lists.some((l) => l[i] > 0));
    return [on[0], on.at(-1)];
  };
  return lastingChanges({
    ...{ things, days: n, dayOf: (i) => i, placeOf: (kind, name) => in_(name), weekOf: week },
    ...{ used, monday: (i) => i - (i % 7) },
    inside: (name) =>
      both
        .filter(([r]) => r === name)
        .flatMap(([, s]) =>
          Object.entries(routine[name]).flatMap(([c, of]) =>
            of.cost.map((cost, i) => ({ name: s, from: known[c] ?? 0, i, cost, runs: of.runs[i] })),
          ),
        ),
  });
}
const plus = (...lists) => lists[0].map((_, i) => lists.reduce((a, l) => a + l[i], 0));

test('the same money is told once: the routine, not its skill and not its project', () => {
  const rnd = dice(2);
  const n = 70;
  const night = { runs: days(n, (i) => (i < 42 ? 8 : 24)), cost: days(n, (i) => (i < 42 ? 8 : 24) * 2) };
  const [app, web] = [work(n, 60, rnd, 0.1), work(n, 80, rnd, 0.1)];
  const base = {
    routine: { night: { u1: night } },
    skill: { review: { u1: { cost: night.cost, runs: night.runs } } },
    project: { app: { u1: plus(app, night.cost) }, web: { u2: web } },
    both: [['night', 'review']],
  };
  const told = company(n, base);
  assert.deepEqual(
    told.map((s) => [s.kind, s.name, s.project, s.day, s.runs, s.rhythm]),
    [
      [
        'routine',
        'night',
        'app',
        42,
        { now: 24, before: 8, per: 'day' },
        { now: 'every hour', before: '8 times a day' },
      ],
    ],
  );
  assert.ok(Math.abs(told[0].now - 336) < 0.01 && Math.abs(told[0].before - 112) < 0.01, 'dollars a week');
  // The rest of the project doubled as well, on another day: the project has no date of its own beside one inside it. Another project has.
  const two = company(n, {
    ...base,
    project: {
      app: {
        u1: plus(
          app.map((v, i) => (i < 28 ? v : v * 2)),
          night.cost,
        ),
      },
      web: { u2: web.map((v, i) => (i < 35 ? v : v * 0.4)) },
    },
  });
  assert.deepEqual(two.map((s) => [s.kind, s.name, s.day]).sort(), [
    ['project', 'web', 35],
    ['routine', 'night', 42],
  ]);
  // All work in it ended, and a small routine with it: that is the end of the project, and it is told beside the routine's.
  const until = (list) => list.map((v, i) => (i < 49 ? v : 0));
  const check = { runs: until(days(n, () => 1)), cost: until(days(n, () => 2)) };
  const over = company(n, {
    routine: { check: { u1: check } },
    project: { app: { u1: until(plus(app, check.cost)) }, web: { u2: web } },
  });
  assert.deepEqual(over.map((s) => [s.kind, s.name, s.now]).sort(), [
    ['project', 'app', 0],
    ['routine', 'check', 0],
  ]);
});

test('a routine that changed twice tells its last change, and the one before it for the weeks between', () => {
  const n = 70;
  const runs = days(n, (i) => (i < 35 ? 8 : i < 56 ? 24 : 1));
  const night = { runs, cost: runs.map((x) => x * 2) };
  const [s] = company(n, { routine: { night: { u1: night } }, project: { app: { u1: night.cost } } });
  assert.deepEqual([s.day, s.rhythm.now, s.rhythm.before], [56, 'once a day', 'every hour']);
  assert.deepEqual([s.earlier.day, s.earlier.rhythm.now, s.earlier.rhythm.before], [35, 'every hour', '8 times a day']);
  assert.deepEqual([s.earlier.now, s.earlier.before], [336, 112], 'dollars a week between the two');
});

test('a computer that is new is no change, and nor are the days that came with it', () => {
  const rnd = dice(9);
  const n = 84;
  const mine = work(n, 60, rnd, 0.1);
  const hers = work(n, 60, rnd, 0.1).map((v, i) => (i < 42 ? 0 : v));
  const project = { app: { u1: mine, u2: hers }, web: { u1: work(n, 60, rnd, 0.1) } };
  const routine = { daily: { u2: { cost: days(n, (i) => (i < 42 ? 0 : 5)), runs: days(n, (i) => (i < 42 ? 0 : 1)) } } };
  assert.deepEqual(company(n, { project, routine, home: { daily: 'app' }, known: { u1: 0, u2: 42 } }), []);
  assert.ok(
    company(n, { project, routine, home: { daily: 'app' }, known: { u1: 0, u2: 0 } }).length,
    'known all along, it is one',
  );
  assert.deepEqual(company(n, { project, known: { u1: 0, u2: Infinity } }), [], 'and nor is one that was taken away');
  // What one computer began and another, not known yet, had used before is not new; without that one it is.
  const begun = (from, usd) => days(n, (i) => (i < from ? 0 : usd * (1 + (i % 3) / 20)));
  const api = (u2) => ({ web: project.web, api: { u1: begun(45, 90), u2: days(n, (i) => (i === u2 ? 3 : 0)) } });
  const known = { u1: 0, u2: 60 };
  assert.deepEqual(company(n, { project: api(30), known }), []);
  assert.deepEqual(
    company(n, { project: api(70), known }).map((s) => [s.name, s.day, s.before]),
    [['api', 45, 0]],
  );
});

test('a change is worth five dollars a week, and a twenty-fifth of a week of the project it is in', () => {
  const rnd = dice(4);
  const n = 70;
  const step = (usd) => work(n, usd, rnd, 0.1).map((v, i) => (i < 42 ? v : v * 3));
  assert.deepEqual(
    company(n, { project: { app: { u1: step(0.4) }, web: { u1: work(n, 0.6, rnd, 0.1) } } }),
    [],
    '$20 a month',
  );
  const app = work(n, 7000, rnd, 0.1);
  const with_ = (usd) => company(n, { project: { app: { u1: app } }, skill: { ship: { u1: step(usd) } } });
  assert.deepEqual(with_(40), [], '$450 a week of $40,000');
  assert.deepEqual(
    with_(400).map((s) => [s.name, s.project, s.day, s.runs, s.rhythm]),
    [['ship', 'app', 42, null, null]],
  );
  // One night of a hundred runs is dear, and it is no rhythm.
  const wild = {
    runs: days(n, (i) => (i === n - 1 ? 140 : i % 7 === 1 ? 1 : 0)),
    cost: days(n, (i) => (i === n - 1 ? 411 : i % 7 === 1 ? 3 : 0)),
  };
  assert.deepEqual(
    company(n, { routine: { bump: { u1: wild } }, project: { app: { u1: work(n, 60, rnd, 0.1) } } }),
    [],
  );
});
