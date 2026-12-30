// The Chrome of this computer, without a window and with an empty profile of its own, for the pictures that only a browser can take.
// CHROME=<its path> says where it is, when it is not in its usual place.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const PLACES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const FLAGS = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb']; // prettier-ignore

/** Asks again until the answer is not empty, for half a minute at most. */
export async function until(ask, what) {
  for (const end = Date.now() + 30000; Date.now() < end; await wait(100)) {
    const answer = await ask();
    if (answer) return answer;
  }
  throw new Error(`Waited half a minute for ${what}.`);
}

/** Opens Chrome, gives its one page to job, and closes it, whatever happens. Answers what job answers. */
export async function withChrome(job) {
  const program = [process.env.CHROME, ...PLACES].find((f) => f && fs.existsSync(f));
  if (!program) throw new Error('There is no Chrome in its usual place. CHROME=<its path> says where it is.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-chrome-'));
  const chrome = spawn(program, [...FLAGS, `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
  const ended = new Promise((r) => chrome.once('exit', r).once('error', r));
  try {
    const said = path.join(dir, 'DevToolsActivePort'); // it writes there which port it took
    const port = await until(() => fs.existsSync(said) && fs.readFileSync(said, 'utf8').split('\n')[0], 'Chrome');
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const socket = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((yes, no) => {
      socket.addEventListener('open', yes);
      socket.addEventListener('error', no);
    });
    return await job(pageOf(socket));
  } finally {
    chrome.kill();
    await ended;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* the system clears it */
    }
  }
}

function pageOf(socket) {
  let last = 0;
  const open = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const asked = open.get(id);
    open.delete(id);
    if (error) asked?.no(new Error(error.message));
    else asked?.yes(result);
  });
  const send = (method, params = {}) =>
    new Promise((yes, no) => {
      last += 1;
      open.set(last, { yes, no });
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  /** What this piece of JavaScript answers in the page. */
  const run = async (js) => {
    const { result, exceptionDetails: wrong } = await send('Runtime.evaluate', {
      expression: js,
      awaitPromise: true,
      returnByValue: true,
    });
    if (wrong) throw new Error(wrong.exception?.description ?? wrong.text);
    return result.value;
  };
  return {
    run,
    /** So large, in the px of the page. scale: how many px of the photo stand for one of them. */
    size: (width, height, scale) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 500 }),
    /** For a person who likes it dark, or light, and asked for less motion: nothing moves in a photo. */
    look: (dark) =>
      send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      }),
    go: (url) => send('Page.navigate', { url }),
    /** Runs this JavaScript in each page that opens from now on, before its own. */
    async before(js) {
      await send('Page.enable'); // without it Chrome keeps the script and never runs it
      await send('Page.addScriptToEvaluateOnNewDocument', { source: js });
    },
    /** Holds a cookie (name=value) for the place of this address. */
    cookie(url, pair) {
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      return send('Network.setCookie', { url: new URL(url).origin, name, value });
    },
    /** A page out of this HTML, once its pictures are there. */
    async show(html) {
      await send('Page.navigate', { url: 'about:blank' });
      const { frameTree } = await send('Page.getFrameTree');
      await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
      await run('Promise.all([...document.images].map((i) => i.decode())).then(() => 1)');
    },
    /** A PNG, in base64. What the page leaves unpainted is see-through when it is bare. */
    async photo(bare = false) {
      await send('Emulation.setDefaultBackgroundColorOverride', bare ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
      return (await send('Page.captureScreenshot', { format: 'png' })).data;
    },
  };
}
