// The weeks as bars (web/week-bars.mjs): what they hold, what gives way when it gets narrow, and where the keys lead. The rest of it needs a browser.
import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { giveWay, keyTo, weekBars } from '../web/week-bars.mjs';
import { barSource, barWords, story } from '../web/story.mjs';
import { stripTags } from '../web/compare.mjs';
import { evolutionIn, thingTable } from '../web/rank.mjs';
import { indexWorld } from '../web/world.mjs';
import { setLastDay } from '../web/period.mjs';
import { row, thing, worldOf, weeksOf, weekOf } from './small-story.mjs';

// The made-up company stands on its own day, whenever this runs.
before(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 12) });
  setLastDay('2026-12-25');
});
after(() => {
  setLastDay('');
  mock.timers.reset();
});

const usage = { id: 'usage', kind: 'region' };
const tell = (node, o = {}) => story(node, { world: worldOf(), weeks: weeksOf(), ...o }).bars;
/** The columns of a drawing: their classes, and each height in it. */
const columns = (html) =>
  html
    .split('<span class="wb-c')
    .slice(1)
    .map((c) => ({
      cls: c.slice(0, c.indexOf('"')).trim(),
      heights: [...c.matchAll(/height="([\d.]+)%"/g)].map((m) => Number(m[1])),
      words: [...c.matchAll(/<small class="wb-x([^"]*)">(.*?)<\/small>/g)].map((m) => [m[1].trim(), stripTags(m[2])]),
      sum: /<b class="wb-v">(.*?)<\/b>/.exec(c)[1],
    }));

test('nine bars from zero, the highest fills the height, the routines on top in their own colour', () => {
  const html = weekBars(tell(usage));
  const all = columns(html);
  assert.equal(all.length, 9);
  assert.match(html, /^<div class="wb wb-note wb-n9 wb-two k-project"/);
  const high = all.map((c) => c.heights.reduce((a, b) => a + b, 0));
  assert.ok(Math.abs(Math.max(...high) - 100) < 0.02, `${high}`);
  assert.ok(Math.abs(high[0] - (829 / 1062) * 100) < 0.02);
  assert.match(html, /class="wb-t k-routine"/);
  assert.deepEqual(all.at(-1).cls, 'run', 'the running week');
  assert.deepEqual(
    all.map((c) => c.words.find(([cls]) => cls !== 'wb-on')?.[1] ?? ''),
    ['26 Oct', '', '', '', '26 Nov', '', '', '', 'this week so far'],
  );
  assert.ok(!/ style=/.test(html), 'the content policy allows no inline style');
  assert.match(html, /role="slider" tabindex="0" aria-label="Cost each week"/);
});

test('a week with nothing keeps its place; where routines are all of it there is no second part', () => {
  const [a, b] = columns(
    weekBars({
      weeks: ['2026-11-30', '2026-12-07', '2026-12-14'],
      values: [0, 40, 12],
      running: true,
      parts: { names: ['People', 'Routines'], runs: [0, 40, 3], now: null, week: null },
    }),
  );
  assert.deepEqual([a.heights, b.heights], [[0], [100]]);
});

test('on a week its bar stands out, with its amount and its days, and the way back is there', () => {
  const things = [thing('routine', 'nightly-review', { 0: row(275, 299, 167, 168) })];
  const html = weekBars(
    tell(usage, { world: weekOf('2026-12-07', '2026-12-13', null, { things }), week: '2026-12-07' }),
  );
  const all = columns(html);
  assert.equal(
    all.findIndex((c) => /\bat\b/.test(c.cls)),
    6,
  );
  assert.deepEqual([all[6].sum, all[6].words.at(-1)], ['$1,038', ['wb-on', '7 – 13 Dec']]);
  assert.match(html, /class="wb-back">Back to 30 days</);
  assert.match(html, /aria-valuenow="6" aria-valuetext="7 – 13 Dec, \$1,038: people \$763, routines \$275"/);
  assert.match(weekBars(tell(usage)), /class="wb-back" hidden></);
});

test('every colour in the bars has its name in the legend, and every name its colour', () => {
  const bars = tell(usage);
  const of = (html) => {
    const [key] = /<div class="wb-key".*?<\/div>/.exec(html) ?? [''];
    const tones = (x) => [...new Set([...x.matchAll(/k-(project|routine)/g)].map((m) => m[1]))].sort();
    return { legend: tones(key), drawn: tones(html.slice(html.indexOf('class="wb-in"'))), words: stripTags(key) };
  };
  const two = of(weekBars(bars));
  assert.deepEqual(
    [two.legend, two.drawn],
    [
      ['project', 'routine'],
      ['project', 'routine'],
    ],
  );
  assert.equal(two.words, 'People$3,322Routines$1,278');
  const all = of(weekBars({ ...bars, parts: { ...bars.parts, runs: bars.values, now: { all: 4600, runs: 4600 } } }));
  assert.deepEqual([all.legend, all.drawn, all.words], [['routine'], ['routine'], 'Routines$4,600']);
  const none = weekBars({ ...bars, parts: null });
  assert.ok(!/wb-key|wb-two/.test(none), 'one colour, no legend');
  assert.ok(!/wb-t"|wb-t k-/.test(none));
});

test('the bars keep off the line of a page for screen readers, and say only the parts there are', () => {
  const bars = tell(usage);
  const html = weekBars(bars);
  assert.ok(!html.includes('data-say'), 'the graph page writes its line into the first one (web/graph-page.mjs)');
  assert.match(html, /data-spoken="Last week, \$1,\d+: people \$\d+, routines \$\d+"/);
  const spoken = (o) => [...weekBars({ ...bars, ...o }).matchAll(/data-spoken="([^"]*)"/g)].map((m) => m[1]);
  const only = spoken({ parts: { ...bars.parts, runs: bars.values } });
  assert.ok(only.every((x) => !/people/.test(x)) && only.some((x) => /: routines \$/.test(x)));
  const values = bars.values.map((v, i) => (i === 1 ? 0 : v));
  const runs = bars.parts.runs.map((v, i) => (i === 1 ? 0 : v));
  assert.match(spoken({ values, parts: { ...bars.parts, runs } })[1], /, \$0$/);
});

test('while the figures of a week are on their way its legend has the parts of its bar', () => {
  const words = (o) => stripTags(/<div class="wb-key".*?<\/div>/.exec(weekBars({ ...tell(usage), ...o }))[0]);
  assert.equal(words({ at: 6 }), 'People$763Routines$275');
  const { parts } = tell(usage);
  assert.equal(
    words({ at: 6, parts: { ...parts, now: { all: 1038, runs: 274 }, week: '2026-12-07' } }),
    'People$764Routines$274',
  );
});

test('in a list bars alone, on the scale of the whole list; nothing where there is nothing, and a place that waits', () => {
  const html = weekBars(
    {
      weeks: ['2026-12-07', '2026-12-14', '2026-12-21'],
      part: [true, false, false],
      values: [10, 20, 5],
      running: true,
      peak: 40,
    },
    { size: 'list', tone: 'skill' },
  );
  assert.equal(
    html,
    '<span class="wb wb-list k-skill" aria-hidden="true"><svg class="part" height="25.00%" aria-hidden="true"></svg>' +
      '<svg class="" height="50.00%" aria-hidden="true"></svg><svg class="run" height="12.50%" aria-hidden="true"></svg></span>',
  );
  assert.deepEqual([weekBars(null), weekBars({ weeks: [], values: [] })], ['', '']);
  assert.equal(weekBars({ weeks: ['2026-12-21'], values: [5], running: true }), '', 'no week is over yet');
  assert.match(weekBars('wait'), /class="wb wb-note wb-wait"/);
  assert.match(weekBars('wait', { legend: true }), /class="wb wb-note wb-wait wb-two"/, 'with the room of the legend');
  assert.ok(!/NaN/.test(weekBars({ weeks: ['2026-12-14', '2026-12-21'], values: [0, 0], running: true })));
});

test('everything in them is escaped', () => {
  const bars = { ...tell(usage), parts: { ...tell(usage).parts, names: ['<b>"x', '<b>"x'] } };
  assert.ok(!/<b>"x/.test(weekBars(bars)));
});

test('what comes too close gives way: the running week gets short, then goes, then the first date', () => {
  const words = (day) => [
    { l: day - 20, r: day + 20 }, // the day of the change, under its bar
    { l: 300, r: 387, short: { l: 353, r: 387 } }, // this week so far
    { l: 0, r: 34 },
  ];
  assert.deepEqual(giveWay(words(190)), ['full', 'full', 'full']);
  assert.deepEqual(giveWay(words(275)), ['full', 'short', 'full']);
  assert.deepEqual(giveWay(words(330)), ['full', '', 'full']);
  assert.deepEqual(giveWay(words(60)), ['full', 'full', ''], 'the first Monday goes for the day of the change');
});

test('the keys go one week, from none to the last whole one, to the first and to the running one, and stop at the ends', () => {
  const to = (key, i) => keyTo(key, i, 9, 8);
  assert.deepEqual(
    [
      to('ArrowLeft', -1),
      to('ArrowRight', -1),
      to('ArrowLeft', 4),
      to('ArrowRight', 4),
      to('ArrowLeft', 0),
      to('ArrowRight', 8),
    ],
    [7, 7, 3, 5, 0, 8],
  );
  assert.deepEqual([to('Home', 4), to('End', 4), to('Escape', 4), to('a', 4)], [0, 8, null, null]);
});

test('a week in which nothing happened is no place to go to: the keys go over it', () => {
  const html = weekBars({
    weeks: ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'],
    values: [0, 40, 0, 12],
    running: true,
    at: 2,
  });
  assert.deepEqual(
    columns(html).map((c) => c.cls),
    ['none', '', 'at none', 'run'],
  );
  const any = (i) => ![0, 3, 7].includes(i);
  const to = (key, i) => keyTo(key, i, 9, 8, any);
  assert.deepEqual(
    [to('ArrowLeft', 4), to('ArrowRight', 2), to('ArrowLeft', 1), to('ArrowLeft', -1), to('ArrowRight', -1)],
    [2, 4, 1, 6, 6],
    'where there is no other one stays',
  );
  assert.deepEqual([to('Home', 5), to('End', 5), keyTo('End', 1, 3, 2, () => false)], [1, 8, 1]);
});

/** The months of the same company, as /api/app/months answers them: thirteen, the last one not over. */
const monthsOf = (n = 13) => {
  const all = Array.from({ length: 13 }, (_, i) => (i ? `2026-${String(i).padStart(2, '0')}` : '2025-12'));
  const cut = (list) => list.slice(13 - n);
  const w = cut(all.map((_, i) => 1000 + 100 * i));
  const runs = w.map((v) => v / 4);
  const things = [
    { kind: 'project', name: 'checkout', w },
    { kind: 'routine', name: 'nightly-review', w: runs, in: { 0: runs }, runs },
  ];
  return {
    by: 'month',
    weeks: cut(all),
    part: w.map(() => false),
    running: true,
    projects: ['checkout'],
    total: w,
    things,
  };
};
const yearly = (days, n) =>
  story(usage, { world: worldOf({ days: 365 }), weeks: { ...weeksOf(), months: monthsOf(n) }, days }).bars;

test('six and twelve months have a bar a month, the running one paler; three months keep their weeks', () => {
  const [half, year] = [yearly(180), yearly(365)];
  assert.deepEqual([half.by, half.weeks.length, half.weeks[0]], ['month', 7, '2026-06']);
  assert.deepEqual(
    [year.by, year.weeks.length, year.weeks[0]],
    ['month', 13, '2025-12'],
    'twelve whole ones and this one',
  );
  assert.equal(yearly(90).by, undefined);
  assert.ok(yearly(90).weeks.length <= 14);
  const html = weekBars(year);
  const all = columns(html);
  assert.match(html, /aria-label="Cost each month"/);
  assert.equal(all.at(-1).cls, 'run');
  assert.deepEqual(
    [all[0], all.at(-1)].map((c) => c.words.find(([cls]) => cls !== 'wb-on')[1]),
    ['Dec 2025', 'this month so far'],
  );
  assert.deepEqual(barWords(year, 11), { when: 'November', text: '$2,100', parts: ['$1,575', '$525'] });
  assert.equal(barWords(year, 12).when, 'This month so far');
  const nov = yearly('2026-11');
  assert.deepEqual(
    [nov.weeks[nov.at], nov.weeks.length],
    ['2026-11', 13],
    'on a month the year stays, and it is marked',
  );
});

test('with fewer than three whole months known, and until the months are there, no month is drawn', () => {
  assert.equal(yearly(365, 3).by, undefined);
  assert.equal(yearly(365, 4).by, 'month');
  assert.equal(barSource({ ...weeksOf(), months: 'wait' }, 365), null);
});

test('a list over a year says that its small bars are months', () => {
  const head = (period) => {
    const weeks = { ...weeksOf(), months: monthsOf() };
    const of = evolutionIn({ world: indexWorld(worldOf()), weeks, period });
    const row = { key: 'checkout', name: 'checkout', now: 2104, ...of('project', 'checkout') };
    return /class="rt-h-weeks"[^>]*>([^<]*)/.exec(thingTable([row], { kind: 'project' }))[1];
  };
  assert.deepEqual([head(30), head(365)], ['Each week', 'Each month']);
});
