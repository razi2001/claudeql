// /api/app/orbit: the workspace, its projects and what each uses, against the period before. "Do next" on Home and the campaign
// suggestions are drawn from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.mjs';
import { orbitData, pickSatellites, changeOf, squash, DETAIL_CAPS } from '../server/orbit.mjs';

const TODAY = Date.parse('2026-12-17T12:00:00Z');
const day = (n) => new Date(TODAY - n * 86400000).toISOString().slice(0, 10);

/** A workspace with three projects, skills, MCP servers and one routine that failed, over 14 days. */
function seed() {
  const db = openDb(':memory:');
  db.run("INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'Acme', '2026-01-01')");
  db.run(
    "INSERT INTO users (id, workspace_id, name, email, role, created_at) VALUES ('u1', 'w1', 'Ana', 'a@x.io', 'owner', '2026-01-01')",
  );
  // One million output tokens of a Sonnet model cost $15: an easy number to add up.
  const model = (d, project, mtok) =>
    db.run(
      "INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write) VALUES ('w1','u1','m',?,?,'claude-sonnet-4-5',0,?,0,0)",
      d,
      project,
      mtok * 1e6,
    );
  const skill = (d, project, name, mtok) =>
    db.run(
      "INSERT INTO usage_skills (workspace_id, user_id, machine, day, project, skill, model, input, output, cache_read, cache_write) VALUES ('w1','u1','m',?,?,?,'claude-sonnet-4-5',0,?,0,0)",
      d,
      project,
      name,
      mtok * 1e6,
    );
  const tool = (d, project, kind, name, uses) =>
    db.run(
      "INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses) VALUES ('w1','u1','m',?,?,?,?,?)",
      d,
      project,
      kind,
      name,
      uses,
    );
  const work = (d, project, sessions) =>
    db.run(
      "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES ('w1','u1','m',?,?,?,?,0,0,0,0)",
      d,
      project,
      sessions,
      sessions * 10,
    );
  model(day(1), 'api', 2);
  model(day(2), 'api', 1);
  model(day(9), 'api', 1); // api: $45 now, $15 before
  model(day(1), 'web', 1); // web: $15 now, new
  model(day(10), 'old', 1); // old: only before
  model(day(20), 'old', 0); // usage reaches back past the week before, so there is something to compare with
  skill(day(1), 'api', 'ship', 1);
  skill(day(1), 'web', 'ship', 0.2);
  skill(day(9), 'api', 'ship', 0.5);
  skill(day(2), 'api', 'review', 0.1);
  tool(day(1), 'api', 'skill', 'ship', 4);
  tool(day(9), 'api', 'skill', 'ship', 2);
  tool(day(1), 'api', 'mcp', 'linear', 30);
  tool(day(8), 'api', 'mcp', 'linear', 40);
  tool(day(1), 'web', 'mcp', 'notion', 5);
  work(day(1), 'api', 3);
  work(day(9), 'api', 1);
  work(day(1), 'web', 1);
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
    VALUES ('w1','r1','s1','u1','c-1','api',NULL,'nightly',?,?,?,4,1,1,0,0,6,0,0,0,'[]',0,0,0,'[]','[]',?)`,
    `${day(1)}T10:00:00Z`,
    `${day(1)}T10:04:00Z`,
    day(1),
    `${day(1)}T10:04:00Z`,
  );
  return db;
}

/** The same, but the routine ran in the period before only: it stopped. */
function stopped(db) {
  for (const t of ['usage_routines', 'runs']) db.run(`UPDATE ${t} SET day = ? WHERE routine = 'nightly'`, day(9));
  db.run("DELETE FROM usage_routine_runs WHERE routine = 'nightly'");
  db.run(
    "INSERT INTO usage_routine_runs (workspace_id, user_id, machine, day, project, routine, runs, minutes) VALUES ('w1','u1','c-1',?,'api','nightly',2,4)",
    day(9),
  );
  return db;
}

test('the orbit holds the shown projects and what each uses, with the period before', () => {
  const d = orbitData(seed(), 'w1', 7, { today: TODAY, name: 'Acme' });
  assert.equal(d.core.name, 'Acme');
  assert.equal(d.core.value, 60);
  assert.equal(d.core.before, 30, 'api before and the old project');
  const by = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
  assert.deepEqual(
    d.nodes.filter((n) => n.kind === 'project').map((n) => n.name),
    ['api', 'web'],
    'a project with nothing this period is left out',
  );
  assert.equal(by['project:api'].value, 45);
  assert.equal(by['project:api'].before, 15);
  assert.deepEqual(by['project:api'].change, { abs: 30, pct: 200, isNew: false, gone: false });
  assert.equal(by['project:web'].change.isNew, true);
  assert.equal(by['skill:ship'].value, 18);
  assert.equal(by['skill:ship'].before, 7.5);
  assert.equal(by['skill:ship'].parent, 'project:api', 'a satellite sits by the project it costs most in');
  assert.deepEqual(
    by['skill:ship'].projects.map((p) => p.name),
    ['api', 'web'],
  );
  assert.deepEqual(by['skill:ship'].extra.uses, { now: 4, before: 2 });
  assert.equal(by['server:linear'].unit, 'calls');
  assert.equal(by['server:linear'].value, 30);
  assert.equal(by['server:linear'].before, 40);
  assert.equal(by['routine:nightly'].alert, false, 'a failed call alone is nothing to look at');
  assert.deepEqual(by['routine:nightly'].extra.errors, { now: 6, before: 0 });
  assert.equal(by['project:api'].extra.sessions.now, 3);
  assert.ok(by['project:api'].inside.some((x) => x.id === 'skill:ship'));
  // One link per project a satellite is used in.
  assert.deepEqual(
    d.links
      .filter((l) => l.to === 'skill:ship')
      .map((l) => l.from)
      .sort(),
    ['project:api', 'project:web'],
  );
  assert.equal(by['skill:ship'].series.length, 7);
  assert.equal(by['skill:ship'].series.at(-2), 18, 'yesterday is the step before last');
  assert.deepEqual(d.totals.sessions, { now: 4, before: 1 });
  assert.deepEqual(d.more, { projects: 0, skill: 0, server: 0, routine: 0 });
});

test('with usage for only a part of the period before, the orbit compares nothing: no change, no riser, nothing new', () => {
  const db = seed();
  db.run('DELETE FROM usage_models WHERE day = ?', day(20));
  const d = orbitData(db, 'w1', 7, { today: TODAY, name: 'Acme' });
  assert.deepEqual([d.core.value, d.core.before], [60, null]);
  assert.ok(d.nodes.every((n) => n.before === null && n.change === null && !n.riser && !n.faller));
});

test('the orbit caps what it shows and counts the rest', () => {
  const caps = { projects: 1, satellites: 2, skill: 1, server: 1, routine: 1 };
  const d = orbitData(stopped(seed()), 'w1', 7, { today: TODAY, caps });
  assert.deepEqual(
    d.nodes.filter((n) => n.kind === 'project').map((n) => n.name),
    ['api'],
  );
  assert.equal(d.more.projects, 1);
  assert.equal(d.nodes.length, 3);
  assert.equal(d.nodes.find((n) => n.id === 'routine:nightly')?.alert, true, 'a routine that stopped always gets in');
  // An empty workspace is an empty orbit, not an error.
  const e = orbitData(openDb(':memory:'), 'none', 30, { today: TODAY });
  assert.deepEqual([e.nodes.length, e.links.length, e.core.value], [0, 0, 0]);
});

test('picking satellites is deterministic and keeps the caps', () => {
  const c = (id, kind, value, before = value, alert = false) => ({ id, kind, value, before, alert });
  const cands = [
    c('skill:a', 'skill', 10),
    c('skill:b', 'skill', 9),
    c('skill:c', 'skill', 1, 8),
    c('server:x', 'server', 100),
    c('routine:r', 'routine', 0, 0, true),
  ];
  const caps = { satellites: 4, skill: 2, server: 1, routine: 1 };
  const one = pickSatellites(cands, caps);
  assert.deepEqual(one, pickSatellites([...cands].reverse(), caps));
  assert.equal(one[0], 'routine:r');
  assert.equal(one.filter((x) => x.startsWith('skill:')).length, 2);
  assert.deepEqual(changeOf(5, 0), { abs: 5, pct: null, isNew: true, gone: false });
});

test('a rise is red only where it costs: cost is bad, calls are plain volume', () => {
  const d = orbitData(seed(), 'w1', 7, { today: TODAY });
  const by = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
  assert.equal(by['project:api'].upIs, 'bad');
  assert.equal(by['skill:ship'].upIs, 'bad');
  assert.equal(by['server:linear'].upIs, 'none');
});

test('what moved most inside a project is counted inside that project', () => {
  const d = orbitData(seed(), 'w1', 7, { today: TODAY });
  const api = d.nodes.find((n) => n.id === 'project:api');
  // ship cost $15 in api now ($15 of $18: the rest is in web) against $7.50 before: +$7.50 inside api, not its +$10.50 overall.
  assert.deepEqual(api.riser, { id: 'skill:ship', kind: 'skill', name: 'ship', now: 15, before: 7.5, abs: 7.5 });
  assert.equal(api.faller, null);
  assert.ok(api.inside.every((x) => x.upIs === (x.unit === 'calls' ? 'none' : 'bad')));
});

// ---------- ?detail=1: every node ----------

/** Two people, three projects, skills, MCP servers, two models and a routine that failed, over 14 days. */
function seedDetail() {
  const db = openDb(':memory:');
  db.run("INSERT INTO workspaces (id, name, created_at) VALUES ('w1', 'Acme', '2026-01-01')");
  db.run(
    "INSERT INTO users (id, workspace_id, name, email, role, created_at) VALUES ('u1', 'w1', 'Ana', 'a@x.io', 'owner', '2026-01-01')",
  );
  db.run(
    "INSERT INTO users (id, workspace_id, name, email, role, created_at) VALUES ('u2', 'w1', 'Bo', 'b@x.io', 'member', '2026-01-01')",
  );
  const model = (d, user, project, name, mtok) =>
    db.run(
      "INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write) VALUES ('w1',?,'m',?,?,?,0,?,0,0)",
      user,
      d,
      project,
      name,
      mtok * 1e6,
    );
  const skill = (d, project, name, mtok) =>
    db.run(
      "INSERT INTO usage_skills (workspace_id, user_id, machine, day, project, skill, model, input, output, cache_read, cache_write) VALUES ('w1','u1','m',?,?,?,'claude-sonnet-4-5',0,?,0,0)",
      d,
      project,
      name,
      mtok * 1e6,
    );
  const tool = (d, project, kind, name, uses) =>
    db.run(
      "INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses) VALUES ('w1','u1','m',?,?,?,?,?)",
      d,
      project,
      kind,
      name,
      uses,
    );
  const work = (d, user, project, sessions, calls, errors) =>
    db.run(
      "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES ('w1',?,'m',?,?,?,?,?,0,0,?)",
      user,
      d,
      project,
      sessions,
      sessions * 10,
      calls,
      errors,
    );
  model(day(1), 'u1', 'api', 'claude-sonnet-4-5', 2);
  model(day(9), 'u1', 'api', 'claude-sonnet-4-5', 1);
  model(day(2), 'u2', 'api', 'claude-opus-4-1', 0.2);
  model(day(1), 'u2', 'web', 'claude-sonnet-4-5', 1);
  model(day(1), 'u1', 'docs', 'claude-sonnet-4-5', 0.1);
  for (let i = 0; i < 12; i++) skill(day(1), 'api', `s${i}`, 0.05 + i * 0.01);
  skill(day(1), 'web', 'ship', 0.2);
  tool(day(1), 'api', 'mcp', 'linear', 30);
  tool(day(8), 'api', 'mcp', 'linear', 40);
  tool(day(1), 'web', 'mcp', 'notion', 5);
  work(day(1), 'u1', 'api', 3, 1000, 4);
  work(day(1), 'u2', 'web', 1, 100, 30);
  work(day(9), 'u1', 'api', 1, 10, 0);
  model(day(20), 'u1', 'api', 'claude-sonnet-4-5', 0);
  db.run(
    "INSERT INTO usage_routines (workspace_id, user_id, machine, day, project, routine, model, input, output, cache_read, cache_write) VALUES ('w1','u1','c-1',?,'api','nightly','claude-sonnet-4-5',0,100000,0,0)",
    day(1),
  );
  db.run(
    `INSERT INTO runs (workspace_id, id, session, user_id, machine, project, skill, routine, start_at, end_at, day, minutes, turns, tool_calls, edits, commands, errors, interrupts, subagents, compactions, models, tokens, sub_tokens, cost, steps, mcps, updated_at)
    VALUES ('w1','r1','s1','u1','c-1','api',NULL,'nightly',?,?,?,4,1,1,0,0,6,0,0,0,'[]',0,0,0,'[]','[]',?)`,
    `${day(1)}T10:00:00Z`,
    `${day(1)}T10:04:00Z`,
    day(1),
    `${day(1)}T10:04:00Z`,
  );
  return db;
}

test('detail sends every node with its tier, models and people, and failed calls on every node', () => {
  const db = seedDetail();
  const d = orbitData(db, 'w1', 7, { today: TODAY, detail: true });
  const by = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
  assert.equal(d.detail, true);
  assert.ok(d.nodes.every((n) => n.tier === 1 || n.tier === 2));
  // Tier 1 is the overview's pick: 8 skills at most; the other skills come as tier 2.
  assert.equal(d.nodes.filter((n) => n.kind === 'skill' && n.tier === 1).length, 8);
  assert.equal(d.nodes.filter((n) => n.kind === 'skill').length, 13);
  assert.equal(by['model:claude-sonnet-4-5'].tier, 2);
  assert.equal(by['model:claude-sonnet-4-5'].parent, 'project:api');
  assert.ok(d.links.some((l) => l.from === 'project:web' && l.to === 'model:claude-sonnet-4-5'));
  // A person is named, linked to the projects they cost in, and carries their sessions.
  const ana = d.nodes.find((n) => n.kind === 'person' && n.name === 'Ana');
  assert.equal(ana.uid, 'u1');
  assert.deepEqual(ana.extra.sessions, { now: 3, before: 1 });
  // Failed calls: a project's from its days (and its tool calls, to judge the rate), a routine's from its runs.
  assert.deepEqual(by['project:web'].errors, { now: 30, before: 0 });
  assert.deepEqual(by['project:web'].extra.calls, { now: 100, before: 0 });
  assert.deepEqual(by['routine:nightly'].errors, { now: 6, before: 0 });
  assert.deepEqual(by['server:linear'].errors, { now: 0, before: 0 });
  assert.equal(by['model:claude-sonnet-4-5'].extra.tokens.now, 3.1e6);
  // Without detail, the answer is the orbit it always was: no tier, no model, no person.
  const o = orbitData(db, 'w1', 7, { today: TODAY });
  assert.ok(o.nodes.every((n) => n.tier === undefined && n.kind !== 'model' && n.kind !== 'person'));
  assert.equal(o.detail, false);
});

test('detail keeps to its caps and to 150 nodes, the smallest of tier 2 going first', () => {
  const caps = { ...DETAIL_CAPS, skill: 10, total: 16 };
  const d = orbitData(stopped(seedDetail()), 'w1', 7, { today: TODAY, detail: true, detailCaps: caps });
  assert.equal(d.nodes.length, 16);
  assert.equal(d.nodes.filter((n) => n.tier === 2).length, 2, 'what tier 1 leaves room for');
  assert.ok(
    d.nodes.some((n) => n.id === 'routine:nightly'),
    'a routine that needs a look is tier 1, never cut',
  );
  assert.ok(d.more.skill > 0);
  // A tier-2 trend of 90 days is sent in 30 steps; the sum stays.
  const s = Array.from({ length: 90 }, (_, i) => i);
  assert.equal(squash(s).length, 30);
  assert.equal(
    squash(s).reduce((a, v) => a + v, 0),
    s.reduce((a, v) => a + v, 0),
  );
  assert.deepEqual(squash([1, 2]), [1, 2]);
});
