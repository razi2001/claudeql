// What the figures of the graph are of: one person or everyone (whose=, #/home/…?who=), one project or all of them (?from=), and the
// small projects as one place, "Other projects". Made-up names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fillDemo } from '../scripts/demo-data.mjs';
import { OTHERS, drawn, graphOf, hrefAt, idOf, nodeOf, pathOf } from '../web/graph-data.mjs';
import { inWords, titleOfOne } from '../web/names.mjs';
import { moreOf, noteOf } from '../web/notes.mjs';
import { createStore } from '../web/store.mjs';
import { rowsOf, treeHtml } from '../web/tree.mjs';
import { crumbsOf, dotOf, nameIn, rowOf, sessionsPath, underPerson, viewCrumbs } from '../web/whose.mjs';
import { hrefOf, indexWorld, placeKey, stateOf, viewOf, whoseAt } from '../web/world.mjs';
import { routeOf } from '../web/routes.mjs';
import { awayFromMidnight, client, startServer, tempDir } from './helpers.mjs';

const at = (hash) => {
  const { args, query } = routeOf(hash);
  return stateOf(args, query, 30);
};
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `${what}: ${a} and ${b}`);

test('the server answers for one person alone, and the people add up to everyone', async () => {
  await awayFromMidnight();
  const file = path.join(tempDir(), 'company.db');
  await fillDemo(file);
  const s = await startServer({ dbFile: file, clerk: null, signIn: 'link' });
  try {
    const users = s.app.db.all('SELECT id, role FROM users');
    let cookie;
    s.app.startSession({ setHeader: (_, v) => (cookie = v.split(';')[0]) }, users.find((u) => u.role === 'owner').id);
    const c = client(s.origin);
    const get = (p) => c.get(p, { cookie });
    const all = indexWorld((await get('/api/app/world?days=30')).data);
    let sum = 0;
    for (const { id } of users) {
      const r = await get(`/api/app/world?days=30&whose=${id}`);
      assert.equal(r.status, 200, r.text);
      const mine = indexWorld(r.data);
      sum += mine.totals.cost.now;
      const person = all.byKind.person.find((p) => p.uid === id);
      near(mine.totals.cost.now, person?.now ?? 0, 'the total of a person');
      for (const p of mine.byKind.project)
        near(p.now, person.in[all.index.get(p.name)]?.[0] ?? 0, `what a person spent in ${p.name}`);
      const weeks = (await get(`/api/app/weeks?whose=${id}`)).data;
      assert.ok(
        weeks.total.reduce((a, x) => a + x, 0) <=
          (await get('/api/app/weeks')).data.total.reduce((a, x) => a + x, 0) + 0.02,
      );
    }
    near(sum, all.totals.cost.now, 'all people');
    // Everybody's answer is not the one of the person asked before.
    near(indexWorld((await get('/api/app/world?days=30')).data).totals.cost.now, all.totals.cost.now, 'asked again');
    assert.equal((await get('/api/app/world?days=30&whose=usr_nobody')).status, 404);
    // Where names are hidden, nobody asks for one other person, and one's own usage is still there.
    s.app.db.run('UPDATE workspaces SET names_hidden_at = ?', new Date().toISOString());
    const [me, other] = [users.find((u) => u.role === 'owner').id, users.find((u) => u.role !== 'owner').id];
    assert.equal((await get(`/api/app/world?days=30&whose=${me}`)).status, 200);
    assert.equal((await get(`/api/app/world?days=30&whose=${other}`)).status, 403);
  } finally {
    await s.close?.();
  }
});

/** Two large projects and `n` tiny ones; Sara works in the first, John in both. */
const company = (n) => {
  const names = ['api', 'web', ...Array.from({ length: n }, (_, i) => `tiny-${i}`)];
  const cost = (i) => (i === 0 ? 600 : i === 1 ? 300 : 1);
  const thing = (kind, name, rows, o = {}) => ({
    ...{ kind, name, unit: 'usd', more: {}, in: rows },
    now: Object.values(rows).reduce((a, r) => a + r[0], 0),
    before: Object.values(rows).reduce((a, r) => a + r[1], 0),
    ...o,
  });
  const each = Object.fromEntries(names.map((_, i) => [i, [cost(i), cost(i) / 2]]));
  const total = names.reduce((a, _, i) => a + cost(i), 0);
  return indexWorld({
    ...{ name: 'Acme', days: 30, projects: names, placed: {}, answered: {} },
    totals: { cost: { now: total, before: total / 2 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
    things: [
      ...names.map((name, i) => thing('project', name, { [i]: each[i] })),
      thing('model', 'claude-opus-5', each),
      thing('person', 'Sara', { 0: [100, 50] }, { uid: 'u1' }),
      thing('person', 'John', { ...each, 0: [500, 250] }, { uid: 'u2' }),
    ],
  });
};

test('small projects are one place, with their sum', () => {
  const g = graphOf({ world: company(5) });
  const others = g.byId.get(OTHERS);
  assert.equal(others.label, 'Other projects');
  assert.equal(others.now, 5);
  assert.equal(others.kids.length, 5);
  assert.equal(g.byId.get(idOf.project('api')).parent, 'usage');
  assert.deepEqual(
    pathOf(g, idOf.project('tiny-1'))
      .map((n) => n.id)
      .slice(-3),
    ['usage', OTHERS, idOf.project('tiny-1')],
  );
  const kids = g.byId.get('usage').kids;
  assert.deepEqual([...kids].sort(), [idOf.project('api'), idOf.project('web'), OTHERS].sort());
  assert.equal(
    kids.reduce((a, k) => a + g.byId.get(k).now, 0),
    905,
    'nothing is lost',
  );
  // Drawn, they are one dot; the one that one stands in has its own, with what is in it.
  const home = drawn(g, 'usage');
  assert.ok(!home.byId.has(idOf.project('tiny-1')));
  assert.ok(home.links.every((l) => home.byId.has(l.a) && home.byId.has(l.b)));
  const inside = drawn(g, idOf.project('tiny-1'));
  assert.equal(inside.byId.get(idOf.project('tiny-1')).parent, 'usage');
  assert.ok(!inside.byId.has(idOf.project('tiny-2')));
  assert.equal(drawn(g, 'usage'), home, 'the same drawing for the same place');
  assert.equal(nodeOf(at('#/home/others'), g).id, OTHERS);
});

test('one small project alone keeps its name, and without small ones nothing changes', () => {
  for (const n of [0, 1]) {
    const g = graphOf({ world: company(n) });
    assert.ok(!g.byId.has(OTHERS));
    assert.equal(drawn(g, 'usage'), g);
    assert.equal(nodeOf(at('#/home/others'), g).id, 'usage');
  }
});

test('an address keeps whose usage it is, and where one came from', () => {
  for (const hash of ['#/home/usage?who=u1', '#/home/project/api?who=u1', '#/home/model/claude-opus-5?in=api&who=u1']) {
    const s = at(hash);
    assert.equal(s.who, 'u1', hash);
    const back = at(hrefOf(s));
    assert.equal(placeKey(back), placeKey(s), hash);
    assert.notEqual(placeKey(s), placeKey({ ...s, who: null }));
  }
  // The team, a person and the campaigns are of everybody.
  for (const hash of ['#/home/team?who=u1', '#/home/person/u2?who=u1', '#/home/campaigns?who=u1'])
    assert.ok(!at(hash).who, hash);
  const g = graphOf({ world: company(5) });
  const model = at('#/home/model/claude-opus-5?from=web');
  assert.equal(model.project, null);
  assert.equal(nodeOf(model, g).id, idOf.thing('web', 'model', 'claude-opus-5'), 'one stays at the same dot');
  assert.match(hrefAt(g.byId.get(idOf.project('api')), { who: 'u1' }), /who=u1/);
});

test('the store keeps the usage of a person apart, and the team stays whole', async () => {
  const calls = [];
  const world = (now) => ({
    ...{ name: 'Acme', projects: ['api'] },
    things: [{ kind: 'project', name: 'api', unit: 'usd', now, before: 1, more: {}, in: { 0: [now, 1] } }],
    totals: { cost: { now, before: 1 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
  });
  const api = async (url) => {
    calls.push(url);
    const part = url.split('/')[3].split('?')[0];
    if (part === 'world') return world(url.includes('whose=u1') ? 5 : 20);
    if (part === 'weeks') return { weeks: ['2026-12-07'], running: true, projects: ['api'], total: [1], things: [] };
    return { [part]: [] };
  };
  const store = createStore({ api, now: () => 1000 });
  const everyone = await store.mapOf(30);
  const one = await store.mapOf(30, { who: 'u1' });
  assert.equal(everyone.world.totals.cost.now, 20);
  assert.equal(one.world.totals.cost.now, 5);
  assert.equal(one.whole.totals.cost.now, 20);
  assert.equal(one.graph.byId.get('team').now, 20);
  assert.equal(one.graph.byId.get('usage').now, 5);
  assert.equal(store.peek(30).world.totals.cost.now, 20);
  assert.ok(calls.filter((u) => u.includes('whose=')).every((u) => /\/(world|weeks|months)\?/.test(u)));
});

/** What Sara alone used of company(5), as the store has it: the api project with one model, one skill and one routine. */
const sara = ({ only = null } = {}) => {
  const whole = company(5);
  if (only) whole.byKind.person = whole.byKind.person.filter((t) => t.uid === only); // the server sends nobody else
  const thing = (kind, name, now, o = {}) => ({
    ...{
      kind,
      name,
      unit: 'usd',
      now,
      before: now / 2,
      more: { uses: { now: 40, before: 9 }, runs: { now: 40, before: 9 } },
    },
    in: { 0: [now, now / 2, 0, 0, 0, 0, 40, 9] },
    ...o,
  });
  const world = {
    ...indexWorld({
      ...{ name: 'Acme', days: 30, projects: ['api'], placed: {}, answered: {} },
      totals: { cost: { now: 100, before: 50 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
      things: [
        thing('project', 'api', 100),
        thing('model', 'claude-opus-5', 100),
        thing('skill', 'review', 60),
        thing('routine', 'nightly', 20),
        thing('person', 'Sara', 100, { uid: 'u1' }),
      ],
    }),
    one: 'u1',
  };
  const people = [
    { id: 'u1', name: 'Sara' },
    { id: 'u2', name: 'John' },
  ];
  const map = { days: 30, world, whole, who: 'u1', weeks: null, people, only };
  return { ...map, graph: graphOf(map), all: graphOf({ world: whole, people, only }) };
};
const labels = (path) => path.map((p) => p.label).join(' / ');

test('the crumbs of one person’s usage go through the person, and each keeps what it is of', () => {
  const { graph: g, world } = sara();
  const look = { show: 'cost', days: 30, who: 'u1' };
  const crumbs = (hash) => crumbsOf(g, nodeOf(at(hash), g).id, look);
  const model = crumbs('#/home/model/claude-opus-5?in=api&who=u1');
  assert.equal(labels(model), 'Acme / Team / Sara / api / Models / opus-5');
  const [home, team, person, ...own] = model.map((p) => p.href);
  assert.ok([home, team, person].every((h) => !h.includes('who=')));
  assert.match(person, /^#\/home\/person\/u1\b/, 'the arrow of a project goes there');
  assert.ok(own.every((h) => h.includes('who=u1')));
  assert.equal(labels(crumbs('#/home/usage?who=u1')), 'Acme / Team / Sara / Usage');
  // A page has the same way: its details, a list, a kind over all projects.
  const page = (hash) => labels(viewCrumbs(g, viewOf(world, at(hash)), look));
  assert.equal(page('#/home/project/api/details?who=u1'), 'Acme / Team / Sara / api / Details');
  assert.equal(page('#/home/skills?who=u1'), 'Acme / Team / Sara / Skills');
  // Of everybody nothing changed.
  assert.equal(labels(crumbsOf(sara().all, idOf.project('api'), { show: 'cost', days: 30 })), 'Acme / Usage / api');
  // Where names are hidden one is "You"; of somebody who is not in the graph not even the id is said.
  const hid = sara({ only: 'u1' }).graph;
  assert.equal(nameIn(hid, 'u1'), 'You');
  assert.equal(labels(crumbsOf(hid, idOf.project('api'), { ...look, who: 'u2' })), 'Acme / Team / Person / api');
  assert.ok(!hid.nodes.some((n) => n.name === 'John'));
});

test('a place says whose usage it is in the same words everywhere', () => {
  const say = (hash, label, name = 'Sara') => titleOfOne(name, at(hash), label);
  assert.equal(say('#/home/usage?who=u1', 'Usage'), 'Sara’s usage');
  assert.equal(say('#/home/project/api?who=u1', 'api'), 'Sara in api');
  assert.equal(say('#/home/project/api/details?who=u1', 'api'), 'Sara in api');
  assert.equal(say('#/home/others?who=u1', 'Other projects'), 'Sara in other projects');
  assert.equal(say('#/home/project/api/servers?who=u1', 'MCP servers'), 'Sara’s MCP servers');
  assert.equal(say('#/home/project/api/models?who=u1', 'Models'), 'Sara’s models');
  assert.equal(say('#/home/skill/review?in=api&who=u1', 'review'), 'Sara’s use of review');
  assert.equal(inWords(say('#/home/usage?who=u1', 'Usage', 'You')), 'your usage');
  assert.equal(inWords(say('#/home/project/api?who=u1', 'api', 'You')), 'you in api');
  const { graph } = sara();
  assert.equal(graph.byId.get('usage').label, 'Sara’s usage', 'its dot says it too');
});

test('in the tree a person’s projects stand under the person, and the rest is everybody’s', () => {
  const { graph, all } = sara();
  const g = underPerson(all, graph, 'u1');
  const here = rowOf(idOf.thing('api', 'model', 'claude-opus-5'), 'u1');
  const way = pathOf(g, here).map((n) => n.id);
  const rows = rowsOf(g, { open: new Set(way), here });
  const on = rows.find((r) => r.here);
  assert.equal(on.node.name, 'claude-opus-5');
  assert.deepEqual(
    rows.filter((r) => r.path).map((r) => r.node.label),
    ['Team', 'Sara', 'api', 'Models'],
  );
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'no row is there twice');
  const html = treeHtml(rows, { look: { show: 'cost', days: 30, who: 'u1' } });
  const href = (id) =>
    html
      .split('<a ')
      .find((a) => a.includes(`data-id="${id}"`))
      .match(/href="([^"]*)"/)[1];
  assert.match(href(rowOf(idOf.project('api'), 'u1')), /who=u1/);
  for (const id of ['usage', 'team', idOf.person('u2')]) assert.ok(!href(id).includes('who='), id);
  // "Usage" is everybody's: opened by hand it has all the projects, not only hers.
  assert.equal(g.byId.get('usage').label, 'Usage');
  assert.ok(g.byId.get('usage').kids.includes(idOf.project('web')));
  assert.equal(all.byId.get(idOf.person('u1')).kids.length, 0, 'the graph of everybody stays as it was');
  for (const id of ['usage', idOf.project('api'), 'team', idOf.person('u2')])
    assert.equal(dotOf(rowOf(id, 'u1'), 'u1'), id);
  // Without everybody's figures no project of hers stands under "Usage".
  const alone = underPerson(null, graph, 'u1');
  assert.deepEqual(alone.byId.get('usage').kids, []);
  assert.ok(alone.byId.has(here));
});

test('the note of one person’s usage says whose it is, and every way out of it keeps the person', async () => {
  const map = sara();
  const note = (hash) => {
    const s = at(hash);
    return noteOf(nodeOf(s, map.graph), { g: map.graph, map, s, me: 'u2' });
  };
  for (const [hash, title] of [
    ['#/home/usage?who=u1', 'Sara’s usage'],
    ['#/home/project/api?who=u1', 'Sara in api'],
    ['#/home/project/api/skills?who=u1', 'Sara’s skills'],
    ['#/home/skill/review?in=api&who=u1', 'Sara’s use of review'],
    ['#/home/routine/nightly?in=api&who=u1', 'Sara’s use of nightly'],
  ]) {
    const n = note(hash);
    assert.equal(n.title, title);
    const links = [
      ...n.lists.flatMap((l) => l.rows.map((r) => r.href)),
      ...n.buttons.map((b) => b.href),
      ...n.menu.map((b) => b?.href),
    ].filter(Boolean);
    assert.ok(links.length > 0, hash);
    for (const href of links) assert.match(href, /(who|person)=u1/, `${hash}: ${href}`);
    const [me, everyone] = n.scope[0].items;
    assert.ok(me.on && me.href.includes('who=u1'));
    assert.equal(placeKey(at(everyone.href)), placeKey({ ...at(hash), who: null }), 'the same place, of everybody');
    assert.ok(!JSON.stringify(n).includes('/claudeql:'), 'Claude would be asked about everybody');
  }
  // What a routine would cost once a day is counted for everybody: it is not asked for here.
  const weeks = { weeks: ['2026-12-14'], projects: ['api'], total: [1], things: [] };
  weeks.things = [{ kind: 'routine', name: 'nightly', unit: 'usd', w: [20], in: { 0: [20] }, runs: [40] }];
  const asked = [];
  const s = at('#/home/routine/nightly?in=api&who=u1');
  const ctx = { g: map.graph, map: { ...map, weeks }, s, me: 'u2' };
  await moreOf(nodeOf(s, map.graph), ctx, async (url) => asked.push(url) && null);
  assert.deepEqual(
    asked.filter((u) => u.includes('/cuts')),
    [],
  );
});

test('everyone and the one person lead to each other, until one goes elsewhere', () => {
  const mine = at('#/home/skill/deploy?in=checkout&who=u1');
  const { everyone } = whoseAt(mine);
  assert.equal(everyone, '#/home/skill/deploy?in=checkout&back=u1&days=30');
  const all = at(everyone);
  assert.deepEqual([all.who ?? null, all.back], [null, 'u1']);
  assert.equal(whoseAt(all).person, hrefOf(mine));
  assert.equal(whoseAt(at('#/home/skill/deploy?in=checkout')), null);
});

test('one person’s sessions are reached through the person', () => {
  const path = sessionsPath({ workspace: 'Demo', who: 'u1', name: 'adam', project: 'checkout', skill: 'deploy' });
  assert.deepEqual(
    path.map((p) => p.label),
    ['Demo', 'Team', 'adam', 'checkout', 'Skills', 'deploy', 'Sessions'],
  );
  assert.equal(path.at(-2).href, '#/home/skill/deploy?in=checkout&who=u1');
  assert.equal(path.at(-1).alone, 'adam’s sessions');
});

test('who works in small projects works in the one dot of them, with their sum', () => {
  const g = graphOf({ world: company(5) });
  const works = (b, now) => ({ a: idOf.project('api'), b: idOf.project(b), kind: 'works', now });
  const home = drawn({ ...g, links: [works('web', 9), works('tiny-1', 2), works('tiny-2', 3)] }, 'usage');
  assert.deepEqual(
    home.links.map((l) => [l.b, l.now]),
    [
      [idOf.project('web'), 9],
      [OTHERS, 5],
    ],
  );
});
