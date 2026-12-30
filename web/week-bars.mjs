// The weeks of a thing as bars: in the note, across a page, in a row of a list. weekBars() draws them from story().bars (web/story.mjs), plain HTML;
// bindWeekBars() makes them answer: a press takes the whole app to that week and the same bar leads back (goWeek() of web/period.mjs), so do the arrow
// keys, Home and End. Boxes of css/week-bars.css: the markup holds their heights alone, in parts of the highest week, so corners and words keep their
// shape at every width. Tested in test/week-bars.test.mjs.
import { esc, fmt } from './compare.mjs';
import {
  backTo,
  dayPlus,
  dayWords,
  goWeek,
  monthName,
  monthOf,
  monthWords,
  periodName,
  periodWord,
  rangeWords,
  sinceOf,
  weekOf,
} from './period.mjs';
import { CENT, barWords, partWords } from './story.mjs';

/** What stands closer than this to a word that matters more gives way; amounts may come closer. */
const CLEAR = 12;
const CLEAR_SUM = 8;
/** Routines that are less of the highest week are a thin line: in a pale week it is drawn a little stronger. */
const THIN = 0.03;

/** Over a bar an amount has no cents from ten dollars on: it is read beside the others. */
const overBar = (v, unit) =>
  unit !== 'usd' ? fmt(v) : v >= 9.995 ? `$${Math.round(v).toLocaleString('en-US')}` : v ? fmt(v, 'usd') : '$0';
/** Where a second press on the bar leads: "Back to 30 days". */
const backWords = (week) => {
  const to = backTo(week);
  return `Back to ${weekOf(to) ? periodWord(to) : sinceOf(to) ? 'all days' : periodName(to)}`;
};
/** Under a bar: the Monday of its week, or its month, the first of another year with that year; and the whole of it, for the one that is chosen. */
const underWords = (at, first) =>
  !monthOf(at) ? dayWords(at) : first ? monthName(at).replace(/^(...)\w*/, '$1') : monthWords(at);
const wholeWords = (at) => (monthOf(at) ? monthName(at) : rangeWords(at, dayPlus(at, 6)));
/** A week as a screen reader says it: "Last week, $1,890: own work $1,870, routines $20". A part that is nothing is not said. */
const spokenOf = ({ when, text, parts }, names) => {
  const said = (names ?? []).map((x, j) => [x.toLowerCase(), parts?.[j]]).filter(([, v]) => v && v !== '$0');
  return `${when}, ${text}${said.length ? `: ${said.map((x) => x.join(' ')).join(', ')}` : ''}`;
};
/** What each week holds, as the head says it. */
const HEADS = { usd: 'Cost', failed: 'Failed calls', tokens: 'Tokens' };
const share = (v, peak) => (peak > 0 ? (Math.max(0, v) / peak) * 100 : 0).toFixed(2);
/** One box of a bar, so many parts of the highest week high. An svg takes its height from an attribute: the content policy allows no inline style. */
const box = (cls, v, peak) => `<svg class="${cls}" height="${share(v, peak)}%" aria-hidden="true"></svg>`;

/**
 * The weeks as HTML; '' where there is nothing to draw, and for 'wait' the room they will need.
 * bars: of story(), or for a list { weeks: [monday], part?: [bool], values: [n], running, unit?, at?: the bar one stands on, peak?: the highest week of the
 * whole list, so that all its rows have one scale }.
 * stack: [{ tone, values, new }] from the foot up, in place of `parts`: a part of each bar for each kind; `new` is what came on top.
 * With parts (story.mjs) a bar is what people started and over it, in their colour, the routines; the legend right over the bars names both.
 * size: 'note', 'page' (every bar has its amount and its Monday) or 'list' (bars alone, 24 high, no words, no target).
 * tone: the kind whose colour the bars have, else the one of the story, else what stands around them says (--k). label: the head, else "Cost each week".
 * legend: of 'wait', whether there will be one.
 */
export function weekBars(bars, { size = 'note', tone = null, label = null, legend = false } = {}) {
  const cls = `wb wb-${size}`;
  if (bars === 'wait') return `<div class="${cls} wb-wait${legend ? ' wb-two' : ''}" aria-hidden="true"></div>`;
  const n = bars?.weeks?.length ?? 0;
  const { weeks, values, part = [], running = false, parts = null, stack = null, at = null, unit = 'usd' } = bars ?? {};
  const whole = n - (running ? 1 : 0);
  if (!n || (size !== 'list' && whole < 1)) return '';
  const peak = bars.peak ?? Math.max(...values);
  const kind = tone ?? bars.tone;
  const step = bars.by ?? 'week';
  const tint = kind ? ` k-${esc(kind)}` : '';
  const state = (i) =>
    `${running && i === n - 1 ? ' run' : ''}${part[i] ? ' part' : ''}${i === at ? ' at' : ''}`.replace(/^ /, '');
  const none = (v) => (v > 0 ? '' : ' none'); // nothing happened in it: there is nothing to go to
  if (size === 'list')
    return `<span class="${cls}${tint}${at == null ? '' : ' on'}" aria-hidden="true">${values.map((v, i) => box(state(i), v, peak)).join('')}</span>`;

  const say = new Set(bars.say ?? []);
  const change = bars.mark;
  const stacked = (i) =>
    stack
      .filter((x) => x.values[i] > 0)
      .reverse()
      .map((x) => box(`${x.new ? 'wb-t' : 'wb-o'} k-${esc(x.tone)}`, x.values[i], peak))
      .join('');
  // Under half a cent is no part, only the rounding of two sums.
  const own = (i) => Math.max(0, values[i] - parts.runs[i]);
  const halves = (i) =>
    parts.runs[i] < CENT && own(i) < CENT
      ? box('wb-o', values[i], peak)
      : (parts.runs[i] < CENT
          ? ''
          : box(`wb-t k-routine${parts.runs[i] < THIN * peak ? ' wb-thin' : ''}`, parts.runs[i], peak)) +
        (own(i) < CENT ? '' : box('wb-o k-project', own(i), peak));
  const said = values.map((_, i) => barWords({ ...bars, unit }, i));
  // At rest the legend has the parts of the sum over the bars. While the figures of another week are on their way it has those of its bar.
  const now = !parts
    ? null
    : at != null && parts.week !== weeks[at]
      ? said[at].parts
      : parts.now && partWords(parts.now.all, parts.now.runs);
  if (now && at != null) said[at].parts = now;
  const column = (v, i) => {
    const last = running && i === n - 1;
    const words = said[i];
    // Under the bar at rest: the day of the change, the first Monday, the running week; on a page every Monday.
    const under =
      change?.index === i
        ? `<small class="wb-x ink">${esc(dayWords(change.day))}</small>`
        : last
          ? `<small class="wb-x end"><span>this ${step} </span>so far</small>`
          : i === 0 || size === 'page'
            ? `<small class="wb-x${i ? '' : ' first'}">${esc(underWords(weeks[i], !i))}</small>`
            : '';
    const stand = last ? `this ${step} so far` : wholeWords(weeks[i]);
    return (
      `<span class="${`wb-c ${state(i)}${say.has(i) ? ' say' : ''}${none(v)}`.replace(/ +/g, ' ').trim()}" data-week="${weeks[i]}" data-when="${esc(words.when)}" data-sum="${esc(words.text)}" data-spoken="${esc(spokenOf(words, parts?.names))}"` +
      `${words.parts ? ` data-parts="${esc(words.parts.join('|'))}"` : ''}><span class="wb-b"><b class="wb-v">${esc(overBar(v, unit))}</b>` +
      `${stack ? stacked(i) : parts ? halves(i) : box('wb-o', v, peak)}</span>` +
      `${under}<small class="wb-x wb-on">${esc(stand)}</small></span>`
    );
  };
  const head = `${label ?? HEADS[unit] ?? 'Calls'} each ${step}`;
  // A name for each colour in the bars, and none that is not in them. Each amount keeps the room of the longest one, so nothing moves.
  // All weeks together stand for a longer period, so it is the same room on a week and off it.
  const all = (list) => list.reduce((a, b) => a + b, 0);
  const most = parts && partWords(all(values), all(parts.runs));
  const inBars = !parts ? [] : [weeks.some((_, i) => own(i) >= CENT), true];
  const key = inBars.flatMap((is, j) => {
    if (!is) return [];
    const wide = [now, most, ...said.map((x) => x.parts)]
      .map((x) => x?.[j] ?? '')
      .reduce((a, b) => (b.length > a.length ? b : a));
    return `<span class="k-${j ? 'routine' : 'project'}" data-j="${j}"><i aria-hidden="true"></i>${esc(parts.names[j])}<b data-wide="${esc(wide)}">${esc(now?.[j] ?? '')}</b></span>`;
  });
  return (
    `<div class="${cls} wb-n${Math.min(n, 21)}${stack ? ' wb-stack' : ''}${key.length ? ' wb-two' : ''}${tint}${at == null ? '' : ' on'}" data-key="${esc([size, kind, unit, ...weeks, ...values, ...(parts?.runs ?? [])].join())}">` +
    `<div class="wb-h"><h3>${esc(head)}</h3><span class="wb-say"><span class="wb-when"></span><b class="num"></b></span>` +
    `<button type="button" class="wb-back"${at == null ? ' hidden' : ''}>${esc(at == null ? '' : backWords(weeks[at]))}</button></div>` +
    `${key.length ? `<div class="wb-key" data-now="${esc(now?.join('|') ?? '')}">${key.join('')}</div>` : ''}` +
    `<div class="wb-in" role="slider" tabindex="0" aria-label="${esc(head)}" aria-valuemin="0" aria-valuemax="${n - 1}" aria-valuenow="${at ?? whole - 1}" ` +
    `aria-valuetext="${esc(at != null ? spokenOf(said[at], parts?.names) : `${whole} weeks and this one so far`)}">${values.map(column).join('')}</div></div>`
  );
}

// ---------- what stands too close gives way ----------

/** Whether a word from l to r keeps clear of all that are placed. */
const isFree = (placed, { l, r }, gap) => placed.every((p) => r + gap <= p.l || l >= p.r + gap);
/**
 * Which words stand: of a list with the ones that matter most first, each { l, r, short?: { l, r } }, answers for each 'full', 'short' or ''.
 * What comes closer than `gap` to one that stands already gets short, or goes.
 */
export function giveWay(words, gap = CLEAR) {
  const placed = [];
  return words.map((w) => {
    for (const [how, box] of [
      ['full', w],
      ['short', w.short],
    ])
      if (box && isFree(placed, box, gap)) {
        placed.push(box);
        return how;
      }
    return '';
  });
}
/** Puts the words over and under the bars where there is room for them. */
function fit(el) {
  const inner = el.querySelector('.wb-in');
  const room = inner.getBoundingClientRect();
  if (!room.width) return;
  const edge = el.getBoundingClientRect();
  const at = (x) => {
    const r = x.getBoundingClientRect();
    return { l: r.left - edge.left, r: r.right - edge.left, top: r.top };
  };
  const shown = (list) => [...list].filter((x) => getComputedStyle(x).display !== 'none');
  for (const x of el.querySelectorAll('.wb-x, .wb-v')) {
    x.classList.remove('gone', 'short');
    x.style.translate = '';
  }
  // Under them. A date keeps inside the drawing; the one that matters is there whatever happens.
  const under = shown(el.querySelectorAll('.wb-x'));
  const rank = (x) => ['.wb-on', '.ink', '.end', '*'].findIndex((s) => x.matches(s));
  under.sort((a, b) => rank(a) - rank(b));
  const words = under.map((x) => {
    const full = at(x);
    const over = full.r - (edge.right - edge.left);
    const by = full.l < 0 ? -full.l : over > 0 ? -over : 0;
    if (by) x.style.translate = `calc(var(--x, 0px) + ${by}px)`;
    const word = { l: full.l + by, r: full.r + by };
    if (!x.matches('.end')) return word;
    x.classList.add('short');
    word.short = at(x);
    x.classList.remove('short');
    return word;
  });
  giveWay(words).forEach((how, i) => under[i].classList.add(...(how === 'short' ? ['short'] : how ? [] : ['gone'])));
  // Over them: of two that touch the later one stays, and one that is wider than its bar stands over the neighbour it would touch.
  const over = shown(el.querySelectorAll('.wb-v'));
  const last = (x) => (x.closest('.say') ? 0 : 1);
  over.sort((a, b) => last(a) - last(b) || at(b).l - at(a).l);
  const tops = [...el.querySelectorAll('.wb-c')].map((c) => at(c.querySelector('svg')));
  const sums = over.map(at);
  giveWay(sums, CLEAR_SUM).forEach((how, i) => {
    if (!how) return over[i].classList.add('gone');
    const mine = at(over[i].parentNode.querySelector('svg')).top;
    const near = tops.filter((t) => t.r > sums[i].l && t.l < sums[i].r).map((t) => t.top);
    const up = mine - Math.min(mine, ...near);
    if (up > 0) over[i].style.translate = `0 ${-up}px`;
  });
}

// ---------- they answer ----------

const columns = (el) => [...el.querySelectorAll('.wb-c')];
/** The head says the week under the pointer, or its own words again. Of the one that is chosen it says nothing: the note does, and the way back stands there. */
function read(el, to) {
  el.querySelector('.wb-c.pt')?.classList.remove('pt');
  const col = to?.matches('.at') ? null : to;
  el.classList.toggle('reads', Boolean(col));
  col?.classList.add('pt');
  count(el);
  if (!col) return;
  const { when, sum } = col.dataset;
  el.querySelector('.wb-when').textContent = when;
  el.querySelector('.wb-say b').textContent = sum;
}
/** The legend has the parts of the week that is read, else of the one that is chosen, else of the sum over the bars. */
function count(el) {
  const key = el.querySelector('.wb-key');
  if (!key) return;
  const col = el.querySelector('.wb-c.pt') ?? el.querySelector('.wb-c.at');
  const parts = (col?.dataset.parts ?? key.dataset.now).split('|');
  for (const x of key.children) x.querySelector('b').textContent = parts[x.dataset.j] ?? '';
}
/** Stands on the bar i, or on none (-1): it is there before the figures of its week are. */
function stand(el, i) {
  const all = columns(el);
  all.forEach((c, j) => c.classList.toggle('at', i === j));
  el.classList.toggle('on', i >= 0);
  const inner = el.querySelector('.wb-in');
  const back = el.querySelector('.wb-back');
  back.hidden = i < 0;
  if (i >= 0) {
    back.textContent = backWords(all[i].dataset.week);
    inner.setAttribute('aria-valuenow', i);
    inner.setAttribute('aria-valuetext', all[i].dataset.spoken);
  }
  count(el);
  fit(el);
}
const standing = (el) => columns(el).findIndex((c) => c.classList.contains('at'));
/** Takes the app to the week of the bar i; from the one it stands on, back to where one came from. On a number of days no bar is marked. */
function go(el, i) {
  const all = columns(el);
  const went = goWeek(all[i].dataset.week);
  const to = weekOf(went) ?? monthOf(went);
  const at = all.findIndex((c) => c.dataset.week === to);
  stand(el, at);
  if (el.querySelector('.wb-c.pt.at')) read(el, null);
}
/**
 * Where a key leads from the bar i, of n with `whole` ones that are over: from none of them the last whole week. Weeks in which nothing happened (any(i)
 * is false) are gone over; where there is no other one stays. null: no key of the weeks.
 */
export function keyTo(key, i, n, whole, any = () => true) {
  const by = { ArrowLeft: -1, ArrowRight: i < 0 ? -1 : 1, Home: 1, End: -1 }[key];
  if (!by) return null;
  let to = key === 'Home' ? 0 : key === 'End' ? n - 1 : i < 0 ? whole - 1 : i + by;
  while (to >= 0 && to < n && !any(to)) to += by;
  return to >= 0 && to < n ? to : i;
}
/** A drawing that gets another width puts its words again; the first time too, once it is on the screen. */
const sizes =
  typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver((list) => {
        for (const { target } of list)
          if (target.isConnected) fit(target);
          else sizes.unobserve(target);
      });

/** Makes the weeks under root answer to the pointer, a press and the keys. Again after each time they are drawn; what answers already is left alone. */
export function bindWeekBars(root) {
  const all = [...(root?.querySelectorAll?.('.wb[data-key]') ?? [])];
  if (root?.matches?.('.wb[data-key]')) all.push(root);
  for (const el of all) {
    if (el.answers) continue;
    el.answers = true;
    const inner = el.querySelector('.wb-in');
    const on = (type, fn) => inner.addEventListener(type, fn);
    const under = (e) => e.target.closest?.('.wb-c') ?? null;
    on('pointerover', (e) => {
      if (e.pointerType !== 'touch') read(el, under(e));
    });
    on('pointerleave', () => read(el, null));
    const any = (c) => !c.matches('.none:not(.at)');
    // A finger covers two weeks: while it is down the head says which one opens, and it may slide to another one before it is lifted.
    let [from, to, slid] = [null, null, false];
    const touched = (type, fn) => on(type, (e) => e.pointerType === 'touch' && fn(e));
    touched('pointerdown', (e) => {
      [from, to, slid] = [under(e), under(e), false];
      read(el, to);
    });
    touched('pointermove', (e) => {
      const c = inner.ownerDocument.elementFromPoint(e.clientX, e.clientY)?.closest('.wb-c');
      const next = c && inner.contains(c) ? c : null;
      if (!from || next === to) return;
      [to, slid] = [next, true];
      read(el, to);
    });
    touched('pointerup', () => {
      if (slid && to && any(to)) go(el, columns(el).indexOf(to));
      from = null;
    });
    touched('pointercancel', () => {
      from = null;
      read(el, null);
    });
    on('click', (e) => {
      const c = under(e);
      if (c && !slid && any(c)) go(el, columns(el).indexOf(c));
      slid = false;
    });
    on('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const all = columns(el);
      const i = standing(el);
      const whole = all.filter((c) => !c.classList.contains('run')).length;
      const to = keyTo(e.key, i, all.length, whole, (x) => any(all[x]));
      if (to == null) return;
      e.preventDefault();
      if (to !== i) go(el, to);
    });
    el.querySelector('.wb-back').addEventListener('click', () => {
      if (standing(el) >= 0) go(el, standing(el));
      inner.focus({ preventScroll: true });
    });
    sizes?.observe(el);
  }
}

/**
 * Puts html in the place of what is in `box`, and keeps the weeks that are the same: they do not move under the hand, only their strength changes, and
 * the pointer and the keyboard stay on them. What was drawn anew has to be bound again (bindWeekBars does it here for the weeks).
 */
export function drawAround(box, html) {
  const next = box.ownerDocument.createElement('div');
  next.innerHTML = html;
  const [had, has] = [box, next].map((x) => x.querySelector('.wb[data-key]'));
  const depth = (x, top) => {
    let n = 0;
    for (let p = x; p && p !== top; p = p.parentNode) n += 1;
    return n;
  };
  if (!had || had.dataset.key !== has?.dataset.key || depth(had, box) !== depth(has, next)) {
    const keys = had?.querySelector('.wb-in') === box.ownerDocument.activeElement;
    box.innerHTML = html;
    if (keys) box.querySelector('.wb-in')?.focus({ preventScroll: true });
  } else {
    // From the weeks outwards: what stands beside them is taken from the new page, what they stand in only gets its new class.
    for (let [a, b] = [had, has]; ; [a, b] = [a.parentNode, b.parentNode]) {
      const [p, q] = [a.parentNode, b.parentNode];
      const all = [...q.childNodes];
      for (const x of [...p.childNodes]) if (x !== a) x.remove();
      a.before(...all.slice(0, all.indexOf(b)));
      a.after(...all.slice(all.indexOf(b) + 1));
      if (p === box) break;
      p.className = q.className;
    }
    same(had, has);
  }
  bindWeekBars(box);
}
/** The weeks that stay take over what the new ones say. */
function same(had, has) {
  const reads = had.querySelector('.wb-c.pt');
  const [olds, news] = [columns(had), columns(has)];
  had.className = has.className;
  olds.forEach((c, i) => {
    c.className = news[i].className;
    for (const x of c.querySelectorAll('.wb-x')) x.remove();
    c.append(...news[i].querySelectorAll('.wb-x'));
    // Of a context the part that is new: it can be another one in another period, or none.
    const [a, b] = [c, news[i]].map((x) => x.querySelector('.wb-b'));
    if (a.innerHTML !== b.innerHTML) a.replaceChildren(...b.childNodes);
    for (const k of ['parts', 'spoken']) if (news[i].dataset[k]) c.dataset[k] = news[i].dataset[k];
  });
  had.querySelector('.wb-key')?.replaceWith(has.querySelector('.wb-key'));
  had.querySelector('h3').textContent = has.querySelector('h3').textContent;
  const [back, now] = [had, has].map((x) => x.querySelector('.wb-back'));
  back.hidden = now.hidden;
  back.textContent = now.textContent;
  const [a, b] = [had, has].map((x) => x.querySelector('.wb-in'));
  for (const k of ['aria-valuenow', 'aria-valuetext', 'aria-label']) a.setAttribute(k, b.getAttribute(k));
  read(had, reads);
  fit(had);
}
