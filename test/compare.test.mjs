// What the pages share: a period, a number with its unit, a figure in a tile, a list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodRange, rangeWords, fmt, fmtExact, signed, kpi, sparkSvg } from '../web/compare.mjs';
import { until } from './helpers.mjs';
import { periodSeg } from '../web/filter-bar.mjs';
import { webSource } from './source.mjs';

const text = (html) =>
  html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

test('a period says its dates and the dates of the one before', () => {
  assert.deepEqual(periodRange(7, '2026-12-09'), {
    now: '3 – 9 Dec',
    before: '26 Nov – 2 Dec',
    from: '2026-12-03',
    to: '2026-12-09',
    beforeFrom: '2026-11-26',
    beforeTo: '2026-12-02',
  });
  assert.equal(periodRange(1, '2026-12-09').before, '8 Dec');
  assert.equal(rangeWords('2025-12-30', '2026-01-05'), '30 Dec 2025 – 5 Jan 2026');
  assert.match(
    periodSeg(30, [7, 30]),
    /<button type="button" role="menuitemradio" class="fb-opt on" aria-checked="true" data-fb-v="30" data-days="30"[^>]*><span class="fb-opt-t">30 days<\/span>/,
  );
  const seg = periodSeg(7, [7, 30], { end: '2026-12-09' });
  assert.match(
    seg,
    /<button type="button" class="fb-btn"[^>]*aria-label="Period: 7 days, 3 – 9 Dec" title="3 – 9 Dec, vs 26 Nov – 2 Dec"><span class="fb-v">7 days<\/span>/,
    'the button says "7 days"; its title says the dates, then what they are set against',
  );
  assert.match(text(seg), /^7 days7 days3 – 9 Dec30 days10 Nov – 9 Dec$/, 'the menu says every period with its dates');
});

test('a number always carries its unit, short on the page and whole in its title', () => {
  assert.deepEqual(
    [
      fmt(1240.4, 'usd'),
      fmt(2840000, 'tokens'),
      fmt(1240),
      fmt(45, 'minutes'),
      fmt(192, 'minutes'),
      fmt(0.417, 'rate'),
      fmt(null),
    ],
    ['$1,240', '2.84M', '1,240', '45 min', '3.2 h', '42%', '–'],
  );
  assert.deepEqual(
    [fmtExact(1240.371, 'usd'), fmtExact(2841220, 'tokens'), fmtExact(192, 'minutes'), fmtExact(0.4171, 'rate')],
    ['$1,240.37', '2,841,220 tokens', '3 h 12 min', '41.7%'],
  );
});

test('a change is an amount with its sign, and no place of the app writes it as a percent or an arrow', () => {
  assert.deepEqual([signed(120, 'usd'), signed(-3), signed(0)], ['+$120', '−3', '±0']);
  // An arrow beside a figure said more or less, and red or green said better or worse: a cost is neither.
  const said = webSource().match(/.*(?:[↑↓→] ?(?:\$\{|[+−\d$](?! and 4px))|[+−]\$\{[^}]*\}%|pctText|deltaChip).*/)?.[0];
  assert.equal(said, undefined);
});

test('a tile says its label, its figure and one line under it', () => {
  const html = kpi({ label: '<Cost>', now: 2300.4, unit: 'usd', hint: 'At "list" prices', sub: 'typical <b>$975</b>' });
  assert.equal(text(html).replace(/\s/g, ''), '&lt;Cost&gt;$2,300typical$975');
  assert.match(html, /title="\$2,300\.40"/, 'the exact figure is in its title');
  assert.match(html, /title="At &quot;list&quot; prices"/);
  assert.equal(sparkSvg([1]), '', 'one step is no line');
});

// The weeks of the same period are in test/period.test.mjs.
test('one period for the app: the address wins and is kept, else the kept one, else 30 days', async () => {
  const { savedDays, saveDays, withDays } = await import('../web/compare.mjs');
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(savedDays('#/today', { storage }), 30);
  assert.equal(savedDays('#/today?days=90', { storage }), 90);
  assert.equal(mem.get('cq_days'), '90', 'kept for the next page');
  assert.equal(savedDays('#/explore/skills', { storage }), 90);
  assert.equal(savedDays('days=5', { storage }), 90, 'a period the app does not offer is not taken');
  assert.equal(savedDays(new URLSearchParams('days=30'), { storage }), 30);
  saveDays(90, storage);
  assert.equal(savedDays('', { storage }), 90);
  assert.equal(savedDays('#/x?days=1', { storage, choices: [1, 'last', 30, 90] }), 1);
  assert.equal(withDays('#/today?x=1&days=7', 90), '#/today?x=1&days=90');
});

test('a stale period says since when', async () => {
  const { staleNote } = await import('../web/compare.mjs');
  assert.equal(staleNote('2026-12-18', { now: '2026-12-19' }), '', 'yesterday is fresh');
  assert.equal(staleNote(null), '');
  assert.equal(
    text(staleNote('2026-12-09', { now: '2026-12-19' })),
    'No usage since 9 Dec · 10 days missing, not zeroCheck connections',
  );
});

test('one filter bar: each filter shows its value, a filter off its default is marked, and Clear puts it back', async () => {
  const { filterBar, withQuery } = await import('../web/filter-bar.mjs');
  const html = filterBar([
    {
      key: 'm',
      label: 'Rank by',
      value: 'cost',
      def: 'uses',
      bare: true,
      options: [
        ['uses', 'By uses'],
        ['cost', 'By cost'],
      ],
    },
    {
      key: 'person',
      label: 'Person',
      value: '',
      def: '',
      options: [
        ['', 'All'],
        ['u<1', 'A<da'],
      ],
    },
  ]);
  assert.match(html, /<div class="fb set" data-fb="m" data-fb-def="uses">/);
  assert.match(html, /<div class="fb" data-fb="person" data-fb-def="">/);
  assert.equal(
    text(html),
    'By costBy usesBy costPersonAllAllA&lt;daClear',
    'the button shows the value (and the label unless bare), the menu every choice',
  );
  assert.match(html, /aria-haspopup="menu" aria-expanded="false" aria-label="Rank by: By cost"/);
  assert.match(html, /data-fb-v="u&lt;1"/, 'values are escaped');
  assert.match(html, /<button type="button" class="fb-clear" data-fb-clear>Clear<\/button>/);
  assert.doesNotMatch(
    filterBar([{ key: 'm', label: 'M', value: 'uses', def: 'uses', options: [['uses', 'Uses']] }]),
    /fb-clear/,
    'nothing set, nothing to clear',
  );
  assert.equal(filterBar([]), '');
  assert.equal(withQuery('#/explore/skills?days=7&m=cost', { m: 'uses' }, { m: 'uses' }), '#/explore/skills?days=7');
  assert.equal(withQuery('#/x', { sort: 'change', person: '' }), '#/x?sort=change');
});

// ---------- the shared helpers every page uses ----------

test('names: tags come off for plain text, skill names lose their plugin, machine names shorten', async () => {
  const { stripTags, shortSkill, displayName, esc, plural } = await import('../web/compare.mjs');
  assert.equal(stripTags('<span class="pre">team:</span>log&amp;friction'), 'team:log&friction');
  assert.deepEqual(shortSkill('team:log-failures'), { short: 'log-failures', plugin: 'team' });
  assert.deepEqual(shortSkill('deploy'), { short: 'deploy', plugin: '' });
  assert.deepEqual(shortSkill('a:b:c'), { short: 'c', plugin: 'a:b' });
  assert.equal(displayName('local_4480daed-1c2b-4d3e-9f00-123456789abc'), 'local · 4480da');
  assert.equal(displayName('scratch-2026-12-08-5e5640'), 'scratch · 12-08');
  assert.equal(displayName('api-gateway'), 'api-gateway', 'a readable name stays');
  assert.equal(displayName('4480daed-1c2b-4d3e-9f00-123456789abc'), '4480da');
  assert.equal(esc('<a "b">'), '&lt;a &quot;b&quot;&gt;');
  assert.deepEqual(
    [plural(1, 'run'), plural(1240, 'session'), plural(0, 'person', 'people')],
    ['1 run', '1,240 sessions', '0 people'],
  );
});

test('kinds have one colour and one icon; up is bad for cost and tokens, none for volume', async () => {
  const { KIND_TONE, KIND_ICON, upIsOf } = await import('../web/compare.mjs');
  assert.deepEqual(
    [KIND_TONE.project, KIND_TONE.skill, KIND_TONE.server, KIND_TONE.routine, KIND_TONE.model, KIND_TONE.person],
    ['project', 'c2', 'c3', 'c5', 'c6', 'c4'],
  );
  assert.equal(KIND_ICON.skill, 'wand');
  assert.deepEqual(['usd', 'cost', 'tokens', 'failures', 'calls', 'uses', 'sessions', 'minutes'].map(upIsOf), [
    'bad',
    'bad',
    'bad',
    'bad',
    'none',
    'none',
    'none',
    'none',
  ]);
});

test('a compact stale note is a pill', async () => {
  const { staleNote, lastWeek, thisWeek } = await import('../web/compare.mjs');
  const pill = staleNote('2026-12-09', { now: '2026-12-20', compact: true, href: '#/settings' });
  // The figures of last week end with its Sunday: that is no sign of a broken connection.
  const of = (period) => staleNote('2026-12-09', { now: '2026-12-20', compact: true, href: '#/settings', period });
  assert.deepEqual([of(lastWeek()), of(thisWeek()), of(30)], ['', pill, pill]);
  assert.match(pill, /^<a class="stale-pill" href="#\/settings"/);
  assert.equal(text(pill), 'Data to 9 Dec');
  assert.match(pill, /title="No usage since 9 Dec · 11 days missing, not zero/);
  assert.equal(staleNote('2026-12-19', { now: '2026-12-20', compact: true }), '');
});

test('while a list loads there are grey rows, as many as it will have, and a word for who cannot see them', async () => {
  const { skeleton } = await import('../web/compare.mjs');
  assert.deepEqual(
    [skeleton(), skeleton(2)].map((s) => s.match(/skel-row/g).length),
    [8, 2],
  );
  assert.match(skeleton(), /role="status".*Loading/);
});

test('motion: countUp writes the end value at once under reduced motion, and counts with its unit otherwise', async () => {
  const { countUp, reduced, EASE } = await import('../web/motion.mjs');
  const win = (reduce) => ({
    matchMedia: () => ({ matches: reduce }),
    requestAnimationFrame: (f) => setTimeout(f, 1),
    performance: { now: () => Date.now() },
  });
  assert.equal(reduced(win(true)), true);
  assert.equal(reduced(win(false)), false);
  const el = { textContent: '' };
  countUp(el, 100, 2300, { unit: 'usd', win: win(true) });
  assert.equal(el.textContent, '$2,300');
  const el2 = { textContent: '' };
  countUp(el2, 0, 1240, { unit: 'usd', ms: 30, win: win(false) });
  assert.equal(el2.textContent, '$0.00', 'starts from the old value');
  await until(() => el2.textContent === '$1,240', `the new value, only ${el2.textContent}`);
  assert.match(EASE.spring, /cubic-bezier\(\.34, 1\.4/);
});
