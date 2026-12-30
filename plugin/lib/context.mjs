// What fills the context window before any work, read from the lines of one session.
// Claude Code writes into a session's transcript what it puts before the conversation: the system prompt and every tool
// it sends (api-request-shape), the skills it lists, each MCP server's instructions, the names of the tools it defers,
// the agents it lists, and the CLAUDE.md files it loads. Only sizes and names come out of here, never their text.
import path from 'node:path';
import { contextServer } from './core.mjs';

/** About how many tokens a text or a schema takes: a quarter of its characters. */
export const tokenGuess = (v) => Math.round((typeof v === 'string' ? v : JSON.stringify(v ?? '')).length / 4);
/** The parts of the context, in the order a page shows them. */
export const CONTEXT_PARTS = [
  'system',
  'tools',
  'mcp_tools',
  'deferred',
  'mcp_instructions',
  'skills',
  'agents',
  'memory',
];
/** The MCP server a tool named mcp__server__tool belongs to, or null for a tool of Claude Code's own. */
export const serverOfTool = (name) =>
  typeof name === 'string' && name.startsWith('mcp__') ? contextServer(name.split('__')[1]) : null;

/** What is known of one session's context, before its first line. Sizes are guessed tokens (tokenGuess). */
export function newContext() {
  return {
    parts: Object.fromEntries(CONTEXT_PARTS.map((k) => [k, 0])), // what was there at the first request
    items: [], // everything loaded: { kind: part | server | skill | memory, name, tokens, tools, from (the requests before it), day (the row it came late in) }
    skills: new Map(), // name -> true, every listed skill
    seen: new Set(), // what was counted already, see once
    shaped: false, // whether the system prompt and the tools were read
    begun: false, // whether the first request was read
    start: 0, // the tokens of the first request, as the model counted them
    prompt: 0, // about how many of them the person's first prompt was, with what came with it
    asked: [], // the row of each request, in their order; null for one before the days being counted
    row: null, // the row of the last line
    calls: new Map(), // server -> row -> tool calls
    uses: new Map(), // skill -> row -> uses
  };
}
/** Counts a thing once per session: a compaction or a resume lists it again. */
const once = (c, key) => (c.seen.has(key) ? false : (c.seen.add(key), true));
/** Something that was loaded. first: it is of the first request, whenever its line was written. */
function put(c, part, kind, name, tokens, { tools = 0, first = false } = {}) {
  const late = c.begun && !first;
  if (!late && part) c.parts[part] += tokens;
  const at = late ? { from: c.asked.length, day: c.row, late } : { from: 0, day: null, late };
  if (part) c.items.push({ kind: 'part', name: part, tokens, tools: 0, ...at });
  if (kind) c.items.push({ kind, name, tokens, tools, ...at });
}
const bump = (into, name, row) => {
  const by = into.get(name) ?? into.set(name, new Map()).get(name);
  by.set(row, (by.get(row) ?? 0) + 1);
};
/** A call of a server's tool, or a use of a skill, in this row. */
export const serverCalled = (c, server) => bump(c.calls, server, c.row);
export const skillUsed = (c, skill) => bump(c.uses, skill, c.row);

/** A picture or a file in a prompt, about: its data says nothing of its tokens. */
const BLOB = 1500;
const sizeOf = (content) =>
  Array.isArray(content)
    ? content.reduce(
        (n, b) =>
          n +
          (typeof b?.text === 'string' ? tokenGuess(b.text) : b?.type === 'tool_result' ? tokenGuess(b.content) : BLOB),
        0,
      )
    : tokenGuess(content ?? '');
/**
 * What a line of the session's own thread says of its first request: the prompt that went with it, and its tokens. Copied lines count too: a
 * forked session began where the one it came from did. usage: of an answer of a model.
 */
export function firstRequest(c, o, usage) {
  if (c.begun) return;
  if (o.type === 'user') c.prompt += sizeOf(o.message?.content);
  else if (usage) {
    c.start = readOf(usage);
    c.begun = true;
  }
}
/** What a request read. */
export const readOf = (usage) =>
  (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);

/** Reads one line that says what Claude Code put in the context. c: the session's newContext. */
export function contextLine(c, o) {
  if (o.type === 'api-request-shape') return requestShape(c, o.shape);
  const a = o.attachment;
  if (!a || typeof a !== 'object') return;
  if (a.type === 'deferred_tools_delta') deferredTools(c, a);
  else if (a.type === 'mcp_instructions_delta') serverInstructions(c, a);
  else if (a.type === 'skill_listing' && typeof a.content === 'string') skillListing(c, a);
  else if (a.type === 'agent_listing_delta') agentListing(c, a);
  else if (a.type === 'instructions') memoryFiles(c, a);
  // A file the person named, or what a hook added: it goes with the first prompt.
  else if (!c.begun && a.content) c.prompt += Math.min(tokenGuess(a.content), MOST_ATTACHED);
}
/** The most tokens one attachment is taken for: a picture's data can be megabytes. */
const MOST_ATTACHED = 25000;

/** The first request of the session: the system prompt and the tools sent whole. Deferred ones only have a name. */
function requestShape(c, shape) {
  if (c.shaped || !shape) return;
  c.shaped = true;
  const system = tokenGuess((shape.system ?? []).map((x) => x?.text ?? '').join(''));
  put(c, 'system', null, null, system, { first: true });
  for (const t of Array.isArray(shape.tools) ? shape.tools : []) {
    if (!t || t.defer_loading || !once(c, `t:${t.name}`)) continue;
    const n = tokenGuess(t);
    const server = serverOfTool(t.name);
    if (server) put(c, 'mcp_tools', 'server', server, n, { tools: 1, first: true });
    else put(c, 'tools', null, null, n, { first: true });
  }
}
function deferredTools(c, a) {
  const names = Array.isArray(a.addedNames) ? a.addedNames : [];
  names.forEach((name, i) => {
    if (typeof name !== 'string' || !once(c, `d:${name}`)) return;
    const n = tokenGuess(`${a.addedLines?.[i] ?? name}\n`);
    const server = serverOfTool(name);
    put(c, 'deferred', server && 'server', server, n, { tools: 1 });
  });
}
function serverInstructions(c, a) {
  const names = Array.isArray(a.addedNames) ? a.addedNames : [];
  names.forEach((name, i) => {
    const server = contextServer(String(name));
    if (!server || !once(c, `i:${server}`)) return;
    put(
      c,
      'mcp_instructions',
      'server',
      server,
      tokenGuess(a.addedBlocks?.[i] ?? a.addedServerInstructions?.[i] ?? ''),
    );
  });
}
/** One entry per skill, "- name: what it is for". A name can hold a colon ("ops:deploy"), so an entry is found by its name. */
function skillListing(c, a) {
  const lines = a.content.split(/\n(?=- )/);
  const entry = (name) => lines.find((l) => l.startsWith(`- ${name}:`)) ?? `- ${name}`;
  const names = Array.isArray(a.names) ? a.names : lines.map((l) => /^- (.+?):\s/.exec(l)?.[1]).filter(Boolean);
  for (const raw of names) {
    const name = String(raw).slice(0, 80);
    if (!name || !once(c, `s:${name}`)) continue;
    put(c, 'skills', 'skill', name, tokenGuess(`${entry(name)}\n`));
    c.skills.set(name, true);
  }
}
function agentListing(c, a) {
  const types = Array.isArray(a.addedTypes) ? a.addedTypes : [];
  types.forEach((type, i) => {
    if (once(c, `a:${type}`)) put(c, 'agents', null, null, tokenGuess(a.addedLines?.[i] ?? type));
  });
}
/** CLAUDE.md and memory files: the kind and the file name, never the folder, as in "Project: CLAUDE.md". */
function memoryFiles(c, a) {
  for (const f of Array.isArray(a.files) ? a.files : []) {
    if (!f || !once(c, `m:${f.path}`)) continue;
    // path.win32 knows both slashes: a Windows path can be in a history that is read on Linux, in WSL.
    const file = path.win32.basename(String(f.path ?? '')).slice(0, 60) || 'file';
    const label = `${String(f.type ?? 'File').slice(0, 20)}: ${file}`;
    put(c, 'memory', 'memory', label, tokenGuess(f.content ?? ''));
  }
}

/**
 * A skill's name as it was listed: a call may leave out the plugin's prefix ("deploy" for "ops:deploy").
 * Only when one listed skill has that name: with two, the bare name says nothing about which.
 */
export function listedName(listed, name) {
  if (listed.has(name) || name.includes(':')) return name;
  const hits = [...listed.keys()].filter((k) => k.endsWith(`:${name}`));
  return hits.length === 1 ? hits[0] : name;
}

/**
 * How many tokens one estimated token is: a quarter of the characters falls short of what the model counts. The measured first request of a
 * session that sent its whole shape holds every part and the first prompt, so measured over estimated sets the scale: the median of those
 * sessions. Between 1 and 2: with more, something stood in the request that no line says, such as a picture, and that session cannot
 * tell. 1 when none can.
 */
export function contextScale(contexts) {
  const ratios = contexts
    .filter((c) => c.shaped && c.start > 0)
    .map((c) => c.start / (Object.values(c.parts).reduce((a, n) => a + n, 0) + (c.prompt ?? 0)))
    .filter((r) => r <= 2)
    .sort((a, b) => a - b);
  return ratios.length ? Math.max(1, ratios[Math.floor(ratios.length / 2)]) : 1;
}
/** What the session had read before the person's first word, or null when it asked nothing. */
export const startOf = (c, scale = contextScale([c])) =>
  c.begun ? Math.max(0, Math.round(c.start - c.prompt * scale)) : null;

const LISTS = { part: 'parts', server: 'servers', skill: 'skills', memory: 'memory' };
/**
 * Adds one session's context to the rows it has requests in. context(row): the context of that row, made when it is not there yet:
 * { sessions, requests, start, prompt, scale, parts, servers, skills, memory }.
 * first: the row it began in, or null when it did not begin in these days, or is the copy of another session. There it counts as a session,
 * with its start and what stood there at the start (sessions, tokens). What came later is in the row it came in (later_sessions, later_tokens).
 * Each request is in its own row: reads are the tokens of a part times the requests that carried it. So a row says the same however many days
 * are read.
 */
export function addContext(c, first, context) {
  if (!c.begun || !c.seen.size) return;
  const scale = contextScale([c]);
  const asked = new Map(); // row -> its requests, by their place in the session
  c.asked.forEach((row, i) => row && (asked.get(row) ?? asked.set(row, []).get(row)).push(i));
  if (first && !asked.has(first)) asked.set(first, []);
  for (const { day } of c.items) if (day && !asked.has(day)) asked.set(day, []);
  const byName = new Map();
  for (const x of c.items) {
    const key = `${x.kind} ${x.name}`;
    (byName.get(key) ?? byName.set(key, []).get(key)).push(x);
  }
  for (const [row, places] of asked) {
    const x = context(row);
    x.scale ??= scale;
    x.requests += places.length;
    const begins = row === first;
    if (begins) {
      x.sessions++;
      x.start += startOf(c, scale);
      x.prompt += Math.min(c.start, Math.round(c.prompt * scale));
    }
    for (const list of byName.values()) {
      const [{ kind, name }] = list;
      const t = (x[LISTS[kind]][name] ??= { sessions: 0, tokens: 0, reads: 0, later_sessions: 0, later_tokens: 0 });
      let [atStart, later, came] = [0, 0, false];
      for (const item of list) {
        const tokens = Math.round(item.tokens * scale);
        if (!item.late) atStart += tokens;
        else if (item.day === row) [later, came] = [later + tokens, true];
        t.reads += tokens * (item.from ? places.filter((i) => i >= item.from).length : places.length);
      }
      const had = list.some((item) => !item.late);
      if (begins && had) t.sessions++;
      if (begins) t.tokens += atStart;
      if (came && !had) t.later_sessions++;
      t.later_tokens += later;
      // A server's tools are a count, the same in every session: the most seen. Uses add up.
      if (kind === 'server') {
        t.tools = Math.max(
          t.tools ?? 0,
          list.reduce((n, item) => n + item.tools, 0),
        );
        t.calls = (t.calls ?? 0) + (c.calls.get(name)?.get(row) ?? 0);
      }
      if (kind === 'skill') t.uses = (t.uses ?? 0) + (c.uses.get(name)?.get(row) ?? 0);
    }
  }
}
