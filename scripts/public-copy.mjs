#!/usr/bin/env node
// Makes a clean copy of this repository to publish: no history, only the files on the list below, nothing private in them.
//
//   node scripts/public-copy.mjs <new folder>     check, copy, run the tests in the copy
//   node scripts/public-copy.mjs --check          check only, write nothing
//   node scripts/public-copy.mjs --check <folder> check every file of a folder, whatever the list says
//
//   --names <file>    the private names, one per line. Without it: info/private-names in the git folder
//   --without-names   go on with no such file: only what has a shape (keys, e-mails, paths, ids) is found
//   --with-new        also files git does not know yet (ignored files never)
//   --no-tests        do not run the tests in the copy
//
// In the names file, # starts a comment, * stands for any letters, and a space, - and _ are the same.
// A name is never printed: a finding says which line of that file it is.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** What goes out. A file no line here names stays home, and is listed. */
export const ALLOW = [
  /^README\.md$/,
  /^(LICENSE|NOTICE|package\.json|compose\.yaml|docker-compose\.yml)$/,
  /^\.(gitignore|gitattributes|env\.example)$/,
  /^\.claude-plugin\/marketplace\.json$/,
  /^\.github\/CODEOWNERS$/,
  /^\.github\/([\w-]+\/)?[\w.-]+\.(md|ya?ml)$/,
  /^demo\/[\w-]+\.(mjs|js|css|png)$/,
  /^docker\/Dockerfile(\.dockerignore)?$/,
  /^docs\/[\w-]+\.md$/,
  /^docs\/images\/[\w-]+\.(png|webp|svg|gif)$/,
  /^local\/([\w-]+\/)*[\w.-]+\.(mjs|js|css|html|svg|json|md)$/,
  /^plugin\/(LICENSE|README\.md|\.mcp\.json|\.claude-plugin\/plugin\.json|hooks\/hooks\.json)$/,
  /^plugin\/(lib|scripts)\/[\w-]+\.mjs$/,
  /^plugin\/skills\/[\w-]+\/[\w-]+\.md$/,
  /^scripts\/[\w-]+\.mjs$/,
  /^server\/(routes\/)?[\w-]+\.mjs$/,
  /^test\/[\w.-]+\.mjs$/,
  /^web\/[\w-]+\.(mjs|js|css|html|svg)$/,
  /^web\/css\/[\w-]+\.css$/,
];
/** Tests of what stays home: the site and the way it is hosted. */
const HOME_TESTS = /^test\/(site(-[\w-]+)?|hosting)\.test\.mjs$/;
export const allowed = (file) => ALLOW.some((re) => re.test(file)) && !HOME_TESTS.test(file);

const SECRETS = [
  ['an Anthropic or OpenAI key', /\bsk-(?:ant-|proj-)?[\w-]{32,}/g],
  ['a live Stripe or Clerk key', /\b[prs]k_live_[\w=]{8,}/g],
  ['a Clerk or Stripe test key', /\b[ps]k_test_[\w=]{16,}/g],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{20,})/g],
  ['a ClaudeQL machine token', /\bai_[\w-]{32}(?![\w-])/g],
  ['an AWS key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['a Google key', /\bAIza[\w-]{35}/g],
  ['a Slack token', /\bxox[abeprs]-[\w-]{10,}/g],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}/g],
  ['a GitLab token', /\bglpat-[\w-]{20}/g],
  ['a Fly token', /\bfo1_[\w-]{20,}|\bFlyV1 [\w+/=,-]{20,}/g],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY/g],
  ['a signed token (JWT)', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  ['a password in an address', /\b[a-z][a-z+]*:\/\/[^\s/:@'"`$<{]+:[^\s/@'"`$<{]{3,}@/gi],
];

const EMAIL = /\b[\w.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi;
// Domains nobody can own (RFC 2606), the stand-in company, and the few made-up mailboxes the tests need on a real domain.
const MADE_UP_DOMAIN =
  /@(?:[a-z0-9-]+\.)*(?:test|example|invalid|localhost|example\.(?:com|org|net)|acme\.(?:com|dev))$/i;
const FINE_EMAILS = new Set([
  'noreply@anthropic.com',
  'git@github.com',
  'you@company.com',
  'someone@gmail.com',
  'x@gmail.com',
  'ana@x.io',
  'a@x.io',
  'b@x.io',
]);
const isEmail = (s) =>
  !/\.(png|webp|svg|gif|jpe?g|css|m?js)$/i.test(s) && !MADE_UP_DOMAIN.test(s) && !FINE_EMAILS.has(s.toLowerCase());

// The one address people can write to, in the one page that gives it: as a hash, so that no other file holds it. Anywhere else it is a finding.
const CONTACT = { 'docs/data-and-privacy.md': 'ac3877f2961378a0495497cc69161ed70b5a5deb391a2c96edbde63463f580e3' };
const isContact = (file, s) =>
  Object.hasOwn(CONTACT, file) && createHash('sha256').update(s).digest('hex') === CONTACT[file];

// C:\Users\x, C:/Users/x, /Users/x, /home/x, and x in the folder names Claude Code makes of them (C--Users-x-...).
const HOME =
  /(?:\b[a-z]:(?:\\+|\/+)Users(?:\\+|\/+)|(?<![\w.#-])\/(?:Users|home)\/|(?<![a-z0-9])(?:[a-z]-)?-(?:Users|home)-)([\w.]+)/gi;
const MADE_UP_USER = /^(?:.|me|you|user|username|name|node|runner|adam|john|lina|sara|ana|bob|dev)$/i;

// Ids that claude.ai and the API give. A made-up one repeats a character, as in session_01AAAAAAAAAAAAAAAAAAAAAA. The address of a film or
// a picture on GitHub ends in one too, and that one is public.
const LIVE_ID = /(?<![A-Za-z0-9])(?:trig|session|cse|toolu|msg|req|org|user|sess)_(?=\w*\d)[A-Za-z0-9]{20,}/g;
const UUID =
  /(?<![0-9a-f]|github\.com\/user-attachments\/assets\/)[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi;
const isLive = (s) => !/(\w)\1{3}|12345/.test(s);

/** The names file as patterns, each with its line number. */
export function readNames(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const name = raw.replace(/#.*/, '').trim();
    if (!name) return;
    if (name.replace(/[^\p{L}\p{N}]/gu, '').length < 3)
      throw new Error(`Line ${i + 1} of the names file is too short: it would match everywhere.`);
    const body = name
      .split(/([*]|[\s_-]+)/)
      .map((p) =>
        p === '*' ? '[\\p{L}\\p{N}]*' : /^[\s_-]+$/.test(p) ? '[\\s_-]+' : p.replace(/[.\\^$+?()[\]{}|/]/g, '\\$&'),
      )
      .join('');
    out.push({ line: i + 1, re: new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu') });
  });
  return out;
}

const isText = (buf) => !buf.includes(0);
const PICTURE = /\.(png|webp|gif|jpe?g)$/i;

/** What a picture says about its maker: the text and camera chunks of PNG and WebP. */
function pictureNotes(buf) {
  const found = [];
  if (buf.subarray(1, 4).toString() === 'PNG') {
    for (let at = 8; at + 8 <= buf.length; at += 12 + buf.readUInt32BE(at)) {
      const kind = buf.toString('latin1', at + 4, at + 8);
      if (/^(tEXt|iTXt|zTXt|eXIf)$/.test(kind)) found.push(kind);
    }
  } else if (buf.toString('latin1', 8, 12) === 'WEBP') {
    for (let at = 12; at + 8 <= buf.length;) {
      const kind = buf.toString('latin1', at, at + 4);
      if (/^(EXIF|XMP )$/.test(kind)) found.push(kind.trim());
      const size = buf.readUInt32LE(at + 4);
      at += 8 + size + (size % 2);
    }
  }
  return found;
}

/**
 * Everything private in a file: [{ file, line, col, what }]. The text itself is never in a finding, so a log can be shared.
 */
export function inspect(file, buf, names = []) {
  const found = [];
  const text = buf
    .toString(isText(buf) ? 'utf8' : 'latin1')
    .replace(EMAIL, (s) => (isContact(file, s) ? ' '.repeat(s.length) : s));
  const add = (index, what) => {
    const before = text.slice(0, index);
    found.push({ file, line: before.split('\n').length, col: index - before.lastIndexOf('\n'), what });
  };
  for (const [what, re] of SECRETS) for (const m of text.matchAll(re)) add(m.index, what);
  for (const { line, re } of names) {
    if (file.match(re))
      found.push({ file, line: 0, col: 0, what: `the file's own name has the private name of line ${line}` });
    for (const m of text.matchAll(re)) add(m.index, `the private name of line ${line}`);
  }
  if (isText(buf)) {
    for (const m of text.matchAll(EMAIL)) if (isEmail(m[0])) add(m.index, 'an e-mail address');
    for (const m of text.matchAll(HOME)) if (!MADE_UP_USER.test(m[1])) add(m.index, "a path in somebody's home folder");
    for (const m of text.matchAll(LIVE_ID)) if (isLive(m[0])) add(m.index, 'an id of a live service');
    for (const m of text.matchAll(UUID))
      if (isLive(m[0])) add(m.index, 'an id that looks real (a made-up one repeats a digit four times)');
  } else {
    for (const kind of pictureNotes(buf))
      found.push({ file, line: 0, col: 0, what: `notes inside the picture (${kind})` });
  }
  return found.sort((a, b) => a.line - b.line || a.col - b.col);
}

const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });

/** The files to publish, with their bytes (text with LF, whatever this checkout has), and the ones that stay. */
export function collect(root, { withNew = false } = {}) {
  const list = git(root, 'ls-files', '-z', '--cached', ...(withNew ? ['--others', '--exclude-standard'] : []))
    .split('\0')
    .filter(Boolean);
  const files = new Map(),
    out = [];
  for (const file of [...new Set(list)].sort()) {
    const full = path.join(root, file);
    const st = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!st) continue; // deleted here, not committed yet
    if (!allowed(file) || !st.isFile()) {
      out.push(file);
      continue;
    }
    const buf = fs.readFileSync(full);
    files.set(file, isText(buf) ? Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : buf);
  }
  return { files, out };
}

/** The line of a README that waits for its film, or 0. A film plays on GitHub only as an address that GitHub gives, alone on its line, and it
 *  gives one that everybody can open only when the repository is public: until then a comment holds the place. */
export const filmMissing = (readme) => readme.split(/\r?\n/).indexOf('<!-- film -->') + 1;

/** Lines that point to something that stays home: a reader would find nothing there. */
export function deadEnds({ files, out }) {
  const homes = new Set([...files.keys()].flatMap((f) => f.split('/').map((_, i, all) => all.slice(0, i).join('/'))));
  const gone = new Set(out);
  for (const f of out)
    for (let d = path.posix.dirname(f); d.includes('/'); d = path.posix.dirname(d)) if (!homes.has(d)) gone.add(d);
  const found = [];
  for (const [file, buf] of files) {
    if (!isText(buf)) continue;
    buf
      .toString('utf8')
      .split('\n')
      .forEach((line, i) => {
        if ([...gone].some((g) => line.includes(g))) found.push({ file, line: i + 1 });
      });
  }
  return found;
}

function folder(dir) {
  const files = new Map();
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(e.parentPath, e.name),
      file = path.relative(dir, full).split(path.sep).join('/');
    if (file === '.git' || file.startsWith('.git/') || e.isDirectory()) continue;
    if (!e.isFile()) throw new Error(`${file} is a link: not checked.`);
    files.set(file, fs.readFileSync(full));
  }
  return files;
}

function loadNames(root, { names, withoutNames }) {
  if (withoutNames) return [];
  const file = names ?? path.resolve(root, git(root, 'rev-parse', '--git-common-dir').trim(), 'info', 'private-names');
  if (!fs.existsSync(file))
    throw new Error(`No list of private names at ${file}. Write one (a name per line), or say --without-names.`);
  const inside = path.relative(root, path.resolve(file)).split(path.sep).join('/');
  if (!inside.startsWith('..') && !path.isAbsolute(inside) && git(root, 'ls-files', '--', inside))
    throw new Error('The list of private names is in git: take it out first.');
  const list = readNames(fs.readFileSync(file, 'utf8'));
  if (!list.length) throw new Error('The list of private names is empty.');
  return list;
}

/** The tests of the copy, with none of this machine's ClaudeQL settings. */
function runTests(dir) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(CLAUDE|OTEL_|NODE_TEST_CONTEXT|NODE_OPTIONS)/i.test(k)),
  );
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/*.test.mjs'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  const lines = (r.stdout ?? '').split('\n');
  return {
    ok: r.status === 0 && lines.some((l) => /^# pass [1-9]/.test(l)),
    said: lines.filter((l) => /^# (tests|pass|fail) |^\s*not ok /.test(l)),
  };
}

export function main(argv, { root = path.resolve(import.meta.dirname, '..'), log = console.log } = {}) {
  const opts = {},
    rest = [];
  const flags = {
    '--check': 'check',
    '--without-names': 'withoutNames',
    '--with-new': 'withNew',
    '--no-tests': 'noTests',
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--names' && argv[i + 1]) opts.names = path.resolve(argv[++i]);
    else if (flags[argv[i]]) opts[flags[argv[i]]] = true;
    else if (argv[i].startsWith('-')) throw new Error(`Unknown option ${argv[i]}.`);
    else rest.push(path.resolve(argv[i]));
  }
  const target = rest[0];
  if (rest.length > 1 || (!target && !opts.check)) throw new Error('Say one new folder, or --check.');
  if (target && !opts.check) {
    if (fs.existsSync(target) && (!fs.statSync(target).isDirectory() || fs.readdirSync(target).length))
      throw new Error(`${target} is not an empty folder.`);
    if (!path.relative(root, target).startsWith('..') && !path.isAbsolute(path.relative(root, target)))
      throw new Error('The copy cannot be inside this repository.');
  }

  const names = loadNames(root, opts);
  const picked = target && opts.check ? { files: folder(target), out: [] } : collect(root, opts);
  if (!picked.files.size) throw new Error('No file to check.');
  const found = [...picked.files].flatMap(([file, buf]) => inspect(file, buf, names));

  if (picked.out.length)
    log(`Stays home, not on the list (${picked.out.length}):\n${picked.out.map((f) => `  ${f}`).join('\n')}`);
  const dead = deadEnds(picked);
  if (dead.length)
    log(`Points to a file that stays home (${dead.length}):\n${dead.map((d) => `  ${d.file}:${d.line}`).join('\n')}`);
  const pictures = [...picked.files.keys()].filter((f) => PICTURE.test(f)).length;
  if (pictures) log(`${pictures} pictures: what they show is not checked. Look at them.`);
  const line = filmMissing(picked.files.get('README.md')?.toString('utf8') ?? '');
  if (line)
    log(
      `The film is missing: README.md:${line} waits for its address (github.com/user-attachments/...), alone on that line.`,
    );
  if (opts.withoutNames) log('Private names were not checked.');
  if (found.length) {
    log(
      `Private, so nothing is copied (${found.length}):\n${found.map((f) => `  ${f.file}${f.line ? `:${f.line}:${f.col}` : ''}  ${f.what}`).join('\n')}`,
    );
    return 1;
  }
  log(`${picked.files.size} files checked, nothing private found.`);
  if (opts.check) return 0;

  for (const [file, buf] of picked.files) {
    const to = path.join(target, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, buf);
  }
  if (!opts.noTests) {
    const t = runTests(target);
    log(t.said.join('\n'));
    if (!t.ok) {
      log(`The tests fail in ${target}: do not publish it.`);
      return 1;
    }
    const extra = [...folder(target).keys()].filter((f) => !picked.files.has(f));
    if (extra.length) {
      log(`The tests left files in the copy:\n${extra.map((f) => `  ${f}`).join('\n')}`);
      return 1;
    }
  }
  log(`The copy is in ${target}. It has no git history.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
