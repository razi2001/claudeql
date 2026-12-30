// Connects this computer to a ClaudeQL server, and takes it back. local/cli.mjs runs it:
//   connect app.claudeql.com/c/<code>      disconnect
//   exclude [folder]                       include <folder>
//
// connect trades the address, which works once, for this computer's token. It writes the token into Claude Code's settings,
// sends the last 30 days, so the graph is there at once, then adds the plugin, which asks the questions.
// disconnect ends the token on the server, takes the plugin and all it kept away, and puts the settings back as they were.
//
// The one file it changes outside ~/.claudeql is Claude Code's settings.json: withKeys and withPlugin are all it adds. The
// settings from before are kept, word for word, until disconnect. The token is never printed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { call, targetOf, readJsonFile, settingsFiles, HOME } from '../lib/client.mjs';
import { useProxy } from '../lib/proxy.mjs';
import { COMMAND, REPO } from '../lib/command.mjs';
import { readExcluded, writeExcluded, samePath } from '../lib/exclude.mjs';

const SETTINGS = settingsFiles()[0];
/** The settings as they were before connect, word for word; empty when there was no file. disconnect puts them back. */
const BEFORE = path.join(HOME, 'settings-before.json');
/** All that ClaudeQL keeps in ~/.claudeql for a team's server. The version for one person has its own folder there, local/. */
const KEPT = [
  'sessions',
  'tasks',
  'answers',
  'tickets',
  'cloud-plugin',
  'plugin-src',
  'machine',
  'usage.json',
  'usage.lock',
  'projects.json',
  'rules.json',
  'routines.json',
  'routines-sent.json',
  'queue.jsonl',
  'backoff.json',
  'notice.json',
  'settings-before.json',
];
const PLUGIN = 'claudeql@claudeql';
const LABEL = { darwin: 'Mac', win32: 'Windows PC', linux: 'Linux machine' }[process.platform] ?? 'Computer';

const say = (line) => console.log(line);
const stop = (line) => {
  console.error(line);
  process.exitCode = 1;
};
/** Words of a server, for a terminal: one line, without control signs. */
const plain = (words) =>
  String(words ?? '')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .trim()
    .slice(0, 300);

/** { origin, code, here } of an address as the page shows it. It is https, but for a server on this computer (here). */
export function parse(address) {
  const m = /^(?:(https?):\/\/)?([^/\s@]+)\/c\/([0-9a-f]{32})$/i.exec(String(address ?? '').trim());
  if (!m) return null;
  const here = /^((.+\.)?localhost|127(\.\d+){3}|\[::1\])(:\d+)?$/i.test(m[2]);
  const origin = `${(m[1] ?? (here ? 'http' : 'https')).toLowerCase()}://${m[2]}`;
  return URL.canParse(origin) ? { origin, code: m[3].toLowerCase(), here } : null;
}

// ---------- the settings of Claude Code ----------

const parsed = (text) => JSON.parse(text.replace(/^\uFEFF/, '').trim() || '{}');
/**
 * { text, s }: the settings, and their text or null without a file. What cannot be read or written stops here, before
 * anything changes.
 */
function readSettings() {
  let text = null;
  try {
    text = fs.readFileSync(SETTINGS, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${SETTINGS} cannot be read. Nothing was changed.`);
  }
  let s = {};
  try {
    s = parsed(text ?? '');
  } catch {
    s = null;
  }
  if (!s || typeof s !== 'object' || Array.isArray(s))
    throw new Error(`${SETTINGS} is not valid JSON. Correct it first: nothing was changed.`);
  try {
    if (text !== null) fs.accessSync(SETTINGS, fs.constants.W_OK);
  } catch {
    throw new Error(`${SETTINGS} cannot be written. Nothing was changed.`);
  }
  return { text, s };
}
/** Through a file next to it, so Claude Code never reads half a file. */
function writeSettings(text) {
  const there = fs.existsSync(SETTINGS);
  const file = there ? fs.realpathSync(SETTINGS) : SETTINGS; // a link into a folder of dotfiles stays a link
  const mode = there ? fs.statSync(file).mode : 0o600;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, text, { mode });
  fs.chmodSync(tmp, mode);
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows, while another program reads it.
    fs.writeFileSync(file, text);
    fs.rmSync(tmp, { force: true });
  }
}
/** As Claude Code lays its settings out. */
const laid = (s) => `${JSON.stringify(s, null, 2)}\n`;

/** Claude Code's own cost counter, sent to ClaudeQL. Logs and traces can hold prompts: they stay off. */
const counter = (url, token) => ({
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  OTEL_METRICS_EXPORTER: 'otlp',
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
  OTEL_EXPORTER_OTLP_ENDPOINT: `${url}/api/otel`,
  OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Bearer ${token}`,
  OTEL_LOGS_EXPORTER: 'none',
  OTEL_TRACES_EXPORTER: 'none',
});
const isOurs = (env) => Boolean(env.CLAUDEQL_URL) && env.OTEL_EXPORTER_OTLP_ENDPOINT === `${env.CLAUDEQL_URL}/api/otel`;

/** The settings with this server and token. Telemetry that was set already, here or in the shell (outer), is left alone. */
export function withKeys(s, url, token, outer = process.env) {
  const set = { ...outer, ...s.env };
  const theirs =
    !isOurs(set) && Object.keys(set).some((k) => k.startsWith('OTEL_') || k === 'CLAUDE_CODE_ENABLE_TELEMETRY');
  return { ...s, env: { ...s.env, CLAUDEQL_URL: url, CLAUDEQL_TOKEN: token, ...(theirs ? {} : counter(url, token)) } };
}
/**
 * The settings without the cost counter. It reports dollars with no project, and the server shares them among the projects it
 * knows: those of a folder that is left out would land on the others.
 */
export function withoutCounter(s) {
  if (!isOurs(s.env ?? {})) return s;
  const env = { ...s.env };
  for (const k of Object.keys(counter('', ''))) delete env[k];
  return { ...s, env };
}
/** The settings with the plugin, and where Claude Code gets it from. */
export function withPlugin(s, source, autoUpdate = true) {
  return {
    ...s,
    extraKnownMarketplaces: { ...s.extraKnownMarketplaces, claudeql: { source, autoUpdate } },
    enabledPlugins: { ...s.enabledPlugins, [PLUGIN]: true },
  };
}
/** Whether the plugin is on the disk, by Claude Code's own list. The settings only name what the next session adds. */
const installed = () =>
  [readJsonFile(path.join(path.dirname(SETTINGS), 'plugins', 'installed_plugins.json'), {})?.plugins?.[PLUGIN]]
    .flat()
    .some((x) => x?.scope === 'user');
/**
 * The settings without anything of ClaudeQL: its keys, its plugin, and the "always allow" its tools were given. A part that
 * is empty then goes too.
 */
export function without(s) {
  const out = structuredClone(s);
  out.env = withoutCounter(out).env ?? {};
  const { env } = out;
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDEQL_')) delete env[k];
  delete out.extraKnownMarketplaces?.claudeql;
  delete out.enabledPlugins?.[PLUGIN];
  if (Array.isArray(out.permissions?.allow)) {
    out.permissions.allow = out.permissions.allow.filter((rule) => !String(rule).startsWith('mcp__plugin_claudeql_'));
    if (!out.permissions.allow.length) delete out.permissions.allow;
  }
  for (const k of ['env', 'extraKnownMarketplaces', 'enabledPlugins', 'permissions'])
    if (out[k] && !Object.keys(out[k]).length) delete out[k];
  return out;
}

/**
 * Puts the settings back: word for word when nothing else in them changed since connect, else as they are now without
 * ClaudeQL. before: { text, s }, or null when it is not known.
 */
function putBack(before) {
  const now = without(readSettings().s);
  if (before && isDeepStrictEqual(now, without(before.s)))
    return before.text ? writeSettings(before.text) : fs.rmSync(SETTINGS, { force: true });
  for (const [part, name] of [
    ['extraKnownMarketplaces', 'claudeql'],
    ['enabledPlugins', PLUGIN],
  ]) {
    if (before?.s[part]?.[name] !== undefined) now[part] = { ...now[part], [name]: before.s[part][name] };
  }
  return writeSettings(laid(now));
}

// ---------- the steps of connect ----------

/** ms: it is stopped after that. Not with spawn's own timeout, which holds the terminal for all of it when there is no such command. */
const run = (cmd, args, { ms = 0, ...opt } = {}) =>
  new Promise((done) => {
    const c = spawn(cmd, args, { stdio: 'ignore', windowsHide: true, ...opt });
    const late = ms ? setTimeout(() => c.kill(), ms) : null;
    const end = (ok) => {
      clearTimeout(late);
      done(ok);
    };
    c.on('error', () => end(false));
    c.on('exit', (code) => end(code === 0));
  });
/**
 * One command of Claude Code: true when it worked. On Windows it can be a .cmd, which needs a shell: a word goes in quotes
 * there, and one that could end them is not run.
 */
function claude(...args) {
  const opt = { ms: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } };
  if (process.platform !== 'win32') return run('claude', args, opt);
  return args.some((a) => /["%\r\n]/.test(a))
    ? false
    : run(['claude', ...args.map((a) => `"${a}"`)].join(' '), [], { ...opt, shell: true });
}

/** Sends the last 30 days with the plugin's own sender, and says how that went. */
async function sendMonth(cfg) {
  const began = Date.now();
  await run(process.execPath, [fileURLToPath(new URL('./usage.mjs', import.meta.url))], {
    env: { ...process.env, CLAUDEQL_URL: cfg.url, CLAUDEQL_TOKEN: cfg.token, CLAUDEQL_USAGE_FORCE: '1' },
  });
  const t = readJsonFile(path.join(HOME, 'usage.json'), {})?.targets?.[targetOf(cfg)];
  if (!t?.sentDay || t.failedAt >= began) return 'Your last 30 days follow with your next session.';
  return t.sentAt
    ? 'Your last 30 days are in: counts and names, never prompts or code.'
    : 'No Claude Code session here in the last 30 days: the next one shows by itself.';
}

/** Why a server was not reached. The browser can open a page that this command cannot: it knows a company's own certificates, Node.js does not. */
export function unreached(host, e) {
  const code = String(e.cause?.cause?.code ?? e.cause?.code ?? '');
  if (/SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/.test(code))
    return `Node.js does not know who signed the certificate of ${host}. Set NODE_EXTRA_CA_CERTS to your company's certificate file, then try again.`;
  if (/CERT/.test(code)) return `The certificate of ${host} is for another address, or it is out of date.`;
  return `${host} does not answer. Check the address, then try again.`;
}

/** Trades the code of the address for this computer's token. had: the token this computer has now, if any. */
async function trade({ origin, code }, had) {
  const { host } = new URL(origin);
  // The hash of the token this computer has: the same server knows the computer again by it, another one learns nothing.
  const have = had ? { have: crypto.createHash('sha256').update(had).digest('base64url') } : {};
  try {
    return await call({ url: origin }, 'POST', '/api/connect', { code, label: LABEL, ...have }, 15000);
  } catch (e) {
    if (e.network) throw new Error(unreached(host, e));
    throw new Error(e.status === 'bad-reply' ? `${host} is not a ClaudeQL server.` : plain(e.message));
  }
}

/**
 * Where Claude Code gets the plugin from: ClaudeQL's own repository. Only a server on this computer (here) can name a folder,
 * the one it runs from. What the settings name already (now) stays, unless it is stale: the repository of the first
 * versions, and the folder of a server that ran here, get no updates.
 */
function pluginSource(now, { here }, named) {
  const isPlugin = (dir) =>
    typeof dir === 'string' && fs.existsSync(path.join(dir, '.claude-plugin', 'marketplace.json'));
  const folder = here && isPlugin(named) ? named : null;
  const stale = now?.repo === `${REPO}-plugin` || (now?.source === 'directory' && now.path !== folder);
  if (now && !stale) return { source: now, stale };
  return { source: folder ? { source: 'directory', path: folder } : { source: 'github', repo: REPO }, stale };
}

/** Has Claude Code add the plugin now. False when it could not: the next session adds it, from the settings. */
async function addPlugin(source) {
  const name = source.repo ?? source.path ?? source.url;
  if (typeof name !== 'string') return false;
  return (await claude('plugin', 'marketplace', 'add', name)) && (await claude('plugin', 'install', PLUGIN));
}

// ---------- the commands ----------

export async function connect([address] = []) {
  useProxy();
  const to = parse(address);
  if (!to) return stop('Copy the whole command from ClaudeQL. It ends with an address such as app.claudeql.com/c/…');
  if (process.env.CLAUDE_CODE_REMOTE === 'true')
    return stop('Run this on your own computer: a cloud session is thrown away.');
  try {
    const before = readSettings();
    const list = readExcluded();
    const had = before.s.env?.CLAUDEQL_TOKEN;
    const r = await trade(to, had);
    const cfg = { url: r.url, token: r.token ?? had };
    const market = before.s.extraKnownMarketplaces?.claudeql;
    const { source, stale } = pluginSource(market?.source, to, r.plugin);
    const plugged = (s) => withPlugin(s, source, market?.autoUpdate);
    if (!before.s.env?.CLAUDEQL_URL) {
      fs.mkdirSync(HOME, { recursive: true });
      fs.writeFileSync(BEFORE, before.text ?? '', { mode: 0o600 });
    }
    // The keys and the plugin in one go: who closes the terminal once the graph opens has all of it, and the next session
    // adds the plugin.
    const keyed = withKeys(before.s, cfg.url, cfg.token);
    const out = list.folders.length > 0;
    if (out && isOurs(keyed.env)) writeExcluded({ ...list, counter: true });
    writeSettings(laid(plugged(out ? withoutCounter(keyed) : keyed)));
    say(`Connected to ${plain(r.workspace)} at ${new URL(to.origin).host}.`);

    say(await sendMonth(cfg));
    await call(cfg, 'POST', '/api/v1/connected', {}, 15000).catch(() => {}); // the page that waits opens the graph

    const there = !stale && installed();
    if (stale) await claude('plugin', 'marketplace', 'remove', 'claudeql');
    const added = there || (await addPlugin(source));
    if (!there) writeSettings(laid(plugged(readSettings().s))); // these commands write the settings too
    say(
      added
        ? 'New Claude Code sessions can be asked questions.'
        : 'The next new Claude Code session adds the plugin. The one after it can be asked questions.',
    );
    return say(`To undo: ${COMMAND} disconnect`);
  } catch (e) {
    return stop(e.message);
  }
}

export async function disconnect() {
  useProxy();
  try {
    const { CLAUDEQL_URL: url, CLAUDEQL_TOKEN: token } = readSettings().s.env ?? {};
    if (!url && !token) return say('This computer is not connected.');
    const { folders } = readExcluded();
    const gone = (e) => (e.status === 401 ? {} : null); // 401: revoked there before
    const r = await call({ url, token }, 'POST', '/api/v1/disconnect', {}, 15000).catch(gone);
    const text = fs.existsSync(BEFORE) ? fs.readFileSync(BEFORE, 'utf8') : null;
    const before = text === null ? null : { text, s: parsed(text) };
    if (before?.s.enabledPlugins?.[PLUGIN] === undefined) {
      await claude('plugin', 'uninstall', PLUGIN);
      await claude('plugin', 'marketplace', 'remove', 'claudeql');
    }
    putBack(before);
    // What was left out stays so, whole: the next server knows nothing of these folders yet.
    writeExcluded({ folders: folders.map((f) => ({ ...f, since: 0 })), counter: false });
    for (const f of KEPT) fs.rmSync(path.join(HOME, f), { recursive: true, force: true });
    try {
      fs.rmdirSync(HOME);
    } catch {
      /* the version for one person is there, or it is gone */
    }
    say(
      r
        ? 'Disconnected. What was sent stays with your team.'
        : `Disconnected here. ${plain(url)} was not told: revoke this computer there, in Settings, Machines.`,
    );
    if (r?.cloud) say('Your cloud routines stop sending too. Remove the plugin claudeql-cloud on claude.ai.');
    return undefined;
  } catch (e) {
    return stop(e.message);
  }
}

/** Leaves a folder and all that is in it out, from now on. Without a folder: says which ones are. */
export async function exclude([folder] = []) {
  try {
    const list = readExcluded();
    if (!folder) {
      if (!list.folders.length) return say('Every folder is counted.');
      return say(['Left out:', ...list.folders.map((f) => `  ${f.path}`)].join('\n'));
    }
    const dir = path.resolve(folder);
    if (!fs.existsSync(dir)) return stop(`There is no folder ${dir}.`);
    if (list.folders.some((f) => samePath(f.path) === samePath(dir))) return say(`${dir} is left out already.`);
    const { s } = readSettings();
    const connected = Boolean(s.env?.CLAUDEQL_URL);
    const counted = isOurs(s.env ?? {});
    const folders = [...list.folders, { path: dir, since: connected ? Date.now() : 0 }];
    writeExcluded({ folders, counter: list.counter || counted });
    if (counted) writeSettings(laid(withoutCounter(s)));
    say(`Left out from now on: ${dir}`);
    if (connected) say('What was sent before stays with your team.');
    if (counted)
      say(
        "Claude Code's cost counter is off, as it cannot tell folders apart: cost is now an estimate. Restart the Claude Code sessions that are open.",
      );
    return say(`To undo: ${COMMAND} include "${dir}"`);
  } catch (e) {
    return stop(e.message);
  }
}

/** Counts a folder again. */
export async function include([folder] = []) {
  if (!folder) return stop('Which folder? See the list with: exclude');
  try {
    const list = readExcluded();
    const dir = path.resolve(folder);
    const folders = list.folders.filter((f) => samePath(f.path) !== samePath(dir));
    if (folders.length === list.folders.length) return stop(`${dir} is not on the list. See it with: exclude`);
    const { s } = readSettings();
    const { CLAUDEQL_URL: url, CLAUDEQL_TOKEN: token } = s.env ?? {};
    if (!folders.length && list.counter && url && token) writeSettings(laid(withKeys(s, url, token)));
    writeExcluded({ ...list, folders });
    return say(`Counted again: ${dir}`);
  } catch (e) {
    return stop(e.message);
  }
}
