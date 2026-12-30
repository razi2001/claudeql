// One setup covers a person's machine, its scheduled tasks and their cloud routines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace, client } from './helpers.mjs';

test('a machine comes with one token for every cloud routine of its person, made once; that token sends like a machine', async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  const me = (await ws.web.get('/api/app/me')).data.user.id;
  // The first machine set up from the page brings the cloud token with it.
  const laptop = (await ws.web.post('/api/app/connections', { label: 'Laptop', withCloud: true })).data;
  assert.ok(
    laptop.token.startsWith('ai_') && laptop.cloud.token.startsWith('ai_') && laptop.cloud.token !== laptop.token,
  );
  // A second machine does not make a second one.
  const desk = (await ws.web.post('/api/app/connections', { label: 'Desk', withCloud: true })).data;
  assert.equal(desk.cloud, undefined);
  // Asked for by itself, as the Routines list does when the person has none.
  const mine = async () => (await ws.web.get(`/api/app/people/${me}`)).data.connections;
  const clouds = (await mine()).filter((c) => c.cloud);
  assert.deepEqual(
    clouds.map((c) => [c.label, c.routine]),
    [['Cloud routines', null]],
  );
  // The cloud token sends usage like any connection, and each run can name its routine.
  const today = new Date().toISOString().slice(0, 10);
  const auth = { authorization: `Bearer ${laptop.cloud.token}` };
  const sent = await client(ws.srv.origin).post(
    '/api/v1/usage',
    {
      machine: 'cloud-1',
      from: today,
      rows: [
        {
          day: today,
          project: 'api',
          sessions: 1,
          minutes: 2,
          tool_calls: 0,
          edits: 0,
          commands: 0,
          errors: 0,
          models: {},
          routines: { 'Code Review': { runs: 1, minutes: 2, models: {} } },
        },
      ],
    },
    auth,
  );
  assert.equal(sent.status, 200);
  assert.ok((await mine()).find((c) => c.cloud).last_used_at);
  // Revoked, it is made again with the next machine.
  await ws.web.post(`/api/app/connections/${clouds[0].id}/revoke`, {});
  assert.ok((await ws.web.post('/api/app/connections', { label: 'New laptop', withCloud: true })).data.cloud);
  // A machine set up some other way, or a routine by name, never brings one.
  assert.equal((await ws.web.post('/api/app/connections', { label: 'Script' })).data.cloud, undefined);
  assert.equal(
    (await ws.web.post('/api/app/connections', { routine: 'Nightly', withCloud: true })).data.cloud,
    undefined,
  );
  const cloud = (await ws.web.post('/api/app/connections', { cloud: true })).data;
  assert.equal(cloud.label, 'Cloud routines');
});

test("Home: a cloud token that called does not count as this person's machine", async (tc) => {
  const ws = await workspace();
  tc.after(() => ws.srv.close());
  // The workspace's own test connection never called: the machine is not connected.
  const made = (await ws.web.post('/api/app/connections', { cloud: true })).data;
  const today = new Date().toISOString().slice(0, 10);
  await client(ws.srv.origin).post(
    '/api/v1/usage',
    { machine: 'cloud-1', from: today, rows: [] },
    { authorization: `Bearer ${made.token}` },
  );
  assert.equal((await ws.web.get('/api/app/home?days=30')).data.mine, false);
});
