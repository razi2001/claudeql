// README.md is the front door: what it links to and tells people to type has to be there, and it stays short.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ASKED } from '../demo/company.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const readme = read('README.md');
const pkg = JSON.parse(read('package.json'));
const LINE = 'See what each Claude Code agent costs your team, and ask it what it did.';

test('it opens with the name, the one line, what an agent is, three doors, the picture, what it shows, what its dollars are, a command to try it, and the film', () => {
  const [name, line, agent, doors, picture, shows, dollars, tryIt, command, type, film] = readme.split(/\n\n/);
  assert.equal(name, '# ClaudeQL');
  assert.equal(line, `**${LINE}**`);
  assert.equal(pkg.description, LINE);
  assert.equal(JSON.parse(read('.claude-plugin/marketplace.json')).description, LINE);
  // What an agent is comes before the picture: in it some start by themselves and people start the others, and strangers asked if those are agents too.
  assert.match(agent, /\bAn agent is\b.*\bstarted by a person or a schedule\.$/);
  // Each door says what it asks of you, and the second one that the server can be your own: whoever has to approve this looks for that first.
  assert.deepEqual(
    doors
      .split('\n')
      .map((d) => /^\[([^\]]+)\]\([^)]+\): (nothing to install|free, .*\[yours\]\(#host-it-yourself\)|.+, no account)(<br>)?$/.exec(d)?.[1]), // prettier-ignore
    ['Live demo', 'Your team', 'Just you'],
  );
  // A link at the start of the line, and GitHub empties the <picture>: everybody then gets the last file, the small light one. After <p> it does not.
  assert.match(
    picture,
    /^<p><a href="[^"]+"><picture>\n[\s\S]+<img src="docs\/images\/team-phone-light\.svg" alt="[^"]{80,}">/,
  );
  // An agent called nightly that runs every hour: whoever is not told takes one of the two for a mistake, and then trusts no other figure.
  // Never "now": in the film just below it runs once a day in the end. And the company of the picture is made up: that comes first, with "heavy
  // users", for its bill is far above the average the page names further down. "Only at night", for every hour is at night too.
  assert.match(shows, /^In this made-up company of heavy users, `nightly-review` .*\bonly at night\b.*\bevery hour\b/);
  assert.doesNotMatch(shows, /\bnow\b/i);
  // At a size one can read: they are estimates at the prices of Anthropic, not of ClaudeQL, and a subscription does not pay them.
  assert.match(
    dollars,
    /^Costs are \[estimated\]\(docs\/[^)]+\) at Anthropic's list prices\.<br>\n\*\*On a subscription\*\* you don't pay these dollars\. They show which agents use up your limits\.$/,
  );
  assert.match(read('docs/how-it-works.md'), /## Estimated or reported[\s\S]*list price/);
  // Whoever likes the picture wants to see their own: one command, near the top, and what it asks of them.
  assert.match(tryIt, /no account, nothing is sent:$/);
  assert.match(command, /^```sh\nclaude plugin install claudeql --marketplace \S+\n```$/);
  assert.match(type, /`\/claudeql` in a new session\.$/);
  // GitHub plays a film only from an address of its own, alone in its paragraph. The comment holds the place until there is one.
  assert.match(film, /^(<!-- film -->|https:\/\/github\.com\/user-attachments\/assets\/[\w-]+)$/);
});

/** The anchors GitHub gives the headings of a page. */
const heads = (text) =>
  [...text.matchAll(/^#+ (.+)$/gm)].map((m) =>
    m[1]
      .toLowerCase()
      .replace(/[^\w -]/g, '')
      .replaceAll(' ', '-'),
  );
const pages = (dir) =>
  fs
    .readdirSync(path.join(ROOT, dir))
    .filter((x) => x.endsWith('.md'))
    .map((x) => `${dir}/${x}`);

test('every link and picture of the README, .github, docs and the plugin leads somewhere, to the heading too', () => {
  for (const f of ['README.md', 'plugin/README.md', ...pages('.github'), ...pages('docs')]) {
    const text = read(f);
    for (const [, to] of [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/(?:src|srcset|href)="([^"]+)"/g)]) {
      if (/^https:\/\//.test(to)) continue;
      const [file, anchor] = to.split('#');
      const there = file ? path.posix.join(path.posix.dirname(f), file) : f;
      assert.ok(fs.existsSync(path.join(ROOT, there)), `${f}: ${to}`);
      if (anchor) assert.ok(heads(read(there)).includes(anchor), `${f}: ${to}`);
    }
  }
});

test('the docs: each page is in the list of docs/README.md, and the npm commands it names exist', () => {
  const list = read('docs/README.md');
  for (const f of pages('docs')) {
    const name = f.slice('docs/'.length);
    if (name !== 'README.md') assert.ok(list.includes(`](${name})`), `${name} is not in docs/README.md`);
    for (const [, script] of read(f).matchAll(/npm run ([\w-]+)/g))
      assert.ok(pkg.scripts[script], `${f}: npm run ${script}`);
  }
});

test('every command it names exists', () => {
  for (const [, name] of readme.matchAll(/npm run ([\w-]+)/g)) assert.ok(pkg.scripts[name], `npm run ${name}`);
  assert.ok(pkg.scripts.start);
  // npx runs whatever holds the name on npm, also a stranger's: the README says it once the package is there, and then it is not private.
  if (pkg.private) assert.doesNotMatch(readme, /npx claudeql/);
  else assert.ok(pkg.bin.claudeql);
  for (const [, name] of readme.matchAll(/\/claudeql:([\w-]+)/g))
    assert.ok(fs.existsSync(path.join(ROOT, 'plugin', 'skills', name, 'SKILL.md')), `/claudeql:${name}`);
  assert.ok(
    readme.includes(/needs (Node [\d.]+) or later/.exec(read('server/db.mjs'))[1]),
    'the version of Node a server asks for',
  );
  const { plugins } = JSON.parse(read('.claude-plugin/marketplace.json'));
  for (const [, name, repo] of readme.matchAll(/claude plugin install ([\w-]+) --marketplace ([\w-]+\/[\w-]+)/g)) {
    assert.ok(
      plugins.some((p) => p.name === name),
      name,
    );
    assert.ok(pkg.repository.url.includes(`github.com/${repo}.git`), repo);
  }
});

test('npm run check names each file that does not parse, with its line, and runs none', () => {
  const dir = tempDir();
  const put = (f, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  };
  for (const f of ['scripts/check.mjs', 'plugin/lib/command.mjs']) put(f, read(f));
  put(
    'fine.mjs',
    "#!/usr/bin/env node\nimport './not-there.mjs';\nawait import.meta.nothing;\nthrow new Error('it ran');\n",
  );
  const git = spawnSync('git', ['init', '-q'], { cwd: dir });
  if (git.error) return; // a computer without git
  const check = () => spawnSync(process.execPath, ['scripts/check.mjs'], { cwd: dir, encoding: 'utf8' });
  const good = check();
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /^3 files parse/);
  put('web/bad.mjs', 'const a = 1;\nconst a = 2;\n');
  put('bad.json', '{ "a": 1, }');
  const bad = check();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^web\/bad\.mjs\n.*bad\.mjs:2\r?\n/m);
  assert.match(bad.stderr, /Identifier 'a' has already been declared/);
  assert.match(bad.stderr, /^bad\.json\nExpected/m);
  assert.doesNotMatch(bad.stderr, /fine\.mjs|it ran/);
});

test('one line in each block of code: the Copy button takes the whole block, and two lines pasted at once can lose the second', () => {
  const blocks = [...readme.matchAll(/^```\w*\n([\s\S]*?)\n```$/gm)].map((m) => m[1]);
  assert.ok(blocks.length >= 2);
  for (const b of blocks) assert.ok(!b.includes('\n'), b);
});

test('what Claude costs is said with its source: each figure is a link to the page of who says it', () => {
  const text = readme.replace(/<picture>[\s\S]*?<\/picture>/g, '');
  const linked = [...text.matchAll(/\[\$[\d,–]+\]\(https:\/\/([^)]+)\)/g)].map((m) => m[1]);
  assert.equal(linked.length, text.match(/\$\d/g).length);
  // Anthropic's page of July 2025, as the web archive keeps it, and the same page today.
  assert.match(linked[0], /^web\.archive\.org\/web\/202507\d+\/https:\/\/docs\.anthropic\.com\/.+\/costs$/);
  assert.match(linked[1], /^code\.claude\.com\/docs\/en\/costs$/);
});

test('what the agents answered is what the made-up company holds, and nothing more is promised of an answer', () => {
  const { take, answers } = ASKED.find((a) => a.key === 'tests');
  const no = answers.filter(([yes]) => !yes);
  const n = no.reduce((all, [, , , times]) => all + times, 0);
  const why = readme
    .split(/\n\n/)
    .find((p) => p.includes('ClaudeQL also asks'))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'); // the words as a visitor reads them, a link or not
  assert.match(why, new RegExp(`\\b${n} of ${take} say why they ran no tests:$`));
  const [, , words] = no.sort((a, b) => b[3] - a[3])[0]; // the reason most of them gave: the photo under it shows one saying it
  assert.ok(readme.includes(`One answer: ${words}`), words);
  // "Ask it what it did", says the first line: here it says which agents answer, when, for how much, and that it can be wrong.
  assert.match(why, /\bnext agents answer when they finish\b.*\d cents\b.*\bcan be wrong\b/);
});

test('that code is not sent and that an answer can quote it stand together: six of six strangers took them for a contradiction', () => {
  const sent = readme.split(/\n\n/).find((p) => p.startsWith('**Not sent:**'));
  assert.match(sent, /^\*\*Not sent:\*\* .*\bcode\b.*\n.*\banswer can quote them\b.*\bturn questions off\b/);
});

test('each picture has four files, one for each width and theme, and ends with the small light one', () => {
  const pictures = [...readme.matchAll(/^<p>(?:<a href="[^"]+">)?<picture>\n([\s\S]*?)\n<\/picture>/gm)].map(
    (m) => m[1],
  );
  assert.equal(pictures.length, readme.split('<picture>').length - 1); // after <p>: without it, GitHub empties a <picture>
  for (const p of pictures) {
    const files = [...p.matchAll(/(?:srcset|src)="docs\/images\/([\w-]+)\.\w+"/g)].map((m) => m[1]);
    const name = files[0].replace(/-dark$/, '');
    assert.deepEqual(files, [`${name}-dark`, `${name}-light`, `${name}-phone-dark`, `${name}-phone-light`]);
  }
});

test('it stays short', () => {
  const words = readme
    .replace(/<picture>[\s\S]*?<\/picture>/g, '')
    .replace(/\]\([^)]*\)|<[^>]+>|&nbsp;|[#*`|\[\]·]|---/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  // 370 until it also had to say what connecting sends, which versions the plugin needs, and how to try it, near the top.
  assert.ok(words <= 420, `${words} words`);
});
