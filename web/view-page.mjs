// The page of one view (#/board/<id>), read and edited in place: its cards, their titles, widths and order, its period and its brief.
// What a card says is in web/cards.mjs, how one is made in web/card-dialog.mjs, how one is dragged in web/card-moves.mjs.
import { esc, staleNote } from './compare.mjs';
import { PERIODS, inPeriod, periodBefore, savedDays, saveDays, viewPeriod, withDays } from './period.mjs';
import { periodSeg, withQuery } from './filter-bar.mjs';
import { headHtml } from './surfaces.mjs';
import { claudeHref, quoted } from './claude.mjs';
import { campaignsSection } from './results.mjs';
import { reduced } from './motion.mjs';
import { drawAround } from './week-bars.mjs';
import { WIDTHS, MAX_BLOCKS, MAX_TITLE } from './boards.mjs';
import {
  bare,
  cardBody,
  cardInner,
  keepKeys,
  lastDayOf,
  movedTo,
  phoneSpans,
  placeOf,
  sumsOnce,
  timeOf,
  titleOf,
  WIDTH_NAMES,
} from './cards.mjs';
import { NAME_MAX } from './card-dialog.mjs';
import { cardMoves } from './card-moves.mjs';

/** A view is read for today, or for one of the app's periods. */
const DAYS = [1, ...PERIODS];
const READ_KEY = 'claudeql-briefs-read';
/** How often an open view reads its numbers again, while it is on the screen. */
const FRESH_MS = 5 * 60000;
const u = encodeURIComponent;
const $ = (el, s) => el.querySelector(s);
const line = (d) =>
  `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const UNDO = line('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>');
const PEN = line(
  '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
);
const GRIP =
  '<svg class="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';

/**
 * Makes viewPage(). k: the app's helpers, as viewPages(k) of web/views.mjs has them; the rest are its own: read(id, days),
 * create(view, how), cardDialog(o), cardKit(days, last), cardClass(card, href, phone), connectHtml(last), and what a press does.
 */
export function viewPageOf({ k, read, create, cardDialog, cardKit, cardClass, connectHtml, pickDays, dive, said }) {
  const { api, icon } = k;
  const seen = () => {
    try {
      return JSON.parse(localStorage.getItem(READ_KEY)) ?? {};
    } catch {
      return {};
    }
  };
  const markSeen = (b) => {
    if (b?.brief)
      try {
        localStorage.setItem(READ_KEY, JSON.stringify({ ...seen(), [b.id]: b.brief.written }));
      } catch {
        /* it opens on the brief again */
      }
  };

  /**
   * A view (#/board/<id>), a live page: it stays while one moves between views, periods, its brief and its cards.
   * ?days= or ?week= its period · ?edit=1 the same cards, to move, size, name, change and remove · ?brief=<n> the brief at a slide.
   * A brief one has not read opens first.
   */
  async function viewPage(main, id0) {
    const off = new AbortController();
    const S = {
      id: null,
      days: 0,
      edit: false,
      slide: null,
      b: null,
      name: '',
      blocks: [],
      last: null,
      at: null,
      past: [],
      next: [],
      readAt: 0,
      changed: false,
    };
    let turn = 0;
    let gone = false;

    /** An address without a period gets the one of its view, when that is a week: the bars, the tree and the menu read it there. */
    const onItsWeek = async (id) => {
      if (/[?&](days|week|month)=/.test(location.hash)) return;
      const own = () => k.views().find((v) => v.id === id);
      if (!own()) await k.loadViews();
      const to = viewPeriod(own()?.days, null);
      if (to && !gone) history.replaceState(history.state, '', withDays(location.hash, to));
    };
    const asked = (id) => {
      const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
      const n = q.get('brief');
      return {
        id,
        days: savedDays(location.hash, { choices: DAYS }),
        edit: q.get('edit') === '1',
        brief: n == null ? 'auto' : Math.max(0, (Number(n) || 1) - 1),
      };
    };
    const adopt = (b) => {
      S.b = b;
      S.name = b.name;
      S.at = b.updatedAt;
      S.blocks = keepKeys(S.id === b.id ? S.blocks : [], b.blocks);
      S.last = lastDayOf(b);
      S.readAt = Date.now();
    };
    const slideOf = (b, to) => {
      const n = b.brief?.slides?.length ?? 0;
      if (!n || to.edit) return null;
      return to.brief === 'auto' ? (seen()[b.id] !== b.brief.written ? 0 : null) : Math.min(to.brief, n - 1);
    };

    async function go(to, { again = false } = {}) {
      const mine = (turn += 1);
      if (S.edit) flush();
      if (S.b && (to.id !== S.id || again)) await saved();
      if (mine !== turn || gone) return;
      const other = to.id !== S.id;
      let b = other ? null : S.b;
      if (!b || again || (slideOf(b, to) == null && b.period !== to.days)) {
        if (S.b) main.setAttribute('aria-busy', 'true');
        try {
          b = await read(to.id, to.days);
          // A brief is written for the period of its view, and is read with it.
          if (slideOf(b, to) != null && b.ownDays && b.period !== b.ownDays) b = await read(to.id, b.ownDays);
        } finally {
          if (mine === turn) main.removeAttribute('aria-busy');
        }
        if (mine !== turn || gone) return;
        if (other) Object.assign(S, { past: [], next: [], changed: false, failed: false });
        adopt(b);
      }
      const was = { edit: S.edit, id: S.id, slide: S.slide };
      const slide = slideOf(b, to);
      if (was.slide != null && slide == null) markSeen(b);
      Object.assign(S, { id: to.id, days: to.days, edit: to.edit, slide });
      if (was.edit && !S.edit && S.changed) {
        S.changed = false;
        saved().then(() => k.loadViews());
      }
      document.title = `${S.name} · ClaudeQL`;
      if (!$(main, ':scope > .vw-body')) main.innerHTML = ''; // what showed while it loaded
      drawHead();
      drawBody(was.id !== S.id || was.edit !== S.edit || (was.slide == null) !== (slide == null) || slide != null);
      tellAsk();
      if (other) main.closest('.content')?.scrollTo(0, 0);
    }

    const tellAsk = () => {
      const { id, name } = S.b;
      const v = `the view "${name}" (id ${id}), ${inPeriod(S.b.period)}`;
      const ctx = {
        about: name,
        view: { id, name },
        context: v,
        suggestions: S.blocks.length
          ? [
              {
                text: 'What changed?',
                prompt: `/claudeql:why About ${v}: what changed against the period before, by which card, and why?`,
              },
              {
                text: 'Find savings',
                prompt: `/claudeql:review From ${v}, against ${periodBefore(S.b.period)}: what changed and why, then the 3 biggest ways to cut cost, each with the change and the saving in dollars.`,
              },
              {
                text: 'Write a brief',
                prompt: `/claudeql:board Write the brief of the view ${quoted(name)} (id ${id}) from today's data.`,
              },
            ]
          : [],
      };
      main.ask = ctx; // render() passes it on when the page first comes in
      if (main.isConnected && !main.classList.contains('arriving')) k.ask(ctx);
    };

    // ---- the header ----
    const drawHead = () => {
      const { b } = S;
      const slides = b.brief?.slides?.length ?? 0;
      const here = (patch) => esc(withQuery(location.hash, patch));
      const tools = S.edit
        ? `<span class="vw-saved" id="vw-saved" role="status"></span>
          <button type="button" class="btn ghost vw-ib" id="vw-undo" aria-label="Undo" title="Undo (Ctrl Z)" aria-keyshortcuts="Control+Z Meta+Z">${UNDO}</button><button type="button" class="btn ghost vw-ib" id="vw-redo" aria-label="Redo" title="Redo (Ctrl Shift Z)" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z">${UNDO}</button>
          <button type="button" class="btn" id="vw-add">${icon('plus')}<span>Add card</span></button><a class="btn primary" id="vw-done" href="${here({ edit: '' })}">Done</a>`
        : `${slides ? `<div class="seg" role="group" aria-label="Show"><a class="${S.slide != null ? 'on' : ''}" href="${here({ brief: '1', edit: '' })}"${S.slide != null ? ' aria-current="true"' : ''}>Brief</a><a class="${S.slide == null ? 'on' : ''}" href="${here({ brief: '' })}" data-cards${S.slide == null ? ' aria-current="true"' : ''}>Cards</a></div>` : ''}
          ${S.slide == null ? periodSeg(b.period, DAYS) : ''}
          <a class="btn ghost" id="vw-edit" href="${here({ edit: '1', brief: '' })}">Edit</a>
          ${k.menu(icon('dots'), `<button type="button" data-do="rename">${PEN}Rename</button><button type="button" data-do="link">${icon('copy')}Copy link</button><button type="button" data-do="twin">${icon('layers')}Duplicate</button><a href="${esc(claudeHref(`/claudeql:board Write the brief of the view ${quoted(b.name)} (id ${b.id}) from today's data.`))}" data-claude>${icon('sparkles')}${slides ? 'Rewrite the brief with Claude' : 'Ask Claude for a brief'}</a><span class="pop-sep"></span><button type="button" class="bad" data-do="delete">${icon('trash')}Delete view</button>`, 'ghost vw-ib')}`;
      const html = headHtml({
        path: [{ label: 'Views', href: '#/home/views' }, { label: S.name }],
        toolsHtml: tools,
        titleHtml: S.edit
          ? `<input class="vw-name" id="vw-name" value="${esc(S.name)}" maxlength="${NAME_MAX}" aria-label="Name of the view">`
          : '',
        saysHtml: S.edit ? '' : connectHtml(S.last),
        noteHtml: S.edit || S.slide != null ? '' : staleNote(S.last, { compact: true, href: k.machines() }),
      });
      const old = $(main, ':scope > .lq-head');
      const focus = old?.contains(document.activeElement) ? document.activeElement.id : '';
      if (old) old.outerHTML = html;
      else main.insertAdjacentHTML('afterbegin', html);
      k.wireMenus($(main, ':scope > .lq-head'));
      if (S.edit && S.rename) {
        S.rename = false;
        $(main, '#vw-name').focus();
        $(main, '#vw-name').select();
      }
      if (focus) (main.querySelector(`#${focus}`) ?? $(main, S.edit ? '#vw-done' : '#vw-edit'))?.focus();
      sync();
    };
    /** The tools of the editor as they stand: what can be undone, whether it is saved, whether a card still fits. */
    const sync = () => {
      if (!S.edit || !$(main, '#vw-undo')) return;
      const set = (el, off0) => {
        el.setAttribute('aria-disabled', String(off0));
      };
      set($(main, '#vw-undo'), !S.past.length);
      set($(main, '#vw-redo'), !S.next.length);
      const full = S.blocks.length >= MAX_BLOCKS;
      const add = $(main, '#vw-add');
      set(add, full);
      add.title = full ? `A view holds ${MAX_BLOCKS} cards at most` : '';
      const s = $(main, '#vw-saved');
      const html = S.failed
        ? '<span class="bad">Not saved</span><button type="button" class="link" id="vw-again">Try again</button>'
        : S.saving || S.dirty
          ? 'Saving…'
          : S.changed
            ? 'Saved'
            : '';
      if (s.innerHTML !== html) s.innerHTML = html;
    };

    // ---- the cards ----
    const drawBody = (fresh) => {
      let body = $(main, ':scope > .vw-body');
      if (!body) {
        main.insertAdjacentHTML('beforeend', '<div class="vw-body"></div>');
        body = $(main, ':scope > .vw-body');
      }
      if (S.slide != null) {
        const slides = S.b.brief.slides;
        body.innerHTML = k.slideHtml(slides[S.slide], S.b, S.slide, slides.length);
        k.mount(body);
        k.bindDeploys(body);
        return;
      }
      if (fresh || !$(body, '.vw-grid'))
        body.innerHTML =
          '<div class="vw-grid"></div><div class="vw-after"></div><div class="sr-only" role="status" id="vw-live"></div>';
      paint();
      const after = $(body, '.vw-after');
      if (S.edit) {
        after.innerHTML = '';
        return;
      }
      after.innerHTML = `${campaignsSection(S.b.campaigns, { esc, fmtVal: k.fmtVal })}<div class="fu" hidden></div>`;
      k.bindDeploys(after);
      k.followups($(after, '.fu'), S.id);
    };

    const sigs = new WeakMap();
    /** Brings the cards on the screen to what S says: one element per card, kept as long as the card is, drawn again only when it changed. */
    const paint = () => {
      const grid = $(main, '.vw-grid');
      if (!grid) return;
      const spans = phoneSpans(S.blocks);
      const o = cardKit(S.b.period, S.last);
      const sums = sumsOnce(S.blocks);
      const have = new Map([...grid.children].filter((x) => x.dataset.k).map((x) => [x.dataset.k, x]));
      grid.classList.toggle('edit', S.edit);
      S.blocks.forEach((b, i) => {
        let el = have.get(String(b.key));
        have.delete(String(b.key));
        if (!el) {
          el = document.createElement('section');
          el.dataset.k = b.key;
        }
        const href = S.edit ? '' : placeOf(b, S.b.period, k.people());
        el.className = cardClass(b, href, spans[i]);
        el.style.order = '';
        if (href) el.dataset.href = href;
        else delete el.dataset.href;
        if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] ?? null); // in its place first: a chart draws to the width it finds
        // In the editor the title and the width live in their own controls: a new one does not draw the card again.
        const sum = sums[i];
        const sig = JSON.stringify([S.edit, S.last, sum, Boolean(o.story), S.edit ? { ...b, title: '', w: 0 } : b]);
        if (sigs.get(el) !== sig) {
          sigs.set(el, sig);
          if (S.edit) el.innerHTML = editHtml(b, { ...o, sum });
          else drawAround(el, cardInner(b, { ...o, sum, href, why: whyHtml(b) })); // the weeks stay while one goes along them
          k.mount(el);
        }
        if (S.edit) label(el, b, i);
      });
      for (const el of have.values()) el.remove();
      $(grid, '.vw-empty')?.remove();
      if (!S.blocks.length)
        grid.insertAdjacentHTML(
          'beforeend',
          `<div class="lq-note vw-empty"><b>No cards yet</b><button type="button" class="btn primary" data-first>${icon('plus')}Add card</button></div>`,
        );
    };
    const whyHtml = (b) =>
      b.ql && !b.error
        ? `<a class="vw-why" href="${esc(claudeHref(`/claudeql:why About ${quoted(titleOf(b))} (${b.ql}, ${inPeriod(timeOf(b, S.b.period))}): what explains it, and what should I change?`))}" data-claude title="Opens Claude Code" aria-label="Why? Ask Claude about ${esc(titleOf(b))}">Why?</a>`
        : '';

    // ---- editing, on the cards themselves ----
    const editHtml = (b, o) => {
      const { head, body } = cardBody(b, o);
      return `<div class="vw-ed"><button type="button" class="vw-grip" data-grip>${GRIP}</button><input class="vw-ti" data-title maxlength="${MAX_TITLE}" autocomplete="off"><button type="button" class="icon-btn" data-change title="Change">${PEN}</button><button type="button" class="icon-btn" data-remove title="Remove">${icon('x')}</button></div>
        <div class="vw-in" inert>${head ? `<div class="vw-h">${head}</div>` : ''}<div class="vw-b">${body}</div></div>
        <div class="vw-edge" data-edge role="slider" tabindex="0" aria-valuemin="3" aria-valuemax="12" aria-label="Width" title="Drag to resize"></div>`;
    };
    const label = (el, b, i) => {
      const t = titleOf(b);
      const where = `${i + 1} of ${S.blocks.length}`;
      const inp = $(el, '[data-title]');
      if (document.activeElement !== inp) inp.value = b.title;
      inp.placeholder = b.type === 'text' ? 'Title' : t;
      inp.setAttribute('aria-label', `Title of card ${where}`);
      $(el, '[data-grip]').setAttribute('aria-label', `Move ${t}, card ${where}. Use the arrow keys`);
      $(el, '[data-change]').setAttribute('aria-label', `Change ${t}`);
      $(el, '[data-remove]').setAttribute('aria-label', `Remove ${t}`);
      const edge = $(el, '[data-edge]');
      edge.setAttribute('aria-label', `Width of ${t}`);
      edge.setAttribute('aria-valuenow', b.w);
      edge.setAttribute('aria-valuetext', WIDTH_NAMES[b.w]);
    };
    const tell = (msg) => {
      const el = $(main, '#vw-live');
      if (el) el.textContent = msg;
    };
    const cardAt = (el) => {
      const c = el.closest('.vw-c');
      return c ? S.blocks.findIndex((b) => String(b.key) === c.dataset.k) : -1;
    };
    const elOf = (b) => $(main, `.vw-c[data-k="${b.key}"]`);

    const snap = () => ({ name: S.name, blocks: S.blocks, days: S.b.period });
    /** Every change goes through here: it can be undone, it is drawn, and it is saved. */
    const commit = (msg, change) => {
      document.querySelector('.toast.cl-undo')?.remove(); // its Undo was for the change before
      S.past = [...S.past.slice(-49), snap()];
      S.next = [];
      change();
      changed(msg);
    };
    const changed = (msg) => {
      S.changed = true;
      glide(() => paint());
      save();
      sync();
      tell(msg);
    };
    const step = (from, to, msg) => {
      const s = S[from].at(-1);
      if (!s) return;
      S[from] = S[from].slice(0, -1);
      S[to] = [...S[to], snap()];
      S.name = s.name;
      S.blocks = s.blocks;
      const n = $(main, '#vw-name');
      if (n) n.value = S.name;
      changed(msg);
      // Its cards were read for another period: read them again once this is saved.
      if (s.days !== S.b.period) go(asked(S.id), { again: true }).catch(said);
    };
    const undo = () => step('past', 'next', 'Undone');
    const redo = () => step('next', 'past', 'Done again');

    /** Takes what is typed in a field and not yet left. */
    const flush = () => {
      const el = document.activeElement;
      if (main.contains(el) && el.matches?.('#vw-name, [data-title]')) typed(el);
    };
    const typed = (el) => {
      const v = el.value.trim();
      if (el.id === 'vw-name') {
        if (!v) {
          el.value = S.name;
          k.toast('A view needs a name', true);
        } else if (v !== S.name)
          commit(`Named ${v}`, () => {
            S.name = v;
          });
        return;
      }
      const i = cardAt(el);
      if (i >= 0 && S.blocks[i].title !== v)
        commit(`Title: ${v || 'none'}`, () => {
          S.blocks = S.blocks.map((b, j) => (j === i ? { ...b, title: v } : b));
        });
    };
    const move = (i, to) => {
      if (to < 0 || to >= S.blocks.length || to === i) return;
      const b = S.blocks[i];
      commit(`${titleOf(b)}, now ${to + 1} of ${S.blocks.length}`, () => {
        S.blocks = movedTo(S.blocks, i, to);
      });
    };
    const size = (i, w) => {
      const b = S.blocks[i];
      if (!w || w === b.w) return;
      commit(`${titleOf(b)}: ${WIDTH_NAMES[w].toLowerCase()} width`, () => {
        S.blocks = S.blocks.map((x, j) => (j === i ? { ...x, w } : x));
      });
    };
    const remove = (i) => {
      const b = S.blocks[i];
      const next = S.blocks[i + 1] ?? S.blocks[i - 1];
      commit(`${titleOf(b)} removed`, () => {
        S.blocks = S.blocks.filter((_, j) => j !== i);
      });
      ((next && $(elOf(next), '[data-remove]')) ?? $(main, '#vw-add'))?.focus();
      k.undoToast(`${titleOf(b)} removed`, async () => undo());
    };
    const change = async (i) => {
      const b = S.blocks[i];
      const got = await cardDialog({ title: 'Change card', ok: 'Save', block: b, days: S.b.period });
      if (!got || gone) return;
      const j = S.blocks.findIndex((x) => x.key === b.key);
      if (j < 0 || JSON.stringify(bare(got.block)) === JSON.stringify(bare(b))) return;
      commit(`${titleOf(got.block)} changed`, () => {
        S.blocks = S.blocks.map((x, n) => (n === j ? { ...got.block, key: b.key } : x));
      });
    };
    const add = async () => {
      if (S.blocks.length >= MAX_BLOCKS) {
        k.toast(`A view holds ${MAX_BLOCKS} cards at most`, true);
        return;
      }
      const got = await cardDialog({ title: 'New card', ok: 'Add card', blocks: S.blocks, days: S.b.period });
      if (!got || gone) return;
      if (!S.edit) {
        location.hash = withQuery(location.hash, { edit: '1', brief: '' });
        S.edit = true;
        drawHead();
        drawBody(true);
      }
      commit(`${titleOf(got.block)} added`, () => {
        S.blocks = keepKeys(S.blocks, [...S.blocks, got.block]);
      });
      const el = elOf(S.blocks.at(-1));
      el?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
      $(el, '[data-change]')?.focus({ preventScroll: true });
    };

    // ---- saving: one change after the other, never two at once ----
    let pumping = null;
    const save = () => {
      S.dirty = true;
      S.failed = false;
      pumping ??= pump();
    };
    const saved = () => pumping ?? Promise.resolve();
    async function pump(force = false) {
      const id = S.id;
      let named = S.b.name;
      try {
        while (S.dirty) {
          S.dirty = false;
          S.saving = true;
          sync();
          const { name } = S;
          const r = await api(`/api/app/boards/${u(id)}`, {
            name,
            blocks: S.blocks.map(bare),
            ...(force ? {} : { was: S.at }),
          });
          S.at = r.updatedAt;
          if (name !== named) {
            named = name;
            S.b.name = name;
            document.title = `${name} · ClaudeQL`;
            if (S.id === id) {
              tellAsk();
              k.loadViews();
            }
          }
        }
      } catch (e) {
        S.dirty = true;
        S.failed = true;
        // Deleted somewhere else while it was open here: nothing is left to save it to.
        if (e.status === 404) {
          Object.assign(S, { dirty: false, failed: false, changed: false });
          k.toast('This view was deleted', true);
          await k.loadViews();
          if (!gone) location.replace('#/views');
          return;
        }
        if (e.status === 409) {
          S.saving = false;
          pumping = null;
          setTimeout(clash, 0);
          return;
        }
        k.toast(e.message, true);
      } finally {
        S.saving = false;
        pumping = null;
        if (!gone) sync();
      }
    }
    /** Someone, or Claude, saved this view while it was edited here. */
    const clash = async () => {
      const mine = await k.confirm({
        title: 'This view was changed somewhere else',
        text: 'Only one version stays.',
        no: 'Take theirs',
        ok: 'Keep mine',
        tone: 'primary',
      });
      // Left with Escape: nothing changes. What is here is not saved yet, and the next change asks again.
      if (mine == null) {
        if (!gone) sync();
        return;
      }
      S.failed = false;
      if (mine) {
        pumping = pump(true);
        return;
      }
      Object.assign(S, { dirty: false, past: [], next: [] });
      if (!gone) go(asked(S.id), { again: true }).catch(said);
    };

    const { glide, drag, stretch } = cardMoves({ main, S, off, cardAt, elOf, move, size });

    // ---- what one does ----
    const on = (type, fn, o = {}) => main.addEventListener(type, fn, { signal: off.signal, ...o });
    const doIt = {
      async rename() {
        S.rename = true;
        location.hash = withQuery(location.hash, { edit: '1', brief: '' });
      },
      async link() {
        try {
          await navigator.clipboard.writeText(`${location.origin}/#/board/${u(S.id)}`);
          k.toast('Link copied. It opens for your team.');
        } catch {
          k.toast('Copy blocked by the browser', true);
        }
      },
      async twin() {
        const n = await create({ name: S.name, days: S.b.ownDays, blocks: S.blocks });
        k.toast(`${n} is in your views`);
      },
      async delete() {
        if (
          !(await k.confirm({
            title: `Delete ${esc(S.name)}?`,
            text: 'It goes for everyone in your workspace.',
            ok: 'Delete view',
          }))
        )
          return;
        await api(`/api/app/boards/${u(S.id)}/delete`, {});
        await k.loadViews();
        k.toast(`${S.name} is deleted`);
        location.replace('#/views');
      },
    };
    const toSlide = (n) => {
      if (n >= 0 && n < (S.b.brief?.slides.length ?? 0))
        location.replace(withQuery(location.hash, { brief: String(n + 1) }));
    };
    on('click', (e) => {
      if (pickDays(e)) return;
      const t = (s) => e.target.closest(s);
      const claude = t('[data-claude], #br-again');
      if (claude) {
        e.preventDefault();
        k.openAsk(claude.href);
        return;
      }
      const act = t('[data-do]');
      if (act) {
        doIt[act.dataset.do]().catch(said);
        return;
      }
      if (t('[data-cards], #br-done')) {
        e.preventDefault();
        markSeen(S.b);
        if (location.hash.includes('brief=')) location.hash = withQuery(location.hash, { brief: '' });
        else go(asked(S.id));
        return;
      }
      const dot = t('[data-slide]');
      if (dot) {
        toSlide(Number(dot.dataset.slide));
        return;
      }
      if (t('#br-prev')) {
        toSlide(S.slide - 1);
        return;
      }
      if (t('#br-next')) {
        toSlide(S.slide + 1);
        return;
      }
      if (t('#vw-add, [data-first]')) {
        add().catch(said);
        return;
      }
      if (S.edit) {
        if (t('#vw-undo')) undo();
        else if (t('#vw-redo')) redo();
        else if (t('#vw-again')) {
          S.failed = false;
          save();
          sync();
        } else if (t('[data-change]')) change(cardAt(e.target)).catch(said);
        else if (t('[data-remove]')) remove(cardAt(e.target));
        return;
      }
      dive(e);
    });
    on('change', (e) => {
      if (S.edit && e.target.matches('#vw-name, [data-title]')) typed(e.target);
    });
    on('pointerdown', (e) => {
      if (!S.edit || e.button) return;
      const grip = e.target.closest('[data-grip]');
      const edge = e.target.closest('[data-edge]');
      if (grip) drag(e, grip.closest('.vw-c'));
      else if (edge) {
        e.preventDefault();
        edge.focus();
        stretch(e, edge.closest('.vw-c'));
      }
    });
    on('keydown', (e) => {
      if (!S.edit) return;
      if (e.key === 'Enter' && e.target.matches('#vw-name, [data-title]')) {
        e.preventDefault();
        e.target.blur();
        return;
      }
      if (e.key === 'Escape' && e.target.matches('#vw-name, [data-title]')) {
        e.stopPropagation();
        e.target.value = e.target.id === 'vw-name' ? S.name : (S.blocks[cardAt(e.target)]?.title ?? '');
        e.target.blur();
        return;
      }
      const dir = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (!dir) return;
      const i = cardAt(e.target);
      if (e.target.matches('[data-grip]')) {
        e.preventDefault();
        const b = S.blocks[i];
        move(i, i + dir);
        const el = elOf(b);
        $(el, '[data-grip]').focus({ preventScroll: true });
        el.scrollIntoView({ block: 'nearest' });
      }
      if (e.target.matches('[data-edge]')) {
        e.preventDefault();
        size(i, WIDTHS[WIDTHS.indexOf(S.blocks[i].w) + ({ ArrowUp: 1, ArrowDown: -1 }[e.key] ?? dir)]);
      }
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.target.closest?.('dialog[open]') || document.querySelector('dialog[open]')) return;
        const typing = e.target.closest?.('input, textarea, select');
        if (S.edit && (e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase()) && !typing) {
          e.preventDefault();
          if (e.shiftKey || e.key.toLowerCase() === 'y') redo();
          else undo();
        }
        if (S.slide == null || typing || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('.tc')) return;
        if (e.key === 'ArrowRight') toSlide(S.slide + 1);
        if (e.key === 'ArrowLeft') toSlide(S.slide - 1);
      },
      { signal: off.signal },
    );
    addEventListener(
      'beforeunload',
      (e) => {
        if (S.dirty || S.saving) e.preventDefault();
      },
      { signal: off.signal },
    );

    // ---- a view that stays open stays right ----
    const refresh = async () => {
      if (document.hidden || S.edit || S.slide != null || gone || !S.b || document.querySelector('dialog[open]'))
        return;
      const mine = turn;
      let b;
      try {
        b = await read(S.id, S.days);
      } catch {
        return;
      }
      if (mine !== turn || S.edit || gone) return;
      const news =
        JSON.stringify([b.name, b.blocks, b.campaigns]) !== JSON.stringify([S.b.name, S.b.blocks, S.b.campaigns]);
      S.readAt = Date.now();
      if (news) {
        adopt(b);
        drawHead();
        drawBody(false);
        tellAsk();
      }
    };
    const every = setInterval(refresh, FRESH_MS);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden && Date.now() - S.readAt > 60000) refresh();
      },
      { signal: off.signal },
    );

    await onItsWeek(id0);
    await go(asked(id0));
    return {
      update: async ([id]) => {
        await onItsWeek(id);
        const to = asked(id);
        try {
          await go(to, {
            again:
              to.id === S.id && to.days === S.days && to.edit === S.edit && (to.brief === 'auto') === (S.slide == null),
          });
        } catch (e) {
          // Another period of the view on the screen did not load: the one that is there stays, and the address says it again.
          if (to.id !== S.id || e.status === 404 || gone) throw e;
          if (asked(id).days !== to.days) return;
          saveDays(S.days);
          history.replaceState(history.state, '', withDays(location.hash, S.days));
          document.title = `${S.name} · ClaudeQL`;
          drawHead();
          k.toast('That period did not load', true);
        }
      },
      /** Something else wrote the view on the screen (Claude, asked from here): it is read again. */
      changed: (at) => {
        if (!S.edit && at !== S.at) go(asked(S.id), { again: true }).catch(said);
      },
      destroy: () => {
        if (S.edit) flush();
        if (S.slide != null) markSeen(S.b);
        if (S.changed) saved().then(() => k.loadViews());
        gone = true;
        off.abort();
        clearInterval(every);
      },
    };
  }

  return viewPage;
}
