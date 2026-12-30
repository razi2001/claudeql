// Keeps the database up to date with the Claude Code history: starts the reader thread and gives what it counted to the server, in the
// same process. Nothing goes over a network.
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { Worker } from 'node:worker_threads';
import { hashToken, now } from '../server/db.mjs';

/**
 * What the reader counts, as a number: a history that was read with a lower one is read whole once more. 2 tells apart what cost more than
 * its model's price.
 */
const READER = 2;
const MAX_RUNS = 1500;
/** The server takes 4 MB in one call. */
const MAX_BYTES = 3 * 1048576;

/** How many days there are from one to the other (YYYY-MM-DD), both counted. */
const daysIn = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

/** One call to the app inside this process: no socket, no address. Throws what the server answers when it is no success. */
export async function callApp(app, token, route, body) {
  const req = Object.assign(Readable.from([zlib.gzipSync(JSON.stringify(body), { level: 1 })]), {
    method: 'POST',
    url: route,
    headers: { authorization: `Bearer ${token}`, 'content-encoding': 'gzip' },
  });
  const res = {
    headersSent: false,
    setHeader() {},
    writeHead(status) {
      this.status = status;
      this.headersSent = true;
    },
    end(b) {
      this.body = String(b ?? '');
    },
  };
  await app.handle(req, res);
  const data = JSON.parse(res.body || '{}');
  if (res.status !== 200) throw Object.assign(new Error(data.error ?? `status ${res.status}`), { status: res.status });
  return data;
}

/** The rows in packs of whole days that fit in a call, and the runs in packs of whole sessions. */
export function packs(rows, runs, { bytes = MAX_BYTES, most = MAX_RUNS } = {}) {
  const pack = (groups, fits) => {
    const out = [];
    let cur = null;
    for (const g of groups) {
      const size = JSON.stringify(g).length;
      if (!cur || cur.size + size > bytes || !fits(cur.list.length + g.length)) out.push((cur = { size: 0, list: [] }));
      cur.size += size;
      cur.list.push(...g);
    }
    return out.map((x) => x.list);
  };
  return {
    rows: pack(Object.values(Object.groupBy(rows, (r) => r.day)), (n) => n <= 3000),
    runs: pack(Object.values(Object.groupBy(runs, (r) => r.session)), (n) => n <= most),
  };
}

/**
 * app: createApp(); claude: the Claude Code folder; home: the local folder; user: whose data it is. Answers { status(), read(), close() }.
 * status: { reading, first (nothing was read before), part (the days that are in while the rest is read, else 0), pct, at (the last read),
 * moves (goes up with every change), failed, empty (there is no work of any session yet) }.
 */
export function keepHistory({ app, home, claude, user, days, onChange = () => {} }) {
  const { db } = app;
  const root = path.join(claude, 'projects');
  db.run(
    'CREATE TABLE IF NOT EXISTS local_read (root TEXT PRIMARY KEY, day TEXT, at TEXT, days INTEGER, reader INTEGER)',
  );
  // The connection the counts come in with. Its token lives in this process only and is another one at every start.
  const token = crypto.randomBytes(24).toString('base64url');
  const label = 'This computer';
  const had = db.get('SELECT id FROM connections WHERE user_id = ?', user.id);
  if (had) db.run('UPDATE connections SET token_hash = ? WHERE id = ?', hashToken(token), had.id);
  else
    db.run(
      'INSERT INTO connections (id, workspace_id, user_id, token_hash, label, created_by, created_at) VALUES (?,?,?,?,?,?,?)',
      'con_local',
      user.workspace_id,
      user.id,
      hashToken(token),
      label,
      user.id,
      now(),
    );
  const machine = `local-${crypto.createHash('sha256').update(root).digest('hex').slice(0, 24)}`;

  const state = { reading: false, first: false, part: 0, pct: 0, at: null, moves: 0, failed: false };
  const before = () => db.get('SELECT * FROM local_read WHERE root = ?', root);
  state.at = before()?.at ?? null;
  let worker = null;
  let closed = false;

  async function take(m) {
    const p = packs(m.rows, m.runs);
    const tz = -new Date().getTimezoneOffset();
    for (let i = 0; i < Math.max(p.rows.length, p.runs.length, 1); i += 1) {
      if (closed) return;
      const rows = p.rows[i] ?? [];
      await callApp(app, token, '/api/v1/usage', {
        machine,
        shape: m.part ? 1 : 2,
        from: m.from,
        to: m.to,
        tz,
        mcp_names: m.names,
        rows,
        runs: p.runs[i] ?? [],
      });
      await new Promise((r) => setImmediate(r)); // the page's own questions go in between
    }
    // Said once, when all of it is in: the page always knows how many days its figures hold.
    state.part = m.part ? daysIn(m.from, m.to) : 0;
    if (m.rows.length || m.runs.length) state.moves += 1;
    onChange();
  }

  /** Reads what is new. Resolves when it is in. One reading at a time. */
  let now_ = null;
  const read = () =>
    (now_ ??= new Promise((resolve) => {
      const last = before();
      // The whole period: the first time, after an update of the reader, or when more days are asked than were read.
      const whole = !last || last.reader !== READER || last.days < days;
      Object.assign(state, { reading: true, first: !last, pct: 0, failed: false });
      // The reader's environment is clean: nothing that points the team plugin somewhere is there to be read.
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDEQL_/i.test(k)));
      env.CLAUDEQL_HOME = home;
      worker = new Worker(new URL('./reader.mjs', import.meta.url), {
        env,
        workerData: { root, home, days, since: whole ? null : last.day },
      });
      let line = Promise.resolve();
      let to = null;
      let ended = false;
      const then = (fn) => {
        line = line.then(fn).catch((e) => {
          state.failed = true;
          if (process.env.DEBUG) console.error(e);
        });
      };
      worker.on('message', (m) => {
        if (m.all) state.pct = Math.floor((m.bytes / m.all) * 100);
        if (m.rows) {
          to = m.to;
          then(() => take(m));
        }
        if (m.end) {
          ended = true;
          if (m.tasks) then(() => callApp(app, token, '/api/v1/routines', { kind: 'scheduled', routines: m.tasks }));
        }
      });
      worker.on('error', (e) => {
        state.failed = true;
        if (process.env.DEBUG) console.error(e);
      });
      worker.on('exit', () =>
        then(() => {
          worker = null;
          if (!closed && ended && !state.failed) {
            state.at = now();
            db.run(
              'INSERT OR REPLACE INTO local_read VALUES (?,?,?,?,?)',
              root,
              to,
              state.at,
              Math.max(days, last?.days ?? 0),
              READER,
            );
          } else if (!closed) state.failed = true;
          Object.assign(state, { reading: false, pct: 100 });
          now_ = null;
          resolve();
        }),
      );
    }));

  const empty = () => !db.get('SELECT 1 AS x FROM usage_models LIMIT 1');
  return {
    status: () => ({ ...state, empty: empty() }),
    read,
    async close() {
      closed = true;
      await worker?.terminate();
    },
  };
}
