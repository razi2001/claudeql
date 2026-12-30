// The photos of the app in README.md, to take again when the app looks different.
//
//   npm run photos                 writes docs/images/answers-*.png and just-you-*.png, each dark, light, phone-dark and phone-light
//   npm run photos -- <folder>     writes them there
//
// answers: the made-up company (demo-data.mjs) in the app of a team, open at a question its agents answered, with one answer pointed at.
// just-you: a month of one person who works with Claude Code, invented in an empty home folder, on the page that /claudeql opens there.
// Both with the Chrome of this computer (chrome.mjs). It never reads your own ~/.claude. A photo has the frame of the moving picture at the top of
// the README.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ASKED } from '../demo/company.mjs';
import { createApp } from '../server/app.mjs';
import { withChrome, until } from './chrome.mjs';
import { fillDemo } from './demo-data.mjs';
import { setAhead } from './pictures.mjs';
import { coloursOf } from './picture-parts.mjs';
import { EVERYDAY, priceOf } from '../server/prices.mjs';
import { dollars } from '../web/story.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DAYS = 30;

/** What the made-up person spent in 30 days, by project. */
const MONTH = { checkout: 178, 'mobile-app': 68.57, 'data-pipeline': 35.13, 'docs-site': 33.35, infra: 28.69 };
/** An amount as the page writes it: with its cents while it is small. */
const amount = (v) => (v < 100 ? `$${v.toFixed(2)}` : dollars(v));
/** The whole month and the two dearest projects: a photo is taken only when the page says these three, and README.md says them of it. */
export const AMOUNTS = [Object.values(MONTH).reduce((a, b) => a + b), MONTH.checkout, MONTH['mobile-app']].map(amount);

/** What some sessions start with, as Claude Code writes it: a skill that the person types, and an agent that a schedule starts. */
const skill = (name) => `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>`;
const STARTS = {
  checkout: skill('fix-flaky-tests'),
  'mobile-app': skill('review-pr'),
  infra: '<scheduled-task name="old-dependencies" file="x">\nSay what is old\n</scheduled-task>',
};
/** The history Claude Code would keep of that month, and of the days before it, in home: each day one session in each project. */
function writeHistory(home) {
  const [, , output, , read] = priceOf(EVERYDAY); // dollars per million tokens: the amounts stay when a price changes
  // Most work was three weeks ago. So last week cost less than the one before, on whatever day this runs, and the page has nothing to explain.
  const work = (day) => 1 + 0.4 * Math.sin((day - 10) / 6);
  const all = Array.from({ length: DAYS }, (_, day) => work(day)).reduce((a, b) => a + b);
  for (const [project, spent] of Object.entries(MONTH)) {
    const dir = path.join(home, '.claude', 'projects', project);
    fs.mkdirSync(dir, { recursive: true });
    for (let day = 0; day < DAYS + 5; day += 1) {
      const noon = new Date();
      noon.setDate(noon.getDate() - day);
      const at = new Date(Math.min(noon.setHours(12, 0, 0, 0), Date.now() - 60000)).toISOString();
      const half = (spent * work(day)) / all / 2;
      const line = (type, more) =>
        JSON.stringify({
          sessionId: `${project}-${day}`,
          uuid: `${type}-${project}-${day}`,
          cwd: path.join(home, project),
          version: '2.1.0',
          timestamp: at,
          type,
          message: { role: type, ...more },
        });
      const usage = {
        input_tokens: 0,
        output_tokens: Math.round((half / output) * 1e6),
        cache_read_input_tokens: Math.round((half / read) * 1e6),
      };
      const said = { id: `m-${project}-${day}`, model: EVERYDAY, content: [{ type: 'text', text: 'Done.' }], usage };
      fs.writeFileSync(
        path.join(dir, `${project}-${day}.jsonl`),
        `${line('user', { content: (day % 2 === 0 && STARTS[project]) || 'Please go on' })}\n${line('assistant', said)}\n`,
      );
    }
  }
}

/** What /claudeql starts, with that home and nothing of yours: { url, stop }. */
async function start(home) {
  const port = await new Promise((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = s.address();
      s.close(() => r(free));
    });
  });
  const { PATH, SYSTEMROOT, TZ } = process.env;
  const env = { PATH, SYSTEMROOT, ...(TZ && { TZ }), HOME: home, USERPROFILE: home, TEMP: home, TMPDIR: home, BROWSER: 'none' }; // prettier-ignore
  for (const [k, at] of [
    ['APPDATA', 'roaming'],
    ['LOCALAPPDATA', 'appdata'],
    ['CLAUDE_CONFIG_DIR', '.claude'],
    ['CLAUDEQL_LOCAL_HOME', 'claudeql'],
  ])
    env[k] = path.join(home, at);
  const p = spawn(process.execPath, [path.join(ROOT, 'local', 'cli.mjs'), '--no-open', '--port', String(port)], {
    env,
  });
  const ended = new Promise((r) => p.once('exit', r));
  let out = '';
  for (const s of [p.stdout, p.stderr])
    s.on('data', (d) => {
      out += d;
    });
  const stop = async () => {
    p.kill();
    await ended;
  };
  try {
    return { url: await until(() => /http:\/\/\S+key=\S+/.exec(out)?.[0], 'the page of one person'), stop };
  } catch (e) {
    await stop();
    throw new Error(`${e.message} It said: ${out}`);
  }
}

/** The question on the photo of the team's app, as the made-up company asked it, and the answer that is pointed at: the reason most of them gave. */
const TESTS = ASKED.find((a) => a.key === 'tests');
const NO = TESTS.answers.filter(([yes]) => !yes).sort((a, b) => b[3] - a[3]);
/** What the app must say before the photo is taken, and README.md says of it: how many said yes, of how many, and that answer. */
export const ANSWERS = {
  yes: TESTS.take - NO.reduce((n, [, , , times]) => n + times, 0),
  of: TESTS.take,
  asked: TESTS.body.items[0].text,
  says: NO[0][2],
};

/**
 * The day on that photo, and which of the ids of the live demo (demo/ids.mjs) the company gets. An arm of the graph bends by the ids at its ends, and
 * the answers keep clear of it: with some ids the "No" stands under checkout, its name on its own dots, and the answer that is pointed at has no room
 * for its words. With these all of it can be read. So the photo is the same on whatever day it is taken. Look at it all the same.
 */
const DAY = new Date(2026, 11, 25, 22, 0);
const IDS_FROM = 15;

/** The app of a team with the made-up company in dir, and its owner signed in: { url (the question in the graph), cookie, stop }. */
async function startTeam(dir) {
  const dbFile = path.join(dir, 'demo.db');
  const { randomBytes } = crypto;
  await import('../demo/ids.mjs'); // from now on each id follows from the one before
  for (let i = 0; i < IDS_FROM; i += 1) crypto.randomBytes(1);
  await fillDemo(dbFile);
  crypto.randomBytes = randomBytes;
  const server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://localhost:${server.address().port}`;
  const app = createApp({ dbFile, origin, devLogin: true, webDir: path.join(ROOT, 'web') });
  const headers = { 'content-type': 'application/json', 'x-claudeql': '1' };
  const signed = await fetch(`${origin}/api/auth/dev-login`, { method: 'POST', headers, body: '{}' });
  const cookie = signed.headers.get('set-cookie').split(';')[0];
  const asked = await fetch(`${origin}/api/app/campaigns?days=${DAYS}`, { headers: { ...headers, cookie } });
  const { id } = (await asked.json()).campaigns.find((c) => c.name === TESTS.body.name);
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    app.db?.close?.();
  };
  return { url: `${origin}/#/home/campaign/${id}?days=${DAYS}`, cookie, stop };
}

/** The photo in the frame of the picture at the top: a thin line and round corners, see-through outside of them. */
const framed = (png, width, height, line) =>
  `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div style="position:relative;width:${width}px;height:${height}px;border-radius:12px;overflow:hidden">` +
  `<img src="data:image/png;base64,${png}" style="display:block;width:${width}px">` +
  `<div style="position:absolute;inset:0;border:1px solid ${line};border-radius:12px"></div></div>`;

/** Each photo: how large its window is, how much of it from the top is in the photo, and how sharp. */
export const PHOTOS = {
  answers: { width: 1000, height: 640, show: 548, scale: 2 },
  'answers-phone': { width: 390, height: 844, show: 604, scale: 1.5 },
  'just-you': { width: 1000, height: 612, show: 612, scale: 2 },
  'just-you-phone': { width: 390, height: 740, show: 518, scale: 1.5 },
};

/** Waits until the page says all of these, and until two photos of it, one after the other, are the same: it stands still. */
async function settled(page, words) {
  await until(
    async () => {
      const text = await page.run('document.body?.innerText ?? ""');
      return words.every((t) => text.includes(t));
    },
    `a page that says ${words.join(', ')}`,
  );
  let [before, now] = ['', await page.photo()];
  await until(async () => {
    [before, now] = [now, await page.photo()];
    return before === now;
  }, 'the page to stand still');
  return now;
}
/** Points at the lowest dot that gave that answer, as a mouse would: the app says to the live demo what is on the screen, and here too. */
const POINT = `(() => {
  const graph = globalThis.placeNow?.graph;
  const dot = graph?.twigs().filter((t) => (t.name + ' ' + t.says).includes(${JSON.stringify(ANSWERS.says)})).sort((a, b) => b.y - a.y)[0];
  if (dot) graph.point(dot.id);
  return Boolean(dot);
})()`;

async function main(out) {
  fs.mkdirSync(out, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-photos-'));
  const home = path.join(dir, 'home');
  const open = [];
  try {
    writeHistory(home);
    const one = await start(home);
    open.push(one);
    const ahead = DAY - Date.now();
    const back = setAhead(ahead);
    open.push({ stop: back });
    const team = await startTeam(dir);
    open.push(team);
    await withChrome(async (page) => {
      await page.before("document.addEventListener('cq:place', (e) => { globalThis.placeNow = e.detail; });");
      await page.before(`if (location.origin === '${new URL(team.url).origin}') (${setAhead})(${ahead});`);
      await page.cookie(team.url, team.cookie);
      for (const [name, { width, height, show, scale }] of Object.entries(PHOTOS))
        for (const theme of ['dark', 'light']) {
          await page.look(theme === 'dark');
          await page.size(width, height, scale);
          await page.go('about:blank');
          let now;
          if (name.startsWith('answers')) {
            await page.go(team.url);
            const words = [`${ANSWERS.yes} of ${ANSWERS.of}`, ANSWERS.asked];
            await settled(page, words);
            await until(() => page.run(POINT), 'the answer to point at');
            now = await settled(page, words);
          } else {
            await page.go(one.url);
            now = await settled(page, AMOUNTS);
          }
          await page.size(width, show, scale);
          await page.show(framed(now, width, show, coloursOf(theme === 'dark')['line-2']));
          const file = path.join(out, `${name}-${theme}.png`);
          fs.writeFileSync(file, Buffer.from(await page.photo(true), 'base64'));
          console.log(`${path.relative(ROOT, file)} ${Math.round(fs.statSync(file).size / 1024)} KB`);
        }
    });
  } finally {
    for (const { stop } of open) await stop();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename)
  await main(path.resolve(process.argv[2] ?? path.join(ROOT, 'docs', 'images')));
