// Home: what it works out from the data, with no page under it, and what the server adds up for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ring } from '../web/home.mjs';
import { homeRuns, runFigures, TREND_DAYS } from '../server/home.mjs';
import { startServer, client } from './helpers.mjs';

test('the goal ring fills to the share and turns full at the goal', () => {
  assert.match(ring(0.6), /stroke-dashoffset="40\.0"/);
  assert.match(ring(1.4), /class="gring full"/);
  assert.match(ring(0), /stroke-dashoffset="100\.0"/);
  assert.match(ring(undefined), /stroke-dashoffset="100\.0"/);
});

/** A stand-in for the database: the runs table as rows, read the way homeRuns reads it. */
const fakeDb = (rows) => ({
  all: (sql, ws, from, end) => rows.filter((r) => r.workspace_id === ws && r.day >= from && r.day < end),
  get: (sql, ws, day) => rows.find((r) => r.workspace_id === ws && r.day <= day),
});

test('the runs of a period add up per skill, against the period before', () => {
  const today = Date.parse('2026-12-17T12:00:00Z');
  const at = (daysAgo) => new Date(today - daysAgo * 86400000).toISOString().slice(0, 10);
  const run = (skill, daysAgo, cost, errors = 0, ws = 'w1') => ({
    workspace_id: ws,
    skill,
    day: at(daysAgo),
    cost,
    errors,
  });
  const db = fakeDb([
    run('deploy', 1, 4, 2),
    run('deploy', 2, 6, 1),
    run('deploy', 3, 2),
    run(null, 1, 1),
    run('deploy', 9, 10),
    run('review', 10, 3), // the week before
    run('deploy', 20, 99), // older than both weeks: in no total
    run('deploy', 1, 500, 0, 'w2'), // another workspace
  ]);
  const d = homeRuns(db, 'w1', 7, today);
  assert.deepEqual(d.now, { runs: 4, cost: 13, median_cost: 4, errors_per_run: 0.8 });
  assert.deepEqual(d.before, { runs: 2, cost: 13, median_cost: 10, errors_per_run: 0 });
  // Most expensive first. A skill seen only in the week before has no row; runs with no skill have the row named null.
  assert.deepEqual(
    d.skills.map((k) => [k.name, k.runs, k.cost, k.median_cost, k.errors_per_run]),
    [
      ['deploy', 3, 12, 4, 1],
      [null, 1, 1, 1, 0],
    ],
  );
  assert.deepEqual(d.skills[0].before, { runs: 1, cost: 10, median_cost: 10 });
  assert.equal(d.skills[0].trend.length, TREND_DAYS);
  assert.deepEqual(d.skills[0].trend.slice(-4), [2, 6, 4, 0]);
  assert.equal(d.skills[0].trend[TREND_DAYS - 1 - 9], 10, 'the trend reaches back past the period');
  // A single day is today, as on every page: a run of yesterday is the day before.
  const one = homeRuns(
    fakeDb([run('deploy', 0, 5), run('deploy', 1, 4), run(null, 1, 1), run('deploy', 2, 1)]),
    'w1',
    1,
    today,
  );
  assert.deepEqual([one.skills.map((k) => [k.name, k.runs]), one.before.runs], [[['deploy', 1]], 2]);
  // Runs that reach back only a part of the period before say nothing of it.
  const part = homeRuns(fakeDb([run('deploy', 1, 4), run('deploy', 9, 10)]), 'w1', 7, today);
  assert.deepEqual([part.before, part.skills[0].before], [null, null]);
  assert.deepEqual(runFigures([]), { runs: 0, cost: 0, median_cost: null, errors_per_run: null });
});

test('Home answers for an empty workspace, and says a machine never called', async () => {
  const s = await startServer({ devLogin: true });
  try {
    const c = client(s.origin);
    await c.post('/api/auth/dev-login', {});
    const d = (await c.get('/api/app/home?days=7')).data;
    assert.deepEqual(
      [d.days, d.connected, d.mine, d.cost.now, d.runs.now.runs, d.skills.length, d.ready.length, d.campaigns],
      [7, false, false, 0, 0, 0, 0, 0],
    );
    assert.equal(d.cost.series.length >= 1, true);
    // Nothing is known of the week before: no zero, and no ghost line.
    assert.deepEqual([d.cost.before, d.cost.beforeSeries, d.minutes.before], [null, null, null]);
    // Active minutes ride along each day, so Home can draw active time over the period and the one before.
    assert.equal(
      d.cost.series.every((x) => x.m === 0),
      true,
    );
    // A period the views do not have falls back to a week.
    assert.equal((await c.get('/api/app/home?days=13')).data.days, 7);
    // A connection that never called is not a connected machine.
    await c.post('/api/app/connections', { label: 'Laptop' });
    assert.equal((await c.get('/api/app/home')).data.mine, false);
  } finally {
    await s.close();
  }
});
