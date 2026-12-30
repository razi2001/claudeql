// People: the owner removes a person and all they sent; each person connects only their own Claude Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, signUp, enter } from './helpers.mjs';
import { webSource } from './source.mjs';

test('the owner removes a person and everything their machines sent; nobody else removes anyone', async () => {
  const srv = await startServer();
  try {
    const owner = client(srv.origin);
    await signUp(owner, srv.origin, 'user_owner', { workspaceName: 'Acme', name: 'Adam' });
    const { invite } = (await owner.post('/api/app/people', { name: 'Bob' })).data;
    const bob = client(srv.origin);
    assert.equal((await enter(bob, 'user_bob', { inviteCode: invite.split('/').pop(), name: 'Bob' })).data.ok, true);
    const bobId = (await bob.get('/api/app/me')).data.user.id;
    const ownerId = (await owner.get('/api/app/me')).data.user.id;
    await bob.post('/api/app/connections', { label: 'Bob laptop' });

    // A member removes nobody, and nobody removes the owner or themselves.
    assert.equal((await bob.post(`/api/app/people/${ownerId}/remove`)).status, 403);
    assert.equal((await owner.post(`/api/app/people/${ownerId}/remove`)).status, 400);

    assert.equal((await owner.post(`/api/app/people/${bobId}/remove`)).data.ok, true);
    assert.equal(
      (await owner.get('/api/app/people')).data.people.some((p) => p.id === bobId),
      false,
    );
    assert.equal((await bob.get('/api/app/me')).status, 401, 'their sign-in ends');
    assert.equal(
      srv.app.db?.get?.('SELECT COUNT(*) AS n FROM connections WHERE user_id = ?', bobId)?.n ?? 0,
      0,
      'their machines are gone',
    );
  } finally {
    await srv.close();
  }
});

test("each person connects their own Claude Code, never someone else's", async () => {
  const srv = await startServer();
  try {
    const owner = client(srv.origin);
    await signUp(owner, srv.origin, 'user_owner2', { workspaceName: 'Beta', name: 'Adam' });
    const other = (await owner.post('/api/app/people', { name: 'Cy' })).data.id;
    assert.equal((await owner.post('/api/app/connections', { label: 'Cy laptop', userId: other })).status, 403);
    const me = (await owner.get('/api/app/me')).data.user.id;
    assert.ok((await owner.post('/api/app/connections', { label: 'Mine', userId: me })).data.token);
  } finally {
    await srv.close();
  }
});

test("a connection says when the plugin itself called, apart from Claude Code's telemetry", async () => {
  const srv = await startServer();
  try {
    const web = client(srv.origin);
    await signUp(web, srv.origin, 'user_plug', { workspaceName: 'Plug', name: 'Adam' });
    const me = (await web.get('/api/app/me')).data.user.id;
    const { token, id } = (await web.post('/api/app/connections', { label: 'Mac' })).data;
    const con = async () => (await web.get(`/api/app/people/${me}`)).data.connections.find((c) => c.id === id);
    assert.equal((await con()).plugin_at, null, 'nothing called yet');
    const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    await fetch(`${srv.origin}/api/otel/v1/metrics`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ resourceMetrics: [] }),
    });
    const t = await con();
    assert.ok(t.last_used_at, 'telemetry reaches the machine');
    assert.equal(t.plugin_at, null, 'telemetry is not the plugin');
    await fetch(`${srv.origin}/api/v1/rules?project=x`, { headers: h });
    assert.ok((await con()).plugin_at, 'a plugin call marks the plugin');

    // One that ran the command and had no session since is new, not broken: Claude Code brings the plugin with the next one.
    const code = (await web.post('/api/app/connect')).data.address.split('/c/')[1];
    const made = (await web.post('/api/connect', { code, label: 'PC' })).data.token;
    const pc = async () => (await web.get(`/api/app/people/${me}`)).data.connections.find((c) => c.label === 'PC');
    assert.equal((await pc()).fresh, true, 'its last 30 days are on the way');
    const with30 = { authorization: `Bearer ${made}`, 'content-type': 'application/json' };
    await fetch(`${srv.origin}/api/v1/connected`, { method: 'POST', headers: with30, body: '{}' });
    assert.deepEqual([(await pc()).fresh, (await pc()).plugin_at], [true, null]);
    srv.app.db.run(
      'UPDATE connections SET ready_at = ? WHERE label = ?',
      new Date(Date.now() - 3600000).toISOString(),
      'PC',
    );
    await fetch(`${srv.origin}/api/otel/v1/metrics`, {
      method: 'POST',
      headers: with30,
      body: JSON.stringify({ resourceMetrics: [] }),
    });
    assert.equal(
      (await pc()).fresh,
      false,
      'an hour later Claude Code calls and the plugin never did: now something is wrong',
    );
    assert.equal((await con()).fresh, false, 'and one from before the command is never new');
    const seen = webSource('people.mjs').split('export const ppSeen')[1].split(';')[0];
    assert.ok(
      seen.indexOf("c.fresh ? { tone: 'idle', words: 'No new session yet' }") <
        seen.indexOf("words: 'Plugin not running'") && seen.includes('c.fresh'),
      'new comes before broken',
    );
  } finally {
    await srv.close();
  }
});
