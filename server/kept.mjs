// The same page for a whole team: an answer that took long is given again for a while, so sixty people who open it together
// wait for it once. What is worked out quickly is always worked out anew.
import { eyes } from './hidden.mjs';

/** What says the same to everybody in a workspace who asks the same. test/turns.test.mjs asks two people and compares. */
export const SHARED = new Set(
  [
    'world',
    'weeks',
    'months',
    'orbit',
    'usage',
    'browse',
    'related',
    'tool',
    'context',
    'savings',
    'cuts',
    'campaigns',
    'people',
    'boards',
  ].map((p) => `/api/app/${p}`),
);
/** The same of an address: one of those above, or a view with its figures. */
export const isShared = (path) => SHARED.has(path) || /^\/api\/app\/boards\/[^/]+$/.test(path);
/**
 * Whether a request changes what a page shows: every one of the app but for two that only read, the views and campaigns that Claude writes,
 * and a computer that is connected or disconnected.
 */
export const changes = (method, path) =>
  method !== 'GET' &&
  (path.startsWith('/api/app/')
    ? !['/api/app/query', '/api/app/blocks'].includes(path)
    : /^\/api\/v1\/(boards|campaigns|connected|disconnect)\b/.test(path));

const SLOW = 40; // milliseconds
const TIMES = 20; // kept for twenty times as long as it took…
const LONGEST = 60000; // …a minute at most
const OVER = 600000; // and ten minutes what is of days that are over: what comes in today does not change it
const BYTES = 16 * 1024 * 1024;
/** From this many milliseconds on for all the answers of a workspace together, its open pages hear of what came in once in a while. */
const HEAVY = 500;

export function keptAnswers(slow = SLOW, heavy = HEAVY) {
  const kept = new Map(); // key → the answer: { ws, raw, zip, over? }, zip a promise of the same made small; the oldest first
  const heard = new Map(); // workspace → { at, since }: what an open page heard last of what came in, and when
  let bytes = 0;
  const sizeOf = (a) => Math.ceil(a.raw.length * 1.25); // with what it is when made small
  const drop = (key) => {
    bytes -= sizeOf(kept.get(key));
    kept.delete(key);
  };
  return {
    get(key) {
      const a = kept.get(key);
      if (a && a.until < Date.now()) drop(key);
      return kept.get(key) ?? null;
    },
    /** took: milliseconds. */
    put(key, took, answer) {
      if (took < slow || sizeOf(answer) > BYTES / 4) return;
      if (kept.has(key)) drop(key);
      answer.took = took;
      answer.until = Date.now() + (answer.over ? OVER : Math.min(took * TIMES, LONGEST));
      kept.set(key, answer);
      bytes += sizeOf(answer);
      for (const old of kept.keys()) {
        if (bytes <= BYTES) break;
        drop(old);
      }
    },
    /** A part of an answer that says the same to everybody in a workspace: worked out once for all of them, as the answers above. */
    part(ws, name, work) {
      const key = `${eyes()} ${name}`;
      const had = this.get(key);
      if (had) return JSON.parse(had.raw);
      const began = performance.now();
      const value = work();
      this.put(key, performance.now() - began, { ws, raw: Buffer.from(JSON.stringify(value)), zip: null });
      return value;
    },
    /** Somebody changed something in this workspace: they see it at once. stays: what of it may stay. */
    forget(ws, stays = () => false) {
      for (const [key, a] of kept) if (a.ws === ws && !stays(a)) drop(key);
    },
    /**
     * An open page hears that something came in (/api/app/pulse) and reads again: not the answer from before. Returns what it hears.
     * In a large team something comes in every second, and its answers take seconds: there it hears of it after twenty times as long as they
     * took, a minute at most, so its pages never keep the server busy all the time. now: a person or a computer came, which is always said at once.
     */
    news(ws, at, now = '') {
      const had = heard.get(ws);
      if (had?.at === at) return at;
      if (had && had.now === now) {
        let took = 0;
        for (const a of kept.values()) if (a.ws === ws && !a.over) took += a.took;
        if (took >= heavy && Date.now() - had.since < Math.min(took * TIMES, LONGEST)) return had.at;
      }
      if (heard.size > 5000) heard.clear();
      heard.set(ws, { at, now, since: Date.now() });
      this.forget(ws, (a) => a.over);
      return at;
    },
  };
}
