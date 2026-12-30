// Which queries one task gets. A query is asked when ALL its conditions match the work done, then its pacing
// decides: every Nth matching task per person, a chance, and a cooldown per person. At most `max` per task, and
// at most the daily cap per person, picked at random so every query gets its turn.
import { FIELDS } from '../web/ql.mjs';
import { plainModel } from './prices.mjs';

export const DEFAULT_MAX_PER_TASK = 3;
export const DEFAULT_DAILY_CAP = 20;

/** "deploy" matches "deploy" and "team:deploy", so a query works whether or not the skill comes from a plugin. */
export const sameSkill = (used, wanted) => {
  const a = used.toLowerCase();
  const b = wanted.toLowerCase();
  return a === b || a.endsWith(':' + b);
};

/**
 * "opus-5-5" matches "claude-opus-5-5" and "claude-opus-5-5-20261001": a model is named with or without its prefix and date.
 * It also matches "claude-opus-5-5-fast", which is the same model at another price; "opus-5-5-fast" matches only that.
 */
export const sameModel = (used, wanted) => {
  const bare = (s) => s.toLowerCase().replace(/^claude-/, '');
  const b = bare(String(wanted));
  return [String(used), plainModel(String(used))]
    .map(bare)
    .some((a) => a === b || a.replace(/-\d{8}(?=-\D|$)/, '') === b);
};

/** The id the hook sends back when a pattern condition matched on the machine. */
export const ruleId = (queryId, index) => `${queryId}.${index}`;

const TESTS = {
  edits: (w, v) => w.edits >= v,
  commands: (w, v) => w.commands >= v,
  // Every tool call, when the plugin sends the count. An older one: its edits and commands.
  tool_calls: (w, v) => (w.tool_calls ?? w.edits + w.commands) >= v,
  errors: (w, v) => w.errors >= v,
  retries: (w, v) => w.retries >= v,
  tokens: (w, v) => w.tokens >= v,
  minutes: (w, v) => w.minutes >= v,
  interrupted: (w) => w.interrupts > 0,
  skill: (w, v) => (v ? w.skills.some((s) => sameSkill(s, v)) : w.skills.length > 0),
  mcp: (w, v) => (v ? (w.mcps ?? []).some((s) => s.toLowerCase() === v.toLowerCase()) : (w.mcps ?? []).length > 0),
  routine: (w, v) => (v ? (w.routine ?? '').toLowerCase() === v.toLowerCase() : Boolean(w.routine)),
  project: (w, v) => (v ? (w.project ?? '').toLowerCase() === v.toLowerCase() : Boolean(w.project)),
  model: (w, v) => (v ? (w.models ?? []).some((m) => sameModel(m, v)) : (w.models ?? []).length > 0),
};

/** Does this work match every condition of the query? No conditions: any work, the plugin's rule: a change, a command, a skill, an MCP call or a stop. */
export function matches(q, work) {
  if (!q.conditions.length)
    return work.edits + work.commands + work.skills.length + (work.mcps ?? []).length + (work.interrupts ?? 0) > 0;
  return q.conditions.every((c, i) =>
    FIELDS[c.f]?.kind === 'pattern' ? work.matched.includes(ruleId(q.id, i)) : (TESTS[c.f]?.(work, c.v) ?? false),
  );
}

export const emptyWork = () => ({
  edits: 0,
  commands: 0,
  skills: [],
  mcps: [],
  errors: 0,
  retries: 0,
  interrupts: 0,
  tokens: 0,
  minutes: 0,
  matched: [],
  routine: null,
  project: null,
  models: [],
});

/**
 * queries: eligible for this person and project, in page order, each with { id, conditions, every, chance, cooldown, scope }.
 * work: this turn's counts. session: the counts of the whole session so far, for queries IN SESSION; asked: the ids
 * already asked in this session (a session query is asked once per session).
 * state(id): { hits, lastAt } for this person, before this task. now: ms.
 * Returns { picked: queries in page order, hit: ids whose conditions matched (their counters go up) }.
 */
export function pickQueries(
  queries,
  work,
  {
    session = null,
    asked = [],
    max = DEFAULT_MAX_PER_TASK,
    left = Infinity,
    random = Math.random,
    state = () => ({ hits: 0, lastAt: null }),
    now = Date.now(),
  } = {},
) {
  work = { ...emptyWork(), ...work };
  session = { ...emptyWork(), ...(session ?? work) };
  const done = new Set(asked);
  const hit = queries.filter((q) =>
    q.scope === 'session' ? !done.has(q.id) && matches(q, session) : matches(q, work),
  );
  const due = hit.filter((q) => {
    const s = state(q.id);
    if ((s.hits + 1) % (q.every || 1) !== 0) return false;
    if (q.cooldown && s.lastAt && now - Date.parse(s.lastAt) < q.cooldown * 3600000) return false;
    return random() * 100 < (q.chance ?? 100);
  });
  for (let i = due.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [due[i], due[j]] = [due[j], due[i]];
  }
  const ids = new Set(due.slice(0, Math.max(0, Math.min(Math.max(1, max), left))).map((q) => q.id));
  return { picked: queries.filter((q) => ids.has(q.id)), hit: hit.map((q) => q.id) };
}
