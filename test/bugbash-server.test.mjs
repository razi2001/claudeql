// The same hunt as in bugbash-plugin.test.mjs, for the server and the campaigns. The ids only tell the tests apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace, client } from './helpers.mjs';

const DAY = 86400000;
/** A workspace whose starter campaigns are paused, so only what a test makes is asked. */
async function quietWs(tc) {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  for (const c of (await ws.web.get('/api/app/campaigns?days=7')).data.campaigns)
    await ws.web.post(`/api/app/campaigns/${c.id}`, { active: false });
  ws.plug = client(ws.srv.origin);
  ws.db = ws.srv.app.db;
  ws.db.run('UPDATE workspaces SET daily_cap = 1000');
  let n = 0;
  /** One task as the hook sends it. */
  ws.task = async (q = {}) => {
    const p = new URLSearchParams({
      project: 'app',
      edits: '1',
      commands: '0',
      tokens: '100',
      task: `t${++n}`,
      run: `r${n}`,
      ...q,
    });
    const r = await ws.plug.get(`/api/v1/questions?${p}`, ws.auth);
    return { ...r.data, status: r.status, task: p.get('task'), run: p.get('run') };
  };
  ws.answer = (task_id, answers, extra = {}) =>
    ws.plug.post('/api/v1/answers', { task_id, project: 'app', answers, ...extra }, ws.auth);
  ws.camp = async (body) => {
    const r = await ws.web.post('/api/app/campaigns', { targets: { everyone: true }, active: true, ...body });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.id;
  };
  ws.items = async (id) => (await ws.web.get(`/api/app/campaigns/${id}`)).data.items;
  return ws;
}
const Q = (text, kind = 'yes_no', more = {}) => ({ type: 'question', text, kind, ...more });
const M = (metric, conditions = []) => ({ type: 'measure', metric, conditions });

test('P3a: a yes or a no is read in the words agents use, and what is not kept is named in dropped', async (tc) => {
  const ws = await quietWs(tc);
  await ws.camp({ name: 'Yes no', items: [Q('Did it work?')] });
  const forms = [
    ['Yes', 1, null],
    ['yes.', 1, null],
    ['Yes it worked', 1, 'it worked'],
    ['yes!', 1, null],
    ['Y', 1, null],
    ['true', 1, null],
    ['YES: ok', 1, 'ok'],
    ['yep, fine', 1, 'fine'],
    ['nope', 0, null],
    ['No, because x', 0, 'because x'],
    ['n', 0, null],
    ['false', 0, null],
    [true, 1, null],
    [false, 0, null],
  ];
  for (const [answer, yes, reason] of forms) {
    const t = await ws.task();
    const r = await ws.answer(t.task, [{ question_id: t.questions[0].id, answer }]);
    assert.deepEqual(r.data, { saved: 1, dropped: [] }, `${answer}`);
    assert.deepEqual(
      { ...ws.db.get('SELECT yes, text FROM answers WHERE task_id = ?', t.task) },
      { yes, text: reason },
      `${answer}`,
    );
  }
  for (const answer of ['maybe', 'no idea', 'Not really', 'yesterday', 'nothing', '', 3]) {
    const t = await ws.task();
    const r = await ws.answer(t.task, [{ question_id: t.questions[0].id, answer }]);
    assert.deepEqual(
      r.data,
      { saved: 0, dropped: [{ question_id: t.questions[0].id, reason: 'not a yes or a no' }] },
      `${answer}`,
    );
  }
  const t = await ws.task();
  assert.deepEqual((await ws.answer(t.task, [{ question_id: 'q_nope', answer: 'yes' }])).data.dropped, [
    { question_id: 'q_nope', reason: 'unknown question' },
  ]);
  // The same answer sent again is not a loss: it was kept the first time.
  await ws.answer(t.task, [{ question_id: t.questions[0].id, answer: 'yes' }]);
  assert.deepEqual((await ws.answer(t.task, [{ question_id: t.questions[0].id, answer: 'yes' }])).data, {
    saved: 0,
    dropped: [],
  });
});

test('P26 (part): an answer is never dated in the future; unasked answers are still taken, as runs answered alone count', async (tc) => {
  const ws = await quietWs(tc);
  const a = await ws.camp({ name: 'Asked', items: [Q('Did it work?')] });
  const [asked] = await ws.items(a);
  const t = await ws.task();
  assert.deepEqual(
    t.questions.map((q) => q.id),
    [asked.id],
  );
  assert.deepEqual(
    (await ws.answer(t.task, [{ question_id: asked.id, answer: 'yes' }], { at: '2099-01-01T00:00:00.000Z' })).data,
    { saved: 1, dropped: [] },
  );
  assert.ok(
    ws.db.get('SELECT at FROM answers WHERE task_id = ?', t.task).at <= new Date().toISOString(),
    'never in the future',
  );
  // A paused campaign still takes the late answer to what it asked.
  const t3 = await ws.task();
  await ws.web.post(`/api/app/campaigns/${a}`, { active: false });
  assert.equal((await ws.answer(t3.task, [{ question_id: asked.id, answer: 'yes' }])).data.saved, 1);
  // A task never recorded here, as from a plugin that asked without naming its task: taken, never in the future.
  assert.equal(
    (await ws.answer('older-plugin', [{ question_id: asked.id, answer: 'yes' }], { at: '2099-01-01T00:00:00.000Z' }))
      .data.saved,
    1,
  );
  assert.ok(ws.db.get("SELECT at FROM answers WHERE task_id = 'older-plugin'").at <= new Date().toISOString());
});

test('P17: an every-task question takes MCP-only and stop-only tasks; a measured run takes its later chat turns', async (tc) => {
  const ws = await quietWs(tc);
  const every = await ws.camp({ name: 'Every', items: [Q('Anything to say?', 'text')] });
  const [q] = await ws.items(every);
  assert.deepEqual(
    (await ws.task({ edits: '0', mcps: 'linear' })).questions.map((x) => x.id),
    [q.id],
    'an MCP call is work',
  );
  assert.deepEqual(
    (await ws.task({ edits: '0', interrupts: '1' })).questions.map((x) => x.id),
    [q.id],
    'a stop is work',
  );
  assert.deepEqual((await ws.task({ edits: '0' })).questions, [], 'nothing done: nothing asked');
  await ws.web.post(`/api/app/campaigns/${every}`, { active: false });
  const m = await ws.camp({ name: 'Deploy tokens', items: [M('tokens', [{ f: 'skill', v: 'deploy' }])] });
  const [tokens] = await ws.items(m);
  await ws.task({ skills: 'deploy', tokens: '300', run: 'R1', task: 'R1:1' });
  await ws.task({ edits: '0', tokens: '300', run: 'R1', task: 'R1:2', ask: '0' });
  await ws.task({ edits: '0', tokens: '50', run: 'R2', task: 'R2:1' });
  assert.deepEqual(
    ws.db
      .all('SELECT run, value FROM samples WHERE measure_id = ? ORDER BY run', tokens.id)
      .map((r) => [r.run, r.value]),
    [['R1', 600]],
    'the chat turn adds to its run; a run never matched is not measured',
  );
});

test('P18: a campaign whose team is gone reaches nobody after a save, and the save says so', async (tc) => {
  const ws = await quietWs(tc);
  const team = (await ws.web.post('/api/app/teams', { name: 'Gone' })).data.id;
  const id = await ws.camp({
    name: 'Team only',
    targets: { everyone: false, teams: [team], people: [] },
    items: [Q('Ok?')],
  });
  assert.equal((await ws.web.post(`/api/app/teams/${team}/delete`)).status, 200);
  const r = await ws.web.post(`/api/app/campaigns/${id}`, {
    name: 'Team only',
    targets: { everyone: false, teams: [team], people: [] },
  });
  assert.equal(r.status, 200);
  assert.match(r.data.warning, /reaches nobody/);
  assert.deepEqual((await ws.web.get(`/api/app/campaigns/${id}`)).data.campaign.targets, {
    everyone: false,
    teams: [],
    people: [],
  });
  assert.deepEqual((await ws.task()).questions, [], 'nobody is asked');
  // Everyone, when asked for or when nobody in particular was named.
  assert.equal(
    (await ws.web.post(`/api/app/campaigns/${id}`, { targets: { everyone: true } })).data.warning,
    undefined,
  );
  assert.equal((await ws.web.get(`/api/app/campaigns/${id}`)).data.campaign.targets.everyone, true);
  await ws.web.post(`/api/app/campaigns/${id}`, { targets: {} });
  assert.equal((await ws.web.get(`/api/app/campaigns/${id}`)).data.campaign.targets.everyone, true);
});

test('P19a: the page gets what each item holds; an agent save that would delete data is refused unless it says drop', async (tc) => {
  const ws = await quietWs(tc);
  await ws.web.post(`/api/app/connections/${ws.connection}/agent`, { on: true });
  const id = await ws.camp({ name: 'Held', items: [Q('Ok?'), M('tokens')] });
  const t = await ws.task();
  await ws.answer(t.task, [{ question_id: t.questions[0].id, answer: 'yes' }]);
  const items = await ws.items(id);
  assert.deepEqual(
    items.map((x) => [x.type, x.n]),
    [
      ['question', 1],
      ['measure', 1],
    ],
  );
  const save = (body) => ws.plug.post(`/api/v1/campaigns/${id}`, body, ws.auth);
  let r = await save({ items: [{ ql: 'ASK text "Something new?"' }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /holds: 1 answers.*holds: 1 samples.*drop: true/);
  assert.equal((await ws.items(id)).length, 2, 'nothing changed');
  // Keeping the ids keeps the data; an item with nothing in it can go.
  r = await save({
    items: [
      { id: items[0].id, ql: 'ASK yes/no "Ok?"' },
      { id: items[1].id, metric: 'tokens' },
      { ql: 'ASK text "Empty?"' },
    ],
  });
  assert.equal(r.status, 200);
  const three = await ws.items(id);
  assert.equal(
    (
      await save({
        items: three
          .slice(0, 2)
          .map((x) => ({ id: x.id, ...(x.type === 'measure' ? { metric: x.metric } : { ql: x.ql }) })),
      })
    ).status,
    200,
  );
  assert.equal((await save({ items: [], drop: true })).status, 200);
  assert.equal(ws.db.get('SELECT COUNT(*) AS n FROM answers').n, 0, 'dropped as asked');
});

test('P20: with a machine ahead of UTC, a 7-day period has 7 days and its totals are their sum', async (tc) => {
  const ws = await quietWs(tc);
  const day = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
  const row = (d, out) => ({
    day: d,
    project: 'p',
    sessions: 1,
    minutes: 10,
    tool_calls: 1,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } },
  });
  await ws.send({
    machine: 'ahead',
    from: day(7),
    to: day(-1),
    tz: 840,
    rows: [row(day(-1), 1), row(day(0), 10), row(day(5), 100), row(day(6), 1000)],
  });
  const u = (await ws.web.get('/api/app/usage?days=7')).data;
  assert.deepEqual([u.byDay.length, u.byDay[0].day, u.byDay.at(-1).day], [7, day(5), day(-1)]);
  assert.equal(
    u.totals.output,
    u.byDay.reduce((a, d) => a + d.output, 0),
  );
  assert.equal(u.totals.output, 111);
  // A SHOW line, a view and Home count the same days, now and before; the page is told which day is the last.
  const q = async (ql) => (await ws.web.post('/api/app/query', { ql })).data.rows;
  assert.equal((await q('SHOW output LAST 7d'))[0].output, 111);
  assert.equal((await q('SHOW output BY day LAST 7d')).length, 7);
  assert.equal((await ws.web.get('/api/app/me')).data.today, day(-1));
  const h = (await ws.web.get('/api/app/home?days=7')).data;
  assert.equal(h.cost.series.length, 7);
  assert.equal(h.minutes.now, 30);
});

test("P20b: a person's usage lists every project, skill and MCP server, each with what it was before", async (tc) => {
  const ws = await quietWs(tc);
  const day = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
  const models = (out) => ({ 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } });
  const row = (d, i, out) => ({
    day: d,
    project: `p${i}`,
    sessions: 1,
    minutes: 1,
    tool_calls: 1,
    edits: 0,
    commands: 0,
    errors: 0,
    models: models(out),
    skills: { [`s${i}`]: 1 },
    skill_models: { [`s${i}`]: models(out) },
    mcps: { [`m${i}`]: i + 1 },
  });
  const many = Array.from({ length: 30 }, (_, i) => i);
  await ws.send({
    machine: 'm',
    from: day(45),
    rows: [
      ...many.map((i) => row(day(1), i, 1e6)),
      row(day(10), 3, 5e5),
      { ...row(day(20), 3, 0), skills: {}, mcps: {} },
    ],
  });
  const u = (await ws.web.get('/api/app/usage?days=7')).data;
  assert.deepEqual([u.byProject.length, u.skills.length, u.mcps.length], [30, 30, 30], 'no list is cut without a word');
  assert.deepEqual([u.beforeCostBy.project, u.beforeTools], [{ p3: 10 }, { skill: { s3: 10 }, mcp: { m3: 4 } }]);
});

test('P21: a session on two days is one session of the period; each day still counts it', async (tc) => {
  const ws = await quietWs(tc);
  const day = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
  const row = (d, project) => ({
    day: d,
    project,
    sessions: 1,
    minutes: 10,
    tool_calls: 1,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out: 10, cr: 0, cw: 0 } },
  });
  const start = `${day(2)}T23:00:00.000Z`;
  await ws.send({
    machine: 'm1',
    from: day(3),
    rows: [row(day(2), 'api'), row(day(1), 'api'), row(day(1), 'web')],
    runs: [{ id: 's1:0', session: 's1', project: 'api', day: day(2), start, end: `${day(1)}T01:00:00.000Z` }],
  });
  const u = (await ws.web.get('/api/app/usage?days=7')).data;
  assert.equal(u.totals.sessions, 1);
  assert.equal(u.byPerson[0].sessions, 1);
  assert.equal(
    u.byDay.reduce((a, d) => a + d.sessions, 0),
    3,
    "the bars keep each day's own count",
  );
  // A machine that never sent runs adds its days, as before.
  await ws.send({ machine: 'old', from: day(3), rows: [row(day(1), 'api')] });
  assert.equal((await ws.web.get('/api/app/usage?days=7')).data.totals.sessions, 2);
  const b = (await ws.web.get('/api/app/browse?kind=people&days=7')).data;
  assert.equal(b.rows[0].sessions, 2);
});

test('P22: telemetry that reports its tokens scales only the share it covered; without them, what it reports is the cost', async (tc) => {
  const ws = await quietWs(tc);
  const today = new Date().toISOString().slice(0, 10);
  const row = {
    day: today,
    project: 'p',
    sessions: 1,
    minutes: 1,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out: 1e6, cr: 0, cw: 0 } },
  };
  await ws.send({ machine: 'm1', from: today, tz: 0, rows: [row] });
  const cost = async () => Number((await ws.web.get('/api/app/usage?days=1')).data.totals.cost.toFixed(4));
  assert.equal(await cost(), 20);
  const point = (name, v, at = Date.now()) => ({
    name,
    sum: {
      aggregationTemporality: 1,
      dataPoints: [
        {
          asDouble: v,
          timeUnixNano: `${at}000000`,
          startTimeUnixNano: `${at - 60000}000000`,
          attributes: [
            { key: 'model', value: { stringValue: 'claude-opus-5-5' } },
            { key: 'session.id', value: { stringValue: 'a' } },
          ],
        },
      ],
    },
  });
  const otel = (metrics) =>
    ws.plug.post('/api/otel/v1/metrics', { resourceMetrics: [{ scopeMetrics: [{ metrics }] }] }, ws.auth);
  // Telemetry saw a tenth of the day: $2 for 100k tokens. The other 900k keep their estimate, $18.
  await otel([point('claude_code.cost.usage', 2), point('claude_code.token.usage', 100000)]);
  assert.equal(await cost(), 20);
  // Telemetry that saw it all, for less than the estimate: what it reports.
  await otel([
    point('claude_code.cost.usage', 10, Date.now() - 1000),
    point('claude_code.token.usage', 900000, Date.now() - 1000),
  ]);
  assert.equal(await cost(), 12);
});

test('P23: a routine token counts its runs, not its rows', async (tc) => {
  const ws = await quietWs(tc);
  const { token } = (await ws.web.post('/api/app/connections', { routine: 'nightly' })).data;
  const day = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
  const row = (d, project) => ({
    day: d,
    project,
    sessions: 1,
    minutes: 5,
    tool_calls: 1,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out: 100, cr: 0, cw: 0 } },
  });
  // One cloud run from 23:50 to 00:20, in two repositories.
  const r = await ws.plug.post(
    '/api/v1/usage',
    {
      machine: 'c-1',
      from: day(2),
      rows: [row(day(2), 'api'), row(day(1), 'api'), row(day(1), 'web')],
      runs: [
        {
          id: 'cs:0',
          session: 'cs',
          project: 'api',
          day: day(2),
          start: `${day(2)}T23:50:00.000Z`,
          end: `${day(1)}T00:20:00.000Z`,
        },
      ],
    },
    { authorization: `Bearer ${token}` },
  );
  assert.equal(r.status, 200);
  assert.equal(ws.db.get("SELECT SUM(runs) AS n FROM usage_routine_runs WHERE routine = 'nightly'").n, 1);
});

test('P24a: a send with a newer shape replaces finished days that came back smaller', async (tc) => {
  const ws = await quietWs(tc);
  const d = new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10);
  const send = (out, shape) =>
    ws.send({
      machine: 'm',
      from: d,
      ...(shape ? { shape } : {}),
      rows: [
        {
          day: d,
          project: 'p',
          sessions: 1,
          minutes: 1,
          tool_calls: 0,
          edits: 0,
          commands: 0,
          errors: 0,
          models: { 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } },
        },
      ],
    });
  const out = () => ws.db.get('SELECT SUM(output) AS n FROM usage_models WHERE day = ?', d).n;
  await send(1000, 5);
  assert.deepEqual((await send(500, 5)).data.kept, [d], 'the same reader: the day keeps what it had');
  assert.equal(out(), 1000);
  assert.equal((await send(500, 6)).data.kept, undefined, 'a newer reader corrects it');
  assert.equal(out(), 500);
  assert.equal((await send(400, 6)).data.kept, undefined, 'and every call of that send');
  ws.db.run('UPDATE usage_sent SET shape_at = ?', new Date(Date.now() - 3600000).toISOString());
  assert.deepEqual((await send(300, 6)).data.kept, [d], 'later sends keep the rule');
  assert.deepEqual((await send(300)).data.kept, [d], 'an older plugin sends no shape');
  assert.equal(ws.db.get('SELECT shape FROM usage_sent').shape, 6, 'and leaves the shape as it was');
});

test('P27: a task sent late from before the campaign was deployed is not measured; a late turn never moves a sample back', async (tc) => {
  const ws = await quietWs(tc);
  const id = await ws.camp({ name: 'Tokens', items: [M('tokens')] });
  const [m] = await ws.items(id);
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  await ws.task({ replay: '1', at: ago(60), task: 'old:1', run: 'old' });
  assert.equal(ws.db.get('SELECT COUNT(*) AS n FROM samples').n, 0);
  ws.db.run('UPDATE campaigns SET deployed_at = ? WHERE id = ?', ago(120), id);
  await ws.task({ task: 'r:1', run: 'r' });
  const at = ws.db.get('SELECT at FROM samples WHERE measure_id = ?', m.id).at;
  await ws.task({ replay: '1', at: ago(30), task: 'r:2', run: 'r' });
  assert.deepEqual({ ...ws.db.get('SELECT at, value FROM samples WHERE measure_id = ?', m.id) }, { at, value: 200 });
});

test('P28: with questions, the goal counts the tasks that were answered', async (tc) => {
  const ws = await quietWs(tc);
  const id = await ws.camp({ name: 'Goal', goal: 2, items: [Q('Ok?')] });
  const tasks = [await ws.task(), await ws.task(), await ws.task(), await ws.task()];
  let s = (await ws.web.get(`/api/app/campaigns/${id}`)).data.status;
  assert.deepEqual([s.collected, s.state], [0, 'collecting'], 'four asks, no answer');
  await ws.answer(tasks[0].task, [{ question_id: tasks[0].questions[0].id, answer: 'yes' }]);
  s = (await ws.web.get(`/api/app/campaigns/${id}`)).data.status;
  assert.deepEqual([s.collected, s.state], [1, 'collecting']);
});

test('P29: an answer with no theme is no issue', async (tc) => {
  const ws = await quietWs(tc);
  const id = await ws.camp({ name: 'Themes', items: [Q('What was missing?', 'text')] });
  for (const a of [
    { answer: 'The runbook', theme: 'missing-docs' },
    { answer: 'none' },
    { answer: 'It went fine overall' },
  ]) {
    const t = await ws.task();
    await ws.answer(t.task, [{ question_id: t.questions[0].id, ...a }]);
  }
  assert.equal((await ws.items(id))[0].data.issues, 1);
});

test("P30: the skills page finds a campaign on a bare skill name for the plugin's skill", async (tc) => {
  const ws = await quietWs(tc);
  await ws.camp({ name: 'Deploy', items: [Q('Ok?', 'yes_no', { conditions: [{ f: 'skill', v: 'deploy' }] })] });
  await ws.task({ skills: 'team:deploy' });
  const s = (await ws.web.get('/api/app/skills')).data.skills.find((x) => x.name === 'team:deploy');
  assert.deepEqual(
    s.campaigns.map((c) => c.name),
    ['Deploy'],
  );
});

test('P31: agent and app campaign API gaps', async (tc) => {
  const ws = await quietWs(tc);
  await ws.web.post(`/api/app/connections/${ws.connection}/agent`, { on: true });
  const agent = (path, body) => ws.plug.post(path, body, ws.auth);
  // (a) A measure takes conditions only.
  let r = await agent('/api/v1/campaigns', {
    name: 'x',
    items: [{ metric: 'tokens', when: 'skill = "deploy" EVERY 3 TASKS' }],
  });
  assert.deepEqual(
    [r.status, r.data.error],
    [400, 'A measure takes conditions only: IN SESSION, EVERY, CHANCE and COOLDOWN are for questions'],
  );
  // (b) An analysis sent with a new campaign is kept.
  r = await agent('/api/v1/campaigns', {
    name: 'With analysis',
    items: [{ metric: 'tokens' }],
    analysis: [{ title: 'Found it' }],
  });
  assert.equal(r.status, 200);
  assert.equal((await ws.web.get(`/api/app/campaigns/${r.data.id}`)).data.analysis.slides[0].title, 'Found it');
  // (c) A new item written as an ASK line takes its kind from it.
  const id = await ws.camp({ name: 'Ask line', items: [{ type: 'question', ql: 'ASK yes/no "Did it pass?"' }] });
  assert.equal((await ws.items(id))[0].kind, 'yes_no');
  // (d) An empty campaign cannot be turned on.
  const empty = (await ws.web.post('/api/app/campaigns', { name: 'Empty', active: false })).data.id;
  r = await ws.web.post(`/api/app/campaigns/${empty}`, { active: true });
  assert.deepEqual([r.status, r.data.error], [400, 'Add a question or a measure before you turn it on']);
  // (e) Deleting a campaign leaves no question_runs behind.
  const t = await ws.task({ run: 'qr' });
  assert.ok(t.questions.length);
  assert.ok(ws.db.get('SELECT COUNT(*) AS n FROM question_runs').n > 0);
  await ws.web.post(`/api/app/campaigns/${id}/delete`);
  assert.equal(ws.db.get('SELECT COUNT(*) AS n FROM question_runs').n, 0);
  // (f) An unknown metric lists the known ones.
  r = await ws.web.post('/api/app/campaigns', { name: 'Bad', items: [M('nope')] });
  assert.match(r.data.error, /^Unknown measure\. One of: .*tokens/);
});

test('P32a: each person who made or opened a campaign is told once that it is full; a routine is never told', async (tc) => {
  const ws = await quietWs(tc);
  const { hashToken } = await import('../server/db.mjs');
  await ws.web.post(`/api/app/connections/${ws.connection}/agent`, { on: true });
  const id = await ws.camp({ name: 'Full', goal: 1, items: [M('tokens')] });
  await ws.task();
  // A cloud routine of the maker, with agent access, starts first.
  const routine = (await ws.web.post('/api/app/connections', { routine: 'nightly' })).data;
  await ws.web.post(`/api/app/connections/${routine.id}/agent`, { on: true });
  const ready = async (token) =>
    (await ws.plug.post('/api/v1/ready', {}, { authorization: `Bearer ${token}` })).data.ready.map((c) => c.id);
  assert.deepEqual(await ready(routine.token), []);
  const mine = ws.auth.authorization.slice(7);
  assert.deepEqual(await ready(mine), [id], 'the maker is told');
  assert.deepEqual(await ready(mine), [], 'once');
  // Someone else is told only once they opened it.
  const bo = (await ws.web.post('/api/app/people', { name: 'Bo' })).data.id;
  const wsId = ws.db.get('SELECT workspace_id FROM users WHERE id = ?', bo).workspace_id;
  ws.db.run(
    "INSERT INTO connections (id, workspace_id, user_id, token_hash, label, created_by, created_at, agent) VALUES ('con_bo', ?, ?, ?, 'Bo', ?, ?, 1)",
    wsId,
    bo,
    hashToken('ai_bo'),
    bo,
    new Date().toISOString(),
  );
  assert.deepEqual(await ready('ai_bo'), []);
  ws.db.run('INSERT INTO campaign_seen (campaign_id, user_id, at) VALUES (?,?,?)', id, bo, new Date().toISOString());
  assert.deepEqual(await ready('ai_bo'), [id]);
});

test('P33: the "agent access is off" message links to the page with the switch', async (tc) => {
  const ws = await quietWs(tc);
  ws.db.run('UPDATE connections SET agent = 0');
  const r = await ws.plug.post('/api/v1/query', { ql: 'SHOW cost' }, ws.auth);
  assert.equal(r.status, 403);
  assert.equal(
    r.data.error,
    `Agent access is off for this machine. A person turns it on at ${ws.srv.origin}/#/settings/machines`,
  );
});

test('P34: a running total counts a late point once, and a step sent twice once', async (tc) => {
  const ws = await quietWs(tc);
  const t = Date.now();
  const point = (v, temporality, at) => ({
    asDouble: v,
    timeUnixNano: `${at}000000`,
    startTimeUnixNano: `${t - 600000}000000`,
    attributes: [
      { key: 'model', value: { stringValue: 'claude-opus-5-5' } },
      { key: 'session.id', value: { stringValue: 's' } },
    ],
  });
  const send = (temporality, points) =>
    ws.plug.post(
      '/api/otel/v1/metrics',
      {
        resourceMetrics: [
          {
            scopeMetrics: [
              {
                metrics: [
                  { name: 'claude_code.cost.usage', sum: { aggregationTemporality: temporality, dataPoints: points } },
                ],
              },
            ],
          },
        ],
      },
      ws.auth,
    );
  const total = () => Number(ws.db.get('SELECT SUM(cost) AS n FROM otel_cost').n.toFixed(4));
  // 5, 7, then 5 again (late), then 8: $8 in all.
  for (const [v, dt] of [
    [5, 1],
    [7, 2],
    [5, 1],
    [8, 3],
  ])
    await send(2, [point(v, 2, t + dt)]);
  assert.equal(total(), 8);
  // A step of $1 sent twice is $1.
  await send(1, [point(1, 1, t + 10)]);
  await send(1, [point(1, 1, t + 10)]);
  assert.equal(total(), 9);
});

test('P43: the intro says some tasks, a goal is tasks, and at most ten themes go with the questions', async (tc) => {
  const ws = await quietWs(tc);
  await ws.camp({ name: 'Themes', items: [Q('What was missing?', 'text')] });
  for (let i = 0; i < 12; i++) {
    const t = await ws.task();
    await ws.answer(t.task, [{ question_id: t.questions[0].id, answer: 'x', theme: `theme-${i}` }]);
  }
  const t = await ws.task();
  assert.match(t.intro, /^Your team asks these questions after some tasks\./);
  assert.equal(t.themes.length, 10);
  // Beside a question stand the names of that question alone, the most used first, and four at most: a person reads them too.
  assert.equal(t.own_intro, false, 'the words every workspace starts with');
  await ws.answer(t.task, [{ question_id: t.questions[0].id, answer: 'x', theme: 'theme-7' }]);
  await ws.camp({ name: 'New', items: [Q('What was new?', 'text'), Q('Did it work?')] });
  assert.equal((await ws.web.post('/api/app/workspace', { intro: 'Our own words.' })).status, 200);
  const next = await ws.task();
  const named = Object.fromEntries(next.questions.map((q) => [q.text, q.themes]));
  assert.deepEqual(named, {
    'What was missing?': ['theme-7', 'theme-0', 'theme-1', 'theme-10'],
    'What was new?': [],
    'Did it work?': undefined,
  });
  assert.deepEqual([next.own_intro, next.intro], [true, 'Our own words.']);
  const r = await ws.web.post('/api/app/campaigns', { name: 'Goal', goal: 0.5, items: [M('tokens')] });
  assert.equal(r.data.error, 'A goal is a number of tasks, from 1 to 10000');
});

test('QA (P31d, P27): an empty campaign cannot be made On; a goal is never reached before the campaign began', async (tc) => {
  const ws = await quietWs(tc);
  const e = await ws.web.post('/api/app/campaigns', {
    name: 'Empty',
    active: true,
    targets: { everyone: true },
    items: [],
  });
  assert.equal(e.status, 400);
  assert.equal(ws.db.get("SELECT COUNT(*) AS n FROM campaigns WHERE name = 'Empty'").n, 0, 'nothing made');
  assert.equal(
    (
      await ws.web.post('/api/app/campaigns', {
        name: 'Empty draft',
        active: false,
        targets: { everyone: true },
        items: [],
      })
    ).status,
    200,
    'a draft may be empty',
  );
  const id = await ws.camp({ name: 'Late', goal: 1, items: [Q('Ok?')] });
  const t = await ws.task();
  // An answer sent late with the time of its task, from before the campaign began.
  await ws.answer(t.task, [{ question_id: t.questions[0].id, answer: 'yes' }], {
    at: new Date(Date.now() - 5 * 86400000).toISOString(),
  });
  const s = (await ws.web.get(`/api/app/campaigns/${id}`)).data;
  assert.equal(s.status.state, 'reached');
  assert.ok(s.status.at >= s.campaign.startedAt, `${s.status.at} >= ${s.campaign.startedAt}`);
});
