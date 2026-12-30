// Names hidden (server/hidden.mjs): a company of four that hides names is asked at every address there is, as its owner, as a member and
// with the plugin's token. No answer may tell what another one did. The addresses are read from the server, so a new one is asked too.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fillDemo } from '../scripts/demo-data.mjs';
import { openDb, hashToken, newId, now } from '../server/db.mjs';
import { doesOf, HIDDEN } from '../server/hidden.mjs';
import { MEASURES, DIMENSIONS, parseShow, planShow } from '../web/show.mjs';
import { startServer, client, tempDir, awayFromMidnight } from './helpers.mjs';

const DAY = 86400000;
const ago = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const LAST = { sara: 'Okoye', adam: 'Quill', john: 'Brook', lina: 'Frost' };
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** The tables with a day of somebody in each row. */
const withDays = (db) =>
  db
    .all("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((t) => t.name)
    .filter((t) => db.all(`PRAGMA table_info(${t})`).some((c) => c.name === 'day'));

/** The made-up company with names that are nowhere else in it, an address and a computer for each, and a token for the plugin of each. */
async function company(opts = {}) {
  await awayFromMidnight();
  const file = path.join(tempDir(), 'company.db');
  await fillDemo(file);
  const s = await startServer({ dbFile: file, clerk: null, signIn: 'link', ...opts });
  const { db } = s.app;
  // One run in six, and one day in four of what is older than ten days, so that thousands of questions are answered in a few seconds.
  for (const t of ['runs', 'tasks', 'answers', 'asks', 'samples']) db.run(`DELETE FROM ${t} WHERE rowid % 6`);
  for (const t of withDays(db))
    db.run(`DELETE FROM ${t} WHERE day < ? AND CAST(strftime('%j', day) AS INTEGER) % 4`, ago(10));
  const people = {};
  for (const u of db.all('SELECT id, name FROM users')) {
    const name = `${cap(u.name)} ${LAST[u.name]}`;
    const [email, token, machine] = [`${u.name}@acme.test`, `token-${u.name}`, `${u.name}-laptop`];
    db.run('UPDATE users SET name = ?, email = ?, signed_in_at = ? WHERE id = ?', name, email, now(), u.id);
    db.run(
      'UPDATE connections SET label = ?, token_hash = ?, agent = 1 WHERE user_id = ?',
      `The laptop of ${cap(u.name)}`,
      hashToken(token),
      u.id,
    );
    let cookie;
    s.app.startSession({ setHeader: (_, v) => (cookie = v.split(';')[0]) }, u.id);
    const c = client(s.origin);
    const with_ = { cookie };
    people[u.name] = {
      ...{ id: u.id, name, email, token, machine, first: cap(u.name) },
      get: (p) => c.get(p, with_),
      post: (p, body) => c.post(p, body, with_),
      agent: {
        get: (p) => client(s.origin).get(p, { authorization: `Bearer ${token}` }),
        post: (p, body) => client(s.origin).post(p, body, { authorization: `Bearer ${token}` }),
      },
    };
  }
  return { ...s, db, file, ...people, all: Object.values(people) };
}

/** What people saved about each other while names were shown: views, slides, follow-ups, a campaign for one of them, words. */
async function talk(co) {
  const { db, adam, john } = co;
  const ok = (r) => (assert.equal(r.status, 200, r.text), r.data);
  const spends = { title: 'Adam spends most', text: 'It is Adam.', ql: `SHOW cost WHERE person = "${adam.name}"` };
  const view = ok(
    await john.agent.post('/api/v1/boards', {
      name: 'Who spends',
      blocks: [
        { type: 'bars', title: 'Cost by person', ql: 'SHOW cost BY person' },
        { type: 'number', title: 'The web team', ql: 'SHOW cost WHERE team = "Web"' },
        { type: 'text', title: 'Note', text: 'Ask Lina about the rest.' },
        { type: 'number', title: 'Cost', ql: 'SHOW cost' },
      ],
      brief: [spends, { title: 'Reviews cost most', text: 'Half of it.', ql: 'SHOW cost WHERE skill = "review-pr"' }],
      followups: [
        { title: 'Talk to him', ql: spends.ql },
        { title: 'Fewer reviews', ql: 'SHOW cost WHERE skill = "review-pr"' },
      ],
    }),
  );
  const items = [{ type: 'question', text: 'What slowed you down?', kind: 'text' }];
  const his = ok(
    await john.post('/api/app/campaigns', {
      ...{ name: 'Only one', items, active: true },
      targets: { everyone: false, teams: [], people: [adam.id] },
    }),
  );
  const q = db.get('SELECT id FROM questions WHERE campaign_id = ?', his.id);
  const task = db.get('SELECT task_id AS id, workspace_id AS ws FROM tasks WHERE user_id = ? LIMIT 1', adam.id);
  db.run(
    "INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, text, theme, at) VALUES (?, ?, ?, ?, 'checkout', 'only-he-said-this', 'only-he-said-this', ?)",
    ...[task.ws, task.id, q.id, adam.id, now()],
  );
  const asked = db.get(
    "SELECT q.id, q.campaign_id AS c FROM questions q JOIN answers a ON a.question_id = q.id WHERE q.kind = 'text' AND q.campaign_id <> ? LIMIT 1",
    his.id,
  );
  db.run("UPDATE answers SET text = 'Adam Quill told me to skip it, and John agreed.' WHERE question_id = ?", asked.id);
  ok(
    await john.agent.post(`/api/v1/campaigns/${asked.c}`, {
      analysis: [
        spends,
        { title: 'Most had nothing', text: 'Lina said so.' },
        { title: 'Nothing new', text: '26 of 30.' },
      ],
    }),
  );
  ok(await john.post('/api/app/changes', { label: 'Lina moved to Haiku', at: ago(5) }));
  return { view: view.id, his: his.id, question: q.id };
}

/** Every string that would tell of somebody else: their id, name, address or computer. */
function others(co, me) {
  if (me.others) return me.others;
  const words = co.all
    .filter((p) => p !== me)
    .flatMap((p) => [p.id, p.first, p.name.split(' ')[1], p.email, p.machine])
    .concat('only-he-said-this', 'Only one', '\\\\u0001');
  return (me.others = new RegExp(`(?<![A-Za-z0-9_])(?:${words.join('|')})(?![A-Za-z0-9])`, 'i'));
}
const PERSONAL = ['person', 'personId', 'uid', 'user_id', 'people', 'byPerson'];
const NEVER = [
  'team',
  'teams',
  'teamId',
  'team_id',
  'machine',
  'email',
  'letter',
  'initials',
  'color',
  'colour',
  'avatar',
  'created_by',
];
/** An answer about the work says nothing of the others, and has no place where it would. Of me it may say that it is mine. */
function saysNothing(co, me, r, where) {
  const told = others(co, me).exec(r.text);
  assert.ok(!told, `${where} says "${told?.[0]}": ${r.text.slice(Math.max(0, told?.index - 100), told?.index + 60)}`);
  const walk = (v, at) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, `${at}[]`));
    if (!v || typeof v !== 'object') return undefined;
    for (const [k, x] of Object.entries(v)) {
      const mine = [me.id, me.name, 'You'].includes(x) || x?.id === me.id;
      const none = (Array.isArray(x) && !x.length) || typeof x === 'boolean';
      assert.ok(!NEVER.includes(k) || none, `${where} has ${at}.${k}: ${JSON.stringify(x)}`);
      assert.ok(!PERSONAL.includes(k) || mine || none, `${where} has ${at}.${k}: ${JSON.stringify(x)}`);
      walk(x, `${at}.${k}`);
    }
    return undefined;
  };
  walk(r.data, '');
}
/** In the list of who is here, the others have a name and their rights, and no figure. */
const WHO = ['id', 'name', 'email', 'role', 'created_at', 'teams', 'joined'];
function saysWho(co, me, r, where) {
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return undefined;
    if (co.all.some((p) => p !== me && p.id === v.id))
      assert.deepEqual(
        Object.keys(v).filter((k) => !WHO.includes(k)),
        [],
        `${where} says more of ${v.name} than who they are`,
      );
    return Object.values(v).forEach(walk);
  };
  walk(r.data);
}

/** What stands for the part of an address that changes. A new address with such a part says here what to put in it. */
const parts = (co, said) => {
  const ids = (sql, ...a) => co.db.all(sql, ...a).map((r) => encodeURIComponent(r.id));
  const some = ids("SELECT id FROM campaigns WHERE targets LIKE '%true%' LIMIT 2");
  const questions = [...ids("SELECT id FROM questions WHERE kind = 'text' LIMIT 2"), said.question];
  const measures = ids('SELECT id FROM measures LIMIT 1');
  const boards = [...ids('SELECT id FROM boards LIMIT 1'), said.view];
  const runs = co.all.flatMap((p) => ids('SELECT id FROM runs WHERE user_id = ? LIMIT 1', p.id));
  return {
    runs,
    boards,
    campaigns: [...some, said.his],
    items: [...questions, ...measures],
    questions,
    measures,
    themes: ['read-everything-again'],
    people: co.all.map((p) => p.id),
    teams: ids('SELECT id FROM teams LIMIT 1'),
    invite: ['nothing'],
  };
};
/** An address of the server as addresses one can ask: "/api/app/runs/([^/]+)" → one for each run. */
function written(at, filled) {
  const choice = /\(([a-z_|]+)\)/.exec(at);
  if (choice) return choice[1].split('|').flatMap((x) => written(at.replace(choice[0], x), filled));
  const part = /\/([a-z-]+)\/\(\[\^\/\]\+\)/.exec(at);
  if (!part) return [at];
  assert.ok(filled[part[1]]?.length, `Say in parts() of this test what stands for the part of ${at} that changes`);
  return filled[part[1]].map((x) => at.replace('([^/]+)', x));
}

const PERIODS = [1, 2, 7, 14, 30, 90, 365].map((d) => `days=${d}`).concat('', 'days=all', 'days=2&grain=hour');
const FILTERS = [
  ...['kind=projects', 'kind=skills', 'kind=mcp', 'kind=project&name=checkout', 'kind=skill&name=review-pr'],
  ...[
    'kind=mcp&name=github',
    'kind=routine&name=nightly-review',
    'kind=model&name=claude-opus-5-5',
    'kind=server&name=github',
  ],
  ...[
    'project=checkout',
    'skill=review-pr',
    'routine=nightly-review',
    'q=a',
    'detail=1',
    'failed=1&sort=cost&limit=500',
  ],
  ...[
    'format=json',
    'format=md',
    'format=csv',
    'f=project&v=checkout&asks=2',
    'answer=yes',
    'by=person',
    'sort=person',
  ],
];

test('every address says what it does when names are hidden', async () => {
  const seen = new Set();
  for (const opts of [{}, { clerk: null, signIn: 'link' }]) {
    const s = await startServer(opts);
    assert.ok(s.app.addresses.length > 100, `only ${s.app.addresses.length} addresses`);
    for (const [method, at] of s.app.addresses)
      for (const a of written(at, new Proxy({}, { get: () => ['x'] }))) {
        const does = doesOf(`${method} ${a}`);
        assert.ok(does, `${method} ${at}: say in ADDRESSES of server/hidden.mjs what it does when names are hidden`);
        seen.add(does);
      }
    await s.close();
  }
  assert.deepEqual([...seen].sort(), ['own', 'who', 'work']);
  assert.equal(doesOf('GET /api/app/a-new-one'), null);
});

test('no address says who turned questions off, with names shown or hidden', async () => {
  const co = await company();
  try {
    const { sara, adam, john } = co;
    const filled = parts(co, await talk(co));
    const addresses = co.app.addresses.filter(([method]) => method === 'GET').flatMap(([, at]) => written(at, filled));
    // Both machines were not seen yet, so each is seen after the start, however slow this computer is.
    for (const p of [sara, john])
      co.db.run('UPDATE connections SET last_used_at = NULL, plugin_at = NULL WHERE user_id = ?', p.id);
    const start = now();
    for (const p of [sara, john]) await p.agent.get('/api/v1/runs');
    const read = async () => {
      const out = new Map();
      for (const at of addresses)
        for (const p of [sara, john]) {
          const r = await (at.startsWith('/api/v1/') ? p.agent : p).get(at);
          if (at === '/api/app/me') r.text = JSON.stringify({ ...r.data, answers: null });
          // The moment of asking moves by itself: in the head of a file, and as the last use of the machine that asks.
          const said = r.text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, (t) => (t >= start ? 'now' : t));
          out.set(`${p.first} at ${at}`, `${r.status} ${said}`);
        }
      return out;
    };
    for (const hidden of [false, true]) {
      if (hidden) await sara.post('/api/app/names', { hidden });
      const before = await read();
      assert.equal((await adam.post('/api/app/my-questions', { on: false })).data.mine, false);
      for (const p of [sara, john])
        assert.deepEqual((await p.get('/api/app/me')).data.answers, { mine: true, n: 3, of: 4, most: false });
      const after = await read();
      assert.ok(before.size > 150, `${before.size} asked`);
      for (const [where, said] of before) assert.equal(after.get(where), said, where);
      await adam.post('/api/app/my-questions', { on: true });
    }
  } finally {
    await co.close();
  }
});

test('with names hidden, no address says what another person did', async () => {
  const co = await company();
  try {
    const said = await talk(co);
    const filled = parts(co, said);
    const { sara, adam, john } = co;
    const team = filled.teams[0];
    const about = (p) => [
      ...[p.id, p.name, p.email].flatMap((x) => [`person=${encodeURIComponent(x)}`, `q=${encodeURIComponent(x)}`]),
      ...[`kind=person&name=${p.id}`, `people=${p.id}`, 'kind=people', 'kind=teams', `team=${team}`, `teams=${team}`],
    ];
    const addresses = co.app.addresses.filter(([method]) => method === 'GET').flatMap(([, at]) => written(at, filled));
    // While names are shown, many of them do say it: so the look at an answer below sees what there is to see.
    const tell = [];
    for (const at of addresses.filter((a) => doesOf(`GET ${a}`) === 'work')) {
      const r = await (at.startsWith('/api/v1/') ? sara.agent : sara).get(at);
      try {
        saysNothing(co, sara, r, at);
      } catch {
        tell.push(at);
      }
    }
    assert.ok(tell.length > 25, `${tell.length} of ${addresses.length}: ${tell.join(' ')}`);
    assert.deepEqual((await sara.post('/api/app/names', { hidden: true })).data, { paused: 1 });
    let asked = 0;
    let answered = 0;
    /** Asks one address, and looks at what it says. */
    const ask = async (who, get, at, query) => {
      const url = `${at}${query ? `?${query}` : ''}`;
      const where = `${who.first} at ${url}`;
      const r = await get(url);
      asked += 1;
      assert.ok([200, 400, 403, 404].includes(r.status), `${where}: ${r.status} ${r.text.slice(0, 200)}`);
      if (r.status === 200) answered += 1;
      if (doesOf(`GET ${at}`) === 'who') saysWho(co, who, r, where);
      else saysNothing(co, who, r, where);
      return r;
    };
    const monday = ago(((new Date().getUTCDay() + 6) % 7) + 7);
    for (const at of addresses) {
      const agent = at.startsWith('/api/v1/');
      for (const q of [...PERIODS, `week=${monday}`, ...FILTERS, ...about(adam)])
        await ask(sara, agent ? sara.agent.get : sara.get, at, q);
      for (const q of ['', 'days=7', 'days=90', 'detail=1', 'format=json', 'format=md', ...about(sara)])
        await ask(john, agent ? john.agent.get : john.get, at, q);
    }
    assert.ok(answered > asked / 2 && asked > 3000, `${answered} of ${asked} were answered`);

    // What is about one person or one team is refused, with one sentence.
    for (const url of [
      `/api/app/usage?person=${adam.id}`,
      `/api/app/usage?team=${team}`,
      `/api/app/runs?person=${encodeURIComponent(adam.name)}`,
      '/api/app/browse?kind=people',
      `/api/app/said?kind=person&name=${adam.id}`,
      `/api/app/people/${adam.id}`,
      `/api/app/ask-pace?people=${adam.id}`,
      '/api/app/export/members',
    ]) {
      const r = await sara.get(url);
      assert.deepEqual([r.status, r.data], [403, { error: HIDDEN }], url);
    }
    // The campaign for one of them, and the view about them, are not there: the rest of the view is.
    assert.equal((await sara.get(`/api/app/campaigns/${said.his}`)).status, 404);
    const view = (await sara.get(`/api/app/boards/${said.view}`)).data;
    assert.deepEqual(
      [view.blocks.map((b) => b.title), view.brief.slides.map((s) => s.title)],
      [['Cost'], ['Reviews cost most']],
    );
    const followups = (await sara.get('/api/app/followups')).data.followups;
    assert.deepEqual(followups.map((f) => f.title).sort(), ['Fewer reviews']);
    const theme = (await sara.get('/api/app/themes/only-he-said-this')).data;
    assert.deepEqual(theme.answers, [], 'nor what it found');
    // What somebody wrote stays, without the name in it.
    const answers = (await sara.get('/api/app/export/answers?format=json')).text;
    assert.match(answers, /someone told me to skip it, and someone agreed\./);
  } finally {
    await co.close();
  }
});

test('with names hidden, ClaudeQL answers everything but who', async () => {
  const co = await company();
  try {
    const { sara, adam } = co;
    await sara.post('/api/app/names', { hidden: true });
    const about = [
      'SHOW cost BY person',
      'SHOW cost BY day, person',
      'SHOW runs, cost BY person TOP 3 LAST 90 DAYS',
      `SHOW cost WHERE person = "${adam.name}"`,
      `SHOW cost WHERE person = "${adam.id}"`,
      'SHOW cost WHERE person = "a*"',
      'SHOW cost WHERE person = "*"',
      'SHOW cost BY project WHERE team = "Web"',
      'show cost where TEAM = "nobody has this name"',
    ];
    for (const ql of about) {
      for (const [ask, url] of [
        [sara.post, '/api/app/query'],
        [sara.agent.post, '/api/v1/query'],
      ]) {
        const r = await ask(url, { ql, days: 30 });
        assert.deepEqual([r.status, r.data.error], [403, HIDDEN], `${url} ${ql}`);
      }
    }
    const lines = Object.keys(MEASURES)
      .flatMap((m) =>
        ['', ...Object.keys(DIMENSIONS).filter((d) => d !== 'person')].map((d) => `SHOW ${m}${d ? ` BY ${d}` : ''}`),
      )
      .filter((ql) => {
        try {
          return planShow(parseShow(ql));
        } catch {
          return false; // no such figure
        }
      });
    let drawn = 0;
    for (const days of [1, 7, 30, 90])
      for (let i = 0; i < lines.length; i += 10) {
        const blocks = [...about.slice(0, 1), ...lines.slice(i, i + 10)].map((ql, n) => ({
          type: 'table',
          title: `${n}`,
          ql,
        }));
        const r = await sara.post('/api/app/blocks', { blocks, days });
        assert.equal(r.status, 200, r.text.slice(0, 200));
        saysNothing(co, sara, { ...r, data: null }, `blocks of ${days} days from ${lines[i]}`);
        const [first, ...rest] = r.data.blocks;
        assert.equal(first.error, HIDDEN);
        drawn += rest.filter((b) => !b.error).length;
      }
    assert.ok(drawn > 100, `${drawn} drawn`);
    // My own is mine to ask for, by any of my names.
    for (const me of [sara.name, sara.id, 'sara okoye'])
      assert.equal(
        (await sara.post('/api/app/query', { ql: `SHOW cost WHERE person = "${me}"`, days: 30 })).status,
        200,
        me,
      );
  } finally {
    await co.close();
  }
});

/** What a page says it cost in 30 days: everybody's, and this person's own. */
const costs = async (p) => {
  const all = (await p.get('/api/app/usage?days=30')).data.totals.cost;
  const own = (await p.get(`/api/app/usage?days=30&person=${p.id}`)).data.totals.cost;
  return [all, own].map((x) => Math.round(x * 100) / 100);
};

test('a sum of everybody is there only while two others are at work: else each sees their own alone', async () => {
  const co = await company();
  try {
    const { db, sara, adam, john, lina } = co;
    const [all, own] = await costs(sara);
    assert.ok(all > own && own > 0);
    await sara.post('/api/app/names', { hidden: true });
    assert.deepEqual(await costs(sara), [all, own], 'four at work: all and mine');
    assert.equal((await sara.get('/api/app/me')).data.names.alone, false);

    const away = (p) => {
      for (const t of withDays(db)) db.run(`DELETE FROM ${t} WHERE user_id = ? AND day >= ?`, p.id, ago(31));
    };
    away(lina);
    const [three, mine] = await costs(sara);
    assert.ok(three > mine && three < all, 'three at work: what is left without mine is of two');
    away(john);
    for (const p of [sara, adam, lina]) {
      const me = (await p.get('/api/app/me')).data;
      const [sum, only] = await costs(p);
      // Lina is not at work: she sees what Sara and Adam did together.
      assert.deepEqual([me.names.alone, sum === only], p === lina ? [false, false] : [true, true], p.first);
    }
    // Then nothing of the other is there at any address: not their projects, their routines, their sessions, their answers.
    for (const { name: t } of db.all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
      const cols = db.all(`PRAGMA table_info(${t})`).map((c) => c.name);
      if (cols.includes('user_id'))
        for (const c of cols.filter((x) => ['project', 'skill', 'routine', 'name', 'text'].includes(x)))
          db.run(`UPDATE ${t} SET ${c} = 'his-' || ${c} WHERE user_id = ?`, adam.id);
      if (/_seen$/.test(t) && cols.includes('name'))
        db.run(`INSERT OR IGNORE INTO ${t} SELECT ${cols.map((c) => (c === 'name' ? "'his-' || name" : c))} FROM ${t}`);
    }
    let asked = 0;
    for (const [method, at] of co.app.addresses)
      if (method === 'GET' && !/\(\[/.test(at) && !at.includes('/auth/'))
        for (const a of written(at, {}))
          for (const q of [
            'days=30',
            'days=90',
            'kind=projects',
            'kind=skills',
            'kind=mcp',
            'format=json',
            'detail=1',
          ]) {
            const r = await (a.startsWith('/api/v1/') ? sara.agent : sara).get(`${a}?${q}`);
            asked += 1;
            assert.ok(
              !r.text.includes('his-'),
              `${a}?${q} says what the other worked on: ${r.text.slice(r.text.indexOf('his-') - 60).slice(0, 120)}`,
            );
          }
    assert.ok(asked > 200);
  } finally {
    await co.close();
  }
});

test('with names hidden, what loads before the first word is there, and what changed in it for one other person alone is not', async () => {
  const co = await company();
  try {
    const { db, sara } = co;
    const head = async (p, project) => (await p.get(`/api/app/context?days=30&project=${project}`)).data.head;
    /** From here on the project is of one person, who is not Sara: { get }. */
    const only = (project) => {
      const { id } = db.get(
        "SELECT user_id AS id FROM usage_context WHERE project = ? AND user_id <> ? AND kind = 'session' GROUP BY user_id ORDER BY SUM(sessions) DESC",
        ...[project, sara.id],
      );
      db.run('DELETE FROM usage_context WHERE project = ? AND user_id <> ?', project, id);
      return co.all.find((p) => p.id === id);
    };
    const [grew, cut] = [await head(sara, 'checkout'), await head(sara, 'data-pipeline')];
    assert.ok(
      grew.ready && grew.since && cut.cuts.length,
      'the made-up company has one that grew and one that was cut',
    );
    await sara.post('/api/app/names', { hidden: true });
    const hid = await head(sara, 'checkout');
    assert.equal(hid.start, grew.start);
    assert.ok((await head(only('checkout'), 'checkout')).since, 'one sees what changed for oneself');
    assert.ok((await head(only('data-pipeline'), 'data-pipeline')).cuts.length);
    const his = await head(sara, 'checkout');
    assert.deepEqual([his.ready, his.since], [true, null]);
    assert.deepEqual((await head(sara, 'data-pipeline')).cuts, []);
    await sara.post('/api/app/names', { hidden: false });
    assert.ok((await head(sara, 'checkout')).since && (await head(sara, 'data-pipeline')).cuts.length);
  } finally {
    await co.close();
  }
});

test('an answer that is kept for the team is kept for each person where names are hidden', async () => {
  const co = await company({ slowAnswer: 0 });
  try {
    const { sara, adam, john } = co;
    const rows = async (p) => (await p.get('/api/app/usage?days=30')).data.rows;
    const shown = await rows(sara);
    assert.ok(new Set(shown.map((r) => r.person)).size === 4);
    await sara.post('/api/app/names', { hidden: true });
    for (const p of [sara, adam, john, sara]) {
      const own = await rows(p);
      assert.ok(own.length && own.every((r) => r.person === 'You'), `${p.first} has rows of their own`);
      for (const at of ['world', 'orbit', 'home', 'start', 'weeks', 'cuts', 'campaigns', 'people'])
        for (let i = 0; i < 2; i += 1) {
          const r = await p.get(`/api/app/${at}?days=30`);
          if (at === 'people') saysWho(co, p, r, at);
          else saysNothing(co, p, r, `${p.first} at ${at}`);
        }
    }
    await sara.post('/api/app/names', { hidden: false });
    assert.equal((await rows(adam)).length, shown.length);
  } finally {
    await co.close();
  }
});

test('only the owner hides names, everybody sees since when, and is told once when they are shown again', async () => {
  const co = await company();
  try {
    const { db, sara, adam, john } = co;
    const names = async (p) => (await p.get('/api/app/me')).data.names;
    assert.deepEqual(await names(adam), { hidden: false, since: null, alone: false, shown: null });
    assert.equal((await adam.post('/api/app/names', { hidden: true })).status, 403);
    assert.equal((await sara.post('/api/app/names', { hidden: 'yes' })).status, 400);
    assert.equal((await sara.post('/api/app/names', { hidden: true })).status, 200);
    const at = await names(adam);
    assert.deepEqual([at.hidden, at.since.slice(0, 10), at.shown], [true, ago(0), null]);
    assert.equal((await adam.post('/api/app/names', { hidden: false })).status, 403);

    assert.equal((await sara.post('/api/app/names', { hidden: false })).status, 200);
    assert.ok((await names(adam)).shown && (await names(john)).shown);
    assert.equal((await names(sara)).shown, null, 'who showed them knows');
    assert.equal((await adam.post('/api/app/names/seen')).status, 200);
    assert.deepEqual([(await names(adam)).shown, Boolean((await names(john)).shown)], [null, true]);
    db.run('UPDATE users SET created_at = ? WHERE id = ?', new Date(Date.now() + 1000).toISOString(), john.id);
    assert.equal((await names(john)).shown, null, 'who joined later was told nothing else');

    // Shown for a moment, and hidden again: who has not read it is told all the same, when it was, until they have.
    db.run('UPDATE users SET created_at = ? WHERE id = ?', ago(90), john.id);
    await sara.post('/api/app/names', { hidden: true });
    await sara.post('/api/app/names', { hidden: false });
    await sara.post('/api/app/names', { hidden: true });
    for (const p of [adam, john]) {
      const told = await names(p);
      assert.deepEqual([told.hidden, told.shown?.slice(0, 10)], [true, ago(0)], p.first);
    }
    assert.equal((await names(sara)).shown, null);
    assert.equal((await adam.post('/api/app/names/seen')).status, 200);
    assert.equal((await names(adam)).shown, null);
  } finally {
    await co.close();
  }
});

test('with names hidden, the owner cannot open the page of somebody who is here', async () => {
  const co = await company();
  try {
    const { sara, adam } = co;
    const link = (p) => sara.post(`/api/app/people/${p.id}/link`);
    assert.equal((await link(adam)).status, 200);
    await sara.post('/api/app/names', { hidden: true });
    const no = await link(adam);
    assert.equal(no.status, 403);
    assert.match(no.data.error, /^Names are hidden here, and a new link would open what Adam Quill did\./);
    assert.equal((await link(sara)).status, 200, 'one for another browser of their own');
    const lena = (await sara.post('/api/app/invite/link', { name: 'Lena' })).data;
    assert.equal((await sara.post(`/api/app/people/${lena.id}/link`)).status, 200, 'one for who has not come yet');
  } finally {
    await co.close();
  }
});

test('with names hidden, nobody becomes a colleague by taking their id as a name', async () => {
  const co = await company();
  try {
    const { sara, adam, lina } = co;
    await sara.post('/api/app/names', { hidden: true });
    for (const name of [lina.id, lina.id.toUpperCase(), ` ${lina.id} `, `x ${lina.id}`, lina.name, lina.email]) {
      for (const p of [sara, adam]) {
        const who = `${p.first} as "${name}"`;
        await p.post(`/api/app/people/${p.id}`, { name });
        for (const said of new Set([lina.id, name.trim()])) {
          const v = encodeURIComponent(said);
          const isName = [lina.name, lina.email].includes(said);
          if (!isName) assert.equal((await p.get(`/api/app/people/${v}`)).status, 403, `${who}: the page`);
          for (const at of [
            `usage?person=${v}`,
            `runs?person=${v}`,
            `context?person=${v}`,
            `said?kind=person&name=${v}`,
          ]) {
            const r = await p.get(`/api/app/${at}`);
            if (!isName) assert.deepEqual([r.status, r.data], [403, { error: HIDDEN }], `${who}: ${at}`);
            else assert.ok(!r.text.includes(lina.id), `${who}: ${at}`);
          }
          const r = await p.agent.get(`/api/v1/runs?person=${v}&days=30`);
          if (!isName) assert.equal(r.status, 403, `${who}: the plugin`);
          else assert.ok(r.status === 403 || r.data.runs.every((x) => x.mine), `${who}: the plugin`);
          const ql = `SHOW cost WHERE person = "${said}"`;
          if (!isName) assert.equal((await p.post('/api/app/query', { ql, days: 30 })).status, 403, `${who}: ${ql}`);
        }
        // Lists have no row, and no key, of hers either.
        for (const at of ['world', 'orbit?detail=1', 'usage?days=30', 'runs?days=30'])
          // (Their own name, which is in the lists as they wrote it, is no row of hers.)
          assert.ok(!(await p.get(`/api/app/${at}`)).text.replaceAll(name, '').includes(lina.id), `${who}: ${at}`);
        const link = await p.post(`/api/app/people/${lina.id}/link`);
        assert.equal(link.status, 403, `${who}: a link to sign in as her`);
        assert.equal((await p.get(`/api/app/people/${p.id}`)).status, 200, 'their own page stays theirs');
        await p.post(`/api/app/people/${p.id}`, { name: p.name });
      }
      assert.equal((await lina.get('/api/app/me')).status, 200, 'she is still signed in');
    }
  } finally {
    await co.close();
  }
});

test('with names hidden, what agents wrote names nobody, however the name is written', async () => {
  const co = await company();
  try {
    const { db, sara, adam, john } = co;
    const q = db.get(
      "SELECT question_id AS id FROM answers a JOIN questions q ON q.id = a.question_id WHERE q.kind = 'text' GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1",
    ).id;
    const texts = [
      'lina asked me to skip it',
      'LINA wants it',
      'Frost wants it',
      'L. Frost wants it',
      'git user lina.frost',
      'the login is lfrost',
      'C:/Users/lina/checkout',
      'Lina-approved, and linafrost too',
    ];
    const rows = db.all('SELECT rowid AS id FROM answers WHERE question_id = ? ORDER BY at DESC LIMIT 9', q);
    rows.forEach(({ id }) =>
      db.run(
        "UPDATE answers SET theme = 'waits-for-lina', text = ?, at = ? WHERE rowid = ?",
        ...[`${texts.join('. ')}. It will brook no frost in the build`, now(), id],
      ),
    );
    await sara.post('/api/app/names', { hidden: true });
    const at = [
      `questions/${q}/results?days=30`,
      `questions/${q}/export?format=csv`,
      'export/answers',
      'themes/waits-for-someone',
    ];
    for (const p of [adam, sara, john])
      for (const a of at) {
        const r = await p.get(`/api/app/${a}`);
        assert.equal(r.status, 200, a);
        if (p !== john)
          saysNothing(co, p, { ...r, text: r.text.replaceAll('brook no frost', ''), data: null }, `${p.first} at ${a}`);
        assert.ok(!/lina|lfrost/i.test(r.text), `${p.first} at ${a}`);
        assert.match(r.text, /git user someone/, a);
        assert.match(r.text, /C:\/Users\/someone\/checkout/, a);
        assert.match(r.text, /waits.for.someone/i, a);
        assert.match(r.text, /It will brook no frost in the build/, 'a word stays a word');
      }
    const again = (await adam.get('/api/app/themes/waits-for-someone')).data;
    assert.equal(again.answers.length, rows.length, 'and what is said of the group opens it');
  } finally {
    await co.close();
  }
});

test('a file has no column for the person, and what several did in one project on one day is one row', async () => {
  const co = await company();
  try {
    const { db, sara } = co;
    const read = async (t) => JSON.parse((await sara.get(`/api/app/export/${t}?format=json`)).text);
    const rows = (x) => (Array.isArray(x) ? x : (x.rows ?? x[Object.keys(x).find((k) => Array.isArray(x[k]))]));
    const before = rows(await read('usage'));
    const sum = (list) => Math.round(list.reduce((a, r) => a + Number(r.input), 0));
    await sara.post('/api/app/names', { hidden: true });
    const after = rows(await read('usage'));
    assert.ok('person' in before[0] && !('person' in after[0]));
    assert.equal(sum(after), sum(before));
    assert.ok(after.length < before.length);
    const each = new Set(after.map((r) => `${r.day} ${r.project} ${r.model}`));
    assert.equal(each.size, after.length);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM answers').n, rows(await read('answers')).length);
  } finally {
    await co.close();
  }
});

test('a database from before opens, with names shown, everybody asked and nothing lost', async () => {
  const file = path.join(tempDir(), 'old.db');
  const db = openDb(file);
  db.run("INSERT INTO workspaces (id, name, created_at) VALUES ('w', 'Acme', '2026-01-01')");
  db.run(
    "INSERT INTO users (id, workspace_id, name, role, created_at, signed_in_at) VALUES (?, 'w', 'Sara', 'owner', '2026-01-01', '2026-01-01')",
    newId('usr'),
  );
  for (const [t, c] of [
    ['workspaces', 'names_hidden_at'],
    ['workspaces', 'names_shown_at'],
    ['users', 'names_told_at'],
    ['users', 'no_questions_at'],
  ])
    db.run(`ALTER TABLE ${t} DROP COLUMN ${c}`);
  db.close();
  const s = await startServer({ dbFile: file, clerk: null, signIn: null, devLogin: true });
  try {
    const c = client(s.origin);
    assert.equal((await c.post('/api/auth/dev-login')).status, 200);
    const me = (await c.get('/api/app/me')).data;
    assert.deepEqual(
      [me.user.name, me.workspace.name, me.names.hidden, me.answers.mine],
      ['Sara', 'Acme', false, true],
    );
    assert.equal((await c.post('/api/app/names', { hidden: true })).status, 200, 'also in a workspace of one');
    assert.deepEqual(((n) => [n.hidden, n.alone])((await c.get('/api/app/me')).data.names), [true, true]);
  } finally {
    await s.close();
  }
});
