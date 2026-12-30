// No questions on my computers: each person can say that no campaign asks their agents. The others read how many people answer, never who
// does not.
import { now } from '../db.mjs';
import { fail } from '../http.mjs';

export function quietRoutes(app) {
  const { db, on, requireUser } = app;

  /** Whether the agents of this person are asked nothing. A plugin of any version asks the server when a task ends, so it holds from the next one on. */
  const quiet = (id) => Boolean(db.get('SELECT no_questions_at AS t FROM users WHERE id = ?', id)?.t);
  /**
   * { mine, n, of, most }: whether my agents answer, and those of how many people. of is null while all do, and in a workspace of two, where it
   * would say who. While fewer than two others answer, it only says how many at most (most): the exact number would tell what each of them chose.
   */
  function answersFor(u) {
    const mine = !quiet(u.id);
    const { all, n } = db.get(
      'SELECT COUNT(*) AS "all", SUM(no_questions_at IS NULL) AS n FROM users WHERE workspace_id = ?',
      u.workspace_id,
    );
    if (n === all || all < 3) return { mine, n: null, of: null, most: false };
    const others = n - Number(mine);
    return { mine, n: Math.max(others, 1) + Number(mine), of: all, most: others < 2 };
  }

  // { on: false }: no questions for me, on none of my computers, from any campaign. { on: true }: they are asked again.
  on('POST', '/api/app/my-questions', ({ req, body }) => {
    const u = requireUser(req);
    if (typeof body.on !== 'boolean') fail(400, 'on is true or false');
    db.run('UPDATE users SET no_questions_at = ? WHERE id = ?', body.on ? null : now(), u.id);
    return answersFor(u);
  });

  return { quiet, answersFor };
}
