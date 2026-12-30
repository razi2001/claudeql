// What the server deletes by itself: ended sessions, codes nobody used, telemetry already counted, and context older than any page reads.
import { now } from './db.mjs';
import { CONTEXT_DAYS } from './context.mjs';
import { DAY } from './insights.mjs';
import { since } from './http.mjs';
import { STEP_DAYS } from './routes/telemetry.mjs';

const TIDY_ROWS = 2000;

export function cleanup(app) {
  const { db, readOnly, sweep } = app;

  /** Takes out what no page reads any more, a few rows at a time with a pause after each, so nobody waits for it. */
  async function tidy() {
    const rest = () =>
      new Promise((done) => {
        setTimeout(done, 20).unref();
      });
    const drop = async (table, where, ...args) => {
      while (
        db.run(
          `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${TIDY_ROWS})`,
          ...args,
        ).changes === TIDY_ROWS
      )
        await rest();
    };
    await sweep(); // workspaces that were deleted, if one was not finished
    await drop('web_sessions', 'expires_at < ?', now());
    await drop('one_time_codes', 'expires_at < ?', now());
    // The points of telemetry already counted: a later one is refused. Running totals stay a month, as a machine can be off that long.
    await drop('otel_running', "at < ? AND k LIKE 'd|%'", since(STEP_DAYS));
    await drop('otel_running', 'at < ?', since(30));
    const old = since(CONTEXT_DAYS).slice(0, 10);
    for (const m of db.all('SELECT workspace_id, user_id, machine FROM usage_sent')) {
      await drop(
        'usage_context',
        'workspace_id = ? AND user_id = ? AND machine = ? AND day < ?',
        m.workspace_id,
        m.user_id,
        m.machine,
        old,
      );
      await rest();
    }
  }
  // Once a day, the first time a minute after the start. The database can be closed meanwhile: then there is nothing to clean.
  const daily = () =>
    tidy().catch((e) => {
      if (!/not open|closed/i.test(e.message)) console.error('Clean-up stopped:', e);
    });
  if (!readOnly)
    setTimeout(() => {
      daily();
      setInterval(daily, DAY).unref();
    }, 60000).unref();

  return { tidy };
}
