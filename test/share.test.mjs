// The picture people post: it says no name until it was asked to, and a person's never; its numbers and its sentence are true to the dollar and
// the run; nothing on it stands on anything else; and nothing of it leaves the computer. Every name here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT, tempDir } from './helpers.mjs';
import { createDemo } from '../demo/server.mjs';
import { indexWorld } from '../web/world.mjs';
import { graphOf } from '../web/graph-data.mjs';
import { pointOn } from '../web/graph-math.mjs';
import { createStore } from '../web/store.mjs';
import { dayPlus, lastWeek, thisWeek } from '../web/period.mjs';
import {
  SHAPES,
  SHOW,
  MARK,
  placeOf,
  factsOf,
  moreThanDrawn,
  tooLittle,
  tells,
  dearestOf,
  lineOf,
  wordsOf,
  cellOf,
  fileOf,
} from '../web/share.mjs';
import { layCell } from '../web/share-layout.mjs';
import { drawPicture } from '../web/share-draw.mjs';
import { wholeHistory } from '../web/share-window.mjs';
import { READ } from '../web/local-home.mjs';
import { flat } from './source.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
const pair = (now, before = 0) => ({ now, before });
const sum = (rows, i) => Object.values(rows).reduce((a, r) => a + (r[i] ?? 0), 0);
/** in: { project: [now, before, failed, before, answers, before, minutes or runs, before, sessions, before] }, as the server sends it (server/world.mjs). */
const thing = (kind, name, rows, o = {}) => ({
  kind,
  name,
  unit: kind === 'server' ? 'calls' : 'usd',
  now: sum(rows, 0),
  before: sum(rows, 1),
  in: rows,
  ...o,
  more: {
    ...(['project', 'person'].includes(kind)
      ? { minutes: pair(sum(rows, 6), sum(rows, 7)), sessions: pair(sum(rows, 8), sum(rows, 9)) }
      : kind === 'routine'
        ? { runs: pair(sum(rows, 6), sum(rows, 7)) }
        : {}),
    ...o.more,
  },
});

/** A company in which every name is a secret; two things bear the name of a person. */
const SECRET = [
  'Quuxpay',
  'Zorah',
  'Blenkin',
  'Tib',
  'vaultline',
  'marble-api',
  'zorah-scratch',
  'paint-fence',
  'tib-notes',
  'nightly-review',
];
const ZORAH = thing(
  'person',
  'Zorah Blenkin',
  { 0: [700, 300, 0, 0, 0, 0, 4000, 0, 300, 0], 2: [40, 0, 0, 0, 0, 0, 90, 0, 100, 0] },
  { uid: 'u1' },
);
const TIB = thing(
  'person',
  'Tib',
  { 0: [200, 100, 0, 0, 0, 0, 2000, 0, 80, 0], 1: [300, 350, 0, 0, 0, 0, 1200, 0, 111, 0] },
  { uid: 'u2' },
);
function company({
  days = 30,
  runs = 720,
  routine = 'nightly-review',
  people = [ZORAH, TIB],
  minutes = 6000,
  more = [],
} = {}) {
  const things = [
    thing('project', 'vaultline', { 0: [900, 400, 5, 2, 0, 0, minutes, 3000, 380, 200] }),
    thing('project', 'marble-api', { 1: [300, 350, 0, 0, 0, 0, 1200, 900, 111, 90] }),
    thing('project', 'zorah-scratch', { 2: [40, 0, 0, 0, 0, 0, 90, 0, 100, 0] }),
    ...people,
    thing('skill', 'paint-fence', { 0: [120, 40, 0, 0, 0, 0, 14, 5], 1: [60, 0, 0, 0, 0, 0, 3, 0] }),
    thing('skill', 'tib-notes', { 0: [90, 0] }),
    thing('skill', 'tidy', { 2: [0, 0, 0, 0, 0, 0, 9, 0] }),
    thing('skill', 'gone', { 0: [0, 12, 0, 0, 0, 0, 0, 8] }),
    ...(routine ? [thing('routine', routine, { 0: [610, 200, 0, 0, 0, 0, runs, 100] })] : []),
    ...more,
  ];
  const world = indexWorld({
    name: 'Quuxpay',
    days,
    from: '2026-11-25',
    to: '2026-12-24',
    projects: ['vaultline', 'marble-api', 'zorah-scratch'],
    placed: {},
    answered: {},
    things,
    totals: {
      cost: pair(1240, 750),
      errors: pair(5, 2),
      answers: pair(0),
      minutes: pair(minutes + 1290, 3900),
      sessions: pair(591, 380),
      people: pair(2, 2),
    },
  });
  const m = {
    world,
    campaigns: [],
    people: people.map((t) => ({ id: t.uid, name: t.name })),
    teams: [],
    boards: [],
    days,
  };
  return { ...m, graph: graphOf(m) };
}
const EVERY = [true, false].flatMap((names) => [true, false].map((amounts) => ({ names, amounts })));
const NAMES = { ...SHOW, names: true };
/** What a picture says at its dots, and all that it says: its words, and that. */
const atDots = (graph) => graph.nodes.flatMap((n) => [n.label, n.says]).filter(Boolean);
function said(d, show = SHOW) {
  const [words, graph] = [wordsOf(d, show), cellOf(d, show)];
  return {
    words,
    graph,
    all: [words.title, words.when, words.alt, ...words.numbers.flat(), ...words.line, ...atDots(graph)].filter(Boolean),
  };
}
const has = (list, word) => list.some((t) => t.toLowerCase().includes(word.toLowerCase()));

// ---------- names and amounts ----------

test('it opens with the amounts, and with no name', () => {
  assert.deepEqual(SHOW, { names: false, amounts: true });
});

test('no name is on it while names are off, nor in the name of its file: neither of the company, nor of a person, nor of their work', () => {
  for (const project of [null, 'vaultline', 'zorah-scratch'])
    for (const amounts of [true, false]) {
      const d = factsOf(company(), { project, me: 'u1' });
      const { words, graph } = said(d, { names: false, amounts });
      const whole = JSON.stringify([words, graph.nodes, Object.keys(SHAPES).map((s) => fileOf(d, s))]).toLowerCase(); // the ids of the dots too
      for (const w of SECRET) assert.ok(!whole.includes(w.toLowerCase()), `${w} is on it: ${whole}`);
    }
  assert.equal(fileOf(factsOf(company()), 'wide'), 'our-agents-2026-12-24-wide.png');
  assert.equal(
    fileOf(factsOf(company(), { project: 'vaultline' }), 'tall'),
    'our-agents-2026-12-24-tall.png',
    'nor while names are on: a file is seen where its picture is not',
  );
});

test('with names on, what bears the name of a person stays plain; who works alone may say their own', () => {
  const { all } = said(factsOf(company(), { me: 'u1' }), NAMES);
  for (const w of ['vaultline', 'marble-api', 'nightly-review']) assert.ok(has(all, w), `${w} was asked for`);
  for (const w of ['Quuxpay', 'Zorah', 'Blenkin', 'Tib']) assert.ok(!has(all, w), `${w} is on it: ${all.join(' | ')}`);
  const hers = said(factsOf(company(), { project: 'zorah-scratch', me: 'u1' }), NAMES);
  assert.deepEqual([hers.words.title, hers.graph.byId.get('usage').label], ['One project in 30 days', 'One project']);
  const alone = company({
    people: [thing('person', 'Zorah Blenkin', { 0: [900, 400], 1: [300, 350], 2: [40, 0] }, { uid: 'u1' })],
  });
  assert.ok(has(said(factsOf(alone, { me: 'u1' }), NAMES).all, 'zorah-scratch'));
});

test('which names give a person away: a word of theirs, or a long one inside another', () => {
  for (const [name, who] of [
    ['zorah-scratch', 'Zorah Blenkin'],
    ['BlenkinDB', 'Zorah Blenkin'],
    ['my-zorahs-app', 'Zorah'],
    ['jose-tools', 'José Díaz'],
    ['tib_notes', 'Tib'],
    ['tib2', 'Tib'],
    ['王伟-app', '王伟'],
  ])
    assert.ok(tells(name, who), name);
  for (const [name, who] of [
    ['vaultline', 'Zorah Blenkin'],
    ['distribution', 'Tib'],
    ['design-system', 'Des Ign'],
    ['a-b', 'A Long Name'],
    ['linear', 'Lina'],
  ])
    assert.ok(!tells(name, who), name);
});

test('with the amounts off there is none: it says hours and runs instead', () => {
  for (const project of [null, 'vaultline'])
    for (const names of [true, false]) {
      const { all, graph } = said(factsOf(company(), { project }), { names, amounts: false });
      assert.ok(!all.some((t) => /[$€£]|API prices/.test(t)), all.join(' | '));
      assert.equal(graph.nodes.find((n) => n.alert).says, '720 runs');
    }
  assert.deepEqual(wordsOf(factsOf(company()), { names: false, amounts: false }).numbers.at(-1), [
    '122',
    'active hours',
  ]);
  assert.equal(
    wordsOf(factsOf(company({ routine: null, minutes: 60 * 1700 })), { names: false, amounts: false }).numbers.length,
    2,
    'the hours are said once: here the sentence has them',
  );
});

test('nobody is a dot on it, and no number of one of them is', () => {
  const { all, graph } = said(factsOf(company(), { me: 'u1' }), NAMES);
  assert.ok(graph.nodes.every((n) => ['all', 'region', 'project', 'skill', 'routine'].includes(n.kind)));
  for (const v of ['$740', '$500', '400', '191', 'u1', 'u2']) assert.ok(!has(all, v), v);
});

// ---------- the words ----------

test('the words: what it is, of when, three numbers, and that the amount is an estimate', () => {
  const w = wordsOf(factsOf(company()), SHOW);
  assert.deepEqual(
    [w.title, w.when, w.numbers],
    [
      'Our agents in 30 days',
      'Claude Code, 25 Nov – 24 Dec',
      [
        ['2', 'people'],
        ['591', 'sessions'],
        ['$1,240', 'at API prices, estimated', ''],
      ],
    ],
  );
  assert.deepEqual(w.line, ['A nightly routine ran 720 times.', 'There were 30 nights.']);
  assert.equal(
    w.alt,
    'Our agents in 30 days. Claude Code, 25 Nov – 24 Dec. 2 people, 591 sessions, $1,240 at API prices, estimated. A nightly routine ran 720 times. There were 30 nights.',
  );
  assert.deepEqual(
    [90, 14].map((days) => wordsOf(factsOf(company({ days })), SHOW).title),
    ['Our agents in 90 days', 'Our agents in 14 days'],
  );
  const week = wordsOf(factsOf(company({ days: '2026-11-23' })), SHOW);
  assert.deepEqual(
    [week.title, week.when, week.line[1]],
    ['Our agents in one week', 'Claude Code, 23 – 29 Nov', 'There were 7 nights.'],
  );
});

test('the time in the title: this week and last week are weeks of the calendar, and thirty days are no month', () => {
  const at = (days) => wordsOf({ ...factsOf(company()), period: days, days: 7 }, SHOW).title;
  assert.equal(at(thisWeek()), 'Our agents this week');
  assert.equal(at(lastWeek()), 'Our agents last week');
  assert.equal(at(dayPlus(thisWeek(), -14)), 'Our agents in one week');
  assert.equal(at(7), 'Our agents in 7 days');
});

test('a routine that was cut: how often it ran and how often since, not its runs of the time before', () => {
  const shift = (o) => ({
    kind: 'routine',
    name: 'nightly-review',
    project: 'vaultline',
    day: '2026-12-11',
    now: 12,
    before: 294,
    rhythm: { now: 'once a day', before: 'every hour' },
    ...o,
  });
  const line = (shifts, o, show = SHOW) => wordsOf(factsOf({ ...company(), weeks: { shifts } }, o), show).line;
  assert.deepEqual(line([shift()]), ['A nightly routine ran every hour.', 'Since 11 Dec it runs once a day.']);
  assert.deepEqual(line([shift()], {}, NAMES)[0], 'nightly-review ran every hour.');
  assert.deepEqual(line([shift()], { project: 'vaultline' })[1], 'Since 11 Dec it runs once a day.');
  assert.deepEqual(line([shift({ now: 0, rhythm: { now: null, before: 'every hour' } })]), [
    'A nightly routine ran every hour.',
    'It stopped on 11 Dec.',
  ]);
  assert.deepEqual(line([shift({ rhythm: { now: null, before: null } })]), [], 'no rhythm, nothing to say');
  const still = ['A nightly routine ran 720 times.', 'There were 30 nights.'];
  assert.deepEqual(line([shift({ day: '2026-11-20' })]), still, 'before the period: these are its runs since');
  assert.deepEqual(line([shift({ now: 300, before: 94 })]), still, 'it rose');
  assert.deepEqual(line([shift({ name: 'another' })]), still);
  // Nothing on it is a change: no plus, no arrow, no percent.
  for (const show of EVERY) {
    const { words, graph } = said(factsOf({ ...company(), weeks: { shifts: [shift()] } }), show);
    assert.doesNotMatch(JSON.stringify([words, graph.nodes.map((n) => [n.label, n.says])]), /[+%↑↓]/);
  }
});

test('of one project it says what is true of that one, with the project in the middle', () => {
  const d = factsOf(company(), { project: 'vaultline' });
  const { words, graph } = said(d, NAMES);
  assert.deepEqual(
    [words.title, words.numbers],
    [
      'vaultline in 30 days',
      [
        ['2', 'people'],
        ['380', 'sessions'],
        ['$900', 'at API prices, estimated', ''],
      ],
    ],
  );
  assert.equal(graph.byId.get('usage').label, 'vaultline');
  assert.deepEqual(
    graph.byId.get('usage').kids.map((id) => [graph.byId.get(id).label, graph.byId.get(id).says]),
    [
      ['nightly-review', '$610'],
      ['paint-fence', '$120'],
      ['$90.00', ''],
    ],
    'the last one bears a name',
  );
  assert.equal(wordsOf(d, SHOW).title, 'One project in 30 days');
  assert.deepEqual(wordsOf(factsOf(company(), { project: 'marble-api' }), NAMES).numbers[0], ['1', 'person']);
  assert.equal(
    tooLittle(factsOf(company(), { project: 'not-used-in-this-period' })),
    'Nothing was used in the last 30 days.',
    'never the figures of the whole',
  );
});

test('the only project there is, is everything: who is in it gets their agents, not "One project"', () => {
  /** One person with two projects, and what the second one cost in this period. */
  const two = (now) => {
    const things = [
      thing('project', 'vaultline', { 0: [900, 400] }),
      thing('project', 'marble-api', { 1: [now, 350] }),
      thing('person', 'Zorah', { 0: [900, 400], 1: [now, 350] }, { uid: 'u1' }),
    ];
    const m = {
      world: indexWorld({
        days: 30,
        from: '2026-11-25',
        to: '2026-12-24',
        projects: ['vaultline', 'marble-api'],
        placed: {},
        answered: {},
        things,
        totals: { cost: pair(900 + now, 750), sessions: pair(40, 20) },
      }),
      days: 30,
    };
    return { ...m, graph: graphOf(m) };
  };
  const says = (map, project) => {
    const { words, graph } = said(factsOf(map, { project: placeOf(map, project), me: 'u1' }));
    return [
      words.title,
      graph.byId.get('usage').label,
      ...graph.nodes.filter((n) => n.kind === 'project').map((n) => n.label),
    ];
  };
  assert.deepEqual(says(two(0), 'vaultline'), ['My agents in 30 days', 'Me', '$900']);
  assert.deepEqual(says(two(0), 'vaultline'), says(two(0), null), 'the same as from outside');
  assert.deepEqual(says(two(300), 'vaultline'), ['One project in 30 days', 'One project'], 'there is another one');
  assert.equal(placeOf(two(0), 'marble-api'), 'marble-api', 'nothing was used in it: never the figures of the other');
});

test('it counts the sessions, as the app does, whatever the runs in them are', () => {
  assert.deepEqual(wordsOf(factsOf(company()), SHOW).numbers[1], ['591', 'sessions']);
});

test('a model without a known price is said, not left out in silence', () => {
  const map = company();
  map.world.totals.unpriced = ['new-model'];
  assert.deepEqual(wordsOf(factsOf(map), SHOW).numbers[2], ['$1,240', 'at API prices, estimated', 'without 1 model']);
});

test('it says "my" of one\'s own agents only: a colleague who is the only one at work is still the team', () => {
  const map = company({
    people: [thing('person', 'Zorah Blenkin', { 0: [900, 400], 1: [300, 350], 2: [40, 0] }, { uid: 'u1' })],
  });
  const [mine, hers] = ['u1', 'u9'].map((me) => said(factsOf(map, { me })));
  assert.deepEqual(
    [mine.words.title, mine.words.numbers[0], mine.graph.byId.get('usage').label],
    ['My agents in 30 days', ['3', 'projects'], 'Me'],
  );
  assert.deepEqual(
    [hers.words.title, hers.words.numbers[0], hers.graph.byId.get('usage').label],
    ['Our agents in 30 days', ['1', 'person'], 'Our team'],
  );
  assert.match(fileOf(factsOf(map, { me: 'u1' }), 'wide'), /^my-agents-/);
});

test('a picture from the live demo says that its company is made up, whatever is on', () => {
  assert.match(
    flat(fs.readFileSync(path.join(ROOT, 'server', 'access.mjs'), 'utf8')),
    /readOnly \? \{ \.\.\.user, id: 'guest'/,
    'who everybody is there',
  );
  const d = factsOf(company(), { me: 'guest' });
  for (const show of EVERY) {
    const { words, graph } = said(d, show);
    assert.deepEqual(
      [words.title, words.when, graph.byId.get('usage').label],
      ['A made-up team in 30 days', 'Made-up data, 25 Nov – 24 Dec', 'Made-up team'],
    );
  }
  assert.match(wordsOf(factsOf(company(), { me: 'guest', project: 'vaultline' }), SHOW).when, /^Made-up data/);
  assert.match(fileOf(d, 'wide'), /^made-up-agents-/);
});

test('of an almost empty period there is no picture, and it says why', () => {
  assert.equal(tooLittle(factsOf(company())), null);
  const of = (o) => tooLittle({ ...factsOf(company()), ...o });
  assert.equal(of({ runs: 0, cost: 0 }), 'Nothing was used in the last 30 days.');
  assert.equal(of({ runs: 3, cost: 0.42 }), '3 sessions and $0.42 in the last 30 days.');
  assert.equal(of({ runs: 1, cost: 12 }), '1 session and $12.00 in the last 30 days.');
  assert.equal(of({ runs: 40, cost: 0, unpriced: 2 }), 'The models that were used have no known price.');
  assert.equal(of({ runs: 5, cost: 1 }), null);
});

// ---------- the ring and the one sentence ----------

const line = (o, show = SHOW, at = {}) => lineOf(factsOf(company(o), at), show).join(' ');

test('a routine that ran far more often than its own name says; a slip is not told', () => {
  assert.equal(line({}), 'A nightly routine ran 720 times. There were 30 nights.');
  assert.equal(line({}, NAMES), 'nightly-review ran 720 times. There were 30 nights.');
  assert.equal(line({}, NAMES, { project: 'vaultline' }), 'nightly-review ran 720 times. There were 30 nights.');
  assert.equal(
    line({ days: 7, runs: 90, routine: 'weekly-report' }),
    'A weekly routine ran 90 times. There was 1 week.',
  );
  assert.equal(
    line({ days: 7, runs: 900, routine: 'hourly sync' }),
    'An hourly routine ran 900 times. There were 168 hours.',
  );
  assert.equal(
    line({ routine: 'a-daily-look-at-all-of-the-open-pull-requests' }, NAMES),
    'A daily routine ran 720 times. There were 30 days.',
    'a long name has no room in it',
  );
  // Two people work in the project, and each may have one of the same name: only above one and a half times that many is it told.
  assert.equal(line({ runs: 89 }), '');
  assert.equal(line({ runs: 90 }), 'A nightly routine ran 90 times. There were 30 nights.');
  for (const routine of ['fortnightly-report', 'weekday-check', 'nightingale', 'sync'])
    assert.equal(line({ routine }).includes('There w'), false, routine);
});

test('one of the same name in another project counts too: the sentence is of all that the picture shows', () => {
  const d = factsOf(company());
  const twice = {
    ...d,
    projects: d.projects.map((p) =>
      p.name === 'marble-api'
        ? { ...p, things: [...p.things, { kind: 'routine', name: 'nightly-review', now: 5, times: 41 }] }
        : p,
    ),
  };
  assert.deepEqual(lineOf(twice, NAMES), ['nightly-review ran 761 times.', 'There were 30 nights.']);
  assert.equal(
    cellOf(twice, { names: true, amounts: false }).nodes.find((n) => n.alert).says,
    '',
    'no "720 runs" beside a sentence that says 761',
  );
  const few = (times) => ({
    ...twice,
    projects: twice.projects.map((p) => ({
      ...p,
      things: p.things.map((t) => (t.name === 'nightly-review' ? { ...t, times } : t)),
    })),
  });
  assert.deepEqual(
    [lineOf(few(67), NAMES), lineOf(few(68), NAMES).length],
    [[], 2],
    'three people have a project with it: 135 and more',
  );
});

test('a routine whose name says nothing of how often: only when it ran every hour, and "about" where it does not divide', () => {
  assert.equal(line({ routine: 'sync' }), 'One routine ran 720 times. That is 24 a day.');
  assert.equal(line({ routine: 'sync', runs: 1000 }, NAMES), 'sync ran 1,000 times. That is about 33 a day.');
  assert.equal(line({ routine: 'sync', runs: 719 }), '');
});

test('more active hours than everybody together has in the period, or no sentence at all', () => {
  assert.equal(
    line({ routine: null, minutes: 60 * 1700 }),
    'Our agents were active for 1,722 hours. 30 days have only 720.',
  );
  assert.equal(
    line({ routine: null, minutes: 60 * 1700 }, SHOW, { me: 'guest' }),
    'Its agents were active for 1,722 hours. 30 days have only 720.',
  );
  assert.equal(line({ routine: null, minutes: 60 * 900 }), '', 'two people can work 922 hours in a month');
  assert.equal(line({ routine: null }), '');
});

test('the ring: the most expensive skill or routine, if it is anything next to the whole', () => {
  const ring = (map, show = SHOW) =>
    cellOf(factsOf(map), show)
      .nodes.filter((n) => n.alert)
      .map((n) => [n.label, n.says]);
  assert.deepEqual(ring(company()), [['nightly routine', '$610']]);
  assert.deepEqual(ring(company(), NAMES), [['nightly-review', '$610']]);
  assert.deepEqual(ring(company({ routine: 'sync' })), [['one routine', '$610']]);
  assert.deepEqual(ring(company({ routine: null })), [['one skill', '$120']]);
  assert.deepEqual(ring(company({ routine: null }), { names: false, amounts: false }), [['one skill', '14 uses']]);
  const large = company();
  large.world.totals.cost = pair(100000);
  assert.equal(dearestOf(factsOf(large)), null);
});

test('what grows out of a project: what cost something there, and what was only used; not what is gone', () => {
  const d = factsOf(company());
  assert.deepEqual(
    d.projects.map((p) => p.things.map((t) => t.name)),
    [['paint-fence', 'tib-notes', 'nightly-review'], ['paint-fence'], ['tidy']],
  );
  const { graph } = said(d);
  assert.deepEqual(
    graph.nodes.filter((n) => n.kind === 'project').map((n) => n.kids.map((id) => Math.round(graph.byId.get(id).now))),
    [[610, 120, 90], [60], [0]],
  );
  assert.ok(
    graph.nodes.every((n) => n.now > 0),
    'the painter leaves what is nothing without a colour',
  );
  const plain = company({ routine: null });
  for (const k of ['skill', 'routine']) plain.world.byKind[k] = [];
  plain.world.byKind.model = [thing('model', 'claude-opus-5', { 0: [700, 0], 1: [200, 0] })];
  assert.deepEqual(
    factsOf(plain).projects.map((p) => p.things.map((t) => t.label)),
    [['opus-5'], ['opus-5'], []],
    'who uses no skill at all still has models',
  );
});

// ---------- the places ----------

/** n projects of so many people with a few things in each, the largest first, as factsOf() answers. The names are as long as names get, and there is a sentence to say. */
const made = (n, o = {}) => ({
  days: 30,
  to: '2026-12-24',
  project: null,
  made: false,
  own: false,
  people: 4,
  runs: 900,
  word: 'session',
  cost: 5000,
  unpriced: 0,
  hours: 800 * (o.people ?? 4),
  hidden: [],
  ...o,
  projects: Array.from({ length: n }, (_, i) => ({
    name: `a-project-with-a-long-name-${i}`,
    now: 900 / (i + 1) ** (0.6 + (n % 3) * 0.4),
    people: 2,
    things: Array.from({ length: (i * 5 + n) % 10 }, (_, j) => ({
      kind: j % 3 ? 'skill' : 'routine',
      name: `something-${j}`,
      now: 500 / (i + 1) / (j + 1.2),
      times: 10,
    })),
  })),
});
/** Who posts a picture: alone with three projects, four people with six, sixty people with forty. */
const TEAMS = [made(3, { people: 1, own: true }), made(6), made(40, { people: 60 })];
/** The rooms the cell has in the three shapes, with a sentence and without (FORM of web/share-draw.mjs). */
const ROOMS = [
  { w: 368, h: 272, large: 27 },
  { w: 424, h: 300, large: 27 },
  { w: 424, h: 254, large: 27 },
  { w: 424, h: 400, large: 33 },
  { w: 424, h: 342, large: 33 },
];

test('of very many projects the largest stand there, it says so, and the numbers count all of them', () => {
  const d = made(70, { own: true, people: 1 });
  const { graph, words } = said(d, NAMES);
  const dots = graph.nodes.filter((n) => n.kind === 'project');
  assert.deepEqual([dots.length, dots.filter((n) => n.label).length, words.numbers[0][0]], [24, 5, '70']);
  assert.ok(dots.every((n) => n.kids.length <= 4));
  assert.equal(moreThanDrawn(d), 'It shows the 24 largest of 70 projects. The numbers count all.');
  assert.equal(moreThanDrawn(made(24)), '');
});

test('one person, four and sixty, and from one project to forty: nothing stands on anything else, all of it is inside, and it is the same each time', () => {
  for (const d of [
    ...TEAMS,
    ...[1, 2, 11, 24].map((n) => made(n)),
    { ...made(1), project: 'a' },
    { ...made(4), project: 'a' },
    { ...made(1), project: 'a', projects: [{ ...made(1).projects[0], things: [] }] },
  ])
    for (const room of ROOMS) {
      const { all, box, q } = layCell(cellOf(d, SHOW), room);
      const dots = all.filter((b) => b.depth > 0);
      const say = `${d.people} people, ${d.projects.length} projects in ${room.w} by ${room.h}`;
      assert.ok(q > room.large * 0.3, `${say}: the largest dot is only ${q}`);
      for (const [i, a] of dots.entries())
        for (const b of dots.slice(i + 1))
          assert.ok(Math.hypot(a.hx - b.hx, a.hy - b.hy) >= a.size + b.size, `${say}: ${a.id} stands on ${b.id}`);
      // Under a dot that has words there is room for its two lines; the middle has one.
      for (const a of dots.filter((b) => b.node.roomy))
        for (const b of dots) {
          const [up, down] = [a.hy + a.size + 5, a.hy + a.size + (a.kind === 'region' ? 18 : 36)];
          assert.ok(
            a === b ||
              Math.hypot(Math.max(0, Math.abs(b.hx - a.hx) - 32), Math.max(0, up - b.hy, b.hy - down)) >= b.size,
            `${say}: ${b.id} stands on the name of ${a.id}`,
          );
        }
      assert.ok(
        box[0] >= -room.w / 2 - 1 && box[2] <= room.w / 2 + 1 && box[1] >= -room.h / 2 - 1 && box[3] <= room.h / 2 + 1,
        `${say}: ${box}`,
      );
      if (room === ROOMS[0])
        assert.deepEqual(
          layCell(cellOf({ ...d }, SHOW), room).all.map((b) => [b.hx, b.hy, b.size]),
          all.map((b) => [b.hx, b.hy, b.size]),
          'the same figures, the same picture',
        );
    }
});

test('one sees every arm from the team to its project: through no dot, and behind no name but its own; of very many almost all of it', () => {
  for (const d of [...TEAMS, ...[2, 4, 5, 7, 8, 24].map((n) => made(n))])
    for (const room of ROOMS) {
      const { all, byId } = layCell(cellOf(d, SHOW), room);
      const arms = byId.get('usage').kids;
      const dots = all.filter((b) => b.depth > 1);
      /** Whether something else is in the way at a point of an arm: a dot, or the two lines of a name. */
      const hides = (arm, [x, y]) =>
        dots.some(
          (b) =>
            b !== arm &&
            (Math.hypot(x - b.hx, y - b.hy) < b.size ||
              (b.node.roomy &&
                b.parent !== arm &&
                Math.abs(x - b.hx) < 32 &&
                y > b.hy + b.size + 5 &&
                y < b.hy + b.size + 36)),
        );
      const hidden = sum(
        arms.map((arm) => [
          (arm.reach *
            Array.from({ length: 60 }, (_, i) => hides(arm, pointOn(arm.line, (i + 0.5) / 60))).filter(Boolean)
              .length) /
            60,
        ]),
        0,
      );
      const part =
        hidden /
        sum(
          arms.map((arm) => [arm.reach]),
          0,
        );
      assert.ok(
        d.projects.length < 8 ? hidden === 0 : part < 0.05,
        `${d.projects.length} projects in ${room.w} by ${room.h}: ${(part * 100).toFixed(1)} % of the arms is hidden`,
      );
    }
});

test('a switch moves nothing: names and amounts leave every dot and every arm where it was', () => {
  const at = (show) =>
    layCell(cellOf(factsOf(company()), show), ROOMS[2]).all.map((b) => [b.id, b.hx, b.hy, b.size, ...b.line]);
  for (const show of EVERY) assert.deepEqual(at(show), at(SHOW), JSON.stringify(show));
});

// ---------- the drawing ----------

/** How wide a letter of the canvas below is, in parts of its height. */
let letter = () => 0.5;
/** A canvas that only writes down what is written on it: [the words, x, y, how wide, where they are held, how high]. */
function pretend() {
  const texts = [];
  const pen = new Proxy(
    {
      font: '400 12px x',
      textAlign: 'left',
      globalAlpha: 1,
      measureText: (t) => {
        const px = parseFloat(pen.font.split(' ')[1]);
        return { width: t.length * letter(px) * px };
      },
      createLinearGradient: () => ({ addColorStop() {} }),
      fillText(t, x, y) {
        if (pen.globalAlpha > 0.02)
          texts.push([t, x, y, pen.measureText(t).width, pen.textAlign, parseFloat(pen.font.split(' ')[1])]);
      },
    },
    { get: (o, k) => (k in o ? o[k] : () => {}) },
  );
  return { texts, width: 0, height: 0, getContext: () => pen };
}
const EL = { style: { setProperty() {}, removeProperty() {} } };
Object.assign(globalThis, {
  document: { createElement: pretend },
  getComputedStyle: () => ({ fontFamily: 'x', color: 'rgb(1, 2, 3)' }),
});
function drawn(d, shape, show = SHOW) {
  const [canvas, graph, words] = [pretend(), cellOf(d, show), wordsOf(d, show)];
  drawPicture(canvas, { graph, words, shape, el: EL });
  return { canvas, graph, words };
}

test('the whole picture is drawn: each of its words once, inside its edges, and no other', () => {
  for (const shape of Object.keys(SHAPES))
    for (const show of EVERY)
      for (const d of [...TEAMS, made(1), { ...made(4), project: 'p' }, factsOf(company(), { me: 'guest' })]) {
        const { canvas, graph, words } = drawn(d, shape, show);
        assert.deepEqual([canvas.width, canvas.height], SHAPES[shape].slice(0, 2));
        assert.equal(words.line.length, 2);
        // A title without room for one line has two, and a name without room is cut.
        const whole = [
          ...words.title.split(' '),
          words.when,
          ...words.numbers.flat(),
          ...words.line,
          MARK,
          ...atDots(graph),
        ].filter(Boolean);
        const title = { wide: 19, square: 22, tall: 25 }[shape];
        const written = canvas.texts.flatMap((x) => (x[5] === title ? x[0].split(' ') : [x[0]]));
        assert.equal(written.length, whole.length, `${shape}: ${written.join(' | ')}`);
        for (const t of written)
          assert.ok(whole.includes(t) || (t.includes('…') && show.names), `${t} is not a word of it`);
        const [W, H] = SHAPES[shape].map((v) => v / (shape === 'tall' ? 2.25 : 2.5));
        for (const [t, x, y, w, held] of canvas.texts) {
          const l = held === 'center' ? x - w / 2 : held === 'right' ? x - w : x;
          assert.ok(l >= 8 && l + w <= W - 8 && y > 12 && y < H - 12, `${t} from ${l} to ${l + w} at ${y} in ${shape}`);
        }
      }
});

test('at the foot no words touch, in any font: those of a Mac are wide, and wider yet when they are small', (t) => {
  t.after(() => {
    letter = () => 0.5;
  });
  const alone = made(5, { people: 1, own: true, hours: 60, runs: 12345, cost: 12345 }); // no sentence: the numbers stand on the line of the address
  assert.equal(wordsOf(alone, SHOW).line.length, 0);
  for (const wide of [() => 0.5, () => 0.55, (px) => (px < 20 ? 0.55 : 0.5)]) {
    letter = wide;
    for (const shape of Object.keys(SHAPES))
      for (const d of [...TEAMS, alone, { ...alone, unpriced: 2 }]) {
        const foot = drawn(d, shape).canvas.texts.filter((x) => x[4] !== 'center');
        for (const [a, ax, ay, aw] of foot)
          for (const [b, bx, by, bw, held] of foot)
            if (ay === by && ax < bx) {
              const room = (held === 'right' ? bx - bw : bx) - ax - aw;
              assert.ok(
                room > 3.5 && (b !== MARK || room > 20),
                `${room.toFixed(1)} px from "${a}" to "${b}" in ${shape}`,
              );
            }
      }
  }
});

test('the painter of the graph gets a state with all the fields it has there', () => {
  const fields = (file) => {
    let src = /const s = \{([\s\S]*?)\n {2}\};/.exec(read(file))[1].replace(/\/\/.*/g, '');
    for (let was = ''; was !== src;) {
      was = src;
      src = src.replace(/\{[^{}]*\}|\[[^[\]]*\]|\([^()]*\)/g, '0');
    } // what stands inside of a field
    return new Set([...src.matchAll(/(?:^|,)\s*(\w+)/gm)].map((m) => m[1]));
  };
  const [there, here] = [fields('graph.mjs'), fields('share-draw.mjs')];
  assert.ok(['layout', 'names', 'cam', 'dpr'].every((k) => there.has(k)));
  assert.deepEqual(
    [...there].filter((k) => !here.has(k)),
    [],
  );
});

// ---------- where it stands, and what leaves the computer ----------

test('nothing of it is sent: its files know no address outside, and the window asks only whether the history is read', () => {
  for (const f of ['share.mjs', 'share-layout.mjs', 'share-draw.mjs'])
    assert.doesNotMatch(read(f), /\bfetch\(|\bapi\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|https?:\/\//, f);
  const page = read('share-window.mjs');
  assert.doesNotMatch(
    page,
    /XMLHttpRequest|sendBeacon|WebSocket|EventSource|https?:\/\/|method:|localStorage|sessionStorage/,
  );
  assert.deepEqual(
    [...flat(page).matchAll(/\b(?:api|fetch)\(['`]([^'`?]+)/g)].map((m) => m[1]),
    ['/local/status'],
  );
});

test('the window comes with the first press: no page loads it before', () => {
  const files = fs.readdirSync(path.join(ROOT, 'web')).filter((f) => /\.(mjs|js)$/.test(f) && !f.startsWith('share'));
  for (const f of files) assert.doesNotMatch(read(f), /^\s*(import|export)\b[^;]*from '\.\/share/m, f);
  assert.match(read('pages.mjs'), /import\('\.\/share-window\.mjs'\)/);
  assert.ok(!read('index.html').includes('share'), 'neither the modules nor the styles');
});

test("on one's own computer it waits until the history is read: never a month of the first three days", async (t) => {
  let list = [];
  const says = (l) => {
    list = l;
  };
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    signal.throwIfAborted();
    return {
      json: async () => ({
        reading: false,
        first: false,
        pct: 0,
        at: null,
        failed: false,
        ...(list.length > 1 ? list.shift() : list[0]),
      }),
    };
  });
  const heard = [];
  const on = new AbortController();
  says([{ reading: true, first: true, pct: 4 }, { reading: true, first: true, pct: 57 }, { at: '2026-12-25' }]);
  assert.equal(await wholeHistory((pct) => heard.push(pct), on.signal), true, 'the figures are read again after it');
  assert.deepEqual(heard, [4, 57]);
  says([{ reading: true, at: '2026-12-24' }]);
  assert.equal(
    await wholeHistory(() => assert.fail('only what is new is read: that is no first time'), on.signal),
    false,
  );
  t.after(() => {
    READ.part = 0;
  });
  READ.part = 3;
  says([{ at: '2026-12-25' }]);
  assert.equal(
    await wholeHistory(() => assert.fail('it is all in'), on.signal),
    true,
    'the page still shows the first three days: its figures are read again',
  );
  says([{ failed: true }]);
  await assert.rejects(
    wholeHistory(() => {}, on.signal),
    /could not be read/,
  );
  says([{ reading: true, first: true }]);
  const closed = wholeHistory(() => on.abort(), on.signal);
  await assert.rejects(closed, { name: 'AbortError' }, 'the window was closed: nobody asks any more');
});

test('the live demo: the picture says what its pages say, to the dollar and the run', async () => {
  const dir = tempDir();
  const demo = await createDemo({
    origin: 'http://localhost',
    dir,
    start: 'https://app.example.com',
    repo: 'https://github.com/x/y',
    who: 'x-who',
    log: () => {},
  });
  const server = http.createServer(demo.handle);
  await new Promise((r) => {
    server.listen(0, '127.0.0.1', r);
  });
  const api = async (route, ql) =>
    (
      await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
        method: ql ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', 'x-claudeql': '1', 'x-who': 'me' },
        body: ql && JSON.stringify({ ql, days: 30 }),
      })
    ).json();
  const ask = async (ql) => (await api('/api/app/query', ql)).rows;
  /** The picture of one project or of all, and what the pages say of the same. */
  async function both(project) {
    const [where, and] = project ? [` WHERE project = "${project}"`, ` AND project = "${project}"`] : ['', ''];
    const d = factsOf(await createStore({ api }).mapOf(30), { project, me: (await api('/api/app/me')).user.id });
    const [[{ cost, sessions }], people, [routine]] = [
      await ask(`SHOW cost, sessions${where}`),
      await ask(`SHOW cost BY person${where}`),
      await ask(`SHOW runs, cost WHERE routine = "nightly-review"${and}`),
    ];
    return { d, sessions, cost, people: people.filter((r) => r.cost > 0).length, routine };
  }
  const usd = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
  try {
    for (const project of [null, 'checkout']) {
      const day = () => new Date().toISOString().slice(0, 10);
      let [today, it] = [day(), await both(project)];
      if (day() !== today) it = await both(project); // midnight came in between: the two are of the same 30 days again
      assert.equal(tooLittle(it.d), null);
      const { words, graph } = said(it.d, NAMES);
      assert.equal(words.title, project ? 'checkout in 30 days' : 'A made-up team in 30 days');
      assert.deepEqual(
        words.numbers.map((n) => n[0]),
        [String(it.people), it.sessions.toLocaleString('en-US'), usd(it.cost)],
      );
      assert.deepEqual(words.line, [`nightly-review ran ${it.routine.runs} times.`, 'There were 30 nights.']);
      assert.deepEqual(
        graph.nodes.filter((n) => n.alert).map((n) => [n.label, n.says]),
        [['nightly-review', usd(it.routine.cost)]],
      );
    }
  } finally {
    server.closeAllConnections();
    await new Promise((r) => {
      server.close(r);
    });
    demo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
