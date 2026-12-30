// The weeks of a question, drawn: one point for each week agents answered it in, on a scale from 0 to 100% yes. A week with few answers is a hollow
// point and no line leads to it. Where they say something else since a day, that day is marked, and what they said before and since are two level
// lines: from 48% to 86% in one look. Everything drawn comes from timeOf() (web/question-time.mjs). Places are in percent of the drawing, so it fits
// every width, and circles stay round. Boxes of css/campaigns.css. Tested in test/question-weeks.test.mjs.
import { esc } from './compare.mjs';
import { dayPlus, dayWords, mondayOf, rangeWords, today as todayIs } from './period.mjs';
import { SOLID, share, timeWords } from './question-time.mjs';

const DAY = 86400000;
/** Between two dates under the drawing there is room for them, on a wide screen and on a phone, as a part of its width. */
const NEAR = { left: 0.1, right: 0.12 };
const NEAR_PHONE = { left: 0.24, right: 0.27 };
/** Beside the scale a level says its number; an end of the scale that stands that close says nothing. */
const CLEAR = 0.16;

const daysFrom = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const pc = (x) => `${(x * 100).toFixed(2)}%`;
/** The height of a share: 100% yes is at the top. */
const at = (x) => pc(1 - (x.n ? x.yes / x.n : 0));

/** Under four weeks, or with one week that has enough answers, there is no evolution to see: the words beside it say all there is. */
const WEEKS = 4;
/** Where everything stands: { n: how many weeks, points: [{ x, y, solid, when, text }], turn: { x, day, from, before, now } | null, live, first, last }, or null where there is no evolution to see. */
export function placesOf(time, { live = true, today = todayIs() } = {}) {
  if (!time?.weeks?.length) return null;
  const from = time.weeks[0].from;
  const end = live ? mondayOf(today) : time.weeks.at(-1).from;
  const n = Math.max(daysFrom(from, end), daysFrom(from, time.weeks.at(-1).from)) / 7 + 1;
  if (n < WEEKS || time.weeks.filter((w) => w.n >= SOLID).length < 2) return null;
  const x = (day) => daysFrom(from, day) / (n * 7);
  const running = live ? mondayOf(today) : null;
  return {
    n,
    live,
    first: time.first,
    last: time.last,
    points: time.weeks.map((w) => ({
      x: x(w.from) + 0.5 / n,
      y: at(w),
      solid: w.n >= SOLID,
      when: w.from === running ? 'this week so far' : rangeWords(w.from, dayPlus(w.from, 6)),
      text: `${share(w)} yes, ${w.yes} of ${w.n}`,
    })),
    turn: time.turn
      ? { ...time.turn, x: x(time.turn.day), from: time.turn.from ? Math.max(0, x(time.turn.from)) : 0 }
      : null,
  };
}

const line = (cls, x1, y1, x2, y2) => `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
/** The points, and the lines between two weeks that follow each other and both have enough answers. */
function pointsHtml(p, r) {
  const joined = p.points
    .slice(1)
    .map((b, i) => [p.points[i], b])
    .filter(([a, b]) => a.solid && b.solid && Math.round((b.x - a.x) * p.n) === 1)
    .map(([a, b]) => line('qw-j', pc(a.x), a.y, pc(b.x), b.y))
    .join('');
  return `${joined}${p.points.map((q) => `<circle class="${q.solid ? 'qw-p' : 'qw-p few'}" cx="${pc(q.x)}" cy="${q.y}" r="${q.solid ? r : r - 0.75}"/>`).join('')}`;
}
const levels = (p, time) =>
  p.turn
    ? line('qw-l was', pc(p.turn.from), at(p.turn.before), pc(p.turn.x), at(p.turn.before)) +
      line('qw-l', pc(p.turn.x), at(p.turn.now), '100%', at(p.turn.now))
    : time.steady
      ? line('qw-l', '0%', at(time), '100%', at(time))
      : '';

/**
 * The weeks of a yes or no as HTML, or '' where placesOf() has none. time: of timeOf().
 * live: it is still asked, so the drawing goes on to this week; else it ends with its last answer.
 * size: 'page' (it answers the pointer and the keys), 'note' (the head of the note says the week under the pointer), or 'list', a picture in a row that
 * says the same in words.
 */
export function questionWeeks(time, { size = 'page', live = true, today = todayIs() } = {}) {
  const p = placesOf(time, { live, today });
  if (!p) return '';
  const small = size === 'list';
  const turn = p.turn && line('qw-t', pc(p.turn.x), '0%', pc(p.turn.x), '100%');
  const drawn = `${small ? '' : `${line('qw-g', '0%', '0%', '100%', '0%')}${line('qw-g', '0%', '50%', '100%', '50%')}`}${line('qw-g base', '0%', '100%', '100%', '100%')}${turn ?? ''}${levels(p, time)}${pointsHtml(p, p.n > 40 ? 2.5 : small ? 2.25 : 4)}`;
  if (small) return `<svg class="qw-list" aria-hidden="true">${drawn}</svg>`;

  // Beside it: the scale, and the two numbers the lines stand at. Under it: the first day, the day of the change, and where it ends.
  const now = p.turn ? p.turn.now : time.steady ? time : null;
  const high = now ? now.yes / now.n : null;
  const end = (v, words) =>
    high != null && Math.abs(high - v) < CLEAR
      ? ''
      : `<text x="100%" y="${pc(1 - v)}" text-anchor="end">${words}</text>`;
  const level = (x, cls, side = 'end') =>
    `<text class="${cls}" x="${side === 'end' ? '100%' : 0}" y="${at(x)}" text-anchor="${side}">${share(x)}</text>`;
  const near = (side, x) => (x < NEAR[side] ? ' gone' : x < NEAR_PHONE[side] ? ' narrow' : '');
  const [l, r] = p.turn ? [near('left', p.turn.x), near('right', 1 - p.turn.x)] : ['', ''];
  const days = [
    `<text class="qw-d${l}" x="0" y="50%">${esc(dayWords(p.first))}</text>`,
    p.turn
      ? `<text class="qw-d ink" x="${pc(p.turn.x)}" y="50%" text-anchor="middle">${esc(dayWords(p.turn.day))}</text>`
      : '',
    `<text class="qw-d${r}" x="100%" y="50%" text-anchor="end">${esc(p.live ? 'this week' : dayWords(p.last))}</text>`,
  ].join('');
  const col = (q) =>
    `<rect class="qw-c" x="${pc(q.x - 0.5 / p.n)}" width="${pc(1 / p.n)}" height="100%" ${size === 'note' ? `data-day="${esc(`${q.when}, ${q.text}`)}"` : `data-when="${esc(q.when)}" data-text="${esc(q.text)}"`}/>`;
  const last = p.points.at(-1);
  const drawing =
    `${p.turn ? `<svg class="qw-was" aria-hidden="true">${level(p.turn.before, 'qw-n was', 'start')}</svg>` : ''}` +
    `<svg class="qw-plot" aria-hidden="true">${p.points.map(col).join('')}${drawn}</svg>` +
    `<svg class="qw-now" aria-hidden="true">${end(1, '100%')}${end(0, '0%')}${now ? level(now, 'qw-n') : ''}</svg>` +
    `<svg class="qw-x" aria-hidden="true">${days}</svg>`;
  if (size === 'note')
    return `<div class="qw in-note${p.turn ? ' two' : ''}"><div class="qw-in">${drawing}</div></div>`;
  return (
    `<div class="qw${p.turn ? ' two' : ''}"><div class="qw-h"><h3>Yes each week</h3><span class="qw-say"><span class="qw-when"></span><b class="num"></b></span></div>` +
    `<div class="qw-in" role="slider" tabindex="0" aria-label="Yes each week. ${esc(timeWords(time))}" aria-valuemin="0" aria-valuemax="${p.points.length - 1}" ` +
    `aria-valuenow="${p.points.length - 1}" aria-valuetext="${esc(`${last.when}, ${last.text}`)}">${drawing}</div></div>`
  );
}

/** The drawings of a page answer: the head says the week under the pointer; the arrow keys, Home and End go from week to week. */
export function bindQuestionWeeks(root) {
  for (const el of root.querySelectorAll('.qw')) {
    const inner = el.querySelector('.qw-in');
    const all = [...el.querySelectorAll('.qw-c')];
    const dots = [...el.querySelectorAll('.qw-p')];
    const read = (i) => {
      el.classList.toggle('reads', i >= 0);
      all.forEach((c, j) => c.classList.toggle('pt', i === j));
      dots.forEach((c, j) => c.classList.toggle('pt', i === j));
      if (i < 0) return;
      const { when, text } = all[i].dataset;
      el.querySelector('.qw-when').textContent = when;
      el.querySelector('.qw-say b').textContent = text;
      inner.setAttribute('aria-valuenow', i);
      inner.setAttribute('aria-valuetext', `${when}, ${text}`);
    };
    const over = (e) => read(all.indexOf(e.target.closest?.('.qw-c')));
    inner.addEventListener('pointerover', over);
    inner.addEventListener('pointerdown', over);
    inner.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') read(-1);
    });
    inner.addEventListener('blur', () => read(-1));
    inner.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const here = all.findIndex((c) => c.classList.contains('pt'));
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      const to =
        e.key === 'Home'
          ? 0
          : e.key === 'End' || (by && here < 0)
            ? all.length - 1
            : by
              ? Math.max(0, Math.min(all.length - 1, here + by))
              : e.key === 'Escape' && here >= 0
                ? -1
                : null;
      if (to == null) return;
      e.preventDefault();
      read(to);
    });
  }
}
