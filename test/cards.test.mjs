// The cards of a view: the figure a card may state, where it leads on Home, what it draws, the editor's choices, and what the
// server sends for each kind of card (web/cards.mjs, server/app.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, signUp } from './helpers.mjs';
import * as C from '../web/cards.mjs';
import * as E from '../web/card-choices.mjs';
import { BLOCKS, MAX_BLOCKS, cleanBlock, cleanBlocks } from '../web/boards.mjs';
import { parseShow } from '../web/show.mjs';
import { lastWeek, viewPeriod } from '../web/period.mjs';

const split = (key, time = false) => ({ key, label: key, type: 'split', time });
const measure = (key, unit = 'count') => ({ key, label: key === 'cost' ? 'Cost' : key, type: 'measure', unit });
const today = new Date().toISOString().slice(0, 10);
const card = (type, ql, splits, rows, before, x = {}) => ({
  type,
  title: 'T',
  w: 6,
  ql,
  data: { days: 30, columns: [...splits, measure('cost', 'usd')], rows },
  beforeData: before && { rows: before },
  ...x,
});

test('a card states a total only when its rows add up to it', () => {
  const rows = [
    { project: 'a', cost: 60 },
    { project: 'b', cost: 40 },
  ];
  const f = C.figureOf(card('drops', 'SHOW cost BY project', [split('project')], rows, [{ project: 'a', cost: 50 }]));
  assert.deepEqual([f.now, f.before, f.unit, f.upIs], [100, 50, 'usd', 'bad']);
  assert.equal(
    C.figureOf(card('bars', 'SHOW cost BY project TOP 2', [split('project')], rows, [])),
    null,
    'a list cut by TOP is not the whole',
  );
  assert.equal(
    C.figureOf(card('bars', 'SHOW cost BY project TOP 5', [split('project')], rows, []))?.now,
    100,
    'a TOP that cut nothing is',
  );
  assert.equal(
    C.figureOf(card('bars', 'SHOW cost BY skill', [split('skill')], [{ skill: 'x', cost: 1 }], [])),
    null,
    'skills run inside each other',
  );
  assert.equal(C.figureOf(card('table', 'SHOW cost BY project', [split('project')], rows, [])), null);
  const n = {
    type: 'number',
    title: '',
    ql: 'SHOW cost',
    data: { days: 7, columns: [measure('cost', 'usd')], rows: [{ cost: 0 }] },
    before: 5,
  };
  assert.equal(
    C.figureOf(n, '2001-01-01').missing,
    '2001-01-01',
    'nothing has come in since before the period: not a zero',
  );
  assert.equal(C.figureOf(n, today).missing, null);
});

test('a card leads to the place of Home that shows the same thing, with its period', () => {
  const at = (ql, type = 'bars', days = 7) => C.placeOf({ type, ql }, days, [{ id: 'u_1', name: 'Adam' }]);
  assert.equal(at('SHOW cost'), '#/home/usage?days=7');
  assert.equal(at('SHOW cost BY day WHERE project = "a b"'), '#/home/project/a%20b?days=7');
  assert.match(at('SHOW cost BY skill'), /^#\/home\/skills/);
  assert.match(at('SHOW uses BY day WHERE mcp = "linear"'), /^#\/home\/server\/linear/);
  assert.match(at('SHOW cost WHERE person = "Adam"'), /^#\/(person|home\/person)\/u_1/);
  assert.match(at('SHOW errors BY day'), /show=failures/);
  assert.match(at('SHOW sessions'), /^#\/sessions/);
  assert.equal(at('not a line'), '');
  assert.equal(C.placeOf({ type: 'text', text: 'hi' }), '');
  assert.equal(C.placeOf({ type: 'answers', campaign: 'c 1' }), '#/c/c%201');
  assert.ok(!at('SHOW cost', 'number', 1).includes('days='), 'Home has no view of one day');
  assert.equal(C.rowHref('', 'project', null), '');
  assert.equal(C.rowHref('2026-01-01', 'day', null), '');
  assert.equal(
    C.rowHref('team:deploy', 'skill', parseShow('SHOW cost BY skill WHERE project = "a"'), 7),
    '#/home/skill/team%3Adeploy?in=a&days=7',
  );
});

test('every kind of card draws: full, empty, broken, and with names that are code', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const chartBox = () => '<div class="chart"></div>';
  const many = Array.from({ length: 30 }, (_, i) => ({ project: `p${i}`, cost: 30 - i }));
  const all = [
    card('bars', 'SHOW cost BY project', [split('project')], many, []),
    card('drops', 'SHOW cost BY project', [split('project')], many, [{ project: 'p1', cost: 3 }]),
    card('table', 'SHOW cost BY project', [split('project')], many),
    card('line', 'SHOW cost BY day', [split('day', true)], [{ day: today, cost: 3 }], []),
    card('bars', 'SHOW cost BY project', [split('project')], [{ project: bad, cost: 1 }], []),
    card('bars', 'SHOW cost BY project', [split('project')], [], []),
    {
      type: 'number',
      title: bad,
      ql: 'SHOW cost',
      data: { days: 30, columns: [measure('cost', 'usd')], rows: [{ cost: 3 }] },
      before: null,
    },
    { type: 'text', title: bad, text: bad },
    { type: 'bars', title: 'x', ql: 'nope', error: bad },
    { type: 'bars', title: 'x', ql: 'SHOW cost' },
    {
      type: 'answers',
      title: '',
      campaign: 'c',
      answers: { id: 'c', name: bad, active: true, status: { state: 'waiting' }, items: [] },
    },
  ];
  for (const b of all) {
    const html = C.cardInner(b, { href: '#/home', days: 30, last: today, people: [], chartBox, fmtVal: String });
    assert.ok(
      html.length > 10 && !html.includes('<img') && !/undefined|NaN|\[object/.test(html),
      `${b.type}: ${html.slice(0, 200)}`,
    );
    assert.ok(!/ style="/.test(html), 'the content policy allows no inline style');
  }
  const list = C.cardInner(all[0], { days: 30, chartBox, fmtVal: String });
  assert.match(list, /Show all 30/);
  assert.equal((list.match(/<li/g) ?? []).length, 30, 'the rest is there, folded');
  const two = {
    ...card(
      'bars',
      'SHOW cost BY project, model',
      [split('project'), split('model')],
      many.map((r) => ({ ...r, model: 'm' })),
    ),
  };
  assert.equal(
    (C.cardInner(two, { days: 30, chartBox, fmtVal: String }).match(/<li/g) ?? []).length,
    30,
    'a list by two splits keeps every row',
  );
  assert.match(C.cardInner(all[5], { days: 7, chartBox }), /data-vw-days="90"/);
  assert.ok(
    !C.cardInner(all[5], { days: 7, chartBox, quiet: true }).includes('data-vw-days'),
    'with nothing connected a longer period is no help',
  );
  for (const w of [150, 320, 600, 1100]) {
    const d = C.dropsSvg(
      (n) => C.dropItems(all[1], n),
      w,
      224,
      (s, size) => s.length * size * 0.55,
    );
    assert.ok(d.n >= 1 && !/NaN|undefined/.test(d.html), `drops at ${w}`);
  }
  const mini = C.miniSvg(all);
  assert.ok(mini.startsWith('<svg') && !/NaN|undefined|<img/.test(mini));
  assert.ok(C.miniSvg([]).startsWith('<svg'));
});

test('the editor offers only what reads: each shape fits any line it is given', () => {
  const lines = [
    'SHOW cost',
    'SHOW cost BY day',
    'SHOW tokens BY week, project',
    'SHOW cost, tokens BY project, person TOP 9',
    'SHOW errors BY skill WHERE project = "a"',
    'SHOW cost BY day, model LAST 7d',
    'SHOW uses BY mcp TOP 5',
    'SHOW seconds BY day WHERE skill = "x"',
  ];
  for (const ql of lines)
    for (const [shape] of E.SHAPES.filter(([s]) => !['answers', 'text'].includes(s))) {
      const q = E.fitLine(shape, parseShow(ql));
      const b = E.blockOf(E.fitLine && ql, { type: undefined });
      assert.doesNotThrow(() => cleanBlock(b), ql);
      assert.ok(E.measuresFor(q).includes(q.measures[0]), `${shape} of ${ql}`);
      assert.ok(BLOCKS[E.typeOf(shape, q)], `${shape} of ${ql}`);
    }
  assert.equal(C.titleFor('drops', 'SHOW cost BY project'), 'Cost by project');
  assert.equal(E.shapeOf({ type: 'bars', ql: 'SHOW cost BY day, model' }), 'time');
  assert.equal(E.shapeOf({ type: 'bars', ql: 'SHOW cost BY model' }), 'bars');
  assert.ok(cleanBlock(E.nextCard([])) && cleanBlock(E.nextCard(cleanBlocks([{ type: 'number', ql: 'SHOW cost' }]))));
});

test('moving, sizing, naming and keeping a card the same card', () => {
  assert.deepEqual(C.movedTo(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(C.movedTo(['a', 'b', 'c'], 2, -4), ['c', 'a', 'b']);
  assert.deepEqual([1, 3.4, 5.2, 7.1, 40].map(C.nearestWidth), [3, 3, 6, 8, 12]);
  const n = { type: 'number', w: 3 };
  assert.deepEqual(
    C.phoneSpans([n, n, n, { type: 'line', w: 12 }, n]),
    [1, 1, 2, 2, 2],
    'a small card with no pair takes the row',
  );
  assert.equal(C.freeName(['Cost', 'Cost 2'], 'Cost'), 'Cost 3');
  assert.equal(C.freeName([], 'Cost'), 'Cost');
  const one = C.keepKeys(
    [],
    [
      { type: 'number', title: 'A', ql: 'SHOW cost', w: 3 },
      { type: 'number', title: 'B', ql: 'SHOW tokens', w: 3 },
    ],
  );
  const two = C.keepKeys(one, [
    { type: 'number', title: 'B', ql: 'SHOW tokens', w: 3 },
    { type: 'number', title: 'A', ql: 'SHOW cost', w: 3 },
  ]);
  assert.deepEqual(
    two.map((b) => b.key),
    [one[1].key, one[0].key],
  );
  assert.deepEqual(C.bare({ type: 'text', title: 'x', text: 'y', w: 6, key: 1, data: {} }), {
    type: 'text',
    title: 'x',
    w: 6,
    text: 'y',
  });
});

test('the server: drops and answers in a view, a card before it is saved, and a save that does not undo another', async (t) => {
  const srv = await startServer({ openSignup: true });
  t.after(() => srv.close());
  const api = client(srv.origin);
  await signUp(api, srv.origin);
  const ok = async (path, body) => {
    const r = await api.post(path, body);
    assert.equal(r.status, 200, `${path}: ${r.text}`);
    return r.data;
  };
  const campaign = await ok('/api/app/campaigns', {
    name: 'Deploys',
    active: false,
    items: [{ type: 'question', text: 'Did it work?', kind: 'yes_no' }],
  });
  const blocks = [
    { type: 'drops', title: 'Projects', ql: 'SHOW cost BY project' },
    { type: 'answers', title: '', campaign: campaign.id },
  ];
  const { id } = await ok('/api/app/boards', { name: 'Mine', blocks });
  const read = async () => (await api.get(`/api/app/boards/${id}`)).data;
  const b = await read();
  assert.deepEqual(
    b.blocks.map((x) => [x.type, x.w, Boolean(x.data), x.error]),
    [
      ['drops', 6, true, undefined],
      ['answers', 6, true, undefined],
    ],
  );
  assert.equal(b.blocks[1].answers.name, 'Deploys');
  assert.ok(!(b.campaigns ?? []).some((c) => c.id === campaign.id), 'a campaign with its own card is not said twice');
  assert.equal(
    (await api.post('/api/app/boards', { name: 'x', blocks: [{ type: 'drops', ql: 'SHOW cost BY day' }] })).status,
    400,
    'a drop is a thing, not a day',
  );
  assert.equal(
    (await api.post('/api/app/boards', { name: 'x', blocks: [{ type: 'answers', campaign: 'c_nope' }] })).status,
    400,
  );

  const seen = await ok('/api/app/blocks', { blocks: [...blocks, { type: 'number', ql: 'SHOW cost' }], days: 7 });
  assert.deepEqual([seen.days, seen.blocks.length, seen.blocks.every((x) => x.data && !x.error)], [7, 3, true]);
  assert.equal((await api.post('/api/app/blocks', { blocks: Array(MAX_BLOCKS + 1).fill(blocks[0]) })).status, 400);
  assert.equal((await api.get('/api/app/boards')).data.boards.length > 0, true);

  const saved = await ok(`/api/app/boards/${id}`, { name: 'Ours', was: b.updatedAt });
  assert.ok(saved.updatedAt);
  const clash = await api.post(`/api/app/boards/${id}`, { name: 'Theirs', was: '2001-01-01T00:00:00.000Z' });
  assert.equal(clash.status, 409);
  assert.equal((await read()).name, 'Ours');
  await ok(`/api/app/boards/${id}`, { name: 'As before' }); // an older plugin sends no "was"

  await ok(`/api/app/campaigns/${campaign.id}/delete`, {});
  const after = await read();
  assert.match(after.blocks[1].error, /deleted/);
  await ok(`/api/app/boards/${id}`, { blocks: after.blocks.map(C.bare) }); // the card of a deleted campaign does not block a save

  const other = client(srv.origin);
  assert.equal((await other.post('/api/app/blocks', { blocks })).status, 401, 'signed in only');
  const mine = await ok('/api/app/campaigns', {
    name: 'Secret',
    active: false,
    items: [{ type: 'question', text: 'Did it work?', kind: 'yes_no' }],
  });
  await signUp(other, srv.origin, undefined, { workspaceName: 'Other', name: 'Bob' });
  const seenBy = await other.post('/api/app/blocks', { blocks: [{ type: 'answers', campaign: mine.id }] });
  assert.ok(seenBy.status === 400 && !seenBy.text.includes('Secret'), 'a campaign of another workspace is not there');
  assert.equal(
    (await other.post('/api/app/boards', { name: 'x', blocks: [{ type: 'answers', campaign: mine.id }] })).status,
    400,
  );
});

test('a card says what its figure was as the note does: no share, no arrow, no line of the period before', () => {
  const cost = { key: 'cost', label: 'Cost', type: 'measure', unit: 'usd' };
  const plain = (html) =>
    html
      .replace(/<title>.*?<\/title>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const number = (now, before) =>
    C.cardBody({
      type: 'number',
      title: 'Cost',
      ql: 'SHOW cost',
      before,
      data: { days: 30, columns: [cost], rows: [{ cost: now }] },
    });
  assert.equal(plain(number(4600, 3806).body), '$4,600 +$794 was $3,806');
  assert.equal(plain(number(500, 491).body), '$500 About the same, was $491');
  assert.equal(plain(number(500, null).body), '$500', 'nothing known of the time before: nothing said');
  assert.equal(plain(number(0, 52).body), '$0.00 was $52');

  // By day: the figure of the card says the change, the chart draws only what is asked for.
  const day = { key: 'day', label: 'Day', type: 'split', time: true };
  const rows = [
    { day: '2026-12-16', cost: 3 },
    { day: '2026-12-17', cost: 5 },
  ];
  let spec = null;
  const chart = C.cardBody(
    {
      type: 'line',
      ql: 'SHOW cost BY day',
      data: { days: 2, from: '2026-12-16', columns: [day, cost], rows },
      beforeData: { rows: [{ day: '2026-12-14', cost: 1 }] },
    },
    { days: 2, chartBox: (x) => ((spec = x), '') },
  );
  assert.equal(plain(chart.head), '$8.00 +$7.00 was $1.00');
  assert.equal(spec.before, undefined);
});

test('a list in a card says a change only where every other list does, and rings only that', () => {
  const plain = (html) =>
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const card = (more = {}) => ({
    type: 'bars',
    ql: 'SHOW cost BY routine',
    data: {
      days: 30,
      columns: [
        { key: 'routine', label: 'Routine', type: 'split' },
        { key: 'cost', label: 'Cost', type: 'measure', unit: 'usd' },
      ],
      rows: [
        { routine: 'nightly', cost: 1214 },
        { routine: 'digest', cost: 88 },
      ],
    },
    beforeData: {
      rows: [
        { routine: 'nightly', cost: 402 },
        { routine: 'digest', cost: 50 },
        { routine: 'old', cost: 9 },
      ],
    },
    ...more,
  });
  const asked = [];
  const tell = (project) => (kind, name) => {
    asked.push([project, kind, name]);
    return { delta: name === 'nightly' ? 812 : null };
  };
  const { body } = C.cardBody(card(), { days: 30, tell });
  assert.deepEqual(
    [...body.matchAll(/<li class="vw-row">([\s\S]*?)<\/li>/g)].map((m) => plain(m[1])),
    ['nightly +$812 $1,214', 'digest $88.00'],
  );
  assert.match(body, /title="\$1,214\.00, was \$402\.00"/, 'what it was stands in the title');
  assert.deepEqual(asked[0], [null, 'routine', 'nightly']);
  // Without the weeks, over another period than the page's, or of anything but cost, a list says no change.
  const quiet = (b, o) => !/[+−]\$/.test(plain(C.cardBody(b, o).body));
  assert.ok(quiet(card(), { days: 30 }));
  assert.ok(quiet(card({ ql: 'SHOW cost BY routine LAST 7d' }), { days: 30, tell }));
  assert.ok(quiet(card({ ql: 'SHOW cost BY routine WHERE person = "ana"' }), { days: 30, tell }));
  asked.length = 0;
  C.cardBody(card({ ql: 'SHOW cost BY routine WHERE project = "api"' }), { days: 30, tell });
  assert.equal(asked[0][0], 'api', 'inside one project the change is the one there');
  assert.deepEqual(
    C.dropItems(card(), 6, { days: 30, tell }).map((i) => [i.label, i.chg?.text ?? null, i.back]),
    [
      ['nightly', '+$812', 402],
      ['digest', null, 88],
    ],
  );
  // The dots of a view are those of the graph: what came on top is a ring round what it was, a fine line says how large one was that shrank.
  const drawn = (delta) => {
    const items = (most) =>
      C.dropItems(card(), most, {
        days: 30,
        tell: () => (kind, name) => ({ delta: name === 'nightly' ? delta : null }),
      });
    const { html } = C.dropsSvg(items, 400, 224, (t) => t.length * 7);
    return ['vw-dot', 'vw-top', 'vw-old'].map((c) => html.split(`class="${c}"`).length - 1);
  };
  assert.deepEqual(
    [drawn(812), drawn(-812), drawn(1214), drawn(null)],
    [
      [2, 1, 0],
      [2, 0, 1],
      [2, 0, 0],
      [2, 0, 0],
    ],
  );
});

test('a view shows the weeks of a cost as the note does: the bars of the app, because of what and since when', () => {
  const plain = (html) => html.replace(/<[^>]+>/g, '');
  const weeks = { ...card('bars', 'SHOW cost BY week', [split('week', true)], []), title: '' };
  const place = (ql, type) => C.weeksOf({ type: type ?? 'bars', ql });
  assert.deepEqual(place('SHOW cost BY week'), { kind: 'all' });
  assert.deepEqual(place('SHOW cost BY week WHERE project = "api"', 'line'), { kind: 'project', name: 'api' });
  assert.deepEqual(place('SHOW cost BY week WHERE routine = "nightly" AND project = "api"'), {
    kind: 'routine',
    name: 'nightly',
    project: 'api',
  });
  for (const ql of [
    'SHOW cost BY day',
    'SHOW errors BY week',
    'SHOW cost BY week, project',
    'SHOW cost BY week LAST 30d',
    'SHOW cost BY week WHERE project = "api-*"',
    'SHOW cost BY week WHERE person = "adam"',
  ])
    assert.equal(place(ql), null, ql);
  assert.equal(place('SHOW cost BY week', 'table'), null);
  assert.equal(C.titleFor('bars', 'SHOW cost BY week'), 'Cost each week');

  const asked = [];
  const story = (at) => {
    asked.push(at);
    return {
      own: null,
      cause: {
        kind: 'routine',
        name: 'nightly',
        label: 'nightly',
        project: 'api',
        first: '+$812',
        words: 'every hour since 26 Nov',
      },
      bars: {
        tone: 'project',
        weeks: ['2026-11-16', '2026-11-23', '2026-11-30'],
        part: [false, false, false],
        values: [90, 120, 60],
        unit: 'usd',
        parts: { names: ['People', 'Routines'], runs: [10, 40, 20], now: { all: 200, runs: 60 }, week: null },
        mark: null,
        running: true,
        say: [],
        at: null,
      },
    };
  };
  const { body } = C.cardBody(weeks, { days: 30, story });
  assert.deepEqual(asked, [{ kind: 'all' }]);
  assert.match(plain(body), /nightly \+\$812, every hour since 26 Nov/);
  assert.match(body, /href="#\/home\/routine\/nightly\?in=api&amp;days=30"/, 'the line leads to its cause');
  assert.equal(body.match(/data-week="/g).length, 3, 'every week is there, though the period holds none of them');
  assert.ok(!body.includes('vw-none'));
  assert.equal(C.toneOf(weeks), C.toneOf({ type: 'drops', ql: 'SHOW cost BY project' }));
  // Not read yet, or a line of its own days: the chart of the answer, or its own words.
  assert.match(C.cardBody(weeks, { days: 30 }).body, /Nothing in this period/);
});

test('a view says a sum once: a card beside a number that says it already keeps quiet', () => {
  const number = card('number', 'SHOW cost', [], [{ cost: 30 }], null, { before: 10 });
  const list = (dim, where = '') =>
    card('bars', `SHOW cost BY ${dim}${where}`, [split(dim)], [{ [dim]: 'a', cost: 30 }]);
  const heads = (blocks) => {
    const sums = C.sumsOnce(blocks);
    return blocks.map((b, i) => /vw-fig/.test(C.cardInner(b, { days: 30, sum: sums[i], chartBox: () => '' })));
  };
  assert.deepEqual(heads([list('project'), number]), [false, false], 'the number says it, wherever it stands');
  assert.deepEqual(heads([list('project'), list('model')]), [true, false], 'without a number the first list does');
  assert.deepEqual(
    heads([number, list('model', ' WHERE project = "a"')]),
    [false, true],
    'the sum of one project is another sum',
  );
});

test('a view made for a week opens on last week, any other on the period of the app', () => {
  assert.deepEqual([viewPeriod(7, 30), viewPeriod(30, 90), viewPeriod(undefined, 30)], [lastWeek(), 90, 30]);
});
