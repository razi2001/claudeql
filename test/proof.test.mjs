// npm run proof is in the README: it has to hold on every system, and it has to fail when something gets out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './helpers.mjs';

const proof = (dir) =>
  spawnSync(process.execPath, [path.join(dir, 'scripts', 'proof.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, PORT: '', FORCE_COLOR: '' },
  });

test('the real plugin sends nothing private of a made-up session, and only to its server', () => {
  const r = proof(ROOT);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.match(/ no$/gm).length, 9, 'every private thing was looked for');
  assert.equal(r.stdout.match(/ yes$/gm).length, 6, 'and the search does find what is sent');
  assert.match(r.stdout, /one address\. Nothing private/);
});

/** The proof on a copy of the plugin in which `line` comes before each request. */
function broken(line, tail = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-proof-test-'));
  try {
    for (const d of ['plugin', 'server', 'web', 'scripts', 'package.json'])
      fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
    const file = path.join(dir, 'plugin', 'lib', 'client.mjs');
    const code = fs.readFileSync(file, 'utf8');
    const send = 'res = await fetch(`${cfg.url}${route}`,';
    assert.equal(code.split(send).length, 2, 'the plugin sends in one place');
    fs.writeFileSync(
      file,
      code.replace(send, () => `${line} res = await fetch(\`\${cfg.url}\${route}${tail}\`,`),
    );
    return proof(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('a question that came too late, on a busy computer, is asked again', () => {
  const r = broken(
    "const late = path.join(process.env.HOME, 'late'); if (route.startsWith('/api/v1/questions') && !fs.existsSync(late)) { fs.writeFileSync(late, ''); throw new Error('too late'); }",
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /one address\. Nothing private/);
});

test('it fails when a name of a folder gets out, also in an address', () => {
  const r = broken('', '?at=clients%2Fnorthwind');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /The folder +northwind +SENT/);
});

test('it fails when the plugin goes anywhere else, also when nobody answers there', () => {
  const r = broken("fetch('http://localhost:65001/').catch(() => {});");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /it tried to reach localhost:65001\b/);
});
