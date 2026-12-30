// The graph as data (web/graph-data.mjs): one parent each, sums that agree with the usage, links that point at real dots, addresses
// that lead back to the same dot. Made-up names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexWorld, stateOf, viewOf, pageOf, withRested } from '../web/world.mjs';
import { routeOf } from '../web/routes.mjs';
import {
  graphOf,
  idOf,
  parentOf,
  nodeOf,
  nodeOfPage,
  hrefAt,
  pathOf,
  kidsOf,
  sizeOf,
  saysOf,
  figure,
  linksOf,
  GROUPS,
} from '../web/graph-data.mjs';

const thing = (kind, name, rows, o = {}) => ({
  kind,
  name,
  unit: kind === 'server' ? 'calls' : 'usd',
  now: Object.values(rows).reduce((a, r) => a + (r[0] ?? 0), 0),
  before: Object.values(rows).reduce((a, r) => a + (r[1] ?? 0), 0),
  more: {},
  in: rows,
  ...o,
});
/** Two projects (one with a "/" in its name), three skills, a server, a routine that needs a look, two people of whom one spent nothing. */
const world = () =>
  indexWorld({
    name: 'Acme',
    days: 30,
    projects: ['api', 'a/b'],
    placed: {},
    totals: { cost: { now: 150, before: 60 }, errors: { now: 9, before: 3 }, answers: { now: 4, before: 0 } },
    answered: { skill: { now: 3, before: 0, in: { 0: [3, 0] } } },
    things: [
      {
        ...thing('project', 'api', { 0: [100, 40, 9, 3, 4, 0] }),
        errors: { now: 9, before: 3 },
        answers: { now: 4, before: 0 },
      },
      thing('project', 'a/b', { 1: [50, 20] }),
      thing('model', 'claude-opus-5', { 0: [100, 40], 1: [50, 20] }),
      thing('person', 'Ana', { 0: [100, 40], 1: [50, 20] }, { uid: 'u1' }),
      thing('skill', 'x:ship', { 0: [80, 10, 5, 0, 2, 0], 1: [10, 0] }),
      thing('skill', 'y:ship', { 0: [60, 0, 0, 0, 2, 0] }),
      thing('skill', 'gone', { 1: [0, 5] }),
      thing('server', 'linear', { 0: [30, 60] }),
      thing('routine', 'nightly', { 0: [2, 0, 1, 0] }, { alert: true }),
      thing('theme', 'flaky', { 0: [0, 0, 0, 0, 4, 0] }),
    ],
  });
const campaigns = [
  { id: 'c1', name: 'Off', active: false, runs: 90, trend: { before: 2 }, covers: { skill: ['*'] } },
  {
    id: 'c2',
    name: 'Ship watch',
    active: true,
    runs: 12,
    trend: { before: 24 },
    covers: { skill: ['x:ship'], project: ['API'], mcp: ['nobody'] },
  },
];
const people = [
  { id: 'u1', name: 'Ana', teams: ['t1'] },
  { id: 'u2', name: 'Ben', teams: ['t1'] },
];
const all = () =>
  graphOf({
    world: world(),
    campaigns,
    people,
    teams: [{ id: 't1', name: 'Core' }],
    boards: [{ id: 'b1', name: 'Overview', blocks: 8 }],
    days: 7,
  });

test('every node has one parent, one id and an address; brothers stand by size, live campaigns first', () => {
  const g = all();
  assert.equal(new Set(g.nodes.map((n) => n.id)).size, g.nodes.length);
  assert.equal(g.byId.size, g.nodes.length);
  for (const n of g.nodes) {
    // Who is in a team stands under it, and keeps the address of a person.
    if (n.kind !== 'person') assert.equal(n.parent, parentOf(n.id));
    if (n.parent) assert.ok(g.byId.get(n.parent).kids.includes(n.id), n.id);
    assert.equal(n.depth, pathOf(g, n.id).length - 1);
    assert.match(n.href, /^#\/(home|board\/)/);
  }
  assert.deepEqual(
    kidsOf(g, 'all').map((n) => n.label),
    ['Usage', 'Campaigns', 'Team', 'Views'],
  );
  assert.deepEqual(
    kidsOf(g, 'usage').map((n) => n.name),
    ['api', 'a/b'],
  );
  assert.deepEqual(
    kidsOf(g, 'usage/api').map((n) => n.of),
    GROUPS,
  );
  assert.deepEqual(
    kidsOf(g, 'campaigns').map((n) => [n.name, Boolean(n.off)]),
    [
      ['Ship watch', false],
      ['Off', true],
    ],
  );
  assert.equal(idOf.project('a/b'), 'usage/a%2Fb');
  assert.deepEqual(
    kidsOf(g, idOf.group('api', 'skill')).map((n) => n.label),
    ['ship (x)', 'ship (y)'],
  );
});

test('a dot says what its place says: the same sums as the usage, answers once, dollars that count twice never added', () => {
  const g = all();
  const w = world();
  for (const n of g.nodes.filter(
    (x) => ['region', 'project', 'group', ...GROUPS].includes(x.kind) && x.id.startsWith('usage'),
  )) {
    for (const lens of ['cost', 'failures', 'answers']) {
      const f = figure(n, lens);
      if (!f || n.counted) continue;
      const r = routeOf(hrefAt(n, { show: lens, days: 7 }));
      const v = viewOf(w, stateOf(r.args, r.query, 7));
      if (n.id !== 'usage' && (v.state.at === 'thing' ? v.first : v.state.show) !== lens) continue; // nothing there: the place falls back to the cost
      assert.deepEqual([f.now, f.before], [v.total.now, v.total.before], `${n.id} ${lens}`);
    }
  }
  const skills = g.byId.get(idOf.group('api', 'skill'));
  assert.equal(skills.counted, true, '$140 of skills in a project of $100');
  assert.equal(saysOf(skills).text, '2 skills');
  assert.equal(figure(skills, 'answers').now, 3);
  assert.equal(figure(g.byId.get(idOf.group('api', 'server')), 'failures'), null, 'not counted per server');
  assert.deepEqual(saysOf(g.byId.get(idOf.group('api', 'server'))), { text: '30 calls', plus: '' });
});

test('the size of a dot follows the lens; what is not counted has none', () => {
  const g = all();
  const api = g.byId.get('usage/api');
  assert.deepEqual(
    ['cost', 'failures', 'answers', 'people'].map((lens) => sizeOf(api, lens)),
    [100, 9, 4, 100],
    'who works where is shown over the cost',
  );
  assert.equal(sizeOf(g.byId.get(idOf.thing('api', 'server', 'linear')), 'failures'), null);
  assert.equal(sizeOf(g.byId.get('campaigns/c2'), 'failures'), 12, 'a campaign has one figure, whatever the lens');
  assert.deepEqual(saysOf(g.byId.get('campaigns/c2')), { text: '12 tasks', plus: '' });
  assert.deepEqual(
    [saysOf(g.byId.get('team')).text, saysOf(g.byId.get('views')).text, saysOf(g.byId.get('team/p:u2')).text],
    ['2 people', '1 view', ''],
  );
});

test('links join real dots: one thing in two projects, a campaign and what it watches, a person, their team and their projects', () => {
  const g = all();
  for (const l of g.links) assert.ok(g.byId.has(l.a) && g.byId.has(l.b), `${l.a} ${l.b}`);
  const of = (id) =>
    linksOf(g, id)
      .map((l) => `${l.kind} ${l.node.id}`)
      .sort();
  assert.deepEqual(
    of('campaigns/c2'),
    ['covers usage/api', 'covers usage/api/skills/x%3Aship'],
    'on its biggest dot; "*" and a name nobody used are no link',
  );
  assert.deepEqual(of('campaigns/c1'), []);
  assert.deepEqual(of('team/p:u1'), ['in team/t:t1', 'works usage/a%2Fb', 'works usage/api']);
  assert.ok(of(idOf.thing('a/b', 'skill', 'x:ship')).includes('same usage/api/skills/x%3Aship'));
});

test('people stand under the first of their teams, once, and are joined to the others; who is in none stands under Team', () => {
  const people = [
    { id: 'u1', name: 'Sara', teams: ['t1'] },
    { id: 'u2', name: 'Adam', teams: ['t2', 't1'] },
    { id: 'u3', name: 'John', teams: ['t2'] },
    { id: 'u4', name: 'Lina', teams: [] },
  ];
  const teams = ['Design', 'Platform', 'Research'].map((name, i) => ({ id: `t${i + 1}`, name }));
  const g = graphOf({ people, teams, days: 7 });
  const under = (id) => g.byId.get(id).kids.map((k) => g.byId.get(k).label);
  assert.deepEqual(under('team'), ['Design', 'Platform', 'Research', 'Lina']);
  assert.deepEqual([under('team/t:t1'), under('team/t:t2')], [['Adam', 'Sara'], ['John']]);
  assert.equal(g.nodes.filter((n) => n.label === 'Adam').length, 1, 'one dot a person');
  assert.deepEqual(
    linksOf(g, 'team/p:u2')
      .filter((l) => l.kind === 'in')
      .map((l) => l.node.label),
    ['Design', 'Platform'],
  );
  assert.deepEqual(
    ['team', 'team/t:t1', 'team/t:t2', 'team/t:t3'].map((id) => saysOf(g.byId.get(id)).text),
    ['4 people', '2 people', '2 people', 'Nobody yet'],
    'each team counts everybody in it',
  );
  assert.equal(g.byId.get('team/t:t3').hollow, true);
  assert.deepEqual(
    pathOf(g, 'team/p:u1').map((n) => n.id),
    ['all', 'team', 'team/t:t1', 'team/p:u1'],
  );
  assert.equal(hrefAt(g.byId.get('team/p:u1'), { days: 7 }), '#/home/person/u1?days=7', 'the address stays');
  const hidden = graphOf({ people, teams, only: 'u1', days: 7 });
  assert.ok(!hidden.nodes.some((n) => n.kind === 'team'), 'no team where names are hidden');
});

test('an address and a node are one thing: there and back, with the lens and the period', () => {
  const g = all();
  for (const n of g.nodes.filter((x) => x.kind !== 'view'))
    for (const show of ['cost', 'failures']) {
      const r = routeOf(hrefAt(n, { show, days: 90 }));
      const s = stateOf(r.args, r.query, 90);
      assert.equal(pageOf(s), null, n.id);
      assert.deepEqual([nodeOf(s, g)?.id, s.show, s.days], [n.id, show, 90], n.id);
    }
  const on = (hash) => {
    const r = routeOf(hash);
    return nodeOf(stateOf(r.args, r.query, 7), g)?.id ?? null;
  };
  assert.equal(on('#/home/skill/x%3Aship'), 'usage/api/skills/x%3Aship', 'with no project: where it is biggest');
  assert.deepEqual(
    [on('#/home/skill/nope'), on('#/home/campaign/nope'), on('#/home/person/u2')],
    [null, null, 'team/p:u2'],
  );
  assert.equal(
    hrefAt(g.byId.get('campaigns'), { show: 'people', days: 7 }),
    '#/home/campaigns?days=7',
    'people are a lens of the usage only',
  );
  assert.equal(hrefAt(g.byId.get('usage'), { show: 'people', days: 7 }), '#/home/usage?show=people&days=7');
  assert.equal(hrefAt(g.byId.get('views/b1'), { days: 7 }), '#/board/b1?days=7', 'a view is a page');
  for (const [page, args, id] of [
    ['c', ['c1'], 'campaigns/c1'],
    ['board', ['b1'], 'views/b1'],
    ['team', [], 'team'],
    ['team', ['t1'], 'team/t:t1'],
    ['person', ['u1'], 'team/p:u1'],
    ['sessions', [], 'usage'],
    ['settings', [], null],
  ])
    assert.equal(nodeOfPage(page, args), id, page);
  assert.equal(nodeOfPage('sessions', [], { person: 'u1' }), 'team/p:u1', 'one person’s sessions are theirs');
});

test('what did not load is missing, and the rest stands', () => {
  const g = graphOf({ days: 7 });
  assert.deepEqual(
    kidsOf(g, 'all').map((n) => [n.id, n.missing]),
    [
      ['usage', true],
      ['campaigns', true],
      ['team', true],
      ['views', true],
    ],
  );
  assert.equal(saysOf(g.byId.get('usage')).text, 'Did not load');
  const part = graphOf({ world: world(), days: 7 });
  assert.ok(part.byId.has('team/p:u1'), 'who used it is known from the usage');
  assert.equal(
    graphOf({
      world: indexWorld({
        name: '',
        projects: [],
        things: [],
        totals: { cost: { now: 0, before: 0 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
      }),
      campaigns: [],
      people: [],
      teams: [],
      boards: [],
      days: 7,
    }).nodes.length,
    5,
    'an empty workspace is the whole and its four regions',
  );
});

test('a view that is made for a week leads to last week, whatever period the graph shows', () => {
  const g = graphOf({
    world: world(),
    boards: [
      { id: 'b1', name: 'Overview', blocks: 8, days: 30 },
      { id: 'b2', name: 'monday review', blocks: 7, days: 7 },
    ],
    days: 90,
  });
  assert.deepEqual(
    g.nodes.filter((n) => n.kind === 'view').map((n) => n.href),
    ['#/board/b1?days=90', '#/board/b2?week=last'],
  );
});

test('a project or a routine that rested in the period stays while one stands on it: $0, its dot, and nothing else is added', () => {
  const totals = { cost: { now: 5, before: 5 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } };
  const app = { kind: 'project', name: 'app', unit: 'usd', now: 5, before: 5, in: {} };
  const w = indexWorld({ projects: ['app'], things: [app], totals });
  const weeks = {
    weeks: ['2026-11-30', '2026-12-07', '2026-12-14'],
    projects: ['app', 'docs'],
    total: [17, 5, 5],
    things: [
      { kind: 'project', name: 'app', unit: 'usd', w: [5, 5, 5] },
      { kind: 'project', name: 'docs', unit: 'usd', w: [12, 0, 0] },
      { kind: 'routine', name: 'link-check', unit: 'usd', w: [3, 0, 0], in: { 1: [3, 0, 0] } },
    ],
  };
  const days = '2026-12-14';
  const stand = (hash) => {
    const r = routeOf(`${hash}?week=${days}`);
    const s = stateOf(r.args, r.query, days);
    return { s, rested: withRested(w, weeks, s) };
  };
  for (const [hash, id] of [
    ['#/home/project/docs', 'usage/docs'],
    ['#/home/project/DOCS', 'usage/docs'],
    ['#/home/routine/link-check', 'usage/docs/routines/link-check'],
  ]) {
    const { s, rested } = stand(hash);
    assert.equal(viewOf(w, s).missing, true, 'the server says nothing of it in that week');
    const v = viewOf(rested, s);
    assert.deepEqual([v.missing, v.total.text], [false, '$0'], hash);
    const g = graphOf({ world: rested, weeks, days });
    assert.equal(nodeOf(v.state, g)?.id, id);
    assert.equal(g.byId.get('usage').kids.length, 2);
    assert.equal(rested.totals.cost.now, 5);
  }
  for (const hash of ['#/home/usage', '#/home/project/app', '#/home/project/nobody', '#/home/skills'])
    assert.equal(stand(hash).rested, w, hash);
  assert.equal(withRested(w, null, stand('#/home/project/docs').s), w, 'without the weeks nobody knows it');
});
