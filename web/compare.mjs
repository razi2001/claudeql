// What every page writes the same way: a number with its unit, an amount more or less, a name, a figure in a tile, a small line of days.
// Lists are in web/rank.mjs, the filters of a page in web/filter-bar.mjs, how a figure moved in web/story.mjs.
// Plain functions, data in and HTML text out: no document is needed, so each is tested in test/compare.test.mjs.
import { fmtMoney, fmtShort } from './chart.mjs';
import { isOver, rangeWords, toDay } from './period.mjs';

export * from './period.mjs';

/** Text made safe to put in HTML, in an element or an attribute. */
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
/** The text of some HTML, tags taken out and the common entities read back: stripTags('<b>a&amp;b</b>') is 'a&b'. */
export const stripTags = (html) =>
  String(html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|#(\d+));/g, (m, k, n) =>
      n ? String.fromCharCode(Number(n)) : { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k],
    );
/** A count with its noun: plural(1, 'run') is '1 run', plural(1240, 'session') is '1,240 sessions'. */
export const plural = (n, one, many = `${one}s`) => `${Number(n ?? 0).toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ---------- kinds: one colour and one icon per kind of thing, everywhere ----------

/** The colour of each kind of thing on a card (`.lq-t-<it>` in css/liquid.css): what it has in the graph (`.k-<kind>` in style.css). */
export const KIND_TONE = {
  project: 'project',
  skill: 'c2',
  server: 'c3',
  mcp: 'c3',
  person: 'c4',
  routine: 'c5',
  model: 'c6',
};
/** The icon of each kind of thing (names of the app's icon set). */
export const KIND_ICON = {
  project: 'folder',
  skill: 'wand',
  server: 'server',
  mcp: 'server',
  person: 'people',
  routine: 'clock',
  model: 'cpu',
};
/** Whether up is bad, good or neither for a measure or a unit: cost, tokens and failures are bad; volume is none. */
export function upIsOf(measure) {
  const m = String(measure ?? '');
  if (/^(usd|cost|tokens?|fail|failures?|errors?|failed)$/.test(m)) return 'bad';
  if (/^(answers?|good|success|ok)$/.test(m)) return 'good';
  return 'none';
}

// ---------- names: short in lists, whole in titles ----------

/** A skill's name and its plugin: shortSkill('team:log-failures') is { short: 'log-failures', plugin: 'team' }. */
export function shortSkill(name) {
  const n = String(name ?? '');
  const i = n.lastIndexOf(':');
  return i > 0 && i < n.length - 1 ? { short: n.slice(i + 1), plugin: n.slice(0, i) } : { short: n, plugin: '' };
}
/** What of a model costs more than the rest has a name of its own (PRICED_APART in plugin/lib/core.mjs). In words. */
const APART = { 'over-100k': 'prompts over 100K', fast: 'fast mode' };
/** A model without "claude-": 'claude-opus-5-5' is 'opus-5-5', 'claude-haiku-5-5-over-100k' is 'haiku-5-5, prompts over 100K'. */
export function modelName(name) {
  const [, model, apart] = /^claude-(.+?)(?:-(over-100k|fast))?$/.exec(name ?? '') ?? [null, String(name ?? '')];
  return apart ? `${model}, ${APART[apart]}` : model;
}
/**
 * A name people can read: machine names shorten, others stay. 'local_4480daed-1c2b-…' is 'local · 4480da',
 * 'scratch-2026-12-08-5e5640' is 'scratch · 12-08', a bare UUID is its first 6 characters. Put the full name in a title.
 */
export function displayName(name) {
  const n = String(name ?? '');
  const scratch = /^scratch[-_](\d{4})-(\d{2})-(\d{2})/i.exec(n);
  if (scratch) return `scratch · ${scratch[2]}-${scratch[3]}`;
  const pre = /^([a-z][a-z0-9]*)[-_]([0-9a-f]{8})(?:-[0-9a-f]{4}){0,3}(?:-[0-9a-f]{12})?$/i.exec(n);
  if (pre) return `${pre[1]} · ${pre[2].slice(0, 6).toLowerCase()}`;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(n)) return n.slice(0, 6).toLowerCase();
  return n;
}

/**
 * The note a page shows when its newest data is old: "No usage since 9 Dec · 10 days missing, not zero"
 * lastDay: the last day with data (YYYY-MM-DD). Empty when that is today or yesterday, or when there is no day at all.
 * now: today (YYYY-MM-DD, UTC as the server counts days). href: where to check the connections.
 * compact: a small pill "Data to 9 Dec" for a period bar (every page but Home), the full words in its title.
 * period: what lastDay was read for. The figures of a week that is over end with it, whatever came in since: they cannot tell.
 */
export function staleNote(lastDay, { now = toDay(Date.now()), href = '#/team', compact = false, period = null } = {}) {
  if (isOver(period) || !lastDay || !/^\d{4}-\d{2}-\d{2}/.test(lastDay)) return '';
  const gap = Math.round(
    (Date.parse(`${now.slice(0, 10)}T12:00:00Z`) - Date.parse(`${lastDay.slice(0, 10)}T12:00:00Z`)) / 86400000,
  );
  if (!(gap >= 2)) return '';
  const day = rangeWords(lastDay.slice(0, 10), lastDay.slice(0, 10));
  // compact: one small pill for a period bar; the full words are in its title and it opens the connections.
  if (compact) {
    return (
      `<a class="stale-pill" href="${esc(href)}" title="${esc(`No usage since ${day} · ${gap} days missing, not zero. Check connections`)}">` +
      `<span class="stale-dot" aria-hidden="true"></span>Data to ${day}</a>`
    );
  }
  return (
    `<div class="banner warn stale" role="status"><span class="stale-t"><b>No usage since ${day}</b> · ${gap} days missing, not zero</span>` +
    `<a class="btn small" href="${esc(href)}">Check connections</a></div>`
  );
}

// ---------- numbers with their unit ----------

/**
 * A number as a page shows it, short and always with its unit. unit:
 * usd ($1,240 · $12.40 · <$0.01), tokens (2.8M), count (1,240 · 12.4K), minutes (45 min · 3.2 h · 274 h), seconds (40 s · 3 min · 1.5 h),
 * rate (a share from 0 to 1: 42%), pct (already a percent: 42%).
 */
export function fmt(v, unit = 'count') {
  if (v == null || Number.isNaN(v)) return '–';
  const hours = (h) =>
    `${Math.abs(h) >= 9.95 && Math.abs(h) < 10000 ? Math.round(h).toLocaleString('en-US') : fmtShort(h)} h`;
  if (unit === 'usd') return fmtMoney(v);
  if (unit === 'tokens') return fmtShort(v);
  if (unit === 'minutes') return Math.abs(v) >= 90 ? hours(v / 60) : `${Math.round(v)} min`;
  if (unit === 'seconds')
    return Math.abs(v) >= 5400
      ? hours(v / 3600)
      : Math.abs(v) >= 90
        ? `${Math.round(v / 60)} min`
        : `${Math.round(v)} s`;
  if (unit === 'rate') return `${Math.round(v * 100)}%`;
  if (unit === 'pct') return `${Math.round(v)}%`;
  return Math.abs(v) < 10000 ? Math.round(v).toLocaleString('en-US') : fmtShort(v);
}
/** The same number written in full, for a tooltip or a title: $1,240.37 · 2,841,220 tokens · 3 h 12 min · 41.7%. */
export function fmtExact(v, unit = 'count') {
  if (v == null || Number.isNaN(v)) return '–';
  const n = (x, d = 0) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (unit === 'usd') return `${v < 0 ? '-' : ''}$${n(Math.abs(v), 2)}`;
  if (unit === 'tokens') return `${n(Math.round(v))} tokens`;
  if (unit === 'minutes' || unit === 'seconds') {
    const s = Math.round(unit === 'minutes' ? v * 60 : v);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h} h ${m} min` : m ? `${m} min${s % 60 && m < 10 ? ` ${s % 60} s` : ''}` : `${s} s`;
  }
  if (unit === 'rate') return `${n(v * 100, 1)}%`;
  if (unit === 'pct') return `${n(v, 1)}%`;
  return n(Math.round(v * 100) / 100, Number.isInteger(v) ? 0 : 2);
}

// ---------- a change ----------

/** The amount of a change with its sign: +$120, −3. */
export const signed = (v, unit) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v), unit)}`;

// ---------- a sparkline ----------

/**
 * A small line of values over time, with a dot where it ends. It stretches to the width of its box (CSS sets its size).
 * label: what it shows, for people who cannot see it. Empty when there are fewer than 2 steps.
 * A null value is a step with no data: the line breaks there (a faint dotted bridge spans the gap), it never drops to 0.
 */
export function sparkSvg(values, { label = '' } = {}) {
  const [w, h] = [120, 32];
  const v = (values ?? []).map((x) => (x == null || Number.isNaN(Number(x)) ? null : Math.max(0, Number(x))));
  const known = v.filter((x) => x != null);
  if (v.length < 2 || !known.length) return '';
  const max = Math.max(...known) || 1;
  const x = (i) => ((i / (v.length - 1)) * (w - 4) + 2).toFixed(1);
  const y = (val) => (h - 3 - (val / max) * (h - 6)).toFixed(1);
  // The runs of steps with data, each drawn on its own; a single step is a dot.
  const pieces = [];
  v.forEach((val, i) => {
    if (val == null) return;
    const p = pieces.at(-1);
    if (p && p.at(-1).i === i - 1) p.push({ i, val });
    else pieces.push([{ i, val }]);
  });
  const at = (s) => `${x(s.i)},${y(s.val)}`;
  const line = pieces.map((p) => `M${p.map(at).join('L')}${p.length === 1 ? 'h.01' : ''}`).join('');
  const gaps = pieces
    .slice(1)
    .map((p, k) => `M${at(pieces[k].at(-1))}L${at(p[0])}`)
    .join('');
  const aria = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return (
    `<svg class="spk" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" ${aria}>` +
    (gaps ? `<path class="spk-gap" d="${gaps}" vector-effect="non-scaling-stroke"/>` : '') +
    `<path class="spk-l" d="${line}" vector-effect="non-scaling-stroke"/>` +
    `<path class="spk-dot" d="M${at(pieces.at(-1).at(-1))}h.01" vector-effect="non-scaling-stroke"/></svg>`
  );
}

// ---------- the KPI tile ----------

/**
 * One figure that matters, with one line under it. label and hint are text (escaped here); sub is HTML (escape what you pass).
 */
export const kpi = ({ label, now, unit = 'count', hint = '', sub = '' } = {}) =>
  `<div class="kpi"${hint ? ` title="${esc(hint)}"` : ''}><span class="kpi-label">${esc(label)}</span>` +
  `<span class="kpi-v num" title="${esc(fmtExact(now, unit))}">${fmt(now, unit)}</span><span class="kpi-sub">${sub}</span></div>`;

// ---------- loading: grey shapes like the page that comes ----------

/** Grey rows where a list will stand, shown only after 150ms: a fast page never flashes them. */
export function skeleton(rows = 8) {
  const row = `<div class="skel-row">${['name', 'num', 'num', 'chip'].map((x) => `<span class="sk sk-${x}"></span>`).join('')}</div>`;
  return `<div class="skel" role="status" aria-live="polite"><span class="sr-only">Loading</span>${row.repeat(rows)}</div>`;
}
