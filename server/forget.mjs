// Deleting a workspace or a person. Nobody gets in from that moment; then everything a workspace held goes, a few rows at a time.
import { now } from './db.mjs';

/** What lets a person or a machine in. It goes first and at once. The people last, as other tables point at them. */
const DOORS = ['connections', 'invites', 'workspace_domains', 'users'];
const ROWS = 2000;

export function forget(app) {
  const { db, clerkApi, readOnly } = app;
  const tables = db
    .all("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map(({ name }) => ({ name, cols: db.all(`PRAGMA table_info(${name})`).map((c) => c.name) }));
  /** Tables whose rows name their workspace, and those that only name a person. */
  const ofWorkspace = tables.filter((t) => t.cols.includes('workspace_id')).map((t) => t.name);
  const ofPerson = tables
    .filter((t) => t.cols.includes('user_id') && !t.cols.includes('workspace_id'))
    .map((t) => t.name);

  /** `forgotten` lists what is still to go, so a stop in the middle loses nothing. */
  const list = (k) => db.run('INSERT OR IGNORE INTO forgotten (k, at) VALUES (?, ?)', k, now());
  const soon = () =>
    setTimeout(() => {
      sweep().catch(stopped);
    }, 3000).unref();

  /**
   * What people leave where no column names them: the running totals of telemetry ("cost|person|session|…") and their sign-in at Clerk.
   * people: SQL that gives their ids.
   */
  function forgetTraces(people, arg) {
    db.run(
      `DELETE FROM otel_running WHERE substr(k, instr(k, '|') + 1, instr(substr(k, instr(k, '|') + 1), '|') - 1) IN (${people})`,
      arg,
    );
    if (clerkApi?.forget)
      for (const { clerk_id: c } of db.all(
        `SELECT clerk_id FROM users WHERE id IN (${people}) AND clerk_id IS NOT NULL`,
        arg,
      ))
        list(`clerk|${c}`);
    soon();
  }

  /** Takes a workspace out, with everybody in it. */
  function forgetWorkspace(ws) {
    db.tx(() => {
      const people = 'SELECT id FROM users WHERE workspace_id = ?';
      list(`ws|${ws}`);
      forgetTraces(people, ws);
      for (const t of ofPerson) db.run(`DELETE FROM ${t} WHERE user_id IN (${people})`, ws);
      for (const t of DOORS) db.run(`DELETE FROM ${t} WHERE workspace_id = ?`, ws);
      db.run('DELETE FROM workspaces WHERE id = ?', ws);
    });
  }

  const stopped = (e) => {
    if (!/not open|closed/i.test(e.message))
      console.error('Deleting a workspace stopped, the next clean-up goes on:', e.message);
  };
  let sweeping = null;
  /** Goes through the list: the rows of each workspace, and the sign-in of each person who has no place here any more. */
  const sweep = () =>
    (sweeping ??= (async () => {
      for (const { k } of db.all('SELECT k FROM forgotten ORDER BY k DESC')) {
        const id = k.slice(k.indexOf('|') + 1);
        if (k.startsWith('ws|')) {
          for (const t of ofWorkspace) {
            while (
              db.run(
                `DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE workspace_id = ? LIMIT ${ROWS})`,
                id,
              ).changes === ROWS
            )
              await new Promise((r) => {
                setTimeout(r, 20).unref();
              });
          }
        } else if (!db.get('SELECT 1 AS x FROM users WHERE clerk_id = ?', id)) {
          try {
            await clerkApi.forget(id);
          } catch (e) {
            console.error(
              'Clerk still holds the sign-in of somebody who is deleted here. Tried again tomorrow:',
              e.message,
            );
            continue;
          }
        }
        db.run('DELETE FROM forgotten WHERE k = ?', k);
      }
    })().finally(() => {
      sweeping = null;
    }));
  // What a stop left over goes a minute after the start, then with the daily clean-up.
  if (!readOnly && db.get('SELECT 1 AS x FROM forgotten LIMIT 1'))
    setTimeout(() => {
      sweep().catch(stopped);
    }, 60000).unref();

  return { forgetWorkspace, forgetTraces, sweep };
}
