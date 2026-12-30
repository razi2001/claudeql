// Charts: what they say and where they put it, worked out without a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ticksFor,
  axisFor,
  hourTicks,
  fillTimes,
  lastData,
  staleSince,
  splitSeries,
  timeSpec,
  chartPlan,
  chartSvg,
  readAt,
  fmtDay,
  fmtWeekday,
  fmtHour,
  fmtHourLong,
  dateWords,
  fmtShort,
  fmtMoney,
} from '../web/chart.mjs';

const hours = (day, n = 24) => Array.from({ length: n }, (_, h) => `${day}T${String(h).padStart(2, '0')}`);
const week = ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
const noTwins = (labels) => labels.every((l, i) => i === 0 || l !== labels[i - 1]);

test('dates and hours are written in English, whatever the language of the machine', () => {
  assert.equal(fmtDay('2026-12-17'), '17 Dec');
  assert.equal(fmtDay('2026-02-09T14'), '9 Feb');
  assert.equal(fmtWeekday('2026-12-15'), 'Tue 15');
  assert.equal(fmtWeekday('2026-12-14T00'), 'Mon 14');
  assert.equal(fmtHour('2026-12-17T09'), '09:00');
  assert.equal(fmtHourLong('2026-12-17T14'), 'Thu 17 Dec · 14:00');
  assert.equal(dateWords('2026-08-01'), '1 Aug');
  // A moment is read in the time of the machine: noon is the same day everywhere a person works.
  assert.equal(dateWords(new Date(2026, 4, 3, 12).toISOString()), '3 May');
  assert.equal(dateWords('not a date'), '');
  assert.equal(fmtDay(''), '');
});

test('numbers have one short form: tokens and counts in K, M, B, dollars with cents until they reach a hundred', () => {
  assert.deepEqual([0, 7, 950, 2800, 12400, 124000, 999999, 1500000, 8130000000, 12300000000].map(fmtShort), [
    '0',
    '7',
    '950',
    '2.8K',
    '12.4K',
    '124K',
    '1M',
    '1.5M',
    '8.13B',
    '12.3B',
  ]);
  assert.equal(fmtShort(null), '–');
  assert.deepEqual([0, 0.42, 12.4, 99.5, 1240, 1240.6].map(fmtMoney), [
    '$0.00',
    '$0.42',
    '$12.40',
    '$99.50',
    '$1,240',
    '$1,241',
  ]);
  assert.equal(fmtMoney(0.002), '<$0.01', 'a fraction of a cent is not nothing');
  assert.equal(fmtMoney(null), '–');
});

test('the value axis is as precise as its step, and never says the same thing twice', () => {
  // The chart that read $0.00, $0.01, $0.01, $0.01.
  assert.deepEqual(axisFor(0.012, 'usd').labels, ['$0.000', '$0.005', '$0.010', '$0.015']);
  assert.deepEqual(axisFor(0.03, 'usd').labels, ['$0.00', '$0.01', '$0.02', '$0.03']);
  assert.deepEqual(axisFor(1.7, 'usd').labels, ['$0.00', '$0.50', '$1.00', '$1.50', '$2.00']);
  assert.deepEqual(axisFor(97.96, 'usd').labels, ['$0', '$25', '$50', '$75', '$100']);
  assert.deepEqual(axisFor(1240, 'usd').labels, ['$0', '$500', '$1,000', '$1,500']);
  assert.deepEqual(axisFor(2800, 'tokens').labels, ['0', '1K', '2K', '3K']);
  assert.deepEqual(axisFor(9000, 'tokens').labels, ['0', '2.5K', '5K', '7.5K', '10K']);
  assert.deepEqual(axisFor(8130000000, 'tokens').labels, ['0', '2.5B', '5B', '7.5B', '10B']);
  // What is counted has no half: two sessions do not make a tick at 0.5.
  assert.deepEqual(axisFor(2, 'count'), { ticks: [0, 1, 2], labels: ['0', '1', '2'] });
  assert.deepEqual(axisFor(1, 'count').labels, ['0', '1']);
  assert.deepEqual(axisFor(45, 'minutes').labels, ['0 min', '20 min', '40 min', '60 min']);
  assert.deepEqual(axisFor(300, 'minutes'), { ticks: [0, 120, 240, 360], labels: ['0 h', '2 h', '4 h', '6 h'] });
  assert.deepEqual(axisFor(100, 'minutes').labels, ['0 h', '0.5 h', '1 h', '1.5 h', '2 h']);
  assert.deepEqual(axisFor(40, 'seconds').labels, ['0 s', '10 s', '20 s', '30 s', '40 s']);
  for (const unit of ['usd', 'tokens', 'count', 'minutes', 'seconds']) {
    for (const max of [
      0, 0.0004, 0.004, 0.011, 0.07, 0.3, 1, 3, 7, 12, 89, 91, 140, 999, 1001, 5399, 5400, 86000, 1234567, 98765432,
      8130000000,
    ]) {
      const a = axisFor(max, unit);
      assert.ok(noTwins(a.labels), `${unit} ${max}: ${a.labels.join(' ')}`);
      assert.equal(a.ticks.length, a.labels.length);
      assert.ok(a.ticks[a.ticks.length - 1] >= max, `${unit} ${max}: the top tick holds the biggest value`);
      assert.ok(a.ticks.length >= 2 && a.ticks.length <= 7);
    }
  }
  assert.deepEqual(ticksFor(300), [0, 100, 200, 300]);
  assert.deepEqual(ticksFor(0.3, 4, true), [0, 1]);
});

test('ticks under a chart by the hour: every few hours for a day, one a day at midnight for a week', () => {
  const day = hours('2026-12-17');
  assert.deepEqual(
    hourTicks(day, 8).map((t) => t.label),
    ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'],
  );
  assert.deepEqual(
    hourTicks(day, 8).map((t) => t.i),
    [0, 3, 6, 9, 12, 15, 18, 21],
  );
  assert.deepEqual(
    hourTicks(day, 6).map((t) => t.label),
    ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'],
  );
  assert.deepEqual(
    hourTicks(day, 20).map((t) => t.i),
    [0, 3, 6, 9, 12, 15, 18, 21],
    'never closer than three hours',
  );
  assert.deepEqual(
    hourTicks(day, 3).map((t) => t.label),
    ['00:00', '12:00'],
  );
  // Two days: midnight of the second day says which day it is.
  assert.deepEqual(
    hourTicks([...hours('2026-12-16'), ...hours('2026-12-17')], 8).map((t) => t.label),
    ['Wed 16', '06:00', '12:00', '18:00', 'Thu 17', '06:00', '12:00', '18:00'],
  );
  // 168 hours.
  const seven = week.flatMap((d) => hours(d));
  assert.equal(seven.length, 168);
  assert.deepEqual(
    hourTicks(seven, 12),
    week.map((d, k) => ({ i: k * 24, label: fmtWeekday(d) })),
  );
  assert.deepEqual(
    hourTicks(seven, 12).map((t) => t.label),
    ['Fri 11', 'Sat 12', 'Sun 13', 'Mon 14', 'Tue 15', 'Wed 16', 'Thu 17'],
  );
  // No room for seven: every other day, the last one kept.
  assert.deepEqual(
    hourTicks(seven, 4).map((t) => t.label),
    ['Fri 11', 'Sun 13', 'Tue 15', 'Thu 17'],
  );
});

test('a period has every step: days up to now, hours up to the end of the last day, weeks between the first and the last', () => {
  assert.deepEqual(
    fillTimes(['2026-12-12', '2026-12-15'], { grain: 'day', from: '2026-12-11', now: '2026-12-17' }),
    week,
  );
  assert.deepEqual(fillTimes([], { grain: 'day', from: '2026-12-16', now: '2026-12-17' }), [
    '2026-12-16',
    '2026-12-17',
  ]);
  // A machine ahead of the server has sent tomorrow: it is kept.
  assert.equal(fillTimes(['2026-12-18'], { grain: 'day', from: '2026-12-17', now: '2026-12-17' }).length, 2);
  assert.deepEqual(
    fillTimes(['2026-12-17T09'], { grain: 'hour', from: '2026-12-17', now: '2026-12-17T10' }),
    hours('2026-12-17'),
  );
  assert.equal(fillTimes(['2026-12-12T09'], { grain: 'hour', from: '2026-12-11', now: '2026-12-17T10' }).length, 168);
  assert.deepEqual(fillTimes(['2026-11-30', '2026-12-14'], { grain: 'week', from: '2026-12-03', now: '2026-12-17' }), [
    '2026-11-30',
    '2026-12-07',
    '2026-12-14',
  ]);
  assert.deepEqual(fillTimes(['2026-02-28', '2026-03-01'], { grain: 'day' }), ['2026-02-28', '2026-03-01']);
});

test('empty time at the end is not zero: the line stops at the last step with data, and zeros in between stay', () => {
  assert.equal(lastData([{ values: [0, 3, 0, 2, 0, 0] }]), 3);
  assert.equal(
    lastData([{ values: [1, 0, 0, 0] }, { values: [0, 0, 4, 0] }]),
    2,
    'the last step where any series has data',
  );
  assert.equal(lastData([{ values: [0, 0] }]), -1);
  assert.equal(staleSince('2026-12-09', '2026-12-17'), '2026-12-09');
  assert.equal(staleSince('2026-12-16', '2026-12-17'), null, 'yesterday is not old');
  assert.equal(staleSince('2026-12-15', '2026-12-17'), '2026-12-15');
  assert.equal(staleSince('2026-12-14T22', '2026-12-17T03'), '2026-12-14');
  assert.equal(staleSince('2026-12-16T01', '2026-12-17T23'), null);

  const data = {
    from: '2026-12-11',
    columns: [
      { key: 'day', label: 'Day', type: 'split', time: true },
      { key: 'cost', label: 'Cost', type: 'measure', unit: 'usd' },
    ],
    rows: week.map((day, i) => ({ day, cost: [2, 0, 4, 1, 0, 0, 0][i] })),
  };
  const now = Date.parse('2026-12-17T10:00:00Z');
  const spec = timeSpec(data, 'line', { now });
  assert.deepEqual(spec.series, [{ name: 'Cost', values: [2, 0, 4, 1, 0, 0, 0], tone: 0 }]);
  assert.deepEqual([spec.grain, spec.unit, spec.bars, spec.stale], ['day', 'usd', false, '2026-12-14']);
  const plan = chartPlan(spec, 600);
  assert.equal(plan.end, 3);
  const svg = chartSvg(spec, 600, plan);
  const line = /<path class="tc-line tc-s0" d="([^"]+)"/.exec(svg)[1];
  assert.equal(
    line.split('L').length,
    4,
    'four points: the zero of the 12th is drawn, the three empty days at the end are not',
  );
  assert.ok(svg.includes(`cx="${plan.x(3).toFixed(1)}"`), 'the dot marks the last day with data');
  assert.deepEqual(plan.hover, ['11 Dec', '12 Dec', '13 Dec', '14 Dec', '15 Dec', '16 Dec', '17 Dec']);
  assert.deepEqual(
    readAt(plan, 1),
    [{ name: 'Cost', tone: 0, value: 0 }],
    'a zero between two days with data is a zero',
  );
  assert.deepEqual(readAt(plan, 5), [], 'nothing to read where nothing was reported');
  // Data up to yesterday is not stale, and bars draw nothing for an empty step either.
  const fresh = timeSpec({ ...data, rows: data.rows.map((r, i) => (i === 5 ? { ...r, cost: 3 } : r)) }, 'bars', {
    now,
  });
  assert.equal(fresh.stale, null);
  assert.equal((chartSvg(fresh, 600).match(/class="tc-bar"/g) ?? []).length, 4);
  // known: the workspace has data to the 16th, so this thing had nothing on the 15th and 16th. The line goes on at zero to there.
  const idle = timeSpec(data, 'line', { now, known: '2026-12-16' });
  assert.deepEqual([idle.stale, idle.end, chartPlan(idle, 600).end], [null, 5, 5]);
  assert.deepEqual(readAt(chartPlan(idle, 600), 5), [{ name: 'Cost', tone: 0, value: 0 }]);
  assert.equal(
    timeSpec({ ...data, rows: [] }, 'line', { now, known: '2026-12-16' }).end,
    undefined,
    'a thing with no data at all is still empty',
  );
});

test('a chart of a week that is over ends with its Sunday: the days after it are no zeros', () => {
  const columns = [
    { key: 'day', label: 'Day', type: 'split', time: true },
    { key: 'cost', label: 'Cost', type: 'measure', unit: 'usd' },
  ];
  const week = ['14', '15', '16', '17', '18', '19', '20'].map((d) => `2026-12-${d}`);
  const data = { from: week[0], days: 7, columns, rows: week.slice(0, 6).map((day) => ({ day, cost: 5 })) };
  const now = Date.parse('2026-12-25T10:00:00Z');
  // The company has data up to today, so a day of that week with nothing in it is a true zero.
  const spec = timeSpec(data, 'bars', { now, known: '2026-12-25' });
  assert.deepEqual(spec.times, week);
  assert.deepEqual([spec.end, spec.stale, spec.partial], [6, null, undefined]);
  assert.deepEqual(readAt(chartPlan(spec, 600), 6), [{ name: 'Cost', tone: 0, value: 0 }]);
  // The running week, and the last seven days, go on to today.
  const running = { ...data, from: '2026-12-21', rows: [{ day: '2026-12-22', cost: 5 }] };
  assert.equal(timeSpec(running, 'bars', { now }).times.at(-1), '2026-12-25');
  assert.equal(timeSpec({ ...data, from: '2026-12-19' }, 'bars', { now }).times.at(-1), '2026-12-25');
  const hourly = { ...data, columns: [{ ...columns[0], key: 'hour' }, columns[1]], rows: [] };
  assert.equal(timeSpec(hourly, 'line', { now }).times.at(-1), '2026-12-20T23');
});

test('a chart by the hour reads its hours, and keeps the whole day on its axis', () => {
  const data = {
    from: '2026-12-17',
    hourly: true,
    columns: [
      { key: 'hour', label: 'Hour', type: 'split', time: true },
      { key: 'tokens', label: 'Tokens', type: 'measure', unit: 'tokens' },
    ],
    rows: hours('2026-12-17', 11).map((hour, h) => ({ hour, tokens: h === 9 ? 2800 : h === 3 ? 1200 : 0 })),
  };
  const spec = timeSpec(data, 'line', { now: Date.parse('2026-12-17T10:20:00Z') });
  assert.equal(spec.times.length, 24);
  assert.equal(spec.grain, 'hour');
  const plan = chartPlan(spec, 720);
  assert.equal(plan.end, 9);
  assert.equal(plan.hover[14], 'Thu 17 Dec · 14:00');
  assert.deepEqual(
    plan.xticks.map((t) => t.label),
    ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'],
  );
  assert.deepEqual(plan.axis.labels, ['0', '1K', '2K', '3K']);
  assert.equal(spec.stale, null);
});

test('two splits show both: one series per value, six at most, the rest folded into Other', () => {
  const times = ['2026-12-16', '2026-12-17'];
  const rows = [];
  ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].forEach((project, k) => {
    rows.push({ day: times[0], project, cost: 8 - k }, { day: times[1], project, cost: 1 });
  });
  const s = splitSeries(rows, { time: 'day', other: 'project', measure: 'cost', times });
  assert.deepEqual(
    s.map((x) => [x.name, x.tone]),
    [
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
      ['e', 4],
      ['Other', 'o'],
    ],
  );
  assert.deepEqual(s[0].values, [8, 1]);
  assert.deepEqual(s[5].values, [3 + 2 + 1, 3], 'f, g and h together');
  // Six fit as they are; a name can be rewritten for the reader.
  const six = splitSeries(
    rows.filter((r) => r.project < 'g'),
    { time: 'day', other: 'project', measure: 'cost', times, label: (v) => v.toUpperCase() },
  );
  assert.deepEqual(
    six.map((x) => [x.name, x.tone]),
    [
      ['A', 0],
      ['B', 1],
      ['C', 2],
      ['D', 3],
      ['E', 4],
      ['F', 5],
    ],
  );
  assert.deepEqual(
    splitSeries(rows, { time: 'day', other: 'project', measure: 'cost', times, max: 3 }).map((x) => x.name),
    ['a', 'b', 'Other'],
  );

  const data = {
    from: '2026-12-16',
    columns: [
      { key: 'day', label: 'Day', type: 'split', time: true },
      { key: 'project', label: 'Project', type: 'split' },
      { key: 'cost', label: 'Cost', type: 'measure', unit: 'usd' },
    ],
    rows: rows.filter((r) => r.project < 'd'),
  };
  const now = Date.parse('2026-12-17T10:00:00Z');
  const bars = timeSpec(data, 'bars', { now });
  const plan = chartPlan(bars, 600);
  assert.equal(plan.stacked, true);
  assert.deepEqual(plan.axis.labels, ['$0', '$10', '$20', '$30'], 'the axis holds the whole stack: 8 + 7 + 6');
  const svg = chartSvg(bars, 600, plan);
  assert.equal((svg.match(/class="tc-bar tc-f\d( tc-part)?"/g) ?? []).length, 6, 'three pieces a day');
  assert.deepEqual(
    [...svg.matchAll(/tc-part" data-i="(\d)"/g)].map((m) => m[1]),
    ['1', '1', '1'],
    'today is not over: its pieces are pale, those of yesterday are not',
  );
  assert.deepEqual(
    [...svg.matchAll(/class="tc-bar tc-f(\d)" data-i="0"/g)].map((m) => m[1]),
    ['0', '1', '2'],
    'in the order of the colours, from the baseline up',
  );
  // Largest first under the pointer.
  assert.deepEqual(
    readAt(plan, 0).map((r) => [r.name, r.value]),
    [
      ['a', 8],
      ['b', 7],
      ['c', 6],
    ],
  );
  // A line block draws a line each, and its axis holds the biggest single value.
  const lines = timeSpec(data, 'line', { now });
  assert.equal(chartPlan(lines, 600).stacked, false);
  assert.deepEqual(chartPlan(lines, 600).axis.labels, ['$0', '$2', '$4', '$6', '$8']);
  assert.equal(
    (chartSvg(lines, 600).match(/class="tc-line tc-s\d tc-part"/g) ?? []).length,
    3,
    'a line each, pale into today',
  );
  const three = timeSpec({ ...data, from: '2026-12-15' }, 'line', { now });
  assert.equal((chartSvg(three, 600).match(/class="tc-line tc-s\d"/g) ?? []).length, 3, 'whole days are drawn whole');
  const paths = [...chartSvg(three, 600).matchAll(/class="tc-line tc-s0( tc-part)?" d="([^"]+)"/g)];
  assert.deepEqual(
    paths.map((m) => [Boolean(m[1]), m[2].split('L').length]),
    [
      [false, 2],
      [true, 2],
    ],
    'the two parts share the point of yesterday',
  );
  // A name is text in the SVG, never markup.
  assert.ok(
    chartSvg({ ...lines, series: [{ name: '<b>"x"</b>', values: [1, 2] }] }, 600).includes(
      'aria-label="&lt;b&gt;&quot;x&quot;&lt;/b&gt; from 16 Dec to 17 Dec"',
    ),
  );
});

test('the older form of a chart still draws: labels as they are, every step', () => {
  const spec = {
    labels: ['Mon', 'Tue', 'Wed'],
    bars: false,
    fmt: (v) => `${v} runs`,
    series: [{ name: 'Runs', values: [3, 1, 0] }],
  };
  const plan = chartPlan(spec, 400);
  assert.equal(plan.end, 2, 'nothing is cut');
  assert.deepEqual(plan.axis.labels, ['0 runs', '1 runs', '2 runs', '3 runs']);
  assert.deepEqual(plan.hover, ['Mon', 'Tue', 'Wed']);
  assert.ok(chartSvg(spec, 400, plan).includes('>Wed</text>'));
  // A formatter that rounds two ticks to the same words loses the second.
  assert.ok(
    noTwins(
      chartPlan(
        { ...spec, fmt: (v) => `$${v.toFixed(2)}`, series: [{ name: 'Cost', values: [0.012, 0.004, 0.001] }] },
        400,
      ).axis.labels,
    ),
  );
});
