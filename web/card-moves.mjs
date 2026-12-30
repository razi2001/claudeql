// Moving and sizing the cards of an open view with the hand: the others glide out of the way, and Escape puts everything back.
import { reduced, EASE } from './motion.mjs';
import { movedTo, nearestWidth, phoneSpans } from './cards.mjs';

/** The room between two cards, in px (web/css/views.css). */
const GAP = 32;
const $ = (el, s) => el.querySelector(s);

/**
 * main: the page; S: its state, with the cards as S.blocks; off: aborted when the page goes. cardAt(el) is the place of a card,
 * elOf(card) its element; move(from, to) and size(at, width) say what was done, once it is let go.
 */
export function cardMoves({ main, S, off, cardAt, elOf, move, size }) {
  const glide = (change, but = null) => {
    const grid = $(main, '.vw-grid');
    if (!grid || reduced()) {
      change();
      return;
    }
    const at = new Map([...grid.children].map((el) => [el, [el.offsetLeft, el.offsetTop]]));
    change();
    for (const el of grid.children) {
      const from = at.get(el);
      if (!from || el === but) continue;
      const x = from[0] - el.offsetLeft;
      const y = from[1] - el.offsetTop;
      if (x || y)
        el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], {
          duration: 220,
          easing: EASE.out,
        });
    }
  };
  /** Drags a card by its handle. The others make room as it goes; the order is kept when it is let go, Escape puts it back. */
  const drag = (e, el) => {
    const grid = $(main, '.vw-grid');
    const room = main.closest('.content');
    const from = cardAt(el);
    const r = el.getBoundingClientRect();
    const grab = { x: e.clientX - r.left, y: e.clientY - r.top };
    const start = { x: e.clientX, y: e.clientY };
    const p = { ...start };
    let order = S.blocks.map((b) => elOf(b));
    let on = false;
    let over = null;
    let raf = 0;
    const stop = new AbortController();
    const place = () => {
      const g = grid.getBoundingClientRect();
      el.style.transform = `translate(${p.x - grab.x - g.left - el.offsetLeft}px, ${p.y - grab.y - g.top - el.offsetTop}px)`;
    };
    const arrange = () => {
      const spans = phoneSpans(order.map((x) => S.blocks[cardAt(x)]));
      order.forEach((x, i) => {
        x.style.order = i;
        x.classList.toggle('vw-p1', spans[i] === 1);
        x.classList.toggle('vw-p2', spans[i] === 2);
      });
    };
    const look = () => {
      const hit =
        order.find((x) => {
          if (x === el) return false;
          const b = x.getBoundingClientRect();
          return p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom;
        }) ?? null;
      if (hit && hit !== over) {
        const a = order.indexOf(el);
        const b = order.indexOf(hit);
        glide(() => {
          order = movedTo(order, a, b);
          arrange();
        }, el);
      }
      over = hit;
    };
    const tick = () => {
      const b = room.getBoundingClientRect();
      const v = p.y < b.top + 60 ? -10 : p.y > b.bottom - 60 ? 10 : 0;
      if (v) {
        room.scrollTop += v;
        look();
      }
      place();
      raf = requestAnimationFrame(tick);
    };
    const end = (keep) => {
      stop.abort();
      cancelAnimationFrame(raf);
      if (!on) return;
      const to = order.indexOf(el);
      const back = el.getBoundingClientRect();
      el.classList.remove('drag');
      el.style.transform = '';
      grid.classList.remove('moving');
      if (keep && to !== from) move(from, to);
      else {
        order = S.blocks.map((b) => elOf(b));
        arrange();
        order.forEach((x) => {
          x.style.order = '';
        });
      }
      const here = el.getBoundingClientRect();
      if (!reduced())
        el.animate(
          [{ transform: `translate(${back.left - here.left}px, ${back.top - here.top}px)` }, { transform: 'none' }],
          { duration: 200, easing: EASE.out },
        );
      $(el, '[data-grip]')?.focus({ preventScroll: true });
    };
    const o = { signal: stop.signal };
    addEventListener(
      'pointermove',
      (m) => {
        if (m.pointerId !== e.pointerId) return;
        p.x = m.clientX;
        p.y = m.clientY;
        if (!on) {
          if (Math.hypot(p.x - start.x, p.y - start.y) < 4) return;
          on = true;
          el.classList.add('drag');
          grid.classList.add('moving');
          arrange();
          raf = requestAnimationFrame(tick);
        }
        look();
      },
      o,
    );
    addEventListener(
      'pointerup',
      (m) => {
        if (m.pointerId === e.pointerId) end(true);
      },
      o,
    );
    addEventListener(
      'pointercancel',
      (m) => {
        if (m.pointerId === e.pointerId) end(false);
      },
      o,
    );
    addEventListener(
      'keydown',
      (x) => {
        if (x.key === 'Escape') {
          x.preventDefault();
          x.stopPropagation();
          end(false);
        }
      },
      { ...o, capture: true },
    );
    off.signal.addEventListener(
      'abort',
      () => {
        stop.abort();
        cancelAnimationFrame(raf);
      },
      o,
    );
  };
  /** Drags the right edge of a card: it takes the width nearest to the pointer. */
  const stretch = (e, el) => {
    const grid = $(main, '.vw-grid');
    const i = cardAt(el);
    const left = el.getBoundingClientRect().left;
    const col = (grid.clientWidth + GAP) / 12;
    let { w } = S.blocks[i];
    const stop = new AbortController();
    const o = { signal: stop.signal };
    const set = (n) => {
      if (n !== w) {
        glide(() => {
          el.classList.replace(`vw-w${w}`, `vw-w${n}`);
        }, el);
        w = n;
      }
    };
    grid.classList.add('moving');
    const end = (keep) => {
      stop.abort();
      grid.classList.remove('moving');
      if (keep && w !== S.blocks[i].w) size(i, w);
      else set(S.blocks[i].w);
    };
    addEventListener(
      'pointermove',
      (m) => {
        if (m.pointerId === e.pointerId) set(nearestWidth((m.clientX - left + GAP) / col));
      },
      o,
    );
    addEventListener(
      'pointerup',
      (m) => {
        if (m.pointerId === e.pointerId) end(true);
      },
      o,
    );
    addEventListener(
      'pointercancel',
      (m) => {
        if (m.pointerId === e.pointerId) end(false);
      },
      o,
    );
    addEventListener(
      'keydown',
      (x) => {
        if (x.key === 'Escape') {
          x.preventDefault();
          x.stopPropagation();
          end(false);
        }
      },
      { ...o, capture: true },
    );
  };

  return { glide, drag, stretch };
}
