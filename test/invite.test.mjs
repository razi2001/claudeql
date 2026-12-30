// Who gets into a workspace, and the one dialog that says so: the people of a company with their address, whoever has the link where the
// workspace was opened with a private one, one person with each link on a server without Clerk, and nobody yet on a server that is only this
// computer. The dialog is the real one (web/invite.mjs, web/signin-link.mjs) and it asks a real server; the page around it is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, enter } from './helpers.mjs';
import { startLink } from '../server/links.mjs';

const put = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
/** A dialog as far as this one uses it. A part of it is there when its HTML names it: at('copy') is what [data-copy] marks. */
class Dialog {
  constructor() {
    this.innerHTML = '';
    this.parts = {};
  }
  at(what) {
    return new RegExp(`\\sdata-${what}[\\s>]`).test(this.innerHTML)
      ? (this.parts[what] ??= { dataset: {}, style: {}, focus() {} })
      : null;
  }
  querySelector(s) {
    return (
      [...s.matchAll(/\[data-(\w+)\]/g)].map((m) => this.at(m[1])).find(Boolean) ??
      (this.parts[s] ??= { value: '', focus() {}, select() {} })
    );
  }
  get words() {
    return this.innerHTML
      .replace(/<svg.*?<\/svg>/gs, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+([.,])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }
  setAttribute() {}
  addEventListener() {}
  showModal() {}
  close() {}
  remove() {}
}
let copied = null;
let last = null;
const store = { getItem: () => null, setItem() {}, removeItem() {} };
for (const [k, v] of Object.entries({
  window: globalThis,
  localStorage: store,
  sessionStorage: store,
  HTMLDialogElement: Dialog,
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  location: { hash: '#/home', origin: 'https://app.claudeql.test' },
  history: { state: null, replaceState() {} },
  navigator: {
    userAgent: 'node',
    clipboard: {
      writeText: async (t) => {
        copied = t;
      },
    },
  },
  document: {
    addEventListener() {},
    querySelector: () => null,
    getElementById: () => null,
    documentElement: { dataset: {} },
    body: { append() {} },
    createElement: () => (last = new Dialog()),
  },
}))
  put(k, v);
const { setME, noInvite, closed } = await import('../web/api.mjs');
const { inviteStep, invitePeople, backIn } = await import('../web/invite.mjs');

/** Who sits at the page: what it asks (an address without a server) goes to the real one as this person. */
let who = null;
const real = globalThis.fetch;
put('fetch', async (route, init = {}) => {
  if (!String(route).startsWith('/')) return real(route, init);
  const r = init.method === 'POST' ? await who.post(route, JSON.parse(init.body)) : await who.get(route);
  return { ok: r.status < 400, status: r.status, json: async () => r.data };
});
/** What this person sees when they open the dialog, and what the setup offers them. */
async function seen(person) {
  who = person;
  setME((await person.get('/api/app/me')).data);
  const step = await inviteStep();
  last = null;
  await invitePeople();
  return { step: step && [step.sub, step.go, step.href].filter(Boolean), d: last, says: last?.words };
}
/** What the dialog says of what the others will see. The owner can change it there. */
const NAMES = 'Everyone here sees what each person used.';
const at = (c, sub, email, body = {}) => enter(c, sub, { name: sub, ...body }, { email, email_verified: true });

test('a workspace opened with a private address: whoever has the link joins, the owner sees who came and can end it', async () => {
  const s = await startServer({ openSignup: true, invites: false, origin: 'https://app.claudeql.test' });
  try {
    const lee = client(s.origin);
    assert.equal((await at(lee, 'Lee', 'someone@gmail.com', { workspaceName: 'Lee’s team' })).data.ok, true);
    assert.equal((await lee.get('/api/app/me')).data.canInvite, true);
    const { link } = (await lee.get('/api/app/invite')).data;
    let v = await seen(lee);
    assert.deepEqual(v.step, ['Anyone who has the link can join', 'Copy link']);
    assert.equal(
      v.says,
      `Add people to Lee’s team Send them this link. Anyone who has the link can join. ${link} Copy link ${NAMES} Hide names New link Done`,
    );
    await v.d.at('copy').onclick();
    assert.equal(copied, `Join Lee’s team on ClaudeQL: ${link}`, 'no address to sign in with: any will do');

    // The link says whose it is before anybody signs in, and brings in somebody with any address, once they say so.
    const code = link.split('/join/')[1];
    assert.equal((await client(s.origin).get(`/api/auth/invite/${code}`)).data.workspace, 'Lee’s team');
    const omar = client(s.origin);
    assert.equal((await at(omar, 'Omar', 'omar@other.test', { inviteCode: code })).data.ok, true);
    assert.equal((await omar.get('/api/app/me')).data.workspace.name, 'Lee’s team');
    v = await seen(lee);
    assert.ok(v.says.endsWith(`Copy link Omar joined just now ${NAMES} Hide names New link Done`), v.says);
    v = await seen(omar);
    // A member can pass the link on, and can neither end it nor hide names.
    assert.ok(v.says.endsWith(`Copy link Omar joined just now ${NAMES} Done`), v.says);
    assert.equal((await omar.post('/api/app/invite/reset')).status, 403);

    // A new link ends the one before. So does taking somebody out: they still have the old one.
    const next = (await lee.post('/api/app/invite/reset')).data.link;
    assert.notEqual(next, link);
    assert.equal((await client(s.origin).get(`/api/auth/invite/${code}`)).status, 404);
    assert.notEqual((await at(client(s.origin), 'Mia', 'x@gmail.com', { inviteCode: code })).data.ok, true);
    const him = (await lee.get('/api/app/people')).data.people.find((p) => p.name === 'Omar').id;
    assert.equal((await lee.post(`/api/app/people/${him}/remove`)).status, 200);
    assert.notEqual(
      (await at(client(s.origin), 'Omar', 'omar@other.test', { inviteCode: next.split('/join/')[1] })).data.ok,
      true,
      'he cannot walk in again',
    );
  } finally {
    await s.close();
  }
});

test('a company’s workspace: its people sign in with their address, and no link lets anybody else in', async () => {
  const s = await startServer({ openSignup: true, invites: false, origin: 'https://app.claudeql.test' });
  try {
    const sara = client(s.origin);
    assert.equal((await at(sara, 'Sara', 'sara@acme.test', { workspaceName: 'Acme' })).data.ok, true);
    let v = await seen(sara);
    assert.deepEqual(v.step, ['Anyone with an <b>@acme.test</b> email can join', 'Copy link']);
    assert.equal(
      v.says,
      `Add people to Acme Send them this link. Anyone with an @acme.test email can join. https://app.claudeql.test/ Copy link ${NAMES} Hide names Done`,
    );
    await v.d.at('copy').onclick();
    assert.equal(copied, 'Join Acme on ClaudeQL: https://app.claudeql.test/ (sign in with your @acme.test email)');
    assert.equal((await sara.get('/api/app/invite')).data.link, null);
    // Whoever is removed has that address too: the dialog that asks first says that they can come back, and where that ends.
    const back = async () => backIn((await sara.get('/api/app/me')).data.workspace.domains).replace(/<[^>]+>/g, '');
    assert.equal(await back(), ' With an @acme.test email they can join again: Settings turns that off.');

    // Turned off, nobody can join: the dialog says so and offers what turns it on again. The link does not take its place.
    await sara.post('/api/app/invite/domain', { domain: 'acme.test', on: false });
    v = await seen(sara);
    assert.deepEqual(v.step, [], 'the setup opens the dialog');
    assert.equal(
      v.says,
      `Add people to Acme Nobody can join at the moment. Let anyone with an @acme.test email join Turn on ${NAMES} Hide names Done`,
    );
    assert.equal((await sara.get('/api/app/invite')).data.link, null);
    assert.equal(await back(), '');
  } finally {
    await s.close();
  }
});

/** The owner of a server without Clerk, signed in with the link of its log. */
async function owner(s) {
  const adam = client(s.origin);
  const code = startLink(s.app.db, s.origin).link.split('/join/')[1];
  assert.equal(
    (await adam.post('/api/auth/link', { code, accept: true, workspaceName: 'Acme', name: 'Adam' })).status,
    200,
  );
  return adam;
}

test('a server without Clerk: the same button asks for a name, and makes a link for that person alone', async () => {
  const s = await startServer({ clerk: null, signIn: 'link', origin: 'https://claudeql.acme.test' });
  try {
    const adam = await owner(s);
    const v = await seen(adam);
    assert.deepEqual(v.step, ['Each gets a link of their own'], 'the setup opens the dialog');
    assert.equal(
      v.says,
      `Add people to Acme Write a name: you get a link for that person. ${NAMES} Hide names Cancel Make a link`,
    );
    await adam.post('/api/app/names', { hidden: true });
    const hidden = 'Names are hidden: nobody sees what one person did.';
    assert.equal(
      (await seen(adam)).says,
      `Add people to Acme Write a name: you get a link for that person. ${hidden} Cancel Make a link`,
    );
    await adam.post('/api/app/names', { hidden: false });
    v.d.parts.input.value = 'Ben';
    await v.d.parts.form.onsubmit({ preventDefault() {} });
    assert.match(
      v.d.words,
      /^A link for Ben Send it to Ben only: whoever opens it is signed in as Ben\. It works once, for 7 days\. https:\/\/claudeql\.acme\.test\/#\/join\/[0-9a-f]{32} Copy link Add another Done$/,
    );
    // From the note of a team it puts them in it at once.
    const { id: design } = (await adam.post('/api/app/teams', { name: 'Design' })).data;
    await invitePeople(undefined, { id: design, name: 'Design' });
    assert.match(last.words, /^Add people to Design /);
    last.parts.input.value = 'Lina';
    await last.parts.form.onsubmit({ preventDefault() {} });
    assert.deepEqual(
      (await adam.get(`/api/app/teams/${design}`)).data.members.map((m) => m.name),
      ['Lina'],
    );

    await v.d.at('copy').onclick();
    assert.match(copied, /^https:\/\/claudeql\.acme\.test\/#\/join\/[0-9a-f]{32}$/);

    // Ben comes in with it. He can let nobody in, so nothing offers it to him.
    const ben = client(s.origin);
    assert.equal((await ben.post('/api/auth/link', { code: copied.split('/join/')[1], accept: true })).status, 200);
    const me = (await ben.get('/api/app/me')).data;
    assert.deepEqual([me.user.name, me.canInvite], ['Ben', false]);
    who = ben;
    setME(me);
    assert.equal(await inviteStep(), null);
    assert.deepEqual([noInvite(), closed()], [true, ['#/team?invite=1']]);
    assert.equal(
      (await ben.get('/api/app/invite')).data.link,
      null,
      'and there is no link that lets in whoever has it',
    );
  } finally {
    await s.close();
  }
});

for (const [how, opts, signIn, name] of [
  ['with sign-in links', { signIn: 'link' }, owner, 'Acme'],
  [
    'with the quick button of npm run dev',
    { invites: false, devLogin: true },
    async (s) => {
      const c = client(s.origin);
      await c.post('/api/auth/dev-login');
      return c;
    },
    'Dev workspace',
  ],
]) {
  test(`a server that is only this computer, ${how}: the owner reads what colleagues need, with no link to copy`, async () => {
    const s = await startServer({ clerk: null, ...opts });
    try {
      const v = await seen(await signIn(s));
      assert.deepEqual(v.step, [
        'Needs a server they can reach',
        'How',
        'https://github.com/razi2001/claudeql/blob/main/docs/run-it-yourself.md',
      ]);
      assert.equal(
        v.says,
        `Add people to ${name} Your colleagues need an address they can open. This server answers this computer only. Done How`,
      );
      assert.equal(v.d.at('copy'), null);
      assert.equal(s.app.db.get('SELECT COUNT(*) AS n FROM users').n, 1);
    } finally {
      await s.close();
    }
  });
}
