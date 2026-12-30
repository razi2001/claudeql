// server/index.mjs, started as people start it: who can reach it, and what it refuses with one sentence.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, tempDir, client } from './helpers.mjs';

const running = new Set();
after(() => {
  for (const p of running) p.kill();
});

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDEQL_|PORT$)/i.test(k)));
/** Starts it with a database of its own. Resolves when it says its address, or when it ends. */
function start(env = {}, args = []) {
  const db = env.CLAUDEQL_DB ?? path.join(tempDir(), 'try.db');
  const p = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs'), ...args], {
    env: { ...clean, PORT: '0', CLAUDEQL_DB: db, ...env },
  });
  running.add(p);
  const s = {
    db,
    out: '',
    err: '',
    code: null,
    stop: () =>
      new Promise((r) => {
        p.once('exit', r);
        p.kill();
      }),
  };
  p.stderr.on('data', (d) => {
    s.err += d;
  });
  return new Promise((resolve) => {
    p.stdout.on('data', (d) => {
      s.out += d;
      if (/^ClaudeQL on .+\n/m.test(s.out)) resolve(s);
    });
    p.on('exit', (code) => {
      running.delete(p);
      s.code = code;
      resolve(s);
    });
  }).then(async (r) => {
    if (r.code != null) return r;
    // The port is in what it says, but for an address of its own: then the one it was given.
    r.port = Number(env.PORT ?? /localhost:(\d+)/.exec(r.out)?.[1]);
    return r;
  });
}
const freePort = () =>
  new Promise((r) => {
    const s = http.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => r(port));
    });
  });
/** Another address of this computer: what a neighbour on the network would use. */
const outside = Object.values(os.networkInterfaces())
  .flat()
  .find((a) => a.family === 'IPv4' && !a.internal)?.address;
const answers = (host, port) =>
  fetch(`http://${host}:${port}/api/auth/state`, { signal: AbortSignal.timeout(60000) }).then(
    (r) => r.ok,
    () => false,
  );

test('it answers this computer only, until it has an address for others or is told to', async () => {
  const [alone, told] = await Promise.all([start(), start({ CLAUDEQL_HOST: '0.0.0.0' })]);
  let open;
  // Another test file can take the port in between: then with another one.
  do open = await start({ PORT: String(await freePort()), CLAUDEQL_ORIGIN: 'https://claudeql.acme.test/' });
  while (/is taken/.test(open.err));
  assert.match(
    alone.out,
    /^ClaudeQL on (http:\/\/localhost:\d+)\nOpen this link to set up ClaudeQL\. It works once, for 24 hours:\n\1\/#\/join\/[0-9a-f]{32}\nIt opens on this computer only\. For a team: docs\/run-it-yourself\.md\n$/,
  );
  assert.equal(alone.err, '', 'no word about an experimental SQLite');
  assert.match(
    open.out,
    /^ClaudeQL on (https:\/\/claudeql\.acme\.test)\nOpen this link to set up ClaudeQL\. It works once, for 24 hours:\n\1\/#\/join\/[0-9a-f]{32}\n$/,
  );
  for (const s of [alone, told, open]) assert.equal(await answers('127.0.0.1', s.port), true);
  const me = client(`http://127.0.0.1:${alone.port}`);
  assert.equal(
    (
      await me.post('/api/auth/link', {
        code: /[0-9a-f]{32}/.exec(alone.out)[0],
        accept: true,
        workspaceName: 'Acme',
        name: 'Adam',
      })
    ).status,
    200,
  );
  assert.equal(
    (await me.get('/api/app/me')).data.setup.pluginDir,
    ROOT.replaceAll('\\', '/'),
    'the plugin beside the server, on its own computer',
  );
  if (!outside) return;
  assert.deepEqual(await Promise.all([alone, told, open].map((s) => answers(outside, s.port))), [false, true, true]);
});

test('the link it prints makes one the owner; it prints another until then, and none after', async () => {
  const CLAUDEQL_ORIGIN = 'http://claudeql.acme.test';
  const open = async (more) => {
    let s;
    do s = await start({ PORT: String(await freePort()), CLAUDEQL_ORIGIN, CLAUDEQL_HOST: '127.0.0.1', ...more });
    while (/is taken/.test(s.err));
    return s;
  };
  const warns =
    'ClaudeQL on http://claudeql.acme.test\nThis address has no https: others on the network can read what is sent, the sign-in too.\n';
  const first = await open();
  assert.ok(first.out.startsWith(`${warns}Open this link to set up`));
  await first.stop();
  const CLAUDEQL_DB = first.db;
  const second = await open({ CLAUDEQL_DB, CLAUDEQL_PLUGIN_SOURCE: '' });
  assert.ok(second.out.startsWith(`${warns}Open this link to set up`));
  const code = (s) => s.out.trim().slice(-32);
  assert.notEqual(code(second), code(first));
  const adam = client(`http://127.0.0.1:${second.port}`);
  assert.equal(
    (await adam.post('/api/auth/link', { code: code(first), accept: true, workspaceName: 'Acme', name: 'Adam' }))
      .status,
    200,
    'the link of the start before',
  );
  assert.equal(
    (await adam.get('/api/app/me')).data.setup.pluginDir,
    'razi2001/claudeql',
    'a setting that is there and empty is not set, and nobody else has the folder of this server',
  );
  await second.stop();
  const third = await open({ CLAUDEQL_DB });
  assert.equal(third.out, warns);
  assert.equal(
    (await fetch(`http://127.0.0.1:${third.port}/api/auth/state`).then((r) => r.json())).canCreateWorkspace,
    false,
  );
  // The command beside it knows the address without being told.
  const { stdout } = spawnSync(process.execPath, [path.join(ROOT, 'server', 'owner-link.mjs')], {
    env: { ...clean, CLAUDEQL_DB },
    encoding: 'utf8',
  });
  assert.match(
    stdout,
    /^Adam is signed out everywhere\. [^\n]+\nhttp:\/\/claudeql\.acme\.test\/#\/join\/[0-9a-f]{32}\n$/,
  );
  await third.stop();
});

test('the dev sign in: never with an address for others, and only from this computer', async () => {
  for (const [env, args] of [
    [{}, ['--dev']],
    [{ CLAUDEQL_DEV_LOGIN: '1' }, []],
  ]) {
    const no = await start({ CLAUDEQL_ORIGIN: 'https://claudeql.acme.test', ...env }, args);
    assert.equal(no.code, 1);
    assert.match(
      no.err,
      /^The dev sign in lets anybody in as the owner, so it does not go with https:\/\/claudeql\.acme\.test\. [^\n]+\n$/,
    );
    assert.equal(fs.existsSync(no.db), false);
  }
  const s = await start({ CLAUDEQL_HOST: '0.0.0.0' }, ['--dev']);
  assert.match(s.out, /^Anybody who reaches this port can sign in as the owner\.\nClaudeQL on \S+ \(dev login on\)\n$/);
  const signIn = (host) =>
    new Promise((resolve, reject) => {
      const q = http.request(
        {
          host: '127.0.0.1',
          port: s.port,
          method: 'POST',
          path: '/api/auth/dev-login',
          headers: { host, 'x-claudeql': '1' },
        },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        },
      );
      q.on('error', reject);
      q.end('{}');
    });
  // The last ones: a site that gave its own name to this computer, and a neighbour.
  assert.deepEqual(
    await Promise.all(
      [
        'localhost',
        `localhost:${s.port}`,
        '127.0.0.1:1',
        '[::1]:1',
        'evil.test',
        'localhost.evil.test',
        '192.168.1.5:4330',
      ].map(signIn),
    ),
    [200, 200, 200, 200, 403, 403, 403],
  );
  assert.equal((await start({}, ['--dev'])).out.split('\n').length, 2, 'nothing to warn of on this computer alone');
});

test('a port that is taken, or an address that is none: one sentence, and no database is opened', async () => {
  const other = await start();
  const taken = await start({ PORT: String(other.port) });
  assert.deepEqual(
    [taken.code, taken.err, taken.out],
    [1, `Port ${other.port} is taken. Stop the other one, or set PORT.\n`, ''],
  );
  assert.equal(fs.existsSync(taken.db), false);
  for (const CLAUDEQL_ORIGIN of ['claudeql.acme.test', 'claudeql.acme.test:4330']) {
    const wrong = await start({ CLAUDEQL_ORIGIN });
    assert.deepEqual(
      [wrong.code, wrong.err],
      [1, 'CLAUDEQL_ORIGIN must be a whole address, such as https://claudeql.example.com.\n'],
    );
  }
});

test('a Node without SQLite gets one sentence, not a stack trace', { skip: !module.registerHooks }, async () => {
  const without = `import { registerHooks } from 'node:module'; registerHooks({ resolve(s, c, next) { if (s === 'node:sqlite') throw new Error('No such built-in module'); return next(s, c); } });`;
  for (const file of ['server/index.mjs', 'server/owner-link.mjs', 'demo/server.mjs', 'scripts/demo-data.mjs']) {
    const p = spawn(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(without)}`, path.join(ROOT, file)],
      { env: { ...process.env, PORT: '0', CLAUDEQL_DB: path.join(tempDir(), 'try.db') } },
    );
    let err = '';
    p.stderr.on('data', (d) => {
      err += d;
    });
    assert.equal(
      await new Promise((r) => {
        p.on('close', r);
      }),
      1,
    );
    assert.match(
      err,
      /^ClaudeQL needs Node 22\.13 or later, and this is [\d.]+\. Get it from https:\/\/nodejs\.org, then run this again\.\n$/,
      file,
    );
  }
});

test('SQL takes ? or a name such as $user, never ?1: the oldest Node we promise, 22.13, does not bind numbers', () => {
  const files = ['server', 'server/routes', 'local', 'demo', 'scripts'].flatMap((d) =>
    fs
      .readdirSync(path.join(ROOT, d))
      .filter((f) => f.endsWith('.mjs'))
      .map((f) => `${d}/${f}`),
  );
  const bad = files.flatMap((f) =>
    fs
      .readFileSync(path.join(ROOT, f), 'utf8')
      .split('\n')
      .flatMap((l, i) =>
        /\b(SELECT|INSERT|UPDATE|DELETE|WHERE|VALUES)\b/.test(l) && /\?[1-9]/.test(l) ? [`${f}:${i + 1}`] : [],
      ),
  );
  assert.deepEqual(bad, []);
});
