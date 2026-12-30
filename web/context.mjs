// What is said of a context, the tokens an agent reads before the first word: in the tree, in the note, on the page "Details", and to Claude. The tokens
// alone, no dollars and no mark: what is loaded and never used comes first, then what made it grow. It never says that something was cut before the figures
// show it. Plain functions over the `head` of /api/app/context, no document: tested in test/context-graph.test.mjs. The dots are of web/context-graph.mjs.
import { displayName, esc, fmtExact, plural } from './compare.mjs';
import { quoted } from './claude.mjs';
import { hrefOf } from './world.mjs';
import { dayPlus, dayWords, periodQuery, periodRange, sinceOf, thisWeek, today, weekOf } from './period.mjs';
import { weekBars } from './week-bars.mjs';
import { runsHref } from './runs.mjs';
import { idOf } from './graph-data.mjs';
import {
  PARTS,
  change,
  contextId,
  contextNode,
  dotsOf,
  changesOf,
  grown,
  manyChanges,
  movedBy,
  partLabel,
  tokens,
  isRare,
  spareOf,
  unusedOf,
} from './context-graph.mjs';

/** What was never used is counted over so many days, whatever period one looks at. */
const NEVER = 90;
/** What a context is, in the words of a note and of a page. */
export const FIRST = 'What every session loads first';
const [ROWS, LARGEST] = [4, 3];

/** Where the figures of a context come from. project: its name, or null for the company. */
/** So many days of context are kept (server/cleanup.mjs), where usage is kept for good. */
export const KEPT = 180;
/** What of a period nobody knows any more: 'part', 'all' where it was over before the first day that is kept, or '' where nothing is missing. */
export function goneOf(period) {
  const first = dayPlus(today(), 1 - KEPT);
  const { from, to } = periodRange(period);
  return to < first ? 'all' : (sinceOf(period) || from) < first ? 'part' : '';
}
const KEPT_WORDS = `Context is known for the last ${KEPT} days`;
export const headUrl = (project, period) =>
  `/api/app/context?${periodQuery(period)}${project == null ? '' : `&project=${encodeURIComponent(project)}`}`;

/** "the MCP servers "figma" and "sentry", the skill "deploy"": what Claude has to find, each by its whole name. */
function named(parts) {
  const words = { server: 'MCP server', skill: 'skill', file: 'file', memory: 'memory file' };
  const and = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
  return Object.keys(PARTS)
    .map((kind) => [words[kind] ?? 'part', parts.filter((p) => p.kind === kind).map((p) => quoted(p.name))])
    .filter(([, l]) => l.length)
    .map(([word, l]) => `the ${word}${l.length > 1 ? 's' : ''} ${and(l)}`)
    .join(', ');
}
const whereOf = (project) => (project == null ? 'my sessions' : `every session of the project ${quoted(project)}`);
const ASKS = 'Show me what you want to change and wait for my yes before you change a file.';
/** What Claude is asked to stop loading. parts: what was never used here. */
export const dropPrompt = (parts, project) =>
  `ClaudeQL says ${named(parts)} load${parts.length > 1 ? '' : 's'} into ${whereOf(project)} and ${parts.length > 1 ? 'were' : 'was'} never used in the last ${NEVER} days: about ${tokens(parts.reduce((a, p) => a + p.tokens, 0))} tokens before my first word. Find where ${parts.length > 1 ? 'each one' : 'it'} is loaded (settings, plugins, .mcp.json), and propose the smallest change that stops it here and keeps it where it is used. ${ASKS}`;
/** The same of what is used and only too long. */
export const trimPrompt = (p, project) =>
  `ClaudeQL says ${named([p])} fills about ${tokens(p.tokens)} tokens of ${whereOf(project)} before my first word. Find what in it is rarely needed, and propose how to load that only when it is: ${p.kind === 'server' ? 'fewer of its tools, or the server only in the projects that use it' : 'a shorter text, with the rest in files that are read on demand'}. ${ASKS}`;
/** What is loaded everywhere and used in a few sessions. */
const rarePrompt = (parts, project) =>
  `ClaudeQL says ${named(parts)} load${parts.length > 1 ? '' : 's'} into ${whereOf(project)} and ${parts.length > 1 ? 'are' : 'is'} hardly ever used: ${parts.map((p) => `${quoted(p.name)} in ${fmtExact(p.used)} of ${plural(p.sessions, 'session')}`).join(', ')}, about ${tokens(parts.reduce((a, p) => a + p.tokens, 0))} tokens each time. Find where ${parts.length > 1 ? 'each one' : 'it'} is loaded (settings, plugins, .mcp.json), and propose how to load it only in the projects that use it. ${ASKS}`;
/** The one prompt for all that one can do without: what was never used goes, what is hardly used stays where it is used. */
function cutPrompt(spare, project) {
  const [never, rare] = [spare.filter((p) => p.unused), spare.filter((p) => !p.unused)];
  if (!never.length) return rarePrompt(rare, project);
  if (!rare.length) return dropPrompt(never, project);
  return `${dropPrompt(never, project).replace(` ${ASKS}`, '')} The second: ${rarePrompt(rare, project)}`;
}
/** What one can do about a context: { label, prompt }, or null where nothing asks for it. */
export function cutOf(head, project) {
  const spare = spareOf(head);
  if (spare.length)
    return {
      label: `Copy prompt to cut ${tokens(spare.reduce((a, p) => a + p.tokens, 0))}`,
      prompt: cutPrompt(spare, project),
    };
  const grew =
    grown(head) > 0 && head.parts.find((p) => p.yours && p.kind === head.since?.kind && p.name === head.since.name);
  return grew ? { label: `Copy prompt to trim ${partLabel(grew)}`, prompt: trimPrompt(grew, project) } : null;
}

/** The one line the note of a project says of its context, when there is something to say: { label, href }, or null. */
export function contextLine(head, project, days) {
  if (!head?.ready) return null;
  const n = unusedOf(head).length;
  const d = grown(head);
  const label = n
    ? `${plural(n, 'thing')} loaded, never used`
    : d > 0
      ? `Context ${change(d)}${movedBy(head, days) ? ` since ${dayWords(head.since.day)}` : ''}`
      : '';
  return label ? { label, href: hrefOf({ at: 'context', project, show: 'cost', days }) } : null;
}

/** What the Claude line is about in a context, and what one can ask there. node: a part of it, or the context itself. */
export function askContext(node, project, head) {
  const where = project == null ? 'your context' : `the context of ${displayName(project)}`;
  const grew = head && grown(head) > 0 && head.since;
  const about = `/claudeql:why Look at the context of ${whereOf(project)}.`;
  return {
    about: node?.kind === 'part' ? `${node.label} in ${where}` : where,
    suggestions: [
      ...(grew
        ? [{ text: 'Why did it grow?', prompt: `${about} What made it grow since ${dayWords(grew.day)}?` }]
        : []),
      { text: 'What can I drop?', prompt: `${about} What is loaded and never used, and what is only too long?` },
    ],
  };
}

// ---------- the note ----------

const at = (project, more, s) => hrefOf({ at: 'context', project, show: s.show, days: s.days, ...more });
/** What made it grow, or the cut that made it less, as the one cause of a note. Of several none is the reason: they are counted, and Details has them. */
function causeOf(head, node, { g, s }) {
  const many = manyChanges(head, s.days);
  if (many) return { kind: 'context', id: null, label: many, href: at(node.project, { details: true }, s) };
  const since = movedBy(head, s.days);
  if (!since) return null;
  const dot = contextNode({ project: node.project, kind: since.kind, name: since.name }, g);
  const there = dot?.kind === 'part' ? dot : null;
  return {
    ...{ kind: PARTS[since.kind].tone, id: there?.id ?? null, label: partLabel(since), full: since.name },
    ...{
      first: change(since.tokens),
      words: `${node.project == null && since.project ? `in ${displayName(since.project)} ` : ''}since ${dayWords(since.day)}`,
    },
    href: there ? at(node.project, { kind: there.of, name: there.key }, s) : null,
  };
}
/**
 * The note of a context and of a part of it (web/note.mjs). node: of web/context-graph.mjs; ctx: as noteOf() of web/notes.mjs has it. While its figures are
 * on their way it says its name alone.
 */
export function contextNote(node, ctx) {
  const { g, s } = ctx;
  const { project } = node;
  const home = project == null ? null : g.byId.get(idOf.project(project));
  const where = home ? { label: home.label, href: at(project, { at: 'project' }, s) } : null;
  if (node.kind === 'part') return partNote(node, ctx, where);
  const { head } = node;
  const base = {
    key: node.id,
    tone: 'context',
    kind: 'Context',
    where,
    title: FIRST,
    full: FIRST,
    text: goneOf(s.days) ? KEPT_WORDS : '',
  };
  if (!head?.ready) return base;
  const d = grown(head);
  const cause = causeOf(head, node, ctx);
  const yours = dotsOf(head).filter((x) => x.parts.some((p) => p.yours !== false) && x.kind !== 'claude');
  const spare = yours.filter((x) => x.loose);
  const largest = yours.filter((x) => !x.loose && x.kind !== 'other').slice(0, LARGEST);
  const cut = cutOf(head, project);
  const rowOf = (x) => ({
    ...{ id: contextNode({ project, kind: x.kind, name: x.key }, g)?.id, label: x.label },
    ...{ full: x.parts.map((p) => p.name).join(', '), text: tokens(x.tokens) },
    href: at(project, { kind: x.kind, name: x.key }, s),
  });
  return {
    ...base,
    figure: {
      text: `${tokens(head.start)} tokens`,
      exact: `${fmtExact(head.start, 'tokens')} in a session, ${plural(head.sessions, 'session')}`,
    },
    // One cause says how much with its day; of several, or of none, the sum does.
    line: d && !cause?.first ? [change(d), `was ${tokens(head.before)}`] : null,
    cause,
    text: `${base.text ? `${base.text}. ` : ''}Read again at every step${head.steps >= 1.5 ? `, about ${Math.round(head.steps)} times a session` : ''}.${spare.length ? '' : ' Nothing to cut: everything loaded is used.'}`,
    early: true,
    lists: [
      {
        title: 'Cut first',
        sum: tokens(spare.reduce((a, x) => a + x.tokens, 0)),
        rows: spare.slice(0, ROWS).map((x) => ({ ...rowOf(x), sub: usedWords(x) })),
        more:
          spare.length > ROWS ? { text: `${spare.length - ROWS} more`, href: at(project, { details: true }, s) } : null,
      },
      { title: 'Largest', rows: largest.map(rowOf) },
      projectRows(head, s),
    ].filter((l) => l?.rows.length),
    cut,
    buttons: [
      ...(cut ? [{ label: cut.label, do: 'cut', main: true }] : []),
      { label: 'Details', href: at(project, { details: true }, s) },
    ],
  };
}
/** Why a row can go: "used in 16 of 1,255 sessions". */
function usedWords({ parts }) {
  if (parts.every((p) => p.unused)) return `never used in ${NEVER} days`;
  const [p] = parts;
  return parts.length > 1 ? 'hardly ever used' : `used in ${fmtExact(p.used)} of ${plural(p.sessions, 'session')}`;
}
/** What a session loads in each project, the most first, where that differs: only the company says it. */
function projectRows(head, s) {
  const list = (head.projects ?? []).filter((p) => p.start > 0).sort((a, b) => b.start - a.start);
  if (list.length < 2 || list[0].start - list.at(-1).start < 500) return null;
  return {
    title: list.length > ROWS ? 'Projects that load most' : 'By project',
    rows: list
      .slice(0, ROWS)
      .map((p) => ({
        ...{ id: contextId(p.name), label: displayName(p.name), full: p.name, text: tokens(p.start) },
        href: at(p.name, {}, s),
      })),
  };
}
/** One part, or several that stand as one dot. */
function partNote(node, { g, s }, where) {
  const { project, parts, of } = node;
  const [p] = parts;
  const alone = parts.length === 1;
  const yours = parts.filter((x) => x.yours !== false && of !== 'claude');
  const cut = !yours.length
    ? null
    : node.hollow
      ? { label: 'Copy prompt to drop ' + (alone ? 'it' : 'them'), prompt: dropPrompt(yours, project) }
      : yours.every(isRare)
        ? { label: 'Copy prompt to load it only where it is used', prompt: rarePrompt(yours, project) }
        : alone && of !== 'skill'
          ? { label: 'Copy prompt to trim it', prompt: trimPrompt(p, project) }
          : null;
  const own =
    alone && node.thing && g.byId.has(node.thing)
      ? hrefOf({ at: 'thing', kind: of, name: p.name, project, show: s.show, days: s.days })
      : null;
  const uses = ['server', 'skill'].includes(of);
  const most = Math.max(...parts.map((x) => x.tokens));
  return {
    ...{
      key: node.id,
      tone: PARTS[of].tone,
      kind: PARTS[of]?.word ?? '',
      where,
      title: node.label,
      full: node.name,
      off: node.hollow,
    },
    figure: { text: `${tokens(node.now)} tokens`, exact: fmtExact(node.now, 'tokens') },
    text:
      of === 'claude'
        ? 'Its own instructions and tools. You cannot cut them.'
        : node.hollow
          ? `Never used in the last ${NEVER} days`
          : '',
    lists: [
      alone
        ? {
            title: '',
            rows: [
              { label: 'Loaded in', text: plural(p.sessions, 'session') },
              ...(uses && !node.hollow
                ? [
                    {
                      label: 'Used in',
                      text: plural(p.used, 'session'),
                      href: runsHref({
                        [of === 'server' ? 'mcp' : of]: p.name,
                        ...(project == null ? {} : { project }),
                        days: s.days,
                      }),
                    },
                  ]
                : []),
              ...(p.lastUsed ? [{ label: 'Last used', text: dayWords(p.lastUsed) }] : []),
            ],
          }
        : {
            title: '',
            rows: parts
              .slice(0, 8)
              .map((x) => ({ label: partLabel(x), full: x.name, text: tokens(x.tokens), part: x.tokens / most })),
            more:
              parts.length > 8 ? { text: `${parts.length - 8} more`, href: at(project, { details: true }, s) } : null,
          },
    ],
    cut,
    buttons: [
      ...(cut ? [{ label: cut.label, do: 'cut', main: node.hollow }] : []),
      ...(own ? [{ label: 'Its use', href: own }] : []),
    ],
  };
}

// ---------- the page with everything about it ----------

/** What updates the ClaudeQL plugin, in a terminal: the list of its versions first, then the plugin. */
export const UPDATE_COMMAND = 'claude plugin marketplace update claudeql; claude plugin update claudeql@claudeql';
/**
 * What stands in the middle where no session said its context: one sentence, and what to do. parts: noteHtml() of web/home.mjs.
 */
export const nothingHtml = (noteHtml, project, { period = 30 } = {}) =>
  goneOf(period) === 'all'
    ? noteHtml(KEPT_WORDS, '', '')
    : noteHtml(
        project == null ? 'No session has said what it loads yet' : 'No session here has said what it loads yet',
        'The next one will, once the ClaudeQL plugin is up to date.',
        '<button type="button" class="btn" data-update>Copy the update command</button>',
      );

/** The kinds of a stack from its foot, the one nobody can change first. */
const STACK = ['claude', 'other', 'skill', 'server', 'file'];
/** In the bars what is remembered is an instruction like the others: it is loaded in the same way and has the same colour. */
const inBars = (kind) => (kind === 'memory' ? 'file' : kind);
/** The weeks of a head for weekBars(): a part of each bar for each kind, and what came on top of the one that grew by itself. */
export function barsOf(head, period) {
  const weeks = head?.weeks ?? [];
  if (!weeks.length) return null;
  const since = movedBy(head, period);
  const mark = since ? weeks.findLastIndex((w) => w.week <= since.day) : -1;
  const at = weekOf(period) ? weeks.findIndex((w) => w.week === weekOf(period)) : -1;
  const of = (kind) =>
    weeks.map((w) => Object.entries(w.groups ?? {}).reduce((a, [k, v]) => a + (inBars(k) === kind ? v : 0), 0));
  return {
    ...{ weeks: weeks.map((w) => w.week), values: weeks.map((w) => w.start), unit: 'tokens', tone: 'claude' },
    running: weeks.at(-1).week === thisWeek(),
    stack: STACK.flatMap((kind) => {
      const all = of(kind);
      const tone = PARTS[kind].tone;
      if (!(mark > 0) || since.tokens < 0 || inBars(since.kind) !== kind) return [{ kind, tone, values: all }];
      const top = all.map((v, i) => (i < mark ? 0 : Math.max(0, v - all[mark - 1])));
      return [
        { kind, tone, values: all.map((v, i) => v - top[i]) },
        { kind, tone, values: top, new: true },
      ];
    }).filter((x) => x.values.some((v) => v > 0)),
    at: at < 0 ? null : at,
    mark: mark < 0 ? null : { index: mark, day: since.day },
    say: [...(mark > 0 ? [mark - 1, mark] : []), weeks.length - 1],
  };
}
/** What moved it, the newest first: what the period has (changesOf), and the cuts of the weeks before. Where several things did, none has all of the change. */
export function movesOf(head, period) {
  const { list } = changesOf(head, period);
  const alone = movedBy(head, period);
  const own = list.map((c) => (c === alone && c === head.since ? { ...c, before: head.before, after: head.start } : c));
  const cuts = head.cuts
    .filter(
      (c) => !list.some((x) => x.day === c.day && x.kind === c.kind && x.name === c.name && x.project === c.project),
    )
    .map((c) => ({ ...c, tokens: -Math.abs(c.tokens ?? c.before - c.after) }));
  return [...own, ...cuts].sort((a, b) => b.day.localeCompare(a.day));
}

const dot = (kind) => `<i class="cx-dot k-${PARTS[kind]?.tone ?? kind}" aria-hidden="true"></i>`;
const cell = (words, cls = '') => `<td${cls ? ` class="${cls}"` : ''}>${words}</td>`;
/** Every part, the largest first, for who wants all of them. It is folded. */
function allHtml(head) {
  const parts = [...head.parts].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const row = (p) => {
    const used = p.unused ? 'never' : p.used == null ? '' : fmtExact(p.used);
    return `<tr${p.unused ? ' class="off"' : ''}><th scope="row">${dot(p.kind)}<span title="${esc(p.name)}">${esc(partLabel(p))}</span></th>${cell(esc(PARTS[p.kind].word), 'cx-k')}${cell(esc(tokens(p.tokens)), 'r')}${cell(esc(fmtExact(p.sessions)), 'r')}${cell(used, 'r')}</tr>`;
  };
  return (
    `<details class="cx-all"><summary>All ${parts.length} parts</summary><div class="cx-scroll"><table class="cx-tbl num"><thead><tr><th scope="col">Name</th><th scope="col" class="cx-k">Kind</th><th scope="col" class="r">Tokens</th>` +
    `<th scope="col" class="r">Loaded in</th><th scope="col" class="r">Used in</th></tr></thead><tbody>${parts.map(row).join('')}</tbody></table></div>` +
    `<p class="faint">Tokens in one session. Loaded and used count sessions; never is ${NEVER} days without one use.</p></details>`
  );
}
/** The page of a context: its weeks, what moved it on which day, and all its parts. */
export function detailsHtml(head, { project, days }) {
  const d = grown(head);
  const since = movedBy(head, days);
  const bars = barsOf(head, days);
  const cut = cutOf(head, project);
  const moves = movesOf(head, days);
  const kinds = [...new Set((bars?.stack ?? []).map((x) => x.kind))].reverse();
  const line = d
    ? `<b>${esc(change(d))}</b> was ${esc(tokens(head.before))}`
    : head.before == null
      ? ''
      : 'Same as before';
  const { more } = changesOf(head, days);
  const rest = !more ? '' : head.cuts.length > 1 ? 'There can be older cuts than these.' : 'Other parts grew too.';
  const move = (m) =>
    `<li><span class="cx-day">${m.day ? esc(dayWords(m.day)) : ''}</span>${dot(m.kind)}<span class="cx-who" title="${esc(m.name)}">${esc(partLabel(m))}${project == null && m.project && m.kind !== 'project' ? ` <small>in ${esc(m.project)}</small>` : ''}</span>` +
    `<b>${esc(change(m.tokens))}</b><span class="cx-ba">${m.before == null ? '' : `${esc(tokens(m.before))} to ${esc(tokens(m.after))}`}</span></li>`;
  return `<div class="cx num"><div class="cx-top"><div><p class="cx-n">${esc(tokens(head.start))}<small> tokens before your first word</small></p>${line ? `<p class="cx-w">${line}</p>` : ''}${goneOf(days) ? `<p class="cx-w">${KEPT_WORDS}</p>` : ''}${
    since
      ? `<p class="cx-w">${dot(since.kind)}<b>${esc(partLabel(since))} ${esc(change(since.tokens))}</b> since ${esc(dayWords(since.day))}</p>`
      : ''
  }</div>${cut ? `<button type="button" class="btn primary" data-cut="${esc(cut.prompt)}">${esc(cut.label)}</button>` : ''}</div>
    ${bars ? `${weekBars(bars, { size: 'page', label: FIRST })}<ul class="cx-legend">${kinds.map((k) => `<li>${dot(k)}${esc(PARTS[k].title)}</li>`).join('')}</ul>` : ''}
    ${moves.length ? `<section class="cx-moves"><h2>What changed</h2><ul>${moves.map(move).join('')}</ul>${rest ? `<p class="faint">${rest}</p>` : ''}</section>` : ''}
    ${allHtml(head)}</div>`;
}
