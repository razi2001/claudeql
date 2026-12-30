// A team to fill by hand, for the tests of what it could cut first (cuts.test.mjs, what-if.test.mjs).
import { openDb } from '../server/db.mjs';
import { cutsData } from '../server/cuts.mjs';

export const TODAY = Date.parse('2026-12-17T12:00:00Z');
export const day = (n) => new Date(TODAY - n * 86400000).toISOString().slice(0, 10);
// Dollars for a million output tokens.
const RATE = {
  'claude-sonnet-4-5': 15,
  'claude-haiku-4-5': 5,
  'claude-opus-4-5': 25,
  'claude-opus-5-5': 20,
  'claude-opus-5-5-fast': 40,
};
const outOf = (model, usd) => Math.round((usd / RATE[model]) * 1e6);

/** A team to fill: its work, its routines and its skills in dollars at list prices. */
export function team() {
  const db = openDb(':memory:');
  for (const w of ['w1', 'w2'])
    db.run("INSERT INTO workspaces (id, name, created_at) VALUES (?, 'Acme', '2026-01-01')", w);
  for (const [u, w] of [
    ['u1', 'w1'],
    ['u2', 'w1'],
    ['x1', 'w2'],
  ])
    db.run(
      "INSERT INTO users (id, workspace_id, name, email, role, created_at) VALUES (?, ?, ?, ?, 'owner', '2026-01-01')",
      u,
      w,
      u,
      `${u}@x.io`,
    );
  const def = { ws: 'w1', uid: 'u1', project: 'api', model: 'claude-sonnet-4-5', ago: 1 };
  const tokens = (table, col, name, usd, o) => {
    const x = { ...def, ...o };
    db.run(
      `INSERT INTO ${table} (workspace_id, user_id, machine, day, project, ${col ? `${col}, ` : ''}model, input, output, cache_read, cache_write) VALUES (?, ?, 'm', ?, ?, ${col ? '?, ' : ''}?, 0, ?, 0, 0)`,
      ...[x.ws, x.uid, day(x.ago), x.project, ...(col ? [name] : []), x.model, outOf(x.model, usd)],
    );
  };
  let id = 0;
  const t = {
    db,
    work: (usd, o) => tokens('usage_models', null, null, usd, o),
    routine: (name, usd, o) => tokens('usage_routines', 'routine', name, usd, o),
    skill: (name, usd, o) => tokens('usage_skills', 'skill', name, usd, o),
    ran: (name, runs, o) => {
      const x = { ...def, ...o };
      db.run(
        "INSERT INTO usage_routine_runs (workspace_id, user_id, machine, day, project, routine, runs, minutes) VALUES (?, ?, 'm', ?, ?, ?, ?, 1)",
        x.ws,
        x.uid,
        day(x.ago),
        x.project,
        name,
        runs,
      );
    },
    /** So many recorded runs, each of this cost. failed: how many of them had a failed call. told: they name their model, as the plugin does. */
    runs: (n, { skill = null, routine = null, cost = 0, steps = {}, failed = 0, told = false, ...o } = {}) => {
      const x = { ...def, ...o };
      for (let i = 0; i < n; i += 1) {
        id += 1;
        db.run(
          `INSERT INTO runs (workspace_id, id, session, user_id, machine, project, skill, routine, start_at, end_at, day, minutes, turns, tool_calls, edits, commands, errors, interrupts, subagents, compactions, models, tokens, sub_tokens, cost, steps, mcps, updated_at)
          VALUES (?, ?, ?, ?, 'm', ?, ?, ?, ?, ?, ?, 4, 1, 1, 0, 0, ?, 0, 0, 0, ?, 0, 0, ?, ?, '[]', '')`,
          x.ws,
          `r${id}`,
          `s${id}`,
          x.uid,
          x.project,
          skill,
          routine,
          `${day(x.ago)}T10:00:00Z`,
          `${day(x.ago)}T10:04:00Z`,
          day(x.ago),
          i < failed ? 2 : 0,
          JSON.stringify(told ? { [x.model]: { in: 0, out: outOf(x.model, cost), cr: 0, cw: 0 } } : []),
          cost,
          JSON.stringify(steps),
        );
      }
    },
    /** A question about a routine or a skill, and what its runs answered. */
    asked: (
      name,
      { f = 'skill', text, kind = 'yes_no', good = 'yes', answers = [], problems = 0, ws = 'w1', ago = 1 },
    ) => {
      id += 1;
      const q = `q${id}`;
      db.run(
        'INSERT INTO questions (id, workspace_id, text, kind, good, problems, conditions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        q,
        ws,
        text,
        kind,
        good,
        problems,
        JSON.stringify([{ f, v: name }]),
        '2026-01-01',
      );
      answers.forEach((a, i) =>
        db.run(
          'INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, yes, theme, text, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          ws,
          `${q}t${i}`,
          q,
          'u1',
          'api',
          typeof a === 'boolean' ? Number(a) : null,
          typeof a === 'string' ? a : null,
          '',
          `${day(ago)}T11:00:00Z`,
        ),
      );
    },
    cuts: ({ days = 7, ...o } = {}) => cutsData(db, 'w1', days, { today: TODAY, ...o }),
  };
  return t;
}
