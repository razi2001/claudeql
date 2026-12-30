// When this computer's usage goes out, by what went before: at most every ten minutes to one server with one token. The sender
// (scripts/usage.mjs) goes by it, and the hook asks before it starts one: to start a process that finds nothing to do would be
// the longest part of a stop.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, readJsonFile, within } from './client.mjs';

/** What was sent when: { machine, targets: { <server and token>: { sentDay, sentAt, shape, zone, failedAt, refused } } }. */
export const USAGE = path.join(HOME, 'usage.json');
/** The person's cloud routines, as Claude listed them, and which list was sent: { <server and token>: the time of the list }. */
export const ROUTINES = path.join(HOME, 'routines.json');
export const ROUTINES_SENT = path.join(HOME, 'routines-sent.json');

export const EVERY = 600000;
/** A token the server refused is tried again after this long: reading a month of transcripts at every stop helps nobody. */
const REFUSED_MS = 6 * 3600000;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// t: what usage.json says of a server and token.
/** True when the last send is less than `every` ago. After midnight the day that is over goes at once. */
export const justSent = (t, now, every = EVERY) => within(t.sentAt, every, now) && sameDay(t.sentAt, now);
/** True when the last send failed, and is not tried again yet: not at every stop, such as with a revoked token. */
export const justFailed = (t, now, every = EVERY) => within(t.failedAt, t.refused ? REFUSED_MS : every, now);

/** Whether a sender started now would find something to do for this server and token. */
export function sendsNow(to, now = Date.now()) {
  const t = readJsonFile(USAGE, {})?.targets?.[to] ?? {};
  if (!justSent(t, now) && !justFailed(t, now)) return true;
  try {
    return readJsonFile(ROUTINES_SENT, {})?.[to] !== fs.statSync(ROUTINES).mtimeMs; // a list that waits
  } catch {
    return false;
  }
}
