// The cards of a view: a block and its data in, a card out. What its figure is and what it was, where it leads on Home, its rows,
// its drops, its miniature for the gallery, and what it is called. What the editor of a card offers is in web/card-choices.mjs.
// Plain functions, no document: tested in test/cards.test.mjs. web/views.mjs holds the pages, web/css/views.css the look.
import { esc, fmt, fmtExact, vsWords, rangeWords, plural, KIND_TONE } from './compare.mjs';
import { PERIODS, choiceName, linkParams, monthOf, offered, periodName, weekOf } from './period.mjs';
import { headFigure } from './surfaces.mjs';
import { moveWords } from './story.mjs';
import { timeSpec, lastData, fmtDay, fmtHourLong } from './chart.mjs';
import { parseShow, DIMENSIONS, MEASURES } from './show.mjs';
import { BLOCKS, MAX_TITLE, WIDTHS } from './boards.mjs';
import { hrefOf, labelOf, withoutWords } from './world.mjs';
import { exploreHref } from './routes.mjs';
import { ynCounts, splitBar, unitWords, themeLabel } from './results.mjs';
import { weekBars } from './week-bars.mjs';

// ---------- what a block says ----------

/** The kind of thing each split of a SHOW line is on Home. */
const DIM_KIND = {
  project: 'project',
  model: 'model',
  skill: 'skill',
  mcp: 'server',
  routine: 'routine',
  person: 'person',
};
/** Figures where a rise is the bad way: what is spent, and what failed. A rise in runs or in time is neither good nor bad. */
const UP_IS_BAD = new Set(['cost', 'tokens', 'input', 'output', 'cache_read', 'cache_write', 'errors']);
/** The splits whose rows add up to the whole. Skills run inside each other, and work with no skill or routine is in no row. */
const ADDS = new Set(['project', 'model', 'person', 'mcp']);

/** A line read, or null when it does not read. */
export const readLine = (ql) => {
  try {
    return parseShow(ql);
  } catch {
    return null;
  }
};
export const unitOf = (unit) => (['usd', 'tokens', 'minutes', 'seconds'].includes(unit) ? unit : 'count');
export const upIsOf = (measure) => (UP_IS_BAD.has(measure) ? 'bad' : 'none');
export const isTime = (d) => Boolean(DIMENSIONS[d]?.time);
const thingDim = (q) => q?.by.find((d) => !isTime(d)) ?? null;
const sumOf = (rows, key) => rows.reduce((a, r) => a + (r[key] ?? 0), 0);

/** A row's name as a person reads it: a skill without its plugin, a model without "claude-", a day as "3 Dec". */
export function nameOf(value, dim) {
  if (value == null || value === '') return '–';
  if (dim === 'hour') return fmtHourLong(value);
  if (isTime(dim)) return fmtDay(value);
  return DIM_KIND[dim] ? labelOf(DIM_KIND[dim], value) : String(value);
}

/** The value a filter pins to one thing, or null: a wildcard names many. */
const pinned = (q, f) => {
  const w = q.where.filter((x) => x.f === f);
  return w.length === 1 && !w[0].v.includes('*') ? w[0].v : null;
};
const HOME = {
  at: 'home',
  kind: 'project',
  name: null,
  project: null,
  show: 'cost',
  list: false,
  sort: 'now',
  dir: null,
  days: 0,
};
/** Home has weeks, months and the periods of the menu, and opens last week for a card of 7 days; a view of today opens it on the period it had. */
const homeDays = (days) => (weekOf(days) || monthOf(days) || days === 7 || PERIODS.includes(days) ? days : 0);
/** The period of a card: the days its own line says (LAST 7 days), else the period of its page. */
export const timeOf = (b, page) => readLine(b.ql)?.days ?? page ?? b.data?.days;

/** Where a card leads: the place of Home that shows the same thing. people: [{ id, name }], for a person's page. */
export function placeOf(b, days = 30, people = []) {
  if (b.type === 'text') return '';
  if (b.type === 'answers') return `#/c/${encodeURIComponent(b.campaign ?? '')}`;
  const q = readLine(b.ql);
  if (!q) return '';
  const project = pinned(q, 'project');
  const dim = thingDim(q);
  const s = { ...HOME, days: homeDays(q.days ?? days), show: q.measures[0] === 'errors' ? 'failures' : 'cost' };
  const one = ['skill', 'mcp', 'model', 'routine'].find((f) => pinned(q, f));
  if (one) return hrefOf(s, { at: 'thing', kind: DIM_KIND[one], name: pinned(q, one), project, show: 'cost' });
  if (q.where.some((w) => w.f === 'person' && pinned(q, 'person')))
    return personHref(pinned(q, 'person'), s.days, people);
  if (dim === 'person')
    return project ? hrefOf(s, { at: 'project', project, show: 'people' }) : hrefOf(s, { show: 'people' });
  if (dim && dim !== 'project') return hrefOf(s, { at: 'kind', kind: DIM_KIND[dim], project });
  if (['sessions', 'turns', 'runs'].includes(q.measures[0]) && !dim)
    return exploreHref('sessions', { project, ...(s.days ? linkParams(s.days) : {}) });
  return project ? hrefOf(s, { at: 'project', project }) : hrefOf(s);
}
const personHref = (name, days, people) => {
  const p = people.find((x) => x.name === name || x.id === name);
  return p
    ? hrefOf({ ...HOME, days }, { at: 'thing', kind: 'person', name: p.id })
    : hrefOf({ ...HOME, days }, { show: 'people' });
};
/** Where one row leads: the thing it names, inside the project the line is narrowed to. '' when it leads nowhere. */
export function rowHref(value, dim, q, days = 30, people = []) {
  if (value == null || value === '' || !DIM_KIND[dim]) return '';
  const s = { ...HOME, days: homeDays(q?.days ?? days) };
  if (dim === 'person') return people.some((p) => p.name === value) ? personHref(value, s.days, people) : '';
  if (dim === 'project')
    return hrefOf(s, { at: 'project', project: value, show: q?.measures[0] === 'errors' ? 'failures' : 'cost' });
  return hrefOf(s, { at: 'thing', kind: DIM_KIND[dim], name: value, project: q ? pinned(q, 'project') : null });
}

const DAY = 86400000;
/** Days since a day (YYYY-MM-DD). */
export const ageOf = (day, now = Date.now()) =>
  day
    ? Math.round(
        (Date.parse(`${new Date(now).toISOString().slice(0, 10)}T12:00:00Z`) -
          Date.parse(`${day.slice(0, 10)}T12:00:00Z`)) /
          DAY,
      )
    : 0;

/** The last day there is data for: the workspace's own (board.lastDay), else that of its lines and of its numbers; null when neither is known. */
export function lastDayOf(board) {
  if (board.lastDay) return board.lastDay;
  let last = null;
  const scan = (columns, rows) => {
    const t = columns?.find((c) => c.type === 'split' && c.time && c.key !== 'week');
    if (!t) return;
    const ms = columns.filter((c) => c.type === 'measure');
    for (const r of rows ?? []) {
      const d = String(r[t.key] ?? '').slice(0, 10);
      if (d > (last ?? '') && ms.some((m) => r[m.key] > 0)) last = d;
    }
  };
  for (const x of [...(board.blocks ?? []), ...(board.brief?.slides ?? [])]) {
    scan(x.data?.columns, x.data?.rows);
    scan(x.trend?.data?.columns, x.trend?.data?.rows);
    // The period before counts too: a period with no data at all still knows when data stopped.
    if (x.beforeData) scan(x.data?.columns, x.beforeData.rows);
    if (x.trend?.before) scan(x.trend.data?.columns, x.trend.before.rows);
  }
  return last;
}

/**
 * The one figure of a block, now and in the period before: { label, key, unit, upIs, now, before, missing } or null when it has
 * none that is true (a list cut by TOP, skills that run inside each other). missing: the last day with data, when data stopped
 * before the period began: nothing came in, which is not zero.
 */
export function figureOf(b, last = null) {
  if (b.error || !b.data || ['table', 'text', 'answers'].includes(b.type)) return null;
  const m = b.data.columns.find((c) => c.type === 'measure');
  const splits = b.data.columns.filter((c) => c.type === 'split');
  if (!m) return null;
  let before = b.noBefore ? null : (b.before ?? null);
  if (b.type !== 'number') {
    const top = readLine(b.ql)?.top ?? null;
    const other = splits.filter((c) => !c.time);
    const cut =
      other.length &&
      ((top && b.data.rows.length >= top) || splits.some((c) => c.time)) &&
      !(other.length === 1 && splits.length === 1 && !(top && b.data.rows.length >= top));
    if (
      splits.length > 2 ||
      other.length > 1 ||
      cut ||
      other.some((c) => !ADDS.has(c.key) && !['uses', 'runs'].includes(m.key))
    )
      return null;
    before = b.beforeData ? sumOf(b.beforeData.rows, m.key) : null;
  }
  // A session that lasted two days is in both of them: the days do not add up to the sessions. The answer's own total does.
  const once = m.key === 'sessions' && splits.some((c) => c.time);
  if (once && b.data.total == null) return null;
  if (once) before = b.noBefore ? null : (b.beforeData?.total ?? null);
  // A split by week starts on a Monday, before the period does: its weeks add up to more than the period. The total is the period's.
  const whole = splits.some((c) => c.time) && b.data.total != null;
  if (whole && !once && b.beforeData) before = b.beforeData.total ?? before;
  const now = whole ? b.data.total : sumOf(b.data.rows, m.key);
  return {
    label: m.label,
    key: m.key,
    unit: unitOf(m.unit),
    upIs: upIsOf(m.key),
    now,
    before,
    days: b.data.days,
    ...(m.key === 'cost' && !now && b.data.unpriced?.length ? { priced: false } : {}),
    missing: !now && last && ageOf(last) >= Math.max(2, b.data.days) ? last : null,
  };
}

/**
 * Which cards of a view say their sum beside the title, true or false for each: a sum that another card says stands there once. A number says it before a
 * list does, and of two lists the first one.
 */
export function sumsOnce(blocks) {
  const of = (b) => {
    const f = figureOf(b);
    return f && JSON.stringify([f.key, readLine(b.ql)?.where, f.days]);
  };
  const said = new Set(blocks.filter((b) => b.type === 'number').map(of));
  return blocks.map((b) => {
    const sum = b.type === 'number' ? null : of(b);
    if (!sum) return true;
    const first = !said.has(sum);
    said.add(sum);
    return first;
  });
}

/** The rows of a list, now and before, biggest first: [{ value, name, now, before }]; whole: whether every row is there. */
export function rowsOf(b) {
  const split = b.data.columns.find((c) => c.type === 'split');
  const m = b.data.columns.find((c) => c.type === 'measure');
  const was = new Map();
  for (const r of b.beforeData?.rows ?? []) was.set(r[split.key], (was.get(r[split.key]) ?? 0) + (r[m.key] ?? 0));
  const top = readLine(b.ql)?.top ?? null;
  const whole = !(top && b.data.rows.length >= top);
  const now = new Map(b.data.rows.map((r) => [r[split.key], r[m.key] ?? 0]));
  const free = new Set(
    m.key === 'cost' ? b.data.rows.filter((r) => r.priced === false && !(r.cost > 0)).map((r) => r[split.key]) : [],
  );
  // A list cut by TOP cannot say a row is gone: it may only have left the top.
  const keys = [...new Set([...now.keys(), ...(whole ? was.keys() : [])])];
  return {
    dim: split.key,
    m,
    whole,
    rows: keys
      .map((value) => ({
        value,
        name: nameOf(value, split.key),
        now: now.get(value) ?? 0,
        before: b.beforeData ? (was.get(value) ?? 0) : null,
        ...(free.has(value) ? { priced: false } : {}),
      }))
      .filter((r) => r.now > 0 || r.before > 0 || r.priced === false)
      .sort((x, y) => y.now - x.now || (y.before ?? 0) - (x.before ?? 0)),
  };
}

// ---------- a card as HTML ----------

/** What a figure was, in the words of the note: "+$794 was $3,806", "About the same, was $3,806"; '' when nothing is known of it. */
const changeHtml = (f) => {
  if (f.before == null) return '';
  const { change, was } = headFigure(f.now, f.before, f.unit);
  return `${change ? `<span class="vw-chg num">${esc(change.text)}</span> ` : ''}${was ? `<span class="vw-was num">${esc(was)}</span>` : ''}`;
};
/**
 * How each thing of a list moved, as every other list says it: (name) => the dollars more or less, or 0. tell(project) is what the app knows of the
 * weeks (rank.mjs evolutionIn). Only what a thing cost, in the period of the page: of anything else a list says no change.
 */
function movesOf(b, { days, tell }) {
  const q = readLine(b.ql);
  const dim = thingDim(q);
  if (!tell || !q || q.measures[0] !== 'cost' || !DIM_KIND[dim] || timeOf(b, days) !== days) return () => 0;
  if (!q.where.every((w) => w.f === 'project') || (q.where.length && !pinned(q, 'project'))) return () => 0;
  const told = tell(q.where.length ? pinned(q, 'project') : null);
  return (name) => told?.(DIM_KIND[dim], name)?.delta ?? 0;
}

/** "No data in this period", what the period before held, and a longer period to try. */
function noneHtml(b, quiet = false) {
  const m = b.data.columns.find((c) => c.type === 'measure');
  const was = b.type === 'number' ? (b.before ?? 0) : sumOf(b.beforeData?.rows ?? [], m.key);
  const longer = offered().find((d) => d > b.data.days);
  const own = readLine(b.ql)?.days;
  return (
    `<div class="vw-none"><b>Nothing in this period</b>${was > 0 ? `<span class="num">${esc(fmt(was, unitOf(m.unit)))} in ${esc(vsWords(b.data.days).replace(/^vs /, ''))}</span>` : ''}` +
    `${longer && !own && !quiet ? `<button type="button" class="btn small" data-vw-days="${longer}">See ${choiceName(longer)}</button>` : ''}</div>`
  );
}

const errorHtml = (b) =>
  `<div class="vw-err" role="alert"><b>${b.type === 'answers' ? 'Nothing to show' : 'This card could not be read'}</b><span>${esc(b.error)}</span></div>`;

/** Whether a cell is a cost nobody knows: its model has no price. */
const noPriceIn = (r, c) => c.key === 'cost' && r.priced === false && !(r.cost > 0);
const valueOf = (r, c) => (noPriceIn(r, c) ? 'no price' : fmt(r[c.key], unitOf(c.unit)));

/** One row of a ranked list: name, how it moved, the figure, and its bar. What it was stands in the title of the figure. */
function rowHtml(r, max, { dim, q, unit, days, people, move }) {
  const href = rowHref(r.value, dim, q, days, people);
  const inner = `<span class="ellipsis">${esc(r.name)}</span>`;
  const name = href
    ? `<a class="vw-row-n" href="${esc(href)}" title="${esc(r.value)}">${inner}</a>`
    : `<span class="vw-row-n" title="${esc(r.value)}">${inner}</span>`;
  const free = r.priced === false;
  const exact = `${fmtExact(r.now, unit)}${r.before > 0 ? `, was ${fmtExact(r.before, unit)}` : ''}`;
  const moved = free ? 0 : move(r.value);
  const chg = moved ? moveWords(moved) : '';
  return (
    `<li class="vw-row">${name}${chg ? `<span class="vw-chg num">${esc(chg)}</span>` : ''}<b class="num" title="${esc(free ? 'ClaudeQL has no price for it' : exact)}">${free ? 'no price' : esc(fmt(r.now, unit))}</b>` +
    `<svg class="vw-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="t" width="100" height="4"/><rect class="v" width="${((r.now / max) * 100).toFixed(2)}" height="4"/></svg></li>`
  );
}
/** Rows a card shows; the rest open under "Show all". */
export const ROWS = 5;
/** whole: every row there is; a card cut to its top says how many it holds, not "all". */
function foldHtml(all, whole = true) {
  const cut = all.length > ROWS + 1 ? ROWS : all.length;
  return (
    `<ol class="vw-rows">${all.slice(0, cut).join('')}</ol>` +
    (all.length > cut
      ? `<details class="vw-more"><summary><span class="a">${whole ? 'Show all' : 'Show'} ${all.length}</span><span class="z">Show the first ${ROWS}</span></summary><ol class="vw-rows" start="${cut + 1}">${all.slice(cut).join('')}</ol></details>`
      : '')
  );
}
function listHtml(b, { days, people, tell }) {
  const q = readLine(b.ql);
  const { rows, dim, m, whole } = rowsOf(b);
  const live = rows.filter((r) => r.now > 0 || r.priced === false); // what is gone is in the figure of the card, not in a list of what there is
  const max = Math.max(1e-9, ...live.map((r) => r.now));
  const o = { dim, q, unit: unitOf(m.unit), days: b.data.days ?? days, people, move: movesOf(b, { days, tell }) };
  return foldHtml(
    live.map((r) => rowHtml(r, max, o)),
    whole,
  );
}
/** Bars that are not one figure of one split (two splits, several figures): each row in words, by its first figure. */
function plainListHtml(b, { days, people }) {
  const q = readLine(b.ql);
  const splits = b.data.columns.filter((c) => c.type === 'split');
  const ms = b.data.columns.filter((c) => c.type === 'measure');
  const max = Math.max(1e-9, ...b.data.rows.map((r) => r[ms[0].key] ?? 0));
  const all = b.data.rows.map((r) => {
    const href = rowHref(r[splits[0].key], splits[0].key, q, days, people);
    const name = `<span class="ellipsis">${esc(splits.map((c) => nameOf(r[c.key], c.key)).join(' · '))}</span>`;
    return (
      `<li class="vw-row">${href ? `<a class="vw-row-n" href="${esc(href)}">${name}</a>` : `<span class="vw-row-n">${name}</span>`}<b class="num">${esc(ms.map((m) => valueOf(r, m)).join(' · '))}</b>` +
      `<svg class="vw-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="t" width="100" height="4"/><rect class="v" width="${(((r[ms[0].key] ?? 0) / max) * 100).toFixed(2)}" height="4"/></svg></li>`
    );
  });
  return foldHtml(all, !(q?.top && b.data.rows.length >= q.top));
}

/** A table of a card: this many rows and columns, the rest behind a button (installCards() of web/views.mjs opens them). */
export const TABLE_ROWS = 6;
const TABLE_COLS = 6;
function tableHtml(b, { days, people }) {
  const { columns, rows } = b.data;
  const q = readLine(b.ql);
  const first = columns.find((c) => c.type === 'split');
  const cut = rows.length > TABLE_ROWS + 2;
  const wide = columns.length > TABLE_COLS;
  const xc = (j) => (wide && j >= TABLE_COLS ? ' vw-xc' : '');
  const cell = (r, c, j) => {
    if (c.type === 'measure')
      return `<td class="r num${xc(j)}" title="${esc(noPriceIn(r, c) ? 'ClaudeQL has no price for it' : fmtExact(r[c.key], unitOf(c.unit)))}">${esc(valueOf(r, c))}</td>`;
    const href = c === first ? rowHref(r[c.key], c.key, q, days, people) : '';
    const name = esc(nameOf(r[c.key], c.key));
    return `<td class="vw-td-n${xc(j)}" title="${esc(r[c.key] ?? '')}">${href ? `<a href="${esc(href)}">${name}</a>` : name}</td>`;
  };
  const more = [
    cut
      ? `<button type="button" class="vw-morebtn" data-vw-more="rows" data-n="${rows.length}" aria-expanded="false">Show all ${rows.length} rows</button>`
      : '',
    wide
      ? `<button type="button" class="vw-morebtn" data-vw-more="cols" data-n="${columns.length}" aria-expanded="false">Show all ${columns.length} columns</button>`
      : '',
  ].join('');
  return (
    `<div class="vw-tblw"><div class="vw-tblx" tabindex="0" role="region" aria-label="${esc(b.title || 'Table')}"><table class="vw-tbl"><thead><tr>${columns.map((c, j) => `<th scope="col" class="${c.type === 'measure' ? 'r' : ''}${xc(j)}">${esc(c.label)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r, i) => `<tr${cut && i >= TABLE_ROWS ? ' class="vw-xr"' : ''}>${columns.map((c, j) => cell(r, c, j)).join('')}</tr>`).join('')}</tbody></table></div>${more ? `<div class="vw-mores">${more}</div>` : ''}</div>`
  );
}

/** What agents said in a campaign: a yes/no question as its counts and their share, an open one as its themes, a measure as its middle. */
function answersHtml(b, { fmtVal }) {
  const c = b.answers;
  const rows = c.items
    .filter((x) => (x.type === 'question' ? x.answers > 0 : x.n > 0))
    .sort((x, y) => (x.type === 'question' ? 0 : 1) - (y.type === 'question' ? 0 : 1));
  if (!rows.length)
    return `<div class="vw-none"><b>No answers yet</b><span>${c.active ? 'Agents are asked at the end of a task.' : 'This campaign is off.'}</span></div>`;
  const name = (x) => `<a class="vw-q" href="#/i/${encodeURIComponent(x.id)}">${esc(x.text)}</a>`;
  return `<div class="vw-qs">${rows
    .slice(0, 3)
    .map((x) => {
      if (x.type === 'measure')
        return `<div class="vw-qi">${name(x)}<p class="vw-qv"><b class="num">${esc(x.flag ? `${Math.round((x.avg ?? 0) * 100)}%` : fmtVal(x.median, x))}</b> <span>${x.flag ? `of ${plural(x.n, 'task')}` : `the middle of ${plural(x.n, 'task')}`}</span></p></div>`;
      if (x.kind === 'yes_no') {
        const good = x.good === 'no' ? x.no : x.yes;
        const badN = x.yes + x.no - good;
        return `<div class="vw-qi">${name(x)}${splitBar(good, badN, `Yes ${x.yes}, no ${x.no}`)}<p class="vw-qv num">${esc(ynCounts(x))}</p></div>`;
      }
      const max = Math.max(1, ...x.themes.map((t) => t.count));
      return `<div class="vw-qi">${name(x)}<ol class="vw-rows">${x.themes.map((t) => `<li class="vw-row"><span class="vw-row-n"><span class="ellipsis">${esc(themeLabel(t.label))}</span></span><b class="num">${t.count}</b><svg class="vw-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="t" width="100" height="4"/><rect class="v" width="${((t.count / max) * 100).toFixed(2)}" height="4"/></svg></li>`).join('')}</ol>${!x.themes.length && x.latest[0] ? `<p class="vw-said">“${esc(x.latest[0].text)}”</p>` : ''}</div>`;
    })
    .join('')}</div>`;
}

/**
 * The items of a drops card, at most `most`: the biggest by name, the rest as one grey "N more".
 * Each one: { key, label, area, back (its area before), text, chg, href, say, tone, more }.
 */
export function dropItems(b, most = 6, { days = 30, people = [], tell = null } = {}) {
  const { rows, dim, m, whole } = rowsOf(b);
  const q = readLine(b.ql);
  const unit = unitOf(m.unit);
  const move = movesOf(b, { days, tell });
  const live = rows.filter((r) => r.now > 0);
  const show = live.length <= most ? live : live.slice(0, Math.max(1, most - 1));
  const item = (r) => {
    const moved = move(r.value);
    const chg = moved ? moveWords(moved) : '';
    return {
      key: `${dim}:${r.value}`,
      label: r.name,
      area: r.now,
      back: moved && r.now > moved ? r.now - moved : r.now, // what it was, where it moved; what came from nothing is a whole dot
      text: fmt(r.now, unit),
      chg: chg ? { text: chg, tone: 'moved' } : null,
      href: rowHref(r.value, dim, q, days, people),
      tone: KIND_TONE[dim] ?? 'c1',
      say: `${r.name}, ${fmtExact(r.now, unit)}${chg ? `, ${chg}` : ''}${r.before > 0 ? `, was ${fmtExact(r.before, unit)}` : ''}`,
      more: false,
    };
  };
  const out = show.map(item);
  const rest = live.slice(show.length);
  if (rest.length && whole) {
    const now = rest.reduce((a, r) => a + r.now, 0);
    // It has words and no drop: it is a door to the rest, not one of the things.
    out.push({
      key: 'more',
      label: `${rest.length} more`,
      area: now,
      back: now,
      text: fmt(now, unit),
      chg: null,
      href: placeOf(b, days, people),
      tone: 'c-other',
      say: `${rest.length} more, ${fmtExact(now, unit)} together`,
      more: true,
    });
  }
  return out;
}

/** The words under a drop: three lines of 18px, and the room between them and the drop. */
const WORDS = 62;
/** A name cut to a width with "…". measure(text, size, weight) is its width in px. */
function cutTo(text, max, measure) {
  if (measure(text, 13, 450) <= max) return text;
  let n = text.length - 1;
  while (n > 1 && measure(`${text.slice(0, n)}…`, 13, 450) > max) n -= 1;
  return `${text.slice(0, n).trimEnd()}…`;
}
/**
 * The drops of a card as a picture with links, for a room of w by h: { html, n }. items(most) gives at most that many.
 * They stand side by side on one line, their area the figure, their words under them. As in the graph (graph-draw.mjs): what it was is solid and
 * what came on top is a ring round it; where it shrank, a fine line says how large it was.
 */
export function dropsSvg(items, w, h, measure, label = '') {
  const list = items(Math.max(1, Math.min(6, Math.floor(w / 92))));
  if (!list.length) return { html: '', n: 0 };
  const r1 = (v) => Math.round(v * 10) / 10;
  const col = w / list.length;
  const most = Math.max(...list.filter((i) => !i.more).map((i) => Math.max(i.area, i.back)), 1e-9);
  const R = Math.max(6, Math.min(col / 2 - 6, (h - WORDS - 8) / 2));
  const floor = Math.round((h - WORDS + 2 * R) / 2);
  const size = (v) => (v > 0 ? Math.max(2, Math.sqrt(v / most) * R) : 0);
  const cell = (i, n) => {
    const x = r1(col * (n + 0.5));
    const line = (cls, k, s) => `<text class="${cls}" x="${x}" y="${floor + 22 + k * 18}">${esc(s)}</text>`;
    const r = i.more ? 0 : size(i.area);
    const was = i.more ? 0 : size(i.back);
    const y = r1(floor - Math.max(r, was));
    const round = (q) =>
      `M${r1(x - q)} ${y}a${r1(q)} ${r1(q)} 0 1 0 ${r1(2 * q)} 0a${r1(q)} ${r1(q)} 0 1 0 ${r1(-2 * q)} 0z`;
    const core = Math.max(4, was);
    const grew = r - core > 0.3;
    const body =
      `<title>${esc(i.say)}</title><rect class="vw-hit" x="${r1(col * n + 2)}" y="2" width="${r1(col - 4)}" height="${h - 4}" rx="6"/>` +
      (r ? `<path class="vw-dot" d="${round(grew ? core : r)}"/>` : '') +
      (grew ? `<path class="vw-top" d="${round(r)}${round(core + Math.min(1.5, (r - core) / 2))}"/>` : '') +
      (was - r > 0.6 ? `<path class="vw-old" d="${round(was)}"/>` : '') +
      line('n', 0, cutTo(i.label, col - 10, measure)) +
      line('v', 1, i.text) +
      (i.chg ? line(`c ${i.chg.tone}`, 2, i.chg.text) : '');
    return i.href
      ? `<a class="vw-dp lq-t-${esc(i.tone)}" href="${esc(i.href)}" aria-label="${esc(i.say)}">${body}</a>`
      : `<g class="vw-dp lq-t-${esc(i.tone)}">${body}</g>`;
  };
  return {
    n: list.length,
    html: `<svg class="vw-drops" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="group" aria-label="${esc(label)}">${list.map(cell).join('')}</svg>`,
  };
}

/** The height of a chart or of drops in a card. */
export const CHART_H = 224;

/** The place whose weeks a card shows, for story(): the whole company, or the one thing its line is narrowed to; null for a line that says anything else. */
export function weeksOf(b) {
  const q = ['bars', 'line'].includes(b.type) ? readLine(b.ql) : null;
  if (!q || q.days || q.top || q.measures.join() !== 'cost' || q.by.join() !== 'week') return null;
  const project = pinned(q, 'project');
  const one = ['skill', 'routine', 'model'].find((f) => pinned(q, f));
  if (q.where.length !== [project, one].filter(Boolean).length) return null;
  if (one) return { kind: one, name: pinned(q, one), project };
  return project ? { kind: 'project', name: project } : { kind: 'all' };
}
/** The weeks of a cost as the note has them (story.mjs, week-bars.mjs): because of what and since when, then the bars. '' where the app does not know them. */
function weeksHtml(b, { days, story }) {
  const at = story ? weeksOf(b) : null;
  const s = at && story(at);
  const bars = s ? weekBars(s.bars, { size: 'page' }) : '';
  if (!bars) return '';
  const c = s.cause;
  const to =
    c &&
    rowHref(c.name, c.kind, { where: c.project ? [{ f: 'project', v: c.project }] : [], measures: ['cost'] }, days);
  const line = c
    ? `<span><a href="${esc(to)}"><b>${esc([c.label, c.first].filter(Boolean).join(' '))}</b></a>${c.words ? `${c.first ? ', ' : ' '}${esc(c.words)}` : ''}</span>`
    : esc(s.own ?? '');
  return `<div class="vw-weeks">${line ? `<p class="vw-cause">${line}</p>` : ''}${bars}</div>`;
}

/**
 * What lies in a card: { head (its figure, right of its title), body }. o: { days, last (the last day with data), people,
 * chartBox (keeps a chart's spec and gives the box it is mounted in), fmtVal, tall (a slide), tell (how things moved, see movesOf), story (what the app
 * knows of a place, see weeksHtml), sum (false: another card says its sum, see sumsOnce) }.
 */
export function cardBody(b, o = {}) {
  const opt = { days: 30, last: null, people: [], fmtVal: (v) => fmt(v), chartBox: () => '', ...o };
  if (b.type === 'text') return { head: '', body: b.text ? `<p class="vw-text">${esc(b.text)}</p>` : '' };
  if (b.error || !(b.data || b.answers))
    return { head: '', body: errorHtml({ ...b, error: b.error ?? 'It has no data' }) };
  if (b.type === 'answers') return { head: '', body: answersHtml(b, opt) };
  const f = figureOf(b, opt.last);
  const height = opt.tall ? 280 : CHART_H;
  if (b.type === 'number') {
    const words = unitWords(f.key, Math.round(f.now));
    // "Tokens 75.6B", not "Tokens 75.6B tokens": the unit goes when the title says it.
    const name = String(b.title || f.label).toLowerCase();
    const said = words
      .toLowerCase()
      .split(' ')
      .every((w) => name.includes(w.replace(/s$/, '')));
    if (f.missing)
      return {
        head: '',
        body: `<div class="vw-num"><b class="vw-v num">–</b><span class="vw-was">No data since ${esc(rangeWords(f.missing, f.missing))}</span></div><p class="vw-sub">${f.before > 0 ? `was ${esc(fmt(f.before, f.unit))}` : ''}</p>`,
      };
    const without = f.key === 'cost' ? (b.data.unpriced ?? []) : [];
    if (f.priced === false)
      return {
        head: '',
        body: `<div class="vw-num"><b class="vw-v num">no price</b></div><p class="vw-sub">${esc(withoutWords(without))}</p>`,
      };
    return {
      head: '',
      body:
        `<div class="vw-num"><b class="vw-v num" title="${esc(fmtExact(f.now, f.unit))}">${esc(fmt(f.now, f.unit))}</b>${said ? '' : `<small>${esc(words)}</small>`}</div>` +
        (without.length ? `<p class="vw-sub">${esc(withoutWords(without))}</p>` : '') +
        `<p class="vw-sub">${f.now || f.before > 0 ? changeHtml(f) : 'Nothing in this period'}</p>`,
    };
  }
  const { rows, columns } = b.data;
  const m = columns.find((c) => c.type === 'measure');
  if (b.type === 'table') return { head: '', body: rows.length ? tableHtml(b, opt) : noneHtml(b, opt.quiet) };
  const splits = columns.filter((c) => c.type === 'split');
  const time = splits.find((c) => c.time);
  const head =
    !f || opt.sum === false
      ? ''
      : f.missing
        ? `<span class="vw-fig"><span class="vw-was">No data since ${esc(rangeWords(f.missing, f.missing))}</span></span>`
        : f.priced === false
          ? '<span class="vw-fig"><b class="num">no price</b></span>'
          : `<span class="vw-fig"><b class="num" title="${esc(fmtExact(f.now, f.unit))}">${esc(fmt(f.now, f.unit))}</b>${changeHtml(f)}</span>`;
  const weeks = weeksHtml(b, opt);
  if (weeks) return { head, body: weeks };
  if (!sumOf(rows, m.key) && !(!time && rows.some((r) => noPriceIn(r, m))))
    return { head: f?.missing ? head : '', body: noneHtml(b, opt.quiet) };
  if (time) {
    const other = splits.find((c) => !c.time);
    const spec = timeSpec(b.data, b.type, {
      ...(other ? { label: (v) => nameOf(v, other.key) } : {}),
      known: opt.last,
    });
    const unit = unitOf(m.unit);
    return {
      head,
      body: `<div class="vw-chart${other ? ' many' : ''}">${opt.chartBox({ ...spec, height, fmt: (v) => fmt(v, unit), exact: (v) => fmtExact(v, unit) })}</div>`,
    };
  }
  const single = splits.length === 1 && columns.filter((c) => c.type === 'measure').length === 1;
  if (b.type === 'drops' && single && sumOf(rows, m.key))
    return {
      head,
      body: `<div class="vw-chart">${opt.chartBox({ drops: (n) => dropItems(b, n, opt), height, label: b.title })}</div>`,
    };
  return { head, body: single ? listHtml(b, opt) : plainListHtml(b, opt) };
}

/** The colour of a card: the kind of thing it shows (compare.mjs KIND_TONE); blue for a total. */
export function toneOf(b) {
  if (b.type === 'answers') return 'c-other';
  const q = readLine(b.ql);
  if (!q) return 'c1';
  const weeks = weeksOf(b);
  if (weeks) return KIND_TONE[weeks.kind] ?? KIND_TONE.project; // the bars of the whole have the colour of the projects, as in the note
  const f = thingDim(q) ?? ['skill', 'mcp', 'model', 'routine', 'person'].find((x) => pinned(q, x));
  return (f && KIND_TONE[f]) || 'c1';
}

/** The inside of a card: its title, its figure and its body. o: as cardBody, with href ('' for a card that leads nowhere), why (HTML at the end of the title). */
export function cardInner(b, o = {}) {
  const { head, body } = cardBody(b, o);
  const at = o.story && weeksOf(b);
  // In a long period its bars are months.
  const title = at && o.story(at).bars?.by ? titleOf(b).replace(/\beach week\b/i, 'each month') : titleOf(b);
  const name = o.href ? `<a href="${esc(o.href)}">${esc(title)}</a>` : esc(title);
  if (b.type === 'text')
    return `${b.title ? `<h2 class="vw-t"><span class="ellipsis">${esc(b.title)}</span></h2>` : ''}${body}`;
  // A line with a period of its own says it: the page's period is not its.
  const time = timeOf(b, o.days);
  const own = b.data && o.days && time !== o.days ? `<span class="vw-own">${esc(periodName(time))}</span>` : '';
  return `<div class="vw-h"><h2 class="vw-t ellipsis" title="${esc(title)}">${name}</h2>${own}${o.why ?? ''}${head}</div><div class="vw-b">${body}</div>`;
}

// ---------- the grid ----------

/** Whether a card is small: on a phone two of them stand side by side. */
const small = (b) => b.type === 'number' && b.w <= 6;
/** The phone width of each card, out of 2: small ones in pairs, one with no pair takes the row, so no hole is left. */
export function phoneSpans(blocks) {
  const out = [];
  for (let i = 0; i < blocks.length; i += 1) {
    if (small(blocks[i]) && blocks[i + 1] && small(blocks[i + 1])) {
      out.push(1, 1);
      i += 1;
    } else out.push(2);
  }
  return out;
}
/** The width nearest to a number of columns: what a drag of a card's edge lands on. */
export const nearestWidth = (cols) =>
  WIDTHS.reduce((best, w) => (Math.abs(w - cols) < Math.abs(best - cols) ? w : best), WIDTHS[0]);
export const WIDTH_NAMES = { 3: 'Quarter', 4: 'Third', 6: 'Half', 8: 'Two thirds', 12: 'Full' };
/** A list with the item at `from` moved to `to`. */
export function movedTo(list, from, to) {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
  return out;
}
let KEY = 0;
/**
 * The blocks of a view with a key each, so a card stays the same card on the screen. A block keeps the key of the one that was in
 * its place, or of the same block elsewhere, so a view read again does not start over.
 */
export function keepKeys(had, blocks) {
  const id = (b) => JSON.stringify(bare(b));
  const free = new Map(had.map((b) => [b.key, id(b)]));
  const take = (key) => {
    free.delete(key);
    return key;
  };
  const keys = blocks.map((b, i) => (had[i] && id(had[i]) === id(b) ? take(had[i].key) : null));
  return blocks.map((b, i) => {
    let key = keys[i] ?? [...free].find(([, x]) => x === id(b))?.[0];
    if (key != null) take(key);
    else key = `c${(KEY += 1)}`;
    return { ...b, key };
  });
}
/** A name no view has yet: "Skills", then "Skills 2". At most 40 characters, as the server keeps it. */
export function freeName(names, name, max = 40) {
  const base = (String(name ?? '').trim() || 'My view').slice(0, max);
  const had = new Set(names.map((n) => n.toLowerCase()));
  if (!had.has(base.toLowerCase())) return base;
  for (let i = 2; ; i += 1) {
    const next = `${base.replace(/ \d+$/, '').slice(0, max - 4)} ${i}`;
    if (!had.has(next.toLowerCase())) return next;
  }
}
/** A block as it is saved: without its data. */
export const bare = ({ type, title = '', w, ql, text, campaign }) => ({
  type,
  title,
  w: w ?? BLOCKS[type]?.w,
  ...(type === 'text' ? { text: text ?? '' } : type === 'answers' ? { campaign } : { ql }),
});

// ---------- the miniature of a view ----------

const MINI_H = { number: 30, line: 70, bars: 70, drops: 70, table: 58, answers: 58, text: 16 };
/** A view in small, from its own data: its cards where they stand, each with its figure or its shape. For the gallery. */
export function miniSvg(blocks, { w = 320, h = 184, label = '', story = null } = {}) {
  const pad = 12;
  const gap = 10;
  const col = (w - 2 * pad - 11 * gap) / 12;
  const r1 = (v) => Math.round(v * 10) / 10;
  let x = 0;
  let y = pad;
  let row = 0;
  const cells = [];
  for (const b of blocks) {
    const cw = WIDTHS.includes(b.w) ? b.w : 6;
    if (x + cw > 12) {
      y += row + gap;
      x = 0;
      row = 0;
    }
    cells.push({ b, x: pad + x * (col + gap), y, w: cw * col + (cw - 1) * gap, i: cells.length });
    row = Math.max(row, MINI_H[b.type] ?? 60);
    for (const c of cells) if (c.y === y) c.h = row;
    x += cw;
    if (y > h) break;
  }
  // A view of one or two cards is drawn nearer, so they are not lost in an empty frame.
  const right = Math.max(0, ...cells.map((c) => c.x + c.w)) + pad;
  const down = Math.max(0, ...cells.map((c) => c.y + c.h)) + pad;
  const s = Math.max(0.45, Math.min(1, Math.max(right / w, down / h)));
  return `<svg class="vw-mini" viewBox="0 0 ${r1(w * s)} ${r1(h * s)}" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'} preserveAspectRatio="xMidYMin slice">${cells
    .filter((c) => c.y < h)
    .map((c) => {
      const x0 = c.x;
      const iw = c.w;
      const y0 = c.y + 7;
      const ih = c.h - 14;
      return `<g class="lq-t-${toneOf(c.b)}">${c.b.type === 'text' ? '' : `<path class="p" d="M${r1(c.x)},${r1(c.y)}h${r1(c.w)}"/>`}${miniInside(c.b, x0, y0, iw, ih, r1, story)}</g>`;
    })
    .join('')}</svg>`;
}
function miniInside(b, x, y, w, h, r1, story) {
  const path = (values, max, steps = values.length) =>
    values
      .map(
        (v, i) =>
          `${i ? 'L' : 'M'}${r1(x + (i / Math.max(1, steps - 1)) * w)},${r1(y + h - (Math.max(0, v ?? 0) / max) * h)}`,
      )
      .join('');
  if (b.type === 'text')
    return `<rect class="l" x="${r1(x)}" y="${r1(y - 2)}" width="${r1(w * 0.4)}" height="4" rx="2"/>`;
  if (b.type === 'answers') {
    const it = b.answers?.items.find((i) => i.type === 'question' && i.answers > 0);
    if (!it) return '';
    const parts = it.kind === 'yes_no' ? [it.yes, it.no] : it.themes.map((t) => t.count);
    const max = Math.max(1, ...parts);
    return parts
      .slice(0, 4)
      .map(
        (v, i) =>
          `<rect class="v" x="${r1(x)}" y="${r1(y + 2 + i * 12)}" width="${r1(Math.max(2, (v / max) * w))}" height="5" rx="2.5"/>`,
      )
      .join('');
  }
  if (b.error || !b.data) return '';
  if (b.type === 'number') {
    const f = figureOf(b);
    const words = fmt(f.now, f.unit);
    const size = Math.min(13, (w / Math.max(4, words.length)) * 1.75);
    return `<text class="t" x="${r1(x)}" y="${r1(y + 9)}" font-size="${r1(size)}">${esc(words)}</text>`;
  }
  const at = story ? weeksOf(b) : null;
  const weeks = at && story(at).bars;
  if (weeks) {
    const max = Math.max(...weeks.values);
    const bw = w / weeks.values.length;
    return weeks.values
      .map((v, i) => {
        const up = (v / max) * h;
        return `<rect class="v" x="${r1(x + i * bw)}" y="${r1(y + h - up)}" width="${r1(bw * 0.72)}" height="${r1(up)}"/>`;
      })
      .join('');
  }
  const { columns, rows } = b.data;
  const m = columns.find((c) => c.type === 'measure');
  const splits = columns.filter((c) => c.type === 'split');
  const time = splits.find((c) => c.time);
  if (!rows.length || !sumOf(rows, m.key)) return '';
  if (b.type !== 'table' && time) {
    try {
      const spec = timeSpec(b.data, b.type);
      const n = spec.times.length;
      const sums = spec.times.map((_, i) => spec.series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
      const max = Math.max(1e-9, ...sums);
      if (spec.bars) {
        const bw = w / n;
        return spec.times
          .map((_, i) => {
            let up = 0;
            return spec.series
              .map((s, j) => {
                const v = ((s.values[i] ?? 0) / max) * h;
                up += v;
                return v > 0.3
                  ? `<rect class="vw-s${s.tone ?? j}" x="${r1(x + i * bw + bw * 0.15)}" y="${r1(y + h - up)}" width="${r1(bw * 0.7)}" height="${r1(v)}"/>`
                  : '';
              })
              .join('');
          })
          .join('');
      }
      const end = lastData(spec.series);
      const lines = spec.series
        .map((s, j) => `<path class="s vw-l${s.tone ?? j}" d="${path(s.values.slice(0, end + 1), max, n)}"/>`)
        .join('');
      return lines;
    } catch {
      return '';
    }
  }
  if (b.type === 'table') {
    const max = Math.max(1e-9, ...rows.map((r) => r[m.key] ?? 0));
    return rows
      .slice(0, 4)
      .map(
        (r, i) =>
          `<rect class="l" x="${r1(x)}" y="${r1(y + 1 + i * 11.5)}" width="${r1(w * 0.28)}" height="4" rx="2"/><rect class="v" x="${r1(x + w * 0.45)}" y="${r1(y + 1 + i * 11.5)}" width="${r1(Math.max(2, ((r[m.key] ?? 0) / max) * w * 0.55))}" height="4" rx="2"/>`,
      )
      .join('');
  }
  const list = rows
    .map((r) => r[m.key] ?? 0)
    .filter((v) => v > 0)
    .sort((p, q) => q - p);
  if (b.type === 'drops') {
    const l = list.slice(0, 5);
    const root = l.map(Math.sqrt);
    const R = Math.min(h / 2, (w - 6 * (l.length - 1)) / 2 / root.reduce((a, v) => a + v / root[0], 0));
    let at = x;
    return root
      .map((v) => {
        const r = Math.max(1.5, (v / root[0]) * R);
        at += 2 * r + 6;
        return `<circle class="v" cx="${r1(at - r - 6)}" cy="${r1(y + h / 2 + R - r)}" r="${r1(r)}"/>`;
      })
      .join('');
  }
  return list
    .slice(0, 5)
    .map(
      (v, i) =>
        `<rect class="k" x="${r1(x)}" y="${r1(y + 1 + i * 11.6)}" width="${r1(w)}" height="4.5" rx="2.2"/><rect class="v" x="${r1(x)}" y="${r1(y + 1 + i * 11.6)}" width="${r1(Math.max(2, (v / list[0]) * w))}" height="4.5" rx="2.2"/>`,
    )
    .join('');
}

// ---------- what a card is called ----------

const DIM_WORD = {
  project: 'project',
  skill: 'skill',
  mcp: 'MCP server',
  model: 'model',
  person: 'person',
  routine: 'routine',
  day: 'day',
  week: 'week',
  hour: 'hour',
};
/** What a card is called when nobody named it: "Cost by project", "Cost per day, by model", "Cost in api-gateway". */
export function titleFor(type, ql) {
  const q = readLine(ql);
  if (!q) return '';
  const time = q.by.find(isTime);
  const things = q.by.filter((d) => !isTime(d)).map((d) => DIM_WORD[d]);
  const what =
    q.measures.length > 1 && things.length
      ? `${things[0][0].toUpperCase()}${things[0].slice(1)}s`
      : MEASURES[q.measures[0]].label;
  const split =
    q.measures.length > 1 && things.length
      ? ''
      : `${time ? ` ${time === 'week' ? 'each' : 'per'} ${DIM_WORD[time]}` : ''}${things.length ? `${time ? ', by ' : ' by '}${things.join(' and ')}` : ''}`;
  const where = q.where
    .map((w) => (w.f === 'project' ? ` in ${labelOf('project', w.v)}` : ` · ${nameOf(w.v, w.f)}`))
    .join('');
  return `${what}${split}${where}`.slice(0, MAX_TITLE);
}
export const titleOf = (b) =>
  b.title ||
  (b.type === 'answers' ? (b.answers?.name ?? 'Answers') : b.type === 'text' ? '' : titleFor(b.type, b.ql)) ||
  BLOCKS[b.type]?.label ||
  'Card';
