// What opens over the graph: the exact list of a place, everything about one thing, the follow-ups and "Add to view".
// homeParts(h) takes the app's helpers as `h`; web/graph-page.mjs reads the address and calls it.
import { fmt, plural, skeleton } from './compare.mjs';
import { inPeriod, periodQuery, weekOf, widest, widestWords } from './period.mjs';
import { evolutionIn, thingTable } from './rank.mjs';
import { fmtDay } from './chart.mjs';
import { claudeHref, quoted, CLAUDE_MARK } from './claude.mjs';
import { wireMenus } from './menus.mjs';
import { hrefOf, indexWorld, labelOf, blockOf, viewOf, KINDS } from './world.mjs';
import { listActions } from './explore.mjs';
import { bare, freeName } from './cards.mjs';
import { doNext } from './next-steps.mjs';
import { HIDDEN } from './names.mjs';

/** The mark's ring, filled to a share: how far a campaign is toward its goal. Full turns green. */
export function ring(share, cls = '') {
  const k = Math.max(0, Math.min(1, share || 0));
  return `<svg class="gring${k >= 1 ? ' full' : ''}${cls ? ` ${cls}` : ''}" viewBox="0 0 32 32" aria-hidden="true"><circle class="gring-t" cx="16" cy="16" r="11"/><circle class="gring-f" cx="16" cy="16" r="11" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${(100 - k * 100).toFixed(1)}"/></svg>`;
}

// ---------- the pages ----------

const cap = (w) => w[0].toUpperCase() + w.slice(1);
/** What a figure is called in the head of a list. */
const NOW = { usd: 'Cost', failed: 'Failed calls' };
/**
 * h: the app's helpers: api, esc, $, $$, icon, fmtUsd, fmtBig, hoursWords, claudeLink, toast, undoToast, store, nothing(), sizeBars, render, sw, logo,
 * filter() and saveFilter(), me(), views(), analyzePrompt(c), deploySkill(name), watchFor, mountFollowups, fmtUnit,
 * poll(fn, ms), calm(),
 * ask(ctx) (the Claude line, web/ask.mjs) and thing(el, kind, name, opts) (one thing's sheet, web/explore.mjs thingPage).
 */
export function homeParts(h) {
  const { api, esc, $, $$, icon, claudeLink, toast } = h;

  /** A sheet over the page with a title: Escape, its cross, a click outside or a link in it closes it. Answers the dialog; [data-body] is its inside. */
  function openSheet(id, title, bodyHtml) {
    document.querySelector('dialog.hm-dlg')?.remove();
    const dlg = document.createElement('dialog');
    dlg.className = 'lq-dialog hm-dlg';
    dlg.setAttribute('aria-labelledby', id);
    dlg.innerHTML = `<div class="lq-dialog-h"><h2 id="${id}">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div><div data-body>${bodyHtml}</div>`;
    document.body.append(dlg);
    const off = () => dlg.close();
    addEventListener('hashchange', off); // the page moved under it (Back)
    dlg.addEventListener('close', () => {
      removeEventListener('hashchange', off);
      setTimeout(() => dlg.remove(), 220);
    });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || e.target.closest('[data-close], a[href^="#"]')) dlg.close();
    });
    dlg.showModal();
    return dlg;
  }

  /** "Add to view": the card that shows this place (world.mjs blockOf) goes at the end of a saved view, or starts a new one. */
  async function openAdd(block, title) {
    const dlg = openSheet('hm-add-h', 'Add to view', skeleton(2));
    const body = $(dlg, '[data-body]');
    const views = await h.views().catch(() => []);
    const at = (id) => `/api/app/boards/${encodeURIComponent(id)}`;
    if (!dlg.isConnected) return;
    body.innerHTML = `<p class="hm-add-t">${esc(block.title)}</p>
      <div class="hm-adds">${views.map((v) => `<button type="button" class="hm-add" data-to="${esc(v.id)}">${icon('grid')}<span class="ellipsis">${esc(v.name)}</span></button>`).join('')}<button type="button" class="hm-add" data-to="">${icon('plus')}<span>New view</span></button></div><p class="hm-add-e" role="alert" hidden></p>`;
    $$(body, '[data-to]').forEach((b) => {
      b.onclick = async () => {
        const all = $$(body, '[data-to]');
        all.forEach((x) => {
          x.disabled = true;
        });
        try {
          let to = views.find((v) => v.id === b.dataset.to);
          let undo;
          if (to) {
            const cur = await api(at(to.id));
            const saved = await api(at(to.id), { blocks: [...cur.blocks.map(bare), block], was: cur.updatedAt });
            undo = () => api(at(to.id), { blocks: cur.blocks.map(bare), was: saved.updatedAt });
          } else {
            const name = freeName(
              views.map((v) => v.name),
              title,
            );
            const made = await api('/api/app/boards', { name, blocks: [block] });
            to = { id: made.id, name };
            undo = async () => {
              await api(`${at(made.id)}/delete`, {});
              h.views().catch(() => {});
            };
            h.views().catch(() => {});
          }
          if (dlg.open) dlg.close();
          const el = h.undoToast(`Added to ${to.name}`, async () => {
            await undo();
            toast(`Taken off ${to.name}`);
          });
          const open = document.createElement('a');
          open.className = 'cl-undo-b';
          open.href = `#/board/${encodeURIComponent(to.id)}`;
          open.textContent = 'Open';
          open.onclick = () => el.remove();
          el.insertBefore(open, el.lastChild);
        } catch (e) {
          all.forEach((x) => {
            x.disabled = false;
          });
          const p = $(body, '.hm-add-e');
          p.hidden = false;
          p.textContent = e.message;
        }
      };
    });
    $(body, '[data-to]').focus();
  }

  /** Follow-ups are shown while they are open, and so many days after they were done. */
  const RECENT = 30;
  const isRecent = (f) =>
    f.state === 'open' || (f.state === 'done' && Date.parse(f.stateAt) >= Date.now() - RECENT * 86400000);
  /**
   * What is worth a look in all the usage (web/next-steps.mjs), and whether there are follow-ups: a promise of { lines, followups }. map: of the store. The lines
   * are of the last 30 days whatever period one looks at, so a saving is one figure everywhere. Of a week nothing is asked.
   */
  async function nextOf(map) {
    const lines = async () => {
      const month = map.days === 30 ? map : h.store.peek(30);
      const [w, cuts] = await Promise.all([
        month?.world ?? api(`/api/app/world?${periodQuery(30)}`).then(indexWorld),
        api(`/api/app/cuts?${periodQuery(30)}`),
      ]);
      return doNext(w, cuts, { weeks: map.weeks });
    };
    const quiet = (p) => p.catch(() => null); // what does not come is not there
    const [found, all] = await Promise.all([weekOf(map.days) ? [] : quiet(lines()), quiet(api('/api/app/followups'))]);
    return { lines: found ?? [], followups: Boolean(all?.followups?.some(isRecent)) };
  }
  /** The follow-ups of all campaigns and views, as a sheet: what was decided, and what it did to its number. */
  function openFollowups() {
    const dlg = openSheet('hm-fu-h', 'Follow-ups', '<div class="fu hm-fu" hidden></div>');
    h.mountFollowups($(dlg, '.hm-fu'), {
      load: () => api('/api/app/followups'),
      fmt: h.fmtUnit,
      link: claudeLink,
      toast,
      source: true,
      recent: RECENT,
    });
  }

  // ---------- the exact list ----------
  let over = null; // where it is drawn
  let world = null;
  let find = ''; // what is typed in its search field; it stays while one sorts, and goes with the place
  let findAt = '';
  /** The weeks of a state as they are known, of everybody or of its one person: 'wait' while they are on their way, null when they did not come. */
  const weeksAt = ({ days, who = null }) => {
    const m = h.store.peek(days, who);
    return m?.weeks ?? (m?.coming ? 'wait' : null);
  };
  /** What a list counts, chosen in the head of its figures, so that the word is there once. '' when there is one thing to count. */
  const pickHtml = (v) =>
    v.measures.length > 1
      ? `<select class="rt-pick" aria-label="What the list counts" title="Count something else">${v.measures.map((m) => `<option value="${esc(m.href)}"${m.on ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select>`
      : '';
  /** The exact list of a place: one table for each kind, sorted by its own heads. A thing has its weeks beside it, and says what moved. */
  function tablesHtml(v) {
    const s = v.state;
    const weeks = weeksAt(s);
    const tell = evolutionIn({ world, weeks: weeks === 'wait' ? null : weeks, project: s.project, period: s.days });
    return v.all
      .map((g) => {
        // The weeks are of the first thing a list counts, and of things: nobody is ranked by what changed.
        const told = s.show === 'cost' && !s.m && !['person', 'theme'].includes(g.kind);
        const twice = new Set(g.items.map((i) => i.label).filter((l, i, all) => all.indexOf(l) !== i));
        const rows = g.items.map((i) => ({
          key: i.key,
          name: `${esc(i.label)}${twice.has(i.label) && i.full !== i.label ? ` <span class="tag-faint">${esc(i.full)}</span>` : ''}`,
          text: i.full,
          href: i.href,
          now: i.now,
          ran: i.ran,
          priced: i.priced,
          ...(told ? tell(i.kind, i.full) : {}),
          ...(told && weeks === 'wait' ? { bars: 'wait' } : {}),
        }));
        const { title, word } = KINDS[g.kind];
        const table = thingTable(rows, {
          kind: g.kind,
          unit: ['usd', 'minutes', 'seconds', 'tokens'].includes(g.unit) ? g.unit : 'count',
          noun: g.unit === 'failed' ? ['failed call', 'failed calls'] : g.unit,
          nameLabel: cap(word),
          nowLabel: v.measures.find((m) => m.on)?.label ?? NOW[g.unit] ?? cap(g.unit),
          pick: pickHtml(v),
          sort: s.sort,
          dir: s.dir,
          label: `${title} of ${v.title}`,
          sortHref: (c, d) => hrefOf(s, { sort: c, dir: d }),
        });
        return `<section class="lq-card" aria-label="${esc(title)}">${table}</section>`;
      })
      .join('');
  }
  /** The list, with a search over it when it is long. What else one can do with it is in the bar (toolsHtml). */
  function listHtml(v) {
    const count = v.all.reduce((a, x) => a + x.items.length, 0);
    const search =
      count > 8
        ? `<div class="hm-lbar"><label class="hm-find">${icon('search')}<span class="sr-only">Search the list (press /)</span><input class="search" type="search" placeholder="Search" autocomplete="off" data-find value="${esc(find)}"></label></div>`
        : '';
    return `${search}<div class="hm-tables">${tablesHtml(v)}</div><p class="hm-nomatch" hidden>Nothing here is called “<span data-q></span>”. <button type="button" class="link" data-clear>Clear the search</button></p>`;
  }
  /** What to do about a whole list, in the menu of the bar: ask Claude, a campaign, a view. '' where there is nothing to do. */
  function listMenu(v) {
    const s = v.state;
    const g = v.all[0];
    if (v.all.length !== 1 || !(g.total.now > 0) || !['cost', 'people'].includes(s.show)) return '';
    const known = (x) => (Number.isFinite(x) ? x : null);
    const acts = listActions(g.kind, {
      m: s.m,
      now: g.total.now,
      before: known(g.total.before),
      days: s.days,
      project: s.project,
      rows: g.items.map((i) => ({ text: quoted(i.full), now: i.now, before: known(i.before) })),
    });
    if (!acts) return '';
    const ask = (a, label = a?.label) =>
      a ? `<a href="${esc(claudeHref(a.prompt))}" title="${esc(a.prompt)}">${CLAUDE_MARK}${esc(label)}</a>` : '';
    const own = acts.collect
      ? `${ask(acts.collect)}${ask(acts.review)}${ask(acts.board)}<a href="${esc(acts.campaignHref)}">${icon('ask')}New campaign</a><a href="${esc(acts.viewHref)}">${icon('grid')}New view</a>`
      : '';
    const items = `${ask(acts.act, 'Ask Claude why')}${own}`;
    // On the narrowest phones the title needs the room of "Add to view" (web/css/home.css): there it stands in this menu.
    const add = `<button type="button" class="hm-add-m" data-add>${icon('plus')}Add to view</button>`;
    return items ? menuHtml(add + items) : '';
  }
  /** The rest of what one can do, behind three dots. */
  const menuHtml = (items) =>
    `<span class="dl"><button type="button" class="btn small ghost hm-more" data-dl="end" aria-label="More" title="More">${icon('dots')}</button><span class="pop dl-pop dl-menu">${items}</span></span>`;
  /** Hides the rows whose name does not hold what is typed, opens the folds for it, and says when nothing does. */
  function applyFind() {
    const q = find.trim().toLowerCase();
    let any = 0;
    $$(over, '.rt-fold').forEach((d) => {
      if (q && !d.open) {
        d.open = true;
        d.dataset.byFind = '1';
      } else if (!q && d.dataset.byFind) {
        d.open = false;
        delete d.dataset.byFind;
      }
    });
    $$(over, 'tr.rt-row').forEach((tr) => {
      const a = tr.querySelector('.rt-a');
      const hit = !q || `${a?.textContent} ${a?.title}`.toLowerCase().includes(q);
      tr.hidden = !hit;
      if (hit) any += 1;
    });
    // A table, or a fold in it, with nothing that fits is not there: the line under them says it once.
    $$(over, '.rt-fold, .hm-tables > section').forEach((x) => {
      x.hidden = Boolean(q) && ![...x.querySelectorAll('tr.rt-row')].some((tr) => !tr.hidden);
    });
    const none = $(over, '.hm-nomatch');
    if (none) {
      none.hidden = !q || any > 0;
      $(none, '[data-q]').textContent = find.trim();
    }
  }
  function bindList(v) {
    const box = $(over, '[data-find]');
    if (box)
      box.oninput = () => {
        find = box.value;
        applyFind();
      };
    const pick = $(over, '.rt-pick');
    if (pick)
      pick.onchange = () => {
        location.hash = pick.value;
      };
    const clear = $(over, '[data-clear]');
    if (clear)
      clear.onclick = () => {
        find = '';
        if (box) {
          box.value = '';
          box.focus();
        }
        applyFind();
      };
    if (find) applyFind();
  }
  /** Remembers which header, measure or field of the list has the focus; the answer gives it back after the list was drawn again. */
  function keepFocus() {
    const a = document.activeElement;
    const th = over.contains(a) ? a.closest('th') : null;
    const typed = over.contains(a) && a.matches('[data-find]') ? a.selectionStart : null;
    const sel =
      typed != null
        ? '[data-find]'
        : th
          ? `th.${th.classList[0]} a`
          : over.contains(a) && a.matches('.rt-pick')
            ? '.rt-pick'
            : null;
    return () => {
      const el = sel && $(over, sel);
      el?.focus({ preventScroll: true });
      if (el && typed != null) el.setSelectionRange(typed, typed);
    };
  }
  const noteHtml = (title, text = '', action = '') =>
    `<div class="lq-note"><b>${title}</b>${text ? `<p>${text}</p>` : ''}${action}</div>`;
  /** What stands in the middle when there is nothing to draw. */
  function emptyHtml(v, w = world) {
    const s = v.state;
    // What is not there: the project, or the one thing in it; never the page over them.
    const lost =
      s.project && !w?.index.has(s.project)
        ? labelOf('project', s.project)
        : s.at === 'thing' && s.kind !== 'person'
          ? labelOf(s.kind, s.name, w?.twins)
          : v.title;
    if (v.missing && s.kind === 'person' && s.at === 'thing' && w?.hidden)
      return noteHtml(HIDDEN, '', `<a class="btn" href="${esc(v.path[0].href)}">Back to the graph</a>`);
    if (v.missing)
      return `<div data-lost hidden>${noteHtml('Not in this period', `No use of <b>${esc(lost)}</b>${v.by ? ` by ${esc(v.by)}` : ''} ${inPeriod(s.days)}.`, `<a class="btn" href="${esc(v.path[0].href)}">Back to the graph</a>`)}</div>`;
    const nothing = world?.lastDay ? '' : h.nothing?.();
    if (nothing) return nothing;
    const wide = s.days !== widest() ? widerHtml(s) : '';
    if (s.at === 'home' && world.machines === 0 && !world.lastDay)
      return noteHtml('No machine connected', '', '<a class="btn" href="#/welcome">Connect</a>');
    if (s.at === 'home')
      return noteHtml(
        'No usage in this period',
        world.lastDay ? `The last was on ${esc(fmtDay(world.lastDay))}.` : 'Use Claude Code once, then it shows here.',
        `<span class="lq-note-a">${wide}${world.lastDay && wide ? '' : '<a class="btn" href="#/settings/machines">Check the connection</a>'}</span>`,
      );
    if (s.at === 'project' && v.total?.now > 0 && s.show === 'failures')
      return noteHtml(
        'None known in a skill or a routine',
        '',
        `<a class="btn" href="${esc(v.detailsHref)}">See them by day</a>`,
      );
    if (s.at === 'project' && v.total?.now > 0 && s.show === 'answers')
      return noteHtml(
        'No theme, skill or server in them',
        '',
        `<a class="btn" href="${esc(v.detailsHref)}">Read them</a>`,
      );
    const work = s.at === 'project' ? [v.thing?.more?.minutes?.now, v.thing?.more?.sessions?.now] : [];
    if (work.some((n) => n > 0))
      return noteHtml(
        'Used, at no known cost',
        esc(
          [work[0] > 0 ? `${fmt(work[0], 'minutes')} active` : '', work[1] > 0 ? plural(work[1], 'session') : '']
            .filter(Boolean)
            .join(' · '),
        ),
        `<a class="btn" href="${esc(v.detailsHref)}">Details</a>`,
      );
    return noteHtml('Nothing here in this period', '', wide);
  }

  /** The way to the longest period there is. */
  const widerHtml = (s) => `<a class="btn" href="${esc(hrefOf(s, { days: widest() }))}">${esc(widestWords())}</a>`;

  /** A thing that is not in the period: whether it is in any is asked once, then said. A name nobody knows is not sent to a longer period. */
  function sayLost(el, v) {
    const box = $(el, '[data-lost]');
    if (!box) return;
    const s = v.state;
    h.store
      .worldOf(widest())
      .catch(() => null)
      .then((wide) => {
        if (!box.isConnected) return;
        if (wide && viewOf(wide, { ...s, days: widest() }).missing) {
          const noProject = s.project && viewOf(wide, { ...s, at: 'project', days: widest() }).missing;
          const title = noProject ? s.project : s.name;
          box.innerHTML = noteHtml(
            s.kind === 'person' && s.at === 'thing' ? 'This person is not here' : `Nothing is called ${esc(title)}`,
            '',
            `<a class="btn" href="${esc(v.path[0].href)}">Back to the graph</a>`,
          );
        } else if (wide && s.days !== widest()) $(box, '.btn').outerHTML = widerHtml(s);
        box.hidden = false;
      });
  }

  /** The list of a view into el; called again for another order or measure it keeps what is typed and the focus. */
  function list(el, v, w) {
    over = el;

    world = w;
    const s = v.state;
    if (v.empty || v.missing) {
      el.innerHTML = emptyHtml(v);
      sayLost(el, v);
      return;
    }
    const at = `${s.at}|${s.kind}|${s.project}|${s.show}`;
    if (at !== findAt) {
      find = '';
      findAt = at;
    }
    const back = keepFocus();
    el.innerHTML = listHtml(v);
    bindList(v);
    back();
  }

  // ---------- everything about one thing ----------
  let thingKey = '';
  let drawn = [];
  function details(el, v, w, { again = false } = {}) {
    over = el;
    world = w;
    const s = v.state;
    if (v.missing) {
      thingKey = '';
      el.innerHTML = emptyHtml(v);
      sayLost(el, v);
      return;
    }
    const key = `${s.kind}|${s.name}|${s.project ?? ''}|${s.who ?? ''}`;
    let box = el.querySelector(':scope > .gp-thing');
    const fresh = again || !box || key !== thingKey;
    if (fresh) {
      thingKey = key;
      el.innerHTML = `<div class="gp-thing k-${s.kind}" role="region" aria-label="${esc(v.title)}">${skeleton()}</div>`;
      box = el.firstChild;
    }
    const weeks = weeksAt(s);
    const now = [w, weeks, s.days, s.show];
    if (!fresh && now.every((x, i) => x === drawn[i])) return;
    drawn = now;
    h.thing(box, s.kind, s.kind === 'person' ? v.thing.uid : s.name, {
      project: s.kind === 'project' ? null : s.project,
      who: s.who ?? null,
      days: s.days,
      world: w,
      weeks,
      me: h.me?.()?.id ?? null,
      total: v.total,
      first: v.first,
      changed: () => h.store.refresh('world'),
    }).catch((e) => {
      if (!box.isConnected) return;
      box.innerHTML = noteHtml(
        'This did not load',
        h.failWords(e),
        '<button type="button" class="btn" data-retry>Try again</button>',
      );
      $(box, '[data-retry]').onclick = () => details(el, v, w, { again: true });
    });
  }

  // ---------- the tools of a list in the bar ----------
  const toolsHtml = (v) =>
    v && blockOf(v)
      ? `<button type="button" class="btn small ghost" data-add aria-label="Add to view" title="Add to view">${icon('plus')}<span>Add to view</span></button>${v.state.list || v.state.at === 'kind' ? listMenu(v) : ''}`
      : '';
  function bindTools(root, v) {
    for (const b of root.querySelectorAll('[data-add]')) {
      const card = blockOf(v);
      b.onclick = () => openAdd(card, v.path.length > 1 ? v.title : card.title);
    }
    wireMenus(root);
  }
  /** Said in the middle when the address names a thing that is not in this period. */
  const goneHtml = (s, v, w) =>
    v?.missing
      ? emptyHtml(v, w)
      : noteHtml(
          'Not here',
          'It was removed, or the address is wrong.',
          `<a class="btn" href="#/home">Back to the graph</a>`,
        );
  return {
    list,
    details,
    nextOf,
    openFollowups,
    openAdd,
    noteHtml,
    goneHtml,
    sayLost,
    toolsHtml,
    bindTools,
    close() {
      thingKey = '';
    },
  };
}
