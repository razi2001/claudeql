// Signing up and in with Clerk: an address, one code, in. The page is the real one (web/signin.mjs) and it asks a real server; Clerk is a
// stand-in that keeps to what clerk-js 6 says and does: its statuses, its fields, its errors, and a password that every account must have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, clerkToken, enter } from './helpers.mjs';

const put = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });

// ---------- a page: the app's element, and a part of it for each name in its HTML ----------
const part = (value = '') => ({ value, textContent: '', disabled: false, dataset: {}, focus() {}, select() {} });
class El {
  constructor() {
    this.innerHTML = '';
  }
  set innerHTML(html) {
    this.html = html;
    this.parts = {};
  }
  get innerHTML() {
    return this.html;
  }
  byId(id) {
    if (!this.html.includes(`id="${id}"`)) return null;
    return (this.parts[id] ??= Object.assign(part(), {
      email: part(/name="email"[^>]*value="([^"]*)"/.exec(this.html)?.[1]),
      code: part(),
      ws: part(),
      querySelector: (s) => (this.parts[`${id} ${s}`] ??= part()),
      querySelectorAll: () => [],
      addEventListener() {},
    }));
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  get title() {
    return /<h1 class="auth-h">([^<]*)/.exec(this.html)?.[1];
  }
}
const app = new El();
const storage = () => {
  const kept = new Map();
  return {
    kept,
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, String(v)),
    removeItem: (k) => kept.delete(k),
  };
};
const session = storage();
const local = storage();
for (const [k, v] of Object.entries({
  window: globalThis,
  localStorage: local,
  sessionStorage: session,
  HTMLDialogElement: El,
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  location: { hash: '#/', origin: 'https://app.claudeql.test', pathname: '/', search: '' },
  history: { state: null, replaceState() {} },
  navigator: { userAgent: 'node', onLine: true },
  FormData: class {
    constructor(f) {
      this.get = (k) => f[k].value;
    }
  },
  document: {
    addEventListener() {},
    querySelector: () => null,
    getElementById: (id) => (id === 'app' ? app : app.byId(id)),
    documentElement: { dataset: {} },
    head: { append: (el) => el.onload() },
    body: { append() {}, classList: { add() {}, remove() {}, toggle() {} } },
    createElement: () =>
      Object.assign(part(), { classList: { add() {} }, setAttribute() {}, append() {}, remove() {} }),
  },
}))
  put(k, v);

// ---------- Clerk ----------
const no = (code, longMessage = code) => Object.assign(new Error(code), { errors: [{ code, longMessage }] });
/** What Clerk knows, and each thing the page asked of it. */
let K;
const fresh = (o = {}) =>
  (K = {
    accounts: new Map(), // email: password
    needs: ['password'], // what an account needs besides the address
    trust: null, // a status Clerk gives after the first code, for a second one
    mails: [], // the codes sent, one after the other
    calls: [],
    hosted: [],
    lost: {}, // name of a call: 'before' or 'after' it did its work, once; 'offline': the browser knows, and nothing is thrown
    ...o,
  });
/** One call to Clerk: noted, and lost on its way there or back when the test says so. Offline it gives `same` back, unchanged. */
async function call(name, same, work) {
  K.calls.push(name);
  await new Promise((r) => setTimeout(r, 2));
  const lost = K.lost[name];
  delete K.lost[name];
  if (lost === 'before') throw new Error('network');
  if (lost === 'offline') navigator.onLine = false;
  if (!navigator.onLine) return same;
  const r = work();
  if (lost === 'after') throw new Error('network');
  // Once one is complete, Clerk's server has none in progress: the page finds a new, empty one.
  if (r?.status === 'complete') Clerk.client[r instanceof SignUp ? 'signUp' : 'signIn'] = new r.constructor();
  return r;
}
const mail = () => {
  K.mails.push(String(100000 + K.mails.length));
  K.old = false;
};
const right = (code) => {
  if (K.old) throw no('verification_expired');
  if (code !== K.mails.at(-1)) throw no('form_code_incorrect', 'Incorrect code');
};
class SignUp {
  status = null;
  emailAddress = null;
  missingFields = [];
  unverifiedFields = [];
  verifications = { emailAddress: { status: null } };
  createdSessionId = null;
  /** What the server has. The object of the page learns of it with an answer. */
  #kept = {};
  #answer() {
    Object.assign(this, structuredClone(this.#kept));
    return this;
  }
  #close() {
    const s = this.#kept;
    if (s.unverifiedFields.length || s.missingFields.length) return;
    s.status = 'complete';
    s.createdSessionId = `sess_${s.emailAddress}`;
    K.accounts.set(s.emailAddress, s.password);
  }
  create = ({ emailAddress }) =>
    call('up.create', this, () => {
      if (K.accounts.has(emailAddress)) throw no('form_identifier_exists');
      this.#kept = {
        status: 'missing_requirements',
        emailAddress,
        missingFields: [...K.needs],
        unverifiedFields: ['email_address'],
        verifications: { emailAddress: { status: 'unverified' } },
        createdSessionId: null,
      };
      return this.#answer();
    });
  prepareEmailAddressVerification = () =>
    call('up.prepare', this, () => {
      if (this.#kept.verifications.emailAddress.status === 'verified') throw no('verification_already_verified');
      mail();
      return this.#answer();
    });
  attemptEmailAddressVerification = ({ code }) =>
    call('up.attempt', this, () => {
      if (this.#kept.verifications.emailAddress.status === 'verified') throw no('verification_already_verified');
      right(code);
      this.#kept.verifications.emailAddress.status = 'verified';
      this.#kept.unverifiedFields = [];
      this.#close();
      return this.#answer();
    });
  update = ({ password }) =>
    call('up.update', this, () => {
      if (this.#kept.status === 'complete') throw no('resource_not_found');
      if (K.refuses) throw no(K.refuses);
      if (password.length < 15 || password.length > 72) throw no('form_password_length_too_short');
      this.#kept.password = password;
      this.#kept.missingFields = this.#kept.missingFields.filter((f) => f !== 'password');
      this.#close();
      return this.#answer();
    }).finally(() => delete this.password);
  reload = () => call('up.reload', this, () => this.#answer());
}
class SignIn {
  status = null;
  supportedFirstFactors = [];
  supportedSecondFactors = [];
  createdSessionId = null;
  create = (body) =>
    call('in.create', this, () => {
      assert.deepEqual(Object.keys(body), ['identifier'], 'never a password');
      if (!K.accounts.has(body.identifier)) throw no('form_identifier_not_found');
      this.email = body.identifier;
      this.status = 'needs_first_factor';
      // As the live settings have it: a code by email, and no way in with the password.
      this.supportedFirstFactors = [{ strategy: 'email_code', emailAddressId: 'idn_1' }];
      return this;
    });
  prepareFirstFactor = ({ emailAddressId }) =>
    call('in.prepare', this, () => {
      assert.equal(emailAddressId, 'idn_1');
      mail();
      return this;
    });
  attemptFirstFactor = ({ code }) =>
    call('in.attempt', this, () => {
      right(code);
      if (!K.trust) return this.#done();
      this.status = K.trust;
      this.supportedSecondFactors = [{ strategy: K.by ?? 'email_code', emailAddressId: 'idn_1' }];
      return this;
    });
  prepareSecondFactor = ({ emailAddressId }) =>
    call('in.prepare2', this, () => {
      assert.equal(emailAddressId, 'idn_1');
      mail();
      return this;
    });
  attemptSecondFactor = ({ code }) =>
    call('in.attempt2', this, () => {
      right(code);
      return this.#done();
    });
  #done() {
    this.status = 'complete';
    this.createdSessionId = `sess_${this.email}`;
    return this;
  }
}
const newClient = () => ({ signUp: new SignUp(), signIn: new SignIn() });
const Clerk = {
  load: async () => {},
  user: null,
  client: newClient(),
  setActive: ({ session: id }) =>
    call('setActive', undefined, () => {
      const email = /^sess_(.+)$/.exec(id)[1];
      Clerk.user = { firstName: '', fullName: '', primaryEmailAddress: { emailAddress: email } };
      Clerk.session = { getToken: async () => clerkToken(`user_${email}`, { email, email_verified: true }) };
    }),
  redirectToSignIn: async () => void K.hosted.push('in'),
  redirectToSignUp: async () => void K.hosted.push('up'),
};
put('Clerk', Clerk);

const { render } = await import('../web/pages.mjs');
let who = null;
let sent = []; // what the page sent to ClaudeQL
const real = globalThis.fetch;
put('fetch', async (route, init = {}) => {
  if (!String(route).startsWith('/')) return real(route, init);
  if (init.body) sent.push([route, init.body]);
  const r = init.method === 'POST' ? await who.post(route, JSON.parse(init.body), init.headers) : await who.get(route);
  return { ok: r.status < 400, status: r.status, json: async () => r.data };
});

// ---------- a person ----------
const until = async (yes, what) => {
  for (let i = 0; i < 400; i++) {
    if (yes()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`never came: ${what}. The page: ${app.title ?? app.html.slice(0, 300)}`);
};
const quiet = () => new Promise((r) => setTimeout(r, 60));
const submit = (id) => app.byId(id).onsubmit({ preventDefault() {} });
const typeMail = async (email) => {
  app.byId('email-form').email.value = email;
  await submit('email-form');
};
const typeCode = (code) => {
  const f = app.byId('code-form');
  f.code.value = code;
  f.code.oninput();
};
const last = () => K.mails.at(-1);
const said = () => app.byId('code-form').querySelector('.err').textContent;
const button = () => app.byId('code-form').querySelector('.btn.primary');
const count = (name) => K.calls.filter((x) => x === name).length;
/** In: Clerk's sign-in was traded for one here, and the next step is to name the workspace. */
const isIn = () => until(() => app.byId('create'), 'the first step after signing in');

/** Runs one case on a page of its own. */
const visit = (name, o, run) =>
  test(name, async () => {
    const s = await startServer({ openSignup: true });
    try {
      fresh(o);
      who = client(s.origin);
      sent = [];
      session.kept.clear();
      local.kept.clear();
      Clerk.user = null;
      Clerk.client = newClient();
      navigator.onLine = true;
      location.hash = '#/';
      await render();
      await run(s);
    } finally {
      await s.close();
    }
  });

visit('a new person: an address, one code, in; and no password is asked, shown, kept or sent on', {}, async () => {
  await typeMail('sara@acme.test');
  assert.equal(app.title, 'Check your email');
  typeCode(last());
  await isIn();
  assert.equal(K.mails.length, 1, 'one code');
  assert.deepEqual(K.hosted, []);
  assert.deepEqual(K.calls, ['in.create', 'up.create', 'up.prepare', 'up.attempt', 'up.update', 'setActive']);
  const password = K.accounts.get('sara@acme.test');
  assert.match(password, /^[a-zA-Z0-9]{43,72}$/, 'as strong as 32 random bytes, and no longer than Clerk takes');
  for (const [where, text] of [
    ['the page', app.html],
    ['this browser', JSON.stringify([...session.kept, ...local.kept])],
    ['ClaudeQL', JSON.stringify(sent)],
  ])
    assert.ok(!text.includes(password), where);
  assert.equal(session.kept.has('claudeql-code'), false);
});

visit('two people get two passwords, and the first comes back with one code', {}, async () => {
  const away = async () => {
    Clerk.user = null;
    Clerk.client = newClient();
    await render();
  };
  for (const email of ['sara@acme.test', 'omar@other.test', 'sara@acme.test']) {
    await typeMail(email);
    typeCode(last());
    await isIn();
    await away();
  }
  assert.equal(new Set(K.accounts.values()).size, 2);
  assert.equal(count('up.create'), 2);
  assert.equal(K.mails.length, 3, 'one code each time');
});

visit('one code to come back', { accounts: new Map([['sara@acme.test', 'x']]) }, async () => {
  await typeMail('sara@acme.test');
  typeCode(last());
  await isIn();
  assert.deepEqual(K.calls, ['in.create', 'in.prepare', 'in.attempt', 'setActive']);
  assert.equal(K.mails.length, 1);
});

visit('an invite: one code, in the workspace, on to connect this computer, with no second sign-in', {}, async (s) => {
  const lee = client(s.origin);
  await enter(lee, 'lee', { name: 'Lee', workspaceName: 'Blue' }, { email: 'someone@gmail.com', email_verified: true });
  const { link } = (await lee.get('/api/app/invite')).data;
  location.hash = new URL(link).hash || `#/join/${link.split('/join/')[1]}`;
  await render();
  assert.equal(app.title, 'Join Blue');
  await typeMail('omar@other.test');
  typeCode(last());
  await until(() => location.hash === '#/welcome', 'the page that connects a computer');
  assert.equal((await who.get('/api/app/me')).data.workspace.name, 'Blue');
  assert.equal((await who.post('/api/app/connect')).status, 200, 'connecting asks for nothing more');
  assert.equal(K.mails.length, 1);
  assert.deepEqual(K.hosted, []);
});

visit('the button pressed twice, and a code that sends itself and then the button: once each', {}, async () => {
  app.byId('email-form').email.value = 'sara@acme.test';
  await Promise.all([submit('email-form'), submit('email-form')]);
  assert.equal(K.mails.length, 1);
  typeCode('999999');
  submit('code-form');
  await until(said, 'why not');
  assert.equal(said(), 'Incorrect code');
  submit('code-form'); // the same code, once more
  await quiet();
  assert.equal(count('up.attempt'), 1);
  typeCode(last());
  submit('code-form');
  submit('code-form');
  await isIn();
  assert.equal(count('up.attempt'), 2);
  assert.equal(count('up.update'), 1);
  assert.equal(count('setActive'), 1);
});

visit('an old code says so; a new one is sent once, and works', {}, async () => {
  await typeMail('sara@acme.test');
  K.old = true;
  typeCode(last());
  await until(said, 'why not');
  assert.equal(said(), 'This code is too old. Send a new one.');
  const again = app.byId('again');
  await Promise.all([again.onclick(), again.onclick()]);
  assert.equal(K.mails.length, 2);
  assert.equal(said(), '');
  typeCode(last());
  await isIn();
  assert.deepEqual(K.hosted, []);
});

visit('the page loaded again while a code is on its way: the same step, and no other code', {}, async () => {
  await typeMail('sara@acme.test');
  await render();
  assert.equal(app.title, 'Check your email');
  typeCode(last());
  await isIn();
  assert.equal(K.mails.length, 1);
});

for (const lost of ['up.attempt', 'up.update', 'setActive'])
  for (const when of ['before', 'after'])
    visit(`the line breaks ${when} ${lost}: the button goes on, with the same code`, {}, async () => {
      await typeMail('sara@acme.test');
      K.lost[lost] = when;
      typeCode(last());
      await until(() => said() && !button().disabled, 'the lost connection');
      assert.equal(said(), 'Check your connection.');
      submit('code-form');
      await isIn();
      assert.equal(K.mails.length, 1);
      assert.deepEqual(K.hosted, []);
    });

for (const lost of ['up.attempt', 'up.update', 'setActive'])
  visit(`offline at ${lost}: the page stays and says so, and the button goes on`, {}, async () => {
    await typeMail('sara@acme.test');
    K.lost[lost] = 'offline';
    typeCode(last());
    await until(() => said() && !button().disabled, 'the lost connection');
    assert.equal(said(), 'Check your connection.');
    assert.ok(session.kept.has('claudeql-code'), 'the step is kept');
    navigator.onLine = true;
    submit('code-form');
    await isIn();
    assert.equal(K.mails.length, 1);
    assert.deepEqual(K.hosted, []);
  });

for (const lost of ['in.attempt', 'setActive'])
  visit(`coming back, offline at ${lost}: the same`, { accounts: new Map([['sara@acme.test', 'x']]) }, async () => {
    await typeMail('sara@acme.test');
    K.lost[lost] = 'offline';
    typeCode(last());
    await until(() => said() && !button().disabled, 'the lost connection');
    navigator.onLine = true;
    submit('code-form');
    await isIn();
    assert.equal(K.mails.length, 1);
    assert.deepEqual(K.hosted, []);
  });

visit('offline at the address: said there, and nothing is sent', {}, async () => {
  navigator.onLine = false;
  await typeMail('sara@acme.test');
  assert.equal(app.byId('ask-err').textContent, 'Check your connection.');
  assert.deepEqual(K.hosted, []);
  navigator.onLine = true;
  await typeMail('sara@acme.test');
  assert.equal(app.title, 'Check your email');
});

visit('offline, a new code is not said to be sent', {}, async () => {
  await typeMail('sara@acme.test');
  K.lost['up.prepare'] = 'offline';
  await app.byId('again').onclick();
  assert.equal(said(), 'Check your connection.');
  assert.equal(K.mails.length, 1);
});

visit('the account is made and not opened yet: only its own address opens it', {}, async () => {
  await typeMail('sara@acme.test');
  K.lost.setActive = 'before';
  typeCode(last());
  await until(said, 'the lost connection');
  app.byId('back').onclick();
  await typeMail('omar@other.test');
  assert.equal(K.mails.length, 2);
  typeCode('999999');
  await until(said, 'why not');
  assert.equal(said(), 'Incorrect code');
  typeCode(last());
  await isIn();
  assert.equal(Clerk.user.primaryEmailAddress.emailAddress, 'omar@other.test');
});

visit('the account is made and not opened yet: its address again is enough', {}, async () => {
  await typeMail('sara@acme.test');
  K.lost.setActive = 'before';
  typeCode(last());
  await until(said, 'the lost connection');
  app.byId('back').onclick();
  await typeMail('sara@acme.test');
  await isIn();
  assert.equal(K.mails.length, 1);
});

visit('the code was right and the page went away: loaded again it goes on by itself', {}, async () => {
  await typeMail('sara@acme.test');
  K.lost['up.update'] = 'before';
  typeCode(last());
  await until(said, 'the lost connection');
  render();
  await isIn();
  assert.equal(K.mails.length, 1);
});

visit('who stopped half way, on the page that wanted a password: the address is enough', {}, async () => {
  const up = Clerk.client.signUp;
  await up.create({ emailAddress: 'sara@acme.test' });
  await up.prepareEmailAddressVerification();
  await up.attemptEmailAddressVerification({ code: last() });
  await typeMail('sara@acme.test');
  await isIn();
  assert.equal(K.mails.length, 1);
});

visit('half way with one address is no way in with another', {}, async () => {
  const up = Clerk.client.signUp;
  await up.create({ emailAddress: 'sara@acme.test' });
  await up.prepareEmailAddressVerification();
  await up.attemptEmailAddressVerification({ code: last() });
  await typeMail('omar@other.test');
  assert.equal(app.title, 'Check your email');
  assert.equal(K.mails.length, 2);
});

for (const [name, o] of [
  ['a field this page does not know', { needs: ['password', 'phone_number'] }],
  ['only a field this page does not know', { needs: ['legal_accepted'] }],
  ['a password that Clerk refuses', { refuses: 'form_password_validation_failed' }],
])
  visit(`${name}: on to Clerk's own page`, o, async () => {
    await typeMail('sara@acme.test');
    typeCode(last());
    await until(() => K.hosted.length, 'Clerk’s own page');
    assert.deepEqual(K.hosted, ['up']);
    assert.equal(count('up.update'), o.refuses ? 1 : 0);
  });

for (const trust of ['needs_client_trust', 'needs_second_factor'])
  visit(
    `${trust}: the second code is asked here, and only after the first`,
    { trust, accounts: new Map([['sara@acme.test', 'x']]) },
    async () => {
      await typeMail('sara@acme.test');
      assert.equal(K.mails.length, 1);
      typeCode(last());
      await until(() => app.title === 'One more code', 'the second step');
      assert.equal(K.mails.length, 2);
      await render(); // loaded again: the same step, and nothing is sent
      assert.equal(app.title, 'One more code');
      assert.equal(K.mails.length, 2);
      await app.byId('again').onclick();
      assert.equal(count('in.prepare2'), 2);
      typeCode(last());
      await isIn();
      assert.deepEqual(K.hosted, []);
    },
  );

visit(
  'the second code could not be sent: the button sends it, and does not try the first again',
  { trust: 'needs_client_trust', accounts: new Map([['sara@acme.test', 'x']]), lost: { 'in.prepare2': 'before' } },
  async () => {
    await typeMail('sara@acme.test');
    typeCode(last());
    await until(said, 'the lost connection');
    submit('code-form');
    await until(() => app.title === 'One more code', 'the second step');
    assert.equal(count('in.attempt'), 1);
    assert.equal(K.mails.length, 2);
  },
);

visit(
  'a second step without a code by email: Clerk’s own page',
  { trust: 'needs_second_factor', by: 'totp', accounts: new Map([['sara@acme.test', 'x']]) },
  async () => {
    await typeMail('sara@acme.test');
    typeCode(last());
    await until(() => K.hosted.length, 'Clerk’s own page');
    assert.deepEqual(K.hosted, ['in']);
    assert.equal(K.mails.length, 1);
  },
);
