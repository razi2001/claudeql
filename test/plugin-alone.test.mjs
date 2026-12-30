// The plugin of a person without a team: one command, /claudeql. It says what it is, may run one script, and is silent for the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, mcp, tempDir } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const skill = read('plugin/skills/claudeql/SKILL.md');
const line = /^!`(.*)`$/m.exec(skill)[1];
const PLUGIN = path.join(ROOT, 'plugin');
/** A line of the plugin as Claude Code runs it, in the shell of this system: PowerShell where there is no Git Bash. node: whether there is one. */
const say = (text, { node = false } = {}) => {
  const command = text.replaceAll('${CLAUDE_PLUGIN_ROOT}', PLUGIN);
  const env = {
    SystemRoot: process.env.SystemRoot ?? '',
    PATHEXT: process.env.PATHEXT ?? '',
    PATH: node ? path.dirname(process.execPath) : tempDir(),
    CLAUDE_CODE_REMOTE: 'true',
  };
  return process.platform === 'win32'
    ? spawnSync(
        path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', command],
        { env, encoding: 'utf8', input: '' },
      )
    : spawnSync('/bin/sh', ['-c', command], { env, encoding: 'utf8', input: '' });
};

test('the command has the name of the plugin, and may run the one script it runs, in both shells', () => {
  assert.equal(JSON.parse(read('plugin/.claude-plugin/plugin.json')).name, /^name: (.+)$/m.exec(skill)[1]);
  const script = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/open.mjs"';
  assert.equal(/^allowed-tools: (.+)$/m.exec(skill)[1], `Bash(${script}), PowerShell(${script})`);
  assert.equal(line, `${script}; echo ""`);
  assert.match(skill, /^disable-model-invocation: true$/m, 'it stands in no session');
  const r = say(line, { node: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ClaudeQL opens on your own computer, not in a cloud session.');
});

test('on a computer without Node the command still answers, and no hook shows an error', () => {
  assert.equal(say(line).status, 0, 'a line that fails never reaches Claude, who says what is missing');
  const hooks = Object.values(JSON.parse(read('plugin/hooks/hooks.json')).hooks)
    .flat()
    .flatMap((h) => h.hooks);
  assert.equal(hooks.length, 3);
  const [one, ...others] = [...new Set(hooks.map((h) => h.command))];
  assert.equal(others.length, 0);
  const r = say(one);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('without a team there are no tools; with half a setup there are, and they say what is missing', async (tc) => {
  const names = async (env) => {
    const t = mcp({ CLAUDEQL_HOME: tempDir(), ...env });
    tc.after(() => t.close());
    return (await t.request('tools/list', {})).result.tools.map((x) => x.name);
  };
  assert.deepEqual(await names({}), []);
  assert.ok((await names({ CLAUDEQL_URL: 'http://127.0.0.1:9' })).includes('query'));
  for (const s of ['board', 'campaign', 'review', 'why'])
    assert.match(
      read(`plugin/skills/${s}/SKILL.md`),
      /^No ClaudeQL tool here\? .*"This needs a team\. \/claudeql shows your own graph\."$/m,
      s,
    );
});

test('Claude Code shows the same words before and after an install', () => {
  const { description, homepage } = JSON.parse(read('plugin/.claude-plugin/plugin.json'));
  const [listed] = JSON.parse(read('.claude-plugin/marketplace.json')).plugins;
  assert.deepEqual([listed.description, listed.homepage], [description, homepage]);
});

test('one version: the app and the plugin say the same, so that a reader sees whether a server and a computer go together', () => {
  const version = (f) => JSON.parse(read(f)).version;
  assert.equal(version('plugin/.claude-plugin/plugin.json'), version('package.json'));
});
