// The live demo (demo/server.mjs): everybody may look at everything, and nobody can change, spend or leave anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createDemo, turnOf } from '../demo/server.mjs';
import { until, freePort, awayFromMidnight } from './helpers.mjs';

/** A demo of its own on a free port: { demo, dir, at, stop }. */
async function start(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-demo-'));
  const demo = await createDemo({
    origin: 'http://localhost',
    dir,
    start: 'https://app.example.com',
    repo: 'https://github.com/x/y',
    who: 'x-who',
    log: () => {},
    ...o,
  });
  const server = http.createServer(demo.handle);
  await new Promise((r) => {
    server.listen(0, '127.0.0.1', r);
  });
  return {
    demo,
    dir,
    at: `http://127.0.0.1:${server.address().port}`,
    stop() {
      server.closeAllConnections();
      server.close();
      demo.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
// At a quarter past each hour and at midnight the company is made again, with other figures: not while these tests compare them.
await awayFromMidnight(turnOf);
const { demo, dir, at, stop } = await start();
test.after(stop);
const ask = (url, o = {}) => fetch(at + url, { ...o, headers: { 'x-who': 'me', ...o.headers } });
const post = (url, body, headers = {}) =>
  ask(url, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-claudeql': '1', ...headers },
  });
const files = () =>
  fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .sort();
const print = () =>
  crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.join(dir, files().at(-1))))
    .digest('hex');

test('the page says the question of the story before the app is there, with figures the pages show', async () => {
  const res = await ask('/');
  const html = await res.text();
  const story = JSON.parse(/<script type="application\/json" id="demo-story">(.*?)<\/script>/.exec(html)[1]);
  assert.ok(
    html.includes(
      `<h1><span>Where did $${story.total.toLocaleString('en-US')} go?</span> <span>One team, 30 days of Claude Code</span></h1>`,
    ),
  );
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  // "It runs every hour": every hour of a whole day has a run.
  const { runs } = await (await ask(`/api/app/runs?routine=${story.routine}&days=30&limit=24`)).json();
  assert.ok(runs.every((r) => r.routine === story.routine));
  assert.ok(new Set(runs.map((r) => new Date(r.start).getHours())).size >= 23); // 23 on the day the clock changes
  // "We asked 30 runs: 26 had nothing new": what the campaign itself says.
  const c = await (await ask(`/api/app/campaigns/${story.campaign}?days=30`)).json();
  const q = c.items.find((i) => i.kind === 'yes_no');
  assert.deepEqual([q.text, q.data.neg, q.data.n], [story.ask, story.no, story.of]);
  // "Where did $4,600 go?": the sum the graph shows. "$1,214 went to one routine": what the page of the routines says too.
  assert.equal(story.total, Math.round((await (await ask('/api/app/world?days=30')).json()).totals.cost.now));
  const { routines } = await (await ask('/api/app/routines?days=30')).json();
  const it = routines.find((r) => r.name === story.routine).now;
  assert.deepEqual(
    [Math.round(it.cost), it.runs, Math.round((it.cost / it.runs) * 30)],
    [story.cost, story.runs, story.nightly],
  );
  assert.equal(runs[0].project, story.project);
  assert.ok(story.runs >= 700 && story.cost > 1000);
});

test('the other question, what one would cut first, is there for everybody and before the first one comes: the routine of the story, with what its agents said', async () => {
  const { nightly, cost, runs, no, of, routine } = demo.story();
  const { lines } = await (await ask('/api/app/cuts?days=30')).json();
  const [first] = lines;
  // Once a day, on each day that it ran: in the first quarter of an hour of a day (UTC) it did not run yet.
  const [last] = (await (await ask(`/api/app/runs?routine=${routine}&days=30&limit=1`)).json()).runs;
  const today = last.start.slice(0, 10) === new Date().toISOString().slice(0, 10);
  assert.deepEqual(
    [first.id, Math.round(first.usd), Math.round(first.daily), first.why],
    [
      `routine.${routine}`,
      cost,
      today ? nightly : Math.round((cost / runs) * 29),
      { of: 'said', n: no, m: of, had: 'had nothing new' },
    ],
  );
  assert.equal(lines.length, 5);
  // A link with something ticked in it opens as it was sent, whoever opens it.
  const sent = await (await ask(`/api/app/cuts?days=30&cut=${first.id}`)).json();
  assert.deepEqual(
    sent.lines.map((l) => l.id),
    lines.map((l) => l.id),
  );
});

test('it opens with the story and its 30 days; a link to a place in it opens that place, with the lights on', () => {
  const code = fs.readFileSync(new URL('../demo/first.js', import.meta.url), 'utf8');
  const open = (hash, calm = false) => {
    const [location, on] = [{ hash }, []];
    vm.runInNewContext(code, {
      location,
      history: {
        replaceState: (_, __, to) => {
          location.hash = to;
        },
      },
      matchMedia: () => ({ matches: calm }),
      requestAnimationFrame() {},
      document: { documentElement: { classList: { remove: (c) => on.push(c) } } },
    });
    return [location.hash, on.length ? 'light' : 'dark'];
  };
  for (const hash of ['', '#', '#/', '#/home', '#/home?days=30'])
    assert.deepEqual(open(hash), ['#/home?days=30', 'dark'], hash);
  assert.deepEqual(open('', true), ['#/home?days=30', 'light']);
  for (const hash of [
    '#/home?days=7',
    '#/home?show=failures',
    '#/home/routine/nightly-review',
    '#/home/usage?price=2',
    '#/sessions',
  ])
    assert.deepEqual(open(hash), [hash, 'light'], hash);
});

test('its days are those of UTC, as the app counts them, wherever the server stands', async () => {
  const was = process.env.TZ;
  process.env.TZ = 'Pacific/Kiritimati'; // 14 hours ahead
  const there = await start().finally(() => {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  });
  const db = new DatabaseSync(
    path.join(
      there.dir,
      fs.readdirSync(there.dir).find((f) => f.endsWith('.db')),
    ),
    { readOnly: true },
  );
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM runs WHERE day <> substr(start_at, 1, 10)').get().n, 0);
  } finally {
    db.close();
    there.stop();
  }
});

test('every visitor is the same guest, who is nobody of the company, and gets no cookie', async () => {
  const me = await (await ask('/api/app/me')).json();
  assert.deepEqual(
    [me.user.id, me.user.name, me.user.role, me.canInvite, me.setup.pluginDir, me.account.email],
    ['guest', 'Guest', 'member', false, null, null],
  );
  for (const url of ['/', '/api/app/me', '/api/auth/state', '/app.js', '/api/app/boards'])
    assert.equal((await ask(url)).headers.get('set-cookie'), null, url);
  const { runs } = await (await ask('/api/app/runs?days=7&limit=50')).json();
  assert.ok(runs.length && runs.every((r) => !r.mine));
});

test('nothing can be written, and looking writes nothing', async () => {
  const before = print();
  const { campaign } = demo.story();
  for (const url of [
    `/api/app/campaigns/${campaign}`,
    `/api/app/campaigns/${campaign}/delete`,
    '/api/app/campaigns',
    '/api/app/boards',
    '/api/app/boards/b_x',
    '/api/app/boards/b_x/delete',
    '/api/app/workspace',
    '/api/app/invite',
    '/api/auth/dev-login',
    '/api/auth/logout',
    '/api/auth/clerk',
    '/api/mcp',
    '/mcp',
    '/api/otel/v1/metrics',
    '/api/usage',
  ]) {
    const res = await post(url, { name: 'x' });
    assert.ok([403, 405].includes(res.status), `${url} ${res.status}`);
  }
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await ask('/api/app/me', { method })).status, 403);
  for (const url of [
    `/api/app/campaigns/${campaign}`,
    '/api/app/boards',
    '/api/app/start',
    '/api/app/people?days=30',
    '/api/app/context',
  ])
    assert.equal((await ask(url)).status, 200, url);
  assert.equal(print(), before);
});

test('what is not on the list is not there: invites, tokens, exports, other files', async () => {
  for (const url of [
    '/api/app/invite',
    '/api/app/machines',
    '/api/app/export',
    `/api/app/campaigns/${demo.story().campaign}/export`,
    '/api/cloud',
    '/api/app/me/',
    '/api/app/nothing',
  ])
    assert.equal((await ask(url)).status, 403, url);
  for (const url of ['/..%2fpackage.json', '/server/app.mjs', '/data/claudeql.db', '/no-such-page'])
    assert.match(await (await ask(url)).text(), /<html lang="en"/, url);
});

test('a question is small, whole and right, or it is refused', async () => {
  assert.equal((await post('/api/app/query', { ql: 'SHOW cost BY project', days: 30 })).status, 200);
  assert.equal((await post('/api/app/query', { ql: 'SHOW cost', days: 30, x: 'y'.repeat(9000) })).status, 413);
  for (const body of ['null', '[]', '"x"', '{']) assert.equal((await post('/api/app/query', body)).status, 400, body);
  assert.equal((await post('/api/app/query', { ql: 'DROP TABLE runs' })).status, 400);
});

test('one visitor cannot spend the time of the others, and what is known already is always given', async () => {
  let refused = 0;
  for (let i = 0; i < 900 && !refused; i += 1)
    refused += (await ask(`/api/app/world?days=90&x=${i}`, { headers: { 'x-who': 'greedy' } })).status === 429 ? 1 : 0;
  assert.equal(refused, 1);
  assert.equal((await ask('/api/app/world?days=30', { headers: { 'x-who': 'greedy' } })).status, 200);
  assert.equal((await ask('/api/app/usage?days=14', { headers: { 'x-who': 'someone else' } })).status, 200);
});

test('the company is made again with the same names, and a page that is open still finds its sessions', async () => {
  const was = demo.story();
  const { runs } = await (await ask('/api/app/runs?days=30&limit=1')).json();
  await demo.make();
  assert.equal(demo.story().campaign, was.campaign);
  assert.equal(demo.story().cost, was.cost);
  assert.equal(
    (await ask(`/api/app/runs/${encodeURIComponent(runs[0].id)}`, { headers: { 'x-who': 'other' } })).status,
    200,
  );
});

test('started by its own command: who asks at once waits for the company; a second start says that the port is taken, and makes none', async () => {
  const run = (PORT, to) => {
    const p = spawn(process.execPath, ['demo/server.mjs'], {
      cwd: path.join(import.meta.dirname, '..'),
      env: { ...process.env, NODE_NO_WARNINGS: '1', PORT, CLAUDEQL_DEMO_DIR: path.join(dir, to) },
    });
    const o = {
      p,
      out: '',
      err: '',
      end: new Promise((r) => {
        p.on('close', r);
      }),
    };
    p.stdout.on('data', (d) => {
      o.out += d;
    });
    p.stderr.on('data', (d) => {
      o.err += d;
    });
    return o;
  };
  const PORT = String(await freePort());
  const free = http.createServer().listen(PORT, '127.0.0.1');
  await new Promise((r) => {
    free.once('listening', r);
  });
  const second = run(PORT, 'second');
  assert.deepEqual(
    [await second.end, second.err, second.out, fs.existsSync(path.join(dir, 'second'))],
    [1, `Port ${PORT} is taken. Stop the other one, or set PORT.\n`, '', false],
  );
  await new Promise((r) => {
    free.close(r);
  });
  const first = run(PORT, 'first');
  try {
    const ok = await until(
      () =>
        first.p.exitCode !== null ||
        fetch(`http://127.0.0.1:${PORT}/api/demo/ok`).then(
          (r) => r.json(),
          () => null,
        ),
      'an answer',
    );
    assert.deepEqual([ok.ok, first.err], [true, '']);
  } finally {
    first.p.kill();
    await first.end;
  }
});

test('its hour turns at a quarter past, when the run of the hour is in, and at midnight', () => {
  const t = (time) => turnOf(new Date(`2026-05-${time}Z`));
  assert.equal(t('05T14:14'), t('05T13:15'));
  assert.notEqual(t('05T14:15'), t('05T14:14'));
  assert.notEqual(t('06T00:00'), t('05T23:59'));
});
