// The note at the right: one frame for every node, always in the same order: kind, title, sum, how it moved, because of what, the weeks, lists, the one
// question, at most two buttons, the rest in one "…" menu. noteHtml(n) is plain HTML from a plain object and noteText(n) the same words as lines for a
// chat, tested in test/note.test.mjs; web/notes.mjs says what each kind of node puts in it; mountNote() opens, closes and patches it.
import { esc } from './compare.mjs';
import { claudeHref } from './claude.mjs';
import { wireMenus } from './menus.mjs';
import { noteHere } from './local.mjs';
import { drawAround, weekBars } from './week-bars.mjs';

/** Under a row how much of the largest one it is; of a person in two parts, what they started and what runs by itself. */
function shareHtml(part, tone) {
  const [own, alone] = [part].flat().map((v) => (v > 0 ? v * 100 : 0));
  if (own + (alone ?? 0) < 2) return '';
  const second =
    alone > 0 ? `<rect class="k-routine" x="${own.toFixed(1)}" width="${alone.toFixed(1)}" height="1"/>` : '';
  return `<svg class="nt-part${tone ? ` k-${esc(tone)}` : ''}" viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true"><rect width="${own.toFixed(1)}" height="1"/>${second}</svg>`;
}
const row = (r) => {
  const chg = `<span class="nt-c num">${esc(r.chg?.text ?? r.chg ?? '')}</span>`;
  // A question and its answer stand one over the other: both are read whole.
  const sub = r.sub ? `<span class="nt-u num">${esc(r.sub)}</span>` : '';
  const inner = r.ask
    ? `${r.no ? `<i class="nt-no num" aria-hidden="true">${r.no}</i>` : ''}<span class="nt-qq">${esc(r.label)}</span>${r.result || (r.text || r.chg ? `<b class="nt-t">${esc(r.text ?? '')}</b>${chg}` : '')}${r.sub ? `<span class="nt-qw">${esc(r.sub)}</span>` : ''}`
    : `<span class="nt-t">${esc(r.label)}</span><b class="num">${esc(r.text ?? '')}</b>${chg}${sub}`;
  const more = `${r.id ? ` data-id="${esc(r.id)}"` : ''} title="${esc(r.full ?? r.label)}"`;
  const cls = `nt-r${r.ask ? ' nt-q' : ''}${r.off ? ' off' : ''}`;
  return r.href
    ? `<a class="${cls}" href="${esc(r.href)}"${more}>${inner}${shareHtml(r.part, r.tone)}</a>`
    : `<div class="${cls}"${more}>${inner}${shareHtml(r.part, r.tone)}</div>`;
};
const listHtml = (l) => {
  const cls = `nt-s nt-l${l.title ? '' : ' nt-rows'}${l.moves || l.rows.some((r) => r.chg) ? '' : ' nt-bare'}`;
  // What is to come has its place already.
  const wait = `<div class="nt-r${l.tall ? ' nt-w8' : ''}" aria-hidden="true"></div>`.repeat(l.wait ?? 0);
  const more = l.more ? `<a class="nt-m" href="${esc(l.more.href)}">${esc(l.more.text)}</a>` : '';
  const head = l.title
    ? `<h3${l.sum ? ' class="nt-hs"' : ''}>${esc(l.title)}${l.sum ? `<b class="num">${esc(l.sum)}</b>` : ''}</h3>`
    : '';
  return `<section class="${cls}">${head}${l.rows.map(row).join('')}${wait}${more}</section>`;
};
const OUT =
  '<svg class="nt-out" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5l-9 9"/></svg><span class="sr-only"> (opens Claude Code)</span>';
/** The number, its unit in small letters: "6,253 failed". The text stays the same. */
const numberHtml = (t) => {
  const m = /^(\S*\d\S*)( \D.*)$/.exec(t);
  return m ? `${esc(m[1])}<small>${esc(m[2])}</small>` : esc(t);
};
/**
 * One way to act: { label, href }, { label, prompt } (Claude Code opens with it) or { label, do } (the page binds it), with `main` for
 * the one that stands out. { label, do, on } is a switch.
 */
const act = (b, cls) => {
  if (b.do && b.on != null && cls.startsWith('btn'))
    return (
      `<button type="button" class="tgl nt-sw${b.on ? ' on' : ''}" role="switch" aria-checked="${b.on}" data-do="${esc(b.do)}">` +
      `<i class="tgl-k" aria-hidden="true"></i><span class="tgl-w">${esc(b.label)}</span></button>`
    );
  if (b.do) return `<button type="button" class="${cls}" data-do="${esc(b.do)}">${esc(b.label)}</button>`;
  const opens = b.prompt ? ` title="${esc(b.prompt)}" data-claude` : '';
  return `<a class="${cls}" href="${esc(b.href ?? claudeHref(b.prompt))}"${opens}>${esc(b.label)}${b.prompt ? OUT : ''}</a>`;
};

// ---------- the parts of the note, from top to bottom ----------

/** What it is, and where: "Skill in web". All of the usage is no kind of thing: it has none. */
const kindHtml = (n) => {
  if (!n.kind) return '';
  const where =
    n.where && !n.scope?.some((x) => x.label === 'Where') // the switch under the title says it
      ? `<span class="nt-in">${n.kind === 'In' ? '' : 'in '}<a href="${esc(n.where.href)}">${esc(n.where.label)}</a></span>`
      : '';
  const cls = `nt-k k-${esc(n.tone ?? 'region')}${n.off ? ' off' : ''}`;
  return `<div class="${cls}"><i aria-hidden="true"></i><span>${esc(n.kind)}</span>${where}</div>`;
};
/** Whose usage and where from, as a switch: one line for each choice, the one that is on first said by its look. */
const scopeHtml = (list = []) =>
  list
    .map(
      (of) =>
        `<nav class="nt-sc" aria-label="${esc(of.label)}">${of.items.map((x) => `<a href="${esc(x.href)}"${x.on ? ' class="on" aria-current="true"' : ''} title="${esc(x.full ?? x.label)}">${esc(x.label)}</a>`).join('')}</nav>`,
    )
    .join('');
const sumHtml = ({ text, exact, aside }) =>
  `<div class="nt-sum"><p class="nt-n num${text.length > 18 ? ' say' : ''}"${exact ? ` title="${esc(exact)}"` : ''}>${numberHtml(text)}</p>${aside ? `<span class="nt-at">${esc(aside)}</span>` : ''}</div>`;
/** How the sum moved: what is new in ink, what was plain. */
const lineHtml = ([ink, plain] = []) =>
  ink || plain
    ? `<p class="nt-w num">${ink ? `<b>${esc(ink)}</b>` : ''}${plain ? `<span>${esc(plain)}</span>` : ''}</p>`
    : '';
/** "Every hour since 26 Nov", as a thing says it of itself: what it does now in ink, since when plain. */
const sinceHtml = (words) => {
  const m = /^(.+?)( since \d.*)$/.exec(words);
  return m ? `<b>${esc(m[1])}</b>${esc(m[2])}` : esc(words);
};
/** Another thing by its name: its dot (none, if bare), its amount, and why. The name gives way (…), the amount never; what does not fit beside them stands under them. */
const nameHtml = ({ kind, id, label, full, first, words, href, hollow, bare }) => {
  const inner =
    `${bare ? '' : '<i aria-hidden="true"></i>'}<span class="nt-wy"><span class="nt-who"><b class="nt-t">${esc(label)}</b>${first ? `<b class="num">${esc(first)}${words ? ',' : ''}</b>` : ''}</span>` +
    `${words ? `<span class="num">${esc(words)}</span>` : ''}</span>`;
  const cls = `nt-why k-${esc(kind)}${hollow ? ' off' : ''}`;
  return href
    ? `<a class="${cls}" href="${esc(href)}"${id ? ` data-id="${esc(id)}"` : ''} title="${esc(full ?? label)}">${inner}</a>`
    : `<p class="${cls}">${inner}</p>`;
};
const partHtml = ({ tone, label, text, words = '', hollow }) =>
  nameHtml({ kind: tone, label, first: text, words, hollow });
/**
 * What is said of the sum: how it moved, because of what, what it is made of. Over the weeks these lines have the same room whatever they say, so the
 * weeks stand still while one goes along them. Of somebody else (line: null) nothing is said, and no room is kept.
 */
const wordsHtml = (n) => {
  const why = n.cause ? nameHtml(n.cause) : n.own ? `<p class="nt-own num">${sinceHtml(n.own)}</p>` : '';
  const plain = (text, cls) => (text ? `<p class="${cls}">${esc(text)}</p>` : '');
  const all = `${n.figure ? lineHtml(n.line ?? []) : ''}${why}${(n.parts ?? []).map(partHtml).join('')}${plain(n.connected, 'nt-new')}${plain(n.text, 'nt-p')}`;
  return all || (n.bars && n.line !== null) ? `<div class="nt-on">${all}</div>` : '';
};
const chartPart = (n) => {
  if (n.bars) return `<section class="nt-s nt-weeks">${weekBars(n.bars, { legend: n.legend })}</section>`;
  return `<section class="nt-s nt-chart"><div class="nt-sh"><h3 data-read>${esc(n.chartLabel)}</h3></div>${n.chart.html}</section>`;
};
const emptyHtml = ({ title, text, action }) =>
  `<div class="nt-e"><b>${esc(title)}</b>${text ? `<p>${esc(text)}</p>` : ''}${action ? act(action, 'btn') : ''}</div>`;
/**
 * At most two buttons; the rest is in the menu of three dots, where null is a line between two groups. "Follow-ups" is there when there are any (n.followups).
 * Without a button the first line of the menu is one: dots alone look like something that did not load.
 */
const actionsHtml = (n) => {
  const list = (n.menu ?? []).filter((b) => b?.do !== 'followups' || n.followups);
  const buttons = (n.buttons?.length ? n.buttons.slice(0, 2) : list[0] ? list.splice(0, 1) : []).map((b) =>
    act(b, `btn${b.main ? ' primary' : ''}`),
  );
  const menu = list.map((b) => (b ? act(b, 'nt-mi') : '<span class="pop-sep"></span>'));
  const more =
    '<span class="dl"><button type="button" class="btn nt-more" data-dl="end" aria-label="More" title="More">' +
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg></button>' +
    `<span class="pop dl-pop dl-menu">${menu.join('')}</span></span>`;
  // A switch stands first, at the left, and the way on is the last, in the corner.
  const parts =
    n.buttons?.[0]?.on != null
      ? [buttons[0], menu.length ? more : '', ...buttons.slice(1)]
      : [...buttons, menu.length ? more : ''];
  return `<div class="nt-a${n.early ? ' early' : ''}">${parts.join('')}</div>`;
};
/** The lists with what came later in its place: the rows that were asked for, and the last facts of a routine. */
const listsOf = (n) =>
  (n.lists ?? [])
    .map((l) =>
      l?.of === 'measured' && l.wait && n.measured
        ? { ...l, ...n.measured, wait: 0 }
        : l && !l.title && n.facts
          ? { ...l, wait: 0, rows: [...l.rows, ...n.facts] }
          : l?.title && l.wait && n.asked
            ? { ...l, wait: 0, rows: n.asked }
            : l,
    )
    .filter((l) => l && (l.wait || l.rows.length || l.more));

/**
 * The note as HTML. Everything in it is escaped here. n:
 *   kind: its word, or ''; tone: project, skill, … (its colour); off; title, full: the whole title; where: { label, href }; when: the days it is of
 *   scope: [{ label, items: [{ label, full, href, on }] }], what the figures are of, as a switch: one person or everyone, one project or all of them
 *   over: the question the sum answers, over it, and overNo, its number
 *   figure: { text, exact, aside: a word at its right }; line: [in ink, plain], how it moved (story().line)
 *   cause: { kind, id, label, full, first, words, href, bare }, the one thing behind it; own: what the thing says of itself
 *   parts: [{ tone, label, text, words, hollow }], what a sum is made of; connected, text: a line of plain words each
 *   bars: the weeks, of story() or 'wait' (web/week-bars.mjs), legend: whether 'wait' keeps the room of one; chart: { html }, the weeks of a campaign, and chartLabel over them: what
 *     one of its days says is in its data-day, and the head reads it out (mountNote)
 *   lists: [{ title ('': a few facts, no head), rows, more: { text, href }, wait: how many rows are to come (`asked`, or `facts` after the ones there),
 *     sum: what its rows are together, at the right of the title, tall: they are questions, first: over the weeks, moves: a change has its place at the right, people: it names people }],
 *     a row being { label, full, text, sub: a few small words under it, chg: '+$924', part: how much of the largest one, href, id, off, ask: it is a question over its answer, no: its number, result: that answer drawn (web/campaign-results.mjs) }
 *   ask: { label, href }, the question one can go on with
 *   early: the buttons stand before the lists; a wide window has them at its foot all the same (css/note.css)
 *   buttons: at most two; menu: [an action, or null for a line]; empty: { title, text, action }
 */
export function noteHtml(n) {
  n = noteHere(n);
  const lists = listsOf(n);
  const put = (first) =>
    lists
      .filter((l) => Boolean(l.first) === first)
      .map(listHtml)
      .join('');
  const ask = n.figure && n.ask;
  const actions = n.buttons?.length || n.menu?.length ? actionsHtml(n) : '';
  return `${kindHtml(n)}
    <h2 class="nt-h" tabindex="-1" title="${esc(n.full ?? n.title)}">${esc(n.title)}</h2>
    ${scopeHtml(n.scope)}${n.over ? `<p class="nt-over">${n.overNo ? `<i class="nt-no num" aria-hidden="true">${n.overNo}</i>` : ''}${esc(n.over)}</p>` : ''}${n.figure ? sumHtml(n.figure) : ''}${wordsHtml(n)}
    ${put(true)}${n.bars || n.chart ? chartPart(n) : ''}
    ${n.empty ? emptyHtml(n.empty) : ''}
    ${n.early ? actions : ''}${put(false)}
    ${ask ? `<p class="nt-ask"><a href="${esc(ask.href)}">${esc(ask.label)}</a></p>` : ''}
    ${n.early ? '' : actions}`;
}
/** The words of the note as plain lines, for a chat: what it is and when, the sum, its lines and its rows, and link at the end. It names no person. */
export function noteText(n, link = '') {
  const low = (s) => (/^[A-Z][A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
  const kind = [n.kind && low(n.kind), n.where && (n.kind === 'In' ? n.where.label : `in ${n.where.label}`)];
  const say = (...parts) => parts.filter(Boolean).join(', ');
  const rows = listsOf(n)
    .filter((l) => !l.people && l.rows.length)
    .map((l) => [
      say(l.title, l.sum),
      ...l.rows.map((r) => [r.label, say(r.text, r.chg?.text ?? r.chg, r.sub)].filter(Boolean).join(': ')),
    ]);
  const { figure: f, cause: c } = n;
  return [
    [
      say(n.title, kind.filter(Boolean).join(' '), n.when),
      n.over,
      f && [f.text, f.aside].filter(Boolean).join(' '),
      say(...(n.line ?? [])),
      c ? `${c.label} ${say(c.first, c.words)}` : n.own,
      n.connected,
      n.text,
    ],
    ...rows,
    [link],
  ]
    .map((part) => part.filter(Boolean).join('\n'))
    .filter(Boolean)
    .join('\n\n');
}

/** How high the sheet of a phone stands at first, in px, in a window so high: all the weeks are in it (css/note.css has the same). */
export const sheetAt = (h) => Math.max(0.42 * h, Math.min(352, 0.56 * h));
/** The heights of the sheet on a phone, from the lowest: its number alone, the usual, almost all (the graph always keeps a strip). */
export const SHEETS = ['low', '', 'tall'];
/** Where a sheet let go at height h goes: the nearest of the three; a quick pull (speed in px per ms, up is more than 0) goes one on. at: where it was. */
export function sheetFor(h, heights, speed = 0, at = 1) {
  if (Math.abs(speed) > 0.45) return Math.max(0, Math.min(heights.length - 1, at + Math.sign(speed)));
  return heights.reduce((best, x, i) => (Math.abs(x - h) < Math.abs(heights[best] - h) ? i : best), 0);
}

/**
 * The note in its element (#note of the frame). onDo(name, button): an action the page binds; onPoint(id | null): a row under the
 * pointer. On a phone it is a sheet one pulls by its head, or moves with its handle. Answers { show(n), patch(p), close(), point(id | null), isOpen(), el }.
 */
export function mountNote(el, { onDo = () => {}, onPoint = () => {} } = {}) {
  let now = null;
  const off = new AbortController();
  const on = (type, fn, o = {}) => el.addEventListener(type, fn, { signal: off.signal, ...o });
  el.innerHTML =
    '<button type="button" class="nt-grab" aria-label="Show more of the note" aria-expanded="false"></button><div class="nt"></div>';
  const grab = el.firstChild;
  const box = el.lastChild;
  on('click', (e) => {
    const b = e.target.closest('[data-do]');
    if (b) onDo(b.dataset.do, b);
  });
  /** The head of the chart says a day, or its own words again (null). */
  const say = (g) => {
    el.querySelector('[data-day].on')?.classList.remove('on');
    const read = el.querySelector('[data-read]');
    if (!read) return;
    g?.classList.add('on');
    read.dataset.read ||= read.textContent;
    read.textContent = g?.dataset.day ?? read.dataset.read;
    read.parentNode.classList.toggle('reads', Boolean(g));
  };
  const pointed = (e) => {
    if (e.pointerType === 'touch') return;
    onPoint(e.target.closest?.('[data-id]')?.dataset.id ?? null);
    say(e.target.closest?.('[data-day]') ?? null);
  };
  // A finger: the day under it, also while it slides, and it stays said until one taps somewhere else.
  const under = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('#note [data-day]') ?? null;
  on('pointerdown', (e) => {
    if (e.pointerType === 'touch') say(under(e));
  });
  on('pointermove', (e) => {
    const g = e.pointerType === 'touch' && e.target.closest?.('[data-day]') ? under(e) : null;
    if (g) say(g);
  });
  on('pointerover', pointed);
  on('pointerleave', pointed);
  on('focusin', (e) => onPoint(e.target.closest?.('[data-id]')?.dataset.id ?? null));
  // Between a press and its release, and under an open menu, nothing is drawn: what one is about to press would go away.
  let pressed = false;
  let late = null;
  on('pointerdown', () => {
    pressed = true;
  });
  const flush = () =>
    setTimeout(() => {
      if (pressed || el.querySelector('.dl.open')) return;
      const n = late;
      late = null;
      if (n && n === now) draw(n);
    });
  for (const type of ['pointerup', 'pointercancel'])
    addEventListener(
      type,
      () => {
        pressed = false;
        if (late) flush();
      },
      { signal: off.signal },
    );
  for (const type of ['click', 'keyup'])
    document.addEventListener(
      type,
      () => {
        if (late) flush();
      },
      { signal: off.signal },
    );
  const draw = (n) => {
    if ((pressed || el.querySelector('.dl.open')) && box.firstChild) {
      late = n;
      return;
    }
    const held = box.contains(document.activeElement)
      ? (document.activeElement.getAttribute('href') ?? document.activeElement.dataset.do)
      : null;
    if (n.fill) n.fill(box);
    else drawAround(box, noteHtml(n)); // the question fills it itself (what-if-page.mjs); the weeks stay while one goes along them
    for (const c of [...box.classList]) if (c.startsWith('k-')) box.classList.remove(c);
    if (n.tone && n.tone !== 'region') box.classList.add(`k-${n.tone}`); // the colour of its days
    wireMenus(el);
    if (held)
      [...box.querySelectorAll('a[href], [data-do]')]
        .find((x) => (x.getAttribute('href') ?? x.dataset.do) === held)
        ?.focus({ preventScroll: true });
  };

  // ---------- the sheet of a phone ----------
  let at = 1;
  const set = (i) => {
    at = i;
    const { classList } = document.body;
    classList.toggle('note-low', SHEETS[i] === 'low');
    classList.toggle('note-tall', SHEETS[i] === 'tall');
    grab.setAttribute('aria-expanded', String(SHEETS[i] === 'tall'));
    grab.setAttribute('aria-label', SHEETS[i] === 'tall' ? 'Show less of the note' : 'Show more of the note');
    if (SHEETS[i] === 'low') el.scrollTop = 0;
  };
  /** The three heights in px, as the css has them. */
  const heights = () => {
    const was = at;
    const l = SHEETS.map((_, i) => {
      set(i);
      return el.getBoundingClientRect().height;
    });
    set(was);
    return l;
  };
  let pull = null;
  let dragged = false;
  grab.onclick = () => {
    if (!dragged) set(at === 2 ? 1 : at + 1);
  };
  on('pointerdown', (e) => {
    dragged = false;
    if (
      !e.isPrimary ||
      getComputedStyle(grab).display === 'none' ||
      !e.target.closest('.nt-grab, .nt-k, .nt-h, .nt-sum, .nt-n, .nt-on')
    )
      return;
    pull = {
      y: e.clientY,
      id: e.pointerId,
      h: el.getBoundingClientRect().height,
      on: false,
      last: e.clientY,
      t: e.timeStamp,
      speed: 0,
    };
  });
  addEventListener(
    'pointermove',
    (e) => {
      if (!pull || e.pointerId !== pull.id) return;
      if (!pull.on && Math.abs(e.clientY - pull.y) < 6) return;
      if (!pull.on) {
        el.classList.add('pulled');
        pull.all = heights();
        pull.on = true;
        dragged = true;
      } // no motion while they are measured
      const dt = e.timeStamp - pull.t;
      if (dt > 0) {
        pull.speed = pull.speed * 0.4 + ((pull.last - e.clientY) / dt) * 0.6;
        pull.t = e.timeStamp;
        pull.last = e.clientY;
      }
      const to = pull.h + pull.y - e.clientY;
      el.style.height = `${Math.max(pull.all[0] - 20, Math.min(pull.all[2], to))}px`;
    },
    { signal: off.signal },
  );
  const drop = (e) => {
    if (!pull || e.pointerId !== pull.id) return;
    const p = pull;
    pull = null;
    if (!p.on) return;
    const h = el.getBoundingClientRect().height;
    el.style.height = '';
    el.classList.remove('pulled');
    set(e.type === 'pointercancel' ? at : sheetFor(h, p.all, e.timeStamp - p.t > 80 ? 0 : p.speed, at));
  };
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, drop, { signal: off.signal });
  // A pull that ends on a link is no press on it.
  on(
    'click',
    (e) => {
      if (dragged) {
        e.preventDefault();
        e.stopPropagation();
        dragged = false;
      }
    },
    { capture: true },
  );

  return {
    el,
    /** Opens it, or changes what is in it. Another node starts at its top; top(): where Back finds it, how far it was scrolled. */
    show(n, top = () => 0) {
      const other = !now || now.key.split('|')[0] !== n.key.split('|')[0];
      const asks = Boolean(now?.fill) !== Boolean(n.fill); // the question comes in the place of the note, or goes again
      now = n;
      draw(n);
      if (other || asks) el.scrollTop = top();
      if (other) {
        box.classList.remove('in');
        void box.offsetWidth;
        box.classList.add('in');
        // The next place is met with its graph: a sheet pulled all the way up comes back.
        if (at === 2) set(1);
      }
      document.body.classList.add('noted');
      el.inert = false;
    },
    /** What came later (the days, what agents say): the rest stays as it is. */
    patch(p) {
      if (!now) return;
      now = { ...now, ...p };
      const top = el.scrollTop;
      draw(now);
      el.scrollTop = top;
    },
    close() {
      now = null;
      late = null;
      document.body.classList.remove('noted');
      el.inert = true;
      onPoint(null);
    },
    point(id) {
      el.querySelector('.lit')?.classList.remove('lit');
      if (id) el.querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.add('lit');
    },
    /** The sheet of a phone at one of its heights: 'low', '' or 'tall'. */
    size(name) {
      set(Math.max(0, SHEETS.indexOf(name)));
    },
    /** Its words for a chat, with link at the end. */
    text: (link) => (now ? noteText(now, link) : ''),
    isOpen: () => now != null,
    destroy() {
      off.abort();
      document.body.classList.remove('noted', 'note-low', 'note-tall');
      el.replaceChildren();
    },
  };
}
