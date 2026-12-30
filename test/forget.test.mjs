// Deleting a workspace takes everything it held, from every table there is or will be, and nothing of anybody else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, signUp, enter } from './helpers.mjs';

const tablesOf = (db) =>
  db
    .all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .map(({ name }) => ({ name, cols: db.all(`PRAGMA table_info(${name})`) }));
const count = (db, t) => db.get(`SELECT COUNT(*) AS n FROM ${t}`).n;
const wsOf = (app, sub) => app.db.get('SELECT id, workspace_id AS ws FROM users WHERE clerk_id = ?', sub);

/** One more row in every table for this person, whatever its columns are called. */
function fillAll(db, { id: user, ws }, mark) {
  for (const { name, cols } of tablesOf(db)) {
    if (['users', 'workspaces', 'meta', 'forgotten', 'web_sessions', 'otel_running'].includes(name)) continue;
    const value = (c) =>
      c.name === 'workspace_id'
        ? ws
        : c.name === 'user_id'
          ? user
          : /INT|REAL/.test(c.type)
            ? 1
            : `${mark}_${name}_${c.name}`;
    const put = cols.filter((c) => c.notnull || c.pk || ['workspace_id', 'user_id'].includes(c.name));
    db.run(
      `INSERT INTO ${name} (${put.map((c) => c.name).join(', ')}) VALUES (${put.map(() => '?').join(', ')})`,
      ...put.map(value),
    );
  }
  db.run(
    'INSERT INTO otel_running (k, v, at) VALUES (?, 1, ?)',
    `cost|${user}|session|model||`,
    new Date().toISOString(),
  );
}

test('every table knows whose a row is, so that nothing can be left behind', async () => {
  const { app, close } = await startServer();
  try {
    const lost = tablesOf(app.db)
      .filter((t) => !t.cols.some((c) => ['workspace_id', 'user_id'].includes(c.name)))
      .map((t) => t.name);
    // workspaces: the row itself. otel_running: the person is in its key. meta, forgotten: nobody's.
    assert.deepEqual(
      lost,
      ['forgotten', 'meta', 'otel_running', 'workspaces'],
      'a new table needs workspace_id or user_id, or server/forget.mjs has to know it',
    );
  } finally {
    await close();
  }
});

test('the owner deletes the workspace: nothing is left of it, and the next one has all of theirs', async () => {
  const { origin, app, close } = await startServer({ openSignup: true });
  try {
    const { db } = app;
    const [adam, bob, sara] = [client(origin), client(origin), client(origin)];
    await signUp(adam, origin, 'user_adam', { workspaceName: 'Acme', name: 'Adam' });
    await signUp(sara, origin, 'user_sara', { workspaceName: 'Other', name: 'Sara' });
    const code = (await adam.get('/api/app/invite')).data.link.split('/').at(-1);
    await enter(bob, 'user_bob', { inviteCode: code, name: 'Bob' });
    const token = (await adam.post('/api/app/connections', { label: 'Laptop' })).data.token;
    assert.ok(token, 'a machine of Acme');
    const [a, b, n] = ['user_adam', 'user_bob', 'user_sara'].map((s) => wsOf(app, s));
    assert.equal(a.ws, b.ws);
    assert.notEqual(a.ws, n.ws);
    fillAll(db, a, 'a');
    fillAll(db, b, 'b');
    fillAll(db, n, 'n');
    const theirs = (t) =>
      count(
        db,
        `${t.name} ${t.cols.some((c) => c.name === 'workspace_id') ? `WHERE workspace_id = '${n.ws}'` : t.cols.some((c) => c.name === 'user_id') ? `WHERE user_id = '${n.id}'` : 'WHERE 0'}`,
      );
    const before = Object.fromEntries(tablesOf(db).map((t) => [t.name, theirs(t)]));

    assert.equal((await bob.post('/api/app/workspace/delete', { name: 'Acme' })).status, 403, 'only the owner');
    assert.equal((await adam.post('/api/app/workspace/delete', { name: 'Acm' })).status, 400, 'its name');
    assert.equal((await adam.post('/api/app/workspace/delete', {})).status, 400);
    assert.equal((await adam.get('/api/app/me')).data.workspace.name, 'Acme', 'still there');

    assert.equal((await adam.post('/api/app/workspace/delete', { name: ' acme ' })).status, 200);
    // At once: nobody is in, and nobody and nothing gets in.
    assert.equal((await adam.get('/api/app/me')).status, 401);
    assert.equal((await bob.get('/api/app/me')).status, 401);
    assert.equal((await adam.post('/api/v1/usage', {}, { authorization: `Bearer ${token}` })).status, 401);
    assert.equal((await adam.get(`/api/auth/invite/${code}`)).status, 404);
    assert.equal(db.get('SELECT 1 AS x FROM otel_running WHERE k LIKE ?', `%${b.id}%`), undefined);

    await app.sweep();
    for (const t of tablesOf(db)) {
      const text = JSON.stringify(db.all(`SELECT * FROM ${t.name}`));
      for (const gone of [a.ws, a.id, b.id, 'user_adam', 'user_bob'])
        assert.ok(!text.includes(gone), `${t.name} still holds ${gone}`);
      assert.equal(theirs(t), before[t.name], `${t.name}: Sara's rows`);
    }
    assert.equal(count(db, 'forgotten'), 0);
    assert.equal((await sara.get('/api/app/me')).data.workspace.name, 'Other');

    // Adam starts again as anybody new.
    assert.equal(
      (await enter(client(origin), 'user_adam', {})).data.ok,
      undefined,
      'asked for the name of a new workspace',
    );
  } finally {
    await close();
  }
});

test('a stop in the middle: the rest goes at the next clean-up, in pieces', async () => {
  const { origin, app, close } = await startServer({ openSignup: true });
  try {
    const c = client(origin);
    await signUp(c, origin, 'user_adam');
    const { ws, id } = wsOf(app, 'user_adam');
    app.db.tx(() => {
      for (let i = 0; i < 4100; i += 1)
        app.db.run(
          'INSERT INTO asks (workspace_id, user_id, question_id, at) VALUES (?,?,?,?)',
          ws,
          id,
          `q${i}`,
          '2026-01-01',
        );
    });
    await c.post('/api/app/workspace/delete', { name: 'Acme' });
    assert.equal(count(app.db, `asks WHERE workspace_id = '${ws}'`), 4100, 'the answer does not wait for the rows');
    assert.deepEqual(
      app.db.all('SELECT k FROM forgotten').map((x) => x.k),
      [`ws|${ws}`],
    );
    await app.tidy();
    assert.equal(count(app.db, 'asks'), 0);
    assert.equal(count(app.db, 'forgotten'), 0);
  } finally {
    await close();
  }
});

test('the sign-ins at Clerk go too: tried again when Clerk is away, kept for who is back', async () => {
  const asked = [];
  let up = false;
  const clerkApi = {
    emailOf: async () => null,
    invite: async () => {},
    forget: async (id) => {
      asked.push(id);
      if (!up) throw new Error('away');
    },
  };
  const { origin, app, close } = await startServer({ openSignup: true, clerkApi });
  const quiet = console.error;
  console.error = () => {};
  try {
    const [adam, bob] = [client(origin), client(origin)];
    await signUp(adam, origin, 'user_adam');
    await enter(bob, 'user_bob', {
      inviteCode: (await adam.get('/api/app/invite')).data.link.split('/').at(-1),
      name: 'Bob',
    });
    await adam.post('/api/app/workspace/delete', { name: 'Acme' });
    await app.sweep();
    assert.deepEqual(asked.sort(), ['user_adam', 'user_bob']);
    assert.deepEqual(
      app.db.all('SELECT k FROM forgotten ORDER BY k').map((x) => x.k),
      ['clerk|user_adam', 'clerk|user_bob'],
      'Clerk was away: both stay on the list',
    );
    await signUp(bob, origin, 'user_bob', { workspaceName: 'Bob again' });
    up = true;
    asked.length = 0;
    await app.sweep();
    assert.deepEqual(asked, ['user_adam'], 'Bob has a workspace again, so his sign-in stays');
    assert.equal(count(app.db, 'forgotten'), 0);
  } finally {
    console.error = quiet;
    await close();
  }
});

test('a person who is removed leaves no telemetry and no sign-in behind', async () => {
  const asked = [];
  const { origin, app, close } = await startServer({
    openSignup: true,
    clerkApi: {
      emailOf: async () => null,
      invite: async () => {},
      forget: async (id) => {
        asked.push(id);
      },
    },
  });
  try {
    const [adam, bob] = [client(origin), client(origin)];
    await signUp(adam, origin, 'user_adam');
    await enter(bob, 'user_bob', {
      inviteCode: (await adam.get('/api/app/invite')).data.link.split('/').at(-1),
      name: 'Bob',
    });
    const [a, b] = ['user_adam', 'user_bob'].map((s) => wsOf(app, s));
    for (const u of [a, b])
      app.db.run(
        'INSERT INTO otel_running (k, v, at) VALUES (?, 1, ?)',
        `tokens|${u.id}|session|model||`,
        new Date().toISOString(),
      );
    assert.equal((await adam.post(`/api/app/people/${b.id}/remove`)).status, 200);
    await app.sweep();
    assert.deepEqual(
      app.db.all('SELECT k FROM otel_running').map((x) => x.k),
      [`tokens|${a.id}|session|model||`],
    );
    assert.deepEqual(asked, ['user_bob']);
    assert.equal((await bob.get('/api/app/me')).status, 401);
    assert.equal((await adam.get('/api/app/me')).status, 200);
  } finally {
    await close();
  }
});
