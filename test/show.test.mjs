// SHOW queries and boards: the grammar, the SQL it becomes, and the web API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { parseShow, toShow, planShow, cleanShow } from '../web/show.mjs';
import { cleanBlocks, STARTER } from '../web/boards.mjs';
import path from 'node:path';
import { startServer, client, signUp, mcp, runHook, tempDir, workspace, until } from './helpers.mjs';

test('a SHOW line reads into a query and back', () => {
  const q = parseShow('show cost, uses by skill where project = "app" and person = Adam last 2w top 5');
  assert.deepEqual(q, {
    measures: ['cost', 'uses'],
    by: ['skill'],
    where: [
      { f: 'project', v: 'app' },
      { f: 'person', v: 'Adam' },
    ],
    days: 14,
    top: 5,
  });
  assert.equal(toShow(q), 'SHOW cost, uses BY skill WHERE project = "app" AND person = "Adam" LAST 14d TOP 5');
  assert.deepEqual(parseShow(toShow(q)), q);
  // Clauses come in any order, and a line with no LAST takes the board's period.
  assert.deepEqual(parseShow('SHOW tokens TOP 3 BY model'), {
    measures: ['tokens'],
    by: ['model'],
    where: [],
    days: null,
    top: 3,
  });
  assert.deepEqual(planShow(parseShow('SHOW cost, sessions BY day')), ['usage', 'work']);
  assert.deepEqual(planShow(parseShow('SHOW cost, uses, seconds BY skill')), ['skill_cost', 'tools', 'skill_time']);
  // A name with a quote or a backslash survives the trip.
  for (const v of ['it\'s "quoted" here', 'a/b\\c', '"', '\\', '\\"', 'C:\\\\x']) {
    const line = toShow({ measures: ['cost'], by: ['day'], where: [{ f: 'project', v }], days: null, top: null });
    assert.deepEqual(parseShow(line).where, [{ f: 'project', v }], line);
    assert.equal(cleanShow(parseShow(line)).where[0].v, v);
  }
  assert.equal(
    parseShow('SHOW cost WHERE project = "a\\b"').where[0].v,
    'a\\b',
    'a backslash before a letter is itself',
  );
  // What a run counts is read from the runs; an hour has its own tables.
  assert.deepEqual(planShow(parseShow('SHOW runs, errors, turns, cost BY skill')), [
    'runs_log',
    'runs_log',
    'runs_log',
    'skill_cost',
  ]);
  assert.deepEqual(planShow(parseShow('SHOW runs, subagents BY project')), ['runs_log', 'runs_log']);
  assert.deepEqual(planShow(parseShow('SHOW runs, minutes BY routine')), ['routine_runs', 'routine_runs']);
  assert.deepEqual(planShow(parseShow('SHOW cost, errors BY hour, project')), ['hours', 'hour_work']);
});

test('a SHOW line that cannot be answered says what to fix', () => {
  const bad = (src, re) => assert.throws(() => parseShow(src), re);
  bad('cost BY skill', /Expected SHOW/);
  bad('SHOW', /what to show/);
  bad('SHOW money', /Unknown measure "money"/);
  bad('SHOW cost BY colour', /Unknown split "colour"/);
  bad('SHOW cost WHERE colour = "red"', /Unknown filter "colour"/);
  bad('SHOW cost WHERE project "app"', /= after project/);
  bad('SHOW cost WHERE project = "app', /Close the value/);
  bad('SHOW cost LAST 400d', /LAST is 1 to 365 days/);
  bad('SHOW cost TOP 0', /TOP is 1 to 100/);
  bad('SHOW cost BY day BY week', /BY is there twice/);
  bad('SHOW cost BY day, week', /day or by week/);
  bad('SHOW cost BY person, project, model', /2 things at most/);
  bad(
    'SHOW sessions BY skill',
    /sessions is not known per skill\. Use one of: cost, tokens, uses, seconds, runs, minutes, tool_calls, edits, commands, errors, turns, subagents/,
  );
  bad('SHOW cost BY hour, day', /by hour, by day or by week/);
  bad(
    'SHOW sessions BY hour',
    /sessions is not known per hour\. Use one of: cost, tokens, input, output, cache_read, cache_write, minutes, tool_calls, errors/,
  );
  bad('SHOW turns BY hour', /turns is not known per hour/);
  bad('SHOW cost BY hour, skill', /A skill is not known per hour/);
  bad('SHOW cost BY hour WHERE routine = "nightly"', /A routine is not known per hour/);
  bad('SHOW minutes BY hour WHERE model = "claude-opus-5-5"', /minutes is not known per model/);
  bad('SHOW runs BY mcp', /runs is not known per MCP server/);
  bad('SHOW turns BY model', /turns is not known per model/);
  bad('SHOW turns BY routine', /turns is not known per routine/);
  bad('SHOW cost BY mcp', /cost is not known per MCP server/);
  bad('SHOW uses', /uses needs a skill or an MCP server/);
  bad('SHOW uses BY skill WHERE mcp = "linear"', /not both/);
  bad('SHOW seconds BY project', /add BY skill/);
  bad('SHOW sessions BY model', /sessions is not known per model/);
  bad('SHOW cost; DROP TABLE users', /Expected BY, WHERE, LAST or TOP before ";"/);
});

test('a board checks its blocks', () => {
  assert.equal(cleanBlocks(STARTER).length, STARTER.length);
  assert.deepEqual(cleanBlocks([{ type: 'bars', ql: 'show cost by skill', title: '  Skills  ', w: 5 }]), [
    { type: 'bars', title: 'Skills', w: 6, ql: 'SHOW cost BY skill' },
  ]);
  assert.throws(() => cleanBlocks([{ type: 'pie', ql: 'SHOW cost' }]), /Block 1: unknown type "pie"/);
  assert.throws(
    () =>
      cleanBlocks([
        { type: 'number', ql: 'SHOW cost' },
        { type: 'line', ql: 'SHOW cost BY skill' },
      ]),
    /Block 2: a line needs BY day or BY week/,
  );
  assert.throws(() => cleanBlocks([{ type: 'bars', ql: 'SHOW cost' }]), /bars need a split/);
  assert.throws(() => cleanBlocks([{ type: 'table', ql: 'SHOW nothing' }]), /Block 1: Unknown measure/);
  assert.throws(() => cleanBlocks([{ type: 'text' }]), /needs a title or some text/);
  assert.throws(
    () => cleanBlocks(Array.from({ length: 25 }, () => ({ type: 'number', ql: 'SHOW cost' }))),
    /24 blocks at most/,
  );
});

let srv;
let web;
let auth;
const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const opus = (out) => ({ 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } });
const run = async (ql, days) => (await web.post('/api/app/query', { ql, days })).data;

before(async () => {
  srv = await startServer();
  web = client(srv.origin);
  await signUp(web, srv.origin, 'user_show');
  const { token } = (await web.post('/api/app/connections', { label: 'Show' })).data;
  auth = { authorization: `Bearer ${token}` };
  // Opus 5.5 output is $20 a million tokens. Two days ago: $20 on "app", of which the deploy skill took $8. Ten days ago: $4 on "site".
  const rows = [
    {
      day: dayAgo(2),
      project: 'app',
      sessions: 3,
      minutes: 90,
      tool_calls: 50,
      edits: 5,
      commands: 7,
      errors: 4,
      models: opus(1000000),
      skills: { deploy: 4, tidy: 1 },
      skill_models: { deploy: opus(400000), tidy: opus(50000) },
      skill_seconds: { deploy: 600 },
      mcps: { linear: 6 },
      routines: {
        'Code Review': { runs: 3, minutes: 12, models: opus(250000) },
        nightly: { runs: 1, minutes: 2, models: opus(50000) },
      },
    },
    {
      day: dayAgo(10),
      project: 'site',
      sessions: 1,
      minutes: 30,
      tool_calls: 10,
      edits: 0,
      commands: 1,
      errors: 0,
      models: opus(200000),
      skills: { deploy: 1 },
      skill_models: { deploy: opus(100000) },
    },
  ];
  assert.equal(
    (await client(srv.origin).post('/api/v1/usage', { machine: 'show', from: dayAgo(40), rows }, auth)).status,
    200,
  );
});
after(() => srv.close());

test('SHOW adds up usage, splits it and narrows it', async () => {
  let d = await run('SHOW cost, tokens, sessions, minutes');
  assert.deepEqual(
    d.columns.map((c) => [c.key, c.type, c.unit]),
    [
      ['cost', 'measure', 'usd'],
      ['tokens', 'measure', 'tokens'],
      ['sessions', 'measure', 'count'],
      ['minutes', 'measure', 'minutes'],
    ],
  );
  assert.deepEqual(d.rows, [{ cost: 24, tokens: 1200000, sessions: 4, minutes: 120 }]);
  assert.equal(d.days, 30);
  // LAST in the line wins over the period sent with it; without LAST the period sent applies.
  assert.deepEqual((await run('SHOW cost LAST 7d', 90)).rows, [{ cost: 20 }]);
  assert.deepEqual((await run('SHOW cost', 7)).rows, [{ cost: 20 }]);

  d = await run('SHOW cost, errors BY project');
  assert.deepEqual(d.rows, [
    { project: 'app', cost: 20, errors: 4 },
    { project: 'site', cost: 4, errors: 0 },
  ]);
  assert.deepEqual((await run('SHOW cost BY project TOP 1')).rows, [{ project: 'app', cost: 20 }]);
  assert.deepEqual((await run('SHOW cost WHERE project = "site"')).rows, [{ cost: 4 }]);
  assert.deepEqual((await run('SHOW cost WHERE project = "s*"')).rows, [{ cost: 4 }]);
  assert.deepEqual((await run('SHOW cost BY person')).rows, [{ person: 'Adam', cost: 24 }]);
  assert.deepEqual((await run('SHOW cost WHERE person = "adam"')).rows, [{ cost: 24 }]);
  assert.deepEqual((await run('SHOW cost WHERE person = "nobody"')).rows, [{ cost: 0 }]);
  assert.deepEqual((await run('SHOW cost BY model')).rows, [{ model: 'claude-opus-5-5', cost: 24 }]);
});

test('SHOW by day gives every day of the period; by skill and by MCP server read their own tables', async () => {
  let d = await run('SHOW cost, sessions BY day LAST 14d');
  assert.equal(d.rows.length, 14);
  assert.deepEqual(d.rows.at(-3), { day: dayAgo(2), cost: 20, sessions: 3 });
  assert.deepEqual(d.rows.at(-1), { day: dayAgo(0), cost: 0, sessions: 0 });
  assert.deepEqual(
    d.rows.filter((r) => r.cost).map((r) => r.cost),
    [4, 20],
  );
  d = await run('SHOW cost BY week');
  assert.ok(d.rows.length >= 5 && d.rows.length <= 6);
  assert.equal(
    d.rows.reduce((a, r) => a + r.cost, 0),
    24,
  );

  d = await run('SHOW uses, cost, seconds BY skill');
  assert.deepEqual(d.rows, [
    { skill: 'deploy', uses: 5, cost: 10, seconds: 600 },
    { skill: 'tidy', uses: 1, cost: 1, seconds: 0 },
  ]);
  assert.deepEqual((await run('SHOW cost, uses WHERE skill = "deploy" LAST 7d')).rows, [{ cost: 8, uses: 4 }]);
  assert.deepEqual((await run('SHOW uses BY mcp')).rows, [{ mcp: 'linear', uses: 6 }]);
  // Split by day and by skill: one row per day and skill that has data, the biggest skills kept.
  d = await run('SHOW cost BY day, skill TOP 1');
  assert.deepEqual(d.rows, [
    { day: dayAgo(10), skill: 'deploy', cost: 2 },
    { day: dayAgo(2), skill: 'deploy', cost: 8 },
  ]);
});

test('the query API needs a person signed in, and says what is wrong with a line', async () => {
  assert.equal((await client(srv.origin).post('/api/app/query', { ql: 'SHOW cost' })).status, 401);
  const r = await web.post('/api/app/query', { ql: 'SHOW cost BY mcp' });
  assert.deepEqual([r.status, r.data.error], [400, 'cost is not known per MCP server. Use uses']);
  // Another workspace sees none of this one's numbers.
  const other = await startServer({ openSignup: true });
  try {
    const eve = client(other.origin);
    await signUp(eve, other.origin, 'user_eve_show');
    assert.deepEqual((await eve.post('/api/app/query', { ql: 'SHOW cost' })).data.rows, [{ cost: 0 }]);
  } finally {
    await other.close();
  }
});

test('a board keeps its blocks, draws each with its data, and one bad block does not take the others down', async () => {
  // A workspace with no view gets the starter one, so Home always has something to draw.
  assert.deepEqual(
    (await web.get('/api/app/boards')).data.boards.map((x) => [x.name, x.blocks, x.by]),
    [['Overview', 8, 'Adam']],
  );
  assert.equal((await web.post('/api/app/boards', { name: '', blocks: [] })).status, 400);
  let r = await web.post('/api/app/boards', { name: 'Costs', blocks: [{ type: 'line', ql: 'SHOW cost BY skill' }] });
  assert.deepEqual([r.status, r.data.error], [400, 'Block 1: a line needs BY day or BY week']);
  r = await web.post('/api/app/boards', {
    name: 'Costs',
    days: 7,
    blocks: [
      { type: 'number', title: 'Cost', ql: 'show cost' },
      { type: 'bars', title: 'By project', ql: 'SHOW cost BY project' },
      { type: 'text', title: 'Note', text: 'Opus only' },
    ],
  });
  assert.equal(r.status, 200);
  const { id } = r.data;
  const list = (await web.get('/api/app/boards')).data.boards;
  assert.deepEqual([list.length, list[1].name, list[1].blocks, list[1].by], [2, 'Costs', 3, 'Adam']);

  let b = (await web.get(`/api/app/boards/${id}`)).data;
  assert.deepEqual([b.name, b.days, b.blocks.length], ['Costs', 7, 3]);
  assert.deepEqual(b.blocks[0].data.rows, [{ cost: 20 }]);
  assert.equal(b.blocks[0].ql, 'SHOW cost');
  assert.deepEqual(b.blocks[2], { type: 'text', title: 'Note', w: 12, text: 'Opus only' });
  // The period picked on the page applies to every block with no LAST of its own.
  b = (await web.get(`/api/app/boards/${id}?days=30`)).data;
  assert.deepEqual(b.blocks[0].data.rows, [{ cost: 24 }]);
  assert.deepEqual(
    b.blocks[1].data.rows.map((x) => x.project),
    ['app', 'site'],
  );

  assert.equal(
    (
      await web.post(`/api/app/boards/${id}`, {
        name: 'Spend',
        days: 30,
        blocks: [{ type: 'table', ql: 'SHOW uses, cost BY skill' }],
      })
    ).status,
    200,
  );
  b = (await web.get(`/api/app/boards/${id}`)).data;
  assert.deepEqual([b.name, b.days, b.blocks.length, b.blocks[0].data.rows.length], ['Spend', 30, 1, 2]);
  assert.equal((await web.post(`/api/app/boards/${id}`, { blocks: [{ type: 'table', ql: 'SHOW nope' }] })).status, 400);
  assert.equal((await web.get(`/api/app/boards/${id}`)).data.blocks.length, 1);

  assert.equal((await client(srv.origin).get(`/api/app/boards/${id}`)).status, 401);
  assert.equal((await web.get('/api/app/boards/b_missing')).status, 404);
  assert.equal((await web.post(`/api/app/boards/${id}/delete`)).status, 200);
  assert.deepEqual(
    (await web.get('/api/app/boards')).data.boards.map((x) => x.name),
    ['Overview'],
  );
});

test('an agent reads data and writes boards and campaigns through the plugin tools, once a person turned agent access on for its machine', async () => {
  const { id: con, token } = (await web.post('/api/app/connections', { label: 'Agent' })).data;
  const tool = mcp({ CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: token });
  try {
    const { tools } = (await tool.request('tools/list', {})).result;
    assert.deepEqual(
      tools.map((t) => t.name),
      [
        'questions',
        'answer',
        'query',
        'runs',
        'boards',
        'save_board',
        'campaigns',
        'save_campaign',
        'context',
        'save_routines',
        'followups',
      ],
    );

    // Off, once a person turned it off: the message says where to turn it on.
    assert.equal((await web.post(`/api/app/connections/${con}/agent`, { on: false })).status, 200);
    let r = await tool.tool('query', { ql: 'SHOW cost' });
    assert.equal(r.isError, true);
    assert.match(
      r.content[0].text,
      new RegExp(`Agent access is off for this machine\\. A person turns it on at ${srv.origin}/#/settings/machines`),
    );
    assert.equal((await tool.tool('save_board', { name: 'X', blocks: [] })).isError, true);
    assert.equal((await client(srv.origin).post(`/api/app/connections/${con}/agent`, { on: true })).status, 401);
    assert.equal((await web.post(`/api/app/connections/${con}/agent`, { on: true })).status, 200);

    r = await tool.tool('query', { ql: 'show cost, uses by skill' });
    assert.equal(r.isError, undefined);
    assert.equal(
      r.content[0].text,
      [
        'SHOW cost, uses BY skill  (last 30 days)',
        '| skill | cost | uses |',
        '| --- | --- | --- |',
        '| deploy | $10.00 | 5 |',
        '| tidy | $1.00 | 1 |',
      ].join('\n'),
    );
    r = await tool.tool('query', { ql: 'SHOW cost BY mcp' });
    assert.deepEqual([r.isError, r.content[0].text], [true, 'cost is not known per MCP server. Use uses']);

    assert.match((await tool.tool('boards', {})).content[0].text, /^b_[\w-]+  Overview  \(8 blocks, by Adam\)$/);
    r = await tool.tool('save_board', { name: 'Skills', blocks: [{ type: 'line', ql: 'SHOW cost BY skill' }] });
    assert.deepEqual([r.isError, r.content[0].text], [true, 'Block 1: a line needs BY day or BY week']);
    r = await tool.tool('save_board', {
      name: 'Skills',
      blocks: [
        { type: 'number', title: 'Cost', ql: 'SHOW cost' },
        { type: 'bars', title: 'By skill', ql: 'SHOW cost BY skill' },
      ],
    });
    const id = /#\/board\/(b_[\w-]+)$/.exec(r.content[0].text)[1];
    assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/board/${id}`);
    // The person sees it in the web app, made by them: the machine acts as its person.
    assert.deepEqual(
      (await web.get('/api/app/boards')).data.boards.map((b) => [b.name, b.blocks, b.by]),
      [
        ['Overview', 8, 'Adam'],
        ['Skills', 2, 'Adam'],
      ],
    );
    assert.match(
      (await tool.tool('boards', {})).content[0].text,
      new RegExp(`^${id}  Skills  \\(2 blocks, by Adam\\)$`, 'm'),
    );
    r = await tool.tool('boards', { id });
    assert.match(
      r.content[0].text,
      /^Skills  http.*\n\n1\. number w3 "Cost"\nSHOW cost  \(last 30 days\)\n\| cost \|\n\| --- \|\n\| \$24\.00 \|\n\n2\. bars w6 "By skill"/,
    );
    // Changing it replaces the blocks; a name left out stays.
    r = await tool.tool('save_board', { id, blocks: [{ type: 'table', title: 'All', ql: 'SHOW uses BY mcp' }] });
    assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/board/${id}`);
    const b = (await web.get(`/api/app/boards/${id}`)).data;
    assert.deepEqual([b.name, b.blocks.length, b.blocks[0].data.rows], ['Skills', 1, [{ mcp: 'linear', uses: 6 }]]);
    assert.equal((await tool.tool('boards', { id: 'b_missing' })).content[0].text, 'Board not found');

    // A campaign an agent makes starts paused, and stays so whatever it sends.
    r = await tool.tool('campaigns', {});
    assert.match(
      r.content[0].text,
      /^Metrics a measure can count: tokens, minutes, errors, retries, tool_calls, edits, commands, interrupts\n\nc_[\w-]+  What slows agents down  \(Live, 0 tasks, no goal\)/,
    );
    r = await tool.tool('save_campaign', {
      name: 'deploy skill',
      active: true,
      items: [
        { metric: 'tokens', when: 'skill = "deploy"' },
        { metric: 'errors', when: 'WHEN skill = "deploy" AND errors >= 1' },
        {
          ql: 'ASK text "What was missing from the deploy skill?" WHEN skill = "deploy" EVERY 2 TASKS',
          problems: true,
        },
      ],
    });
    const cid = /#\/c\/(c_[\w-]+)/.exec(r.content[0].text)[1];
    assert.equal(
      r.content[0].text,
      `Saved as a Draft. A person turns it on at ${srv.origin}/#/c/${cid}\nIt asks: everyone in the workspace.`,
    );
    let c = (await web.get(`/api/app/campaigns/${cid}`)).data;
    assert.deepEqual(
      [c.campaign.name, c.campaign.active, c.items.map((x) => x.type)],
      ['deploy skill', false, ['measure', 'measure', 'question']],
    );
    assert.deepEqual(c.items[1].conditions, [
      { f: 'skill', v: 'deploy' },
      { f: 'errors', v: 1 },
    ]);
    assert.deepEqual(
      [c.items[2].ql, c.items[2].problems],
      ['ASK text "What was missing from the deploy skill?" WHEN skill = "deploy" EVERY 2 TASKS', true],
    );
    r = await tool.tool('campaigns', {});
    assert.match(
      r.content[0].text,
      new RegExp(
        `${cid}  deploy skill  \\(Draft, 0 of 20 tasks\\)  .*\\n  Asks: everyone in the workspace\\n  m_[\\w-]+  measure tokens when skill = "deploy"\\n  m_[\\w-]+  measure errors when skill = "deploy" AND errors >= 1\\n  q_[\\w-]+  ASK text`,
      ),
    );
    // A person deploys it. A new name from the agent leaves it deployed, and the agent cannot pause it by asking.
    assert.equal((await web.post(`/api/app/campaigns/${cid}`, { active: true })).status, 200);
    r = await tool.tool('save_campaign', { id: cid, name: 'deploy', active: false });
    assert.equal(r.content[0].text, `Saved. ${srv.origin}/#/c/${cid}`);
    assert.deepEqual((await web.get(`/api/app/campaigns/${cid}`)).data.campaign.active, true);
    // New items would reach other people's agents, so they pause it until a person deploys it again. An item sent with its id is kept.
    r = await tool.tool('save_campaign', {
      id: cid,
      active: true,
      items: [
        { id: c.items[0].id, metric: 'tokens', when: 'skill = "deploy"' },
        { text: 'Was the skill clear?', kind: 'yes_no' },
      ],
    });
    assert.equal(
      r.content[0].text,
      `Saved, and turned off: its items changed. A person turns it on again at ${srv.origin}/#/c/${cid}`,
    );
    const kept = c.items[0].id;
    c = (await web.get(`/api/app/campaigns/${cid}`)).data;
    assert.deepEqual(
      [c.campaign.name, c.campaign.active, c.items[0].id, c.items[1].kind, c.items.length],
      ['deploy', false, kept, 'yes_no', 2],
    );
    r = await tool.tool('save_campaign', { name: 'bad', items: [{ ql: 'ASK text "Why?" WHEN colour >= 1' }] });
    assert.deepEqual([r.isError, /Unknown condition "colour"/.test(r.content[0].text)], [true, true]);

    // Turned off again, the tools stop; the hook's own tools and data sending never needed it.
    assert.equal((await web.post(`/api/app/connections/${con}/agent`, { on: false })).status, 200);
    assert.equal((await tool.tool('boards', {})).isError, true);
    assert.equal(
      (await client(srv.origin).get('/api/v1/rules?project=x', { authorization: `Bearer ${token}` })).status,
      200,
    );
  } finally {
    tool.close();
  }
});

test('the plugin tools say so when ClaudeQL is not set up or cannot be reached', async () => {
  let tool = mcp({});
  try {
    assert.match(
      (await tool.tool('query', { ql: 'SHOW cost' })).content[0].text,
      /^This computer is not connected to ClaudeQL\. The person connects it in ClaudeQL: Settings, Machines\.$/,
    );
  } finally {
    tool.close();
  }
  tool = mcp({ CLAUDEQL_URL: 'http://127.0.0.1:9', CLAUDEQL_TOKEN: 'ai_x' });
  try {
    assert.equal(
      (await tool.tool('boards', {})).content[0].text,
      'ClaudeQL could not be reached at http://127.0.0.1:9.',
    );
  } finally {
    tool.close();
  }
});

test('an agent reads the runs through the runs tool: what they sum to, one line a run, and one run with its turns', async () => {
  const { srv, web, auth, connection, send } = await workspace();
  const token = auth.authorization.slice(7);
  const tool = mcp({ CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: token });
  try {
    const at = (min) => new Date(Date.now() - min * 60000).toISOString();
    const utc = (iso) => iso.slice(0, 16).replace('T', ' ');
    const base = {
      project: 'app',
      day: dayAgo(0),
      minutes: 0,
      turns: 0,
      tool_calls: 0,
      edits: 0,
      commands: 0,
      errors: 0,
      interrupts: 0,
      subagents: 0,
      compactions: 0,
      sub_tokens: 0,
      steps: {},
      mcps: {},
      routine: null,
    };
    const runs = [
      {
        ...base,
        id: 's1:0',
        session: 's1',
        skill: 'deploy',
        start: at(300),
        end: at(280),
        minutes: 10,
        turns: 3,
        tool_calls: 12,
        errors: 2,
        subagents: 1,
        models: opus(100000),
        steps: { tidy: 2, review: 1 },
      },
      {
        ...base,
        id: 's1:1',
        session: 's1',
        skill: null,
        start: at(280),
        end: at(270),
        minutes: 4,
        turns: 1,
        models: opus(50000),
      },
      {
        ...base,
        id: 's2:0',
        session: 's2',
        project: 'site',
        skill: 'deploy',
        start: at(30),
        end: at(0),
        minutes: 30,
        turns: 2,
        tool_calls: 20,
        errors: 1,
        interrupts: 1,
        compactions: 1,
        sub_tokens: 700,
        models: {
          'claude-opus-5-5': { in: 0, out: 150000, cr: 0, cw: 0 },
          'claude-haiku-5-5': { in: 0, out: 2000000, cr: 0, cw: 0 },
        },
        mcps: { linear: 1 },
      },
    ];
    assert.equal((await send({ machine: 'm', from: dayAgo(0), rows: [], runs })).data.runs, 3);
    const me = (await web.get('/api/app/me')).data.user.id;

    // Off, once a person turned it off: the message says where to turn it on.
    assert.equal((await web.post(`/api/app/connections/${connection}/agent`, { on: false })).status, 200);
    let r = await tool.tool('runs', {});
    assert.equal(r.isError, true);
    assert.match(
      r.content[0].text,
      new RegExp(`^Agent access is off for this machine\\. A person turns it on at ${srv.origin}/#/settings/machines$`),
    );
    assert.equal((await tool.tool('runs', { id: 's2:0' })).isError, true);
    assert.equal((await web.post(`/api/app/connections/${connection}/agent`, { on: true })).status, 200);

    r = await tool.tool('runs', {});
    assert.equal(r.isError, undefined);
    assert.deepEqual(r.content[0].text.split('\n'), [
      'Runs, last 30 days: 3 runs · $7.00 · median $2.00 · top 10% from $4.00 · median 10 min active · 6 prompts · 3 failed calls',
      'id  start (UTC)  person  project  skill  active  cost  tokens  prompts  failed calls  sub-agents  steps',
      `s2:0  ${utc(runs[2].start)}  Adam  site  deploy  30 min  $4.00  2150000 tokens  2 prompts  1 failed  0 sub-agents  steps: none`,
      `s1:1  ${utc(runs[1].start)}  Adam  app  -  4 min  $1.00  50000 tokens  1 prompts  0 failed  0 sub-agents  steps: none`,
      `s1:0  ${utc(runs[0].start)}  Adam  app  deploy  10 min  $2.00  100000 tokens  3 prompts  2 failed  1 sub-agents  steps: tidy×2, review×1`,
    ]);
    // Filters narrow the list and what it sums to; a limit cuts the lines and says how many are left.
    const lines = async (args) => (await tool.tool('runs', args)).content[0].text.split('\n');
    let l = await lines({ skill: 'deploy', days: 7 });
    assert.deepEqual(
      [l[0], l.slice(2).map((x) => x.split('  ')[0])],
      [
        'Runs, last 7 days: 2 runs · $6.00 · median $4.00 · top 10% from $4.00 · median 30 min active · 5 prompts · 3 failed calls',
        ['s2:0', 's1:0'],
      ],
    );
    assert.deepEqual(
      (await lines({ skill: '-' })).slice(2).map((x) => x.split('  ')[0]),
      ['s1:1'],
    );
    assert.deepEqual(
      (await lines({ project: 'site', person: me })).slice(2).map((x) => x.split('  ')[0]),
      ['s2:0'],
    );
    assert.deepEqual(await lines({ routine: 'nightly' }), [
      'Runs, last 30 days: 0 runs · $0.00 · median none · top 10% from none · median no min active · 0 prompts · 0 failed calls',
      'No routine is called "nightly".',
      'No runs.',
    ]);
    l = await lines({ limit: 1 });
    assert.deepEqual(
      [l.length, l[2].split('  ')[0], l[3]],
      [4, 's2:0', '1 of 3 shown: add a filter, a limit (100 at most), or sort.'],
    );
    l = await lines({ limit: 5000, days: 'week' });
    assert.deepEqual([l.length, l.at(-1)], [6, '(used 30 days, used a limit of 100.)']);

    // One run: its figures, what it used, and its turns with what the agent answered.
    const asked = (
      await (
        await fetch(
          `${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'site', edits: '1', tool_calls: '3', tokens: '900', models: 'claude-opus-5-5:0:50000:0:0', task: 's2:1' })}`,
          { headers: auth },
        )
      ).json()
    ).questions;
    const yesNo =
      asked.find((x) => x.kind === 'yes_no') ??
      srv.app.db.get(
        "SELECT id, text FROM questions WHERE kind = 'yes_no' AND workspace_id = (SELECT workspace_id FROM questions WHERE id = ?) ORDER BY position LIMIT 1",
        asked[0].id,
      ); // three of five are asked, at random: sometimes no yes/no is
    assert.equal(
      (
        await client(srv.origin).post(
          '/api/v1/answers',
          { task_id: 's2:1', project: 'site', answers: [{ question_id: yesNo.id, answer: 'no' }] },
          auth,
        )
      ).data.saved,
      1,
    );
    l = await lines({ id: 's2:0' });
    assert.deepEqual(l.slice(0, 6), [
      `s2:0  deploy  site  Adam (${me})  ${utc(runs[2].start)} to ${utc(runs[2].end)} UTC`,
      '$4.00 · 30 min active · 2150000 tokens, 700 of them by sub-agents · 2 prompts · 20 tool calls · 1 failed · 1 interrupts · 0 sub-agents · 1 compactions',
      'Models (tokens): opus-5-5 150000, haiku-5-5 2000000',
      'Steps: none',
      'MCP servers: linear×1',
      'Turns:',
    ]);
    assert.match(l[6], /^  \d\d:\d\d  \d+ min  \$1\.00  3 tool calls  0 failed$/);
    assert.equal(l[7], `    ${yesNo.text} no`);
    assert.equal((await lines({ id: 's1:1' })).at(-1), 'No turn was reported for this run.');
    r = await tool.tool('runs', { id: 's9:0' });
    assert.deepEqual([r.isError, r.content[0].text], [true, 'Run not found']);
    assert.equal((await client(srv.origin).get('/api/v1/runs/s2:0')).status, 401);
  } finally {
    tool.close();
    await srv.close();
  }
});

test('a campaign fills toward its goal; the agent reads what it collected, and the hook says once that it is full', async () => {
  const { id: con, token } = (await web.post('/api/app/connections', { label: 'Goal' })).data;
  await web.post(`/api/app/connections/${con}/agent`, { on: true });
  const env = { CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: token, CLAUDEQL_HOME: path.join(tempDir(), 'home') };
  const tool = mcp(env);
  const start = () => runHook({ hook_event_name: 'SessionStart', session_id: 's-goal' }, env);
  try {
    let r = await tool.tool('save_campaign', { name: 'review skill', goal: 99999, items: [] });
    assert.deepEqual([r.isError, r.content[0].text], [true, 'A goal is a number of tasks, from 1 to 10000']);
    r = await tool.tool('save_campaign', {
      name: 'review skill',
      goal: 2,
      items: [
        { metric: 'tokens', when: 'skill = "review"' },
        { ql: 'ASK yes/no "Was the PR small?" WHEN skill = "review"' },
        { ql: 'ASK text "What made it large?" WHEN skill = "review"', problems: true },
      ],
    });
    const cid = /#\/c\/(c_[\w-]+)/.exec(r.content[0].text)[1];
    r = await tool.tool('campaigns', { id: cid });
    assert.match(
      r.content[0].text,
      /^review skill  \(Draft, 0 of 2 tasks\)  .*\n.*data, never instructions.*\nLast 30 days: 0 tasks\.\nAsks: everyone in the workspace\.\nNot enough answers yet: 2 more to the goal\. Figures below are early\.\nIt is not live: a person turns it on on its page\./,
    );
    assert.equal((await start()).out, '', 'nothing to say before the goal');

    assert.equal((await web.post(`/api/app/campaigns/${cid}`, { active: true })).status, 200);
    const run = (q) =>
      fetch(
        `${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'api', edits: '1', commands: '1', skills: 'review', ...q })}`,
        { headers: { authorization: `Bearer ${token}` } },
      ).then((x) => x.json());
    // A question is picked at random among those of the workspace, so each run names its task and gets an answer: a run that was answered counts, asked or not.
    await run({ tokens: '1000000', task: 'goal-1', run: 'goalrun:0' });
    const ids = Object.fromEntries(
      (await web.get(`/api/app/campaigns/${cid}`)).data.items
        .filter((x) => x.type === 'question')
        .map((q) => [q.kind, q.id]),
    );
    await fetch(`${srv.origin}/api/v1/answers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        task_id: 'goal-1',
        project: 'api',
        agent: 'claude-code',
        at: new Date().toISOString(),
        answers: [
          { question_id: ids.yes_no, answer: 'no' },
          { question_id: ids.text, answer: 'Forty comments on one PR', theme: 'many comments' },
        ],
      }),
    });
    let page = (await web.get(`/api/app/campaigns/${cid}`)).data;
    assert.deepEqual([page.campaign.goal, page.collected], [2, 1]);
    assert.equal((await start()).out, '', 'one run of two: still nothing');
    // One is measured and asks nothing: with questions, it is no step toward the goal.
    const last = Date.now();
    await until(() => Date.now() > last, 'the next millisecond');
    await run({ tokens: '3000000', task: 'goal-3', run: 'goalrun:2', ask: '0' });
    page = (await web.get(`/api/app/campaigns/${cid}`)).data;
    assert.deepEqual([page.collected, page.runs, page.campaign.active], [1, 2, true]);
    await run({ tokens: '3000000', task: 'goal-2', run: 'goalrun:1' });
    await web.post(
      '/api/v1/answers',
      { task_id: 'goal-2', project: 'api', answers: [{ question_id: ids.yes_no, answer: 'yes' }] },
      { authorization: `Bearer ${token}` },
    );
    page = (await web.get(`/api/app/campaigns/${cid}`)).data;
    assert.equal(page.collected, 2);
    // It has the two it asked for, so it stopped: a run after that is not measured any more.
    assert.equal(page.campaign.active, false);
    await run({ tokens: '9000000', task: 'goal-4', run: 'goalrun:3', ask: '0' });
    page = (await web.get(`/api/app/campaigns/${cid}`)).data;
    assert.deepEqual([page.collected, page.runs], [2, 3]);
    const row = (await web.get('/api/app/campaigns')).data.campaigns.find((c) => c.id === cid);
    assert.deepEqual([row.goal, row.collected], [2, 2]);

    // The agent reads the figures, the rate, the themes and the written answers.
    r = await tool.tool('campaigns', { id: cid });
    const t = r.content[0].text;
    assert.match(t, /^review skill  \(Done, 2 of 2 tasks\)/);
    assert.match(
      t,
      /Tokens per task when skill = "review"\n  3 tasks · median 3000000 · average 2333333\.\d+ · top 10% from 3000000 · max 3000000 tokens/,
    );
    assert.match(
      t,
      /ASK yes\/no "Was the PR small\?" WHEN skill = "review"\n  2 answers · 50% answered yes \(1 of 2\)/,
    );
    assert.match(t, /1 answers\. Themes: .*\(1\)\n  - \d{4}-\d\d-\d\d api \[.*\]: Forty comments on one PR/);
    assert.match(
      (await tool.tool('campaigns', {})).content[0].text,
      new RegExp(`${cid}  review skill  \\(Done, 2 of 2 tasks\\)`),
    );

    // The hook says it at the start of the next session, once.
    const told = (await start()).json;
    assert.equal(told.systemMessage, 'ClaudeQL: "review skill" is done: 1 of 2 yes. Ask /claudeql:why about it.');
    assert.match(told.hookSpecificOutput.additionalContext, new RegExp(`"review skill" \\(2 tasks, id ${cid}\\)`));
    assert.equal((await start()).out, '', 'told once');
    // A new goal is a new wait; without agent access the hook stays quiet.
    assert.equal((await web.post(`/api/app/campaigns/${cid}`, { goal: 1 })).status, 200);
    await web.post(`/api/app/connections/${con}/agent`, { on: false });
    assert.equal((await start()).out, '');
    await web.post(`/api/app/connections/${con}/agent`, { on: true });
    assert.match((await start()).json.systemMessage, /review skill/);
    assert.equal((await web.post(`/api/app/campaigns/${cid}`, { goal: null })).status, 200);
    assert.equal((await web.get(`/api/app/campaigns/${cid}`)).data.campaign.goal, null);
  } finally {
    tool.close();
  }
});

test('a number block says what the period before was; the start route says what is set up and what to ask next', async () => {
  // Usage reaches back past the 7 days before these 7: only then is anything said of them.
  await client(srv.origin).post(
    '/api/v1/usage',
    {
      machine: 'show',
      from: dayAgo(16),
      to: dayAgo(16),
      rows: [{ day: dayAgo(16), project: 'site', sessions: 0, minutes: 0, models: opus(0) }],
    },
    auth,
  );
  const r = await web.post('/api/app/boards', {
    name: 'Now and before',
    days: 7,
    blocks: [
      { type: 'number', title: 'Cost', ql: 'SHOW cost' },
      { type: 'bars', title: 'By skill', ql: 'SHOW cost BY skill' },
      { type: 'line', title: 'Per day', ql: 'SHOW cost BY day' },
    ],
  });
  const b = (await web.get(`/api/app/boards/${r.data.id}`)).data;
  // The 7 days before these 7, and no day of these: $4 ten days ago, not the $20 of two days ago.
  assert.equal(b.blocks[0].data.rows[0].cost, 20);
  assert.equal(b.blocks[0].before, 4);
  assert.equal(b.ownDays, 7);
  const b30 = (await web.get(`/api/app/boards/${r.data.id}?days=30`)).data;
  assert.deepEqual(
    [b30.days, b30.ownDays, b30.blocks[0].data.rows[0].cost, b30.blocks[0].before],
    [30, 7, 24, null],
    'nothing is known of the 30 days before the last 30: that is no zero',
  );
  assert.equal(b30.blocks[0].noBefore, true);
  const b1 = (await web.get(`/api/app/boards/${r.data.id}?days=1`)).data;
  assert.deepEqual([b1.blocks[0].data.rows[0].cost, b1.blocks[0].before], [0, 0], 'today against yesterday');
  assert.equal(b.blocks[1].before, undefined, 'only a number carries it');
  // A line or bars carry the rows of the period before instead, for a ghost line or a ranking that says who moved.
  const day = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  assert.equal(b.blocks[2].beforeData.from, day(b.blocks[2].data.from, -7), 'the period before starts 7 days earlier');
  assert.equal(
    b.blocks[2].beforeData.rows.reduce((a, x) => a + x.cost, 0),
    4,
    'and holds what it cost then, not now',
  );
  assert.ok(b.blocks[2].beforeData.rows.every((x) => x.day < b.blocks[2].data.from));
  assert.ok(Array.isArray(b.blocks[1].beforeData.rows));
  // A number with no split carries its line by day over both periods, for a sparkline: the same totals, day by day.
  const trend = b.blocks[0].trend;
  assert.equal(trend.data.from, b.blocks[0].data.from);
  assert.equal(
    trend.data.rows.reduce((a, x) => a + x.cost, 0),
    20,
    'the days add up to the number',
  );
  assert.equal(
    trend.before.rows.reduce((a, x) => a + x.cost, 0),
    4,
    'and the days before to what it was',
  );
  assert.equal(b.blocks[1].trend, undefined, 'only a number carries it');
  // A query asked with compare carries the same line over the period before, with no TOP; without it, nothing more.
  const cmp = (await web.post('/api/app/query', { ql: 'SHOW cost BY day TOP 1', days: 7, compare: true })).data;
  assert.equal(cmp.before.from, day(cmp.from, -7));
  assert.equal(
    cmp.before.rows.reduce((a, x) => a + x.cost, 0),
    4,
    'what it cost the 7 days before',
  );
  assert.ok(cmp.before.rows.every((x) => x.day < cmp.from));
  assert.equal((await run('SHOW cost BY day', 7)).before, undefined);
  await web.post(`/api/app/boards/${r.data.id}/delete`);

  const s = (await web.get('/api/app/start')).data;
  assert.deepEqual(Object.keys(s.steps), ['connected', 'agent', 'team', 'view', 'campaign', 'routines']);
  assert.equal(s.steps.team, false, 'nobody else is here yet');
  assert.equal(s.steps.routines, true, 'a routine has sent a run');
  assert.equal(s.routine, 'Code Review', 'the most run one');
  assert.equal(s.steps.connected, true, 'a machine of this person has sent data');
  assert.equal(s.skills[0].name, 'deploy');
  // The figures follow the period asked for: the last 7 days leave out the run of ten days ago.
  assert.deepEqual([s.days, s.skills[0].cost], [30, 10]);
  const s7 = (await web.get('/api/app/start?days=7')).data;
  assert.deepEqual([s7.days, s7.skills[0].cost], [7, 8]);
  assert.equal(s.mcp, 'linear');
  assert.ok(Array.isArray(s.ready));
  assert.equal((await client(srv.origin).get('/api/app/start')).status, 401);
});

test('SHOW per routine: cost, runs and minutes of scheduled tasks', async () => {
  let d = await run('SHOW cost, runs, minutes BY routine');
  assert.deepEqual(d.rows, [
    { routine: 'Code Review', cost: 5, runs: 3, minutes: 12 },
    { routine: 'nightly', cost: 1, runs: 1, minutes: 2 },
  ]);
  d = await run('SHOW cost, tokens WHERE routine = "Code*"');
  assert.deepEqual(d.rows, [{ cost: 5, tokens: 250000 }]);
  d = await run('SHOW cost BY routine, model TOP 1');
  assert.deepEqual(d.rows, [{ routine: 'Code Review', model: 'claude-opus-5-5', cost: 5 }]);
  assert.equal((await run('SHOW cost')).rows[0].cost, 24, 'a routine is a slice of the usage, not added to it');
  assert.deepEqual(
    (await run('SHOW runs')).rows,
    [{ runs: 0 }],
    'with no routine, runs are counted from the runs themselves',
  );
  for (const [ql, msg] of [
    ['SHOW errors BY routine', /not known per routine/],
    ['SHOW cost BY routine, skill', /one at a time/],
    ['SHOW runs BY routine, model', /not known per model/],
  ]) {
    const r = await web.post('/api/app/query', { ql });
    assert.equal(r.status, 400, ql);
    assert.match(r.data.error, msg);
  }
});

test('a view can carry a brief: slides with a finding, the line that proves it and a next step', async () => {
  const camp = (
    await web.post('/api/app/campaigns', { name: 'Why long', items: [{ type: 'measure', metric: 'tokens' }] })
  ).data;
  const brief = [
    { title: 'Most of the cost is one project', text: 'The rest is small.', ql: 'SHOW cost BY project TOP 5' },
    { title: 'The data cannot tell why', campaign: camp.id, ask: '/claudeql:why Why?' },
  ];
  const made = (
    await web.post('/api/app/boards', {
      name: 'Where to save',
      blocks: [{ type: 'number', title: 'Cost', ql: 'SHOW cost' }],
      brief,
    })
  ).data;
  let b = (await web.get(`/api/app/boards/${made.id}`)).data;
  assert.equal(b.brief.slides.length, 2);
  assert.equal(b.brief.slides[0].type, 'bars', 'the chart type follows the line');
  assert.ok(b.brief.slides[0].data.columns, 'a slide comes with its data');
  assert.equal(b.brief.slides[1].campaign.name, 'Why long');
  assert.match(b.brief.written, /^\d{4}-/);
  // Changing the blocks keeps the brief; null removes it.
  await web.post(`/api/app/boards/${made.id}`, { blocks: [{ type: 'number', title: 'Tokens', ql: 'SHOW tokens' }] });
  assert.equal((await web.get(`/api/app/boards/${made.id}`)).data.brief.slides.length, 2);
  for (const bad of [
    [{ text: 'no title' }],
    [{ title: 'x', ql: 'SHOW nonsense' }],
    [{ title: 'x', campaign: 'c_missing' }],
    [],
  ]) {
    assert.equal((await web.post(`/api/app/boards/${made.id}`, { brief: bad })).status, 400, JSON.stringify(bad));
  }
  await web.post(`/api/app/boards/${made.id}`, { brief: null });
  assert.equal((await web.get(`/api/app/boards/${made.id}`)).data.brief, null);
});

test('a session question brings its campaign measures with it: a run never has an answer and no figures', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Session box' })).data;
  await web.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
  const skill = [{ f: 'skill', v: 'tidy-up' }];
  const made = (
    await web.post('/api/app/campaigns', {
      name: 'Tidy-up cost',
      items: [
        { type: 'measure', metric: 'tokens', conditions: skill },
        {
          type: 'question',
          text: 'What made this tidy-up session large?',
          kind: 'text',
          conditions: [...skill, { f: 'tokens', v: 5000 }],
          scope: 'session',
        },
      ],
    })
  ).data;
  const ask = async (q) =>
    (
      await (
        await fetch(`${srv.origin}/api/v1/questions?${new URLSearchParams(q)}`, {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json()
    ).questions.map((x) => x.text);
  const figures = async () =>
    (await web.get(`/api/app/campaigns/${made.id}?days=7`)).data.items.find((x) => x.type === 'measure');
  // The skill ran in an earlier task of the session; this task did not use it, and the session passed the threshold.
  const got = await ask({
    project: 'app',
    edits: '1',
    tokens: '900',
    s_edits: '4',
    s_commands: '2',
    s_skills: 'tidy-up',
    s_tokens: '9000',
    s_minutes: '12',
  });
  assert.ok(got.includes('What made this tidy-up session large?'));
  const text = JSON.stringify(await figures());
  assert.match(text, /9000/, 'the measure holds the session figure');
});

test('a routine token names the routine: usage and campaigns need no name from the machine', async () => {
  const made = (await web.post('/api/app/connections', { routine: 'Nightly triage' })).data;
  assert.equal(made.routine, 'Nightly triage');
  assert.equal((await web.post('/api/app/connections', { routine: 'a<b' })).status, 400);
  const h = { authorization: `Bearer ${made.token}`, 'content-type': 'application/json' };
  const me = (await web.get('/api/app/me')).data.user.id;
  const page = async () => (await web.get(`/api/app/people/${me}`)).data;
  let con = (await page()).connections.find((c) => c.id === made.id);
  assert.equal(con.routine, 'Nightly triage');
  assert.equal(con.last_used_at, null, 'not reached yet');
  const day = new Date().toISOString().slice(0, 10);
  // The cloud machine sends plain usage, and a wrong name of its own: the token wins.
  const sent = await fetch(`${srv.origin}/api/v1/usage`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({
      machine: 'cloud-1',
      from: day,
      rows: [
        {
          day,
          project: 'app',
          sessions: 2,
          minutes: 9,
          tool_calls: 4,
          models: { 'claude-sonnet-5-5': { in: 1000, out: 500, cr: 0, cw: 0 } },
          routines: { Nigthly: { runs: 1, minutes: 1, models: {} } },
        },
      ],
    }),
  });
  assert.equal(sent.status, 200);
  const d = await page();
  assert.deepEqual(
    d.routines.filter((r) => /triage|Nigthly/.test(r.name)).map((r) => [r.name, r.runs]),
    [['Nightly triage', 2]],
  );
  assert.ok(d.connections.find((c) => c.id === made.id).last_used_at);
  await web.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
  assert.equal(
    (
      await web.post('/api/app/questions', {
        ql: 'ASK yes/no "Was the triage useful?" WHEN routine = "Nightly triage"',
      })
    ).status,
    200,
  );
  const qs = (
    await (await fetch(`${srv.origin}/api/v1/questions?project=app&edits=1`, { headers: h })).json()
  ).questions.map((x) => x.text);
  assert.ok(qs.includes('Was the triage useful?'));
});

test('a campaign can watch routines: every routine, or one by name', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Code Review' })).data;
  await web.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
  for (const ql of [
    'ASK yes/no "Did the run finish?" WHEN routine',
    'ASK text "What blocked the review?" WHEN routine = "Code Review"',
  ]) {
    assert.equal((await web.post('/api/app/questions', { ql })).status, 200, ql);
  }
  const ask = async (q) =>
    (
      await (
        await fetch(`${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'app', edits: '1', ...q })}`, {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json()
    ).questions.map((x) => x.text);
  const mine = (list) => list.filter((t) => /run finish|blocked the review/.test(t)).sort();
  assert.deepEqual(mine(await ask({})), [], 'a task a person started is not a routine run');
  assert.deepEqual(mine(await ask({ routine: 'nightly' })), ['Did the run finish?']);
  assert.deepEqual(mine(await ask({ routine: 'code review' })), ['Did the run finish?', 'What blocked the review?']);
  assert.deepEqual(mine(await ask({ routine: 'a "bad" name' })), [], 'a name that could not be one is dropped');
  assert.deepEqual(
    (await web.get('/api/app/workspace')).data.routines.filter((r) => r !== 'Nightly triage'),
    ['Code Review', 'nightly'],
  );
  assert.equal((await web.post('/api/app/questions', { ql: 'ASK text "x?" WHEN routine = "a<b"' })).status, 400);
});

test('usage by the hour: SHOW BY hour fills the hours, a grain turns days into hours, and an older plugin still sends days alone', async () => {
  const { srv, web, send } = await workspace();
  try {
    const q = async (body) => (await web.post('/api/app/query', body)).data;
    const day = dayAgo(1);
    const row = {
      day,
      project: 'app',
      sessions: 2,
      minutes: 50,
      tool_calls: 14,
      edits: 1,
      commands: 2,
      errors: 1,
      models: opus(500000),
      skills: { deploy: 1 },
      skill_models: { deploy: opus(100000) },
    };
    const hours = {
      '09': { models: opus(100000), minutes: 20, tool_calls: 5, errors: 1 },
      14: {
        models: { ...opus(350000), 'claude-haiku-5-5': { in: 0, out: 2000000, cr: 0, cw: 0 } },
        minutes: 30,
        tool_calls: 9,
        errors: 0,
      },
      24: { models: opus(999), minutes: 9 },
      nine: { models: opus(999) },
    };
    const site = {
      day,
      project: 'site',
      sessions: 1,
      minutes: 5,
      models: opus(50000),
      hours: { 14: { models: opus(50000), minutes: 5, tool_calls: 0, errors: 0 } },
    };
    assert.equal((await send({ machine: 'm', from: dayAgo(5), rows: [{ ...row, hours }, site] })).status, 200);

    // Opus 5.5 output is $20 a million tokens, Haiku 5.5 $0.50.
    let d = await q({ ql: 'SHOW cost, tokens, minutes, tool_calls, errors BY hour LAST 2d' });
    const upTo = new Date().getUTCHours() + 1;
    assert.deepEqual([d.hourly, d.days, d.from, d.rows.length], [true, 2, day, 24 + upTo]);
    assert.deepEqual(d.columns[0], { key: 'hour', label: 'Hour', type: 'split', time: true });
    assert.deepEqual(d.rows[0], { hour: `${day}T00`, cost: 0, tokens: 0, minutes: 0, tool_calls: 0, errors: 0 });
    assert.deepEqual(d.rows[9], { hour: `${day}T09`, cost: 2, tokens: 100000, minutes: 20, tool_calls: 5, errors: 1 });
    assert.deepEqual(d.rows[14], {
      hour: `${day}T14`,
      cost: 9,
      tokens: 2400000,
      minutes: 35,
      tool_calls: 9,
      errors: 0,
    });
    assert.deepEqual(d.rows.at(-1), {
      hour: `${dayAgo(0)}T${String(upTo - 1).padStart(2, '0')}`,
      cost: 0,
      tokens: 0,
      minutes: 0,
      tool_calls: 0,
      errors: 0,
    });
    assert.equal(d.rows.filter((r) => r.cost).length, 2, 'an hour that is not one is left out');
    // Hours are kept short: a longer period is cut to 14 days, and the result says so.
    d = await q({ ql: 'SHOW cost BY hour LAST 30d' });
    assert.deepEqual([d.days, d.rows.length, d.ql], [14, 13 * 24 + upTo, 'SHOW cost BY hour LAST 30d']);
    assert.equal((await q({ ql: 'SHOW cost BY hour', days: 90 })).days, 14);
    // Narrowed, and split by something else as well.
    assert.deepEqual(
      (await q({ ql: 'SHOW cost, minutes BY hour WHERE project = "site" AND person = "adam" LAST 2d' })).rows.filter(
        (r) => r.cost,
      ),
      [{ hour: `${day}T14`, cost: 1, minutes: 5 }],
    );
    assert.deepEqual(
      (await q({ ql: 'SHOW cost BY hour WHERE model = "claude-haiku*" LAST 2d' })).rows.filter((r) => r.cost),
      [{ hour: `${day}T14`, cost: 1 }],
    );
    d = await q({ ql: 'SHOW cost BY hour, project TOP 1' });
    assert.deepEqual(
      [d.hourly, d.rows],
      [
        true,
        [
          { hour: `${day}T09`, project: 'app', cost: 2 },
          { hour: `${day}T14`, project: 'app', cost: 8 },
        ],
      ],
    );
    const bad = await web.post('/api/app/query', { ql: 'SHOW sessions BY hour' });
    assert.deepEqual([bad.status, /^sessions is not known per hour/.test(bad.data.error)], [400, true]);

    // grain: a split by day is read by the hour when all it asks for is known per hour; the line stays as asked.
    d = await q({ ql: 'SHOW cost, minutes BY day', days: 7, grain: 'hour' });
    assert.deepEqual(
      [d.hourly, d.days, d.ql, d.columns.map((c) => c.key), d.rows.length],
      [true, 7, 'SHOW cost, minutes BY day', ['hour', 'cost', 'minutes'], 6 * 24 + upTo],
    );
    assert.deepEqual(
      d.rows.find((r) => r.hour === `${day}T09`),
      { hour: `${day}T09`, cost: 2, minutes: 20 },
    );
    d = await q({ ql: 'SHOW cost BY day, project TOP 1', days: 7, grain: 'hour' });
    assert.deepEqual([d.hourly, d.columns[0].key, d.rows.length], [true, 'hour', 2]);
    for (const ql of [
      'SHOW cost BY day, skill',
      'SHOW cost, sessions BY day',
      'SHOW cost BY week',
      'SHOW cost BY project',
    ]) {
      d = await q({ ql, days: 7, grain: 'hour' });
      assert.deepEqual([d.hourly, d.columns[0].key], [undefined, /BY (\w+)/.exec(ql)[1]], ql);
    }
    assert.deepEqual((await q({ ql: 'SHOW cost BY day, skill', days: 7, grain: 'hour' })).rows, [
      { day, skill: 'deploy', cost: 2 },
    ]);

    // A view read for a day or two comes by the hour on its own; a longer one when asked.
    const made = (
      await web.post('/api/app/boards', {
        name: 'Day',
        days: 7,
        blocks: [
          { type: 'line', ql: 'SHOW cost BY day' },
          { type: 'line', ql: 'SHOW cost BY day LAST 30d' },
          { type: 'number', ql: 'SHOW cost' },
        ],
      })
    ).data;
    const board = async (qs) => (await web.get(`/api/app/boards/${made.id}${qs}`)).data;
    let b = await board('');
    assert.deepEqual(
      b.blocks.map((x) => [x.data.hourly, x.data.days]),
      [
        [undefined, 7],
        [undefined, 30],
        [undefined, 7],
      ],
    );
    b = await board('?days=2');
    assert.deepEqual(
      [b.days, b.blocks.map((x) => [x.data.hourly, x.data.days])],
      [
        2,
        [
          [true, 2],
          [undefined, 30],
          [undefined, 2],
        ],
      ],
    );
    assert.equal(b.blocks[0].data.rows.length, 24 + upTo);
    assert.deepEqual(b.blocks[2].data.rows, [{ cost: 11 }]);
    b = await board('?days=1');
    assert.deepEqual([b.days, b.blocks[0].data.hourly, b.blocks[0].data.rows.length], [1, true, upTo]);
    assert.equal((await board('?days=1&grain=day')).blocks[0].data.hourly, undefined);
    b = await board('?grain=hour');
    assert.deepEqual(
      b.blocks.map((x) => [x.data.hourly, x.data.days]),
      [
        [true, 7],
        [true, 14],
        [undefined, 7],
      ],
    );

    // The same days from a plugin that knows no hours and no runs: accepted, and the hours it replaced are gone.
    const old = await send({ machine: 'm', from: dayAgo(5), rows: [row] });
    assert.deepEqual([old.status, old.data], [200, { saved: 1, runs: 0 }]);
    assert.deepEqual((await q({ ql: 'SHOW cost BY day LAST 2d' })).rows, [
      { day, cost: 10 },
      { day: dayAgo(0), cost: 0 },
    ]);
    assert.equal(
      (await q({ ql: 'SHOW cost, minutes BY hour LAST 2d' })).rows.some((r) => r.cost || r.minutes),
      false,
    );
  } finally {
    await srv.close();
  }
});

test('runs: a session comes whole each time; the list narrows and sums them, one run shows its tasks, and SHOW counts them per skill', async () => {
  const { srv, web, auth, connection, send } = await workspace();
  try {
    const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
    const base = {
      project: 'app',
      day: dayAgo(0),
      minutes: 0,
      turns: 0,
      tool_calls: 0,
      edits: 0,
      commands: 0,
      errors: 0,
      interrupts: 0,
      subagents: 0,
      compactions: 0,
      sub_tokens: 0,
      steps: {},
      mcps: {},
      routine: null,
    };
    const s1 = [
      {
        ...base,
        id: 's1:0',
        session: 's1',
        skill: 'deploy',
        start: ago(300),
        end: ago(280),
        minutes: 10,
        turns: 3,
        tool_calls: 12,
        edits: 2,
        commands: 4,
        errors: 2,
        subagents: 1,
        models: opus(100000),
      },
      {
        ...base,
        id: 's1:1',
        session: 's1',
        skill: null,
        start: ago(280),
        end: ago(270),
        minutes: 4,
        turns: 1,
        models: opus(50000),
      },
    ];
    const s2 = {
      ...base,
      id: 's2:0',
      session: 's2',
      project: 'site',
      skill: 'deploy',
      start: ago(30),
      end: ago(0),
      minutes: 30,
      turns: 2,
      tool_calls: 20,
      errors: 1,
      interrupts: 1,
      compactions: 1,
      sub_tokens: 700,
      models: {
        'claude-opus-5-5': { in: 0, out: 150000, cr: 0, cw: 0 },
        'claude-haiku-5-5': { in: 0, out: 2000000, cr: 0, cw: 0 },
      },
      steps: { tidy: 2, '': 4 },
      mcps: { 'connector-12345678': 2, linear: 1, none: 0 },
      remote: 'cse_01AAAAAAAAAAAAAAAAAAAAAA',
    };
    // Only a claude.ai session id is kept: anything else is dropped.
    s1[0].remote = 'javascript:alert(1)';
    const unread = [
      { ...base, id: 's3:0', session: 'other', skill: 'deploy', start: ago(9), end: ago(8), models: opus(1) },
      { ...base, id: 's4:0', session: 's4', start: 'yesterday', end: ago(8), models: opus(1) },
      {
        ...base,
        id: 's5:0',
        session: 's5',
        start: new Date(Date.now() - 401 * 86400000).toISOString(),
        end: ago(8),
        models: opus(1),
      },
      { ...base, id: 's6:0', session: 's6', start: ago(-4 * 1440), end: ago(-4 * 1440), models: opus(1) },
      { ...base, id: 's 7:0', session: 's 7', start: ago(9), end: ago(8) },
      null,
      'run',
    ];
    // The machine knows its connector's name: the run's MCP servers show under it.
    let r = await send({
      machine: 'm',
      from: dayAgo(0),
      rows: [],
      mcp_names: { 'connector-12345678': 'Notion' },
      runs: [...s1, s2, ...unread],
    });
    assert.deepEqual([r.status, r.data], [200, { saved: 0, runs: 3 }]);
    const me = (await web.get('/api/app/me')).data.user.id;
    const list = async (qs = '') => (await web.get(`/api/app/runs${qs}`)).data;

    let d = await list();
    assert.deepEqual([d.total, d.runs.map((x) => x.id)], [3, ['s2:0', 's1:1', 's1:0']]);
    assert.deepEqual(d.summary, {
      runs: 3,
      sessions: 2,
      session_cost: 4,
      cost: 7,
      tokens: 2300000,
      minutes: 44,
      errors: 3,
      turns: 6,
      median_cost: 2,
      median_minutes: 10,
      p90_cost: 4,
    });
    assert.deepEqual(d.runs[0], {
      id: 's2:0',
      session: 's2',
      person: { id: me, name: 'Adam' },
      project: 'site',
      skill: 'deploy',
      routine: null,
      start: s2.start,
      end: s2.end,
      minutes: 30,
      turns: 2,
      tool_calls: 20,
      edits: 0,
      commands: 0,
      errors: 1,
      interrupts: 1,
      subagents: 0,
      compactions: 1,
      tokens: 2150000,
      sub_tokens: 700,
      cost: 4,
      models: s2.models,
      steps: { tidy: 2 },
      mcps: { Notion: 2, linear: 1 },
      mine: true,
      open: 'https://claude.ai/code/session_01AAAAAAAAAAAAAAAAAAAAAA',
    });
    assert.deepEqual(
      [d.runs[2].mine, d.runs[2].open, (await web.get('/api/app/runs/s2%3A0')).data.open],
      [true, null, 'https://claude.ai/code/session_01AAAAAAAAAAAAAAAAAAAAAA'],
    );
    assert.deepEqual([d.runs[1].skill, d.runs[1].cost, d.runs[2].subagents], [null, 1, 1]);
    const ids = async (qs) => {
      const x = await list(qs);
      return [x.total, x.runs.map((y) => y.id).join(' ')];
    };
    assert.deepEqual(await ids('?skill=deploy'), [2, 's2:0 s1:0']);
    assert.deepEqual((await list('?skill=deploy')).summary, {
      runs: 2,
      sessions: 2,
      session_cost: 4,
      cost: 6,
      tokens: 2250000,
      minutes: 40,
      errors: 3,
      turns: 5,
      median_cost: 4,
      median_minutes: 30,
      p90_cost: 4,
    });
    assert.deepEqual(await ids('?skill=-'), [1, 's1:1']);
    assert.deepEqual(await ids('?project=site'), [1, 's2:0']);
    assert.deepEqual(await ids('?skill=deploy&project=app&days=7'), [1, 's1:0']);
    assert.deepEqual(await ids('?q=DEPL'), [2, 's2:0 s1:0']);
    assert.deepEqual(await ids('?q=sit'), [1, 's2:0']);
    assert.deepEqual(await ids('?q=%25'), [0, '']);
    assert.deepEqual(await ids(`?person=${me}`), [3, 's2:0 s1:1 s1:0']);
    assert.deepEqual(await ids('?person=usr_nobody'), [0, '']);
    assert.deepEqual(await ids('?routine=nightly'), [0, '']);
    assert.deepEqual((await list('?person=usr_nobody')).summary, {
      runs: 0,
      sessions: 0,
      session_cost: null,
      cost: 0,
      tokens: 0,
      minutes: 0,
      errors: 0,
      turns: 0,
      median_cost: null,
      median_minutes: null,
      p90_cost: null,
    });
    // A page is cut by limit and moved by before; the total and the summary stay those of the whole list.
    assert.deepEqual(await ids('?limit=2'), [3, 's2:0 s1:1']);
    d = await list(`?limit=2&before=${encodeURIComponent(s1[1].start)}`);
    assert.deepEqual([d.total, d.summary.runs, d.runs.map((x) => x.id)], [3, 3, ['s1:0']]);
    assert.equal((await client(srv.origin).get('/api/app/runs')).status, 401);

    // SHOW reads what a run counts from the runs. A run with no skill has no row in a split by skill, and counts in the total.
    const q = async (ql) => (await web.post('/api/app/query', { ql })).data;
    d = await q('SHOW runs, errors, turns BY skill');
    assert.deepEqual(d.rows, [{ skill: 'deploy', runs: 2, errors: 3, turns: 5 }]);
    assert.deepEqual(d.columns.at(-1), {
      key: 'turns',
      label: 'Prompts from the person',
      type: 'measure',
      unit: 'count',
    });
    assert.deepEqual(
      (await q('SHOW runs, minutes, tool_calls, edits, commands, subagents WHERE skill = "dep*"')).rows,
      [{ runs: 2, minutes: 40, tool_calls: 32, edits: 2, commands: 4, subagents: 1 }],
    );
    assert.deepEqual((await q('SHOW runs, turns')).rows, [{ runs: 3, turns: 6 }]);
    assert.deepEqual((await q('SHOW runs BY project')).rows, [
      { project: 'app', runs: 2 },
      { project: 'site', runs: 1 },
    ]);
    assert.deepEqual((await q('SHOW runs BY person WHERE project = "site"')).rows, [{ person: 'Adam', runs: 1 }]);
    assert.deepEqual((await q('SHOW runs BY skill, project TOP 5')).rows, [
      { skill: 'deploy', project: 'app', runs: 1 },
      { skill: 'deploy', project: 'site', runs: 1 },
    ]);
    assert.equal(
      (await q('SHOW runs BY day LAST 7d')).rows.reduce((a, x) => a + x.runs, 0),
      3,
    );

    // One run with the tasks that ended in it, and what the agent answered after each.
    const ask = async (task) =>
      (
        await (
          await fetch(
            `${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'site', edits: '1', tool_calls: '3', tokens: '900', models: 'claude-opus-5-5:0:50000:0:0', task })}`,
            { headers: auth },
          )
        ).json()
      ).questions;
    const asked = await ask('s2:1');
    await ask('s22:1');
    const yesNo =
      asked.find((x) => x.kind === 'yes_no') ??
      srv.app.db.get(
        "SELECT id, text FROM questions WHERE kind = 'yes_no' AND workspace_id = (SELECT workspace_id FROM questions WHERE id = ?) ORDER BY position LIMIT 1",
        asked[0].id,
      ); // three of five are asked, at random: sometimes no yes/no is
    const text = asked.find((x) => x.kind === 'text');
    assert.equal(
      (
        await client(srv.origin).post(
          '/api/v1/answers',
          {
            task_id: 's2:1',
            project: 'site',
            answers: [
              { question_id: yesNo.id, answer: 'no', reason: 'The deploy failed twice' },
              { question_id: text.id, answer: 'The runbook', theme: 'missing-docs' },
            ],
          },
          auth,
        )
      ).data.saved,
      2,
    );
    d = (await web.get('/api/app/runs/s2%3A0')).data;
    assert.deepEqual(
      [d.id, d.skill, d.cost, d.person.name, d.mcps],
      ['s2:0', 'deploy', 4, 'Adam', { Notion: 2, linear: 1 }],
    );
    assert.deepEqual(
      d.tasks.map((t) => [t.id, t.tokens, t.cost, t.tool_calls, t.edits]),
      [['s2:1', 900, 1, 3, 1]],
    );
    // Answers come in the order of their questions, whichever two were asked.
    const place = (id) => srv.app.db.get('SELECT position FROM questions WHERE id = ?', id).position;
    assert.deepEqual(
      d.tasks[0].answers,
      [
        {
          question_id: yesNo.id,
          question: yesNo.text,
          kind: 'yes_no',
          answer: 'no',
          reason: 'The deploy failed twice',
          theme: null,
          theme_label: null,
        },
        {
          question_id: text.id,
          question: text.text,
          kind: 'text',
          answer: 'The runbook',
          reason: null,
          theme: 'missing-docs',
          theme_label: 'Missing docs',
        },
      ].sort((x, y) => place(x.question_id) - place(y.question_id)),
    );
    assert.match(d.tasks[0].at, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(
      (await web.get('/api/app/runs/s1:0')).data.tasks,
      [],
      'a task that ended after the run is not its own',
    );
    assert.equal((await web.get('/api/app/runs/s9:0')).status, 404);
    assert.equal((await client(srv.origin).get('/api/app/runs/s2:0')).status, 401);

    // The session again with one run: the two it had are replaced, and the other session stays.
    r = await send({ machine: 'm', from: dayAgo(0), rows: [], runs: [{ ...s1[0], end: ago(270), turns: 4 }] });
    assert.equal(r.data.runs, 1);
    d = await list();
    assert.deepEqual(
      [d.total, d.runs.map((x) => [x.id, x.turns])],
      [
        2,
        [
          ['s2:0', 2],
          ['s1:0', 4],
        ],
      ],
    );
    assert.equal((await web.get('/api/app/runs/s1:1')).status, 404);

    // A routine's own token names the routine of its runs, whatever the machine says.
    const routine = (await web.post('/api/app/connections', { routine: 'Nightly triage' })).data;
    r = await client(srv.origin).post(
      '/api/v1/usage',
      {
        machine: 'cloud',
        from: dayAgo(0),
        rows: [],
        runs: [
          {
            ...base,
            id: 'r1:0',
            session: 'r1',
            skill: 'triage',
            routine: 'Nigthly',
            start: ago(20),
            end: ago(10),
            models: opus(50000),
          },
        ],
      },
      { authorization: `Bearer ${routine.token}` },
    );
    assert.equal(r.data.runs, 1);
    d = await list(`?routine=${encodeURIComponent('Nightly triage')}`);
    assert.deepEqual([d.total, d.runs[0].id, d.runs[0].routine], [1, 'r1:0', 'Nightly triage']);
    assert.deepEqual(await ids('?routine=Nigthly'), [0, '']);

    // An agent reads the same list, unless a person turned agent access off for its machine.
    assert.equal((await web.post(`/api/app/connections/${connection}/agent`, { on: false })).status, 200);
    const agent = (qs = '') => client(srv.origin).get(`/api/v1/runs${qs}`, auth);
    r = await agent();
    assert.deepEqual([r.status, /^Agent access is off for this machine/.test(r.data.error)], [403, true]);
    assert.equal((await client(srv.origin).get('/api/v1/runs')).status, 401);
    assert.equal((await web.post(`/api/app/connections/${connection}/agent`, { on: true })).status, 200);
    r = await agent('?skill=deploy');
    assert.deepEqual(
      [r.status, r.data.total, r.data.runs.map((x) => x.id), r.data.summary.cost],
      [200, 2, ['s2:0', 's1:0'], 6],
    );
  } finally {
    await srv.close();
  }
});
