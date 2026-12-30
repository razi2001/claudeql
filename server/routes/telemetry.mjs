// Claude Code's own telemetry: its cost and token counters are kept, nothing else.
import crypto from 'node:crypto';
import { now, MOST } from '../db.mjs';
import { modelId } from '../prices.mjs';
import { DAY } from '../insights.mjs';

/** The points already counted are kept this many days. One that comes later is refused, as nobody can tell whether it was counted. */
export const STEP_DAYS = 2;

export function telemetryRoutes(app) {
  const { db, on, requireToken } = app;

  /**
   * OTLP over HTTP, with JSON: dollars and tokens per person, day and model.
   * Counters come as the amount since the last export; a machine set to running totals is turned back into steps.
   * They are kept per token that reported them, on the local day of the machine that sends its usage with that token.
   */
  on('POST', '/api/otel/v1/metrics', ({ req, body }) => {
    const c = requireToken(req);
    const attrs = (list) =>
      Object.fromEntries(
        (Array.isArray(list) ? list : []).map((a) => [
          a?.key,
          a?.value?.stringValue ?? a?.value?.intValue ?? a?.value?.doubleValue,
        ]),
      );
    const tz =
      db.get(
        'SELECT tz FROM usage_sent WHERE workspace_id = ? AND user_id = ? AND connection_id = ? ORDER BY at DESC LIMIT 1',
        c.workspace_id,
        c.user_id,
        c.id,
      )?.tz ?? 0;
    // claude_code.cost.usage: dollars. claude_code.token.usage: the tokens behind them, which say how much of the day telemetry saw.
    const KEEP = { 'claude_code.cost.usage': 'cost', 'claude_code.token.usage': 'tokens' };
    // The whole export or nothing: a stop in the middle would leave points marked as counted whose dollars were not.
    db.tx(() => {
      const sums = new Map(); // a day and a model → what this export adds to it: written once, not once for each of its ten points
      for (const rm of Array.isArray(body.resourceMetrics) ? body.resourceMetrics : []) {
        for (const sm of Array.isArray(rm?.scopeMetrics) ? rm.scopeMetrics : []) {
          for (const m of Array.isArray(sm?.metrics) ? sm.metrics : []) {
            const col = KEEP[m?.name];
            if (!col) continue;
            for (const p of Array.isArray(m.sum?.dataPoints) ? m.sum.dataPoints.slice(0, 2000) : []) {
              const a = attrs(p.attributes);
              const model = modelId(a.model);
              const ms =
                Number(BigInt(String(p.timeUnixNano ?? '0').replace(/\D/g, '') || '0') / 1000000n) || Date.now();
              let v = Number(p.asDouble ?? p.asInt ?? 0);
              const series = [col, c.user_id, a['session.id'], model, a.query_source, a.type].join('|');
              if (m.sum.aggregationTemporality === 2) {
                // A running total from its start time: a new start time is a restart, from zero. A smaller total from the same
                // start is a point that came late or again: it adds nothing, and the total stays where it was.
                const key = [series, p.startTimeUnixNano].join('|');
                const last = db.get('SELECT v FROM otel_running WHERE k = ?', key)?.v ?? 0;
                if (v < last) continue;
                db.run(
                  'INSERT INTO otel_running (k, v, at) VALUES (?,?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at',
                  key,
                  v,
                  now(),
                );
                v -= last;
              } else {
                // Too late to know whether it was counted: the points already seen are kept two days.
                if (ms < Date.now() - STEP_DAYS * DAY) continue;
                // A step sent twice (a retried export) is counted once: the same span of the same series, with the same value.
                // Fast mode is a series of its own, and its steps can have the span of the others. Running totals each have their own start.
                const seen = ['d', series, p.startTimeUnixNano, p.timeUnixNano, v, ...(a.speed ? [a.speed] : [])].join(
                  '|',
                );
                const key = `d|${crypto.createHash('sha256').update(seen).digest('base64url').slice(0, 27)}`;
                if (db.get('SELECT 1 AS x FROM otel_running WHERE k IN (?, ?)', key, seen)) continue;
                db.run(
                  'INSERT INTO otel_running (k, v, at) VALUES (?,?,?)',
                  key,
                  v,
                  new Date(Math.max(Date.now(), ms)).toISOString(),
                );
              }
              if (
                !model ||
                !(v > 0) ||
                v > (col === 'cost' ? 100000 : MOST.tokens) ||
                Math.abs(ms - Date.now()) > 3 * DAY
              )
                continue;
              const day = new Date(ms + tz * 60000).toISOString().slice(0, 10);
              const id = `${day} ${model}`;
              const x = sums.get(id) ?? sums.set(id, { day, model, cost: 0, tokens: 0 }).get(id);
              if (col === 'cost') x.cost += v;
              else x.tokens += Math.round(v);
            }
          }
        }
      }
      for (const { day, model, cost, tokens } of sums.values()) {
        db.run(
          `INSERT INTO otel_cost (workspace_id, user_id, day, model, cost, at, tokens) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(workspace_id, user_id, day, model) DO UPDATE SET cost = cost + excluded.cost,
          tokens = tokens + excluded.tokens, at = excluded.at`,
          c.workspace_id,
          c.user_id,
          day,
          model,
          cost,
          now(),
          tokens,
        );
        db.run(
          `INSERT INTO otel_cost_by (workspace_id, user_id, connection_id, day, model, cost, at, tokens)
          VALUES (?,?,?,?,?,?,?,?)
          ON CONFLICT(workspace_id, user_id, connection_id, day, model) DO UPDATE SET cost = cost + excluded.cost,
          tokens = tokens + excluded.tokens, at = excluded.at`,
          c.workspace_id,
          c.user_id,
          c.id,
          day,
          model,
          cost,
          now(),
          tokens,
        );
      }
    });
    return {};
  });
  // Logs and traces are not kept. Answering keeps a machine that sends them quiet.
  on('POST', '/api/otel/v1/(logs|traces)', ({ req }) => {
    requireToken(req);
    return {};
  });
}
