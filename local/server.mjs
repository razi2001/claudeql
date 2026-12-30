// The server of the local version: the same app as a team's (server/app.mjs), behind a gate that lets in one browser of one person.
// It listens on 127.0.0.1 only, answers to no other name (DNS rebinding), and asks for a key: a random secret that comes in the first
// address, becomes a cookie the page cannot read, and leaves the address bar.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { config } from '../plugin/lib/client.mjs';
import { NAME, COMMAND, SKILL, HOST_URL, START_URL } from './names.mjs';
import { doorOf } from './door.mjs';
import { keepHistory } from './history.mjs';
import { sayRunning, sayStopped } from './home.mjs';

const WEB = path.join(import.meta.dirname, '..', 'web');
/** The page may talk to this server and to nobody else. */
const CSP =
  "default-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";
/** One that nobody looks at stops after this long, when no terminal holds it. */
const IDLE_MS = 30 * 60000;
/** While somebody looks, what is new is read this often. */
const AGAIN_MS = 5 * 60000;
/** While there is no session yet, the first one is looked for this often: it shows by itself. */
const FIRST_MS = 4000;
/** Headers of every answer. The app's own files bring theirs. */
const HEADERS = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
};
/** The server the plugin of this computer sends to, once it is connected to one: its address, else null. */
const teamOf = () => {
  const url = config()?.url;
  return URL.canParse(url) ? url : null;
};
const secret = () => crypto.randomBytes(24).toString('base64url');
/** Whether two secrets are the same, in a time that tells nothing about them. */
const same = (a, b) => {
  const [x, y] = [a, b].map((v) =>
    crypto
      .createHash('sha256')
      .update(String(v ?? ''))
      .digest(),
  );
  return crypto.timingSafeEqual(x, y);
};

/** What a person alone can use. The rest of the app (accounts, teams, campaigns, machines) is not there. */
export function allowed(method, p) {
  if (method === 'GET')
    return (
      p === '/api/auth/state' ||
      (p.startsWith('/api/app/') &&
        !/^\/api\/app\/(invite|teams|questions|insights|problems|themes|changes|items|ask-cost)(\/|$)/.test(p))
    );
  return (
    (method === 'POST' && /^\/api\/app\/(query|blocks|boards(\/[^/]+(\/delete)?)?|mcp-names)$/.test(p)) ||
    ((method === 'PATCH' || method === 'DELETE') && /^\/api\/app\/followups\/[^/]+$/.test(p))
  );
}

/** Listens on the port asked for, or on the next one that is free. */
async function listen(server, port) {
  for (let i = 0; i <= 20; i += 1) {
    const p = i === 20 || port + i > 65535 ? 0 : port + i;
    const ok = await new Promise((resolve, reject) => {
      const bad = (e) => {
        server.off('listening', good);
        if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve(false);
        else reject(e);
      };
      const good = () => {
        server.off('error', bad);
        resolve(true);
      };
      server.once('error', bad);
      server.once('listening', good);
      server.listen({ port: p, host: '127.0.0.1', exclusive: true });
    });
    if (ok) return server.address().port;
  }
  throw new Error('no free port');
}

/** The page for a browser that has no key: how one opens ClaudeQL. */
const LOCKED = [
  '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  `<title>${NAME}</title><script src="/theme.js"></script><link rel="icon" href="/icon.svg">`,
  '<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/css/local.css"></head>',
  `<body><main class="solo lc-solo"><b>Open ${NAME} from Claude Code or a terminal</b>`,
  `<p>Type <code>${SKILL}</code> in Claude Code, or run <code>${COMMAND}</code>.</p></main></body></html>`,
].join('');

const send = (res, status, type, body, more = {}) => {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', ...more });
  res.end(body);
};
const json = (res, status, v) => send(res, status, 'application/json', JSON.stringify(v));

/** Whether a person opens a page: typed its address, or followed a link. */
const navigates = (req) =>
  req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';

/** A browser says where a request comes from: another site, or another program's page on this computer, gets nothing. */
function fromElsewhere(req, host) {
  const { origin, 'sec-fetch-site': site } = req.headers;
  if (origin && origin !== `http://${host}`) return true;
  return Boolean(site) && !['same-origin', 'none'].includes(site) && !navigates(req);
}

/** The one person of this version, in one workspace, both made at the first start: { user, session }, where session is their cookie. */
function onePerson(app) {
  const { db } = app;
  const uid =
    db.get('SELECT id FROM users LIMIT 1')?.id ??
    db.tx(() => {
      const id = app.createWorkspace('This computer', 'You');
      db.run('DELETE FROM questions');
      db.run('DELETE FROM measures');
      db.run('DELETE FROM campaigns'); // the starter campaign is for agents that can be asked
      return id;
    });
  const user = db.get('SELECT * FROM users WHERE id = ?', uid);
  db.run('DELETE FROM web_sessions');
  let session = '';
  const res = {
    setHeader: (k, v) => {
      session = v.split(';')[0];
    },
  };
  app.startSession(res, uid);
  return { user, session };
}

/** The key of the browser. It stays from one start to the next, so a page that was left open goes on working. */
function browserKey(db) {
  db.run('CREATE TABLE IF NOT EXISTS local_key (k TEXT PRIMARY KEY)');
  const kept = db.get('SELECT k FROM local_key')?.k;
  if (kept) return kept;
  const made = secret();
  db.run('INSERT INTO local_key VALUES (?)', made);
  return made;
}

/**
 * Starts the server on the port asked for, or on the next one that is free, and the reading of the history.
 * home: where it keeps what it read; claude: where Claude Code keeps its history; background: no terminal holds it, so it stops by itself.
 */
export async function startLocal({ home, claude, port, days, version, build, background = false }) {
  let handler = (req, res) => {
    res.writeHead(503);
    res.end();
  };
  const server = http.createServer((req, res) => handler(req, res));
  const at = await listen(server, port);
  const origin = `http://127.0.0.1:${at}`;
  let app;
  try {
    app = createApp({ dbFile: path.join(home, 'history.db'), origin, webDir: WEB, usageDays: 100 });
  } catch (e) {
    server.close();
    sayStopped(home);
    throw /malformed|not a database/i.test(e.message)
      ? new Error(`what it keeps in ${home} cannot be read. Run ${COMMAND} --reset.`)
      : e;
  }
  const { db } = app;

  const { user, session } = onePerson(app);
  const browser = browserKey(db);
  const COOKIE = `cq_local_${at}`; // cookies do not know ports: another program on this computer has its own
  /** In the address one pastes, and in run.json for the next start of the command. A new one at each start. */
  const key = secret();
  /** Keys that work one time, for the browser the command opens: others on the computer can see the address a program is started with. */
  const once = new Set();
  const onceUrl = () => {
    const k = secret();
    once.add(k);
    setTimeout(() => once.delete(k), 120000).unref();
    return `${origin}/?key=${k}`;
  };
  const url = `${origin}/?key=${key}`;
  const door = doorOf(at);
  /**
   * What only the page knows, behind the # of its first address (web/local.mjs). The browser gives the cookie to every port of this computer,
   * so another program here can have it: without this one it gets no word, and connects nothing.
   */
  const own = secret();

  const history = keepHistory({ app, home, claude, user, days });
  const out = { port: at, url, freshUrl: onceUrl, onIdle: () => {}, history, close: null };
  let seen = Date.now();
  let read = 0;
  const again = () => {
    read = Date.now();
    return history.read();
  };

  const index = fs
    .readFileSync(path.join(WEB, 'index.html'), 'utf8')
    .replace('<html lang="en">', '<html lang="en" data-local>')
    .replace('</head>', '  <link rel="stylesheet" href="/css/local.css">\n</head>');
  /** While the history is read for the first time a page may show a part of it: it is told so (web/local-home.mjs). */
  const partly = () => {
    const s = history.status();
    return s.first && s.reading;
  };
  /** The next start of the command asks this, with the key of run.json: a header no other site can send. */
  const answerCommand = (req, res, p) => {
    if (req.method !== 'POST' || !same(req.headers['x-local-key'], key)) return json(res, 403, { error: 'Not here' });
    if (p === '/local/stop') {
      json(res, 200, {});
      setTimeout(() => out.onIdle(), 50);
      return undefined;
    }
    seen = Date.now();
    if (Date.now() - read > 10000) again();
    return json(res, 200, { url, once: onceUrl(), build, background });
  };

  /** Whether the browser that asks has the key, in its cookie. */
  const hasKey = (req) =>
    String(req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim())
      .some((c) => c.startsWith(`${COOKIE}=`) && same(c.slice(COOKIE.length + 1), browser));

  /** The page, for the browser with the key, or a file of the app: those hold nothing of the person. */
  const answerFile = (req, res, { pathname: p, search }) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Not here' });
    let file = null;
    try {
      file = path.resolve(WEB, `.${decodeURIComponent(p)}`);
    } catch {
      return json(res, 400, { error: 'Not an address' });
    }
    if (p === '/' || p === '/index.html') {
      if (hasKey(req))
        return send(res, 200, 'text/html', partly() ? index.replace('data-local', 'data-local="first"') : index);
      // A page from another site that leads here comes without the cookie (SameSite=Strict): it loads once more from here, with it.
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        const here = `/${search.replaceAll('&', '&amp;')}`; // an address never has a quote or a < in it
        return send(res, 200, 'text/html', `<!DOCTYPE html><meta http-equiv="refresh" content="0;url=${here}">`);
      }
      return send(res, 401, 'text/html', LOCKED);
    }
    if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return json(res, 404, { error: 'Not found' });
    return app.handle(req, res);
  };

  /** What the page asks about the reading of the history. */
  const answerStatus = (res) => {
    if (Date.now() - read > (history.status().empty ? FIRST_MS : AGAIN_MS)) again();
    return json(res, 200, {
      ...history.status(),
      days,
      version,
      claude,
      home,
      command: COMMAND,
      skill: SKILL,
      name: NAME,
      team: teamOf(),
      host: HOST_URL,
    });
  };

  handler = async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${at}` && host !== `localhost:${at}`) return json(res, 403, { error: 'Not here' });
    if (fromElsewhere(req, host)) return json(res, 403, { error: 'Not here' });
    let u;
    try {
      u = new URL(req.url, origin);
    } catch {
      return json(res, 400, { error: 'Not an address' });
    }
    const p = u.pathname;
    if (p === '/local/hello' || p === '/local/stop') return answerCommand(req, res, p);
    if (host.startsWith('localhost') && navigates(req))
      return send(res, 302, 'text/plain', '', { location: origin + req.url }); // one name, one cookie

    // A key in the address becomes the cookie, and leaves the address bar.
    const given = u.searchParams.get('key');
    if (p === '/' && given != null && req.method === 'GET' && (same(given, key) || once.delete(given)))
      return send(res, 302, 'text/plain', '', {
        location: `/#own=${own}`,
        'set-cookie': `${COOKIE}=${browser}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
      });

    if (!p.startsWith('/api/') && !p.startsWith('/local/')) return answerFile(req, res, u);
    if (!hasKey(req)) return json(res, 401, { error: `Open ${NAME} again` });
    seen = Date.now();
    if (p === '/local/status' && req.method === 'GET') return answerStatus(res);
    if (p === '/local/read' && req.method === 'POST' && req.headers['x-claudeql'] === '1') {
      again();
      return json(res, 200, {});
    }
    if (p === '/local/start' && req.method === 'GET')
      return send(res, 302, 'text/plain', '', {
        location: same(u.searchParams.get('own'), own) ? door.start() : START_URL, // without it: the page with the command
      });
    if (p === '/local/connect' && req.method === 'POST' && req.headers['x-claudeql'] === '1')
      return json(res, 200, await door.connect(u.searchParams.get('connect'), u.searchParams.get('word')));
    if (!allowed(req.method, p)) return json(res, 404, { error: 'Not found' });
    req.headers.cookie = session;
    return app.handle(req, res);
  };

  sayRunning(home, { port: at, key });
  again();
  let gone = 0;
  const idle = background
    ? setInterval(() => {
        const unused = Date.now() - seen > (Number(process.env.CLAUDEQL_LOCAL_IDLE_MS) || IDLE_MS);
        // The plugin was removed, and the app with it: it ends, so that what it read can be deleted too (Windows keeps a file that is open).
        // An update takes the app away as well, for a moment: gone is what is not there twice in a row.
        gone = fs.existsSync(WEB) ? 0 : gone + 1;
        if (gone > 1 || (unused && !history.status().reading)) out.onIdle();
      }, 500)
    : null;
  out.close = async () => {
    clearInterval(idle);
    sayStopped(home);
    await history.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    db.close();
  };
  return out;
}
