// The page with the graph: every place that is a node, and the lists and details that open over it. The address is the state (stateOf()
// of web/world.mjs), web/store.mjs has the data, and the bar, the note, the tree, the Claude line and the drawing are all drawn from
// the two. It mounts once and stays while one moves inside #/home: web/pages.mjs calls update() with each new address.
import { routeOf } from './routes.mjs';
import {
  stateOf,
  viewOf,
  withRested,
  pageOf,
  hrefOf,
  whoseAt,
  placeKey,
  questionsOf,
  blockOf,
  overGraph,
  SHOWS,
} from './world.mjs';
import {
  OTHERS,
  drawn,
  graphOf,
  idOf,
  nodeOf,
  hrefAt,
  pathOf,
  kidsOf,
  wholeOf,
  weekGraph,
  figure,
  sizeOf,
} from './graph-data.mjs';
import { fmt } from './compare.mjs';
import { onlyOf } from './store.mjs';
import { contextId, contextOfPart, dotsIn, FEW, isKnown, withContext } from './context-graph.mjs';
import { askContext, contextNote, detailsHtml, headUrl, nothingHtml, UPDATE_COMMAND } from './context.mjs';
import { bindWeekBars } from './week-bars.mjs';
import { headHtml, bindShow } from './surfaces.mjs';
import { sheetAt } from './note.mjs';
import { noteOf, moreOf } from './notes.mjs';
import { mountGraph } from './graph.mjs';
import { twigsOf, RUNS } from './graph-twigs.mjs';
import { hasSaid } from './campaign-words.mjs';
import { NARROW, SHEET } from './frame.mjs';
import { quoted } from './claude.mjs';
import { askWhatIf, today } from './what-if-page.mjs';
import {
  fixedDays,
  inPeriod,
  periodBefore,
  periodParams,
  periodQuery,
  periodWord,
  savedDays,
  saveDays,
} from './period.mjs';
import { filterBar, periodFilter, bindFilterBar } from './filter-bar.mjs';
import { LOCAL, START } from './local.mjs';
import { crumbsOf, dotOf, nameIn, rowOf, underPerson, viewCrumbs } from './whose.mjs';
import { YOU, inWords, titleOfOne } from './names.mjs';
import { noteFirst, thoughts, startPlace } from './local-home.mjs';
import { pictureHtml } from './example.mjs';

const SKIP_KEY = 'claudeql-onboarding-skipped';
/** With more dots than this it takes half a second to find their places: the sum stands there first. */
const LARGE = 3000;
const stored = (k) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return '1';
  }
};

/**
 * h: homeKit() of web/pages.mjs: api, esc, $, ask, failWords, start, me, store (web/store.mjs), setup() (of /api/app/me), nothing() (what a page
 * says before the first usage, web/empty.mjs), frame() ({ stage, note, tree, room() } of
 * web/frame.mjs), live(campaign, on, button, after), analyzePrompt(c), claudeLink. parts: web/home.mjs homeParts(h).
 */
export function graphPages(h, parts) {
  const { $, store } = h;

  /** The lenses of a place: only the usage has them. whole: the view of all of it, which says for the outermost level what has nothing to show. */
  function lensesOf(node, view, s, whole) {
    if (node?.id === 'all' || node?.id === OTHERS)
      return ['cost', 'failures'].map((id) => ({
        id,
        label: SHOWS.find(([x]) => x === id)[1],
        href: hrefOf(s, { show: id }),
        on: s.show === id,
        off: s.show === id ? '' : (whole?.shows.find((x) => x.id === id)?.off ?? ''),
      }));
    return overGraph(view?.shows ?? []);
  }

  async function homePage(main) {
    let raw = null; // what the store has
    let map = null; // the same as it is seen: at the price one asks about (what-if-page.mjs), or as it is
    let state = null;
    let node = null;
    let view = null; // world.mjs viewOf, for a place of the usage
    let owed = false; // the place one went to was not said yet to who hears the page: its figures were on their way
    let told = null; // the period that was said last
    let whole = null; // the same of all the usage, where the place has none of its own
    let bare = false; // there is no usage at all yet: one line in the middle, and no drawing
    let mute = null; // a context with nothing to show: 'none', nobody measured it, or why it did not come
    let turn = 0;
    let held = false; // the graph waits outside a context for its parts
    let graph = null; // the engine, while a graph place is on the screen
    let page = null; // the list or the details, while one is open
    const off = new AbortController();
    const root = document.createElement('div');
    root.className = 'gp';
    root.innerHTML =
      '<div class="gp-bar"></div><div class="gp-in"></div><p class="sr-only" aria-live="polite" data-say></p>';
    const bar = root.firstChild;
    const inside = $(root, '.gp-in');
    const { stage, note, tree } = h.frame();
    const read = () => {
      const r = routeOf(location.hash);
      return stateOf(r.args, r.query, savedDays(location.hash));
    };
    const go = (href) => {
      if (href) location.hash = href;
    };

    // ---------- the drawing ----------
    function openGraph() {
      if (graph) return;
      document.body.classList.add('graphed');
      graph = mountGraph(stage, {
        onOpen: (id) => {
          const n = map.graph.byId.get(id);
          // From a person one goes to what this person used there.
          if (n) go(hrefAt(n, { ...look(), ...(node?.kind === 'person' ? { who: node.key } : {}) }));
        },
        onUp: () => {
          // From all of one person's usage one goes out to the person, as the arrow does.
          const up = node?.parent && map.graph.byId.get(node.parent);
          if (up) go(state.who && node.id === 'usage' ? path.at(-2).href : hrefAt(up, look()));
        },
        onPoint: (id) => {
          tree.point(rowOf(id, state.who));
          note.point(id);
        },
        onTwig: go,
        roomAt,
      });
      graph.setRoom(freeRoom());
      graph.setData(drawn(map.graph, node?.id));
    }
    /** The ground of the graph is there, the note slides in, and then the graph comes. */
    function graphNext() {
      document.body.classList.add('graphed');
      requestAnimationFrame(async () => {
        await Promise.allSettled(note.el.getAnimations().map((a) => a.finished));
        if (!graph && !off.signal.aborted) draw({ still: true });
      });
    }
    function closeGraph() {
      graph?.destroy();
      graph = null;
      document.body.classList.remove('graphed');
    }
    /** What one takes along to the next place: the lens, and the period that was chosen, also while its figures are on their way. */
    const look = () => ({ show: state.show, days: read().days, price: state.price, cut: state.cut, who: state.who });
    let laid = '';
    let sheet = 0; // how high the note's sheet was last on a narrow window
    /** The free room of the graph: what the tree, the bar, the note and the Claude line leave. A sheet that slides counts with the height it will have. */
    function freeRoom() {
      const r = { ...h.frame().room() };
      if (!matchMedia(SHEET).matches || !document.body.classList.contains('noted')) return r;
      const now = note.el.offsetHeight;
      const slide = note.el.getAnimations?.().find((a) => a.transitionProperty === 'height');
      sheet = slide ? parseFloat(slide.effect.getKeyframes().at(-1).height) || now : now;
      r.h = Math.max(0, r.h + now - sheet);
      return r;
    }
    function room() {
      const r = freeRoom();
      const key = [r.x, r.y, r.w, r.h].join();
      if (key === laid || !graph || r.h < 60) return; // under a sheet pulled all the way up it stays as it is
      laid = key;
      graph.setRoom(r);
    }

    /** The room there will be at another node: at the outermost level the note is shut, everywhere else it is open. A move goes there at once. */
    function roomAt(id) {
      const r = freeRoom();
      const open = document.body.classList.contains('noted');
      if (open === (id !== 'all')) return r;
      const narrow = matchMedia(SHEET).matches;
      const size = narrow ? sheet || sheetAt(innerHeight) : note.el.offsetWidth;
      r[narrow ? 'h' : 'w'] = Math.max(0, r[narrow ? 'h' : 'w'] + (open ? size : -size));
      return r;
    }

    /** A thing over all projects: one came from the list of its kind, and goes back there. */
    const everywhere = () =>
      state.at === 'thing' && !state.project && state.kind !== 'person' && Boolean(view) && !view.missing;

    // ---------- the bar ----------
    let path = []; // the crumbs, the last being the title
    /** The place in words that say whose usage it is: "Sara in checkout"; null where it is everybody's. */
    function titleOfWho() {
      if (!state.who) return null;
      const label = node?.id === 'usage' ? node.name : (node?.label ?? view?.title);
      return label ? titleOfOne(nameIn(map.graph, state.who), state, label) : null;
    }
    function drawBar() {
      const held = bar.contains(document.activeElement) ? document.activeElement.dataset.show : null;
      const lenses =
        pageOf(state) === 'details' || state.kind === 'theme' || !(view || node?.id === 'all') || bare || asks.on
          ? []
          : lensesOf(node, view, state, whole);
      path =
        page?.kind === 'context'
          ? [...crumbsOf(map.graph, contextId(state.project), look()), { label: 'Details' }]
          : view && (page || !node || everywhere())
            ? viewCrumbs(map.graph, view, look())
            : node
              ? crumbsOf(map.graph, node.id, look())
              : [
                  {
                    label: map.graph.byId.get('all').label,
                    href: hrefOf({ at: 'home', all: true, show: 'cost', days: state.days }),
                  },
                  { label: 'Not here' },
                ];
      const alone = titleOfWho(); // on a phone the crumbs are not there
      if (alone) path = [...path.slice(0, -1), { ...path.at(-1), alone }];
      // While one asks "What if", the sign stands where Share does: the picture says what was spent, not what one sees.
      const sign = asks.signHtml(state);
      // A campaign has its own time, from its first answer to its last: no period changes what stands there.
      const own = node?.id === 'campaigns' || node?.kind === 'campaign';
      const period = own ? '' : filterBar([periodFilter(state.days)], { label: 'Period' });
      const canShare = node && map.world && !bare && !asks.on && !state.who && state.at !== 'context'; // the picture is of what was spent
      const share = `<button type="button" class="btn small ghost" data-share title="Share a picture">${h.icon('share')}<span>Share</span></button>`;
      const tools = page ? (view ? parts.toolsHtml(view) : '') : canShare ? share : '';
      const of = map.world && (page || !node) ? whoseHtml(state) : ''; // over the graph the note says whose usage it is
      bar.innerHTML = headHtml({ path, shows: lenses, toolsHtml: `${sign}${of}${period}${tools}` });
      bindShow(bar);
      bindFilterBar(bar);
      if (page && view) parts.bindTools(bar, view);
      bar
        .querySelector('[data-share]')
        ?.addEventListener('click', () => h.share({ days: state.days, project: state.project ?? null }));
      if (held) bar.querySelector(`[data-show="${held}"]`)?.focus({ preventScroll: true });
    }

    /** On a page: the way to the same place of everybody, and from there back to the person. */
    const whoseHtml = (s) => {
      const at = whoseAt(s);
      if (!at) return '';
      const name = nameIn(map.graph, at.id);
      const [href, long, short] = s.who
        ? [at.everyone, 'Show everyone', 'Everyone']
        : [at.person, name === YOU ? 'Show yours' : `Show ${name}`, name];
      return `<a class="btn small" href="${h.esc(href)}" aria-label="${h.esc(long)}"><span class="lq-with">${h.esc(long)}</span><span class="lq-alone">${h.esc(short)}</span></a>`;
    };

    // ---------- what the server says of one place ----------
    /** The note and what grows round the dot read the same answers: each is asked for once, until the data is newer. */
    let answers = { map: null, by: new Map() };
    function once(url, body) {
      const api = onlyOf(h.api, raw?.who);
      if (body) return api(url, body);
      if (answers.map !== raw) answers = { map: raw, by: new Map() };
      if (!answers.by.has(url)) {
        const { by } = answers;
        by.set(
          url,
          api(url).catch((e) => {
            by.delete(url);
            throw e;
          }),
        );
      }
      return answers.by.get(url);
    }
    /** The last runs of a routine or a skill in the period, the answers of a campaign since it was first asked: they grow round its dot
     *  (graph-twigs.mjs). When there are none, or they do not come, none stand there. */
    async function drawTwigs() {
      const [at, g, m] = [node, graph, raw];
      if (g && at?.kind === 'others') {
        const key = `${at.id} ${placeKey(state)} ${state.days}`;
        if (grown.map !== map || grown.key !== key) {
          const list = kidsOf(map.graph, at.id, state.show).filter((n) => sizeOf(n, state.show) > 0);
          const says = (n) => fmt(sizeOf(n, state.show), figure(n, state.show).unit);
          const dots = list.map((n) => ({
            ...{ id: n.id, name: n.label, says: says(n), value: sizeOf(n, state.show), href: hrefAt(n, look()) },
          }));
          grown = { map, key, list: twigsOf(at, dots) };
        }
        g.setTwigs(at.id, grown.list);
        return;
      }
      if (!g || !at || !['routine', 'skill', 'campaign'].includes(at.kind)) return;
      if (!(at.kind === 'campaign' ? hasSaid(at.data) : at.now > 0) || at.left < 1) {
        g.setTwigs(at.id, null);
        return;
      } // what one cut has none
      const { days, project } = state;
      const url =
        at.kind === 'campaign'
          ? `/api/app/campaigns/${encodeURIComponent(at.key)}?days=all`
          : `/api/app/runs?${new URLSearchParams({ [at.kind]: at.name, ...periodParams(days), limit: RUNS, ...(state.at === 'thing' && project ? { project } : {}) })}`;
      const key = `${url} ${m.at ?? ''}`;
      if (grown.map === m && grown.key === key) {
        g.setTwigs(at.id, grown.list);
        return;
      }
      const d = await once(url).catch(() => null);
      if (graph !== g || raw !== m || node !== at || off.signal.aborted) return;
      if (!d) {
        g.setTwigs(at.id, null);
        return;
      }
      grown = {
        map: m,
        key,
        list: twigsOf(at, d, {
          people: state.who ? 1 : (m.graph.byId.get('team')?.people ?? 1), // of one person each run says its day
          days,
        }),
      };
      g.setTwigs(at.id, grown.list);
    }
    let grown = { map: null, key: '', list: null };

    // ---------- the note ----------
    let noted = '';
    let notedMap = null; // the figures its days and its lists were asked for
    function drawNote({ still = false, waits = false } = {}) {
      if (page || !node || node.id === 'all' || bare) {
        note.close();
        noted = '';
        return;
      }
      const ctx = {
        g: map.graph,
        map,
        s: view?.state ?? state,
        me: h.me?.()?.id,
        setup: h.setup?.() ?? null,
        noInvite: h.noInvite?.(),
      };
      const n = asks.on ? asks.noteOf(node, ctx) : noteFirst(noteOf(node, ctx), node, ctx);
      const key = `${node.id}|${placeKey(state)}|${ctx.s.show}|${state.days}|${state.price ?? ''}`;
      const kept = key === noted && still ? note.kept : null;
      note.show({ ...n, key, ...(kept ?? {}) }, h.top);
      // While the history of this computer is read, a place gets new figures under one's eyes: its days are asked for again.
      if (key === noted && kept && !(LOCAL && notedMap !== map)) return;
      noted = waits ? '' : key;
      notedMap = map;
      if (!kept) note.kept = null;
      if (waits || (asks.on && node.kind !== 'campaign')) return; // its days come with its figures; at another price there are none
      const of = map;
      const later = (p) => {
        if (p && noted === key && notedMap === of && !off.signal.aborted) {
          note.kept = { ...note.kept, ...p };
          note.patch(p);
        }
      };
      moreOf(node, ctx, once).then(later);
      thoughts(node, ctx, parts.nextOf)?.then(later);
    }
    /** It is copied and nothing is done yet: Claude does it, and the figures show it later. */
    const copyPrompt = (prompt) =>
      h.copy(prompt).then((done) => done === true && h.toast('Prompt copied. Paste it into Claude Code.'));
    /** What a button of the note does here. */
    function act(what, button) {
      if (what === 'again') {
        store.refresh();
        return;
      }
      if (what === 'followups') {
        parts.openFollowups();
        return;
      }
      if (what === 'cut') {
        const { cut } = contextNote(node, { g: map.graph, s: state });
        if (cut) copyPrompt(cut.prompt);
        return;
      }
      if (what === 'add') {
        const card = blockOf(view);
        if (card) parts.openAdd(card, view.title);
        return;
      }
      if (what === 'copy') {
        const link = LOCAL ? '' : location.href.replace(/#.*/, '') + fixedDays(hrefOf(state, { back: null })); // a computer of one's own opens for nobody else
        h.copy(note.text(link)).then((done) => done === true && h.toast('Copied'));
        return;
      }
      const c = node?.data;
      if (what === 'live')
        h.live(c, !c.active, button, () => store.refresh('campaigns')).catch((e) => h.toast(e.message, true));
      if (what === 'analyze') h.openAsk(h.claudeLink(h.analyzePrompt(c)));
    }

    // ---------- the middle: a page, or a word on why there is nothing ----------
    function drawInside(first) {
      const kind = pageOf(state);
      const world = map.world;
      if (kind === 'context' && !mute) {
        closeGraph();
        page = { kind };
        drawContext();
        return;
      }
      if (kind && world && view) {
        closeGraph();
        if (!page || page.kind !== kind) {
          inside.replaceChildren();
          page = { kind };
        }
        if (kind === 'list') parts.list(inside, view, world);
        else parts.details(inside, view, world);
        return;
      }
      page = null;
      inside.replaceChildren();
      // A place that is not there has no drawing: one line says so, and leads back.
      if (!node || bare) closeGraph();
      else if (graph || !first || map.graph.nodes.length < LARGE) openGraph();
      else graphNext();
      root.classList.toggle('told', !world);
      if (mute) {
        sayMute();
        return;
      }
      if (!world && node?.id === 'all')
        inside.innerHTML = parts.noteHtml(
          'Your usage did not load',
          h.failWords(map.failed),
          '<button type="button" class="btn" data-again>Try again</button>',
        );
      else if (bare) inside.innerHTML = h.nothing() + (LOCAL ? pictureHtml('Usage') : '');
      else if (!node) inside.innerHTML = world ? parts.goneHtml(state, view, world) : lostHtml();
      if (!node && world && view) parts.sayLost(inside, view);
      const again = $(inside, '[data-again]');
      if (again)
        again.onclick = () => {
          again.disabled = true;
          store.refresh().then(() => update());
        };
    }

    /** The usage did not come. Of somebody who is not here, or whom nobody may see alone, it never will: then there is only everybody's. */
    function lostHtml() {
      const never = state.who && { 403: map.failed?.message, 404: 'This person is not here' }[map.failed?.status];
      return never
        ? parts.noteHtml(
            h.esc(never),
            '',
            `<a class="btn" href="${h.esc(hrefOf(state, { who: null }))}">Show everyone</a>`,
          )
        : parts.noteHtml(
            'Your usage did not load',
            h.failWords(map.failed),
            '<button type="button" class="btn" data-again>Try again</button>',
          );
    }
    /** The page of a context: its weeks, what moved it and when, and all its parts. */
    function drawContext() {
      const head = headAt(state.project);
      if (!head) {
        inside.replaceChildren();
        return;
      }
      const open = inside.querySelector('.cx-all')?.open;
      inside.innerHTML = detailsHtml(head, { project: state.project, days: state.days });
      if (open) inside.querySelector('.cx-all').open = true;
      bindWeekBars(inside);
      const cut = inside.querySelector('[data-cut]');
      if (cut) cut.onclick = () => copyPrompt(cut.dataset.cut);
    }
    /** A context nobody measured, or that did not come: one line, and no drawing. */
    function sayMute() {
      const { project } = state;
      inside.innerHTML =
        mute === 'none'
          ? nothingHtml(parts.noteHtml, project, { period: read().days })
          : parts.noteHtml(
              'The context did not load',
              h.failWords(mute),
              '<button type="button" class="btn" data-again>Try again</button>',
            );
      const update = inside.querySelector('[data-update]');
      if (update) update.onclick = () => h.copy(UPDATE_COMMAND, update);
      const again = inside.querySelector('[data-again]');
      if (again)
        again.onclick = () => {
          again.disabled = true;
          heads.delete(project ?? '');
          draw({ still: true });
        };
    }

    // ---------- the contexts: they come after the rest of the graph, each when one is near it ----------
    /** Of the company ('') and of each project one was in: { map, days, head } or { map, days, failed }. */
    const heads = new Map();
    const headAt = (project) => heads.get(project ?? '')?.head ?? null;
    let loaded = 0; // how many came
    let graphs = new WeakMap(); // the graphs with what came so far
    let bareGraph = null; // the graph without them
    /** The same graph with the contexts that are here. */
    function contexts(g) {
      const narrow = matchMedia(NARROW).matches;
      const had = graphs.get(g);
      if (had?.loaded === loaded && had.narrow === narrow) return had.graph;
      const got = new Map([...heads].filter(([, x]) => x.head).map(([k, x]) => [k, x.head]));
      graphs.set(g, { loaded, narrow, graph: withContext(g, got, narrow ? FEW : undefined) });
      return graphs.get(g).graph;
    }
    /** Asks for the ones of this place: of the company for the figures in the tree, and of the project one is in. */
    function askHeads() {
      const { days } = state;
      const from = raw;
      if (!from.world?.lastDay) return;
      for (const project of new Set([null, state.project ?? null])) {
        const key = project ?? '';
        const had = heads.get(key);
        if (had?.map === from && had.days === days) continue;
        heads.set(key, { ...had, map: from, days });
        const mine = heads.get(key);
        const came = (x) => {
          if (heads.get(key) !== mine || off.signal.aborted) return;
          heads.set(key, { map: from, days, of: days, ...x });
          loaded += 1;
          if (raw === from && read().days === days) draw({ still: true, heard: state.at === 'context' });
        };
        once(headUrl(project, days)).then(
          (d) => came({ head: d.head ? { ...d.head, steps: d.requestsAvg ?? null } : null }),
          (failed) => came({ failed }),
        );
      }
    }

    /** The dots of the week one goes to while the server is asked for it: what each cost then is known from the weeks (graph-data.mjs). null: they wait too. */
    let ahead = { map: null, days: null, graph: null };
    function weekAhead(id) {
      const { days } = read();
      if (asks.on || !['cost', 'people'].includes(state.show)) return null;
      if (ahead.map !== raw || ahead.days !== days) ahead = { map: raw, days, graph: weekGraph(raw, days) };
      const g = ahead.graph && (state.who ? ahead.graph : contexts(ahead.graph));
      return g?.byId.has(id) ? g : null;
    }
    /** The tree of one person's usage: their projects stand under them, the rest is everybody's. */
    let rows = { of: null, mine: null, graph: null };
    function rowsOfOne() {
      const all = store.peek(map.days ?? state.days)?.graph ?? null;
      if (rows.of !== all || rows.mine !== bareGraph)
        rows = { of: all, mine: bareGraph, graph: underPerson(all && withContext(all), bareGraph, state.who) };
      return rows.graph;
    }
    let rest = { from: null, key: '', map: null };
    /** The map with the place of an address in it, also when nothing ran there in the period: then at nothing, with its weeks. */
    function rested(from, s) {
      const world = withRested(from.world, from.weeks, s);
      if (world === from.world) return from;
      const key = `${s.at}|${s.kind}|${s.name}|${s.project}`;
      if (rest.from !== from || rest.key !== key)
        rest = { from, key, map: { ...from, world, graph: graphOf({ ...from, world }) } };
      return rest.map;
    }
    /**
     * waits: the figures at hand are of another period; the place is shown with them, faint, until the right ones are there.
     * heard: said to a screen reader although one stands where one stood.
     */
    function draw({ still = false, waits = false, heard = false } = {}) {
      const was = node;
      const first = !root.dataset.at;
      ({ map, state } = asks.at(rested(raw, read()), read()));
      bareGraph = map.graph;
      // What loads before the first word is measured for a project, not for a person: it is not in the usage of one.
      map = { ...map, graph: state.who ? bareGraph : contexts(bareGraph) };
      const own = state.at === 'context' ? heads.get(state.project ?? '') : null;
      mute = own?.failed ?? (own?.head && !isKnown(own.head) ? 'none' : null);
      // Of another period: faint, as every figure that waits.
      if (!waits) document.body.classList.toggle('figs-old', Boolean(own?.head && own.of !== state.days));
      const kind = pageOf(state);
      if (kind === 'list') state = { ...state, list: true };
      node = kind && !mute ? null : nodeOf(state, map.graph);
      const usage = kind !== 'context' && (kind || ['home', 'project', 'kind', 'thing'].includes(state.at));
      view = map.world && usage && !state.all ? viewOf(map.world, state) : null;
      if (view?.missing && node) {
        /* a person who used nothing: known from the people */
      } else if (view && !view.missing) state = view.state;
      if (view && state.who) view.by = inWords(nameIn(map.graph, state.who)); // who did not use what is not there
      whole =
        !view && raw.world
          ? viewOf(raw.world, { ...today(state), at: 'home', all: false, kind: 'project', name: null, project: null })
          : null;
      if (whole) state = { ...state, show: whole.state.show }; // a lens with nothing to show falls back, as everywhere
      bare =
        Boolean(mute) ||
        ((node?.id === 'all' || (LOCAL && node?.id === 'usage')) &&
          Boolean(map.world && !map.world.lastDay && h.nothing?.()));
      root.dataset.at = node ? node.kind : (kind ?? 'gone');
      const [wasPage, had] = [page, graph];
      drawInside(first);
      drawBar();
      const at = { ...state, details: false, list: false };
      // Over all projects it is the row of none of them: the tree says whose usage it is, as for a kind over all projects.
      const spots = map.graph.nodes.filter((n) => n.kind === state.kind && n.name === view?.thing?.name).length;
      const here =
        (everywhere() && spots > 1 ? 'usage' : null) ??
        node?.id ??
        nodeOf(at, map.graph)?.id ??
        (at.project && nodeOf({ ...at, at: 'project' }, map.graph)?.id) ??
        'usage';
      const stand = node && everywhere() ? wholeOf(node, view.thing, map.graph) : null;
      tree.look(look());
      tree.data(state.who ? rowsOfOne() : map.graph);
      tree.here(here === 'all' ? null : rowOf(here, state.who));
      const title = titleOfWho() ?? node?.label ?? view?.title ?? (page?.kind === 'context' ? 'Context' : 'Not here');
      document.title = `${title} · ClaudeQL`;
      const plain = asks.on && view ? viewOf(raw.world, today(state)) : view; // Claude is asked about what is
      h.ask(
        plain && !plain.missing
          ? {
              about: plain.about.label,
              shows: plain.shows,
              context: contextOf(plain),
              suggestions: questionsOf(plain),
              ...(state.who ? askOfOne(plain, title, nameIn(map.graph, state.who)) : {}),
            }
          : state.at === 'context'
            ? askContext(node, state.project, headAt(state.project))
            : {
                ...askOf(node, whole, bare),
                ...(titleOfWho() ? { placeholder: `Ask Claude about ${inWords(title)}` } : {}),
              },
      );
      if (graph) {
        const next = waits ? weekAhead(node?.id) : null;
        stage.classList.toggle('ahead', Boolean(next));
        graph.setData(drawn(next ?? map.graph, node?.id ?? here));
        graph.setLens(state.show);
        graph.setStand(next ? null : stand);
        // The panel opens first: the camera goes to the middle of the room there will be.
        drawNote({ still, waits });
        laid = '';
        room();
        if (!waits) drawTwigs(); // what stands there of the other period stays, as the figures do, until the right ones are there
        // Another time or another lens moves nothing: the picture stays where one has pushed it.
        const jumps = !had || wasPage || !was;
        // A context whose parts are on their way is an empty one: until they are here one stays where one was, or outside it.
        const late = state.at === 'context' && !own?.head;
        if (late && jumps) graph.show(node?.project == null ? 'all' : idOf.project(node.project), 'none');
        else if (!late && (jumps || held || was.id !== node?.id))
          graph.show(node?.id ?? 'usage', jumps ? 'none' : 'fly');
        held = late;
      } else drawNote({ still, waits });
      if (!waits && !state.who) askHeads();
      // The live demo tells its story over the places as they are (demo/story.mjs). Nobody else listens.
      document.dispatchEvent(new CustomEvent('cq:place', { detail: { graph, node, map, note } }));
      if (first) told = state.days;
      if (waits && !still && !first) owed = true; // it is said when its figures are there
      if ((still && !heard && !owed) || first) return;
      if (!waits) {
        const said = view?.total ? view.total.text : '';
        const when = state.days === told ? '' : periodWord(state.days);
        const words = asks.on
          ? asks.heard(title, node?.id === 'usage' ? '' : said)
          : [title, when, said].filter(Boolean).join(', ');
        if (!still || owed || $(root, '[data-say]').textContent !== words) $(root, '[data-say]').textContent = words;
        owed = false;
        told = state.days;
      }
      // The keyboard stays in the tree, the note or the Claude line when it was there; else it goes to the title.
      if (!still && !document.activeElement?.closest?.('#side, #note, .askl, .gp-bar'))
        $(bar, 'h1')?.focus({ preventScroll: true });
    }
    const wait = (on) => {
      if (on) root.setAttribute('aria-busy', 'true');
      else root.removeAttribute('aria-busy');
      document.body.classList.toggle('figs-old', on);
    };
    /** Opened with no address, one's own app goes where there is something to see (web/local-home.mjs). True when it does so now. */
    const starts = (m) => {
      const to = startPlace(m, location.hash);
      if (to) {
        saveDays(to.days);
        history.replaceState(history.state, '', to.hash);
      }
      return Boolean(to);
    };
    const started = async (m) => {
      while (starts(m)) m = await store.mapOf(read().days, { who: read().who ?? null });
      return m;
    };
    /** Goes to the address: at once with what is here, then again when a newer answer changes something. */
    async function update() {
      const mine = (turn += 1);
      const { days, who = null } = read();
      const kept = store.peek(days, who);
      let shown = Boolean(kept);
      if (kept) {
        raw = kept;
        wait(false);
        draw();
        if (store.young(days, who)) {
          tour();
          return;
        }
      } else {
        wait(true);
        // One goes on at once, with the figures that are here; a place they do not know waits, and so does the page of a home with none.
        const next = read();
        if (map?.world && !bare && (pageOf(next) ? !viewOf(map.world, next).missing : nodeOf(next, map.graph))) {
          draw({ waits: true });
          shown = true;
        }
      }
      const got = await started(await store.mapOf(days, { who }));
      if (mine !== turn || off.signal.aborted) return;
      wait(false);
      if (got !== raw || !kept) {
        raw = got;
        draw({ still: shown });
      }
      tour();
    }
    /** "Show me around" in the account menu asks for the short tour. */
    const tour = () => {
      if (stored('cq_tour') === 'again')
        import('./onboarding.mjs')
          .then((m) => {
            if (!off.signal.aborted) m.tour?.(document);
          })
          .catch(() => {});
    };

    const asks = askWhatIf({
      get: once,
      again: () => draw({ still: true, heard: true }),
      note,
      copy: h.copy,
      signal: off.signal,
    });

    // ---------- the first time ----------
    const days = savedDays(location.hash);
    const { who = null } = read();
    map = raw = await started(store.peek(days, who) ?? (await store.mapOf(days, { who })));
    const cost = map.world?.totals.cost;
    const any = Boolean(cost && (cost.now > 0 || cost.before > 0));
    const skipped = `${SKIP_KEY}:${h.me().id}`;
    // A person whose own machines never called starts at the welcome page: until they skip it while there is nothing to see, and once
    // where the workspace has usage already (somebody who joins a team). An address to a place of the graph is never taken away from them.
    if (
      (!any || location.hash === START || !routeOf(location.hash).args.length) &&
      !h.setup?.()?.called &&
      !stored(skipped)
    ) {
      const d = await h.api(`/api/app/home?${periodQuery(days)}`).catch(() => null);
      if (!LOCAL && d && !d.mine) {
        if (any)
          try {
            localStorage.setItem(skipped, '1');
          } catch {
            /* storage blocked: stored() says it was skipped */
          }
        location.replace('#/welcome');
        return null;
      }
    }
    document.body.classList.remove('onb');
    main.replaceChildren(root);
    main.classList.add('fill');

    const on = (el, type, fn, o = {}) => el.addEventListener(type, fn, { ...o, signal: off.signal });
    on(document, 'keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !state) return;
      if (
        e.target.closest?.(
          'input, textarea, select, [contenteditable="true"], dialog[open], [role="tab"], [role="menu"], .pop, .dl.open',
        )
      )
        return;
      // In the tree the arrows are the tree's; Escape goes out from there too (with the drawer open it shuts the drawer).
      if (e.target.closest?.('[role="tree"]') && (e.key !== 'Escape' || document.body.classList.contains('nav-open')))
        return;
      if (e.key === 'Escape' && !document.querySelector('.dl.open, .fb.open, dialog[open]')) {
        const up = state.who
          ? path.at(-2)?.href
          : page?.kind === 'context'
            ? hrefAt(map.graph.byId.get(contextId(state.project)), look())
            : page || everywhere()
              ? view?.path.at(-2)?.href
              : node?.parent
                ? hrefAt(map.graph.byId.get(node.parent), look())
                : node
                  ? null
                  : hrefOf({ at: 'home', all: true, show: 'cost', days: state.days });
        if (up) {
          e.preventDefault();
          go(up);
        }
      } else if (['ArrowLeft', 'ArrowRight'].includes(e.key) && node?.parent) {
        const context = contextOfPart(map.graph, node);
        const all = context
          ? dotsIn(map.graph, context)
          : kidsOf(map.graph, node.parent, state.show).filter((n) => n.state);
        const next = all[all.indexOf(node) + (e.key === 'ArrowLeft' ? -1 : 1)];
        if (next) {
          e.preventDefault();
          go(hrefAt(next, look()));
        }
      }
    });
    // A press on what one is on, in the tree: the address stays, and the graph comes back to it.
    on(
      document,
      'click',
      (e) => {
        if (e.target.closest?.('#tree a[data-id]')?.getAttribute('href') === location.hash) graph?.centre();
      },
      { capture: true },
    );
    const ro = new ResizeObserver(() => {
      room();
      const had = state?.at === 'context' && graphs.get(bareGraph);
      if (had && had.narrow !== matchMedia(NARROW).matches) draw({ still: true });
    });
    const theme = new MutationObserver(() => graph?.recolour());
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    for (const q of ['(prefers-color-scheme: dark)', '(forced-colors: active)'])
      on(matchMedia(q), 'change', () => graph?.recolour());
    // Something was saved, here or on another page: the same place, with the new data.
    const stop = store.onMap((m) => {
      if (
        state &&
        raw &&
        m !== raw &&
        m.days === state.days &&
        (m.who ?? null) === (state.who ?? null) &&
        root.isConnected
      ) {
        if (starts(m)) update();
        else {
          raw = m;
          draw({ still: true });
        }
      }
    });
    note.onDo = act;
    /** A small project has no dot of its own: the one of all of them stands for it. */
    const pointAt = (id) => {
      const seen = !id || node?.id === OTHERS || drawn(map.graph, node?.id).byId.has(id); // round that dot they all stand
      graph?.point(seen ? id : pathOf(map.graph, id).some((n) => n.id === OTHERS) ? OTHERS : id);
    };
    note.onPoint = (id) => {
      pointAt(id);
      tree.point(rowOf(id, state?.who));
    };
    tree.onPoint = (row) => {
      const id = dotOf(row, state?.who);
      pointAt(id);
      note.point(id);
    };

    const destroy = () => {
      if (off.signal.aborted) return;
      wait(false);
      off.abort();
      ro.disconnect();
      theme.disconnect();
      stop();
      closeGraph();
      note.close();
      parts.close?.();
      tree.point(null);
      tree.onPoint = null;
      note.onDo = null;
      note.onPoint = null;
      turn += 1;
      if (globalThis.lab?.root === root) delete globalThis.lab;
    };
    // render() of web/pages.mjs puts the page into the document after this: it is drawn then.
    const start = () => {
      if (off.signal.aborted) return;
      update();
      ro.observe(document.querySelector('.content'));
      document.fonts?.ready.then(() => {
        if (!off.signal.aborted) graph?.recolour();
      });
    };
    requestAnimationFrame(() => (root.isConnected ? start() : setTimeout(start, 60)));
    if (['localhost', '127.0.0.1'].includes(location.hostname))
      globalThis.lab = {
        root,
        g: () => graph,
        map: () => map,
        node: () => node,
        view: () => view,
        check: () =>
          checkPage({ root, node, view, map, graph, note, page, state, bare, all: everywhere(), own: titleOfWho() }),
      };
    return { update: () => update(), destroy };
  }

  return { homePage };
}

/** What the Claude line says it is about, for a view of the usage: where one is, its number, and the one before. */
const contextOf = (v) =>
  v.total
    ? `About ${
        v.path
          .slice(1)
          .map((p) => (p.full ? quoted(p.full) : p.label))
          .join(' / ') || 'the whole workspace'
      }: ${v.total.exact} ${inPeriod(v.state.days)}${Number.isNaN(v.total.before) ? '' : `, against ${periodBefore(v.state.days)}`}.`
    : '';
/** The Claude line over one person's usage: its words and its figures say whose they are, and what it suggests is of this person too. */
const askOfOne = (v, title, name) => {
  const one = name === YOU ? 'me' : quoted(name);
  const about = v.about.kind === 'workspace' ? inWords(title) : v.about.label;
  const said = contextOf(v);
  return {
    about,
    placeholder: `Ask Claude about ${inWords(title)}`,
    context: said && `${said} Only the usage of ${one}.`,
    suggestions: questionsOf(v).filter((x) => x.href?.includes('who=')),
  };
};
/** What the Claude line is about where there is no view: a region, a campaign, a page. whole: the view of all the usage; bare: there is none yet. */
const askOf = (n, whole, bare) =>
  ({
    campaigns: {
      about: 'your campaigns',
      suggestions: [
        {
          text: 'What did agents say?',
          prompt: '/claudeql:why What did my agents answer in the campaigns, and what should I change first?',
        },
      ],
    },
    team: { about: 'your team' },
    views: {
      about: 'your views',
      suggestions: [
        {
          text: 'What should I watch?',
          prompt: '/claudeql:board What my team should watch every week: what costs most, what changed and what fails',
        },
      ],
    },
  })[n?.id] ??
  (n && n.id !== 'all'
    ? { about: n.label, ...(n.kind === 'campaign' ? { campaign: { id: n.key, name: n.name } } : {}) }
    : { about: 'your usage', suggestions: whole && !bare ? questionsOf(whole) : [] });

/** For a developer, on localhost: what is wrong on the screen right now, as a list of words. own: the title of one person's usage. Empty when all is well. */
function checkPage({ root, node, view, map, graph, note, page, state, bare, all, own }) {
  const out = [];
  if (!state || !root.isConnected) return out;
  const p = graph?.probe();
  if (p?.moving) return out;
  if (Boolean(graph) === Boolean(page || !node || bare)) out.push('the graph and a page at once, or neither');
  const late = node?.kind === 'context' && (!node.head || node.head.brief); // the graph waits for its parts
  if (p && node && p.at !== node.id && !late) out.push(`the graph is at ${p.at}, the address at ${node.id}`);
  if (graph && node && node.id !== 'all' && !late && !graph.xy(node.id)) out.push('the open dot is not drawn');
  if (p && p.lens !== state.show) out.push(`the graph shows ${p.lens}, the address ${state.show}`);
  if (p?.frame) out.push('a frame runs while nothing moves');
  const title = (node?.id === 'usage' ? node.name : node?.label) ?? view?.title;
  const said = [...root.querySelectorAll('h1, h1 > span')].map((x) => x.textContent);
  if (title && !said.some((x) => x === title || x === own)) out.push('the title is not the place');
  if (note.isOpen() !== Boolean(node && node.id !== 'all' && !bare))
    out.push('the note is open where it should not be, or shut where it should');
  if (
    note.isOpen() &&
    view?.total &&
    node?.kind !== 'person' &&
    (note.el.querySelector('.nt-n')?.textContent ?? (view.empty && !view.total.before ? view.total.text : '')) !==
      view.total.text
  )
    out.push('the number is not the total');
  const lit = dotOf(document.querySelector('#tree .tr.on')?.dataset.id ?? null, state.who);
  // A branch one closed by hand hides its rows: then the place has none, and that is right.
  const way = new Set(node && map.graph.byId.has(node.id) ? pathOf(map.graph, node.id).map((n) => n.id) : []);
  way.delete(node?.id);
  const shut = [...document.querySelectorAll('#tree [aria-expanded="false"]')].some((r) =>
    way.has(dotOf(r.dataset.id, state.who)),
  );
  if (node && node.id !== 'all' && !shut && lit !== node.id && !(all && lit === 'usage'))
    out.push(`the tree is on ${lit}`);
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push('the page is wider than the window');
  if (
    map.world &&
    node &&
    !shut &&
    !all &&
    !document.querySelector(`#tree [data-id="${CSS.escape(rowOf(node.id, state.who))}"]`) &&
    node.id !== 'all'
  )
    out.push('no row for the place');
  return out;
}
