// Motion, the same everywhere: three curves, a number that counts, content that swaps with a short fade. Everything checks reduced()
// first: people who ask for less motion get the end state at once.
// Only transform and opacity move here (the Web Animations API, so the page's CSP allows it).
import { fmt } from './compare.mjs';

/** The three curves, as the CSS tokens --ease-out, --ease-in-out and --spring say them. */
export const EASE = {
  out: 'cubic-bezier(.2, .8, .2, 1)',
  inOut: 'cubic-bezier(.65, 0, .35, 1)',
  spring: 'cubic-bezier(.34, 1.4, .64, 1)',
};

/** ms in which every sum on the screen rolls to another one: the note, the graph and the tree in one movement, with the ease of countUp (web/what-if-page.mjs). */
export const ROLL = 520;
/** An amount as it is written, as a number; null for any other words. */
export const moneyOf = (text) => (/^\$[\d,]+(\.\d+)?$/.test(text ?? '') ? Number(text.replace(/[$,]/g, '')) : null);

/** True when the person asked for less motion (or there is no window to ask). */
export function reduced(win = globalThis) {
  try {
    return !win.matchMedia || win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return true;
  }
}

const frame = (win) =>
  win.requestAnimationFrame ? (f) => win.requestAnimationFrame(f) : (f) => setTimeout(() => f(Date.now()), 16);
const now = (win) => (win.performance?.now ? win.performance.now() : Date.now());

/**
 * Counts a number from `from` to `to` in el, each frame written with fmt(value, unit). Ends on the exact formatted value.
 * Sets it at once under reduced motion, when the move is under 1%, or when from is not a number.
 * Returns a function that stops it (and writes the end value). opts: { unit = 'count', ms = 450, win }
 */
export function countUp(el, from, to, { unit = 'count', ms = 450, win = globalThis } = {}) {
  const end = fmt(to, unit);
  if (!el) return () => {};
  const a = Number(from);
  const b = Number(to);
  const small = !Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) <= Math.abs(b) * 0.01;
  if (reduced(win) || small || ms <= 0) {
    el.textContent = end;
    return () => {};
  }
  let stop = false;
  const t0 = now(win);
  const ease = (t) => 1 - (1 - t) ** 3;
  const step = () => {
    if (stop) return;
    const t = Math.min(1, (now(win) - t0) / ms);
    el.textContent = t >= 1 ? end : fmt(a + (b - a) * ease(t), unit);
    if (t < 1) frame(win)(step);
  };
  el.textContent = fmt(a, unit);
  frame(win)(step);
  return () => {
    stop = true;
    el.textContent = end;
  };
}

/** Plays a page's entry on el: opacity 0 → 1 and 4px up, 160ms. Nothing under reduced motion. */
export function pageIn(el, win = globalThis) {
  if (!el || reduced(win)) return;
  el.classList.remove('page-in');
  void el.offsetWidth; // restart the animation
  el.classList.add('page-in');
}
