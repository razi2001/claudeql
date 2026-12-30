// Routines: each one this period against the one before, which stopped, and the words every comparison uses.
import test from 'node:test';
import { ownRun } from '../server/runs.mjs';
import { openHtml } from '../web/open.mjs';
import assert from 'node:assert/strict';
import { workspace, client } from './helpers.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { scheduledTasks } from '../plugin/lib/usage.mjs';
import { promptFp, readCloudRoutines } from '../plugin/lib/routines.mjs';
import { readTranscript } from '../plugin/lib/core.mjs';
import { vsWords } from '../web/compare.mjs';
import { parseRoutineQuery, routinesHref, attention, cronWords } from '../web/routines.mjs';

test('a comparison says what it compares with', () => {
  assert.deepEqual([1, 7, 14, 21, 30, 90].map(vsWords), [
    'vs yesterday',
    'vs the week before',
    'vs the 2 weeks before',
    'vs the 3 weeks before',
    'vs the 30 days before',
    'vs the 3 months before',
  ]);
});

test('the Routines page helpers: filters in the address, what needs a look, bars per day', () => {
  assert.deepEqual(parseRoutineQuery('#/routines?days=90&person=u_1'), { person: 'u_1' });
  assert.deepEqual(parseRoutineQuery('#/routines'), { person: '' });
  assert.equal(routinesHref({ days: 30 }), '#/routines');
  assert.equal(routinesHref({ days: 7, person: 'u 1' }), '#/routines?person=u+1&days=7');
  const r = (state, now, before, lastDay = '2026-12-01') => ({
    state,
    now: { runs: now, errors: 0 },
    before: { runs: before },
    lastDay,
  });
  assert.equal(attention(r('stopped', 0, 4)), 'Stopped, last ran on 1 Dec');
  assert.equal(attention(r('waiting', 0, 0)), 'No run since it was listed');
  assert.equal(attention({ ...r('waiting', 0, 0), connected: { since: '2026-12-01' } }), 'Connected, no run yet');
  assert.equal(attention(r('ok', 3, 3)), null);
  const failing = r('ok', 3, 3);
  assert.equal(
    attention({ ...failing, now: { ...failing.now, errors: 90 } }),
    null,
    'failed calls alone are no reason',
  );
});

test('the routines report: this period against the one before, a stopped one first, a connected one that never ran', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const row = (d, routines) => ({
    day: d,
    project: 'api',
    sessions: 1,
    minutes: 5,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: { 'claude-opus-5-5': { in: 0, out: 100000, cr: 0, cw: 0 } },
    routines,
  });
  const model = { 'claude-opus-5-5': { in: 0, out: 100000, cr: 0, cw: 0 } };
  // Nightly ran this week and the week before; Weekly ran only the week before.
  for (const [d, r] of [
    [1, { Nightly: { runs: 2, minutes: 10, models: model } }],
    [9, { Nightly: { runs: 1, minutes: 4, models: model }, Weekly: { runs: 1, minutes: 3, models: {} } }],
  ]) {
    assert.equal((await ws.send({ machine: 'm1', from: day(d), to: day(d), rows: [row(day(d), r)] })).status, 200);
  }
  await ws.web.post('/api/app/connections', { routine: 'Code Review' });
  assert.equal(
    (await ws.web.get('/api/app/routines?days=7')).data.totals.before,
    null,
    'only a part of the week before is known: its total would say a rise that is none',
  );
  await ws.send({ machine: 'm1', from: day(20), to: day(20), rows: [row(day(20), {})] });
  const d = (await ws.web.get('/api/app/routines?days=7')).data;
  assert.deepEqual(
    d.routines.map((r) => [r.name, r.state, r.kind, r.now.runs, r.before.runs]),
    [
      ['Weekly', 'stopped', 'scheduled', 0, 1],
      ['Code Review', 'waiting', 'cloud', 0, 0],
      ['Nightly', 'ok', 'scheduled', 2, 1],
    ],
  );
  const nightly = d.routines.find((r) => r.name === 'Nightly');
  assert.deepEqual([nightly.now.cost, nightly.before.cost], [2, 2], 'the same model use on each day costs the same');
  assert.equal(nightly.series.length, 7);
  assert.equal(
    nightly.series.reduce((a, s) => a + s.runs, 0),
    2,
  );
  assert.deepEqual([d.active, d.totals.now.runs, d.totals.before.runs], [1, 2, 2]);
  // Home carries the same, in short.
  const home = (await ws.web.get('/api/app/home?days=7')).data;
  assert.deepEqual(
    [home.routines.total, home.routines.active, home.routines.look.map((x) => x.name)],
    [3, 1, ['Weekly', 'Code Review']],
  );
  assert.deepEqual(
    home.projects.map((p) => p.name),
    ['api'],
  );
  // The profile lists the routines Sessions can be filtered by.
  assert.deepEqual((await ws.web.get('/api/app/me')).data.routines.sort(), ['Nightly', 'Weekly']);
});

test('only the person who ran a session gets a way to open it', () => {
  const run = {
    id: 's:0',
    session: 'abc-123',
    person: { id: 'u1', name: 'Adam' },
    remote: 'session_01AAAAAAAAAAAAAAAAAAAAAA',
  };
  assert.deepEqual(ownRun(run, 'u1'), {
    id: 's:0',
    session: 'abc-123',
    person: { id: 'u1', name: 'Adam' },
    mine: true,
    open: 'https://claude.ai/code/session_01AAAAAAAAAAAAAAAAAAAAAA',
  });
  assert.deepEqual(ownRun(run, 'u2'), {
    id: 's:0',
    session: 'abc-123',
    person: { id: 'u1', name: 'Adam' },
    mine: false,
    open: null,
  });
  assert.equal(ownRun({ ...run, remote: 'https://evil.example' }, 'u1').open, null);
  // A cloud run opens on claude.ai; a local one copies its id, ready for claude --resume; another person's shows nothing.
  assert.match(
    openHtml(ownRun(run, 'u1')),
    /href="https:\/\/claude\.ai\/code\/session_01AAAAAAAAAAAAAAAAAAAAAA" target="_blank" rel="noopener"[^>]*>Open in Claude ↗<\/a>/,
  );
  assert.match(
    openHtml(ownRun({ ...run, remote: null }, 'u1')),
    /<button type="button" class="open-btn" data-copy-session="abc-123"[^>]*>Copy session id<\/button>/,
  );
  assert.match(
    openHtml({ mine: true, session: 'abc-123', routine: 'nightly', start: '2026-12-19T14:21:00Z' }),
    /data-copy-session="abc-123"/,
  );
  assert.equal(openHtml(ownRun(run, 'u2')), '');
  assert.equal(openHtml({ mine: true, session: '"><img>' }).includes('<img>'), false);
});

test('every routine shows: the machine lists its scheduled tasks, an agent its cloud routines, and one that runs but sends nothing needs a look', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const post = (body) => client(ws.srv.origin).post('/api/v1/routines', body, ws.auth);
  const ago = (n) => new Date(Date.now() - n * 86400000).toISOString();
  assert.equal((await post({ kind: 'nope', routines: [] })).status, 400);
  assert.equal((await post({ kind: 'cloud', routines: 'x' })).status, 400);
  assert.equal((await client(ws.srv.origin).post('/api/v1/routines', { kind: 'cloud', routines: [] })).status, 401);
  // A cloud list: one that ran on claude.ai yesterday, one that never ran, one paused. A name twice counts once; a bad id is dropped.
  let r = await post({
    kind: 'cloud',
    routines: [
      {
        name: 'Code Review',
        schedule: '0 7 * * 1-5',
        enabled: true,
        id: 'trig_01BBBBBBBBBBBBBBBBBBBBBB',
        last_run_at: ago(1),
        prompt: 'secret',
      },
      { name: 'code review', enabled: true },
      { name: 'Weekly refresh', enabled: true, id: 'not-a-trigger' },
      { name: 'Old', enabled: false, last_run_at: 'not a date' },
      { name: '' },
      null,
    ],
  });
  assert.deepEqual([r.status, r.data], [200, { saved: 3 }]);
  assert.deepEqual((await post({ kind: 'scheduled', routines: [{ name: 'inbox-daily' }] })).data, { saved: 1 });
  let d = (await ws.web.get('/api/app/routines?days=7')).data;
  assert.deepEqual(
    d.routines.map((x) => [x.name, x.state, x.kind]),
    [
      ['Code Review', 'off', 'cloud'],
      ['Weekly refresh', 'waiting', 'cloud'],
      ['Old', 'paused', 'cloud'],
      ['inbox-daily', 'quiet', 'scheduled'],
    ],
  );
  const cr = d.routines[0];
  assert.deepEqual(
    [cr.schedule, cr.enabled, cr.ref, cr.people],
    ['0 7 * * 1-5', 1, 'trig_01BBBBBBBBBBBBBBBBBBBBBB', ['Adam']],
  );
  assert.equal(d.routines[1].ref, null);
  assert.equal(d.counted, 2, 'a paused routine and a quiet scheduled task are listed, not counted');
  assert.match(attention(cr), /^Runs on claude\.ai, last on \d+ [A-Z][a-z]{2}, and sends no data yet$/);
  // Its first run counted: it runs. A new list replaces the old one of the same kind, and leaves the other kind.
  const model = { 'claude-opus-5-5': { in: 0, out: 1000, cr: 0, cw: 0 } };
  await ws.send({
    machine: 'c-1',
    from: ago(0).slice(0, 10),
    to: ago(0).slice(0, 10),
    rows: [
      {
        day: ago(0).slice(0, 10),
        project: 'api',
        sessions: 1,
        minutes: 5,
        tool_calls: 0,
        edits: 0,
        commands: 0,
        errors: 0,
        models: model,
        routines: { 'Code Review': { runs: 1, minutes: 5, models: model } },
      },
    ],
  });
  await post({ kind: 'cloud', routines: [{ name: 'Code Review', enabled: true, last_run_at: ago(0) }] });
  d = (await ws.web.get('/api/app/routines?days=7')).data;
  assert.deepEqual(
    d.routines.map((x) => [x.name, x.state]),
    [
      ['Code Review', 'ok'],
      ['inbox-daily', 'quiet'],
    ],
  );
  const home = (await ws.web.get('/api/app/home?days=7')).data;
  assert.deepEqual([home.routines.total, home.routines.look], [1, []]);
  // Cloud data now arrives: a routine that last ran before that waits for its next run, and asks for no setup.
  await post({
    kind: 'cloud',
    routines: [
      { name: 'Code Review', enabled: true, last_run_at: ago(0) },
      { name: 'Eval refresh', enabled: true, last_run_at: ago(2) },
    ],
  });
  d = (await ws.web.get('/api/app/routines?days=7')).data;
  const er = d.routines.find((x) => x.name === 'Eval refresh');
  assert.deepEqual([er.state, er.setUp], ['waiting', true]);
  assert.equal(attention(er), 'Set up, sends data from its next run');
});

test('the plugin reads the names of the scheduled tasks on this machine, and nothing when there is no folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-tasks-'));
  fs.mkdirSync(path.join(dir, 'nightly-check'));
  fs.writeFileSync(
    path.join(dir, 'nightly-check', 'SKILL.md'),
    '---\nname: "Nightly check"\ndescription: x\n---\nDo the thing.',
  );
  fs.mkdirSync(path.join(dir, 'no-file'));
  fs.writeFileSync(path.join(dir, 'stray.txt'), 'x');
  assert.deepEqual(scheduledTasks(dir), [{ name: 'Nightly check' }]);
  assert.equal(scheduledTasks(path.join(dir, 'missing')), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a schedule reads in words when it has a common shape', () => {
  const words = {
    '0 * * * *': 'every hour',
    '15 * * * *': 'every hour at :15',
    '30 * * * 1-5': 'weekdays, every hour at :30',
    '0,30 * * * *': '2 times an hour',
    '*/15 * * * *': 'every 15 minutes',
    '* * * * *': 'every minute',
    '0 */2 * * *': 'every 2 hours',
    '30 8 * * *': 'every day at 8:30',
    '0 9 * * 1-5': 'weekdays at 9:00',
    '0 9 * * MON-FRI': 'weekdays at 9:00',
    'CRON_TZ=Europe/Paris 0 9 * * 1': 'Mondays at 9:00',
    '0 9 * * 7': 'Sundays at 9:00',
    '0 9 * * 1,3,5': 'Mondays, Wednesdays and Fridays at 9:00',
    '5 9,17 * * 0,6': 'weekends at 9:05, 17:05',
    '0 7,9,11,12,15,17,18 * * 1-5': 'weekdays, 7 times',
    '0 0,3,6,9,12,15,18,21 * * *': '8 times a day',
    '0 9 1 * *': 'on the 1st at 9:00',
    '0 9 1,15 * *': 'on the 1st and 15th at 9:00',
    '@daily': 'every day at 0:00',
    // What has no short name stays as it was written.
    '0 9 1 1 *': '0 9 1 1 *',
    '0 9 1 * 1': '0 9 1 * 1',
    '0 9 * * 1#2': '0 9 * * 1#2',
    '0 61 * * *': '0 61 * * *',
    'every now and then': 'every now and then',
  };
  for (const [cron, said] of Object.entries(words)) assert.equal(cronWords(cron), said, cron);
  assert.equal(cronWords(null), '');
});

test('a cloud run is named by its prompt: only a fingerprint leaves the machine, and the file keeps no prompt', async (tc) => {
  const prompt = 'I need you to check the PR that have me as reviewer,\n  review them and post your comments.';
  assert.equal(
    promptFp(prompt),
    promptFp('I need you to check the PR that have me as reviewer, review them and post your comments. '),
  );
  assert.match(promptFp(prompt), /^[a-f0-9]{32}$/);
  assert.equal(promptFp('   '), null);
  // A run's first message: the prompt and claude.ai's note on when it fired.
  assert.equal(
    promptFp(
      `${prompt}\n<system-reminder>This task fired at Sat 2026-12-19 14:21:50 UTC. Treat this as the current date.</system-reminder>`,
    ),
    promptFp(prompt),
  );
  assert.equal(promptFp(`${prompt} <system-reminder>cut short`), promptFp(prompt));
  // What Claude wrote during the setup: prompts included. Read once, the file holds fingerprints only.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-home-'));
  fs.writeFileSync(
    path.join(home, 'routines.json'),
    JSON.stringify({
      cloud: [
        {
          name: 'Code Review',
          schedule: '0 7 * * 1-5',
          enabled: true,
          id: 'trig_01BBBBBBBBBBBBBBBBBBBBBB',
          last_run_at: '2026-12-19T11:55:43Z',
          prompt,
        },
        { name: '' },
        null,
      ],
    }),
  );
  const list = readCloudRoutines(home);
  assert.deepEqual(list, [
    {
      name: 'Code Review',
      schedule: '0 7 * * 1-5',
      enabled: true,
      id: 'trig_01BBBBBBBBBBBBBBBBBBBBBB',
      last_run_at: '2026-12-19T11:55:43Z',
      fp: promptFp(prompt),
    },
  ]);
  const kept = fs.readFileSync(path.join(home, 'routines.json'), 'utf8');
  assert.equal(kept.includes('reviewer'), false, 'no prompt is kept');
  assert.deepEqual(readCloudRoutines(home), list);
  assert.equal(readCloudRoutines(path.join(home, 'none')), null);
  fs.rmSync(home, { recursive: true, force: true });

  // The server: the fingerprint names the routine for its owner only, and campaigns can pick a listed routine.
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const api = client(ws.srv.origin);
  assert.deepEqual(
    (await api.post('/api/v1/routines', { kind: 'cloud', routines: [...list, { name: 'Bad fp', fp: 'xyz' }] }, ws.auth))
      .data,
    { saved: 2 },
  );
  assert.deepEqual((await api.get(`/api/v1/routines/name?fp=${promptFp(prompt)}`, ws.auth)).data, {
    name: 'Code Review',
  });
  assert.deepEqual((await api.get(`/api/v1/routines/name?fp=${promptFp('another prompt')}`, ws.auth)).data, {
    name: null,
  });
  assert.equal((await api.get('/api/v1/routines/name?fp=nope', ws.auth)).status, 400);
  assert.equal((await api.get(`/api/v1/routines/name?fp=${promptFp(prompt)}`)).status, 401);
  assert.deepEqual((await ws.web.get('/api/app/workspace')).data.routines, ['Bad fp', 'Code Review']);
  // An upload named by that fingerprint counts as a run of the routine.
  const day = new Date().toISOString().slice(0, 10);
  const model = { 'claude-opus-5-5': { in: 0, out: 1000, cr: 0, cw: 0 } };
  await ws.send({
    machine: 'c-abc',
    from: day,
    to: day,
    rows: [
      {
        day,
        project: 'api',
        sessions: 1,
        minutes: 3,
        tool_calls: 0,
        edits: 0,
        commands: 0,
        errors: 0,
        models: model,
        routines: { 'Code Review': { runs: 1, minutes: 3, models: model } },
      },
    ],
  });
  const r = (await ws.web.get('/api/app/routines?days=7')).data.routines.find((x) => x.name === 'Code Review');
  assert.deepEqual([r.state, r.kind, r.now.runs], ['ok', 'cloud', 1]);
});

test('the opening prompt of a transcript is read, and is not one of the counts sent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-open-'));
  const file = path.join(dir, 's.jsonl');
  const at = new Date().toISOString();
  fs.writeFileSync(
    file,
    [
      { type: 'user', sessionId: 's', timestamp: at, message: { role: 'user', content: 'Review the open PRs.' } },
      {
        type: 'assistant',
        sessionId: 's',
        timestamp: at,
        message: {
          role: 'assistant',
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: 'ok' }],
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      { type: 'user', sessionId: 's', timestamp: at, message: { role: 'user', content: 'And the drafts.' } },
    ]
      .map((o) => JSON.stringify(o))
      .join('\n'),
  );
  assert.equal(readTranscript(file, 0).opening, 'Review the open PRs.');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a cloud setup that saved the plugin waits for the next run, it does not ask again', async (tc) => {
  // The machine keeps when the cloud copy was saved, and sends it with the list.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-setup-'));
  const { readCloudSetup } = await import('../plugin/lib/routines.mjs');
  fs.writeFileSync(
    path.join(dir, 'routines.json'),
    JSON.stringify({
      cloud: [{ name: 'Code Review', prompt: 'Review the PRs.' }],
      cloudSetupAt: '2026-12-19T22:00:00Z',
    }),
  );
  assert.equal(readCloudRoutines(dir).length, 1);
  assert.equal(readCloudSetup(dir).at, '2026-12-19T22:00:00.000Z', 'kept after the prompts are dropped');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'routines.json'), 'utf8')).cloud[0].prompt, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
  // The server: listed with a setup time, the routine counts as set up before any run.
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const post = (body) => client(ws.srv.origin).post('/api/v1/routines', body, ws.auth);
  await post({ kind: 'cloud', routines: [{ name: 'Code Review', enabled: true }] });
  assert.equal(
    (await ws.web.get('/api/app/routines?days=30')).data.routines.find((x) => x.name === 'Code Review').setUp,
    false,
  );
  await post({ kind: 'cloud', routines: [{ name: 'Code Review', enabled: true }], setupAt: new Date().toISOString() });
  assert.equal(
    (await ws.web.get('/api/app/routines?days=30')).data.routines.find((x) => x.name === 'Code Review').setUp,
    true,
  );
});

test('the cloud copy holds its server and token, and works in the cloud only', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-copy-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-home-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(
    path.join(home, '.claude', 'settings.json'),
    JSON.stringify({ env: { CLAUDEQL_URL: 'https://q.test/', CLAUDEQL_TOKEN: 'ai_from_settings' } }),
  );
  const r = spawnSync(process.execPath, ['plugin/scripts/cloud-copy.mjs', '--out', path.join(out, 'c')], {
    env: { ...process.env, CLAUDEQL_URL: '', CLAUDEQL_TOKEN: '', HOME: home, USERPROFILE: home },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.includes('ai_from_settings'), false, 'the token is not printed');
  const dir = path.join(out, 'c');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'cloud.json'), 'utf8')), {
    url: 'https://q.test',
    token: 'ai_from_settings',
  });
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8')).name,
    'claudeql-cloud',
  );
  assert.ok(fs.existsSync(path.join(dir, 'hooks', 'hooks.json')));
  const read = (remote) =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        'const { config } = await import(process.argv[1]); console.log(JSON.stringify(config()));',
        pathToFileURL(path.join(dir, 'lib', 'client.mjs')).href,
      ],
      {
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          CLAUDEQL_SETTINGS: path.join(home, 'none.json'),
          ...(remote ? { CLAUDE_CODE_REMOTE: 'true' } : {}),
        },
        encoding: 'utf8',
      },
    ).stdout.trim();
  assert.equal(read(false), 'null', 'on a machine the copy does nothing');
  const start = (root, remote) =>
    spawnSync(process.execPath, [path.join(root, 'scripts', 'hook.mjs')], {
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's', cwd: out }),
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        CLAUDEQL_SETTINGS: path.join(home, 'none.json'),
        CLAUDEQL_STATE_DIR: path.join(out, 'state'),
      },
      encoding: 'utf8',
    }).stdout;
  assert.equal(start(dir), '', 'on a machine the copy says nothing at session start');
  assert.equal(start('plugin'), '', 'the machine plugin with no settings is silent: it may only be used for /claudeql');
  assert.deepEqual(JSON.parse(read(true)), { url: 'https://q.test', token: 'ai_from_settings', server: 'claudeql' });
  assert.equal(
    spawnSync(process.execPath, ['plugin/scripts/cloud-copy.mjs', '--out', path.join(out, 'd')], {
      env: { ...process.env, CLAUDEQL_URL: '', CLAUDEQL_TOKEN: '', HOME: out, USERPROFILE: out },
      encoding: 'utf8',
    }).status,
    2,
    'no token, no copy',
  );
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

test('each routine carries its runs of the period before, step for step under this period', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const row = (d, routines) => ({
    day: d,
    project: 'api',
    sessions: 1,
    minutes: 5,
    tool_calls: 0,
    edits: 0,
    commands: 0,
    errors: 0,
    models: {},
    routines,
  });
  for (const [d, runs] of [
    [1, 2],
    [9, 3],
  ])
    await ws.send({
      machine: 'm1',
      from: day(d),
      to: day(d),
      rows: [row(day(d), { Nightly: { runs, minutes: 4, models: {} } })],
    });
  const r = (await ws.web.get('/api/app/routines?days=7')).data.routines.find((x) => x.name === 'Nightly');
  assert.equal(r.beforeSeries.length, 7);
  // Nine days ago is two days before the day seven days ago: it faces two days ago, the fifth of seven steps.
  assert.deepEqual([r.series[5].runs, r.beforeSeries[4], r.beforeSeries.reduce((a, b) => a + b, 0)], [2, 3, 3]);
});

test('an empty Routines page has one line and one button', async () => {
  const { routinePages } = await import('../web/routines.mjs');
  const was = { location: globalThis.location };
  try {
    globalThis.location = { hash: '#/routines?days=30' };
    const main = { innerHTML: '', querySelectorAll: () => [] };
    await routinePages({
      api: async () => ({ routines: [] }),
      esc: (v) => String(v ?? ''),
      $$: () => [],
      setCrumbs: () => {},
      ago: () => '',
      runsHref: () => '',
      claudeLink: (t) => `claude://${t.length}`,
      people: () => [],
    }).routinesPage(main);
    assert.match(main.innerHTML, /No routines yet/);
    assert.equal(
      (main.innerHTML.match(/List my cloud routines/g) ?? []).length,
      1,
      'the button once, not again in a head',
    );
    assert.equal(main.innerHTML.match(/<h1/g).length, 1);
  } finally {
    Object.assign(globalThis, was);
  }
});

test('a week that is over says nothing of the last run: it would read as if every routine had stopped', async () => {
  const { routinePages } = await import('../web/routines.mjs');
  const was = { location: globalThis.location };
  const heads = async (hash) => {
    globalThis.location = { hash };
    const main = { innerHTML: '', querySelectorAll: () => [] };
    const now = { runs: 168, minutes: 900, cost: 281, errors: 0 };
    const nightly = {
      name: 'nightly-review',
      kind: 'cloud',
      schedule: '0 * * * *',
      people: ['sara'],
      state: 'ok',
      now,
    };
    await routinePages({
      api: async () => ({ routines: [{ ...nightly, lastRun: '2026-12-20T10:00:00Z' }], totals: { now, before: now } }),
      esc: (v) => String(v ?? ''),
      $$: () => [],
      ago: () => '5d ago',
      runsHref: () => '',
      claudeLink: () => '',
      people: () => [],
    }).routinesPage(main);
    return [...main.innerHTML.matchAll(/<th [^>]*>([^<]*)/g)].map((m) => m[1]);
  };
  try {
    assert.deepEqual(await heads('#/routines?days=30'), ['Routine', 'Runs', 'Cost', 'Last run', '']);
    assert.deepEqual(await heads('#/routines?week=last'), ['Routine', 'Runs', 'Cost', '']);
  } finally {
    Object.assign(globalThis, was);
  }
});
