// The pages of the views: the gallery (#/views) and a new view (#/vnew) are here, one view (#/board/<id>) is in web/view-page.mjs.
// What a card says and where it leads is in web/cards.mjs, its look in web/css/views.css; the server keeps the blocks (web/boards.mjs).
// web/pages.mjs gives the app's helpers once: viewPages(kit).
import { esc, plural, staleNote } from './compare.mjs';
import {
  cameFrom,
  periodOf,
  periodParams,
  periodQuery,
  savedDays,
  saveDays,
  viewPeriod,
  weekOf,
  withDays,
} from './period.mjs';
import { periodSeg } from './filter-bar.mjs';
import { headHtml } from './surfaces.mjs';
import { swapTo } from './routes.mjs';
import { LOCAL } from './local.mjs';
import { TEMPLATES, MAX_TITLE } from './boards.mjs';
import { evolutionIn } from './rank.mjs';
import {
  bare,
  cardInner,
  dropsSvg,
  freeName,
  lastDayOf,
  miniSvg,
  phoneSpans,
  placeOf,
  sumsOnce,
  toneOf,
} from './cards.mjs';
import { story } from './story.mjs';
import { bindWeekBars } from './week-bars.mjs';
import { blockOf } from './card-choices.mjs';
import { cardDialogOf } from './card-dialog.mjs';
import { viewPageOf } from './view-page.mjs';

const u = encodeURIComponent;

/** The width of a text as the page would draw it, in px. */
let PAPER = null;
function measure(text, size, weight) {
  PAPER ??= document.createElement('canvas').getContext('2d');
  PAPER.font = `${weight} ${size}px ${getComputedStyle(document.documentElement).fontFamily}`;
  return PAPER.measureText(text).width;
}

/** Draws the drops of a card, and again when its box changes width. spec: { drops, height, label } (cards.mjs cardBody). */
export function mountDropsCard(box, spec) {
  let at = 0;
  const fit = () => {
    const w = Math.floor(box.clientWidth);
    if (w < 60 || w === at) return;
    at = w;
    box.innerHTML = dropsSvg(spec.drops, w, spec.height, measure, spec.label).html;
  };
  fit(); // before its size is watched, as in mountChart
  new ResizeObserver(fit).observe(box);
}

/** Whether a finger pressed last: Safari's click does not say it. */
let finger = false;
/** The buttons inside a card: every row or column of a table, and a longer period for an empty card. Bound once, for every page. */
export function installCards(doc = document) {
  doc.addEventListener(
    'pointerdown',
    (e) => {
      finger = e.pointerType === 'touch';
    },
    true,
  );
  doc.addEventListener('click', (e) => {
    const longer = e.target.closest?.('[data-vw-days]');
    if (longer) {
      const d = Number(longer.dataset.vwDays);
      saveDays(d);
      location.hash = withDays(location.hash, d);
      return;
    }
    const b = e.target.closest?.('[data-vw-more]');
    if (!b) return;
    const rows = b.dataset.vwMore === 'rows';
    const open = b.closest('.vw-tblw').classList.toggle(rows ? 'rows' : 'cols');
    b.setAttribute('aria-expanded', String(open));
    b.textContent = open
      ? rows
        ? 'Show fewer rows'
        : 'Show fewer columns'
      : `Show all ${b.dataset.n} ${rows ? 'rows' : 'columns'}`;
  });
}

/**
 * The pages of the views. k: { api, icon, toast, undoToast, confirm, menu, ask, openAsk, loadViews, views, people, projects,
 * chartBox, mount, fmtVal, slideHtml, bindDeploys, followups, dateWords }.
 */
export function viewPages(k) {
  const { api, icon } = k;
  const $ = (el, s) => el.querySelector(s);
  const $$ = (el, s) => [...el.querySelectorAll(s)];
  /** What the app knows of a period and of the weeks: what a list says of a change, and the bars. */
  const known = (days) => Promise.allSettled([k.store?.mapOf(days), k.store?.weeksOf(days)]);
  /** A view with its data, and the period it was read for: the one asked for, else its own. */
  const read = async (id, days) => {
    const b = await api(`/api/app/boards/${u(id)}${days ? `?${periodQuery(days)}` : ''}`);
    const period = days ?? b.days;
    await known(period);
    return { ...b, period };
  };
  /** The data of cards that are not saved: { blocks, lastDay }. */
  const draw = (blocks, days) => api('/api/app/blocks', { blocks: blocks.map(bare), ...periodParams(days) });
  /** How each thing moved in a period, in a project or (null) in all: as every other list says it. Null while its weeks are not read. */
  const tellAt = (days) => {
    const map = k.store?.peek(days);
    return map?.world ? (project) => evolutionIn({ world: map.world, weeks: map.weeks, project, period: days }) : null;
  };
  /** What the app says of a place in a period, as its note does: a function of the place (story.mjs). Null while it is not read. */
  const storyAt = (days) => {
    const map = k.store?.peek(days);
    const week = weekOf(days);
    const o = { world: map?.world, weeks: map?.weeks, week, days: week ? cameFrom(days) : days };
    return map?.world && map.weeks ? (place) => story(place, o) : null;
  };
  const cardKit = (days, last) => ({
    days,
    last,
    tell: tellAt(days),
    story: storyAt(days),
    people: k.people(),
    quiet: !last && !k.connected(),
    chartBox: k.chartBox,
    fmtVal: k.fmtVal,
  });
  const pickDays = (e) => {
    const b = e.target.closest('.fb[data-fb="days"] [data-days]');
    if (b) {
      saveDays(periodOf(b.dataset.days));
      location.hash = withDays(location.hash, periodOf(b.dataset.days));
    }
    return Boolean(b);
  };
  /** Runs a job over a list, three at a time. */
  const inTurn = (list, job) => {
    const q = [...list];
    return Promise.all(
      [1, 2, 3].map(async () => {
        while (q.length) await job(q.shift());
      }),
    );
  };
  const said = (e) => k.toast(e.message, true);
  /** Every card is empty and the reader's machine is not connected: that is said once, with what to do. */
  const connectHtml = (last) =>
    last || k.connected() ? '' : 'No numbers yet. <a href="#/settings/machines">Connect Claude Code</a>';

  /** The whole card leads where its title does. A press on a link, a button, a chart one reads by touch, or selected words, does not. */
  const dive = (e) => {
    const card = e.target.closest('.vw-c.go');
    if (!card || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (
      e.target.closest('a, button, summary, input, select, .wb-in, .vw-tblx[data-scroll]') ||
      (finger && e.target.closest('.tc'))
    )
      return;
    if (String(getSelection() ?? '')) return;
    location.hash = card.dataset.href;
  };
  const cardClass = (b, href, phone) =>
    `lq-card vw-c vw-w${b.w} vw-p${phone} is-${b.type} lq-t-${toneOf(b)}${href ? ' go' : ''}`;
  /** Cards one reads and does not edit: a ready-made view, before it is anyone's. */
  const readCards = (blocks, days, last) => {
    const spans = phoneSpans(blocks);
    const sums = sumsOnce(blocks);
    return `<div class="vw-body"><div class="vw-grid">${blocks
      .map((b, i) => {
        const href = placeOf(b, days, k.people());
        return `<section class="${cardClass(b, href, spans[i])}"${href ? ` data-href="${esc(href)}"` : ''}>${cardInner(b, { ...cardKit(days, last), href, sum: sums[i] })}</section>`;
      })
      .join('')}</div></div>`;
  };

  // ---------- the gallery ----------

  const miniCard = ({ href, name, meta, id = '', attr = '' }) =>
    `<a class="lq-card go vw-g" href="${esc(href)}"${attr}${id ? ` data-id="${esc(id)}"` : ''}><span class="vw-gm"><span class="sk"></span></span><b class="ellipsis" title="${esc(name)}">${esc(name)}</b><small class="ellipsis">${esc(meta)}</small></a>`;

  /** All views (#/views): each one a miniature of itself, drawn from its own numbers. */
  async function viewsPage(main) {
    const days = savedDays(location.hash);
    await k.loadViews();
    const views = k.views();
    if (k.viewsFailed() && !views.length) throw k.viewsFailed(); // not "No views yet"
    main.innerHTML = `${headHtml({ path: [{ label: 'Views' }], toolsHtml: `${views.length ? periodSeg(days) : ''}<a class="btn primary vw-new" href="#/vnew">${icon('plus')}<span>New view</span></a>` })}
      ${
        views.length
          ? `<div class="vw-gal">${views.map((v) => miniCard({ href: withDays(`#/board/${u(v.id)}`, viewPeriod(v.days, days)), name: v.name, id: v.id, meta: `${plural(v.blocks, 'card')} · ${k.dateWords(v.updatedAt)}${v.by ? ` · ${v.by}` : ''}` })).join('')}</div>`
          : '<div class="lq-note vw-zero"><b>No views yet</b><p>A view keeps the numbers you check together.</p><a class="btn primary" href="#/vnew">New view</a></div>'
      }`;
    main.onclick = (e) => {
      pickDays(e);
    }; // answers nothing: a handler that answers false would hold every link of the page
    // The miniatures come in after the names, a few at a time: those in sight, and the others as one scrolls to them.
    const small = async (el) => {
      const box = $(el, '.vw-gm');
      try {
        const v = await read(el.dataset.id, days);
        box.innerHTML = v.blocks.length
          ? miniSvg(v.blocks, { story: storyAt(v.period) })
          : '<span class="vw-gx">No cards yet</span>';
      } catch {
        box.innerHTML = '<span class="vw-gx">Could not be read</span>';
      }
    };
    const near = new IntersectionObserver(
      (list) => {
        const seen = list.filter((x) => x.isIntersecting).map((x) => x.target);
        for (const el of seen) near.unobserve(el);
        inTurn(seen, small);
      },
      { rootMargin: '200px' },
    );
    for (const el of $$(main, '[data-id]')) near.observe(el);
  }

  // ---------- a new view ----------

  const ASK_IDEAS = [
    ['What costs most', 'What costs most, by project, skill and model, with the change against the period before'],
    ['What fails', 'Where tool calls fail: per day, by project and by skill'],
    ['My week', 'What I would check every Monday: cost, active time and sessions, now against before, and what moved'],
  ];
  const askNew = () =>
    k.ask({
      about: 'a new view',
      make: 'board',
      placeholder: 'Tell Claude what the view should show',
      suggestions: ASK_IDEAS.map(([text, p]) => ({ text, prompt: `/claudeql:board ${p}` })),
    });

  /** Saves a new view and opens it. */
  async function create({ name, blocks, days }, { edit = false } = {}) {
    const free = freeName(
      k.views().map((v) => v.name),
      name,
    );
    const { id } = await api('/api/app/boards', {
      name: free,
      days: weekOf(days) ? 7 : days,
      blocks: blocks.map(bare),
    });
    await k.loadViews();
    const to = `#/board/${u(id)}${edit ? '?edit=1' : ''}`;
    if (location.hash.startsWith('#/vnew')) swapTo(to);
    else location.hash = to;
    return free;
  }

  /** #/vnew: say it to Claude, or start from a ready one. #/vnew/<ready one> shows it whole. #/vnew?ql=<line> adds that line to a view. */
  async function newViewPage(main, tpl) {
    const ready = TEMPLATES.filter((x) => x.id !== 'team' || !k.hidden?.()); // names are hidden: no view is of people
    const t = ready.find((x) => x.id === tpl);
    const days = savedDays(location.hash);
    if (t) return readyPage(main, t, days);
    const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
    main.innerHTML = `${headHtml({
      path: [{ label: 'Views', href: '#/home/views' }, { label: 'New view' }],
      toolsHtml: periodSeg(days),
      saysHtml: LOCAL
        ? ''
        : '<button type="button" class="vw-say" data-say>Tell Claude what to show</button>, or start from one of these.',
    })}
      <div class="vw-gal"><button type="button" class="lq-card go vw-g vw-blank" data-blank><span class="vw-gm">${icon('plus')}</span><b>Blank</b><small>One card at a time</small></button>
      ${ready.map((x) => miniCard({ href: `#/vnew/${x.id}`, name: x.name, meta: x.text, attr: ` data-tpl="${x.id}"` })).join('')}</div>`;
    main.ask = null;
    askNew();
    const blank = async () => {
      const got = await cardDialog({ title: 'First card', ok: 'Create view', blocks: [], days });
      if (got) await create({ name: 'My view', days, blocks: [got.block] }, { edit: true }).catch(said);
    };
    main.onclick = (e) => {
      if (pickDays(e)) return;
      if (e.target.closest('[data-say]')) k.focusAsk();
      else if (e.target.closest('[data-blank]')) blank();
    };
    inTurn($$(main, '[data-tpl]'), async (el) => {
      const box = $(el, '.vw-gm');
      try {
        const { blocks } = await draw(ready.find((x) => x.id === el.dataset.tpl).blocks, days);
        await known(days);
        box.innerHTML = miniSvg(blocks, { story: storyAt(days) });
      } catch {
        box.innerHTML = '<span class="vw-gx">Could not be read</span>';
      }
    });
    // An old address of the editor, or a link opened in a new tab: the line waits in the dialog, over the page.
    if (q.get('ql') != null)
      setTimeout(() => {
        if (main.isConnected) addToView(q.get('ql'), q.get('title') ?? '');
      }, 60);
    else if (q.get('t') === 'blank')
      setTimeout(() => {
        if (main.isConnected) blank();
      }, 60);
  }

  async function readyPage(main, t, days) {
    const [got] = await Promise.all([draw(t.blocks, days), known(days)]);
    const { blocks } = got;
    const last = lastDayOf(got);
    main.innerHTML = `${headHtml({ path: [{ label: 'Views', href: '#/home/views' }, { label: 'New view', href: '#/vnew' }, { label: t.name }], toolsHtml: `${periodSeg(days)}<button type="button" class="btn primary" data-create>Create view</button>`, saysHtml: connectHtml(last), noteHtml: staleNote(last, { compact: true, href: k.machines() }) })}${readCards(blocks, days, last)}`;
    k.mount(main);
    bindWeekBars(main);
    main.ask = { about: `the ${t.name} view`, make: 'board', suggestions: [] };
    main.onclick = async (e) => {
      if (pickDays(e)) return;
      const b = e.target.closest('[data-create]');
      if (!b) {
        dive(e);
        return;
      }
      b.disabled = true;
      try {
        k.toast(`${await create({ name: t.name, days, blocks: t.blocks })} is in your views`);
      } catch (x) {
        said(x);
        b.disabled = false;
      }
    };
  }

  /** "Add to view", from any place: a SHOW line becomes a card of a view one has, or of a new one. */
  async function addToView(ql, title = '') {
    let block;
    try {
      block = blockOf(String(ql).slice(0, 400), { title: String(title).slice(0, MAX_TITLE) });
    } catch (e) {
      k.toast(e.message.replace(/^Block \d+: /, ''), true);
      return;
    }
    await k.loadViews();
    const days = savedDays(location.hash);
    const got = await cardDialog({ title: 'Add to view', ok: 'Add', block, days, dest: k.views() });
    if (!got) return;
    try {
      if (!got.to) {
        await create({ name: got.name, days, blocks: [got.block] });
        return;
      }
      const b = await read(got.to);
      const { updatedAt } = await api(`/api/app/boards/${u(got.to)}`, {
        blocks: [...b.blocks, got.block].map(bare),
        was: b.updatedAt,
      });
      k.loadViews();
      k.undoToast(`Added to ${b.name}`, async () => {
        await api(`/api/app/boards/${u(got.to)}`, { blocks: b.blocks.map(bare), was: updatedAt });
        k.toast(`Taken off ${b.name}`);
      });
      if (location.hash.startsWith('#/vnew')) swapTo(`#/board/${u(got.to)}`);
    } catch (e) {
      said(e);
    }
  }

  // ---------- one view, and the dialog of a card ----------

  const cardDialog = cardDialogOf({ k, draw, cardKit });
  const viewPage = viewPageOf({ k, read, create, cardDialog, cardKit, cardClass, connectHtml, pickDays, dive, said });

  return { viewsPage, newViewPage, viewPage, addToView };
}
