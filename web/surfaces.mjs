// The shared surfaces of the pages (their look is web/css/frame.css): the bar of a page and the lenses. HTML in, HTML out; the content
// is escaped here unless its name ends in Html.
import { esc, fmt, fmtExact } from './compare.mjs';
import { sumWords } from './story.mjs';

/**
 * A value against the period before, as the figure of headHtml, in the words of the note: "$1,531", "+$832", "was $699"; under a tenth "About the
 * same, was $1,480". No share, no arrow, no colour. unit: usd, count, tokens; noun: what a count counts ('task', 'tasks'). before null:
 * nothing is known of it, so nothing is said of it.
 */
export function headFigure(now, before, unit = 'usd', noun = null) {
  const words = noun ? ` ${noun[Math.round(now) === 1 ? 0 : 1]}` : '';
  const [more, was] = sumWords(now, before ?? NaN, unit);
  return {
    text: `${fmt(now, unit)}${words}`,
    ...(noun ? { n: fmt(now, unit), noun: words.trim() } : {}),
    exact: `${fmtExact(now, unit)}${words}${before == null ? '' : ` now, ${fmtExact(before, unit)}${words} before`}`,
    change: more ? { text: more } : null,
    was,
  };
}

/** Said once by web/app.js: where the arrow of a full page goes ({ label, href }), or null for the crumb before the title. */
let BACK = () => null;
export const backTo = (fn) => {
  BACK = fn;
};

/**
 * The bar of a page, and what stands right under it. Every page uses this one.
 * h: { path: [{ label, href, full, alone }] (the last is the title, an h1, on a phone without the path before it: `alone` is what it says there;
 *   the one before is where the back arrow goes),
 *   shows (the lenses, see showHtml), toolsHtml (the page's few tools and the period),
 *   figure: { text (or n and the small word after it, noun), exact, change: { text }, was } or null, sideHtml (right of the figure),
 *   says (one line on what is on the screen), facts (words after it, left out on a phone), noteHtml (at the end of that line: how fresh it is).
 *   For a thing one can change: leadHtml (a face or an icon before the title), titleHtml (in place of the title's words: a field),
 *   stateHtml (right after the title: its switch, its role), saysHtml (says, with links in it) }
 */
export function headHtml({
  path = [],
  shows = [],
  toolsHtml = '',
  figure = null,
  sideHtml = '',
  says = '',
  facts = [],
  noteHtml = '',
  leadHtml = '',
  titleHtml = '',
  stateHtml = '',
  saysHtml = '',
}) {
  const last = path[path.length - 1];
  const up = BACK() ?? path[path.length - 2];
  const crumbs = path
    .slice(0, -1)
    .map((p) => `<li><a href="${esc(p.href)}" title="${esc(p.full ?? p.label)}">${esc(p.label)}</a></li>`)
    .join('');
  const title = last?.alone
    ? `<span class="lq-with">${esc(last.label)}</span><span class="lq-alone">${esc(last.alone)}</span>`
    : esc(last?.label ?? '');
  const f = figure;
  if (!says && !saysHtml && !sideHtml) {
    sideHtml = noteHtml;
    noteHtml = '';
  } // no line under the figure: it stands beside it
  return `<header class="lq-head">
    <div class="lq-bar">${up ? `<a class="lq-back ib" href="${esc(up.href)}" data-back aria-label="Up to ${esc(up.label)}" title="Up to ${esc(up.label)}"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></a>` : ''}
    <div class="lq-path">${crumbs ? `<nav aria-label="Where you are"><ol>${crumbs}</ol></nav>` : ''}${leadHtml ? `<span class="lq-lead">${leadHtml}</span>` : ''}<h1 tabindex="-1" title="${esc(last?.full ?? last?.label ?? '')}">${titleHtml || title}</h1>${stateHtml ? `<span class="lq-state">${stateHtml}</span>` : ''}</div>
    ${shows.length > 1 ? showHtml(shows) : ''}<div class="lq-tools">${toolsHtml}</div></div>
    ${f || sideHtml ? `<div class="lq-fig">${f ? `<b class="lq-num num" title="${esc(f.exact ?? '')}">${f.noun ? `${esc(f.n)} <small>${esc(f.noun)}</small>` : esc(f.text)}</b>${f.change ? `<span class="lq-chg num">${esc(f.change.text)}</span>` : ''}${f.was ? `<span class="lq-was num">${esc(f.was)}</span>` : ''}` : ''}${sideHtml ? `<div class="lq-side">${sideHtml}</div>` : ''}</div>` : ''}
    ${says || saysHtml || noteHtml ? `<div class="lq-says"><p>${saysHtml || esc(says)}${facts.length ? `<span class="lq-facts"> · ${facts.map(esc).join(' · ')}</span>` : ''}</p>${noteHtml}</div>` : ''}</header>`;
}

/**
 * The lenses: what the sizes and the figures stand for, in words. shows: [{ id, label, href, on, off (why it has nothing here, or '') }].
 * Words side by side where there is room, a native select on a phone: the same links. Bind it with bindShow.
 */
export function showHtml(shows, { label = 'Show' } = {}) {
  if (!shows.length) return '';
  const one = (s) =>
    s.off
      ? `<span class="lq-opt" role="link" aria-disabled="true" title="${esc(s.off)}">${esc(s.label)}<span class="sr-only">: ${esc(s.off)}</span></span>`
      : `<a class="lq-opt${s.on ? ' on' : ''}" href="${esc(s.href)}" data-show="${esc(s.id)}"${s.on ? ' aria-current="true"' : ''}>${esc(s.label)}</a>`;
  return (
    `<div class="lq-show" data-tour="show" role="group" aria-label="${esc(label)}"><span class="lq-opts">${shows.map(one).join('')}</span>` +
    `<select class="lq-pick" aria-label="${esc(label)}">${shows.map((s) => `<option value="${esc(s.href)}"${s.on ? ' selected' : ''}${s.off ? ' disabled' : ''}>${esc(s.off ? `${s.label} (${s.off.toLowerCase()})` : s.label)}</option>`).join('')}</select></div>`
  );
}
export function bindShow(root) {
  for (const s of root.querySelectorAll('.lq-pick'))
    s.onchange = () => {
      location.hash = s.value;
    };
}
