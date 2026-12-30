// From one's own graph to the team's without a command. "Start free" opens the hosted app with the port of this server and a word. After the
// sign-in, "Connect" there is a link that leads back with the word and a connect address, and this computer connects itself. Any site can
// make such a link: that it is the answer to "Start free" is said by the word, good once and for 30 minutes, and by the host of the address.
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { parse } from '../plugin/scripts/connect.mjs';
import { START_URL } from './names.mjs';

const WORD_MS = 30 * 60000;

/**
 * Runs the connect command, as a person does by hand. Answers null when the computer is connected, else the sentence it stopped with. Its
 * second line says that the last 30 days were sent: nobody waits for the plugin, which it adds after that.
 */
const runConnect = (address) =>
  new Promise((done) => {
    const c = spawn(process.execPath, [path.join(import.meta.dirname, 'cli.mjs'), 'connect', address], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let [out, err] = ['', ''];
    c.stdout.on('data', (d) => {
      out += d;
      if (out.split('\n').length > 2) done(null);
    });
    c.stderr.on('data', (d) => {
      err += d;
    });
    c.on('error', (e) => done(e.message));
    c.on('close', (code) => done(code === 0 ? null : err.trim().split('\n').at(-1) || 'The command stopped.'));
  });

/** port: where this server listens. run, now: for the tests. */
export function doorOf(port, { run = runConnect, now = Date.now } = {}) {
  const team = new URL(START_URL).origin;
  const words = new Map(); // each word that went out, and until when it is good
  let going = null; // two tabs that press at once: one runs, and both get its answer
  return {
    /** The address "Start free" opens. The port and the word stand behind its #, which a browser sends to no server. */
    start() {
      const word = crypto.randomBytes(24).toString('base64url');
      words.set(word, now() + WORD_MS);
      return `${START_URL}?here=${port}&word=${word}`;
    },
    /** Connects this computer: { to }, the graph of the team, or { error }. */
    async connect(address, word) {
      const good = now() < words.get(word);
      words.delete(word);
      if (!good || parse(address)?.origin !== team) return { error: 'This link works once, for 30 minutes.' };
      going ??= run(address).finally(() => {
        going = null;
      });
      const error = await going;
      return error ? { error } : { to: `${team}/#/home` };
    },
  };
}
