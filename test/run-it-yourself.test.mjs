// Hosting it oneself: docs/run-it-yourself.md, docker-compose.yml and the container, held against the code. Docker is not needed: the
// files of the image are taken as its Dockerfile says, and started as it starts them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, tempDir } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const doc = read('docs/run-it-yourself.md');
const compose = read('docker-compose.yml');
const pkg = JSON.parse(read('package.json'));
const dockerfile = read('docker/Dockerfile').replace(/\\\n\s*/g, ' ');
const says = (word) => [...dockerfile.matchAll(new RegExp(`^${word} (.+)$`, 'gm'))].map((m) => m[1]);
/** What the image sets: { PORT: '4330', ... }. */
const ENV = Object.fromEntries(
  says('ENV')
    .join(' ')
    .split(/\s+/)
    .map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]),
);
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDEQL_|PORT$)/i.test(k)));

const running = new Set();
after(() => {
  for (const p of running) p.kill();
});

/** The image as a folder: what the Dockerfile copies, less what the ignore list keeps out. */
function image() {
  const app = path.join(tempDir(), 'app');
  const list = read('docker/Dockerfile.dockerignore')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'));
  assert.equal(list[0], '*', 'first nothing, then what is named');
  const out = list
    .slice(1)
    .filter((l) => !l.startsWith('!'))
    .map((l) => path.join(ROOT, l));
  for (const [from, to] of says('COPY').map((l) => l.split(' '))) {
    assert.ok(list.includes(`!${from}`), `${from}: the Dockerfile copies it and the ignore list keeps it out`);
    fs.cpSync(path.join(ROOT, from), path.join(app, to, to.endsWith('/') ? path.basename(from) : ''), {
      recursive: true,
      filter: (f) => !out.includes(path.resolve(f)),
    });
  }
  return app;
}

test('the image has all its code: it starts, its log has the link, it is healthy, and its command makes a new link', async () => {
  const app = image();
  const code = fs.readdirSync(app, { recursive: true }).filter((f) => /\.m?js$/.test(f));
  assert.ok(code.length > 100);
  const missing = code.flatMap((f) =>
    [
      ...read(f).matchAll(
        /^(?:import\b[^'\n]*|export\b[^'\n]*|\} from )'(\.{1,2}\/[^']+)'|\bimport\('(\.{1,2}\/[^']+)'\)/gm,
      ),
    ]
      .map((m) => path.join(path.dirname(f), m[1] ?? m[2]))
      .filter((to) => !fs.existsSync(path.join(app, to)))
      .map((to) => `${f}: ${to}`),
  );
  assert.deepEqual(missing, []);

  const env = {
    ...clean,
    ...ENV,
    PORT: '0',
    CLAUDEQL_HOST: '127.0.0.1',
    CLAUDEQL_DB: path.join(tempDir(), 'claudeql.db'),
  };
  const node = ([program, ...args], more) => {
    assert.equal(program, 'node');
    return spawnSync(process.execPath, args, { cwd: app, env: { ...env, ...more }, encoding: 'utf8' });
  };
  const [program, ...args] = JSON.parse(says('CMD')[0]);
  assert.equal(program, 'node');
  const p = spawn(process.execPath, args, { cwd: app, env });
  running.add(p);
  const log = await new Promise((done) => {
    let s = '';
    for (const o of [p.stdout, p.stderr])
      o.on('data', (d) => {
        s += d;
        if (/join\/\w{32}\n/.test(s)) done(s);
      });
    p.on('exit', () => done(s));
  });
  const [, origin, PORT] = /^(http:\/\/localhost:(\d+))\/#\/join\/[0-9a-f]{32}$/m.exec(log) ?? assert.fail(log);

  const health = JSON.parse(/ CMD (\[.+\])$/.exec(says('HEALTHCHECK')[0])[1]);
  assert.equal(node(health, { PORT }).status, 0);
  const again = node(pkg.scripts['owner-link'].split(' '));
  assert.ok(
    again.stdout.startsWith(`Open this link to set up ClaudeQL. It works once, for 24 hours:\n${origin}/#/join/`),
    again.stdout + again.stderr,
  );
  p.kill();
  await new Promise((done) => {
    p.once('exit', done);
  });
  assert.equal(node(health, { PORT }).status, 1);
});

test('docker compose up: one port inside and outside, on this computer only, and the data in a volume', () => {
  const port = '${PORT:-4330}';
  assert.equal(ENV.PORT, '4330');
  assert.ok(fs.existsSync(path.join(ROOT, /^ +dockerfile: (\S+)$/m.exec(compose)[1])));
  for (const line of [`      PORT: ${port}`, `      - "127.0.0.1:${port}:${port}"`, '      - data:/data'])
    assert.ok(compose.includes(`${line}\n`), line);
  assert.equal(path.posix.dirname(ENV.CLAUDEQL_DB), '/data');
  assert.match(says('RUN')[0], /mkdir \/data && chown node:node \/data/);
  assert.deepEqual(says('USER'), ['node']);
  // There is no npm next to the container: the sign-in page names the command that works, the one of the page about it.
  const command = /^ +CLAUDEQL_OWNER_COMMAND: (.+)$/m.exec(compose)[1];
  assert.ok(command.endsWith(' npm run owner-link') && doc.includes(`\n${command}\n`), command);
  assert.doesNotMatch(read('web/signin-link.mjs'), /npm run owner/);

  // With https: the address as people copy it, with a slash at its end, and the port of the app.
  const run = /^ +command: sh -c 'exec caddy (.+)'$/m.exec(compose)[1].replaceAll('$$', '$');
  const said = (env) => spawnSync('sh', ['-c', `echo ${run}`], { env: { ...clean, ...env }, encoding: 'utf8' });
  const one = said({ ADDRESS: 'https://claudeql.acme.test/' });
  if (one.error) return; // Windows without a shell of its own
  assert.equal(one.stdout, 'reverse-proxy --from https://claudeql.acme.test --to claudeql:4330\n');
  assert.equal(
    said({ ADDRESS: 'localhost', PORT: '5000' }).stdout,
    'reverse-proxy --from localhost --to claudeql:5000\n',
  );
});

test('the page names every setting of the server, and none that is not there', () => {
  const has = new Set([
    'PORT',
    ...[...read('server/index.mjs').matchAll(/\benv\('([A-Z_]+)'\)/g)].map((m) => `CLAUDEQL_${m[1]}`),
  ]);
  const told = new Set([...doc.matchAll(/`(PORT|CLAUDEQL_[A-Z_]+)\b/g)].map((m) => m[1]));
  assert.ok(has.size > 10);
  assert.deepEqual([...told].sort(), [...has].sort());
  for (const k of Object.keys(ENV))
    assert.ok(k === 'NODE_ENV' || has.has(k), `${k}: the image sets it and the server does not read it`);
});

test('what the page says to type and to press is there', () => {
  const blocks = [...doc.matchAll(/^ *```sh\n([\s\S]*?)\n *```$/gm)].map((m) => m[1].trim());
  assert.ok(blocks.length > 10);
  assert.deepEqual(
    blocks.filter((b) => b.includes('\n')),
    [],
    'one line in each block: two lines that are pasted together can fail',
  );
  const all = blocks.join('\n');
  assert.ok(all.includes(`git clone ${/https:.+(?=\.git$)/.exec(pkg.repository.url)[0]}`));
  for (const [, name] of all.matchAll(/npm (?:run )?([\w-]+)/g)) assert.ok(pkg.scripts[name], `npm run ${name}`);
  for (const [, name] of all.matchAll(/docker compose (?:logs|exec|cp) ([\w-]+)/g))
    assert.match(compose, new RegExp(`^  ${name}:$`, 'm'));
  for (const [, name] of all.matchAll(/--profile (\w+)/g)) assert.ok(compose.includes(`profiles: [${name}]`), name);
  assert.ok(doc.includes(/needs (Node [\d.]+ or later)/.exec(read('server/db.mjs'))[1]));
  // What is bold is a word of the app.
  const web = fs
    .readdirSync(path.join(ROOT, 'web'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => read(`web/${f}`))
    .join('\n');
  const labels = new Set([...doc.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]));
  assert.ok(labels.size > 3);
  for (const label of labels) assert.match(web, new RegExp(`[>'}]${label}['<]`), label);

  // The backup, as it stands there. In the container it is the same line with other paths.
  const [here, inside] = blocks.filter((b) => b.includes('VACUUM INTO'));
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'data'));
  const sql = (file, line) =>
    spawnSync(
      process.execPath,
      [
        '-e',
        `const d = new (require('node:sqlite').DatabaseSync)(process.argv[1]); console.log(JSON.stringify(d.prepare(process.argv[2]).all()))`,
        file,
        line,
      ],
      { cwd: dir, encoding: 'utf8' },
    ).stdout.trim();
  sql('data/claudeql.db', 'CREATE TABLE a (x)');
  const made = spawnSync(here, {
    shell: true,
    cwd: dir,
    env: { ...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}` },
    encoding: 'utf8',
  });
  assert.equal(made.status, 0, made.stderr);
  assert.equal(sql('backup.db', 'SELECT name FROM sqlite_master'), '[{"name":"a"}]');
  assert.equal(
    inside,
    `docker compose exec claudeql ${here.replace("'data/", "'/data/").replace("\\'backup.db", "\\'/data/backup.db")}`,
  );
});
