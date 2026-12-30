// Connecting a computer with one command. The page makes an address that works once, for ten minutes; the command (plugin/scripts/connect.mjs)
// trades it for the computer's token, which nobody sees: not in a prompt, a link or the history of a shell.
import { now } from '../db.mjs';
import { makeCode, useCode } from '../codes.mjs';
import { CONNECTING_MS } from '../access.mjs';
import { fail, str, isLocal, isoOrNull } from '../http.mjs';
import { COMMAND, NEEDS } from '../../plugin/lib/command.mjs';

export function connectRoutes(app) {
  const { db, on, origin, apiUrl, pluginDir, kept, requireUser, requireToken, makeConnection, endConnection } = app;
  const { protocol, hostname, host } = new URL(origin);
  const here = isLocal(hostname);

  // at: this server's time, to ask later what came since.
  on('POST', '/api/app/connect', ({ req }) => {
    // keep: a command that was copied works, though the page was loaded again or made a new address since. The first one used ends the others.
    const { code, until } = makeCode(db, 'connect', { userId: requireUser(req).id, lives: CONNECTING_MS, keep: true });
    const address = `${protocol === 'https:' || here ? host : origin}/c/${code}`; // the command takes a bare address for https
    return { address, command: `${COMMAND} connect ${address}`, needs: NEEDS, until, at: now() };
  });

  /** A name no other machine of this person has: "Mac", then "Mac 2". */
  const freeLabel = (person, base) => {
    const taken = new Set(
      db.all('SELECT label FROM connections WHERE user_id = ? AND revoked_at IS NULL', person).map((c) => c.label),
    );
    let label = base;
    for (let n = 2; taken.has(label); n += 1) label = `${base} ${n}`;
    return label;
  };
  // body: { code, label, have }. have: the hash of the token this computer already has. When it is this person's here, the computer keeps it,
  // and token is null. Claude may use the workspace's data on a new one: its person turns that off in Settings, Machines.
  on('POST', '/api/connect', ({ body }) =>
    db.tx(() => {
      const it = useCode(db, 'connect', body.code);
      const u =
        it &&
        db.get(
          'SELECT u.*, w.name AS workspace FROM users u JOIN workspaces w ON w.id = u.workspace_id WHERE u.id = ?',
          it.user_id,
        );
      if (!u) fail(404, 'This address was used, or it is older than ten minutes. Copy a new one from ClaudeQL.');
      const had = db.get(
        'SELECT id FROM connections WHERE token_hash = ? AND user_id = ? AND revoked_at IS NULL AND routine IS NULL AND cloud = 0',
        String(body.have ?? ''),
        u.id,
      );
      const made = had
        ? null
        : makeConnection(u, u, { label: freeLabel(u.id, str(body.label, 40)?.trim() || 'Computer') });
      db.run('UPDATE connections SET connected_at = ?, ready_at = NULL WHERE id = ?', now(), (made ?? had).id);
      return {
        workspace: u.workspace,
        url: apiUrl ?? origin,
        token: made?.token ?? null,
        plugin: here ? pluginDir : null,
      };
    }),
  );

  // The command sent the last 30 days, or could not.
  on('POST', '/api/v1/connected', ({ req }) => {
    db.run('UPDATE connections SET ready_at = ? WHERE id = ?', now(), requireToken(req).id);
    return { ok: true };
  });

  // The computer takes itself back. cloud: this person's cloud routines sent with its token, so they stop too.
  on('POST', '/api/v1/disconnect', ({ req }) => ({ cloud: endConnection(requireToken(req)) }));

  /**
   * How far the computer is that this person connects, for the page that shows the command. state: 'todo' (none yet), 'on' (its last 30 days
   * are on the way), then 'done', 'none' (no session in them) or 'late' (they did not get through: the next session sends them).
   * since: one more computer, connected after that time. Without it, any usage of this person is enough.
   */
  on('GET', '/api/app/connect', ({ req, url }) => {
    const u = requireUser(req);
    const since = isoOrNull(url.searchParams.get('since'));
    const used = (machine) =>
      Boolean(
        db.get(
          'SELECT 1 AS x FROM usage_days WHERE workspace_id = $ws AND user_id = $user AND ($machine IS NULL OR machine = $machine) LIMIT 1',
          { ws: u.workspace_id, user: u.id, machine },
        ),
      );
    const c = db.get(
      `SELECT id, connected_at, ready_at FROM connections WHERE user_id = ? AND revoked_at IS NULL AND connected_at > ?
      ORDER BY connected_at DESC LIMIT 1`,
      u.id,
      since ?? '',
    );
    if (c && !c.ready_at && Date.now() - Date.parse(c.connected_at) < CONNECTING_MS) return { state: 'on' };
    const sent =
      c &&
      db.get(
        'SELECT machine FROM usage_sent WHERE workspace_id = ? AND user_id = ? AND connection_id = ? ORDER BY at DESC LIMIT 1',
        u.workspace_id,
        u.id,
        c.id,
      );
    if (since ? sent && used(sent.machine) : used(null)) return { state: 'done' };
    return { state: !c ? 'todo' : sent ? 'none' : 'late' };
  });

  // What came in, as one short word: an open page asks for it, and reads again only when it changed. A person, a computer's first call, usage, answers.
  on('GET', '/api/app/pulse', ({ req }) => {
    const ws = requireUser(req).workspace_id;
    const x = db.get(
      `SELECT (SELECT COUNT(*) FROM users WHERE workspace_id = $ws) AS people,
      (SELECT COUNT(*) FROM connections WHERE workspace_id = $ws AND last_used_at IS NOT NULL) AS machines,
      (SELECT MAX(at) FROM usage_sent WHERE workspace_id = $ws) AS usage,
      (SELECT MAX(at) FROM answers WHERE workspace_id = $ws) AS answers`,
      { ws },
    );
    const came = `${x.people}|${x.machines}|${Boolean(x.usage)}|${Boolean(x.answers)}`;
    return { at: kept.news(ws, `${x.people}|${x.machines}|${x.usage ?? ''}|${x.answers ?? ''}`, came) };
  });
  return {};
}
