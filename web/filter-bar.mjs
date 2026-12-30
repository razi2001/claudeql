// The filters of a page: one row of compact menus, the same everywhere. Each button says its value and opens the choices;
// a pick goes into the address, so a link or Back keeps it.
import { esc } from './compare.mjs';
import {
  PERIODS,
  cameFrom,
  choiceName,
  choiceOf,
  dayWords,
  daysOf,
  lastWeek,
  monthOf,
  periodName,
  periodOf,
  periodRange,
  pickDays,
  showsNoMore,
  sinceOf,
  weekOf,
  withDays,
} from './period.mjs';

// ---------- the filter bar: one row of compact menus, the same on every page ----------

const CHEVRON = '<svg class="fb-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5 8 10l3.5-3.5"/></svg>';

/**
 * One row of filters, each a button that shows its value and opens a small menu of the choices:
 *   30 days ▾   By cost ▾   Biggest first ▾   Person: All ▾   Clear
 * filters: [{ key, label, value, options, def, attr, bare, short, note, dates }]
 *   key: the query key it sets (days, m, sort, person…). label: what it filters ("Person"), shown before the value
 *   unless bare. value: the current value. options: [[value, text, hint?, off?]] (text and hint are escaped here; off: there, in grey, and not to be picked).
 *   def: the default value; a filter off its default is marked and "Clear" puts it back. Leave it out for a filter
 *   that is never "on" (the period). attr: also write data-<attr>="value" on each choice (the period writes data-days,
 *   so a page that binds [data-days] still works). short: the value as the button says it, when the menu says it longer or has it not.
 *   at: the value was picked on the page itself, as the week of a bar: the button is in the colour of what is picked.
 *   dates, note: the period's dates and the ones it is set against, in the button's title.
 * opts: { label: the bar's aria-label, clear: false to never show Clear, cls: extra class, extra: HTML at the end of the
 *   bar, such as staleNote(day, { compact: true }) }
 * Bind it with bindFilterBar(root, onChange). Empty when there is no filter.
 */
export function filterBar(filters, { label = 'Filters', clear = true, cls = '', extra = '' } = {}) {
  const list = (filters ?? []).filter((f) => f && f.options?.length);
  if (!list.length) return '';
  const isSet = (f) => f.def !== undefined && String(f.value ?? '') !== String(f.def ?? '');
  const one = (f) => {
    const held = f.options.find(([v]) => String(v) === String(f.value ?? ''));
    const cur = held ?? (f.short ? [null, f.short] : f.options[0]); // no choice of the menu: then none is marked in it
    const set = isSet(f);
    const attr = f.attr ? (v) => ` data-${f.attr}="${esc(v)}"` : () => '';
    const items = f.options
      .map(([v, text, hint, off]) => {
        const on = String(v) === String(cur[0]);
        return (
          `<button type="button" role="menuitemradio" class="fb-opt${on ? ' on' : ''}" aria-checked="${on}" data-fb-v="${esc(v)}"${attr(v)}${off && !on ? ' disabled' : ''} tabindex="-1">` +
          `<span class="fb-opt-t">${esc(text)}</span>${hint ? `<span class="fb-opt-h num">${esc(hint)}</span>` : ''}</button>`
        );
      })
      .join('');
    const k = f.bare ? '' : `<span class="fb-k">${esc(f.label)}</span>`;
    const dates = [f.dates, f.note].filter(Boolean).join(', ');
    return (
      `<div class="fb${set ? ' set' : ''}${f.at ? ' at' : ''}" data-fb="${esc(f.key)}"${f.def !== undefined ? ` data-fb-def="${esc(f.def)}"` : ''}>` +
      `<button type="button" class="fb-btn" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(`${f.label}: ${cur[1]}${f.dates ? `, ${f.dates}` : ''}`)}"${dates ? ` title="${esc(dates)}"` : ''}>` +
      `${k}<span class="fb-v">${esc(f.short ?? cur[1])}</span>${CHEVRON}</button>` +
      `<div class="fb-menu" role="menu" aria-label="${esc(f.label)}" hidden>${items}</div></div>`
    );
  };
  const anySet = clear && list.some(isSet);
  return (
    `<div class="fbar${cls ? ` ${esc(cls)}` : ''}" role="group" aria-label="${esc(label)}">${list.map(one).join('')}` +
    `${anySet ? '<button type="button" class="fb-clear" data-fb-clear>Clear</button>' : ''}${extra}</div>`
  );
}

/**
 * The period as a filter for filterBar: the button says "30 days", "Last week" or the days of the week a bar led to, its title the dates and the ones
 * before, the menu the dates of every choice. choices: the periods offered (PERIODS of web/period.mjs). They are always all there: where less is known
 * the row says since when, and one that would show the same days as a shorter one is grey. end: today (YYYY-MM-DD). Each choice carries data-days: the days, or the Monday of its week.
 */
export function periodFilter(period, choices = PERIODS, { end } = {}) {
  const r = periodRange(period, end);
  const name = periodName(period);
  const since = sinceOf(period);
  const datesOf = (p) => (sinceOf(p) ? `since ${dayWords(sinceOf(p))}` : periodRange(p, end).now);
  return {
    key: 'days',
    label: 'Period',
    value: period,
    bare: true,
    attr: 'days',
    at: monthOf(period) != null || (weekOf(period) != null && (period !== lastWeek() || cameFrom(period) != null)),
    options: choices.map((c) => {
      const p = choiceOf(c);
      return [p, choiceName(c), datesOf(p), ...(showsNoMore(c, choices) ? [true] : [])];
    }),
    short: name,
    dates: r.now === name ? '' : since ? daysOf(period) : datesOf(period),
    note: since ? '' : r.before ? `vs ${r.before}` : 'so far',
  };
}

/**
 * The period switch alone, as a filter bar: filterBar([periodFilter(days, choices)]). A page with more filters
 * puts periodFilter in its own filterBar instead, so there is one bar. The page binds the [data-days] choices (or
 * calls bindFilterBar).
 */
export const periodSeg = (period, choices = PERIODS, opts = {}) =>
  filterBar([periodFilter(period, choices, opts)], { label: 'Period', extra: opts.extra ?? '' });

/**
 * The same hash with some query keys changed: a value equal to its default (defs[key]) or empty is taken out.
 * withQuery('#/x?m=uses', { m: 'cost' }) is '#/x?m=cost'.
 */
export function withQuery(hash, patch, defs = {}) {
  const [path, qs = ''] = String(hash).split('?');
  const q = new URLSearchParams(qs);
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === '' || (k in defs && String(defs[k]) === String(v))) q.delete(k);
    else q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** Closes every open filter menu (but `keep`). */
function closeMenus(doc, keep = null, focus = false) {
  doc.querySelectorAll('.fb.open').forEach((fb) => {
    if (fb === keep) return;
    fb.classList.remove('open');
    const btn = fb.querySelector('.fb-btn');
    btn?.setAttribute('aria-expanded', 'false');
    const m = fb.querySelector('.fb-menu');
    if (m) m.hidden = true;
    if (focus) btn?.focus();
  });
}
function openMenu(fb, at = 'on') {
  const doc = fb.ownerDocument;
  closeMenus(doc, fb);
  const m = fb.querySelector('.fb-menu');
  if (!m) return;
  fb.classList.add('open');
  fb.querySelector('.fb-btn')?.setAttribute('aria-expanded', 'true');
  m.hidden = false;
  // A menu near the right edge opens leftwards.
  fb.classList.remove('fb-r');
  const win = doc.defaultView;
  if (win && m.getBoundingClientRect().right > win.innerWidth - 8) fb.classList.add('fb-r');
  const opts = [...m.querySelectorAll('.fb-opt:not([disabled])')];
  const target =
    at === 'last'
      ? opts[opts.length - 1]
      : at === 'first'
        ? opts[0]
        : (opts.find((o) => o.classList.contains('on')) ?? opts[0]);
  target?.focus();
}

/**
 * Makes every filter bar in the document work: a click opens and closes a menu, a click outside or Escape closes it,
 * the arrows, Home and End move in it, Enter or Space picks. Call once (the app does); bindFilterBar calls it too.
 */
export function installFilterBars(doc = globalThis.document) {
  if (!doc?.addEventListener || doc.__fbInstalled) return;
  doc.__fbInstalled = true;
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.fb-btn');
    if (btn) {
      const fb = btn.closest('.fb');
      if (fb.classList.contains('open')) closeMenus(doc, null, true);
      else openMenu(fb);
      return;
    }
    const opt = e.target.closest?.('.fb-opt');
    if (opt) {
      const fb = opt.closest('.fb');
      fb.querySelectorAll('.fb-opt').forEach((o) => {
        const on = o === opt;
        o.classList.toggle('on', on);
        o.setAttribute('aria-checked', String(on));
      });
      const v = fb.querySelector('.fb-v');
      const t = opt.querySelector('.fb-opt-t');
      if (v && t) v.textContent = t.textContent;
      closeMenus(doc, null, true);
    }
  });
  // Safari gives no click for a tap on a plain place: a press beside a menu is heard as the pointer.
  let shuts = false; // this press only closes a menu: what lies under it is not opened
  doc.addEventListener('pointerdown', (e) => {
    shuts = false;
    if (e.target.closest?.('.fb.open')) return;
    shuts = Boolean(doc.querySelector('.fb.open')) && !e.target.closest?.('.fb-btn');
    closeMenus(doc);
  });
  doc.addEventListener(
    'click',
    (e) => {
      const shut = shuts && e.detail > 0; // a click of the keyboard is not of that press
      shuts = false;
      if (!shut) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true },
  );
  doc.addEventListener('keydown', (e) => {
    const fb = e.target.closest?.('.fb');
    if (!fb) return;
    const inMenu = e.target.closest('.fb-menu');
    if (!inMenu) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu(fb, e.key === 'ArrowUp' ? 'last' : 'on');
      } else if (e.key === 'Escape' && fb.classList.contains('open')) {
        e.preventDefault();
        closeMenus(doc, null, true);
      }
      return;
    }
    const opts = [...inMenu.querySelectorAll('.fb-opt:not([disabled])')];
    const i = opts.indexOf(e.target.closest('.fb-opt'));
    const go = (j) => {
      e.preventDefault();
      opts[(j + opts.length) % opts.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(opts.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenus(doc, null, true);
    } else if (e.key === 'Tab') closeMenus(doc);
  });
}

/**
 * Binds the filter bars under root. onChange(patch) gets { key: value } for a pick, and every set filter back at its
 * default for "Clear". Without onChange, the pick goes into the address (withQuery, a default taken out), and a
 * picked period is kept for the next page (pickDays). Values come as strings: Number() them yourself, and periodOf() a period.
 */
export function bindFilterBar(root, onChange = null) {
  if (!root) return;
  installFilterBars(root.ownerDocument ?? globalThis.document);
  const fallback = ({ days, ...patch }) => {
    const defs = {};
    root.querySelectorAll('.fb[data-fb-def]').forEach((fb) => {
      defs[fb.dataset.fb] = fb.dataset.fbDef;
    });
    const period = periodOf(days);
    if (period) pickDays(period);
    const hash = withQuery(location.hash, patch, defs);
    location.hash = period ? withDays(hash, period) : hash;
  };
  const send = onChange ?? fallback;
  root.querySelectorAll('.fbar').forEach((bar) => {
    if (bar.__fbBound) return;
    bar.__fbBound = true;
    bar.addEventListener('click', (e) => {
      const opt = e.target.closest('.fb-opt');
      if (opt) {
        send({ [opt.closest('.fb').dataset.fb]: opt.dataset.fbV });
        return;
      }
      if (e.target.closest('[data-fb-clear]')) {
        const patch = {};
        bar.querySelectorAll('.fb.set[data-fb-def]').forEach((fb) => {
          patch[fb.dataset.fb] = fb.dataset.fbDef;
        });
        send(patch);
      }
    });
  });
}
