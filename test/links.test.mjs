// Signing in with a link, on a server without Clerk: who gets in, who does not, and that with Clerk there is none of it.
// Each threat that .github/SECURITY.md and docs/run-it-yourself.md speak of has a test here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, startServer, client, enter, tempDir } from './helpers.mjs';
import { openDb, now } from '../server/db.mjs';
import { makeCode, lookAt, useCode } from '../server/codes.mjs';
import { SETUP, SIGN_IN, startLink, ownerLink } from '../server/links.mjs';

const open = [];
after(() => Promise.all(open.map((s) => s.close())));
/** Every server of a test is closed at the end, also when the test fails before it does so itself: an open one keeps the run waiting for ever. */
const start = async (opts) => {
  const s = await startServer(opts);
  open.push(s);
  return s;
};
const server = (opts = {}) => start({ clerk: null, signIn: 'link', ...opts });
const codeOf = (link) => /\/#\/join\/([0-9a-f]{32})$/.exec(link)[1];
const look = (c, link, h) => c.post('/api/auth/link', { code: codeOf(link) }, h);
const accept = (c, link, more = {}, h) => c.post('/api/auth/link', { code: codeOf(link), accept: true, ...more }, h);
const status = async (p) => (await p).status;
const who = async (c) => {
  const r = await c.get('/api/app/me');
  return r.status === 200 ? r.data.user.name : r.status;
};

/** A server whose owner, Adam, is signed in as `adam`. invite(name) gives { id, name, link }. */
async function acme(opts) {
  const s = await server(opts);
  const adam = client(s.origin);
  assert.equal(
    (await accept(adam, startLink(s.app.db, s.origin).link, { workspaceName: 'Acme', name: 'Adam' })).status,
    200,
  );
  const invite = async (name) => (await adam.post('/api/app/invite/link', { name })).data;
  return {
    ...s,
    db: s.app.db,
    adam,
    id: (await adam.get('/api/app/me')).data.user.id,
    invite,
    join: async (name) => {
      const c = client(s.origin);
      const x = await invite(name);
      await accept(c, x.link);
      return Object.assign(c, { id: x.id });
    },
  };
}

test('the first link makes the workspace, once. Looking, or a form with a gap, uses nothing up', async () => {
  const s = await server();
  const c = client(s.origin);
  const { name, link } = startLink(s.app.db, s.origin);
  assert.equal(name, null);
  assert.deepEqual((await c.get('/api/auth/state')).data, {
    signedIn: false,
    canCreateWorkspace: true,
    devLogin: false,
    clerk: null,
    signIn: 'link',
    ownerCommand: 'npm run owner-link',
  });
  for (let i = 0; i < 2; i += 1) assert.deepEqual((await look(c, link)).data, { first: true });
  assert.equal((await accept(c, link)).data.error, 'Name the workspace');
  assert.equal((await accept(c, link, { workspaceName: 'Acme', name: '  ' })).data.error, 'Enter your name');
  assert.equal(s.app.db.get('SELECT COUNT(*) AS n FROM workspaces').n, 0);
  assert.deepEqual((await accept(c, link, { workspaceName: 'Acme', name: 'Adam' })).data, { ok: true, joined: false });
  const { user, workspace, canInvite, account } = (await c.get('/api/app/me')).data;
  assert.deepEqual(
    [user.name, user.role, workspace.name, canInvite, account.signIn],
    ['Adam', 'owner', 'Acme', true, 'link'],
  );
  assert.deepEqual(
    await Promise.all([
      status(look(client(s.origin), link)),
      status(accept(client(s.origin), link, { workspaceName: 'X', name: 'Eve' })),
    ]),
    [404, 404],
  );
});

test('the first visitor of a new server is not its owner: only the link is', async () => {
  const s = await server();
  const eve = client(s.origin);
  const tries = [
    ['/api/auth/link', {}],
    ['/api/auth/link', { accept: true, workspaceName: 'X', name: 'Eve' }],
    ['/api/auth/dev-login', {}],
    ['/api/auth/clerk', { workspaceName: 'X', name: 'Eve' }],
  ];
  for (const [to, body] of tries) assert.equal((await eve.post(to, body)).status, 404, to);
  assert.equal(s.app.db.get('SELECT COUNT(*) AS n FROM users').n, 0);
  assert.equal(await who(eve), 401);
});

test('a restart in between: the link in hand goes on, and when one is used the others end', async () => {
  const s = await server();
  const [first, second] = [startLink(s.app.db, s.origin).link, startLink(s.app.db, s.origin).link];
  assert.deepEqual(await Promise.all([first, second].map((l) => status(look(client(s.origin), l)))), [200, 200]);
  assert.equal((await accept(client(s.origin), first, { workspaceName: 'Acme', name: 'Adam' })).status, 200);
  assert.equal(await status(accept(client(s.origin), second, { workspaceName: 'X', name: 'Eve' })), 404);
  assert.equal(startLink(s.app.db, s.origin), null, 'the owner is in: nothing more is printed');
});

test('nobody guesses a code, and a copy of the database holds none', async () => {
  const { origin, db, id, adam, invite } = await acme();
  const { link } = await invite('Ben');
  for (const code of [
    '',
    'x',
    null,
    5,
    true,
    {},
    [codeOf(link)],
    codeOf(link).slice(1),
    `${codeOf(link)}0`,
    codeOf(link).toUpperCase(),
    '0'.repeat(32),
    '%',
    "' OR 1=1 --",
  ]) {
    assert.equal(
      (await client(origin).post('/api/auth/link', { code, accept: true })).status,
      404,
      JSON.stringify(code),
    );
  }
  assert.match(codeOf(link), /^[0-9a-f]{32}$/); // 128 bits of node:crypto
  assert.notEqual(codeOf(link), codeOf((await adam.post(`/api/app/people/${id}/link`)).data.link));
  const kept = JSON.stringify(db.all('SELECT * FROM one_time_codes'));
  assert.ok(kept.includes('sign-in') && !kept.includes(codeOf(link)));
});

test('a chat or a proxy that opens a link uses nothing up, and never gets the code', async () => {
  const { origin, invite } = await acme();
  const { link } = await invite('Ben');
  assert.equal(
    new URL(link).pathname + new URL(link).search,
    '/',
    'the code is behind the #, which a browser does not send',
  );
  assert.ok((await fetch(link)).ok);
  for (let i = 0; i < 3; i += 1)
    assert.deepEqual((await look(client(origin), link)).data, {
      workspace: 'Acme',
      name: 'Ben',
      joined: false,
      me: null,
    });
  assert.deepEqual((await accept(client(origin), link)).data, { ok: true, joined: false });
});

test('a link signs in once, also when several press the button at the same moment', async () => {
  const { origin, invite } = await acme();
  const { link } = await invite('Ben');
  const all = await Promise.all(Array.from({ length: 8 }, () => status(accept(client(origin), link))));
  assert.deepEqual(all.sort(), [200, ...Array(7).fill(404)]);
});

test('two programs at the same file: each code is used by one of them', async () => {
  const file = path.join(tempDir(), 'two.db');
  const db = openDb(file);
  db.run("INSERT INTO workspaces (id, name, created_at) VALUES ('ws', 'Acme', ?)", now());
  const codes = Array.from({ length: 60 }, (_, i) => {
    db.run(
      "INSERT INTO users (id, workspace_id, name, role, created_at) VALUES (?, 'ws', 'P', 'member', ?)",
      `u${i}`,
      now(),
    );
    return makeCode(db, SIGN_IN, { userId: `u${i}`, lives: 60000 }).code;
  });
  // Each opens the file, says so, waits for the word, and then takes what it can. once() rejects when it breaks.
  const program = async () => {
    const w = new Worker(
      `const { workerData: d, parentPort } = require('node:worker_threads');
      Promise.all([import(d.db), import(d.codes)]).then(([{ openDb }, { useCode }]) => { const db = openDb(d.file); parentPort.postMessage('ready');
        parentPort.once('message', () => { const got = d.list.filter((c) => db.tx(() => useCode(db, 'sign-in', c))); db.close(); parentPort.postMessage(got); }); });`,
      {
        eval: true,
        workerData: {
          file,
          list: codes,
          db: new URL('../server/db.mjs', import.meta.url).href,
          codes: new URL('../server/codes.mjs', import.meta.url).href,
        },
      },
    );
    await once(w, 'message');
    return async () => {
      w.postMessage('go');
      return (await once(w, 'message'))[0];
    };
  };
  const both = await Promise.all([program(), program()]);
  const [one, two] = await Promise.all(both.map((go) => go()));
  assert.deepEqual([...one, ...two].sort(), [...codes].sort());
  db.close();
});

test('a link ends: ten minutes for one more browser, seven days for a person, one day from the server', async () => {
  const { origin, db, adam, id, invite } = await acme();
  const hours = () => (Date.parse(db.get('SELECT MAX(expires_at) AS e FROM one_time_codes').e) - Date.now()) / 36e5;
  const own = (await adam.post(`/api/app/people/${id}/link`)).data;
  assert.deepEqual([own.name, own.own, Math.round(hours() * 60)], ['Adam', true, 10]);
  const { link } = await invite('Ben');
  assert.equal(Math.round(hours()), 7 * 24);
  db.run('UPDATE one_time_codes SET expires_at = ? WHERE user_id <> ?', now(), id);
  assert.deepEqual(
    await Promise.all([status(look(client(origin), link)), status(accept(client(origin), link))]),
    [404, 404],
  );
  db.run('DELETE FROM one_time_codes');
  ownerLink(db, origin);
  assert.equal(Math.round(hours()), 24);
});

test('a code does what it was made for, and nothing else', async () => {
  const { origin, db, id } = await acme();
  const lives = 60000;
  const sent = (code) => client(origin).post('/api/auth/link', { code, accept: true, workspaceName: 'X', name: 'Eve' });
  assert.equal(
    (await sent(makeCode(db, 'connect', { userId: id, lives }).code)).status,
    404,
    'one that connects a computer signs nobody in',
  );
  assert.equal((await sent(makeCode(db, SETUP, { lives }).code)).status, 404, 'there is a workspace already');
  const { code, until } = makeCode(db, 'connect', { userId: id, lives });
  assert.ok(Date.parse(until) > Date.now());
  assert.equal(lookAt(db, SIGN_IN, code), null);
  assert.deepEqual(
    [lookAt(db, 'connect', code), useCode(db, 'connect', code), useCode(db, 'connect', code)].map(
      (x) => x?.user_id ?? null,
    ),
    [id, id, null],
  );
});

test('the owner invites one person by name; the same name again is the same person with a new link', async () => {
  const { origin, adam, invite } = await acme();
  const [one, two] = [await invite(' Ben '), await invite('ben')];
  assert.deepEqual([two.id, two.name], [one.id, 'Ben']);
  assert.deepEqual(
    await Promise.all([one, two].map((x) => status(look(client(origin), x.link)))),
    [404, 200],
    'the newest link is the only one',
  );
  assert.equal((await adam.get('/api/app/people')).data.people.find((p) => p.id === one.id).joined, false);
  const ben = client(origin);
  await accept(ben, two.link);
  assert.deepEqual((await ben.get('/api/app/me')).data.user.role, 'member');
  assert.equal((await adam.get('/api/app/people')).data.people.find((p) => p.id === one.id).joined, true);
  assert.equal((await adam.get(`/api/app/people/${one.id}`)).data.joined, true);
  assert.equal((await invite('Ben')).error, 'Ben is here already. Add a last name.');
  assert.equal((await invite('Adam')).error, 'Adam is here already. Add a last name.');
  assert.equal((await invite('   ')).error, 'Enter a name');
});

test('a member lets nobody in: not as the owner, not as somebody else, not as somebody new', async () => {
  const { origin, db, id, join } = await acme();
  const [ben, cleo] = [await join('Ben'), await join('Cleo')];
  const before = db.get('SELECT COUNT(*) AS n FROM users').n;
  for (const [to, body] of [
    [`/api/app/people/${id}/link`],
    [`/api/app/people/${cleo.id}/link`],
    ['/api/app/invite/link', { name: 'Dan' }],
    ['/api/app/people', { name: 'Dan' }],
  ])
    assert.equal((await ben.post(to, body)).status, 403, to);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM users').n, before);
  assert.deepEqual([await who(cleo), (await ben.get('/api/app/me')).data.canInvite], ['Cleo', false]);
  for (const to of [`/api/app/people/${id}/link`, '/api/app/invite/link'])
    assert.equal((await client(origin).post(to, { name: 'Dan' })).status, 401, to);
  // One more browser of their own: yes, and both stay signed in.
  const phone = client(origin);
  assert.deepEqual((await accept(phone, (await ben.post(`/api/app/people/${ben.id}/link`)).data.link)).data, {
    ok: true,
    joined: true,
  });
  assert.deepEqual([await who(phone), await who(ben)], ['Ben', 'Ben']);
});

test('a name says who somebody is: only they and the owner change it, and no two people share one', async () => {
  const { origin, db, adam, id, join } = await acme();
  const [ben, cleo] = [await join('Ben'), await join('Cleo')];
  const people = () =>
    db.all('SELECT name, email FROM users ORDER BY created_at, name').map((p) => `${p.name} ${p.email}`);
  // An address on the owner's row would be a way in as the owner, the day the server signs people in with Clerk.
  for (const to of [id, cleo.id])
    for (const body of [{ name: 'Eve' }, { email: 'eve@acme.test' }])
      assert.equal(
        (await ben.post(`/api/app/people/${to}`, body)).data.error,
        `Only ${to === id ? 'Adam' : 'Cleo'} and the owner change this`,
      );
  assert.deepEqual(people(), ['Adam null', 'Ben null', 'Cleo null']);
  assert.equal(
    (await ben.post(`/api/app/people/${ben.id}`, { name: 'ADAM' })).data.error,
    'Adam is here already. Add a last name.',
  );
  for (const name of ['Adam\u200b', 'A\u00add\u2060am', '\uff21dam'])
    assert.equal(
      (await ben.post(`/api/app/people/${ben.id}`, { name })).data.error,
      'Adam is here already. Add a last name.',
      'it looks the same',
    );
  assert.equal(
    (await adam.post(`/api/app/people/${ben.id}`, { name: 'cleo' })).data.error,
    'Cleo is here already. Add a last name.',
  );
  assert.deepEqual(
    [
      (await ben.post(`/api/app/people/${ben.id}`, { name: 'ben' })).status,
      (await adam.post(`/api/app/people/${cleo.id}`, { name: 'Cleo M' })).status,
    ],
    [200, 200],
  );
  assert.deepEqual(people(), ['Adam null', 'ben null', 'Cleo M null']);
  assert.equal((await client(origin).post(`/api/app/people/${id}`, { name: 'Eve' })).status, 401);
});

test('the owner deletes the workspace: everybody is out, no link of it works, and the log has one for a new workspace', async () => {
  const { origin, db, adam, id, invite, join } = await acme();
  const [ben, { link: waits }] = [await join('Ben'), await invite('Cleo')];
  const own = (await adam.post(`/api/app/people/${id}/link`)).data.link;
  const [said, log] = [[], console.log];
  console.log = (x) => said.push(x);
  try {
    assert.equal((await adam.post('/api/app/workspace/delete', { name: 'Acme' })).status, 200);
  } finally {
    console.log = log;
  }
  assert.deepEqual(
    await Promise.all([who(adam), who(ben), ...[own, waits].map((l) => status(look(client(origin), l)))]),
    [401, 401, 404, 404],
  );
  assert.match(
    said.join(),
    /^Open this link to set up ClaudeQL\. It works once, for 24 hours:\nhttp:.+\/#\/join\/[0-9a-f]{32}$/,
  );
  const back = client(origin);
  assert.deepEqual((await accept(back, said[0], { workspaceName: 'Acme again', name: 'Adam' })).data, {
    ok: true,
    joined: false,
  });
  assert.deepEqual([await who(back), db.get('SELECT COUNT(*) AS n FROM one_time_codes').n], ['Adam', 0]);
});

test('a link or a laptop in the wrong hands: a new link signs that person out everywhere', async () => {
  const { origin, adam, join } = await acme();
  const eve = await join('Ben');
  const { link } = (await adam.post(`/api/app/people/${eve.id}/link`)).data;
  assert.deepEqual([await who(eve), await who(adam)], [401, 'Adam']);
  const ben = client(origin);
  assert.deepEqual((await accept(ben, link)).data, { ok: true, joined: true });
  // Removed: the session ends, and so does a link nobody has opened.
  const left = (await adam.post(`/api/app/people/${eve.id}/link`)).data.link;
  assert.equal((await adam.post(`/api/app/people/${eve.id}/remove`)).status, 200);
  assert.deepEqual([await who(ben), await status(accept(client(origin), left))], [401, 404]);
});

test('another site signs nobody in: it cannot send our header, and the page names who one becomes', async () => {
  const { origin, adam, id, invite } = await acme();
  const { link } = await invite('Ben');
  for (const send of [look, (c, l, h) => accept(c, l, {}, h)])
    assert.equal((await send(client(origin), link, { 'x-claudeql': '' })).status, 403);
  assert.deepEqual((await look(adam, link)).data, {
    workspace: 'Acme',
    name: 'Ben',
    joined: false,
    me: { name: 'Adam', same: false },
  });
  // On a browser where Adam is signed in too, whoever goes on as Ben ends that session, and only that one.
  const own = (await adam.post(`/api/app/people/${id}/link`)).data.link;
  assert.equal((await look(adam, own)).data.me.same, true);
  const cookie = (await setCookie(origin, own)).split(';')[0];
  const here = client(origin);
  assert.equal((await accept(here, link, {}, { cookie })).status, 200);
  assert.deepEqual(
    [(await client(origin).get('/api/app/me', { cookie })).status, await who(here), await who(adam)],
    [401, 'Ben', 'Adam'],
  );
});
/** Signs in with a link; the cookie as the browser gets it. */
const setCookie = async (origin, link, h = {}) =>
  (
    await fetch(`${origin}/api/auth/link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-claudeql': '1', ...h },
      body: JSON.stringify({ code: codeOf(link), accept: true, workspaceName: 'Acme', name: 'Adam' }),
    })
  ).headers.get('set-cookie');

test('behind a proxy with https: a link opened over http is not used up, and the cookie goes over https only', async () => {
  const origin = 'https://claudeql.acme.test';
  const s = await server({ origin });
  const { link } = startLink(s.app.db, origin);
  assert.ok(link.startsWith(`${origin}/#/join/`));
  const c = client(s.origin);
  const http = { origin: 'http://claudeql.acme.test' };
  assert.deepEqual((await look(c, link, http)).data, { at: origin });
  assert.deepEqual(
    [(await accept(c, link, { workspaceName: 'Acme', name: 'Adam' }, http)).status, (await look(c, link)).data],
    [400, { first: true }],
  );
  assert.match(
    await setCookie(s.origin, link, { origin }),
    /; HttpOnly; SameSite=Lax; Path=\/; Max-Age=5184000; Secure$/,
  );
  const plain = await server();
  assert.doesNotMatch(await setCookie(plain.origin, startLink(plain.app.db, plain.origin).link), /Secure/);
});

test('one stays signed in while one comes back, written down once a day at most', async () => {
  const { db, adam, id } = await acme();
  const ends = () => db.get('SELECT expires_at AS e FROM web_sessions WHERE user_id = ?', id).e;
  const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString();
  const first = ends();
  assert.equal(Math.round((Date.parse(first) - Date.now()) / 864e5), 60);
  await adam.get('/api/app/me');
  assert.equal(ends(), first);
  db.run('UPDATE web_sessions SET expires_at = ?', inDays(3));
  await adam.get('/api/app/me');
  assert.ok(ends() > inDays(59));
  db.run('UPDATE web_sessions SET expires_at = ?', now());
  assert.equal(await who(adam), 401);
});

test('what needs a checked address is gone: the company domain, the join link, a workspace for everybody', async () => {
  const s = await acme({ invites: true, openSignup: true });
  s.db.run(
    "INSERT INTO workspace_domains (domain, workspace_id, created_at, created_by) SELECT 'acme.com', id, created_at, ? FROM workspaces",
    s.id,
  );
  const info = (await s.adam.get('/api/app/invite')).data;
  assert.deepEqual([info.link, info.domains, info.myDomain], [null, [], null]);
  assert.equal((await client(s.origin).get('/api/auth/state')).data.canCreateWorkspace, false);
  assert.equal((await s.adam.post('/api/app/people', { name: 'Ben' })).data.invite, null);
});

test('npm run owner-link: for an owner who is locked out, while the server runs', async () => {
  const dbFile = path.join(tempDir(), 'owner.db');
  const run = (env = {}) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDEQL_|PORT$)/i.test(k)));
    return spawnSync(process.execPath, [path.join(ROOT, 'server', 'owner-link.mjs')], {
      env: { ...clean, CLAUDEQL_DB: dbFile, ...env },
      encoding: 'utf8',
    });
  };
  // Without a database, with Clerk, or with half an address it says why, and makes nothing.
  assert.match(
    run().stderr,
    /^There is no database at .+owner\.db\. Start ClaudeQL first, or name its database in CLAUDEQL_DB\.\n$/,
  );
  assert.equal(fs.existsSync(dbFile), false);
  const s = await acme({ dbFile });
  assert.deepEqual(
    [
      run({ CLAUDEQL_CLERK_KEY: 'pk_test_x' }).status,
      run({ CLAUDEQL_ORIGIN: 'claudeql.acme.test:4330' }).status,
      await who(s.adam),
    ],
    [1, 1, 'Adam'],
  );
  // The address is the one of the last start (server/index.mjs writes it down), or the one given here.
  s.db.run("INSERT OR REPLACE INTO meta (k, v) VALUES ('origin', 'https://claudeql.acme.test')");
  const out = run().stdout;
  assert.match(
    out,
    /^Adam is signed out everywhere\. Open this link to sign in as Adam\. It works once, for 24 hours:\nhttps:\/\/claudeql\.acme\.test\/#\/join\/[0-9a-f]{32}\n$/,
  );
  assert.match(run({ CLAUDEQL_ORIGIN: 'https://other.acme.test/' }).stdout, /\nhttps:\/\/other\.acme\.test\/#\/join\//);
  assert.equal(await who(s.adam), 401);
  assert.equal(await status(accept(client(s.origin), out.trim())), 404, 'the newest link is the only one');
  const back = client(s.origin);
  assert.deepEqual((await accept(back, run().stdout.trim())).data, { ok: true, joined: true });
  assert.equal(await who(back), 'Adam');
  s.db.close();
});

test('from the dev sign-in to links: its sessions end at the first real start; from Clerk they go on', async () => {
  const dev = await server({ devLogin: true });
  const c = client(dev.origin);
  await c.post('/api/auth/dev-login');
  assert.equal(await who(c), 'Developer');
  const [{ name, link }, { link: other }] = [startLink(dev.app.db, dev.origin), startLink(dev.app.db, dev.origin)];
  assert.deepEqual([name, await who(c)], ['Developer', 401]);
  assert.deepEqual((await accept(c, link)).data, { ok: true, joined: false });
  assert.equal(
    await status(accept(client(dev.origin), other)),
    404,
    'the links of all starts end with the one that is used',
  );

  const dbFile = path.join(tempDir(), 'clerk.db');
  const s = await start({ dbFile });
  const adam = client(s.origin);
  await enter(adam, 'user_adam', { workspaceName: 'Acme', name: 'Adam' });
  const { cookie } = await enterCookie(s.origin);
  const links = await server({ dbFile });
  assert.equal(startLink(links.app.db, links.origin).name, 'Adam', 'a link is printed until she has used one');
  assert.equal((await client(links.origin).get('/api/app/me', { cookie })).data.user.name, 'Adam');
  await s.close();
  for (const x of [s, links]) x.app.db.close();
});
/** Adam signs in with Clerk again: her cookie. */
async function enterCookie(origin) {
  const { clerkToken } = await import('./helpers.mjs');
  const r = await fetch(`${origin}/api/auth/clerk`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-claudeql': '1',
      authorization: `Bearer ${clerkToken('user_adam')}`,
    },
    body: '{}',
  });
  return { cookie: r.headers.get('set-cookie').split(';')[0], set: r.headers.get('set-cookie') };
}

test('the app leads to each of its screens for links', () => {
  const code = (f) => fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
  const doors = [...code('signin-link.mjs').matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
  assert.ok(doors.length > 3);
  const others = fs
    .readdirSync(path.join(ROOT, 'web'))
    .filter((f) => f.endsWith('.mjs') && f !== 'signin-link.mjs')
    .map(code)
    .join('\n');
  assert.deepEqual(
    doors.filter((d) => !others.includes(`import('./signin-link.mjs')).${d}(`)),
    [],
  );
});

test('with Clerk nothing changes: no links, sessions of fourteen days, and the app says so', async () => {
  const s = await start({ signIn: 'link' }); // the helpers give it a Clerk
  const adam = client(s.origin);
  await enter(adam, 'user_adam', { workspaceName: 'Acme', name: 'Adam' });
  const me = (await adam.get('/api/app/me')).data;
  assert.deepEqual([me.account, me.canInvite], [{ email: null, clerk: true, signIn: 'clerk' }, true]);
  for (const to of ['/api/auth/link', '/api/app/invite/link', `/api/app/people/${me.user.id}/link`])
    assert.equal((await adam.post(to, { code: 'x', name: 'Ben' })).status, 404, to);
  assert.match((await enterCookie(s.origin)).set, /; HttpOnly; SameSite=Lax; Path=\/; Max-Age=1209600$/);
  const ends = () => s.app.db.all('SELECT expires_at AS e FROM web_sessions ORDER BY e').map((x) => x.e);
  s.app.db.run('UPDATE web_sessions SET expires_at = ?', new Date(Date.now() + 864e5).toISOString());
  const before = ends();
  await adam.get('/api/app/me');
  assert.deepEqual(ends(), before, 'a session is not made longer');
  assert.match((await adam.get('/api/app/invite')).data.link, /\/#\/join\/[\w-]{24}$/);
  // For one person alone, and in the live demo, there is no sign-in at all.
  const alone = await start({ clerk: null });
  assert.equal((await client(alone.origin).get('/api/auth/state')).data.signIn, null);
  assert.equal((await client(alone.origin).post('/api/auth/link', { code: 'x' })).status, 404);
});

test('a database of before opens and keeps everything; what is new is only added', () => {
  const file = path.join(tempDir(), 'before.db');
  const shape = (raw) =>
    Object.fromEntries(
      raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map(({ name }) => [
          name,
          raw
            .prepare(`PRAGMA table_info(${name})`)
            .all()
            .map((c) => `${c.name} ${c.type} ${c.notnull} ${c.dflt_value} ${c.pk}`),
        ]),
    );
  openDb(file).close();
  // As the version before left it: without the table of codes and without signed_in_at.
  const raw = new DatabaseSync(file);
  raw.exec('DROP TABLE one_time_codes; ALTER TABLE users DROP COLUMN signed_in_at');
  raw.exec(`INSERT INTO workspaces (id, name, created_at) VALUES ('ws', 'Acme', '2026-01-01T00:00:00.000Z');
    INSERT INTO users (id, workspace_id, name, role, clerk_id, email, created_at) VALUES ('u1', 'ws', 'Adam', 'owner', 'user_adam', 'adam@acme.test', '2026-01-01T00:00:00.000Z');
    INSERT INTO web_sessions (token_hash, user_id, expires_at) VALUES ('h', 'u1', '2099-01-01T00:00:00.000Z')`);
  const before = shape(raw);
  const rows = (d, t) => d.prepare(`SELECT ${before[t].map((c) => c.split(' ')[0]).join(', ')} FROM ${t}`).all();
  const had = ['workspaces', 'users', 'web_sessions'].map((t) => rows(raw, t));
  raw.close();
  for (let i = 0; i < 2; i += 1) openDb(file).close();
  const again = new DatabaseSync(file);
  assert.deepEqual(
    ['workspaces', 'users', 'web_sessions'].map((t) => rows(again, t)),
    had,
  );
  const { one_time_codes: codes, ...after } = shape(again);
  assert.deepEqual(
    codes.map((c) => c.split(' ')[0]),
    ['code_hash', 'kind', 'user_id', 'expires_at'],
  );
  assert.deepEqual(
    { ...after, users: after.users.filter((c) => c !== 'signed_in_at TEXT 0 null 0') },
    before,
    'the version before finds every table and column as it left them',
  );
  again.close();
});
