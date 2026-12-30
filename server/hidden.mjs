// Names hidden: the owner of a workspace can decide that nobody there, the owner included, sees what one person did. Everything about the
// work stays: projects, skills, routines, models, weeks, answers, sessions. Each person still sees their own work as their own.
//
// It happens here, where every request passes (handle in app.mjs), and not on the screen:
// 1. ADDRESSES says what each address does then. One that is not in the list is refused.
// 2. A filter, a list or a page about somebody else is refused with one sentence (refuse).
// 3. What is read is read through a veil. Of somebody else it has no name, no email and no name of a computer, and it has no teams (tables).
// 4. What is answered goes through a sieve: whatever still stands for somebody else is left out (sieve).
//
// The rule for sums: a sum is of everybody, and only while at least two people besides you were at work in the last 30 days: less your own
// part it is then never one person's. So a team has no sum, as everybody less one team can be one person; and with fewer than two others at
// work, each person sees their own work alone. That is so of the whole workspace only. What it cannot do: a project, a routine, a day or a week
// with one person in it is theirs, and with two in it each can work out the other's part. Settings, Privacy says so beside the promise.
import { AsyncLocalStorage } from 'node:async_hooks';
import { hashToken } from './db.mjs';
import { FileOut, fail, since } from './http.mjs';
import { parseShow } from '../web/show.mjs';
import { HIDDEN } from '../web/names.mjs';

export { HIDDEN };

/**
 * What each address does when names are hidden. test/hidden.test.mjs holds this list against the routes, and asks each of them.
 * - work: about the work. It is read through the veil and answered through the sieve.
 * - who: who is here: names, teams, invites and rights. Of somebody else it says nothing more.
 * - own: about nobody but the one who asks, or it only takes something in.
 */
const ADDRESSES = {
  work: [
    'GET /api/app/(start|home|find|orbit|world|weeks|months|said)',
    'GET /api/app/(related|browse|tool|skills|workspace)',
    'GET /api/app/(usage|savings|cuts|routines|context|runs|runs/[^/]+)',
    'POST /api/app/(query|blocks|boards|boards/[^/]+|boards/[^/]+/delete)',
    'GET /api/app/(boards|boards/[^/]+|followups)',
    'PATCH /api/app/followups/[^/]+',
    'DELETE /api/app/followups/[^/]+',
    'GET /api/app/(campaigns|campaigns/ids|campaigns/[^/]+|ask-pace|items/[^/]+)',
    'POST /api/app/(campaigns|campaigns/[^/]+|campaigns/[^/]+/delete|items/[^/]+/view|items/[^/]+/delete)',
    'GET /api/app/(questions|questions/[^/]+/results|insights|problems|themes/[^/]+|changes|ask-cost)',
    'POST /api/app/(questions|questions/[^/]+|questions/[^/]+/delete|themes/[^/]+|changes|changes/[^/]+/delete|mcp-names)',
    'GET /api/app/(export/[a-z_]+|questions/[^/]+/export|measures/[^/]+/export|campaigns/[^/]+/export)',
    'GET /api/v1/(context|runs|runs/[^/]+|boards|boards/[^/]+|followups|campaigns|campaigns/[^/]+)',
    'POST /api/v1/(query|boards|boards/[^/]+|ready|campaigns|campaigns/[^/]+)',
  ],
  who: [
    'GET /api/app/(me|people|people/[^/]+|teams/[^/]+|invite)',
    'POST /api/app/(teams|teams/[^/]+|teams/[^/]+/delete|teams/[^/]+/members)',
    'POST /api/app/(invite|invite/domain|invite/reset|invite/link)',
    'POST /api/app/(people|people/[^/]+|people/[^/]+/remove|people/[^/]+/invite|people/[^/]+/link)',
  ],
  own: [
    'GET /api/auth/(state|invite/[^/]+)',
    'POST /api/auth/(clerk|dev-login|logout|link)',
    'GET /api/app/(connect|pulse)',
    'POST /api/app/(connect|connections|connections/[^/]+/agent|connections/[^/]+/revoke)',
    'POST /api/app/(workspace|workspace/delete|names|names/seen|my-questions)',
    'POST /api/connect',
    'GET /api/v1/(rules|questions|routines/name)',
    'POST /api/v1/(connected|disconnect|rules|questions|routines|asked|answers|usage)',
    'POST /api/otel/v1/(metrics|logs|traces)',
  ],
};
const LIST = Object.entries(ADDRESSES).flatMap(([does, list]) =>
  list.map((address) => ({ does, is: new RegExp(`^${address}$`) })),
);
/** What an address ("GET /api/app/usage") does when names are hidden: work, who, own, or null when nobody has said it yet. */
export const doesOf = (address) => LIST.find((a) => a.is.test(address))?.does ?? null;

/** What stands in the database's answers where the name of somebody else would. No name can be this (cleanName in text.mjs). */
const SOMEBODY = '\u0001';
const veil = new AsyncLocalStorage();
/** Who asks, when names are hidden where they are: { id, name, alone, ... }. Null everywhere else. */
export const hidden = () => veil.getStore() ?? null;
/** The one person whose rows alone are read, or null: everybody's. */
const one = new AsyncLocalStorage();
/** Where an answer can be of one person alone, with whose=<their id>: the figures of the graph and what its pages ask beside them. */
const OF_ONE = /^\/api\/app\/(world|weeks|months|runs|said|query|blocks|tool)$/;
export const takesWhose = (path) => OF_ONE.test(path);
/** Answers with the rows of this person alone: each table with one person a row is read as if only theirs were there. */
export const asOnly = (id, fn) => (id ? one.run(id, fn) : fn());
/** Whose eyes an answer is for: a part of the key under which anything is kept. */
export const eyes = () => {
  const at = hidden();
  const id = one.getStore();
  return `${at ? `${at.id} ${at.reads}` : ''}${id ? ` only ${id}` : ''}`;
};

/** Whether a line of ClaudeQL is about somebody else or a team: SHOW cost BY person, SHOW cost WHERE team = "Web". */
export function aboutPeople(q) {
  const at = hidden();
  if (!at || !q) return false;
  let line = q;
  if (typeof q === 'string') {
    try {
      line = parseShow(q);
    } catch {
      return /\b(person|team)\b/i.test(q);
    }
  }
  return line.by.includes('person') || line.where.some(({ f, v }) => f === 'team' || (f === 'person' && !isMe(at, v)));
}
/** Whether a card, a slide or a follow-up is about somebody else: by its line, or because its words name them. */
export const namesSomebody = (x) => {
  const at = hidden();
  return Boolean(at) && (aboutPeople(x.ql) || JSON.stringify(x).search(at.names) >= 0);
};
/** What people wrote, without the names of the others. */
const withoutNames = (text) => {
  const at = hidden();
  return at && typeof text === 'string' ? text.replace(at.names, 'someone') : text;
};
/** What agents wrote: they have the names from git and from folders, so each part of one goes, "lina" and "l.frost" and "C:/Users/lina" too. */
export const withoutAnyName = (text) => {
  const at = hidden();
  return at && typeof text === 'string' ? text.replace(at.parts, 'someone') : text;
};

/**
 * Whether that is what this person is called here: their id, name or email. The id of somebody else is never one, whoever takes it as a name:
 * everybody can change their own, and the ids are in the list of who is here.
 */
const isMe = (at, v) => {
  const said = String(v).trim().toLowerCase();
  if (said !== at.id.toLowerCase() && [...at.others].some((id) => said.includes(id.toLowerCase()))) return false;
  return [at.id, at.name, at.email].some((x) => x && x.trim().toLowerCase() === said);
};

const plain = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Names that are also words: written small they are the word, or no answer could be read any more. */
const WORDS_TOO = new Set(
  `art bill black brook brown chase cook dean drew field forest frank frost grace grant gray green grey hill hope hunter jack jean joy june king lane
  little long march mark mason max may miles moon page park pat price rich rob rock rose sky star stone sue summer wall ward west white will winter
  wood woods young`.split(/\s+/),
);
/** The names of these people as git, a folder or an agent writes them: each part of three letters or more, large or small, and a first letter with the last part. */
function partsIn(people) {
  const any = new Set();
  const large = new Set();
  for (const { name } of people) {
    const parts = name.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
    if (parts.length > 1) {
      const [first, last] = [parts[0], parts.at(-1)].map(plain);
      any.add(`${first}[\\s._-]*${last}`);
      if (parts.at(-1).length > 2) any.add(`${[...first][0]}[\\s._-]*${last}`);
    }
    for (const x of parts.filter((x) => [...x].length > 2)) {
      if (!WORDS_TOO.has(x.toLowerCase())) any.add(plain(x));
      else for (const y of [x[0].toUpperCase() + x.slice(1).toLowerCase(), x.toUpperCase()]) large.add(plain(y));
    }
  }
  // Without regard to capitals but for the words: so each letter of the others stands in both forms.
  const both = (x) =>
    x.replace(/(\\.)|(\p{L})/gu, (all, kept, l) =>
      kept || l.toLowerCase() === l.toUpperCase() ? all : `[${l.toLowerCase()}${l.toUpperCase()}]`,
    );
  const list = [...[...any].sort((a, b) => b.length - a.length).map(both), ...large];
  return list.length ? new RegExp(`(?<![\\p{L}\\p{M}])(?:${list.join('|')})(?![\\p{L}\\p{M}])`, 'gu') : /(?!)/g;
}

/** A name in a sentence, as it is written here: "Sara", "Sara's", not the "sara" of sara-tools or api/sara. */
function namesIn(people) {
  const names = new Set();
  for (const { name } of people)
    for (const n of [name, name.split(' ')[0]])
      if (n.length > 2) for (const x of [n, n[0].toUpperCase() + n.slice(1)]) names.add(x);
  const list = [...names].sort((a, b) => b.length - a.length).map(plain);
  return list.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_./:@-])(?:${list.join('|')})(?![\\p{L}\\p{N}_/:@-])`, 'gu')
    : /(?!)/g;
}

export function hiddenNames(app) {
  const { db, currentUser } = app;

  /** The person who asks: whoever is signed in, or whose machine it is. */
  const asker = (req, path) =>
    path.startsWith('/api/app/')
      ? currentUser(req)
      : db.get(
          `SELECT u.*, w.names_hidden_at FROM connections c JOIN users u ON u.id = c.user_id JOIN workspaces w ON w.id = u.workspace_id
          WHERE c.token_hash = ? AND c.revoked_at IS NULL`,
          hashToken(
            String(req.headers.authorization ?? '')
              .replace(/^Bearer\s+/i, '')
              .trim(),
          ),
        );

  // ---------- what is read ----------

  const USED =
    'EXISTS (SELECT 1 FROM main.usage_models m WHERE m.workspace_id = u.workspace_id AND m.user_id = u.id AND m.day >= ?)';
  /** Fewer than two people besides this one were at work in the last 30 days: any sum of all less their own part could be one person's. */
  const alone = (u) =>
    db.get(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM main.users u WHERE u.workspace_id = ? AND u.id <> ? AND ${USED} LIMIT 2)`,
      u.workspace_id,
      u.id,
      since(30).slice(0, 10),
    ).n < 2;
  /** A campaign that asks only some people is theirs: while names are hidden it is not there, and neither is what it found. */
  const ALL = "(CASE WHEN json_valid(targets) THEN COALESCE(json_extract(targets, '$.everyone'), 0) ELSE 1 END)";
  const CAMPAIGNS = `(SELECT id FROM main.campaigns WHERE ${ALL})`;
  const QUESTIONS = `(SELECT id FROM main.questions WHERE team_id IS NULL AND (campaign_id IS NULL OR campaign_id IN ${CAMPAIGNS}))`;
  const some = (ws) =>
    Boolean(
      db.get(`SELECT 1 AS x FROM main.campaigns WHERE workspace_id = ? AND NOT ${ALL} LIMIT 1`, ws) ??
      db.get('SELECT 1 AS x FROM main.questions WHERE workspace_id = ? AND team_id IS NOT NULL LIMIT 1', ws),
    );

  /** Every table there is, with the names of its columns. */
  const COLUMNS = new Map(
    db
      .all("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map(({ name }) => [name, db.all(`PRAGMA table_info(${name})`).map((c) => c.name)]),
  );
  /** The tables with rows of one person each. Those about who may come in say nothing of what somebody did. */
  const DOORS = [
    'team_members',
    'connections',
    'web_sessions',
    'one_time_codes',
    'invites',
    'campaign_seen',
    'campaign_told',
  ];
  const personal = [...COLUMNS].filter(([t, cols]) => !DOORS.includes(t) && cols.includes('user_id')).map(([t]) => t);
  const only =
    (own, other = 'NULL') =>
    (c) =>
      `CASE WHEN ${own} = viewer() THEN ${c} ELSE ${other} END`;
  /** What the tables hold while names are hidden: { table: SQL }. veiled: nobody's name; alone, some: as above. */
  function tables({ veiled, alone, some }) {
    const out = {};
    const where = {};
    const and = (t, sql) => (where[t] ??= []).push(sql);
    const change = {};
    if (veiled) {
      const unnamed = (c) => `unnamed(${c})`;
      change.answers = { text: unnamed, theme: unnamed };
      change.themes = { slug: unnamed, label: unnamed };
      change.users = { name: only('id', 'char(1)'), email: only('id'), clerk_id: only('id'), added_by: only('id') };
      change.connections = { label: only('user_id', 'char(1)') };
      and('teams', '0');
      and('team_members', '0');
      and('changes', 'team_id IS NULL');
      if (some) {
        and('campaigns', ALL);
        and('questions', `id IN ${QUESTIONS}`);
        and('measures', `campaign_id IN ${CAMPAIGNS}`);
        for (const t of ['answers', 'asks']) and(t, `question_id IN ${QUESTIONS}`);
        and('samples', `measure_id IN (SELECT id FROM main.measures WHERE campaign_id IN ${CAMPAIGNS})`);
      }
    }
    if (alone) {
      for (const t of personal) and(t, 'user_id = viewer()');
      const mine = (kind) =>
        `SELECT name FROM main.usage_tools WHERE user_id = viewer() AND kind = '${kind}'${kind === 'skill' ? ' UNION SELECT skill FROM main.runs WHERE user_id = viewer()' : ''}`;
      and('skills_seen', `name IN (${mine('skill')})`);
      and('mcps_seen', `name IN (${mine('mcp')})`);
    }
    for (const t of new Set([...Object.keys(change), ...Object.keys(where)])) {
      const cols = [...(['campaigns', 'questions'].includes(t) ? ['rowid'] : []), ...COLUMNS.get(t)].map((c) =>
        change[t]?.[c] ? `${change[t][c](c)} AS ${c}` : c,
      );
      out[t] =
        `${t} AS NOT MATERIALIZED (SELECT ${cols.join(', ')} FROM main.${t}${where[t] ? ` WHERE ${where[t].join(' AND ')}` : ''})`;
    }
    return out;
  }
  const kinds = new Map(); // which tables → { SQL as it was written → as it is read }
  /** The same question, asked of the tables as they are now. */
  function through(sql) {
    const seen = hidden()?.reads;
    const only = one.getStore();
    if (!seen && !only) return sql;
    const [v, a, s] = seen ?? '000';
    const reads = `${v}${only ? '1' : a}${s}`;
    if (!kinds.has(reads)) {
      const [veiled, alone, some] = [...reads].map((x) => x === '1');
      kinds.set(reads, { of: tables({ veiled, alone, some }), read: new Map() });
    }
    const { of, read } = kinds.get(reads);
    let out = read.get(sql);
    if (out == null) {
      const used = /^\s*(SELECT|WITH)\b/i.test(sql)
        ? Object.keys(of).filter((t) => new RegExp(`(?<![.\\w])${t}\\b`).test(sql))
        : [];
      const lead = /^\s*WITH(\s+RECURSIVE)?\s/i.exec(sql);
      out = !used.length
        ? sql
        : lead
          ? `WITH${lead[1] ?? ''} ${used.map((t) => of[t]).join(', ')}, ${sql.slice(lead[0].length)}`
          : `WITH ${used.map((t) => of[t]).join(', ')} ${sql}`;
      if (read.size > 2000) read.clear();
      read.set(sql, out);
    }
    return out;
  }
  db.define('viewer', () => one.getStore() ?? hidden()?.id ?? ''); // with names hidden it is always who asks: refuse()
  db.define('unnamed', withoutAnyName);
  db.readThrough(through);

  // ---------- what is asked ----------

  /** Refuses what names somebody else, or a team. */
  function refuse(at, { does, address, url, body, params }) {
    const no = (why = HIDDEN) => fail(403, why);
    if (does === 'who') {
      const other = params[0] && !isMe(at, params[0]);
      if (/^GET \/api\/app\/people\/./.test(address) && other) no();
      // Whoever has a sign-in link is that person: with one of somebody who is here already, their own page would open.
      if (/^POST \/api\/app\/people\/[^/]+\/link$/.test(address) && other) {
        const p = db.get(
          'SELECT name, signed_in_at, clerk_id FROM users WHERE id = ? AND workspace_id = ?',
          params[0],
          at.ws,
        );
        if (p?.signed_in_at || p?.clerk_id)
          no(
            `Names are hidden here, and a new link would open what ${p.name} did. Show names first, or let ${p.name} make it.`,
          );
      }
      return;
    }
    if (does !== 'work') return;
    const said = (k) => [url.searchParams.get(k), body[k]].filter((v) => v != null && v !== '' && v.length !== 0);
    if ([...said('person'), ...said('whose')].some((v) => !isMe(at, v))) no();
    if (['team', 'teams', 'teamId', 'people'].some((k) => said(k).length)) no();
    const kind = url.searchParams.get('kind');
    if (['people', 'teams'].includes(kind) || (kind === 'person' && !isMe(at, url.searchParams.get('name')))) no();
    if (body.targets && body.targets.everyone !== true) no();
    if (/\/export\/members$/.test(address)) no();
    // A card is refused by itself, so the others of its page are answered.
    if (!address.endsWith('/blocks') && lines(body).some(aboutPeople)) no();
  }
  /** Every SHOW line in what is sent. */
  const lines = (v) =>
    Array.isArray(v)
      ? v.flatMap(lines)
      : v && typeof v === 'object'
        ? Object.entries(v).flatMap(([k, x]) =>
            k === 'ql' && /^\s*SHOW\b/i.test(x) ? [x] : typeof x === 'object' ? lines(x) : [],
          )
        : [];

  // ---------- what is answered ----------

  /** A row that has one of these from somebody else is about them. In every other row it is only left out who it was. */
  const ABOUT = ['id', 'name', 'personId', 'from', 'to'];
  /** What counts people, or splits by them, and the part of a sum that came from the computers of a few. */
  const GONE = new Set([
    ...['people', 'byPerson', 'person', 'uid', 'user_id', 'personId'],
    ...['team', 'teams', 'team_id', 'teamId', 'machine', 'fresh', 'freshBefore', 'freshIn'],
  ]);
  /** What people and agents wrote. */
  const WORDS = new Set([
    'text',
    'reason',
    'title',
    'note',
    'label',
    'words',
    'question',
    'ask',
    'line',
    'short',
    'by',
  ]);
  /** What is said of somebody in the list of who is here. */
  const WHO = ['id', 'name', 'email', 'role', 'created_at', 'teams', 'joined'];
  const other = (at, v) =>
    typeof v === 'string' && (v === SOMEBODY || at.others.has(v) || at.others.has(v.slice(v.indexOf(':') + 1)));

  function sieve(at, v, key = null) {
    if (typeof v === 'string') return other(at, v) ? undefined : WORDS.has(key) ? withoutNames(v) : v;
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      const out = v.map((x) => sieve(at, x, key));
      return typeof v[0] === 'object' ? out.filter((x) => x !== undefined) : out.includes(undefined) ? [] : out;
    }
    if (ABOUT.some((k) => other(at, v[k]))) return undefined;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (at.others.has(k)) continue;
      // (A yes or no is about nobody: whether there is a team at all.)
      if (GONE.has(k) && typeof x !== 'boolean' && !mine(at, x)) {
        if (Array.isArray(x)) out[k] = [];
        continue;
      }
      // Of the one who asks, a row says that it is theirs.
      if (k === 'person') {
        out[k] = typeof x === 'string' ? 'You' : { ...x, name: 'You' };
        continue;
      }
      const y = k === 'connected' && x?.cost != null ? { n: x.n, day: x.day } : sieve(at, x, k);
      if (y !== undefined) out[k] = y;
    }
    return out;
  }
  const mine = (at, v) => v === at.id || (v === at.name && !at.others.has(v)) || v?.id === at.id;
  /** The list of who is here: of the others only who they are. */
  function strip(at, v) {
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => strip(at, x));
    if (at.others.has(v.id)) return Object.fromEntries(WHO.filter((k) => k in v).map((k) => [k, v[k]]));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(at, x)]));
  }
  /** A file is read while it is sent, long after its request was answered: each piece of it behind the same veil. */
  function* carry(at, body) {
    const pieces = body[Symbol.iterator]();
    try {
      for (;;) {
        const { done, value } = veil.run(at, () => pieces.next());
        if (done) return;
        yield value;
      }
    } finally {
      pieces.return?.();
    }
  }

  return {
    /**
     * Who asks, when names are hidden where they are, or null. What names somebody else is refused here.
     * url, body and params: what was asked.
     */
    behind(req, { url, body, params }) {
      const u = asker(req, url.pathname);
      if (!u?.names_hidden_at) return null;
      const address = `${req.method} ${url.pathname}`;
      const does = doesOf(address);
      if (!does) fail(403, HIDDEN);
      const people = db.all('SELECT id, name FROM users WHERE workspace_id = ? AND id <> ?', u.workspace_id, u.id);
      const at = {
        ...{ id: u.id, name: u.name, email: u.email, ws: u.workspace_id, does },
        others: new Set(people.map((p) => p.id)),
        names: namesIn(people),
        parts: partsIn(people),
      };
      veil.run(at, () => refuse(at, { does, address, url, body, params }));
      if (does === 'own') return at;
      // Only what is about the work is read behind the veil. Who is here is read as it is, but for the figures.
      const few = alone(u);
      const veiled = does === 'work';
      if (veiled || req.method === 'GET') at.reads = [veiled, few, veiled && some(u.workspace_id)].map(Number).join('');
      return Object.assign(at, { alone: few });
    },
    /** Answers a request: all that is read and kept for it is read behind the veil of who asks (null where names are shown). */
    veiled: (at, fn) => veil.run(at, fn),
    /** What of an answer goes out. */
    shown(at, result) {
      if (!at || at.does === 'own') return result;
      if (result instanceof FileOut) return Object.assign(result, { body: carry(at, result.body) });
      if (at.does === 'who') return at.reads ? strip(at, result) : result;
      return sieve(at, result);
    },
  };
}
