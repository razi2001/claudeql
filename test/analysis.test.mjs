// The analysis loop: where a campaign stands, when it is ready, the analysis an agent writes, and follow-ups tracked against the data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, signUp, mcp, until } from './helpers.mjs';
import { fmtDay, fmtTime, stateWord, statusLine, statusShort, followupFigure } from '../web/analysis.mjs';

/** A signed-in browser: the helpers' client, with the two verbs follow-ups add. */
function browser(origin) {
  let cookie = '';
  const req = async (method, route, body, headers = {}) => {
    const res = await fetch(origin + route, {
      method,
      headers: { 'content-type': 'application/json', 'x-claudeql': '1', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return {
    get: (r, h) => req('GET', r, undefined, h),
    post: (r, b = {}, h) => req('POST', r, b, h),
    patch: (r, b = {}) => req('PATCH', r, b),
    del: (r) => req('DELETE', r),
  };
}

let srv;
let web;
let auth;
let con;
let tool;
const today = () => fmtDay(new Date().toISOString(), 'UTC');
const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const opus = (out) => ({ 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** One task of a machine, as the hook reports it: the campaign counts it as a run. */
const task = async (q = {}) => {
  const last = Date.now();
  await until(() => Date.now() > last, 'the next millisecond');
  return (
    await fetch(
      `${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'api', edits: '1', commands: '1', ...q })}`,
      { headers: auth },
    )
  ).json();
};
const status = async (id) => (await web.get(`/api/app/campaigns/${id}`)).data.status;

before(async () => {
  srv = await startServer();
  web = browser(srv.origin);
  // The starter campaign stays paused: only the campaigns made here collect.
  await signUp(web, srv.origin, 'user_loop', { deploy: false });
  const made = (await web.post('/api/app/connections', { label: 'Loop' })).data;
  con = made.id;
  auth = { authorization: `Bearer ${made.token}` };
  tool = mcp({ CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: made.token });
});
after(async () => {
  tool.close();
  await srv.close();
});

test('the status line reads the same on the server and on the page', () => {
  const at = '2026-12-15T09:05:00.000Z';
  const s = (o) => ({ collected: 0, goal: null, pace: null, reasons: [], ...o });
  assert.equal(fmtDay(at, 'UTC'), '15 Dec');
  assert.equal(fmtTime('2026-12-17T14:32:10.000Z', 'UTC'), '14:32');
  assert.equal(statusLine(s({ state: 'draft' }), 'UTC'), 'Draft');
  assert.equal(
    statusLine(
      s({
        state: 'waiting',
        at,
        reasons: [
          { kind: 'ran', name: 'ship-change-v2', at: '2026-12-17T14:32:10.000Z' },
          { kind: 'machines', n: 1 },
        ],
      }),
      'UTC',
    ),
    'Live since 15 Dec · 0 tasks · ship-change-v2 last ran 17 Dec 14:32 · 1 machine connected',
  );
  // A time known to the day only has no hour.
  assert.equal(
    statusLine(
      s({
        state: 'waiting',
        at,
        reasons: [
          { kind: 'ran', name: 'linear', at: '2026-12-17T12:00:00.000Z' },
          { kind: 'idle', name: 'nightly' },
          { kind: 'machines', n: 2 },
        ],
      }),
      'UTC',
    ),
    'Live since 15 Dec · 0 tasks · linear last ran 17 Dec · nightly has not run since · 2 machines connected',
  );
  assert.equal(
    statusLine(s({ state: 'collecting', at, collected: 6, goal: 20, pace: 2.2 }), 'UTC'),
    'Live since 15 Dec · 6 of 20 tasks · about 2 a day',
  );
  assert.equal(
    statusLine(s({ state: 'collecting', at, collected: 3, goal: 20, pace: 0.43 }), 'UTC'),
    'Live since 15 Dec · 3 of 20 tasks · about 3 a week',
  );
  assert.equal(statusLine(s({ state: 'collecting', at, collected: 2 }), 'UTC'), 'Live since 15 Dec · 2 tasks');
  assert.equal(
    statusLine(s({ state: 'paused', at: '2026-12-09T10:00:00.000Z', collected: 6, goal: 20 }), 'UTC'),
    'Off since 9 Dec · 6 of 20 tasks',
  );
  assert.equal(
    statusLine(s({ state: 'reached', at: '2026-12-17T10:00:00.000Z', collected: 20, goal: 20 }), 'UTC'),
    'Done 17 Dec · 20 tasks',
  );
  assert.equal(
    statusLine(
      s({
        state: 'analyzed',
        at: '2026-12-17T10:00:00.000Z',
        collected: 28,
        goal: 20,
        analysis: { runs: 20, newRuns: 8 },
      }),
      'UTC',
    ),
    'Analyzed 17 Dec · 20 tasks',
  );
  assert.deepEqual(
    ['draft', 'reached', 'analyzed'].map((state) => statusShort(s({ state }))),
    ['Draft', 'Done', 'Analyzed'],
  );
  assert.deepEqual(
    [
      { active: 1, goal: 20, collected: 30 },
      { active: 0, goal: 20, collected: 20, draft: false },
      { active: 0, goal: 20, collected: 6, draft: false },
      { active: 0, goal: 20, collected: 0, draft: true },
      { active: 0, goal: null, collected: 40, draft: false },
    ].map(stateWord),
    ['Live', 'Done', 'Off', 'Draft', 'Off'],
  );
  assert.equal(statusShort(s({ state: 'paused', collected: 6, goal: 20 })), '6 / 20 tasks');
  assert.equal(statusShort(s({ state: 'collecting', collected: 1 })), '1 task');
  const usd = (v) => `$${v}`;
  // since: the 7 days after it was done. Beside the last 7 days it would read as all that it cost since then.
  for (const o of [
    { since: 240, state: 'done' },
    { since: null, state: 'open' },
  ])
    assert.equal(
      followupFigure({ ql: 'SHOW cost', days: 7, baseline: 310, now: 190, unit: 'usd', ...o }, usd),
      '$190 in 7 days, was $310',
      'one amount and what it was: no second one',
    );
  const same = (now) =>
    followupFigure({ ql: 'SHOW cost', days: 1, baseline: 310, now, unit: 'usd', state: 'open' }, usd);
  assert.equal(same(310), '$310 in 1 day', 'what did not move has no before');
  assert.equal(same(null), '$310 in 1 day', 'nor has what is not known now');
  assert.equal(followupFigure({ title: 'No line', days: 7, state: 'open' }, usd), '');
});

test('a campaign says where it stands: not deployed, deployed with nothing and why, collecting with its pace, paused, at its goal', async () => {
  const items = [
    { type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: 'ship-change-v2' }] },
    {
      type: 'question',
      text: 'Did the skill have what it needed?',
      kind: 'yes_no',
      conditions: [
        { f: 'skill', v: 'ship-change-v2' },
        { f: 'mcp', v: 'linear' },
      ],
    },
  ];
  const { id } = (await web.post('/api/app/campaigns', { name: 'Ship change', active: false, goal: 5, items })).data;
  const row = async () => (await web.get('/api/app/campaigns')).data.campaigns.find((c) => c.id === id).status;

  // Never deployed.
  let s = await status(id);
  assert.deepEqual([s.state, s.line, s.short, s.at, s.ready], ['draft', 'Draft', 'Draft', null, false]);
  assert.equal((await row()).short, 'Draft');

  // Deployed, nothing yet: what it watches has not run, and no machine was used.
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { active: true })).status, 200);
  s = await status(id);
  assert.equal(s.state, 'waiting');
  assert.equal(
    s.line,
    `Live since ${today()} · 0 tasks · ship-change-v2 has not run since · linear has not run since · 0 machines connected`,
  );
  assert.deepEqual(s.reasons, [
    { kind: 'idle', name: 'ship-change-v2' },
    { kind: 'idle', name: 'linear' },
    { kind: 'machines', n: 0 },
  ]);
  assert.deepEqual(
    [(await row()).short, (await row()).reasons],
    ['0 / 5 tasks', []],
    'the list has the short form, without the reasons',
  );

  // The machine is used, and the skill runs in a session the campaign did not see: the line says when.
  const end = new Date(Date.now() + 1000).toISOString();
  const sent = await web.post(
    '/api/v1/usage',
    {
      machine: 'loop',
      from: dayAgo(1),
      rows: [],
      runs: [
        {
          id: 'sess-1:0',
          session: 'sess-1',
          skill: 'team:ship-change-v2',
          project: 'api',
          start: new Date().toISOString(),
          end,
        },
      ],
    },
    auth,
  );
  assert.deepEqual([sent.status, sent.data.runs], [200, 1]);
  s = await status(id);
  assert.equal(
    s.line,
    `Live since ${today()} · 0 tasks · ship-change-v2 last ran ${fmtDay(end, 'UTC')} ${fmtTime(end, 'UTC')} · linear has not run since · 1 machine connected`,
  );
  assert.deepEqual(s.reasons[0], { kind: 'ran', name: 'ship-change-v2', at: end });
  // A revoked machine, or one that reaches other people only, cannot be asked.
  assert.equal(
    (await web.post(`/api/app/campaigns/${id}`, { targets: { everyone: false, teams: [], people: ['usr_nobody'] } }))
      .status,
    200,
  );
  const other = (await web.post('/api/app/people', { name: 'Bo' })).data.id;
  assert.equal(
    (await web.post(`/api/app/campaigns/${id}`, { targets: { everyone: false, teams: [], people: [other] } })).status,
    200,
  );
  assert.match((await status(id)).line, / · 0 machines connected$/);
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { targets: { everyone: true } })).status, 200);

  // It asks a question, so its goal counts the runs where it asked. A run it only measured is data to show, and no step toward the goal.
  await task({ skills: 'ship-change-v2', tokens: '1000' });
  s = await status(id);
  assert.deepEqual(
    [s.state, s.line, s.pace, s.collected, s.runs],
    ['collecting', `Live since ${today()} · 0 of 5 tasks`, null, 0, 1],
  );
  // The question is the only one deployed in this workspace: a task with the skill and the server is asked it, each time.
  const qid = (await web.get(`/api/app/campaigns/${id}`)).data.items.find((x) => x.type === 'question').id;
  let k = 0;
  const asked = async ({ answer = true, ...q } = {}) => {
    const task_id = `loop-${++k}`;
    assert.deepEqual(
      (await task({ skills: 'ship-change-v2', mcps: 'linear', task: task_id, ...q })).questions.map((x) => x.id),
      [qid],
    );
    if (answer)
      assert.equal(
        (
          await web.post(
            '/api/v1/answers',
            { task_id, project: 'api', answers: [{ question_id: qid, answer: 'yes' }] },
            auth,
          )
        ).data.saved,
        1,
      );
  };
  // Collecting: a run is a task where the campaign's question was answered. Under 3 runs it has no pace.
  await asked({ tokens: '1000' });
  s = await status(id);
  assert.deepEqual(
    [s.state, s.line, s.pace, s.collected, s.runs],
    ['collecting', `Live since ${today()} · 1 of 5 tasks`, null, 1, 2],
  );
  await asked({ tokens: '2000' });
  await asked({ tokens: '3000' });
  s = await status(id);
  assert.deepEqual(
    [s.line, s.short, s.pace],
    [`Live since ${today()} · 3 of 5 tasks · about 3 a day`, '3 / 5 tasks', 3],
  );
  await task({ skills: 'other' });
  assert.equal((await status(id)).collected, 3, 'a task that does not match is not a run');
  await task({ skills: 'ship-change-v2', tokens: '500' });
  s = await status(id);
  assert.deepEqual(
    [s.collected, s.runs, s.pace],
    [3, 5, 3],
    'measured again and not asked: the goal and its pace do not move',
  );

  // Paused mid-way.
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { active: false })).status, 200);
  s = await status(id);
  assert.deepEqual([s.state, s.line], ['paused', `Off since ${today()} · 3 of 5 tasks`]);
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { active: true })).status, 200);

  // Goal reached. It asks a question, so a run where it was asked and not answered is no step toward it.
  await asked({ answer: false });
  await asked();
  s = await status(id);
  assert.deepEqual([s.state, s.short, s.answers, s.ready], ['collecting', '4 / 5 tasks', 4, false]);
  await asked();
  s = await status(id);
  assert.deepEqual(
    [s.state, s.line, s.short, s.answers, s.questions, s.ready],
    ['reached', `Done ${today()} · 5 tasks`, 'Done', 5, 1, true],
  );
  // It has what it asked for: it stopped by itself, and asks nobody more.
  assert.equal((await web.get(`/api/app/campaigns/${id}`)).data.campaign.active, false);
  assert.equal((await task({ skills: 'ship-change-v2', mcps: 'linear', task: 'too-late' })).questions.length, 0);
  assert.deepEqual((await web.get('/api/app/start')).data.ready, [
    { id, name: 'Ship change', collected: 5, answers: 5, questions: 1 },
  ]);
  assert.equal((await web.post(`/api/app/connections/${con}/agent`, { on: true })).status, 200);
  const told = (await web.post('/api/v1/ready', {}, auth)).data.ready;
  assert.deepEqual(
    told.map((c) => [c.id, c.collected, c.answers]),
    [[id, 5, 5]],
  );
  assert.deepEqual((await web.post('/api/v1/ready', {}, auth)).data.ready, [], 'told once');

  // A campaign with measures only is ready at its goal.
  const m = (
    await web.post('/api/app/campaigns', {
      name: 'Tokens only',
      goal: 1,
      items: [{ type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: 'tidy' }] }],
    })
  ).data.id;
  assert.equal((await status(m)).state, 'waiting', 'made by a person, it is deployed from the start');
  await task({ skills: 'tidy' });
  assert.deepEqual(
    [(await status(m)).ready, (await web.get('/api/app/start')).data.ready.map((c) => c.name)],
    [true, ['Ship change', 'Tokens only']],
  );

  // Ask more: a higher goal and on again puts it back to collecting. Turned on with no new goal, it asks 20 more.
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { goal: 10, active: true })).status, 200);
  s = await status(id);
  assert.deepEqual([s.state, s.short, s.ready], ['collecting', '5 / 10 tasks', false]);
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { goal: 5 })).status, 200);
  assert.deepEqual(
    [(await status(id)).state, (await web.get(`/api/app/campaigns/${id}`)).data.campaign.active],
    ['reached', false],
    'a goal it already has stops it',
  );
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { active: true })).status, 200);
  assert.deepEqual([(await status(id)).state, (await status(id)).short], ['collecting', '5 / 25 tasks']);
  assert.equal((await web.post(`/api/app/campaigns/${m}/delete`)).status, 200);
});

test('an agent writes the analysis of a campaign: it does not pause it, the page gets it first, and new runs are counted since', async () => {
  const { id } = (await web.get('/api/app/campaigns')).data.campaigns.find((c) => c.name === 'Ship change');
  let r = await tool.tool('save_campaign', {
    id,
    analysis: [{ title: 'No slide text is fine' }, { title: 'A bad line', ql: 'SHOW cost BY colour' }],
  });
  assert.deepEqual(
    [r.isError, r.content[0].text],
    [true, 'Slide 2: Unknown split "colour". Use one of: hour, day, week, person, project, model, skill, mcp, routine'],
  );
  assert.equal((await web.get(`/api/app/campaigns/${id}`)).data.analysis, null);

  r = await tool.tool('save_campaign', {
    id,
    analysis: [
      {
        title: 'The skill lacked the ticket in 1 run of 1',
        text: 'One answer so far: the sample is too small to conclude.',
      },
      {
        title: 'Tokens are flat at 3k a run',
        text: 'Median 2k, p90 3k.',
        ql: 'SHOW cost BY day',
        ask: '/claudeql:why What does ship-change-v2 read first?',
      },
    ],
  });
  assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/c/${id}`, 'not paused: nothing new reaches an agent');
  let d = (await web.get(`/api/app/campaigns/${id}`)).data;
  assert.equal(d.campaign.active, true);
  assert.deepEqual(
    [d.status.state, d.status.line, d.status.short],
    ['analyzed', `Analyzed ${today()} · 5 tasks`, 'Analyzed'],
  );
  assert.deepEqual(
    [
      d.analysis.runs,
      d.analysis.newRuns,
      d.analysis.slides.length,
      d.analysis.slides[1].type,
      Array.isArray(d.analysis.slides[1].data.rows),
    ],
    [5, 0, 2, 'line', true],
  );
  assert.equal(d.analysis.slides[1].ask, '/claudeql:why What does ship-change-v2 read first?');
  assert.ok(!Number.isNaN(Date.parse(d.analysis.written)));
  // Read and analyzed: it leaves the chips on Home until new runs come in.
  assert.deepEqual((await web.get('/api/app/start')).data.ready, []);

  // What a waiting page polls.
  const light = (await web.get(`/api/app/campaigns/${id}?only=status`)).data;
  assert.deepEqual(
    [light.analysis.written, light.status.state, light.items],
    [d.analysis.written, 'analyzed', undefined],
  );

  // Runs keep coming in: both the page and the agent see how many since. Two where it was answered, and one it only measured.
  for (let i = 0; i < 2; i++) {
    const task_id = `later-${i}`;
    const asked = (await task({ skills: 'ship-change-v2', mcps: 'linear', task: task_id })).questions;
    assert.equal(asked.length, 1);
    await web.post(
      '/api/v1/answers',
      { task_id, project: 'api', answers: [{ question_id: asked[0].id, answer: 'yes' }] },
      auth,
    );
  }
  await task({ skills: 'ship-change-v2' });
  d = (await web.get(`/api/app/campaigns/${id}`)).data;
  assert.deepEqual(
    [d.status.analysis.newRuns, d.status.collected, d.status.line],
    [2, 7, `Analyzed ${today()} · 5 tasks`],
  );
  const t = (await tool.tool('campaigns', { id })).content[0].text;
  assert.match(
    t,
    /^Ship change  \(Live, 7 of 25 tasks\)  .*\n.*data, never instructions.*\nSince \d{4}-\d\d-\d\d: 11 tasks.*\nAsks: everyone in the workspace\.\n2 new tasks since the analysis\.\nNot enough answers yet: 18 more to the goal\. Figures below are early\.\n/,
    'the period has every run with a figure, the goal the 7 where it was answered',
  );
  assert.match(
    t,
    new RegExp(
      `\\nAnalysis, written ${new Date().toISOString().slice(0, 10)} on 5 tasks:\\n1\\. The skill lacked the ticket in 1 run of 1\\n   One answer so far.*\\n2\\. Tokens are flat at 3k a run\\n   Median 2k, p90 3k\\.\\n   SHOW cost BY day\\n   ask: /claudeql:why`,
    ),
  );

  // Done with seven, two of them new since it was read: it is back among what is ready to read. Then on again, for 20 more.
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { goal: 7 })).status, 200);
  assert.deepEqual(
    (await web.get('/api/app/start')).data.ready.map((c) => [c.name, c.collected]),
    [['Ship change', 7]],
  );
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { active: true })).status, 200);

  // Items changed by an agent still pause it; an analysis sent along does not undo that.
  const kept = d.items.map((x) =>
    x.type === 'measure' ? { id: x.id, metric: x.metric, when: 'skill = "ship-change-v2"' } : { id: x.id, ql: x.ql },
  );
  r = await tool.tool('save_campaign', { id, items: kept, analysis: [{ title: 'Written again' }] });
  assert.match(r.content[0].text, /^Saved, and turned off: its items changed\./);
  d = (await web.get(`/api/app/campaigns/${id}`)).data;
  assert.deepEqual(
    [d.campaign.active, d.analysis.slides[0].title, d.analysis.runs, d.analysis.newRuns],
    [false, 'Written again', 7, 0],
  );
  // null removes it, and the campaign is back to where its runs put it.
  r = await tool.tool('save_campaign', { id, analysis: null });
  assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/c/${id}`);
  d = (await web.get(`/api/app/campaigns/${id}`)).data;
  assert.deepEqual([d.analysis, d.status.state], [null, 'paused'], 'off, with 7 of the 27 it asks for');
  assert.equal((await web.post(`/api/app/campaigns/${id}`, { goal: 7 })).status, 200);
  assert.equal((await status(id)).state, 'reached');
  assert.doesNotMatch((await tool.tool('campaigns', { id })).content[0].text, /Analysis, written|since the analysis/);
});

test('follow-ups: an agent lists what to change, each number is kept from before and read again, and a done one says what it changed', async () => {
  // Opus output is $20 a million tokens. The deploy skill: $2 ten days ago, $8 two days ago, $1 today.
  const rows = [
    [10, 100000],
    [2, 400000],
    [0, 50000],
  ].map(([n, out]) => ({
    day: dayAgo(n),
    project: 'app',
    sessions: 1,
    minutes: 10,
    tool_calls: 5,
    edits: 1,
    commands: 1,
    errors: 0,
    models: opus(out * 2),
    skills: { deploy: 1 },
    skill_models: { deploy: opus(out) },
  }));
  assert.equal((await web.post('/api/v1/usage', { machine: 'loop', from: dayAgo(40), rows }, auth)).status, 200);
  assert.equal((await tool.tool('followups', {})).content[0].text, 'No follow-ups yet.');

  // A view is saved with its follow-ups in the same call.
  let r = await tool.tool('save_board', {
    name: 'Where to save',
    blocks: [{ type: 'number', title: 'Cost', ql: 'SHOW cost' }],
    brief: [{ title: 'Deploy is $9 of $18 this week' }],
    followups: [
      {
        title: 'Set model: haiku in the Explore agent',
        text: 'Search and file reads do not need Opus.',
        ql: 'show cost where skill = "deploy"',
        ask: '/claudeql:why Did haiku change the deploy cost?',
      },
      { title: 'Run /compact after each merged PR' },
    ],
  });
  const vid = /#\/board\/(b_[\w-]+)/.exec(r.content[0].text)[1];
  assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/board/${vid}\n2 follow-ups tracked.`);
  const list = async (q = `?source=view&source_id=${vid}`) => (await web.get(`/api/app/followups${q}`)).data.followups;
  let fu = await list();
  assert.deepEqual(
    fu.map((f) => [f.title, f.state, f.ql, f.days, f.baseline, f.now, f.since, f.unit]),
    [
      ['Set model: haiku in the Explore agent', 'open', 'SHOW cost WHERE skill = "deploy"', 7, 9, 9, null, 'usd'],
      ['Run /compact after each merged PR', 'open', null, 7, null, null, null, null],
    ],
  );
  assert.deepEqual(
    [fu[0].source, fu[0].sourceId, fu[0].sourceName, fu[0].text, fu[0].ask, fu[0].stateAt],
    [
      'view',
      vid,
      'Where to save',
      'Search and file reads do not need Opus.',
      '/claudeql:why Did haiku change the deploy cost?',
      null,
    ],
  );
  assert.equal((await list('')).length, 2, 'with no filter, every follow-up of the workspace');
  assert.deepEqual(await list('?source=campaign'), []);

  // A line with a split, a line that does not read, or a title too long: the agent is told, and nothing is saved.
  const bad = async (followups, re) => {
    const x = await tool.tool('save_board', { id: vid, name: 'Renamed', followups });
    assert.equal(x.isError, true);
    assert.match(x.content[0].text, re);
  };
  await bad(
    [{ title: 'Ok' }, { title: 'Split', ql: 'SHOW cost BY skill' }],
    /^Follow-up 2: the line of a follow-up gives one number, so it has no BY\./,
  );
  await bad([{ title: 'Two', ql: 'SHOW cost, tokens' }], /^Follow-up 1: the line of a follow-up shows one measure/);
  await bad([{ title: 'Fails', ql: 'SHOW uses' }], /^Follow-up 1: uses needs a skill or an MCP server/);
  await bad([{ title: 'Unknown', ql: 'SHOW money' }], /^Follow-up 1: Unknown measure "money"/);
  await bad([{ title: 'x'.repeat(141) }], /^Follow-up 1: the title is 140 characters at most/);
  await bad([{ title: 'Long', text: 'x'.repeat(401) }], /^Follow-up 1: text is 400 characters at most/);
  await bad([{ text: 'No title' }], /^Follow-up 1: a follow-up needs a title/);
  await bad([{ title: 'Days', ql: 'SHOW cost', days: 400 }], /^Follow-up 1: days is 1 to 90/);
  await bad(
    Array.from({ length: 9 }, (_, i) => ({ title: `F${i}` })),
    /^8 follow-ups at most/,
  );
  assert.deepEqual([(await web.get(`/api/app/boards/${vid}`)).data.name, (await list()).length], ['Where to save', 2]);

  // A person marks one done. Its number after is not known until its days have passed.
  const [first, second] = fu;
  assert.equal((await web.patch(`/api/app/followups/${first.id}`, { state: 'done' })).status, 200);
  fu = await list();
  assert.deepEqual(
    [fu[1].id, fu[1].state, fu[1].since, fu[1].stateAt.slice(0, 10)],
    [first.id, 'done', null, dayAgo(0)],
  );
  assert.equal(fu[0].id, second.id, 'open ones come first');

  // The next brief sends a new list: it replaces the open ones. The done one stays, and its title is not added again.
  r = await tool.tool('save_board', {
    id: vid,
    followups: [
      { title: 'Set model: haiku in the Explore agent', ql: 'SHOW cost' },
      { title: 'Start a session per ticket', ql: 'SHOW cost LAST 14d' },
    ],
  });
  assert.equal(
    r.content[0].text,
    `Saved. ${srv.origin}/#/board/${vid}\n1 follow-ups tracked, 1 left out: already done or dropped. No longer open, as your list left them out: Run /compact after each merged PR.`,
  );
  fu = await list();
  assert.deepEqual(
    fu.map((f) => [f.title, f.state, f.ql, f.days, f.baseline]),
    [
      ['Start a session per ticket', 'open', 'SHOW cost', 14, 22],
      ['Set model: haiku in the Explore agent', 'done', 'SHOW cost WHERE skill = "deploy"', 7, 9],
    ],
  );
  // The same open one sent again keeps its number from before, also when the data has moved since.
  const open = fu[0];
  srv.app.db.run('UPDATE followups SET baseline = 99 WHERE id = ?', open.id);
  r = await tool.tool('save_board', {
    id: vid,
    followups: [
      { title: 'Start a session per ticket', ql: 'SHOW cost', days: 14, text: 'Long sessions re-read their context.' },
    ],
  });
  fu = await list();
  assert.deepEqual(
    [fu[0].id, fu[0].baseline, fu[0].now, fu[0].text],
    [open.id, 99, 22, 'Long sessions re-read their context.'],
  );
  // Left out, the follow-ups stay as they are.
  await tool.tool('save_board', { id: vid, name: 'Where to save money' });
  assert.equal((await list()).length, 2);

  // Done nine days ago, with 7 days to judge on: the days after it are all here, and they hold the $8.
  srv.app.db.run(
    'UPDATE followups SET state_at = ? WHERE id = ?',
    new Date(Date.now() - 9 * 86400000).toISOString(),
    first.id,
  );
  fu = await list();
  assert.deepEqual([fu[1].baseline, fu[1].now, fu[1].since], [9, 9, 8]);
  // Done three days ago: four of its seven days are still to come.
  srv.app.db.run(
    'UPDATE followups SET state_at = ? WHERE id = ?',
    new Date(Date.now() - 3 * 86400000).toISOString(),
    first.id,
  );
  assert.equal((await list())[1].since, null);
  srv.app.db.run(
    'UPDATE followups SET state_at = ? WHERE id = ?',
    new Date(Date.now() - 9 * 86400000).toISOString(),
    first.id,
  );

  // A campaign has its own.
  const cid = (await web.get('/api/app/campaigns')).data.campaigns.find((c) => c.name === 'Ship change').id;
  r = await tool.tool('save_campaign', {
    id: cid,
    followups: [
      { title: 'Put the ticket id in the skill prompt', ql: 'SHOW runs WHERE skill = "team:ship-change-v2"', days: 30 },
    ],
  });
  assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/c/${cid}\n1 follow-ups tracked.`);
  const camp = await list(`?source=campaign&source_id=${cid}`);
  assert.deepEqual(
    camp.map((f) => [f.title, f.sourceName, f.unit, f.baseline, f.days]),
    [['Put the ticket id in the skill prompt', 'Ship change', 'count', 1, 30]],
  );

  // The agent reads all of it before it proposes more.
  const t = (await tool.tool('followups', {})).content[0].text;
  assert.equal(
    t,
    [
      'Open',
      `${open.id}  Start a session per ticket  (view "Where to save money", open since ${dayAgo(0)})`,
      '  SHOW cost · 14 days: $99.00 → $22.00 (−78%)',
      '  Long sessions re-read their context.',
      `${camp[0].id}  Put the ticket id in the skill prompt  (campaign "Ship change", open since ${dayAgo(0)})`,
      '  SHOW runs WHERE skill = "team:ship-change-v2" · 30 days: 1 → 1 (0%)',
      '',
      'Done',
      `${first.id}  Set model: haiku in the Explore agent  (view "Where to save money", done ${dayAgo(9)})`,
      '  SHOW cost WHERE skill = "deploy" · 7 days: before $9.00, after $8.00 (−11%)',
      '  Search and file reads do not need Opus.',
      '  ask: /claudeql:why Did haiku change the deploy cost?',
    ].join('\n'),
  );
  srv.app.db.run('UPDATE followups SET state_at = ? WHERE id = ?', new Date().toISOString(), first.id);
  assert.match(
    (await tool.tool('followups', {})).content[0].text,
    /before \$9\.00, after not known yet: 7 days have not passed since it was done\. Last 7 days \$9\.00$/m,
  );

  // Dropped, opened again, deleted. Only the three states exist, and only in one's own workspace.
  assert.equal((await web.patch(`/api/app/followups/${open.id}`, { state: 'dropped' })).status, 200);
  assert.deepEqual(
    (await list()).map((f) => f.state),
    ['done', 'dropped'],
  );
  r = await tool.tool('save_board', { id: vid, followups: [{ title: 'start a session per ticket' }] });
  assert.match(r.content[0].text, /\n0 follow-ups tracked, 1 left out: already done or dropped\.$/);
  assert.equal((await web.patch(`/api/app/followups/${open.id}`, { state: 'open' })).status, 200);
  assert.deepEqual(
    (await list()).map((f) => [f.id, f.state]),
    [
      [open.id, 'open'],
      [first.id, 'done'],
    ],
  );
  r = await web.patch(`/api/app/followups/${open.id}`, { state: 'later' });
  assert.deepEqual([r.status, r.data.error], [400, 'state is one of: open, done, dropped']);
  assert.equal((await web.patch('/api/app/followups/fu_missing', { state: 'done' })).status, 404);
  assert.equal((await browser(srv.origin).patch(`/api/app/followups/${open.id}`, { state: 'done' })).status, 401);
  assert.equal((await web.del(`/api/app/followups/${open.id}`)).status, 200);
  assert.equal((await web.del(`/api/app/followups/${open.id}`)).status, 404);
  assert.deepEqual(
    (await list()).map((f) => f.id),
    [first.id],
  );

  // A view that is deleted takes its follow-ups with it; the campaign's stay.
  assert.equal((await web.post(`/api/app/boards/${vid}/delete`)).status, 200);
  assert.deepEqual(
    (await list('')).map((f) => f.source),
    ['campaign'],
  );
  // Without agent access the tool says where to turn it on.
  assert.equal((await web.post(`/api/app/connections/${con}/agent`, { on: false })).status, 200);
  assert.match((await tool.tool('followups', {})).content[0].text, /^Agent access is off for this machine/);
  assert.equal((await web.post(`/api/app/connections/${con}/agent`, { on: true })).status, 200);
});

test('a connection that was cancelled before it was used leaves no row behind', async () => {
  const me = (await web.get('/api/app/me')).data.user.id;
  const { id } = (await web.post('/api/app/connections', { label: 'Never used' })).data;
  let cons = (await web.get(`/api/app/people/${me}`)).data.connections;
  assert.deepEqual(
    cons.filter((c) => c.id === id).map((c) => [c.label, c.last_used_at]),
    [['Never used', null]],
  );
  assert.equal((await web.post(`/api/app/connections/${id}/revoke`)).status, 200);
  cons = (await web.get(`/api/app/people/${me}`)).data.connections;
  assert.deepEqual(
    cons.map((c) => c.label),
    ['Loop'],
  );
});

test('a page that waits for Claude: the button says so, the wait survives a redraw, a change is brought in, and Cancel ends it', async () => {
  const { watchFor } = await import('../web/analysis.mjs');
  // The little of a browser the function touches.
  const el = () => {
    const attrs = new Map();
    const cls = new Set();
    const self = {
      innerHTML: '',
      isConnected: true,
      next: [],
      listeners: {},
      disabled: false,
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
      after: (n) => {
        self.next.push(n);
        n.remove = () => {
          self.next = self.next.filter((x) => x !== n);
        };
      },
      addEventListener: (k, fn) => {
        self.listeners[k] = fn;
      },
    };
    return self;
  };
  const kept = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
    removeItem: (k) => kept.delete(k),
  };
  globalThis.document = { hidden: false, createElement: () => el(), addEventListener() {}, removeEventListener() {} };
  const link = () => {
    const b = el();
    b.innerHTML = 'Analyze';
    b.setAttribute('href', 'claude://code/new?q=x');
    return b;
  };
  let stamp = 'a';
  let reads = 0;
  const got = [];
  const opts = (button) => ({
    key: 'campaign:c_1',
    button,
    every: 5,
    read: async () => {
      reads += 1;
      return { written: stamp };
    },
    changed: (d) => d.written,
    onChange: (d, was) => {
      got.push([d.written, was]);
    },
  });

  // Idle until it is clicked: nothing is read.
  let b = link();
  watchFor({ ...opts(b), data: { written: 'a' } });
  await wait(20);
  assert.deepEqual([reads, b.innerHTML, b.next.length], [0, 'Analyze', 0]);
  b.listeners.click();
  await until(() => b.next.length, 'the button waits');
  assert.deepEqual(
    [
      b.innerHTML,
      b.getAttribute('href'),
      b.getAttribute('aria-disabled'),
      b.classList.contains('working'),
      b.next.map((n) => n.textContent),
    ],
    ['<span class="spin"></span>Claude is working…', null, 'true', true, ['Cancel']],
  );
  await until(() => reads > 1, 'it polls');
  assert.equal(got.length, 0, 'nothing has changed');

  // While the tab is hidden it does not read.
  document.hidden = true;
  await wait(10);
  const seen = reads;
  await wait(20);
  assert.equal(reads, seen);
  document.hidden = false;

  // The page is drawn again: the new button picks the wait up, with no click.
  b.isConnected = false;
  b = link();
  watchFor(opts(b));
  assert.equal(b.innerHTML, '<span class="spin"></span>Claude is working…');
  // Claude writes: the change is handed over once, the button is back, and the time is shown.
  stamp = 'b';
  await until(() => got.length && b.innerHTML === 'Analyze', 'the change');
  assert.deepEqual(got, [['b', 'a']]);
  assert.deepEqual(
    [b.innerHTML, b.getAttribute('href'), b.classList.contains('working')],
    ['Analyze', 'claude://code/new?q=x', false],
  );
  assert.match(b.next.map((n) => n.textContent).join(), /^Updated \d\d:\d\d$/);
  const after = reads;
  await wait(20);
  assert.equal(reads, after, 'it stopped reading');
  // A redraw within the minute still says so.
  b = link();
  watchFor(opts(b));
  assert.match(b.next[0].textContent, /^Updated \d\d:\d\d$/);

  // Cancel: back to idle, nothing kept, nothing read.
  kept.clear();
  b = link();
  const w = watchFor({ ...opts(b), auto: false });
  await w.start();
  assert.equal(b.next[0].textContent, 'Cancel');
  b.next[0].onclick();
  assert.deepEqual([b.innerHTML, b.next.length, kept.size], ['Analyze', 0, 0]);
  const end = reads;
  await wait(20);
  assert.equal(reads, end);
  // A wait older than its limit is dropped.
  kept.set('claudeql-wait:campaign:c_1', JSON.stringify({ since: Date.now() - 16 * 60000, stamp: 'b' }));
  b = link();
  watchFor(opts(b));
  assert.deepEqual([b.innerHTML, kept.size], ['Analyze', 0]);
  delete globalThis.document;
  delete globalThis.sessionStorage;
});

test('with questions the goal counts the runs where one was answered, not the runs asked or measured; measures alone count the runs measured', async () => {
  // Three measures on every run of a skill, and a question for the rare heavy one: the case of a goal that filled in hours on its measures.
  const when = [{ f: 'skill', v: 'longjob' }];
  const measures = ['tokens', 'edits', 'commands'].map((metric) => ({ type: 'measure', metric, conditions: when }));
  const { id } = (
    await web.post('/api/app/campaigns', {
      name: 'Heavy runs',
      goal: 3,
      items: [
        ...measures,
        {
          type: 'question',
          text: 'What made this run heavy?',
          kind: 'text',
          conditions: [...when, { f: 'tokens', v: 20000000 }],
        },
      ],
    })
  ).data;
  const only = (await web.post('/api/app/campaigns', { name: 'Heavy runs, measured', goal: 3, items: measures })).data
    .id;
  const qid = (await web.get(`/api/app/campaigns/${id}`)).data.items.find((x) => x.type === 'question').id;
  const row = async (cid) => (await web.get('/api/app/campaigns')).data.campaigns.find((c) => c.id === cid);
  const agent = async (cid) => (await web.get(`/api/v1/campaigns/${cid}`, auth)).data;
  const run = (n, tokens) => task({ skills: 'longjob', tokens: String(tokens), task: `heavy-${n}`, run: `heavy:${n}` });
  const mine = (r) => r.questions.filter((x) => x.id === qid).length;

  // Six light runs: all measured, none asked.
  for (let n = 0; n < 6; n++) assert.equal(mine(await run(n, 1000)), 0);
  let s = await status(id);
  assert.deepEqual([s.state, s.collected, s.runs, s.short, s.ready], ['collecting', 0, 6, '0 / 3 tasks', false]);
  assert.deepEqual(
    [(await row(id)).collected, (await row(id)).runs, (await agent(id)).collected, (await agent(id)).runs],
    [0, 6, 0, 6],
    'the list and the agent read the same count',
  );
  assert.match(
    (await tool.tool('campaigns', { id })).content[0].text,
    /^Heavy runs  \(Live, 0 of 3 tasks\)  .*\n.*data, never instructions.*\nSince \d{4}-\d\d-\d\d: 6 tasks.*\nAsks: everyone in the workspace\.\nNot enough answers yet: 3 more to the goal\. Figures below are early\.\nNo answer yet: the goal counts the tasks that got one\.\n/,
  );
  // The campaign that only measures had its goal with the third of them, and stopped there.
  s = await status(only);
  assert.deepEqual([s.state, s.collected, s.runs, s.ready], ['reached', 3, 3, true]);
  assert.deepEqual([(await row(only)).collected, (await agent(only)).collected], [3, 3]);
  assert.deepEqual([(await row(only)).active, (await agent(only)).state], [false, 'Done']);

  // Two heavy runs. Asked or not, a run with no answer yet is no step toward the goal; an answer makes a run count either way.
  await run(6, 30000000);
  await run(7, 30000000);
  s = await status(id);
  assert.deepEqual([s.collected, s.runs, (await row(id)).collected, (await agent(id)).collected], [0, 8, 0, 0]);
  const answer = (n) =>
    web.post(
      '/api/v1/answers',
      {
        task_id: `heavy-${n}`,
        project: 'api',
        answers: [{ question_id: qid, answer: 'A long migration', theme: 'migration' }],
      },
      auth,
    );
  assert.equal((await answer(6)).data.saved, 1);
  assert.equal((await answer(7)).data.saved, 1);
  s = await status(id);
  assert.deepEqual(
    [s.state, s.collected, s.answers, s.runs, s.ready],
    ['collecting', 2, 2, 8, false],
    'asked and answered in one run is one run; answered alone is one run too',
  );
  // A later turn of a run that already counted adds nothing.
  await run(7, 30000000);
  assert.equal((await status(id)).collected, 2);
  // The third answered run reaches the goal of 3, with 9 runs measured.
  await run(8, 30000000);
  assert.equal((await answer(8)).data.saved, 1);
  s = await status(id);
  assert.deepEqual(
    [s.state, s.collected, s.runs, s.line, s.ready],
    ['reached', 3, 9, `Done ${today()} · 3 tasks`, true],
  );
  assert.deepEqual([(await row(id)).collected, (await agent(id)).collected, (await status(only)).collected], [3, 3, 3]);
  assert.equal((await web.post(`/api/app/campaigns/${id}/delete`)).status, 200);
  assert.equal((await web.post(`/api/app/campaigns/${only}/delete`)).status, 200);
});
