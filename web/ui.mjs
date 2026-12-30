// Small pieces every page uses: words for numbers and dates, toasts, dialogs, switches, folds, charts in a page.
import { mountChart, dateWords, fmtShort, fmtMoney } from './chart.mjs';
import { mountDropsCard } from './views.mjs';
import { esc, plural } from './compare.mjs';
import { icon } from './icons.mjs';
import { render } from './pages.mjs';

export const app = document.getElementById('app');

export const pct = (r) => (r == null ? '–' : `${Math.round(r * 100)}%`);
export { plural };
export const ago = (iso) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  const d = Math.round(m / 1440);
  return d === 1 ? 'yesterday' : d < 60 ? `${d}d ago` : `${dateLabel(iso)} ${new Date(iso).getFullYear()}`;
};
/** 17 Dec, in English whatever the language of the browser. */
export const dateLabel = dateWords;
export const u = encodeURIComponent;
export const $ = (root, sel) => root.querySelector(sel);
export const $$ = (root, sel) => root.querySelectorAll(sel);

export function toast(msg, bad = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.setAttribute('role', bad ? 'alert' : 'status');
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3000);
}
/**
 * A toast with an Undo button: "X is on · Undo". Announced politely; the button is reachable by Tab; Escape (with focus in
 * it) closes it. It waits while the pointer or the focus is on it. undo: async, run once; its error shows as a toast.
 */
export function undoToast(msg, undo, { ms = 8000, label = 'Undo' } = {}) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast cl-undo';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  const text = document.createElement('span');
  text.textContent = msg;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cl-undo-b';
  btn.textContent = label;
  btn.setAttribute('aria-label', `${label}: ${msg}`);
  el.append(text, btn);
  document.body.append(el);
  let timer = 0;
  const close = () => {
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  };
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(close, ms);
  };
  el.addEventListener('pointerenter', () => clearTimeout(timer));
  el.addEventListener('pointerleave', wait);
  el.addEventListener('focusin', () => clearTimeout(timer));
  el.addEventListener('focusout', wait);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });
  btn.onclick = async () => {
    btn.disabled = true;
    close();
    try {
      await undo();
    } catch (e) {
      toast(e.message, true);
    }
  };
  wait();
  return el;
}

/** A page without https has no clipboard, as on a server in an office: there the older way copies. Inside an open dialog, which keeps the focus. */
function copyPlain(text) {
  const [at, box] = [document.activeElement, document.createElement('textarea')];
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  (at?.closest('dialog') ?? document.body).append(box);
  box.select();
  const done = document.execCommand('copy');
  box.remove();
  at?.focus();
  return done;
}
/**
 * Copies a text. One that is still on its way, a promise, is handed over as it is: Safari lets a page copy only within the press.
 * The button that was pressed says so in its own place, no wider and no narrower than it was.
 */
export async function copy(text, btn) {
  const later = typeof text !== 'string' && globalThis.ClipboardItem;
  try {
    if (!navigator.clipboard) {
      if (!copyPlain(await text)) throw 0;
    } else if (later)
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) }),
      ]);
    else await navigator.clipboard.writeText(await text);
  } catch {
    return toast(
      await Promise.resolve(text).then(
        () => 'Copy blocked by the browser',
        (x) => x.message,
      ),
      true,
    );
  }
  if (btn && !btn.dataset.was) {
    btn.dataset.was = btn.innerHTML;
    btn.style.minWidth = `${btn.offsetWidth}px`;
    btn.textContent = 'Copied';
    setTimeout(() => {
      btn.innerHTML = btn.dataset.was;
      delete btn.dataset.was;
      btn.style.minWidth = '';
    }, 2000);
  }
  return true;
}

/** Runs an action, shows its error as a toast, and redraws on success. */
export const CALM = matchMedia('(prefers-reduced-motion: reduce)');
/** Fades an element out and folds the room it took, then resolves: what is removed leaves before the page redraws. */
export function leave(el, ms = 170) {
  if (!el || CALM.matches || !el.animate || document.hidden) return Promise.resolve();
  const flat = el.tagName === 'TR' || getComputedStyle(el).display.startsWith('inline');
  el.style.overflow = 'hidden';
  el.style.pointerEvents = 'none';
  const frames = flat
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [
        { opacity: 1, height: `${el.offsetHeight}px` },
        {
          opacity: 0,
          height: '0px',
          minHeight: '0px',
          paddingTop: '0px',
          paddingBottom: '0px',
          marginTop: '0px',
          marginBottom: '0px',
        },
      ];
  // The timer is the guarantee: an animation in a tab that goes to the background never finishes.
  return Promise.race([
    el
      .animate(frames, { duration: ms, easing: 'cubic-bezier(.3, .6, .2, 1)', fill: 'forwards' })
      .finished.catch(() => {}),
    new Promise((r) => setTimeout(r, ms + 80)),
  ]);
}
export const pause = (ms) => new Promise((r) => setTimeout(r, CALM.matches ? 0 : ms));
// A dialog fades out before it closes, however it is closed.
export const closeNow = HTMLDialogElement.prototype.close;

const GONE = 'tr, .trow, .srow, .drow, .move, .cchip, li';
export const act =
  (fn, done) =>
  async (...a) => {
    const b = a[0]?.currentTarget;
    try {
      await fn(...a);
      if (b?.matches?.('.bad, [aria-label="Remove"], [data-gone]')) await leave(b.closest(GONE));
      if (done) toast(done);
      render();
    } catch (e) {
      toast(e.message, true);
    }
  };
/** Opens Claude Code with a sentence typed in. */
export const claudeLink = (text) => `claude://code/new?q=${encodeURIComponent(text)}`;

/** A figure tile: its label, the number, and one line under it (a change, a comparison). label, value and sub are HTML: escape what you pass. */
export const stat = (label, value, sub = '') =>
  `<div class="stat"><div class="stat-label">${label}</div><div class="stat-v num">${value}</div><div class="stat-sub">${sub}</div></div>`;

/**
 * An empty or failed place: an icon, one line that says what is missing, a line on why or what next, and an action.
 * title and text are HTML: escape what you pass. tone: '' (empty), 'bad' (failed), 'quiet' (inside a card: less room).
 */
export const blank = (
  title,
  { text = '', action = '', icon: ic = '', tone = '' } = {},
) => `<div class="blank${tone ? ` ${tone}` : ''}">
  ${ic ? `<span class="blank-i">${icon(ic)}</span>` : ''}<b class="blank-t">${title}</b>${text ? `<p class="blank-s">${text}</p>` : ''}${action ? `<div class="blank-a">${action}</div>` : ''}</div>`;

/** Sizes are set from script: the page's CSP has no inline styles. */
export const sizeBars = (root) => {
  $$(root, '[data-w]').forEach((el) => el.style.setProperty('width', `${Number(el.dataset.w) * 100}%`));
  $$(root, '[data-h]').forEach((el) => el.style.setProperty('height', `${Number(el.dataset.h) * 100}%`));
};
export const fmtUsd = fmtMoney;
export const hoursWords = (m) => (m >= 90 ? `${fmtBig(m / 60)} h` : `${m} min`);
export const fmtBig = fmtShort;
/**
 * The app's one switch: a track and its thumb. word: also says the state beside it (Live or Off, or the word given), for what runs on its own.
 * The name (aria-label) says what it switches; aria-checked says the state. swSet moves it.
 */
export const sw = (on, attrs = '', { word = false } = {}) =>
  `<button type="button" class="tgl${on ? ' on' : ''}" role="switch" aria-checked="${on}" ${attrs}>${word ? `<span class="tgl-w" aria-hidden="true">${typeof word === 'string' ? word : SW_WORD[on ? 'on' : 'off']}</span>` : ''}<i class="tgl-k" aria-hidden="true"></i></button>`;
export const SW_WORD = { on: 'Live', off: 'Off', 'busy-on': 'Turning on…', 'busy-off': 'Turning off…' };
/** Moves a switch to 'on', 'off', 'busy-on' or 'busy-off'; just: with one soft ring when it lands on. It keeps the focus while busy. */
export function swSet(b, state, just = false) {
  const on = state.endsWith('on');
  b.classList.toggle('on', on);
  b.classList.toggle('busy', state.startsWith('busy'));
  b.classList.toggle('just', just && state === 'on');
  b.setAttribute('aria-checked', String(on));
  b.setAttribute('aria-busy', String(state.startsWith('busy')));
  const w = b.querySelector('.tgl-w');
  if (w) w.textContent = SW_WORD[state];
}
/** A menu behind a button: the same pop the downloads use. of: of what, in a list with a menu in every row, for who hears the page. */
export const menu = (label, inner, cls = '', of = '') =>
  `<span class="dl"><button type="button" class="btn ${cls}" data-dl aria-label="Menu${of ? ` of ${esc(of)}` : ''}">${label}</button><span class="pop dl-pop dl-menu">${inner}</span></span>`;
export const hbars = (rows) => {
  const max = Math.max(...rows.map((r) => r.v), 0) || 1;
  return `<div class="hbars">${rows.map((r) => `<div class="hb${r.cls ? ` ${r.cls}` : ''}${r.go ? ' go' : ''}"${r.go ? ` data-go="${esc(r.go)}" role="link" tabindex="0"` : ''}><span class="ellipsis" title="${esc(r.label)}">${esc(r.label)}</span><span class="hb-track"><i data-w="${(r.v / max).toFixed(3)}"></i></span><b class="num">${r.text}</b></div>`).join('')}</div>`;
};

export const fmtUnit = (v, unit) =>
  v == null
    ? '–'
    : unit === 'usd'
      ? fmtUsd(v)
      : unit === 'tokens'
        ? fmtBig(v)
        : unit === 'minutes'
          ? hoursWords(Math.round(v))
          : unit === 'seconds'
            ? secWords(v)
            : fmtBig(Math.round(v));

/** Charts wait here between the HTML of a page and its place on screen. */
const CHARTS = new Map();
let CHART_N = 0;
export const chartBox = (spec) => {
  const id = `tc${(CHART_N += 1)}`;
  CHARTS.set(id, spec);
  return `<div data-tc="${id}"></div>`;
};
/** Draws the charts of a page. Each draws itself again when its box changes width. */
export const mountCharts = (root) =>
  $$(root, '[data-tc]').forEach((box) => {
    const spec = CHARTS.get(box.dataset.tc);
    CHARTS.delete(box.dataset.tc);
    if (spec) (spec.drops ? mountDropsCard : mountChart)(box, spec);
  });

/** A length of time in the largest unit that reads well. */
const secWords = (sec) =>
  sec >= 5400 ? `${(sec / 3600).toFixed(1)} h` : sec >= 90 ? `${Math.round(sec / 60)} min` : `${Math.round(sec)} s`;
/** One part of a page that opens in place. key: kept open while the page is drawn again; n: what it holds, in a word or a count. */
export const cpFold = (key, title, n, html, { id = '', open = false } = {}) =>
  `<details class="cp-fold" data-fold="${key}"${id ? ` id="${id}"` : ''}${open || CC_FOLD.has(key) ? ' open' : ''}><summary><span class="cp-caret" aria-hidden="true">${icon('chevron')}</span><b>${title}</b>${n !== '' ? `<span class="cp-fold-n num">${esc(String(n))}</span>` : ''}</summary><div class="cp-fold-b">${html}</div></details>`;
export const cpBindFolds = (main) =>
  $$(main, 'details[data-fold]').forEach((el) => {
    // By the click (a key on it is one too): a part that opens by itself is not remembered as opened by hand.
    el.querySelector('summary').addEventListener('click', () => {
      if (el.open) CC_FOLD.delete(el.dataset.fold);
      else CC_FOLD.add(el.dataset.fold);
    });
  });
/** Which folds of a campaign's pages are open, kept while the app is open. */
export const CC_FOLD = new Set();
export const opts = (list, cur) =>
  list
    .map(
      ([v, l]) => `<option value="${esc(String(v))}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`,
    )
    .join('');

/** Asks before something that cannot be undone. title and text are HTML: escape what you pass. Resolves true on yes. */
export function ppConfirm({ title, text, ok = 'Delete', check = '', no = '', tone = 'bad' }) {
  // Asked from a menu, which is closed by then: the browser cannot give the focus back to its entry, so its button gets it.
  const from = document.activeElement?.closest?.('.dl')?.querySelector('[data-dl]');
  const d = document.createElement('dialog');
  d.className = 'ask pp-ask';
  d.setAttribute('aria-labelledby', 'pp-ask-t');
  d.innerHTML = `<h3 id="pp-ask-t">${title}</h3><p class="pp-ask-s">${text}</p>${check ? `<label class="pp-ask-c"><input type="checkbox" data-check><span>${check}</span></label>` : ''}
    <div class="ask-actions"><button type="button" class="btn" data-x>${esc(no || 'Cancel')}</button><button type="button" class="btn ${tone}" data-ok>${esc(ok)}</button></div>`;
  document.body.append(d);
  return new Promise((done) => {
    // no names a second choice: then Escape is neither, and answers null.
    let yes = no ? null : false;
    d.addEventListener('close', () => {
      d.remove();
      if (from?.isConnected) from.focus({ preventScroll: true });
      done(yes);
    });
    d.querySelector('[data-x]').onclick = () => {
      yes = false;
      d.close();
    };
    d.querySelector('[data-ok]').onclick = () => {
      yes = d.querySelector('[data-check]')?.checked ? 'checked' : true;
      d.close();
    };
    d.showModal();
    d.querySelector('[data-x]').focus();
  });
}

/** Asks for one short text. Resolves the text, or null when the person leaves. title and ok are plain words. */
export function ppAsk({ title, value = '', ok = 'Save', max = 60 }) {
  const d = document.createElement('dialog');
  d.className = 'ask pp-ask';
  d.setAttribute('aria-labelledby', 'pp-text-t');
  d.innerHTML = `<form method="dialog"><h3 id="pp-text-t">${esc(title)}</h3><input class="pp-ask-in" value="${esc(value)}" maxlength="${max}" aria-labelledby="pp-text-t" autocomplete="off">
    <div class="ask-actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">${esc(ok)}</button></div></form>`;
  document.body.append(d);
  return new Promise((done) => {
    let said = null;
    d.addEventListener('close', () => {
      d.remove();
      done(said);
    });
    d.querySelector('[data-x]').onclick = () => d.close();
    const input = d.querySelector('input');
    // Nothing written, nothing to save: the button waits.
    const go = d.querySelector('.btn.primary');
    input.oninput = () => {
      go.disabled = !input.value.trim();
    };
    input.oninput();
    d.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) {
        input.focus();
        return;
      }
      said = v;
      d.close();
    };
    d.showModal();
    input.select();
  });
}
