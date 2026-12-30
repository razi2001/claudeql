// Puts the server together: the addresses the web app and the plugin talk to, the files of the web app, and the way one request goes.
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { openDb } from './db.mjs';
import { isPublicMail } from './mail.mjs';
import { FileOut, HttpError, fail } from './http.mjs';
import { access, takesDays } from './access.mjs';
import { asOnly, eyes, hiddenNames, takesWhose } from './hidden.mjs';
import { mcpNames } from './mcp-names.mjs';
import { campaignStore } from './campaign-store.mjs';
import { boardStore } from './board-store.mjs';
import { webFiles, zips } from './web-files.mjs';
import { forget } from './forget.mjs';
import { turns, askerOf } from './turns.mjs';
import { keptAnswers, isShared, changes } from './kept.mjs';
import { cleanup } from './cleanup.mjs';
import { authRoutes } from './routes/auth.mjs';
import { linkRoutes } from './routes/links.mjs';
import { peopleRoutes } from './routes/people.mjs';
import { connectRoutes } from './routes/connect.mjs';
import { workspaceRoutes } from './routes/workspace.mjs';
import { nameRoutes } from './routes/names.mjs';
import { quietRoutes } from './routes/quiet.mjs';
import { homeRoutes } from './routes/home.mjs';
import { browseRoutes } from './routes/browse.mjs';
import { usageRoutes } from './routes/usage.mjs';
import { boardRoutes } from './routes/boards.mjs';
import { campaignRoutes } from './routes/campaigns.mjs';
import { questionRoutes } from './routes/questions.mjs';
import { exportRoutes } from './routes/exports.mjs';
import { pluginTaskRoutes } from './routes/plugin-tasks.mjs';
import { pluginUsageRoutes } from './routes/plugin-usage.mjs';
import { telemetryRoutes } from './routes/telemetry.mjs';
import { agentRoutes } from './routes/agent.mjs';

/**
 * Every address the server answers, and the file that answers it. Each file adds its own with on(method, address, answer);
 * no two files answer the same one.
 */
const ROUTES = [
  // The web app, signed in.
  authRoutes, // /api/auth/...
  linkRoutes, // /api/auth/link, /api/app/invite/link, people/:id/link: a server without Clerk
  peopleRoutes, // /api/app/teams, people, invite, connections
  connectRoutes, // /api/app/connect and pulse, /api/connect, /api/v1/connected and disconnect
  nameRoutes, // /api/app/names: hiding them, and showing them again
  quietRoutes, // /api/app/my-questions: no questions for me
  workspaceRoutes, // /api/app/me, workspace, skills, mcp-names
  homeRoutes, // /api/app/start, home, find, orbit, world, said
  browseRoutes, // /api/app/browse, tool, related
  usageRoutes, // /api/app/usage, savings, cuts, routines, context, runs
  boardRoutes, // /api/app/boards, blocks, query, followups
  campaignRoutes, // /api/app/campaigns, items
  questionRoutes, // /api/app/questions, insights, problems, themes, changes, ask-cost
  exportRoutes, // /api/app/export, and .../export of a question, a measure or a campaign
  // The plugin, with the token of a machine.
  pluginTaskRoutes, // /api/v1/rules, questions, asked, answers, routines
  pluginUsageRoutes, // /api/v1/usage
  telemetryRoutes, // /api/otel/...
  agentRoutes, // /api/v1/context, query, runs, boards, followups, campaigns, ready
];

/**
 * The app for one database: { handle(req, res), db, ... }. index.mjs, the version for one person (local/) and the live demo (demo/)
 * each put it behind their own http server.
 *
 * dbFile: the database, or ':memory:'. origin: the address people open; apiUrl: another one, for the plugins alone. pluginDir: where
 * the command that connects a computer finds the plugin. usageDays: how far back usage is taken. readOnly: nothing is written down,
 * as for the live demo. mostWaiting: how many large sends may wait at once, and mostHeld: how many bytes all requests together. random and slowAnswer are there for the tests.
 *
 * How people sign in: with Clerk when there is a key for it; else with links when signIn is 'link' (links.mjs); else not at all, as for the
 * local version and the live demo. Invites, join links and workspaces for everybody are Clerk's: with links the owner lets each person in.
 */
export function createApp({
  dbFile,
  origin,
  apiUrl = null,
  clerk = null,
  clerkApi = null,
  signIn = null,
  ownerCommand = 'npm run owner-link',
  devLogin = false,
  openSignup = false,
  invites = false,
  webDir,
  pluginDir = null,
  usageDays = 45,
  random = Math.random,
  readOnly = false,
  mostWaiting = 300,
  mostHeld = MOST_HELD,
  slowAnswer = undefined,
}) {
  const db = openDb(dbFile, { readOnly });
  // A mailbox anyone can open is no company: a workspace that took one for its own gives it back. Its people and data stay.
  if (!readOnly)
    for (const { domain } of db.all('SELECT domain FROM workspace_domains'))
      if (isPublicMail(domain)) db.run('DELETE FROM workspace_domains WHERE domain = ?', domain);
  const secure = origin.startsWith('https://');
  const apiHost = apiUrl && new URL(apiUrl).host !== new URL(origin).host ? new URL(apiUrl).hostname : null;

  const routes = [];
  const on = (method, pattern, handler, { heavy = false } = {}) =>
    routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler, heavy });

  // What the parts share. Each takes what it needs from here and adds what it makes for the ones after it.
  const kept = keptAnswers(slowAnswer);
  const links = !clerk && signIn === 'link';
  const app = {
    origin,
    apiUrl,
    clerk,
    clerkApi,
    signIn: clerk ? 'clerk' : links ? 'link' : null,
    ownerCommand: links ? ownerCommand : undefined,
    devLogin,
    openSignup: openSignup && !links,
    invites: invites && !links,
    webDir,
    pluginDir,
    usageDays,
    random,
    readOnly,
    db,
    secure,
    on,
    kept,
  };
  for (const part of [access, hiddenNames, mcpNames, campaignStore, boardStore, webFiles, forget, cleanup, ...ROUTES])
    Object.assign(app, part(app));
  const {
    startSession,
    clock,
    standOn,
    createWorkspace,
    HEADERS,
    serveStatic,
    tidy,
    sweep,
    currentUser,
    requireToken,
    behind,
    veiled,
    shown,
  } = app;

  // Campaigns stop at their goal by themselves: one that had it before they did stops now.
  if (!readOnly)
    for (const c of db.all('SELECT id, workspace_id FROM campaigns WHERE active = 1 AND goal > 0'))
      app.stopAtGoal(c.workspace_id, [c.id]);

  const turn = turns();
  const myTurn = oneAtATime(mostWaiting);
  const held = { bytes: 0, most: mostHeld };

  /** The route of a request and what its address names, or a 404. */
  function routeOf(method, pathname) {
    const route = routes.find((r) => r.method === method && r.pattern.test(pathname));
    if (!route) fail(404, 'Not found');
    const params = pathname
      .match(route.pattern)
      .slice(1)
      .map((p) => {
        try {
          return decodeURIComponent(p);
        } catch {
          return fail(400, 'Not an address');
        }
      });
    return { route, params };
  }

  async function handle(req, res) {
    try {
      for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
      let url;
      try {
        url = new URL(req.url, origin);
      } catch {
        fail(400, 'Not an address');
      }
      if (!url.pathname.startsWith('/api/')) {
        // The address agents talk to serves the API only: the web app lives on the other one, and a browser that opens this one goes there.
        if (apiHost && String(req.headers.host ?? '').split(':')[0] === apiHost) {
          if (url.pathname !== '/') fail(404, 'Not found');
          res.writeHead(302, { location: origin });
          res.end();
          return undefined;
        }
        return serveStatic(req, url, res);
      }
      const { route, params } = routeOf(req.method, url.pathname);
      const body = await readBody(req, held, route.heavy && myTurn);
      if (!route.heavy && !readOnly) await turn(askerOf(req)); // the live demo, which is read only, has its own rules (demo/server.mjs)
      // Where names are hidden, all that is read for a request is read behind the veil of who asks (hidden.mjs).
      const at = behind(req, { url, body, params });
      return await veiled(at, async () => {
        clock.zone = zoneOf(req);
        clock.week = null;
        const named = (k) => url.searchParams.get(k) ?? body[k];
        const week = takesDays(req.method, url.pathname) && (named('week') ?? named('month'));
        url.searchParams.delete('week');
        url.searchParams.delete('month');

        // An answer that is the same for a whole workspace is kept for a moment (kept.mjs), until something is changed there.
        const shared = !readOnly && req.method === 'GET' && isShared(url.pathname);
        const change = !readOnly && changes(req.method, url.pathname);
        const asker = url.pathname.startsWith('/api/app/') ? currentUser : requireToken;
        const ws = shared || change || week ? asker(req)?.workspace_id : null;
        if (ws && week) standOn(ws, url, week); // it writes the week into the address, so the key below has it
        const key = ws && shared ? `${eyes()} ${ws} ${clock.zone} ${url.pathname}?${url.searchParams}` : null;
        const had = key && kept.get(key);
        // whose=<id>: the same answer, made of the rows of this person alone.
        const whose = takesWhose(url.pathname) ? named('whose') : null;
        if (
          whose &&
          !db.get(
            'SELECT 1 AS x FROM users WHERE id = ? AND workspace_id = ?',
            String(whose),
            asker(req)?.workspace_id ?? '',
          )
        )
          fail(404, 'This person is not here');
        const began = performance.now();
        const answered = () => route.handler({ req, res, url, body, params });
        const result = had ? null : shown(at, await asOnly(whose && String(whose), answered));
        if (ws && change) kept.forget(ws);
        if (result instanceof FileOut) return sendFile(res, result);
        const answer = had ?? { ws, raw: Buffer.from(JSON.stringify(result)), zip: null };
        if (key && !had) kept.put(key, performance.now() - began, answer); // before it is gzipped: the next one who asks is there already
        return sendJson(req, res, answer);
      });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: status === 500 ? 'Server error' : e.message }));
    }
  }

  /** Every address the server answers: ['GET', '/api/app/usage'], a part that changes as ([^/]+). */
  const addresses = routes.map((r) => [r.method, r.pattern.source.replaceAll('\\/', '/').slice(1, -1)]);
  return { handle, db, signIn: app.signIn, tidy, sweep, createWorkspace, startSession, addresses };
}

// ---------- one request ----------

/** What a request may weigh, in bytes: as it comes, and after it is unzipped. */
const MOST_BODY = 1024 * 1024;
const MOST_UNZIPPED = 4 * 1024 * 1024;
/** What the bodies that are read or wait for their turn weigh together: the server has 256 MB for everything. Who comes then sends it again later. */
const MOST_HELD = 48 * 1024 * 1024;
const BUSY = 'Many computers are sending right now. Try again in a few minutes.';
/** An answer from this size on, in bytes, is gzipped for whoever can read that. */
const ZIP_FROM = 4096;
const gzip = promisify(zlib.gzip);

/** A computer's month of usage is a lot of work in one piece: one send at a time, and whoever opens a page goes in between. */
function oneAtATime(mostWaiting) {
  let waiting = 0;
  let last = Promise.resolve();
  return async (req) => {
    if (waiting >= mostWaiting) fail(503, BUSY);
    waiting += 1;
    last = last.then(
      () =>
        new Promise((r) => {
          setImmediate(r);
        }),
    );
    try {
      await last;
    } finally {
      waiting -= 1;
    }
    if (req.socket?.destroyed) fail(408, 'Gone'); // it stopped waiting, and will send all of it another time
  };
}

/**
 * The body of a request, as an object. It waits for its turn before it is read as JSON: a text that waits is small, what it holds is not.
 */
async function readBody(req, held, turn) {
  if (req.method === 'GET') return {};
  let size = 0; // of what is kept
  let came = 0;
  const chunks = [];
  let full = false;
  try {
    for await (const c of req) {
      came += c.length;
      if (came > MOST_BODY) fail(413, 'Request too large');
      full ||= held.bytes + c.length > held.most;
      // One that does not fit is read to its end all the same, and let go: an answer in the middle of it leaves the connection stuck.
      if (full) continue;
      size += c.length;
      held.bytes += c.length;
      chunks.push(c);
    }
    if (full) fail(503, BUSY);
    if (turn) await turn(req);
  } finally {
    held.bytes -= size;
  }
  if (!chunks.length) return {};
  let buf = Buffer.concat(chunks);
  if (req.headers['content-encoding'] === 'gzip') {
    try {
      buf = zlib.gunzipSync(buf, { maxOutputLength: MOST_UNZIPPED });
    } catch {
      fail(400, 'Body is not valid gzip');
    }
  }
  let body;
  try {
    body = JSON.parse(buf.toString('utf8'));
  } catch {
    fail(400, 'Body must be JSON');
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : fail(400, 'Body must be a JSON object');
}

/** The minutes ahead of UTC of whoever asks, which a browser sends with each call, or null. */
function zoneOf(req) {
  const said = req.headers['x-claudeql-tz'] ?? '';
  return /^-?\d{1,3}$/.test(said) && Math.abs(Number(said)) <= 900 ? Number(said) : null;
}

/** The pieces of a file, put together to 64 KB at a time. */
function* inBlocks(pieces) {
  let block = '';
  for (const p of pieces) {
    block += p;
    if (block.length > 65536) {
      yield block;
      block = '';
    }
  }
  if (block) yield block;
}

/** Sends a download. Its first block is made before anything is said, so what cannot be read is an error and not half a file. */
async function sendFile(res, file) {
  const blocks = inBlocks(file.body);
  const first = blocks.next();
  function* all() {
    if (!first.done) {
      yield first.value;
      yield* blocks;
    }
  }
  res.writeHead(200, {
    'content-type': `${file.type}; charset=utf-8`,
    'content-disposition': `attachment; filename="${file.name}"`,
    'cache-control': 'no-store',
  });
  await pipeline(Readable.from(all()), res).catch((e) => {
    if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(e);
  });
}

/** Sends JSON. answer: { raw, zip }, where zip is a promise of the same gzipped: made once, and kept with the answer. */
async function sendJson(req, res, answer) {
  const zipped = answer.raw.length > ZIP_FROM && zips(req);
  if (zipped) answer.zip ??= gzip(answer.raw, { level: 5 });
  const out = zipped ? await answer.zip : answer.raw;
  res.writeHead(200, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    vary: 'accept-encoding',
    ...(zipped ? { 'content-encoding': 'gzip' } : {}),
  });
  res.end(out);
}
