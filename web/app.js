// The start of the web app: it signs a person in, draws the frame and the first page, and listens for what every page shares.
// Plain modules, no build step: what the browser runs is what you read. The pages are in web/pages.mjs, the addresses in web/routes.mjs.
import { PERIODS, choiceOf, inPeriod, periodBefore, periodOf, savedDays, saveDays } from './period.mjs';
import { installFilterBars } from './filter-bar.mjs';
import { hrefAt, nodeOfPage } from './graph-data.mjs';
import { installCards } from './views.mjs';
import { backTo } from './surfaces.mjs';
import { installMenus, ringForKeys } from './menus.mjs';
import { trackDepth } from './newcampaign.mjs';
import { toast, CALM, closeNow, claudeLink } from './ui.mjs';
import { icon } from './icons.mjs';
import { SESSION, lookAgain, look, api, STORE, ME, loadViews, startBadge, closed, setSTART } from './api.mjs';
import { signOut } from './signin.mjs';
import { themeOf, setTheme, shownDark, showShortcuts, SHELL_SIG } from './shell.mjs';
import { nothingYet, ROUTE, render, PLACE, viewsUi } from './pages.mjs';
import { FORM, formSig, keepEdit } from './campaign-form.mjs';
import { openClaude, handOver } from './machines.mjs';

// ---------- once, for every page ----------

installMenus(document);
ringForKeys(window);
installFilterBars(document);
trackDepth();

// ---------- what the server has that the page does not ----------

window.addEventListener('focus', () => {
  SESSION.stale = true;
  lookAgain();
});
/** A page that says "Waiting for your first session" fills by itself. Only an empty workspace asks. */
setInterval(() => {
  if (!document.hidden && SESSION.me && SHELL_SIG && ROUTE?.page !== 'welcome' && nothingYet()) lookAgain();
}, 5000);
setInterval(look, 10000);

// A local session's copy button copies its id.
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-copy-session]');
  if (!b) return;
  e.preventDefault();
  navigator.clipboard?.writeText(b.dataset.copySession).then(
    () => toast('Copied the session id'),
    () => toast('Copy blocked by the browser', true),
  );
});

// ---------- dialogs ----------

// Every dialog leaves with a short fade. closeNow() of web/ui.mjs is the browser's own close(), called when the fade is over.
HTMLDialogElement.prototype.close = function close(v) {
  if (!this.open || this.classList.contains('out')) return;
  this.classList.add('out');
  setTimeout(() => closeNow.call(this, v), CALM.matches ? 0 : 130);
};
// Escape closes a dialog without asking close(): it is held, and close() is called instead.
document.addEventListener(
  'cancel',
  (e) => {
    if (e.target instanceof HTMLDialogElement) {
      e.preventDefault();
      e.target.close();
    }
  },
  true,
);
window.addEventListener('focus', () => {
  if (ME) {
    loadViews();
    setSTART(null);
    startBadge();
    STORE.again();
    look();
  }
});
setTheme(themeOf());
// Firefox, and Safari before 26, do not know field-sizing: there web/fit.mjs gives each select the width of its choice.
if (!CSS.supports('field-sizing', 'content')) import('./fit.mjs').then((f) => f.fitPicks()).catch(() => {});
/** The command palette (web/palette.mjs): Ctrl/Cmd+K, the sidebar's Search button, the phone's search icon. */
import('./palette.mjs')
  .then((p) =>
    p.mountPalette({
      api,
      icon,
      setTheme,
      shownDark,
      claudeLink,
      open: openClaude,
      shortcuts: () => showShortcuts(),
      signOut: () => signOut(),
      store: STORE,
      closed,
      who: () => ME?.user.id ?? '',
      days: () => savedDays(location.hash),
      whyPrompt: (days) =>
        `/claudeql:why Why did my team's Claude Code cost move ${inPeriod(days)}, against ${periodBefore(days)}? ` +
        'Name the projects and skills that moved it.',
    }),
  )
  .catch(() => {});

// ---------- keys ----------

// "?" shows the shortcuts.
document.addEventListener('keydown', (e) => {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target?.closest?.('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
  e.preventDefault();
  showShortcuts();
});
/** Where the back arrow of a full page goes: the node it belongs to, with the period one looks at. A page of a page goes to that page. */
backTo(() => {
  if (
    !['campaigns', 'c', 'team', 'person', 'views', 'board', 'sessions', 'routines', 'context', 'settings'].includes(
      ROUTE.page,
    )
  )
    return null;
  const days = savedDays(location.hash);
  const g = STORE.peek(days)?.graph;
  const id = ROUTE.page === 'board' ? 'views' : nodeOfPage(ROUTE.page, ROUTE.args);
  const n = g?.byId.get(id) ?? g?.byId.get(id?.split('/')[0]);
  return n ? { label: n.label, href: hrefAt(n, { days }) } : { label: 'the graph', href: '#/home' };
});
// Keys: 1 to 5 pick last week, 30 days, 3, 6 or 12 months on the page's period switch; "/" goes to the page's search box; Escape follows the
// back arrow (the graph has its own). Never while typing, and not while something is open or a form has something to save.
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const t = e.target;
  if (t?.closest?.('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
  const main = document.getElementById('main');
  if (!main) return;
  if (/^[1-5]$/.test(e.key)) {
    const pick = (p) => main.querySelector(`.fb[data-fb="days"] [data-days="${p}"], .seg [data-days="${p}"]`);
    const b = pick(choiceOf(PERIODS[e.key - 1]));
    if (b && !b.disabled && !b.classList.contains('on')) {
      e.preventDefault();
      b.click();
    }
    return;
  }
  if (e.key === '/') {
    const s = main.querySelector('input.search, input[type="search"]');
    if (s) {
      e.preventDefault();
      s.focus();
    }
  }
  if (
    e.key === 'Escape' &&
    !['home', 'new'].includes(ROUTE.page) &&
    (!FORM || (FORM.was && formSig(FORM) === FORM.was)) &&
    !document.querySelector('.dl.open, .fb.open, .pop.temp, dialog[open]')
  ) {
    const up = main.querySelector('#vw-done') ?? main.querySelector('.lq-head [data-back]');
    if (up) {
      e.preventDefault();
      up.click();
    }
  }
});

// ---------- moving between pages ----------

// One period for the whole app: any period switch a page draws keeps its pick for the next page (savedDays of web/compare.mjs).
document.addEventListener(
  'click',
  (e) => {
    const b = e.target.closest?.(
      '.fb[data-fb="days"] [data-days], .seg[aria-label="Period"] [data-days], .filters .seg [data-days]',
    );
    const period = periodOf(b?.dataset.days);
    if (period) saveDays(period);
  },
  true,
);
window.addEventListener('hashchange', () => PLACE.mark());
// A question or a panel belongs to the page it was opened on: Back takes it away with the page.
window.addEventListener('hashchange', () => {
  for (const d of document.querySelectorAll('dialog:is(.ask, .keys, .pal)[open]')) d.close();
});
window.addEventListener('hashchange', render);

// ---------- what a press or a pointer finds, on any page ----------

// One floating label for every chart mark that carries data-tip. A finger moves no mouse in Safari; one that scrolls takes the
// label away.
const tipEl = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'tip' }));
for (const type of ['pointermove', 'pointerdown', 'pointercancel'])
  document.addEventListener(type, (e) => {
    const t = type !== 'pointercancel' && e.target.closest?.('[data-tip]');
    tipEl.classList.toggle('on', Boolean(t));
    if (!t) return;
    tipEl.textContent = t.dataset.tip;
    const r = tipEl.getBoundingClientRect();
    tipEl.style.setProperty(
      'left',
      `${Math.min(window.innerWidth - r.width - 8, Math.max(8, e.clientX - r.width / 2))}px`,
    );
    tipEl.style.setProperty('top', `${Math.max(8, e.clientY - r.height - 14)}px`);
  });
// "Try again" on a page that did not load: from the start when there is a connection, else the page alone.
document.addEventListener('click', (e) => {
  if (e.target.closest?.('[data-reload]')) {
    e.preventDefault();
    if (navigator.onLine) location.reload();
    else render();
  }
});
installCards();
// The figure of a row lies over the row's link, for the title that says it exactly: a press on it opens the row too.
document.addEventListener('click', (e) => {
  if (!(e.button || e.ctrlKey || e.metaKey || e.shiftKey) && !String(getSelection()))
    e.target.closest?.('.rt-row.go .rt-now')?.parentElement.querySelector('a.rt-a').click();
});
// "Add to view", from any place: a link to #/vnew?ql=<SHOW line> opens the dialog where one is. In a new tab it opens on New view.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="#/vnew?ql="]');
  if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const q = new URLSearchParams(a.getAttribute('href').split('?')[1]);
  viewsUi().addToView(q.get('ql'), q.get('title') ?? '');
});
// A campaign that is half written is kept when the tab goes away.
addEventListener('pagehide', () => {
  if (ME) keepEdit(FORM);
});
// Every link to Claude on a page does the same (the Claude line calls openClaude itself).
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="claude://"]');
  if (a && !e.defaultPrevented) handOver(a.href);
});

render();
