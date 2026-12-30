#!/usr/bin/env node
// Reads every JavaScript and JSON file git knows, or could know, and says which ones do not parse. Nothing is run.
// Then the docs: each says the command that runs ClaudeQL as plugin/lib/command.mjs has it.
//
//   npm run check
//   node scripts/check.mjs --write    puts the command of plugin/lib/command.mjs into the docs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { COMMAND } from '../plugin/lib/command.mjs';

const root = path.resolve(import.meta.dirname, '..');
const known = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter((f) => f && fs.existsSync(path.join(root, f)));
const files = known.filter((f) => /\.(m?js|json)$/.test(f));

// One Node reads them all, because a Node for each took minutes on a busy computer. A module made of a text is parsed at once, and
// runs only when somebody links and evaluates it. What does not parse there is read again by `node --check`, which says where.
const READ = `
import fs from 'node:fs';
import vm from 'node:vm';
const parses = (f) => {
  try {
    return Boolean(new vm.SourceTextModule(fs.readFileSync(f, 'utf8')));
  } catch {
    return false;
  }
};
console.log(JSON.stringify(JSON.parse(fs.readFileSync(0, 'utf8')).filter((f) => !parses(f))));`;
const node = (args, input) =>
  execFileSync(process.execPath, args, { cwd: root, input, encoding: 'utf8', stdio: 'pipe' });
const code = files.filter((f) => !f.endsWith('.json'));
const doubtful = JSON.parse(
  node(['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', READ], JSON.stringify(code)),
);
const wrong = [];
for (const f of [...files.filter((x) => x.endsWith('.json')), ...doubtful]) {
  try {
    if (f.endsWith('.json')) JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
    else node(['--check', f]);
  } catch (e) {
    wrong.push(`${f}\n${String(e.stderr || e.message).trim()}`);
  }
}

// What people read and copy from. The change log and the notes of the design say what was true then.
const docs = known.filter(
  (f) =>
    f !== 'docs/CHANGELOG.md' &&
    /^(README\.md|docs\/[\w-]+\.md|plugin\/README\.md|\.github\/[\w-]+\.md|site\/[\w-]+\.html)$/.test(f),
);
const SAID = /\bnpx (?:-y )?(?:github:[\w.-]+\/)?claudeql(?![\w/-])/g;
for (const f of docs) {
  const text = fs.readFileSync(path.join(root, f), 'utf8');
  if (process.argv.includes('--write')) {
    const right = text.replace(SAID, () => COMMAND);
    if (right !== text) {
      fs.writeFileSync(path.join(root, f), right);
      console.log(`${f} says ${COMMAND} now.`);
    }
    continue;
  }
  text.split('\n').forEach((line, i) => {
    for (const [said] of line.matchAll(SAID))
      if (said !== COMMAND)
        wrong.push(
          `${f}:${i + 1} says ${said}, and the command is ${COMMAND}. Put it right: node scripts/check.mjs --write`,
        );
  });
}

if (wrong.length) {
  console.error(wrong.sort().join('\n\n'));
  process.exitCode = 1;
} else console.log(`${files.length} files parse, and ${docs.length} docs say the right command.`);
