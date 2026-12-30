// Who asks for a hundred things at once waits for their own hundred, and nobody else does: requests take turns by who asks.
import { fail } from './http.mjs';

/** As many requests of one person, or one machine, may wait. A page asks for less than ten. */
const MOST = 200;

/** Returns turn(who): resolves when it is their turn. One request at a time; next is whoever waited longest since their last one. */
export function turns() {
  const lines = new Map(); // who → those of their requests that wait, the oldest first
  const served = new Map(); // who → the number of their last turn, while anybody waits
  let turn = 0;
  let going = false;
  const next = () => {
    if (!lines.size) {
      going = false;
      served.clear();
      return;
    }
    let who;
    for (const w of lines.keys()) if (who === undefined || (served.get(w) ?? 0) < (served.get(who) ?? 0)) who = w;
    const line = lines.get(who);
    const go = line.shift();
    if (!line.length) lines.delete(who);
    turn += 1;
    served.set(who, turn);
    go();
    setImmediate(next);
  };
  return (who) =>
    new Promise((go) => {
      const line = lines.get(who) ?? [];
      if (line.length >= MOST) fail(429, 'Too many requests at once. Wait for the answers, then go on.');
      line.push(go);
      lines.set(who, line);
      if (!going) {
        going = true;
        setImmediate(next);
      }
    });
}

/** Who asks, as far as a line needs it: the machine's token, the person's session, else the address they come from. */
export const askerOf = (req) =>
  req.headers.authorization || req.headers.cookie || req.headers['fly-client-ip'] || req.socket?.remoteAddress || '';
