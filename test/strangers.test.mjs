// Whose data one can open: every address the server has, asked by those it is not for. The list of addresses is read from the code, so a new one is asked too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, tempDir, ROOT } from './helpers.mjs';

const sources = [
  path.join(ROOT, 'server/app.mjs'),
  ...fs.readdirSync(path.join(ROOT, 'server/routes')).map((f) => path.join(ROOT, 'server/routes', f)),
];
const ADDRESSES = sources.flatMap((f) =>
  [...fs.readFileSync(f, 'utf8').matchAll(/\bon\(\s*'([A-Z]+)', '([^']+)'/g)].map(([, method, at]) => ({ method, at })),
);
/** What everybody may ask who has no session: how one signs in, and to end a session. */
const FOR_ALL = ['GET /api/auth/state', 'POST /api/auth/logout'];
const tablesOf = (db) =>
  db
    .all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .map(({ name }) => ({ name, cols: db.all(`PRAGMA table_info(${name})`).map((c) => c.name) }));

let made; // the made-up company, written once
/** Acme, a month of a made-up company, and Other, which holds nothing. signIn: 'link', or with Clerk. */
async function two(signIn) {
  if (!made)
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'scripts/demo-data.mjs'), '--db', (made = path.join(tempDir(), 'made.db'))],
      { stdio: 'ignore' },
    );
  const file = path.join(tempDir(), 'two.db');
  fs.copyFileSync(made, file);
  const s = await startServer({ dbFile: file, ...(signIn === 'link' ? { clerk: null, signIn } : {}) });
  const { db } = s.app;
  const ask = async (method, url, body, headers = {}) => {
    const r = await fetch(s.origin + url, {
      method,
      headers: { 'content-type': 'application/json', 'x-claudeql': '1', ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    return { status: r.status, text: await r.text() };
  };
  const session = (id) => {
    let cookie;
    s.app.startSession(
      {
        setHeader: (_, v) => {
          cookie = v.split(';')[0];
        },
      },
      id,
    );
    return { cookie };
  };
  /** A machine that may read and write, as Agent access has it. */
  const machine = async (who) => {
    const m = JSON.parse((await ask('POST', '/api/app/connections', { label: 'Laptop' }, who)).text);
    assert.equal((await ask('POST', `/api/app/connections/${m.id}/agent`, { on: true }, who)).status, 200);
    return { id: m.id, authorization: { authorization: `Bearer ${m.token}` } };
  };
  const [owner, member] = ['owner', 'member'].map((role) =>
    db.get('SELECT id, workspace_id AS ws FROM users WHERE role = ? ORDER BY name', role),
  );
  const other = s.app.createWorkspace('Other', 'Zoe');
  const [adam, ben, zoe] = [owner.id, member.id, other].map(session);
  const [adams, zoes] = [await machine(adam), await machine(zoe)];
  const one = (table) => db.get(`SELECT id FROM ${table} WHERE workspace_id = ? LIMIT 1`, owner.ws).id;
  await ask('POST', '/api/app/changes', { label: 'A new model', at: new Date().toISOString() }, adam);
  assert.equal(
    (
      await ask(
        'POST',
        `/api/v1/boards/${one('boards')}`,
        { followups: [{ title: 'Split the job', prompt: 'Split it', ql: 'SHOW cost' }] },
        adams.authorization,
      )
    ).status,
    200,
  );
  const ids = {
    people: owner.id,
    teams: one('teams'),
    campaigns: one('campaigns'),
    questions: one('questions'),
    measures: one('measures'),
    boards: one('boards'),
    followups: one('followups'),
    changes: one('changes'),
    runs: one('runs'),
    connections: adams.id,
    items: one('questions'),
    themes: db.get('SELECT theme FROM answers WHERE workspace_id = ? AND theme IS NOT NULL', owner.ws).theme,
  };
  return { ...s, db, ask, owner, member, adam, ben, zoe, adams, zoes, ids };
}
/** The addresses with the ids of Acme in them. */
const filled = (ids) =>
  ADDRESSES.flatMap(({ method, at }) => {
    const kind = /\/(\w+)\/\(\[\^\/\]\+\)/.exec(at)?.[1];
    const of = kind
      ? [kind === 'invite' ? 'a'.repeat(32) : (ids[kind] ?? assert.fail(`${at}: which id?`))]
      : (/\((\w+(?:\|\w+)+)\)/.exec(at)?.[1].split('|') ?? ['']);
    return of.map((v) => ({ method, at, url: at.replace(/\([^)]*\)/, encodeURIComponent(v)) }));
  });
/** Bodies that name what is Acme's wherever a body can name something. */
const bodies = (ids) => [
  {
    name: 'Mine',
    label: 'Mine',
    text: 'Is it mine?',
    userId: ids.people,
    teams: [ids.teams],
    campaignId: ids.campaigns,
    targets: { everyone: false, teams: [ids.teams], people: [ids.people] },
    items: [
      { type: 'question', id: ids.questions, text: 'Is it mine?' },
      { type: 'measure', id: ids.measures, metric: 'tokens' },
    ],
    known: [ids.questions, ids.measures],
    drop: true,
    ql: `SHOW cost BY person`,
    days: 30,
    on: true,
    add: false,
    state: 'done',
    at: new Date().toISOString(),
    role: 'owner',
    active: true,
    task_id: 't:1',
    question_id: ids.questions,
    answers: [{ question_id: ids.questions, answer: 'yes' }],
    machine: 'm',
    from: '2026-01-01',
    rows: [],
    runs: [
      { id: ids.runs, session: 's', start: new Date(Date.now() - 6e4).toISOString(), end: new Date().toISOString() },
    ],
    routines: [],
  },
  {
    name: 'Mine too',
    blocks: [{ type: 'answers', campaign: ids.campaigns }],
    brief: [{ text: 'Mine', campaign: ids.campaigns }],
    analysis: [{ text: 'Mine', campaign: ids.campaigns }],
    add: true,
    userId: ids.people,
  },
];
const query = (ids) =>
  `?${new URLSearchParams({ team: ids.teams, person: ids.people, campaign: ids.campaigns, source: 'view', source_id: ids.boards, kind: 'skill', name: 'code-review', project: 'checkout', days: '30', q: 'e' })}`;
/** Everything of one workspace, and who of it may come in. */
const rows = (db, ws) =>
  Object.fromEntries(
    tablesOf(db).map(({ name, cols }) => [
      name,
      JSON.stringify(
        db.all(
          `SELECT * FROM ${name} WHERE ${cols.includes('workspace_id') ? 'workspace_id = ?' : cols.includes('user_id') ? 'user_id IN (SELECT id FROM users WHERE workspace_id = ?)' : name === 'workspaces' ? 'id = ?' : '? IS NULL'}`,
          ws,
        ),
      ),
    ]),
  );
/** Ids and names that only Acme has, some of every kind: people, campaigns, questions, projects, skills… */
function wordsOf(db, ws) {
  const texts = /^(id|name|text|label|title|answer|project|skill|routine|session|why|task_id|user_id|workspace_id)$/;
  const all = (which) =>
    tablesOf(db)
      .filter((t) => t.cols.includes('workspace_id'))
      .flatMap(({ name, cols }) =>
        cols
          .filter((c) => texts.test(c))
          .flatMap((c) =>
            db
              .all(
                `SELECT DISTINCT ${c} AS v FROM ${name} WHERE workspace_id ${which} ? AND ${c} GLOB '*[-_ ]*' ORDER BY 1 LIMIT 60`,
                ws,
              )
              .map((r) => r.v),
          ),
      );
  const theirs = new Set(all('<>'));
  return [...new Set(all('='))].filter((w) => !theirs.has(w));
}

for (const signIn of ['link', 'clerk']) {
  test(`${signIn}: signed out, after the end of a session and from another workspace no address opens what is Acme's`, async () => {
    const { app, db, ask, owner, zoe, adam, adams, zoes, ids, close } = await two(signIn);
    try {
      const list = filled(ids);
      assert.ok(ADDRESSES.length > 90, `${ADDRESSES.length} addresses`);
      const words = wordsOf(db, owner.ws);
      assert.ok(
        words.length > 60 && words.includes(ids.people) && words.includes('docs-site'),
        `${words.length} words`,
      );
      // Not what the asker sent; a theme nobody has is called by its address.
      const tells = (r, sent) =>
        words
          .filter(
            (w) => r.text.includes(w) && !sent.includes(w) && !sent.includes(w.toLowerCase().replaceAll(' ', '-')),
          )
          .slice(0, 5);
      // The words are what an answer shows: whoever may read them gets them.
      for (const [who, url] of [
        [adam, '/api/app/usage'],
        [adam, '/api/app/people'],
        [adam, '/api/app/campaigns'],
        [adams.authorization, '/api/v1/runs'],
      ])
        assert.ok(tells(await ask('GET', url, null, who), '').length, url);
      const before = rows(db, owner.ws);
      const ended = { cookie: 'ai_session=ended' };
      for (const [who, headers] of [
        ['nobody', {}],
        ['an ended session', ended],
        ['a token that is none', { authorization: 'Bearer ai_none' }],
        ['Zoe', zoe],
        ['the machine of Zoe', zoes.authorization],
      ]) {
        const stranger = !who.includes('Zoe');
        for (const { method, at, url } of list) {
          if (!stranger && /auth\/logout|workspace\/delete/.test(at)) continue; // Zoe stays in for the rest
          for (const body of method === 'GET' ? [null] : bodies(ids).slice(0, stranger ? 1 : 2)) {
            const to = method === 'GET' ? url + query(ids) : url;
            const r = await ask(method, to, body, headers);
            const what = `${who}: ${method} ${to} ${r.status} ${r.text.slice(0, 200)}`;
            assert.ok(r.status < 500, what);
            if (stranger && !FOR_ALL.includes(`${method} ${at}`)) assert.ok([401, 404].includes(r.status), what);
            assert.deepEqual(tells(r, decodeURIComponent(to) + JSON.stringify(body)), [], what);
          }
        }
        const after = rows(db, owner.ws);
        for (const t of Object.keys(before)) assert.equal(after[t], before[t], `${who} changed ${t}`);
      }
      assert.equal(app.signIn, signIn);
    } finally {
      await close();
    }
  });
}

test("a member reads the workspace and changes nothing of the owner, and nobody reads what is one person's alone", async () => {
  const { db, ask, owner, member, adam, ben, adams, ids, close } = await two('link');
  try {
    db.run("UPDATE runs SET remote = 'session_01AdasOwnSession' WHERE id = ?", ids.runs);
    db.run('UPDATE runs SET user_id = ? WHERE id = ?', owner.id, ids.runs);
    assert.match(
      (await ask('GET', `/api/app/runs/${encodeURIComponent(ids.runs)}`, null, adam)).text,
      /01AdasOwnSession/,
      'Adam opens her own session on claude.ai',
    );
    const hashes = [
      ...db.all('SELECT token_hash AS h FROM connections'),
      ...db.all('SELECT token_hash AS h FROM web_sessions'),
    ].map((r) => r.h);
    assert.ok(hashes.length > 4);
    // Who the owner is, her machines and her sessions; who is here, and as what; the workspace itself.
    const hers = () =>
      JSON.stringify([
        db.all('SELECT * FROM users WHERE id = ?', owner.id),
        db.all('SELECT id, token_hash, label, agent FROM connections WHERE user_id = ?', owner.id),
        db.all('SELECT * FROM web_sessions WHERE user_id = ?', owner.id),
        db.all('SELECT * FROM one_time_codes WHERE user_id = ?', owner.id),
        db.all('SELECT id, role FROM users ORDER BY id'),
        db.all('SELECT id FROM workspaces ORDER BY id'),
      ]);
    const before = hers();
    const seen = {};
    for (const { method, at, url } of filled(ids)) {
      if (/auth\/logout/.test(at)) continue;
      for (const body of method === 'GET' ? [null] : [...bodies(ids), { name: 'Demo company', role: 'owner' }]) {
        const r = await ask(method, method === 'GET' ? url + query(ids) : url, body, ben);
        const what = `${method} ${url} ${r.status} ${r.text.slice(0, 200)}`;
        assert.ok(r.status < 500, what);
        assert.ok(!r.text.includes('01AdasOwnSession'), what);
        assert.ok(!hashes.some((h) => r.text.includes(h)), what);
        assert.equal(hers(), before, `a member changed it: ${what}`);
        (seen[r.status] ??= new Set()).add(at);
      }
    }
    // What only the owner may do.
    for (const at of [
      '/api/app/invite/link',
      '/api/app/people',
      '/api/app/people/([^/]+)/link',
      '/api/app/people/([^/]+)/remove',
      '/api/app/workspace/delete',
      '/api/app/connections/([^/]+)/revoke',
      '/api/app/connections/([^/]+)/agent',
    ])
      assert.ok(seen[403].has(at), at);
    assert.equal(db.get('SELECT role FROM users WHERE id = ?', member.id).role, 'member');
    assert.equal(
      (await ask('GET', '/api/v1/runs', null, adams.authorization)).status,
      200,
      'and her machine still gets in',
    );
  } finally {
    await close();
  }
});

test('the next person in the same browser finds nothing of the one before', async () => {
  /** A storage as a browser has it: its keys are its own properties. */
  const storage = (o) =>
    Object.defineProperties(o, {
      getItem: { value: (k) => o[k] ?? null },
      setItem: {
        value: (k, v) => {
          o[k] = String(v);
        },
      },
      removeItem: {
        value: (k) => {
          delete o[k];
        },
      },
    });
  const any = () =>
    new Proxy(() => {}, {
      get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* none() {} : any()),
      apply: any,
      construct: any,
      set: () => true,
    });
  const closing = [];
  let reloads = 0;
  Object.assign(globalThis, {
    window: globalThis,
    document: any(),
    location: {
      hash: '#/welcome',
      origin: 'http://localhost',
      reload: () => {
        reloads += 1;
      },
    },
    history: { state: null, replaceState() {} },
    matchMedia: any(),
    HTMLDialogElement: class {},
    HTMLElement: class {},
    addEventListener: (type, fn) => {
      if (type === 'pagehide') closing.push(fn);
    },
    localStorage: storage({ cq_theme: 'dark', cq_recent: '[]', 'cq_recent:usr_adam': '[]' }),
    sessionStorage: storage({
      cq_who: 'usr_adam',
      cq_new: 'her draft',
      'claudeql-edits': '[]',
      'claudeql-next': '#/c/hers',
      'cq_fresh:usr_adam': '{"token":"ai_hers"}',
    }),
  });
  addEventListener('pagehide', () => sessionStorage.setItem('cq_new', 'her draft')); // as the form of a new campaign does (web/newcampaign.mjs)
  const fetched = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () =>
      url === '/api/auth/state'
        ? { signedIn: true, signIn: 'link' }
        : { user: { id: 'usr_ben', name: 'Ben' }, workspace: { name: 'Acme' } },
  });
  try {
    const { render } = await import('../web/pages.mjs');
    await render(); // Adam was here, and Ben came with a link of his own
    for (const close of closing) close();
    assert.deepEqual([reloads, Object.keys(sessionStorage), Object.keys(localStorage)], [1, [], ['cq_theme']]);
    // What one looked for is one's own, also when the session of the other just ended.
    const { readRecent, saveRecent } = await import('../web/palette.mjs');
    saveRecent('usr_adam', { text: 'A campaign of hers', href: '#/c/hers' });
    assert.deepEqual([readRecent('usr_adam').length, readRecent('usr_ben').length], [1, 0]);
  } finally {
    globalThis.fetch = fetched;
  }
});
