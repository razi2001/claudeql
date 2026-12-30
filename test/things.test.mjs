// The one list of things (web/rank.mjs): a name and what lasts under it, its weeks on one scale, how much, what moved. Nothing else.
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { evolutionIn, thingSort, thingTable } from '../web/rank.mjs';
import { headFigure } from '../web/surfaces.mjs';
import { indexWorld } from '../web/world.mjs';
import { setLastDay } from '../web/period.mjs';
import { worldOf, weeksOf, firstMonth, firstWeeks, weekOf, thing, row, CUT } from './small-story.mjs';

// The made-up company stands on its own day, whenever this runs.
before(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 12) });
  setLastDay('2026-12-25');
});
after(() => {
  setLastDay('');
  mock.timers.reset();
});

const text = (html) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const at = (o = {}) => ({ world: indexWorld(worldOf()), weeks: weeksOf(), ...o });
/** The rows of a kind as the list of a place has them. */
const rowsOf = (kind, o = {}) => {
  const a = at(o);
  const p = a.project ? a.world.index.get(a.project) : null;
  const tell = evolutionIn(a);
  return a.world.byKind[kind]
    .map((t) => ({ name: t.name, now: p == null ? t.now : (t.in?.[p]?.[0] ?? 0), ...tell(kind, t.name) }))
    .filter((r) => r.now > 0);
};
const list = (kind, o, opts) => thingTable(rowsOf(kind, o), { kind, ...opts });
/** The rows as one reads them. */
const read = (html) => [...html.matchAll(/<tr class="rt-row[\s\S]*?<\/tr>/g)].map((m) => text(m[0]));

test('a list of projects: name, weeks, amount, and what moved only where it really did', () => {
  const html = list('project');
  assert.deepEqual(read(html), ['checkout $2,104 +$924', 'mobile-app $1,808', 'data-pipeline $688 −$214']);
  assert.deepEqual(
    [...html.matchAll(/<th [^>]*>(.*?)<\/th>/g)].map((m) => text(m[1])),
    ['Name', 'Each week', 'Cost', 'Change'],
  );
  assert.doesNotMatch(text(html), /%|↑|↓|▲|▼|Before/, 'no share, no arrow, no column of the time before');
  assert.doesNotMatch(html, /class="[^"]*\b(up|down|good|bad)\b/, 'a change has no colour');
});

test('the weeks of a list have one scale, so that a row that costs twice as much has bars twice as high', () => {
  const height = (h, i) =>
    Math.max(
      ...[...[...h.matchAll(/<tr class="rt-row[\s\S]*?<\/tr>/g)][i][0].matchAll(/<svg[^>]*height="([\d.]+)%"/g)].map(
        (m) => Number(m[1]),
      ),
    );
  const html = list('project');
  const [checkout, , pipeline] = [0, 1, 2].map((i) => height(html, i));
  assert.equal(checkout, 100, 'the dearest week of the list has the whole height');
  assert.equal(pipeline, 49, '$244 where $498 is the whole height');
  assert.match(html, /<col class="rt-c-weeks wb-n9">/, 'as many as in the note, and the column as wide as they are');
});

test('what lasts stands under the name, and only there', () => {
  const rows = read(list('routine'));
  assert.deepEqual(rows, ['nightly-review every hour since 26 Nov $1,214 +$812', 'check-schema $64.00']);
  assert.match(
    thingTable([{ name: 'x', now: 87.75, delta: 34.75 }]),
    />\+\$35</,
    'whole dollars from ten on, as in the note',
  );
  assert.equal([...list('project').matchAll(/rt-since/g)].length, 0);
  // Once a day since 11 December: the sum of 30 days still reads as a rise, and the date wins.
  const cut = read(list('routine', { weeks: weeksOf({ shifts: [CUT] }) }));
  assert.deepEqual(cut, ['nightly-review once a day since 11 Dec $1,214', 'check-schema $64.00']);
});

test('in a project a thing is measured by the project, and has its weeks there', () => {
  const [mine] = rowsOf('skill', { project: 'data-pipeline' });
  assert.equal(mine.name, 'team:write-migration');
  assert.equal(mine.now, 206);
  assert.deepEqual(mine.bars.values, [52, 35, 77, 62, 122, 33, 15, 56, 65]);
  assert.equal(mine.delta, -54, '20% of what it cost, and 4% of what the project cost');
  assert.equal(rowsOf('skill').find((r) => r.name === 'team:write-migration').delta, null, 'and not of the company');
});

test('a server and a model have their weeks and no change; without the time before nothing has', () => {
  assert.ok(rowsOf('server')[0].bars);
  for (const kind of ['server', 'model'])
    assert.ok(
      rowsOf(kind).every((r) => r.delta === null),
      kind,
    );
  assert.doesNotMatch(list('server', {}, { unit: 'count', noun: 'calls', nowLabel: 'Calls' }), /Change/);
  const first = { world: indexWorld(firstMonth()), weeks: firstWeeks() };
  assert.ok(rowsOf('project', first).every((r) => r.delta === null));
  assert.doesNotMatch(list('project', first), /Change|−|\+\$/);
});

test('on a week its bar stands out, the others are pale', () => {
  const world = indexWorld(weekOf('2026-12-14', '2026-12-20', { from: '2026-12-07', to: '2026-12-13' }));
  const [checkout] = rowsOf('project', { world, period: '2026-12-14' });
  assert.equal(checkout.bars.weeks[checkout.bars.at], '2026-12-14');
  const html = list('project', { world, period: '2026-12-14' });
  assert.equal([...html.matchAll(/wb-list[^"]* on\b/g)].length, 3);
});

test('without the weeks a list is a name and an amount; while they come, their room is there', () => {
  assert.doesNotMatch(list('project', { weeks: null }), /Each week|<svg/);
  const wait = thingTable(
    rowsOf('project').map((r) => ({ ...r, bars: 'wait' })),
    { kind: 'project' },
  );
  assert.match(wait, /Each week/);
  assert.doesNotMatch(wait, /<svg/);
});

test('what has no weeks has no empty place beside bars of its own size: the column goes, and beside large ones it stays', () => {
  // The server leaves out the weeks of what is under $5 in every one of them (server/weeks.mjs).
  const [some] = rowsOf('project');
  const row = (name, now, values) => ({ ...some, name, text: name, now, bars: values && { ...some.bars, values } });
  const flat = (v) => some.bars.values.map(() => v);
  const small = thingTable([row('skill-5', 11.79, null), row('skill-36', 10.64, flat(5.2))], { kind: 'skill' });
  assert.doesNotMatch(small, /Each week|<svg/, 'the dearest row would look as if nothing had happened');
  const large = thingTable([row('nightly', 1214, flat(280)), row('tidy', 11.79, null)], { kind: 'skill' });
  assert.match(large, /Each week/);
  assert.equal(large.match(/class="rt-weeks"><[a-z]/g).length, 1);
});

test('the heads sort, also by change: the largest move first, up or down', () => {
  const rows = rowsOf('project');
  assert.deepEqual(
    thingSort(rows, 'change').map((r) => r.name),
    ['checkout', 'data-pipeline', 'mobile-app'],
  );
  assert.deepEqual(
    thingSort(rows, 'name').map((r) => r.name),
    ['checkout', 'data-pipeline', 'mobile-app'],
  );
  assert.deepEqual(
    thingSort(rows, 'now', 'asc').map((r) => r.name),
    ['data-pipeline', 'mobile-app', 'checkout'],
  );
  const html = thingTable(rows, { kind: 'project', sort: 'change', sortHref: (c, d) => `#/x?sort=${c}&dir=${d}` });
  assert.match(
    html,
    /<th scope="col" class="rt-h-change" aria-sort="descending"><a class="rt-sort" href="#\/x\?sort=change&#?\w+;dir=asc"/,
  );
  assert.match(html, /class="rt-h-weeks">Each week</, 'the weeks are looked at, not sorted by');
});

test('no price is not $0, a long list opens at 25, and what did nothing folds away unless it says something', () => {
  const html = thingTable(
    [
      { name: 'known', now: 12 },
      { name: 'new-model', now: 0, priced: false },
      { name: 'quiet', now: 0 },
      { name: 'ended', now: 0, since: 'stopped on 11 Dec' },
    ],
    { kind: 'model' },
  );
  assert.match(read(html).join('|'), /known \$12\.00\|.*new-model no price/);
  assert.match(html, /1 with nothing in this period/);
  assert.match(html.split('<details')[0], /stopped on 11 Dec/);
  assert.doesNotMatch(html, /\$0/);
  const many = thingTable(
    Array.from({ length: 40 }, (_, i) => ({ name: `n${i}`, now: 40 - i })),
    { kind: 'skill' },
  );
  assert.match(many, /Show all 40/);
  const almost = Array.from({ length: 26 }, (_, i) => ({ name: `n${i}`, now: 40 - i }));
  assert.doesNotMatch(thingTable(almost), /Show all/, 'one row alone is not hidden');
  assert.equal(read(many.split('<details')[0]).length, 25);
  assert.equal(thingTable([], {}), '');
});

test('names are escaped where a list writes them itself', () => {
  const html = thingTable([{ name: 'a&lt;b', text: 'a<b', href: '#/x?a=1&b=2', now: 1, since: 'since <now>' }], {});
  assert.doesNotMatch(html, /title="a<b|since <now>/);
  assert.match(html, /&(lt|#60);now/);
  assert.ok(thing('routine', 'x', { 0: row(1, 1) }).now === 1);
});

test('a page adds columns of its own, before the amount or at the end, and says more under a name', () => {
  const html = thingTable(
    [{ name: 'nightly', now: 12, since: 'since 1 Dec', sub: '<a href="#/x">Finish setup</a>', cls: 'ro-look', ran: 3 }],
    {
      extra: [
        { id: 'runs', label: 'Runs', cell: (r) => r.ran },
        { id: 'last', label: 'Last run', end: true, cell: () => 'today' },
      ],
    },
  );
  assert.deepEqual(
    [...html.matchAll(/<th [^>]*>(.*?)<\/th>/g)].map((m) => text(m[1])),
    ['Name', 'Runs', 'Cost', 'Last run'],
  );
  assert.deepEqual(read(html.replaceAll('rt-row ro-look', 'rt-row')), ['nightly Finish setup 3 $12.00 today']);
});

test('the sum over a page says what it was as the note does: no share, no arrow, no colour', () => {
  assert.deepEqual(headFigure(1531, 699), {
    text: '$1,531',
    exact: '$1,531.00 now, $699.00 before',
    change: { text: '+$832' },
    was: 'was $699',
  });
  assert.deepEqual(headFigure(1530.5, 699.4).change, { text: '+$832' }, 'it adds up as it is written: $1,531 and $699');
  assert.deepEqual([headFigure(500, 520).change, headFigure(500, 520).was], [null, 'About the same, was $520']);
  assert.deepEqual(
    headFigure(500, null),
    { text: '$500', exact: '$500.00', change: null, was: '' },
    'nothing is known',
  );
  assert.deepEqual([headFigure(0, 52).change, headFigure(0, 52).was], [null, 'was $52']);
  assert.equal(headFigure(1303, 826, 'count', ['session', 'sessions']).text, '1,303 sessions');
  assert.equal(headFigure(1303, 826, 'count').change.text, '+477');
});
