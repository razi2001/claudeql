// Signing in with a link, on a server without Clerk (server/links.mjs), and the links people make for each other.
import { now, newId, hashToken } from '../db.mjs';
import { fail } from '../http.mjs';
import { cleanName } from '../text.mjs';
import { cookies, ownPage } from '../access.mjs';
import { lookAt, useCode } from '../codes.mjs';
import { SETUP, SIGN_IN, TAKEN, named, ownLink, personLink } from '../links.mjs';

const GONE = 'This link was used or has expired';

export function linkRoutes(app) {
  const { db, on, origin, secure, signIn, currentUser, requireUser, startSession, inWs, createWorkspace } = app;
  if (signIn !== 'link') return {}; // with Clerk, and for one person alone, these addresses are not there

  const setUp = () => Boolean(db.get('SELECT 1 FROM workspaces LIMIT 1'));
  const whose = (id) =>
    db.get(
      'SELECT u.id, u.name, u.clerk_id, u.signed_in_at, w.name AS workspace FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.id = ?',
      id,
    );
  /** The page came over http and the address is https: the browser would drop the session, and the link would be used up for nothing. */
  const dropped = (req) => secure && /^http:/i.test(req.headers.origin ?? '');

  // { code }: whose link it is. Nothing is used up, so a program that opens the links of a chat or a mail does no harm.
  // { code, accept: true }: signs in, and the link is used. The first link of a server makes its workspace: { workspaceName, name }.
  on('POST', '/api/auth/link', ({ req, res, body }) => {
    ownPage(req);
    if (body.accept !== true) {
      const code = lookAt(db, SIGN_IN, body.code);
      if (!code && (!lookAt(db, SETUP, body.code) || setUp())) fail(404, GONE);
      if (dropped(req)) return { at: origin };
      if (!code) return { first: true };
      const [u, me] = [whose(code.user_id), currentUser(req)];
      return {
        workspace: u.workspace,
        name: u.name,
        joined: Boolean(u.clerk_id || u.signed_in_at),
        me: me ? { name: me.name, same: me.id === u.id } : null,
      };
    }
    if (dropped(req)) fail(400, `Open this link at ${origin}`);
    return db.tx(() => {
      const code = useCode(db, SIGN_IN, body.code);
      if (!code && (!useCode(db, SETUP, body.code) || setUp())) fail(404, GONE);
      const id =
        code?.user_id ??
        createWorkspace(
          cleanName(body.workspaceName, 60) ?? fail(400, 'Name the workspace'),
          cleanName(body.name, 40) ?? fail(400, 'Enter your name'),
        );
      const joined = Boolean(code && (whose(id).clerk_id || whose(id).signed_in_at));
      db.run('UPDATE users SET signed_in_at = COALESCE(signed_in_at, ?) WHERE id = ?', now(), id);
      // Whoever was signed in on this browser is not any more.
      const before = cookies(req).ai_session;
      if (before) db.run('DELETE FROM web_sessions WHERE token_hash = ?', hashToken(before));
      startSession(res, id);
      return { ok: true, joined };
    });
  });

  // The owner invites a person by name, with a link for them alone. The same name again, before they came: the same person, a new link.
  on('POST', '/api/app/invite/link', ({ req, body }) => {
    const u = requireUser(req);
    if (u.role !== 'owner') fail(403, 'Only the owner invites people');
    const name = cleanName(body.name, 40) ?? fail(400, 'Enter a name');
    const had = named(db, u.workspace_id, name);
    const waits = had.find((p) => p.role !== 'owner' && !p.clerk_id && !p.signed_in_at);
    if (had.length && !waits) fail(400, TAKEN(had[0]));
    const id = waits?.id ?? newId('usr');
    return db.tx(() => {
      if (!waits)
        db.run(
          "INSERT INTO users (id, workspace_id, name, role, created_at, added_by) VALUES (?, ?, ?, 'member', ?, ?)",
          id,
          u.workspace_id,
          name,
          now(),
          u.id,
        );
      return { id, name: waits?.name ?? name, link: personLink(db, origin, id) };
    });
  });

  // The owner makes a new link for anybody; everybody makes one for another browser of their own.
  on('POST', '/api/app/people/([^/]+)/link', ({ req, params }) => {
    const u = requireUser(req);
    const p = inWs('users', params[0], u.workspace_id);
    const own = p.id === u.id;
    if (!own && u.role !== 'owner') fail(403, 'Only the owner makes a link for someone else');
    return { name: p.name, own, link: own ? ownLink(db, origin, p.id) : personLink(db, origin, p.id) };
  });

  return {};
}
