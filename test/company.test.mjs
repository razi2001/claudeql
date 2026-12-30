// The made-up company of the demo (demo/company.mjs, scripts/demo-data.mjs) over its weeks: the sums that README, website and film say are there on every
// day and at every hour, a week that is over keeps its amount, and one change is in it and no other.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { askedOf, loadedIn, makeRuns, fillDemo } from '../scripts/demo-data.mjs';
import { ASKED, PROJECTS } from '../demo/company.mjs';
import { contextReport } from '../server/context.mjs';
import { openDb } from '../server/db.mjs';
import { DEFAULT_DAILY_CAP } from '../server/pick.mjs';
import { worldData } from '../server/world.mjs';
import { untilWords } from '../web/newcampaign.mjs';
import { tempDir } from './helpers.mjs';

const next = (day, n = 1) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const mondayOf = (day) => next(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const usd = (runs) => runs.reduce((a, r) => a + r.usd, 0);
/** Today is each day of the week once, from a Friday to a Thursday. */
const TODAYS = Array.from({ length: 7 }, (_, i) => next('2026-12-25', i));
const HOURS = ['00:05', '09:00', '23:55'];

/** The company at a moment where this computer stands: { runs, things: what each thing cost on each day }. */
function at(date, time, zone = 'UTC') {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try {
    const now = new Date(`${date}T${time}:00`);
    const runs = makeRuns(now);
    const things = new Map();
    for (const r of runs)
      for (const k of [
        'all',
        `project ${r.project}`,
        `person ${r.person}`,
        `${r.skill ? 'skill' : 'routine'} ${r.skill ?? r.routine}`,
      ]) {
        if (k === 'routine undefined') continue;
        if (!things.has(k)) things.set(k, new Map());
        things.get(k).set(r.day, (things.get(k).get(r.day) ?? 0) + r.usd);
      }
    return { now, runs, things, hours: new Set(runs.filter((r) => r.routine === 'nightly-review').slice(-24).map((r) => r.start.getHours())) }; // prettier-ignore
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
}
/** What a thing cost in each week, by its Monday. */
const weeksOf = (days) => {
  const weeks = new Map();
  for (const [day, v] of days) weeks.set(mondayOf(day), (weeks.get(mondayOf(day)) ?? 0) + v);
  return weeks;
};

test('its last 60 days say what README, website and film say, to the cent, on every day of the week and at every hour', () => {
  for (const date of TODAYS)
    for (const time of HOURS) {
      const { runs, now, hours } = at(date, time);
      const where = `${date} ${time}`;
      ['now', 'before'].forEach((period, i) => {
        const inside = runs.filter((r) => r.day > next(date, -30 * (i + 1)) && r.day <= next(date, -30 * i));
        for (const p of PROJECTS) {
          const mine = inside.filter((r) => r.project === p.name);
          assert.ok(Math.abs(usd(mine) - p[period]) < 0.01, `${where}: ${p.name} ${period} $${usd(mine)}`);
          for (const [name, ...v] of p.skills)
            assert.ok(Math.abs(usd(mine.filter((r) => r.skill === name)) - v[i]) < 0.01, `${where}: ${name} ${period}`);
          for (const [name, ...v] of p.routines) {
            const its = mine.filter((r) => r.routine === name);
            assert.ok(Math.abs(usd(its) - v[i]) < 0.01, `${where}: ${name} ${period}`);
            assert.equal(its.length, v[3 + i], `${where}: runs of ${name} ${period}`);
          }
          for (const [name, ...v] of p.by)
            assert.ok(
              Math.abs(usd(mine.filter((r) => r.person === name && !r.routine)) - v[i]) < 1,
              `${where}: ${name}`,
            );
        }
      });
      const nightly = runs.filter((r) => r.routine === 'nightly-review' && r.day > next(date, -30));
      assert.equal(new Set(nightly.map((r) => r.day)).size, 30, `${where}: once a day it would run 30 times`);
      assert.ok(hours.size >= 23, `${where}: its last 24 runs were in ${hours.size} different hours`);
      assert.ok(runs.every((r) => r.start <= now && r.end <= now && r.start <= r.end), `${where}: nothing is in the time to come`); // prettier-ignore
      assert.equal(new Set(runs.map((r) => r.id)).size, runs.length, `${where}: every run has its own name`);
    }
});

test('thirteen whole weeks are known and the running one, and one that is over costs the same at every hour, in every time zone; on a Monday last week does', () => {
  for (const date of TODAYS) {
    const monday = mondayOf(date);
    const one = at(date, '23:55');
    assert.equal(one.runs[0].day, next(monday, -91), `${date}: the first day known`);
    for (const [time, zone] of [
      ['00:00', 'UTC'],
      ['00:05', 'America/Los_Angeles'],
      ['09:00', 'UTC'],
      ['16:30', 'Pacific/Kiritimati'],
    ]) {
      const other = at(date, time, zone);
      const where = `${date} ${time} ${zone}`;
      assert.deepEqual([...other.things.keys()].sort(), [...one.things.keys()].sort(), where);
      for (const [name, days] of one.things) {
        const [a, b] = [weeksOf(days), weeksOf(other.things.get(name))];
        const nightly = ['all', 'project checkout', 'person sara', 'routine nightly-review'].includes(name);
        for (const [week, v] of a) {
          const off = Math.abs(v - (b.get(week) ?? 0));
          // What the routine that runs every hour has still to do today lies in this week. On a Monday no day of it is over: then it lies before last week.
          if (nightly && date === monday && week < next(monday, -7))
            assert.ok(off < 15, `${where}: ${name}, ${week}: $${off}`);
          else if (week < monday) assert.ok(off < 0.001, `${where}: ${name}, the week of ${week}: $${off}`);
        }
        if (nightly) continue;
        for (const [day, v] of days)
          // today too: what people did today does not wait for the hour
          assert.ok(Math.abs(v - (other.things.get(name).get(day) ?? 0)) < 0.001, `${where}: ${name} on ${day}`);
      }
    }
  }
});

test('from one date to the next a week that is over stays about what it was', () => {
  let last = null;
  for (const date of [...TODAYS, next(TODAYS.at(-1))]) {
    const weeks = weeksOf(at(date, '12:00').things.get('all'));
    if (last)
      for (const [week, v] of weeks)
        if (week < mondayOf(last.date) && week > next(date, -29))
          assert.ok(
            Math.abs(v / last.weeks.get(week) - 1) < 0.07,
            `${date}: the week of ${week} $${v}, was $${last.weeks.get(week)}`,
          );
    last = { date, weeks };
  }
});

/**
 * The day since when a thing costs lastingly more or less, or null: whole blocks of 7 days around the day, two on each side and five in all; all after it lie
 * above (or below) all before, and the step is twice what the blocks differ among themselves, $10 a week and a fifth.
 */
function lasting(v) {
  const sum = (from) => v.slice(from, from + 7).reduce((a, b) => a + b, 0);
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  let best = null;
  for (let k = 14; k <= v.length - 14; k += 1) {
    const [before, after] = [[], []];
    for (let i = k - 7; i >= 0; i -= 7) before.push(sum(i));
    for (let i = k; i + 7 <= v.length; i += 7) after.push(sum(i));
    const [b, a] = [mean(before), mean(after)];
    const swing = Math.max(...[before, after].map((l) => Math.max(...l) - Math.min(...l)));
    const apart = a > b ? Math.min(...after) > Math.max(...before) : Math.max(...after) < Math.min(...before);
    const step = Math.abs(a - b);
    if (before.length + after.length < 5 || !apart || step < Math.max(10, 0.2 * b, 2 * swing)) continue;
    if (!best || step / (swing + 1) > best.score) best = { k, score: step / (swing + 1), up: a > b };
  }
  return best;
}

test('one thing changed in all these weeks: nightly-review, on the first of the 30 days; checkout costs more because of it, and nothing else does', () => {
  for (const date of TODAYS)
    for (const time of HOURS) {
      const { things, runs } = at(date, time);
      const days = [];
      for (let day = runs[0].day; day < date; day = next(day)) days.push(day);
      const found = new Map();
      for (const [name, cost] of things) {
        const c = lasting(days.map((d) => cost.get(d) ?? 0));
        if (c) found.set(name, days[c.k]);
      }
      const first = next(date, -29);
      assert.equal(found.get('routine nightly-review'), first, `${date} ${time}`);
      assert.ok([-1, 0, 1].some((n) => found.get('project checkout') === next(first, n)), `${date} ${time}: checkout ${found.get('project checkout')}`); // prettier-ignore
      // All together and the person it runs for move with it.
      for (const name of ['all', 'person sara', 'routine nightly-review', 'project checkout']) found.delete(name);
      assert.deepEqual([...found], [], `${date} ${time}`);
    }
});

test('its weeks are those of people: full working days, hardly anything at the weekend, no two weeks the same and none far off', () => {
  for (const date of TODAYS) {
    const { runs, things } = at(date, '12:00');
    const people = runs.filter((r) => !r.routine && r.day < date);
    const of = (weekend) => {
      const days = new Map();
      for (const r of people)
        if ([0, 6].includes(new Date(`${r.day}T12:00Z`).getUTCDay()) === weekend)
          days.set(r.day, (days.get(r.day) ?? 0) + r.usd);
      return [...days.values()];
    };
    const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    const [work, weekend] = [of(false), of(true)];
    assert.ok(
      Math.min(...work) > Math.max(...weekend),
      `${date}: every working day costs more than any day at a weekend`,
    );
    assert.ok(mean(weekend) < 0.15 * mean(work), `${date}: a day at a weekend costs about a tenth of a working day`);
    const weeks = [...weeksOf(things.get('all'))].filter(([week]) => week < mondayOf(date));
    const first = next(date, -29);
    const [since, before] = [
      weeks.filter(([week]) => week >= first),
      weeks.filter(([week]) => next(week, 6) < first),
    ].map((l) => l.map(([, v]) => v));
    for (const l of [since, before]) assert.ok(Math.max(...l) / Math.min(...l) < 1.15, `${date}: ${l.map(Math.round)}`);
    assert.ok(
      Math.min(...since) > 1.07 * Math.max(...before),
      `${date}: the step is seen: ${before.map(Math.round)} | ${since.map(Math.round)}`,
    );
  }
});

test('nobody in it is asked more in 24 hours than the app allows, on every day and at every hour, and each campaign has its answers', () => {
  for (const date of TODAYS)
    for (const time of HOURS) {
      const { runs } = at(date, time);
      const asked = {};
      const n = ASKED.map((a) => [
        a.key,
        askedOf(a, runs, Date.parse(`${next(date, -a.days)}T00:00:00Z`), asked).length,
      ]);
      assert.deepEqual([n[0], n[1]], [['tests', 40], ['nightly', 30]], `${date} ${time}`); // prettier-ignore
      for (const [person, times] of Object.entries(asked))
        for (const from of times) {
          const day = times.filter((t) => t >= from && t < from + 24 * 3600e3).length;
          assert.ok(day <= DEFAULT_DAILY_CAP, `${date} ${time}: ${person} is asked ${day} questions in 24 hours`);
        }
    }
});

test('written for a Monday, five minutes after midnight, the app says the same sums, and thirteen weeks before that day', async () => {
  const file = path.join(tempDir(), 'company.db');
  const was = process.env.TZ;
  process.env.TZ = 'UTC';
  const now = new Date('2026-12-28T00:05:00Z');
  try {
    assert.deepEqual(await fillDemo(file, { now }), { runs: 1511, cost: 4600 });
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
  const db = openDb(file);
  try {
    const { id } = db.get('SELECT id FROM workspaces LIMIT 1');
    const { totals, things, firstDay } = worldData(db, id, 30, { today: Number(now) });
    assert.deepEqual(
      [Math.round(totals.cost.now), Math.round(totals.cost.before), firstDay],
      [4600, 3806, '2026-09-28'],
    );
    const it = things.find((t) => t.kind === 'routine' && t.name === 'nightly-review');
    assert.deepEqual(
      [Math.round(it.now), Math.round(it.before), it.more.runs.now, it.more.runs.before],
      [1214, 402, 720, 240],
    );
    const said = db.all(
      'SELECT c.name, COUNT(DISTINCT a.task_id) AS n FROM answers a JOIN questions q ON q.id = a.question_id JOIN campaigns c ON c.id = q.campaign_id GROUP BY c.name',
    );
    assert.deepEqual(Object.fromEntries(said.filter((x) => x.name !== 'migrations').map((x) => [x.name, x.n])), { 'tests before done': 40, 'anything new to review?': 30 }); // prettier-ignore
    // Each answer has what it cost: 20 of them are the "about $1" that docs/campaigns.md says a page says before one turns a campaign on.
    const costs = db.all('SELECT ask_cost AS c FROM tasks WHERE task_id IN (SELECT task_id FROM asks) ORDER BY ask_cost').map((r) => r.c); // prettier-ignore
    assert.ok(costs[0] > 0, 'every task that was asked has its cost');
    assert.equal(untilWords({ goal: 20, cost: costs[Math.floor(costs.length / 2)] }), 'about $1');
    // The context of each project: its parts add up to the start, one file grew, one server came, one file was cut.
    const head = (project) => contextReport(db, id, 30, project ? { project } : {}, {}, Number(now), true, true).head;
    const total = (list) => list.reduce((a, p) => a + p.tokens, 0);
    for (const { name } of PROJECTS) {
      const [h, { start }] = [head(name), loadedIn(name, 0)];
      assert.deepEqual([h.start, total(h.parts), total(h.groups)], [start, start, start], name);
    }
    const sayOf = ({ start, before, since }) => [start, before, since && [since.name, since.day, since.tokens]];
    assert.deepEqual(sayOf(head('checkout')), [39900, 35900, ['CLAUDE.md', '2026-12-09', 4000]]);
    assert.deepEqual(sayOf(head('mobile-app')), [36440, 34640, ['slack', '2026-12-16', 1800]]);
    assert.deepEqual(sayOf(head('data-pipeline')), [31180, 35980, null]);
    const cuts = head().cuts.map((c) => [c.project, c.name, c.day, c.before, c.after]);
    assert.deepEqual(cuts, [['data-pipeline', 'CLAUDE.md', '2026-12-19', 35980, 31180]]);
    assert.deepEqual(head('checkout').parts.filter((p) => p.unused && p.kind === 'server').map((p) => p.name).sort(), ['figma', 'sentry']); // prettier-ignore
    // No request reads more than its model has room for, and none less than what the session began with.
    const odd = db.get(
      'SELECT COUNT(*) AS n FROM runs WHERE top_tokens > 200000 OR top_tokens < start_tokens OR tokens - sub_tokens > requests * 200000',
    );
    assert.equal(odd.n, 0, 'every request fits');
  } finally {
    db.close();
  }
});
