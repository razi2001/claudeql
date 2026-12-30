// Menus behind a button (a [data-dl] button and its .pop): one open at a time, drawn in the browser's top layer, so no
// list, table or card can cut them. They open upward when there is no room below and stay inside the screen.
// Closed by Escape, a click outside, a scroll that moves their button, or a pick; the focus goes back to the button.

const GAP = 6;
const EDGE = 8;

/**
 * Where a menu goes, in screen pixels. btn: the button's { top, bottom, left, right }; pop: the menu's { w, h };
 * view: the screen's { w, h }. align: which edges line up, 'end' (right) or 'start' (left).
 * Returns { left, top, maxH, up }: maxH is the room on the side it opens to (the menu scrolls past it).
 */
export function placeMenu(btn, pop, view, { align = 'end' } = {}) {
  const below = view.h - btn.bottom - GAP - EDGE;
  const above = btn.top - GAP - EDGE;
  const up = pop.h > below && above > below;
  const maxH = Math.max(0, up ? above : below);
  const h = Math.min(pop.h, maxH);
  const left = Math.max(EDGE, Math.min(align === 'start' ? btn.left : btn.right - pop.w, view.w - EDGE - pop.w));
  return { left, top: up ? btn.top - GAP - h : btn.bottom + GAP, maxH, up };
}

/** The item an arrow, Home or End goes to, from item i of n (-1: none yet); null for any other key. */
export function menuStep(key, i, n) {
  if (!n) return null;
  if (key === 'ArrowDown') return (i + 1) % n;
  if (key === 'ArrowUp') return (i <= 0 ? n : i) - 1;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

let OPEN = null; // { btn, pop, temp, x, y }

const itemsOf = (pop) => [...pop.querySelectorAll('a[href], button:not(:disabled)')];
/** Those one sees in an open menu: some are there for a phone only. */
const shownOf = (pop) => itemsOf(pop).filter((x) => x.getClientRects().length);

function place({ btn, pop }) {
  const r = btn.getBoundingClientRect();
  const s = pop.style;
  s.maxHeight = '';
  // The account menu is as wide as its button; the others are as wide as their words.
  if (btn.dataset.dl === 'fit') s.width = `${r.width}px`;
  const { left, top, maxH, up } = placeMenu(
    r,
    { w: pop.offsetWidth, h: pop.offsetHeight },
    { w: innerWidth, h: innerHeight },
    { align: btn.dataset.dl === 'start' ? 'start' : 'end' },
  );
  if (pop.offsetHeight > maxH) {
    s.maxHeight = `${maxH}px`;
    s.overflowY = 'auto';
  }
  s.left = `${left}px`;
  s.top = `${top}px`;
  pop.classList.toggle('up', up);
}

/** Closes the open menu. The focus goes back to its button when it was in the menu (or with focus: true). */
export function closeMenu({ focus = false } = {}) {
  if (!OPEN) return;
  const { btn, pop, temp } = OPEN;
  OPEN = null;
  const inside = pop.contains(document.activeElement);
  btn.closest('.dl')?.classList.remove('open');
  btn.setAttribute('aria-expanded', 'false');
  if (pop.isConnected && pop.matches(':popover-open')) pop.hidePopover();
  if (temp) pop.remove();
  if ((focus || inside) && btn.isConnected) btn.focus({ preventScroll: true });
}

/** Opens pop beside btn. at: the item that takes the focus ('first', 'last', or null for none). temp: it is removed when closed. */
export function openMenu(btn, pop, { at = 'first', temp = false } = {}) {
  closeMenu();
  btn.closest('.dl')?.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  pop.classList.add('pop-top');
  if (pop.showPopover) {
    pop.popover = 'manual';
    pop.showPopover();
  }
  const r = btn.getBoundingClientRect();
  OPEN = { btn, pop, temp, x: r.left, y: r.top };
  place(OPEN);
  const items = shownOf(pop);
  if (at) (at === 'last' ? items[items.length - 1] : items[0])?.focus({ preventScroll: true });
}

/** Makes every [data-dl] button under root open the .dl-pop next to it. data-dl="start" lines up the left edges. */
export function wireMenus(root) {
  root.querySelectorAll('[data-dl]').forEach((b) => {
    const pop = b.parentElement.querySelector('.dl-pop');
    if (!pop) return;
    b.setAttribute('aria-haspopup', 'true');
    b.setAttribute('aria-expanded', 'false');
    if (pop.classList.contains('dl-menu')) {
      pop.setAttribute('role', 'menu');
      itemsOf(pop).forEach((x) => {
        const box = x.querySelector('.cb');
        x.tabIndex = -1;
        x.setAttribute('role', box ? 'menuitemcheckbox' : 'menuitem');
        if (box) x.setAttribute('aria-checked', String(box.classList.contains('on')));
      });
    }
    b.onclick = (e) => {
      e.stopPropagation();
      if (OPEN?.btn === b) closeMenu({ focus: true });
      else openMenu(b, pop);
    };
    b.onkeydown = (e) => {
      if (OPEN?.btn === b || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      e.preventDefault();
      e.stopPropagation();
      openMenu(b, pop, { at: e.key === 'ArrowUp' ? 'last' : 'first' });
    };
  });
}

/**
 * The focus ring is for the keyboard. Safari goes by the last press on a field instead: a menu opened with the mouse shows the ring, and
 * the arrows after a click in a list do not. So each focus a script gives says whether a key led to it. Fields are left to the browser.
 * It listens on the window: the listeners of a page come after it.
 */
export function ringForKeys(win) {
  let key = false;
  win.addEventListener(
    'pointerdown',
    () => {
      key = false;
    },
    true,
  );
  win.addEventListener(
    'keydown',
    (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) key = true;
    },
    true,
  );
  const proto = win.HTMLElement.prototype,
    dialog = win.HTMLDialogElement.prototype;
  const { focus } = proto,
    { showModal } = dialog;
  const field = (x) => /^(INPUT|SELECT|TEXTAREA)$/.test(x.tagName);
  proto.focus = function (o) {
    focus.call(this, field(this) ? o : { focusVisible: key, ...o });
  };
  // A dialog gives the focus to its first button by itself: Safari shows the ring there too.
  dialog.showModal = function () {
    showModal.call(this);
    const a = this.querySelector(':focus-visible');
    if (a && !key && !field(a)) {
      a.blur();
      a.focus();
    }
  };
}

/** The listeners all menus share. Call once. */
export function installMenus(doc = globalThis.document) {
  if (!doc?.addEventListener || doc.__menusInstalled) return;
  doc.__menusInstalled = true;
  // Capture: Escape closes the menu only, not the drawer or the page behind it.
  doc.addEventListener(
    'keydown',
    (e) => {
      if (!OPEN) return;
      const { btn, pop } = OPEN;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeMenu({ focus: true });
        return;
      }
      if (!pop.contains(e.target) && e.target !== btn) return;
      // Tab leaves from the button, as if the menu was never there.
      if (e.key === 'Tab') {
        closeMenu({ focus: true });
        return;
      }
      const items = shownOf(pop);
      const to = menuStep(e.key, items.indexOf(doc.activeElement), items.length);
      if (to == null) return;
      e.preventDefault();
      e.stopPropagation();
      items[to].focus();
    },
    true,
  );
  doc.addEventListener(
    'pointerdown',
    (e) => {
      if (OPEN && !OPEN.pop.contains(e.target) && !OPEN.btn.contains(e.target)) closeMenu();
    },
    true,
  );
  // A pick closes the menu once its own handler ran; a handler that stops the click keeps it open.
  doc.addEventListener('click', (e) => {
    if (OPEN && !OPEN.btn.contains(e.target)) closeMenu();
  });
  // A scroll inside the menu is fine; one that moves the button closes it.
  const moved = () => {
    if (!OPEN) return;
    const r = OPEN.btn.getBoundingClientRect();
    if (!OPEN.btn.isConnected || Math.abs(r.top - OPEN.y) > 2 || Math.abs(r.left - OPEN.x) > 2) closeMenu();
  };
  doc.addEventListener('scroll', moved, { capture: true, passive: true });
  doc.defaultView?.addEventListener('resize', () => closeMenu());
  doc.defaultView?.addEventListener('hashchange', () => closeMenu());
}
