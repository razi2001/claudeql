// Claude, the one way to act: the same button, the same prompt box and the same words everywhere.
// There is no model in the web app: every action is a link (claude://code/new?q=…) that opens Claude Code with a prompt,
// usually a plugin skill: /claudeql:why answers from the data, /claudeql:campaign makes a campaign, /claudeql:board a view.
// The first half is plain functions (tested in test/claude-actions.test.mjs); the second half is HTML and one binder.
import { esc, fmtExact } from './compare.mjs';
import { inPeriod, periodBefore } from './period.mjs';
import { LOCAL } from './local.mjs';

/** The link that opens Claude Code with `prompt` (claudeLink() of web/ui.mjs makes the same one). */
export const claudeHref = (prompt) => `claude://code/new?q=${encodeURIComponent(String(prompt ?? ''))}`;

/** The prompt a box sends: the prefix, then the typed sentence; the prefix alone (trimmed) when nothing is typed. */
export function boxPrompt(prefix, text) {
  const p = String(prefix ?? '').trim();
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? (p ? `${p} ${t}` : t) : p;
}

/**
 * A name in a prompt: always whole, in double quotes, on one line. Names come from the machines of a team, so what is in one can not end its
 * quotes and go on as the reader's own words.
 */
export const quoted = (name) =>
  `"${String(name ?? '')
    .replace(/[\s\p{C}]+/gu, ' ')
    .replace(/["\u201c-\u201f\u00ab\u00bb\uff02]/g, "'")
    .trim()
    .slice(0, 200)}"`;

const NOUN = {
  workspace: 'workspace',
  project: 'project',
  skill: 'skill',
  server: 'MCP server',
  mcp: 'MCP server',
  routine: 'routine',
  model: 'model',
  person: 'person',
  team: 'team',
};
/** "the skill "ship-change"", "my workspace". */
const subject = (it) =>
  it.kind === 'workspace' ? 'my workspace' : `the ${NOUN[it.kind] ?? 'item'} ${quoted(it.name)}`;

/**
 * Where an item stands, the one word every label and prompt is picked from:
 * failing (it failed tool calls, or a routine that stopped, is off or never ran), new (nothing before, something now),
 * rising (+10% or more and at least $1 or 10 calls), falling (-10% or more, same floor), flat (the rest with a value), idle (nothing either time).
 * it: { kind, unit: 'usd' | 'calls', value, before, alert?, state?, errors?: { now, before } } (orbit nodes carry errors in extra.errors).
 */
export function claudeState(it = {}) {
  const now = Number(it.value) || 0;
  const was = Number(it.before) || 0;
  const errs = Number(it.errors?.now ?? it.extra?.errors?.now) || 0;
  if (errs > 0 || it.alert) return 'failing';
  if (!(now > 0) && (!(was > 0) || it.ran)) return 'idle'; // ran: used at no cost of its own, which is not a fall
  if (it.before === null || Number.isNaN(it.before)) return now > 0 ? 'flat' : 'idle'; // nothing is known of the period before
  if (!(was > 0)) return 'new';
  const floor = it.unit === 'calls' ? 10 : 1;
  const abs = now - was;
  if (Math.abs(abs) >= floor && Math.abs(abs) / was >= 0.1) return abs > 0 ? 'rising' : 'falling';
  return 'flat';
}

/** "$1,240.37 in the last 30 days, against $976.00 in the 30 days before" (calls say calls). */
function figures(it, days) {
  const calls = it.unit === 'calls';
  if (it.priced === false && !(Number(it.value) > 0))
    return `an unknown amount ${inPeriod(days)}, as ClaudeQL has no price for its model`;
  const v = (x) => (calls ? `${fmtExact(Number(x) || 0)} calls` : fmtExact(Number(x) || 0, 'usd'));
  if (it.before === null || Number.isNaN(it.before)) return `${v(it.value)} ${inPeriod(days)}`;
  if (!(Number(it.before) > 0)) return `${v(it.value)} ${inPeriod(days)}, and nothing in ${periodBefore(days)}`;
  return `${v(it.value)} ${inPeriod(days)}, against ${v(it.before)} in ${periodBefore(days)}`;
}

/**
 * The assertive action for one item: { state, label, prompt, alt } where alt is a second action ({ label, prompt }) or null.
 * The label depends on the state; the prompt carries the exact figures and the period. A person is never what drives a cost.
 * it: as claudeState, with fact: what the page says of it ("Every hour since 26 Nov, was 8 times a day"), and cut: it costs less for good since a day in the
 * period, whatever the sum of the period says. opts.days: the period (30).
 */
export function claudeAction(it = {}, { days = 30 } = {}) {
  const failing = claudeState(it) === 'failing';
  const state = it.cut && !failing ? 'falling' : claudeState(it);
  const calls = it.unit === 'calls';
  const who = subject(it);
  const fig = `${figures(it.cut ? { ...it, before: null } : it, days)}${it.fact ? `. ${it.fact}` : ''}`;
  const errs = Number(it.errors?.now ?? it.extra?.errors?.now) || 0;
  const why = (q) => `/claudeql:why ${who[0].toUpperCase()}${who.slice(1)} ${calls ? 'had' : 'cost'} ${fig}. ${q}`;
  const cut = {
    label: 'Cut this cost',
    prompt: why('List the 3 biggest ways to cut it, with what each saves in dollars, then help me make the first one.'),
  };
  if (state === 'failing') {
    const what = errs
      ? `failed ${errs} tool ${errs === 1 ? 'call' : 'calls'} ${inPeriod(days)}`
      : it.state === 'stopped'
        ? 'stopped running'
        : it.state === 'off'
          ? 'runs but sends nothing to ClaudeQL'
          : 'has not run yet';
    return {
      state,
      label: 'Fix what fails',
      prompt: `/claudeql:why ${who[0].toUpperCase()}${who.slice(1)} ${what}. Find the cause from its sessions and help me fix it.`,
      alt: null,
    };
  }
  // A routine runs by itself: the question is what its runs bring, not who or what drove them.
  if (it.kind === 'routine' && !calls && ['rising', 'new', 'flat'].includes(state))
    return {
      state,
      label: 'What do its runs bring?',
      prompt: why(
        'What did its runs bring, and how often does it need to run? Say what running it less often, or only when there is something new, saves in dollars.',
      ),
      alt: null,
    };
  if (state === 'rising') {
    if (calls)
      return {
        state,
        label: 'Why so many calls?',
        prompt: why('What drives the extra calls, by project and skill, and which of them can go?'),
        alt: null,
      };
    const by = ['project', 'skill', 'model'].filter((k) => k !== it.kind);
    return {
      state,
      label: 'Why is it expensive?',
      prompt: why(
        `What drives the rise, by ${by.slice(0, -1).join(', ')} and ${by[by.length - 1]}, and what should I change first?`,
      ),
      alt: cut,
    };
  }
  if (state === 'new') {
    if (calls)
      return {
        state,
        label: 'What uses it?',
        prompt: why('What started using it, for which tasks, and is it worth its calls?'),
        alt: null,
      };
    return {
      state,
      label: 'Is it worth it?',
      prompt: why('What is it used for, what does each use cost, and is it worth it?'),
      alt: cut,
    };
  }
  if (state === 'falling') {
    return { state, label: 'Keep it down', prompt: why('What made it fall, and how do we keep it there?'), alt: null };
  }
  if (state === 'flat') {
    return {
      state,
      label: 'Find savings',
      prompt: why(
        calls
          ? 'Which of these calls could go, and what would that save?'
          : 'Where can it cost less with the same results? Give the 3 biggest savings in dollars.',
      ),
      alt: null,
    };
  }
  return {
    state,
    label: 'Ask Claude',
    prompt: `/claudeql:why What do my agents do with ${who}, and is it worth keeping?`,
    alt: null,
  };
}

/** The base of a campaign sentence per kind: what a campaign about this item asks. */
/**
 * The campaign sentences suggested under "What do you want to learn from your agents?", built from the workspace's own
 * data, most pressing first, at most `max`. Each { text, kind, name }: the text goes after /claudeql:campaign.
 * d: { skills, servers, projects, routines } each [{ name, value, before, errors? }] sorted by value or not; watched: names
 * already watched by a campaign (lower case), left out. A failing item comes first; then the top skill, server, project.
 */
export function campaignSuggestions(d = {}, { watched = [], max = 3 } = {}) {
  const seen = new Set(watched.map((n) => String(n).toLowerCase()));
  const top = (list = []) =>
    [...list]
      .filter((x) => x?.name && !seen.has(String(x.name).toLowerCase()) && (Number(x.value) || 0) > 0)
      .sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0) || String(a.name).localeCompare(String(b.name)));
  const out = [];
  const push = (kind, x, text) => {
    if (x && out.length < max && !out.some((o) => o.name === x.name)) out.push({ kind, name: x.name, text });
  };
  const failing = [...(d.routines ?? []), ...(d.servers ?? [])]
    .filter((x) => x?.name && !seen.has(String(x.name).toLowerCase()) && (Number(x.errors) || 0) > 0)
    .sort((a, b) => b.errors - a.errors || String(a.name).localeCompare(String(b.name)))[0];
  if (failing)
    push(
      (d.routines ?? []).includes(failing) ? 'routine' : 'server',
      failing,
      `Ask agents why ${quoted(failing.name)} fails, after each task that used it`,
    );
  const sk = top(d.skills)[0];
  const sv = top(d.servers)[0];
  const pj = top(d.projects)[0];
  const rising = (x) => x && Number(x.before) > 0 && Number(x.value) >= Number(x.before) * 1.1;
  push(
    'skill',
    sk,
    rising(sk)
      ? `Find out why ${quoted(sk.name)} costs more than before`
      : `Measure tokens and time on every ${quoted(sk?.name)} task`,
  );
  push('server', sv, `Ask agents when the ${quoted(sv?.name)} server did not give them what they needed`);
  push('project', pj, `Ask agents in ${quoted(pj?.name)} if they had everything they needed`);
  return out;
}

// ---------- the pieces on the page ----------

/** The Claude mark: a four-point spark (currentColor). */
export const CLAUDE_MARK =
  '<svg class="i cq-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/></svg>';

/**
 * The Claude button: a link that opens Claude Code with `prompt`. One primary per view.
 * opts: { label, prompt, tone: 'primary' (solid accent, default) | 'quiet' (outlined) | 'ghost', size: '' | 'sm' | 'lg',
 * title (defaults to the prompt), id, attrs (extra attribute HTML, already escaped), cls }.
 */
export function claudeButton({
  label,
  prompt,
  tone = 'primary',
  size = '',
  title = '',
  id = '',
  attrs = '',
  cls = '',
} = {}) {
  if (!label || !prompt || LOCAL) return '';
  const c = ['cq-btn', tone && `cq-${tone}`, size && `cq-${size}`, cls].filter(Boolean).join(' ');
  return `<a class="${c}" href="${esc(claudeHref(prompt))}"${id ? ` id="${esc(id)}"` : ''} title="${esc(title || prompt)}"${attrs ? ` ${attrs}` : ''}>${CLAUDE_MARK}<span>${esc(label)}</span></a>`;
}

/**
 * Whether Claude can do nothing here: none of one's computers has agent access (server/access.mjs), which a person can turn off.
 * read(fresh): where the workspace stands (/api/app/start). While it is off it is read anew: the switch may be on since.
 */
export async function agentOff(read) {
  const off = async (fresh) => (await read(fresh))?.steps?.agent === false;
  return (await off(false)) && off(true);
}

/**
 * Wires every Claude prompt box under root: submit (Enter or the button) opens Claude Code with prefix + text.
 * opts.open(href, prompt): how to open (default: location.href = href). opts.onOpen(prompt): after it opened (a page can
 * start watching for what Claude writes). Chips call onOpen too. Safe to call twice. opts.may(): asked first where it is given; false opens nothing.
 */
export function bindClaudeBoxes(
  root,
  {
    open = (href) => {
      globalThis.location.href = href;
    },
    onOpen = () => {},
    may = null,
  } = {},
) {
  for (const f of root?.querySelectorAll?.('form.cq-box') ?? []) {
    if (f.dataset.cqBound) continue;
    f.dataset.cqBound = '1';
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (may && !(await may())) return;
      const prompt = boxPrompt(f.dataset.cqPrefix, f.querySelector('input, textarea')?.value);
      open(claudeHref(prompt), prompt);
      onOpen(prompt);
    });
    for (const a of f.querySelectorAll('[data-cq-chip]'))
      a.addEventListener('click', () => onOpen(decodeURIComponent(a.getAttribute('href').split('?q=')[1] ?? '')));
  }
}
