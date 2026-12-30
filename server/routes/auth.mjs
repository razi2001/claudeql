// Signing in and out, and what a new person gets: a workspace with a first campaign.
import { now, newId, hashToken, DEFAULT_QUESTIONS } from '../db.mjs';
import { clerkVerifier } from '../clerk.mjs';
import { cleanName } from '../text.mjs';
import { isPublicMail } from '../mail.mjs';
import { fail, str, niceName, domainOf, isLocal } from '../http.mjs';
import { cookies, ownPage } from '../access.mjs';

// Personal invites are off unless the server is started with them (CLAUDEQL_INVITES): people join through their company's domain.
export const OFF = 'Invites are off. Sign in with your company email to join your company.';

export function authRoutes(app) {
  const {
    db,
    on,
    origin,
    clerk,
    clerkApi,
    signIn,
    ownerCommand,
    devLogin,
    openSignup,
    invites,
    startSession,
    currentUser,
  } = app;

  // Clerk says who signed in; the session after that is ours.
  const verifyClerk = clerk ? clerkVerifier({ ...clerk, origins: [origin] }) : null;

  /**
   * Whether the join link of a workspace works, for whoever has it. Without CLAUDEQL_INVITES only where nobody could join otherwise: in a
   * workspace that never had a company domain, such as one opened with a gmail.com address.
   */
  const linkOpen = (ws) =>
    invites || (Boolean(clerk) && !db.get('SELECT 1 AS x FROM workspace_domains WHERE workspace_id = ? LIMIT 1', ws));
  /** The workspace of a join link, { id, name }, or null when the link does not work. */
  const joinable = (code) => {
    const w = db.get('SELECT id, name FROM workspaces WHERE join_code = ?', code);
    return w && linkOpen(w.id) ? w : null;
  };

  function createWorkspace(wsName, ownerName) {
    const t = now();
    const ws = newId('ws');
    db.run('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)', ws, wsName, t);
    const uid = newId('usr');
    db.run(
      "INSERT INTO users (id, workspace_id, name, role, created_at) VALUES (?, ?, ?, 'owner', ?)",
      uid,
      ws,
      ownerName,
      t,
    );
    const cid = newId('c');
    // A starter campaign, paused: nothing reaches anyone's agent until somebody turns it on. Tokens and minutes are in the usage already.
    db.run(
      "INSERT INTO campaigns (id, workspace_id, name, active, created_at, created_by) VALUES (?, ?, 'What slows agents down', 0, ?, ?)",
      cid,
      ws,
      t,
      uid,
    );
    DEFAULT_QUESTIONS.forEach((q, i) => {
      db.run(
        `INSERT INTO questions (id, workspace_id, campaign_id, text, kind, good, problems, conditions, position, created_at)
        VALUES (?,?,?,?,?,?,?,'[]',?,?)`,
        newId('q'),
        ws,
        cid,
        q.text,
        q.kind,
        q.good ?? 'yes',
        q.problems ?? 0,
        i,
        t,
      );
    });
    return uid;
  }

  on('GET', '/api/auth/state', ({ req }) => ({
    signedIn: Boolean(currentUser(req)),
    canCreateWorkspace: !db.get('SELECT 1 FROM workspaces LIMIT 1') || openSignup,
    devLogin,
    clerk: clerk ? { key: clerk.key, host: clerk.host } : null,
    signIn,
    ownerCommand, // what gives the owner a new link, on the server
  }));
  on('GET', '/api/auth/invite/([^/]+)', ({ params }) => {
    const i =
      invites &&
      db.get(
        `SELECT i.*, u.name, w.name AS workspace FROM invites i JOIN workspaces w ON w.id = i.workspace_id
      LEFT JOIN users u ON u.id = i.user_id WHERE i.code = ? AND i.used_by IS NULL AND i.expires_at > ?`,
        params[0],
        now(),
      );
    if (i) return { workspace: i.workspace, name: i.name ?? null };
    const w = joinable(params[0]) ?? fail(404, 'This link does not work any more. Ask for a new one.');
    return { workspace: w.name, name: null };
  });

  // A person signed in with Clerk asks for a session here. Who they are comes from the token, never from the body.
  // In order: someone we know, a personal invite, the workspace's join link, their company's workspace, one where someone added their
  // checked email, a new workspace. The company's workspace and the one that added them are shown first: nobody is put in one unasked.
  on('POST', '/api/auth/clerk', async ({ req, res, body }) => {
    if (!verifyClerk) fail(404, 'Not found');
    let claims;
    try {
      claims = await verifyClerk(
        String(req.headers.authorization ?? '')
          .replace(/^Bearer\s+/i, '')
          .trim(),
      );
    } catch (e) {
      fail(401, e.message);
    }
    const clerkId = String(claims.sub);
    const clean = (v) =>
      typeof v === 'string' && /^[^@\s]+@[^@\s]+$/.test(v.trim()) ? v.trim().toLowerCase().slice(0, 120) : null;
    // Proven only when the token says so. When it does not, Clerk is asked; no answer is no proof.
    let email = claims.email_verified === true || claims.email_verified === 'true' ? clean(claims.email) : null;
    if (!email && clerkApi && !db.get('SELECT 1 FROM users WHERE clerk_id = ? AND email_verified = 1', clerkId))
      email = clean(await clerkApi.emailOf(clerkId).catch(() => null));
    // What the token or the page says the email is. Good enough to greet someone, never to enter a workspace or take a place kept for that address.
    const said = email ?? clean(claims.email) ?? clean(body.email);
    const display = cleanName(claims.name, 60) || cleanName(body.name, 60) || (said ? niceName(said) : 'You');
    const canCreate = !db.get('SELECT 1 FROM workspaces LIMIT 1') || openSignup;
    const t = now();
    const out = db.tx(() => {
      const known = db.get('SELECT id FROM users WHERE clerk_id = ?', clerkId);
      // A workspace made with a company address belongs to that company: colleagues find it by signing in. Decided once.
      const ownDomain = (uid) => {
        const u = db.get(
          'SELECT u.workspace_id AS ws, u.role, w.domain_set FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.id = ?',
          uid,
        );
        const d = domainOf(email);
        if (!d || isPublicMail(d) || u.role !== 'owner' || u.domain_set) return;
        db.run(
          'INSERT OR IGNORE INTO workspace_domains (domain, workspace_id, created_by, created_at) VALUES (?,?,?,?)',
          d,
          u.ws,
          uid,
          t,
        );
        db.run('UPDATE workspaces SET domain_set = 1 WHERE id = ?', u.ws);
      };
      if (known) {
        if (email) {
          db.run('UPDATE users SET email = ?, email_verified = 1 WHERE id = ?', email, known.id);
          ownDomain(known.id);
        }
        return { userId: known.id };
      }
      const claim = (uid) => {
        db.run(
          'UPDATE users SET clerk_id = ?, email = COALESCE(?, email, ?), email_verified = ? WHERE id = ?',
          clerkId,
          email,
          said,
          email ? 1 : 0,
          uid,
        );
        return { userId: uid };
      };
      const domain = domainOf(email);
      const create = (ws) => {
        const uid = newId('usr');
        db.run(
          "INSERT INTO users (id, workspace_id, name, role, created_at) VALUES (?, ?, ?, 'member', ?)",
          uid,
          ws,
          display,
          t,
        );
        return uid;
      };
      const code = str(body.inviteCode, 80);
      const invite =
        code && invites
          ? db.get('SELECT * FROM invites WHERE code = ? AND used_by IS NULL AND expires_at > ?', code, t)
          : null;
      if (invite) {
        if (invite.user_id && db.get('SELECT clerk_id FROM users WHERE id = ?', invite.user_id)?.clerk_id)
          fail(400, 'This invite has expired or was used');
        const uid = invite.user_id ?? create(invite.workspace_id);
        db.run('UPDATE invites SET used_by = ? WHERE code = ?', uid, invite.code);
        return claim(uid);
      }
      const ws = code ? joinable(code) : null;
      if (code && invites && !ws) fail(400, 'This invite has expired or was used');
      if (ws) {
        // Someone invited by email takes the row made for them, so their team and their machine stay theirs.
        const row = email
          ? db.get(
              'SELECT id FROM users WHERE workspace_id = ? AND lower(email) = ? AND clerk_id IS NULL ORDER BY created_at LIMIT 1',
              ws.id,
              email,
            )
          : null;
        // A workspace with a company domain takes the link only from that company, and from people invited by name.
        const own = db
          .all('SELECT domain FROM workspace_domains WHERE workspace_id = ? AND off = 0', ws.id)
          .map((d) => d.domain);
        if (own.length && !row && !own.includes(domain))
          fail(403, `${ws.name} takes ${own.map((d) => `@${d}`).join(' and ')} addresses only`);
        return claim(row?.id ?? create(ws.id));
      }
      // Their company has a workspace here, or a team added them: they see it and join, or start their own. Their company's comes first.
      const home = email
        ? db.get(
            'SELECT w.id, w.name FROM workspace_domains d JOIN workspaces w ON w.id = d.workspace_id WHERE d.domain = ? AND d.off = 0',
            domain,
          )
        : null;
      const added = email
        ? db.get(
            `SELECT u.id, u.workspace_id AS ws, w.name, b.name AS by FROM users u JOIN workspaces w ON w.id = u.workspace_id
            LEFT JOIN users b ON b.id = u.added_by
        WHERE lower(u.email) = ? AND u.clerk_id IS NULL${home ? ' AND u.workspace_id = ?' : ''} ORDER BY u.created_at LIMIT 1`,
            email,
            ...(home ? [home.id] : []),
          )
        : null;
      if (body.join === true && (home || added)) return claim(added?.id ?? create(home.id));
      const workspaceName = cleanName(body.workspaceName, 60);
      if (workspaceName && canCreate) {
        const made = claim(createWorkspace(workspaceName, display));
        ownDomain(made.userId);
        return made;
      }
      if (home || added) {
        const w = home ?? { id: added.ws, name: added.name };
        return {
          needs: 'join',
          workspace: {
            name: w.name,
            people: db.get('SELECT COUNT(*) AS n FROM users WHERE workspace_id = ? AND clerk_id IS NOT NULL', w.id).n,
            domain: home ? domain : null,
          },
          canCreate,
          by: added?.by ?? null,
        };
      }
      return { needs: canCreate ? 'workspace' : 'invite' };
    });
    if (out.userId) {
      startSession(res, out.userId);
      return { ok: true };
    }
    return out;
  });

  on('POST', '/api/auth/dev-login', ({ req, res }) => {
    if (!devLogin) fail(404, 'Not found');
    ownPage(req);
    // Another site can give its own name to this computer (DNS rebinding): its page would sign in as the owner.
    if (!isLocal(String(req.headers.host ?? '').replace(/:\d+$/, '')))
      fail(403, 'The dev sign in works on this computer only: open it as localhost.');
    let user = db.get("SELECT * FROM users WHERE role = 'owner' ORDER BY created_at LIMIT 1");
    if (!user) user = { id: createWorkspace('Dev workspace', 'Developer') };
    startSession(res, user.id);
    return { ok: true };
  });

  on('POST', '/api/auth/logout', ({ req, res }) => {
    ownPage(req);
    const token = cookies(req).ai_session;
    if (token) db.run('DELETE FROM web_sessions WHERE token_hash = ?', hashToken(token));
    res.setHeader('set-cookie', 'ai_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return { ok: true };
  });

  return { createWorkspace, linkOpen };
}
