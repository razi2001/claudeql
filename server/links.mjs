// Sign-in links: how people sign in on a server without Clerk. A link works once and for a limited time (codes.mjs). Its code stands
// behind the #, which a browser keeps to itself: no log of a proxy has it, and no preview of a chat.
import { makeCode } from './codes.mjs';

const MINUTE = 60000,
  DAY = 1440 * MINUTE;
/** What the code of a link does: it makes the workspace of a new server, or it signs one person in. */
export const SETUP = 'setup',
  SIGN_IN = 'sign-in';

const link = (origin, code) => `${origin}/#/join/${code}`;
/** A name as one sees it: capitals, wide letters and characters that do not show make no other person. */
const seen = (name) =>
  name
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase();
/** Who has this name here. With links it is all that says who somebody is, so two people never share one. */
export const named = (db, ws, name) =>
  db
    .all('SELECT id, name, role, clerk_id, signed_in_at FROM users WHERE workspace_id = ?', ws)
    .filter((p) => seen(p.name) === seen(name));
/** Why a name is refused. */
export const TAKEN = ({ name }) => `${name} is here already. Add a last name.`;
const ownerOf = (db) =>
  db.get("SELECT id, name, clerk_id, signed_in_at FROM users WHERE role = 'owner' ORDER BY created_at LIMIT 1");
const signOut = (db, userId) => db.run('DELETE FROM web_sessions WHERE user_id = ?', userId);

/** For one more browser of one's own: ten minutes, and one stays signed in. */
export const ownLink = (db, origin, userId) => link(origin, makeCode(db, SIGN_IN, { userId, lives: 10 * MINUTE }).code);

/** For somebody else: seven days. It signs them out everywhere, so it is also the answer to a link or a laptop in the wrong hands. */
export function personLink(db, origin, userId) {
  signOut(db, userId);
  return link(origin, makeCode(db, SIGN_IN, { userId, lives: 7 * DAY }).code);
}

/** What the server itself gives, for a day: { name, link }. Without a workspace (name: null) the link makes one, else it signs its owner in. */
function serverLink(db, origin, owner, keep) {
  const { code } = makeCode(db, owner ? SIGN_IN : SETUP, { userId: owner?.id ?? null, lives: DAY, keep });
  return { name: owner?.name ?? null, link: link(origin, code) };
}
/** `npm run owner-link`, for an owner who is locked out: signed out everywhere, and in again with the link. */
export function ownerLink(db, origin) {
  const owner = ownerOf(db);
  if (owner) signOut(db, owner.id);
  return serverLink(db, origin, owner, false);
}
/**
 * At a start: a link until the owner has signed in with one, then null. The links of earlier starts go on, so the one in the hand of
 * somebody who reads the log still works after a restart. An owner whom neither Clerk nor a link let in came through the dev sign-in,
 * which asks for nothing: those sessions end here.
 */
export function startLink(db, origin) {
  const owner = ownerOf(db);
  if (owner?.signed_in_at) return null;
  if (owner && !owner.clerk_id) signOut(db, owner.id);
  return serverLink(db, origin, owner, true);
}
/** The words of the console. The link has a line of its own, to be copied whole. */
export const sayLink = ({ name, link: l }) =>
  `Open this link to ${name ? `sign in as ${name}` : 'set up ClaudeQL'}. It works once, for 24 hours:\n${l}`;
