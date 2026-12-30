// What the app says of a place: how much, how it moved, because of what and since when. The rules are on top of web/story.mjs.
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  story,
  moved,
  movesAt,
  causeWords,
  barWords,
  countedBars,
  partWords,
  sinceWords,
  sumWords,
} from '../web/story.mjs';
import { fmt } from '../web/compare.mjs';
import { indexWorld } from '../web/world.mjs';
import { dayPlus, setLastDay } from '../web/period.mjs';
import {
  worldOf,
  weeksOf,
  firstMonth,
  firstWeeks,
  weekOf,
  thing,
  row,
  SINCE,
  CUT,
  STOPPED,
  BEGUN,
} from './small-story.mjs';

// The made-up company stands on its own day, whenever this runs.
before(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 12) });
  setLastDay('2026-12-25');
});
after(() => {
  setLastDay('');
  mock.timers.reset();
});

const usage = { id: 'usage', kind: 'region', name: 'Usage' };
const at = (kind, name, project) => ({ kind, name, ...(project ? { project } : {}) });
const nightly = at('routine', 'nightly-review');
/** The story of a node, of the made-up company if nothing else is said. */
const tell = (node, o = {}) => story(node, { world: worldOf(), weeks: weeksOf(), ...o });
/** Its lines as one reads them: under the sum, of itself or because of what. */
const lines = (s) => [s.line.filter(Boolean).join(' '), s.own ?? causeWords(s.cause)];
const said = (node, o) => lines(tell(node, o));
const shifts = (...list) => weeksOf({ shifts: list });
/** The same figure in every one of the thirteen weeks that are over. */
const EACH = (v) => new Array(13).fill(v);
/** A company of a few things, with nothing that has a date: what each costs now and before, and how often it runs. */
const company = (things, o = {}) => {
  const all = (i) => things.filter((t) => t.kind === 'project').reduce((a, t) => a + (i ? t.before : t.now), 0);
  return { world: worldOf({ totals: { cost: { now: all(0), before: all(1) } }, things, ...o }), weeks: shifts() };
};

test('the whole: how much, how it moved, because of what and since when', () => {
  const s = tell(usage);
  assert.deepEqual(lines(s), ['+$794 was $3,806', 'nightly-review +$812, every hour since 26 Nov']);
  assert.deepEqual(
    [s.delta, s.was, s.same, s.rate, s.own, s.lastWeek, s.connected],
    [794, 3806, false, null, null, null, null],
  );
  assert.deepEqual(s.line, ['+$794', 'was $3,806'], 'the first part in ink');
  assert.deepEqual(s.cause, {
    kind: 'routine',
    name: 'nightly-review',
    label: 'nightly-review',
    project: 'checkout',
    delta: 812,
    week: null,
    first: '+$812',
    words: 'every hour since 26 Nov',
  });
  assert.deepEqual(lines(tell({ kind: 'all' })), lines(s));
  assert.deepEqual(lines(tell(usage, { world: indexWorld(worldOf()) })), lines(s), 'the data as the app keeps it');
});

test('a sum says its difference from a tenth on; below that it is about the same', () => {
  const sums = (now, before) =>
    said(usage, { world: worldOf({ totals: { cost: { now, before } } }), weeks: shifts() })[0];
  assert.equal(sums(110, 100), '+$10 was $100');
  assert.equal(sums(109.9, 100), '+$10 was $100', 'as it is written: $110 against $100');
  assert.equal(sums(109.4, 100), 'About the same, was $100');
  assert.equal(sums(4600, 4238), 'About the same, was $4,238');
  assert.equal(sums(90, 100), '−$10 was $100');
  assert.equal(sums(100, 100), 'The same as before', 'nobody reads one figure twice');
  assert.equal(sums(100.2, 100), 'The same as before', 'as it is written');
  assert.equal(sums(0.55, 0.4), '+$0.15 was $0.40', 'under a dollar');
  assert.equal(sums(1234567.8, 1000000), '+$234,568 was $1,000,000', 'over a million');
  assert.equal(sums(0, 200), 'was $200', 'nothing now: the difference would say the same twice');
  assert.equal(sums(200, 0), 'none before');
  assert.equal(sums(0, 0), '');
  const same = tell(usage, { world: worldOf({ totals: { cost: { now: 4000, before: 3806 } } }) });
  assert.deepEqual([same.delta, same.was, same.same], [null, 3806, true]);
  assert.deepEqual(
    lines(same),
    ['About the same, was $3,806', 'nightly-review $288 a week, was $93, every hour since 26 Nov'],
    'then a cause has no plus: there is no difference it could be a part of',
  );
});

test('a cut that worked is never told as a rise', () => {
  const cut = { weeks: shifts(CUT) };
  assert.deepEqual(said(usage, cut), [
    '+$794 was $3,806',
    'nightly-review $11 a week, was $294, once a day since 11 Dec',
  ]);
  // The project it is in says what it was, and no plus: its row in the list and its dot have none either.
  assert.deepEqual(said(at('project', 'checkout'), cut), [
    'was $1,180',
    'nightly-review $11 a week, was $294, once a day since 11 Dec',
  ]);
  const held = tell(at('project', 'checkout'), cut);
  assert.deepEqual([held.delta, held.was, held.same], [null, 1180, false]);
  // So does one's own page, when it is what runs most on one's own account.
  const mine = (top) => {
    const people = worldOf().things.filter((t) => t.kind === 'person');
    const sara = { ...people[0], byItself: { now: 1214, before: 402, top: top && { name: top, now: 1214 } } };
    return said(
      { kind: 'person', name: 'sara', uid: 'u1' },
      { ...cut, world: worldOf({ things: [sara, ...people.slice(1)] }), me: 'u1' },
    )[0];
  };
  assert.deepEqual(
    [mine('nightly-review'), mine('check-schema'), mine(null)],
    ['was $1,012', '+$798 was $1,012', '+$798 was $1,012'],
  );
  assert.deepEqual(said(nightly, cut), ['$11 a week was $294', 'Once a day since 11 Dec, was every hour']);
  assert.deepEqual(tell(usage, cut).cause.week, { now: 11.48, before: 294 });
  const it = worldOf().things.find((t) => t.name === 'nightly-review');
  assert.deepEqual(moved(it, { placeBefore: 3806, days: 30 }), { delta: 812 });
  assert.equal(moved(it, { placeBefore: 3806, days: 30, weeks: cut.weeks }), null, 'no plus in a list, no ring');
  assert.deepEqual(
    moved(it, { placeBefore: 3806, days: 30, weeks: weeksOf() }),
    { delta: 812 },
    'a rise with its date',
  );
  // Its project rose by the same runs: no ring either, and too small to be named for the company, the cut still leaves no cause.
  const checkout = worldOf().things.find((t) => t.name === 'checkout');
  assert.equal(moved(checkout, { placeBefore: 3806, days: 30, weeks: cut.weeks }), null);
  assert.deepEqual(moved(checkout, { placeBefore: 3806, days: 30, weeks: weeksOf() }), { delta: 924 });
  assert.equal(tell(usage, { weeks: shifts({ ...CUT, before: 40 }) }).cause, null);
  // First more, then less: the last change holds.
  assert.deepEqual(said(nightly, { weeks: shifts(SINCE, CUT) })[1], 'Once a day since 11 Dec, was every hour');
  assert.match(said(usage, { weeks: shifts(SINCE, CUT) })[1], /once a day since 11 Dec$/);
});

test('what stopped, what began, and what has another level but no rhythm: that has a week, and no day', () => {
  const both = (...list) => [said(usage, { weeks: shifts(...list) })[1], said(nightly, { weeks: shifts(...list) })];
  assert.deepEqual(both(STOPPED), [
    'nightly-review stopped on 11 Dec, was $294 a week',
    ['$0 a week was $294', 'Stopped on 11 Dec, was every hour'],
  ]);
  assert.deepEqual(both(BEGUN), ['nightly-review +$812, new on 5 Dec', ['$286 a week', 'New on 5 Dec, every hour']]);
  const same = worldOf({ totals: { cost: { now: 3900, before: 3806 } } });
  assert.equal(said(usage, { world: same, weeks: shifts(BEGUN) })[1], 'nightly-review new on 5 Dec, $286 a week');
  const skill = {
    kind: 'skill',
    name: 'fix-flaky-tests',
    project: 'mobile-app',
    day: '2026-11-30',
    now: 120,
    before: 40,
    rhythm: null,
  };
  assert.equal(said(usage, { weeks: shifts(skill) })[1], 'fix-flaky-tests +$60, since the week of 30 Nov');
  assert.deepEqual(said(at('skill', 'fix-flaky-tests'), { weeks: shifts(skill) }), [
    '+$60 was $458',
    'Since the week of 30 Nov',
  ]);
  assert.equal(
    sinceWords(at('skill', 'fix-flaky-tests'), { weeks: shifts(skill) }),
    'since the week of 30 Nov',
    'under its name in a list',
  );
  // A begin and an end have their day.
  const day = '2026-12-01';
  assert.equal(
    said(at('skill', 'fix-flaky-tests'), { weeks: shifts({ ...skill, day, now: 0 }) })[1],
    'Not used since 1 Dec',
  );
  assert.equal(
    said(at('skill', 'fix-flaky-tests'), { weeks: shifts({ ...skill, day, before: 0 }) })[1],
    'New on 1 Dec',
  );
  const project = {
    kind: 'project',
    name: 'mobile-app',
    project: 'mobile-app',
    day: '2026-11-30',
    now: 500,
    before: 390,
    rhythm: null,
  };
  assert.deepEqual(said(at('project', 'mobile-app'), { weeks: shifts(project) }), [
    '$500 a week was $390',
    'Since the week of 30 Nov',
  ]);
  // A project has no day of its own when something in it has one: it says that.
  assert.deepEqual(
    said(at('project', 'checkout'), { weeks: shifts(SINCE, { ...project, name: 'checkout', project: 'checkout' }) }),
    ['+$924 was $1,180', 'nightly-review +$812, every hour since 26 Nov'],
  );
});

test('in a chosen week: an end is told from the week without it on, another level also in the week after its own', () => {
  const of = (from, project, change) => {
    const [to, before] = [dayPlus(from, 6), { from: dayPlus(from, -7), to: dayPlus(from, -1) }];
    const others = thing('project', 'checkout', { 0: [470, 470] });
    const sums = [0, 1].map((i) => 470 + project.in[Object.keys(project.in)[0]][i]);
    const world = weekOf(from, to, before, {
      totals: { cost: { now: sums[0], before: sums[1] } },
      things: [others, project],
    });
    const o = { world, weeks: shifts(change), week: from };
    return [...said(at('project', project.name), o), said(usage, o)[1]];
  };
  const pipeline = (now, before) => thing('project', 'data-pipeline', { 2: [now, before] });
  const end = {
    ...{ kind: 'project', name: 'data-pipeline', project: 'data-pipeline', runs: null, rhythm: null },
    ...{ day: '2026-12-11', now: 0, before: 160 }, // a Friday
  };
  assert.deepEqual(of('2026-12-07', pipeline(154, 160), end), ['About the same, was $160', '', '']);
  assert.deepEqual(of('2026-12-14', pipeline(0, 154), end), [
    'was $160 a week',
    'No work since 11 Dec',
    'data-pipeline −$154, no work since 11 Dec',
  ]);
  // It ended on a Tuesday: that week knows it.
  assert.equal(of('2026-12-07', pipeline(61, 160), { ...end, day: '2026-12-08' })[1], 'No work since 8 Dec');
  // More since some day of the week of 30 November: that week had a part of it, and the next one all of it.
  const level = { ...end, name: 'mobile-app', project: 'mobile-app', day: '2026-11-30', now: 500, before: 300 };
  const mobile = thing('project', 'mobile-app', { 1: [500, 380] });
  assert.equal(of('2026-12-07', mobile, level)[2], 'mobile-app +$120, since the week of 30 Nov');
});

test('where all work ended the project is named, and not the small routine that stopped with it', () => {
  const end = (kind, name, before) => ({ ...STOPPED, kind, name, project: 'docs-site', day: '2026-12-04', before });
  const ends = [
    { ...end('project', 'docs-site', 84), runs: null, rhythm: null },
    { ...end('routine', 'link-check', 40), rhythm: { now: 'stopped', before: 'once a day' } },
  ];
  const world = worldOf({
    projects: [...worldOf().projects, 'docs-site'],
    totals: { cost: { now: 3300, before: 3806 } },
    things: [
      thing('project', 'docs-site', { 3: [110, 356] }),
      thing('routine', 'link-check', { 3: row(20, 59, 8, 30) }),
    ],
  });
  const docs = at('project', 'docs-site');
  const tells = (node, ...list) => said(node, { world, weeks: shifts(...list) });
  assert.deepEqual(tells(docs, ...ends), ['−$246 was $356', 'No work since 4 Dec']);
  assert.deepEqual(tells(usage, ...ends)[1], 'docs-site −$246, no work since 4 Dec');
  // Where the work goes on it is what stopped in it.
  assert.deepEqual(tells(docs, ends[1]), ['−$246 was $356', 'link-check −$39, stopped on 4 Dec']);
});

test('of itself: the difference of the period while the day lies in it and points the same way, else dollars a week', () => {
  const s = tell(nightly);
  assert.deepEqual(
    lines(s),
    ['+$812 was $402', 'Every hour since 26 Nov, was 8 times a day'],
    'the figure one pressed on',
  );
  assert.deepEqual([s.delta, s.was, s.rate, s.cause, s.bars.say], [812, 402, null, null, [3, 7]]);
  // The day speaks against the difference, or there is hardly a difference: what it costs a week.
  const cut = tell(nightly, { weeks: shifts(CUT) });
  assert.deepEqual(lines(cut), ['$11 a week was $294', 'Once a day since 11 Dec, was every hour']);
  assert.deepEqual([cut.delta, cut.was, cut.rate, cut.bars.say], [null, null, { now: 11.48, before: 294 }, []]);
  // It lies before the period, and the list and the graph say a difference all the same: so does the thing itself.
  const old = tell(nightly, { weeks: shifts({ ...SINCE, day: '2026-10-08' }) });
  assert.deepEqual(lines(old), ['+$812 was $402', 'Every hour since 8 Oct, was 8 times a day']);
  const even = worldOf({ things: [thing('routine', 'nightly-review', { 0: row(420, 402, 249, 240) })] });
  assert.equal(said(nightly, { world: even })[0], '$288 a week was $93');
  // A week: the one of the day has its difference, a later one the dollars a week, the running one no comparison.
  const week = (monday, ...figures) =>
    said(nightly, {
      world: weekOf(monday, '', {}, { things: [thing('routine', 'nightly-review', { 0: row(...figures) })] }),
      week: monday,
    });
  assert.deepEqual(week('2026-11-23', 211, 87, 120, 56), ['+$124 was $87', lines(s)[1]]);
  assert.deepEqual(week('2026-11-30', 399, 211, 168, 120), ['+$188 was $211', lines(s)[1]], 'the week after its day');
  assert.deepEqual(week('2026-12-07', 275, 299, 167, 168), ['was $93 a week', lines(s)[1]], 'its sum is over it');
  assert.deepEqual(week('2026-12-21', 183, 0, 110, 0), ['this week so far', lines(s)[1]]);
  assert.deepEqual(week('2026-11-16', 87, 93, 56, 56), ['About the same, was $93', ''], 'a day after it is not said');
});

test('a skill whose cost has a date says whether it runs more often or costs more each time', () => {
  const own = (now, before, runs, was, o = {}) =>
    said(at('skill', 'write-docs'), {
      world: worldOf({ things: [thing('skill', 'write-docs', { 0: row(now, before, runs, was) }, o)] }),
      weeks: shifts({ ...SINCE, kind: 'skill', name: 'write-docs', now: 107, before: 30, runs: null, rhythm: null }),
    });
  const [sum, since] = own(444, 126, 26, 22);
  assert.equal(sum, '+$318 was $126');
  assert.match(since, /^Since .+, \$17 each, was \$5\.73$/, 'three times dearer each time');
  assert.match(own(603, 197, 300, 99)[1], /^Since .+, 300 runs, was 99$/);
  assert.doesNotMatch(own(603, 197, 0, 0)[1], /run|each/, 'its runs are not known');
  // Where the line says dollars a week, the runs of the whole period would say something else.
  assert.deepEqual(own(130, 126, 26, 22)[0], '$107 a week was $30');
  assert.doesNotMatch(own(130, 126, 60, 22)[1], /run|each/);
});

test('a day in the time before is still the cause, with its figure, while it makes a real difference', () => {
  const cause = (day, figures = row(1214, 402, 720, 240)) =>
    said(usage, {
      weeks: shifts({ ...SINCE, day }),
      world: worldOf({ things: [thing('routine', 'nightly-review', { 0: figures })] }),
    })[1];
  assert.equal(cause('2026-11-20'), 'nightly-review +$812, every hour since 20 Nov');
  assert.equal(
    cause('2026-11-20', row(1214, 1190, 720, 700)),
    'nightly-review $288 a week, was $93, every hour since 20 Nov',
  );
  assert.equal(
    cause('2026-10-08'),
    'nightly-review $288 a week, was $93, every hour since 8 Oct',
    'before both periods',
  );
});

test('under a name in a list stands what lasts, and nothing else', () => {
  const since = (thing, o = {}) => sinceWords(thing, { weeks: weeksOf(), ...o });
  assert.equal(since(nightly), 'every hour since 26 Nov');
  assert.equal(since(nightly, { weeks: shifts(SINCE, CUT) }), 'once a day since 11 Dec');
  assert.equal(since(nightly, { weeks: shifts(SINCE, CUT), week: '2026-12-01' }), 'every hour since 26 Nov');
  const none = [
    since(nightly, { week: '2026-11-16' }),
    since(nightly, { weeks: null }),
    since(at('project', 'checkout')),
  ];
  assert.deepEqual([...none, since(at('person', 'sara')), since(undefined)], ['', '', '', '', '']);
});

test('of several changes: one that points the way of the sum before one that does not, then the one worth most', () => {
  const fall = { ...CUT, name: 'check-schema', project: 'data-pipeline', day: '2026-12-01', now: 2, before: 402 };
  assert.match(said(usage, { weeks: shifts(fall, SINCE) })[1], /^nightly-review \+\$812/);
  const less = worldOf({ totals: { cost: { now: 3000, before: 3806 } } });
  assert.equal(
    said(usage, { world: less, weeks: shifts(SINCE, fall) })[1],
    'check-schema −$2.00, once a day since 1 Dec',
    'the way down',
  );
  const old = [
    { ...SINCE, day: '2026-10-08' },
    { ...fall, day: '2026-10-20' },
  ];
  assert.equal(
    said(usage, { weeks: shifts(...old) })[1],
    'check-schema $2.00 a week, was $402, once a day since 20 Oct',
  );
  // In another project than the one looked at, or too small for the whole company: silent.
  assert.equal(tell(at('project', 'mobile-app'), { weeks: weeksOf() }).cause, null);
  const small = { ...SINCE, name: 'check-schema', project: 'data-pipeline', now: 40, before: 14 };
  assert.match(
    said(at('project', 'data-pipeline'), { weeks: shifts(small) })[1],
    /^check-schema \$40 a week, was \$14/,
  );
  assert.equal(tell(usage, { weeks: shifts(small) }).cause?.name, 'nightly-review');
});

test('without a date a cause explains two thirds of the difference, and says why when its runs do', () => {
  const p = (now, was) => thing('project', 'checkout', { 0: [now, was] });
  const s = (name, ...r) => thing('skill', name, { 0: row(...r) });
  const why = (...things) => said(usage, company(things))[1];
  assert.equal(why(p(300, 150), s('ship', 200, 80, 20, 8)), 'ship +$120, 20 runs, was 8');
  assert.equal(why(p(300, 150), s('ship', 200, 80, 10, 9)), 'ship +$120, $20 each, was $8.89', 'each one dearer');
  assert.equal(why(p(300, 150), s('ship', 200, 80, 12, 10)), 'ship +$120, $17 each, was $8.00', 'the larger factor');
  assert.equal(
    why(p(300, 150), s('ship', 179, 80, 20, 8)),
    'checkout +$150',
    'less than two thirds: the project, by its amount alone',
  );
  assert.equal(
    why(p(300, 150), s('a', 90, 15, 9, 2), s('b', 90, 15, 9, 2)),
    'checkout +$150',
    'two causes of the same size: neither',
  );
  assert.equal(why(p(160, 150), s('ship', 100, 10)), '', 'the sum did not move');
  assert.equal(why(p(6, 2), s('ship', 6, 2, 3, 1)), '', 'under five dollars');
  assert.equal(why(p(150, 300), s('ship', 20, 160, 2, 13)), 'ship −$140, 2 runs, was 13', 'a fall');
  assert.equal(why(p(150, 300), s('ship', 0, 160, 0, 13)), 'ship −$160, no runs, was 13', 'gone');
  assert.equal(why(p(300, 150), s('ship', 140, 0, 6, 0)), 'ship +$140, 6 runs, none before', 'after a rest');
  const isNew = { ...s('ship', 140, 0, 6, 0), since: '2026-12-05' };
  assert.equal(why(p(300, 150), isNew), 'ship +$140, new on 5 Dec', 'its first day ever');
  // A rise of the whole made of a rise and a fall.
  assert.equal(why(p(300, 150), s('up', 400, 100, 9, 3), s('down', 10, 160)), 'up +$300, 9 runs, was 3');
  // A routine before a skill, a skill before a project; never who did it, with which model.
  const r = thing('routine', 'nightly', { 0: row(110, 0, 3, 0) });
  assert.match(why(p(300, 150), s('ship', 160, 10), r), /^nightly \+\$110/);
  const rest = [
    thing('person', 'sara', { 0: [300, 150] }, { uid: 'u1' }),
    thing('model', 'claude-opus-5-5', { 0: [300, 150] }),
  ];
  assert.equal(
    tell(
      usage,
      company([...rest, thing('server', 'github', { 0: [900, 100] })], { totals: { cost: { now: 300, before: 150 } } }),
    ).cause,
    null,
  );
});

test('the same cause seen from the whole, from its project and from a person; a skill in two projects', () => {
  assert.equal(said(at('project', 'checkout'))[1], 'nightly-review +$812, every hour since 26 Nov');
  assert.deepEqual(said(at('project', 'data-pipeline')), ['−$214 was $902', '']);
  // In data-pipeline alone the skill fell; over both projects it did not move.
  const skill = at('skill', 'team:write-migration');
  assert.deepEqual(said(skill), ['About the same, was $391', '']);
  assert.deepEqual(said({ ...skill, project: 'data-pipeline' }), ['−$54 was $260', '']);
  assert.deepEqual(said(skill, { place: 'checkout' }), ['+$17 was $131', '']);
  const less = thing('skill', 'team:write-migration', { 0: row(148, 131, 12, 11), 2: row(60, 260, 5, 18) });
  const world = worldOf({ things: worldOf().things.map((t) => (t.name === less.name ? less : t)) });
  const inside = tell(at('project', 'data-pipeline'), { world });
  assert.equal(causeWords(inside.cause), 'write-migration −$200, 5 runs, was 18', 'by the name one reads');
  assert.equal(inside.cause.project, 'data-pipeline');
  const all = tell(usage, { world: { ...world, totals: { cost: { now: 3000, before: 3250 } } }, weeks: shifts() });
  assert.equal(all.cause, null, 'less than a tenth');
  const long = 'a-routine-with-a-name-that-goes-on-for-all-of-sixty-letters-x';
  const s = tell(usage, {
    weeks: shifts({ ...SINCE, name: long }),
    world: worldOf({ things: [thing('routine', long, { 0: row(1214, 402, 720, 240) })] }),
  });
  assert.deepEqual([s.cause.label, s.cause.first], [long, '+$812'], 'nothing is cut here');
});

test('of a person nothing is compared, except for oneself; who works alone is the whole', () => {
  const sara = { kind: 'person', name: 'sara', uid: 'u1' };
  const s = tell(sara, { me: 'u2' });
  assert.deepEqual([s.delta, s.was, s.cause, s.own, s.line], [null, null, null, null, ['', '']]);
  assert.deepEqual(
    [s.bars.parts.names, s.bars.parts.runs.at(-2)],
    [['Own work', 'Routines'], 294],
    'what ran by itself is a part of each bar',
  );
  assert.deepEqual(said(sara, { me: 'u1' }), ['+$798 was $1,012', '']);
  assert.deepEqual(
    said({ kind: 'person', name: 'sara', key: 'u1' }, { me: 'u1' })[0],
    '+$798 was $1,012',
    'a node of the graph',
  );
  const alone = worldOf({ things: worldOf().things.filter((t) => t.kind !== 'person' || t.uid === 'u1') });
  assert.deepEqual(said(sara, { me: 'u1', world: alone }), said(usage));
  assert.deepEqual(said(sara, { world: alone }), ['', ''], 'nobody said it is oneself');
});

test('a model and a server have their sum; without a known price nothing is said', () => {
  assert.deepEqual(said(at('model', 'claude-opus-5-5')), ['+$830 was $1,770', '']);
  assert.deepEqual(said(at('server', 'github')), ['+1,715 was 2,755', ''], 'calls, not dollars');
  const things = [thing('model', 'claude-next', { 0: [0, 400] }, { priced: false })];
  assert.deepEqual(said(at('model', 'claude-next'), { world: worldOf({ things }) }), ['', ''], 'not a fall to zero');
  for (const kind of ['campaign', 'view', 'theme', 'team'])
    assert.deepEqual([tell(at(kind, 'x')).line, tell(at(kind, 'x')).bars], [['', ''], null]);
});

test('the first month: last week against the week before, and what costs most by itself', () => {
  const first = { world: firstMonth(), weeks: firstWeeks() };
  const s = tell(usage, first);
  assert.deepEqual(lines(s), ['Last week $1,062, was $1,038', 'nightly-review $1,214, every hour']);
  assert.deepEqual([s.delta, s.was, s.same, s.lastWeek], [null, null, false, { now: 1062, before: 1038 }]);
  assert.deepEqual(lines(tell(usage, { ...first, world: indexWorld(firstMonth()) })), lines(s));
  assert.deepEqual(said(nightly, first), ['Last week $286, was $275', 'Every hour'], 'as the whole says of it');
  assert.equal(said(at('server', 'github'), first)[0], 'Last week 905, was 910');
  // A cut shows at once, in dollars a week.
  assert.equal(
    said(usage, { ...first, weeks: firstWeeks({ shifts: [CUT] }) })[1],
    'nightly-review $11 a week, was $294, once a day since 11 Dec',
  );
  const quiet = firstWeeks();
  quiet.things.find((t) => t.name === 'nightly-review').runs = [168, 168, 168, 0, 0];
  assert.equal(said(usage, { ...first, weeks: quiet })[1], 'nightly-review $1,214', 'it did not run last week');
  assert.equal(tell(nightly, { ...first, weeks: quiet }).own, null);
  // No routine that costs a tenth: what moved last week.
  const solo = (w, before) => {
    const things = [
      { kind: 'project', name: 'shop-api', w: [0, 11, before, w, 30], in: { 0: [0, 11, before, w, 30] } },
      { kind: 'project', name: 'notes', w: [0, 9, 12, 15, 2], in: { 1: [0, 9, 12, 15, 2] } },
    ].map((t) => ({ unit: 'usd', ...t }));
    const total = things[0].w.map((v, i) => v + things[1].w[i]);
    return {
      world: firstMonth({ things: [], projects: ['shop-api', 'notes'] }),
      weeks: firstWeeks({ things, total, projects: ['shop-api', 'notes'] }),
    };
  };
  assert.deepEqual(said(usage, solo(131, 43)), ['Last week $146, was $55', 'shop-api +$88']);
  assert.deepEqual(said(usage, solo(45, 43)), ['Last week $60, was $55', ''], 'not a tenth');
  // Fewer than two weeks that are over, or one that is not known whole: no second line.
  const few = (n) => said(usage, { world: firstMonth({ firstDay: '2026-12-14' }), weeks: firstWeeks({}, n) });
  assert.deepEqual(few(3)[0], 'Last week $1,062, was $1,038');
  assert.deepEqual(few(2), ['', 'nightly-review $1,214, every hour']);
  assert.deepEqual(few(1), ['', 'nightly-review $1,214, every 22 minutes'], 'no week yet: by the 11 days');
  const thin = firstWeeks({ part: [true, true, true, false, false] });
  assert.equal(said(usage, { ...first, weeks: thin })[0], '');
  // Known since the middle of the period before: nothing is compared, as in the graph.
  assert.equal(said(usage, { world: worldOf({ firstDay: '2026-11-01' }) })[0], 'Last week $1,062, was $1,038');
});

test('who has just joined reads on their own page what the version for one person says: a first month of their own', () => {
  // Nora connected on 25 December and brought her days since 26 November along; the company is known since September.
  const nora = thing('person', 'nora', { 0: [303, 0], 1: [82, 0] }, { uid: 'u9', fresh: 385 });
  const old = worldOf({ connected: { n: 1, day: '2026-12-25', cost: 385 } });
  const world = { ...old, things: [...old.things, nora] };
  const zeros = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const [checkout, app] = [
    [...zeros, 20, 60, 31, 119, 73],
    [...zeros, 11, 9, 24, 27, 11],
  ];
  const mine = { kind: 'person', name: 'nora', uid: 'u9', unit: 'usd', in: { 0: checkout, 1: app } };
  const w = weeksOf();
  const weeks = { ...w, things: [...w.things, { ...mine, w: checkout.map((v, i) => v + app[i]) }] };
  const node = { kind: 'person', name: 'nora', key: 'u9' };
  const s = tell(node, { world, weeks, me: 'u9' });
  assert.deepEqual(lines(s), ['Last week $146, was $55', 'checkout +$88']);
  assert.deepEqual([s.bars.weeks[0], s.bars.weeks.length, s.bars.values[0]], ['2026-11-23', 5, 31], 'her first week');
  // On a week the same bars stand there, and it is compared as every other thing.
  const { bars } = tell(node, { world, weeks, me: 'u9', week: '2026-12-07' });
  assert.deepEqual([bars.weeks[0], bars.weeks.length, bars.at], ['2026-11-23', 5, 2]);
  // Of a colleague nothing is said, and somebody whose time before is known is compared with it.
  assert.deepEqual(lines(tell(node, { world, weeks, me: 'u1' })), ['', '']);
  const known = {
    ...old,
    things: [...old.things, { ...nora, fresh: 0, before: 200, in: { 0: [303, 200], 1: [82, 0] } }],
  };
  assert.equal(lines(tell(node, { world: known, weeks, me: 'u9' }))[0], '+$185 was $200');
});

test('a week: against the week before; a change after it is not said; the running one has no comparison', () => {
  const week = (monday, o = {}) => said(usage, { world: weekOf(monday, '', { from: '2026-11-30' }, o), week: monday });
  const totals = (now, before) => ({ totals: { cost: { now, before } } });
  // Before the change, in its week, and after it.
  assert.deepEqual(week('2026-11-16', { ...totals(924, 835), things: [] }), ['+$89 was $835', '']);
  const things = [thing('routine', 'nightly-review', { 0: row(211, 87, 120, 56) })];
  assert.deepEqual(week('2026-11-23', { ...totals(1050, 924), things }), [
    '+$126 was $924',
    'nightly-review +$124, every hour since 26 Nov',
  ]);
  const later = (now, before) => [thing('routine', 'nightly-review', { 0: row(now, before, 168, 168) })];
  assert.deepEqual(week('2026-12-07', { ...totals(1038, 1004), things: later(281, 299) }), [
    'About the same, was $1,004',
    'nightly-review $281, was $93 a week, every hour since 26 Nov',
  ]);
  // Under a sum that fell, what costs more since is not its reason; under one that rose it is still said.
  assert.deepEqual(week('2026-12-07', { ...totals(854, 1004), things: later(274, 299) }), ['−$150 was $1,004', '']);
  assert.match(week('2026-12-07', { ...totals(1154, 1004), things: later(301, 299) })[1], /^nightly-review \$301, /);
  // It was cut later: the weeks between the two days still say why they cost what they did.
  const { day, now: rate, before, runs, rhythm } = SINCE;
  const both = weeksOf({ shifts: [{ ...CUT, earlier: { day, now: rate, before, runs, rhythm } }] });
  const then = (monday, o) =>
    said(usage, { world: weekOf(monday, '', { from: '2026-11-30' }, o), weeks: both, week: monday })[1];
  assert.equal(then('2026-11-23', { ...totals(1050, 924), things }), 'nightly-review +$124, every hour since 26 Nov');
  assert.match(
    then('2026-11-30', { ...totals(1038, 1004), things: later(281, 299) }),
    /^nightly-review \$281, was \$93 a week/,
  );
  assert.match(
    then('2026-12-14', { ...totals(1038, 1004), things: later(12, 80) }),
    /^nightly-review \$12, was \$294 a week, once a day since 11 Dec$/,
  );
  // In a week a thing must have moved by a tenth of the place.
  const skill = (now) => [thing('skill', 'ship', { 0: [now, 20] })];
  const said1 = (now) =>
    said(usage, {
      world: weekOf('2026-11-16', '', {}, { ...totals(935, 835), things: skill(now) }),
      week: '2026-11-16',
    })[1];
  assert.deepEqual([said1(103), said1(104)], ['', 'ship +$84']);
  // The running week.
  const now = tell(usage, { world: weekOf('2026-12-21', '2026-12-25', null, totals(910, 0)), week: '2026-12-21' });
  assert.deepEqual(lines(now), ['this week so far', 'nightly-review $288 a week, was $93, every hour since 26 Nov']);
  assert.deepEqual([now.delta, now.was, now.same, now.lastWeek, now.bars.at], [null, null, false, null, 8]);
  // Something runs away in it: that one is named, with what it cost so far, and not the change of a month ago.
  const soFar = (bump, runs, o = {}, node = usage) => {
    const weeks = weeksOf(o);
    weeks.things.push({ kind: 'routine', name: 'bump-deps', w: [...EACH(6), bump], runs: [...EACH(1), runs] });
    weeks.things.at(-1).in = { 1: weeks.things.at(-1).w };
    return said(node, { world: weekOf('2026-12-21', '2026-12-25', null, totals(1293, 0)), weeks, week: '2026-12-21' });
  };
  assert.deepEqual(soFar(417, 137), ['this week so far', 'bump-deps $417, 137 runs, was 1']);
  assert.equal(soFar(417, 137, {}, at('project', 'mobile-app'))[1], 'bump-deps $417, 137 runs, was 1');
  assert.match(soFar(6, 1)[1], /^nightly-review \$288 a week/);
  // The older change is said while what it names still costs most; a change of this week always is.
  const cut = { ...SINCE, now: 11.48, before: 294, rhythm: { now: 'once a day', before: 'every hour' } };
  const dearer = (day) => {
    const weeks = weeksOf({ shifts: [{ ...cut, day }] });
    weeks.things.find((t) => t.name === 'nightly-review').w = [...EACH(290), 8];
    return said(usage, { world: weekOf('2026-12-21', '2026-12-25', null), weeks, week: '2026-12-21' })[1];
  };
  assert.deepEqual(
    [dearer('2026-12-11'), dearer('2026-12-22')],
    ['', 'nightly-review $11 a week, was $294, once a day since 22 Dec'],
  );
  // The first week there is: nothing to compare it with, and it is not last week.
  const only = { world: weekOf('2026-11-23', '', null, totals(999, 0)), weeks: firstWeeks(), week: '2026-11-23' };
  assert.deepEqual(said(usage, only), ['', '']);
});

test('computers that are new are in the sum, not in its difference', () => {
  const connected = { n: 2, day: '2026-12-08', cost: 385 };
  const world = worldOf({ totals: { cost: { now: 4985, before: 3806, fresh: 385 } }, connected });
  const s = tell(usage, { world });
  assert.deepEqual(
    [...lines(s), s.connected],
    [
      '+$794 was $3,806',
      'nightly-review +$812, every hour since 26 Nov',
      'and $385 from 2 computers connected since 8 Dec',
    ],
  );
  assert.equal(
    tell(usage, { world: { ...world, connected: { ...connected, n: 1 } } }).connected,
    'and $385 from a computer connected on 8 Dec',
  );
  assert.equal(tell(usage).connected, null);
  // In a project only its own part, and a thing that moved by them alone did not move.
  const p = thing('project', 'checkout', { 0: [2104, 1180] }, { fresh: 120, freshBefore: 40 });
  const inside = tell(at('project', 'checkout'), { world: { ...world, things: [p] } });
  assert.deepEqual(
    [lines(inside)[0], inside.connected],
    ['+$844 was $1,140', 'and $120 from computers connected since 8 Dec'],
  );
  assert.equal(moved({ kind: 'skill', now: 400, before: 100, fresh: 300 }, { placeBefore: 1000 }), null);
  assert.equal(
    tell(usage, { world: firstMonth({ connected }), weeks: firstWeeks() }).connected,
    null,
    'nothing is compared',
  );
});

test('what really moved: the one judge for lists and rings, by the place one stands in', () => {
  const w = worldOf();
  const names = (list, o) => list.filter((t) => moved(t, o)).map((t) => t.name);
  assert.deepEqual(
    names(w.things, { placeBefore: 3806, days: 30 }),
    ['checkout', 'data-pipeline', 'nightly-review'],
    'not the model, not github, nobody',
  );
  const inside = w.things
    .filter((t) => t.in[2])
    .map((t) => ({ kind: t.kind, name: t.name, now: t.in[2][0], before: t.in[2][1] }));
  assert.deepEqual(
    names(inside, { placeBefore: 902, days: 30 }),
    ['data-pipeline', 'team:write-migration'],
    'the same skill, seen in its project',
  );
  assert.deepEqual(
    names(w.things, { placeBefore: 902, days: 30, p: 2 }),
    ['data-pipeline', 'team:write-migration'],
    'and by its place among the projects',
  );
  const one = (now, before, placeBefore, period = { days: 30 }) =>
    Boolean(moved({ kind: 'skill', name: 's', now, before }, { placeBefore, ...period }));
  assert.deepEqual([one(119, 100, 100), one(120, 100, 100)], [false, true], 'a fifth');
  assert.deepEqual([one(9.99, 5, 5), one(10, 5, 5)], [false, true], 'five dollars');
  assert.deepEqual([one(139, 100, 1000), one(140, 100, 1000)], [false, true], '4% of the place');
  const week = { week: '2026-12-14' };
  assert.deepEqual([one(199, 100, 1000, week), one(200, 100, 1000, week)], [false, true], 'a tenth of it in a week');
  assert.deepEqual([one(199, 100, 1000, { week: 'last' }), one(200, 100, 1000, { week: 'last' })], [false, true]);
  assert.deepEqual([one(0, 200, 1000), one(200, 0, 1000)], [true, true], 'what is gone, what is new');
  assert.equal(one(400, 100, 500, { week: '2026-12-21' }), false, 'the running week');
  assert.deepEqual(
    [one(200, NaN, 1000), one(200, null, 1000), one(200, 0, NaN)],
    [false, false, false],
    'nothing is known of the time before',
  );
  assert.equal(moved({ kind: 'skill', now: 0, before: 400, priced: false }, { placeBefore: 500 }), null);
  assert.equal(moved(undefined, { placeBefore: 1 }), null);
});

test('in a project that is new itself no row says its amount a second time as a change', () => {
  const things = (before) => [
    thing('project', 'checkout', { 0: [2104, 1180] }),
    thing('project', 'billing', { 1: [109, before] }),
    thing('skill', 'fix-flaky-tests', { 0: row(236, 212, 42, 38), 1: row(36, 0, 7, 0) }),
  ];
  const names = (project, before = 0) => {
    const world = worldOf({ projects: ['checkout', 'billing'], things: things(before) });
    return world.things.filter(movesAt({ world, weeks: weeksOf(), project })).map((t) => t.name);
  };
  assert.deepEqual(names('billing'), []);
  assert.deepEqual(names('billing', 60), ['billing', 'fix-flaky-tests'], 'one that is not new says what is new in it');
  assert.deepEqual(names('checkout'), ['checkout']);
});

test('the bars: nine weeks, fourteen for 90 days, and as many as it takes to show a week', () => {
  const { bars } = tell(usage);
  assert.deepEqual(
    [bars.weeks.length, bars.weeks[0], bars.values.at(-1), bars.running, bars.at],
    [9, '2026-10-26', 910, true, null],
  );
  assert.deepEqual([bars.parts.names, bars.parts.runs[3]], [['People', 'Routines'], 87]);
  assert.deepEqual(bars.mark, { index: 4, day: '2026-11-26' });
  assert.deepEqual(bars.say, [3, 7], 'the week before the change, and the last one that is over');
  assert.deepEqual(
    [barWords(bars, 6), barWords(bars, 7), barWords(bars, 8)],
    [
      { when: '7 – 13 Dec', text: '$1,038', parts: ['$763', '$275'] },
      { when: 'Last week', text: '$1,062', parts: ['$776', '$286'] },
      { when: 'This week so far', text: '$910', parts: ['$727', '$183'] },
    ],
  );
  const long = tell(usage, { world: worldOf({ days: 90 }) }).bars;
  assert.deepEqual([long.weeks.length, long.mark.index, long.say], [14, 9, [8, 12]]);
  // On a week the bars stay; the period one came from says how many there are; an older week brings the ones up to it.
  const at1 = (week, o) => {
    const b = tell(usage, { world: weekOf(week, '', {}), week, ...o }).bars;
    return [b.weeks.length, b.at];
  };
  assert.deepEqual(
    [at1('2026-11-16'), at1('2026-11-16', { days: 90 }), at1('2026-10-05')],
    [
      [9, 3],
      [14, 8],
      [12, 0],
    ],
  );
  // The change in the last week that is over, or in the running one: one amount.
  const day = (d) => tell(usage, { weeks: shifts({ ...SINCE, day: d }) }).bars;
  assert.deepEqual([day('2026-12-16').say, day('2026-12-22').say], [[7], [7]]);
  assert.deepEqual([day('2026-10-01').mark, day('2026-10-01').say], [null, []], 'before the period: in dollars a week');
  // A week before the change says nothing of it, and its bars stand as before: only the amounts and the day of the change are not of that week.
  const early = tell(usage, { world: weekOf('2026-11-16', '', {}), week: '2026-11-16' });
  assert.deepEqual([early.cause, early.bars.mark, early.bars.say], [null, null, []]);
  assert.deepEqual(early.bars.parts.runs, bars.parts.runs, 'the part of the routines stays in every bar');
  // No routine, no second colour; the routines are never more than the bar.
  const none = tell(at('project', 'mobile-app')).bars;
  assert.deepEqual([none.parts, none.mark, none.say], [null, null, []]);
  const more = weeksOf();
  more.things[3].w = more.things[3].w.map((v) => v * 9);
  const b = tell(usage, { weeks: more }).bars;
  assert.ok(b.parts.runs.every((v, i) => v <= b.values[i]));
  assert.deepEqual(tell(usage, { weeks: weeksOf({ part: more.weeks.map((_, i) => i < 7) }) }).bars.part, [
    true,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);
  // A computer that came later worked in checkout and nowhere else: only there its first weeks are pale, and none of them has an amount to compare.
  const came = weeksOf({ part: more.weeks.map((_, i) => i < 9) });
  came.things.find((t) => t.name === 'checkout').late = true;
  const pale = (node) => {
    const { part, say } = tell(node, { weeks: came }).bars;
    return [part.filter(Boolean).length, say];
  };
  assert.deepEqual([usage, at('project', 'checkout'), at('project', 'data-pipeline'), at('person', 'sara')].map(pale), [
    [4, [7]],
    [4, [7]],
    [0, []],
    [0, []],
  ]);
  assert.equal(tell(at('skill', 'fix-flaky-tests')).bars, null, 'nothing is known of it week by week');
  assert.equal(barWords(tell(at('server', 'github')).bars, 6).text, '910 calls');
});

test('the parts of a bar are people and routines, whatever the cause is, and add up to the sum over them', () => {
  const dollarsOf = (s) => Number(s.replace(/[$,]/g, ''));
  const world = worldOf();
  world.things.find((t) => t.uid === 'u1').byItself = { now: 1296, before: 440, top: null };
  const alone = worldOf({ things: world.things.filter((t) => t.kind !== 'person' || t.uid === 'u1') });
  const sara = { kind: 'person', name: 'sara', uid: 'u1' };
  const said = (node, o) => {
    const { parts, values } = tell(node, { world, ...o }).bars;
    values.forEach((v, i) => {
      const [own, runs] = partWords(v, parts.runs[i]).map(dollarsOf);
      assert.equal(own + runs, dollarsOf(fmt(v, 'usd')), `week ${i}`);
    });
    return [parts.names[0], ...partWords(parts.now.all, parts.now.runs)];
  };
  assert.deepEqual(said(usage), ['People', '$3,322', '$1,278'], 'of $4,600');
  assert.deepEqual(said(at('project', 'checkout')), ['People', '$890', '$1,214'], 'of $2,104');
  assert.deepEqual(said(sara, { me: 'u2' }), ['Own work', '$514', '$1,296'], 'of $1,810, among others');
  assert.deepEqual(said(sara, { me: 'u1', world: alone }), ['Own work', '$3,322', '$1,278'], 'alone the whole of it');
  // Whoever is alone in a week of a team is not alone in the team.
  const weeks = weeksOf();
  weeks.things.push({ kind: 'person', name: 'adam', uid: 'u2', unit: 'usd', w: weeks.total.map(() => 100) });
  assert.equal(said(usage, { world: alone, weeks, me: 'u1' })[0], 'People');
  const p = tell(at('project', 'mobile-app'), { world, me: 'u1' });
  assert.equal(p.bars.parts, null, 'a project without routines');
  assert.equal(tell(at('routine', 'nightly-review')).bars.parts, null, 'a routine keeps its own colour');
  assert.deepEqual(
    [partWords(8561, 51.37), partWords(8561, 0.4), partWords(64.2, 3.333), partWords(20, 20), partWords(0, 0)],
    [
      ['$8,510', '$51'],
      ['$8,561', '$0.40'],
      ['$60.87', '$3.33'],
      ['$0', '$20.00'],
      ['$0', '$0'],
    ],
  );
});

test('what is counted has the same line and the same bars', () => {
  assert.deepEqual(sumWords(6253, 4918, 'failed'), ['+1,335', 'was 4,918']);
  assert.deepEqual(sumWords(50, 80, 'answers'), ['\u221230', 'was 80']);
  assert.deepEqual(sumWords(100, 98, 'failed'), ['', 'About the same, was 98']);
  // Each in its own unit, so that the three figures add up: 274 h, +52 h, was 222 h, though it is 52.5 h more.
  assert.deepEqual(sumWords(16452, 13300, 'minutes'), ['+52 h', 'was 222 h']);
  assert.deepEqual([fmt(16452, 'minutes'), fmt(13300, 'minutes'), 274 - 222], ['274 h', '222 h', 52]);
  assert.deepEqual(sumWords(210, 126, 'minutes'), ['+84 min', 'was 2.1 h'], 'under ten hours a tenth of one counts');
  assert.deepEqual(sumWords(39900, 30100, 'tokens'), ['+9.8K', 'was 30.1K']);
  assert.deepEqual(
    [sumWords(5, 0, 'failed'), sumWords(5, NaN, 'failed'), sumWords(5, null, 'failed')],
    [
      ['', 'none before'],
      ['', ''],
      ['', ''],
    ],
  );
  const { weeks } = weeksOf();
  const all = { weeks, values: weeks.map((_, i) => i), running: true };
  const o = { unit: 'failed', tone: 'project' };
  const bars = countedBars(all, o);
  assert.deepEqual([bars.weeks.length, bars.values.at(-1), bars.at, bars.running], [9, weeks.length - 1, null, true]);
  assert.equal(barWords(bars, 6).text, `${weeks.length - 3} failed`);
  assert.equal(countedBars(all, { ...o, days: 90 }).weeks.length, weeks.length);
  assert.equal(countedBars(all, { ...o, week: weeks[1] }).at, 0, 'a week before them brings the ones up to it');
  assert.equal(countedBars({ weeks: [], values: [], running: false }, o), null);
  assert.equal(countedBars({ ...all, values: weeks.map(() => 0) }, o), null);
});

test('nothing is said that is not known, and nothing broken, wherever one stands', () => {
  assert.deepEqual(tell(usage, { world: null, weeks: null }).line, ['', '']);
  assert.deepEqual(
    said(usage, { weeks: null }),
    ['+$794 was $3,806', ''],
    'the cause waits for the weeks: a cut could undo it',
  );
  assert.deepEqual(
    [tell(usage, { world: null }).cause?.first, tell(usage, { world: null }).bars.weeks.length],
    ['$288 a week, was $93', 9],
  );
  assert.deepEqual(said(at('skill', 'not-there')), ['', '']);
  const empty = worldOf({ totals: { cost: { now: 0, before: 0 } }, things: [] });
  assert.deepEqual(
    said(usage, { world: empty, weeks: weeksOf({ total: Array(14).fill(0), things: [], shifts: [] }) }),
    ['', ''],
  );
  const kinds = [
    usage,
    ...worldOf().things.map((t) => at(t.kind, t.name)),
    { kind: 'group', of: 'skill', project: 'checkout' },
  ];
  const worlds = [
    worldOf(),
    indexWorld(worldOf()),
    firstMonth(),
    indexWorld(firstMonth()),
    empty,
    worldOf({ connected: null, before: null }),
  ];
  const weeks = [
    weeksOf(),
    shifts(CUT),
    shifts(STOPPED),
    shifts(BEGUN),
    firstWeeks(),
    firstWeeks({}, 1),
    firstWeeks({}, 2),
  ];
  let n = 0;
  for (const node of kinds)
    for (const world of worlds)
      for (const w of weeks)
        for (const week of [null, '2026-12-14', '2026-12-21', '2026-10-05']) {
          const kept = JSON.stringify([world, w]);
          const s = story(node, { world, weeks: w, week, me: 'u1' });
          assert.equal(JSON.stringify([world, w]), kept, 'what it was given stays as it was');
          const text = JSON.stringify(lines(s));
          assert.doesNotMatch(text, /NaN|undefined|null|Infinity|\[object|  |, ,|–"/, `${node.name} ${text}`);
          if (s.cause) assert.ok(['routine', 'skill', 'project'].includes(s.cause.kind));
          if (!world.before) assert.deepEqual([s.delta, s.was, s.same], [null, null, false]);
          n += 1;
        }
  assert.ok(n > 2000);
});

test('a routine that ran away this week has no rhythm of the week before: its runs are said', () => {
  const tellOf = (now, was = 1) => {
    const name = 'bump-deps';
    const bump = thing('routine', name, { 1: row(459, 0, 144) }, { state: 'ok' });
    const world = firstMonth({ things: [...worldOf().things.filter((t) => t.kind !== 'routine'), bump] });
    const weeks = shifts();
    const w = [...EACH(6), 417];
    weeks.things.push({ kind: 'routine', name, w, in: { 1: w }, runs: [...EACH(was), now] });
    const [own, project] = [at('routine', name, 'mobile-app'), at('project', 'mobile-app')];
    return [story(own, { world, weeks }).own, causeWords(story(project, { world, weeks }).cause)];
  };
  assert.deepEqual(tellOf(137), ['Ran 137 times this week, was 1', 'bump-deps $459, ran 137 times this week, was 1']);
  assert.deepEqual(tellOf(1), ['Once a week', 'bump-deps $459, once a week']);
  assert.deepEqual(tellOf(12, 7), ['Once a day', 'bump-deps $459, once a day'], 'a few more are no news');
});
