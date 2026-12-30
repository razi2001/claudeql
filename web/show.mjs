// ClaudeQL, the reading side: one line that says what to show.
//   SHOW cost, uses BY skill WHERE project = "app" LAST 30d TOP 10
// Shared by the web page (boards) and the server (which turns it into SQL), so both read a line the same way.

/** What can be added up. unit: usd, tokens, count, minutes or seconds. */
export const MEASURES = {
  cost: { label: 'Cost', unit: 'usd' },
  tokens: { label: 'Tokens', unit: 'tokens' },
  input: { label: 'Input tokens', unit: 'tokens' },
  output: { label: 'Output tokens', unit: 'tokens' },
  cache_read: { label: 'Cache read tokens', unit: 'tokens' },
  cache_write: { label: 'Cache write tokens', unit: 'tokens' },
  sessions: { label: 'Sessions', unit: 'count' },
  minutes: { label: 'Active time', unit: 'minutes' },
  tool_calls: { label: 'Tool calls', unit: 'count' },
  edits: { label: 'Files edited', unit: 'count' },
  commands: { label: 'Commands run', unit: 'count' },
  errors: { label: 'Failed calls', unit: 'count' },
  uses: { label: 'Uses', unit: 'count' },
  runs: { label: 'Runs', unit: 'count' },
  seconds: { label: 'Time in the skill', unit: 'seconds' },
  turns: { label: 'Prompts from the person', unit: 'count' },
  subagents: { label: 'Sub-agents', unit: 'count' },
};
/** What a measure can be split by. */
export const DIMENSIONS = {
  // An hour reads YYYY-MM-DDTHH, in the local time of the machine that sent it.
  hour: { label: 'Hour', time: true },
  day: { label: 'Day', time: true },
  week: { label: 'Week', time: true },
  person: { label: 'Person' },
  project: { label: 'Project' },
  model: { label: 'Model' },
  skill: { label: 'Skill' },
  mcp: { label: 'MCP server' },
  routine: { label: 'Routine' },
};
/** What WHERE can narrow by. A value may hold * as a wildcard. */
export const FILTERS = ['project', 'person', 'team', 'model', 'skill', 'mcp', 'routine'];

export const MAX_MEASURES = 6;
export const MAX_BY = 2;
export const MAX_WHERE = 6;
export const MAX_DAYS = 365;
export const MAX_TOP = 100;
export const MAX_SHOW_LENGTH = 400;
/** Hours are kept for a short period: a query split by hour covers this many days at most. */
export const MAX_HOUR_DAYS = 14;

const COST = ['cost', 'tokens', 'input', 'output', 'cache_read', 'cache_write'];
const WORK = ['sessions', 'minutes', 'tool_calls', 'edits', 'commands', 'errors'];
/** What is known per hour, and what a run of a skill counts. */
const HOUR_WORK = ['minutes', 'tool_calls', 'errors'];
const RUN_WORK = ['minutes', 'tool_calls', 'edits', 'commands', 'errors', 'turns', 'subagents'];
const PER_SKILL = ['cost', 'tokens', 'uses', 'seconds', 'runs', ...RUN_WORK];
const KEYWORDS = ['SHOW', 'BY', 'WHERE', 'AND', 'LAST', 'TOP'];

const list = (o) => (Array.isArray(o) ? o : Object.keys(o)).join(', ');

/** A name as it stands between the quotes of a line: its own quotes and backslashes carry a backslash. */
export const showName = (name) => String(name).replace(/["\\]/g, '\\$&');

/** Tokens for highlighting and parsing: keyword, measure, dimension, op, comma, string, number, word. */
export function tokenizeShow(src) {
  const out = [];
  const re = /\s+|"((?:\\["\\]|[^"])*)"?|[=,]|[A-Za-z_][\w.:*-]*|\d+[dDwW]?|./g;
  let m;
  while ((m = re.exec(src))) {
    const t = m[0];
    if (/^\s+$/.test(t)) {
      out.push({ type: 'space', text: t });
      continue;
    }
    if (t.startsWith('"')) {
      out.push({
        type: 'string',
        text: t,
        value: m[1].replace(/\\(["\\])/g, '$1'),
        closed: t.length === m[1].length + 2,
      });
      continue;
    }
    if (t === '=') {
      out.push({ type: 'op', text: t });
      continue;
    }
    if (t === ',') {
      out.push({ type: 'comma', text: t });
      continue;
    }
    if (/^\d/.test(t)) {
      out.push({ type: 'number', text: t });
      continue;
    }
    const up = t.toUpperCase();
    if (KEYWORDS.includes(up)) {
      out.push({ type: 'keyword', text: t, value: up });
      continue;
    }
    const low = t.toLowerCase();
    if (MEASURES[low]) {
      out.push({ type: 'measure', text: t, value: low });
      continue;
    }
    if (DIMENSIONS[low] || FILTERS.includes(low)) {
      out.push({ type: 'dimension', text: t, value: low });
      continue;
    }
    out.push({ type: 'word', text: t, value: low });
  }
  return out;
}

/**
 * Reads a line into a query: { measures, by, where: [{ f, v }], days, top }.
 * days and top are null when the line does not say: the board's period applies, and every row comes back.
 * Throws a message that says what to fix.
 */
export function parseShow(src) {
  const text = String(src ?? '').trim();
  if (text.length > MAX_SHOW_LENGTH) throw new Error(`A query is ${MAX_SHOW_LENGTH} characters at most`);
  const toks = tokenizeShow(text).filter((t) => t.type !== 'space');
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const isKw = (k) => peek()?.type === 'keyword' && peek().value === k;
  const expect = (what, ok) => {
    const t = next();
    if (!t || !ok(t)) throw new Error(`Expected ${what}${t ? ` before "${t.text}"` : ' at the end'}`);
    return t;
  };
  const names = (what, ok, unknown) => {
    const out = [];
    do {
      const t = expect(what, (x) => ['measure', 'dimension', 'word'].includes(x.type));
      if (!ok(t)) throw new Error(unknown(t.text));
      if (!out.includes(t.value)) out.push(t.value);
      if (peek()?.type !== 'comma') break;
      next();
    } while (true);
    return out;
  };
  const q = { measures: [], by: [], where: [], days: null, top: null };
  expect('SHOW', (t) => t.type === 'keyword' && t.value === 'SHOW');
  q.measures = names(
    'what to show, like cost',
    (t) => t.type === 'measure',
    (w) => `Unknown measure "${w}". Use one of: ${list(MEASURES)}`,
  );
  const seen = new Set();
  while (peek()) {
    const k = expect(
      'BY, WHERE, LAST or TOP',
      (t) => t.type === 'keyword' && ['BY', 'WHERE', 'LAST', 'TOP'].includes(t.value),
    );
    if (seen.has(k.value)) throw new Error(`${k.value} is there twice`);
    seen.add(k.value);
    if (k.value === 'BY') {
      q.by = names(
        'what to split by, like skill',
        (t) => Boolean(DIMENSIONS[t.value]),
        (w) => `Unknown split "${w}". Use one of: ${list(DIMENSIONS)}`,
      );
    } else if (k.value === 'WHERE') {
      do {
        const f = expect('a filter, like project = "app"', (t) => ['dimension', 'measure', 'word'].includes(t.type));
        if (!FILTERS.includes(f.value)) throw new Error(`Unknown filter "${f.text}". Use one of: ${list(FILTERS)}`);
        expect(`= after ${f.text}`, (t) => t.type === 'op');
        const s = expect(
          `a value after ${f.text} =`,
          (t) => t.type === 'string' || t.type === 'word' || t.type === 'dimension' || t.type === 'measure',
        );
        if (s.type === 'string' && !s.closed) throw new Error('Close the value with a "');
        const v = (s.type === 'string' ? s.value : s.text).trim();
        if (!v) throw new Error(`${f.text} needs a value`);
        if (v.length > 80) throw new Error('A filter value is 80 characters at most');
        q.where.push({ f: f.value, v });
        if (!isKw('AND')) break;
        next();
      } while (true);
    } else if (k.value === 'LAST') {
      const n = expect('a period after LAST, like 30d or 4w', (t) => t.type === 'number');
      const m = /^(\d+)([dDwW]?)$/.exec(n.text);
      q.days = Number(m[1]) * (/w/i.test(m[2]) ? 7 : 1);
    } else {
      q.top = Number(expect('a number after TOP', (t) => t.type === 'number' && /^\d+$/.test(t.text)).text);
    }
  }
  return cleanShow(q);
}

/** Checks a query and returns it clean. Throws a message a person, or an agent, can act on. */
export function cleanShow(q) {
  const measures = [...new Set((q?.measures ?? []).map(String))];
  const by = [...new Set((q?.by ?? []).map(String))];
  const where = (q?.where ?? []).map((w) => ({ f: String(w?.f ?? ''), v: String(w?.v ?? '').trim() }));
  if (!measures.length) throw new Error('Say what to show, like SHOW cost');
  for (const m of measures) if (!MEASURES[m]) throw new Error(`Unknown measure "${m}". Use one of: ${list(MEASURES)}`);
  for (const d of by) if (!DIMENSIONS[d]) throw new Error(`Unknown split "${d}". Use one of: ${list(DIMENSIONS)}`);
  for (const w of where) {
    if (!FILTERS.includes(w.f)) throw new Error(`Unknown filter "${w.f}". Use one of: ${list(FILTERS)}`);
    if (!w.v || w.v.length > 80) throw new Error(`${w.f} needs a value of 80 characters at most`);
  }
  if (measures.length > MAX_MEASURES) throw new Error(`${MAX_MEASURES} measures at most`);
  if (by.length > MAX_BY) throw new Error(`Split by ${MAX_BY} things at most`);
  if (by.includes('day') && by.includes('week')) throw new Error('Split by day or by week, not both');
  if (by.includes('hour') && (by.includes('day') || by.includes('week')))
    throw new Error('Split by hour, by day or by week: one at a time');
  if (where.length > MAX_WHERE) throw new Error(`${MAX_WHERE} filters at most`);
  const whole = (v, lo, hi, msg) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(msg);
    return n;
  };
  const out = {
    measures,
    by,
    where,
    days: whole(q.days, 1, MAX_DAYS, `LAST is 1 to ${MAX_DAYS} days`),
    top: whole(q.top, 1, MAX_TOP, `TOP is 1 to ${MAX_TOP}`),
  };
  planShow(out);
  return out;
}

/**
 * Where each measure is read from, in the order of q.measures: usage, skill_cost, routine_cost, routine_runs, work, tools, skill_time, runs_log, hours or hour_work.
 * Not every measure is known for every split: an MCP server has no cost, an hour has no skill.
 */
export function planShow(q) {
  const has = (k) => q.by.includes(k) || q.where.some((w) => w.f === k);
  const [skill, mcp, model, routine] = [has('skill'), has('mcp'), has('model'), has('routine')];
  if (skill && mcp) throw new Error('A query looks at skills or at MCP servers, not both');
  if (routine && (skill || mcp))
    throw new Error('A query looks at routines, at skills or at MCP servers: one at a time');
  if (q.by.includes('hour')) {
    const no = skill ? 'A skill' : mcp ? 'An MCP server' : routine ? 'A routine' : null;
    if (no) throw new Error(`${no} is not known per hour. Split by day, or narrow by project, person, team or model`);
    return q.measures.map((m) => {
      if (COST.includes(m)) return 'hours';
      if (!HOUR_WORK.includes(m))
        throw new Error(`${m} is not known per hour. Use one of: ${list([...COST, ...HOUR_WORK])}`);
      if (model) throw new Error(`${m} is not known per model. Use one of: ${list(COST)}`);
      return 'hour_work';
    });
  }
  const per = skill ? 'skill' : mcp ? 'MCP server' : 'model';
  return q.measures.map((m) => {
    if (COST.includes(m)) {
      if (mcp) throw new Error(`${m} is not known per MCP server. Use uses`);
      return routine ? 'routine_cost' : skill ? 'skill_cost' : 'usage';
    }
    if (m === 'runs') {
      if (mcp) throw new Error('runs is not known per MCP server. Use uses');
      if (model) throw new Error(`runs is not known per model. Use one of: ${list(COST)}`);
      // A routine's runs are counted by the day; every other run has its own record.
      return routine ? 'routine_runs' : 'runs_log';
    }
    if (routine) {
      if (m === 'minutes' && !model) return 'routine_runs';
      throw new Error(`${m} is not known per routine. Use one of: cost, tokens, runs, minutes`);
    }
    if (m === 'turns' || m === 'subagents' || (skill && RUN_WORK.includes(m))) {
      if (mcp || model)
        throw new Error(`${m} is not known per ${mcp ? 'MCP server. Use uses' : `model. Use one of: ${list(COST)}`}`);
      return 'runs_log';
    }
    if (WORK.includes(m)) {
      if (skill || mcp || model)
        throw new Error(
          `${m} is not known per ${per}. Use one of: ${skill ? list(PER_SKILL) : mcp ? 'uses' : list(COST)}`,
        );
      return 'work';
    }
    if (model) throw new Error(`${m} is not known per model. Use one of: ${list(COST)}`);
    if (m === 'uses') {
      if (!skill && !mcp) throw new Error('uses needs a skill or an MCP server, as in SHOW uses BY skill');
      return 'tools';
    }
    if (!skill) throw new Error('seconds is the time in a skill: add BY skill');
    return 'skill_time';
  });
}

/** The line for a query, in one fixed order. */
export function toShow({ measures, by = [], where = [], days = null, top = null }) {
  const parts = [`SHOW ${measures.join(', ')}`];
  if (by.length) parts.push(`BY ${by.join(', ')}`);
  if (where.length) parts.push(`WHERE ${where.map((w) => `${w.f} = "${showName(w.v)}"`).join(' AND ')}`);
  if (days) parts.push(`LAST ${days}d`);
  if (top) parts.push(`TOP ${top}`);
  return parts.join(' ');
}
