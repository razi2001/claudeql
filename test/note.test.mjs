// The note (web/note.mjs draws, web/notes.mjs says): every kind of node has one, in the same order, with honest numbers and two buttons at most.
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheetAt, sheetFor, noteHtml, noteText } from '../web/note.mjs';
import { noteOf, barsQl, moreOf } from '../web/notes.mjs';
import { viewOf, stateOf, indexWorld } from '../web/world.mjs';
import { routeOf } from '../web/routes.mjs';
import { datesOf, dayPlus, setLastDay } from '../web/period.mjs';
import { mapOf, thing, campaigns } from './small-world.mjs';
import { worldOf, weeksOf, weekOf, firstMonth, firstWeeks, CUT } from './small-story.mjs';

/** What the page hands over for a node: with the state of its own address. */
const ctxOf = (map, id, show = 'cost', o = {}) => {
  const node = map.graph.byId.get(id);
  const r = routeOf(node.href);
  const s = { ...stateOf(r.args, r.query, map.days), show };
  return { node, g: map.graph, map, s: map.world ? (viewOf(map.world, s).state ?? s) : s, ...o };
};
/** The note of a node as the page asks for it. */
const note = (map, id, show, o) => {
  const ctx = ctxOf(map, id, show, o);
  return noteOf(ctx.node, ctx);
};

// The made-up company stands on its own day, whenever this runs.
before(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 12) });
  setLastDay('2026-12-25');
});
after(() => {
  setLastDay('');
  mock.timers.reset();
});
/** The made-up company of the story, as the page has it: its usage, its weeks, a campaign about one routine. */
const company = (o = {}) =>
  mapOf({
    world: indexWorld(o.data ?? worldOf()),
    weeks: weeksOf(),
    campaigns: [
      { id: 'c9', name: 'Why nightly-review?', active: true, runs: 30, covers: { routine: ['nightly-review'] } },
    ],
    people: ['sara', 'adam', 'john'].map((name, i) => ({ id: `u${i + 1}`, name, teams: ['t1'] })),
    ...o,
  });
/** A note as one reads it from the top: the sum, how it moved, because of what. */
const top = (n) => [
  n.figure?.text ?? null,
  (n.line ?? []).filter(Boolean).join(' '),
  n.cause ? `${n.cause.label} ${n.cause.first}${n.cause.words ? `, ${n.cause.words}` : ''}` : n.own,
];
const rowsOf = (n, title) =>
  n.lists.find((l) => l.title === title)?.rows.map((r) => [r.label, r.text, r.chg ?? ''].join(' ').trim()) ?? null;
const NIGHTLY = 'usage/checkout/routines/nightly-review';

test('a note stands always in the same order, says at most two buttons, and escapes everything', () => {
  const html = noteHtml({
    kind: 'Skill',
    tone: 'skill',
    title: '<b>x',
    full: 'team:<b>x',
    where: { label: 'a&b', href: '#/p?a="1"' },
    figure: { text: '$3', exact: '$3.01', aside: 'at <i>' },
    line: ['+$2', 'was $1'],
    cause: { kind: 'routine', label: '<i>r', full: '<u>r', first: '+$2', words: 'every hour since 1 <u>', href: '#/b' },
    text: '<i>',
    chart: 'wait',
    lists: [
      {
        title: 'In',
        rows: [{ id: 'usage/a', label: '<u>', text: '$1', chg: '+$1', href: '#/x' }],
        more: { text: '2 more', href: '#/m' },
      },
      { title: 'Nothing', rows: [] },
    ],
    buttons: [
      { label: 'One', href: '#/1', main: true },
      { label: 'Two', do: 'live' },
      { label: 'Three', href: '#/3' },
    ],
    menu: [{ label: 'Why', prompt: '/claudeql:why "a"' }, null, { label: 'Four', do: 'add' }],
  });
  const order = ['nt-k', 'nt-h', 'nt-n', 'nt-at', 'nt-w', 'nt-why', 'nt-p', 'nt-chart', 'nt-r', 'nt-a', 'nt-more'].map(
    (c) => html.search(new RegExp(`class="[^"]*\\b${c}\\b`)),
  );
  assert.ok(
    order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])),
    `${order}`,
  );
  assert.ok(!/<b>x|<i>|<u>/.test(html), 'nothing typed is markup');
  assert.ok(!html.includes('Three') && !html.includes('Nothing'), 'two buttons; no empty list');
  assert.match(html, /<p class="nt-w num"><b>\+\$2<\/b><span>was \$1<\/span><\/p>/, 'the time before is no link');
  assert.match(html, /<a class="nt-why k-routine" href="#\/b"/);
  assert.match(html, /data-id="usage\/a"/);
  assert.match(html, /href="claude:[^"]*" title="\/claudeql:why &quot;a&quot;" data-claude/);
  assert.ok(!/ style=/.test(html), 'the content policy allows no inline style');
});

test('the foot is never dots alone: without a button the first line of the menu is one', () => {
  const foot = (o) => noteHtml({ title: 'a', ...o }).replace(/[\s\S]*<div class="nt-a">/, '');
  const menu = [
    { label: 'Copy as text', do: 'copy' },
    { label: 'Sessions', href: '#/sessions' },
  ];
  assert.match(
    foot({ menu }),
    /^<button type="button" class="btn" data-do="copy">Copy as text<\/button><span class="dl">/,
  );
  assert.equal(foot({ menu }).match(/Copy as text/g).length, 1, 'and it is not in the menu too');
  assert.match(foot({ menu, buttons: [{ label: 'Details', href: '#/x' }] }), /class="nt-mi" data-do="copy"/);
});

test('every node has a note with its own title, an address or an action on every button, and no broken words', () => {
  const map = mapOf();
  for (const n of map.graph.nodes.filter((x) => x.id !== 'all' && x.kind !== 'view'))
    for (const show of ['cost', 'change', 'failures', 'answers']) {
      const x = note(map, n.id, show);
      assert.equal(x.title, n.label, n.id);
      assert.equal(Boolean(x.kind), n.id !== 'usage', `${n.id} says what it is`);
      assert.ok(!/%|↑|↓/.test([...(x.line ?? []), x.own ?? '', x.cause?.words ?? ''].join()), 'in dollars');
      for (const b of [...(x.buttons ?? []), ...(x.menu ?? []).filter(Boolean)])
        assert.ok(
          b.label && (b.href?.startsWith('#/') || b.prompt?.startsWith('/claudeql:') || b.do),
          `${n.id}: ${b.label}`,
        );
      assert.ok((x.lists ?? []).every((l) => l.rows.length <= 6));
      const html = noteHtml(x);
      assert.ok(
        !/undefined|NaN|\[object/.test(html),
        `${n.id} ${show}: ${html.match(/.{40}(undefined|NaN|\[object).{20}/)?.[0]}`,
      );
      // A row that points at a dot points at one that is there.
      for (const r of (x.lists ?? []).flatMap((l) => l.rows))
        if (r.id) assert.ok(map.graph.byId.has(r.id), `${n.id} → ${r.id}`);
    }
});

test('a list hides no row alone: six are six rows, of seven the first five show; of people all, or only the way to them', () => {
  const says = ([list]) => [list.rows.length, list.more?.text ?? null];
  const views = (n) =>
    says(
      note(mapOf({ boards: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `View ${i}` })) }), 'views').lists,
    );
  assert.deepEqual(
    [views(5), views(6), views(7)],
    [
      [5, null],
      [6, null],
      [5, '2 more'],
    ],
  );
  // The first five of the alphabet say nothing about seven people, and nobody is ranked.
  const team = (n, id = 'team') => {
    const people = Array.from({ length: n }, (_, i) => ({ id: `u${i + 1}`, name: `Person ${i}`, teams: ['t1'] }));
    return note(mapOf({ people, teams: [{ id: 't1', name: 'Web' }] }), id);
  };
  assert.deepEqual(
    [team(5), team(6), team(7), team(7, 'team/t:t1')].map((n) => says(n.lists)),
    [
      [5, null],
      [6, null],
      [0, 'All 7 people'],
      [0, 'All 7 people'],
    ],
  );
  assert.match(noteHtml(team(7)), /<a class="nt-m" href="#\/team">All 7 people<\/a>/);
});

test('dollars that came without their project stand under a name nobody has: the note says what it is', () => {
  const map = mapOf({
    world: indexWorld({
      name: 'Acme',
      days: 30,
      projects: ['api', 'unknown'],
      placed: {},
      totals: { cost: { now: 102, before: 0 } },
      answered: {},
      things: [thing('project', 'api', { 0: [100, 0] }), thing('project', 'unknown', { 1: [2, 0] })],
    }),
  });
  assert.equal(note(map, 'usage/unknown').text, 'Claude Code reported this cost without its project');
  assert.equal(note(map, 'usage/api').text, '');
});

test('who cannot invite (without Clerk, everybody but the owner) is not offered to add people, on the note of Team or of one team', () => {
  const map = mapOf();
  const buttons = (more, id = 'team') =>
    noteOf(map.graph.byId.get(id), { g: map.graph, map, s: stateOf([], new URLSearchParams(), 30), ...more }).buttons;
  const labels = (...a) => buttons(...a).map((b) => b.label);
  assert.deepEqual([labels({}), labels({ noInvite: true })], [['Add people', 'Manage'], ['Manage']]);
  assert.deepEqual(
    [labels({}, 'team/t:t1'), labels({ noInvite: true }, 'team/t:t1')],
    [['Add people', 'Open'], ['Open']],
  );
  assert.deepEqual(
    [buttons({})[0], buttons({}, 'team/t:t1')[0]].map((b) => [b.href, b.main]),
    [
      ['#/team?invite=1', true],
      ['#/team/t1?add=1', true],
    ],
  );
});

test('the numbers are those of the usage; a campaign says what it found, and all of them what each found', () => {
  const says = {
    c1: { text: '67% yes', n: 20, of: 30, done: true },
    c2: { text: '12 of 20 tasks answered', n: 12, of: 20 },
  };
  const map = mapOf({ campaigns: campaigns.map((c) => ({ ...c, says: says[c.id] })) });
  assert.match(note(map, 'usage').figure.text, /^\$150/);
  assert.deepEqual(note(map, 'usage').line, ['+$90', 'was $60']);
  assert.match(note(map, 'usage/api').figure.text, /^\$100/);
  assert.equal(note(map, 'campaigns/c2').figure.text, '12 of 20 tasks');
  assert.equal(note(map, 'campaigns').figure, undefined, 'answers to different questions are no sum');
  assert.deepEqual(
    note(map, 'campaigns')
      .lists[0].rows.map((r) => r.text)
      .sort(),
    ['12 of 20 tasks answered', '67% yes'],
  );
  for (const id of ['campaigns', 'campaigns/c1', 'campaigns/c2'])
    assert.ok(
      !/(?<!of )\d+ tasks\b(?! answered)|↑|↓/.test(
        noteHtml(note(map, id))
          .replace(/Watches[\s\S]*/, '')
          .replace('of 20 tasks', ''),
      ),
      id,
    );
  // Off or live is one switch, with its state in words and for who listens.
  assert.deepEqual(
    [note(map, 'campaigns/c1').off, note(map, 'campaigns/c1').buttons[0]],
    [true, { label: 'Done', do: 'live', on: false }],
  );
  assert.equal(note(mapOf(), 'campaigns/c1').buttons[0].label, 'Off');
  assert.match(noteHtml(note(map, 'campaigns/c1')), /role="switch" aria-checked="false" data-do="live"/);
  assert.match(noteHtml(note(map, 'campaigns/c2')), /role="switch" aria-checked="true" data-do="live"/);
  assert.deepEqual(
    note(map, 'team/t:t1').lists[0].rows.map((r) => r.label),
    ['Ana', 'Ben'],
  );
});

test('a load that failed says so, with a way out, and the rest still stands', () => {
  const map = mapOf({ world: null, campaigns: null });
  assert.equal(note(map, 'usage').empty.action.do, 'again');
  assert.equal(note(map, 'campaigns').empty.action.do, 'again');
  assert.equal(note(map, 'team').title, 'Team');
});

test('the weeks of failed calls are asked for in one line of the query language, for one project when the thing stands in one', () => {
  const map = mapOf();
  const ql = (id, show) => {
    const { node, s } = ctxOf(map, id, show);
    return barsQl(node, viewOf(map.world, s));
  };
  assert.equal(ql('usage', 'failures'), 'SHOW errors BY week');
  assert.equal(ql('usage/api', 'failures'), 'SHOW errors BY week WHERE project = "api"');
  assert.equal(
    ql('usage/api/skills/x%3Aship', 'failures'),
    'SHOW errors BY week WHERE skill = "x:ship" AND project = "api"',
  );
  assert.deepEqual([ql('usage'), ql('usage', 'answers')], ['', ''], 'the weeks of the cost are there already');
});

test('the sheet of a phone: it stops at the nearest of its three heights, and a quick pull goes one on', () => {
  const all = [142, 354, 592];
  assert.deepEqual(
    [150, 230, 260, 460, 500].map((h) => sheetFor(h, all)),
    [0, 0, 1, 1, 2],
  );
  assert.deepEqual(
    [sheetFor(370, all, 0.9, 1), sheetFor(340, all, -0.9, 1), sheetFor(592, all, 0.9, 2), sheetFor(142, all, -0.9, 0)],
    [2, 0, 2, 0],
  );
});

test('failed calls bring their own weeks, and a week without a row had none', async () => {
  const ctx = ctxOf(mapOf(), 'usage', 'failures');
  assert.equal(noteOf(ctx.node, ctx).bars, 'wait', 'their place is held');
  const asked = [];
  const m = await moreOf(ctx.node, ctx, async (url, body) => {
    asked.push([url, body.ql, body.days]);
    return {
      rows: [
        { week: '2026-11-16', errors: 0 }, // nothing is known of it: this computer began later
        { week: '2026-11-30', errors: 4 },
        { week: '2026-12-14', errors: 9 },
        { week: '2026-12-21', errors: 2 },
      ],
    };
  });
  assert.deepEqual(asked, [['/api/app/query', 'SHOW errors BY week', 90]]);
  assert.deepEqual([m.bars.values, m.bars.running, m.bars.unit], [[4, 0, 9, 2], true, 'failed']);
  assert.match(noteHtml({ ...noteOf(ctx.node, ctx), ...m }), /<h3>Failed calls each week<\/h3>/);
  assert.equal(
    await moreOf(ctx.node, ctx, async () => {
      throw new Error('down');
    }).then((x) => x.bars),
    null,
    'weeks that do not come leave their place',
  );
});

test('every kind of note says how much, how it moved and because of what, in the words of the story', () => {
  const map = company();
  assert.deepEqual(top(note(map, 'usage')), [
    '$4,600',
    '+$794 was $3,806',
    'nightly-review +$812, every hour since 26 Nov',
  ]);
  assert.deepEqual(top(note(map, 'usage/checkout')), [
    '$2,104',
    '+$924 was $1,180',
    'nightly-review +$812, every hour since 26 Nov',
  ]);
  const n = note(map, NIGHTLY);
  assert.deepEqual(top(n), ['$1,214', '+$812 was $402', 'Every hour since 26 Nov, was 8 times a day']);
  assert.deepEqual([n.kind, n.where.label], ['Routine', 'checkout']);
  assert.deepEqual(top(note(map, 'usage/checkout/models/claude-opus-5-5')), ['$1,388', '+$778 was $610', null]);
  assert.deepEqual(top(note(map, 'usage/checkout/servers/github')).slice(0, 2), ['3,860 calls', '+1,695 was 2,165']);
  // Its cause leads to its own note, and the dot of the graph is lit with it.
  const { cause } = note(map, 'usage');
  assert.deepEqual([cause.id, cause.href], [NIGHTLY, '#/home/routine/nightly-review?in=checkout&days=30']);
  // What the amounts are is said once, on all of it.
  assert.deepEqual(
    [note(map, 'usage').figure.aside, note(map, 'usage/checkout').figure.aside],
    ['at API prices', undefined],
  );
  const alone = note(
    company({ data: worldOf({ things: worldOf().things.filter((t) => t.uid !== 'u2' && t.uid !== 'u3') }) }),
    'usage',
  );
  assert.equal(alone.figure.aside, 'at API prices, not a bill', 'one person has a plan, and that is their bill');
});

test('a list says a change only where it really moved, and one row alone is no list', () => {
  const map = company();
  assert.deepEqual(rowsOf(note(map, 'usage'), 'Costs most'), [
    'checkout $2,104 +$924',
    'mobile-app $1,808',
    'data-pipeline $688 −$214',
  ]);
  assert.deepEqual(rowsOf(note(map, 'usage/checkout'), 'Costs most'), [
    'nightly-review $1,214 +$812',
    'fix-flaky-tests $236',
    'write-migration $148',
  ]);
  assert.equal(rowsOf(note(map, 'usage/mobile-app'), 'Costs most'), null, 'its one skill');
  // All of the usage in one project: what is in it says more than its name.
  const one = worldOf({
    projects: ['checkout'],
    totals: { cost: { now: 2104, before: 1180 } },
    things: worldOf()
      .things.filter((t) => t.in[0])
      .map((t) => ({ ...t, in: { 0: t.in[0] }, now: t.in[0][0], before: t.in[0][1] })),
  });
  assert.deepEqual(rowsOf(note(company({ data: one }), 'usage'), 'Costs most').slice(0, 2), [
    'nightly-review $1,214 +$812',
    'fix-flaky-tests $236',
  ]);
});

test('the work without a skill has its row by size, and what runs away says how often it ran before', () => {
  const map = (unnamed) => company({ data: { ...worldOf(), unnamed } });
  const list = (unnamed) => rowsOf(note(map(unnamed), 'usage/checkout'), 'Costs most');
  assert.deepEqual(list({ 0: 300 }), [
    'nightly-review $1,214 +$812',
    'No skill $300',
    'fix-flaky-tests $236',
    'write-migration $148',
  ]);
  assert.equal(list({ 0: 1300 })[0], 'No skill $1,300', 'also as the largest');
  assert.equal(list({ 1: 300 }).length, 3, 'of another project it is not said');
  const [row] = note(map({ 0: 1300 }), 'usage/checkout').lists[0].rows;
  assert.deepEqual(
    [row.id, row.href],
    [null, null],
    'it has no dot; its sessions have no list of their own where a routine is',
  );
  const runs = (now, before) => {
    const things = [
      thing('project', 'checkout', { 0: [500, 90] }),
      thing('routine', 'bump', { 0: [435, 24, 0, 0, 0, 0, now, before] }),
    ];
    const n = note(
      company({ data: worldOf({ things }), weeks: weeksOf({ shifts: [] }) }),
      'usage/checkout/routines/bump',
    );
    return n.lists[0].rows[0].text;
  };
  assert.deepEqual([runs(140, 4), runs(7, 4)], ['140, was 4', '7']);
});

test('a model says its list price, and says nothing where none is known', () => {
  const listed = (o) => {
    const things = [thing('project', 'checkout', { 0: [100, 80] }), thing('model', 'claude-x', { 0: [100, 80] }, o)];
    const map = company({ data: { ...worldOf(), things } });
    return rowsOf(note(map, 'usage/checkout/models/claude-x'), '');
  };
  assert.deepEqual(listed({ price: { input: 4, output: 20 } }), ['List price $4 in, $20 out for a million tokens']);
  assert.deepEqual(listed({ price: { input: 0.1, output: 0.5 } }), [
    'List price $0.10 in, $0.50 out for a million tokens',
  ]);
  assert.equal(listed({}), null);
});

test('what costs most in a project is what one can do something about, however little of it that is, never a model', () => {
  // As in a large company: eighty skills, of which none makes a tenth of the project.
  const things = [
    thing('project', 'checkout', { 0: [2104, 1180] }),
    thing('model', 'claude-opus-5-5', { 0: [1388, 610] }),
    thing('skill', 'plan', { 0: [42, 40, 0, 0, 0, 0, 9, 9] }),
    thing('routine', 'triage-bugs', { 0: [44, 40, 0, 0, 0, 0, 30, 30] }),
  ];
  const list = (all) =>
    rowsOf(note(company({ data: worldOf({ things: all }), weeks: null }), 'usage/checkout'), 'Costs most');
  assert.deepEqual(list(things), ['triage-bugs $44.00', 'plan $42.00']);
  // Where there is nothing else, the models say where it goes.
  const two = [...things.slice(0, 2), thing('model', 'claude-sonnet-5-5', { 0: [602, 500] })];
  assert.deepEqual(list(two), ['opus-5-5 $1,388', 'sonnet-5-5 $602']);
});

test('on a week: against the week before, the weeks stay, the running one has no comparison and nothing is asked', () => {
  const at = (from, to, now, before, o = {}) =>
    note(
      company({
        data: weekOf(from, to, before == null ? null : { from: dayPlus(from, -7), to: dayPlus(from, -1) }, {
          totals: { cost: { now, before: before ?? 0 } },
          things: worldOf().things.map((t) =>
            t.name === 'nightly-review' ? { ...t, now: 281, before: 299, in: { 0: [281, 299] } } : t,
          ),
        }),
        days: from,
        ...o,
      }),
      'usage',
    );
  const week = at('2026-12-07', '2026-12-13', 1038, 1004);
  assert.deepEqual(top(week), [
    '$1,038',
    'About the same, was $1,004',
    'nightly-review $281, was $93 a week, every hour since 26 Nov',
  ]);
  assert.deepEqual([week.bars.weeks[week.bars.at], week.ask, week.when], ['2026-12-07', null, '7 – 13 Dec']);
  const running = at('2026-12-21', '2026-12-25', 910, null);
  assert.deepEqual(running.line, ['', 'this week so far']);
  assert.ok(running.lists.every((l) => l.rows.every((r) => !r.chg)));
  // While the figures of a week are on their way only its bar is marked, and while the weeks are, their place is held.
  const { node, ...ctx } = ctxOf(company(), 'usage');
  const next = noteOf(node, { ...ctx, s: { ...ctx.s, days: '2026-12-07' } });
  assert.deepEqual([next.figure.text, next.bars.weeks[next.bars.at]], ['$4,600', '2026-12-07']);
  const waits = note(company({ weeks: null, coming: true }), 'usage');
  assert.deepEqual([waits.bars, note(company({ weeks: null }), 'usage').bars], ['wait', null]);
  assert.match(noteHtml(waits), /class="nt-on">.*wb-wait/s);
});

test('the first month is as good: last week against the one before, and what costs most by itself', () => {
  const map = company({ data: firstMonth(), weeks: firstWeeks() });
  const n = note(map, 'usage');
  assert.deepEqual(top(n), ['$4,600', 'Last week $1,062, was $1,038', 'nightly-review $1,214, every hour']);
  assert.ok(
    n.lists.every((l) => l.rows.every((r) => !r.chg)),
    'nothing is known of the time before',
  );
  assert.doesNotMatch(noteHtml(n), /NaN|none before/);
});

test('after a cut the date wins: dollars a week, and no plus in any list', () => {
  const map = company({ weeks: weeksOf({ shifts: [CUT] }) });
  assert.equal(top(note(map, 'usage'))[2], 'nightly-review $11 a week, was $294, once a day since 11 Dec');
  assert.deepEqual(top(note(map, NIGHTLY)).slice(1), [
    '$11 a week was $294',
    'Once a day since 11 Dec, was every hour',
  ]);
  assert.deepEqual(rowsOf(note(map, 'usage'), 'Costs most')[0], 'checkout $2,104');
});

test('a routine ends with its facts: runs, what one costs, what its agents said and what once a day would cost', async () => {
  const ctx = ctxOf(company(), NIGHTLY);
  const n = noteOf(ctx.node, ctx);
  const [facts] = n.lists;
  assert.deepEqual([facts.title, facts.wait], ['', 2], 'the places of the two that come later');
  assert.deepEqual(rowsOf(n, ''), ['Runs 720', 'Each $1.69']);
  assert.deepEqual(
    n.buttons.map((b) => b.label),
    ['Details', 'Ask its agents'],
  );
  assert.match(n.buttons[1].href, /^#\/new\?.*nightly-review/);
  const said = {
    n: 26,
    m: 30,
    words: 'No new commit',
    question: 'Was there a new commit?',
    campaign: { id: 'c9' },
    at: '2026-12-24',
  };
  const lines = [{ id: 'routine.nightly-review', kind: 'routine', name: 'nightly-review', daily: 50.58 }];
  const api = (answer) => async (url) => (url.startsWith('/api/app/said') ? { top: answer } : { lines });
  const more = await moreOf(ctx.node, ctx, api(said));
  assert.deepEqual(
    more.facts.map((r) => [r.label, r.text, r.href]),
    [
      ['No new commit', '26 of 30 asked', '#/c/c9?days=30'],
      ['Once a day instead', 'about $51 a month', '#/home/usage?days=30&price=1&cut=daily.nightly-review'],
    ],
  );
  const html = noteHtml({ ...n, ...more });
  assert.ok(html.indexOf('Each') < html.indexOf('No new commit') && !/aria-hidden="true"><\/div>/.test(html));
  // Said before it changed, it is said of something else; and where nothing comes, no empty place stays.
  const old = await moreOf(ctx.node, ctx, api({ ...said, at: '2026-11-20' }));
  assert.deepEqual(
    old.facts.map((r) => r.label),
    ['Once a day instead'],
  );
  const down = await moreOf(ctx.node, ctx, async () => {
    throw new Error('down');
  });
  assert.deepEqual(down.facts, []);
});

test('a person: what they started and what runs by itself, compared with nothing but for oneself; the team by name', () => {
  const data = worldOf();
  data.things.find((t) => t.uid === 'u1').byItself = {
    now: 1296,
    before: 440,
    top: { name: 'nightly-review', now: 1214 },
  };
  const map = company({ data });
  const sara = note(map, 'team/p:u1');
  assert.deepEqual([sara.figure.text, sara.line, sara.cause, sara.parts], ['$1,810', null, null, undefined]);
  const legend = /class="wb-key".*?<\/div>/.exec(noteHtml(sara))[0];
  assert.match(
    legend.replace(/<[^>]+>/g, ' '),
    /Own work +\$514 +Routines +\$1,296/,
    'the two parts stand over the weeks alone',
  );
  assert.doesNotMatch(
    noteHtml(note(map, 'usage')),
    /nt-why[^>]*><i/,
    'the cause is no colour of the bars: it has no dot',
  );
  assert.ok(!/before|was/.test(sara.figure.exact) && !sara.menu.some((b) => b?.label === 'Ask Claude why'));
  const self = note(map, 'team/p:u1', 'cost', { me: 'u1' });
  assert.deepEqual(self.line, ['+$798', 'was $1,012']);
  const why = (n) => n.menu.find((b) => b?.label === 'Ask Claude why').prompt;
  assert.match(
    why(self),
    /^\/claudeql:why The routines on my account cost \$1,296\.00 .*"nightly-review" \$1,214\.00 of it/,
  );
  assert.match(
    why(note(map, 'usage')),
    /"nightly-review": \+\$812, every hour since 26 Nov\. What drives the rise/,
    'what the note says',
  );
  const team = note(map, 'team');
  assert.deepEqual([team.figure, team.bars], [undefined, undefined], 'no sum and no chart');
  assert.deepEqual(
    team.parts.map((x) => [x.label, x.text]),
    [
      ['People', '$3,304'],
      ['Routines', '$1,296'],
    ],
    'the same names as over the bars of the usage',
  );
  assert.deepEqual(rowsOf(team, 'People'), ['adam $1,772', 'john $1,018', 'sara $1,810'], 'by name');
  assert.ok(
    [sara, self, team].every((n) => !n.menu?.some((b) => b?.do === 'copy')),
    'no text that names a person',
  );
});

test('one way to each page: all routines are their schedules, and no menu asks to choose between lists', () => {
  const map = company();
  const words = (n) => [...n.buttons, ...n.menu].filter(Boolean).map((b) => b.label);
  const usage = note(map, 'usage');
  const all = usage.menu.find((b) => b?.label === 'All routines');
  assert.match(all.href, /^#\/routines\?/);
  for (const n of [usage, note(map, 'usage/checkout'), note(map, 'usage/checkout/routines')]) {
    assert.ok(!words(n).some((w) => /exact|schedules/i.test(w)), words(n).join(', '));
    assert.equal(new Set(words(n)).size, words(n).length);
  }
  assert.deepEqual(
    note(map, 'usage/checkout/routines').buttons.map((b) => [b.label, b.href]),
    [['All routines', all.href]],
  );
});

test('the note as text for a chat: its words line by line, its dates, its link, and no person', () => {
  const map = company();
  assert.equal(
    noteText(note(map, 'usage'), 'https://x.test/#/home/usage?days=30'),
    `Usage, ${datesOf(30)}
$4,600 at API prices
+$794, was $3,806
nightly-review +$812, every hour since 26 Nov

Costs most
checkout: $2,104, +$924
mobile-app: $1,808
data-pipeline: $688, −$214

https://x.test/#/home/usage?days=30`,
  );
  assert.match(noteText(note(map, NIGHTLY)), /^nightly-review, routine in checkout, 26 Nov – 25 Dec\n\$1,214\n/);
  assert.doesNotMatch(noteText(note(map, 'usage', 'people')), /sara|adam|john/);
  assert.match(noteText(note(map, 'usage/checkout/servers/github')), /^github, MCP server in checkout/);
});

test('the sheet of a phone holds all the weeks at first, and leaves the graph its room', () => {
  assert.deepEqual([844, 667, 568].map(sheetAt).map(Math.round), [354, 352, 318]);
});

test('the rows of a list share their columns, and the amounts end on one line, not begin on one', () => {
  const css = readFileSync(new URL('../web/css/note.css', import.meta.url), 'utf8');
  assert.match(css, /\.nt-r \{[^}]*grid-template-columns: subgrid/);
  assert.match(css, /\.nt-r > b\.num \{[^}]*text-align: right/);
  const html = noteHtml({ kind: '', title: 'x', lists: [{ title: '', rows: [{ label: 'Runs', text: '720' }] }] });
  assert.match(html, /class="nt-s nt-l[^"]*"[\s\S]*<b class="num">720<\/b>/);
});
