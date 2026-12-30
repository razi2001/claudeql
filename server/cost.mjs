// What each row of usage cost: the dollars Claude Code itself reported where it did, and an estimate at list prices everywhere else.
import { costSql, plainSql } from './prices.mjs';

/** The project of dollars Claude Code reported for a model that has no usage row that day, such as its own background calls. */
export const NO_PROJECT = 'unknown';

/**
 * A table to read FROM, for one workspace and some days: { sql, args }. Its columns are those of usage_models, with official
 * (1: reported by Claude Code) and cost. from, to: days, to excluded. price: costSql, or one of costSqlOf for a long time.
 *
 * - Claude Code reports dollars per person, day and model, for the machines that send telemetry. The rows of those machines share
 *   what was reported, by their estimates, or by their tokens for a model with no list price. The rows of a machine that sends none
 *   keep their estimate. Days from before machines were known share it over all of them.
 * - Telemetry can cover a part of a day only (turned on midway, or one app of two). When it reports its tokens too, the part it did
 *   not cover keeps its estimate. Without its tokens, what it reports is the day's cost.
 * - Reported dollars that no row can carry get a row of their own, so the total is what Claude Code reported.
 * - Claude Code names the model alone, so its dollars are for the rows of the model and those of what cost more (PRICED_APART)
 *   together: both are joined by the model's own name. Of a part of a day it does not say how many of the tokens cost more. The
 *   estimate of that part is then what was reported, held between the two ends of what so many tokens can cost: the plain ones
 *   first, or the dear ones first.
 *
 * The workspace and the days are inside each inner query, so nobody waits for another team's rows.
 */
export function costRows(ws, { from = '', to = '9999', price = costSql } = {}) {
  const inPeriod = (a) => `${a}.workspace_id = asked.ws AND ${a}.day >= asked.lo AND ${a}.day < asked.hi`;
  const same = (x, y) => `${x}.user_id = ${y}.user_id AND ${x}.day = ${y}.day AND ${x}.model = ${y}.model`;
  const itsModel = price.plain ? 'm.model' : plainSql('m.model');
  /** The same for a row of usage, m. */
  const ofRow = (x) => `${x}.user_id = m.user_id AND ${x}.day = m.day AND ${x}.model = ${itsModel}`;
  const est = price('m.');
  const tokens = '(m.input + m.output + m.cache_read + m.cache_write)';
  // The dollars of n tokens, taken from one kind first and then from the other. A kind is [its dollars, its tokens]; one with no
  // tokens costs nothing.
  const inTurn = ([e, t], [e2, t2]) =>
    `COALESCE(${e} * MIN(n, ${t}) / ${t}, 0) + COALESCE(${e2} * MAX(0, n - ${t}) / ${t2}, 0)`;
  const plain = ['(est - dear_est)', '(tokens - dear_tokens)'];
  const dear = ['dear_est', 'dear_tokens'];
  return {
    args: [ws, from, to],
    sql: `(WITH asked(ws, lo, hi) AS MATERIALIZED (SELECT ?, ?, ?),
      -- The machine behind each token that sends telemetry.
      senders AS MATERIALIZED (
        SELECT s.user_id, s.connection_id, s.machine FROM asked JOIN usage_sent s ON s.workspace_id = asked.ws
        WHERE s.connection_id IS NOT NULL
      ),
      -- What those tokens reported, and on which machines.
      by_token AS MATERIALIZED (
        SELECT b.user_id, b.connection_id, b.day, ${plainSql('b.model')} AS model, b.cost, b.tokens
        FROM asked JOIN otel_cost_by b ON ${inPeriod('b')}
        WHERE EXISTS (SELECT 1 FROM senders s WHERE s.user_id = b.user_id AND s.connection_id = b.connection_id)
      ),
      machines AS MATERIALIZED (
        SELECT DISTINCT b.user_id, b.day, b.model, s.machine
        FROM by_token b JOIN senders s ON s.user_id = b.user_id AND s.connection_id = b.connection_id
      ),
      -- The same per person, day and model: from known machines, and from all there were.
      from_known AS MATERIALIZED (
        SELECT user_id, day, model, SUM(cost) AS cost, SUM(tokens) AS tokens FROM by_token GROUP BY user_id, day, model
      ),
      from_all AS MATERIALIZED (
        SELECT c.user_id, c.day, ${plainSql('c.model')} AS model, SUM(c.cost) AS cost, SUM(c.tokens) AS tokens
        FROM asked JOIN otel_cost c ON ${inPeriod('c')} GROUP BY 1, 2, 3
      ),
      -- The dollars to share out. mapped: among the rows of known machines only.
      reported AS MATERIALIZED (
        SELECT a.user_id, a.day, a.model, k.cost IS NOT NULL AS mapped,
          COALESCE(k.cost, a.cost) AS cost, COALESCE(k.tokens, a.tokens) AS tokens
        FROM from_all a LEFT JOIN from_known k ON ${same('k', 'a')}
      ),
      -- The rows they are for, added up; dear: the part that cost more than the model's price. n: the tokens that telemetry covered.
      shared AS (
        SELECT r.user_id, r.day, r.model, r.cost, MIN(r.tokens, SUM(${tokens})) AS n, SUM(${est}) AS est, SUM(${tokens}) AS tokens,
          SUM(CASE WHEN m.model = r.model THEN 0 ELSE ${est} END) AS dear_est,
          SUM(CASE WHEN m.model = r.model THEN 0 ELSE ${tokens} END) AS dear_tokens
        FROM asked JOIN reported r JOIN usage_models m ON m.workspace_id = asked.ws AND ${ofRow('r')}
        LEFT JOIN machines x ON ${same('x', 'r')} AND x.machine = m.machine
        WHERE NOT r.mapped OR x.machine IS NOT NULL GROUP BY r.user_id, r.day, r.model
      ),
      -- covered: the estimate of the part of the day that telemetry covered.
      sums AS MATERIALIZED (
        SELECT user_id, day, model, est, tokens, CASE WHEN n = 0 THEN est
          ELSE MAX(MIN(plain_first, dear_first), MIN(cost, MAX(plain_first, dear_first))) END AS covered
        FROM (SELECT shared.*, ${inTurn(plain, dear)} AS plain_first, ${inTurn(dear, plain)} AS dear_first FROM shared)
      ),
      -- Both in one, so that a row of usage looks once.
      shares AS MATERIALIZED (
        SELECT r.user_id, r.day, r.model, r.mapped, r.cost, s.est, s.tokens, s.covered FROM reported r LEFT JOIN sums s ON ${same('s', 'r')}
      )
      SELECT m.workspace_id, m.user_id, m.machine, m.day, m.project, m.model,
        m.input, m.output, m.cache_read, m.cache_write, m.cache_write_1h,
        (COALESCE(r.cost, 0) > 0 AND (NOT r.mapped OR x.machine IS NOT NULL)) AS official,
        CASE WHEN COALESCE(r.cost, 0) = 0 OR (r.mapped AND x.machine IS NULL) THEN ${est}
          WHEN r.est > 0 THEN ${est} * (r.cost + r.est - r.covered) / r.est
          WHEN r.tokens > 0 THEN r.cost * ${tokens} / r.tokens
          ELSE 0 END AS cost
        FROM asked JOIN usage_models m ON ${inPeriod('m')}
        LEFT JOIN shares r ON ${ofRow('r')}
        LEFT JOIN machines x ON ${ofRow('x')} AND x.machine = m.machine
      UNION ALL SELECT asked.ws, r.user_id, '', r.day, '${NO_PROJECT}', r.model, 0, 0, 0, 0, 0, 1, r.cost
        FROM asked JOIN shares r WHERE r.cost > 0 AND COALESCE(r.tokens, 0) = 0)`,
  };
}
