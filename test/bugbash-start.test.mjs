// Bug bash, the start: the computer the first run follows, a phone, what the page says while it waits, one's own skip, the
// sign-in form, the empty state and the narrow layouts of the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  welcomePage,
  firstPlace,
  setupSteps,
  askClaude,
  windowsLine,
  onPhone,
  keyOf,
  companyOf,
  workspaceName,
  SKIP_KEY,
  PUBLIC_MAIL,
  LEAVES,
} from '../web/onboarding.mjs';
import { emptyState } from '../web/empty.mjs';
import { isPublicMail } from '../server/mail.mjs';
import { COMMAND, NEEDS } from '../plugin/lib/command.mjs';
import { startServer, client, signUp } from './helpers.mjs';
import { webSource, flat } from './source.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const APP = webSource();
const ONB = read('web/onboarding.mjs');

/**
 * The first run on as much of a page as it needs. states: what the server says of the computer, one each time it is asked, the last one for good.
 * Answers what is on the page, and what a test may do: tick() is the next look at the server, beat() one turn of the page's clock.
 */
async function firstRun(
  states,
  {
    hash = '#/welcome',
    connected = 0,
    until = 10 * 60000,
    agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    role = 'owner',
  } = {},
) {
  const was = Object.fromEntries(
    ['document', 'location', 'localStorage', 'history', 'navigator'].map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]),
  );
  const at = {}; // each place of the page, by its selector
  const kept = new Map();
  const run = { at, kept, left: 0, copied: null, asked: 0, made: 0 };
  const now = Date.now;
  let ahead = 0; // the clock of the page: beat() is its next turn, tick() its next look at the server
  Date.now = () => now() + ahead;
  const put = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  put('document', { body: { classList: { add() {}, remove() {} } } });
  put('location', { hash, host: 'app.claudeql.test', origin: 'https://app.claudeql.test' });
  put('localStorage', { setItem: (k, v) => kept.set(k, v), getItem: (k) => kept.get(k) ?? null });
  put('history', { length: 1 });
  put('navigator', { userAgent: agent, maxTouchPoints: 0 });
  run.end = () => {
    Date.now = now;
    for (const [k, d] of Object.entries(was))
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
  };
  run.says = () => [at.h1.textContent, at['.onb-lede'].innerHTML, at['.onb-body'].innerHTML].join(' | ');
  run.there = () => globalThis.location.hash;
  await welcomePage(
    {},
    {
      $: (root, s) => (at[s] ??= { isConnected: true }),
      icon: () => '',
      me: () => ({ id: 'usr_1', role }),
      setup: () => ({ connected }),
      workspace: () => 'Acme',
      anew() {},
      render() {
        run.left += 1;
      },
      copy: (t) => {
        run.copied = t;
      },
      claudeLink: (q) => `claude://code/new?q=${encodeURIComponent(q)}`,
      poll: (fn, ms) => {
        run.beat = () => {
          ahead += ms;
          return fn();
        };
        run.tick = async () => {
          for (const n = run.asked, end = ahead + 1500; run.asked === n && ahead < end;) await run.beat();
        };
      },
      api: async (route, body) => {
        if (body) {
          run.made += 1;
          return {
            address: `app.claudeql.test/c/${run.made}`,
            command: `npx x connect app.claudeql.test/c/${run.made}`,
            needs: NEEDS,
            until: new Date(until).toISOString(),
            at: new Date(0).toISOString(),
          };
        }
        run.asked += 1;
        const s = states.length > 1 ? states.shift() : states[0];
        if (s instanceof Error) throw s;
        return { state: s };
      },
    },
  );
  return run;
}

test('the first run follows the computer that ran the command, not the address made last', async () => {
  const s = await startServer();
  try {
    const lead = client(s.origin);
    await signUp(lead, s.origin, undefined, { deploy: false });
    const made = async () => (await lead.post('/api/app/connect')).data;
    const trade = (x, label) => client(s.origin).post('/api/connect', { code: x.address.split('/c/')[1], label });
    const state = async (since) =>
      (await lead.get(`/api/app/connect${since ? `?since=${encodeURIComponent(since)}` : ''}`)).data.state;
    // Copied, then the page was loaded again: the command that was copied is the one that runs.
    const [copied, shown] = [await made(), await made()];
    assert.equal((await trade(copied, 'PC')).status, 200);
    assert.equal(await state(), 'on');
    assert.equal((await trade(shown, 'PC')).status, 404, 'one of them connects, once');
    // One more computer: only one that is connected from then on, whatever the others do.
    const more = await made();
    assert.equal(await state(more.at), 'todo');
    assert.equal((await trade(more, 'PC')).status, 200);
    assert.equal(await state(more.at), 'on');
  } finally {
    await s.close();
  }
});

test('no page, link or prompt holds a token: an address that works once is all there is', async () => {
  assert.doesNotMatch(
    webSource(),
    /CLAUDEQL_TOKEN|OTEL_|sessionStorage\.setItem\([^)]*token/i,
    'the command writes the settings, not a prompt',
  );
  assert.doesNotMatch(ONB, /revoke/i, 'the first run revokes nothing');
  const s = await startServer();
  try {
    const lead = client(s.origin);
    await signUp(lead, s.origin);
    const r = await lead.post('/api/app/connect');
    assert.deepEqual(Object.keys(r.data).sort(), ['address', 'at', 'command', 'needs', 'until']);
    assert.equal(r.data.command, `${COMMAND} connect ${r.data.address}`);
    // What Claude Code is asked: that command, with a yes for npx, what it does, and nothing to look for on this computer.
    const asked = askClaude(r.data.command);
    assert.ok(asked.includes(`\n\nnpx -y `) && asked.includes(r.data.address));
    assert.match(
      asked,
      /writes to my Claude Code settings.*counts of my last 30 days\. Never prompts, code or transcripts\./,
    );
    assert.ok(asked.split(/\s+/).length < 60);
    assert.equal(askClaude('npx claudeql connect a').split('\n')[2], 'npx -y claudeql connect a');
  } finally {
    await s.close();
  }
});

test('Claude Code does not run on a phone or a tablet', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  assert.ok(
    onPhone(iphone, 5) && onPhone('Mozilla/5.0 (Linux; Android 15; Pixel 9)', 5) && onPhone(mac, 5),
    'an iPad says it is a Mac',
  );
  assert.ok(
    !onPhone(mac, 0) &&
      !onPhone('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10) &&
      !onPhone('Mozilla/5.0 (X11; Linux x86_64)', 0),
  );
  // PowerShell refuses npx until somebody lets scripts run. Only who is on Windows reads what to type instead.
  assert.match(windowsLine('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), /npx\.cmd/);
  assert.deepEqual([windowsLine(mac), windowsLine('Mozilla/5.0 (X11; Linux x86_64)')], ['', '']);
});

test('the page that waits says only what is true, and opens the graph by itself', async () => {
  // One who has usage already is not asked for anything.
  let run = await firstRun(['done']);
  try {
    assert.deepEqual(
      [run.there(), run.at.h1, run.made],
      ['#/home/usage', undefined, 0],
      'nothing drawn, no address made',
    );
  } finally {
    run.end();
  }

  run = await firstRun(['todo', 'todo', new Error('away'), 'on', 'on', 'done']);
  try {
    // Before she runs anything she reads what is sent, who sees it, what the command needs and how long it takes.
    assert.match(
      run.says(),
      /^Connect Claude Code \| Run this in a terminal\. Your last 30 days show here\. \| .*<code>npx x connect app\.claudeql\.test\/c\/1<\/code>/s,
    );
    for (const words of [NEEDS, 'npx.cmd', 'Let Claude Code run it', 'Skip for now'])
      assert.ok(run.says().includes(words), words);
    run.at['.btn'].onclick({});
    assert.equal(run.copied, 'npx x connect app.claudeql.test/c/1');
    await run.tick();
    await run.tick(); // the server is away for a moment: nothing changes
    assert.match(run.says(), /^Connect Claude Code/);
    await run.tick();
    assert.match(
      run.says(),
      /^Reading your last 30 days \| A few seconds\. With a lot of sessions, up to a minute\. \| <span class="spin"><\/span>$/,
    );
    assert.doesNotMatch(run.says(), /%|is connected/, 'nothing is said to be in before it is');
    await run.tick();
    assert.equal(run.there(), '#/welcome');
    await run.tick();
    assert.equal(run.there(), '#/home/usage', 'the graph, with nothing to press');
    assert.equal(run.kept.get(keyOf(SKIP_KEY, 'usr_1')), '1');
  } finally {
    run.end();
  }

  // It asks every 1.5 seconds, and three times as often while the 30 days are on their way: that is the wait somebody watches.
  run = await firstRun(['todo', 'todo', 'todo', 'on']);
  try {
    const asks = async (beats) => {
      const n = run.asked;
      for (let i = 0; i < beats; i += 1) await run.beat();
      return run.asked - n;
    };
    assert.equal(await asks(6), 2);
    await run.tick();
    assert.match(run.says(), /^Reading your last 30 days/);
    assert.equal(await asks(6), 6);
  } finally {
    run.end();
  }

  // Longer than the minute it spoke of: the terminal may be closed. It offers a new command, once, and still opens the graph by itself.
  const late = async (more) => {
    for (let i = 0; i < 118; i += 1) await run.beat();
    assert.match(run.says(), /A few seconds\. With a lot of sessions, up to a minute\./);
    for (let i = 0; i < 6; i += 1) await run.beat();
    assert.match(
      run.says(),
      /^Reading your last 30 days \| Still reading\. If the terminal is closed, run the command again\. \| .*New command.*class="spin"/,
      more,
    );
  };
  run = await firstRun([...Array(150).fill('on'), 'done']);
  try {
    await late();
    for (let i = 0; i < 30; i += 1) await run.beat();
    assert.equal(run.there(), '#/home/usage');
  } finally {
    run.end();
  }
  for (const [hash, line] of [
    ['#/welcome', 'Run this in a terminal. Your last 30 days show here.'],
    ['#/welcome?step=1', 'Run this in a terminal on that computer. Its last 30 days show here.'],
  ]) {
    run = await firstRun(['on'], { hash, connected: 1 });
    try {
      await run.tick();
      await late(hash);
      const made = run.made;
      await run.at.button.onclick();
      assert.ok(
        run.says().startsWith(`Connect Claude Code | ${line} | `) && run.says().includes(`/c/${made + 1}<`),
        run.says(),
      );
      assert.equal(run.there(), hash);
    } finally {
      run.end();
    }
  }

  // It ran before the page was loaded, and there is nothing to draw yet: it says why.
  for (const [state, why] of [
    ['none', 'No session here in the last 30 days.'],
    ['late', 'Your last 30 days did not get through. They come with your next session.'],
  ]) {
    run = await firstRun(['on', state]);
    try {
      assert.match(run.says(), /^Reading your last 30 days/);
      assert.equal(run.made, 0, 'no second address');
      await run.tick();
      assert.ok(run.says().startsWith(`Claude Code is connected | ${why}`), run.says());
      assert.equal(run.there(), '#/welcome');
      run.at.button.onclick({ type: 'click' });
      assert.equal(run.there(), '#/home/usage');
    } finally {
      run.end();
    }
  }

  // An address has ten minutes. A new one takes its place a minute before, while nobody ran the command.
  run = await firstRun(['todo'], { until: 60000 });
  try {
    await run.tick();
    assert.equal(run.at.code.textContent, 'npx x connect app.claudeql.test/c/2');
    assert.ok(decodeURIComponent(run.at.a.href).includes('/c/2'));
    run.at['.btn'].onclick({});
    assert.equal(run.copied, 'npx x connect app.claudeql.test/c/2');
  } finally {
    run.end();
  }

  // One more computer: the usage that is there is not taken for its own.
  run = await firstRun(['todo'], { hash: '#/welcome?step=1', connected: 1 });
  try {
    assert.match(run.says(), /Run this in a terminal on that computer\. Its last 30 days show here\./);
    assert.equal(run.asked, 0);
  } finally {
    run.end();
  }

  // A phone has no terminal: it says where to open this, and makes no address.
  run = await firstRun(['todo'], { agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
  try {
    assert.match(run.says(), /Open <b>app\.claudeql\.test<\/b> on the computer where you use Claude Code\./);
    assert.equal(run.made, 0);
    run.at['.primary'].onclick({});
    assert.equal(run.copied, 'https://app.claudeql.test/#/welcome');
  } finally {
    run.end();
  }
});

test('who comes from the graph of one person connects this computer with a link back to it, and has the command too', async () => {
  const word = 'w'.repeat(32);
  const to = (n) => `http://127.0.0.1:4340/?connect=app.claudeql.test%2Fc%2F${n}&word=${word}`;
  let run = await firstRun(['todo'], { hash: `#/welcome?here=4340&word=${word}`, connected: 1, until: 60000 });
  try {
    assert.equal(
      run.says(),
      'Connect this computer | Your last 30 days show here. | <div class="onb-go">' +
        `<a class="btn primary big" href="${to(1).replace('&', '&amp;')}">Connect</a>` +
        '<a class="btn ghost big" href="#/welcome?step=1">Use a command instead</a></div>',
    );
    assert.equal(run.asked, 0, 'the usage of another computer is not taken for its own');
    await run.tick();
    assert.equal(run.at.a.href, to(2), 'the address in the link is never an old one');
  } finally {
    run.end();
  }
  // Without the word, or with one that is none, the page is the one everybody has.
  const plain = await firstRun(['todo']);
  plain.end();
  assert.match(plain.says(), /^Connect Claude Code \| Run this in a terminal\. .*<code>npx x connect/s);
  for (const hash of ['?here=4340', `?word=${word}`, `?here=evil.test&word=${word}`, '?here=4340&word=%22%3E%3Cb%3E']) {
    run = await firstRun(['todo'], { hash: `#/welcome${hash}` });
    run.end();
    assert.equal(run.says(), plain.says(), hash);
  }
});

test('who was invited lands on their own usage, with the team one step out; who made the team, or skips, on all of it', async () => {
  for (const [role, place] of [
    ['member', '#/home/person/usr_1'],
    ['owner', '#/home/usage'],
  ]) {
    let run = await firstRun(['todo', 'on', 'done'], { role });
    try {
      await run.tick();
      assert.equal(run.there(), '#/welcome');
      await run.tick();
      assert.equal(run.there(), place, role);
      assert.equal(run.kept.get(keyOf(SKIP_KEY, 'usr_1')), '1');
    } finally {
      run.end();
    }
    run = await firstRun(['done'], { role });
    run.end();
    assert.equal(run.at.h1, undefined, 'connected before this page was opened: nothing is drawn');
    // Skipped, on a phone: there is nothing of one's own to see.
    run = await firstRun(['todo'], { role, agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
    try {
      run.at['[data-skip]'].onclick({ type: 'click' });
      assert.equal(run.there(), '#/home/usage');
    } finally {
      run.end();
    }
  }
  assert.equal(firstPlace({ id: 'usr/1 x', role: 'member' }), '#/home/person/usr%2F1%20x');
});

test('what one person skipped or hid is theirs, not the browser’s', () => {
  assert.equal(keyOf('claudeql-onboarding-skipped', 'usr_1'), 'claudeql-onboarding-skipped:usr_1');
  for (const f of [ONB, read('web/graph-page.mjs')])
    assert.doesNotMatch(f, /localStorage\.(get|set)Item\((SKIP_KEY|HIDE_KEY)\b|stored\(SKIP_KEY\)/);
});

test('a name for the workspace, and what a private address is', () => {
  for (const [domain, name] of [
    ['blue-fox.com', 'Blue Fox'],
    ['eu.acme.co.uk', 'Acme'],
    ['ACME.io', 'Acme'],
  ])
    assert.equal(workspaceName(`Adam@${domain}`), name);
  for (const e of ['x@gmail.com', '', null, 'adam']) assert.equal(workspaceName(e), '');
  assert.equal(workspaceName('x@gmail.com', 'Lee'), 'Lee’s team');
  assert.equal(workspaceName('lee@acme.com', 'Lee'), 'Acme', 'the company says more than a first name');
  assert.equal(companyOf('adam@acme.com'), 'acme.com');
  // What the page calls private is private for the server too, which decides.
  for (const d of [...PUBLIC_MAIL, 'hotmail.fr', 'yahoo.co.uk', 'live.com'])
    assert.ok(isPublicMail(d) && !companyOf(`adam@${d}`), d);
});

test('sign-in: a lost connection stays on the page, and nobody joins without a yes', () => {
  const auth = APP.slice(APP.indexOf('async function renderAuth('), APP.indexOf('// ---------- shell ----------'));
  assert.match(
    flat(auth),
    /if \(x\?\.errors && [^;]+\) return hosted\(\);/,
    'only an answer of Clerk leaves for its own page',
  );
  assert.match(auth, /'Give your workspace a name\.'/);
  assert.match(auth, /Join \$\{esc\(w\.name\)\} instead/);
  assert.match(auth, /\$\{esc\(r\.by\)\} added you/);
  assert.match(
    flat(auth),
    /enter\(c, \{ join: true \}\); if \(x\.ok\) return done\(true\)/,
    'one who joined goes on to connect',
  );
  assert.doesNotMatch(auth, /personal workspace/);
  assert.doesNotMatch(APP, /Sign in with yours to let them in/);
  // At the sign-in, and on the page with the command, where the second person also reads who will see it.
  assert.ok(
    ONB.includes("${icon('lock')}<span>${LEAVES}</span></p>") &&
      ONB.includes("${icon('lock')}<span>${LEAVES}<br>${h.hidden?.() ? `Names are hidden in ${esc(h.workspace())}") &&
      ONB.includes(
        '`Everyone in ${esc(h.workspace())} sees them, by person.`} You can turn questions off in Settings.</span></p>',
      ),
  );
  // Which names, said before they are sent: a private project is in everybody's list after the first three seconds.
  assert.equal(
    LEAVES,
    'Counts, answers and the names of your projects, skills, routines and MCP servers are sent. Never prompts, code or transcripts.',
  );
});

test('one empty state: connect, wait, or nothing', () => {
  assert.match(emptyState({}), /Connect Claude Code.*href="#\/welcome"/);
  for (const s of [{ connected: 1 }, { called: true }, { connected: true, called: true }]) {
    assert.match(emptyState(s), /Waiting for your first session/);
    assert.doesNotMatch(emptyState(s), /<a|<button/);
  }
  assert.equal(emptyState({ connected: true, called: true, usage: true }), '');
  assert.equal(emptyState({ usage: true }), '');
});

test('a month without a known price opens the graph too, and the first run never says $0', async () => {
  const s = await startServer();
  try {
    const lead = client(s.origin);
    await signUp(lead, s.origin);
    const { address } = (await lead.post('/api/app/connect')).data;
    const { token } = (await client(s.origin).post('/api/connect', { code: address.split('/c/')[1], label: 'PC' }))
      .data;
    const auth = { authorization: `Bearer ${token}` };
    const day = new Date().toISOString().slice(0, 10);
    const rows = [
      {
        day,
        project: 'shop',
        sessions: 2,
        minutes: 9,
        models: { 'a-model-nobody-priced': { in: 1000, out: 1000, cr: 0, cw: 0 } },
      },
    ];
    assert.equal(
      (await client(s.origin).post('/api/v1/usage', { machine: 'm1', from: day, to: day, rows }, auth)).status,
      200,
    );
    await client(s.origin).post('/api/v1/connected', {}, auth);
    assert.equal((await lead.get('/api/app/connect')).data.state, 'done');
  } finally {
    await s.close();
  }
  assert.doesNotMatch(ONB.slice(ONB.indexOf('const SAYS'), ONB.indexOf('// ---------- the setup')), /\$0|usd/);
});

test('an invite is offered only where someone can be invited', async () => {
  const steps = { connected: true, team: false, campaign: false };
  const kit = (invite) => ({ invite: async () => invite, act: { connected() {}, campaign() {} } });
  assert.deepEqual(
    (await setupSteps(kit(null), steps)).map((x) => x.key),
    ['connected', 'campaign'],
    'left out, not greyed out',
  );
  const here = (
    await setupSteps(kit({ sub: 'Needs a server they can reach', go: 'How', href: 'https://x.test' }), steps)
  )[1];
  assert.deepEqual(
    [here.title, here.sub, here.go, here.href],
    ['Add your team', 'Needs a server they can reach', 'How', 'https://x.test'],
    'on a server nobody else can open: how, and no link to copy',
  );
  // The same rule everywhere there is a button: the head of Team, its empty list, Settings.
  for (const f of ['people.mjs', 'settings.mjs', 'invite.mjs']) assert.match(webSource(f), /noInvite\(\)/, f);
  assert.doesNotMatch(APP.replace(/export const noInvite[^\n]*/, ''), /canInvite/, 'and nobody asks in another way');
});

test('a page that waits for the first session looks again by itself', () => {
  assert.match(
    flat(APP),
    /setInterval\(\(\) => \{ if \(!document\.hidden && [^;]*nothingYet\(\)\) lookAgain\(\); \}, 5000\)/,
  );
});
