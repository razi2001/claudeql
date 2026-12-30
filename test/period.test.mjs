// The period of the whole app: last week, 30 days, 3, 6 and 12 months, and the week or month of a bar. Its dates and words, what is kept, and how every address says it.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  PERIODS,
  byMonth,
  cameFrom,
  choiceOf,
  dayPlus,
  daysIn,
  daysOf,
  goWeek,
  inPeriod,
  isOver,
  isRunning,
  linkQuery,
  monthOf,
  monthPlus,
  mondayOf,
  offered,
  periodBefore,
  periodName,
  periodOf,
  periodParams,
  periodQuery,
  periodRange,
  periodWord,
  pickDays,
  savedDays,
  saveDays,
  setFirstDay,
  setLastDay,
  vsWords,
  weekOf,
  widest,
  withDays,
} from '../web/period.mjs';
import { filterBar, periodFilter } from '../web/filter-bar.mjs';

/** What a browser keeps, and an address. */
const box = (o = {}) => {
  const m = new Map(Object.entries(o));
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};
const LAST = '2026-12-14';
const THIS = '2026-12-21';
const OLD = '2026-12-07';

beforeEach(() => {
  // Noon of Friday 25 December 2026, wherever the test runs.
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 12).getTime() });
  saveDays(30, box()); // nothing left over from the test before
});
afterEach(() => {
  setLastDay('');
  setFirstDay('');
  mock.timers.reset();
});

test('a week is Monday to Sunday, by any of its days', () => {
  assert.deepEqual(['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-14'].map(mondayOf), [OLD, OLD, OLD, LAST]);
  assert.equal(mondayOf('2027-01-01'), '2026-12-28', 'over the end of a year');
  assert.equal(dayPlus('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(
    [weekOf('2026-12-10'), weekOf(30), weekOf(null), weekOf('2026-13-45'), weekOf('2026-02-30'), weekOf('week')],
    [OLD, null, null, null, null, null],
  );
  assert.deepEqual([daysIn(30), daysIn(1), daysIn(LAST), daysIn(THIS)], [30, 1, 7, 5]);
  assert.deepEqual([isRunning(THIS), isRunning(LAST), isRunning(30)], [true, false, false]);
  assert.deepEqual([isOver(THIS), isOver(LAST), isOver(30), isOver(1)], [false, true, false, false]);
});

test('its dates, and those of the time before; the running week has none', () => {
  assert.deepEqual(periodRange(LAST), {
    now: '14 – 20 Dec',
    before: '7 – 13 Dec',
    from: LAST,
    to: '2026-12-20',
    beforeFrom: OLD,
    beforeTo: '2026-12-13',
  });
  assert.deepEqual(periodRange(THIS), {
    now: '21 – 25 Dec',
    before: '',
    from: THIS,
    to: '2026-12-25',
    beforeFrom: null,
    beforeTo: null,
  });
  assert.equal(periodRange('2026-11-30').now, '30 Nov – 6 Dec');
  assert.equal(periodRange(30).now, '26 Nov – 25 Dec');
  // On a Sunday the week is whole; on a Monday it has one day.
  mock.timers.setTime(new Date(2026, 11, 27, 12).getTime());
  assert.deepEqual([periodRange(THIS).now, periodRange(THIS).before], ['21 – 27 Dec', '14 – 20 Dec']);
  mock.timers.setTime(new Date(2026, 11, 28, 0, 1).getTime());
  assert.deepEqual([choiceOf('last'), periodRange('2026-12-28').now], [THIS, '28 Dec'], 'a minute after midnight');
});

test('its words: one name for one thing', () => {
  const all = [LAST, THIS, OLD, 30, 90, 1];
  assert.deepEqual(all.map(periodName), ['Last week', 'This week', '7 – 13 Dec', '30 days', '3 months', 'Today']);
  assert.deepEqual(all.map(inPeriod), [
    'last week',
    'this week',
    'in the week 7 – 13 Dec',
    'in the last 30 days',
    'in the last 3 months',
    'today',
  ]);
  assert.deepEqual([OLD, 30, 1].map(vsWords), ['vs the week before', 'vs the 30 days before', 'vs yesterday']);
  assert.deepEqual([OLD, 30, 1].map(periodBefore), ['the week before', 'the 30 days before', 'the day before']);
});

test('the menu has last week, 30 days, 3, 6 and 12 months; the button also says the week of a bar', () => {
  assert.deepEqual(PERIODS, ['last', 30, 90, 180, 365]);
  const menu = [
    [LAST, 'Last week', '14 – 20 Dec'],
    [30, '30 days', '26 Nov – 25 Dec'],
    [90, '3 months', '27 Sep – 25 Dec'],
    [180, '6 months', '29 Jun – 25 Dec'],
    [365, '12 months', '26 Dec 2025 – 25 Dec 2026'],
  ];
  const said = (p) => {
    const f = periodFilter(p);
    assert.deepEqual(f.options, menu);
    return [f.short, f.dates, f.note];
  };
  assert.deepEqual(said(LAST), ['Last week', '14 – 20 Dec', 'vs 7 – 13 Dec']);
  assert.deepEqual(said(30), ['30 days', '26 Nov – 25 Dec', 'vs 27 Oct – 25 Nov']);
  assert.deepEqual(said(OLD), ['7 – 13 Dec', '', 'vs 30 Nov – 6 Dec'], 'its days are its name: they are said once');
  assert.deepEqual(said(THIS), ['This week', '21 – 25 Dec', 'so far']);
});

test('where fewer than 90 days are known the period says since when: 60 days never read as 90', () => {
  setFirstDay('2026-10-27');
  assert.deepEqual(
    [periodName(90), inPeriod(90), periodWord(90), daysOf(90)],
    ['Since 27 Oct', 'since 27 Oct', 'since 27 Oct', '60 days'],
  );
  assert.deepEqual([periodName(30), inPeriod(30), daysOf(30)], ['30 days', 'in the last 30 days', '30 days']);
  const f = periodFilter(90);
  assert.deepEqual(
    f.options.slice(1),
    [
      [30, '30 days', '26 Nov – 25 Dec'],
      [90, '3 months', 'since 27 Oct'],
      [180, '6 months', 'since 27 Oct', true],
      [365, '12 months', 'since 27 Oct', true],
    ],
    'every choice is there; one that would show the same days as a shorter one is grey',
  );
  const html = filterBar([f]);
  assert.match(html, /data-fb-v="180" data-days="180" disabled/);
  assert.doesNotMatch(html, /data-fb-v="90" data-days="90" disabled/);
  assert.doesNotMatch(filterBar([periodFilter(365)]), /data-fb-v="365" data-days="365" disabled/, 'where one stands');
  assert.deepEqual([offered(), widest()], [['last', 30, 90], 90]);
  assert.deepEqual([f.short, f.dates, f.note], ['Since 27 Oct', '60 days', ''], 'nothing is known of the time before');
  setFirstDay('2026-09-20');
  assert.deepEqual([periodName(90), inPeriod(90), daysOf(90)], ['3 months', 'in the last 3 months', '90 days']);
  assert.deepEqual([periodName(180), offered()], ['Since 20 Sep', ['last', 30, 90, 180]]);
  setFirstDay('2026-12-10');
  assert.deepEqual(offered(), ['last', 30], 'all there is stands in 30 days');
  assert.equal(periodName(30), '30 days', 'thirty days are where the app opens, and what Claude Code keeps');
});

test('a month is a period, which its bar leads to', () => {
  const [nov, dec, old] = ['2026-11', '2026-12', '2025-12'];
  assert.deepEqual([nov, '2026-13', 30, LAST].map(monthOf), [nov, null, null, null]);
  assert.deepEqual([nov, dec, old].map(periodName), ['November', 'This month', 'December 2025']);
  assert.deepEqual([nov, dec].map(inPeriod), ['in November', 'this month']);
  assert.deepEqual([nov, dec].map(periodWord), ['November', 'this month']);
  assert.equal(periodBefore(nov), 'the 30 days before');
  assert.deepEqual(periodRange(nov), {
    ...{ now: '1 – 30 Nov', before: '2 – 31 Oct', from: '2026-11-01', to: '2026-11-30' },
    ...{ beforeFrom: '2026-10-02', beforeTo: '2026-10-31' },
  });
  assert.deepEqual(
    [periodRange(dec).to, periodRange(dec).beforeFrom],
    ['2026-12-25', null],
    'the running one is compared with nothing',
  );
  assert.deepEqual([isRunning(dec), isOver(nov), isOver(dec)], [true, true, false]);
  assert.deepEqual([monthPlus(old, 1), monthPlus('2026-01', -1)], ['2026-01', old]);
  const storage = box();
  assert.equal(savedDays('#/home?month=2026-11', { storage }), nov);
  assert.equal(savedDays('#/team', { storage }), nov, 'for this visit');
  assert.equal(storage.m.get('cq_days'), undefined);
  assert.equal(savedDays('#/home?month=2027-02', { storage }), dec);
  assert.equal(withDays('#/home?days=365&x=1', nov), '#/home?x=1&month=2026-11');
  saveDays(365, storage);
  const loc = { hash: '#/home?days=365' };
  assert.deepEqual([goWeek(nov, { loc, storage }), loc.hash, cameFrom(nov)], [nov, '#/home?month=2026-11', 365]);
  assert.deepEqual([goWeek(nov, { loc, storage }), loc.hash], [365, '#/home?days=365'], 'the same bar leads back');
  assert.deepEqual([90, 180, 365, nov, LAST].map(byMonth), [false, true, true, true, false]);
});

test('it opens on 30 days, and on what was picked in the menu; the week of a bar and today are for one visit', () => {
  const storage = box();
  const at = (hash, o = {}) => savedDays(hash, { storage, ...o });
  assert.equal(at('#/home'), 30);
  assert.equal(at('#/home?days=90'), 90);
  assert.equal(at('#/team'), 90, 'every page has the same');
  assert.equal(at('#/home?week=last'), LAST);
  assert.deepEqual([at('#/team'), storage.m.get('cq_days')], [LAST, 'last']);
  assert.equal(at('#/home?week=2026-12-10'), OLD);
  assert.deepEqual([at('#/team'), storage.m.get('cq_days')], [OLD, 'last'], 'a date is not kept');
  assert.equal(at('#/sessions?days=1', { choices: [1, ...PERIODS] }), 1);
  assert.deepEqual([at('#/sessions', { choices: [1, ...PERIODS] }), at('#/home')], [1, LAST], 'today is for sessions');
  assert.deepEqual(
    ['days=5', 'days=', 'week=soon', 'week=2026-13-45'].map((q) => at(q)),
    [LAST, LAST, LAST, LAST],
    'what the app does not offer is not taken',
  );
  assert.equal(at('#/home?week=2027-03-01'), THIS, 'a week that has not begun is this one');
  // The next visit: a new page, with what the browser kept.
  saveDays(30, box());
  assert.equal(at('#/home'), LAST);
  assert.equal(savedDays('#/home', { storage: null }), 30, 'a browser that keeps nothing');
  // A view that is made for last week shows it, and the rest of the app stays where it was.
  assert.deepEqual([at('#/board/b1?week=last'), at('#/team')], [LAST, LAST]);
  saveDays(90, storage);
  assert.deepEqual([at('#/board/b1?week=last'), at('#/team'), storage.m.get('cq_days')], [LAST, 90, '90']);
  assert.deepEqual([at('#/board/b1?days=30'), at('#/team')], [30, 30], 'what one picks there is picked for all');
});

test('who takes another period finds the page as it was with Back: the address one leaves says its period', (t) => {
  const storage = box();
  const keep = [globalThis.location, globalThis.history];
  t.after(() => ([globalThis.location, globalThis.history] = keep));
  const put = [];
  const on = (hash) => {
    put.length = 0;
    globalThis.location = { hash };
    globalThis.history = { state: null, replaceState: (_, __, to) => put.push(to) };
  };
  saveDays(30, storage);
  on('#/home/usage');
  saveDays(OLD, storage);
  assert.deepEqual(put, ['#/home/usage?days=30']);
  on('#/home/usage?days=90');
  saveDays(OLD, storage);
  assert.deepEqual(put, [], 'it says so already');
});

test('7 days of before are last week: in an old link and as a choice kept from before', () => {
  assert.equal(savedDays('#/home?days=7', { storage: box() }), LAST);
  saveDays(30, box());
  assert.equal(savedDays('#/home', { storage: box({ cq_days: '7' }) }), LAST);
  assert.equal(savedDays('#/home', { storage: box({ cq_days: '14' }) }), 30, 'nothing else is guessed');
});

test('an address says days or a week, never both: last week by its word, another by its Monday', () => {
  const weeks = ['week=2026-12-07', 'week=2026-12-21'];
  assert.deepEqual([30, LAST, OLD, THIS].map(linkQuery), ['days=30', 'week=last', ...weeks]);
  assert.deepEqual(
    [30, LAST, OLD, THIS].map(periodQuery),
    ['days=30', 'week=2026-12-14', ...weeks],
    'the server gets the day',
  );
  assert.deepEqual([periodParams(30), periodParams('2026-12-16')], [{ days: 30 }, { week: LAST }]);
  assert.equal(
    withDays('#/home/project/a%20b?show=failures&days=30', OLD),
    '#/home/project/a%20b?show=failures&week=2026-12-07',
  );
  assert.equal(withDays('#/home?week=last&show=answers', 90), '#/home?show=answers&days=90');
  assert.deepEqual(['30', 'last', '2026-12-09', '0', '', 'x', undefined].map(periodOf), [
    30,
    LAST,
    OLD,
    null,
    null,
    null,
    null,
  ]);
  for (const p of [1, 30, 90, LAST, OLD, THIS])
    assert.equal(savedDays(withDays('#/home', p), { storage: box(), choices: [1, ...PERIODS] }), p, 'there and back');
});

test('a press on a bar goes to its week, a second one back to where one was', () => {
  const storage = box({ cq_days: '90' });
  const loc = { hash: '#/home/project/checkout?days=90&show=cost' };
  const press = (day) => goWeek(day, { loc, storage });
  assert.equal(press('2026-12-07'), OLD);
  assert.equal(loc.hash, '#/home/project/checkout?show=cost&week=2026-12-07', 'the place and the lens stay');
  assert.equal(cameFrom(OLD), 90);
  assert.equal(press('2026-11-30'), '2026-11-30', 'from bar to bar');
  assert.equal(press(LAST), LAST);
  assert.equal(loc.hash, '#/home/project/checkout?show=cost&week=last');
  assert.equal(press(LAST), 90, 'back to where the first bar was pressed');
  assert.deepEqual([loc.hash, cameFrom(90)], ['#/home/project/checkout?show=cost&days=90', null]);
  // From last week, the choice of the menu, to a bar and back; its own bar leads to the days the app opens on.
  loc.hash = '#/home?week=last';
  assert.deepEqual([press(OLD), press(OLD), press(LAST)], [OLD, LAST, 30]);
  // Another choice of the menu in between: the bar does not lead further back than that.
  assert.equal(press(OLD), OLD);
  loc.hash = '#/home?days=90';
  assert.deepEqual([press(OLD), press(null)], [OLD, 90]);
  // Opened on the week of a bar, by a link: there is nothing to go back to but what the app opens on.
  loc.hash = '#/home?week=2026-11-16';
  assert.equal(goWeek('2026-11-16', { loc, storage: box() }), 30);
});

test('a press on the bar of last week is for this visit; the same week picked in the menu is kept', () => {
  const storage = box();
  const loc = { hash: '#/home/usage' };
  assert.equal(goWeek(LAST, { loc, storage }), LAST);
  assert.equal(savedDays(loc.hash, { storage }), LAST);
  assert.equal(savedDays('#/team', { storage }), LAST, 'every page of this visit has it');
  assert.equal(storage.m.get('cq_days'), undefined, 'the next visit opens on 30 days as before');
  pickDays(LAST, storage);
  assert.deepEqual([storage.m.get('cq_days'), cameFrom(LAST)], ['last', null]);
});

test('every address and every call of the app takes the period from one place', () => {
  const web = new URL('../web/', import.meta.url);
  const own = /^(campaign-|question-page|results|period\.mjs)/; // a campaign has its own days
  const bad = [];
  for (const f of readdirSync(web).filter((x) => /\.(mjs|js)$/.test(x) && !own.test(x)))
    readFileSync(new URL(f, web), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/[?&]days=\$\{|days: String\(|\.set\('days'|\['days', /.test(line))
          bad.push(`${f}:${i + 1} ${line.trim()}`);
        // What goes to the server has the day of a week, a link its word.
        if (/\bperiodQuery\(/.test(line) && !line.includes('/api/app/')) bad.push(`${f}:${i + 1} ${line.trim()}`);
        if (/\blinkQuery\(/.test(line) && line.includes('/api/app/')) bad.push(`${f}:${i + 1} ${line.trim()}`);
        if (/exploreHref\(.*periodParams|\/api\/.*linkParams/.test(line)) bad.push(`${f}:${i + 1} ${line.trim()}`);
        // In the body of a question the period stands as periodParams().
        if (/'\/api\/app\/(query|blocks)'/.test(line) && /\bdays\b/.test(line) && !/periodParams/.test(line))
          bad.push(`${f}:${i + 1} ${line.trim()}`);
        if (/last \$\{[^}]*days\} days/.test(line)) bad.push(`${f}:${i + 1} ${line.trim()}`);
      });
  assert.deepEqual(bad, []);
});
