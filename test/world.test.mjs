// The world of Home, end to end: what the server adds up (server/world.mjs), and the one view every part of the screen is
// drawn from (web/world.mjs). The rule under test: a number on the screen is the sum of what stands under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.mjs';
import { worldData, saidData } from '../server/world.mjs';
import { routeOf } from '../web/routes.mjs';
import {
  stateOf,
  hrefOf,
  placeKey,
  indexWorld,
  viewOf,
  pageOf,
  cutItems,
  overGraph,
  questionsOf,
  amount,
  blockOf,
  SHOWS,
} from '../web/world.mjs';
import { headHtml } from '../web/surfaces.mjs';
import { cleanBlock } from '../web/boards.mjs';
import { parseShow } from '../web/show.mjs';
import { runShow } from '../server/show.mjs';
import { startServer, client, signUp } from './helpers.mjs';

const TODAY = Date.parse('2026-12-17T12:00:00Z');
const day = (n) => new Date(TODAY - n * 86400000).toISOString().slice(0, 10);
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.01, `${why ?? ''}: ${a} is not ${b}`);

/** Two workspaces in one database: 'w1' with four projects, two people, everything a thing can have; 'w2' that must never show. */
function seed() {
  const db = openDb(':memory:');
  for (const w of ['w1', 'w2'])
    db.run("INSERT INTO workspaces (id, name, created_at) VALUES (?, 'Acme', '2026-01-01')", w);
  for (const [u, w, n] of [
    ['u1', 'w1', 'Ana'],
    ['u2', 'w1', 'Ben'],
    ['x1', 'w2', 'Eve'],
  ])
    db.run(
      "INSERT INTO users (id, workspace_id, name, email, role, created_at) VALUES (?, ?, ?, ?, 'owner', '2026-01-01')",
      u,
      w,
      n,
      `${u}@x.io`,
    );
  // One million output tokens of a Sonnet model cost $15, of an Opus 4.5 one $25.
  const model = (w, uid, d, project, m, mtok) =>
    db.run(
      'INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write) VALUES (?,?,?,?,?,?,0,?,0,0)',
      w,
      uid,
      'm',
      d,
      project,
      m,
      mtok * 1e6,
    );
  const skill = (w, d, project, name, mtok) =>
    db.run(
      "INSERT INTO usage_skills (workspace_id, user_id, machine, day, project, skill, model, input, output, cache_read, cache_write) VALUES (?,'u1','m',?,?,?,'claude-sonnet-4-5',0,?,0,0)",
      w,
      d,
      project,
      name,
      mtok * 1e6,
    );
  const calls = (w, d, project, name, uses) =>
    db.run(
      "INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses) VALUES (?,'u1','m',?,?,'mcp',?,?)",
      w,
      d,
      project,
      name,
      uses,
    );
  const work = (w, d, project, sessions, errors) =>
    db.run(
      "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES (?,'u1','m',?,?,?,?,0,0,0,?)",
      w,
      d,
      project,
      sessions,
      sessions * 10,
      errors,
    );
  model('w1', 'u1', day(90), 'old', 'claude-sonnet-4-5', 0.001); // the first day: all of the period before is known
  model('w1', 'u1', day(1), 'api', 'claude-sonnet-4-5', 2); // $30
  model('w1', 'u2', day(2), 'api', 'claude-opus-4-5', 1); // $25
  model('w1', 'u1', day(9), 'api', 'claude-sonnet-4-5', 1); // $15 before
  model('w1', 'u1', day(1), 'web', 'claude-sonnet-4-5', 1); // $15, new
  model('w1', 'u1', day(10), 'old', 'claude-sonnet-4-5', 1); // $15, gone
  model('w1', 'u1', day(0), 'a/b?c', 'claude-sonnet-4-5', 0.1); // $1.50, a name that needs care in an address
  skill('w1', day(1), 'api', 'team:ship', 1);
  skill('w1', day(1), 'web', 'team:ship', 0.2);
  skill('w1', day(9), 'api', 'team:ship', 0.5);
  skill('w1', day(2), 'api', 'other:ship', 0.1);
  skill('w1', day(10), 'api', 'gone', 0.1);
  calls('w1', day(1), 'api', 'linear', 30);
  calls('w1', day(8), 'api', 'linear', 40);
  calls('w1', day(1), 'web', 'notion', 5);
  work('w1', day(1), 'api', 3, 7);
  work('w1', day(9), 'api', 1, 2);
  work('w1', day(1), 'web', 1, 0);
  db.run(
    "INSERT INTO usage_routines (workspace_id, user_id, machine, day, project, routine, model, input, output, cache_read, cache_write) VALUES ('w1','u1','c-1',?,'api','nightly','claude-sonnet-4-5',0,100000,0,0)",
    day(1),
  );
  db.run(
    "INSERT INTO usage_routine_runs (workspace_id, user_id, machine, day, project, routine, runs, minutes) VALUES ('w1','u1','c-1',?,'api','nightly',2,4)",
    day(1),
  );
  db.run(
    `INSERT INTO runs (workspace_id, id, session, user_id, machine, project, skill, routine, start_at, end_at, day, minutes, turns, tool_calls, edits, commands, errors, interrupts, subagents, compactions, models, tokens, sub_tokens, cost, steps, mcps, updated_at)
    VALUES ('w1','r1','s1','u1','c-1','api','team:ship','nightly',?,?,?,4,1,1,0,0,6,0,0,0,'[]',0,0,0,'[]','[]',?)`,
    `${day(1)}T10:00:00Z`,
    `${day(1)}T10:04:00Z`,
    day(1),
    `${day(1)}T10:04:00Z`,
  );
  // Answers: one task that used two skills and one server, one that used none (its lists are empty words), one before.
  db.run("INSERT INTO campaigns (id, workspace_id, name, created_at) VALUES ('c1', 'w1', 'Ship watch', '2026-01-01')");
  db.run(
    "INSERT INTO questions (id, workspace_id, text, kind, created_at, campaign_id) VALUES ('q1', 'w1', 'What slowed you down?', 'text', '2026-01-01', 'c1')",
  );
  db.run("INSERT INTO themes (workspace_id, slug, label) VALUES ('w1', 'flaky-env', 'Flaky test env')");
  const said = (task, uid, d, project, skills, mcps, theme, text) => {
    db.run(
      'INSERT INTO tasks (workspace_id, task_id, user_id, project, at, minutes, tokens, cost, tool_calls, edits, commands, errors, retries, interrupts, skills, mcps) VALUES (?,?,?,?,?,1,1,0,1,0,0,0,0,0,?,?)',
      'w1',
      task,
      uid,
      project,
      `${d}T09:00:00Z`,
      skills,
      mcps,
    );
    db.run(
      "INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, text, theme, at) VALUES ('w1', ?, 'q1', ?, ?, ?, ?, ?)",
      task,
      uid,
      project,
      text,
      theme,
      `${d}T09:01:00Z`,
    );
  };
  said('t1', 'u1', day(1), 'api', '["team:ship","other:ship"]', '["linear"]', 'flaky-env', 'The env was down');
  said('t2', 'u2', day(1), 'web', '', '', 'none', 'Nothing');
  said('t3', 'u1', day(9), 'api', '["team:ship"]', '[]', 'flaky-env', 'Again');
  // The other workspace: the same names, big numbers.
  model('w2', 'x1', day(1), 'api', 'claude-sonnet-4-5', 100);
  skill('w2', day(1), 'api', 'team:ship', 100);
  calls('w2', day(1), 'api', 'linear', 9999);
  work('w2', day(1), 'api', 50, 500);
  return db;
}
const load = () => indexWorld(worldData(seed(), 'w1', 7, { today: TODAY, name: 'Acme' }));
const at = (w, hash) => {
  const r = routeOf(hash);
  return viewOf(w, stateOf(r.args, r.query, 7));
};
const sum = (l, k) => l.reduce((a, x) => a + x[k], 0);

test('the server: projects, models and people each add up to the workspace, and inside every project too', () => {
  const w = load();
  near(w.totals.cost.now, 71.5, 'now');
  near(w.totals.cost.before, 30, 'before');
  for (const kind of ['project', 'model', 'person'])
    for (const k of ['now', 'before']) near(sum(w.byKind[kind], k), w.totals.cost[k], `${kind} ${k}`);
  w.projects.forEach((p, i) => {
    const whole = w.byKind.project.find((t) => t.name === p);
    for (const kind of ['model', 'person'])
      near(
        sum(
          w.byKind[kind].map((t) => ({ v: t.in[i]?.[0] ?? 0 })),
          'v',
        ),
        whole.now,
        `${kind} in ${p}`,
      );
  });
  // A thing's value is the sum of its projects.
  for (const t of w.things)
    if (t.kind !== 'theme')
      for (const [slot, k] of [
        [0, 'now'],
        [1, 'before'],
      ])
        near(
          Object.values(t.in).reduce((a, r) => a + (r[slot] ?? 0), 0),
          t[k],
          `${t.kind} ${t.name} ${k}`,
        );
  assert.equal(w.lastDay, day(0));
  assert.equal(w.byKind.project.find((t) => t.name === 'old').now, 0, 'gone, and still there');
});

test('the server: failed calls, answers, states, and nothing of another workspace', () => {
  const w = load();
  assert.deepEqual(
    [w.totals.errors, w.totals.answers],
    [
      { now: 7, before: 2 },
      { now: 2, before: 1 },
    ],
  );
  const of = (kind, name) => w.byKind[kind].find((t) => t.name === name);
  assert.deepEqual(of('project', 'api').errors, { now: 7, before: 2 });
  assert.deepEqual(of('skill', 'team:ship').errors, { now: 6, before: 0 }, 'from the recorded sessions');
  assert.equal(of('model', 'claude-sonnet-4-5').errors, undefined, 'not counted per model, so not said');
  assert.deepEqual(
    [of('server', 'linear').now, of('server', 'linear').before, of('server', 'linear').unit],
    [30, 40, 'calls'],
  );
  assert.deepEqual(
    w.byKind.theme.map((t) => [t.name, t.label, t.now, t.before]),
    [['flaky-env', 'Flaky test env', 1, 1]],
    'an answer with no theme is not a theme',
  );
  assert.deepEqual([w.answered.skill.now, w.answered.skill.before], [1, 1], 'an answer about two skills is one answer');
  assert.equal(of('routine', 'nightly').alert, false, 'a failed call alone is nothing to look at');
  assert.deepEqual(of('routine', 'nightly').errors, { now: 6, before: 0 }, 'it is counted where failures are');
  const db = seed();
  for (const t of ['usage_routines', 'usage_routine_runs', 'runs'])
    db.run(`UPDATE ${t} SET day = ? WHERE routine = 'nightly'`, day(9));
  const stopped = indexWorld(worldData(db, 'w1', 7, { today: TODAY, name: 'Acme' }));
  assert.equal(
    stopped.byKind.routine.find((t) => t.name === 'nightly').alert,
    true,
    'one that stopped asks for a look',
  );
  assert.deepEqual(w.byKind.person.map((t) => t.name).sort(), ['Ana', 'Ben']);
  assert.ok(!JSON.stringify(w.things).includes('Eve'));
});

test('the server: a model on the price list has its price, one that is not on it has none', () => {
  const db = seed();
  db.run("UPDATE usage_models SET model = 'glm-5' WHERE model = 'claude-opus-4-5'");
  const w = indexWorld(worldData(db, 'w1', 7, { today: TODAY, name: 'Acme' }));
  const of = (kind, name) => w.byKind[kind].find((t) => t.name === name);
  assert.deepEqual(of('model', 'claude-sonnet-4-5').price, { input: 3, output: 15 });
  assert.ok(of('model', 'glm-5') && !('price' in of('model', 'glm-5')), 'no price is not a price of 0');
  assert.ok(!('price' in of('project', 'api')), 'only a model has one');
});

test('the server: what else a thing is counted in, each session once, and by project where it is known', () => {
  const w = load();
  const of = (kind, name) => w.byKind[kind].find((t) => t.name === name).more;
  assert.deepEqual(of('project', 'api'), { minutes: { now: 30, before: 10 }, sessions: { now: 3, before: 1 } });
  assert.equal(of('server', 'linear'), undefined, 'calls are all there is to a server');
  assert.deepEqual(of('model', 'claude-sonnet-4-5').tokens, { now: 3.1e6, before: 2e6 });
  assert.deepEqual(of('routine', 'nightly'), { runs: { now: 2, before: 0 }, minutes: { now: 4, before: 0 } });
  assert.deepEqual(w.byKind.person.find((t) => t.name === 'Ana').more, {
    minutes: { now: 40, before: 10 },
    sessions: { now: 4, before: 1 },
  });
  near(
    sum(
      w.byKind.project.map((t) => t.more.minutes ?? { now: 0 }),
      'now',
    ),
    w.totals.minutes.now,
    'the active time of the projects is that of the workspace',
  );
  assert.ok(
    sum(
      w.byKind.project.map((t) => t.more.sessions ?? { now: 0 }),
      'now',
    ) < 50,
    'nothing of the other workspace',
  );
});

test('a view and Home count the same sessions: one that lasted two days is one, by project and by person too', () => {
  const db = seed();
  // A machine that sends its runs: one session on two days and in two projects. The other machine sent none: its days count.
  for (const [d, project, id] of [
    [2, 'api', 'l:0'],
    [1, 'api', 'l:1'],
    [1, 'web', 'l:2'],
  ]) {
    db.run(
      "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES ('w1','u2','m2',?,?,1,5,0,0,0,0)",
      day(d),
      project,
    );
    db.run(
      `INSERT INTO runs (workspace_id, id, session, user_id, machine, project, skill, routine, start_at, end_at, day, minutes, turns, tool_calls, edits, commands, errors, interrupts, subagents, compactions, models, tokens, sub_tokens, cost, steps, mcps, updated_at)
      VALUES ('w1',?,'long','u2','m2',?,NULL,NULL,?,?,?,5,1,0,0,0,0,0,0,0,'[]',0,0,0,'[]','[]','')`,
      id,
      project,
      `${day(d)}T10:00:00Z`,
      `${day(d)}T10:05:00Z`,
      day(d),
    );
  }
  const w = indexWorld(worldData(db, 'w1', 7, { today: TODAY, name: 'Acme' }));
  const show = (ql) => runShow(db, 'w1', parseShow(ql), { days: 7, today: TODAY }).rows;
  assert.equal(w.totals.sessions.now, 5);
  assert.deepEqual(show('SHOW sessions'), [{ sessions: 5 }]);
  assert.deepEqual(
    show('SHOW cost, sessions WHERE project = "api"').map((r) => r.sessions),
    [4],
  );
  for (const [ql, kind] of [
    ['SHOW sessions BY project', 'project'],
    ['SHOW sessions BY person', 'person'],
  ]) {
    for (const r of show(ql))
      assert.equal(r.sessions, w.byKind[kind].find((t) => t.name === r[kind]).more.sessions.now, `${kind} ${r[kind]}`);
  }
});

test('what agents said about one thing: the latest first, by kind and by project, never from another workspace', () => {
  const db = seed();
  const said = (kind, name, more = {}) => saidData(db, 'w1', 14, { kind, name, today: TODAY, ...more });
  assert.deepEqual(
    said('skill', 'team:ship').rows.map((r) => r.text),
    ['The env was down', 'Again'],
  );
  assert.deepEqual(
    said('server', 'linear').rows.map((r) => [r.text, r.theme, r.person, r.campaign.name]),
    [['The env was down', 'Flaky test env', 'Ana', 'Ship watch']],
  );
  assert.equal(said('project', 'web').rows[0].theme, null);
  assert.equal(said('theme', 'flaky-env').total, 2);
  assert.equal(said('person', 'u2').total, 1);
  assert.equal(said('skill', 'team:ship', { project: 'web' }).total, 0);
  assert.equal(said('skill', 'team:ship', { limit: 1 }).rows.length, 1);
  assert.equal(said('skill', "x' OR 1=1 --").total, 0);
  assert.deepEqual(said('nope', 'x'), { total: 0, rows: [] });
  // "No" alone says nothing where its question does not stand: it is no row, and "All 3" does not count it. With its reason it is one.
  const closed = (task, yes, text) =>
    db.run(
      "INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, yes, text, at) VALUES ('w1', ?, 'q1', 'u1', 'api', ?, ?, ?)",
      `t${task}`,
      yes,
      text,
      `${day(1)}T10:00:00Z`,
    );
  const before = said('project', 'api').total;
  closed(11, 0, null);
  closed(12, 1, ' ');
  closed(13, 0, 'The suite was red');
  assert.deepEqual(
    [said('project', 'api').total, said('project', 'api').rows[0].text, said('project', 'api').rows[0].yes],
    [before + 1, 'The suite was red', false],
  );
  assert.equal(saidData(db, 'w2', 14, { kind: 'skill', name: 'team:ship', today: TODAY }).total, 0);

  // What every run says again stands once, with how often and the last time. Of two people who say the same, neither is named.
  const again = (task, who, at) =>
    db.run(
      "INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, text, at) VALUES ('w1', ?, 'q1', ?, 'nightly', 'Nothing new.', ?)",
      `n${task}`,
      who,
      `${day(at)}T10:00:00Z`,
    );
  for (const [i, at] of [3, 1, 2].entries()) again(i, 'u1', at);
  const one = () => {
    const { total, rows } = said('project', 'nightly');
    return [total, rows.map((r) => [r.text, r.times, r.person, r.at.slice(0, 10)])];
  };
  assert.deepEqual(one(), [1, [['Nothing new.', 3, 'Ana', day(1)]]]);
  again(9, 'u2', 1);
  assert.deepEqual(one(), [1, [['Nothing new.', 4, null, day(1)]]]);
});

test('the world is for people who are signed in', async () => {
  const srv = await startServer();
  try {
    const out = client(srv.origin);
    assert.equal((await out.get('/api/app/world')).status, 401);
    assert.equal((await out.get('/api/app/said?kind=skill&name=a')).status, 401);
    await signUp(out, srv.origin);
    const r = await out.get('/api/app/world?days=7');
    assert.equal(r.status, 200);
    assert.deepEqual(
      [r.data.days, r.data.things, r.data.totals.cost],
      [7, [], { now: 0, before: 0 }],
      'an empty workspace is empty, not an error',
    );
    const v = viewOf(indexWorld(r.data), stateOf([], new URLSearchParams(), 7));
    assert.equal(v.empty, true);
    assert.equal(v.canList, false);
    assert.deepEqual(questionsOf(v), [], 'nothing to ask about yet');
  } finally {
    await srv.close();
  }
});

test('a few cents that came without their project are in the sum, and no project of the lists', () => {
  const projects = (v) => {
    const t = (name, now) => ({ kind: 'project', name, unit: 'usd', now, before: 0, in: {} });
    const things = [t('api', 100), t('unknown', v)];
    const w = indexWorld({
      days: 30,
      totals: { cost: { now: 100 + v, before: 0 } },
      projects: ['api', 'unknown'],
      things,
    });
    assert.equal(w.totals.cost.now, 100 + v);
    return w.byKind.project.map((x) => x.name);
  };
  assert.deepEqual(projects(0.03), ['api']);
  assert.deepEqual(projects(40), ['api', 'unknown'], 'when it is much it has its row, and its note says what it is');
});

test('an address and a state are the same thing, both ways', () => {
  for (const hash of [
    '#/home?days=7',
    '#/home/usage?days=7',
    '#/home/usage?list=1&days=7',
    '#/home/usage?show=people&days=7',
    '#/home/campaigns?days=7',
    '#/home/campaign/c%2F1?days=7',
    '#/home/team?days=7',
    '#/home/team/t1?days=7',
    '#/home/views?days=7',
    '#/home/skill/x/details?in=api&days=7',
    '#/home/person/u1/details?days=7',
    '#/home/skills?days=7',
    '#/home/project/a%2Fb%3Fc?days=7',
    '#/home/project/api/servers?show=answers&days=7',
    '#/home/project/api/details?days=7',
    '#/home/skill/team%3Aship?in=a%2Fb%3Fc&days=7',
    '#/home?show=failures&days=7',
    '#/home/models?list=1&sort=change&dir=asc&days=7',
    '#/home/theme/flaky-env?show=answers&days=7',
  ]) {
    const r = routeOf(hash);
    assert.equal(hrefOf(stateOf(r.args, r.query, 7)), hash);
  }
  const s = (hash) => {
    const r = routeOf(hash);
    return stateOf(r.args, r.query, 7);
  };
  assert.deepEqual(
    [s('#/home/nonsense').at, s('#/home').all, s('#/home/usage').all],
    ['home', true, false],
    'an unknown place is the usage',
  );
  assert.equal(s('#/home?show=nope').show, 'cost');
  // Old addresses: what changed is said by the dots of the cost, and the graph is never of the period before.
  for (const [old, now] of [
    ['#/home/usage?show=change&days=7', '#/home/usage?days=7'],
    ['#/home/project/api?show=change&before=1&days=7', '#/home/project/api?days=7'],
    ['#/home/usage?show=failures&before=1&days=7', '#/home/usage?show=failures&days=7'],
    ['#/home/skills?list=1&show=change&days=7', '#/home/skills?list=1&days=7'],
  ])
    assert.equal(hrefOf(s(old)), now);
  assert.equal(s('#/home/people').show, 'people');
  assert.equal(
    placeKey(s('#/home/skills?show=answers')),
    placeKey(s('#/home/skills?list=1')),
    'shown another way, the same place',
  );
  assert.notEqual(placeKey(s('#/home/skills')), placeKey(s('#/home/project/api/skills')));
  assert.notEqual(placeKey(s('#/home')), placeKey(s('#/home/usage')));
  // What is a node of the graph, and what is a page over it.
  assert.deepEqual(
    [
      '#/home',
      '#/home/usage',
      '#/home/project/api',
      '#/home/project/api/skills',
      '#/home/skill/x',
      '#/home/campaign/c1',
      '#/home/views',
    ].map((h) => pageOf(s(h))),
    Array(7).fill(null),
  );
  assert.deepEqual(
    [
      '#/home/skills',
      '#/home/usage?list=1',
      '#/home/project/api?list=1',
      '#/home/project/api/themes',
      '#/home/skill/x/details',
      '#/home/project/api/details',
      '#/home/theme/flaky-env',
    ].map((h) => pageOf(s(h))),
    [...Array(4).fill('list'), ...Array(3).fill('details')],
  );
});

test('the number is what stands under it, on every place and every choice', () => {
  const w = load();
  const places = [
    '#/home',
    '#/home/skills',
    '#/home/servers',
    '#/home/models',
    '#/home/routines',
    '#/home/project/api',
    '#/home/project/web',
    '#/home/project/api/skills',
    '#/home/project/api/models',
  ];
  for (const p of places)
    for (const [show] of SHOWS)
      for (const old of ['', '&before=1']) {
        const v = at(w, `${p}?show=${show}${old}`);
        const s = v.state;
        assert.equal(v.shows.filter((x) => x.on).length, 1, 'one choice is lit');
        assert.equal(v.shows.find((x) => x.on).id, s.show);
        // A project whose failed calls or answers are in no skill, routine or theme still says how many there are.
        assert.ok(
          !v.empty || (s.at === 'project' && v.total.now > 0),
          `${p} ${show}: a choice with nothing to show falls back to one that has`,
        );
        for (const g of v.all) {
          if (s.show === 'answers' && g.kind !== 'project') continue; // one answer can count for two skills
          near(sum(g.items, 'now'), g.total.now, `${p} ${show} ${g.id}`);
          near(sum(g.items, 'before'), g.total.before, `${p} ${show} ${g.id} before`);
        }
        if (s.at !== 'project' && s.show !== 'answers')
          near(v.total.now, sum(v.all[0].items, 'now'), `${p} ${show} total`);
        if (s.at === 'project' && s.show === 'cost')
          near(v.total.now, v.all.find((g) => g.id === 'model').total.now, 'a project costs what its models cost');
        for (const g of v.groups)
          for (const most of [2, 3, 7]) {
            const cut = cutItems(g, most);
            assert.ok(cut.length <= most);
            near(
              sum(cut, 'area'),
              sum(
                g.items.filter((i) => i.area > 1e-6),
                'area',
              ),
              'the drop of the rest holds the rest',
            );
          }
      }
});

test('the views in words: home, a project, a kind, a thing, an old address, what is not there', () => {
  const w = load();
  let v = at(w, '#/home');
  assert.deepEqual([v.title, v.up], ['Acme', null], 'the whole: nothing is above it');
  v = at(w, '#/home/usage');
  assert.deepEqual(
    [v.title, v.total.text, v.total.was, v.says, v.up],
    ['Usage', '$71.50', 'was $30.00', 'What each project cost', '#/home?days=7'],
  );
  assert.deepEqual(
    v.all[0].items.map((i) => [i.label, i.text, i.now, i.before]),
    [
      ['api', '$55.00', 55, 15],
      ['web', '$15.00', 15, 0],
      ['a/b?c', '$1.50', 1.5, 0],
      ['old', '$0', 0, 15],
    ],
  );
  assert.equal(v.groups[0].items[0].href, '#/home/project/api?days=7');
  v = at(w, '#/home/project/api');
  assert.deepEqual(
    v.path.map((p) => p.label),
    ['Acme', 'Usage', 'api'],
  );
  assert.deepEqual(
    v.groups.map((g) => g.title),
    ['Models', 'Skills', 'MCP servers', 'Routines'],
    'the four vessels, in order',
  );
  assert.deepEqual([v.prev, v.next.label], [null, 'web'], 'the biggest first, its neighbour beside it');
  assert.equal(
    at(w, '#/home/project/web')
      .groups.map((g) => g.title)
      .join(),
    'Models,Skills,MCP servers',
    'an empty kind is left out',
  );
  v = at(w, '#/home/project/api/skills');
  assert.deepEqual(
    [v.title, v.prev.label, v.next.label, v.up],
    ['Skills', 'Models', 'MCP servers', '#/home/project/api?days=7'],
  );
  assert.deepEqual(
    v.all[0].items.map((i) => i.label),
    ['ship (team)', 'ship (other)', 'gone'],
    'two skills of one name keep their plugin',
  );
  assert.equal(v.shows.find((x) => x.id === 'people').off, 'Not counted per skill');
  v = at(w, '#/home/skill/team%3Aship?in=api');
  assert.deepEqual(
    [v.title, v.total.now, v.total.before, v.up],
    ['ship (team)', 15, 7.5, '#/home/project/api/skills?days=7'],
  );
  assert.equal(at(w, '#/home/skill/team%3Aship').total.now, 18, 'whole, without the project');
  for (const old of ['#/home?before=1', '#/home/usage?show=change', '#/home/usage?show=change&before=1']) {
    v = at(w, old);
    assert.deepEqual(
      [v.state.show, v.total.text, v.total.was, v.groups[0].items.map((i) => i.text)],
      ['cost', '$71.50', 'was $30.00', ['$55.00', '$15.00', '$1.50', '$0']],
      `${old}: what it costs now`,
    );
  }
  assert.deepEqual(
    v.shows.map((x) => x.label),
    ['Cost', 'Failures', 'Answers', 'People'],
  );
  const over = (hash) => overGraph(at(w, hash).shows).map((x) => x.label);
  assert.deepEqual(over('#/home/usage'), ['Cost', 'Failures'], 'over the graph stands only what a dot can say');
  assert.deepEqual(over('#/home/project/api'), ['Cost', 'Failures']);
  assert.deepEqual(
    over('#/home/usage?show=people'),
    ['Cost', 'Failures', 'People'],
    'an old address says what it shows',
  );
  for (const gone of [
    '#/home/project/nope',
    '#/home/skill/nope',
    '#/home/skill/team%3Aship?in=nope',
    '#/home/project/nope/skills',
  ]) {
    const v2 = at(w, gone);
    assert.deepEqual(
      [v2.missing, v2.shows.length, v2.says, v2.detailsHref],
      [true, 0, '', ''],
      `${gone}: nothing to press that leads nowhere`,
    );
  }
});

test('a list counts in other measures too, from its address, and falls back when it cannot', () => {
  const w = load();
  let v = at(w, '#/home?list=1');
  assert.deepEqual(
    v.measures.map((m) => [m.id, m.on]),
    [
      ['', true],
      ['minutes', false],
      ['sessions', false],
    ],
  );
  assert.equal(v.state.sort, 'now', 'the biggest first');
  v = at(w, '#/home?list=1&m=minutes');
  assert.deepEqual([v.total.now, v.total.before, v.all[0].unit], [40, 10, 'minutes']);
  near(sum(v.all[0].items, 'now'), 40);
  assert.equal(at(w, '#/home?m=minutes').total.unit ?? 'usd', 'usd', 'the drops are always the cost');
  assert.equal(at(w, '#/home/servers?list=1&m=minutes').total.now, 35, 'a measure a kind does not have: its own');
  assert.equal(at(w, '#/home?list=1&sort=change').state.sort, 'change', 'an order one asks for');
  assert.equal(
    hrefOf(at(w, '#/home?list=1&m=sessions').state, { list: false }),
    '#/home/usage?days=7',
    'the drops keep no measure of a list',
  );
});

test('a page over the graph has a title that also stands alone, on a phone: the name of the thing, or what is listed', () => {
  const w = load();
  const title = (hash) => {
    const p = at(w, hash).path.at(-1);
    return [p.label, p.alone];
  };
  assert.deepEqual(title('#/home/project/api/details'), ['Details', 'api']);
  assert.deepEqual(title('#/home/skill/x/details?in=api'), ['Details', 'x']);
  assert.deepEqual(title('#/home/usage?list=1'), ['Projects', undefined]);
  assert.deepEqual(title('#/home/project/api?list=1'), ['List', 'api'], 'four lists of one project');
  const bar = headHtml({
    path: [
      { label: 'x', href: '#/x' },
      { label: 'Details', alone: 'x' },
    ],
  });
  assert.match(bar, /<h1[^>]*><span class="lq-with">Details<\/span><span class="lq-alone">x<\/span><\/h1>/);
});

test('a person is a place: their address, their projects, back to the people', () => {
  const w = load();
  const v = at(w, '#/home/person/u2');
  assert.deepEqual([v.title, v.total.now, v.missing ?? false], ['Ben', 25, false]);
  assert.deepEqual(
    v.path.map((p) => p.label),
    ['Acme', 'Team', 'Ben'],
  );
  const people = at(w, '#/home?show=people');
  assert.equal(people.all[0].items.find((i) => i.label === 'Ben').href.split('?')[0], '#/home/person/u2');
  assert.equal(at(w, '#/home/person/x1').missing, true, 'somebody of another workspace is not here');
});

test('costs that count twice are never added up: a kind says how many it holds', () => {
  const w = load();
  w.byKind.skill[0].now = 500;
  w.byKind.skill[0].in[w.projects.indexOf('api')][0] = 500;
  assert.equal(at(w, '#/home/skills').total.text, '2 skills', 'the one that is gone is not one of them');
  assert.equal(at(w, '#/home/project/api').groups.find((g) => g.kind === 'skill').total.text, '2 skills');
  assert.equal(at(w, '#/home/models').total.text, '$71.50', 'models add up');
});

test('"Add to view": the card of a place is one a view can hold, about that place; else it is not offered', () => {
  const w = load();
  const card = (hash) => blockOf(at(w, hash));
  assert.deepEqual([card('#/home').title, card('#/home').ql], ['Cost by project', 'SHOW cost BY project TOP 8']);
  assert.equal(card('#/home/project/api').ql, 'SHOW cost BY day WHERE project = "api"');
  assert.equal(card('#/home/project/api/skills').ql, 'SHOW cost BY skill WHERE project = "api" TOP 8');
  assert.equal(
    card('#/home/skill/team%3Aship?in=api').ql,
    'SHOW cost BY day WHERE skill = "team:ship" AND project = "api"',
  );
  assert.equal(card('#/home/servers').ql, 'SHOW uses BY mcp TOP 8');
  assert.deepEqual(
    [card('#/home?list=1').type, card('#/home?list=1&m=minutes').ql],
    ['table', 'SHOW minutes BY project TOP 30'],
  );
  assert.equal(card('#/home?show=answers'), null, 'answers are not a line a view can ask');
  assert.equal(card('#/home/project/nope'), null);
  for (const hash of [
    '#/home',
    '#/home/project/api',
    '#/home/project/a%2Fb%3Fc',
    '#/home/models',
    '#/home/routines',
    '#/home/routine/nightly',
    '#/home/person/u1',
    '#/home?show=people',
    '#/home?show=failures',
    '#/home/project/api?show=failures',
    '#/home/project/api/details',
    '#/home/skills?list=1&m=uses',
  ]) {
    const b = card(hash);
    if (!b) continue;
    assert.doesNotThrow(() => {
      cleanBlock(b);
      parseShow(b.ql);
    }, hash);
  }
});

test('the words: amounts, and at most three questions that lead somewhere', () => {
  assert.deepEqual(
    [amount(2300, 'usd'), amount(1, 'calls'), amount(1204, 'calls'), amount(131, 'failed'), amount(1, 'answers')],
    ['$2,300', '1 call', '1,204 calls', '131 failed', '1 answer'],
  );
  const w = load();
  for (const hash of ['#/home', '#/home/project/api', '#/home/skills']) {
    const q = questionsOf(at(w, hash));
    assert.ok(q.length <= 3 && q.length > 0);
    assert.ok(!q.some((x) => x.href?.includes('show=answers')), 'what agents said is in Campaigns');
    for (const x of q) assert.ok(x.href || x.prompt.startsWith('/claudeql:'), x.text);
  }
});

test('a drop and the place behind it say the same number: failed calls and answers', () => {
  const w = load();
  // A project says its own failed calls, and how many of them are known to be in a skill or a routine (a run in both counts once).
  const api = at(w, '#/home/project/api?show=failures');
  assert.deepEqual([api.state.show, api.total.now, api.total.before], ['failures', 7, 2]);
  assert.equal(api.says, 'Tool calls that failed, 6 of them in a skill or a routine');
  // The answer in web has no theme, no skill and no server: Home counts it, and so does its page.
  const web = at(w, '#/home/project/web?show=answers');
  assert.deepEqual([web.state.show, web.total.now, web.empty], ['answers', 1, true]);
  assert.equal(web.shows.find((x) => x.id === 'answers').off, '');
  // A theme inside a project counts its answers there.
  const theme = at(w, '#/home/theme/flaky-env?in=api&show=answers');
  assert.deepEqual([theme.total.now, theme.total.before, theme.first], [1, 1, 'answers']);
  assert.equal(at(w, '#/home/theme/flaky-env?in=api').total.now, 1, 'whatever Show says: a theme has nothing else');
  // A skill opens on the figure its drop had; where it has none, on its cost.
  const ship = at(w, `#/home/skill/${encodeURIComponent('team:ship')}?in=api&show=failures`);
  assert.deepEqual([ship.total.now, ship.total.unit, ship.first], [6, 'failed', 'failures']);
  assert.equal(at(w, `#/home/skill/${encodeURIComponent('other:ship')}?in=api&show=failures`).first, 'cost');
  assert.equal(at(w, '#/home/servers').shows[0].label, 'Calls');
});

test('a list keeps the things that are gone; one is one; no figure carries a judgement', () => {
  const w = load();
  const gone = at(w, '#/home/project/old/models?list=1');
  assert.ok(!gone.empty, 'what is gone is still a list');
  assert.ok(at(w, '#/home/project/old/models').empty, 'and no drop');
  assert.equal(at(w, '#/home/project/web?show=answers').total.exact, '1 answer now, 0 answers before');
  // What is more or less is said by story.mjs, where it really moved: never by a share, an arrow or a colour in a view.
  for (const hash of [
    '#/home',
    '#/home/usage',
    '#/home/project/api',
    '#/home/skills',
    '#/home/project/api?show=failures',
  ]) {
    const v = at(w, hash);
    const all = [v.total, ...v.groups, ...v.groups.flatMap((g) => g.items), ...v.all.flatMap((g) => g.items)].filter(
      Boolean,
    );
    assert.ok(all.length > 2, hash);
    for (const x of all) {
      assert.ok(!('chg' in x) && !('change' in x) && !('bead' in x), `${hash}: ${x.label ?? 'the total'}`);
      assert.doesNotMatch(`${x.text} ${x.was ?? ''} ${x.exact ?? ''}`, /%|[↑↓]/, hash);
    }
  }
});

test('a kind that is a word of the language is no kind', () => {
  const db = seed();
  for (const kind of ['constructor', '__proto__', 'toString', 'nope'])
    assert.deepEqual(saidData(db, 'w1', 14, { kind, name: 'x', today: TODAY }), { total: 0, rows: [] });
});
