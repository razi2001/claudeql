// The frame every page sits in: the tree at the left that folds away, the page in the middle with its bar and the Claude line under
// it, the note at the right, and behind all of them the stage the graph is drawn on. web/shell.mjs fills it once and keeps it between
// pages. frameHtml() is plain; foldable() holds the one thing that lives longer than a page: open or folded.
import { esc } from './compare.mjs';

const KEY = 'cq_nav';
/** Under this width the tree is a drawer and the note a sheet at the bottom (css/frame.css has the same number). */
export const NARROW = '(max-width: 900px)';
/** Where the note is that sheet: with little height too (a phone on its side) it stands at the side, as on a wide window (css/note.css). */
export const SHEET = '(max-width: 900px) and (min-height: 481px)';

/**
 * The whole frame as HTML. k: { workspace, icon, account (the account menu's HTML), keyName ('Ctrl' or '⌘') }. The page goes in
 * .content, the tree in #tree, the note in #note, the graph in #stage, the Claude line in #ask, the setup ring in #setup-slot.
 */
export function frameHtml({ workspace, icon, account, keyName }) {
  return `<div class="layout">
    <div class="stage" id="stage" data-tour="stage"></div>
    <aside id="side" aria-label="Main">
      <div class="sd-h"><a class="sd-w ellipsis" href="#/home" title="${esc(workspace)}">${esc(workspace)}</a>
        <button type="button" class="ib" data-palette aria-label="Search" title="Search (${esc(keyName)} K)" aria-keyshortcuts="Control+K Meta+K">${icon('search')}</button>
        <button type="button" class="ib" id="fold" aria-label="Hide the tree" title="Hide the tree (${esc(keyName)} B)" aria-controls="side" aria-expanded="true" aria-keyshortcuts="Control+B Meta+B">${icon('sidebar')}</button></div>
      <div class="sd-t"><div id="tree"></div></div>
      <div id="setup-slot"></div>
      <div class="sd-f">${account}<a class="ib" href="#/settings" data-settings aria-label="Settings" title="Settings">${icon('gear')}</a></div>
    </aside>
    <div class="deck">
      <button type="button" class="ib" id="menu" aria-label="Show the tree" title="Show the tree (${esc(keyName)} B)" aria-controls="side" aria-expanded="false">${icon('sidebar')}</button>
      <div class="content"><main id="main"></main></div>
      <aside id="note" aria-label="Note" inert></aside>
      <div id="ask" class="askl"></div>
    </div>
    <button type="button" class="nav-scrim" id="nav-scrim" aria-label="Close the tree" tabindex="-1"></button>
  </div>`;
}

/**
 * The free room of the graph in window pixels: { x, y, w, h }: the middle without its bar. The tree and the note slide in and out, but
 * the middle has its new size at once, so the graph moves one time only.
 */
export function roomOf(root) {
  const c = root.querySelector('.content')?.getBoundingClientRect();
  if (!c) return { x: 0, y: 0, w: innerWidth, h: innerHeight };
  const bar = root.querySelector('.gp-bar')?.getBoundingClientRect().height || 44;
  // On a wide window the Claude line lies over the graph: its strip is not room either.
  const ask = root.querySelector('#ask')?.getBoundingClientRect();
  const foot = ask?.height ? Math.min(c.bottom, ask.top) : c.bottom;
  return { x: c.left, y: c.top + bar, w: c.width, h: Math.max(0, foot - c.top - bar) };
}

/** Closes the drawer of a narrow window. */
export function closeDrawer(doc = document) {
  if (!doc.body.classList.contains('nav-open')) return;
  doc.body.classList.remove('nav-open');
  sayFold(doc);
}
/** Says to the buttons and the reading order whether the tree is there. */
function sayFold(doc) {
  const { body } = doc;
  const side = doc.getElementById('side');
  if (!side) return;
  const there = matchMedia(NARROW).matches ? body.classList.contains('nav-open') : !body.classList.contains('nav-shut');
  // Folded, it is out of the Tab order and out of the reading order too.
  side.inert = !there;
  doc.getElementById('menu').setAttribute('aria-expanded', String(there));
  doc.getElementById('fold').setAttribute('aria-expanded', String(there));
}

/**
 * Wires the tree's panel of a freshly drawn frame: on a wide window it folds away and comes back (the choice is kept), under 900px it is
 * a drawer over the page. Its key (Ctrl or Cmd+B) and Escape are bound once, for the whole app.
 */
export function foldable(root, doc = document) {
  const { body } = doc;
  const narrow = () => matchMedia(NARROW).matches;
  const side = root.querySelector('#side');
  const set = (there) => {
    if (narrow()) body.classList.toggle('nav-open', there);
    else {
      body.classList.toggle('nav-shut', !there);
      try {
        localStorage.setItem(KEY, there ? 'open' : 'shut');
      } catch {
        /* it still folds, only not next time */
      }
    }
    sayFold(doc);
    if (there)
      (side.querySelector('#tree [tabindex="0"]') ?? side.querySelector('a, button'))?.focus({ preventScroll: true });
    else doc.getElementById('menu')?.focus({ preventScroll: true });
  };
  try {
    body.classList.toggle('nav-shut', localStorage.getItem(KEY) === 'shut');
  } catch {
    /* storage blocked: open */
  }
  body.classList.remove('nav-open');
  sayFold(doc);
  root.querySelector('#fold').onclick = () => set(false);
  root.querySelector('#menu').onclick = () => set(true);
  root.querySelector('#nav-scrim').onclick = () => set(false);
  side.addEventListener('click', (e) => {
    if (e.target.closest('a[href]') && !e.defaultPrevented) closeDrawer(doc);
  });
  if (doc.__cqFold) return;
  doc.__cqFold = true;
  matchMedia(NARROW).addEventListener('change', () => {
    doc.body.classList.remove('nav-open');
    sayFold(doc);
  });
  doc.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
      if (e.target?.closest?.('[contenteditable="true"], dialog[open]')) return;
      const b = doc.getElementById(doc.getElementById('side')?.inert ? 'menu' : 'fold');
      if (b) {
        e.preventDefault();
        b.click();
      }
    } else if (e.key === 'Escape' && doc.body.classList.contains('nav-open')) {
      e.preventDefault();
      doc.getElementById('nav-scrim')?.click();
    }
  });
}
