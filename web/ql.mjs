// ClaudeQL: one line that says what to ask your agents, and when.
//   ASK yes/no "Did you test the migration on a copy?" WHEN files ~ "migrations/**" AND errors >= 1 EVERY 2 TASKS COOLDOWN 4h
// Shared by the web page (the composer) and the server (validation), so both read a query the same way.

/**
 * What a condition can look at. num: a threshold (at least). pattern: globs or command text, matched on the
 * developer's machine. skill: a skill name, or any skill. flag: true or not.
 */
export const FIELDS = {
  edits: { label: 'Files edited', kind: 'num', def: 1, unit: 'or more' },
  commands: { label: 'Commands run', kind: 'num', def: 1, unit: 'or more' },
  tool_calls: { label: 'Tool calls', kind: 'num', def: 10, unit: 'or more' },
  files: { label: 'An edited file matches', kind: 'pattern', hint: 'migrations/**, *.sql' },
  command: { label: 'A command run matches', kind: 'pattern', hint: 'npm test, /playwright|cypress/' },
  skill: { label: 'A skill was used', kind: 'skill', hint: 'any skill' },
  mcp: { label: 'An MCP server was called', kind: 'skill', hint: 'any server' },
  routine: { label: 'A routine ran it', kind: 'skill', hint: 'any routine' },
  project: { label: 'In the project', kind: 'skill', hint: 'any project' },
  model: { label: 'A model was used', kind: 'skill', hint: 'any model' },
  errors: { label: 'Failed calls', kind: 'num', def: 1, unit: 'or more' },
  retries: { label: 'Same command repeated', kind: 'num', def: 3, unit: 'times or more' },
  interrupted: { label: 'You stopped or refused it', kind: 'flag' },
  tokens: { label: 'Tokens used', kind: 'num', def: 2_000_000, unit: 'or more' },
  minutes: { label: 'Minutes it took', kind: 'num', def: 15, unit: 'or more' },
};
/** Conditions matched by the hook on the machine: their paths and commands never leave it. */
export const LOCAL_FIELDS = ['files', 'command'];
export const MAX_CONDITIONS = 6;
export const MAX_PATTERN = 200;

const SKILL = /^[\w.-]+(:[\w.-]+)?$/;

/** 2000000 as 2M, 15000 as 15k. */
export const short = (n) =>
  n >= 1e6 && n % 1e5 === 0 ? `${n / 1e6}M` : n >= 1e3 && n % 100 === 0 ? `${n / 1e3}k` : String(n);
const fromShort = (s) => {
  const m = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec(s);
  if (!m) return NaN;
  return Math.round(Number(m[1]) * (m[2] === '' ? 1 : /k/i.test(m[2]) ? 1e3 : 1e6));
};

/** The /patterns/ among the terms of a command rule: a comma inside one is part of it. */
function regexesIn(v) {
  const out = [];
  for (let rest = v.trim(); rest;) {
    const m = /^(\/.+?\/)\s*(?:,|$)/s.exec(rest) ?? /^([^,]*)(?:,|$)/.exec(rest);
    if (/^\/.+\/$/s.test(m[1].trim())) out.push(m[1].trim().slice(1, -1));
    rest = rest.slice(m[0].length).trim();
  }
  return out;
}
/** Whether a pattern repeats a group that repeats inside, such as (\w+\s?)+ : against a long command it may never end. */
function repeatsRepeat(source) {
  // One entry for each open group: whether something in it repeats without an end.
  const open = [false];
  let i = 0;
  /** The repeat at i, read: true when it has no end, or one far away. */
  const repeat = () => {
    const m = /^(?:([*+])|\{(\d+)(,?)(\d*)\}|\?)\??/.exec(source.slice(i));
    if (!m) return false;
    i += m[0].length;
    return Boolean(m[1]) || (m[2] !== undefined && (m[3] ? m[4] === '' || Number(m[4]) > 9 : Number(m[2]) > 9));
  };
  while (i < source.length) {
    const c = source[i];
    if (c === '(') {
      open.push(false);
      i += 1;
      const lead = /^\?(?:[:=!]|<[=!]|<\w+>)/.exec(source.slice(i));
      if (lead) i += lead[0].length;
      continue;
    }
    if (c === ')' && open.length > 1) {
      i += 1;
      const inside = open.pop();
      const over = repeat();
      if (inside && over) return true;
      open[open.length - 1] ||= inside || over;
      continue;
    }
    if (c === '\\') i += 2;
    else if (c === '[') {
      i += 1;
      if (source[i] === '^') i += 1;
      while (i < source.length && source[i] !== ']') i += source[i] === '\\' ? 2 : 1;
      i += 1;
    } else i += 1;
    if (repeat()) open[open.length - 1] = true;
  }
  return false;
}

/** Checks one condition and returns it clean: { f, v }. Throws a message a person can act on. */
export function cleanCondition(c) {
  const f = String(c?.f ?? '');
  const def = FIELDS[f];
  if (!def) throw new Error(`Unknown condition "${f}". Use one of: ${Object.keys(FIELDS).join(', ')}`);
  if (def.kind === 'flag') return { f, v: null };
  if (def.kind === 'num') {
    const n = c.v == null || c.v === '' ? def.def : typeof c.v === 'number' ? c.v : fromShort(String(c.v).trim());
    if (!Number.isInteger(n) || n < 1 || n > 1e9)
      throw new Error(`${def.label} needs a whole number, like ${short(def.def)}`);
    return { f, v: n };
  }
  const v = String(c.v ?? '').trim();
  if (f === 'routine' || f === 'project') {
    // A routine is named by a person, a project by its folder: spaces are fine, as in Code Review.
    if (v.length > 80 || /["<>\n]/.test(v))
      throw new Error(
        f === 'project'
          ? 'A project name looks like api-gateway'
          : 'A routine name looks like Code Review or nightly-check',
      );
    return { f, v: v || null };
  }
  if (def.kind === 'skill') {
    const s = v.replace(/^\//, '');
    if (s && (s.length > 80 || !SKILL.test(s)))
      throw new Error(
        f === 'mcp'
          ? 'An MCP server name looks like linear or github'
          : f === 'model'
            ? 'A model name looks like opus-5-5'
            : 'A skill name looks like deploy or plugin:deploy',
      );
    return { f, v: s || null };
  }
  if (!v) throw new Error(`${def.label} needs a pattern, like ${def.hint}`);
  if (v.length > MAX_PATTERN) throw new Error(`Patterns are ${MAX_PATTERN} characters at most`);
  if (v.includes('"')) throw new Error('Patterns cannot hold a double quote');
  if (f === 'command' && regexesIn(v).some(repeatsRepeat))
    throw new Error('A repeat inside a repeat, like (\\w+)+, can run for ever. Write it once, like \\w+');
  return { f, v };
}

export function cleanConditions(list) {
  if (!Array.isArray(list)) throw new Error('Conditions are a list');
  if (list.length > MAX_CONDITIONS) throw new Error(`${MAX_CONDITIONS} conditions at most`);
  return list.map(cleanCondition);
}

/** Pacing: every Nth matching task, a chance in percent, hours before the same person gets it again, and the scope. */
export function cleanPace(p = {}) {
  const int = (v, lo, hi, d, msg) => {
    if (v == null || v === '') return d;
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(msg);
    return n;
  };
  return {
    every: int(p.every, 1, 100, 1, 'Every is 1 to 100 tasks'),
    chance: int(p.chance, 1, 100, 100, 'Chance is 1 to 100%'),
    cooldown: int(p.cooldown, 0, 24 * 30, 0, 'Cooldown is 0 to 720 hours'),
    scope:
      p.scope == null || p.scope === '' || p.scope === 'turn'
        ? 'turn'
        : p.scope === 'session'
          ? 'session'
          : (() => {
              throw new Error('Scope is turn or session');
            })(),
  };
}

const conditionText = ({ f, v }) => {
  const def = FIELDS[f];
  if (def.kind === 'flag') return f;
  if (def.kind === 'skill') return v ? `${f} = "${v}"` : f;
  if (def.kind === 'pattern') return `${f} ~ "${v}"`;
  return `${f} >= ${f === 'tokens' ? short(v) : v}`;
};

/** The line for a query. With text, it starts with ASK. */
export function toQL({ kind, text, conditions = [], every = 1, chance = 100, cooldown = 0, scope = 'turn' }) {
  const parts = [];
  if (text != null) parts.push(`ASK ${kind === 'yes_no' ? 'yes/no' : 'text'} "${String(text).replace(/"/g, "'")}"`);
  parts.push(
    `WHEN ${conditions.length ? conditions.map(conditionText).join(' AND ') : 'any change'}${scope === 'session' ? ' IN SESSION' : ''}`,
  );
  if (every > 1) parts.push(`EVERY ${every} TASKS`);
  if (chance < 100) parts.push(`CHANCE ${chance}%`);
  if (cooldown > 0) parts.push(`COOLDOWN ${cooldown % 24 === 0 ? `${cooldown / 24}d` : `${cooldown}h`}`);
  return parts.join(' ');
}

/** Tokens for highlighting and parsing: keyword, field, op, string, number, word. */
export function tokenize(src) {
  const out = [];
  const re = /\s+|"([^"]*)"?|>=|<=|[>=~]|[A-Za-z_][\w/-]*|\d+(?:\.\d+)?[kKmMhHdD%]?|./g;
  let m;
  while ((m = re.exec(src))) {
    const t = m[0];
    if (/^\s+$/.test(t)) {
      out.push({ type: 'space', text: t });
      continue;
    }
    if (t.startsWith('"')) {
      out.push({ type: 'string', text: t, value: m[1] ?? '', closed: t.length > 1 && t.endsWith('"') });
      continue;
    }
    if (/^(>=|<=|[>=~])$/.test(t)) {
      out.push({ type: 'op', text: t });
      continue;
    }
    if (/^\d/.test(t)) {
      out.push({ type: 'number', text: t });
      continue;
    }
    const up = t.toUpperCase();
    if (['ASK', 'WHEN', 'AND', 'IN', 'SESSION', 'TURN', 'EVERY', 'TASKS', 'TASK', 'CHANCE', 'COOLDOWN'].includes(up)) {
      out.push({ type: 'keyword', text: t, value: up });
      continue;
    }
    if (FIELDS[t.toLowerCase()]) {
      out.push({ type: 'field', text: t, value: t.toLowerCase() });
      continue;
    }
    out.push({ type: 'word', text: t, value: t.toLowerCase() });
  }
  return out;
}

/**
 * Reads a line back into a query: { kind?, text?, conditions, every, chance, cooldown }.
 * ASK is optional, so the composer can take just WHEN … Throws a message that says what to fix.
 */
export function parseQL(src) {
  const toks = tokenize(String(src ?? '')).filter((t) => t.type !== 'space');
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const isKw = (k) => peek()?.type === 'keyword' && peek().value === k;
  const expect = (what, ok) => {
    const t = next();
    if (!t || !ok(t)) throw new Error(`Expected ${what}${t ? ` before "${t.text}"` : ' at the end'}`);
    return t;
  };
  const q = { conditions: [], every: 1, chance: 100, cooldown: 0, scope: 'turn' };
  if (isKw('ASK')) {
    next();
    if (peek()?.type === 'word' && ['yes/no', 'text'].includes(peek().value))
      q.kind = next().value === 'yes/no' ? 'yes_no' : 'text';
    const s = expect('the question in "double quotes"', (t) => t.type === 'string');
    if (!s.closed) throw new Error('Close the question with a "');
    q.text = s.value.trim();
    q.kind ??= /^(did|do|does|is|are|was|were|can|could|has|have|will|would|should)\b/i.test(q.text)
      ? 'yes_no'
      : 'text';
  }
  if (isKw('WHEN')) {
    next();
    if (peek()?.type === 'word' && peek().value === 'any') {
      next();
      if (peek()?.type === 'word' && peek().value === 'change') next();
    } else {
      do {
        const f = expect('a condition, like errors >= 1', (t) => t.type === 'field' || t.type === 'word');
        if (f.type === 'word')
          throw new Error(`Unknown condition "${f.text}". Use one of: ${Object.keys(FIELDS).join(', ')}`);
        const def = FIELDS[f.value];
        if (def.kind === 'flag') q.conditions.push({ f: f.value, v: null });
        else if (def.kind === 'skill') {
          if (peek()?.type === 'op' && peek().text === '=') {
            next();
            const s = expect('a skill name in quotes', (t) => t.type === 'string' || t.type === 'word');
            q.conditions.push(cleanCondition({ f: f.value, v: s.type === 'string' ? s.value : s.text }));
          } else q.conditions.push({ f: f.value, v: null });
        } else if (def.kind === 'pattern') {
          expect(`~ after ${f.text}`, (t) => t.type === 'op' && t.text === '~');
          const s = expect('a pattern in "double quotes"', (t) => t.type === 'string');
          if (!s.closed) throw new Error('Close the pattern with a "');
          q.conditions.push(cleanCondition({ f: f.value, v: s.value }));
        } else {
          const op = expect(`>= after ${f.text}`, (t) => t.type === 'op' && ['>=', '>', '='].includes(t.text));
          const n = expect(`a number after ${f.text} ${op.text}`, (t) => t.type === 'number');
          const c = cleanCondition({ f: f.value, v: n.text });
          if (op.text === '>') c.v += 1;
          q.conditions.push(c);
        }
        if (!isKw('AND')) break;
        next();
      } while (peek());
    }
    if (isKw('IN')) {
      next();
      q.scope =
        expect('SESSION or TURN after IN', (t) => t.type === 'keyword' && ['SESSION', 'TURN'].includes(t.value))
          .value === 'SESSION'
          ? 'session'
          : 'turn';
    }
  }
  while (peek()) {
    const k = expect(
      'EVERY, CHANCE or COOLDOWN',
      (t) => t.type === 'keyword' && ['EVERY', 'CHANCE', 'COOLDOWN'].includes(t.value),
    );
    const n = expect(`a number after ${k.text}`, (t) => t.type === 'number');
    if (k.value === 'EVERY') {
      q.every = Number(n.text);
      if (isKw('TASKS') || isKw('TASK')) next();
    } else if (k.value === 'CHANCE') q.chance = Number(n.text.replace('%', ''));
    else {
      const m = /^(\d+)([hHdD]?)$/.exec(n.text);
      if (!m) throw new Error('Cooldown is in hours or days, like 4h or 1d');
      q.cooldown = Number(m[1]) * (/d/i.test(m[2]) ? 24 : 1);
    }
  }
  if (q.conditions.length > MAX_CONDITIONS) throw new Error(`${MAX_CONDITIONS} conditions at most`);
  Object.assign(q, cleanPace(q));
  return q;
}

/** Ready-made queries for the composer: a good first question for each situation. */
export const TEMPLATES = [
  {
    emoji: '🧰',
    title: 'Missing context',
    ql: 'ASK yes/no "Did you have everything you needed to finish this task?" WHEN any change',
  },
  {
    emoji: '🧱',
    title: 'What blocked it',
    ql: 'ASK text "What slowed you down the most?" WHEN tool_calls >= 10',
    problems: true,
  },
  {
    emoji: '💥',
    title: 'After errors',
    ql: 'ASK text "What caused the errors, and what would have prevented them?" WHEN errors >= 3',
    problems: true,
  },
  {
    emoji: '✋',
    title: 'When you stopped it',
    ql: 'ASK text "What went wrong before the person stopped you?" WHEN interrupted',
    problems: true,
  },
  {
    emoji: '🗄️',
    title: 'Risky files',
    ql: 'ASK yes/no "Did you test the migration on a copy of the data?" WHEN files ~ "migrations/**, *.sql"',
  },
  {
    emoji: '🧪',
    title: 'Tests',
    ql: 'ASK yes/no "Did the tests pass on the first run?" WHEN command ~ "npm test, pytest"',
  },
  {
    emoji: '🧩',
    title: 'Skill feedback',
    ql: 'ASK text "What was missing from the skill you used?" WHEN skill EVERY 3 TASKS',
    problems: true,
  },
  {
    emoji: '🪙',
    title: 'Expensive tasks',
    ql: 'ASK text "What used the most tokens, and how could it use fewer?" WHEN tokens >= 2M',
  },
  {
    emoji: '🧭',
    title: 'Long sessions',
    ql: 'ASK text "What would have made this session shorter?" WHEN tokens >= 20M IN SESSION',
    problems: true,
  },
  {
    emoji: '🐢',
    title: 'Long tasks',
    ql: 'ASK text "What took the longest?" WHEN minutes >= 30 COOLDOWN 4h',
    problems: true,
  },
  {
    emoji: '🔁',
    title: 'Going in circles',
    ql: 'ASK text "Why did you run the same command again and again?" WHEN retries >= 3',
    problems: true,
  },
];
