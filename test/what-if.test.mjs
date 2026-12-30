// "What if Claude cost twice as much?" (web/what-if.mjs): the usage at another price, less what one would cut, from the server's answers to the words on
// the screen. Every amount is worked out by hand. The rules under test: a dollar goes once, and every number on the screen adds up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worldData } from '../server/world.mjs';
import { indexWorld, stateOf, hrefOf, viewOf } from '../web/world.mjs';
import { graphOf, usedNow, hrefAt } from '../web/graph-data.mjs';
import { routeOf } from '../web/routes.mjs';
import {
  PRICES,
  SIDES,
  question,
  listTitle,
  lineOf,
  answerOf,
  worldAt,
  graphAt,
  dotOf,
  reasonOf,
  alsoOf,
  signOf,
  lostOf,
  savedOf,
  heardOf,
  copyOf,
} from '../web/what-if.mjs';
import { askHtml, askWhatIf, rollsFrom } from '../web/what-if-page.mjs';
import { noteOf } from '../web/notes.mjs';
import { noteHtml } from '../web/note.mjs';
import { paletteEntries, rankEntries } from '../web/palette.mjs';
import { entriesHere } from '../web/local.mjs';
import { mapOf } from './small-world.mjs';
import { team, TODAY } from './small-team.mjs';

const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.01, `${why ?? ''}: ${a} is not ${b}`);
const sum = (list, of) => list.reduce((a, x) => a + of(x), 0);
/** What the browser knows of a team: its usage of 7 days, and what could be cut. */
const read = (t, asked = []) => ({
  w: indexWorld(worldData(t.db, 'w1', 7, { today: TODAY, name: 'Acme' })),
  cuts: t.cuts({ asked }),
});
const thing = (w, kind, name) => w.byKind[kind].find((x) => x.name === name || x.uid === name);

test('once a day takes from each person and each project what is theirs', () => {
  const t = team();
  t.work(60);
  t.work(50, { uid: 'u2' });
  t.work(20, { uid: 'u2', project: 'web' });
  t.routine('nightly', 40); // ten times on one day: $36 go
  t.ran('nightly', 10);
  t.routine('nightly', 30, { uid: 'u2' }); // twice a day on two days: $15 go
  for (const ago of [1, 2]) t.ran('nightly', 2, { uid: 'u2', ago });
  t.routine('nightly', 10, { uid: 'u2', project: 'web' }); // once: nothing goes
  t.ran('nightly', 1, { uid: 'u2', project: 'web' });
  const { w, cuts } = read(t);
  const ask = { price: 2, cut: ['daily.nightly'] };
  assert.equal(answerOf(w, cuts, ask).total, 158, '2 x 130, less 2 x 51');
  const x = worldAt(w, cuts, ask);
  const now = (kind, name) => Math.round(thing(x, kind, name).now * 100) / 100;
  assert.deepEqual(
    [now('person', 'u1'), now('person', 'u2'), now('project', 'api'), now('project', 'web'), now('routine', 'nightly')],
    [48, 110, 118, 40, 58],
  );
});

/** $150 of work: a routine for $40 in api, ten times on one day; a skill for $45, $25 of it in those runs; $50 in another project, and somebody with a dearer model. */
function nested() {
  const t = team();
  t.work(80);
  t.work(20, { uid: 'u2', model: 'claude-opus-4-5' });
  t.work(50, { project: 'web' });
  t.routine('nightly', 40);
  t.ran('nightly', 10);
  t.skill('review', 45);
  t.runs(10, { routine: 'nightly', skill: 'review', cost: 2.5 });
  t.runs(8, { skill: 'review', cost: 2.5 });
  return read(t);
}

test('twice the price is twice the total, and what a routine and a skill in it hold together goes once', () => {
  const { w, cuts } = nested();
  const at = (cut, price = 2) => answerOf(w, cuts, { price, cut });
  const amounts = (a) => a.lines.map((l) => [l.id, l.on, l.saves]);
  assert.deepEqual([at([]).today, at([]).full, at([]).total, at([]).n], [150, 300, 300, 0]);
  assert.deepEqual(amounts(at([])), [
    ['skill.review', null, 90],
    ['routine.nightly', null, 80],
    ['cheaper.api', null, 24], // $20 on Opus 4.5 are $8 on Sonnet
  ]);
  // Only the routine: $80. Of the skill $40 are left, those by hand; the other $50 went with the routine.
  const one = at(['routine.nightly']);
  assert.deepEqual([one.total, one.n], [220, 1]);
  assert.deepEqual(amounts(one), [
    ['skill.review', null, 40],
    ['routine.nightly', 'stop', 80],
    ['cheaper.api', null, 24],
  ]);
  assert.deepEqual(one.lines[0].also, { usd: 50, with: ['nightly'] });
  assert.equal(alsoOf(one.lines[0]), '$50.00 already cut with nightly');
  // $249 less $186: two sums in whole dollars know no cents of what is between them.
  const also = { usd: 63, with: ['nightly'] };
  assert.equal(alsoOf({ saves: 186, also }), '$63 already cut with nightly');
  // Both, in either order: $60 of today's, twice, and never 85.
  assert.deepEqual(
    [at(['routine.nightly', 'skill.review']).total, at(['skill.review', 'routine.nightly']).total],
    [180, 180],
  );
  assert.deepEqual(amounts(at(['skill.review', 'routine.nightly'])), [
    ['skill.review', 'stop', 90],
    ['routine.nightly', 'stop', 30],
    ['cheaper.api', null, 24],
  ]);
  assert.deepEqual(amounts(at(['routine.nightly', 'skill.review'])), [
    ['skill.review', 'stop', 40],
    ['routine.nightly', 'stop', 80],
    ['cheaper.api', null, 24],
  ]);
  // The other way too: half the price is half of everything.
  assert.deepEqual([at([], 0.5).full, at(['routine.nightly'], 0.5).total], [75, 55]);
  assert.deepEqual([at(['routine.nightly'], 1).total, at(['routine.nightly'], 1.5).total], [110, 165]);
});

test('a routine that runs ten times a day can run once: its amount, and what goes together with it', () => {
  const { w, cuts } = nested();
  const at = (...cut) => answerOf(w, cuts, { price: 2, cut });
  const line = (a, id) => a.lines.find((l) => l.id === id);
  // $40 for ten runs: once a day is $4, at twice the price $8, so $72 go.
  assert.deepEqual([line(at(), 'routine.nightly').once, line(at(), 'skill.review').once], [8, null]);
  const a = at('daily.nightly');
  assert.deepEqual([a.total, line(a, 'routine.nightly').on, line(a, 'routine.nightly').saves], [228, 'daily', 72]);
  // With the skill: $20 by hand, the $25 in the routine all of it, and nine tenths of the $15 that are the routine alone: $58.50, twice.
  const both = at('daily.nightly', 'skill.review');
  assert.deepEqual([both.total, line(both, 'skill.review').saves], [183, 45]);
  // A skill cannot run once a day here, and a line that is not there takes nothing.
  assert.deepEqual(
    [at('daily.review').total, at('routine.gone').total, at('daily.review', 'routine.gone').n],
    [300, 300, 0],
  );
});

/** $100 on Opus in api, $40 of them a routine that ran ten times on one day, and $30 on Sonnet. A project on Opus and Fable beside it. */
function dearer() {
  const opus = { model: 'claude-opus-5-5' };
  const t = team();
  t.work(100, opus);
  t.work(30);
  t.work(20, { ...opus, project: 'web' });
  t.routine('nightly', 40, opus);
  t.ran('nightly', 10);
  return read(t);
}

test('a project on Sonnet: the half that stays of what no other line took, in any order', () => {
  const { w, cuts } = dearer();
  const at = (...cut) => answerOf(w, cuts, { price: 2, cut });
  const saves = (a) => a.lines.map((l) => [l.label ?? l.name, l.saves]);
  assert.deepEqual(
    [at().full, saves(at())],
    [
      300,
      [
        ['api on Sonnet', 100],
        ['nightly', 80],
        ['web on Sonnet', 20],
      ],
    ],
  );
  const one = at('cheaper.api');
  assert.deepEqual([one.total, one.n, one.lines[0].on, one.lines[0].once], [200, 1, 'stop', null]);
  assert.deepEqual(saves(one)[1], ['nightly', 40], 'the routine is on Sonnet too: $80 are $40 there');
  // With the routine: $80 of it, and half of the $120 around it. The other way round: $100, and the $40 the routine costs on Sonnet.
  const [first, then] = [at('routine.nightly', 'cheaper.api'), at('cheaper.api', 'routine.nightly')];
  assert.deepEqual([first.total, first.lines[0].saves, first.lines[1].saves], [160, 60, 80]);
  assert.deepEqual([then.total, then.lines[0].saves, then.lines[1].saves], [160, 100, 40]);
  assert.equal(alsoOf(first.lines[0]), '$40.00 already cut with nightly');
  // Once a day $8 of its $80 are left, on Sonnet $4.
  const [daily, after] = [at('daily.nightly', 'cheaper.api'), at('cheaper.api', 'daily.nightly')];
  assert.deepEqual([daily.total, daily.lines[0].saves, daily.lines[1].saves], [164, 64, 72]);
  assert.deepEqual([after.total, after.lines[0].saves, after.lines[1].saves], [164, 100, 36]);
  // The graph adds up to it, and the project is the dot of the line. The models it goes away from say where to.
  const base = graphOf({ world: w, days: 7 });
  for (const cut of [
    ['cheaper.api'],
    ['routine.nightly', 'cheaper.api'],
    ['daily.nightly', 'cheaper.api', 'cheaper.web'],
  ]) {
    const ask = { price: 2, cut };
    const [x, a] = [worldAt(w, cuts, ask), answerOf(w, cuts, ask)];
    near(x.totals.cost.now, a.total, cut.join());
    for (const kind of ['project', 'model', 'person'])
      near(
        sum(x.byKind[kind], (q) => q.now),
        a.total,
        `${kind} after ${cut.join()}`,
      );
  }
  const ask = { price: 2, cut: ['cheaper.api'] };
  const g = graphAt(graphOf({ world: worldAt(w, cuts, ask), days: 7 }), base, answerOf(w, cuts, ask));
  assert.equal(dotOf(base, one.lines[0]).id, 'usage/api');
  const api = g.byId.get('usage/api');
  assert.deepEqual([api.now, api.left, api.cut, api.far], [160, 160 / 260, false, true]);
  assert.deepEqual(
    g.nodes
      .filter((n) => n.kind === 'model')
      .map((n) => [n.project, n.label, n.now])
      .sort(),
    [
      ['api', 'opus-5-5 on Sonnet', 100],
      ['api', 'sonnet-4-5', 60],
      ['web', 'opus-5-5', 40],
    ],
  );
  assert.ok(!base.nodes.some((n) => / on /.test(n.label)), 'the graph of today is as it was');
});

test('a project on Sonnet, in words: what it costs on which models and there, and once below, what that does not say', () => {
  const { w, cuts } = dearer();
  const a = answerOf(w, cuts, { price: 2, cut: ['cheaper.api'] });
  const line = a.lines.find((l) => l.kind === 'cheaper');
  const says = (from) => reasonOf({ ...line, why: { of: 'cheaper', from } }, { price: 2 });
  assert.deepEqual([line.id, line.usd, line.next, line.saves, line.now], ['cheaper.api', 100, 50, 100, 50]);
  // How much of it: the rest of the project can be on Sonnet already.
  assert.equal(reasonOf(line, { price: 2 }), '$200 on Opus', 'at the price of the amount beside it');
  assert.equal(says(['opus', 'fable']), '$200 on Opus and Fable');
  assert.equal(says(['opus', 'fable', 'mythos']), '$200 on dearer models');
  assert.match(copyOf(a), /\n- api on Sonnet, the same tokens: \$50\.00 \(\$100 on Opus\)$/);
  const honest = 'On Sonnet the work may need more tokens, or not come out as well.';
  const html = askHtml(a, { days: 7 });
  assert.equal(html.split(honest).length, 2, 'once, for all of them');
  assert.ok(!/ style=/.test(html));
  const plain = team();
  plain.work(90);
  plain.work(30, { project: 'web' });
  const none = read(plain);
  assert.ok(!askHtml(answerOf(none.w, none.cuts, { price: 2, cut: [] }), { days: 7 }).includes('On Sonnet'));
});

test('the world at that price: every part adds up to the total, whatever goes', () => {
  const { w, cuts } = nested();
  for (const cut of [
    [],
    ['routine.nightly'],
    ['daily.nightly'],
    ['skill.review'],
    ['routine.nightly', 'skill.review'],
    ['daily.nightly', 'skill.review'],
  ]) {
    const x = worldAt(w, cuts, { price: 2, cut });
    const { total } = answerOf(w, cuts, { price: 2, cut });
    assert.equal(x.totals.cost.now, total);
    assert.equal(x.totals.cost.before, 150, 'what it was is what it is today');
    for (const kind of ['project', 'model', 'person'])
      near(
        sum(x.byKind[kind], (t) => t.now),
        total,
        `${kind} with ${cut}`,
      );
    x.projects.forEach((p, i) => {
      for (const kind of ['model', 'person'])
        near(
          sum(x.byKind[kind], (t) => t.in[i]?.[0] ?? 0),
          thing(x, 'project', p).now,
          `${kind} in ${p} with ${cut}`,
        );
    });
    assert.equal(thing(x, 'project', 'web').now, 100, 'where nothing goes only the price is another');
    assert.equal(viewOf(x, { at: 'home', all: false, show: 'cost', days: 7, price: 2, cut }).total.now, total);
  }
  const only = worldAt(w, cuts, { price: 2, cut: ['routine.nightly'] });
  near(thing(only, 'skill', 'review').now, 40, 'of the skill what one runs by hand is left');
  near(thing(only, 'routine', 'nightly').now, 0);
  near(thing(only, 'model', 'claude-opus-4-5').now, 40, 'the routine ran on the other model');
  near(thing(only, 'person', 'u1').now, 180, 'who ran it costs $80 less');
  near(thing(worldAt(w, cuts, { price: 2, cut: ['daily.nightly'] }), 'routine', 'nightly').now, 8);
  assert.equal(thing(w, 'routine', 'nightly').now, 40, 'the world of today is as it was');
});

test('a project that cost less than its pieces say gives what it has, and never more', () => {
  const t = team();
  t.work(10);
  t.work(90, { project: 'web' }); // what Claude Code reported of api is less than the $40 its routine makes at list prices
  t.routine('nightly', 40);
  t.ran('nightly', 1);
  const { w, cuts } = read(t);
  const a = answerOf(w, cuts, { price: 2, cut: ['routine.nightly'] });
  assert.equal(a.total, 180);
  assert.deepEqual([a.lines[0].costs, a.lines[0].saves], [80, 20]);
  const x = worldAt(w, cuts, { price: 2, cut: ['routine.nightly'] });
  assert.ok(x.things.every((q) => !(q.now < 0)));
  near(
    sum(x.byKind.project, (q) => q.now),
    180,
  );
  assert.equal(alsoOf(a.lines[0]), '', 'nothing else is ticked that could have taken it');
});

test('where Claude Code reported less for one model than goes with a cut, the others give the rest: it still adds up', () => {
  const t = team();
  t.work(60);
  t.work(60, { uid: 'u2', model: 'claude-opus-4-5' });
  t.routine('nightly', 40);
  t.ran('nightly', 1);
  t.db.run(
    "INSERT INTO otel_cost (workspace_id, user_id, day, model, cost, at, tokens) SELECT workspace_id, user_id, day, model, 15, '2026-12-16', output FROM usage_models WHERE user_id = 'u1'",
  );
  const { w, cuts } = read(t);
  assert.deepEqual(
    [w.totals.cost.now, thing(w, 'model', 'claude-sonnet-4-5').now],
    [75, 15],
    '$60 at list prices, $15 reported',
  );
  const x = worldAt(w, cuts, { price: 1, cut: ['routine.nightly'] });
  assert.equal(x.totals.cost.now, 35);
  for (const kind of ['project', 'model', 'person'])
    near(
      sum(x.byKind[kind], (q) => q.now),
      35,
      kind,
    );
  assert.deepEqual([thing(x, 'model', 'claude-sonnet-4-5').now, thing(x, 'model', 'claude-opus-4-5').now], [0, 35]);
});

test('the graph at that price: nobody changes place, what is cut is hollow, what lost a part is smaller', () => {
  const { w, cuts } = nested();
  const base = graphOf({ world: w, days: 7 });
  const at = (...cut) => {
    const ask = { price: 2, cut };
    return graphAt(graphOf({ world: worldAt(w, cuts, ask), days: 7 }), base, answerOf(w, cuts, ask));
  };
  const of = (g, id) => g.byId.get(id);
  const plain = at();
  assert.deepEqual(plain.nodes.map((n) => n.id).sort(), base.nodes.map((n) => n.id).sort());
  assert.ok(
    plain.nodes.every((n) => !n.cut && n.left === 1 && !n.far),
    'a price alone changes no size',
  );
  assert.equal(plain.base, base);
  const told = (x) =>
    x.nodes
      .filter((n) => n.told)
      .map((n) => n.id)
      .sort();
  const way = (n) => (n?.depth > 1 ? [n.id, ...way(base.byId.get(n.parent))] : []);
  const { lines } = answerOf(w, cuts, { price: 2, cut: [] });
  assert.deepEqual(
    told(plain),
    [...new Set(lines.flatMap((l) => way(dotOf(base, l))))].sort(),
    'the graph keeps room for all that one could cut, and the way there',
  );
  const g = at('routine.nightly', 'skill.review');
  assert.deepEqual(told(g), told(plain), 'so a tick moves nothing');
  assert.deepEqual(of(g, 'usage').kids, ['usage/api', 'usage/web'], 'api costs less than web now, and stays first');
  assert.deepEqual([of(g, 'usage/api').now, of(g, 'usage/web').now], [80, 100]);
  near(of(g, 'usage/api').left, 0.4, 'of $100 $40 are left');
  const cut = of(g, 'usage/api/routines/nightly');
  assert.deepEqual([cut.cut, cut.off, cut.left, cut.now, usedNow(cut)], [true, true, 0, 0, true]);
  assert.deepEqual(
    g.nodes.filter((n) => n.far).map((n) => n.id),
    ['usage/api', 'usage/api/skills', 'usage/api/skills/review', 'usage/api/routines', 'usage/api/routines/nightly'],
    'what is ticked is seen from the usage, with its way',
  );
  assert.ok(!at('daily.nightly').byId.get('usage/api/routines/nightly').cut, 'once a day something is left');
  near(at('daily.nightly').byId.get('usage/api/routines/nightly').left, 0.1);
  assert.ok(!of(base, 'usage/api/routines/nightly').off, 'the graph of today is as it was');
  assert.equal(of(g, 'usage/web').cut, false);
  // A skill in two projects has a dot in each. From the usage one of them stands for both, and says what the list says.
  const t = team();
  t.work(60);
  t.work(50, { project: 'web' });
  t.skill('plan', 30);
  t.skill('plan', 20, { project: 'web' });
  const two = read(t);
  const [from, ask] = [graphOf({ world: two.w, days: 7 }), { price: 2, cut: [] }];
  const both = graphAt(
    graphOf({ world: worldAt(two.w, two.cuts, ask), days: 7 }),
    from,
    answerOf(two.w, two.cuts, ask),
  );
  const dot = of(both, dotOf(from, { kind: 'skill', name: 'plan' }).id);
  assert.deepEqual([dot.id, dot.now, dot.whole.now, dot.whole.f.cost.now], ['usage/api/skills/plan', 60, 100, 100]);
});

test('the address holds the price and what is cut, in the order one ticked, and only where the graph is', () => {
  const state = (hash) => {
    const r = routeOf(hash);
    return stateOf(r.args, r.query, 30);
  };
  const s = state('#/home/usage?price=2&days=30');
  assert.deepEqual([s.at, s.all, s.price, s.cut, s.show], ['home', false, 2, [], 'cost']);
  assert.equal(hrefOf(s), '#/home/usage?days=30&price=2');
  const two = state(
    '#/home/usage?price=0.5&cut=skill.team%3Areview&cut=daily.nightly&cut=routine.nightly&show=failures',
  );
  assert.deepEqual(
    [two.price, two.cut, two.show],
    [0.5, ['skill.team:review', 'daily.nightly'], 'cost'],
    'a routine is stopped or runs once a day, not both',
  );
  assert.deepEqual(state(hrefOf(two)), two, 'there and back');
  for (const p of ['3', '0', '-2', 'x', ''])
    assert.equal(state(`#/home/usage?price=${p}&cut=routine.nightly`).price, undefined, `a price of ${p} is none`);
  // It goes along to every place of the graph; a list and the details are at today's price.
  assert.equal(
    hrefOf(two, { at: 'project', project: 'api' }),
    '#/home/project/api?days=30&price=0.5&cut=skill.team%3Areview&cut=daily.nightly',
  );
  assert.equal(hrefOf(two, { list: true }), '#/home/usage?list=1&days=30');
  assert.equal(state('#/home/skills?price=2').price, undefined);
  assert.equal(state('#/home/project/api/details?price=2').price, undefined);
  assert.equal(hrefOf(two, { price: null, cut: null }), '#/home/usage?days=30', 'and back to today');
  const { w } = nested();
  const g = graphOf({ world: w, days: 30 });
  assert.equal(
    hrefAt(g.byId.get('usage/api/routines'), { show: 'cost', days: 30, price: 2, cut: ['routine.nightly'] }),
    '#/home/project/api/routines?days=30&price=2&cut=routine.nightly',
  );
  assert.equal(hrefAt(g.byId.get('usage/api'), { show: 'cost', days: 30 }), '#/home/project/api?days=30');
  assert.equal(lineOf('daily.nightly'), 'routine.nightly');
});

test('the words: why each line is there, only from what the data says', () => {
  const says = (why, more = {}, price = 2) =>
    reasonOf({ kind: 'routine', usd: 354, runs: 30, why, ...more }, { price });
  assert.equal(says({ of: 'said', n: 26, m: 30, had: 'had nothing new' }), 'Asked 30 runs: 26 had nothing new');
  assert.equal(says({ of: 'said', n: 8, m: 12, theme: 'Flaky test env' }), 'Asked 12 runs: 8 said "Flaky test env"');
  assert.equal(
    says({ of: 'said', n: 8, m: 12, ask: 'Was the plan useful?', yes: false }),
    'Asked 12 runs: 8 said no to "Was the plan useful?"',
  );
  assert.equal(says({ of: 'often', words: 'every hour' }), 'Every hour');
  assert.equal(says({ of: 'often', words: '8 times a day' }), '8 times a day');
  assert.equal(says({ of: 'since', day: '2026-12-11', often: 'once a day', week: 12 }), 'Once a day since 11 Dec');
  // A fact has its dollars at the price one asks about, as the amount beside it: 30 runs, $23.60 each, are $708. Without a rhythm no day is known.
  assert.equal(
    says({ of: 'since', day: '2026-12-07', often: null, week: 12 }),
    '$24.00 a week since the week of 7 Dec',
  );
  assert.deepEqual(
    [
      says({ of: 'runs' }),
      says({ of: 'runs' }, {}, 1),
      says({ of: 'runs' }, { runs: 1 }),
      says({ of: 'runs' }, { runs: 0, kind: 'skill' }),
    ],
    ['30 runs, $23.60 each', '30 runs, $11.80 each', '1 run', 'Skill'],
  );
  assert.equal(
    says({ of: 'idle', n: 1299, many: 1 }, { kind: 'server' }),
    'MCP server, loaded in 1,299 sessions, never called',
  );
  assert.equal(says({ of: 'idle', n: 201, many: 3 }, { kind: 'idle' }), 'Loaded in 201 sessions, never used');
  assert.equal(says({ of: 'sessions', n: 41 }, { kind: 'project', usd: 104.55 }, 1), '41 sessions, $2.55 each');
});

test('the words: the question, the sign, what one hears, and a few lines for a chat', () => {
  assert.deepEqual(
    PRICES.map(([p]) => [question(p), listTitle(p)]),
    [
      ['What if Claude cost twice as much?', 'What would you cut first?'],
      ['What if Claude cost 1.5 times as much?', 'What would you cut first?'],
      ['What would you cut first?', 'What saves most'],
      ['What if Claude cost half as much?', 'What would you cut first?'],
    ],
    'an old address with another price still opens',
  );
  assert.deepEqual(SIDES, [
    [2, 'Twice the price'],
    [1, 'Today’s price'],
  ]);
  assert.deepEqual(signOf({ price: 2, n: 0 }), { long: 'At twice today’s price', short: 'Twice the price' });
  assert.deepEqual(signOf({ price: 0.5, n: 2 }), { long: 'At half today’s price, 2 cuts', short: 'Half the price' });
  const some = {
    price: 2,
    n: 2,
    lines: [
      { kind: 'routine', name: 'nightly', on: 'daily' },
      { kind: 'skill', name: 'review', on: 'stop' },
      { kind: 'skill', name: 'plan', on: null },
    ],
  };
  const lost = (kind, name, now, was) => lostOf(some, { kind, name }, now, was);
  assert.deepEqual(
    [
      lost('routine', 'nightly', 8, 40),
      lost('skill', 'review', 0, 45),
      lost('skill', 'plan', 10, 20),
      lost('project', 'api', 100, 100),
      lost('project', 'web', 100, 50),
      lost('project', 'app', 0, 0),
    ],
    ['Once a day', 'Cut', 'After 2 cuts', 'After 2 cuts', '', ''],
  );
  const { w, cuts } = nested();
  const a = answerOf(w, cuts, { price: 2, cut: ['daily.nightly', 'skill.review'] });
  // Once a day saves $36 today, and of the skill $22.50 more: at twice the price each saves twice as much.
  assert.deepEqual(
    a.lines.filter((l) => l.on).map((l) => [l.name, l.saves, l.now]),
    [
      ['review', 45, 22.5],
      ['nightly', 72, 36],
    ],
  );
  assert.deepEqual([a.total, a.now], [183, 58.5]);
  assert.deepEqual(savedOf(a), ['$58.50', 'saved at today’s price']);
  const mine = answerOf(w, cuts, { price: 1, cut: ['daily.nightly', 'skill.review'] });
  assert.deepEqual([mine.total, mine.now, savedOf(mine)], [91.5, 58.5, ['$58.50', 'saved']]);
  assert.equal(heardOf(a), 'After these cuts $183, $58.50 saved at today’s price.');
  assert.equal(
    heardOf(answerOf(w, cuts, { price: 2, cut: ['routine.nightly'] })),
    'After this cut $220, $40.00 saved at today’s price.',
  );
  const none = (price) => answerOf(w, cuts, { price, cut: [] });
  assert.equal(savedOf(none(2)), null);
  assert.equal(heardOf(none(2)), 'At twice today’s price $300. Today $150.');
  assert.equal(heardOf(none(1)), 'At today’s price $150.');
  // Who gets it can work out every line, and open the list: 18 runs at $2.50 are $45, of which the half went with nightly.
  const when = '10 – 16 Dec';
  assert.equal(
    copyOf(a, { when, link: 'https://x.io/#/home/usage?price=2&cut=daily.nightly&cut=skill.review' }),
    [
      'What if Claude cost twice as much?',
      '$300 instead of $150, 10 – 16 Dec, estimated at API list prices.',
      'Cut first, with what it saves today:',
      '- nightly, once a day instead: $36.00 (10 runs, $4.00 each)',
      '- review: $22.50 ($22.50 already cut with nightly)',
      'Together $58.50 of $150.',
      '',
      'https://x.io/#/home/usage?price=2&cut=daily.nightly&cut=skill.review',
    ].join('\n'),
  );
  assert.equal(
    copyOf(none(2), { when }),
    'What if Claude cost twice as much?\n$300 instead of $150, 10 – 16 Dec, estimated at API list prices.',
  );
  assert.equal(copyOf(none(1)), 'What would you cut first?\n$150, 7 days, estimated at API list prices.');
  // Nothing in it says that a price will rise.
  const all = [...PRICES.flat().join(' '), copyOf(a)].join('');
  assert.doesNotMatch(all, /will|soon|rise|increase|!/i);
});

test('the ways in: one line in the note of the usage, one in the search, and both lead to an address one can send', () => {
  const map = mapOf();
  const note = (hash, m = map, days = 30) => {
    const r = routeOf(hash);
    return noteOf(m.graph.byId.get('usage'), {
      g: m.graph,
      map: m,
      s: viewOf(m.world, stateOf(r.args, r.query, days)).state,
    });
  };
  const n = note('#/home/usage?days=30');
  assert.deepEqual(n.ask, { label: 'What if Claude cost twice as much?', href: '#/home/usage?days=30&price=2' });
  const html = noteHtml(n);
  const at = ['nt-n', 'nt-w', 'nt-r', 'nt-ask', 'nt-a"'].map((c) => html.indexOf(`${c}`));
  assert.ok(
    at.every((x, i) => x > 0 && (!i || x > at[i - 1])),
    `after what is known, before the buttons: ${at}`,
  );
  assert.match(html, /<a href="#\/home\/usage\?days=30&amp;price=2">What if Claude cost twice as much\?<\/a>/);
  for (const hash of ['#/home/usage?show=failures', '#/home/usage?show=people'])
    assert.equal(note(hash).ask, null, `${hash} is not about the cost`);
  assert.deepEqual(note('#/home/usage?before=1').ask, n.ask, 'an old address opens now');
  assert.equal(note('#/home/usage', map, '2026-12-07').ask, null, 'nor is one week');
  assert.ok(
    !(
      'ask' in
      noteOf(map.graph.byId.get('usage/api'), {
        g: map.graph,
        map,
        s: viewOf(map.world, stateOf(['project', 'api'], new URLSearchParams(), 30)).state,
      })
    ),
    'only there',
  );
  const entries = paletteEntries({ things: [], views: [], people: [], campaigns: [] }, 7);
  for (const q of ['what if', 'twice', 'price', 'cheaper', 'what would you cut']) {
    const found = rankEntries(entries, q).find((e) => e.text === question(2));
    assert.equal(found?.href, '#/home/usage?price=2&days=7', q);
  }
  assert.ok(
    entriesHere(entries, true).some((e) => e.text === question(2)),
    'somebody who works alone can ask it too',
  );
});

test('the note that asks: two prices, every line a checkbox with its fact and amount, and what a cut saves today', () => {
  const { w, cuts } = nested();
  const html = (cut, more, price = 2) => askHtml(answerOf(w, cuts, { price, cut }), { days: 7, ...more });
  const plain = html([]);
  const words = (h) => h.replace(/<[^>]+>/g, '|').replace(/[|\s]*\|[|\s]*/g, '|');
  assert.match(plain, /<h2 class="nt-h" tabindex="-1">What if Claude cost twice as much\?<\/h2>/);
  const sides = (h) => [...h.matchAll(/data-price="([\d.]+)" aria-pressed="(\w+)">([^<]+)/g)].map((m) => m.slice(1));
  assert.deepEqual(sides(plain), [
    ['2', 'true', 'Twice the price'],
    ['1', 'false', 'Today’s price'],
  ]);
  assert.match(words(plain), /\|\$300\|Today \$150\|Twice the price\|/);
  // The other side: the same list at what one pays, with nothing said twice.
  const mine = html([], {}, 1);
  assert.match(words(mine), /\|What would you cut first\?\|\$150\|Twice the price\|Today’s price\|What saves most\|/);
  assert.ok(!mine.includes('Today $150'));
  assert.match(words(html(['routine.nightly'], {}, 1)), /\|\$110\|Today \$150\|/);
  // Another price of an old address: neither side holds.
  assert.deepEqual(
    sides(html([], {}, 1.5)).map(([, on]) => on),
    ['false', 'false'],
  );
  assert.deepEqual(
    [...plain.matchAll(/<label><input type="checkbox" value="([^"]+)"( checked)?>.*?<\/label>/g)].map((m) => [
      m[1],
      m[2] ?? '',
      m[0].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'),
    ]),
    [
      ['skill.review', '', '|review|$90.00|18 runs, $5.00 each|'],
      ['routine.nightly', '', '|nightly|$80.00|10 runs, $8.00 each|'],
      ['cheaper.api', '', '|api| |on Sonnet|$24.00|$40.00 on Opus|'],
    ],
  );
  assert.ok(
    !plain.includes('wx-f') && !plain.includes('data-way'),
    'no foot, and no second choice, before one ticks something',
  );
  const cut = html(['routine.nightly']);
  assert.match(cut, /value="routine.nightly" checked>/);
  assert.match(
    cut,
    /role="group" aria-label="nightly"><button type="button" data-way="routine.nightly" aria-pressed="true">Stop<\/button><button type="button" data-way="daily.nightly" aria-pressed="false">Once a day<\/button>/,
  );
  assert.match(
    cut,
    /<p><b class="num">\$40.00<\/b> saved at today’s price<\/p><button type="button" class="btn" data-copy>Copy list/,
  );
  // Who chose once a day does it from here. Whose routine it is and how often it was planned to run, Claude finds out: nothing more on the screen.
  const way = (h) =>
    /<a class="cq-btn[^>]*href="claude:[^"]*q=([^"]*)"[^>]*>.*?<span>([^<]*)<\/span>/s.exec(h)?.slice(1);
  assert.equal(way(cut), undefined, 'to stop a routine is no question to Claude');
  const [prompt, label] = way(html(['daily.nightly', 'skill.review']));
  assert.deepEqual(
    [label, decodeURIComponent(prompt)],
    [
      'Run it once a day',
      '/claudeql:why The routine "nightly" ran 10 times in the last 7 days, for $40. Once a day would save about $36. Whose is it, how often is it meant to run, and what did its runs bring? Then help me run it that often, at most once a day, or only when there is something new.',
    ],
  );
  const row = /<div class="wx-r on">.*?(?=<div class="wx-r|<\/section>)/s.exec(cut)[0].replace(/<[^>]+>/g, '|');
  assert.ok(
    row.includes('|−$80.00|') && !/today|\$40/.test(row),
    'one price in the list: today’s stands under it, once',
  );
  assert.match(cut, /\$50.00 already cut with nightly/);
  assert.match(cut, /−\$80.00/);
  for (const h of [plain, cut]) {
    assert.ok(!/ style=/.test(h), 'the content policy allows no inline style');
    assert.match(h, /Estimated at API list prices/);
  }
  // A name of somebody else is never markup.
  const t = team();
  t.work(100);
  t.routine('<img src=x>', 60);
  t.ran('<img src=x>', 10);
  const bad = read(t);
  assert.ok(
    !askHtml(answerOf(bad.w, bad.cuts, { price: 2, cut: ['routine.<img src=x>'] }), { days: 7 }).includes('<img'),
  );
  assert.match(
    askHtml(answerOf(w, null, { price: 2, cut: [] }), { days: 7 }),
    /(<div class="wx-r" aria-hidden="true"><\/div>){4}/,
    'while the list is on its way its room is there',
  );
  assert.match(
    askHtml(answerOf(w, null, { price: 2, cut: [] }), { days: 7, failed: true }),
    /The list did not load.*data-again/s,
  );
});

test('while the list is on its way, and where there is nothing to cut, the price alone is said', () => {
  const { w } = nested();
  const a = answerOf(w, null, { price: 2, cut: ['routine.nightly'] });
  assert.deepEqual([a.waits, a.total, a.n, a.lines], [true, 300, 0, []]);
  near(worldAt(w, null, { price: 2, cut: ['routine.nightly'] }).totals.cost.now, 300);
  const small = team();
  small.work(0.4);
  const s = read(small);
  assert.deepEqual([s.cuts.lines, answerOf(s.w, s.cuts, { price: 2, cut: [] }).total], [[], 0.8]);
  assert.match(askHtml(answerOf(s.w, s.cuts, { price: 2, cut: [] }), { days: 7 }), /Nothing big enough to cut yet/);
});

test('any place at another price says what it costs there, what it costs today, and leads back to the list', () => {
  const { w } = nested();
  const raw = { world: w, days: 7, graph: graphOf({ world: w, days: 7 }) };
  const asks = askWhatIf({
    get: () => new Promise(() => {}),
    again() {},
    note: { el: { addEventListener() {}, querySelector: () => null } },
    copy: async () => true,
    signal: new AbortController().signal,
  });
  const { args, query } = routeOf('#/home/project/api?days=7&price=2&cut=routine.nightly');
  const s = stateOf(args, query, 7);
  const { map } = asks.at(raw, s);
  const n = asks.noteOf(map.graph.byId.get('usage/api'), { g: map.graph, map, s });
  assert.deepEqual(n.line, ['', 'Today $100']);
  assert.deepEqual([n.cause, n.own, n.bars, n.parts], [null, null, null, null], 'nothing that is of today’s price');
  assert.deepEqual(n.ask, {
    label: 'What would you cut first?',
    href: '#/home/usage?days=7&price=2&cut=routine.nightly',
  });
});

test('the large number goes with the sums of the graph, and only with them', () => {
  const answer = { today: 4600, total: 9200 };
  const from = (now) => rollsFrom({ opens: true, stood: null, turn: null, ...now }, answer);
  assert.equal(from({}), 9200, 'opened by its address: at once, as the graph');
  assert.equal(from({ stood: 4208 }), 9200, 'from a project at the same price: nothing turned');
  assert.equal(from({ stood: 4600, turn: { here: true } }), 4600, 'from the usage of today');
  assert.equal(from({ turn: { here: true } }), 4600, 'the same with the note closed');
  assert.equal(from({ stood: 7000, turn: { here: true } }), 7000, 'one that still rolls goes on from where it is');
  assert.equal(
    from({ stood: 2104, turn: { here: false } }),
    4600,
    'from another place of today: never from the amount of that place',
  );
  assert.equal(from({ opens: false, stood: 6772, turn: { here: true } }), 6772, 'another cut, another price');
  assert.equal(from({ opens: false, stood: 9200 }), 9200, 'the list came');
});
