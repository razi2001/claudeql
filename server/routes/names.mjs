// Names hidden: the setting of the workspace (what it does is in hidden.mjs), and what each person is told about it.
import { now } from '../db.mjs';
import { fail } from '../http.mjs';
import { hidden } from '../hidden.mjs';
import { targetsOf } from '../campaign-store.mjs';

export function nameRoutes(app) {
  const { db, on, requireUser } = app;

  const stateOf = (ws) =>
    db.get('SELECT names_hidden_at AS since, names_shown_at AS shown FROM workspaces WHERE id = ?', ws);
  /**
   * How names stand in the workspace of this person: { hidden, since, alone, shown }.
   * alone: hidden, and fewer than two others are at work, so they see their own work alone. shown: when names were last shown again, until
   * this person has read it, also when they are hidden since: nobody opens them for a moment unseen. Whoever joined later is not told.
   */
  function namesFor(u) {
    const { since, shown } = stateOf(u.workspace_id);
    const news = shown && u.created_at < shown && !(u.names_told_at > shown);
    return { hidden: Boolean(since), since, alone: Boolean(hidden()?.alone), shown: news ? shown : null };
  }

  // { hidden: true } or { hidden: false }. Everybody sees how it stands; only the owner changes it.
  on('POST', '/api/app/names', ({ req, body }) => {
    const u = requireUser(req);
    const ws = u.workspace_id;
    if (u.role !== 'owner') fail(403, 'Only the owner hides names, or shows them again');
    if (typeof body.hidden !== 'boolean') fail(400, 'hidden is true or false');
    const t = now();
    if (body.hidden === Boolean(stateOf(ws).since)) return { paused: 0 };
    return db.tx(() => {
      if (!body.hidden) {
        db.run('UPDATE workspaces SET names_hidden_at = NULL, names_shown_at = ? WHERE id = ?', t, ws);
        db.run('UPDATE users SET names_told_at = ? WHERE id = ?', new Date(Date.parse(t) + 1).toISOString(), u.id); // they did it
        return { paused: 0 };
      }
      db.run('UPDATE workspaces SET names_hidden_at = ? WHERE id = ?', t, ws);
      // A campaign that asks only some people would show what those said: it stops, and is put away until names are shown again.
      const some = db
        .all('SELECT id, targets, active FROM campaigns WHERE workspace_id = ? AND active = 1', ws)
        .filter((c) => !targetsOf(c).everyone);
      for (const c of some) db.run('UPDATE campaigns SET active = 0, state_at = ? WHERE id = ?', t, c.id);
      return { paused: some.length };
    });
  });
  /** This person has read that names are shown again. */
  on('POST', '/api/app/names/seen', ({ req }) => {
    db.run('UPDATE users SET names_told_at = ? WHERE id = ?', now(), requireUser(req).id);
    return { ok: true };
  });

  return { namesFor };
}
