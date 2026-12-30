// Teams, people, invites, and the machines connected to a person.
import crypto from 'node:crypto';
import { now, newId, hashToken } from '../db.mjs';
import { DAY } from '../insights.mjs';
import { costRows } from '../cost.mjs';
import { isPublicMail } from '../mail.mjs';
import { sessionsOnce } from '../runs.mjs';
import { fail, str, routineName, emoji, name, since, niceName, domainOf } from '../http.mjs';
import { b64u } from '../access.mjs';
import { TAKEN, named } from '../links.mjs';
import { asQuestion } from '../campaign-store.mjs';
import { OFF } from './auth.mjs';

const TEAM_EMOJI = ['🦊', '🐙', '🦉', '🐝', '🐳', '🦔', '🐢', '🦜', '🐼', '🦄'];
/** The company domain of this person's own checked address, unless anyone can open a mailbox there. */
const domainAt = (u) => {
  const d = u.email_verified ? domainOf(String(u.email ?? '').toLowerCase()) : null;
  return d && !isPublicMail(d) ? d : null;
};

export function peopleRoutes(app) {
  const {
    db,
    on,
    origin,
    clerkApi,
    signIn,
    invites,
    linkOpen,
    requireUser,
    inWs,
    forgetTraces,
    firstDay,
    endDay,
    teamsOf,
  } = app;

  // ---------- teams ----------

  on('GET', '/api/app/teams/([^/]+)', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    const team = inWs('teams', params[0], ws);
    return {
      team,
      members: db.all(
        'SELECT u.id, u.name FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY u.name',
        team.id,
      ),
      questions: db
        .all('SELECT * FROM questions WHERE workspace_id = ? AND team_id = ? ORDER BY position', ws, team.id)
        .map(asQuestion),
    };
  });

  on('POST', '/api/app/teams', ({ req, body }) => {
    const u = requireUser(req);
    const id = newId('team');
    db.run(
      'INSERT INTO teams (id, workspace_id, name, emoji, created_at) VALUES (?,?,?,?,?)',
      id,
      u.workspace_id,
      name(body.name, 'team'),
      emoji(body.emoji, TEAM_EMOJI),
      now(),
    );
    return { id };
  });

  on('POST', '/api/app/teams/([^/]+)', ({ req, params, body }) => {
    const u = requireUser(req);
    const team = inWs('teams', params[0], u.workspace_id);
    if (body.name !== undefined) db.run('UPDATE teams SET name = ? WHERE id = ?', name(body.name, 'team'), team.id);
    if (body.emoji !== undefined)
      db.run('UPDATE teams SET emoji = ? WHERE id = ?', emoji(body.emoji, TEAM_EMOJI), team.id);
    return { ok: true };
  });

  on('POST', '/api/app/teams/([^/]+)/delete', ({ req, params }) => {
    const u = requireUser(req);
    const team = inWs('teams', params[0], u.workspace_id);
    db.tx(() => {
      db.run('DELETE FROM team_members WHERE team_id = ?', team.id);
      db.run('UPDATE questions SET team_id = NULL WHERE team_id = ?', team.id);
      db.run('UPDATE changes SET team_id = NULL WHERE team_id = ?', team.id);
      db.run('DELETE FROM teams WHERE id = ?', team.id);
    });
    return { ok: true };
  });

  on('POST', '/api/app/teams/([^/]+)/members', ({ req, params, body }) => {
    const u = requireUser(req);
    const team = inWs('teams', params[0], u.workspace_id);
    const person = inWs('users', body.userId, u.workspace_id);
    if (body.add === false) db.run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', team.id, person.id);
    else db.run('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)', team.id, person.id);
    return { ok: true };
  });

  const lastSeen = (userId) =>
    db.get('SELECT MAX(last_used_at) AS at FROM connections WHERE user_id = ? AND revoked_at IS NULL', userId).at;
  /** The last day a person's usage came in (YYYY-MM-DD): "seen" and "quiet since" are both read from it. */
  const lastDayOf = (userId) => db.get('SELECT MAX(day) AS d FROM usage_days WHERE user_id = ?', userId)?.d ?? null;

  // ---------- invites ----------

  const joinLink = (ws, fresh = false) => {
    let code = fresh ? null : db.get('SELECT join_code FROM workspaces WHERE id = ?', ws).join_code;
    if (!code) {
      code = b64u.enc(crypto.randomBytes(18));
      db.run('UPDATE workspaces SET join_code = ? WHERE id = ?', code, ws);
    }
    return `${origin}/#/join/${code}`;
  };
  // Inviting: people join with an address of the company's domain, or with the workspace's link where it works (linkOpen), or by email.
  // A company domain lets in whoever Clerk checked an address of: with sign-in links there is none, and the owner lets each person in.
  const domainsOf = (ws) =>
    signIn === 'link'
      ? []
      : db
          .all('SELECT domain FROM workspace_domains WHERE workspace_id = ? AND off = 0 ORDER BY created_at', ws)
          .map((d) => d.domain);
  const holderOf = (domain) =>
    db.get('SELECT workspace_id FROM workspace_domains WHERE domain = ?', domain)?.workspace_id ?? null;
  /** The company domain this person can turn on here: theirs, and not another workspace's. */
  const myDomain = (u) => {
    const d = signIn === 'link' ? null : domainAt(u);
    return d && [null, u.workspace_id].includes(holderOf(d)) ? d : null;
  };
  on('GET', '/api/app/invite', ({ req }) => {
    const u = requireUser(req);
    const ws = u.workspace_id;
    return {
      link: linkOpen(ws) ? joinLink(ws) : null,
      byEmail: invites,
      sends: Boolean(clerkApi),
      domains: domainsOf(ws),
      myDomain: myDomain(u),
      // Who came by themselves, the newest first.
      joined: db.all(
        `SELECT id, name, created_at FROM users WHERE workspace_id = ? AND clerk_id IS NOT NULL AND added_by IS NULL
        AND role <> 'owner' ORDER BY created_at DESC LIMIT 50`,
        ws,
      ),
    };
  });
  // A person turns on only the domain of their own checked address, so nobody claims a company that is not theirs.
  on('POST', '/api/app/invite/domain', ({ req, body }) => {
    const u = requireUser(req);
    const domain = String(body.domain ?? '')
      .trim()
      .toLowerCase();
    db.run('UPDATE workspaces SET domain_set = 1 WHERE id = ?', u.workspace_id);
    if (body.on === false) {
      // Off stops the joining. The domain stays this workspace's: no other one can take it meanwhile.
      db.run('UPDATE workspace_domains SET off = 1 WHERE workspace_id = ? AND domain = ?', u.workspace_id, domain);
    } else {
      const holder = domain ? holderOf(domain) : null;
      // One that was turned off here can be turned on again by whoever could turn it off.
      if (!domain || (domain !== domainAt(u) && holder !== u.workspace_id))
        fail(400, 'Sign in with an address at that domain to turn it on');
      if (holder && holder !== u.workspace_id) fail(400, `@${domain} already belongs to another workspace`);
      db.run(
        'INSERT OR IGNORE INTO workspace_domains (domain, workspace_id, created_by, created_at) VALUES (?,?,?,?)',
        domain,
        u.workspace_id,
        u.id,
        now(),
      );
      db.run('UPDATE workspace_domains SET off = 0 WHERE workspace_id = ? AND domain = ?', u.workspace_id, domain);
    }
    return { domains: domainsOf(u.workspace_id) };
  });
  // The link before stops working for everyone who has it: the owner's to do, as removing a person is.
  on('POST', '/api/app/invite/reset', ({ req }) => {
    const u = requireUser(req);
    if (!linkOpen(u.workspace_id)) fail(404, OFF);
    if (u.role !== 'owner') fail(403, 'Only the owner makes a new join link');
    return { link: joinLink(u.workspace_id, true) };
  });
  on('POST', '/api/app/invite', async ({ req, body }) => {
    const u = requireUser(req);
    if (!invites) fail(404, OFF);
    const ws = u.workspace_id;
    const list = [
      ...new Set(
        (Array.isArray(body.emails) ? body.emails : String(body.emails ?? '').split(/[\s,;]+/))
          .map((e) => String(e).trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    if (!list.length) fail(400, 'Enter at least one email');
    if (list.length > 50) fail(400, '50 emails at most at a time');
    const bad = list.filter((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e.length > 120);
    if (bad.length) fail(400, `Not an email: ${bad[0]}`);
    const teams = (Array.isArray(body.teams) ? body.teams : []).map((t) => inWs('teams', t, ws).id);
    const link = joinLink(ws);
    const out = { added: 0, already: 0, sent: 0, failed: [] };
    for (const email of list) {
      const have = db.get('SELECT id, clerk_id FROM users WHERE workspace_id = ? AND lower(email) = ?', ws, email);
      if (have?.clerk_id) {
        out.already += 1;
        continue;
      }
      if (!have) {
        const id = newId('usr');
        const nice = niceName(email);
        db.run(
          "INSERT INTO users (id, workspace_id, name, email, role, created_at, added_by) VALUES (?,?,?,?, 'member', ?, ?)",
          id,
          ws,
          nice,
          email,
          now(),
          u.id,
        );
        for (const t of teams) db.run('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)', t, id);
        out.added += 1;
      }
      if (clerkApi) {
        try {
          await clerkApi.invite(email, link);
          out.sent += 1;
        } catch (e) {
          out.failed.push({ email, error: e.message });
        }
      }
    }
    return { ...out, link, sends: Boolean(clerkApi) };
  });

  const inviteFor = (u, userId) => {
    const code = b64u.enc(crypto.randomBytes(18));
    db.run(
      'INSERT INTO invites (code, workspace_id, user_id, created_by, expires_at) VALUES (?,?,?,?,?)',
      code,
      u.workspace_id,
      userId,
      u.id,
      new Date(Date.now() + 7 * DAY).toISOString(),
    );
    return `${origin}/#/join/${code}`;
  };

  // ---------- people ----------

  /**
   * Usage in the last 30 days per person, as their machines report it, read once for all of them: a function of a person's id.
   * userId: only that person's. Sessions are each counted once, as on every page.
   */
  const usageBy = (ws, userId = null) => {
    const [from, to] = [firstDay(ws, 30), endDay(ws)];
    const mine = userId ? ' AND user_id = ?' : '';
    const own = userId ? [userId] : [];
    const by = (rows) => new Map(rows.map((r) => [r.k, r]));
    const u = costRows(ws, { from, to });
    const spent = by(
      db.all(
        `SELECT user_id AS k, SUM(input + output + cache_read + cache_write) AS tokens, SUM(cost) AS cost FROM ${u.sql} m
        WHERE 1${mine} GROUP BY user_id`,
        ...u.args,
        ...own,
      ),
    );
    const work = by(
      db.all(
        `SELECT user_id AS k, SUM(minutes) AS minutes FROM usage_days WHERE workspace_id = ? AND day >= ? AND day < ?${mine} GROUP BY user_id`,
        ws,
        from,
        to,
        ...own,
      ),
    );
    const sessions = sessionsOnce(db, ws, { from, to, col: 'user_id', where: userId ? 'user_id = ?' : '', args: own });
    return (id) => ({
      tokens: spent.get(id)?.tokens ?? 0,
      cost: spent.get(id)?.cost ?? 0,
      sessions: sessions.get(id) ?? 0,
      minutes: work.get(id)?.minutes ?? 0,
    });
  };
  /** An email as someone types it for a person, or null. People join with their company's address when invites are off. */
  function emailFor(ws, v) {
    const email = str(v, 121)?.trim() || null;
    if (!email) return null;
    if (email.length > 120 || !/^[^@\s]+@[^@\s]+$/.test(email)) fail(400, `Not an email: ${email.slice(0, 60)}`);
    const own = domainsOf(ws);
    if (!invites && own.length && !own.includes(domainOf(email.toLowerCase())))
      fail(400, `People join with ${own.map((d) => `@${d}`).join(' or ')} addresses only`);
    return email;
  }

  on('GET', '/api/app/people', ({ req }) => {
    const ws = requireUser(req).workspace_id;
    const by = (rows) => new Map(rows.map((r) => [r.k, r]));
    const usage = usageBy(ws);
    const live = by(
      db.all(
        'SELECT user_id AS k, COUNT(*) AS n, MAX(last_used_at) AS at FROM connections WHERE workspace_id = ? AND revoked_at IS NULL GROUP BY user_id',
        ws,
      ),
    );
    const tasks = by(
      db.all(
        'SELECT user_id AS k, COUNT(DISTINCT task_id) AS n FROM answers WHERE workspace_id = ? AND at >= ? GROUP BY user_id',
        ws,
        since(30),
      ),
    );
    const last = by(
      db.all('SELECT user_id AS k, MAX(day) AS d FROM usage_days WHERE workspace_id = ? GROUP BY user_id', ws),
    );
    const teams = new Map();
    for (const r of db.all(
      'SELECT m.user_id, m.team_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE t.workspace_id = ? ORDER BY m.rowid',
      ws,
    ))
      teams.set(r.user_id, [...(teams.get(r.user_id) ?? []), r.team_id]);
    return {
      people: db
        .all(
          `SELECT id, name, email, role, created_at, COALESCE(clerk_id, signed_in_at) AS joined FROM users
          WHERE workspace_id = ? ORDER BY created_at`,
          ws,
        )
        .map(({ joined, ...p }) => ({
          ...p,
          teams: teams.get(p.id) ?? [],
          joined: Boolean(joined),
          connections: live.get(p.id)?.n ?? 0,
          tasks: tasks.get(p.id)?.n ?? 0,
          usage: usage(p.id),
          lastSeen: live.get(p.id)?.at ?? null,
          lastDay: last.get(p.id)?.d ?? null,
        })),
    };
  });

  on('POST', '/api/app/people', ({ req, body }) => {
    const u = requireUser(req);
    if (signIn === 'link' && u.role !== 'owner') fail(403, 'Only the owner invites people'); // as in links.mjs
    const id = newId('usr');
    const email = emailFor(u.workspace_id, body.email);
    db.run(
      "INSERT INTO users (id, workspace_id, name, email, role, created_at, added_by) VALUES (?,?,?,?, 'member', ?, ?)",
      id,
      u.workspace_id,
      name(body.name, 'person'),
      email,
      now(),
      u.id,
    );
    for (const t of Array.isArray(body.teams) ? body.teams : []) {
      db.run(
        'INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)',
        inWs('teams', t, u.workspace_id).id,
        id,
      );
    }
    return { id, invite: invites ? inviteFor(u, id) : null };
  });

  on('GET', '/api/app/people/([^/]+)', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    const p = inWs('users', params[0], ws);
    const copy = p.cloud_setup_at ? p.cloud_setup_connection : null;
    return {
      person: {
        id: p.id,
        name: p.name,
        email: p.email,
        role: p.role,
        createdAt: p.created_at,
        lastSeen: lastSeen(p.id),
        lastDay: lastDayOf(p.id),
      },
      teams: teamsOf(p.id),
      joined: Boolean(p.clerk_id || p.signed_in_at),
      connections: db
        .all(
          `SELECT id, label, created_at, last_used_at, plugin_at, agent, routine, cloud, COALESCE(ready_at, connected_at) AS ran
          FROM connections WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`,
          p.id,
        )
        // cloud_copy: this person's cloud routines send with this machine's token, so revoking it stops them too.
        // fresh: it ran the command that connects, and Claude Code did not call since: the plugin comes with the next session.
        .map(({ ran, ...c }) => ({
          ...c,
          cloud_copy: c.id === copy,
          fresh: Boolean(ran) && !c.plugin_at && Date.parse(c.last_used_at ?? ran) - Date.parse(ran) < 60000,
        })),
      // Every routine that sent a run for this person: scheduled tasks of a machine, and cloud routines.
      routines: db.all(
        `SELECT routine AS name, SUM(runs) AS runs, MAX(day) AS lastDay FROM usage_routine_runs
        WHERE workspace_id = ? AND user_id = ? GROUP BY routine ORDER BY lastDay DESC, runs DESC LIMIT 50`,
        ws,
        p.id,
      ),
      tasks: db.get('SELECT COUNT(DISTINCT task_id) AS n FROM answers WHERE user_id = ? AND at >= ?', p.id, since(30))
        .n,
      usage: usageBy(ws, p.id)(p.id),
    };
  });

  on('POST', '/api/app/people/([^/]+)', ({ req, params, body }) => {
    const u = requireUser(req);
    const p = inWs('users', params[0], u.workspace_id);
    // With links the owner finds a person by name to let them in: only they and the owner change it, and nobody takes somebody else's.
    if (signIn === 'link') {
      if (p.id !== u.id && u.role !== 'owner') fail(403, `Only ${p.name} and the owner change this`);
      const other =
        body.name === undefined
          ? null
          : named(db, u.workspace_id, name(body.name, 'person')).find((x) => x.id !== p.id);
      if (other) fail(400, TAKEN(other));
    }
    if (body.email !== undefined && (str(body.email, 120)?.trim() || null) !== p.email) {
      if (p.clerk_id && p.email)
        fail(400, `${p.name} signs in with ${p.email}. That address changes in their own account.`);
      db.run('UPDATE users SET email = ? WHERE id = ?', emailFor(u.workspace_id, body.email), p.id);
    }
    if (body.name !== undefined) db.run('UPDATE users SET name = ? WHERE id = ?', name(body.name, 'person'), p.id);
    return { ok: true };
  });

  // The owner removes a person: their sign-in, machines, teams and everything their machines sent. Nobody removes the owner or themselves.
  on('POST', '/api/app/people/([^/]+)/remove', ({ req, params }) => {
    const u = requireUser(req);
    if (u.role !== 'owner') fail(403, 'Only the owner of the workspace removes people');
    const p = inWs('users', params[0], u.workspace_id);
    if (p.id === u.id) fail(400, 'You cannot remove yourself');
    if (p.role === 'owner') fail(400, 'The owner cannot be removed');
    const tables = db
      .all("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((t) => t.name)
      .filter((t) => t !== 'users' && db.all(`PRAGMA table_info(${t})`).some((c) => c.name === 'user_id'));
    // The skills and servers they used: a name nobody else used goes with them.
    const usedBy = (kind) => {
      const [col, own] =
        kind === 'skill'
          ? [
              'skills',
              'UNION SELECT skill FROM runs WHERE workspace_id = $ws AND skill IS NOT NULL AND ($user IS NULL OR user_id = $user)',
            ]
          : ['mcps', ''];
      return (user) =>
        new Set([
          ...db
            .all(
              `SELECT name FROM usage_tools WHERE workspace_id = $ws AND kind = '${kind}' AND ($user IS NULL OR user_id = $user) ${own}`,
              { ws: u.workspace_id, user },
            )
            .map((x) => x.name),
          ...db
            .all(
              `SELECT DISTINCT ${col} AS l FROM tasks WHERE workspace_id = $ws AND ${col} <> '' AND ($user IS NULL OR user_id = $user)`,
              { ws: u.workspace_id, user },
            )
            .flatMap((x) => x.l.split(',')),
        ]);
    };
    db.tx(() => {
      const theirs = [
        ['skills_seen', usedBy('skill')],
        ['mcps_seen', usedBy('mcp')],
      ].map(([table, used]) => ({ table, used, names: used(p.id) }));
      for (const t of tables) db.run(`DELETE FROM ${t} WHERE user_id = ?`, p.id);
      forgetTraces('?', p.id);
      db.run('DELETE FROM users WHERE id = ?', p.id);
      // Where the link is enough to join, whoever is removed could walk in again: the next one is new.
      if (linkOpen(u.workspace_id) && !domainsOf(u.workspace_id).length)
        db.run('UPDATE workspaces SET join_code = NULL WHERE id = ?', u.workspace_id);
      for (const { table, used, names } of theirs) {
        const left = used(null);
        for (const n of names)
          if (!left.has(n)) db.run(`DELETE FROM ${table} WHERE workspace_id = ? AND name = ?`, u.workspace_id, n);
      }
    });
    return { ok: true };
  });

  on('POST', '/api/app/people/([^/]+)/invite', ({ req, params }) => {
    const u = requireUser(req);
    const p = inWs('users', params[0], u.workspace_id);
    if (!invites) fail(404, OFF);
    if (p.clerk_id) fail(400, `${p.name} already joined`);
    return { invite: inviteFor(u, p.id) };
  });

  // ---------- machines ----------

  // Connections: one per person and machine, one for all of a person's cloud routines, or one for a single named routine.
  // On a computer Claude may use the workspace's data from the start; its person, or the owner, takes that back in Settings, Machines.
  const makeConnection = (u, person, { label, routine = null, cloud = false }) => {
    const token = `ai_${b64u.enc(crypto.randomBytes(24))}`;
    const id = newId('con');
    db.run(
      'INSERT INTO connections (id, workspace_id, user_id, token_hash, label, created_by, created_at, routine, cloud, agent) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id,
      u.workspace_id,
      person.id,
      hashToken(token),
      label,
      u.id,
      now(),
      routine,
      cloud ? 1 : 0,
      routine || cloud ? 0 : 1,
    );
    return { id, token, label, routine };
  };
  /**
   * Ends the token of a machine. The cloud copy of the plugin can hold the same one: without it, or with no machine left, the cloud
   * routines are not set up any more. Answers whether they sent with this one.
   */
  const endConnection = (c) =>
    db.tx(() => {
      const cloud = Boolean(
        db.get(
          'SELECT 1 AS x FROM users WHERE id = ? AND cloud_setup_at IS NOT NULL AND cloud_setup_connection = ?',
          c.user_id,
          c.id,
        ),
      );
      db.run('UPDATE connections SET revoked_at = ? WHERE id = ?', now(), c.id);
      db.run(
        `UPDATE users SET cloud_setup_at = NULL, cloud_setup_connection = NULL WHERE id = ? AND (cloud_setup_connection = ?
      OR NOT EXISTS (SELECT 1 FROM connections x WHERE x.user_id = users.id AND x.revoked_at IS NULL))`,
        c.user_id,
        c.id,
      );
      return cloud;
    });
  /**
   * body: { label, userId } for a machine; { routine } for one cloud routine by name; { cloud: true } for every cloud routine.
   * withCloud: a machine comes with the token for its person's cloud routines, when they have none yet, so setting up once covers
   * the machine, its scheduled tasks and the cloud. Answers the connection, and cloud: { id, token } when one was made.
   */
  on('POST', '/api/app/connections', ({ req, body }) => {
    const u = requireUser(req);
    // Each person connects their own Claude Code: a token made for someone else would send their usage under a name they never chose.
    if (body.userId && body.userId !== u.id)
      fail(403, 'Each person connects their own Claude Code, from their own page');
    const person = u;
    // A cloud routine gets a token of its own. Its name is kept here, so nobody types it a second time.
    const routine =
      body.routine == null
        ? null
        : (routineName(body.routine) ?? fail(400, 'A routine name looks like Code Review or nightly-check'));
    if (body.cloud === true) return makeConnection(u, person, { label: 'Cloud routines', cloud: true });
    const made = makeConnection(u, person, {
      label: routine?.slice(0, 60) ?? (str(body.label, 60)?.trim() || 'Claude Code'),
      routine,
    });
    if (routine || body.withCloud !== true) return made;
    const has = db.get(
      'SELECT 1 AS ok FROM connections WHERE user_id = ? AND cloud = 1 AND revoked_at IS NULL',
      person.id,
    );
    if (has) return made;
    const c = makeConnection(u, person, { label: 'Cloud routines', cloud: true });
    return { ...made, cloud: { id: c.id, token: c.token } };
  });

  /** Lets this machine's agent read the workspace's numbers and write boards and campaigns, or takes that back. */
  on('POST', '/api/app/connections/([^/]+)/agent', ({ req, params, body }) => {
    const u = requireUser(req);
    const c = inWs('connections', params[0], u.workspace_id);
    if (c.user_id !== u.id && u.role !== 'owner') fail(403, 'Only the owner can change the machine of someone else');
    db.run('UPDATE connections SET agent = ? WHERE id = ?', body.on ? 1 : 0, c.id);
    return { ok: true };
  });

  on('POST', '/api/app/connections/([^/]+)/revoke', ({ req, params }) => {
    const u = requireUser(req);
    const c = inWs('connections', params[0], u.workspace_id);
    if (c.user_id !== u.id && u.role !== 'owner') fail(403, 'Only the owner can revoke the machine of someone else');
    endConnection(c);
    return { ok: true };
  });

  return { domainsOf, myDomain, makeConnection, endConnection };
}
