// What a team could cut first (server/cuts.mjs): every amount here is worked out by hand. The rule under test: a dollar that two
// lines hold goes once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { piecesOf, turned, LINES } from '../server/cuts.mjs';
import { team, day } from './small-team.mjs';
import { startServer, client, signUp } from './helpers.mjs';

const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.01, `${why ?? ''}: ${a} is not ${b}`);
/** What some lines take together: every part that one of them holds, once. */
const together = (c, ...ids) => {
  const mask = ids.reduce((a, id) => {
    const i = c.lines.findIndex((l) => l.id === id);
    assert.ok(i >= 0, `there is no line ${id}`);
    return a | (1 << i);
  }, 0);
  return c.parts.reduce((a, [m, , , , usd]) => a + (m & mask ? usd : 0), 0);
};
const linesOf = (c) => c.lines.map((l) => [l.id, Math.round(l.usd * 100) / 100]);
const many = (n, x) => Array.from({ length: n }, () => x);

test('a skill inside a routine inside a project: what both hold goes once', () => {
  const t = team();
  t.work(100);
  t.routine('nightly', 40);
  t.ran('nightly', 10);
  t.skill('review', 45); // $25 of it in the ten runs of the routine, $20 of it by hand
  t.runs(10, { routine: 'nightly', skill: 'review', cost: 2.5 });
  t.runs(8, { skill: 'review', cost: 2.5 });
  const c = t.cuts();
  assert.deepEqual(linesOf(c), [
    ['skill.review', 45],
    ['routine.nightly', 40],
  ]);
  for (const l of c.lines) near(together(c, l.id), l.usd, `${l.id} alone is what it costs`);
  near(together(c, 'skill.review', 'routine.nightly'), 60, 'both: 40 of the routine and the 20 by hand, not 85');
  // The page of the skill falls by $25 when only the routine goes, and the page of the routine by $25 when only the skill goes.
  const lost = (kind, name, bit) =>
    c.loses.filter(([k, n, mask]) => k === kind && n === name && mask & bit).reduce((a, x) => a + x[4], 0);
  near(lost('skill', 'review', 2), 25);
  near(lost('routine', 'nightly', 1), 25);
  near(lost('routine', 'nightly', 3), 40);
});

test('a project holds all of it: a line for it, when an address names it, takes the others in', () => {
  const t = team();
  t.work(100);
  t.work(30, { project: 'web' });
  t.routine('nightly', 40);
  t.ran('nightly', 10);
  t.skill('review', 45);
  t.skill('review', 10, { project: 'web' });
  t.runs(10, { routine: 'nightly', skill: 'review', cost: 2.5 });
  t.runs(8, { skill: 'review', cost: 2.5 });
  t.runs(4, { skill: 'review', cost: 2.5, project: 'web' });
  const c = t.cuts({ asked: ['project.api'] });
  assert.deepEqual(linesOf(c), [
    ['project.api', 100],
    ['skill.review', 55],
    ['routine.nightly', 40],
  ]);
  near(together(c, 'project.api', 'routine.nightly'), 100, 'the routine is in the project');
  near(together(c, 'project.api', 'routine.nightly', 'skill.review'), 110, 'and $10 of the skill are elsewhere');
  near(together(c, 'routine.nightly', 'skill.review'), 70);
  assert.ok(
    !t.cuts().lines.some((l) => l.kind === 'project'),
    'a project is no advice where there is something in it to stop',
  );
});

test('a routine, the skill that had its runs, and a step of that skill: three deep, each dollar once', () => {
  const t = team();
  t.work(200);
  t.routine('release', 60);
  t.ran('release', 12);
  t.skill('deploy', 50); // all of it inside the routine: it goes with it, and is no line of its own
  t.skill('run-tests', 30); // $10 as a step of those runs, $20 by hand
  t.runs(12, { routine: 'release', skill: 'deploy', cost: 5, steps: { 'run-tests': 2 } });
  t.runs(10, { skill: 'run-tests', cost: 2 });
  const c = t.cuts();
  assert.deepEqual(linesOf(c), [
    ['routine.release', 60],
    ['skill.run-tests', 30],
  ]);
  near(together(c, 'routine.release', 'skill.run-tests'), 80);
  const both = t.cuts({ asked: ['skill.deploy'] });
  near(together(both, 'skill.deploy', 'skill.run-tests'), 70, 'the step is inside the skill');
  near(together(both, 'skill.deploy', 'skill.run-tests', 'routine.release'), 80, 'and the skill inside the routine');
});

test('the same skill in fast mode in a routine and by hand without it: where it ran is asked of each model', () => {
  const t = team();
  const fast = { model: 'claude-opus-5-5-fast', told: true };
  const plain = { model: 'claude-opus-5-5', told: true };
  t.work(25, fast);
  t.work(60, plain);
  t.routine('nightly', 25, fast); // ten runs at $2.50, each a run of the skill
  t.ran('nightly', 10);
  t.skill('review', 25, fast);
  t.skill('review', 20, plain); // eight runs by hand at $2.50
  t.runs(10, { routine: 'nightly', skill: 'review', cost: 2.5, ...fast });
  t.runs(8, { skill: 'review', cost: 2.5, ...plain });
  const c = t.cuts();
  assert.deepEqual(linesOf(c), [
    ['cheaper.api', 85],
    ['skill.review', 45],
    ['routine.nightly', 25],
  ]);
  near(c.lines[0].next, 36.25, 'on Sonnet a quarter of the $25 in fast mode, and half of the $60');
  near(together(c, 'skill.review', 'routine.nightly'), 45, 'all of the routine is in the skill: both take no more');
});

test('a step costs no more than the run it was in: the rest was in the others that used it', () => {
  const places = new Map([
    [
      'tests',
      [
        { step: true, routine: null, skill: 'small', share: 0.4 },
        { step: true, routine: null, skill: 'large', share: 0.4 },
        { step: true, routine: null, skill: null, share: 0.2 }, // in a run of no routine and no skill
      ],
    ],
  ]);
  const skills = new Map([
    ['small', 2],
    ['large', 40],
    ['tests', 10],
  ]);
  const of = (ok) =>
    piecesOf(new Map(), skills, places)
      .filter(ok)
      .reduce((a, x) => a + x.usd, 0);
  near(
    of((x) => x.step === 'tests' && x.skill === 'small'),
    2,
  );
  near(
    of((x) => x.step === 'tests' && x.skill === 'large'),
    6,
  );
  near(
    of(() => true),
    44,
    'the two skills, and the $2 of the step that were in neither',
  );
});

test('where no run says where a skill ran, it counts as inside: never more than would really go', () => {
  const t = team();
  t.work(100);
  t.routine('nightly', 40);
  t.skill('review', 45);
  t.ran('nightly', 1);
  near(together(t.cuts(), 'routine.nightly', 'skill.review'), 45);
  // Another model, person or project cannot be the same dollar.
  for (const other of [{ model: 'claude-opus-4-5' }, { uid: 'u2' }, { project: 'web' }]) {
    const x = team();
    x.work(100);
    x.work(50, other);
    x.routine('nightly', 40);
    x.skill('review', 45, other);
    x.ran('nightly', 1);
    near(together(x.cuts(), 'routine.nightly', 'skill.review'), 85, JSON.stringify(other));
  }
});

test('the pieces of one person: they add up to what each thing costs, whatever holds what', () => {
  const places = new Map([
    [
      'a',
      [
        { routine: 'r', share: 0.5 },
        { routine: null, share: 0.5 },
      ],
    ],
    ['b', [{ step: true, routine: 'r', skill: 'a', share: 1 }]],
  ]);
  const p = piecesOf(
    new Map([['r', 10]]),
    new Map([
      ['a', 12],
      ['b', 4],
      ['c', 3],
    ]),
    places,
  );
  const of = (ok) => p.filter(ok).reduce((a, x) => a + x.usd, 0);
  near(
    of((x) => x.routine === 'r'),
    10,
    'r',
  );
  near(
    of((x) => x.skill === 'a'),
    12,
    'a',
  );
  near(
    of((x) => x.step === 'b'),
    4,
    'b',
  );
  near(
    of((x) => x.skill === 'c'),
    3,
    'c',
  );
  near(
    of(() => true),
    16,
    'r, and the six dollars of a that ran elsewhere: b and c are inside',
  );
  assert.ok(p.every((x) => x.usd > 0));
  assert.deepEqual(piecesOf(new Map(), new Map()), []);
});

test('a routine that runs many times a day could run once a day', () => {
  const t = team();
  t.work(300);
  t.routine('hourly', 72);
  for (const ago of [1, 2, 3]) t.ran('hourly', 24, { ago });
  t.routine('two-people', 20);
  for (const uid of ['u1', 'u2']) t.ran('two-people', 1, { uid });
  t.routine('mostly-once', 30);
  t.ran('mostly-once', 1, { ago: 1 });
  t.ran('mostly-once', 2, { ago: 2 });
  const of = Object.fromEntries(t.cuts().lines.map((l) => [l.name, l]));
  near(of.hourly.daily, 3, '72 runs for $72 on three days: three runs');
  assert.deepEqual([of.hourly.runs, of.hourly.why], [72, { of: 'often', words: 'every hour' }]);
  assert.equal(of['two-people'].daily, null, 'each of them runs it once a day');
  assert.deepEqual(
    [of['mostly-once'].daily, of['mostly-once'].why],
    [null, { of: 'runs' }],
    'about once a day already',
  );
  // Twice on one day and forty times on the next is no rhythm to speak of. It runs too often all the same.
  const wild = team();
  wild.work(100);
  wild.routine('loose', 42);
  wild.ran('loose', 2, { ago: 2 });
  wild.ran('loose', 40, { ago: 1 });
  const [l] = wild.cuts().lines;
  assert.deepEqual([l.daily, l.why], [2, { of: 'runs' }]);
  // One wild day after three with one run: it does not run once a day, and nobody says so.
  const since = team();
  since.work(100);
  since.routine('weekly', 63);
  for (const [ago, n] of [
    [9, 1],
    [6, 1],
    [3, 1],
    [2, 1],
    [1, 60],
  ])
    since.ran('weekly', n, { ago });
  assert.deepEqual([since.cuts({ days: 30 }).lines[0].why], [{ of: 'runs' }]);
  // Nor are two days that are over one, and today is not over: what ran nine times by nine in the morning does not run nine times a day.
  const young = team();
  young.work(100);
  young.routine('nightly', 57);
  for (const [ago, n] of [
    [2, 24],
    [1, 24],
    [0, 9],
  ])
    young.ran('nightly', n, { ago });
  assert.deepEqual([young.cuts().lines[0].runs, young.cuts().lines[0].why], [57, { of: 'runs' }]);
  young.ran('nightly', 24, { ago: 3 });
  assert.deepEqual(young.cuts().lines[0].why, { of: 'often', words: 'every hour' }, 'three are');
});

test('once a day is once for each person in each project, and a run costs what it costs them', () => {
  const t = team();
  t.work(200);
  t.work(200, { uid: 'u2' });
  t.work(200, { uid: 'u2', project: 'web' });
  t.routine('nightly', 40); // ten times on one day at $4: $4 stay
  t.ran('nightly', 10);
  t.routine('nightly', 30, { uid: 'u2' }); // twice on each of two days at $7.50: $15 stay
  for (const ago of [1, 2]) t.ran('nightly', 2, { uid: 'u2', ago });
  t.routine('nightly', 10, { uid: 'u2', project: 'web' }); // once: it stays
  t.ran('nightly', 1, { uid: 'u2', project: 'web' });
  const c = t.cuts();
  assert.deepEqual(linesOf(c), [['routine.nightly', 80]]);
  near(c.lines[0].daily, 29, '4 and 15 and 10');
  assert.deepEqual(
    c.parts.map(([, project, , person, ...usd]) => [c.projects[project], c.people[person], ...usd]).sort(),
    [
      ['api', 'u1', 40, 4],
      ['api', 'u2', 30, 15],
      ['web', 'u2', 10],
    ],
    'the last number is what stays, where not all of it does',
  );
});

test('what is loaded and never used lies over all the work: it goes only with the work that stays', () => {
  const t = team();
  // $100 of work: $40 written, and 200 million tokens read again at $0.30 a million.
  t.db.run(
    "INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write) VALUES ('w1', 'u1', 'm', ?, 'api', 'claude-sonnet-4-5', 0, ?, 200000000, 0)",
    day(1),
    Math.round((40 / 15) * 1e6),
  );
  t.routine('nightly', 40);
  t.ran('nightly', 1);
  const context = (kind, name, sessions, reads, uses = 0) =>
    t.db.run(
      "INSERT INTO usage_context (workspace_id, user_id, machine, day, project, kind, name, sessions, tokens, reads, uses, items) VALUES ('w1', 'u1', 'm', ?, 'api', ?, ?, ?, 1000, ?, ?, 4)",
      day(1),
      kind,
      name,
      sessions,
      reads,
      uses,
    );
  context('session', 'all', 50, 0, 500);
  context('server', 'figma', 50, Math.round((10 / 0.3) * 1e6)); // $10 of reading
  context('server', 'linear', 50, Math.round((10 / 0.3) * 1e6), 9); // used
  for (const s of ['old-one', 'old-two']) context('skill', s, 50, Math.round((3 / 0.3) * 1e6));
  const c = t.cuts();
  assert.deepEqual(linesOf(c), [
    ['routine.nightly', 40],
    ['server.figma', 10],
    ['idle.skills', 6],
  ]);
  assert.deepEqual(
    c.lines.map((l) => l.why),
    [{ of: 'runs' }, { of: 'idle', n: 50, many: 1 }, { of: 'idle', n: 50, many: 2 }],
  );
  for (const l of c.lines) near(together(c, l.id), l.usd, l.id);
  near(
    together(c, 'routine.nightly', 'server.figma'),
    46,
    'sixty percent of the work stays, and sixty percent of the $10 with it',
  );
});

test('the one fact beside a line, and only what the data holds', () => {
  const t = team();
  t.work(5, { ago: 13 }); // the whole week before is known
  t.work(500);
  t.skill('said', 60);
  t.runs(10, { skill: 'said', cost: 6, failed: 10 });
  t.asked('said', {
    text: 'Did you run the tests before you stopped?',
    answers: [...many(6, false), ...many(3, true)],
  });
  // A run counts as failed when one call of hundreds fails, and what costs more than before says so in its own note: neither decides here.
  t.skill('fails', 50);
  t.runs(10, { skill: 'fails', cost: 5, failed: 10 });
  t.skill('rises', 40);
  t.skill('rises', 10, { ago: 9 });
  t.runs(10, { skill: 'rises', cost: 4 });
  t.skill('plain', 30);
  t.runs(10, { skill: 'plain', cost: 3 });
  t.db.run(
    "INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses) VALUES ('w1', 'u1', 'm', ?, 'api', 'skill', 'plain', 12)",
    day(1),
  );
  const why = Object.fromEntries(t.cuts().lines.map((l) => [l.name, [l.runs, l.why]]));
  assert.deepEqual(why, {
    said: [10, { of: 'said', n: 6, m: 9, had: 'did not run the tests before they stopped' }],
    fails: [10, { of: 'runs' }],
    rises: [10, { of: 'runs' }],
    plain: [12, { of: 'runs' }],
  });
});

test('what was cut already counts at what it costs since, and is told so', () => {
  // Every hour at a dollar a run, and since eight days ago once a day.
  const cutAt = (often, since) => {
    const t = team();
    for (let ago = 60; ago >= 1; ago -= 1) {
      const n = ago > 8 ? often : since;
      t.work(30 + n, { ago });
      if (!n) continue;
      t.routine('nightly', n, { ago });
      t.ran('nightly', n, { ago });
    }
    t.asked('nightly', { f: 'routine', text: 'Was there a new commit?', ago: 20, answers: many(30, false) });
    return t;
  };
  const t = cutAt(24, 1);
  const c = t.cuts({ days: 30, asked: ['routine.nightly'] });
  const l = c.lines.find((x) => x.name === 'nightly');
  near(l.usd, 30, 'a dollar a day, for the thirty days of the period: not the $512 of its three weeks before');
  assert.deepEqual([l.daily, l.runs], [null, 8], 'once a day is what it does');
  assert.deepEqual(
    l.why,
    { of: 'since', day: day(8), often: 'once a day', week: 7 },
    'not what its agents said before',
  );
  near(together(c, 'routine.nightly'), 30, 'and no more goes with it');
  assert.ok(!cutAt(24, 0).cuts({ days: 30, asked: ['routine.nightly'] }).lines.length, 'one that stopped is no line');
  // A cut that is not one: more often since. It counts with all it cost, and could run once a day.
  const up = cutAt(2, 24)
    .cuts({ days: 30 })
    .lines.find((x) => x.name === 'nightly');
  near(up.usd, 21 * 2 + 8 * 24);
  near(up.daily, 29);
  // Over a week that was over before the cut it is as much of a cut.
  const week = t.cuts({ days: 7, today: Date.parse(`${day(10)}T12:00:00Z`), now: Date.parse(`${day(0)}T12:00:00Z`) });
  assert.ok(!week.lines.some((x) => x.usd > 7.01), 'seven days at a dollar');
});

test('what agents answered: what they named, or the question itself, and never from a few runs', () => {
  const t = team();
  t.work(100);
  for (const [name, usd] of [
    ['themes', 30],
    ['asks', 20],
    ['few', 15],
    ['split', 12],
  ])
    t.skill(name, usd);
  t.asked('themes', {
    text: 'What slowed you down?',
    kind: 'text',
    problems: 1,
    answers: [...many(5, 'flaky-env'), ...many(3, 'none'), 'other'],
  });
  t.asked('asks', { text: 'Did the reviewer accept your first version of the change?', answers: many(6, false) });
  t.asked('few', { text: 'Was there anything new?', answers: many(4, false) });
  t.asked('split', { text: 'Was there anything new?', answers: [...many(5, false), ...many(6, true)] });
  const of = Object.fromEntries(
    t.cuts({ label: (x) => (x === 'flaky-env' ? 'Flaky test env' : x) }).lines.map((l) => [l.name, l.why]),
  );
  assert.deepEqual(of.themes, { of: 'said', n: 5, m: 9, theme: 'Flaky test env' });
  assert.deepEqual(of.asks, {
    of: 'said',
    n: 6,
    m: 6,
    ask: 'Did the reviewer accept your first version of the change?',
    yes: false,
  });
  assert.deepEqual([of.few, of.split], [{ of: 'runs' }, { of: 'runs' }]);
  // A routine is asked by its name too, and a run that answered twice said it once.
  const r = team();
  r.work(100);
  r.routine('nightly', 40);
  r.ran('nightly', 24);
  r.asked('nightly', {
    f: 'routine',
    text: 'Was there a new commit to review since your last run?',
    answers: [...many(26, false), ...many(4, true)],
  });
  for (let i = 0; i < 30; i += 1)
    r.db.run(
      "INSERT INTO tasks (workspace_id, task_id, user_id, project, at, minutes, tokens, cost, tool_calls, edits, commands, errors, retries, interrupts, skills, mcps, run) VALUES ('w1', ?, 'u1', 'api', '', 1, 1, 0, 1, 0, 0, 0, 0, 0, '[]', '[]', ?)",
      `q1t${i}`,
      `run${i}`,
    );
  r.db.run(
    "INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, yes, at) VALUES ('w1', 'again', 'q1', 'u1', 'api', 0, ?)",
    `${day(1)}T11:30:00Z`,
  );
  r.db.run(
    "INSERT INTO tasks (workspace_id, task_id, user_id, project, at, minutes, tokens, cost, tool_calls, edits, commands, errors, retries, interrupts, skills, mcps, run) VALUES ('w1', 'again', 'u1', 'api', '', 1, 1, 0, 1, 0, 0, 0, 0, 0, '[]', '[]', 'run0')",
  );
  assert.deepEqual(r.cuts().lines[0].why, { of: 'said', n: 26, m: 30, had: 'had nothing new' });
});

test('a question and its answer, as what a run had or did', () => {
  for (const [q, yes, words] of [
    ['Was there a new commit to review since your last run?', false, 'had nothing new'],
    ['Was there anything new to review since your last run?', false, 'had nothing new'],
    ['Did this run have anything to do?', false, 'had nothing to do'],
    ['Were there any failing tests?', false, 'had no failing tests'],
    ['Was there a conflict while you merged?', true, 'had a conflict'],
    ['Did you run the tests before you stopped?', false, 'did not run the tests before they stopped'],
    ['Did you check your own work?', false, 'did not check their own work'],
    // Where the words do not turn that simply, the question itself is shown.
    ['Did you run the tests?', true, null],
    ['Was there enough context to start?', false, null],
    ['What slowed you down?', false, null],
    ['Did you read every single file of the folder that holds the pages of the shop before you began?', false, null],
  ])
    assert.equal(turned(q, yes), words, q);
});

test('at most five lines, none for small change, and always the ones an address names', () => {
  const t = team();
  t.work(1000);
  for (let i = 1; i <= 8; i += 1) t.skill(`s${i}`, 100 - i * 10);
  t.skill('small', 9); // less than one percent of the whole
  assert.deepEqual(
    linesOf(t.cuts()).map(([id]) => id),
    ['skill.s1', 'skill.s2', 'skill.s3', 'skill.s4', 'skill.s5'],
  );
  assert.equal(LINES, 5);
  assert.deepEqual(
    linesOf(t.cuts({ asked: ['skill.small', 'skill.nobody', 'routine.s1'] })).map(([id]) => id),
    ['skill.s1', 'skill.s2', 'skill.s3', 'skill.s4', 'skill.small'],
  );
  const small = team();
  small.work(20);
  small.skill('tiny', 0.4);
  assert.deepEqual(small.cuts().lines, [], 'less than half a dollar');
});

test('a new workspace has nothing to cut; one without skills and routines can say which project goes first', () => {
  const empty = team().cuts();
  assert.deepEqual([empty.lines, empty.parts, empty.loses], [[], [], []]);
  const one = team();
  one.work(30);
  assert.deepEqual(one.cuts().lines, [], 'the only project is all there is');
  one.work(12, { project: 'web', uid: 'u2' });
  one.db.run(
    "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES ('w1', 'u1', 'm', ?, 'api', 4, 40, 0, 0, 0, 0)",
    day(1),
  );
  const c = one.cuts();
  assert.deepEqual(linesOf(c), [
    ['project.api', 30],
    ['project.web', 12],
  ]);
  assert.deepEqual(c.lines[0].why, { of: 'sessions', n: 4 });
  near(together(c, 'project.api', 'project.web'), 42);
});

test('a project on Sonnet: what its dear models cost, and the same tokens at the price of Sonnet, every kind of them', () => {
  const t = team();
  const tokens = (model, uid, ...millions) =>
    t.db.run(
      "INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write, cache_write_1h) VALUES ('w1', ?, 'm', ?, 'api', ?, ?, ?, ?, ?, ?)",
      uid,
      day(1),
      model,
      ...millions.map((n) => n * 1e6),
    );
  // Read, answered, read from the cache, written to it, and the part of that kept for an hour (twice the price of what is read).
  tokens('claude-opus-5-6', 'u1', 1, 2, 100, 4, 1); // 4 + 40 + 20 + 3 x 5 + 8 = 87, on Sonnet 2 + 20 + 10 + 3 x 2.5 + 4 = 43.5
  tokens('claude-fable-5-2', 'u2', 1, 1, 10, 2, 1); // 8 + 40 + 2 + 10 + 16 = 76, on Sonnet 2 + 10 + 1 + 2.5 + 4 = 19.5
  tokens('claude-opus-5-6-fast', 'u2', 0, 1, 0, 0, 0); // 40, on Sonnet 10
  tokens('claude-sonnet-5-6', 'u1', 0, 3, 0, 0, 0); // these stay what they are
  tokens('claude-haiku-5-5-over-100k', 'u1', 4, 0, 0, 0, 0);
  const [l, ...more] = t.cuts().lines;
  assert.deepEqual(
    [l, more],
    [
      {
        id: 'cheaper.api',
        kind: 'cheaper',
        name: 'api',
        usd: 203,
        next: 73,
        runs: 0,
        daily: null,
        why: { of: 'cheaper', from: ['opus', 'fable'], most: true },
      },
      [],
    ],
  );
  // Where Claude Code reported other dollars than the list says, the same share of them goes.
  const said = team();
  said.work(60, { model: 'claude-opus-5-5' });
  said.db.run(
    "INSERT INTO otel_cost (workspace_id, user_id, day, model, cost, at, tokens) SELECT workspace_id, user_id, day, model, 16, '2026-12-16', output FROM usage_models",
  );
  assert.deepEqual(
    said.cuts().lines.map((x) => [x.usd, x.next]),
    [[16, 8]],
  );
});

test('a project that went back to Sonnet is not told to go there', () => {
  const opus = { model: 'claude-opus-5-5' };
  const ids = (x, o) => x.cuts({ days: 30, ...o }).lines.map((l) => l.id);
  const t = team();
  for (let ago = 29; ago >= 8; ago -= 1) t.work(10, { ...opus, ago });
  assert.deepEqual(ids(t), ['cheaper.api'], 'its last seven days at work were on Opus, though they are a week ago');
  for (let ago = 7; ago >= 1; ago -= 1) t.work(3, { ago });
  t.work(5, { ...opus, ago: 2 });
  assert.deepEqual(ids(t), [], '$220 on Opus, and since a week $21 on Sonnet against $5');
  assert.deepEqual(ids(t, { asked: ['cheaper.api'] }), ['cheaper.api'], 'an old address still opens');
  // On both, as before: it is there to choose, and whether most of it runs on Opus is said.
  const most = () => t.cuts({ days: 30 }).lines.map((l) => [l.id, l.why.most]);
  t.work(15, { ...opus, ago: 1 });
  assert.deepEqual(most(), [['cheaper.api', false]], '$20 of $41');
  t.work(10, { ...opus, ago: 3 });
  assert.deepEqual(most(), [['cheaper.api', true]], '$30 of $51');
});

test('what one can stop and the model compete by what goes with them, and a whole project is there only where nothing else is', () => {
  const opus = { model: 'claude-opus-5-5' };
  const ids = (x, ...asked) => x.cuts({ asked }).lines.map((l) => l.id);
  const t = team();
  t.work(300, opus);
  t.work(200, { ...opus, project: 'web' });
  t.work(100, { ...opus, project: 'app' });
  t.work(250, { project: 'docs' }); // on Sonnet already
  assert.deepEqual(ids(t), ['cheaper.api', 'cheaper.web', 'cheaper.app'], 'nobody cuts a project for its price');
  t.skill('plan', 9, opus);
  assert.deepEqual(ids(t), ['cheaper.api', 'cheaper.web', 'cheaper.app', 'skill.plan']);
  for (const s of ['s1', 's2', 's3', 's4']) t.skill(s, 20, opus);
  const five = ['cheaper.api', 'cheaper.web', 'cheaper.app', 'skill.s1', 'skill.s2'];
  assert.deepEqual(ids(t), five, 'four skills do not push out the dearest project of somebody who began');
  assert.deepEqual(ids(t, 'skill.s4'), [...five.slice(0, 4), 'skill.s4'], 'but what an address names is always there');
  assert.deepEqual(ids(t, 'cheaper.docs', 'cheaper.gone'), five);
  t.skill('s1', 200, { ...opus, ago: 2 });
  assert.deepEqual(ids(t).slice(0, 2), ['skill.s1', 'cheaper.api'], '$220 against the half of $300');
  // On Sonnet there is no cheaper line: a whole project is all one can say, and of one project nothing.
  const sonnet = team();
  sonnet.work(90);
  sonnet.work(4, { model: 'claude-haiku-4-5' });
  assert.deepEqual(ids(sonnet), []);
  sonnet.work(30, { project: 'web' });
  assert.deepEqual(ids(sonnet), ['project.api', 'project.web']);
  // One project on Opus has its line. Of $0.90 not half a dollar would go.
  const one = team();
  one.work(0.9, opus);
  assert.deepEqual(ids(one), []);
  one.work(30, { ...opus, ago: 2 });
  assert.deepEqual(ids(one), ['cheaper.api']);
});

test('the list is the same one when an address names lines that are in it', () => {
  const some = team(); // $90 of the skill are in the routine: it is dearer than the routine, so it is a line of its own
  some.work(300);
  some.routine('nightly', 90);
  some.ran('nightly', 9);
  some.skill('review', 100);
  some.skill('deploy', 40);
  some.skill('inside', 5);
  some.runs(9, { routine: 'nightly', skill: 'review', cost: 10 });
  some.runs(1, { skill: 'review', cost: 10 });
  some.runs(4, { skill: 'deploy', cost: 10, steps: { inside: 1 } });
  const none = team();
  none.work(30);
  none.work(12, { project: 'web' });
  none.work(9, { project: 'app' });
  const dear = team();
  dear.work(80, { model: 'claude-opus-5-5' });
  dear.work(30, { model: 'claude-opus-5-5', project: 'web' });
  dear.skill('deploy', 4, { model: 'claude-opus-5-5' });
  for (const [t, ids] of [
    [some, ['skill.review', 'routine.nightly', 'skill.deploy']],
    [none, ['project.api', 'project.web', 'project.app']],
    [dear, ['cheaper.api', 'cheaper.web', 'skill.deploy']],
  ]) {
    const plain = t.cuts();
    assert.deepEqual(
      plain.lines.map((l) => l.id),
      ids,
    );
    for (let m = 1; m < 1 << ids.length; m += 1)
      assert.deepEqual(t.cuts({ asked: ids.filter((_, i) => m & (1 << i)) }), plain);
  }
});

test('nothing of another workspace, and nothing outside the period', () => {
  const t = team();
  t.work(100);
  t.skill('mine', 20);
  t.skill('mine', 500, { ago: 8 });
  t.skill('mine', 700, { ago: -2 });
  t.work(9000, { ws: 'w2', uid: 'x1' });
  t.skill('mine', 900, { ws: 'w2', uid: 'x1' });
  t.skill('theirs', 900, { ws: 'w2', uid: 'x1' });
  t.runs(9, { ws: 'w2', uid: 'x1', skill: 'mine', failed: 9 });
  const c = t.cuts({ asked: ['skill.theirs'] });
  assert.deepEqual(linesOf(c), [['skill.mine', 20]]);
  assert.ok(!JSON.stringify(c).includes('x1'));
});

test('over the network: for who is signed in, with the lines an address names', async () => {
  const { origin, app, close } = await startServer({ openSignup: true });
  try {
    const c = client(origin);
    assert.equal((await c.get('/api/app/cuts?days=30')).status, 401);
    await signUp(c, origin, 'user_ana');
    const { id, workspace_id: ws } = app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_ana'");
    const today = new Date().toISOString().slice(0, 10);
    app.db.run(
      "INSERT INTO usage_models (workspace_id, user_id, machine, day, project, model, input, output, cache_read, cache_write) VALUES (?, ?, 'm', ?, 'api', 'claude-sonnet-4-5', 0, 20000000, 0, 0)",
      ws,
      id,
      today,
    );
    for (const [name, usd] of [
      ['big', 90],
      ['small', 1.5],
    ])
      app.db.run(
        "INSERT INTO usage_skills (workspace_id, user_id, machine, day, project, skill, model, input, output, cache_read, cache_write) VALUES (?, ?, 'm', ?, 'api', ?, 'claude-sonnet-4-5', 0, ?, 0, 0)",
        ws,
        id,
        today,
        name,
        (usd / 15) * 1e6,
      );
    const lines = async (q) => (await c.get(`/api/app/cuts?days=30${q}`)).data.lines.map((l) => [l.id, l.usd]);
    assert.deepEqual(await lines(''), [['skill.big', 90]]);
    assert.deepEqual(await lines('&cut=skill.small&cut=skill.nobody'), [
      ['skill.big', 90],
      ['skill.small', 1.5],
    ]);
  } finally {
    await close();
  }
});
