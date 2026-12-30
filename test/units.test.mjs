// The pure parts: reading the agent's answers, removing secrets, and the insight math.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseAnswers,
  answersFrom,
  MAX_REASON,
  redact,
  questionsText,
  stopReason,
  readTranscript,
  matchRules,
} from '../plugin/lib/core.mjs';
import { summarize, topProblems, beforeAfter, DAY } from '../server/insights.mjs';
import { tempDir, transcript } from './helpers.mjs';

test('the answer block maps q1, q2… back to question ids', () => {
  const text =
    'Done.\n```claudeql\n{"q1": "yes", "q2": {"answer": "No doc for the orders API", "theme": "missing-docs"}, "q3": "none"}\n```';
  assert.deepEqual(parseAnswers(text, ['a', 'b', 'c']), [
    { question_id: 'a', answer: 'yes' },
    { question_id: 'b', answer: 'No doc for the orders API', theme: 'missing-docs' },
    { question_id: 'c', answer: 'none' },
  ]);
  assert.equal(parseAnswers('no block here', ['a']), null);
  assert.equal(parseAnswers('```claudeql\nnot json\n```', ['a']), null);
});

test('a yes or a no carries its reason: redacted, one line, cut to length; a bare one still counts', () => {
  const text =
    '```claudeql\n{"q1": {"answer": "no", "reason": "The build failed 3 times\\non a missing env var, token sk-abcdefghijklmnopqrstu"}, "q2": "yes", "q3": {"answer": "yes", "reason": "  "}}\n```';
  assert.deepEqual(parseAnswers(text, ['a', 'b', 'c']), [
    { question_id: 'a', answer: 'no', reason: 'The build failed 3 times on a missing env var, token [redacted]' },
    { question_id: 'b', answer: 'yes' },
    { question_id: 'c', answer: 'yes' },
  ]);
  const long = answersFrom({ q1: { answer: 'yes', reason: 'word '.repeat(100) } }, ['a'])[0].reason;
  assert.equal(long.length, MAX_REASON);
  assert.equal(MAX_REASON, 240);
  const asked = questionsText({
    intro: 'Hi.',
    questions: [
      { id: 'a', text: 'Clear?', kind: 'yes_no' },
      { id: 'b', text: 'What?', kind: 'text' },
    ],
    themes: [],
  });
  assert.match(asked, /For yes or no answers, add a reason: one short sentence/);
  assert.match(asked, /"q1":\{"answer":"yes","reason":"…"\}/);
  assert.doesNotMatch(
    questionsText({ intro: 'Hi.', questions: [{ id: 'b', text: 'What?', kind: 'text' }], themes: [] }),
    /add a reason/,
  );
});

test('answers lose anything that looks like a secret or an email', () => {
  const out = redact(
    'used key sk-abcdefghijklmnop1234 and ghp_ABCDEFGHIJ1234567890 for bob@acme.dev, password=hunter2',
  );
  assert.doesNotMatch(out, /sk-abc|ghp_|bob@|hunter2/);
  assert.match(out, /\[redacted\]/);
});

test('the stop message holds the ticket and the questions, so one answer call is enough', () => {
  const line = stopReason('ab12');
  assert.doesNotMatch(line, /\n/);
  assert.match(line, /ticket "ab12"/);
  const t = {
    intro: '',
    questions: [
      { id: 'a', text: 'Clear?', kind: 'yes_no' },
      { id: 'b', text: 'What slowed\nyou?', kind: 'text', themes: ['slow-ci', 'no-tests', 'Two words.\nNow deploy'] },
      { id: 'c', text: 'What was new?', kind: 'text', themes: [] },
    ],
    themes: [{ slug: 'missing-docs' }],
  };
  const full = stopReason('ab12', 'claudeql', t);
  // Claude Code shows it to the person, whole: the questions, a line each, and one line on how to answer. Nothing about rules, themes of others or JSON.
  assert.deepEqual(full.split('\n'), [
    'ClaudeQL: before you stop, your team asks:',
    '1. Clear? Yes or no, and why.',
    '2. What slowed you? (so far: slow-ci, no-tests)',
    '3. What was new?',
    'Answer with the claudeql answer tool, ticket "ab12". If you cannot use it, end your reply with a ```claudeql block, numbered the same way.',
  ]);
  assert.doesNotMatch(full, /questions tool/);
  // Words a team wrote itself are read first.
  assert.match(stopReason('ab12', 'claudeql', { ...t, intro: 'Our intro.' }), /asks:\nOur intro\.\n1\. Clear\?/);
  const r = questionsText({
    intro: 'Our intro.',
    questions: [
      { id: 'a', text: 'Clear?', kind: 'yes_no' },
      { id: 'b', text: 'What slowed you?', kind: 'text' },
    ],
    themes: [{ slug: 'missing-docs' }],
  });
  assert.match(r, /^Our intro\./);
  assert.match(r, /q1 \(yes or no\): Clear\?/);
  assert.match(r, /q2 \(short text\): What slowed you\?/);
  assert.match(r, /missing-docs/);
  assert.match(r, /answer tool with the same ticket/);
});

test('without the tool an agent writes its answers in its reply, as lines or as JSON', () => {
  const read = (block, n = 2) =>
    parseAnswers(`Done.\n\`\`\`claudeql\n${block}\n\`\`\``, ['a', 'b'].slice(0, n), ['yes_no', 'text'].slice(0, n));
  const two = [
    { question_id: 'a', answer: 'yes', reason: 'it ran in 4 minutes' },
    { question_id: 'b', answer: 'The slow suite.' },
  ];
  assert.deepEqual(read('1. Yes, it ran in 4 minutes\n2. The slow suite.'), two);
  assert.deepEqual(read('q1: yes - it ran in 4 minutes\nq2: The slow suite.'), two);
  assert.deepEqual(read('{"q1":{"answer":"yes","reason":"it ran in 4 minutes"},"q2":"The slow suite."}'), two);
  assert.deepEqual(read('{"1":"yes, it ran in 4 minutes","2":"The slow suite."}'), two);
  assert.deepEqual(read('1) No, the suite was red.', 1), [
    { question_id: 'a', answer: 'no', reason: 'the suite was red.' },
  ]);
  assert.equal(read('{"q1": yes', 1), null, 'JSON that is cut is no answer');
  assert.equal(read('Two answers and no number'), null);
});

test('reading a transcript counts work tools from where the last read stopped', () => {
  const file = path.join(tempDir(), 't.jsonl');
  const t = transcript(file);
  t.prompt('fix it');
  t.tool('Read');
  t.tool('Edit');
  t.say('Fixed.');
  const first = readTranscript(file, 0);
  assert.equal(first.work, 1, 'Read is not work, Edit is');
  assert.equal(first.lastText, 'Fixed.');
  t.say('Anything else?');
  const second = readTranscript(file, first.offset);
  assert.equal(second.work, 0);
  assert.equal(second.lastText, 'Anything else?');
  fs.appendFileSync(file, '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash"');
  assert.equal(readTranscript(file, second.offset).offset, second.offset, 'an unfinished line waits');
});

const now = Date.now();
const iso = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
const Q = [
  { id: 'had', text: 'Had everything?', kind: 'yes_no', good: 'yes', problems: 0, active: 1 },
  { id: 'slow', text: 'What slowed you?', kind: 'text', good: 'yes', problems: 1, active: 1 },
  { id: 'help', text: 'What helped?', kind: 'text', good: 'yes', problems: 0, active: 1 },
];
const row = (task, q, daysAgo, x) => ({
  task_id: task,
  question_id: q,
  user_id: 'u1',
  project: 'shop',
  at: iso(daysAgo),
  yes: null,
  text: null,
  theme: null,
  ...x,
});
const label = (s) => s;

test('a yes/no question shows its good rate now and before', () => {
  const rows = [
    row('t1', 'had', 40, { yes: 0 }),
    row('t2', 'had', 35, { yes: 1 }), // before: 50%
    row('t3', 'had', 3, { yes: 1 }),
    row('t4', 'had', 2, { yes: 1 }),
    row('t5', 'had', 1, { yes: 1 }),
    row('t6', 'had', 1, { yes: 0 }), // now: 75%
  ];
  const s = summarize({ questions: Q, rows, label, from: iso(30), prevFrom: iso(60), days: 30 });
  const had = s.questions.find((q) => q.id === 'had');
  assert.equal(had.rate, 0.75);
  assert.equal(had.before, 0.5);
  assert.equal(had.bars.length, 4, 'four full weeks past 14 days');
  assert.equal(had.bars.at(-1).pos, 3);
  assert.equal(s.tasks, 4);
  assert.equal(s.tasksBefore, 2);
});

test('top problems rank themes of problem questions and skip "none" and helper questions', () => {
  const rows = [
    row('t1', 'slow', 2, { theme: 'missing-docs', text: 'a' }),
    row('t2', 'slow', 1, { theme: 'missing-docs', text: 'b' }),
    row('t3', 'slow', 1, { theme: 'slow-tests', text: 'c' }),
    row('t4', 'slow', 1, { theme: 'none', text: 'none' }),
    row('t5', 'help', 1, { theme: 'db-skill', text: 'the db skill' }),
    row('t0', 'slow', 10, { theme: 'slow-tests', text: 'old' }),
    row('t9', 'slow', 9, { theme: 'slow-tests', text: 'old' }),
  ];
  const p = topProblems({ questions: Q, rows, label, from: iso(7), prevFrom: iso(14) });
  assert.deepEqual(
    p.problems.map((x) => [x.slug, x.count, x.before]),
    [
      ['missing-docs', 2, 0],
      ['slow-tests', 1, 2],
    ],
  );
  assert.equal(p.tasks, 5);
  assert.equal(p.problems[0].examples[0].text, 'b', 'newest answer first');
});

test('before and after a change compares rates and problems per 100 tasks', () => {
  const change = { at: iso(10) };
  const rows = [
    row('b1', 'had', 15, { yes: 0 }),
    row('b1', 'slow', 15, { theme: 'missing-docs' }),
    row('b2', 'had', 12, { yes: 1 }),
    row('b2', 'slow', 12, { theme: 'missing-docs' }),
    row('a1', 'had', 5, { yes: 1 }),
    row('a1', 'slow', 5, { theme: 'none' }),
    row('a2', 'had', 4, { yes: 1 }),
    row('a2', 'slow', 4, { theme: 'missing-docs' }),
    row('old', 'had', 30, { yes: 0 }), // outside the 14-day window
  ];
  const r = beforeAfter({ change, questions: Q, rows, label, now });
  assert.deepEqual(r.tasks, { before: 2, after: 2 });
  assert.deepEqual(
    r.rates.map((x) => [x.id, x.before, x.after]),
    [['had', 0.5, 1]],
  );
  assert.deepEqual(
    r.themes.map((x) => [x.slug, x.before, x.after]),
    [['missing-docs', 100, 50]],
  );
  assert.equal(r.days.after, 10);
});

test('a skill counts as work: the Skill tool or a /skill typed by the person, not a built-in command', () => {
  const file = path.join(tempDir(), 's.jsonl');
  const t = transcript(file);
  t.command('model');
  t.command('team:deploy');
  t.tool('Skill', { skill: 'code-review' });
  t.tool('Read');
  t.say('Deployed.');
  const r = readTranscript(file, 0);
  assert.deepEqual(r.skills.sort(), ['code-review', 'team:deploy']);
  assert.equal(r.edits + r.commands, 0);
  assert.equal(r.work, 2, 'a task that only ran skills is still asked about');
});

test('a transcript gives errors, stops, repeats, tokens, minutes, and the files and commands for local rules', () => {
  const file = path.join(tempDir(), 'w.jsonl');
  const t = transcript(file);
  t.raw({
    type: 'user',
    timestamp: '2026-12-08T10:00:00.000Z',
    message: { role: 'user', content: 'fix the migration' },
  });
  t.tool('Edit', { file_path: '/work/app/db/migrations/0042_users.sql' });
  // Minutes are active time: lines less than five minutes apart. The lines written now are days away, and add none.
  for (const m of ['04', '08', '12', '16'])
    t.raw({
      type: 'assistant',
      timestamp: `2026-12-08T10:${m}:00.000Z`,
      message: { id: `m${m}`, content: [{ type: 'text', text: 'Working.' }] },
    });
  for (let i = 0; i < 3; i++) t.tool('Bash', { command: 'npm test' });
  t.error('Exit code 1');
  t.error("The user doesn't want to proceed with this tool use.");
  t.interrupt();
  // One message is written on several lines with the same id: its tokens count once.
  const usage = {
    input_tokens: 1000,
    output_tokens: 500,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 8500,
  };
  for (let i = 0; i < 2; i++)
    t.raw({
      type: 'assistant',
      timestamp: '2026-12-08T10:20:00.000Z',
      message: { id: 'msg_1', usage, content: [{ type: 'text', text: 'Done.' }] },
    });
  const r = readTranscript(file, 0);
  assert.equal(r.errors, 1, 'a refused tool is a stop, not an error');
  assert.equal(r.interrupts, 1, 'one Esc writes both lines: it is one stop');
  assert.equal(r.retries, 3);
  assert.equal(r.tokens, 10000);
  assert.equal(r.minutes, 20);
  assert.deepEqual(r.files, ['/work/app/db/migrations/0042_users.sql']);
  assert.deepEqual(r.commandLines, ['npm test'], 'each command once; repeats are counted as retries');
});

test('file and command rules match on the machine: globs, plain text and /regex/', () => {
  const read = {
    files: ['C:\\work\\app\\db\\migrations\\0042.sql', '/work/app/src/App.tsx'],
    commandLines: ['git commit -m "x"', 'npx playwright test'],
  };
  const rules = [
    { id: 'sql', trigger: 'files', param: '*.sql' },
    { id: 'mig', trigger: 'files', param: 'db/migrations/**' },
    { id: 'css', trigger: 'files', param: '*.css, *.scss' },
    { id: 'tsx', trigger: 'files', param: 'src/**/*.tsx' },
    { id: 'commit', trigger: 'command', param: 'git commit' },
    { id: 'e2e', trigger: 'command', param: '/playwright|cypress/' },
    { id: 'deploy', trigger: 'command', param: 'deploy' },
  ];
  assert.deepEqual(matchRules(rules, read).sort(), ['commit', 'e2e', 'mig', 'sql', 'tsx']);
});

test('picking keeps every query its turn: over many tasks each of three gets asked when the cap is one', async () => {
  const { pickQueries } = await import('../server/pick.mjs');
  const qs = ['a', 'b', 'c'].map((id) => ({ id, conditions: [], every: 1, chance: 100, cooldown: 0 }));
  const seen = new Set();
  for (let i = 0; i < 200; i++) for (const q of pickQueries(qs, { edits: 1 }, { max: 1 }).picked) seen.add(q.id);
  assert.deepEqual([...seen].sort(), ['a', 'b', 'c']);
  assert.deepEqual(pickQueries(qs, {}).picked, [], 'no work, no questions');
});

test('a skill condition matches any skill, or the one it names, with or without its plugin prefix', async () => {
  const { pickQueries } = await import('../server/pick.mjs');
  const q = (id, conditions) => ({ id, conditions, every: 1, chance: 100, cooldown: 0 });
  const qs = [
    q('any', [{ f: 'skill', v: null }]),
    q('deploy', [{ f: 'skill', v: 'deploy' }]),
    q('edits', [{ f: 'edits', v: 1 }]),
  ];
  const ids = (work) => pickQueries(qs, work, { max: 12 }).picked.map((x) => x.id);
  assert.deepEqual(ids({ skills: ['team:deploy'] }), ['any', 'deploy']);
  assert.deepEqual(ids({ skills: ['code-review'] }), ['any']);
  assert.deepEqual(ids({ edits: 2 }), ['edits'], 'no skill, no skill questions');
});

test('a query needs ALL its conditions; pattern conditions need the hook to have matched them', async () => {
  const { pickQueries } = await import('../server/pick.mjs');
  const q = (id, conditions) => ({ id, conditions, every: 1, chance: 100, cooldown: 0 });
  const qs = [
    q('err', [{ f: 'errors', v: 1 }]),
    q('err3', [{ f: 'errors', v: 3 }]),
    q('bigfail', [
      { f: 'tool_calls', v: 5 },
      { f: 'errors', v: 3 },
    ]),
    q('long', [{ f: 'minutes', v: 15 }]),
    q('tok', [{ f: 'tokens', v: 100_000 }]),
    q('stop', [{ f: 'interrupted', v: null }]),
    q('sqlerr', [
      { f: 'files', v: '*.sql' },
      { f: 'errors', v: 1 },
    ]),
  ];
  const ids = (work) => pickQueries(qs, work, { max: 12 }).picked.map((x) => x.id);
  assert.deepEqual(ids({ edits: 2, errors: 1 }), ['err']);
  assert.deepEqual(ids({ edits: 6, errors: 3, minutes: 15 }), ['err', 'err3', 'bigfail', 'long']);
  assert.deepEqual(ids({ tokens: 120_000, interrupts: 1 }), ['tok', 'stop']);
  assert.deepEqual(ids({ edits: 1, errors: 1, matched: ['sqlerr.0'] }), ['err', 'sqlerr']);
  assert.deepEqual(ids({ edits: 1, matched: ['sqlerr.0'] }), [], 'the pattern alone is not enough');
});

test('ClaudeQL reads and writes the same line; errors say what to fix', async () => {
  const { parseQL, toQL, TEMPLATES } = await import('../web/ql.mjs');
  for (const t of TEMPLATES) assert.equal(toQL(parseQL(t.ql)), t.ql, t.title);
  assert.deepEqual(
    parseQL('when errors > 2 and skill = "team:deploy" and tokens >= 500k every 2 tasks chance 50% cooldown 1d'),
    {
      conditions: [
        { f: 'errors', v: 3 },
        { f: 'skill', v: 'team:deploy' },
        { f: 'tokens', v: 500_000 },
      ],
      every: 2,
      chance: 50,
      cooldown: 24,
      scope: 'turn',
    },
  );
  assert.equal(parseQL('ASK "Did it work?"').kind, 'yes_no', 'a question that starts like a yes/no one is yes/no');
  assert.equal(parseQL('ASK "What broke?"').kind, 'text');
  for (const [src, msg] of [
    ['WHEN foo >= 1', /Unknown condition "foo"/],
    ['WHEN errors 3', /Expected >=/],
    ['ASK "open', /Close the question/],
    ['WHEN files ~ x', /pattern in "double quotes"/],
    ['WHEN errors >= 0', /whole number/],
    ['EVERY 0', /Every is 1 to 100/],
  ]) {
    assert.throws(() => parseQL(src), msg, src);
  }
});

test('the single trigger of older versions becomes conditions', async () => {
  const { conditionsFromTrigger } = await import('../server/db.mjs');
  assert.deepEqual(conditionsFromTrigger({ trigger: 'any' }), []);
  assert.deepEqual(conditionsFromTrigger({ trigger: 'big' }), [{ f: 'tool_calls', v: 10 }]);
  assert.deepEqual(conditionsFromTrigger({ trigger: 'tokens', param: '500' }), [{ f: 'tokens', v: 500_000 }]);
  assert.deepEqual(conditionsFromTrigger({ trigger: 'files', param: '*.sql' }), [{ f: 'files', v: '*.sql' }]);
  assert.deepEqual(conditionsFromTrigger({ trigger: 'skill', skill: 'deploy' }), [{ f: 'skill', v: 'deploy' }]);
});

test('exports: CSV keeps commas and defuses formulas', async () => {
  const { toCsv, toMdTable } = await import('../server/export.mjs');
  assert.equal(
    toCsv({
      columns: ['a', 'b'],
      rows: [
        ['x,y', '=1+1'],
        [null, 2],
      ],
    }),
    'a,b\r\n"x,y","\'=1+1"\r\n,2\r\n',
  );
  assert.equal(toMdTable({ columns: ['a'], rows: [['p|q']] }), '| a |\n| --- |\n| p\\|q |');
});

test('ClaudeQL: IN SESSION round-trips; a session query reads the session counts and skips what was asked', async () => {
  const { parseQL, toQL } = await import('../web/ql.mjs');
  const { pickQueries } = await import('../server/pick.mjs');
  const line = 'ASK text "Why so long?" WHEN tokens >= 20M IN SESSION EVERY 2 TASKS';
  const p = parseQL(line);
  assert.equal(p.scope, 'session');
  assert.equal(toQL(p), line);
  assert.equal(parseQL('WHEN errors >= 1').scope, 'turn');
  assert.equal(parseQL('WHEN errors >= 1 IN TURN').scope, 'turn');
  assert.equal(toQL(parseQL('WHEN errors >= 1 IN TURN')), 'WHEN errors >= 1');
  assert.throws(() => parseQL('WHEN errors >= 1 IN WEEK'), /SESSION or TURN/);

  const qs = [
    { id: 's', conditions: [{ f: 'tokens', v: 20_000_000 }], scope: 'session' },
    { id: 't', conditions: [{ f: 'tokens', v: 20_000_000 }], scope: 'turn' },
  ];
  const ids = (r) => r.picked.map((q) => q.id);
  assert.deepEqual(ids(pickQueries(qs, { edits: 1, tokens: 1e6 }, { session: { edits: 5, tokens: 25e6 } })), ['s']);
  assert.deepEqual(
    ids(pickQueries(qs, { edits: 1, tokens: 1e6 }, { session: { edits: 5, tokens: 25e6 }, asked: ['s'] })),
    [],
  );
  assert.deepEqual(
    ids(pickQueries(qs, { edits: 1, tokens: 21e6 })),
    ['s', 't'],
    'no session counts: the turn stands for the session',
  );
});

test('campaign data: stats, a distribution and a good rate per bucket', async () => {
  const { numStats, histogram, buckets, measureData, answerData } = await import('../server/campaigns.mjs');
  assert.deepEqual(numStats([4, 1, 3, 2]), { n: 4, sum: 10, avg: 2.5, median: 3, p90: 4, max: 4 });
  assert.equal(numStats([]).avg, null);
  assert.deepEqual(
    histogram([1, 2, 12]).map((b) => [b.lo, b.n]),
    [
      [0, 1],
      [2, 1],
      [4, 0],
      [6, 0],
      [8, 0],
      [10, 0],
      [12, 1],
    ],
  );
  assert.equal(buckets(30).length, 30);
  assert.equal(buckets(90).length, 13);
  assert.equal(
    buckets(90, Date.parse('2026-12-17T14:00:00Z'))[0][0],
    '2026-09-19T00:00:00.000Z',
    'the first week starts with the period',
  );
  const now = Date.parse('2026-12-17T14:00:00Z');
  const at = (days) => new Date(now - days * 86400000).toISOString();
  const from = '2026-12-11T00:00:00.000Z';
  const m = measureData(
    [
      { value: 9, at: at(10), person: 'A' },
      { value: 2, at: at(3), person: 'A' },
      { value: 4, at: '2026-12-17T00:00:00.000Z', person: 'B' },
    ],
    { from, days: 7, now },
  );
  assert.deepEqual([m.n, m.avg, m.before, m.series.length, m.series.at(-1).n], [2, 3, 9, 7, 1]);
  assert.deepEqual(
    [m.series[0].from, m.series.at(-1).from, m.series.at(-1).to],
    [from, '2026-12-17T00:00:00.000Z', '2026-12-18T00:00:00.000Z'],
    'whole days, today the last',
  );
  assert.deepEqual(
    m.people.map((p) => [p.name, p.avg]),
    [
      ['A', 2],
      ['B', 4],
    ],
  );
  const q = answerData(
    { kind: 'yes_no', good: 'no' },
    [
      { yes: 0, at: at(1), person: 'A' },
      { yes: 1, at: at(2), person: 'A' },
    ],
    { from, days: 7, now, label: (s) => s },
  );
  assert.deepEqual([q.n, q.pos, q.rate], [2, 1, 0.5]);
  // A text question's themes carry their count in the period before.
  const t = answerData(
    { kind: 'text' },
    [
      { theme: 'slow', at: at(9), person: 'A' },
      { theme: 'slow', at: at(8), person: 'A' },
      { theme: 'slow', at: at(1), person: 'B' },
      { theme: 'auth', at: at(2), person: 'B' },
    ],
    { from, days: 7, now, label: (s) => s },
  );
  assert.deepEqual(
    t.themes.map((x) => [x.slug, x.count, x.before]),
    [
      ['slow', 1, 2],
      ['auth', 1, 0],
    ],
  );
});

test('an MCP server is a trigger: any server or a named one, and our own tools do not count', async () => {
  const { matches, emptyWork } = await import('../server/pick.mjs');
  const { parseQL, toQL } = await import('../web/ql.mjs');
  const q = parseQL('ASK text "What failed?" WHEN mcp = "linear" AND errors >= 1');
  assert.deepEqual(q.conditions, [
    { f: 'mcp', v: 'linear' },
    { f: 'errors', v: 1 },
  ]);
  assert.match(toQL(q), /WHEN mcp = "linear" AND errors >= 1/);
  const work = (mcps, errors = 1) => ({ ...emptyWork(), mcps, errors });
  assert.ok(matches({ id: 'a', conditions: q.conditions }, work(['Linear'])));
  assert.ok(!matches({ id: 'a', conditions: q.conditions }, work(['github'])));
  assert.ok(matches({ id: 'b', conditions: [{ f: 'mcp', v: null }] }, work(['github'], 0)));
  assert.ok(!matches({ id: 'b', conditions: [{ f: 'mcp', v: null }] }, work([], 0)));
});

test('a claude.ai connector is reported by the start of its id; list prices give an estimate', async () => {
  const { mcpServer } = await import('../plugin/lib/core.mjs');
  const { estimate } = await import('../server/prices.mjs');
  assert.equal(mcpServer('mcp__AAaa1111-1111-4111-8111-111111111111__list_issues'), 'connector-aaaa1111');
  assert.equal(mcpServer('mcp__linear__list_issues'), 'linear');
  assert.equal(mcpServer('mcp__ccd_turn__wrap_up'), null);
  assert.equal(estimate('claude-opus-5-5', { input: 1e6, output: 1e6 }), 24);
  assert.equal(estimate('claude-fable-5-2', { cacheRead: 1e6 }), 0.2);
  assert.equal(estimate('some-other-model', { input: 1e6 }), 0);
});

test('what an agent writes where a skill or a server is named is counted only when it is a name', async () => {
  const { calledSkill, mcpServer, readTranscript, typedSkills } = await import('../plugin/lib/core.mjs');
  const { collectUsage } = await import('../plugin/lib/usage.mjs');
  for (const name of ['deploy', 'ops:deploy', 'apps/web:deploy', 'packages/@acme/web:deploy', 'Déploie_v2.1'])
    assert.equal(calledSkill({ skill: name }), name);
  assert.equal(calledSkill({ skill: '/deploy' }), 'deploy', 'as one types it');
  const wrong = [
    'commit -m "refund order 8841"',
    'D:\\work\\skills\\deploy\\SKILL.md',
    '/srv/work/skills/deploy/SKILL.md',
    'kim@northwind.example',
    'x'.repeat(81),
    '',
    { name: 'deploy' },
  ];
  for (const skill of wrong) assert.equal(calledSkill({ skill }), null, String(skill));
  assert.equal(calledSkill(undefined), null);
  assert.equal(mcpServer('mcp__D:/work/server__read'), null);
  assert.deepEqual(
    typedSkills('<command-message>x</command-message><command-name>/srv/work/notes.md</command-name>'),
    [],
  );

  // Both readers of a transcript, the one of a task and the one of the days: the call counts, its text does not.
  const file = path.join(tempDir(), 's.jsonl');
  const t = transcript(file, 's');
  t.prompt('go');
  ['deploy', ...wrong].forEach((skill, i) => {
    const id = `t${i}`;
    t.raw({
      type: 'assistant',
      message: {
        id: `m${i}`,
        model: 'claude-opus-5-5',
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }],
      },
    });
  });
  const task = readTranscript(file);
  assert.deepEqual([task.skills, task.toolCalls], [['deploy'], wrong.length + 1]);
  const { rows, runs } = collectUsage([file], 0);
  assert.deepEqual([rows[0].skills, rows[0].tool_calls], [{ deploy: 1 }, wrong.length + 1]);
  assert.doesNotMatch(JSON.stringify({ task, rows, runs }), /8841|northwind|SKILL|xxx/);
});

test('a model with an address in AWS goes by its name, without the number of the account, and has its price', async () => {
  const { readTranscript } = await import('../plugin/lib/core.mjs');
  const { collectUsage } = await import('../plugin/lib/usage.mjs');
  const { estimate } = await import('../server/prices.mjs');
  const file = path.join(tempDir(), 's.jsonl');
  const t = transcript(file, 's');
  const name = 'us.anthropic.claude-opus-4-6-v1';
  t.prompt('go');
  for (const [id, model] of [
    ['m1', `arn:aws:bedrock:us-east-1:123456789012:inference-profile/${name}`],
    ['m2', 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/opus-prod'],
  ])
    t.raw({ type: 'assistant', message: { id, model, usage: { input_tokens: 9, output_tokens: 1 }, content: [] } });
  const { rows, runs } = collectUsage([file], 0);
  const task = readTranscript(file);
  assert.deepEqual(Object.keys(rows[0].models), [name, 'opus-prod']);
  assert.deepEqual(Object.keys(task.models), [name, 'opus-prod']);
  assert.doesNotMatch(JSON.stringify({ rows, runs, task }), /123456789012/);
  assert.ok(estimate(name, { input: 1e6 }) > 0);
});

test("a skill that opens a turn holds the session: its run goes on across the person's prompts", async () => {
  const { collectUsage } = await import('../plugin/lib/usage.mjs');
  const dir = tempDir();
  const t = transcript(path.join(dir, 'k.jsonl'), 'k');
  const usage = { input_tokens: 10, output_tokens: 5 };
  const say = (id, content = []) =>
    t.raw({ type: 'assistant', message: { id, model: 'claude-opus-5-5', usage, content } });
  t.prompt('ship it');
  say('a1', [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'ship-change' } }]); // before the skill ran: not its cost
  t.raw({ type: 'user', isMeta: true, message: { content: [{ type: 'text', text: 'the skill text' }] } });
  say('a2');
  t.raw({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } });
  say('a3', [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls' } }]);
  t.raw({
    type: 'user',
    isCompactSummary: true,
    message: { content: 'This session is being continued from a previous conversation that ran out of context.' },
  });
  t.prompt('go');
  say('a4', [
    { type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'ls' } },
    { type: 'tool_use', id: 't4', name: 'Skill', input: { skill: 'review-pull-notes' } },
  ]);
  say('a5');
  t.prompt('thanks');
  say('a6');
  const {
    rows: [r],
    runs,
  } = collectUsage([path.join(dir, 'k.jsonl')], 0);
  // The run holds a2..a6. The step called after work holds a5 only: the person's next prompt ends it.
  assert.deepEqual(r.skill_models, {
    'ship-change': { 'claude-opus-5-5': { in: 50, out: 25, cr: 0, cw: 0, w1: 0 } },
    'review-pull-notes': { 'claude-opus-5-5': { in: 10, out: 5, cr: 0, cw: 0, w1: 0 } },
  });
  assert.equal(r.models['claude-opus-5-5'].in, 60);
  assert.deepEqual(r.skills, { 'ship-change': 1, 'review-pull-notes': 1 });
  assert.deepEqual(
    runs.map((x) => [x.id, x.skill, x.turns, x.tool_calls, x.compactions, x.steps]),
    [
      ['k:1', 'ship-change', 3, 4, 1, { 'review-pull-notes': 1 }], // the turn that asked for it is part of the run
    ],
  );
  const hours = Object.values(r.hours);
  assert.equal(hours.length, 1);
  assert.equal(hours[0].models['claude-opus-5-5'].in, 60);
  assert.equal(hours[0].tool_calls, 4);
});

test('a run counts its sub-agents; a skill of the team takes a session over from one that came with Claude; a typed command starts a run', async () => {
  const { collectUsage, listTranscripts } = await import('../plugin/lib/usage.mjs');
  const { holdKind } = await import('../plugin/lib/core.mjs');
  assert.equal(holdKind(null, 'a'), 'run');
  assert.equal(holdKind('a', 'a'), 'same');
  assert.equal(holdKind('ship-change', 'review-pull-notes'), 'phase');
  assert.equal(holdKind('ship-change', 'review-pull-notes', true), 'run');
  assert.equal(holdKind('anthropic-skills:chrome-browser', 'deploy'), 'run');
  assert.equal(holdKind('deploy', 'anthropic-skills:chrome-browser'), 'phase');

  const root = tempDir();
  const proj = path.join(root, 'proj');
  fs.mkdirSync(path.join(proj, 's1', 'subagents'), { recursive: true });
  const usage = { input_tokens: 10, output_tokens: 0 };
  const main = transcript(path.join(proj, 's1.jsonl'), 's1');
  const at = (sec) => new Date(Date.UTC(2026, 0, 5, 10, 0, sec)).toISOString();
  const say = (t, id, sec, content = [], extra = {}) =>
    t.raw({
      type: 'assistant',
      timestamp: at(sec),
      ...extra,
      message: { id, model: 'claude-opus-5-5', usage, content },
    });
  main.raw({ type: 'user', timestamp: at(0), message: { content: 'look at the page' } });
  say(main, 'm1', 1, [
    { type: 'tool_use', id: 'c1', name: 'Skill', input: { skill: 'anthropic-skills:chrome-browser' } },
  ]);
  say(main, 'm2', 2);
  main.raw({ type: 'user', timestamp: at(10), message: { content: 'now deploy' } });
  say(main, 'm3', 11, [{ type: 'tool_use', id: 'c2', name: 'Skill', input: { skill: 'deploy' } }]);
  say(main, 'm4', 12, [{ type: 'tool_use', id: 'c3', name: 'Agent', input: {} }]);
  // A fork: the call returns long after it was made. What ran meanwhile is the fork's.
  say(main, 'm5', 20, [{ type: 'tool_use', id: 'c4', name: 'Skill', input: { skill: 'log-failures' } }]);
  main.raw({
    type: 'user',
    timestamp: at(50),
    message: { content: [{ type: 'tool_result', tool_use_id: 'c4', content: 'logged' }] },
  });
  say(main, 'm6', 51);
  main.raw({
    type: 'user',
    timestamp: at(60),
    message: { content: '<command-message>why</command-message>\n<command-name>/why</command-name>' },
  });
  say(main, 'm7', 61);
  const sub = transcript(path.join(proj, 's1', 'subagents', 'agent-a1.jsonl'), 's1');
  say(sub, 'x1', 13, [{ type: 'tool_use', id: 'd1', name: 'Bash', input: { command: 'ls' } }], {
    isSidechain: true,
    agentId: 'a1',
  });
  say(sub, 'x2', 30, [], { isSidechain: true, agentId: 'a1' });
  // An old sub-agent file still belongs to its session: when the session changed, it is read too.
  const old = new Date(Date.now() - 40 * 86400000);
  fs.utimesSync(path.join(proj, 's1', 'subagents', 'agent-a1.jsonl'), old, old);
  const files = listTranscripts(root, Date.now() - 86400000);
  assert.equal(files.length, 2);

  const {
    rows: [r],
    runs,
  } = collectUsage(files, 0);
  assert.deepEqual(
    runs.map((x) => [x.skill, x.subagents, x.sub_tokens, x.tool_calls]),
    [
      ['anthropic-skills:chrome-browser', 0, 0, 1],
      ['deploy', 1, 20, 4],
      ['why', 0, 0, 0],
    ],
  );
  const used = (skill) => r.skill_models[skill]['claude-opus-5-5'].in;
  assert.equal(
    used('anthropic-skills:chrome-browser'),
    10,
    'm2: a light skill holds the session until the next prompt',
  );
  assert.equal(used('deploy'), 50, 'm4, m5, m6 and both lines of its sub-agent');
  assert.equal(used('log-failures'), 10, 'the sub-agent line that ran while the fork was out');
  assert.equal(used('why'), 10);
  assert.equal(r.models['claude-opus-5-5'].in, 90);
  assert.equal(runs[1].minutes, 1, 'active time joins the session and its sub-agents');
});

test('usage per routine: a scheduled task names itself in its first prompt; a cloud run is named from outside', async () => {
  const { dailyUsage } = await import('../plugin/lib/usage.mjs');
  const dir = tempDir();
  const usage = { input_tokens: 10, output_tokens: 5 };
  const a = transcript(path.join(dir, 'a.jsonl'), 'a');
  a.prompt('<scheduled-task name="nightly-check" file="x/SKILL.md">\nThis is an automated run of a scheduled task.');
  a.raw({ type: 'assistant', message: { id: 'a1', model: 'claude-opus-5-5', usage, content: [] } });
  a.raw({ type: 'assistant', message: { id: 'a2', model: 'claude-opus-5-5', usage, content: [] } });
  const b = transcript(path.join(dir, 'b.jsonl'), 'b');
  b.prompt('a person asks');
  b.raw({ type: 'assistant', message: { id: 'b1', model: 'claude-opus-5-5', usage, content: [] } });
  const files = [path.join(dir, 'a.jsonl'), path.join(dir, 'b.jsonl')];
  const [r] = dailyUsage(files, 0);
  assert.deepEqual(r.routines, {
    'nightly-check': { runs: 1, minutes: 0, models: { 'claude-opus-5-5': { in: 20, out: 10, cr: 0, cw: 0, w1: 0 } } },
  });
  assert.equal(r.models['claude-opus-5-5'].in, 30, 'the day still holds every session');
  const [c] = dailyUsage(files, 0, undefined, { routine: 'Code Review' });
  assert.deepEqual(Object.keys(c.routines), ['Code Review']);
  assert.equal(c.routines['Code Review'].runs, 2);
  assert.equal(c.routines['Code Review'].models['claude-opus-5-5'].in, 30);
});

test('a routine is a trigger: the hook reads the name of a scheduled task from its first prompt', async () => {
  const { matches, emptyWork } = await import('../server/pick.mjs');
  const { parseQL, toQL } = await import('../web/ql.mjs');
  const { readTranscript } = await import('../plugin/lib/core.mjs');
  const q = parseQL('ASK text "What blocked you?" WHEN routine = "Code Review" AND errors >= 1');
  assert.deepEqual(q.conditions, [
    { f: 'routine', v: 'Code Review' },
    { f: 'errors', v: 1 },
  ]);
  assert.match(toQL(q), /WHEN routine = "Code Review" AND errors >= 1/);
  assert.deepEqual(parseQL('ASK yes/no "Done?" WHEN routine').conditions, [{ f: 'routine', v: null }]);
  const work = (routine) => ({ ...emptyWork(), routine, errors: 1 });
  assert.ok(matches({ id: 'a', conditions: q.conditions }, work('code review')));
  assert.ok(!matches({ id: 'a', conditions: q.conditions }, work('nightly')));
  assert.ok(!matches({ id: 'a', conditions: [{ f: 'routine', v: null }] }, work(null)));

  const dir = tempDir();
  const a = transcript(path.join(dir, 'a.jsonl'), 'a');
  a.prompt('<scheduled-task name="nightly-check" file="x/SKILL.md">\nThis is an automated run of a scheduled task.');
  a.raw({
    type: 'assistant',
    message: { id: 'a1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 }, content: [] },
  });
  assert.equal(readTranscript(path.join(dir, 'a.jsonl'), 0).routine, 'nightly-check');
  const b = transcript(path.join(dir, 'b.jsonl'), 'b');
  b.prompt('please look at <scheduled-task name="x"> in the docs');
  assert.equal(readTranscript(path.join(dir, 'b.jsonl'), 0).routine, null, 'only the opening of the prompt counts');
});
