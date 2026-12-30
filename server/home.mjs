// Home: what the runs of a period add up to, per skill, against the period before.
import { numStats } from './campaigns.mjs';

const DAY_MS = 86400000;
/** How many days the trend of a skill covers, today included. */
export const TREND_DAYS = 14;
const money = (v) => Math.round(v * 1e4) / 1e4;
const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);

/** A set of runs as Home reads it. A median of no run is null, not 0. */
export function runFigures(rows) {
  const cost = numStats(rows.map((r) => r.cost));
  return {
    runs: rows.length,
    cost: money(sum(rows, 'cost')),
    median_cost: cost.n ? money(cost.median) : null,
    errors_per_run: rows.length ? Math.round((sum(rows, 'errors') / rows.length) * 10) / 10 : null,
  };
}

/**
 * The runs of the last `days` days: all of them, then each skill, most expensive first.
 * Each carries the same figures for the `days` days before (null when runs do not reach back that far), and its cost per day over the last TREND_DAYS days.
 * A run with no skill is in the row whose name is null. compare: false when there is no period before.
 */
export function homeRuns(db, ws, days, today = Date.now(), compare = true) {
  const day = (n) => new Date(today - n * DAY_MS).toISOString().slice(0, 10);
  // Whole days, as everywhere else: the last one is the reader's today.
  const [from, prev, end] = [day(days - 1), day(2 * days - 1), day(-1)];
  const trendDays = Array.from({ length: TREND_DAYS }, (_, i) => day(TREND_DAYS - 1 - i));
  const rows = db.all(
    'SELECT skill, day, cost, errors FROM runs WHERE workspace_id = ? AND day >= ? AND day < ?',
    ws,
    prev < trendDays[0] ? prev : trendDays[0],
    end,
  );
  // Nothing is said of the period before unless runs were recorded for all of it.
  const known =
    compare && Boolean(db.get('SELECT 1 AS x FROM runs WHERE workspace_id = ? AND day <= ? LIMIT 1', ws, prev));
  const now = rows.filter((r) => r.day >= from);
  const before = rows.filter((r) => r.day >= prev && r.day < from);
  const names = [...new Set(now.map((r) => r.skill ?? null))];
  const skills = names
    .map((name) => {
      const mine = (list) => list.filter((r) => (r.skill ?? null) === name);
      const all = mine(rows);
      const was = runFigures(mine(before));
      return {
        name,
        ...runFigures(mine(now)),
        before: known ? { runs: was.runs, cost: was.cost, median_cost: was.median_cost } : null,
        trend: trendDays.map((d) =>
          money(
            sum(
              all.filter((r) => r.day === d),
              'cost',
            ),
          ),
        ),
      };
    })
    .sort((a, b) => b.cost - a.cost || b.runs - a.runs)
    .slice(0, 60);
  return { now: runFigures(now), before: known ? runFigures(before) : null, skills };
}
