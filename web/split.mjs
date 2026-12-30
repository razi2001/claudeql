// What people started themselves, and what runs by itself on their accounts: two amounts and one bar, for the people of a workspace, of a team, and
// for the teams. By name, so one finds oneself; nobody is ranked or compared. Plain functions, no document: tested in test/split.test.mjs.
import { esc, fmtExact } from './compare.mjs';
import { dollars } from './story.mjs';

/**
 * A person of /api/app/world in two parts: { own, runs, top: { name, now } | null }. top: the largest of their routines. Without a thing nothing
 * was used.
 */
export function splitOf(thing) {
  const now = Math.max(0, thing?.now ?? 0);
  const runs = Math.min(now, Math.max(0, thing?.byItself?.now ?? 0));
  return { own: now - runs, runs, top: (runs > 0 && thing.byItself.top) || null };
}
/** Several people as one: a team, or everybody. */
export const together = (parts) =>
  parts.reduce(
    (a, p) => ({
      own: a.own + p.own,
      runs: a.runs + p.runs,
      top: (p.top?.now ?? 0) > (a.top?.now ?? 0) ? p.top : a.top,
    }),
    { own: 0, runs: 0, top: null },
  );

/** The order of every list of people: A to Z, as one looks for a name. */
export const byName = (a, b) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : 1);

/** One bar on the scale of its list: their own part, then what ran by itself. Widths are attributes: the page allows no inline style. */
function bar({ own, runs }, most) {
  const w = (v) => `${((v / most) * 100).toFixed(2)}%`;
  const part = (cls, x, v, by = '') =>
    v / most >= 0.002 ? `<rect class="${cls}" x="${w(x)}" width="${w(v)}" height="8" rx="1.5"${by}/>` : '';
  const second = part('sp-r', own, runs, own / most >= 0.002 ? ' transform="translate(1.5 0)"' : '');
  return `<svg class="sp-bar" aria-hidden="true">${part('sp-o', 0, own)}${second}</svg>`;
}
const named = (word, amount) => `<span class="sr-only">${word} </span>${amount}`;

/**
 * The list. rows: [{ id, name, href, face (HTML), tag, sub (HTML: teams, or what is wrong), own, runs, top }], in the order they are shown.
 * total: the two amounts over their columns, or null where the rows overlap and do not add up. label: what the list is; lead: HTML at the left of
 * the head (a search).
 */
export function splitList(rows, { total = null, label, lead = '' }) {
  const most = Math.max(...rows.map((r) => r.own + r.runs)) || 1;
  const col = (cls, word, v) =>
    `<span class="${cls}"><i aria-hidden="true"></i>${word}${total ? ` <b class="num">${dollars(v)}</b>` : ''}</span>`;
  const row = (r) =>
    `<li><a class="sp-row" href="${esc(r.href)}">${r.face}<span class="sp-who"><span class="sp-n"><b>${esc(r.name)}</b>${r.tag ? `<small>${esc(r.tag)}</small>` : ''}</span>${r.sub ? `<small class="sp-s">${r.sub}</small>` : ''}</span>${bar(r, most)}
    <span class="sp-a num" title="${esc(fmtExact(r.own, 'usd'))}">${named('Own work', dollars(r.own))}</span>
    <span class="sp-b num" title="${esc(fmtExact(r.runs, 'usd'))}">${named('Routines', dollars(r.runs))}${r.top ? `<small title="${esc(r.top.name)}">${esc(r.top.name)}</small>` : ''}</span></a></li>`;
  return `<div class="sp"><div class="sp-row sp-h">${lead ? `<span class="sp-l">${lead}</span>` : ''}${col('sp-a', 'Own work', total?.own)}${col('sp-b', 'Routines', total?.runs)}</div>
    <ul aria-label="${esc(label)}">${rows.map(row).join('')}</ul></div>`;
}
