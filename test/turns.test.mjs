// Many people at once: nobody waits for what somebody else asked a hundred times, and a team that opens one page together waits once.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { turns } from '../server/turns.mjs';
import { SHARED, isShared, keptAnswers } from '../server/kept.mjs';
import { startServer, client, signUp, enter, tempDir, ROOT } from './helpers.mjs';

test('requests take turns by who asks, and a newcomer goes next', async () => {
  const turn = turns();
  const said = [];
  const ask = (who, n) =>
    Array.from({ length: n }, (_, i) =>
      turn(who).then(() => {
        said.push(`${who}${i}`);
        if (said.length === 3) all.push(...ask('b', 2), ...ask('c', 1)); // while a is served its third
      }),
    );
  const all = ask('a', 8);
  for (let i = 0; i < all.length; i += 1) await all[i];
  await Promise.all(all);
  assert.deepEqual(said, ['a0', 'a1', 'a2', 'b0', 'c0', 'a3', 'b1', 'a4', 'a5', 'a6', 'a7']);
});

test('one person cannot fill the line: from 200 on they are told to wait, others are not', async () => {
  const turn = turns();
  const mine = Array.from({ length: 200 }, () => turn('a'));
  await assert.rejects(turn('a'), (e) => e.status === 429);
  await turn('b');
  await Promise.all(mine);
  await turn('a');
});

test('what a team shares says the same to everybody in it', async () => {
  const file = path.join(tempDir(), 'demo.db');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/demo-data.mjs'), '--db', file], { stdio: 'ignore' });
  const { origin, app, close } = await startServer({ dbFile: file, slowAnswer: Infinity });
  try {
    const cookies = app.db.all('SELECT id FROM users ORDER BY created_at LIMIT 2').map(({ id }) => {
      let cookie;
      app.startSession(
        {
          setHeader: (_, v) => {
            cookie = v.split(';')[0];
          },
        },
        id,
      );
      return cookie;
    });
    assert.equal(new Set(cookies).size, 2);
    const asks = { browse: '?type=skill', related: '?type=skill&name=review-pr', tool: '?kind=skill&name=review-pr' };
    const views = app.db.all('SELECT id FROM boards').map(({ id }) => `/api/app/boards/${id}`);
    assert.ok(views.length > 1 && views.every(isShared) && !isShared(`${views[0]}/export`));
    for (const p of [...SHARED, ...views]) {
      const url = `${p}${asks[p.split('/').at(-1)] ?? '?'}&days=30`;
      const [a, b] = await Promise.all(cookies.map((cookie) => client(origin).get(url, { cookie })));
      assert.equal(a.status, 200, `${url}: ${a.text.slice(0, 200)}`);
      assert.equal(a.text, b.text, `${url} depends on who asks: take it out of SHARED (server/kept.mjs)`);
    }
  } finally {
    await close();
  }
});

test('a slow answer is given again to the team, until somebody changes something', async () => {
  const { origin, app, close } = await startServer({ openSignup: true, slowAnswer: 0 });
  try {
    const [adam, bob, sara] = [client(origin), client(origin), client(origin)];
    await signUp(adam, origin, 'user_adam');
    await enter(bob, 'user_bob', {
      inviteCode: (await adam.get('/api/app/invite')).data.link.split('/').at(-1),
      name: 'Bob',
    });
    await signUp(sara, origin, 'user_sara', { workspaceName: 'Other', name: 'Sara' });
    const { workspace_id: ws, id } = app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_adam'");
    const cost = async (c, h) => (await c.get('/api/app/usage?days=30', h)).text;
    const empty = await cost(adam);
    const day = new Date().toISOString().slice(0, 10);
    app.db.run(
      "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES (?,?,'m',?,'kept-project',3,42,5,1,1,0)",
      ws,
      id,
      day,
    );
    assert.equal(await cost(bob), empty, 'worked out for Adam a moment ago');
    assert.ok(!(await cost(sara)).includes('kept-project'), 'another workspace');
    assert.notEqual(await cost(bob, { 'x-claudeql-tz': '60' }), empty, 'another time zone is another question');
    await bob.post('/api/app/workspace', { dailyCap: 20 });
    const fresh = await cost(adam);
    assert.notEqual(fresh, empty, 'a change in the workspace: worked out anew');
    assert.ok(fresh.includes('kept-project'));
    // What Claude writes shows at once too.
    const token = (await adam.post('/api/app/connections', { label: 'Laptop', agent: true })).data.token;
    app.db.run('UPDATE connections SET agent = 1');
    const views = async () => (await adam.get('/api/app/boards')).data.boards.map((b) => b.name);
    await views();
    const made = await client(origin).post(
      '/api/v1/boards',
      { name: 'By Claude', blocks: [] },
      { authorization: `Bearer ${token}` },
    );
    assert.equal(made.status, 200, made.text);
    assert.ok((await views()).includes('By Claude'));
    // An opened view is kept as well, and one that changes it has the new one at once, with the moment it was saved.
    const view = async (c) => (await c.get(`/api/app/boards/${made.data.id}`)).data;
    const before = await view(adam);
    app.db.run("UPDATE boards SET name = 'Behind its back' WHERE id = ?", made.data.id);
    assert.deepEqual(await view(bob), before, 'worked out for Adam a moment ago');
    const saved = await bob.post(`/api/app/boards/${made.data.id}`, { name: 'By Bob', was: before.updatedAt });
    assert.equal(saved.status, 200, saved.text);
    const after = await view(adam);
    assert.deepEqual([after.name, after.updatedAt], ['By Bob', saved.data.updatedAt]);
    const bobId = app.db.get("SELECT id FROM users WHERE clerk_id = 'user_bob'").id;
    await cost(bob);
    await adam.post(`/api/app/people/${bobId}/remove`);
    assert.equal((await bob.get('/api/app/usage?days=30')).status, 401, 'who is out gets nothing, kept or not');
  } finally {
    await close();
  }
});

test('who watches a page sees what comes in, though the answer from before is still kept', async () => {
  const { origin, app, close } = await startServer({ slowAnswer: 0 });
  try {
    const adam = client(origin);
    await signUp(adam, origin, 'user_adam');
    const { workspace_id: ws, id } = app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_adam'");
    const { id: laptop, token } = (await adam.post('/api/app/connections', { label: 'Laptop' })).data;
    const [cost, pulse] = ['/api/app/usage?days=30', '/api/app/pulse'].map((p) => async () => (await adam.get(p)).text);
    const comes = (project) => {
      app.db.run(
        "INSERT INTO usage_days (workspace_id, user_id, machine, day, project, sessions, minutes, tool_calls, edits, commands, errors) VALUES (?,?,'m',?,?,3,42,5,1,1,0)",
        ws,
        id,
        new Date().toISOString().slice(0, 10),
        project,
      );
    };
    const quiet = await pulse();
    await cost();
    comes('one');
    assert.equal(await pulse(), quiet);
    assert.ok(!(await cost()).includes('"one"'), 'nothing was heard: the answer from a moment ago');
    app.db.run(
      "INSERT INTO usage_sent (workspace_id, user_id, machine, connection_id, at) VALUES (?,?,'m',?,?)",
      ws,
      id,
      laptop,
      new Date().toISOString(),
    );
    assert.notEqual(await pulse(), quiet);
    assert.ok((await cost()).includes('"one"'), 'heard, so read anew');
    // A computer that just connected: whoever looks sees it, with no word before.
    comes('two');
    assert.ok(!(await cost()).includes('"two"'));
    assert.equal(
      (await client(origin).post('/api/v1/connected', {}, { authorization: `Bearer ${token}` })).status,
      200,
    );
    assert.ok((await cost()).includes('"two"'));
  } finally {
    await close();
  }
});

test('the price question takes what changed to stay from the weeks that are there, also after new usage came in', async () => {
  const file = path.join(tempDir(), 'demo.db');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/demo-data.mjs'), '--db', file], { stdio: 'ignore' });
  const { origin, app, close } = await startServer({ dbFile: file, slowAnswer: 0 });
  try {
    const { db } = app;
    const user = db.get('SELECT id, workspace_id AS ws FROM users ORDER BY created_at LIMIT 1');
    let cookie;
    app.startSession({ setHeader: (_, v) => (cookie = v.split(';')[0]) }, user.id);
    const get = async (p) => {
      const r = await client(origin).get(`/api/app/${p}`, { cookie });
      assert.equal(r.status, 200, `${p}: ${r.text.slice(0, 200)}`);
      return r.data;
    };
    // Only the weeks read the runs of every routine day by day.
    let worked = 0;
    const read = db.all;
    db.all = (sql, ...args) => {
      if (/runs AS v FROM usage_routine_runs/.test(sql)) worked += 1;
      return read.call(db, sql, ...args);
    };
    await get('weeks');
    assert.equal(worked, 1, 'the weeks are worked out');
    const [first] = (await get('cuts?days=30')).lines;
    await get('cuts?days=30&week=last');
    assert.equal(worked, 1, 'and not again for the price question, whatever its period');
    // New usage: what an open page asks for is read again, and what is of days that are over stays.
    await get('pulse');
    db.run('UPDATE usage_sent SET at = ? WHERE workspace_id = ?', '2099-01-01T00:00:00.000Z', user.ws);
    await get('pulse');
    assert.deepEqual((await get('cuts?days=30')).lines[0], first);
    assert.equal(worked, 1);
    await get('weeks');
    assert.equal(worked, 2, 'the weeks have the running one: they are worked out anew');
    await client(origin).post('/api/app/workspace', { dailyCap: 20 }, { cookie });
    assert.deepEqual((await get('cuts?days=30')).lines[0], first);
    assert.equal(worked, 3, 'somebody changed something: all of it is worked out anew');
  } finally {
    await close();
  }
});

test('kept answers: only slow ones, not for long, and never more than fits', async () => {
  const k = keptAnswers(100);
  const of = (n) => ({ ws: 'w', raw: Buffer.alloc(n), zip: null });
  k.put('quick', 99, of(1));
  assert.equal(k.get('quick'), null);
  for (let i = 0; i < 6; i += 1) k.put(`k${i}`, 100, of(3 * 1024 * 1024));
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((i) => Boolean(k.get(`k${i}`))),
    [false, false, true, true, true, true],
  );
  k.put('huge', 100, of(5 * 1024 * 1024));
  assert.equal(k.get('huge'), null);
  k.forget('w');
  assert.equal(k.get('k5'), null);
});

test('what a page asks about the setup is worked out once for a company, and each person gets their own steps', async () => {
  const { origin, app, close } = await startServer({ slowAnswer: 0 });
  try {
    const [adam, bob] = [client(origin), client(origin)];
    await signUp(adam, origin, 'user_adam');
    await enter(bob, 'user_bob', {
      inviteCode: (await adam.get('/api/app/invite')).data.link.split('/').at(-1),
      name: 'Bob',
    });
    const { workspace_id: ws, id } = app.db.get("SELECT id, workspace_id FROM users WHERE clerk_id = 'user_adam'");
    await adam.post('/api/app/connections', { label: 'Laptop' });
    app.db.run('UPDATE connections SET last_used_at = ? WHERE user_id = ?', new Date().toISOString(), id);
    const start = async (c) => (await c.get('/api/app/start')).data;
    assert.deepEqual([(await start(adam)).steps.connected, (await start(bob)).steps.connected], [true, false]);
    // The rest is kept for a moment, for both.
    app.db.run(
      "INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses) VALUES (?,?,'m',?,'checkout','mcp','linear',9)",
      ws,
      id,
      new Date().toISOString().slice(0, 10),
    );
    assert.equal((await start(bob)).mcp, null, 'worked out a moment ago');
    await adam.post('/api/app/workspace', { dailyCap: 20 });
    assert.equal((await start(bob)).mcp, 'linear', 'a change in the workspace: worked out anew');
  } finally {
    await close();
  }
});
