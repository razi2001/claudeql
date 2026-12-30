// scripts/demo-data.mjs, started as `npm run demo` does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, client, tempDir } from './helpers.mjs';

const running = new Set();
after(() => {
  for (const p of running) p.kill();
});

/** Starts it on a file. Resolves when `when` is true of what it said, or when it ended: { p, out, err, code }. */
function demo(file, args, when) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDEQL_|PORT$)/i.test(k)));
  const p = spawn(process.execPath, [path.join(ROOT, 'scripts', 'demo-data.mjs'), '--db', file, ...args], {
    env: { ...clean, PORT: '0' },
  });
  running.add(p);
  const s = { p, out: '', err: '', code: null };
  p.stdout.on('data', (d) => {
    s.out += d;
  });
  p.stderr.on('data', (d) => {
    s.err += d;
  });
  return new Promise((resolve) => {
    const look = setInterval(() => {
      if (when?.(s)) {
        clearInterval(look);
        resolve(s);
      }
    }, 5);
    p.on('close', (code) => {
      running.delete(p);
      clearInterval(look);
      s.code = code;
      resolve(s);
    });
  });
}
const stop = (p) =>
  new Promise((r) => {
    p.once('close', r);
    p.kill('SIGKILL');
  });
const up = (s) => /^ClaudeQL on /m.test(s.out);

test('a first start that is cut off leaves nothing that the next one takes for the demo', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'demo.db');
  const made = () => fs.readdirSync(dir).sort();
  // Cut off once the company and its runs are written, before the campaigns and the views. A busy computer can be too late for that: then again.
  const half = (s) =>
    up(s) ||
    made().some((f) => /\.part$/.test(f) && fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.size > 1e6);
  for (let i = 0; i < 5; i++) {
    const first = await demo(file, ['--serve'], half);
    if (first.code == null) await stop(first.p);
    if (!made().includes('demo.db')) break;
    for (const f of made()) fs.rmSync(path.join(dir, f));
  }
  assert.ok(
    made().length > 0 && made().every((f) => /^demo\.db\.\d+\.part/.test(f)),
    `not whole, so not under its name: ${made()}`,
  );

  const whole = await demo(file, ['--serve'], up);
  assert.match(whole.out, /^Made-up data in .*demo\.db: \d+ runs, \$[\d,]+ in 30 days\.\n/);
  assert.deepEqual(
    made().filter((f) => /part/.test(f)),
    [],
    'what the first one left is gone',
  );
  const web = client(/ClaudeQL on (\S+)/.exec(whole.out)[1]);
  await web.post('/api/auth/dev-login');
  assert.equal((await web.get('/api/app/campaigns?days=30')).data.campaigns.length, 3);
  assert.equal((await web.get('/api/app/boards')).data.boards.length, 3);
  await stop(whole.p);

  // From now on the same data is used, and nothing else ever fills a file that is there.
  const again = await demo(file, ['--serve'], up);
  assert.match(again.out, /^Using the demo data made before\./);
  await stop(again.p);
  const no = await demo(file, []);
  assert.deepEqual([no.code, no.out, no.err], [1, '', `${file} is there already. The demo only fills a new file.\n`]);
});
