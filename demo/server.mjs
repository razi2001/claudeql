// The live demo: the app itself on a made-up company, open to anybody. Nothing in it can be changed, and nothing is kept about who looks:
// no account, no cookie, no log.
//   npm run live        http://localhost:4350
// Every visitor is the same guest, so an answer is the same for everybody: it is worked out once and kept until the company is made
// again, every hour, so that its days always end today. docs/live-demo.md says how to put it on a host.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createApp } from '../server/app.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const WEB = path.join(ROOT, 'web');
/** What the demo has of its own, beside the files of the app: the story, and the picture a chat or a feed shows of the link. */
const OWN = {
  'first.js': 'text/javascript; charset=utf-8',
  'story.mjs': 'text/javascript; charset=utf-8',
  'story.css': 'text/css; charset=utf-8',
  'card.png': 'image/png',
};
/** The routine and the campaign the story is about (story.mjs). Every figure it says comes out of the answers the pages get. */
const STORY = { routine: 'nightly-review', campaign: 'anything new to review?' };

/** What a visitor may read, below /api/app/. Whatever is not here is refused: writing, tokens, invites, the agents' own API. */
const READS = [
  'me|workspace|start|home|find|orbit|world|weeks|months|said',
  'usage|savings|cuts|routines|context|runs|browse|tool|related|skills',
  'people|boards|followups|campaigns|questions|insights|problems|changes|ask-cost|ask-pace',
  '(people|teams|boards|campaigns|items|themes)/[\\w-]+',
  'questions/[\\w-]+/results',
  'runs/[\\w:%-]+',
];
const MAY_READ = new RegExp(`^/api/app/(${READS.join('|')})$`);
/** The questions about the numbers that a page sends as a POST. */
const MAY_ASK = new Set(['/api/app/query', '/api/app/blocks']);
const NO = 'This is a demo: nothing in it can be changed.';
const MAX_BODY = 8 * 1024;
/** How many answers are kept, and what they may weigh. */
const MAX_KEPT = 600;
const MAX_KEPT_BYTES = 16 * 1024 * 1024;
/**
 * What a visitor may let the server work out, and all of them together: `most` milliseconds of work at once, and `refill` more with every
 * millisecond after. Looking at the whole app once is about 1200, and what is kept already costs nothing. A small shared machine has a
 * sixteenth of a processor for good and a whole one for a while: all visitors together get less than that.
 */
const VISITOR = { most: 3000, refill: 0.05 };
const EVERYBODY = { most: 12000, refill: 0.05 };
/** How many visitors' purses are held at once. */
const MAX_PURSES = 20000;
/** An answer is the same for everybody: a page may keep it for a moment, and whatever stands in front for a minute. */
const FRESH = 'public, max-age=20, s-maxage=60';
/** What every visitor asks first, beside what the story is read from: it is there before the first one comes. */
const FIRST = [
  'me',
  'boards',
  'weeks',
  'start',
  'people?days=30',
  'cuts?days=30',
  `runs?routine=${STORY.routine}&days=30&limit=24`,
];
const CSP =
  "default-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * The demo as a request handler: { handle(req, res), make() the company again, story() that is told, close() }.
 * o: { origin, dir (its databases), start (the address of "Start free", '' to leave it out), repo (of "Host it yourself"), who (the header in
 *      which the proxy says who asks; without a proxy it stays empty, as anybody can write a header), log }
 */
export async function createDemo({
  origin,
  dir = path.join(os.tmpdir(), 'claudeql-demo'),
  start = '',
  repo = '',
  who = '',
  log = console.error,
}) {
  const HEADERS = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    vary: 'accept-encoding',
    ...(origin.startsWith('https:') ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };

  // ---------- the company, made again every hour ----------

  // The company that answers, and the one it replaced: a page that is open may still ask for a session of that one.
  // { app, cookie, kept: its answers, bytes: what they weigh, first: the names of those that stay, story, page, turn, name }
  let live = null;
  let last = null;
  let making = null;

  /** Makes the company so that it ends now. The one before answers until this one is ready. */
  function make() {
    making ??= renew().finally(() => {
      making = null;
    });
    return making;
  }
  async function renew() {
    const turn = turnOf();
    fs.mkdirSync(dir, { recursive: true });
    const name = `demo-${Date.now()}`;
    const file = path.join(dir, `${name}.db`);
    await writeCompany(file);
    const cookie = signGuestIn(file, origin);
    const next = {
      app: createApp({ dbFile: file, origin, webDir: WEB, readOnly: true }),
      cookie,
      kept: new Map(),
      bytes: 0,
      turn,
      name,
    };
    const read = async (q) => JSON.parse((await work(next, 'GET', tidy(new URL(`/api/app/${q}`, origin)), '')).raw);
    next.story = { ...(await storyOf(read)), start, repo };
    next.page = squeeze(pageOf(next.story, origin));
    for (const q of FIRST) await read(q);
    next.first = new Set(next.kept.keys());
    const old = last;
    last = live;
    live = next;
    closeCompany(old);
    for (const f of fs.readdirSync(dir))
      if (/^demo-\d+\.db/.test(f) && ![live, last].some((x) => x && f.startsWith(x.name)))
        try {
          fs.rmSync(path.join(dir, f));
        } catch {
          /* the next time */
        }
  }

  // ---------- answers ----------

  /** The same question has one name, whatever the order of its words. */
  const tidy = (url) => {
    url.searchParams.sort();
    return url;
  };
  const keyOf = (method, url, body) =>
    crypto.createHash('sha256').update(`${method} ${url.pathname}?${url.searchParams} ${body}`).digest('base64url');

  /** Works out one answer and keeps it: { status, type, etag, raw, br, gz }. */
  async function work(at, method, url, body) {
    const r = await inside(at.app, {
      method,
      url: `${url.pathname}?${url.searchParams}`,
      headers: { cookie: at.cookie, 'x-claudeql': '1' },
      body,
    });
    if (r.status === 200 && url.pathname === '/api/app/me') {
      // Nothing to set up, and nothing about the server. still: nothing new comes in, so the page does not ask for it (web/api.mjs).
      const me = JSON.parse(r.body);
      const setup = { ...me.setup, origin, pluginDir: null, connected: 1, called: true, usage: true };
      r.body = JSON.stringify({ ...me, still: true, canInvite: false, setup });
    }
    const hit = { status: r.status, type: r.headers['content-type'] ?? 'application/json', ...squeeze(r.body) };
    if (r.status >= 500) return hit;
    at.kept.set(keyOf(method, url, body), hit);
    at.bytes += hit.size;
    // The oldest go first, but never what every visitor asks.
    for (const [k, v] of at.kept) {
      if (at.kept.size <= MAX_KEPT && at.bytes <= MAX_KEPT_BYTES) break;
      if (at.first?.has(k)) continue;
      at.kept.delete(k);
      at.bytes -= v.size;
    }
    return hit;
  }

  const purse = purses();
  /** Works out one more answer for this visitor, or null when that is enough for the moment. */
  async function fresh(req, at, url, body) {
    const visitor = String((who && req.headers[who]) || req.socket?.remoteAddress);
    const began = performance.now();
    if (purse.empty(visitor, began)) return null;
    const hit = await work(at, req.method, url, body);
    purse.pay(visitor, began, performance.now() - began);
    return hit;
  }

  const say = (res, status, data, more = {}) => {
    res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...more });
    res.end(JSON.stringify(data));
  };
  /** Sends what is kept, as small as whoever asks can take it. */
  function give(req, res, status, head, hit) {
    const takes = String(req.headers['accept-encoding'] ?? '');
    const how = hit.br && /\bbr\b/.test(takes) ? 'br' : hit.gz && /\bgzip\b/.test(takes) ? 'gzip' : '';
    const known =
      status === 200 &&
      String(req.headers['if-none-match'] ?? '')
        .split(',')
        .some((t) => t.trim() === hit.etag);
    res.writeHead(known ? 304 : status, {
      ...HEADERS,
      ...head,
      etag: hit.etag,
      ...(how && !known ? { 'content-encoding': how } : {}),
    });
    res.end(known || req.method === 'HEAD' ? undefined : how === 'br' ? hit.br : how ? hit.gz : hit.raw);
  }

  async function api(req, res, url) {
    const get = req.method === 'GET';
    if (get && url.pathname === '/api/auth/state')
      return say(
        res,
        200,
        { signedIn: true, canCreateWorkspace: false, devLogin: false, clerk: null },
        { 'cache-control': FRESH },
      );
    if (get && url.pathname === '/api/demo/ok') return say(res, 200, { ok: true, made: live.turn }); // for the host's check
    if (!(get ? MAY_READ.test(url.pathname) : req.method === 'POST' && MAY_ASK.has(url.pathname)))
      return say(res, 403, { error: NO });
    const body = get ? '' : await bodyOf(req);
    if (body === null) return say(res, 413, { error: 'Request too large' }, { connection: 'close' });
    tidy(url);
    const key = keyOf(req.method, url, body);
    let hit = live.kept.get(key) ?? (await fresh(req, live, url, body));
    if (!hit) return say(res, 429, { error: 'One moment, then try again.' }, { 'retry-after': '3' });
    if (hit.status === 404 && last) hit = last.kept.get(key) ?? (await fresh(req, last, url, body)) ?? hit;
    return give(
      req,
      res,
      hit.status,
      { 'content-type': hit.type, 'cache-control': get && hit.status === 200 ? FRESH : 'no-store' },
      hit,
    );
  }

  // ---------- pages ----------

  /** The files of the app, by name. No other address reaches it. */
  const files = new Set(
    fs
      .readdirSync(WEB, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && f.name !== 'index.html')
      .map((f) => `/${path.relative(WEB, path.join(f.parentPath, f.name)).replaceAll('\\', '/')}`),
  );
  const own = new Map(
    Object.entries(OWN).map(([name, type]) => [
      `/demo/${name}`,
      { type, ...squeeze(fs.readFileSync(path.join(import.meta.dirname, name)), !type.startsWith('image/')) },
    ]),
  );

  async function handle(req, res) {
    try {
      let url;
      try {
        url = new URL(req.url, origin);
      } catch {
        return say(res, 400, { error: 'Not an address' });
      }
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return say(res, 405, { error: NO });
      const mine = own.get(url.pathname);
      if (mine)
        return give(
          req,
          res,
          200,
          { 'content-type': mine.type, 'cache-control': mine.br ? 'no-cache' : 'public, max-age=86400' },
          mine,
        );
      // A file of the app by its exact name, else its page.
      if (files.has(url.pathname)) {
        req.url = url.pathname;
        return live.app.handle(req, res);
      }
      return give(
        req,
        res,
        200,
        { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': CSP },
        live.page,
      );
    } catch (e) {
      if (e.code === 'ECONNRESET' || res.headersSent) return res.destroy(); // whoever asked has gone
      log(e);
      return say(res, 500, { error: 'Server error' });
    }
  }

  await make();
  const clock = setInterval(() => {
    if (turnOf() !== live.turn) make().catch(log);
  }, 20000);
  clock.unref();
  return {
    handle,
    make,
    story: () => live.story,
    close() {
      clearInterval(clock);
      closeCompany(live);
      closeCompany(last);
    },
  };
}

/** Closes the database of a company, if it is open. */
function closeCompany(company) {
  try {
    company?.app.db.close();
  } catch {
    /* closed already */
  }
}

/** Runs a request through the app without a socket: { status, headers, body }. */
const inside = (app, { method, url, headers, body = '' }) =>
  new Promise((done) => {
    const out = { status: 200, headers: {} };
    const put = (h) => {
      for (const [k, v] of Object.entries(h)) out.headers[k.toLowerCase()] = v;
    };
    app.handle(
      {
        method,
        url,
        headers,
        async *[Symbol.asyncIterator]() {
          if (body) yield Buffer.from(body);
        },
      },
      {
        headersSent: false,
        setHeader(k, v) {
          put({ [k]: v });
        },
        writeHead(s, h = {}) {
          out.status = s;
          put(h);
          this.headersSent = true;
          return this;
        },
        end(b) {
          out.body = b ?? '';
          done(out);
        },
      },
    );
  });

/**
 * Writes the made-up company into a new database, in a process of its own: its days are counted from when that one starts, and no visitor
 * waits for it. They are days of UTC, as the app's are for whoever does not say where they are.
 */
function writeCompany(file) {
  const ids = pathToFileURL(path.join(import.meta.dirname, 'ids.mjs')).href;
  const args = ['--import', ids, path.join(ROOT, 'scripts', 'demo-data.mjs'), '--db', file];
  const options = { timeout: 60000, env: { ...process.env, TZ: 'UTC' } };
  return new Promise((ok, no) =>
    execFile(process.execPath, args, options, (e, _, err) => (e ? no(new Error(err || e.message)) : ok())),
  );
}

/** Signs in the one guest that all visitors are, and gives back the cookie. From then on the database is only read. */
function signGuestIn(file, origin) {
  const app = createApp({ dbFile: file, origin, webDir: WEB });
  const guest = app.db.get('SELECT id FROM users ORDER BY created_at LIMIT 1').id;
  let cookie = '';
  const res = {
    setHeader: (_, v) => {
      cookie = v.split(';')[0];
    },
  };
  app.startSession(res, guest);
  app.db.get('PRAGMA journal_mode = DELETE'); // one plain file, with nothing beside it
  app.db.close();
  return cookie;
}

/** What the story says. read: gives one answer of the app. */
async function storyOf(read) {
  const { projects, things, totals } = await read('world?days=30');
  const it = things.find((t) => t.kind === 'routine' && t.name === STORY.routine);
  const { id: campaign } = (await read('campaigns?days=30')).campaigns.find((c) => c.name === STORY.campaign);
  const { text, data } = (await read(`campaigns/${campaign}?days=30`)).items.find((i) => i.kind === 'yes_no');
  const runs = it.more.runs.now;
  return {
    routine: STORY.routine,
    project: projects[Object.keys(it.in)[0]],
    campaign,
    total: Math.round(totals.cost.now),
    cost: Math.round(it.now),
    runs,
    nightly: Math.round((it.now / runs) * 30),
    ask: text,
    no: data.neg,
    of: data.n,
  };
}

/** The app's page with the question of the story in it, so that it is there before the app is, and what a chat or a feed shows of the link. */
function pageOf(story, origin) {
  const title = `Where did $${story.total.toLocaleString('en-US')} go?`;
  const more = 'The live demo of ClaudeQL: a made-up company, no account.';
  const about = `<title>ClaudeQL, live demo</title>
  <meta name="description" content="${more}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${more}">
  <meta property="og:image" content="${origin}/demo/card.png">
  <meta property="og:url" content="${origin}/demo">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="${origin}/demo">
  <script src="/demo/first.js"></script>`;
  const files = `  <link rel="stylesheet" href="/demo/story.css">
  <script src="/demo/story.mjs" type="module"></script>
</head>`;
  const opening = `<div class="dm-open"><h1><span>${title}</span> <span>One team, 30 days of Claude Code</span></h1></div>
  <script type="application/json" id="demo-story">${JSON.stringify(story).replaceAll('<', '\\u003c')}</script>
  <div id="app">`;
  // Each new text comes from a function: in a plain one, replace() would read "$" and a number as something else.
  return fs
    .readFileSync(path.join(WEB, 'index.html'), 'utf8')
    .replace('<html lang="en">', '<html lang="en" class="demo dm-dark">')
    .replace('<title>ClaudeQL</title>', () => about)
    .replace('</head>', () => files)
    .replace('<div id="app">', () => opening);
}

/** Who may still let the server work something out. A purse is full at first, pays for what was worked out, and fills up with time. */
function purses() {
  const held = new Map(); // whose → [milliseconds left, when]
  const left = (whose, { most, refill }, now) => {
    const [had, at] = held.get(whose) ?? [most, now];
    return Math.min(most, had + (now - at) * refill);
  };
  return {
    empty: (visitor, now) => left(visitor, VISITOR, now) <= 0 || left('', EVERYBODY, now) <= 0,
    pay(visitor, now, ms) {
      for (const [whose, size] of [
        [visitor, VISITOR],
        ['', EVERYBODY],
      ]) {
        const rest = left(whose, size, now) - ms;
        held.delete(whose); // so that it goes to the end: the first one is who came longest ago
        held.set(whose, [rest, now]);
      }
      if (held.size > MAX_PURSES) held.delete(held.keys().next().value);
    },
  };
}

/** The body of a request, or null as soon as it is too large. */
const bodyOf = (req) =>
  new Promise((ok, no) => {
    const parts = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY) parts.push(c);
      else {
        req.pause();
        ok(null);
      }
    });
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
    req.on('error', no);
  });

/** The hour the company belongs to, in UTC. It turns at a quarter past, when the run of the hour is in, and at midnight, when the days move. */
export const turnOf = (t = new Date()) => `${t.toISOString().slice(0, 10)} ${new Date(t - 15 * 60000).getUTCHours()}`;

const BR = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } };
/** What is sent, named by its content: as it is, and a text of some size also as brotli and gzip. */
function squeeze(body, zip = body.length > 900) {
  const raw = Buffer.from(body);
  const [br, gz] = zip ? [zlib.brotliCompressSync(raw, BR), zlib.gzipSync(raw)] : [null, null];
  return {
    raw,
    br,
    gz,
    size: raw.length + (br?.length ?? 0) + (gz?.length ?? 0),
    etag: `W/"${crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 22)}"`,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const env = (k) => process.env[`CLAUDEQL_${k}`];
  const PORT = Number(process.env.PORT ?? 4350);
  const origin = (env('ORIGIN') || `http://localhost:${PORT}`).replace(/\/+$/, '');
  const server = http.createServer({ connectionsCheckingInterval: 3000 });
  server.headersTimeout = 8000; // nobody holds a line open by sending slowly
  server.requestTimeout = 10000;
  server.keepAliveTimeout = 65000; // longer than proxies keep idle sockets
  const refuse = (e) => {
    fs.writeSync(
      2,
      `${e.code === 'EADDRINUSE' ? `Port ${PORT} is taken. Stop the other one, or set PORT.` : `The demo cannot listen on port ${PORT}: ${e.message}`}\n`,
    );
    process.exit(1);
  };
  // The port comes first: a second start by mistake makes no second company. Whoever asks before the company is there waits for it.
  await new Promise((ok) => {
    server.once('error', refuse).listen(PORT, env('HOST') || '127.0.0.1', ok);
  });
  server.off('error', refuse);
  const demo = createDemo({
    origin,
    dir: env('DEMO_DIR') || undefined,
    start: env('DEMO_START') ?? '',
    repo: env('DEMO_REPO') ?? 'https://github.com/razi2001/claudeql#host-it-yourself',
    who: (env('DEMO_WHO') ?? '').toLowerCase(),
  });
  server.on('request', async (req, res) => (await demo).handle(req, res));
  await demo;
  console.log(`The live demo on ${origin}`);
}
