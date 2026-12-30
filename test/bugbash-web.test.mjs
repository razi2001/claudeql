// Bug bash, web and words: the edit form warns before a removed row deletes data (P19b), the cloud setup step runs in any
// shell (P40), the skills and README say what the app and the plugin do (P41), and the dead setup panels are gone (P46).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dropWords } from '../web/presets.mjs';
import { cloudSteps } from '../web/routines.mjs';
import { parseQL } from '../web/ql.mjs';
import { webSource, flat } from './source.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const APP = webSource();

test('P19b: removing a saved row that holds data asks first, with its count', () => {
  assert.equal(dropWords({ id: 'q_1', type: 'question', n: 12 }), 'Remove this question? This deletes its 12 answers.');
  assert.equal(dropWords({ id: 'q_1', type: 'question', n: 1 }), 'Remove this question? This deletes its 1 answer.');
  assert.equal(
    dropWords({ id: 'm_1', type: 'measure', n: 1500 }),
    'Remove this measure? This deletes what it measured on 1,500 tasks.',
  );
  // Nothing to lose: no question, so the row goes at once.
  assert.equal(dropWords({ id: 'q_1', type: 'question', n: 0 }), null);
  assert.equal(dropWords({ type: 'question', n: 5 }), null, 'a row not saved yet has no data');
  assert.equal(dropWords({ id: 'q_1', type: 'question' }), null, 'a server without n: no false warning');
  // The form keeps n from GET /api/app/campaigns/:id, asks before it removes, and never sends n back.
  assert.match(flat(APP), /good: it\.good, problems: it\.problems, n: it\.n/);
  assert.match(flat(APP), /const warn = dropWords\(it\); if \(warn && !\(await ppConfirm\(/);
  // Every way to take a row out goes through that question: the x of its row, and a click on a ticked idea or measure.
  assert.match(APP, /await takeOut\(F, F\.items\[Number\(b\.dataset\.rm\)\]/);
  assert.match(
    flat(APP),
    /const flip = async \(match, make\) => \{ const it = F\.items\.find\(match\); if \(it\) \{ if \(!\(await takeOut\(F, it\)\)\) return;/,
  );
  assert.doesNotMatch(webSource('campaign-form.mjs'), /F\.items\.splice\(/);
  const save = APP.slice(APP.indexOf('async function saveForm('));
  const body = save.slice(save.indexOf('const body = {'), save.indexOf('try {'));
  assert.ok(/name: F\.name/.test(body) && !/\bn: it\.n\b/.test(body), 'the save body leaves n out');
});

test('P40: the cloud step has no shell-only syntax, so it runs in PowerShell as in Bash', () => {
  const s = cloudSteps(2, 'razi2001/claudeql');
  assert.doesNotMatch(s, /2>\/dev\/null|\|\||&&/);
  assert.match(s, /^2\. Cloud:/);
  assert.match(
    s,
    /If the folder ~\/\.claudeql\/plugin-src exists: git -C ~\/\.claudeql\/plugin-src fetch --depth 1 https:\/\/github\.com\/razi2001\/claudeql main\n/,
  );
  assert.match(s, /and after it: git -C ~\/\.claudeql\/plugin-src checkout --detach FETCH_HEAD/);
  assert.match(
    s,
    /If it does not: git clone --depth 1 https:\/\/github\.com\/razi2001\/claudeql ~\/\.claudeql\/plugin-src/,
  );
  assert.match(s, /Then: node ~\/\.claudeql\/plugin-src\/plugin\/scripts\/cloud-copy\.mjs/);
  assert.match(s, /in PowerShell, write ~ as \$HOME/);
  assert.match(s, /^3\. Save that folder/m);
  assert.match(s, /^4\. Read my cloud routines/m);
  assert.match(s, /Put cloudSetupAt only if step 3 saved the plugin/);
  // The app builds its prompts from this one text.
  assert.match(APP, /cloudSteps\(1, src\)/);
  assert.doesNotMatch(webSource('machines.mjs'), /2>\/dev\/null/);
});

test('P46: no setup panel is left that nothing draws, and the cloud prompt takes no token', () => {
  assert.doesNotMatch(APP, /routineSetupHtml|fresh\.routine|fresh\?\.routine/);
  assert.match(APP, /function cloudPrompt\(\) \{/);
  assert.doesNotMatch(APP, /cloudPrompt\([^)]/, 'every call passes nothing');
  assert.doesNotMatch(read('web/style.css'), /setup-wait/);
});

test('P41: the README allows every tool of the plugin but the two that write', () => {
  const readme = read('plugin/README.md');
  const inReadme = JSON.parse(/"permissions": \{ "allow": (\[[^\]]+\]) \}/.exec(readme)[1]);
  // The plugin's own tool list: every tool it serves is named in the README. The app and the command allow none of them for the person.
  const mcp = read('plugin/scripts/mcp.mjs');
  const tools = [...mcp.matchAll(/^\s{4}name: '(\w+)',$/gm)].map((m) => m[1]);
  assert.ok(tools.length >= 11);
  assert.deepEqual(
    [...inReadme].sort(),
    tools
      .filter((t) => !['save_board', 'save_campaign'].includes(t))
      .map((t) => `mcp__plugin_claudeql_claudeql__${t}`)
      .sort(),
  );
  assert.doesNotMatch(
    webSource() + read('plugin/scripts/connect.mjs').replace(/startsWith\('mcp__plugin_claudeql_'\)/, ''),
    /mcp__plugin_claudeql_/,
  );
  for (const t of tools) assert.match(readme, new RegExp(`\`${t}\``), t);
  const data = JSON.parse(`[${/const DATA_TOOLS = \[([^\]]+)\]/.exec(flat(mcp))[1].replace(/'/g, '"')}]`);
  // save_routines is open to any connection; the others need agent access.
  assert.equal(data.filter((t) => t !== 'save_routines').length, 8);
  assert.match(readme, /eight data tools/);
});

test('P41: the README says how often usage goes out and everything that leaves the machine', () => {
  const readme = read('plugin/README.md');
  assert.match(readme, /Every 10 minutes/);
  assert.match(read('plugin/lib/due.mjs'), /const EVERY = 600000;/, 'the README follows the plugin: ten minutes');
  for (const w of ['about once an hour', 'six more tools', 'Connect a cloud routine'])
    assert.ok(!readme.includes(w), w);
  for (const w of [
    'fingerprint of its prompt',
    'CLAUDE.md and memory files',
    'scheduled tasks',
    'id of the claude.ai session',
    'cloud-copy.mjs',
    'claudeql-cloud',
  ])
    assert.ok(readme.includes(w), w);
});

test("P41: the skills use the app's words, and list every WHEN condition", () => {
  const skills = ['board', 'campaign', 'review', 'why'].map((s) => [s, read(`plugin/skills/${s}/SKILL.md`)]);
  for (const [s, text] of skills) {
    assert.doesNotMatch(text, /\bpaused?\b|\bdeploy(s|ed)? (it|a campaign)\b|starts paused|\bdeploys\b/i, s);
    assert.doesNotMatch(text, /\d+ runs (for|said)|how many runs to collect|runs to collect/, s);
  }
  const campaign = skills.find(([s]) => s === 'campaign')[1];
  assert.match(campaign, /Live, a Draft, Off or Done/);
  // The states of before, and the bar its page no longer has.
  for (const [s, text] of skills) assert.doesNotMatch(text, /\bis On\b|\bcampaign On\b|\bbar (that )?fill/, s);
  assert.match(campaign, /\| `project` or `project = "api-gateway"` \|/);
  assert.match(campaign, /\| `model` or `model = "opus-5-5"` \|/);
  // The conditions the table shows are ones the parser takes.
  for (const line of [
    'ASK yes/no "Did it work?" WHEN project = "api-gateway"',
    'ASK yes/no "Did it work?" WHEN model = "opus-5-5"',
    'ASK text "What was missing?" WHEN project AND model',
  ])
    assert.ok(parseQL(line).conditions.length >= 1, line);
  for (const s of ['board', 'why'])
    assert.match(skills.find(([k]) => k === s)[1], /`turns` \(prompts the person wrote\), `subagents`/, s);
});
