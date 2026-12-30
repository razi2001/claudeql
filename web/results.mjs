// What a view shows of the campaigns that belong to it: one card per campaign, one compact row per item.
// Also the small words a view's blocks need: the unit of a number, and a row's share of a list.
// Plain functions that return HTML or words; the page gives its own helpers, so they can be tested without one.
import { statusLine } from './analysis.mjs';
import { stateWord } from './campaign-words.mjs';
import { fmt, plural } from './compare.mjs';

/** A count in words, where a bare number would not say what it counts: [one, many] by measure. */
const UNIT_WORDS = {
  errors: ['failed call', 'failed calls'],
  tool_calls: ['tool call', 'tool calls'],
  edits: ['file edited', 'files edited'],
  commands: ['command', 'commands'],
  sessions: ['session', 'sessions'],
  uses: ['use', 'uses'],
  runs: ['run', 'runs'],
  turns: ['prompt', 'prompts'],
  subagents: ['sub-agent', 'sub-agents'],
  tokens: ['token', 'tokens'],
  input: ['input token', 'input tokens'],
  output: ['output token', 'output tokens'],
  cache_read: ['cache read token', 'cache read tokens'],
  cache_write: ['cache write token', 'cache write tokens'],
};
/** The words after a number tile's figure. Cost and time already say their unit. */
export const unitWords = (measure, n) => {
  const w = UNIT_WORDS[measure];
  return w ? w[n === 1 ? 0 : 1] : '';
};

const runs = (n) => `${n} ${n === 1 ? 'task' : 'tasks'}`;

/** A yes/no question in one line: the count of each answer, the larger first. A tie puts the good answer first. */
export function ynCounts(it) {
  const yesFirst = it.yes === it.no ? it.good !== 'no' : it.yes > it.no;
  const parts = [`Yes ${it.yes}`, `No ${it.no}`];
  return (yesFirst ? parts : parts.reverse()).join(' · ');
}

/** A measure in one line, its typical task first: "12.4M · 18 tasks". A flag, like a stopped run, is a share. fmtVal(value, item): the page's formatter. */
export function measureWords(it, fmtVal) {
  if (it.flag) return `${Math.round((it.avg ?? 0) * 100)}% · ${runs(it.n)}`;
  return `${fmtVal(it.median, it)} · ${runs(it.n)}`;
}

/** Where a campaign of a view stands. One that Claude read is still live, done or off. */
const standing = (c, tz) => {
  const s = c.status;
  if (s.state !== 'analyzed') return statusLine(s, tz);
  const done = !c.active && s.goal > 0 && s.collected >= s.goal;
  return `${stateWord({ active: c.active, says: { done }, status: s })} · ${plural(s.collected, 'task')}`;
};

/** Has this campaign anything to show: a run counted or a question answered. collected is the goal's count: with questions it leaves out the runs that were only measured. */
export const hasResults = (c) => c.status.runs > 0 || c.status.collected > 0 || c.status.answers > 0;

/**
 * One campaign on a view: its name, where it stands, then a row per item with its headline at the right.
 * c: { id, name, status, items } as the board route returns it. h: { esc, fmtVal } from the page; tz for the dates of the status line.
 * A campaign that was never turned on gets a Turn on button; one with nothing collected shows no rows.
 */
export function campaignCard(c, h) {
  const { esc } = h;
  const row = (it) => {
    const tag = `<span class="cchip ${it.type === 'measure' ? 'measure' : 'question'}">${it.type === 'measure' ? 'Measured' : 'Question'}</span>`;
    const text = `<a class="vc-text" href="#/i/${encodeURIComponent(it.id)}">${esc(it.text)}</a>`;
    if (it.type === 'measure')
      return `<div class="vc-row">${tag}${text}<b class="vc-fig num">${it.n ? esc(measureWords(it, h.fmtVal)) : '–'}</b></div>`;
    if (!it.answers) return `<div class="vc-row">${tag}${text}<b class="vc-fig num">–</b></div>`;
    if (it.kind === 'yes_no') {
      return `<div class="vc-row">${tag}${text}<b class="vc-fig num">${ynCounts(it)}</b>${it.reasons.length ? `<div class="vc-under">${it.reasons.map((r) => `<div class="yn-row"><span class="yn ${r.good ? 'yes' : 'no'}">${r.answer === 'yes' ? 'Yes' : 'No'}</span><span class="yn-reason">${esc(r.reason)}</span></div>`).join('')}</div>` : ''}</div>`;
    }
    return `<div class="vc-row">${tag}${text}<span class="vc-fig">${it.themes.map((t) => `<span class="cchip">${esc(t.label)}<b class="num">${t.count}</b></span>`).join('')}</span>${it.latest.length ? `<div class="vc-under">${it.latest.map((a) => `<div class="vc-said">“${esc(a.text)}”</div>`).join('')}</div>` : ''}</div>`;
  };
  return `<section class="wcard vc">
    <div class="vc-head"><a class="wcard-title" href="#/c/${encodeURIComponent(c.id)}">${esc(c.name)}</a><span class="faint vc-status">${esc(standing(c, h.tz))}</span>${c.status.state === 'draft' ? `<button type="button" class="btn primary" data-deploy="${esc(c.id)}">Turn on</button>` : ''}</div>
    ${hasResults(c) && c.items.length ? `<div class="vc-rows">${c.items.map(row).join('')}</div>` : ''}</section>`;
}

/** The campaigns of a view, under its blocks. Nothing when it has none. */
export const campaignsSection = (list, h) =>
  list?.length
    ? `<div class="sec"><h2>Campaigns</h2></div><div class="vc-list">${list.map((c) => campaignCard(c, h)).join('')}</div>`
    : '';

/** The unit a measure is written in, as compare.mjs names it. */
const measureUnit = (metric) => (metric === 'tokens' ? 'tokens' : metric === 'minutes' ? 'minutes' : 'count');

/** A bar of two parts that add up: the first in the good tone, the second in the bad one. a, b: counts. */
export function splitBar(a, b, label, { tones = ['good', 'bad'] } = {}) {
  const t = a + b;
  if (!t) return '';
  const w = (a / t) * 100;
  return (
    `<svg class="cp-split" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${label.replace(/"/g, '&quot;')}">` +
    `<rect class="cp-${tones[0]}" width="${w.toFixed(2)}" height="10"/><rect class="cp-${tones[1]}" x="${w.toFixed(2)}" width="${(100 - w).toFixed(2)}" height="10"/></svg>`
  );
}

/** Measures that count things that are mostly none: their median is often 0, so the average says more. */
const SPARSE = new Set(['errors', 'retries', 'interrupts']);
/** Short words written in capitals inside a theme's name: "Slow ci" reads "Slow CI". */
const CAPS = new Set([
  'ci',
  'cd',
  'pr',
  'prs',
  'api',
  'apis',
  'mcp',
  'ui',
  'ux',
  'url',
  'urls',
  'sql',
  'cli',
  'sdk',
  'json',
  'csv',
  'html',
  'css',
  'jwt',
  'sso',
  'aws',
  'gcp',
  'db',
  'qa',
  'llm',
  'ai',
  'ssh',
  'dns',
  'vpn',
  'oauth',
]);
/** A theme's name as a page writes it: known short words in capitals ("Ci" too, as the server writes a theme's first letter), the rest as it is. */
export const themeLabel = (label) =>
  String(label ?? '').replace(/\b[a-z]+\b/gi, (w) =>
    CAPS.has(w.toLowerCase())
      ? w.toLowerCase() === 'prs'
        ? 'PRs'
        : w.toLowerCase() === 'apis'
          ? 'APIs'
          : w.toLowerCase() === 'urls'
            ? 'URLs'
            : w.toLowerCase() === 'oauth'
              ? 'OAuth'
              : w.toUpperCase()
      : w,
  );

const oneDecimal = (v) =>
  v == null ? '–' : (Math.round(v * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });

/** Over the measures of a campaign: that a figure is of the task in the middle, and of how many tasks. */
export const measuredIn = (n) =>
  n > 1 ? `Typical task, of ${n.toLocaleString('en-US')} measured` : 'Measured in 1 task';
/** The figure of a measure beside its name, which mostly says the unit already: "Tool calls per task", "526". */
export const measuredText = (it) => {
  const { text, unitWord } = figureOf(it);
  return unitWord && !String(it.text).toLowerCase().includes(unitWord) ? `${text} ${unitWord}` : text;
};
/**
 * The typical task of a measure: { value, n, text, unitWord }, "11.5M" and "tokens". A flag (the person stopped the agent) is the share of the
 * tasks. A count that is mostly 0 has a median of 0, which says nothing: its average speaks.
 */
export function figureOf(it) {
  const d = it.data ?? {};
  const n = d.n ?? 0;
  if (it.flag) return { value: d.avg ?? null, n, text: fmt(d.avg, 'rate'), unitWord: 'of tasks' };
  const unit = measureUnit(it.metric);
  if ((SPARSE.has(it.metric) || unit === 'count') && d.median === 0 && d.avg != null)
    return { value: d.avg, n, text: oneDecimal(d.avg), unitWord: 'on average' };
  const unitWord = unit === 'minutes' ? '' : unitWords(it.metric, d.median === 1 ? 1 : 2);
  return { value: d.median ?? null, n, text: fmt(d.median, unit), unitWord };
}
