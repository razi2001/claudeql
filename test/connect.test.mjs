// One command connects a computer and one takes it back: the address works once, the token is seen by nobody, and the settings come back
// word for word. Then what the page that waits is told, and what an open page asks to know that something came.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, PLUGIN_NODE, startServer, client, signUp, enter, tempDir, transcript } from './helpers.mjs';
import { hashToken } from '../server/db.mjs';
import { COMMAND, NEEDS } from '../plugin/lib/command.mjs';
import { parse, unreached, withKeys, withPlugin, without } from '../plugin/scripts/connect.mjs';

const CODE = '0123456789abcdef0123456789abcdef';
const settingsOf = (home) => path.join(home, '.claude', 'settings.json');
const write = (home, text) => {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(settingsOf(home), text);
};
const text = (home) => fs.readFileSync(settingsOf(home), 'utf8');
const read = (home) => JSON.parse(text(home));
const kept = (home) => {
  try {
    return fs.readdirSync(path.join(home, '.claudeql'));
  } catch {
    return [];
  }
};

/** The command in a home of its own. Without `claude` on its path nothing is installed, and the command says so. claude: the folder of a stand-in. closed: when the terminal goes. node: another one than PLUGIN_NODE. */
const run = (home, args, { claude, closed, node = PLUGIN_NODE, ...more } = {}) =>
  new Promise((done) => {
    const env = {
      HOME: home,
      USERPROFILE: home,
      CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
      PATH: claude ?? home,
      ...more,
    };
    for (const k of ['SystemRoot', 'ComSpec', 'PATHEXT', 'CLAUDEQL_PATIENCE'])
      if (process.env[k]) env[k] = process.env[k];
    const c = spawn(node, [path.join(ROOT, 'local', 'cli.mjs'), ...args], { env });
    let out = '';
    for (const s of [c.stdout, c.stderr])
      s.on('data', (d) => {
        out += d;
      });
    c.on('exit', (code) => done({ code, out }));
    closed?.then(() => c.kill('SIGKILL'));
  });
/** Claude Code's list of the plugins on the disk. */
const listOf = (home) => path.join(home, '.claude', 'plugins', 'installed_plugins.json');
const list = (home) => {
  fs.mkdirSync(path.dirname(listOf(home)), { recursive: true });
  fs.writeFileSync(
    listOf(home),
    JSON.stringify({ version: 2, plugins: { 'claudeql@claudeql': [{ scope: 'user', version: '0.22.0' }] } }),
  );
};
/**
 * A stand-in for Claude Code: it writes down what it was asked, lays the settings out as the real one does, with its keys in another order, and
 * keeps the list of what is on the disk. slow: it is not through before its folder is taken away.
 */
function standIn(dir, { slow = false } = {}) {
  const js = path.join(dir, 'claude.mjs');
  fs.writeFileSync(
    js,
    slow
      ? `import fs from 'node:fs'; setInterval(() => fs.existsSync(${JSON.stringify(js)}) || process.exit(1), 50); setTimeout(() => process.exit(1), 300000);`
      : `import fs from 'node:fs'; import path from 'node:path';
    const a = process.argv.slice(2), f = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), P = 'claudeql@claudeql';
    fs.appendFileSync(${JSON.stringify(path.join(dir, 'asked'))}, a.slice(0, 3).join(' ') + '\\n');
    let { enabledPlugins = {}, extraKnownMarketplaces = {}, ...s } = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\\uFEFF/, ''));
    if (a[1] === 'install') enabledPlugins[P] = true; if (a[1] === 'uninstall') delete enabledPlugins[P];
    if (a[2] === 'add') extraKnownMarketplaces.claudeql = { source: { source: 'github', repo: a[3] } }; if (a[2] === 'remove') delete extraKnownMarketplaces.claudeql;
    fs.writeFileSync(f, JSON.stringify({ enabledPlugins, extraKnownMarketplaces, ...s }, null, 2) + '\\n');
    const list = path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'); fs.mkdirSync(path.dirname(list), { recursive: true });
    if (a[2] !== 'add') fs.writeFileSync(list, JSON.stringify({ version: 2, plugins: a[1] === 'install' ? { [P]: [{ scope: 'user' }] } : {} }));`,
  );
  if (process.platform === 'win32')
    fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "${js}" %*\r\n`);
  else
    fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
  return { claude: dir, asked: () => fs.readFileSync(path.join(dir, 'asked'), 'utf8').trim().split('\n') };
}
/** A server with a workspace, its lead signed in, and a home of its own. f gets them and address(), which makes a new one. */
async function lab(f, opts) {
  const s = await startServer(opts);
  const home = tempDir();
  const lead = client(s.origin);
  try {
    await signUp(lead, s.origin, undefined, { deploy: false });
    await f({ s, home, lead, address: async () => (await lead.post('/api/app/connect')).data.address });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    await s.close();
  }
}

test('an address is https, but for this computer, and nothing else is taken for one', () => {
  assert.deepEqual(parse(`app.example.com/c/${CODE}`), { origin: 'https://app.example.com', code: CODE, here: false });
  assert.deepEqual(parse(`localhost:4330/c/${CODE}`), { origin: 'http://localhost:4330', code: CODE, here: true });
  assert.equal(parse(`http://10.0.0.4:4330/c/${CODE}`).origin, 'http://10.0.0.4:4330', 'http where the page says http');
  assert.equal(
    parse(`localhost.example.com/c/${CODE}`).origin,
    'https://localhost.example.com',
    'a name that only begins like this computer',
  );
  for (const x of [
    '',
    'hello',
    'app.example.com',
    'app.example.com/c/',
    `ftp://app.example.com/c/${CODE}`,
    `app.example.com/c/${CODE}0`,
    `me@app.example.com/c/${CODE}`,
  ])
    assert.equal(parse(x), null, x);
});

test('connect runs on an older Node than the rest: a team needs no SQLite on its computers', async () => {
  const dir = tempDir();
  /** The command, told that its Node is another one. It is the Node of the tests: 18.17 itself does not know --import. */
  const on = (version, ...args) => {
    const pre = path.join(dir, `${version}.mjs`);
    fs.writeFileSync(pre, `Object.defineProperty(process.versions, 'node', { value: '${version}' });`);
    return run(dir, args, { node: process.execPath, NODE_OPTIONS: `--import=${pathToFileURL(pre).href}` });
  };
  try {
    assert.deepEqual(await on('18.17.0', 'disconnect'), { code: 0, out: 'This computer is not connected.\n' });
    assert.match((await on('20.20.2', 'connect')).out, /^Copy the whole command from ClaudeQL/);
    assert.deepEqual(await on('18.16.1', 'connect', `app.example.com/c/${CODE}`), {
      code: 1,
      out: 'ClaudeQL needs Node 18.17 or later, and this is 18.16.1. Get it from https://nodejs.org, then run this again.\n',
    });
    assert.match(
      (await on('20.20.2')).out,
      /^ClaudeQL needs Node 22\.13 or later/,
      'the version for one person keeps its data in SQLite',
    );
    assert.match(NEEDS, /^Needs Node 18\.17\b/, 'and the page says the same');
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).engines.node,
      '>=18.17',
      'or npm prints "Unsupported engine" before the command says a word',
    );
    assert.match(fs.readFileSync(path.join(ROOT, 'plugin', 'README.md'), 'utf8'), /The command needs Node 18\.17,/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a server that answers on 127.0.0.1 alone, as npm start and the container do, is found by its name', async () => {
  const server = http.createServer((_, res) =>
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Copy a new command."}'),
  );
  await new Promise((r) => {
    server.listen(0, '127.0.0.1', r);
  });
  const home = tempDir();
  try {
    assert.deepEqual(await run(home, ['connect', `localhost:${server.address().port}/c/${CODE}`]), {
      code: 1,
      out: 'Copy a new command.\n',
    });
  } finally {
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('telemetry that goes somewhere else is left alone, and what was there comes back', () => {
  const url = 'https://app.example.com';
  const mine = { model: 'opus', env: { FOO: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://collector.example.com' } };
  const on = withKeys(mine, url, 't', {});
  assert.equal(on.env.OTEL_EXPORTER_OTLP_ENDPOINT, 'https://collector.example.com');
  assert.equal(on.env.CLAUDE_CODE_ENABLE_TELEMETRY, undefined);
  assert.deepEqual(without(on), mine);
  assert.deepEqual(
    Object.keys(withKeys({}, url, 't', { CLAUDE_CODE_ENABLE_TELEMETRY: '1' }).env),
    ['CLAUDEQL_URL', 'CLAUDEQL_TOKEN'],
    'set in the shell: left alone too',
  );
  const plain = { model: 'opus' };
  const ours = withKeys(plain, url, 't', {});
  assert.deepEqual(
    [ours.env.OTEL_LOGS_EXPORTER, ours.env.OTEL_TRACES_EXPORTER],
    ['none', 'none'],
    'they can hold prompts',
  );
  assert.equal(
    withKeys(ours, url, 'next', {}).env.OTEL_EXPORTER_OTLP_HEADERS,
    'Authorization=Bearer next',
    'ours follows a new token',
  );
  assert.deepEqual(without(ours), plain);
});

test('an address connects one computer, once, for ten minutes, and only its hash is kept', () =>
  lab(async ({ s, lead }) => {
    const make = async () => (await lead.post('/api/app/connect')).data;
    const trade = (code, more) => client(s.origin).post('/api/connect', { code, ...more });
    const page = await make();
    const code = page.address.split('/c/')[1];
    assert.equal(page.command, `${COMMAND} connect ${page.address}`);
    assert.equal(page.needs, NEEDS);
    assert.equal(s.app.db.get('SELECT COUNT(*) AS n FROM one_time_codes WHERE code_hash = ?', code).n, 0);
    const c = (await trade(code, { label: 'Mac' })).data;
    assert.equal(c.workspace, 'Acme');
    assert.ok(c.token);
    assert.equal((await trade(code)).status, 404, 'used');
    const next = (await make()).address.split('/c/')[1];
    s.app.db.run('UPDATE one_time_codes SET expires_at = ?', new Date(Date.now() - 1000).toISOString());
    assert.equal((await trade(next)).status, 404, 'too old');
    assert.equal(
      (await client(s.origin).post('/api/app/connect')).status,
      401,
      'only a person who is signed in makes one',
    );

    const label = () => s.app.db.all('SELECT label FROM connections ORDER BY created_at, rowid').map((x) => x.label);
    assert.deepEqual(label(), ['Mac']);
    const again = (await trade((await make()).address.split('/c/')[1], { label: 'Mac', have: hashToken(c.token) }))
      .data;
    assert.equal(again.token, null, 'the same computer keeps the token it has');
    assert.deepEqual(label(), ['Mac']);
    // The page was loaded again after the command was copied, or it made a new address because the first one gets old: what was copied works.
    const [copied, shown] = [await make(), await make()].map((x) => x.address.split('/c/')[1]);
    assert.equal((await trade(copied, { label: 'Mac', have: hashToken('another') })).status, 200);
    assert.deepEqual(label(), ['Mac', 'Mac 2'], 'another computer has a name of its own');
    assert.equal((await trade(shown)).status, 404, 'and one that was used ends the others');
  }));

test('a settings file that cannot be read as it is stops the command before anything changes', () =>
  lab(async ({ home, address }) => {
    const to = await address();
    for (const broken of ['{ "theme": "dark", }', '[]', '{ "theme"']) {
      write(home, broken);
      const r = await run(home, ['connect', to]);
      assert.equal(r.code, 1);
      assert.match(r.out, /settings\.json is not valid JSON\. Correct it first: nothing was changed\./);
      assert.equal(text(home), broken);
      assert.deepEqual(kept(home), []);
    }
    write(home, '{}');
    assert.equal((await run(home, ['connect', to])).code, 0, 'the address was not used up');
  }));

test('connect writes the settings, disconnect ends the token and gives them back word for word', () =>
  lab(async ({ s, home, address }) => {
    const bin = tempDir();
    try {
      const { claude, asked } = standIn(bin);
      // Tabs, line ends of Windows, a byte order mark, keys in an order of one's own, no line at the end; then no file at all.
      for (const before of [
        '\uFEFF{\r\n\t"theme": "dark",\r\n\t"permissions": { "allow": ["Bash(npm test)"] },\r\n\t"enabledPlugins": { "other@place": true }\r\n}',
        null,
      ]) {
        if (before === null) fs.rmSync(settingsOf(home), { force: true });
        else write(home, before);
        const on = await run(home, ['connect', await address()], { claude });
        assert.equal(on.code, 0, on.out);
        assert.match(
          on.out,
          /^Connected to Acme at localhost:\d+\.\nNo Claude Code session here in the last 30 days: the next one shows by itself\.\nNew Claude Code sessions can be asked questions\.\nTo undo: /,
        );
        const { CLAUDEQL_TOKEN: token, CLAUDEQL_URL: url } = read(home).env;
        assert.equal(url, s.origin);
        assert.ok(!on.out.includes(token), 'the token is not printed');
        assert.equal(read(home).enabledPlugins['claudeql@claudeql'], true);
        if (before) assert.deepEqual([read(home).theme, read(home).enabledPlugins['other@place']], ['dark', true]);
        const off = await run(home, ['disconnect'], { claude });
        assert.equal(off.out, 'Disconnected. What was sent stays with your team.\n');
        if (before === null) assert.ok(!fs.existsSync(settingsOf(home)), 'there was no file: there is none');
        else assert.equal(text(home), before);
        assert.deepEqual(kept(home), [], 'nothing of it stays');
        assert.equal(
          (await client(s.origin).post('/api/v1/disconnect', {}, { authorization: `Bearer ${token}` })).status,
          401,
          'the token no longer works',
        );
      }
      assert.deepEqual(asked().slice(0, 4), [
        'plugin marketplace add',
        'plugin install claudeql@claudeql',
        'plugin uninstall claudeql@claudeql',
        'plugin marketplace remove',
      ]);
      assert.equal((await run(home, ['disconnect'], { claude })).out, 'This computer is not connected.\n');
    } finally {
      fs.rmSync(bin, { recursive: true, force: true });
    }
  }));

test('what changed since connect stays, and so does a plugin that was there before', () =>
  lab(async ({ home, address }) => {
    const before = {
      model: 'opus',
      enabledPlugins: { 'claudeql@claudeql': true },
      extraKnownMarketplaces: { claudeql: { source: { source: 'github', repo: 'razi2001/claudeql' } } },
    };
    write(home, JSON.stringify(before));
    list(home);
    const on = await run(home, ['connect', await address()]);
    assert.match(
      on.out,
      /New Claude Code sessions can be asked questions\./,
      'the plugin is there already: nothing to add',
    );
    assert.deepEqual(read(home).enabledPlugins, before.enabledPlugins);
    write(
      home,
      JSON.stringify({
        ...read(home),
        theme: 'light',
        permissions: { allow: ['mcp__plugin_claudeql_claudeql__query', 'Bash(ls)'] },
      }),
    );
    await run(home, ['connect', await address()]); // once more, on the same computer: what to put back is still from before the first
    await run(home, ['disconnect']);
    assert.deepEqual(read(home), { ...before, theme: 'light', permissions: { allow: ['Bash(ls)'] } });
  }));

test('a plugin nobody updates any more is taken from its home, and one that is there updates itself', () =>
  lab(async ({ home, address }) => {
    const bin = tempDir();
    try {
      const { claude, asked } = standIn(bin);
      const was = (source, more) =>
        write(
          home,
          JSON.stringify({
            enabledPlugins: { 'claudeql@claudeql': true },
            extraKnownMarketplaces: { claudeql: { source, ...more } },
          }),
        );
      const HOME = { source: 'github', repo: 'razi2001/claudeql' };
      // From the repository of its first versions, and from the folder of a server that ran on this computer.
      for (const source of [
        { source: 'github', repo: 'razi2001/claudeql-plugin' },
        { source: 'directory', path: bin },
      ]) {
        was(source);
        list(home);
        assert.match(
          (await run(home, ['connect', await address()], { claude })).out,
          /New Claude Code sessions can be asked questions\./,
        );
        assert.deepEqual(asked().slice(-3), [
          'plugin marketplace remove',
          'plugin marketplace add',
          'plugin install claudeql@claudeql',
        ]);
        assert.deepEqual(read(home).extraKnownMarketplaces.claudeql, { source: HOME, autoUpdate: true });
      }
      // One person alone updates it by hand. For a team it does so itself, unless somebody said no; a company's own copy stays one.
      const n = asked().length;
      for (const [source, more, autoUpdate] of [
        [HOME, {}, true],
        [HOME, { autoUpdate: false }, false],
        [{ source: 'github', repo: 'acme/claudeql' }, {}, true],
      ]) {
        was(source, more);
        await run(home, ['connect', await address()], { claude });
        assert.deepEqual(read(home).extraKnownMarketplaces.claudeql, { source, autoUpdate });
      }
      assert.equal(asked().length, n, 'Claude Code is asked for nothing it has');
    } finally {
      fs.rmSync(bin, { recursive: true, force: true });
    }
  }));

test('whoever closes the terminal once the graph opens has the plugin too', () =>
  lab(async ({ home, lead, address }) => {
    const [slow, bin] = [tempDir(), tempDir()];
    try {
      const mine = '{"theme":"dark"}',
        source = { source: 'github', repo: 'razi2001/claudeql' };
      write(home, mine);
      // The page is told that the command is through, and opens the graph. Claude Code is still adding the plugin when the terminal goes.
      const through = (async () => {
        while (['todo', 'on'].includes((await lead.get('/api/app/connect')).data.state))
          await new Promise((r) => setTimeout(r, 40));
      })();
      const cut = await run(home, ['connect', await address()], {
        claude: standIn(slow, { slow: true }).claude,
        closed: through,
      });
      assert.match(cut.out, /^Connected to Acme/);
      assert.doesNotMatch(cut.out, /To undo/, 'it did not come to its end');
      assert.deepEqual(
        [read(home).enabledPlugins, read(home).extraKnownMarketplaces.claudeql],
        [{ 'claudeql@claudeql': true }, { source, autoUpdate: true }],
        'the next session adds the plugin',
      );
      // The settings name it, but it is not on the disk: the command adds it, the second time too.
      const { claude, asked } = standIn(bin);
      assert.match(
        (await run(home, ['connect', await address()], { claude })).out,
        /New Claude Code sessions can be asked questions\./,
      );
      assert.deepEqual(asked(), ['plugin marketplace add', 'plugin install claudeql@claudeql']);
      await run(home, ['disconnect'], { claude });
      assert.equal(text(home), mine);
    } finally {
      for (const d of [slow, bin]) fs.rmSync(d, { recursive: true, force: true });
    }
  }));

test('a computer that was set up the old way, with settings and a token by hand, connects again and is taken back', () =>
  lab(async ({ s, home, lead, address }) => {
    const { token } = (await lead.post('/api/app/connections', { label: 'Mac' })).data;
    // What the setup prompt wrote until 0.21, in the middle of one's own; a project that was left out; and what the plugin keeps.
    const own = {
      theme: 'dark',
      env: { FOO: '1' },
      enabledPlugins: { 'other@place': true },
      permissions: { allow: ['Bash(ls)'] },
    };
    const old = withPlugin(withKeys(structuredClone(own), s.origin, token, {}), {
      source: 'github',
      repo: 'razi2001/claudeql',
    });
    old.env.CLAUDEQL_SKIP_PROJECTS = 'diary';
    old.permissions.allow.push('mcp__plugin_claudeql_claudeql__questions', 'mcp__plugin_claudeql_claudeql__answer');
    const put = () => {
      write(home, JSON.stringify(old, null, 2));
      fs.mkdirSync(path.join(home, '.claudeql', 'plugin-src'), { recursive: true });
      fs.writeFileSync(path.join(home, '.claudeql', 'usage.json'), '{}');
    };

    put();
    const off = await run(home, ['disconnect']);
    assert.equal(off.out, 'Disconnected. What was sent stays with your team.\n');
    assert.deepEqual(read(home), own, 'nothing of ClaudeQL stays, and nothing else moved');
    assert.deepEqual(kept(home), []);
    assert.equal(
      s.app.db.get('SELECT revoked_at IS NOT NULL AS gone FROM connections WHERE token_hash = ?', hashToken(token))
        .gone,
      1,
    );

    // The command on such a computer, with its token still good: it stays the same machine, and all of it can go afterwards.
    const next = (await lead.post('/api/app/connections', { label: 'Mac' })).data.token;
    Object.assign(old, withKeys(old, s.origin, next, {}));
    put();
    assert.equal((await run(home, ['connect', await address()])).code, 0);
    assert.equal(read(home).env.CLAUDEQL_TOKEN, next, 'the computer keeps its token');
    assert.equal(read(home).env.CLAUDEQL_SKIP_PROJECTS, 'diary', 'and what it leaves out');
    assert.equal(s.app.db.get('SELECT COUNT(*) AS n FROM connections WHERE revoked_at IS NULL').n, 1);
    await run(home, ['disconnect']);
    assert.deepEqual(read(home), own);
  }));

test('without Claude Code at hand the settings bring the plugin, and a server that is gone does not keep a computer', () =>
  lab(async ({ s, home, address }) => {
    const on = await run(home, ['connect', await address()]);
    assert.match(
      on.out,
      /The next new Claude Code session adds the plugin\. The one after it can be asked questions\./,
    );
    assert.deepEqual(read(home).extraKnownMarketplaces.claudeql, {
      source: { source: 'github', repo: 'razi2001/claudeql' },
      autoUpdate: true,
    });
    assert.match((await run(home, ['connect', 'nothing'])).out, /^Copy the whole command from ClaudeQL\./);
    assert.match((await run(home, ['connect', `localhost:1/c/${CODE}`])).out, /^localhost:1 does not answer\./);
    assert.match(
      (await run(home, ['connect', `${new URL(s.origin).host}/c/${CODE}`])).out,
      /^This address was used, or it is older than ten minutes\. Copy a new one from ClaudeQL\./,
    );
    await s.close();
    const off = await run(home, ['disconnect']);
    assert.equal(
      off.out,
      `Disconnected here. ${s.origin} was not told: revoke this computer there, in Settings, Machines.\n`,
    );
    assert.ok(!fs.existsSync(settingsOf(home)));
  }));

test('a certificate that Node.js does not know is not called a server that does not answer', () => {
  const why = (code) =>
    unreached('ql.acme.test', {
      network: true,
      cause: Object.assign(new TypeError('fetch failed'), { cause: { code } }),
    });
  for (const code of ['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'])
    assert.match(
      why(code),
      /^Node\.js does not know who signed the certificate of ql\.acme\.test\. Set NODE_EXTRA_CA_CERTS /,
    );
  for (const code of ['ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED'])
    assert.match(why(code), /^The certificate of ql\.acme\.test is for another address, or it is out of date\.$/);
  for (const code of ['ECONNREFUSED', 'ENOTFOUND', undefined])
    assert.match(why(code), /^ql\.acme\.test does not answer\. Check the address, then try again\.$/);
});

test('the version for one person keeps its folder', () =>
  lab(async ({ home, address }) => {
    fs.mkdirSync(path.join(home, '.claudeql', 'local'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claudeql', 'local', 'claudeql.db'), 'mine');
    await run(home, ['connect', await address()]);
    assert.ok(kept(home).length > 1);
    await run(home, ['disconnect']);
    assert.deepEqual(kept(home), ['local']);
  }));

test('the page that waits is told how far the computer is', () =>
  lab(async ({ s, home, lead, address }) => {
    const state = async (since) =>
      (await lead.get(`/api/app/connect${since ? `?since=${encodeURIComponent(since)}` : ''}`)).data.state;
    const code = async () => (await address()).split('/c/')[1];
    const trade = async () =>
      (await client(s.origin).post('/api/connect', { code: await code(), label: 'Mac' })).data.token;
    const say = (token, route, body = {}) => client(s.origin).post(route, body, { authorization: `Bearer ${token}` });
    assert.equal(await state(), 'todo');
    const token = await trade();
    assert.equal(await state(), 'on', 'its last 30 days are on the way');
    const seen = () =>
      s.app.db.get('SELECT plugin_at, last_used_at FROM connections WHERE token_hash = ?', hashToken(token));
    await say(token, '/api/v1/connected');
    assert.equal(await state(), 'late', 'the command is through and nothing came: the next session sends it');
    assert.ok(seen().last_used_at);
    assert.equal(seen().plugin_at, null, 'the command called, not the plugin');
    await client(s.origin).get('/api/v1/rules', { authorization: `Bearer ${token}` });
    assert.ok(seen().plugin_at, 'now it is the plugin');

    // The real sender, in a home with one session.
    const project = path.join(home, '.claude', 'projects', '-work-app');
    fs.mkdirSync(project, { recursive: true });
    const t = transcript(path.join(project, 's1.jsonl'));
    t.prompt('Fix the login page');
    t.raw({
      type: 'assistant',
      message: {
        id: 'm1',
        model: 'claude-opus-4-5',
        usage: { input_tokens: 1000, output_tokens: 500 },
        content: [{ type: 'text', text: 'Done' }],
      },
    });
    const since = (await lead.post('/api/app/connect')).data.at;
    assert.equal(await state(since), 'todo', 'one more computer: the first does not count');
    const on = await run(home, ['connect', await address()]);
    assert.match(on.out, /Your last 30 days are in: counts and names, never prompts or code\./);
    assert.equal(await state(since), 'done');
    assert.equal(await state(), 'done', 'somebody with usage is asked nothing');
    const later = (await lead.post('/api/app/connect')).data.at;
    const empty = tempDir();
    try {
      assert.match((await run(empty, ['connect', await address()])).out, /No Claude Code session here/);
      assert.equal(await state(later), 'none', 'a computer with no session says so');
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  }));

test('on a new computer Claude may use the data until its person turns that off, and connecting it again changes nothing', () =>
  lab(async ({ s, lead, address }) => {
    const connect = async (have) =>
      (await client(s.origin).post('/api/connect', { code: (await address()).split('/c/')[1], label: 'Mac', have }))
        .data;
    const { token } = await connect();
    const boards = () => client(s.origin).get('/api/v1/boards', { authorization: `Bearer ${token}` });
    const access = () => s.app.db.get('SELECT id, agent FROM connections WHERE token_hash = ?', hashToken(token));
    assert.equal(access().agent, 1);
    assert.equal((await boards()).status, 200);
    await lead.post(`/api/app/connections/${access().id}/agent`, { on: false });
    const no = await boards();
    assert.equal(no.status, 403);
    assert.equal(
      no.data.error,
      `Agent access is off for this machine. A person turns it on at ${s.origin}/#/settings/machines`,
      'the first need says where the switch is',
    );
    assert.equal((await connect(hashToken(token))).token, null, 'the computer keeps its token');
    assert.equal((await boards()).status, 403, 'and what its person decided');
    await lead.post(`/api/app/connections/${access().id}/agent`, { on: true });
    assert.equal((await boards()).status, 200);
  }));

test('an open page learns that a person or usage came, and nothing else moves the word', () =>
  lab(async ({ s, lead }) => {
    const at = async () => (await lead.get('/api/app/pulse')).data.at;
    const was = await at();
    assert.equal(await at(), was);
    const link = (await lead.get('/api/app/invite')).data.link;
    assert.equal(
      (await enter(client(s.origin), 'user_second', { inviteCode: link.split('/join/')[1], name: 'Ben' })).status,
      200,
    );
    const two = await at();
    assert.notEqual(two, was);
    const { token } = (await lead.post('/api/app/connections', { label: 'Test' })).data;
    await client(s.origin).post('/api/v1/usage', { machine: 'm1', days: [] }, { authorization: `Bearer ${token}` });
    assert.equal((await client(s.origin).get('/api/app/pulse')).status, 401);
  }));

test('a folder that was left out stays out when a computer connects, disconnects and connects again', () =>
  lab(async ({ home, address }) => {
    const dir = path.join(home, 'secret');
    fs.mkdirSync(dir);
    const list = () => JSON.parse(fs.readFileSync(path.join(home, '.claudeql', 'excluded.json'), 'utf8'));
    await run(home, ['exclude', dir]);
    assert.equal((await run(home, ['connect', await address()])).code, 0);
    assert.equal(read(home).env.CLAUDE_CODE_ENABLE_TELEMETRY, undefined, 'its dollars name no project');
    assert.ok(read(home).env.CLAUDEQL_TOKEN);
    await run(home, ['include', dir]);
    assert.equal(read(home).env.CLAUDE_CODE_ENABLE_TELEMETRY, '1');
    await run(home, ['exclude', dir]);
    assert.ok(list().folders[0].since > 0);
    assert.equal((await run(home, ['disconnect'])).code, 0);
    assert.deepEqual(list(), { folders: [{ path: dir, since: 0 }], counter: false });
  }));
