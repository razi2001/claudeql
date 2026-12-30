// End to end: the web API with a stand-in for Clerk, and the real hook run the way Claude Code runs it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  startServer,
  client,
  signUp,
  everyTask,
  enter,
  clerkToken,
  tempDir,
  runHook,
  runUsage,
  transcript,
  mcp,
  until,
} from './helpers.mjs';

let srv;
let web;
let env; // what the hook reads from Claude Code's settings, plus its own home
let dir;

before(async () => {
  srv = await startServer();
  web = client(srv.origin);
  dir = tempDir();
});
after(() => srv.close());

const stop = (file, extra = {}) =>
  runHook(
    { hook_event_name: 'Stop', session_id: 's1', transcript_path: file, cwd: dir, stop_hook_active: false, ...extra },
    env,
  );

test('the first person creates a workspace that starts with two questions on one topic; anyone else needs an invite', async () => {
  assert.equal((await signUp(web, srv.origin, 'user_adam')).status, 200);
  const { questions } = (await web.get('/api/app/questions')).data;
  assert.deepEqual(
    questions.map((q) => [q.text, q.kind, Boolean(q.problems)]),
    [
      ['Did you have everything you needed to finish this task?', 'yes_no', false],
      ['What information or doc was missing, if any?', 'text', true],
    ],
  );
  const [first] = (await web.get('/api/app/campaigns?days=7')).data.campaigns;
  assert.deepEqual(
    [first.name, first.questions, first.measures],
    ['What slows agents down', 2, 0],
    'tokens and minutes are in the usage already',
  );
  // From here on this team asks five, and three per task is the default: these tests ask everything, every time.
  await everyTask(web);
  assert.equal((await web.get('/api/app/questions')).data.questions.length, 5);
  assert.equal((await web.get('/api/app/workspace')).data.maxPerTask, 3);
  assert.equal((await web.post('/api/app/workspace', { maxPerTask: 0 })).status, 400);
  assert.equal((await web.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 })).status, 200);
  const eve = await enter(client(srv.origin), 'user_eve', { workspaceName: 'Evil', name: 'Eve' });
  assert.deepEqual(eve.data, { needs: 'invite' });
});

test('sign-in trusts only a token Clerk signed; an invite link and a checked email bring a person into the workspace', async () => {
  const anon = () => client(srv.origin);
  const post = (token, body = {}) => anon().post('/api/auth/clerk', body, { authorization: `Bearer ${token}` });
  assert.equal((await anon().post('/api/auth/clerk', {})).status, 401, 'no token');
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  assert.equal((await post(clerkToken('user_adam', {}, { key: other }))).status, 401, 'signed with another key');
  assert.equal(
    (await post(clerkToken('user_adam', { exp: Math.floor(Date.now() / 1000) - 120 }))).status,
    401,
    'expired',
  );
  assert.equal((await post(clerkToken('user_adam', { iss: 'https://evil.test' }))).status, 401, 'another instance');
  assert.equal(
    (await post(clerkToken('user_adam', { azp: 'https://evil.test' }))).status,
    401,
    'made for another site',
  );
  const [h, b] = clerkToken('user_adam').split('.');
  assert.equal((await post(`${h}.${b}.`)).status, 401, 'no signature');

  // The same Clerk person signs in again on another browser: same workspace, same person.
  const again = anon();
  assert.equal((await enter(again, 'user_adam')).data.ok, true);
  assert.equal((await again.get('/api/app/me')).data.user.id, (await web.get('/api/app/me')).data.user.id);

  // An invite link works once, for whoever signs in with it.
  const added = (await web.post('/api/app/people', { name: 'Bob' })).data;
  const code = added.invite.split('/').pop();
  assert.equal((await anon().get(`/api/auth/invite/${code}`)).data.workspace, 'Acme');
  const bob = anon();
  assert.equal((await enter(bob, 'user_bob', { inviteCode: code, name: 'Bob' })).data.ok, true);
  const people = (await web.get('/api/app/people')).data.people;
  assert.equal(people.find((x) => x.id === added.id).joined, true);
  assert.equal((await bob.get('/api/app/me')).data.user.id, added.id);
  assert.equal((await enter(anon(), 'user_carl', { inviteCode: code, name: 'Carl' })).status, 400, 'used');

  // A person added with an email gets in when Clerk vouches for that email, and not when the page only claims it.
  const { id } = (await web.post('/api/app/people', { name: 'Dana', email: 'Dana@acme.test' })).data;
  assert.deepEqual((await enter(anon(), 'user_mallory', { name: 'Mallory', email: 'dana@acme.test' })).data, {
    needs: 'invite',
  });
  const dana = anon();
  // A token that says nothing on whether the address was checked proves nothing.
  assert.deepEqual((await enter(dana, 'user_dana', {}, { email: 'dana@acme.test' })).data, { needs: 'invite' });
  // She is shown the workspace and who added her, and joins: nobody is put in one unasked.
  assert.deepEqual((await enter(dana, 'user_dana', {}, { email: 'dana@acme.test', email_verified: true })).data, {
    needs: 'join',
    workspace: { name: 'Acme', people: 2, domain: null },
    canCreate: false,
    by: 'Adam',
  });
  assert.equal((await dana.get('/api/app/me')).status, 401, 'nothing is made before she says yes');
  assert.equal((await web.get('/api/app/people')).data.people.find((x) => x.id === id).joined, false);
  assert.equal(
    (await enter(dana, 'user_dana', { join: true }, { email: 'dana@acme.test', email_verified: true })).data.ok,
    true,
  );
  assert.equal((await dana.get('/api/app/me')).data.user.id, id);
  assert.equal((await web.post(`/api/app/people/${id}/invite`, {})).status, 400, 'already joined');
});

test('one link lets a team join; people invited by email take the row made for them', async () => {
  const sent = [];
  const own = await startServer({
    openSignup: true,
    clerkApi: {
      invite: async (email, url) => {
        if (email.startsWith('bad')) throw new Error('No such mailbox');
        sent.push([email, url]);
      },
      emailOf: async (id) => ({ user_gus: 'gus@acme.test', user_fay: 'fay.wong@acme.test' })[id] ?? null,
    },
  });
  try {
    const lead = client(own.origin);
    await signUp(lead, own.origin, 'user_lead', { deploy: false });
    assert.deepEqual(
      (await lead.get('/api/app/campaigns?days=7')).data.campaigns.map((c) => [c.name, c.active]),
      [['What slows agents down', false]],
      'a new workspace asks nothing',
    );
    const { id: teamId } = (await lead.post('/api/app/teams', { name: 'Core' })).data;
    const info = (await lead.get('/api/app/invite')).data;
    assert.equal(info.sends, true);
    const code = info.link.split('/').pop();
    assert.equal((await client(own.origin).get(`/api/auth/invite/${code}`)).data.workspace, 'Acme');

    assert.equal((await lead.post('/api/app/invite', { emails: 'not-an-email' })).status, 400);
    const r = (
      await lead.post('/api/app/invite', {
        emails: 'Fay.Wong@acme.test, gus@acme.test; bad@acme.test fay.wong@acme.test',
        teams: [teamId],
      })
    ).data;
    assert.deepEqual([r.added, r.sent, r.failed.length], [3, 2, 1]);
    assert.deepEqual(
      sent.map((x) => x[0]),
      ['fay.wong@acme.test', 'gus@acme.test'],
    );
    assert.equal(sent[0][1], info.link, 'the email ends on the join link');
    const fay = (await lead.get('/api/app/people')).data.people.find((p) => p.email === 'fay.wong@acme.test');
    assert.equal(fay.name, 'Fay Wong');
    assert.deepEqual([fay.joined, fay.teams], [false, [teamId]]);

    // Fay follows the link: she becomes the row made for her, not a second person. Clerk vouches for her address.
    const f = client(own.origin);
    assert.equal((await enter(f, 'user_fay', { inviteCode: code, name: 'Fay W' })).data.ok, true);
    assert.equal((await f.get('/api/app/me')).data.user.id, fay.id);
    // Gus signs in with no link at all: Clerk vouches for his email.
    const g = client(own.origin);
    assert.deepEqual(((x) => [x.needs, x.workspace.name])((await enter(g, 'user_gus')).data), ['join', 'Acme']);
    assert.equal((await enter(g, 'user_gus', { join: true })).data.ok, true);
    assert.equal((await g.get('/api/app/me')).data.workspace.name, 'Acme');
    // Anyone with the link joins as a new person, as often as needed.
    for (const who of ['user_h', 'user_i'])
      assert.equal((await enter(client(own.origin), who, { inviteCode: code, name: who })).data.ok, true);
    assert.equal((await lead.get('/api/app/people')).data.people.length, 6);
    assert.equal((await lead.post('/api/app/invite', { emails: 'gus@acme.test' })).data.already, 1);

    // A reset link ends the old one.
    const next = (await lead.post('/api/app/invite/reset', {})).data.link;
    assert.notEqual(next, info.link);
    assert.equal((await enter(client(own.origin), 'user_late', { inviteCode: code })).status, 400);
    assert.equal((await enter(client(own.origin), 'user_late', { inviteCode: next.split('/').pop() })).data.ok, true);
    // Typing an address behind the link is no proof: the place kept for it stays free.
    const typed = client(own.origin);
    assert.equal(
      (await enter(typed, 'user_typed', { inviteCode: next.split('/').pop(), email: 'bad@acme.test' })).data.ok,
      true,
    );
    assert.equal((await lead.get('/api/app/people')).data.people.filter((p) => p.email === 'bad@acme.test').length, 2);
    // A stranger with no link gets their own workspace, never this one.
    const s2 = client(own.origin);
    assert.deepEqual((await enter(s2, 'user_stranger', { email: 'bad@acme.test' })).data, { needs: 'workspace' });
  } finally {
    await own.close();
  }
});

test('invites are off unless the server is started with them: no link, and a code brings nobody in', async () => {
  const off = await startServer({ openSignup: true, invites: false });
  try {
    const at = (c, sub, email, body = {}) => enter(c, sub, body, { email, email_verified: true });
    const lead = client(off.origin);
    assert.equal((await at(lead, 'user_off', 'lead@solo.test', { workspaceName: 'Solo' })).data.ok, true);
    const info = (await lead.get('/api/app/invite')).data;
    assert.deepEqual([info.link, info.domains], [null, ['solo.test']]);
    assert.equal((await lead.post('/api/app/invite', { emails: 'a@other.test' })).status, 404);
    assert.equal((await lead.post('/api/app/invite/reset', {})).status, 404);
    assert.equal((await lead.post('/api/app/people', { name: 'Adam' })).data.invite, null);
    assert.equal((await client(off.origin).get('/api/auth/invite/anything')).status, 404);
    // A code in hand changes nothing: an outsider gets their own choice, a colleague still joins by domain.
    const out = client(off.origin);
    assert.equal((await at(out, 'user_out', 'x@gmail.com', { inviteCode: 'anything' })).data.ok, undefined);
    const mate = client(off.origin);
    assert.equal((await at(mate, 'user_mate', 'mate@solo.test', { join: true })).data.ok, true);
  } finally {
    await off.close();
  }
});

test('a company domain: its people join on their own, and the link stops working for everyone else', async () => {
  const own = await startServer({ openSignup: true });
  try {
    const at = (c, sub, email, body = {}) => enter(c, sub, body, { email, email_verified: true });
    const lead = client(own.origin);
    assert.equal((await at(lead, 'user_lead', 'lead@acme.test', { workspaceName: 'Acme' })).data.ok, true);
    const info = (await lead.get('/api/app/invite')).data;
    assert.deepEqual(
      [info.domains, info.myDomain],
      [['acme.test'], 'acme.test'],
      'a workspace made with a company address has its domain on',
    );
    assert.deepEqual((await lead.post('/api/app/invite/domain', { domain: 'acme.test', on: false })).data.domains, []);
    await at(lead, 'user_lead', 'lead@acme.test');
    assert.deepEqual((await lead.get('/api/app/invite')).data.domains, [], 'turned off stays off');
    const code = info.link.split('/').pop();
    // Only your own checked domain, never a mailbox anyone can open, never someone else's company.
    assert.equal((await lead.post('/api/app/invite/domain', { domain: 'other.test' })).status, 400);
    const gm = client(own.origin);
    await at(gm, 'user_gm', 'someone@gmail.com', { workspaceName: 'Solo' });
    assert.equal((await gm.get('/api/app/invite')).data.myDomain, null);
    assert.equal((await gm.post('/api/app/invite/domain', { domain: 'gmail.com' })).status, 400);
    const unchecked = client(own.origin);
    await enter(unchecked, 'user_unchecked', { workspaceName: 'Fake', email: 'boss@acme.test' });
    assert.equal(
      (await unchecked.post('/api/app/invite/domain', { domain: 'acme.test' })).status,
      400,
      'an address the page only claims',
    );

    assert.deepEqual((await lead.post('/api/app/invite/domain', { domain: 'acme.test' })).data.domains, ['acme.test']);
    const rival = client(own.origin);
    await at(rival, 'user_rival', 'x@acme.test', { inviteCode: code });
    // A colleague signs in with no link: they land in Acme.
    const col = client(own.origin);
    // A colleague signs in with no link: they are shown Acme, and join it or start their own.
    const seen = (await at(col, 'user_col', 'Col@Acme.test')).data;
    assert.deepEqual([seen.needs, seen.workspace.name, seen.workspace.domain], ['join', 'Acme', 'acme.test']);
    assert.equal((await col.get('/api/app/me')).status, 401, 'seeing is not joining');
    assert.equal((await at(col, 'user_col', 'Col@Acme.test', { join: true })).data.ok, true);
    assert.equal((await col.get('/api/app/me')).data.workspace.name, 'Acme');
    assert.deepEqual(
      (await enter(client(own.origin), 'user_fake', { join: true, email: 'fake@acme.test' })).data,
      { needs: 'workspace' },
      'an address the page only claims joins nothing',
    );
    const solo = client(own.origin);
    assert.equal((await at(solo, 'user_solo', 'solo@acme.test', { workspaceName: 'Side project' })).data.ok, true);
    assert.equal((await solo.get('/api/app/me')).data.workspace.name, 'Side project');
    assert.deepEqual((await solo.get('/api/app/invite')).data.domains, [], 'the domain stays with the first workspace');
    // The link: fine for the company, closed to others, open to someone invited by their address.
    assert.equal((await at(client(own.origin), 'user_out', 'out@else.test', { inviteCode: code })).status, 403);
    assert.equal(
      (await enter(client(own.origin), 'user_anon', { inviteCode: code, email: 'liar@acme.test' })).status,
      403,
      'no checked address',
    );
    await lead.post('/api/app/invite', { emails: 'pat@partner.test' });
    assert.equal((await at(client(own.origin), 'user_pat', 'pat@partner.test', { inviteCode: code })).data.ok, true);
    assert.equal(
      (await enter(client(own.origin), 'user_pat2', { inviteCode: code, email: 'pat@partner.test' })).status,
      403,
    );
    // Off again: the link is open, and a new colleague gets their own workspace.
    assert.deepEqual((await lead.post('/api/app/invite/domain', { domain: 'acme.test', on: false })).data.domains, []);
    assert.equal((await at(client(own.origin), 'user_out', 'out@else.test', { inviteCode: code })).data.ok, true);
    assert.deepEqual((await at(client(own.origin), 'user_new', 'new@acme.test')).data, { needs: 'workspace' });
  } finally {
    await own.close();
  }
});

test('web writes need the custom header; plugin calls need a token', async () => {
  assert.equal((await web.post('/api/app/questions', { text: 'x' }, { 'x-claudeql': '' })).status, 403);
  assert.equal((await client(srv.origin).get('/api/v1/questions')).status, 401);
  assert.equal((await client(srv.origin).get('/api/app/insights')).status, 401);
});

test('a leader adds, edits and pauses questions, within a limit', async () => {
  const add = await web.post('/api/app/questions', { text: 'Did you run the tests?', kind: 'yes_no' });
  assert.equal(add.status, 200);
  assert.equal((await web.post('/api/app/questions', { text: '', kind: 'text' })).status, 400);
  assert.equal((await web.post('/api/app/questions', { text: 'Rate it', kind: 'stars' })).status, 400);
  assert.equal((await web.post(`/api/app/questions/${add.data.id}`, { active: false })).status, 200);
  const q = (await web.get('/api/app/questions')).data.questions.find((x) => x.id === add.data.id);
  assert.equal(q.active, false);
  for (let i = 0; i < 7; i++) await web.post('/api/app/questions', { text: `Extra ${i}` });
  assert.equal(
    (await web.post('/api/app/questions', { text: 'One too many' })).status,
    400,
    '12 active questions at most',
  );
  for (const x of (await web.get('/api/app/questions')).data.questions.filter((x) => x.text.startsWith('Extra'))) {
    await web.post(`/api/app/questions/${x.id}/delete`);
  }
});

test('a team question only reaches people in that team, a project question only that project', async () => {
  const { id: teamId } = (await web.post('/api/app/teams', { name: 'Payments' })).data;
  const me = (await web.get('/api/app/me')).data.user;
  const { token } = (await web.post('/api/app/connections', { label: 'Laptop' })).data;
  env = { CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: token, CLAUDEQL_HOME: path.join(dir, 'home') };
  await web.post('/api/app/questions', { text: 'Did you check the ledger?', kind: 'yes_no', teamId });
  await web.post('/api/app/questions', { text: 'Which shop page?', kind: 'text', project: 'shop' });
  const ask = async (project) =>
    (
      await fetch(`${srv.origin}/api/v1/questions?project=${project}`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json();
  const texts = async (p) => (await ask(p)).questions.map((q) => q.text);
  assert.ok(!(await texts('other')).includes('Did you check the ledger?'));
  assert.ok(!(await texts('other')).includes('Which shop page?'));
  assert.ok((await texts('shop')).includes('Which shop page?'));
  await web.post(`/api/app/teams/${teamId}/members`, { userId: me.id });
  assert.ok((await texts('other')).includes('Did you check the ledger?'));
  assert.ok(
    (await ask('x')).themes.some((t) => t.slug === 'missing-docs'),
    'default themes come along',
  );
  for (const q of (await web.get('/api/app/questions')).data.questions.filter((x) => x.teamId || x.project))
    await web.post(`/api/app/questions/${q.id}/delete`);
});

test('a leader edits the intro the agent reads; clearing it brings the default back', async () => {
  const w = (await web.get('/api/app/workspace')).data;
  assert.equal(w.custom, false);
  assert.equal(w.intro, w.defaultIntro);
  assert.equal((await web.post('/api/app/workspace', { intro: 'x'.repeat(w.maxIntro + 1) })).status, 400);
  await web.post('/api/app/workspace', { intro: 'Acme asks these after each task. Be brief.' });
  assert.equal((await web.get('/api/app/workspace')).data.intro, 'Acme asks these after each task. Be brief.');
  await web.post('/api/app/workspace', { intro: '' });
  assert.equal((await web.get('/api/app/workspace')).data.custom, false);
  await web.post('/api/app/workspace', { intro: 'Acme asks these after each task. Be brief.' });
});

test('the hook holds the stop with the questions; the agent answers through the tool, and the answers are saved once', async () => {
  const file = path.join(dir, 'session.jsonl');
  const t = transcript(file, 's1', dir);
  t.prompt('add a refund button');
  t.tool('Read');
  t.tool('Edit');
  t.say('Added the button.');
  const first = await stop(file);
  assert.equal(first.json?.decision, 'block', first.err);
  assert.match(
    first.json.reason,
    /^1\. Did you have everything.*\? Yes or no, and why\.$/m,
    'the questions come with the stop message, so one tool call answers them',
  );
  const ticket = first.json.reason.match(/ticket "(\w+)"/)[1];

  const tool = mcp(env);
  try {
    const init = await tool.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    assert.equal(init.result.serverInfo.name, 'claudeql');
    assert.deepEqual((await tool.request('tools/list')).result.tools.map((x) => x.name).slice(0, 2), [
      'questions',
      'answer',
    ]);
    const q = (await tool.tool('questions', { ticket })).content[0].text;
    assert.match(q, /^Acme asks these after each task/, 'the workspace intro comes first');
    assert.match(q, /q1 \(yes or no\): Did you have everything/);
    assert.match(q, /q5 \(short text\)/);
    assert.equal((await tool.tool('answer', { ticket, answers: {} })).isError, true);
    const saved = await tool.tool('answer', {
      ticket,
      answers: {
        q1: {
          answer: 'no',
          reason: 'The refunds API has no doc: 2 searches found nothing, key sk-abcdefghijklmnopqrstu',
        },
        q2: { answer: 'No doc for the refunds API, token sk-abcdefghijklmnopqrstu', theme: 'missing-docs' },
        q3: { answer: 'Tests took 4 minutes', theme: 'slow-tests' },
        q4: 'yes',
        q5: { answer: 'The payments skill', theme: 'payments-skill' },
      },
    });
    assert.match(saved.content[0].text, /Saved/);
    assert.equal((await tool.tool('questions', { ticket: 'nope' })).isError, true);
  } finally {
    tool.close();
  }

  t.say('Done.');
  const second = await stop(file, { stop_hook_active: true, last_assistant_message: 'Done.' });
  assert.equal(second.out, '', 'Claude may stop now');

  const s = (await web.get('/api/app/insights?days=7')).data;
  assert.equal(s.tasks, 1);
  const had = s.questions.find((q) => q.text.startsWith('Did you have everything'));
  assert.equal(had.rate, 0);
  // The reason comes with the no, without the secret; a bare yes has none. Neither is a text answer or a theme.
  const rowOf = async (q) => (await web.get(`/api/app/items/${q.id}?days=7`)).data.item.data.rows[0];
  const why = await rowOf(had);
  assert.deepEqual(
    [why.yes, why.good, why.reason, why.text, why.theme],
    [0, false, 'The refunds API has no doc: 2 searches found nothing, key [redacted]', null, null],
  );
  const bare = await rowOf(s.questions.find((q) => q.text.startsWith('Was the request clear')));
  assert.deepEqual([bare.yes, bare.reason, bare.text], [1, null, null]);
  assert.ok(
    s.questions.filter((q) => q.kind === 'text').every((q) => q.themes.every((x) => x.count === 1)),
    'a reason adds to no theme',
  );
  const missing = s.questions.find((q) => q.text.startsWith('What information'));
  assert.deepEqual(
    missing.themes.map((x) => [x.slug, x.label, x.count]),
    [['missing-docs', 'Missing docs', 1]],
  );

  const theme = (await web.get('/api/app/themes/missing-docs')).data;
  assert.equal(theme.answers.length, 1);
  assert.doesNotMatch(theme.answers[0].text, /sk-abc/, 'secrets never leave the machine');
  assert.equal(theme.answers[0].project, path.basename(dir), 'the project is the folder when there is no git remote');

  t.say('Anything else?');
  assert.equal((await stop(file)).out, '', 'a turn with no changes is not asked about');
});

test('when the agent skips the block, the hook lets it stop and does not ask again', async () => {
  // A session of its own: a question is asked once in a run, and a session with no skill is one run.
  const file = path.join(dir, 'skip.jsonl');
  const t = transcript(file, 's-skip');
  t.prompt('rename a variable');
  t.tool('Edit');
  t.say('Renamed.');
  assert.equal((await stop(file, { session_id: 's-skip' })).json?.decision, 'block');
  t.say('I would rather not.');
  assert.equal(
    (await stop(file, { session_id: 's-skip', stop_hook_active: true, last_assistant_message: 'I would rather not.' }))
      .out,
    '',
  );
  assert.equal((await web.get('/api/app/insights?days=7')).data.tasks, 1, 'nothing new was saved');
});

test('an answer block written in the reply still counts when the tool is missing', async () => {
  const file = path.join(dir, 'reply.jsonl');
  const t = transcript(file, 's-reply');
  t.tool('Write');
  assert.equal((await stop(file, { session_id: 's-reply' })).json?.decision, 'block');
  const reply = '```claudeql\n{"q1": "yes", "q4": "yes"}\n```';
  t.say(reply);
  assert.equal(
    (await stop(file, { session_id: 's-reply', stop_hook_active: true, last_assistant_message: reply })).out,
    '',
  );
  assert.equal((await web.get('/api/app/insights?days=7')).data.tasks, 2);
});

test('the turn that answers is measured: its cost lands on the task, and the dialog figure appears after five', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Ask cost' })).data;
  const auth = { authorization: `Bearer ${token}` };
  assert.equal((await web.get('/api/app/ask-cost')).data.cost, null);
  // One through the real hook: asked, then the answering turn writes 10,000 tokens on Opus 5.5.
  const file = path.join(dir, 'askcost.jsonl');
  const t = transcript(file, 's-ask');
  t.prompt('go');
  t.tool('Write');
  const hookEnv = { ...env, CLAUDEQL_TOKEN: token };
  const first = await runHook(
    { hook_event_name: 'Stop', session_id: 's-ask', transcript_path: file, cwd: dir, stop_hook_active: false },
    hookEnv,
  );
  assert.equal(first.json?.decision, 'block');
  t.raw({
    type: 'assistant',
    message: {
      id: 'ans1',
      model: 'claude-opus-5-5',
      usage: { input_tokens: 0, output_tokens: 10000 },
      content: [{ type: 'text', text: 'Done.' }],
    },
  });
  await runHook(
    {
      hook_event_name: 'Stop',
      session_id: 's-ask',
      transcript_path: file,
      cwd: dir,
      stop_hook_active: true,
      last_assistant_message: 'Done.',
    },
    hookEnv,
  );
  // Four more as the hook sends them; a cost for a task that is not this person's changes nothing.
  for (const id of ['a1', 'a2', 'a3', 'a4']) {
    await client(srv.origin).get(`/api/v1/questions?project=ask&edits=1&task=${id}`, auth);
    assert.equal(
      (
        await client(srv.origin).post(
          '/api/v1/asked',
          { task_id: id, tokens: 10000, models: 'claude-opus-5-5:0:10000:0:0' },
          auth,
        )
      ).data.saved,
      1,
    );
  }
  assert.equal(
    (await client(srv.origin).post('/api/v1/asked', { task_id: 'nobody', tokens: 1, models: '' }, auth)).data.saved,
    0,
  );
  const d = (await web.get('/api/app/ask-cost')).data;
  assert.deepEqual([d.tasks, d.tokens, Number(d.cost.toFixed(2))], [5, 10000, 0.2]);
});

test('the same task sent twice counts once', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'CI' })).data;
  const q = (await web.get('/api/app/questions')).data.questions[0];
  const send = () =>
    fetch(`${srv.origin}/api/v1/answers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ task_id: 'dup', project: 'api', answers: [{ question_id: q.id, answer: 'yes' }] }),
    }).then((r) => r.json());
  assert.equal((await send()).saved, 1);
  assert.equal((await send()).saved, 0);
});

test('top problems, theme names and before/after read the same answers', async () => {
  const problems = (await web.get('/api/app/problems?days=7')).data;
  assert.deepEqual(problems.problems.map((p) => p.slug).sort(), ['missing-docs', 'slow-tests']);
  assert.ok(!problems.problems.some((p) => p.slug === 'payments-skill'), 'helper answers are not problems');
  // Each quote is traced to its question and its campaign, so the list can link it back.
  for (const e of problems.problems.flatMap((p) => p.examples)) {
    assert.ok(
      e.question_id && 'question' in e && 'campaign_id' in e && 'campaign' in e,
      'a quote names its question and campaign',
    );
    if (e.campaign_id) assert.equal(typeof e.campaign, 'string');
  }
  assert.equal((await web.post('/api/app/themes/missing-docs', { label: 'Docs we never wrote' })).status, 200);
  assert.equal((await web.get('/api/app/themes/missing-docs')).data.label, 'Docs we never wrote');

  const at = new Date(Date.now() - 3600000).toISOString();
  assert.equal((await web.post('/api/app/changes', { label: 'Added the refunds doc', at })).status, 200);
  assert.equal(
    (await web.post('/api/app/changes', { label: 'Future', at: new Date(Date.now() + 5 * 86400000).toISOString() }))
      .status,
    400,
  );
  const [c] = (await web.get('/api/app/changes')).data.changes;
  assert.equal(c.label, 'Added the refunds doc');
  assert.equal(c.tasks.after, 3);
  assert.ok(c.rates.length > 0);
});

test('a revoked token gets nothing and the hook stays quiet', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Old laptop' })).data;
  const conns = (await web.get(`/api/app/people/${(await web.get('/api/app/me')).data.user.id}`)).data.connections;
  await web.post(`/api/app/connections/${conns.find((c) => c.label === 'Old laptop').id}/revoke`);
  const file = path.join(dir, 'other.jsonl');
  const t = transcript(file, 's2');
  t.tool('Write');
  const r = await runHook(
    { hook_event_name: 'Stop', session_id: 's2', transcript_path: file, cwd: dir },
    { ...env, CLAUDEQL_TOKEN: token },
  );
  assert.equal(r.out, '');
  assert.equal(r.code, 0);
});

test('each task gets the queries whose conditions all match its work, with its chance, at most the cap', async () => {
  let roll = 0; // what random() returns, so the chance test is exact
  const own = await startServer({ random: () => roll });
  try {
    const w = client(own.origin);
    await signUp(w, own.origin);
    const { token } = (await w.post('/api/app/connections', { label: 'Laptop' })).data;
    for (const q of (await w.get('/api/app/questions')).data.questions)
      await w.post(`/api/app/questions/${q.id}/delete`);
    await w.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
    const add = async (ql) => (await w.post('/api/app/questions', { ql })).data.id;
    await add('ASK yes/no "Any?" WHEN any change');
    await add('ASK yes/no "Edits?" WHEN edits >= 1');
    await add('ASK yes/no "Commands?" WHEN commands >= 1');
    const big = await add('ASK yes/no "Big and failing?" WHEN tool_calls >= 10 AND errors >= 2');
    assert.equal(
      (await w.post('/api/app/questions', { ql: 'ASK "x" WHEN size >= 3' })).status,
      400,
      'an unknown condition is refused',
    );
    assert.match((await w.post('/api/app/questions', { ql: 'ASK "x" WHEN errors 3' })).data.error, /Expected >=/);
    const listed = (await w.get('/api/app/questions')).data.questions.find((q) => q.id === big);
    assert.equal(listed.kind, 'yes_no');
    assert.deepEqual(listed.conditions, [
      { f: 'tool_calls', v: 10 },
      { f: 'errors', v: 2 },
    ]);
    assert.equal(listed.ql, 'ASK yes/no "Big and failing?" WHEN tool_calls >= 10 AND errors >= 2');
    const ask = async (q) =>
      (
        await (
          await fetch(`${own.origin}/api/v1/questions?project=x&${new URLSearchParams(q)}`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).json()
      ).questions.map((x) => x.text);
    assert.deepEqual(await ask({ edits: 1, commands: 0 }), ['Any?', 'Edits?']);
    assert.deepEqual(await ask({ edits: 0, commands: 2 }), ['Any?', 'Commands?']);
    assert.deepEqual(
      await ask({ edits: 6, commands: 4, errors: 1 }),
      ['Any?', 'Edits?', 'Commands?'],
      'one condition is not enough',
    );
    assert.deepEqual(await ask({ edits: 6, commands: 4, errors: 2 }), [
      'Any?',
      'Edits?',
      'Commands?',
      'Big and failing?',
    ]);

    await w.post('/api/app/questions/' + big, { chance: 25 });
    roll = 0.3; // 30 is not under 25: skipped this time
    assert.ok(!(await ask({ edits: 6, commands: 4, errors: 2 })).includes('Big and failing?'));
    roll = 0.2;
    assert.ok((await ask({ edits: 6, commands: 4, errors: 2 })).includes('Big and failing?'));

    await w.post('/api/app/workspace', { maxPerTask: 2 });
    const two = await ask({ edits: 6, commands: 4 });
    assert.equal(two.length, 2, 'never more than the cap');
    const order = ['Any?', 'Edits?', 'Commands?'];
    assert.deepEqual(
      two,
      [...two].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      'still in page order',
    );
  } finally {
    await own.close();
  }
});

test('pacing: every Nth matching task, a cooldown per person, and a daily cap per person', async () => {
  const own = await startServer({ random: () => 0 });
  try {
    const w = client(own.origin);
    await signUp(w, own.origin);
    const { token } = (await w.post('/api/app/connections', { label: 'Laptop' })).data;
    for (const q of (await w.get('/api/app/questions')).data.questions)
      await w.post(`/api/app/questions/${q.id}/delete`);
    await w.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
    const every = (await w.post('/api/app/questions', { ql: 'ASK text "Third?" WHEN errors >= 1 EVERY 3 TASKS' })).data
      .id;
    const ask = async (q) =>
      (
        await (
          await fetch(`${own.origin}/api/v1/questions?${new URLSearchParams(q)}`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).json()
      ).questions.map((x) => x.text);
    const runs = [];
    for (let i = 0; i < 6; i++) runs.push((await ask({ edits: 1, errors: 1 })).includes('Third?'));
    assert.deepEqual(runs, [false, false, true, false, false, true], 'asked on the 3rd and 6th matching task');
    assert.deepEqual(await ask({ edits: 1 }), [], 'a task that does not match does not count');

    await w.post(`/api/app/questions/${every}/delete`);
    await w.post('/api/app/questions', { ql: 'ASK yes/no "Cool?" WHEN any change COOLDOWN 4h' });
    assert.deepEqual(await ask({ edits: 1 }), ['Cool?']);
    assert.deepEqual(await ask({ edits: 1 }), [], 'not again within 4 hours');

    await w.post('/api/app/questions', { ql: 'ASK yes/no "Daily?" WHEN any change' });
    await w.post('/api/app/workspace', { dailyCap: 3 });
    assert.deepEqual(await ask({ edits: 1 }), ['Daily?'], 'the 2nd question today');
    assert.deepEqual(await ask({ edits: 1 }), ['Daily?'], 'the 3rd');
    assert.deepEqual(await ask({ edits: 1 }), [], 'the daily cap is reached');
    assert.equal((await w.post('/api/app/workspace', { dailyCap: 0 })).status, 400);
  } finally {
    await own.close();
  }
});

test('a leader asks a question after one skill; the hook sends the skills the agent used', async () => {
  const id = (
    await web.post('/api/app/questions', {
      text: 'Did the deploy skill have what it needed?',
      kind: 'yes_no',
      conditions: [{ f: 'skill', v: '/deploy' }],
    })
  ).data.id;
  assert.deepEqual(
    (await web.get('/api/app/questions')).data.questions.find((q) => q.id === id).conditions,
    [{ f: 'skill', v: 'deploy' }],
    'a leading / is dropped',
  );
  assert.equal(
    (await web.post('/api/app/questions/' + id, { conditions: [{ f: 'skill', v: 'not a skill!' }] })).status,
    400,
  );
  const file = path.join(dir, 'skill.jsonl');
  const t = transcript(file, 's-skill');
  t.prompt('ship it');
  t.tool('Skill', { skill: 'team:deploy' });
  t.say('Shipped.');
  const run = await runHook(
    { hook_event_name: 'Stop', session_id: 's-skill', transcript_path: file, cwd: dir, stop_hook_active: false },
    env,
  );
  assert.equal(run.json?.decision, 'block', 'a skill-only task is asked about');
  assert.match(run.json.reason, /^ClaudeQL: before you stop, your team asks:\n/);
  assert.match(run.json.reason, /the claudeql answer tool, ticket "/);
  assert.match(run.json.reason, /deploy skill/, 'the questions come with the stop message');
  const ticket = /ticket "([^"]+)"/.exec(run.json.reason)[1];
  const tool = mcp(env);
  try {
    const text = (await tool.tool('questions', { ticket })).content[0].text;
    assert.match(text, /deploy skill/);
  } finally {
    tool.close();
  }
  assert.ok(
    (await web.get('/api/app/workspace')).data.skills.includes('team:deploy'),
    'the composer suggests skills agents used',
  );
  await web.post(`/api/app/questions/${id}/delete`);
});

test('a files rule is matched by the hook: the server gets the rule id, never the path', async () => {
  const id = (
    await web.post('/api/app/questions', {
      ql: 'ASK yes/no "Did you check the migration on a copy of the data?" WHEN files ~ "migrations/**"',
    })
  ).data.id;
  const err = (await web.post('/api/app/questions', { ql: 'ASK text "What made the errors?" WHEN errors >= 2' })).data
    .id;
  assert.equal(
    (await web.post('/api/app/questions/' + err, { conditions: [{ f: 'errors', v: 'many' }] })).status,
    400,
    'a threshold is a whole number',
  );
  assert.equal(
    (await web.get('/api/app/questions')).data.questions.find((q) => q.id === id).conditions[0].v,
    'migrations/**',
  );

  // A proxy in front of the server keeps every address and body the hook sends.
  const sent = [];
  const proxy = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    sent.push(`${req.url} ${body}`);
    const r = await fetch(srv.origin + req.url, {
      method: req.method,
      headers: { authorization: req.headers.authorization ?? '', 'content-type': 'application/json' },
      body: body || undefined,
    });
    res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
  });
  await new Promise((r) => proxy.listen(0, r));
  const file = path.join(dir, 'files.jsonl');
  const t = transcript(file, 's-files');
  t.prompt('add a column');
  t.tool('Write', { file_path: path.join(dir, 'db', 'migrations', '0007_add_column.sql') });
  t.tool('Bash', { command: 'psql -f secret-path.sql' });
  t.error('Exit code 1');
  t.say('Added.');
  const run = await runHook(
    { hook_event_name: 'Stop', session_id: 's-files', transcript_path: file, cwd: dir, stop_hook_active: false },
    { ...env, CLAUDEQL_URL: `http://localhost:${proxy.address().port}` },
  );
  proxy.close();
  assert.equal(run.json?.decision, 'block');
  assert.ok(
    sent.some((x) => x.startsWith('/api/v1/rules')),
    'the hook asked for the rules',
  );
  assert.ok(
    sent.some((x) => x.includes(`"matched":"${id}.0"`)),
    'and sent back the id of the condition it matched',
  );
  assert.ok(!sent.some((x) => /0007_add_column|secret-path|psql/.test(x)), 'never a path or a command');
  const ticket = /ticket "([^"]+)"/.exec(run.json.reason)[1];
  const tool = mcp(env);
  try {
    const text = (await tool.tool('questions', { ticket })).content[0].text;
    assert.match(text, /migration on a copy/, 'the files rule matched');
    assert.doesNotMatch(text, /What made the errors/, 'one error is under the threshold of 2');
  } finally {
    tool.close();
  }
  const res = (await web.get(`/api/app/questions/${id}/results?days=30`)).data;
  assert.equal(res.asked, 1, 'the query page counts how often it was asked');
  await web.post(`/api/app/questions/${id}/delete`);
  await web.post(`/api/app/questions/${err}/delete`);
});

test('a reason comes with a yes or a no: cut to length, read from "no: …" too, and never a text answer or a theme', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Reasons' })).data;
  const auth = { authorization: `Bearer ${token}` };
  const made = (
    await web.post('/api/app/campaigns', {
      name: 'Reasons',
      items: [
        { type: 'question', text: 'Did the deploy need a retry?', kind: 'yes_no', good: 'no' },
        { type: 'question', text: 'What did the deploy lack?', kind: 'text' },
      ],
    })
  ).data;
  const [yn, txt] = (await web.get(`/api/app/campaigns/${made.id}`)).data.items;
  const send = (task, answers) =>
    client(srv.origin).post(
      '/api/v1/answers',
      {
        task_id: task,
        project: 'api',
        at: new Date(Date.now() - (9 - Number(task.slice(1))) * 1000).toISOString(),
        answers,
      },
      auth,
    );
  assert.equal(
    (await send('r1', [{ question_id: yn.id, answer: 'yes', reason: `It timed out ${'again '.repeat(60)}` }])).data
      .saved,
    1,
  );
  assert.equal(
    (await send('r2', [{ question_id: yn.id, answer: 'No: the first push went through in 4 minutes' }])).data.saved,
    1,
  );
  assert.equal(
    (
      await send('r3', [
        { question_id: yn.id, answer: 'no' },
        { question_id: txt.id, answer: 'A rollback step', reason: 'not a reason', theme: 'missing-docs' },
      ])
    ).data.saved,
    2,
  );
  assert.equal(
    (await send('r4', [{ question_id: yn.id, answer: 'no idea' }])).data.saved,
    0,
    'only a yes or a no counts',
  );

  const page = (await web.get(`/api/app/campaigns/${made.id}?days=7`)).data.items;
  const d = page[0].data;
  assert.deepEqual([d.n, d.pos, d.neg], [3, 2, 1]);
  assert.deepEqual(
    d.rows.map((r) => [r.yes, r.good, r.reason?.length ?? null, r.text, r.theme]),
    [
      [0, true, null, null, null],
      [0, true, 40, null, null],
      [1, false, 240, null, null],
    ],
  );
  assert.equal(d.rows[1].reason, 'the first push went through in 4 minutes');
  assert.match(d.rows[2].reason, /^It timed out again again/);
  const t = page[1].data;
  assert.deepEqual(
    [t.n, t.themes.map((x) => [x.slug, x.count]), t.rows.map((r) => [r.text, r.reason])],
    [1, [['missing-docs', 1]], [['A rollback step', undefined]]],
  );
  const one = (await web.get(`/api/app/items/${yn.id}?days=7`)).data.item.data.rows;
  assert.equal(one[1].reason, 'the first push went through in 4 minutes');
  const theme = (await web.get('/api/app/themes/missing-docs?days=7')).data.answers;
  assert.ok(
    theme.every((a) => a.yes == null),
    'a yes or a no is in no theme',
  );

  const rows = (await web.get('/api/app/export/answers?format=json')).data.filter(
    (r) => r.question_id === yn.id || r.question_id === txt.id,
  );
  assert.deepEqual(
    rows.map((r) => [r.answer, r.reason?.slice(0, 9) ?? null, r.yes]),
    [
      ['yes', 'It timed ', 1],
      ['no', 'the first', 0],
      ['no', null, 0],
      ['A rollback step', null, null],
    ],
  );
  assert.match((await web.get('/api/app/export/answers?format=csv')).text.split('\n')[0], /,kind,answer,reason,yes,/);
  await web.post(`/api/app/campaigns/${made.id}/delete`, {});
});

test('exports: raw tables in CSV, JSON and Markdown for an agent', async () => {
  const csv = await web.get('/api/app/export/answers?format=csv');
  assert.equal(csv.status, 200);
  assert.match(csv.type, /text\/csv/);
  assert.match(csv.disposition, /attachment; filename="claudeql-answers\.csv"/);
  assert.ok(csv.text.startsWith('at,day,week,task,question'));
  const rows = (await web.get('/api/app/export/answers?format=json')).data;
  assert.ok(Array.isArray(rows) && rows.length > 0 && 'answer' in rows[0]);
  assert.equal((await web.get('/api/app/export/users?format=csv')).status, 404);
  assert.equal((await web.get('/api/app/export/answers?format=xlsx')).status, 400);

  const md = await web.get('/api/app/export/answers?format=md');
  assert.ok(md.text.startsWith('# All answers'));
  assert.match(md.text, /## Tables/);
  assert.equal((await client(srv.origin).get('/api/app/export/answers')).status, 401);
  assert.equal((await web.post('/api/app/sql', { sql: 'SELECT 1' })).status, 404, 'the SQL runner is gone');
});

test('a query IN SESSION adds up the turns of a session and is asked once; a turn query looks at one turn', async () => {
  const own = await startServer({ random: () => 0 });
  try {
    const w = client(own.origin);
    await signUp(w, own.origin);
    const { token } = (await w.post('/api/app/connections', { label: 'Laptop' })).data;
    for (const q of (await w.get('/api/app/questions')).data.questions)
      await w.post(`/api/app/questions/${q.id}/delete`);
    await w.post('/api/app/workspace', { maxPerTask: 12, dailyCap: 200 });
    const s = (
      await w.post('/api/app/questions', { ql: 'ASK text "What went wrong this session?" WHEN errors >= 3 IN SESSION' })
    ).data.id;
    await w.post('/api/app/questions', { ql: 'ASK text "What went wrong this turn?" WHEN errors >= 3' });
    const q = (await w.get('/api/app/questions')).data.questions.find((x) => x.id === s);
    assert.equal(q.scope, 'session');
    assert.equal(q.ql, 'ASK text "What went wrong this session?" WHEN errors >= 3 IN SESSION');

    const own_env = { CLAUDEQL_URL: own.origin, CLAUDEQL_TOKEN: token, CLAUDEQL_HOME: path.join(dir, 'home-scope') };
    const file = path.join(dir, 'scope.jsonl');
    const t = transcript(file, 's-scope');
    const turn = (errors) => {
      t.prompt('fix it');
      t.tool('Edit', { file_path: 'a.js' });
      for (let i = 0; i < errors; i++) t.error('Exit code 1');
      t.say('Done.');
    };
    const hook = (active = false) =>
      runHook(
        { hook_event_name: 'Stop', session_id: 's-scope', transcript_path: file, cwd: dir, stop_hook_active: active },
        own_env,
      );
    const asked = async (run) => {
      if (run.json?.decision !== 'block') return [];
      const ticket = /ticket "([^"]+)"/.exec(run.json.reason)[1];
      const tool = mcp(own_env);
      try {
        return (await tool.tool('questions', { ticket })).content[0].text;
      } finally {
        tool.close();
      }
    };

    turn(2);
    assert.equal((await hook()).json, null, '2 errors: under 3 in the turn and in the session');
    turn(2);
    const second = await asked(await hook());
    assert.match(second, /this session/, '2 + 2 errors: the session crossed 3');
    assert.doesNotMatch(second, /this turn/, 'the turn alone had 2');
    await hook(true); // the stop right after ours closes the ticket
    turn(2);
    assert.equal((await hook()).json, null, 'the session query is asked once per session');
    turn(3);
    const fourth = await asked(await hook());
    assert.match(fourth, /this turn/);
    assert.doesNotMatch(fourth, /this session/);

    // An older plugin sends no session counts: the turn stands for the session.
    const ask = async (p) =>
      (
        await (
          await fetch(`${own.origin}/api/v1/questions?${new URLSearchParams(p)}`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).json()
      ).questions.map((x) => x.text);
    assert.deepEqual(await ask({ edits: 1, errors: 3 }), [
      'What went wrong this session?',
      'What went wrong this turn?',
    ]);
    assert.deepEqual(
      await ask({ edits: 1, errors: 0, s_edits: 9, s_errors: 5, asked: s }),
      [],
      'already asked in this session',
    );
  } finally {
    await own.close();
  }
});

test('a campaign collects measures and questions from the people it targets, until it is paused', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Campaign laptop' })).data;
  const me = (await web.get('/api/app/me')).data.user;
  const other = (await web.post('/api/app/people', { name: 'Not targeted' })).data;
  const skill = [{ f: 'skill', v: 'ship-change' }];
  const made = await web.post('/api/app/campaigns', {
    name: 'Ship-change skill',
    base: 'skill',
    baseValue: 'ship-change',
    targets: { people: [me.id] },
    items: [
      { type: 'measure', metric: 'tokens', conditions: skill },
      { type: 'measure', metric: 'interrupts', conditions: skill },
      { type: 'question', text: 'Did CI pass on the first push?', kind: 'yes_no', conditions: skill },
    ],
  });
  assert.equal(made.status, 200);
  assert.equal(
    (await web.post('/api/app/campaigns', { name: 'Bad', items: [{ type: 'measure', metric: 'vibes' }] })).status,
    400,
  );
  const run = (q) =>
    fetch(
      `${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'api', edits: '2', commands: '1', ...q })}`,
      { headers: { authorization: `Bearer ${token}` } },
    ).then((r) => r.json());
  const asked = await run({ skills: 'ship-change', tokens: '1500000', interrupts: '1' });
  assert.ok(asked.questions.some((q) => q.text === 'Did CI pass on the first push?'));
  const last = Date.now(); // a run is a person and a time: two in the same millisecond would count as one
  await until(() => Date.now() > last, 'the next millisecond');
  await run({ skills: 'ship-change', tokens: '500000' });
  await run({ skills: 'other-skill', tokens: '9000000' });
  const page = (await web.get(`/api/app/campaigns/${made.data.id}`)).data;
  const tokens = page.items.find((x) => x.metric === 'tokens');
  assert.equal(tokens.data.n, 2, 'only the runs that used the skill are counted');
  assert.equal(tokens.data.sum, 2000000);
  assert.equal(tokens.data.median, 1500000);
  assert.equal(page.items.find((x) => x.metric === 'interrupts').data.avg, 0.5);
  assert.equal(page.runs, 2);
  const row = (await web.get('/api/app/campaigns')).data.campaigns.find((c) => c.id === made.data.id);
  assert.deepEqual([row.measures, row.questions, row.runs, row.targets.people], [2, 1, 2, [me.id]]);

  // Paused from the list: nothing more is counted or asked. Retargeted to someone else: the same.
  await web.post(`/api/app/campaigns/${made.data.id}`, { active: false });
  assert.ok(
    !(await run({ skills: 'ship-change', tokens: '1' })).questions.some(
      (q) => q.text === 'Did CI pass on the first push?',
    ),
  );
  await web.post(`/api/app/campaigns/${made.data.id}`, { active: true, targets: { people: [other.id] } });
  await run({ skills: 'ship-change', tokens: '1' });
  assert.equal(
    (await web.get(`/api/app/campaigns/${made.data.id}`)).data.items.find((x) => x.metric === 'tokens').data.n,
    2,
  );

  // The view of a chart is remembered; saving the list keeps known pieces and drops the rest with their data.
  assert.equal((await web.post(`/api/app/items/${tokens.id}/view`, { view: 'dist' })).status, 200);
  await web.post(`/api/app/campaigns/${made.data.id}`, {
    items: [{ id: tokens.id, type: 'measure', metric: 'tokens', conditions: skill }],
  });
  const after = (await web.get(`/api/app/campaigns/${made.data.id}`)).data.items;
  assert.deepEqual(
    after.map((x) => [x.metric, x.view, x.data.n]),
    [['tokens', 'dist', 2]],
  );
  const md = await web.get(`/api/app/campaigns/${made.data.id}/export`);
  assert.match(md.text, /Tokens per task/);
  assert.equal((await web.post(`/api/app/campaigns/${made.data.id}/delete`, {})).status, 200);
  assert.equal((await web.get(`/api/app/campaigns/${made.data.id}`)).status, 404);
});

test('once a day a machine sends its usage per day; sending again replaces it', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Usage' })).data;
  const root = path.join(dir, 'transcripts');
  fs.mkdirSync(path.join(root, 'proj'), { recursive: true });
  const t = transcript(path.join(root, 'proj', 'u1.jsonl'), 'u1');
  const usage = {
    input_tokens: 100,
    output_tokens: 50,
    cache_read_input_tokens: 1000,
    cache_creation_input_tokens: 200,
  };
  t.prompt('do it');
  t.raw({
    type: 'assistant',
    message: {
      id: 'm1',
      model: 'claude-opus-5-5',
      usage,
      content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'ship-change' } }],
    },
  });
  // The same message on a second line, and again in a resumed session: counted once.
  t.raw({
    type: 'assistant',
    message: {
      id: 'm1',
      model: 'claude-opus-5-5',
      usage,
      content: [{ type: 'tool_use', id: 't2', name: 'mcp__linear__get_issue', input: {} }],
    },
  });
  transcript(path.join(root, 'proj', 'u2.jsonl'), 'u2').raw({
    type: 'assistant',
    message: { id: 'm1', model: 'claude-opus-5-5', usage, content: [{ type: 'text', text: 'hi' }] },
  });
  // Older than 30 days: left out.
  t.raw({
    type: 'assistant',
    timestamp: new Date(Date.now() - 40 * 86400000).toISOString(),
    message: { id: 'old', model: 'claude-opus-5-5', usage, content: [] },
  });
  const uenv = {
    CLAUDEQL_URL: srv.origin,
    CLAUDEQL_TOKEN: token,
    CLAUDEQL_HOME: path.join(dir, 'uhome'),
    CLAUDEQL_TRANSCRIPTS: root,
  };
  const read = async () => (await web.get('/api/app/usage?days=30')).data;
  assert.equal((await runUsage(uenv)).err, '');
  let d = await read();
  assert.equal(d.totals.tokens, 1350);
  assert.equal(d.totals.output, 50);
  assert.equal(
    d.totals.sessions,
    1,
    'u2 only repeats a message of u1: no work of its own, so no session of the period',
  );
  assert.equal(d.totals.people, 1);
  assert.equal(d.byDay.length, 30);
  assert.equal(d.byDay.at(-1).tokens + d.byDay.at(-2).tokens, 1350);
  assert.deepEqual(
    d.byModel.map((m) => [m.name, m.tokens]),
    [['claude-opus-5-5', 1350]],
  );
  assert.deepEqual(
    d.skills.map((x) => [x.name, x.uses, x.people]),
    [['ship-change', 1, 1]],
  );
  assert.deepEqual(
    d.mcps.map((x) => x.name),
    ['linear'],
  );
  assert.equal(d.byProject[0].name, 'app');
  // The same day: nothing is sent again. Forced: the days are replaced, not added.
  t.raw({ type: 'assistant', message: { id: 'm2', model: 'claude-opus-5-5', usage, content: [] } });
  await runUsage(uenv);
  assert.equal((await read()).totals.tokens, 1350);
  await runUsage({ ...uenv, CLAUDEQL_USAGE_FORCE: '1' });
  d = await read();
  assert.equal(d.totals.tokens, 2700);
  assert.equal((await web.get('/api/app/skills')).data.skills.find((x) => x.name === 'ship-change').uses, 1);
  const csv = await web.get('/api/app/export/usage?format=csv');
  assert.equal(csv.status, 200);
  assert.equal(
    (await client(srv.origin).post('/api/v1/usage', { machine: 'x', from: '2026-01-01', rows: [] })).status,
    401,
  );
});

test('cost is estimated at list prices until Claude Code reports it; a connector gets its name from the team', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Telemetry' })).data;
  const auth = { authorization: `Bearer ${token}` };
  const read = async () => (await web.get('/api/app/usage?days=30')).data;
  let d = await read();
  // 200 in, 100 out, 400 written to cache, 2000 read from it, on claude-opus-5-5.
  assert.equal(Number(d.totals.cost.toFixed(4)), 0.0052);
  assert.equal(d.totals.costReported, 0);
  // Claude Code's own cost counter, for the same day and model, replaces the estimate. It adds up over exports.
  const day = d.byDay.find((x) => x.tokens).day;
  const point = (v) => ({
    resourceMetrics: [
      {
        scopeMetrics: [
          {
            metrics: [
              { name: 'claude_code.token.usage', sum: { dataPoints: [{ asInt: '5' }] } },
              {
                name: 'claude_code.cost.usage',
                unit: 'USD',
                sum: {
                  aggregationTemporality: 1,
                  dataPoints: [
                    {
                      asDouble: v,
                      timeUnixNano: `${Date.parse(`${day}T12:00:00Z`)}000000`,
                      attributes: [{ key: 'model', value: { stringValue: 'claude-opus-5-5[1m]' } }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal((await client(srv.origin).post('/api/otel/v1/metrics', point(1.5))).status, 401);
  assert.equal((await client(srv.origin).post('/api/otel/v1/metrics', point(1.5), auth)).status, 200);
  assert.equal((await client(srv.origin).post('/api/otel/v1/metrics', point(0.5), auth)).status, 200);
  assert.equal((await client(srv.origin).post('/api/otel/v1/logs', {}, auth)).status, 200);
  d = await read();
  assert.equal(Number(d.totals.cost.toFixed(4)), 2);
  assert.equal(Number(d.totals.costReported.toFixed(4)), 2);
  assert.equal(Number(d.byModel[0].cost.toFixed(4)), 2);
  assert.match((await web.get('/api/app/export/usage?format=csv')).text, /claude code/);

  // A claude.ai connector arrives as an id with a few of its tools. The team names it, and later days keep the name.
  const row = {
    day,
    project: 'app',
    sessions: 1,
    minutes: 1,
    tool_calls: 3,
    edits: 0,
    commands: 0,
    errors: 0,
    models: {},
    skills: {},
    mcps: { 'connector-aaaa1111': 3 },
    mcp_tools: { 'connector-aaaa1111': ['list_issues', 'save_issue'] },
  };
  const send = () => client(srv.origin).post('/api/v1/usage', { machine: 'conn', from: day, rows: [row] }, auth);
  assert.equal((await send()).status, 200);
  let c = (await read()).mcps.find((m) => m.raw);
  assert.deepEqual([c.name, c.named, c.tools, c.uses], ['connector-aaaa1111', false, ['list_issues', 'save_issue'], 3]);
  assert.equal((await web.post('/api/app/mcp-names', { raw: c.raw, name: 'linear' })).status, 400);
  assert.equal((await web.post('/api/app/mcp-names', { raw: c.raw, name: 'tracker' })).status, 200);
  await send();
  c = (await read()).mcps.find((m) => m.raw);
  assert.deepEqual([c.name, c.named, c.uses], ['tracker', true, 3]);
  assert.ok((await web.get('/api/app/workspace')).data.mcps.includes('tracker'));
});

test('the plugin reads connector names from the desktop app; a name the team gave stays', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Names' })).data;
  const root = path.join(dir, 'transcripts-names');
  const app = path.join(dir, 'app-sessions', 'a', 'b');
  fs.mkdirSync(path.join(root, 'proj'), { recursive: true });
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(
    path.join(app, 'local_1.json'),
    JSON.stringify({
      remoteMcpServersConfig: [
        { uuid: 'cccc3333-3333-4333-8333-333333333333', name: 'Acme dev', tools: {} },
        { uuid: 'aaaa1111-1111-4111-8111-111111111111', name: 'Linear' },
        { uuid: '11111111-1111-4111-8111-111111111111', name: 'Unused' },
      ],
    }),
  );
  const t = transcript(path.join(root, 'proj', 'n1.jsonl'), 'n1');
  t.prompt('go');
  const use = (id, name) =>
    t.raw({
      type: 'assistant',
      message: {
        id,
        model: 'claude-opus-5-5',
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: 'tool_use', id: `t${id}`, name, input: {} }],
      },
    });
  use('n1', 'mcp__cccc3333-3333-4333-8333-333333333333__notion-fetch');
  use('n2', 'mcp__aaaa1111-1111-4111-8111-111111111111__list_issues');
  const r = await runUsage({
    CLAUDEQL_URL: srv.origin,
    CLAUDEQL_TOKEN: token,
    CLAUDEQL_HOME: path.join(dir, 'nhome'),
    CLAUDEQL_TRANSCRIPTS: root,
    CLAUDEQL_APP_SESSIONS: path.join(dir, 'app-sessions'),
  });
  assert.equal(r.err, '');
  const { mcps } = (await web.get('/api/app/usage?days=30')).data;
  const by = Object.fromEntries(mcps.filter((m) => m.raw).map((m) => [m.raw, m]));
  assert.deepEqual(
    [by['connector-cccc3333'].name, by['connector-cccc3333'].named, by['connector-cccc3333'].tools],
    ['Acme-dev', true, ['notion-fetch']],
  );
  // Named "tracker" by the team in the test before: it keeps that name and takes the new uses.
  assert.deepEqual([by['connector-aaaa1111'].name, by['connector-aaaa1111'].uses], ['tracker', 4]);
  assert.equal(
    mcps.some((m) => m.name === 'Unused'),
    false,
  );
});

test('savings: failed calls take their share of a project, a large model shows what one size down saves, a skill that costs more shows the extra', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Savings' })).data;
  const auth = { authorization: `Bearer ${token}` };
  const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const opus = (out) => ({ 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } });
  // This week: 100 calls, 10 failed, $20 of Opus output. The skill ran 4 times for $8. The week before: 4 times for $4.
  const rows = [
    {
      day: dayAgo(1),
      project: 'leaky',
      sessions: 4,
      minutes: 200,
      tool_calls: 100,
      edits: 0,
      commands: 0,
      errors: 10,
      models: opus(1000000),
      skills: { tidy: 4 },
      skill_models: { tidy: opus(400000) },
    },
    {
      day: dayAgo(9),
      project: 'other',
      sessions: 4,
      minutes: 10,
      tool_calls: 10,
      edits: 0,
      commands: 0,
      errors: 0,
      models: opus(200000),
      skills: { tidy: 4 },
      skill_models: { tidy: opus(200000) },
    },
    {
      day: dayAgo(16),
      project: 'other',
      sessions: 1,
      minutes: 1,
      tool_calls: 0,
      edits: 0,
      commands: 0,
      errors: 0,
      models: opus(0),
    },
  ];
  assert.equal(
    (await client(srv.origin).post('/api/v1/usage', { machine: 'save', from: dayAgo(20), rows }, auth)).status,
    200,
  );
  const d = (await web.get('/api/app/savings?days=30&project=leaky')).data;
  const e = d.errors[0];
  assert.deepEqual(
    [e.project, e.errors, e.calls, 'minutes' in e, Number(e.cost.toFixed(2))],
    ['leaky', 10, 100, false, 2],
    'no minutes are made up from the share that failed',
  );
  // Opus 5.5 output is $20 a million, Sonnet 5.5 is $10: a tenth of the work moved saves $1.
  assert.deepEqual(
    [d.model[0].model, d.model[0].to, Number(d.model[0].per10.toFixed(2))],
    ['Opus 5.5', 'Sonnet 5.5', 1],
  );
  // "Costs more per use" compares the period asked with the one before it: at 7 days, this week against the week before.
  const all = (await web.get('/api/app/savings?days=7')).data;
  const s = all.up.find((x) => x.name === 'tidy');
  assert.deepEqual(
    [s.kind, s.uses, Number(s.eachBefore.toFixed(2)), Number(s.each.toFixed(2)), Number(s.extra.toFixed(2))],
    ['skill', 4, 1, 2, 4],
  );
  // At 30 days both weeks are inside the period: 8 uses for $12, nothing before to rise from.
  assert.equal(
    (await web.get('/api/app/savings?days=30')).data.up.some((x) => x.name === 'tidy'),
    false,
  );
});

test('find: the command palette gets every thing with its cost now and before, and the views, campaigns and people', async () => {
  const d = (await web.get('/api/app/find?days=7')).data;
  // The savings test above sent skill "tidy": $8 yesterday, $4 the week before.
  const tidy = d.things.find((x) => x.kind === 'skill' && x.name === 'tidy');
  assert.deepEqual([tidy.unit, Number(tidy.now.toFixed(2)), Number(tidy.before.toFixed(2))], ['usd', 8, 4]);
  assert.ok(d.things.some((x) => x.kind === 'project' && x.name === 'leaky'));
  assert.ok(Array.isArray(d.views) && Array.isArray(d.campaigns) && d.people.length >= 1);
  assert.equal((await client(srv.origin).get('/api/app/find?days=7')).status, 401, 'signed out: nothing');
});

test('each task leaves one record: savings compares tasks with 3 or more failed calls to the others, and prices what agents report', async () => {
  const { token } = (await web.post('/api/app/connections', { label: 'Tasks' })).data;
  const auth = { authorization: `Bearer ${token}` };
  // One task through the real hook: a command on Opus 5.5 with 100,000 tokens written ($2) and four failed calls.
  const cwd = path.join(dir, 'taskp');
  fs.mkdirSync(cwd);
  const file = path.join(dir, 'task.jsonl');
  const t = transcript(file, 's-task', cwd);
  t.prompt('go');
  t.raw({
    type: 'assistant',
    message: {
      id: 'm1',
      model: 'claude-opus-5-5',
      usage: { input_tokens: 0, output_tokens: 100000 },
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }],
    },
  });
  for (let i = 0; i < 4; i++) t.error('exit 1');
  await runHook(
    { hook_event_name: 'Stop', session_id: 's-task', transcript_path: file, cwd, stop_hook_active: false },
    { ...env, CLAUDEQL_TOKEN: token },
  );
  // Five more, as the hook sends them: two hard at $2 and 30 minutes, three easy at $1 and 10 minutes.
  const task = (id, errors, minutes, out) =>
    client(srv.origin).get(
      `/api/v1/questions?project=taskp&edits=1&commands=1&errors=${errors}&tokens=${out}&minutes=${minutes}&task=${id}&tool_calls=5&models=claude-opus-5-5:0:${out}:0:0`,
      auth,
    );
  for (const id of ['h2', 'h3']) assert.equal((await task(id, 4, 30, 100000)).status, 200);
  for (const id of ['e1', 'e2', 'e3']) assert.equal((await task(id, 0, 10, 50000)).status, 200);
  await task('e3', 0, 10, 50000); // sent twice: still one record
  const q = (await web.get('/api/app/questions')).data.questions.find((x) => x.kind !== 'yes_no');
  for (const id of ['s-task:1', 'h2']) {
    await client(srv.origin).post(
      '/api/v1/answers',
      {
        task_id: id,
        project: 'taskp',
        answers: [{ question_id: q.id, answer: 'the test command kept failing', theme: 'flaky-tests' }],
      },
      auth,
    );
  }
  const d = (await web.get('/api/app/savings?days=30&project=taskp')).data;
  const r = d.tasks[0];
  assert.deepEqual(
    [
      r.project,
      r.hard,
      r.tasks,
      Number(r.each.toFixed(2)),
      Number(r.eachEasy.toFixed(2)),
      Number(r.cost.toFixed(2)),
      r.minutes,
    ],
    ['taskp', 3, 6, 2, 1, 3, 30],
  );
  const th = d.themes.find((x) => x.theme === 'flaky-tests');
  assert.deepEqual([th.tasks, th.people, Number(th.cost.toFixed(2)), th.minutes], [2, 1, 4, 30]);
});

test('one skill or MCP server has its own page: uses, people, and the campaigns that watch it', async () => {
  const get = async (kind, name) =>
    (await web.get(`/api/app/tool?kind=${kind}&name=${encodeURIComponent(name)}&days=30`)).data;
  let d = await get('skill', 'ship-change');
  assert.equal(d.totals.uses, 1);
  assert.equal(d.totals.people, 1);
  assert.equal(d.byDay.length, 30);
  assert.equal(d.byProject[0].name, 'app');
  const before = d.campaigns.length;
  // A campaign that names the skill shows first; one for every skill shows too.
  const named = (
    await web.post('/api/app/campaigns', {
      name: 'Ship',
      items: [{ type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: 'ship-change' }] }],
    })
  ).data;
  const any = (
    await web.post('/api/app/campaigns', {
      name: 'All skills',
      items: [{ type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: null }] }],
    })
  ).data;
  await web.post('/api/app/campaigns', {
    name: 'Other',
    items: [{ type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: 'review-pr' }] }],
  });
  d = await get('skill', 'ship-change');
  assert.equal(d.campaigns.length, before + 2);
  assert.equal(d.campaigns.find((c) => c.id === named.id).byName, true);
  assert.equal(d.campaigns[0].byName, true);
  assert.equal(d.campaigns.find((c) => c.id === any.id).byName, false);
  // A connector keeps its id behind its name.
  d = await get('mcp', 'tracker');
  assert.deepEqual([d.connector.raw, d.connector.named, d.totals.uses], ['connector-aaaa1111', true, 4]);
  assert.equal((await get('mcp', 'linear')).connector, null);
  assert.equal((await web.get('/api/app/tool?kind=skill')).status, 400);
});

test('a person and a project list their campaigns', async () => {
  const all = (await web.get('/api/app/related?days=30')).data.campaigns;
  assert.ok(all.length > 0);
  const me = (await web.get('/api/app/me')).data;
  const mine = (await web.get(`/api/app/related?days=30&person=${encodeURIComponent(me.user?.id ?? me.id)}`)).data
    .campaigns;
  assert.ok(mine.every((c) => c.reaches || c.runs > 0));
  const none = (await web.get('/api/app/related?days=30&project=no-such-project')).data.campaigns;
  assert.deepEqual(none, []);
});

test('the tables to browse by: people, projects, skills and MCP servers', async () => {
  const get = async (kind) => (await web.get(`/api/app/browse?kind=${kind}&days=30`)).data;
  const skills = await get('skills');
  const ship = skills.rows.find((r) => r.name === 'ship-change');
  assert.equal(ship.uses, 1);
  assert.equal(ship.spark.length, 30);
  assert.ok(Array.isArray(ship.campaigns));
  assert.ok(
    skills.rows.every((r, i, a) => !i || a[i - 1].uses >= r.uses),
    'most used first, unused last',
  );
  const mcp = await get('mcp');
  assert.ok(mcp.rows.some((r) => r.name === 'tracker' && r.uses === 4));
  const people = await get('people');
  assert.ok(people.rows.length > 0 && people.rows.every((r) => r.id && typeof r.cost === 'number'));
  const projects = await get('projects');
  assert.ok(projects.rows.some((r) => r.name === 'app' && r.sessions > 0));
  assert.equal((await get('nonsense')).kind, 'skills');
});

test('teams are a table to browse by', async () => {
  const d = (await web.get('/api/app/browse?kind=teams&days=30')).data;
  assert.equal(d.kind, 'teams');
  assert.ok(
    d.rows.every(
      (r) => r.id && typeof r.members === 'number' && typeof r.cost === 'number' && typeof r.campaigns === 'number',
    ),
  );
});
