import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, tempDir } from './helpers.mjs';

test('openBrowser answers although nothing else keeps the process: /claudeql then says the address', () => {
  const bin = tempDir();
  // A stand-in for the program that opens a browser: it ends at once and opens nothing.
  if (process.platform === 'win32') {
    fs.mkdirSync(path.join(bin, 'System32'));
    fs.copyFileSync(
      path.join(process.env.SystemRoot, 'System32', 'whoami.exe'),
      path.join(bin, 'System32', 'rundll32.exe'),
    );
  } else for (const f of ['open', 'xdg-open']) fs.writeFileSync(path.join(bin, f), '#!/bin/sh\n', { mode: 0o755 });
  const code = `
    process.env.SystemRoot = process.env.SYSTEMROOT = process.env.PATH = ${JSON.stringify(bin)};
    process.env.DISPLAY = ':0';
    delete process.env.BROWSER;
    delete process.env.SSH_CONNECTION;
    const { openBrowser } = await import('./local/browser.mjs');
    await openBrowser('http://127.0.0.1:1/');
    console.log('answered');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: ROOT, encoding: 'utf8' });
  assert.match(r.stdout, /answered/, r.stderr);
});
