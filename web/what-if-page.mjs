// The question on the screen (web/what-if.mjs has the sums): the note that asks it, the sign over the graph while the amounts are not
// today's, and what one can press. web/graph-page.mjs draws the map this one answers (at) instead of today's, and puts the sign into
// its bar; the graph, the tree and the notes are the same, in another state. Nothing is kept: the price and the cuts are in the address.
import { esc, fmt, displayName } from './compare.mjs';
import { datesOf, fixedDays, periodParams, periodWord } from './period.mjs';
import { LOCAL } from './local.mjs';
import { amount, hrefOf, viewOf } from './world.mjs';
import { graphOf } from './graph-data.mjs';
import { noteOf } from './notes.mjs';
import { countUp, moneyOf, reduced, ROLL } from './motion.mjs';
import { claudeButton } from './claude.mjs';
import { wayTo } from './next-steps.mjs';
import {
  SIDES,
  ON_SONNET,
  question,
  listTitle,
  lineOf,
  answerOf,
  worldAt,
  graphAt,
  dotOf,
  reasonOf,
  alsoOf,
  signOf,
  lostOf,
  savedOf,
  heardOf,
  copyOf,
} from './what-if.mjs';

const svg = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
const CROSS = svg('m4.5 4.5 7 7m0-7-7 7');
const usd = (v) => fmt(v, 'usd');
/** A state at today's price. */
export const today = ({ price, cut, ...s }) => s;
/** The way from any place to the question and its list. */
const listHref = (state) =>
  hrefOf(state, { at: 'home', all: false, project: null, name: null, kind: 'project', id: null });

// ---------- the note ----------

/** Two words of which one holds, as Stop and Once a day, or the two prices. list: [[what a press asks for, the word, whether it holds]]. */
const wordsHtml = (key, label, list) =>
  `<span class="wx-o" role="group" aria-label="${esc(label)}">${list.map(([v, words, on]) => `<button type="button" data-${key}="${esc(v)}" aria-pressed="${on}">${esc(words)}</button>`).join('')}</span>`;
/** One thing one could cut: its name, the fact that decides, and what goes with it. Ticked, a routine that runs often can run once a day instead. */
const rowHtml = (a, l) => {
  const two = l.on && l.once != null;
  const why = alsoOf(l) || (two ? '' : reasonOf(l, a));
  // A long name gives way: without "on Sonnet" one would read that all of the project goes.
  const label =
    l.kind === 'cheaper' ? `<span>${esc(displayName(l.name))}</span> <span>${ON_SONNET}</span>` : esc(l.label);
  const ways = [
    [l.id, 'Stop', l.on === 'stop'],
    [`daily.${l.name}`, 'Once a day', l.on === 'daily'],
  ];
  return (
    `<div class="wx-r${l.on ? ' on' : ''}"${l.dot ? ` data-id="${esc(l.dot)}"` : ''}><label><input type="checkbox" value="${esc(l.id)}"${l.on ? ' checked' : ''}><span class="wx-t">${label}</span><span class="wx-v num">${l.on ? '−' : ''}${esc(usd(l.saves))}</span>${why ? `<span class="wx-w">${esc(why)}</span>` : ''}</label>` +
    `${two ? `<div class="wx-b">${wordsHtml('way', l.label, ways)}</div>` : ''}</div>`
  );
};
/** a: answerOf(). failed: the list did not load. */
export function askHtml(a, { days, failed = false } = {}) {
  const list = failed
    ? '<p class="wx-h">The list did not load.</p><button type="button" class="btn wx-again" data-again>Try again</button>'
    : a.waits
      ? '<div class="wx-r" aria-hidden="true"></div>'.repeat(4)
      : a.lines.map((l) => rowHtml(a, l)).join('') || '<p class="wx-h">Nothing big enough to cut yet.</p>';
  const saved = savedOf(a);
  const act = wayTo(a, days);
  const sides = SIDES.map(([p, words]) => [p, words, p === a.price]);
  return `<div class="nt-k wx-k"><i aria-hidden="true"></i><span>All projects, ${esc(periodWord(days))}</span></div>
    <h2 class="nt-h" tabindex="-1">${esc(question(a.price))}</h2>
    <p class="nt-n num">${esc(usd(a.total))}</p>
    <div class="nt-w wx-l">${a.price === 1 && !a.n ? '' : `<span class="num">Today ${esc(usd(a.today))}</span>`}${wordsHtml('price', 'Price', sides)}</div>
    <section class="nt-s wx-s"><h3>${esc(listTitle(a.price))}</h3>${list}</section>
    ${a.lines.some((l) => l.kind === 'cheaper') ? '<p class="wx-h">On Sonnet the work may need more tokens, or not come out as well.</p>' : ''}
    <p class="wx-h">Estimated at API list prices. ClaudeQL knows what work costs, not what it is worth.</p>
    ${saved ? `<div class="nt-a wx-f"><p><b class="num">${esc(saved[0])}</b> ${esc(saved[1])}</p>${act ? claudeButton({ ...act, tone: 'quiet' }) : ''}<button type="button" class="btn" data-copy>Copy list</button></div>` : ''}`;
}

/** Makes a like b and keeps every element that stays: what has the focus keeps it, and a colour can glide to its next one. */
function morph(a, b) {
  const old = [...a.childNodes];
  const next = [...b.childNodes];
  next.forEach((n, i) => {
    const o = old[i];
    if (!o) a.append(n);
    else if (o.nodeName !== n.nodeName) o.replaceWith(n);
    else if (n.nodeType === 3) {
      if (o.data !== n.data) o.data = n.data;
    } else {
      for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
      for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
      if (n.type === 'checkbox') o.checked = n.hasAttribute('checked');
      morph(o, n);
    }
  });
  for (const o of old.slice(next.length)) o.remove();
}

/**
 * From which amount the large number of the question rolls. opens: another note stood there before; stood: its number, or null; turn: the sums of the graph roll
 * with this picture, { here: at the same place }, or null. Opened by its address, or from another place at the same price, it says its amount at once, as the graph does.
 */
export const rollsFrom = ({ opens, stood, turn }, answer) =>
  !opens || turn?.here ? (stood ?? answer.today) : turn ? answer.today : answer.total;

/** get(url): what the server says, once while the data is the same; again(): the list came, draw; note: web/note.mjs; copy(text): a promise of true. */
export function askWhatIf({ get, again, note, copy, signal }) {
  let now = null; // what is asked: { raw, list, key, state, map, answer }, or null at today's price
  let got = null; // the list of the server: { raw, days, asked, list, waits, failed }
  let stop = () => {}; // the number that rolls
  let last = null; // the place of the last picture, and what was asked there: { place, key }
  let turn = null; // another price or cut than in the last picture, while this one is drawn: { here: at the same place }
  let ticked = null; // the line one has just pressed, until it is drawn
  const el = note.el;
  /** The large number of the note, whichever element it is: the note can be drawn again while it rolls. */
  const number = {
    get textContent() {
      return el.querySelector('.nt-n')?.textContent;
    },
    set textContent(t) {
      const n = el.querySelector('.nt-n');
      if (n) n.textContent = t;
    },
  };
  /** The same place at another price: its number goes with the sums of the graph, back to today's too. The question rolls its own (fill). */
  function follow(state) {
    const next = { place: hrefOf(today(state)), key: JSON.stringify([state.price, state.cut]) };
    const turns = last?.place === next.place && last.key !== next.key;
    turn = last && last.key !== next.key ? { here: turns } : null;
    last = next;
    queueMicrotask(() => {
      turn = null;
    }); // by then it is drawn
    if (state.price && state.at === 'home' && !state.all) return;
    const from = moneyOf(number.textContent);
    stop();
    stop = () => {};
    if (turns && from != null)
      queueMicrotask(() => {
        const to = moneyOf(number.textContent);
        if (to != null && !signal.aborted) stop = countUp(number, from, to, { unit: 'usd', ms: ROLL });
      });
  }

  /** Asks the server for what could be cut, when it is not known: other data, another period, or an address that names something else. */
  function load(raw, { days, cut }) {
    const ids = [...new Set(cut.map(lineOf))];
    if (
      raw.days !== days ||
      (got?.raw === raw &&
        (got.waits ||
          got.failed ||
          ids.every((id) => got.asked.includes(id) || got.list.lines.some((l) => l.id === id))))
    )
      return;
    const mine = (got = {
      raw,
      days,
      asked: ids,
      list: got?.days === days ? got.list : null,
      waits: true,
      failed: false,
    });
    get(
      `/api/app/cuts?${new URLSearchParams([...Object.entries(periodParams(days)), ...ids.map((id) => ['cut', id])])}`,
    )
      .then(
        (list) => {
          mine.list = list;
        },
        () => {
          mine.failed = !mine.list;
        },
      )
      .then(() => {
        mine.waits = false;
        if (got === mine && now && !signal.aborted) again();
      });
  }
  const go = (patch) => {
    if (now) location.replace(hrefOf(now.state, patch));
  };
  /** The list for a chat. Its address opens the same list, but not on a computer of one's own: that one opens for nobody else. */
  const copied = () =>
    copyOf(now.answer, {
      when: datesOf(now.state.days),
      link: LOCAL ? '' : location.href.replace(/#.*/, '') + fixedDays(hrefOf(now.state)),
    });

  el.addEventListener(
    'change',
    (e) => {
      if (!now || !e.target.matches?.('.wx-r input')) return;
      const { value, checked } = e.target;
      ticked = value;
      go({ cut: [...now.state.cut.filter((id) => lineOf(id) !== value), ...(checked ? [value] : [])] });
    },
    { signal },
  );
  el.addEventListener(
    'click',
    async (e) => {
      const b = now && e.target.closest('[data-price], [data-way], [data-copy], [data-again]');
      if (!b) return;
      const { price, way } = b.dataset;
      if (price) go({ price: Number(price) });
      else if (way) go({ cut: now.state.cut.map((id) => (lineOf(id) === lineOf(way) ? way : id)) });
      else if ('again' in b.dataset) {
        got = null;
        again();
      } else if (await copy(copied())) {
        b.textContent = 'Copied';
        setTimeout(() => {
          if (b.isConnected) b.textContent = 'Copy list';
        }, 1600);
      }
    },
    { signal },
  );

  /** The question in the frame of the note. */
  function fill(box) {
    const { answer, state } = now;
    const opens = !box.querySelector(':scope > .wx-k');
    const from = rollsFrom({ opens, stood: moneyOf(box.querySelector('.nt-n')?.textContent), turn }, answer);
    stop();
    const html = askHtml(
      { ...answer, lines: answer.lines.map((l) => ({ ...l, dot: dotOf(now.raw.graph, l)?.id })) },
      { days: state.days, failed: got?.failed },
    );
    if (opens) {
      const held = box.contains(document.activeElement); // by the link that led here, which goes
      box.innerHTML = html;
      if (held) box.querySelector('.nt-h').focus({ preventScroll: true });
      if (document.body.classList.contains('note-low')) note.size('');
    } // on a phone the list is seen at once
    else {
      const t = document.createElement('template');
      t.innerHTML = html;
      morph(box, t.content);
    }
    // On a small phone the foot, which comes with the first cut, would stand over the line one has just pressed.
    const line = ticked && [...box.querySelectorAll('.wx-r')].find((r) => r.querySelector('input')?.value === ticked);
    if (line) line.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    ticked = null;
    stop = countUp(box.querySelector('.nt-n'), from, answer.total, { unit: 'usd', ms: ROLL });
  }

  return {
    get on() {
      return Boolean(now);
    },
    /** The map one sees for the state of an address, and the state: at today's price both are what they were. */
    at(raw, state) {
      follow(state);
      if (!state.price || !(raw.world?.totals.cost.now > 0)) {
        now = null;
        return { map: raw, state: today(state) };
      }
      load(raw, state);
      const list = got?.days === state.days ? got.list : null;
      const key = JSON.stringify([state.price, state.cut]);
      if (now?.raw !== raw || now.list !== list || now.key !== key) {
        const [world, answer] = [worldAt(raw.world, list, state), answerOf(raw.world, list, state)];
        now = {
          raw,
          list,
          key,
          answer,
          map: { ...raw, world, graph: graphAt(graphOf({ ...raw, world }), raw.graph, answer) },
        };
      }
      now.state = state;
      return { map: now.map, state };
    },
    /** The note of a place: at the usage the question, elsewhere what it costs at this price, what the cuts did to it, and what it costs today. */
    noteOf(node, ctx) {
      if (node.id === 'usage') return { key: node.id, title: question(now.state.price), fill };
      const n = noteOf(node, ctx);
      if (['campaigns', 'views'].includes(node.id)) return n;
      // A change is against the period before, which nobody asks about here. A thing is called as its dot is: "opus-5-6 on Sonnet".
      const named = (r) => ({
        ...r,
        label: now.map.graph.byId.get(r.id)?.label ?? r.label,
        chg: '',
        part: Array.isArray(r.part) ? 0 : r.part,
      });
      const lists = n.lists?.filter((l) => l?.title).map((l) => ({ ...l, rows: l.rows.map(named) }));
      if (node.kind === 'campaign') return { ...n, lists };
      const views =
        ['team', 'person'].includes(node.kind) || node.id === 'team'
          ? []
          : [now.map, now.raw].map((m) => viewOf(m.world, today(ctx.s)).total);
      const [at, was] = views.every((v) => v) && views.length ? views : [node, now.raw.graph.byId.get(node.id)];
      const lost = lostOf(now.answer, node, at.now, was.now);
      const figure = n.figure && { ...n.figure, exact: '', aside: '' };
      const line = ['', node.unit === 'usd' ? `${lost && `${lost}. `}Today ${amount(was.now, 'usd')}` : ''];
      const ask = { label: 'What would you cut first?', href: listHref(ctx.s) };
      // How it moved and because of what, its weeks and its parts are all of today's price.
      const none = { cause: null, own: null, connected: null, parts: null, bars: null, chart: null };
      return { ...n, ...none, figure, line, ask, lists, buttons: [], menu: [] };
    },
    /** Over the graph, wherever amounts show: that they are not today's, and the way back. */
    signHtml(state) {
      if (!now) return '';
      const { long, short } = signOf(state.at === 'home' ? now.answer : { ...now.answer, n: 0 }); // elsewhere the note says it, and the way there needs the room
      const back = now.state.price === 1 ? 'Back to Usage' : 'Back to today’s price';
      const words = `<span class="wx-long">${esc(long)}</span><span class="wx-short">${esc(short)}</span>`;
      return `<span class="wx-sign">${state.at === 'home' && !state.all ? `<span>${words}</span>` : `<a href="${esc(listHref(state))}" title="${esc(question(now.state.price))}">${words}</a>`}<a class="wx-x" href="${esc(hrefOf(today(state)))}" aria-label="${back}" title="${back}">${CROSS}</a></span>`;
    },
    /** What a screen reader hears. title: of the place, figure: its words, or '' where the question itself stands. */
    heard: (title, figure) => (figure ? `${title}, ${figure}. ${signOf(now.answer).long}.` : heardOf(now.answer)),
  };
}
