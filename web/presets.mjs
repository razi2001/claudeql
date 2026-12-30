// What a campaign can collect, and the campaigns we recommend. Shared by the server and the web app.
// A campaign is a set of data to collect: measures (counted on every matching run) and questions (the agent answers).

/** What can be measured on a run. flag: yes or no per task, shown as a share. */
export const METRICS = {
  tokens: { label: 'Tokens per task', unit: 'tokens' },
  minutes: { label: 'Time per task', unit: 'min' },
  errors: { label: 'Errors per task', unit: 'errors' },
  retries: { label: 'Repeats of the same command', unit: 'repeats' },
  tool_calls: { label: 'Tool calls per task', unit: 'calls' },
  edits: { label: 'File edits per task', unit: 'edits' },
  commands: { label: 'Commands per task', unit: 'commands' },
  interrupts: { label: 'The person stopped the agent', unit: 'runs', flag: true },
};

/** The value of each metric for one run's counts. */
export const metricValue = (metric, w) =>
  metric === 'tool_calls'
    ? (w.tool_calls ?? w.edits + w.commands)
    : metric === 'interrupts'
      ? Number(w.interrupts > 0)
      : (w[metric] ?? 0);

/**
 * What removing an item of a saved campaign deletes, as the words of the confirm, or null when it holds nothing.
 * item.n: its answers (a question) or the tasks it measured (a measure), as GET /api/app/campaigns/:id gives it.
 */
export function dropWords(item) {
  const n = Number(item?.n) || 0;
  if (!item?.id || n <= 0) return null;
  const many = n.toLocaleString('en-US');
  return item.type === 'measure'
    ? `Remove this measure? This deletes what it measured on ${n === 1 ? '1 task' : `${many} tasks`}.`
    : `Remove this question? This deletes its ${n === 1 ? '1 answer' : `${many} answers`}.`;
}

/**
 * A row taken out of the edit form (F: { items, known }) is kept aside with its place: taking the same question or measure in again
 * brings that row back, with its id and its data. sure: the person agreed to lose what it holds. False when the row is not there.
 */
export function setAside(F, it, sure = false) {
  const at = F.items.indexOf(it);
  if (at < 0) return false;
  F.items.splice(at, 1);
  if (it.id) {
    (F.out ??= []).push({ at, it });
    if (sure) (F.sure ??= []).push(it.id);
  }
  return true;
}
/** Puts back the row that was set aside and is the same, where it was. False when there is none. */
export function putBack(F, same) {
  const k = (F.out ?? []).findIndex((x) => same(x.it));
  if (k < 0) return false;
  const [{ at, it }] = F.out.splice(k, 1);
  F.items.splice(Math.min(at, F.items.length), 0, it);
  F.sure = (F.sure ?? []).filter((x) => x !== it.id);
  return true;
}
/**
 * What the save says about the rows that are gone: { known: the ids the form was opened with, drop: true once the person agreed to
 * each one }. A question somebody else added since is not in known, so it stays. Empty for a form that does not know its ids.
 */
export function goneOf(F) {
  if (!F.id || !F.known) return {};
  const gone = F.known.filter((id) => !F.items.some((it) => it.id === id));
  return { known: F.known, ...(gone.length && gone.every((id) => F.sure?.includes(id)) ? { drop: true } : {}) };
}

const BAD_WORDS =
  /\b(block(s|ed|er|ers|ing)?|fail(s|ed|ing|ure|ures)?|slow(s|ed|er|ly)?|missing|wrong|stuck|broke|broken|errors?|problems?)\b/i;
const NOT_BAD = /\b(without|not|no|fix(ed)?|avoid(ed)?|prevent(ed)?|solved?|helped)\b/i;
/** A question that asks for something bad ("What blocked you?", "Did anything fail?"): its answers start as problems, its yes is not the good one. */
export const soundsBad = (text) => BAD_WORDS.test(String(text ?? '')) && !NOT_BAD.test(String(text ?? ''));
/** How a question is answered, by how it starts: "What blocked you?" in words, "Did it work?" with yes or no. null: it does not say. */
export const soundsKind = (text) => {
  const t = String(text ?? '').trimStart();
  return /^(what|why|which|how|where|who|when)['’\s]/i.test(t)
    ? 'text'
    : /^(is|are|was|were|do|does|did|has|have|had|can|could|would|should|will)\s/i.test(t)
      ? 'yes_no'
      : null;
};
/**
 * Sets how a question being written is answered, until the person picks it (it.picked), and which answer is the good one, until
 * the person chooses it (it.told). A saved question keeps what it says.
 */
export function guessTone(it) {
  if (it.type !== 'question' || it.id || it.told) return it;
  if (!it.picked) it.kind = soundsKind(it.text) ?? it.kind;
  const bad = soundsBad(it.text);
  it.problems = bad;
  it.good = bad && it.kind === 'yes_no' ? 'no' : 'yes';
  return it;
}

/** How many of a campaign's questions one task gets, said only when that is not all of them. */
export const paceWords = (n, { maxPerTask = 3, dailyCap = 20 } = {}) =>
  n > maxPerTask ? `Each task gets ${maxPerTask} of these at most, and a person ${dailyCap} a day.` : '';

/** Extra conditions a piece of data can add to its campaign's trigger. */
export const WHENS = [
  { id: 'always', label: 'every task', conditions: [] },
  { id: 'errors', label: 'runs with errors', conditions: [{ f: 'errors', v: 1 }] },
  { id: 'stopped', label: 'runs the person stopped', conditions: [{ f: 'interrupted', v: null }] },
  { id: 'long', label: 'runs of 15 min or more', conditions: [{ f: 'minutes', v: 15 }] },
  { id: 'big', label: 'runs of 2M tokens or more', conditions: [{ f: 'tokens', v: 2000000 }] },
  { id: 'loops', label: 'runs that repeat a command', conditions: [{ f: 'retries', v: 3 }] },
];

const m = (metric, when = 'always', rec = false) => ({ type: 'measure', metric, when, rec });
const q = (text, kind, when = 'always', more = {}) => ({ type: 'question', text, kind, when, ...more });

/**
 * base: what every question and measure of the campaign needs before its own "when": a skill, an MCP server, files, a command, or nothing.
 * rec: offered under "Recommended", not added at first. good: 'no' where no is the good answer of a yes/no question.
 */
export const PRESETS = [
  {
    id: 'skill',
    name: 'A skill',
    blurb: 'Tokens, time, stops and what blocked it',
    base: 'skill',
    items: [
      m('tokens'),
      m('minutes'),
      m('interrupts'),
      q('Did the skill have everything it needed?', 'yes_no'),
      q('What blocked you?', 'text', 'errors', { problems: true }),
      q('What was missing from the skill?', 'text', 'stopped', { problems: true }),
      m('errors', 'always', true),
      m('retries', 'always', true),
      m('tool_calls', 'always', true),
      q('Which step took the longest?', 'text', 'long', { rec: true }),
    ],
  },
  {
    id: 'mcp',
    name: 'A server',
    blurb: 'How often an MCP server is used, its errors and cost',
    base: 'mcp',
    items: [
      m('tool_calls'),
      m('errors'),
      m('tokens'),
      q('Did the server give you what you needed?', 'yes_no'),
      q('Which tool call failed, and why?', 'text', 'errors', { problems: true }),
      m('minutes', 'always', true),
      m('interrupts', 'always', true),
      q('What was missing from the server?', 'text', 'always', { problems: true, rec: true }),
    ],
  },
  {
    id: 'routine',
    name: 'A routine',
    blurb: 'What each run costs, its errors and what blocked it',
    base: 'routine',
    items: [
      m('tokens'),
      m('minutes'),
      m('errors'),
      q('Did the run finish what it was meant to do?', 'yes_no'),
      q('What blocked you?', 'text', 'errors', { problems: true }),
      m('tool_calls', 'always', true),
      q('What would make this run shorter?', 'text', 'always', { rec: true }),
    ],
  },
  {
    id: 'project',
    name: 'A project',
    blurb: 'Tokens, time and what slowed its tasks',
    base: 'project',
    items: [
      m('tokens'),
      m('minutes'),
      m('errors'),
      q('Did you have everything you needed for this task?', 'yes_no'),
      q('What slowed you down the most?', 'text', 'always', { problems: true }),
      q('What blocked you?', 'text', 'errors', { problems: true, rec: true }),
      m('interrupts', 'always', true),
      m('tool_calls', 'always', true),
    ],
  },
  {
    id: 'model',
    name: 'A model',
    blurb: 'What its tasks cost, take and get wrong',
    base: 'model',
    items: [
      m('tokens'),
      m('minutes'),
      m('errors'),
      q('Did the work come out right on the first try?', 'yes_no'),
      q('What did you get wrong or have to redo?', 'text', 'errors', { problems: true }),
      m('interrupts', 'always', true),
      m('retries', 'always', true),
      q('Would a smaller model have done this task as well?', 'yes_no', 'always', { good: 'no', rec: true }),
    ],
  },
  {
    id: 'every',
    name: 'Every task',
    blurb: 'Had what it needed, what slowed it down',
    base: null,
    items: [
      m('tokens'),
      m('minutes'),
      q('Did you have everything you needed to finish this task?', 'yes_no'),
      q('What slowed you down the most?', 'text', 'always', { problems: true }),
      q('Was the request clear on the first read?', 'yes_no', 'always', { rec: true }),
      q('Which skill, doc or file helped you the most?', 'text', 'always', { rec: true }),
      m('errors', 'always', true),
    ],
  },
  {
    id: 'cost',
    name: 'Cost',
    blurb: 'Tokens by person, project and run',
    base: null,
    items: [
      m('tokens'),
      m('tool_calls'),
      q('What used the most tokens, and how could it use fewer?', 'text', 'big'),
      m('minutes', 'always', true),
    ],
  },
  {
    id: 'tests',
    name: 'Tests and CI',
    blurb: 'First-run pass rate, repeats, flaky areas',
    base: 'command',
    pattern: 'npm test, pytest, go test, cargo test',
    items: [
      m('retries'),
      m('errors'),
      q('Did the tests pass on the first run?', 'yes_no'),
      q('Which test failed, and why?', 'text', 'errors', { problems: true }),
      q('Why did you run the same command again and again?', 'text', 'loops', { problems: true, rec: true }),
      m('minutes', 'always', true),
    ],
  },
  {
    id: 'risky',
    name: 'Risky changes',
    blurb: 'Migrations, deploys, config files',
    base: 'files',
    pattern: 'migrations/**, *.sql',
    items: [
      m('interrupts'),
      q('Did you test the change on a copy of the data?', 'yes_no'),
      q('What could this change break?', 'text'),
      m('errors', 'always', true),
      m('edits', 'always', true),
    ],
  },
  {
    id: 'docs',
    name: 'Docs and context',
    blurb: 'What was missing, what helped most',
    base: null,
    items: [
      q('Did you have everything you needed to finish this task?', 'yes_no'),
      q('What information or doc was missing, if any?', 'text', 'always', { problems: true }),
      q('Which skill, doc or file helped you the most?', 'text'),
      m('tool_calls', 'always', true),
    ],
  },
  {
    id: 'long',
    name: 'Long runs',
    blurb: 'Where long runs spend their time',
    base: null,
    items: [
      m('minutes', 'long'),
      m('tokens', 'long'),
      q('What took the longest?', 'text', 'long', { problems: true }),
      q('What would have made this shorter?', 'text', 'long', { rec: true }),
      m('interrupts', 'long', true),
    ],
  },
  {
    id: 'stuck',
    name: 'Stuck agents',
    blurb: 'Runs that loop on the same command',
    base: null,
    items: [
      m('retries', 'loops'),
      m('tokens', 'loops'),
      q('What were you stuck on?', 'text', 'loops', { problems: true }),
      q('What would have got you unstuck sooner?', 'text', 'loops'),
      m('minutes', 'loops', true),
    ],
  },
  {
    id: 'stops',
    name: 'Stops by the person',
    blurb: 'Why people stop or refuse the agent',
    base: null,
    items: [
      m('interrupts'),
      q('Why did the person stop you?', 'text', 'stopped', { problems: true }),
      q('Could you have asked before doing it?', 'yes_no', 'stopped', { good: 'no' }),
      m('tool_calls', 'stopped', true),
    ],
  },
  {
    id: 'clarity',
    name: 'Unclear requests',
    blurb: 'Requests the agent had to guess',
    base: null,
    items: [
      q('Was the request clear on the first read?', 'yes_no'),
      q('What did you have to guess?', 'text', 'always', { problems: true }),
      m('interrupts', 'always', true),
    ],
  },
  {
    id: 'checks',
    name: 'Checks before done',
    blurb: 'Tests and lint run before the agent stops',
    base: 'files',
    pattern: 'src/**, app/**, lib/**',
    items: [
      q('Did you run the tests before you stopped?', 'yes_no'),
      q('What stopped you from running them?', 'text', 'always', { problems: true }),
      m('edits'),
      m('errors', 'always', true),
    ],
  },
  { id: 'blank', name: 'Blank', blurb: 'Choose every piece yourself', base: null, items: [] },
];

/** The condition a campaign's base adds to each of its pieces. */
export function baseConditions(base, value) {
  if (base === 'skill' || base === 'mcp' || base === 'routine' || base === 'project' || base === 'model')
    return [{ f: base, v: value?.trim() || null }];
  if ((base === 'files' || base === 'command') && value?.trim()) return [{ f: base, v: value.trim() }];
  return [];
}

/** The fields a campaign can watch as a whole: every question and measure carries the same one. */
export const BASE_FIELDS = ['skill', 'mcp', 'routine', 'project', 'model', 'files', 'command'];

/** How a watched name is called in a campaign's name: "Linear server", "api-gateway project". */
export const BASE_NOUN = { skill: 'skill', mcp: 'server', routine: 'routine', project: 'project', model: 'model' };

/** The name a campaign gets from what it watches, or '' when it watches no name. */
export const autoName = (base, value) =>
  String(value ?? '').trim() && BASE_NOUN[base] ? `${String(value).trim()} ${BASE_NOUN[base]}`.slice(0, 40) : '';

/**
 * The watched conditions every item shares (same field, same value): what the whole campaign watches.
 * Each item then says only what it adds to them.
 */
export function sharedBase(items) {
  if (!items?.length) return [];
  const key = (c) => `${c.f}\u0000${String(c.v ?? '').toLowerCase()}`;
  const first = (items[0].conditions ?? []).filter((c) => BASE_FIELDS.includes(c.f));
  return first.filter((c) => items.every((it) => (it.conditions ?? []).some((x) => key(x) === key(c))));
}

/** The same question or measure, whatever the order of its conditions and leaving out the fields in skip. */
export function samePiece(a, b, skip = []) {
  if (
    a.type !== b.type ||
    (a.type === 'measure' ? a.metric !== b.metric : String(a.text ?? '').trim() !== String(b.text ?? '').trim())
  )
    return false;
  const norm = (it) =>
    (it.conditions ?? [])
      .filter((c) => !skip.includes(c.f))
      .map((c) => `${c.f}=${String(c.v ?? '').toLowerCase()}`)
      .sort()
      .join('&');
  return norm(a) === norm(b);
}

/**
 * The names the campaigns already watch, lower case, from each campaign's `covers` ({ skill: [...], mcp: [...], ... }).
 * '*' (a campaign that watches every one of a kind) is left out: it says nothing about one name.
 */
export function watchedNames(campaigns = []) {
  const out = new Set();
  for (const c of campaigns ?? [])
    for (const list of Object.values(c?.covers ?? {}))
      for (const n of list ?? []) if (n && n !== '*') out.add(String(n).toLowerCase());
  return [...out];
}

/**
 * The input of campaignSuggestions (web/claude.mjs) from the constellation's nodes (/api/app/orbit): skills, routines and
 * projects carry their cost, servers their calls, and a routine or server its failed calls (extra.errors.now, or errors).
 * Machine-made names (local_…, _probe) are left out.
 */
export function suggestionInput(nodes = []) {
  const out = { skills: [], servers: [], routines: [], projects: [] };
  const key = { skill: 'skills', server: 'servers', mcp: 'servers', routine: 'routines', project: 'projects' };
  for (const n of nodes ?? []) {
    const k = key[n?.kind];
    if (!k || !n.name || /^(local_|_)/.test(String(n.name))) continue;
    const errs = Number(n.errors?.now ?? n.errors ?? n.extra?.errors?.now) || 0;
    out[k].push({
      name: String(n.name),
      value: Number(n.value) || 0,
      before: Number(n.before) || 0,
      ...(errs ? { errors: errs } : {}),
    });
  }
  return out;
}
