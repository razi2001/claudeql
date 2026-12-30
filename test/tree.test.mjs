// The tree at the left (web/tree.mjs): its rows are the graph's nodes, its keys are those of a tree, its HTML escapes every name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexWorld } from '../web/world.mjs';
import { OTHERS, graphOf } from '../web/graph-data.mjs';
import { rowsOf, treeHtml, treeKey, MOST } from '../web/tree.mjs';

const things = Array.from({ length: 20 }, (_, i) => ({
  kind: 'project',
  name: i === 0 ? '<b>top' : `p${i}`,
  unit: 'usd',
  now: 100 - i,
  before: 0,
  more: {},
  in: { [i]: [100 - i] },
}));
things.push({ kind: 'model', name: 'claude-opus-5', unit: 'usd', now: 100, before: 0, more: {}, in: { 0: [100] } });
const world = indexWorld({
  name: 'Acme',
  projects: things.slice(0, 20).map((t) => t.name),
  things,
  totals: { cost: { now: 1810, before: 0 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
});
const g = graphOf({
  world,
  campaigns: [{ id: 'c1', name: 'Off', active: false, runs: 0 }],
  people: [{ id: 'u1', name: 'Ana', teams: [] }],
  teams: [],
  boards: [{ id: 'b1', name: 'Overview', blocks: 3 }],
  days: 30,
});

test('closed it is four places and three ways to add; open it goes on, the small projects are one row, and where one is always shows', () => {
  assert.deepEqual(
    rowsOf(g).map((r) => r.id),
    ['usage', 'campaigns', '+campaigns', 'team', '+team', 'views', '+views'],
  );
  // Who may let nobody in is not offered it.
  const none = rowsOf(g, { closed: ['#/team?invite=1'] });
  assert.ok(!none.some((r) => r.id === '+team'));
  assert.ok(!treeHtml(none).includes('Add people'));
  assert.match(treeHtml(rowsOf(g)), /href="#\/team\?invite=1"[^>]*aria-label="Add people"/);
  const rows = rowsOf(g, { open: new Set(['usage']) });
  // The eight dearest projects, then one row that opens to the others.
  assert.equal(rows.filter((r) => r.node?.kind === 'project').length, 8);
  assert.equal(rows.filter((r) => r.id === OTHERS).length, 1);
  const both = { open: new Set(['usage', OTHERS]) };
  assert.equal(rowsOf(g, both).filter((r) => r.node?.kind === 'project').length, 20);
  const far = rowsOf(g, { ...both, here: 'usage/p19' });
  assert.equal(far.filter((r) => r.here).length, 1);
  assert.equal(rowsOf(g, { open: new Set(['usage']), whole: new Set(['usage']) }).filter((r) => r.more).length, 0);
});

test('a long list ends in "more"', () => {
  const campaigns = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `C ${i}`, active: true, runs: 1 }));
  const rows = rowsOf(graphOf({ campaigns, days: 30 }), { open: new Set(['campaigns']) });
  assert.deepEqual(
    rows.find((r) => r.more),
    { id: 'more:campaigns', more: 20 - MOST, of: 'campaigns', level: 2 },
  );
});

test('people stand under their team, by their names, and who is in none after the teams: nobody is ranked', () => {
  const spent = { u1: 10, u2: 900, u3: 40, u4: 30 };
  const team = graphOf({
    world: indexWorld({
      projects: [],
      things: Object.entries(spent).map(([uid, now]) => ({
        kind: 'person',
        name: uid,
        uid,
        unit: 'usd',
        now,
        before: 0,
        in: [],
      })),
      totals: { cost: { now: 950, before: 0 }, errors: { now: 0, before: 0 }, answers: { now: 0, before: 0 } },
    }),
    people: [
      { id: 'u1', name: 'Zoe', teams: ['t1'] },
      { id: 'u2', name: 'Mia', teams: ['t1'] },
      { id: 'u3', name: 'Ana 10', teams: ['t1'] },
      { id: 'u4', name: 'Ana 2', teams: ['t1'] },
      { id: 'u5', name: 'Omar', teams: [] },
    ],
    teams: [{ id: 't1', name: 'Web' }],
    days: 30,
  });
  assert.deepEqual(
    rowsOf(team, { open: new Set(['team', 'team/t:t1']) })
      .filter((r) => r.level > 1 && r.node)
      .map((r) => `${r.level} ${r.node.label}`),
    ['2 Web', '3 Ana 2', '3 Ana 10', '3 Mia', '3 Zoe', '2 Omar'],
  );
});

test('the HTML: one stop for the Tab key, levels, what is open, where one is; every name escaped, no inline style', () => {
  const rows = rowsOf(g, { open: new Set(['usage', 'usage/%3Cb%3Etop']), here: 'usage/%3Cb%3Etop' });
  const html = treeHtml(rows, { look: { show: 'failures', days: 7 } });
  assert.equal(html.match(/tabindex="0"/g).length, 1);
  assert.match(html, /aria-expanded="true" aria-current="page" title="&lt;b&gt;top"/);
  assert.match(html, /href="#\/home\/project\/p1\?show=failures&amp;days=7"/, 'a row keeps the lens and the period');
  assert.match(html, /role="treeitem" href="#\/new"[^>]*aria-label="New campaign"/);
  assert.ok(!html.includes('<b>top') && !/ style=/.test(html));
  assert.equal(html.match(/role="treeitem"/g).length, rows.length, 'every row is an item of the tree');
});

test('the mark of a campaign with results to read goes when they are read, as the number over it does', () => {
  const marks = (status) => {
    const list = [{ id: 'c1', name: 'why it fails', active: false, runs: 9, status }];
    const own = graphOf({ world, campaigns: list, people: [], teams: [], boards: [], days: 30 });
    const html = treeHtml(rowsOf(own, { open: new Set(['campaigns']) }), { look: { show: 'cost', days: 30 } });
    return (html.match(/Results to read/g) ?? []).length;
  };
  assert.ok(marks({ ready: true }) > 0);
  assert.equal(marks({ ready: true, analysis: { newRuns: 0 } }), 0);
  assert.ok(marks({ ready: true, analysis: { newRuns: 3 } }) > 0, 'more came in since');
});

test('a row says its name and nothing else: no amount, no count, no change, whatever one looks at', () => {
  const rows = rowsOf(g, { open: new Set(g.nodes.map((n) => n.id)), whole: new Set(['usage']) });
  assert.ok(rows.length > 25);
  for (const look of [
    { show: 'cost', days: 30 },
    { show: 'failures', days: 90 },
  ]) {
    const said = treeHtml(rows, { look })
      .split(/(?=<a |<button )/)
      .map((row) => row.replace(/<[^>]+>/g, '').trim());
    assert.deepEqual(
      said,
      rows.map((r) =>
        r.add ? '+' : r.idle ? `${r.idle} not used` : r.node.label.replace('<', '&lt;').replace('>', '&gt;'),
      ),
    );
  }
});

test('the keys of a tree', () => {
  const rows = rowsOf(g, { open: new Set(['usage']) });
  const i = (id) => rows.findIndex((r) => r.id === id);
  assert.deepEqual(treeKey('ArrowDown', rows, 0), { to: 1 });
  assert.deepEqual(treeKey('ArrowUp', rows, 0), { to: 0 });
  assert.deepEqual(treeKey('End', rows, 0), { to: rows.length - 1 });
  assert.deepEqual(treeKey('ArrowLeft', rows, 0), { fold: 'usage', open: false });
  assert.deepEqual(treeKey('ArrowRight', rows, 0), { to: 1 }, 'open: into it');
  assert.deepEqual(treeKey('ArrowRight', rows, 1), { fold: rows[1].id, open: true });
  assert.deepEqual(treeKey('ArrowRight', rows, 2), {}, 'nothing in it');
  assert.deepEqual(treeKey('ArrowLeft', rows, 3), { to: 0 }, 'to what it is in');
  assert.deepEqual(treeKey('ArrowLeft', rows, i('+campaigns')), { to: i('campaigns') });
  assert.deepEqual(treeKey('v', rows, 0), { to: i('views') });
  assert.deepEqual(treeKey('Enter', rows, 0), { go: true });
  assert.equal(treeKey('Tab', rows, 0), null);
});
