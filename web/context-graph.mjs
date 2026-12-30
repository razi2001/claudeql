// The context as a place in the graph: a knot "Context" in every project and one of the company beside the usage, and in it what an agent reads before the first word,
// one dot for each part, as large as its tokens. What was never used stands beside it, tied to nothing. The figures come later than the rest of the
// graph (`head` of /api/app/context, asked for where one stands), so they are put on the graph of web/graph-data.mjs here and nothing else moves.
// Plain functions, no document: tested in test/context-graph.test.mjs. What the note and the page say is in web/context.mjs.
import { fmt, shortSkill } from './compare.mjs';
import { hrefOf } from './world.mjs';
import { idOf } from './graph-data.mjs';
import { periodRange } from './period.mjs';

/** More dots than this say less: the smallest of a kind stand as one ("6 skills"). */
export const MOST = 13;
/** And on a phone, where each has its name without a tap, so many of a kind on each side: the names of files are long. */
export const FEW = { file: 1, server: 2 };
/** In the order in which they are drawn and listed. tone: a part has the colour of what it is; what nobody can change is grey. */
export const PARTS = {
  claude: { tone: 'claude', title: 'Claude Code itself', word: 'Claude Code', many: 'parts' },
  file: { tone: 'project', title: 'Instructions', word: 'Instructions file', many: 'files' },
  memory: { tone: 'project', title: 'Memory', word: 'Memory file', many: 'memory files' },
  server: { tone: 'server', title: 'MCP servers', word: 'MCP server', many: 'servers' },
  skill: { tone: 'skill', title: 'Skills', word: 'Skill', many: 'skills' },
  other: { tone: 'rest', title: 'The rest', word: 'The rest', many: 'parts' },
};
const KINDS = Object.keys(PARTS);
/** An amount of tokens, as long as one needs it: "900", "6.1K", "39.9K". It is measured to no more than that. */
export const tokens = (v) =>
  v >= 1e5 ? fmt(v, 'tokens') : v >= 950 ? `${(v / 1000).toFixed(1).replace(/\.0$/, '')}K` : String(Math.round(v));
/** What came on top, or went: "+4K", "−2.2K". */
export const change = (d) => `${d < 0 ? '−' : '+'}${tokens(Math.abs(d))}`;

/** The file of a project is the usual one; there can be another of the same name for all projects: "User CLAUDE.md". */
const placeOf = (p) => (p.kind === 'file' && p.scope && p.scope !== 'project' ? p.scope : '');
/** A part as one reads it: a skill without its plugin, a file with the place it is from where that is not the project. */
export function partLabel(p) {
  if (p.kind === 'claude' || p.kind === 'other') return p.name || PARTS[p.kind].title;
  if (p.kind === 'skill') return shortSkill(p.name).short;
  const place = placeOf(p);
  return place ? `${place[0].toUpperCase()}${place.slice(1)} ${p.name}` : p.name;
}

/** A part says its amount in the graph where it is this much of the whole; under the pointer each one does. */
const WEIGHS = 0.1;
const total = (list) => list.reduce((a, p) => a + p.tokens, 0);
/** A server is hardly used where fewer than one in twenty of so many sessions called it: the rule of RARE in server/context.mjs. */
const RARE = { share: 0.05, sessions: 20 };
export const isRare = (p) =>
  p.kind === 'server' && !p.unused && p.used != null && p.sessions >= RARE.sessions && p.used / p.sessions < RARE.share;
/** What one can do without: loaded everywhere, and never or hardly ever used. It is the owner's to change. */
const spare = (p) => p.tokens > 0 && (p.unused || (p.yours !== false && isRare(p)));
export const spareOf = (head) => (head?.ready ? head.parts.filter((p) => spare(p) && p.yours !== false) : []);
/** Several parts of a kind as one. */
const joined = (kind, list, loose) => ({
  kind,
  key: loose ? '~unused' : '~used',
  label: kind === 'claude' ? PARTS.claude.title : `${list.length} ${PARTS[kind].many}`,
  tokens: total(list),
  unused: list.every((p) => p.unused),
  loose,
  parts: list,
});
const single = (p) => ({
  kind: p.kind,
  key: placeOf(p) ? `${placeOf(p)}:${p.name}` : p.name || p.kind,
  label: partLabel(p),
  tokens: p.tokens,
  unused: p.unused,
  loose: Boolean(spare(p)),
  parts: [p],
});

/**
 * The parts of a head as dots, at most MOST, and each[kind] of a kind on each side: [{ kind, key, label, tokens, unused, loose (one can do without), parts }], the largest first. Claude Code itself is one, and so are more
 * than two skills; of the other kinds the smallest stand together where there are too many.
 */
export function dotsOf(head, each = {}) {
  const heaps = [];
  for (const loose of [false, true])
    for (const kind of KINDS) {
      const list = (head?.parts ?? [])
        .filter((p) => p.kind === kind && Boolean(spare(p)) === loose && p.tokens > 0)
        .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
      if (list.length)
        heaps.push({
          kind,
          loose,
          list,
          room:
            kind === 'claude' || (kind === 'skill' && list.length > 2) ? 1 : Math.min(each[kind] ?? MOST, list.length),
        });
    }
  for (let n = heaps.reduce((a, h) => a + h.room, 0); n > MOST; n -= 1)
    heaps.sort((a, b) => b.room - a.room)[0].room -= 1;
  return heaps
    .flatMap(({ kind, loose, list, room }) =>
      list.length <= room
        ? list.map(single)
        : [...list.slice(0, room - 1).map(single), joined(kind, list.slice(room - 1), loose)],
    )
    .sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));
}

/** The id of a context: of a project, or of all of them (null). A name never has a ":" of its own in an id. */
export const contextId = (project) => (project == null ? 'context' : `${idOf.project(project)}/:context`);
/** The parts that were never used and are still there: one that was cut in the period has no tokens left. */
export const unusedOf = (head) => (head?.ready ? head.parts.filter((p) => p.unused && p.tokens > 0) : []);
/** How much more it is than before, where that is worth a word; 0 where it is about the same, or where nothing is known of before. */
export function grown(head) {
  const d = head.start - (head.before ?? NaN);
  return Math.abs(d) >= Math.max(500, 0.03 * head.before) ? d : 0;
}
const cutBy = (c) => -Math.abs(c.tokens ?? c.before - c.after);
/** The most cuts a head has (MOST_CUTS of server/context-head.mjs): there can be more. */
const CUTS = 5;
/**
 * What moved it in the period: { list: [{ kind, name, project, day, tokens (with its sign), before, after }], more: there are others that nobody named }.
 * Of what grew the head names the largest alone. Of the company a project that moved by itself is one more (kind 'project', without a day); in one
 * project what is left over says that something else grew too. Empty where nothing is known of before.
 */
export function changesOf(head, period) {
  if (!head?.ready || !Number.isFinite(head.before ?? NaN)) return { list: [], more: false };
  const { from } = periodRange(period);
  const { since } = head;
  // What grew is told with what was cut of it again: that is one change.
  const again = (c) => since && c.kind === since.kind && c.name === since.name && c.project === since.project;
  const cuts = (head.cuts ?? []).filter((c) => c.day >= from && !again(c));
  const list = [...(since ? [since] : []), ...cuts.map((c) => ({ ...c, tokens: cutBy(c) }))];
  const named = new Set(list.map((c) => c.project));
  if (!named.has(null) && !named.has(undefined))
    for (const p of head.projects ?? []) {
      const d = named.has(p.name) ? 0 : grown(p);
      if (d)
        list.push({
          kind: 'project',
          name: p.name,
          project: p.name,
          day: '',
          tokens: d,
          ...{ before: p.before, after: p.start },
        });
    }
  const left = head.start - head.before - list.reduce((a, c) => a + c.tokens, 0);
  const alone = !head.projects?.length && since && !cuts.length;
  return { list, more: cuts.length >= CUTS || Boolean(alone && left >= Math.max(500, 0.03 * head.before)) };
}
/** The one change behind it, with its sign. null: nothing moved, several things did, or nobody knows what. */
export function movedBy(head, period) {
  const { list, more } = changesOf(head, period);
  const [by] = list;
  return !more && list.length === 1 && by.kind !== 'project' && by.tokens * grown(head) > 0 ? by : null;
}
/** "2 changes" where more than one thing moved it, "2 or more changes" where not all of them have a name; else ''. */
export function manyChanges(head, period) {
  const { list, more } = changesOf(head, period);
  const n = Math.max(list.length, more ? 2 : 0);
  return n > 1 ? `${n}${more ? ' or more' : ''} changes` : '';
}
/** At the right of its row in the tree: what came on top, or all of it. */
export const rowWords = (head) => (!isKnown(head) ? '' : grown(head) > 0 ? change(grown(head)) : tokens(head.start));
/** What the `head` of the company knows of a project before its own is here: its figure, and no part. */
const briefOf = (heads, project) => {
  const p = project != null && heads.get('')?.projects?.find((x) => x.name === project);
  return p ? { ...p, ready: true, brief: true, parts: [], since: null } : null;
};
/** Whether there is a context to show: null while nobody knows. */
export const isKnown = (head) => (head ? Boolean(head.ready && head.start > 0) : null);

/**
 * The same graph with its contexts. heads: Map of a project's name, or '' for the company, to the `head` of the server. A context whose head is not here has
 * no part and no figure. Of the nodes only those that hold one are copied. each: how many dots of a kind (dotsOf).
 */
export function withContext(g, heads = new Map(), each = {}) {
  if (!g.byId.get('usage')?.kids.length) return g;
  const byId = new Map(g.byId);
  const more = [];
  const put = (n, nth = Infinity) => {
    const parent = byId.get(n.parent);
    const node = { kids: [], before: NaN, unit: 'tokens', depth: parent.depth + 1, ...n };
    parent.kids.splice(nth, 0, node.id);
    byId.set(node.id, node);
    more.push(node);
    return node;
  };
  const nodes = g.nodes.map((n) => {
    if (n.id !== 'all' && n.kind !== 'project') return n;
    const own = { ...n, kids: [...n.kids] };
    byId.set(n.id, own);
    return own;
  });
  const hold = (parent, project) => {
    const head = heads.get(project ?? '') ?? briefOf(heads, project);
    const known = isKnown(head);
    const id = contextId(project);
    const state = { at: 'context', project, kind: null, name: null };
    const [now, before] = known ? [head.start, head.before ?? NaN] : [0, NaN];
    put(
      { id, parent: parent.id, kind: 'context', name: 'Context', label: 'Context', project, state, head, now, before },
      project == null ? parent.kids.indexOf('usage') + 1 : 0,
    );
    if (!known) return;
    const loose = `${id}/unused`;
    const dots = dotsOf(head, each);
    // What one can do without is held together, and is no place of its own: one goes through it to the context.
    const spares = dots.filter((x) => x.loose);
    const word = spares.every((x) => x.unused) ? 'Never used' : 'Hardly used';
    const group = { kind: 'group', of: 'unused', name: word, label: word, ghost: true, project };
    for (const d of [...dots.filter((x) => !x.loose), ...spares]) {
      if (d.loose && !byId.has(loose))
        put({ ...group, id: loose, parent: id, now: total(spares), href: hrefOf({ ...state, show: 'cost' }) });
      const [p] = d.parts;
      const used = d.parts.length === 1 && ['server', 'skill'].includes(d.kind) && project != null;
      put({
        ...{ id: `${d.loose ? loose : id}/${encodeURIComponent(`${d.kind}:${d.key}`)}`, parent: d.loose ? loose : id },
        ...{
          kind: 'part',
          of: d.kind,
          key: d.key,
          name: d.parts.length === 1 ? p.name || d.label : d.label,
          label: d.label,
        },
        ...{
          project,
          parts: d.parts,
          now: d.tokens,
          quiet: !d.loose && d.tokens < WEIGHS * head.start,
          hollow: d.unused,
          off: d.unused,
        },
        state: { at: 'context', project, kind: d.kind, name: d.key },
        thing: used ? idOf.thing(project, d.kind, p.name) : null,
      });
    }
  };
  hold(byId.get('all'), null);
  for (const n of nodes) if (n.kind === 'project') hold(n, n.name);
  return { ...g, nodes: [...nodes, ...more], byId, ...(g.base ? { base: withContext(g.base, heads, each) } : {}) };
}

/** The dots of a context, the largest first, and after them what was never used. */
export const dotsIn = (g, at) =>
  at.kids.flatMap((id) => (g.byId.get(id).ghost ? g.byId.get(id).kids : [id])).map((id) => g.byId.get(id));
/** The context a part is in; null for any other node. */
export const contextOfPart = (g, n) => (n?.kind === 'part' ? g.byId.get(contextId(n.project ?? null)) : null);
/** The node of a state on a context: the part, the dot it stands in with others, or the context itself. */
export function contextNode(s, g) {
  const at = g.byId.get(contextId(s.project ?? null));
  if (!at || !s.name) return at ?? null;
  const low = String(s.name).toLowerCase();
  const own = dotsIn(g, at).filter((n) => n.of === s.kind);
  return (
    own.find((n) => n.key === s.name) ??
    own.find((n) => n.key.toLowerCase() === low || n.parts.some((p) => p.name.toLowerCase() === low)) ??
    at
  );
}
