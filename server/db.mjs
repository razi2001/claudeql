// The database: SQLite in one file, through node:sqlite, which is a part of Node. openDb opens it and brings an older one up to date.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { estimate, PRICE_VERSION } from './prices.mjs';

// Node has SQLite from 22.13 on: an older one gets a sentence instead of a stack trace. Node's note at every start that SQLite is
// experimental helps nobody, so that one is left out.
const warn = process.emitWarning;
process.emitWarning = (w, ...rest) => {
  if (!/SQLite is an experimental/.test(String(w?.message ?? w))) warn.call(process, w, ...rest);
};
const { DatabaseSync } = await import('node:sqlite').catch(() => {
  console.error(
    `ClaudeQL needs Node 22.13 or later, and this is ${process.versions.node}. Get it from https://nodejs.org, then run this again.`,
  );
  process.exit(1);
});
process.emitWarning = warn;

/** The first tables. What came after them is in the steps of migrate(). */
const SCHEMA = `
-- intro: what the agent reads before the questions. Empty means DEFAULT_INTRO.
-- max_per_task: how many questions one task gets at most. Empty means the default.
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, intro TEXT, max_per_task INTEGER
);
-- People. Someone added by a teammate has no account until they sign in with their invite.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL, email TEXT,
  role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL
);
-- user_id set: the invite completes that person. Empty: it creates a new person.
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT, created_by TEXT NOT NULL, expires_at TEXT NOT NULL, used_by TEXT
);
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, emoji TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_members (team_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (team_id, user_id));
-- One per person and machine running the plugin.
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
);
-- What the agent answers after a task. kind: yes_no or text. A team or a project narrows who gets it.
-- good: the yes/no answer that means things went well. problems: text answers that count as blockers.
-- conditions: the ClaudeQL conditions, as JSON [{ f, v }], all of which must match. every_n, chance, cooldown_h: pacing.
-- trigger, param and skill: the single trigger a question had before it had conditions, turned into them on open.
CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, text TEXT NOT NULL, kind TEXT NOT NULL, team_id TEXT, project TEXT,
  good TEXT NOT NULL DEFAULT 'yes', problems INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  trigger TEXT NOT NULL DEFAULT 'any', chance INTEGER NOT NULL DEFAULT 100, skill TEXT, param TEXT,
  conditions TEXT, every_n INTEGER NOT NULL DEFAULT 1, cooldown_h INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
-- One row per question per task. A task is one stretch of agent work that ended in a Stop.
-- A yes/no answer keeps its reason in text and never has a theme; a text answer has no yes.
CREATE TABLE IF NOT EXISTS answers (
  workspace_id TEXT NOT NULL, task_id TEXT NOT NULL, question_id TEXT NOT NULL, user_id TEXT NOT NULL, project TEXT,
  agent TEXT NOT NULL DEFAULT 'claude-code', yes INTEGER, text TEXT, theme TEXT, at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, task_id, question_id)
);
CREATE INDEX IF NOT EXISTS answers_at ON answers(workspace_id, at);
CREATE INDEX IF NOT EXISTS answers_theme ON answers(workspace_id, theme);
-- The words a theme slug shows as. Themes come from the agent; a person can rename them.
CREATE TABLE IF NOT EXISTS themes (
  workspace_id TEXT NOT NULL, slug TEXT NOT NULL, label TEXT NOT NULL, PRIMARY KEY (workspace_id, slug)
);
-- Something the team changed, like "Added the database skill". Metrics are compared before and after its date.
CREATE TABLE IF NOT EXISTS changes (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, label TEXT NOT NULL, at TEXT NOT NULL, team_id TEXT, project TEXT,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL
);
`;

export const now = () => new Date().toISOString();
export const newId = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('base64url');

/** What the agent reads before the questions, until a workspace writes its own. */
export const DEFAULT_INTRO =
  'Your team asks these questions after some tasks. They use the answers to improve their skills, docs and tickets. ' +
  'Be honest and brief. With a yes or a no, say what happened in one short sentence. "none" is a fine answer.';
export const MAX_INTRO_LENGTH = 600;

/** The questions a new workspace starts with, in one campaign: one topic, one clear answer. Each can be edited, paused or deleted. */
export const DEFAULT_QUESTIONS = [
  { text: 'Did you have everything you needed to finish this task?', kind: 'yes_no', good: 'yes' },
  { text: 'What information or doc was missing, if any?', kind: 'text', problems: 1 },
];

/** Themes the agent sees from day one, so the first answers already group well. */
export const DEFAULT_THEMES = {
  'missing-docs': 'Missing docs',
  'unclear-request': 'Unclear request',
  'missing-skill': 'Missing skill',
  'hard-to-find-code': 'Hard to find in the code',
  'env-setup': 'Environment or setup',
  'slow-tests': 'Slow or flaky tests',
  access: 'Permissions or access',
  'tool-errors': 'Tool errors',
  'business-context': 'Missing business context',
  none: 'Nothing',
};

/** The single trigger a question had before it had conditions, as conditions. */
export function conditionsFromTrigger({ trigger, param, skill }) {
  const n = (d) => (Number(param) > 0 ? Number(param) : d);
  switch (trigger) {
    case 'edits':
      return [{ f: 'edits', v: 1 }];
    case 'commands':
      return [{ f: 'commands', v: 1 }];
    case 'big':
      return [{ f: 'tool_calls', v: n(10) }];
    case 'files':
    case 'command':
      return param ? [{ f: trigger, v: param }] : [];
    case 'skill':
      return [{ f: 'skill', v: skill ?? null }];
    case 'errors':
      return [{ f: 'errors', v: n(1) }];
    case 'retries':
      return [{ f: 'retries', v: n(3) }];
    case 'interrupted':
      return [{ f: 'interrupted', v: null }];
    case 'tokens':
      return [{ f: 'tokens', v: n(2000) * 1000 }];
    case 'minutes':
      return [{ f: 'minutes', v: n(15) }];
    default:
      return [];
  }
}

/** readOnly: a database that is there and up to date already. SQLite itself refuses every write to it. */
export function openDb(file, { readOnly = false } = {}) {
  if (readOnly) {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA cache_size = -16000;');
    return statements(db);
  }
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // 32 MB of pages in memory: with the default 2 MB a big workspace is read from the disk over and over. busy_timeout: a command beside
  // the server, such as owner-link, writes to the same file, and the one that comes second waits a moment.
  db.exec(
    'PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA cache_size = -32000;',
  );
  // All or nothing: a stop in the middle of an update leaves the database as it was, for the next start to update.
  db.exec('BEGIN IMMEDIATE');
  try {
    migrate(db);
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    db.close();
    throw e;
  }
  return statements(db);
}

/** Adds the columns a table does not have yet. cols: each as SQL writes it, "name TYPE ...". */
function addColumns(db, table, ...cols) {
  const there = new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((c) => c.name),
  );
  for (const c of cols) if (!there.has(c.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c}`);
}
const hasColumn = (db, table, name) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((c) => c.name === name);

/**
 * Brings a database of any age up to date. Each step does nothing where it was done before, and a new database runs them all:
 * so the order stays, and a new step goes to the end.
 */
function migrate(db) {
  db.exec(SCHEMA);
  peopleSteps(db);
  campaignSteps(db);
  usageSteps(db);
  telemetrySteps(db);
  dropOldTables(db);
  serverNameSteps(db);
  oldQuestionSteps(db);
  taskSteps(db);
  boardSteps(db);
  campaignStateSteps(db);
  followupSteps(db);
  connectionSteps(db);
  runOfTaskSteps(db);
  db.exec(INDEXES);
  signInSteps(db);
  // Small facts about this database.
  db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  // Workspaces that were deleted and sign-ins to delete, until the last row is gone (forget.mjs).
  db.exec('CREATE TABLE IF NOT EXISTS forgotten (k TEXT PRIMARY KEY, at TEXT NOT NULL)');
  if (db.prepare("SELECT v FROM meta WHERE k = 'prices'").get()?.v !== PRICE_VERSION) {
    reprice(db);
    db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('prices', ?)").run(PRICE_VERSION);
  }
  capCounts(db);
  privacySteps(db);
}

function peopleSteps(db) {
  // Clerk's id of a person.
  addColumns(db, 'users', 'clerk_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_clerk ON users(clerk_id) WHERE clerk_id IS NOT NULL');
  db.exec('DROP TABLE IF EXISTS passkeys');
  // An email Clerk vouched for, and the company domains whose people join a workspace on their own.
  addColumns(db, 'users', 'email_verified INTEGER NOT NULL DEFAULT 0', 'cloud_setup_at TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_domains (
    domain TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
  addColumns(
    db,
    'workspaces',
    // Set once the company domain was decided, by the first sign-in or by hand: it is never turned on behind someone's back.
    'domain_set INTEGER NOT NULL DEFAULT 0',
    // One link a whole team can join with, until it is reset.
    'join_code TEXT',
    'intro TEXT',
    'max_per_task INTEGER',
  );
}

function campaignSteps(db) {
  addColumns(
    db,
    'questions',
    "trigger TEXT NOT NULL DEFAULT 'any'",
    'chance INTEGER NOT NULL DEFAULT 100',
    'skill TEXT',
    // The trigger's setting: a threshold like 5, or patterns like "*.sql, migrations/**".
    'param TEXT',
    'conditions TEXT',
    'every_n INTEGER NOT NULL DEFAULT 1',
    'cooldown_h INTEGER NOT NULL DEFAULT 0',
    "scope TEXT NOT NULL DEFAULT 'turn'",
    // When the question was last started or paused.
    'state_at TEXT',
  );
  // Campaigns: sets of data to collect. base: what every piece needs first (a skill, files, a command), with its value.
  // targets: who it reaches, as JSON { everyone, teams: [ids], people: [ids] }.
  db.exec(`CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, state_at TEXT,
    base TEXT, base_value TEXT, targets TEXT NOT NULL DEFAULT '{"everyone":true,"teams":[],"people":[]}',
    position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`);
  // A measure is counted on every run that matches its conditions; samples hold the values.
  db.exec(`CREATE TABLE IF NOT EXISTS measures (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, campaign_id TEXT NOT NULL, metric TEXT NOT NULL,
    conditions TEXT NOT NULL DEFAULT '[]', view TEXT, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS samples (
    workspace_id TEXT NOT NULL, measure_id TEXT NOT NULL, user_id TEXT NOT NULL, project TEXT, value REAL NOT NULL, at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS samples_measure ON samples(measure_id, at)');
  db.exec(`CREATE TABLE IF NOT EXISTS mcps_seen (
    workspace_id TEXT NOT NULL, name TEXT NOT NULL, last_at TEXT NOT NULL, PRIMARY KEY (workspace_id, name)
  )`);
}

function usageSteps(db) {
  // Usage per day, as each machine sends it. A new send of a day replaces that machine's rows for it (routes/plugin-usage.mjs).
  db.exec(`CREATE TABLE IF NOT EXISTS usage_days (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    sessions INTEGER NOT NULL, minutes INTEGER NOT NULL, tool_calls INTEGER NOT NULL, edits INTEGER NOT NULL,
    commands INTEGER NOT NULL, errors INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS usage_models (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    model TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, model)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS usage_tools (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    kind TEXT NOT NULL, name TEXT NOT NULL, uses INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, kind, name)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS usage_sent (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine)
  )`);
  // What the model used while a skill was running, per day, project, skill and model.
  db.exec(`CREATE TABLE IF NOT EXISTS usage_skills (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    skill TEXT NOT NULL, model TEXT NOT NULL,
    input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, skill, model)
  )`);
  // What the sessions a routine started used, and how many runs: a routine is a scheduled task of the desktop app, or a cloud one that names itself.
  db.exec(`CREATE TABLE IF NOT EXISTS usage_routines (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    routine TEXT NOT NULL, model TEXT NOT NULL,
    input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, routine, model)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS usage_routine_runs (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    routine TEXT NOT NULL, runs INTEGER NOT NULL, minutes INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, routine)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS usage_skill_time (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    skill TEXT NOT NULL, seconds INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, skill)
  )`);
  // The same per hour of the day, from plugins that send it: tokens per model, and the work done. hour: 0 to 23, in the machine's local time.
  db.exec(`CREATE TABLE IF NOT EXISTS usage_hours (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL,
    project TEXT NOT NULL, model TEXT NOT NULL,
    input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, hour, project, model)
  )`);
  // What filled the context window of the sessions that started that day: per part, MCP server, listed skill and
  // instruction file (kind), the sessions it was in, its tokens added up over them (about), the tokens read again at
  // every request (reads), its uses (calls of a server's tools, runs of a skill), and a server's tool count (items).
  // Kind 'session', name 'all': sessions, tokens = what their first request read, uses = their requests.
  db.exec(`CREATE TABLE IF NOT EXISTS usage_context (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, project TEXT NOT NULL,
    kind TEXT NOT NULL, name TEXT NOT NULL, sessions INTEGER NOT NULL, tokens INTEGER NOT NULL, reads INTEGER NOT NULL,
    uses INTEGER NOT NULL, items INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, project, kind, name)
  )`);
  // What came into a session after its first request: sessions and tokens then count only what was there at the start. Empty in rows of a
  // older plugin, which counted both as one, and the first prompt into the start.
  addColumns(db, 'usage_context', 'later_sessions INTEGER', 'later_tokens INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS usage_hour_work (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL,
    project TEXT NOT NULL, minutes INTEGER NOT NULL, tool_calls INTEGER NOT NULL, errors INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, user_id, machine, day, hour, project)
  )`);
  // One row per run: a stretch of a session from the moment a skill took it over to the next such moment or the end. A session with
  // no skill is one run. id: "<session>:<n>". day: the local day it started. models, steps (skills used inside it) and mcps: JSON.
  // cost: estimated at list prices when it came in.
  db.exec(`CREATE TABLE IF NOT EXISTS runs (
    workspace_id TEXT NOT NULL, id TEXT NOT NULL, session TEXT NOT NULL, user_id TEXT NOT NULL, machine TEXT NOT NULL, project TEXT NOT NULL,
    skill TEXT, routine TEXT, start_at TEXT NOT NULL, end_at TEXT NOT NULL, day TEXT NOT NULL, minutes INTEGER NOT NULL,
    turns INTEGER NOT NULL, tool_calls INTEGER NOT NULL, edits INTEGER NOT NULL, commands INTEGER NOT NULL, errors INTEGER NOT NULL,
    interrupts INTEGER NOT NULL, subagents INTEGER NOT NULL, compactions INTEGER NOT NULL, models TEXT NOT NULL,
    tokens INTEGER NOT NULL, sub_tokens INTEGER NOT NULL, cost REAL NOT NULL, steps TEXT NOT NULL, mcps TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY (workspace_id, id)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS runs_start ON runs(workspace_id, start_at)');
  db.exec('CREATE INDEX IF NOT EXISTS runs_skill ON runs(workspace_id, skill, start_at)');
  // What counting each session once reads (sessionsOnce in runs.mjs): the runs of some days, and whether a machine ever sent one.
  db.exec('CREATE INDEX IF NOT EXISTS runs_day ON runs(workspace_id, day, user_id, machine, session, project, skill)');
  db.exec('CREATE INDEX IF NOT EXISTS runs_machine ON runs(workspace_id, user_id, machine, day)');
  // Every routine a person has, as their machine or their agent listed it: it shows before its first run, and when it sends nothing.
  // kind: cloud (a claude.ai routine) or scheduled (a scheduled task of the desktop app). last_run_at: when claude.ai last ran it, for a cloud routine.
  db.exec(`CREATE TABLE IF NOT EXISTS routines_known (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, schedule TEXT, enabled INTEGER,
    last_run_at TEXT, ref TEXT, seen_at TEXT NOT NULL, PRIMARY KEY (workspace_id, user_id, kind, name)
  )`);
  // A cloud routine's prompt fingerprint, which names the cloud runs of that routine. Never the prompt.
  addColumns(db, 'routines_known', 'fp TEXT');
  // The claude.ai session a cloud run ran in, so its owner can open it.
  addColumns(db, 'runs', 'remote TEXT');
  // How a run used its context, empty from an older plugin. start_tokens: what its session had read before the first prompt, the same for
  // every run of one session. requests: how often the agent itself asked the model. top_tokens: the largest of these requests. rewrites: how
  // often the start was written into the cache again.
  addColumns(db, 'runs', 'start_tokens INTEGER', 'requests INTEGER', 'top_tokens INTEGER', 'rewrites INTEGER');
}

/** The dollars Claude Code itself reports, through its own telemetry (routes/telemetry.mjs). */
function telemetrySteps(db) {
  // Per person, day and model.
  db.exec(`CREATE TABLE IF NOT EXISTS otel_cost (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL, cost REAL NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id, day, model)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS usage_models_day ON usage_models(workspace_id, user_id, day, model)');
  // Cache writes kept for an hour, which cost more: a part of cache_write, from plugins that tell the two apart.
  for (const t of ['usage_models', 'usage_hours', 'usage_skills', 'usage_routines'])
    addColumns(db, t, 'cache_write_1h INTEGER NOT NULL DEFAULT 0');
  addColumns(
    db,
    'usage_sent',
    // The token a machine last sent its usage with, and its minutes ahead of UTC: telemetry comes with the token alone,
    // and is put on that machine, and on its local day.
    'connection_id TEXT',
    'tz INTEGER',
    // The version of the plugin's reader the machine last sent with, and when it rose. A newer reader corrects past days.
    'shape INTEGER',
    'shape_at TEXT',
  );
  // The same dollars per token that reported them. otel_cost keeps the sum, and is all there is for days before this table.
  db.exec(`CREATE TABLE IF NOT EXISTS otel_cost_by (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, connection_id TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL,
    cost REAL NOT NULL, at TEXT NOT NULL, PRIMARY KEY (workspace_id, user_id, connection_id, day, model)
  )`);
  // Where each running total of a machine that reports totals stood, so that a restart does not count a total twice.
  db.exec('CREATE TABLE IF NOT EXISTS otel_running (k TEXT PRIMARY KEY, v REAL NOT NULL, at TEXT NOT NULL)');
  // The tokens telemetry reported with those dollars (claude_code.token.usage): the share of the day it covered.
  for (const t of ['otel_cost', 'otel_cost_by']) addColumns(db, t, 'tokens INTEGER NOT NULL DEFAULT 0');
}

/** What older databases hold and nothing reads. */
function dropOldTables(db) {
  for (const view of ['usage_cost', 'otel_scope', 'otel_machines']) db.exec(`DROP VIEW IF EXISTS ${view}`);
  for (const table of ['widgets', 'dashboards', 'folders']) db.exec(`DROP TABLE IF EXISTS ${table}`);
}

function serverNameSteps(db) {
  // A claude.ai connector reports an id, not a name. raw: what the plugin sends; name: what the team calls it; tools: a few of its
  // tools, to recognise it by.
  db.exec(`CREATE TABLE IF NOT EXISTS mcp_names (
    workspace_id TEXT NOT NULL, raw TEXT NOT NULL, name TEXT, tools TEXT, PRIMARY KEY (workspace_id, raw)
  )`);
  // Older plugins reported the Claude apps' own servers and connector ids as MCP servers.
  const hex = (n) => '[0-9a-f]'.repeat(n);
  db.exec(`DELETE FROM mcps_seen WHERE name GLOB 'ccd_*'
    OR name IN ('Claude_Browser', 'claude-in-chrome', 'visualize', 'terminal', 'mcp-registry', 'scheduled-tasks',
      'claude-artifacts', 'computer-use', 'ide', 'remote-devices')
    OR name GLOB '${hex(8)}-${hex(4)}-*'`);
}

/** Questions from before campaigns: those of a workspace go into one campaign, and their single trigger becomes conditions. */
function oldQuestionSteps(db) {
  // view: how its chart is drawn (line, bars, number...).
  addColumns(db, 'questions', 'campaign_id TEXT', 'view TEXT');
  for (const { workspace_id: ws } of db
    .prepare('SELECT DISTINCT workspace_id FROM questions WHERE campaign_id IS NULL')
    .all()) {
    const id =
      db.prepare('SELECT id FROM campaigns WHERE workspace_id = ? ORDER BY position, created_at LIMIT 1').get(ws)?.id ??
      newId('c');
    db.prepare(
      "INSERT OR IGNORE INTO campaigns (id, workspace_id, name, created_at) VALUES (?, ?, 'Every task', ?)",
    ).run(id, ws, now());
    db.prepare('UPDATE questions SET campaign_id = ? WHERE workspace_id = ? AND campaign_id IS NULL').run(id, ws);
  }
  addColumns(db, 'workspaces', 'daily_cap INTEGER');
  // Per person and query: how many tasks matched (for EVERY n TASKS) and when it was last asked (for COOLDOWN).
  db.exec(`CREATE TABLE IF NOT EXISTS query_state (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, question_id TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 0, last_at TEXT,
    PRIMARY KEY (user_id, question_id)
  )`);
  // Each time a query was asked, for the daily cap per person.
  db.exec(`CREATE TABLE IF NOT EXISTS asks (
    workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, question_id TEXT NOT NULL, at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS asks_user ON asks(user_id, at)');
  for (const q of db.prepare('SELECT id, trigger, param, skill FROM questions WHERE conditions IS NULL').all())
    db.prepare('UPDATE questions SET conditions = ? WHERE id = ?').run(JSON.stringify(conditionsFromTrigger(q)), q.id);
}

function taskSteps(db) {
  // One row per task: counts, names and an estimated cost. A task is one stretch of agent work that ended in a Stop.
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    workspace_id TEXT NOT NULL, task_id TEXT NOT NULL, user_id TEXT NOT NULL, project TEXT, at TEXT NOT NULL,
    minutes INTEGER NOT NULL, tokens INTEGER NOT NULL, cost REAL NOT NULL, tool_calls INTEGER NOT NULL, edits INTEGER NOT NULL,
    commands INTEGER NOT NULL, errors INTEGER NOT NULL, retries INTEGER NOT NULL, interrupts INTEGER NOT NULL,
    skills TEXT NOT NULL, mcps TEXT NOT NULL, PRIMARY KEY (workspace_id, task_id)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS tasks_at ON tasks(workspace_id, at)');
  // What answering its questions cost a task: null when it was not asked, or an older plugin did not say.
  addColumns(db, 'tasks', 'ask_cost REAL', 'ask_tokens INTEGER');
  // The skills agents used, so the composer can suggest them.
  db.exec(`CREATE TABLE IF NOT EXISTS skills_seen (
    workspace_id TEXT NOT NULL, name TEXT NOT NULL, last_at TEXT NOT NULL, PRIMARY KEY (workspace_id, name)
  )`);
}

function boardSteps(db) {
  // Boards: pages of blocks, each one a SHOW query drawn as a number, a line, bars or a table. blocks: JSON, as web/boards.mjs cleans it.
  db.exec(`CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, blocks TEXT NOT NULL, days INTEGER NOT NULL DEFAULT 30,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS boards_ws ON boards(workspace_id, created_at)');
}

/** Where a campaign stands: its goal, when it was deployed and first turned on, what was found in it, and who saw it. */
function campaignStateSteps(db) {
  // goal: how many runs a campaign wants before its data is worth reading. told_at: when its person's agent was told the goal was reached.
  addColumns(db, 'campaigns', 'goal INTEGER', 'told_at TEXT');
  // deployed_at: when a person last deployed it; empty for a campaign that never was. One that was running or had changed its state
  // before this column was there had been deployed.
  if (!hasColumn(db, 'campaigns', 'deployed_at')) {
    db.exec('ALTER TABLE campaigns ADD COLUMN deployed_at TEXT');
    db.exec(`UPDATE campaigns SET deployed_at =
      CASE WHEN active = 1 THEN COALESCE(state_at, created_at) WHEN state_at IS NOT NULL THEN created_at END`);
  }
  // started_at: the first time a campaign was turned on; null for a draft. One from before this column takes its first ask, answer or
  // sample, or when it was deployed.
  if (!hasColumn(db, 'campaigns', 'started_at')) {
    db.exec('ALTER TABLE campaigns ADD COLUMN started_at TEXT');
    const first = [
      'SELECT MIN(a.at) AS t FROM asks a JOIN questions q ON q.id = a.question_id WHERE q.campaign_id = ?',
      'SELECT MIN(a.at) AS t FROM answers a JOIN questions q ON q.id = a.question_id WHERE q.campaign_id = ?',
      'SELECT MIN(s.at) AS t FROM samples s JOIN measures m ON m.id = s.measure_id WHERE m.campaign_id = ?',
    ].map((sql) => db.prepare(sql));
    for (const c of db.prepare('SELECT id, active, state_at, deployed_at FROM campaigns').all()) {
      const [earliest] = [...first.map((sql) => sql.get(c.id)?.t), c.deployed_at, c.active ? c.state_at : null]
        .filter(Boolean)
        .sort();
      if (earliest) db.prepare('UPDATE campaigns SET started_at = ? WHERE id = ?').run(earliest, c.id);
    }
  }
  addColumns(
    db,
    'campaigns',
    // What an agent found in the campaign's data. JSON { written, runs, slides }: slides as a view's brief, runs as collected when it was written.
    'analysis TEXT',
    'created_by TEXT',
  );
  // Who opened a campaign, and who was told it reached its goal: each person is told once, on their own machine. A campaign from
  // before created_by keeps told_at: told once in the workspace.
  db.exec(`CREATE TABLE IF NOT EXISTS campaign_seen (
    campaign_id TEXT NOT NULL, user_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (campaign_id, user_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS campaign_told (
    campaign_id TEXT NOT NULL, user_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (campaign_id, user_id)
  )`);
}

function followupSteps(db) {
  // A follow-up is one change to make after a brief or an analysis. ql: a SHOW line with no split; baseline: its number over the
  // `days` before it was written.
  db.exec(`CREATE TABLE IF NOT EXISTS followups (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT NOT NULL, text TEXT,
    ql TEXT, days INTEGER NOT NULL DEFAULT 7, baseline REAL, unit TEXT, ask TEXT, state TEXT NOT NULL DEFAULT 'open',
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, state_at TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS followups_ws ON followups(workspace_id, source, source_id)');
}

function connectionSteps(db) {
  addColumns(
    db,
    'connections',
    // This machine's agent may read the workspace's numbers and write boards and campaigns. Off until a person turns it on.
    'agent INTEGER NOT NULL DEFAULT 0',
    // A connection made for one cloud routine carries its name: every run that uses the token is that routine.
    'routine TEXT',
    // One token for every cloud routine of a person. The plugin comes from the repository's settings; each run names itself.
    'cloud INTEGER NOT NULL DEFAULT 0',
    // The last call the ClaudeQL plugin made with this token (/api/v1/...), apart from Claude Code's own telemetry.
    'plugin_at TEXT',
    // When the command connected this computer. Null when it was connected another way.
    'connected_at TEXT',
    // When its last 30 days were in.
    'ready_at TEXT',
  );
}

/** The run a task, a sample or an ask is part of. Null from plugins that do not send it. */
function runOfTaskSteps(db) {
  // A view's brief: the slides that answer the question it was made for. JSON { written, slides }, as web/boards.mjs cleans it.
  addColumns(db, 'boards', 'brief TEXT');
  // run: "<session>:<n>", the id of its row in runs. job: the skill that holds that run. prompts: those the person wrote in the turn.
  // sub_tokens: the part of its tokens that sub-agents used.
  addColumns(db, 'tasks', 'run TEXT', 'job TEXT', 'prompts INTEGER', 'sub_tokens INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS tasks_run ON tasks(workspace_id, run)');
  // A measure's sample is one per run: every turn of the run adds to it. task_id: the last task that did. Without a run, the sample is one task's.
  addColumns(db, 'samples', 'run TEXT', 'task_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS samples_run ON samples(measure_id, user_id, run)');
  addColumns(db, 'asks', 'run TEXT', 'task_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS asks_run ON asks(user_id, run)');
  // The runs a question matched, asked or not: its "every Nth" count moves once per run, and it is asked at most once in a run.
  db.exec(`CREATE TABLE IF NOT EXISTS question_runs (
    user_id TEXT NOT NULL, question_id TEXT NOT NULL, run TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (user_id, question_id, run)
  )`);
  // Who added a person, so that person can see whose workspace asks them in.
  addColumns(db, 'users', 'added_by TEXT', 'cloud_setup_connection TEXT');
  // off: nobody joins by this domain, and it stays this workspace's own.
  addColumns(db, 'workspace_domains', 'off INTEGER NOT NULL DEFAULT 0');
}

/** What each page reads, so that it never walks a whole table. */
const INDEXES = `
CREATE INDEX IF NOT EXISTS answers_themes ON answers(workspace_id, at, theme);
CREATE INDEX IF NOT EXISTS answers_question ON answers(workspace_id, question_id, at);
CREATE INDEX IF NOT EXISTS answers_user ON answers(workspace_id, user_id, at);
CREATE INDEX IF NOT EXISTS asks_question ON asks(question_id, at);
-- What campaigns collected, read from these alone (tallies in followups.mjs).
CREATE INDEX IF NOT EXISTS asks_tally ON asks(question_id, user_id, run, at);
CREATE INDEX IF NOT EXISTS samples_tally ON samples(measure_id, user_id, run, at);
CREATE INDEX IF NOT EXISTS answers_tally ON answers(workspace_id, question_id, user_id, task_id, at);
-- The run of the task of each answer: tens of thousands of tasks of a large team, none of them read whole.
CREATE INDEX IF NOT EXISTS tasks_answered ON tasks(workspace_id, task_id, user_id, run);
-- The projects that have answers, which every page asks for (/api/app/me).
CREATE INDEX IF NOT EXISTS answers_projects ON answers(workspace_id, project, task_id);
DROP INDEX IF EXISTS context_sessions;
CREATE INDEX IF NOT EXISTS context_starts ON usage_context(workspace_id, day, project, user_id, machine, sessions, tokens, uses, later_sessions) WHERE kind = 'session';
-- What the context is made of. The skills are most of its rows, and only those of the period are read (loadedDays, loadedRows and changes in context-head.mjs).
CREATE INDEX IF NOT EXISTS context_days ON usage_context(workspace_id, kind, name, day, project, user_id, machine, sessions, tokens, reads, uses, items, later_sessions, later_tokens)
  WHERE kind <> 'skill' AND kind <> 'session';
CREATE INDEX IF NOT EXISTS context_loads ON usage_context(workspace_id, kind, name, project, user_id, machine, day, sessions, tokens, later_sessions)
  WHERE kind <> 'skill' AND kind <> 'session';
CREATE INDEX IF NOT EXISTS context_skills ON usage_context(workspace_id, day, name, project, user_id, sessions, tokens, reads, uses, items, later_sessions, later_tokens)
  WHERE kind = 'skill';
-- What was used in a year, in the order it is summed in: by name and project, nothing sorted first (worldData and monthsData).
CREATE INDEX IF NOT EXISTS usage_tools_sums ON usage_tools(workspace_id, kind, name, project, day, uses);
CREATE INDEX IF NOT EXISTS usage_skill_time_sums ON usage_skill_time(workspace_id, skill, project, day, seconds);
CREATE INDEX IF NOT EXISTS usage_skills_sums ON usage_skills(workspace_id, skill, project, day, model, input, output, cache_read, cache_write, cache_write_1h);
CREATE INDEX IF NOT EXISTS runs_session ON runs(workspace_id, user_id, session);
CREATE INDEX IF NOT EXISTS otel_running_at ON otel_running(at);
CREATE INDEX IF NOT EXISTS web_sessions_end ON web_sessions(expires_at);
CREATE INDEX IF NOT EXISTS campaigns_new ON campaigns(workspace_id, created_at);
-- An open page asks every ten seconds what came in (/api/app/pulse), so it is not looked for among everybody's rows.
CREATE INDEX IF NOT EXISTS users_ws ON users(workspace_id);
CREATE INDEX IF NOT EXISTS connections_ws ON connections(workspace_id);
`;

function signInSteps(db) {
  // Codes that work once (codes.mjs), as hashes. user_id empty: for whoever has it.
  db.exec(`CREATE TABLE IF NOT EXISTS one_time_codes (
    code_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT REFERENCES users(id), expires_at TEXT NOT NULL
  )`);
  // The first time a person signed in with a link.
  addColumns(db, 'users', 'signed_in_at TEXT');
}

/** What a workspace and each of its people decided about what others see, and about the questions they get (hidden.mjs). */
function privacySteps(db) {
  // names_hidden_at: since when nobody sees what one person did; empty while names are shown. names_shown_at: when they were last shown again.
  addColumns(db, 'workspaces', 'names_hidden_at TEXT', 'names_shown_at TEXT');
  // names_told_at: when this person read that names are shown again. no_questions_at: since when no campaign asks their agents.
  addColumns(db, 'users', 'names_told_at TEXT', 'no_questions_at TEXT');
}

/** Brings numbers no machine can reach down to the most one row may say, once: the server had no limit before, and their sum is too large to read. */
function capCounts(db) {
  if (db.prepare("SELECT 1 FROM meta WHERE k = 'limits'").get()) return;
  for (const [t, cols] of Object.entries(COUNTED))
    for (const [c, max] of Object.entries(cols)) db.exec(`UPDATE ${t} SET ${c} = ${max} WHERE ${c} > ${max}`);
  db.exec("INSERT INTO meta (k, v) VALUES ('limits', '1')");
}

/** The most one row may say: tokens, minutes of a day, anything else that is counted. */
export const MOST = { tokens: 1e11, minutes: 1440, seconds: 86400 * 50, count: 1e7 };
const all = (max, ...cols) => Object.fromEntries(cols.map((c) => [c, max]));
const TOKENS = all(MOST.tokens, 'input', 'output', 'cache_read', 'cache_write', 'cache_write_1h');
const COUNTED = {
  usage_days: {
    minutes: MOST.minutes * 50,
    ...all(MOST.count, 'sessions', 'tool_calls', 'edits', 'commands', 'errors'),
  },
  usage_models: TOKENS,
  usage_skills: TOKENS,
  usage_routines: TOKENS,
  usage_hours: TOKENS,
  usage_tools: { uses: MOST.count },
  usage_skill_time: { seconds: MOST.seconds },
  usage_routine_runs: { runs: MOST.count, minutes: MOST.minutes * 50 },
  usage_hour_work: { minutes: MOST.minutes, tool_calls: MOST.count, errors: MOST.count },
  usage_context: { ...all(MOST.tokens, 'tokens', 'reads'), ...all(MOST.count, 'sessions', 'uses', 'items') },
  runs: {
    ...all(
      MOST.count,
      'minutes',
      'turns',
      'tool_calls',
      'edits',
      'commands',
      'errors',
      'interrupts',
      'subagents',
      'compactions',
    ),
    ...all(MOST.tokens * 10, 'tokens', 'sub_tokens'),
  },
  tasks: {
    ...all(MOST.count, 'minutes', 'tool_calls', 'edits', 'commands', 'errors', 'retries', 'interrupts'),
    tokens: MOST.tokens,
  },
};

/**
 * The stored estimates at today's list prices: a run's from its tokens, and its tasks' by the same ratio, as they keep no tokens
 * per model. What Claude Code itself reported is never an estimate, and stays.
 */
function reprice(db) {
  const setRun = db.prepare('UPDATE runs SET cost = ? WHERE workspace_id = ? AND id = ?');
  const setTasks = db.prepare(
    'UPDATE tasks SET cost = cost * $by, ask_cost = ask_cost * $by WHERE workspace_id = $ws AND run = $run',
  );
  for (const r of db.prepare('SELECT workspace_id, id, cost, models FROM runs').all()) {
    let models;
    try {
      models = Object.entries(JSON.parse(r.models) ?? {});
    } catch {
      continue;
    }
    if (!models.length) continue;
    const cost = models.reduce(
      (a, [model, m]) =>
        a + estimate(model, { input: m.in, output: m.out, cacheRead: m.cr, cacheWrite: m.cw, cacheWrite1h: m.w1 }),
      0,
    );
    if (!Number.isFinite(cost) || Math.abs(cost - r.cost) < 1e-9) continue;
    setRun.run(cost, r.workspace_id, r.id);
    if (r.cost > 0) setTasks.run({ by: cost / r.cost, ws: r.workspace_id, run: r.id });
  }
}

/** The disk is full: said in clear words, as SQLite's own say little and the pages keep working. */
const clear = (e) => {
  if (e?.errcode === 13 || /disk is full/i.test(e?.message ?? ''))
    console.error('ClaudeQL: the disk of the database is full. Nothing new is saved until there is room.');
  return e;
};

/** How much SQL text is kept prepared. */
const MAX_HELD = 1e6;
/** What the rest of the server uses: all, get, run, each, tx and close; readThrough and define are hidden.mjs's. */
function statements(db) {
  let read = (sql) => sql;
  // Prepared statements, the last used ones. A prepared one takes about twelve times its text: the long ones that work out dollars
  // are a quarter of a megabyte each, so it is their text that is counted, not how many there are.
  const cache = new Map();
  let held = 0;
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (s) cache.delete(sql);
    else {
      s = db.prepare(sql);
      held += sql.length;
    }
    cache.set(sql, s);
    for (const old of cache.keys()) {
      if (held <= MAX_HELD || old === sql) break;
      cache.delete(old);
      held -= old.length;
    }
    return s;
  };
  let open = false;
  return {
    all: (sql, ...p) => stmt(read(sql)).all(...p),
    get: (sql, ...p) => stmt(read(sql)).get(...p),
    run: (sql, ...p) => {
      try {
        return stmt(sql).run(...p);
      } catch (e) {
        throw clear(e);
      }
    },
    /** The rows one by one, for a file too large to hold. A statement of its own: it stays open while others run. */
    each: (sql, ...p) => db.prepare(read(sql)).iterate(...p),
    /** From now on every read, but no write, is asked through this: (sql) → sql. */
    readThrough: (fn) => {
      read = fn;
    },
    /** A function for SQL that says the same all through one statement. */
    define: (name, fn) => db.function(name, { deterministic: true }, fn),
    /** All of fn or nothing. Inside another one it is part of that one. */
    tx(fn) {
      if (open) return fn();
      db.exec('BEGIN');
      open = true;
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        // SQLite may have rolled back by itself: the first error is the one that says why.
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw clear(e);
      } finally {
        open = false;
      }
    },
    close: () => db.close(),
  };
}
