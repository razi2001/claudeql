#!/usr/bin/env node
// /claudeql: starts the version for one person on this computer and opens the browser. No URL, token or account.
// The app stands beside plugin/ in the repository. Claude Code runs a copy of plugin/ alone, in
// plugins/cache/<marketplace>/claudeql/<version>, and keeps the whole repository in plugins/marketplaces/<marketplace>, or
// leaves it where it is when the marketplace is a folder of this computer. Another marketplace, such as a company's own,
// can take plugin/ alone: then the app is not there.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMAND } from '../lib/command.mjs';

const plugin = fileURLToPath(new URL('..', import.meta.url)); // import.meta.dirname is newer than Node 18
const market = path.basename(path.join(plugin, '..', '..'));
const plugins = path.join(plugin, '..', '..', '..', '..');
let folder = '';
try {
  folder =
    JSON.parse(fs.readFileSync(path.join(plugins, 'known_marketplaces.json'), 'utf8'))[market].installLocation ?? '';
} catch {}
const cli = [path.join(plugin, '..'), path.join(plugins, 'marketplaces', market), folder]
  .map((d) => path.join(d, 'local', 'cli.mjs'))
  .find((f) => path.isAbsolute(f) && fs.existsSync(f));
if (process.env.CLAUDE_CODE_REMOTE === 'true')
  console.log('ClaudeQL opens on your own computer, not in a cloud session.');
else if (!cli) console.log(`The app of ClaudeQL is not here. Run ${COMMAND} in a terminal instead.`);
else {
  // What it says goes to the chat, also when it could not start: a failed command would show as an error of the skill.
  const r = spawnSync(process.execPath, [cli, '--background'], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  console.log((r.stdout || r.stderr || 'ClaudeQL did not start.').trim());
}
