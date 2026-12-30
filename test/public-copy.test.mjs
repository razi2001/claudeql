// scripts/public-copy.mjs: what may go out, what it finds, and that it copies nothing when it finds something.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allowed, inspect, main, readNames } from '../scripts/public-copy.mjs';
import './helpers.mjs'; // run from a git hook, git here must not work on the repository of that hook

const whats = (text, names = []) => inspect('a.mjs', Buffer.from(text), names).map((f) => f.what);

const NO_GIT = spawnSync('git', ['--version']).error ? 'git is not installed' : false;

/** A small repository: git knows `files`, not `loose`. */
function repo(t, files, loose = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'public-copy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'repo');
  const write = (all) => {
    for (const [f, v] of Object.entries(all)) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), v);
    }
  };
  write(files);
  execFileSync('git', ['init', '-q', root]);
  execFileSync('git', ['-C', root, '-c', 'core.safecrlf=false', 'add', '-A']);
  write(loose);
  const said = [];
  const names = path.join(dir, 'names');
  fs.writeFileSync(names, '# people\nZelda Quux\nproject-zeta*\n');
  return {
    root,
    names,
    to: path.join(dir, 'copy'),
    said,
    run: (...args) => main(args, { root, log: (s) => said.push(s) }),
  };
}
const PASSING = "import test from 'node:test';\ntest('fine', () => {});\n";

test('only files on the list go out; a new kind of file stays home until somebody adds it', () => {
  for (const f of [
    'README.md',
    'server/app.mjs',
    'server/routes/people.mjs',
    'web/css/home.css',
    'plugin/skills/why/SKILL.md',
    'test/helpers.mjs',
    'scripts/check.mjs',
    '.github/workflows/test.yml',
    'docker/Dockerfile',
    'docker/Dockerfile.dockerignore',
  ])
    assert.ok(allowed(f), f);
  for (const f of [
    'host.toml',
    'host.Dockerfile',
    'docker/notes.md',
    'docs/old/NOTES.md',
    'plugin/cloud.json',
    '.env',
    'data/claudeql.db',
    'server/key.pem',
    'server/routes/old/people.mjs',
    'notes.md',
    'web/old/app.js',
    'server/../host.toml',
    'scripts/release.sh',
    'site/index.html',
    'test/site.test.mjs',
    'test/site-graph.test.mjs',
  ])
    assert.ok(!allowed(f), f);
});

const root = path.resolve(import.meta.dirname, '..');

test('no file that goes out reads one that stays home', () => {
  for (const dir of ['demo', 'local', 'plugin', 'scripts', 'server', 'test', 'web'])
    for (const name of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      const file = `${dir}/${name.replaceAll('\\', '/')}`;
      // This file names some of them as examples.
      if (!/\.m?js$/.test(file) || !allowed(file) || file === 'test/public-copy.test.mjs') continue;
      const code = fs.readFileSync(path.join(root, file), 'utf8');
      for (const [, at] of code.matchAll(/['"`](?:\.{1,2}\/)*([\w-][\w.-]*\/[\w./-]*\w)['"`]/g))
        if (fs.statSync(path.join(root, at), { throwIfNoEntry: false })?.isFile())
          assert.ok(allowed(at), `${file} reads ${at}`);
    }
});

test('the root stays short: on GitHub each entry pushes the README 41 px down', () => {
  const inside = (dir) =>
    fs
      .readdirSync(path.join(root, dir), { withFileTypes: true })
      .some((e) => (e.isDirectory() ? inside(`${dir}/${e.name}`) : allowed(`${dir}/${e.name}`)));
  const shown = fs
    .readdirSync(root, { withFileTypes: true })
    .filter(
      (e) => e.name !== '.git' && e.name !== 'node_modules' && (e.isDirectory() ? inside(e.name) : allowed(e.name)),
    );
  assert.ok(shown.length <= 17, `${shown.length} entries: ${shown.map((e) => e.name).join(' ')}`);
});

test('keys, e-mails, home folders and live ids are found, and never printed', () => {
  // Put together here, so this file does not hold what the check looks for.
  const bad = {
    key: `${'sk'}-ant-${'a1B2'.repeat(10)}`,
    token: `ai${'_'}${'x9Yz'.repeat(8)}`,
    gh: `${'ghp'}_${'aB3'.repeat(12)}`,
    live: `pk${'_live_'}Y2xlcmsuZXhh`,
    mail: `jo.doe${'@'}bigcorp.com`,
    pem: `-----${'BEGIN'} RSA PRIVATE KEY-----`,
    link: `postgres://jo:${'hunter2pw'}@localhost/x`,
    win: ['C:', 'Users', 'jdoe', 'x'].join('\\\\'),
    mac: ['', 'Users', 'jdoe', 'x'].join('/'),
    slug: ['C-', 'Users', 'jdoe', 'src'].join('-'),
    trig: `trig${'_01'}HvK2mWqT9xZbN4cRfP7sLd`,
    uuid: ['5f2c91ab', '7d3e', '4b6a', '9c01', 'e8d47a2b6f35'].join('-'),
    tool: `mcp__${['5f2c91ab', '7d3e', '4b6a', '9c01', 'e8d47a2b6f35'].join('-')}__get`,
  };
  for (const [k, v] of Object.entries(bad)) {
    const found = inspect('a.mjs', Buffer.from(`one\n  ${v} two`));
    assert.equal(found.length, 1, k);
    assert.equal(found[0].line, 2, k);
    assert.ok(!JSON.stringify(found).includes(v), k);
  }
});

test('the contact address passes in its one page, and nowhere else; nothing else with that name passes there', () => {
  const page = 'docs/data-and-privacy.md';
  const [, address] = /Write to them at <([^>]+)>/.exec(
    fs.readFileSync(path.join(import.meta.dirname, '..', page), 'utf8'),
  );
  const name = address.split('@')[0].split('.').at(-1);
  const names = readNames(name);
  const at = (file, text) => inspect(file, Buffer.from(text), names).map((f) => f.what);
  const both = ['an e-mail address', 'the private name of line 1'];
  assert.deepEqual(at(page, `Write to <${address}>.`), []);
  assert.deepEqual(at('README.md', `Write to <${address}>.`).sort(), both);
  assert.deepEqual(at(page, `Write to ${name}@other-mail.com.`).sort(), both);
  assert.deepEqual(at(page, `Written by ${name}, <${address}>.`), ['the private name of line 1']);
});

test('made-up values pass', () => {
  for (const v of [
    'adam@acme.test',
    'x@example.com',
    'logo@2x.png',
    '/home/me/app',
    'C:\\\\Users\\\\x\\\\a',
    '#/home/usage',
    'ai_agents',
    'pk_test_x',
    '11111111-1111-4111-8111-111111111111',
    'session_01AAAAAAAAAAAAAAAAAAAAAA',
    'user_mallory',
  ]) {
    assert.deepEqual(whats(v), [], v);
  }
});

test('a private name is found in any case and with any separator, as a whole word, in text and in file names', () => {
  const names = readNames('# a comment\n\nZelda Quux\nproject-zeta*  # with its variants\n');
  assert.deepEqual(
    names.map((n) => n.line),
    [3, 4],
  );
  for (const s of ['zelda quux', 'Zelda-Quux', 'zelda_quux.', '(ZELDA QUUX)', 'projects/project-zetas'])
    assert.equal(whats(s, names).length, 1, s);
  for (const s of ['zelda', 'griselda quux', 'zelda quux2', 'project-eta']) assert.equal(whats(s, names).length, 0, s);
  assert.match(inspect('docs/project-zeta.md', Buffer.from(''), names)[0].what, /own name/);
  assert.throws(() => readNames('ok\nab'), /Line 1/);
});

test('notes inside a picture are found', () => {
  const chunk = (kind, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(kind, 4, 'latin1');
    b.write(data, 8, 'latin1');
    return b;
  };
  const png = (...chunks) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks]);
  assert.equal(inspect('a.png', png(chunk('IHDR', 'x'), chunk('tEXt', 'Author\0someone'))).length, 1);
  assert.equal(inspect('a.png', png(chunk('IHDR', 'x'), chunk('IDAT', 'x'))).length, 0);
});

test(
  'a clean repository is copied with LF and no history, without ignored or new files, and its tests run',
  { skip: NO_GIT },
  (t) => {
    const r = repo(
      t,
      {
        'README.md': 'See docs/old/NOTES.md\r\n',
        'docs/old/NOTES.md': 'Zelda Quux',
        'host.toml': 'x',
        'test/a.test.mjs': PASSING,
      },
      { 'server/new.mjs': '' },
    );
    assert.equal(r.run(r.to, '--names', r.names), 0, r.said.join('\n'));
    assert.deepEqual(fs.readdirSync(r.to).sort(), ['README.md', 'test']);
    assert.equal(fs.readFileSync(path.join(r.to, 'README.md'), 'utf8'), 'See docs/old/NOTES.md\n');
    const said = r.said.join('\n');
    assert.match(said, /Stays home[^]*docs\/old\/NOTES\.md[^]*host\.toml/);
    assert.match(said, /Points to a file that stays home \(1\):\n {2}README\.md:1/);
    assert.match(said, /# pass 1/);
  },
);

test(
  'a README that waits for its film: it says so each time, and copies all the same; the address GitHub gives a film is not private',
  { skip: NO_GIT },
  (t) => {
    const id = ['5f2c91ab', '7d3e', '4b6a', '9c01', 'e8d47a2b6f35'].join('-');
    const r = repo(t, { 'README.md': '# Name\n\n<!-- film -->\n', 'test/a.test.mjs': PASSING });
    assert.equal(r.run(r.to, '--names', r.names), 0, r.said.join('\n'));
    assert.match(r.said.join('\n'), /The film is missing: README\.md:3 /);
    r.said.length = 0;
    fs.writeFileSync(path.join(r.root, 'README.md'), `# Name\n\nhttps://github.com/user-attachments/assets/${id}\n`);
    assert.equal(r.run('--check', '--names', r.names), 0, r.said.join('\n'));
    assert.doesNotMatch(r.said.join('\n'), /film/);
    assert.equal(whats(`https://github.com/somebody/${id}`).length, 1);
  },
);

test('something private: it says where, and writes nothing', { skip: NO_GIT }, (t) => {
  const r = repo(t, { 'README.md': 'hello\nby Zelda Quux\n', 'test/a.test.mjs': PASSING });
  assert.equal(r.run(r.to, '--names', r.names), 1);
  assert.ok(!fs.existsSync(r.to));
  assert.match(r.said.join('\n'), /README\.md:2:4 {2}the private name of line 2/);
  assert.doesNotMatch(r.said.join('\n'), /zelda/i);
});

test('failing tests, a used folder, a folder inside, no names or names in git: refused', { skip: NO_GIT }, (t) => {
  const r = repo(t, {
    'README.md': 'hi\n',
    'names.txt': 'Zelda Quux\n',
    'test/a.test.mjs': "import test from 'node:test';\ntest('no', () => { throw new Error('x'); });\n",
  });
  assert.equal(r.run(r.to, '--names', r.names), 1);
  assert.match(r.said.join('\n'), /do not publish/);
  assert.throws(() => r.run(r.to, '--names', r.names), /not an empty folder/);
  assert.throws(() => r.run(path.join(r.root, 'copy'), '--names', r.names), /inside this repository/);
  assert.throws(() => r.run('--check'), /No list of private names/);
  assert.throws(() => r.run('--check', '--names', path.join(r.root, 'names.txt')), /is in git/);
  assert.equal(r.run('--check', '--without-names'), 0);
});

test('--check on a folder looks at every file in it, on the list or not', { skip: NO_GIT }, (t) => {
  const r = repo(t, { 'README.md': 'hi\n' });
  fs.mkdirSync(path.join(r.to, 'deep'), { recursive: true });
  fs.writeFileSync(path.join(r.to, 'deep', 'cloud.json'), JSON.stringify({ token: `ai${'_'}${'x9Yz'.repeat(8)}` }));
  assert.equal(r.run('--check', r.to, '--names', r.names), 1);
  assert.match(r.said.join('\n'), /deep\/cloud\.json:1:\d+ {2}a ClaudeQL machine token/);
});
