// Where one was on a page: how far it was scrolled, how many rows were shown, which folds were open, which link had the focus. Kept per entry of the
// history, for this tab: Back and Forward give the place back, a link opens the page at its top.

/** How many places are kept. */
const MOST = 60;

/**
 * Follows the history of win. scroller() is the box that scrolls, page() the page in it.
 * mark(): call it on hashchange, before the page draws. shown: rows of the page that comes, when it comes back (0 else).
 * back(): call it once the page is drawn: it opens the folds and scrolls, and again while the page still grows.
 * top(): how far the page that comes was scrolled, for one that goes there itself while it draws. back() then has nothing left to do.
 */
export function createPlace(win, { scroller, page }) {
  const kept = new Map();
  let n = 0;
  let at = null;
  let want = null;
  let stop = () => {};
  const put = () => {
    n += 1;
    at = `${Date.now().toString(36)}-${n}`;
    win.history.replaceState({ ...(win.history.state ?? {}), at }, '');
  };
  const folds = () => [...(page()?.querySelectorAll('details') ?? [])];
  const nameOf = (d) => d.dataset.fold || d.id || d.className;
  const links = (href) =>
    [...(page()?.querySelectorAll('a[href]') ?? [])].filter((a) => a.getAttribute('href') === href);
  /** What has the focus: a link { href, i: which of those to that place }, or a title { id }; else null. */
  const held = () => {
    const el = win.document?.activeElement;
    if (!page()?.contains?.(el)) return null;
    const href = el.getAttribute('href');
    return href ? { href, i: links(href).indexOf(el) } : el.id ? { id: el.id } : null;
  };
  const read = () => ({
    held: held(),
    top: scroller()?.scrollTop ?? 0,
    shown: Number(page()?.querySelector('[data-shown]')?.dataset.shown) || 0,
    open: folds()
      .map((d, i) => (d.open ? `${i}:${nameOf(d)}` : ''))
      .filter(Boolean),
  });
  if (win.history.state?.at) at = win.history.state.at;
  else put();
  return {
    get shown() {
      return want?.shown ?? 0;
    },
    top() {
      const top = want?.top ?? 0;
      want = null;
      return top;
    },
    mark() {
      stop();
      const now = win.history.state?.at ?? null;
      if (now === at) {
        want = null;
        return;
      } // the same entry with another address: a new page in the old one's place
      kept.delete(at);
      kept.set(at, read());
      if (kept.size > MOST) kept.delete(kept.keys().next().value);
      want = now ? (kept.get(now) ?? null) : null;
      if (now) at = now;
      else put();
    },
    back() {
      const w = want;
      if (!w) return;
      want = null;
      const go = () => {
        folds().forEach((d, i) => {
          if (!d.open && w.open.includes(`${i}:${nameOf(d)}`)) d.open = true;
        });
        const box = scroller();
        if (!box) return true;
        box.scrollTop = w.top;
        const { document: doc } = win;
        if (w.held && (doc.activeElement === doc.body || doc.activeElement?.tabIndex < 0))
          (w.held.id ? doc.getElementById(w.held.id) : links(w.held.href)[w.held.i])?.focus({ preventScroll: true });
        return Math.abs(box.scrollTop - w.top) < 2;
      };
      // A page whose rows come later is not tall enough yet: again for a moment, until the reader moves by themselves.
      if (go()) return;
      const end = win.performance.now() + 2500;
      let timer = 0;
      const off = () => {
        win.clearTimeout(timer);
        for (const e of ['wheel', 'pointerdown', 'keydown', 'touchstart']) win.removeEventListener(e, off, true);
        stop = () => {};
      };
      const again = () => {
        if (go() || win.performance.now() > end) off();
        else timer = win.setTimeout(again, 80);
      };
      for (const e of ['wheel', 'pointerdown', 'keydown', 'touchstart']) win.addEventListener(e, off, true);
      stop = off;
      timer = win.setTimeout(again, 80);
    },
  };
}
