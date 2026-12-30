// A made-up company, to try ClaudeQL without connecting anything: four people, six projects, thirteen whole weeks of work and the running one.
//
//   npm run demo                 fills data/demo.db the first time, then starts the app on it
//   npm run demo -- --fresh      makes the data again, so that it ends today
//   node scripts/demo-data.mjs --db some/file.db      only fills a new file
//
// Nobody and nothing in it is real. The figures are the ones of the example on claudeql.com, on every day it is made: $4,600 in 30 days, $3,806 in
// the 30 before. For one date a week that is over costs the same at every start, at every hour and in every time zone: only today goes on. On a
// Monday that is so of last week, and the four before it move by a few dollars as the day goes on (giveTimes says why).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { openDb, newId } from '../server/db.mjs';
import { estimate } from '../server/prices.mjs';
import { DEFAULT_DAILY_CAP } from '../server/pick.mjs';
import { createApp } from '../server/app.mjs';
import {
  PROJECTS,
  PEOPLE,
  TEAMS,
  CLOUD,
  OWN,
  REST,
  SERVER_TOKENS,
  EVERYWHERE,
  SKILL_TOKENS,
  UNUSED_SKILLS,
  MEMORY,
  CLAUDE_MD,
  ADDED,
  ASKED,
  THEMES,
  VIEWS,
  ANALYSIS,
} from '../demo/company.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DAYS = 30; // the length of one period
/** The periods, the newest first: which amount of company.mjs each has. The last two hold the weeks before the 60 days: what is older is left out. */
const PERIODS = [1, 2, 3, 3];
const WEEKS = 13; // whole weeks that are known, on every day of the week, beside the running one
const MODELS = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-4-5' };

// ---------- numbers ----------

/**
 * Chance that is the same on every machine and at every start: a stream of numbers of its own for each name. So nothing that is drawn once
 * more or once less moves what anything else drew (mulberry32, from the hash of the name).
 */
const chance = (name) => {
  let state = 2166136261;
  for (let i = 0; i < name.length; i += 1) state = Math.imul(state ^ name.charCodeAt(i), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const between = (rnd, a, b) => a + rnd() * (b - a);
const whole = (rnd, a, b) => Math.floor(between(rnd, a, b + 1));
const hex = (rnd, n) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join('');
/** n uneven parts of a total: most near the middle, a few large. */
const split = (rnd, total, n, spread = 0.55) => {
  const w = Array.from({ length: n }, () => Math.exp(spread * (rnd() + rnd() + rnd() + rnd() - 2) * 1.7));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => (x / sum) * total);
};
/** The one whose budget has the most left. budgets: Map of name to dollars left. */
const mostLeft = (budgets) => [...budgets].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
const spend = (budgets, name, v) => {
  budgets.set(name, budgets.get(name) - v);
};
const add = (o, k, v) => {
  o[k] = (o[k] ?? 0) + v;
};

/** Tokens of a model that cost these dollars at list prices, in the mix a coding agent uses: most of it read from the cache. */
function tokensFor(model, usd) {
  const mix = { in: 0.4, out: 2.2, cw: 5, cr: 92.4 };
  const k = usd / estimate(model, { input: mix.in, output: mix.out, cacheWrite: mix.cw, cacheRead: mix.cr });
  return Object.fromEntries(Object.entries(mix).map(([n, v]) => [n, Math.round(v * k)]));
}

// ---------- the calendar ----------

const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/**
 * The days as they are at this moment, where this computer stands. `back` is how many days ago a day was, 0 is today.
 * { now, passed (hours since midnight), week (whole days of the running week, 0 on a Monday), first (the Monday of the oldest week), at, weekday, number }
 */
function calendar(moment) {
  const now = new Date(moment);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const at = (back, hour = 0, minute = 0, second = 0) => {
    const d = new Date(midnight);
    d.setDate(d.getDate() - back);
    d.setHours(hour, minute, second);
    return d;
  };
  const weekday = (back) => at(back, 12).getDay();
  const week = (weekday(0) + 6) % 7;
  return {
    now: Number(now),
    passed: now.getHours() + now.getMinutes() / 60,
    week,
    first: week + WEEKS * 7,
    at,
    weekday,
    /** A number of its own for each day there is, the same in every time zone. */
    number: (back) => {
      const d = at(back, 12);
      return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
    },
  };
}

// ---------- the work ----------

const worked = [];
/**
 * What agents did in one period, without a day yet: people's work, and the runs of the routines. Every run has its cost, its person, its model
 * and all it did, and a place in the period from 0 to 1 (`place`), so that each thing is spread evenly over the days.
 */
function workOf(period) {
  worked[period] ??= workOut(period);
  return worked[period].map((r) => ({ ...r }));
}
function workOut(period) {
  const col = PERIODS[period];
  const all = [];
  const seen = new Map(); // how many projects so far have a skill
  for (const p of PROJECTS) {
    const rnd = chance(`${p.name} ${period}`);
    const total = [p.now, p.before, p.earlier][col - 1];
    const mine = [];
    /** Takes the runs of one thing, laid out evenly one after the other. at: where in its own dollars a run stands. */
    const take = (usd, n, spread, what, at = 0.5) => {
      let done = 0;
      for (const v of split(rnd, usd, n, spread)) {
        mine.push({ ...what, usd: v, place: ((done + v * between(rnd, at - 0.2, at + 0.2)) / usd) % 1 });
        done += v;
      }
    };
    for (const row of p.skills) {
      const [skill, now, , , uses] = row;
      // Two projects do not run the same dear skill on the same days: that would make a week that looks like a cause.
      const nth = seen.get(skill) ?? 0;
      seen.set(skill, nth + 1);
      take(row[col], Math.max(1, Math.round((uses * row[col]) / now)), 0.3, { skill }, nth % 2 ? 1 : 0.5);
    }
    const named = [...p.skills, ...p.routines].reduce((a, row) => a + row[col], 0);
    take(total - named, Math.max(3, Math.round((total - named) / 4.5)), 0.8);
    // All of the project in one line: each run stands where the dollars before it end.
    mine.sort((a, b) => a.place - b.place);
    const people = mine.reduce((a, r) => a + r.usd, 0);
    let done = 0;
    for (const r of mine) {
      r.place = (done + r.usd / 2) / people;
      done += r.usd;
    }
    for (const row of p.routines) {
      const [usd, n] = [row[col], row[col + 3]];
      // What runs many times a day does the same every day: its days cost the same, but for a cent here and there.
      const parts =
        n > DAYS
          ? split(rnd, usd, DAYS, 0.02).flatMap((day) => split(rnd, day, n / DAYS, 0.35))
          : split(rnd, usd, n, 0.35);
      parts.forEach((v, i) => mine.push({ routine: row[0], person: p.owner, usd: v, nth: i, of: n }));
    }

    // Who did it and with which model: the largest first, each to the one with the most left to spend.
    const budget = (rows) => new Map(rows.map((row) => [row[0], row[col]]));
    const [who, models] = [budget(p.by), budget(p.models)];
    for (const r of [...mine].sort((a, b) => b.usd - a.usd)) {
      if (!r.person) {
        r.person = mostLeft(who);
        spend(who, r.person, r.usd);
      }
      const m = mostLeft(models);
      spend(models, m, r.usd);
      r.model = MODELS[m];
    }
    // The calls to each MCP server go to about half of the runs.
    for (const r of mine) r.mcps = {};
    for (const [server, calls] of p.servers) {
      const on = mine.filter(() => rnd() < 0.55);
      let left = Math.round((calls * total) / p.now);
      const parts = split(rnd, left, on.length);
      on.forEach((r, i) => {
        const n = i === on.length - 1 ? left : Math.min(left, Math.round(parts[i]));
        left -= n;
        if (n > 0) r.mcps[server] = n;
      });
    }
    mine.forEach((r, i) => {
      r.project = p.name;
      r.period = period;
      count(r, chance(`${p.name} ${period} ${i}`));
    });
    all.push(...mine);
  }
  return all;
}

/** The counts of a run, from what it cost and what it is. */
function count(r, rnd) {
  r.session = hex(rnd, 16);
  r.joins = rnd() < 0.45; // it goes on in the session before it, when that was in the same project
  r.late = rnd(); // where it begins in the time it has
  r.second = whole(rnd, 0, 59);
  r.tokens = tokensFor(r.model, r.usd);
  r.all = r.tokens.in + r.tokens.out + r.tokens.cw + r.tokens.cr;
  r.minutes = Math.max(1, Math.round(r.usd * between(rnd, 2.4, 4.2) + 1));
  r.lasts = between(rnd, 1, 1.25);
  r.turns = r.routine ? 1 : whole(rnd, 1, 5);
  r.commands = whole(rnd, 1, 4 + Math.round(r.usd * 1.6));
  r.edits = /review|triage|digest|report|explain|read|check/.test(r.skill ?? r.routine ?? '')
    ? 0
    : whole(rnd, 1, 3 + Math.round(r.usd));
  r.tool_calls =
    r.commands + r.edits + whole(rnd, 2, 8 + Math.round(r.usd * 2)) + Object.values(r.mcps).reduce((a, b) => a + b, 0);
  r.errors =
    rnd() < (r.skill === 'fix-flaky-tests' ? 0.7 : r.routine ? 0.06 : 0.3)
      ? whole(rnd, 1, r.skill === 'fix-flaky-tests' ? 6 : 3)
      : 0;
  r.interrupts = !r.routine && rnd() < 0.07 ? 1 : 0;
  r.subagents = r.usd > 6 && rnd() < 0.5 ? whole(rnd, 1, 3) : 0;
  r.compactions = r.usd > 12 ? 1 : 0;
  r.rewrites = r.turns > 1 && rnd() < 0.3 ? 1 : 0;
  r.machine = CLOUD.has(r.routine) ? `c-${r.person}-demo` : `${r.person}-laptop`;
}

/** How full a day is, Sunday first: people work on working days, and hardly at the weekend. */
const FULL = [0.08, 0.96, 1.05, 1.07, 1.02, 0.9, 0.1];
/** What people did today, as part of a full day. It is the same at every hour: the days before it can then stay as they are. */
const TODAY = 0.2;
/** How much of a project's work falls on a day. No two days and no two weeks are the same: the less work a project has, the more its weeks differ. */
function loadOf(p, back, cal) {
  const weekday = cal.weekday(back);
  const monday = cal.number(back + ((weekday + 6) % 7));
  const about = (name, by) => 1 - by + 2 * by * chance(name)();
  return (
    (back ? FULL[weekday] : Math.min(FULL[weekday], TODAY)) *
    about(`day ${cal.number(back)}`, 0.08) *
    about(`week ${monday} ${p.name}`, 1 / Math.sqrt(p.before))
  );
}

/**
 * Gives people's work of a period its days, from its newest day back. A run has its place in a circle of 30 days that stands still while the period
 * moves on, so from one date to the next a week keeps nearly all of its runs. The days take what their load says: the date decides, never the hour.
 * A full day costs the same in the weeks before the 60 days as in the 30 days after them, whether 30 days have 20 or 22 working days: no step is
 * there but the one of the routine.
 */
function giveDays(work, period, cal) {
  const newest = period * DAYS;
  const turn = (((cal.number(newest) + 1) % DAYS) + DAYS) % DAYS;
  const [first, last] = period < 2 ? [newest, newest + DAYS - 1] : [2 * DAYS, cal.first + 1];
  for (const p of PROJECTS) {
    const loads = Array.from({ length: cal.first + 2 }, (_, back) => loadOf(p, back, cal));
    const scale = Math.min(newest, DAYS);
    const sum = loads.slice(scale, scale + DAYS).reduce((a, b) => a + b, 0);
    for (const r of work) {
      if (r.project !== p.name) continue;
      let left = ((turn / DAYS - r.place + 1) % 1) * sum + (period > 2 ? sum : 0);
      r.back = first;
      while (r.back < last && left >= loads[r.back]) {
        left -= loads[r.back];
        r.back += 1;
      }
    }
  }
}

/** Puts people's work of each day into hours and sessions: one after the other, one to three runs in a session. */
function giveHours(work, cal) {
  const days = new Map();
  for (const r of work) {
    const key = `${r.person}|${r.back}`;
    days.set(key, [...(days.get(key) ?? []), r]);
  }
  for (const [key, list] of days) {
    const { back } = list[0];
    // From nine to half past six. Today as far as it has come: before ten in the morning it all lies in the hours since midnight.
    let [start, end] = [cal.at(back, 9, whole(chance(`${key} ${cal.number(back)}`), 0, 40)), cal.at(back, 18, 30)].map(
      Number,
    );
    if (!back) {
      end = Math.min(end, cal.now);
      if (end - start < 1200000) start = Number(cal.at(0));
    }
    const slot = (end - start) / list.length;
    list.sort((a, b) => a.project.localeCompare(b.project) || a.place - b.place);
    let n = 0;
    list.forEach((r, i) => {
      const last = list[i - 1];
      n = last && last.project === r.project && n < 3 && r.joins ? n + 1 : 1;
      if (n > 1) r.session = last.session;
      r.part = n - 1;
      r.start = new Date(start + slot * (i + 0.2 * r.late));
      r.minutes = Math.min(r.minutes, Math.max(1, Math.floor((slot * 0.75) / 60000)));
    });
  }
}

/** The one day of the week that every 30 days have four of, counted from today: 30 days have five of two others. */
const WEEKLY = 6;
/** The schedule a routine follows, by its runs in 30 days: every hour, at midnight, or once a week. */
const cronOf = (n, cal) => (n < DAYS ? `0 0 * * ${cal.weekday(WEEKLY)}` : n < 24 * DAYS ? '0 0 * * *' : '0 * * * *');

/**
 * When the runs of a routine started. The one that runs every hour has one for each hour of today that has passed. What is still to come today
 * cannot be left out, as 30 days have 720 runs and $1,214. It lies in the days of this week that are over, before the last 24 hours, so that no
 * whole week ever changes: half of it on yesterday's first hours, the rest on the days before. On a Monday no day of this week is over: then it
 * lies in the 22 days before last week, one run a day more than 24, and last week stays as it is.
 */
function giveTimes(runs, period, cal) {
  const newest = period * DAYS;
  const passed = Math.max(1, Math.ceil(cal.passed - 1 / 6)); // a run is there ten minutes after its hour, the first one at once
  for (const r of runs) {
    const minute = 1 + (r.second % 4);
    // The same day keeps its part of the costs for as long as it is in the period: the nth of 30 days, whatever the date.
    if (r.of < DAYS) {
      const last = newest + ((((WEEKLY - newest) % 7) + 7) % 7);
      const week = Math.floor((cal.number(last) + 3) / 7); // the days began on a Thursday
      r.back = last + 7 * ((((week - r.nth) % r.of) + r.of) % r.of);
      r.start = cal.at(r.back, 0, minute, r.second);
      continue;
    }
    const perDay = r.of / DAYS;
    const hour = r.nth % perDay;
    r.back = newest + ((((cal.number(newest) - Math.floor(r.nth / perDay)) % DAYS) + DAYS) % DAYS);
    if (r.back || hour < passed) r.start = cal.at(r.back, hour, minute, r.second);
    else {
      const [from, hours] = !cal.week
        ? [DAYS - 1, (DAYS - 8) * 24]
        : cal.week === 1 || hour % 2
          ? [1, passed]
          : [cal.week, (cal.week - 1) * 24];
      const h = ((hour - passed + 0.5) / (24 - passed)) * hours;
      r.back = from - Math.floor(h / 24);
      r.start = cal.at(r.back, Math.floor(h % 24), Math.floor((h % 1) * 60), r.second);
    }
  }
}

/** Every run since the Monday 13 weeks before this one, oldest first: { project, person, skill, routine, back, start, usd, model, mcps ... }. */
export function makeRuns(now = new Date()) {
  const cal = calendar(now);
  const runs = [];
  for (const period of PERIODS.keys()) {
    const all = workOf(period);
    const work = all.filter((r) => !r.routine);
    giveDays(work, period, cal);
    giveTimes(
      all.filter((r) => r.routine),
      period,
      cal,
    );
    runs.push(...all.filter((r) => r.back <= cal.first));
  }
  giveHours(
    runs.filter((r) => !r.routine),
    cal,
  );
  for (const r of runs) {
    r.part ??= 0;
    r.id = `${r.session}:${r.part}`;
    if (r.start > cal.now) r.start = new Date(cal.at(0).getTime() + (cal.now - cal.at(0)) * r.late * 0.5);
    r.day = dayOf(r.start);
    r.end = new Date(Math.min(cal.now, r.start.getTime() + r.minutes * 60000 * r.lasts));
  }
  // What the website and the app say speaks against a skill (server/cuts.mjs) is the same on every day this data is made: how many of its runs had a
  // failed call. With 9 of its 30 write-migration is no skill that fails, it only costs a lot.
  for (const [skill, bad] of [
    ['fix-flaky-tests', 54],
    ['screenshot-tests', 16],
    ['write-migration', 9],
  ]) {
    const own = runs.filter((r) => r.skill === skill && r.period === 0);
    const failed = (i) => Math.floor((i * bad) / own.length);
    own.forEach((r, i) => {
      r.errors = failed(i + 1) > failed(i) ? r.errors || 1 + (i % 4) : 0;
    });
  }
  return runs.sort((a, b) => a.start - b.start);
}

// ---------- writing it ----------

/** Removes a database, with what SQLite keeps beside it while it is open. */
const removeDb = (file) => {
  for (const end of ['', '-wal', '-shm']) fs.rmSync(file + end, { force: true });
};
/** Makes sure that nothing has this name: neither a file, nor what SQLite left beside a deleted one, which it would read into the new one. */
const free = (file) => {
  if (fs.existsSync(file)) throw new Error(`${file} is there already. The demo only fills a new file.`);
  removeDb(file);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * Makes a new database with the demo in it. It gets its name last, when it is whole: a start that is cut off leaves nothing
 * that the next one takes for the demo. now: the moment its last day has come to, for a test. Answers { runs, cost }: what this period holds.
 */
export async function fillDemo(file, { now = new Date() } = {}) {
  free(file);
  const [dir, name] = [path.dirname(file), path.basename(file)];
  fs.mkdirSync(dir, { recursive: true });
  // What starts that were cut off left behind. A process that still runs is filling its own.
  for (const f of fs.readdirSync(dir)) {
    const pid = f.startsWith(name) ? Number(/^\.(\d+)\.part(-wal|-shm)?$/.exec(f.slice(name.length))?.[1]) : 0;
    if (pid && (pid === process.pid || !alive(pid))) fs.rmSync(path.join(dir, f), { force: true });
  }
  const part = `${file}.${process.pid}.part`;
  try {
    const held = await fill(part, now);
    free(file);
    fs.renameSync(part, file);
    return held;
  } finally {
    removeDb(part);
  }
}

async function fill(dbFile, now) {
  const db = openDb(dbFile);
  try {
    return await write(db, dbFile, now);
  } finally {
    db.close();
  }
}

async function write(db, dbFile, now) {
  /** Inserts one row by the names of its columns, so a new column in the schema does not break this file. */
  const put = (table, row) =>
    db.run(
      `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row)
        .map(() => '?')
        .join(', ')})`,
      ...Object.values(row),
    );
  const iso = (d) => new Date(d).toISOString();
  const cal = calendar(now);
  const born = iso(cal.at(cal.first, 9));
  const ws = newId('ws');
  const uid = Object.fromEntries(PEOPLE.map((p) => [p, newId('usr')]));
  const runs = makeRuns(now);

  db.tx(() => {
    put('workspaces', { id: ws, name: 'Demo company', created_at: born });
    PEOPLE.forEach((p, i) =>
      put('users', { id: uid[p], workspace_id: ws, name: p, role: i ? 'member' : 'owner', created_at: born }),
    );
    TEAMS.forEach(([name, emoji, people]) => {
      const id = newId('team');
      put('teams', { id, workspace_id: ws, name, emoji, created_at: born });
      for (const p of people) put('team_members', { team_id: id, user_id: uid[p] });
    });
    for (const [slug, label] of Object.entries(THEMES)) put('themes', { workspace_id: ws, slug, label });
    // One machine each. Nobody holds its token: it was never shown.
    for (const p of PEOPLE)
      put('connections', {
        id: newId('con'),
        workspace_id: ws,
        user_id: uid[p],
        token_hash: crypto.randomBytes(32).toString('base64url'),
        label: 'Laptop',
        created_by: uid[p],
        created_at: born,
        last_used_at: iso(cal.now),
        plugin_at: iso(cal.now),
        agent: 1,
      });
    for (const p of PROJECTS) {
      for (const [name, , , , n] of p.routines) {
        put('routines_known', {
          workspace_id: ws,
          user_id: uid[p.owner],
          kind: CLOUD.has(name) ? 'cloud' : 'scheduled',
          name,
          schedule: cronOf(n, cal),
          enabled: 1,
          seen_at: iso(cal.now),
        });
      }
    }
    writeRuns(put, ws, uid, runs, iso, cal.now);
  });

  await throughTheApp(dbFile, async (post) => {
    const times = {};
    for (const a of ASKED) {
      // Each question and measure is for the tasks of its campaign only, as Turn on in the app has it: so the graph joins the two.
      const items = a.body.items.map((it) => ({ ...it, conditions: [{ f: a.body.base, v: a.body.baseValue }] }));
      const { id } = await post('/api/app/campaigns', { ...a.body, items, active: true });
      const since = iso(cal.at(a.days));
      db.run(
        'UPDATE campaigns SET created_at = ?, state_at = ?, deployed_at = ?, started_at = ? WHERE id = ?',
        since,
        since,
        since,
        since,
        id,
      );
      const asked = askedOf(a, runs, cal.at(a.days), times);
      db.tx(() => writeAnswers(db, put, ws, uid, id, a, asked, iso));
      if (a.key === 'tests') await post(`/api/app/campaigns/${id}`, { analysis: ANALYSIS });
    }
    for (const v of VIEWS) await post('/api/app/boards', v);
  });
  const held = runs.filter((r) => r.period === 0);
  return { runs: held.length, cost: Math.round(held.reduce((a, r) => a + r.usd, 0)) };
}

/** The runs, and the usage per day that the plugin would have counted from the same work. */
function writeRuns(put, ws, uid, runs, iso, now) {
  const who = (r) => ({ workspace_id: ws, user_id: uid[r.person], machine: r.machine, day: r.day, project: r.project });
  const tables = new Map();
  /** Adds up rows with the same key in one table. */
  const sum = (table, key, values) => {
    const rows = tables.get(table) ?? tables.set(table, new Map()).get(table);
    const k = JSON.stringify(key);
    const row = rows.get(k) ?? rows.set(k, { ...key }).get(k);
    for (const [c, v] of Object.entries(values)) add(row, c, v);
  };
  const tok = (r) => ({ input: r.tokens.in, output: r.tokens.out, cache_read: r.tokens.cr, cache_write: r.tokens.cw });
  const seen = { skills_seen: new Map(), mcps_seen: new Map() };
  const sessions = new Set();
  for (const r of runs) {
    const { workspace_id, user_id, machine, day, project } = who(r);
    const cost = estimate(r.model, {
      input: r.tokens.in,
      output: r.tokens.out,
      cacheRead: r.tokens.cr,
      cacheWrite: r.tokens.cw,
    });
    put('runs', {
      workspace_id,
      id: r.id,
      session: r.session,
      user_id,
      machine,
      project,
      skill: r.skill ?? null,
      routine: r.routine ?? null,
      start_at: iso(r.start),
      end_at: iso(r.end),
      day,
      minutes: r.minutes,
      turns: r.turns,
      tool_calls: r.tool_calls,
      edits: r.edits,
      commands: r.commands,
      errors: r.errors,
      interrupts: r.interrupts,
      subagents: r.subagents,
      compactions: r.compactions,
      ...contextOf(r),
      models: JSON.stringify({ [r.model]: r.tokens }),
      tokens: r.all,
      sub_tokens: subTokens(r),
      cost,
      steps: '{}',
      mcps: JSON.stringify(r.mcps),
      updated_at: iso(r.end),
    });
    put('tasks', {
      workspace_id,
      task_id: `${r.id}:t`,
      user_id,
      project,
      at: iso(r.end),
      minutes: r.minutes,
      tokens: r.all,
      cost,
      tool_calls: r.tool_calls,
      edits: r.edits,
      commands: r.commands,
      errors: r.errors,
      retries: Math.min(r.errors, 3),
      interrupts: r.interrupts,
      skills: r.skill ?? '',
      mcps: Object.keys(r.mcps).join(','),
      run: r.id,
      job: r.skill ?? null,
      prompts: r.turns,
      sub_tokens: 0,
    });

    const key = who(r),
      hour = r.start.getHours(),
      first = !sessions.has(r.session);
    sessions.add(r.session);
    sum('usage_days', key, {
      sessions: first ? 1 : 0,
      minutes: r.minutes,
      tool_calls: r.tool_calls,
      edits: r.edits,
      commands: r.commands,
      errors: r.errors,
    });
    sum('usage_models', { ...key, model: r.model }, tok(r));
    sum('usage_hours', { ...key, hour, model: r.model }, tok(r));
    sum('usage_hour_work', { ...key, hour }, { minutes: r.minutes, tool_calls: r.tool_calls, errors: r.errors });
    if (r.skill) {
      sum('usage_tools', { ...key, kind: 'skill', name: r.skill }, { uses: 1 });
      sum('usage_skills', { ...key, skill: r.skill, model: r.model }, tok(r));
      sum('usage_skill_time', { ...key, skill: r.skill }, { seconds: r.minutes * 60 });
      seen.skills_seen.set(r.skill, iso(r.end));
    }
    if (r.routine) {
      sum('usage_routines', { ...key, routine: r.routine, model: r.model }, tok(r));
      sum('usage_routine_runs', { ...key, routine: r.routine }, { runs: 1, minutes: r.minutes });
    }
    for (const [name, uses] of Object.entries(r.mcps)) {
      sum('usage_tools', { ...key, kind: 'mcp', name }, { uses });
      seen.mcps_seen.set(name, iso(r.end));
    }
    writeContext(sum, key, r, first);
  }
  for (const [table, rows] of tables) for (const row of rows.values()) put(table, row);
  for (const [table, names] of Object.entries(seen))
    for (const [name, last_at] of names) put(table, { workspace_id: ws, name, last_at });
  const tz = -new Date(now).getTimezoneOffset();
  for (const [machine, r] of new Map(runs.map((x) => [x.machine, x])))
    put('usage_sent', { workspace_id: ws, user_id: uid[r.person], machine, at: iso(now), tz });
}

const subTokens = (r) => (r.subagents ? Math.round(r.all * 0.3) : 0);
/** What one request reads at most, about: every model of the demo has room for it. */
const [ABOUT, TOP] = [140e3, 190e3];
/** How often a run asked the model: by its tool calls, and by what it read, as no request can read more than its model has room for. */
const requestsOf = (r) => {
  const own = (r.tokens.in + r.tokens.cr + r.tokens.cw) * (1 - subTokens(r) / r.all);
  const most = Math.floor(own / loadedIn(r.project, r.back).start); // each reads the start at least
  return Math.max(1, Math.min(most, Math.round(r.tool_calls / 1.6)), Math.ceil(own / ABOUT));
};

/** What the sessions of a project hold on this day, before any work: { kind: { name: tokens } }, and start, all of it together. */
export function loadedIn(project, back) {
  const p = PROJECTS.find((x) => x.name === project);
  const [added, since] = ADDED[project] ?? [];
  const names = new Set([...p.servers.map(([s]) => s), ...EVERYWHERE, ...(added && back <= since ? [added] : [])]);
  const server = Object.fromEntries([...names].map((s) => [s, SERVER_TOKENS[s]]));
  const skill = { ...Object.fromEntries(p.skills.map(([s]) => [s, SKILL_TOKENS])), ...UNUSED_SKILLS };
  const memory = { 'Project: CLAUDE.md': CLAUDE_MD[project].findLast(([from]) => back <= from)[1], ...MEMORY };
  const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  // Of a server's tokens most are its tools, then the names of those that wait, then what it says of itself.
  const [tools, waiting] = [Math.round(total(server) * 0.67), Math.round(total(server) * 0.18)];
  const part = {
    ...OWN,
    ...{ mcp_tools: tools, deferred: waiting, mcp_instructions: total(server) - tools - waiting },
    ...{ skills: total(skill), memory: total(memory) },
  };
  return { part, server, skill, memory, start: total(part) + REST };
}
/** How a run used its context, as the plugin says it. */
function contextOf(r) {
  const requests = requestsOf(r);
  const { start } = loadedIn(r.project, r.back);
  const each = ((r.tokens.in + r.tokens.cr + r.tokens.cw) * (1 - subTokens(r) / r.all)) / requests;
  // It grows from the start on, evenly: the last request is as far above the middle as the first is below it.
  return {
    start_tokens: start,
    requests,
    top_tokens: Math.round(Math.max(each, Math.min(TOP, r.compactions ? TOP : 2 * each - start))),
    rewrites: r.rewrites,
  };
}

/** What the context of a session held when it began (first: its first run), and what reading it again at every request came to. */
function writeContext(sum, key, r, first) {
  const requests = requestsOf(r);
  const { start, ...held } = loadedIn(r.project, r.back);
  const sessions = first ? 1 : 0;
  const put = (kind, name, tokens, uses, items, reads = tokens * requests) =>
    sum(
      'usage_context',
      { ...key, kind, name },
      { sessions, tokens: first ? tokens : 0, reads, uses, items, later_sessions: 0, later_tokens: 0 },
    );
  put('session', 'all', start, requests, 0, 0);
  for (const [kind, list] of Object.entries(held))
    for (const [name, tokens] of Object.entries(list))
      put(
        kind,
        name,
        tokens,
        kind === 'server' ? (r.mcps[name] ?? 0) : kind === 'skill' && r.skill === name ? 1 : 0,
        0,
      );
}

/**
 * The latest runs since a day that a campaign asked, as the app itself would have: no person gets more questions in 24 hours than it allows. So a
 * routine that runs every hour and is asked two questions answers ten times a day. times: person -> when they were asked, by every campaign so far.
 */
export function askedOf(a, runs, since, times) {
  const each = a.body.items.filter((it) => it.type === 'question').length;
  const day = 24 * 3600e3;
  const picked = [];
  for (const r of runs.filter((x) => a.on(x) && x.start >= since).reverse()) {
    if (picked.length === a.take) break;
    const mine = (times[r.person] ??= []);
    const t = Number(r.end);
    const from = [t, ...mine].filter((s) => s > t - day && s <= t);
    if (from.some((s) => mine.filter((x) => x >= s && x < s + day).length + each > DEFAULT_DAILY_CAP)) continue;
    mine.push(...Array(each).fill(t));
    picked.push(r);
  }
  return picked.reverse();
}

/** What the agents of these runs answered to one campaign, what it measured, and what answering cost: one more turn, which reads the session twice, to answer and to end. */
function writeAnswers(db, put, ws, uid, campaign, a, runs, iso) {
  const [closed, open] = ['yes_no', 'text'].map(
    (kind) => db.get('SELECT id FROM questions WHERE campaign_id = ? AND kind = ?', campaign, kind).id,
  );
  const measures = db.all('SELECT id, metric FROM measures WHERE campaign_id = ?', campaign);
  const said = a.answers.flatMap(([yes, theme, text, n]) => Array.from({ length: n }, () => ({ yes, theme, text })));
  const rnd = chance(`answers ${a.key}`);
  for (let i = said.length - 1; i > 0; i -= 1) {
    const j = whole(rnd, 0, i);
    [said[i], said[j]] = [said[j], said[i]];
  }
  runs.forEach((r, i) => {
    const { yes, theme, text } = said[i];
    const row = { workspace_id: ws, task_id: `${r.id}:t`, user_id: uid[r.person], project: r.project, at: iso(r.end) };
    const answer = (question_id, v) => {
      put('answers', { ...row, question_id, ...v });
      put('asks', { workspace_id: ws, user_id: row.user_id, question_id, at: row.at, run: r.id, task_id: row.task_id });
    };
    answer(closed, { yes, text: theme ? null : text });
    if (theme) answer(open, { text, theme });
    const session = Math.min(120e3, Math.round(r.tokens.cr / requestsOf(r)));
    const turn = { cacheRead: 2 * session, cacheWrite: 600, output: whole(rnd, 120, 260) };
    db.run(
      'UPDATE tasks SET ask_cost = ?, ask_tokens = ? WHERE workspace_id = ? AND task_id = ?',
      estimate(r.model, turn),
      turn.cacheRead + turn.cacheWrite + turn.output,
      ws,
      row.task_id,
    );
    for (const m of measures)
      put('samples', {
        workspace_id: ws,
        measure_id: m.id,
        user_id: row.user_id,
        project: r.project,
        value: m.metric === 'tokens' ? r.all : r[m.metric],
        at: row.at,
        run: r.id,
        task_id: row.task_id,
      });
  });
}

/** Runs fn with the app itself on this database, on a free port of this machine: campaigns and views are checked as the pages' own are. */
async function throughTheApp(dbFile, fn) {
  const server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://localhost:${server.address().port}`;
  const app = createApp({ dbFile, origin, devLogin: true, webDir: path.join(ROOT, 'web') });
  let cookie = '';
  const post = async (route, body = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-claudeql': '1', cookie },
      body: JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data = await res.json();
    if (!res.ok) throw new Error(`${route}: ${data.error}`);
    return data;
  };
  try {
    await post('/api/auth/dev-login');
    await fn(post);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    app.db.close();
  }
}

// ---------- the command ----------

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  let o;
  try {
    o = parseArgs({
      options: { db: { type: 'string' }, serve: { type: 'boolean' }, fresh: { type: 'boolean' } },
    }).values;
  } catch (e) {
    console.error(
      `${e.message.split('. ')[0]}. Use: npm run demo, or npm run demo -- --fresh for data that ends today.`,
    );
    process.exit(1);
  }
  // --fresh removes the demo's own file only: a database named with --db is never deleted.
  const own = path.join(ROOT, 'data', 'demo.db');
  const file = path.resolve(o.db ?? own);
  if (o.fresh) {
    if (o.db) {
      console.error("--fresh is for the demo's own database. Remove yours by hand, or name another file.");
      process.exit(1);
    }
    try {
      removeDb(own);
    } catch {
      console.error('The demo is still running. Stop it first, then run this again.');
      process.exit(1);
    }
  }
  if (o.serve && fs.existsSync(file))
    console.log('Using the demo data made before. For data that ends today: npm run demo -- --fresh');
  else {
    try {
      const { runs, cost } = await fillDemo(file);
      console.log(
        `Made-up data in ${path.relative(process.cwd(), file)}: ${runs} runs, $${cost.toLocaleString('en-US')} in 30 days.`,
      );
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
  }
  if (o.serve) {
    process.env.CLAUDEQL_DB = file;
    process.env.CLAUDEQL_DEV_LOGIN = '1';
    console.log('Open the address below and press "Dev sign in".');
    await import('../server/index.mjs');
  }
}
