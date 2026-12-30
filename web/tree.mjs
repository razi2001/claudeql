// The tree at the left: every node of the graph as a row with its name, in the graph's order. What it costs stands under its dot and in its
// note. It is the way through the graph for the keyboard and a screen reader. rowsOf() and treeHtml() are plain functions, tested in
// test/tree.test.mjs; mountTree() holds what is open and the keys.
import { byName } from './split.mjs';
import { isUnread } from './campaign-words.mjs';
import { esc } from './compare.mjs';
import { graphOf, hrefAt, pathOf, usedNow } from './graph-data.mjs';
import { PARTS, rowWords, tokens } from './context-graph.mjs';

/** A list shows this many rows, then "n more". */
export const MOST = 12;
/** The rows that add something: under which region, where it leads, its name. */
const ADDS = {
  campaigns: ['#/new', 'New campaign'],
  team: ['#/team?invite=1', 'Add people'],
  views: ['#/vnew', 'New view'],
};
const CHEVRON = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>';

/**
 * The rows on the screen, from the top: [{ id, node, level, kids, open, here, add, more, idle }]. open: the ids whose rows are open; whole: the
 * ids whose list is shown in full; idle: those that also show what was not used in the period; here: the id one is on. An `add` row makes something
 * new, a `more` row shows the rest of a list, an `idle` row what was not used. closed: the addresses that are not for this person (web/api.mjs).
 */
export function rowsOf(g, { open = new Set(), whole = new Set(), idle = new Set(), here = null, closed = [] } = {}) {
  const out = [];
  const path = new Set(pathOf(g, here).map((n) => n.id));
  const isPerson = (k) => g.byId.get(k).kind === 'person';
  const walk = (id, level) => {
    const top = g.byId.get(id);
    // Nobody is ranked: the teams, then the people by their names.
    const kids =
      id === 'team' || top.kind === 'team'
        ? [
            ...top.kids.filter((k) => !isPerson(k)),
            ...top.kids.filter(isPerson).sort((a, b) => byName(g.byId.get(a), g.byId.get(b))),
          ]
        : top.kids.flatMap((k) => (g.byId.get(k).ghost ? g.byId.get(k).kids : [k])); // what was never used is a row like the others
    // What one is on is always there, used or not.
    const list =
      id === 'usage' || ['others', 'group', 'person'].includes(top.kind)
        ? kids.filter((k) => g.byId.get(k).kind === 'others' || usedNow(g.byId.get(k)) || path.has(k))
        : kids;
    const rest = list.length < kids.length ? kids.filter((k) => !list.includes(k)) : [];
    // What one is on is always there, whatever its size.
    const shown = whole.has(id) || list.length <= MOST + 1 ? list : list.filter((k, i) => i < MOST || path.has(k));
    const each = (k) => {
      const node = g.byId.get(k);
      const isOpen = node.kids.length > 0 && open.has(k);
      const add = closed.includes(ADDS[k]?.[0]) ? null : ADDS[k];
      out.push({
        id: k,
        node,
        level,
        kids: node.kids.length > 0,
        open: isOpen,
        here: k === here,
        path: path.has(k) && k !== here,
        adds: Boolean(add),
      });
      if (add) out.push({ id: `+${k}`, add, level: level + 1 });
      if (isOpen) walk(k, level + 1);
    };
    shown.forEach(each);
    if (shown.length < list.length) out.push({ id: `more:${id}`, more: list.length - shown.length, of: id, level });
    if (rest.length && idle.has(id)) rest.forEach(each);
    else if (rest.length) out.push({ id: `idle:${id}`, idle: rest.length, of: id, level });
  };
  if (g.byId.has('all')) walk('all', 1);
  return out;
}

/** The rows as HTML. at: the id of the row the Tab key stops at. look: { show, days }, what the addresses keep; a row of one person's usage (web/whose.mjs) keeps the person too. ready: how many campaigns have results to read. */
export function treeHtml(rows, { at = null, look = {}, ready = 0 } = {}) {
  const stop = rows.some((r) => r.id === at) ? at : (rows.find((r) => r.here)?.id ?? rows[0]?.id);
  return rows
    .map((r) => {
      const tab = ` data-id="${esc(r.id)}" tabindex="${r.id === stop ? 0 : -1}" aria-level="${r.level}"`;
      if (r.add)
        return `<a class="tr-add" role="treeitem" href="${r.add[0]}"${tab} aria-label="${r.add[1]}" title="${r.add[1]}"><span aria-hidden="true">+</span></a>`;
      const pad = ` tr-l${Math.min(r.level, 7)}`;
      if (r.more)
        return `<button type="button" class="tr tr-more${pad}" role="treeitem"${tab} data-more="${esc(r.of)}"><span class="tr-t">${r.more} more</span></button>`;
      if (r.idle)
        return `<button type="button" class="tr tr-more${pad}" role="treeitem"${tab} data-idle="${esc(r.of)}"><span class="tr-t">${r.idle} not used</span></button>`;
      const { node: n } = r;
      // Of the company the figure itself; in a project what came on top.
      const loads = n.kind !== 'context' ? '' : n.parent !== 'all' ? rowWords(n.head) : n.now > 0 ? tokens(n.now) : '';
      return (
        `<a class="tr${pad} k-${n.kind === 'group' ? n.of : n.kind === 'part' ? PARTS[n.of].tone : n.kind}${r.here ? ' on' : r.path ? ' path' : ''}${n.off ? ' off' : ''}${r.adds ? ' adds' : ''}" role="treeitem" href="${esc(hrefAt(n, { ...look, who: n.who }))}"${tab}${r.kids ? ` aria-expanded="${r.open}"` : ''}${r.here ? ' aria-current="page"' : ''} title="${esc(n.name)}">` +
        `${r.kids ? `<span class="tr-c${r.open ? ' open' : ''}" data-fold="${esc(n.id)}">${CHEVRON}</span>` : '<span class="tr-c"></span>'}${r.level > 1 ? '<i class="tr-d" aria-hidden="true"></i>' : ''}` +
        `<span class="tr-t">${esc(n.label)}</span>${loads ? `<span class="tr-m num">${esc(loads)}</span>` : ''}${n.id === 'campaigns' && ready ? `<span class="tr-a ready" title="${ready} ${ready === 1 ? 'campaign has' : 'campaigns have'} results to read"><span class="sr-only">${ready} ready to read</span></span>` : isUnread(n.data) ? '<span class="tr-a ready" title="Results to read"><span class="sr-only">Results to read</span></span>' : ''}${n.alert ? '<span class="tr-a" title="Needs a look"></span>' : ''}</a>`
      );
    })
    .join('');
}

/** Where a key goes from row i: { to: index } or { fold: id, open } or { go: true }, or null for any other key. */
export function treeKey(key, rows, i) {
  const r = rows[i];
  if (!r) return null;
  if (key === 'ArrowDown') return { to: Math.min(rows.length - 1, i + 1) };
  if (key === 'ArrowUp') return { to: Math.max(0, i - 1) };
  if (key === 'Home') return { to: 0 };
  if (key === 'End') return { to: rows.length - 1 };
  if (key === 'ArrowRight')
    return !r.kids ? {} : r.open ? { to: rows.findIndex((x, j) => j > i && !x.add) } : { fold: r.id, open: true };
  if (key === 'ArrowLeft') {
    if (r.open) return { fold: r.id, open: false };
    for (let j = i - 1; j >= 0; j -= 1) if (rows[j].level < r.level && !rows[j].add) return { to: j };
    return {};
  }
  if (key === ' ' || key === 'Enter') return { go: true };
  if (key.length === 1 && /\S/.test(key)) {
    // A letter: the next row that starts with it.
    for (let j = 1; j <= rows.length; j += 1) {
      const x = rows[(i + j) % rows.length];
      if (x.node?.label.toLowerCase().startsWith(key.toLowerCase())) return { to: (i + j) % rows.length };
    }
    return {};
  }
  return null;
}

/**
 * The tree in its element. onPoint(id | null): a row under the pointer or the keyboard. closed(): the addresses that are not for this person. Answers
 * { data(graph), here(id), look({ show, days }), ready(n), point(id | null), focus(), destroy }.
 */
export function mountTree(el, { onPoint = () => {}, closed = () => [] } = {}) {
  let g = graphOf({});
  let here = null;
  let look = {};
  let ready = 0;
  let at = null; // the row the Tab key stops at
  let rows = [];
  let html = '';
  const open = new Set(['usage']);
  const led = new Set(); // what opened by itself, along the way to a place: it closes again when one is elsewhere
  const whole = new Set();
  const idle = new Set();
  /** A branch that closes is short again when it opens. */
  const shorten = (id) => {
    for (const s of [whole, idle]) for (const k of s) if (k === id || k.startsWith(`${id}/`)) s.delete(k);
  };
  const off = new AbortController();
  el.setAttribute('role', 'tree');
  el.setAttribute('aria-label', 'Everything');
  let inTeam = false;
  let ledTo = null; // the place whose way was opened: once, so that what one closes stays closed
  let folded = false; // everybody's usage is shut while one looks at one person's: two lists of projects would be one too many
  const fold = () => {
    if (g.one && !folded) folded = open.delete('usage');
    else if (!g.one && folded) {
      folded = false;
      open.add('usage');
    }
  };
  const lead = () => {
    if (ledTo === here || !g.byId.has(here)) return;
    ledTo = here;
    // A context shows its parts in the graph; its row opens for who goes into one of them, or by hand.
    const way = pathOf(g, here)
      .filter((n) => n.kids.length && !(n.id === here && n.kind === 'context'))
      .map((n) => n.id);
    // Who comes to Team sees who is in which team; the teams stay as one leaves them until one goes elsewhere.
    const teams = way.includes('team') ? g.byId.get('team').kids.filter((k) => g.byId.get(k).kids.length) : [];
    way.push(...teams.filter((k) => !way.includes(k) && (!inTeam || led.has(k))));
    inTeam = way.includes('team');
    for (const id of led)
      if (!way.includes(id)) {
        led.delete(id);
        open.delete(id);
        shorten(id);
      }
    for (const id of way)
      if (!open.has(id)) {
        open.add(id);
        led.add(id);
      }
  };
  const rowEl = (id) => el.querySelector(`[data-id="${CSS.escape(id)}"]`);
  function draw({ focus = null, see = false } = {}) {
    const held = focus ?? (el.contains(document.activeElement) ? document.activeElement.dataset.id : null);
    rows = rowsOf(g, { open, whole, idle, here, closed: closed() });
    const next = treeHtml(rows, { at: held ?? at, look, ready });
    if (next !== html) {
      html = next;
      el.innerHTML = next;
    }
    if (held) (rowEl(held) ?? rowEl(at ?? '') ?? el.firstElementChild)?.focus({ preventScroll: !focus });
    if (see) el.querySelector('.tr.on')?.scrollIntoView({ block: 'nearest' });
  }
  const unfold = (id, on) => {
    led.delete(id);
    if (on) open.add(id);
    else {
      open.delete(id);
      shorten(id);
    }
    draw({ focus: id });
  };
  const on = (type, fn) => el.addEventListener(type, fn, { signal: off.signal });
  on('click', (e) => {
    const fold = e.target.closest('[data-fold]');
    if (fold) {
      e.preventDefault();
      e.stopPropagation();
      unfold(fold.dataset.fold, !open.has(fold.dataset.fold));
      return;
    }
    const more = e.target.closest('[data-more], [data-idle]');
    if (more) {
      const i = rows.findIndex((r) => r.id === more.dataset.id);
      if (more.dataset.more) whole.add(more.dataset.more);
      else idle.add(more.dataset.idle);
      draw();
      at = rows[i]?.id ?? null;
      draw({ focus: at });
      return;
    }
    const row = e.target.closest('[data-id]');
    if (!row || e.ctrlKey || e.metaKey || e.shiftKey) return;
    at = row.dataset.id;
    // A press on what one is on opens or closes it.
    const r = rows.find((x) => x.id === at);
    if (r?.here && r.kids && row.getAttribute('href') === location.hash) {
      e.preventDefault();
      unfold(at, !r.open);
    }
  });
  on('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const i = rows.findIndex((r) => r.id === e.target.dataset?.id);
    const k = treeKey(e.key, rows, i);
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    if (k.go) e.target.click();
    else if (k.fold) unfold(k.fold, k.open);
    else if (k.to != null) {
      at = rows[k.to].id;
      for (const x of el.querySelectorAll('[tabindex="0"]')) x.tabIndex = -1;
      const t = rowEl(at);
      if (t) {
        t.tabIndex = 0;
        t.focus();
      }
    }
  });
  let pointed = null;
  const say = (id) => {
    if (id === pointed) return;
    pointed = id;
    onPoint(id);
  };
  on('pointerover', (e) => {
    const id = e.target.closest?.('[data-id]')?.dataset.id;
    say(g.byId.has(id) ? id : null);
  });
  on('pointerleave', () => say(null));
  draw();
  return {
    data(graph) {
      if (graph === g) return;
      const first = ledTo !== here;
      g = graph;
      fold();
      lead();
      draw({ see: first });
    },
    /** What one is on: the rows above it open, and it is lit. */
    here(id) {
      if (id === here) {
        draw();
        return;
      }
      here = id;
      at = id;
      ledTo = null;
      lead();
      draw({ see: true });
    },
    look(l) {
      look = l;
      draw();
    },
    /** How many campaigns have results to read. */
    ready(n) {
      ready = n;
      draw();
    },
    /** Lights a row from outside (a dot under the pointer). */
    point(id) {
      el.querySelector('.lit')?.classList.remove('lit');
      if (id) rowEl(id)?.classList.add('lit');
    },
    focus() {
      (el.querySelector('[tabindex="0"]') ?? el.firstElementChild)?.focus();
    },
    destroy() {
      off.abort();
      el.replaceChildren();
    },
  };
}
