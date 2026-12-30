// Every page of the app by its name in the address (routes.mjs), and render(), which draws the one that is asked for.
import { dateWords } from './chart.mjs';
import { runsPages, runsHref } from './runs.mjs';
import { routinePages } from './routines.mjs';
import { savedDays, setLastDay, esc } from './compare.mjs';
import { homeParts } from './home.mjs';
import { graphPages } from './graph-page.mjs';
import { aliasOf, routeOf } from './routes.mjs';
import { createPlace } from './place.mjs';
import { emptyState } from './empty.mjs';
import { viewPages } from './views.mjs';
import { headHtml } from './surfaces.mjs';
import { explorePages } from './explore.mjs';
import { pageIn } from './motion.mjs';
import { wireMenus } from './menus.mjs';
import { hasPage, opensAt } from './local.mjs';
import { watchFor, mountFollowups } from './analysis.mjs';
import {
  app,
  ago,
  dateLabel,
  u,
  $,
  $$,
  toast,
  undoToast,
  copy,
  CALM,
  claudeLink,
  stat,
  blank,
  sizeBars,
  fmtUsd,
  hoursWords,
  fmtBig,
  sw,
  menu,
  hbars,
  fmtUnit,
  chartBox,
  mountCharts,
  ppConfirm,
} from './ui.mjs';
import { icon, avatar } from './icons.mjs';
import { HIDDEN } from './names.mjs';
import {
  SESSION,
  sessionFresh,
  lookAgain,
  api,
  STORE,
  ME,
  WHOSE,
  NAV,
  NAV_FAILED,
  loadViews,
  startInfo,
  noInvite,
  namesHidden,
  whoShows,
  machinesHref,
  setME,
  setSTART,
  setWHOSE,
} from './api.mjs';
import { SYNCED, clerk, enter, forgetPerson, renderAuth, setSYNCED } from './signin.mjs';
import {
  ASK,
  askAbout,
  openAsk,
  ASK_OF,
  SHELL_SIG,
  FRAME,
  shellSig,
  mountRing,
  shell,
  setSHELL_SIG,
} from './shell.mjs';
import { fmtVal, slideHtml } from './campaign-cards.mjs';
import { FILTER, saveFilter, pruneFilter } from './campaign-filter.mjs';
import { deploySkill, bindDeploys, cpSwitchTo } from './campaign-deploy.mjs';
import { analyzePrompt, campaignsPage } from './campaign-list.mjs';
import { campaignPage } from './campaign-page.mjs';
import { FORM, keepEdit, formPage, addPage, setFORM } from './campaign-form.mjs';
import { itemPage } from './question-page.mjs';
import { peoplePage, teamPage, personPage } from './people.mjs';
import { openClaude, cloudPrompt, poll, endPoll } from './machines.mjs';
import { settingsPage } from './settings.mjs';

/**
 * Every page: [its title, how it draws]. A page draws into main from its arguments (the parts of the address after its
 * name, decoded) and reads its filters from the address's ?query. Old addresses are sent here by aliasOf (routes.mjs).
 */
export const PAGES = {
  // The graph and every place that is a node of it, their lists and details (graph-page.mjs): a live page, it stays mounted while one moves inside it.
  home: ['Home', (...a) => graphUi().homePage(...a)],
  welcome: [
    'Welcome',
    (main) =>
      import('./onboarding.mjs').then((o) =>
        o.welcomePage ? o.welcomePage(main, homeKit()) : graphUi().homePage(main),
      ),
  ],
  sessions: ['Sessions', (main) => runsUi().runsPage(main)],
  routines: ['Routines', (main) => routineUi().routinesPage(main)],
  run: ['Session', (...a) => runsUi().runPage(...a)],
  campaigns: ['Campaigns', campaignsPage],
  c: ['Campaign', campaignPage],
  i: ['Question', itemPage],
  new: ['New campaign', formPage],
  edit: ['Edit campaign', formPage],
  add: ['Add a question or measure', addPage],
  views: ['Views', (main) => viewsUi().viewsPage(main)],
  board: ['View', (...a) => viewsUi().viewPage(...a)],
  vnew: ['New view', (...a) => viewsUi().newViewPage(...a)],
  team: ['Team', (main, id) => (id ? teamPage(main, id) : peoplePage(main))],
  person: ['Person', personPage],
  settings: ['Settings', settingsPage],
};
/** What a page says while the workspace has no usage at all (web/empty.mjs): '' once it has, or from a server that does not say. */
export const nothingYet = () => (ME.setup && 'usage' in ME.setup ? emptyState(ME.setup) : '');
/** The runs pages live in runs.mjs and get the helpers of this file, once, when one of them first opens. */
let RUNS_UI = null;
const runsUi = () =>
  (RUNS_UI ??= runsPages({
    api,
    esc,
    $,
    $$,
    icon,
    avatar,
    fmtUsd,
    fmtBig,
    hoursWords,
    stat,
    claudeLink,
    chartBox,
    mountCharts,
    dateLabel,
    toast,
    deploySkill,
    people: whoShows,
    hidden: namesHidden,
    workspace: () => ME.workspace.name,
    projects: () => ME.projects,
    routines: () => ME.routines ?? [],
    shown: () => PLACE.shown,
    nothing: nothingYet,
    connected: () => Boolean(ME.setup?.connected),
  }));

/** The routines page lives in routines.mjs and gets this file's helpers the same way. */
let ROUTINE_UI = null;
const routineUi = () =>
  (ROUTINE_UI ??= routinePages({
    api,
    esc,
    $$,
    fmtUsd,
    hoursWords,
    stat,
    ago,
    runsHref,
    claudeLink,
    icon,
    people: whoShows,
    hidden: namesHidden,
    cloudLink: () => claudeLink(cloudPrompt()),
    nothing: nothingYet,
    menu,
    wireMenus,
    store: STORE,
  }));

/** Home and the first-run flow live in home.mjs, and get this file's helpers the same way. homeKit() is that set of helpers. */
const homeKit = () => ({
  failWords,
  api,
  esc,
  $,
  $$,
  icon,
  fmtUsd,
  fmtBig,
  hoursWords,
  claudeLink,
  toast,
  undoToast,
  sizeBars,
  render,
  sw,
  copy,
  watchFor,
  mountFollowups,
  fmtUnit,
  analyzePrompt,
  deploySkill,
  nothing: nothingYet,
  setup: () => ME.setup,
  openClaude,
  openAsk,
  store: STORE,
  frame: () => FRAME,
  top: () => PLACE.top(),
  live: (c, on, button, after) => cpSwitchTo(c, on, { button, after }),
  ask: askAbout,
  thing: (...a) => exploreUi().thingPage(...a),
  filter: () => FILTER,
  saveFilter,
  me: () => ME.user,
  calm: () => CALM.matches,
  start: startInfo,
  views: async () => {
    await loadViews();
    return NAV;
  },
  workspace: () => ME.workspace.name,
  hidden: namesHidden,
  poll,
  noInvite,
  /** The picture people post of the period and the project one looks at (web/share-window.mjs). */
  share: (at) =>
    import('./share-window.mjs')
      .then((m) => m.openShare({ icon, failWords, store: STORE, me: ME.user.id }, at))
      .catch(() => toast('The picture could not be opened. Try again.', true)),
  /** The first run ends: what was read while the workspace was empty is gone, so the graph opens on the month that came in. */
  anew: () => {
    setSTART(null);
    STORE.forget();
    mountRing();
  },
  cloudLink: () => claudeLink(cloudPrompt()),
});
let GRAPH_UI = null;
const graphUi = () => {
  if (!GRAPH_UI) {
    const kit = homeKit();
    GRAPH_UI = graphPages(kit, homeParts(kit));
  }
  return GRAPH_UI;
};

/** One thing's sheet lives in explore.mjs (thingPage); Home opens it in place. */
let EXPLORE_UI = null;
const exploreUi = () =>
  (EXPLORE_UI ??= explorePages({
    api,
    esc,
    $,
    $$,
    icon,
    toast,
    claudeLink,
    chartBox,
    mountCharts,
    deploySkill,
    render,
    blank,
    sessions: () => runsUi(),
    routines: () => routineUi(),
    people: whoShows,
    hidden: namesHidden,
  }));

/** The address being drawn: its page, its arguments and its query (routes.mjs routeOf). */
export let ROUTE = routeOf(location.hash);
/** Each render() takes a turn: one that finds a newer turn after a wait stops there, so the last address always wins. */
let RENDERING = 0;
/**
 * A live page stays mounted while the address moves inside it (Home: a dive is a movement, not a new page). Its page function
 * answers { update(args), destroy() }: render() calls update for a new address of the same page, and destroy when one leaves.
 */
export let LIVE = null;
const endLive = () => {
  const l = LIVE;
  LIVE = null;
  l?.page.destroy();
};
/** The name of the tab, from a page that has just learned it: only while that page is still the one that is asked for. */
export const titled = (main, name) => {
  if (main.turn === RENDERING) document.title = `${name} · ClaudeQL`;
};
export async function render() {
  const turn = (RENDERING += 1);
  // An old address is sent to where its page lives now, in place, so Back still works.
  const moved =
    opensAt(location.hash) ?? aliasOf(location.hash) ?? (hasPage(routeOf(location.hash).page) ? null : '#/home');
  if (moved) history.replaceState(history.state, '', moved);
  ROUTE = routeOf(location.hash);
  const { page, args } = ROUTE;
  const arg = args[0];
  endPoll();
  let state;
  if (page !== 'join' && SESSION.me && (sessionFresh() || (SHELL_SIG && !SESSION.wrote))) {
    if (!sessionFresh()) lookAgain();
    state = SESSION.auth;
    setME(SESSION.me);
  } else {
    // The first load says that it is on its way, when that takes a moment.
    const wait = app.firstChild
      ? 0
      : setTimeout(() => {
          if (!app.firstChild)
            app.innerHTML = '<main class="solo" role="status" aria-label="Loading"><span class="spin"></span></main>';
        }, 500); // index.html says it at first
    let me = null;
    let failed = null;
    try {
      if (SESSION.me && page !== 'join') [state, me] = await Promise.all([api('/api/auth/state'), api('/api/app/me')]);
      else {
        state = await api('/api/auth/state');
        if (state.signedIn && !(page === 'join' && arg)) me = await api('/api/app/me');
      }
    } catch (e) {
      failed = e;
    }
    clearTimeout(wait);
    if (turn !== RENDERING) return; // one has gone somewhere else since
    // One check that does not get through does not close the app: it goes on with who one was, and asks again at the next page.
    if (failed && SESSION.me && SHELL_SIG && page !== 'join') {
      state = SESSION.auth;
      me = SESSION.me;
    } else if (failed) {
      endLive();
      setSHELL_SIG('');
      app.innerHTML = `<main class="solo">${blank('ClaudeQL did not load', { text: failWords(failed), icon: 'alert', tone: 'bad', action: '<button type="button" class="btn" id="retry">Try again</button>' })}</main>`;
      document.getElementById('retry').onclick = () => {
        app.innerHTML = '';
        render();
      };
      return;
    } else if (page === 'join' && arg) {
      endLive();
      setSHELL_SIG('');
      return renderAuth(state, arg);
    } else if (!state.signedIn) {
      endLive();
      SESSION.auth = SESSION.me = setME(null);
      setSHELL_SIG('');
      return renderAuth(state);
    } else Object.assign(SESSION, { auth: state, me, at: Date.now(), stale: false, wrote: false });
    // Somebody else in the same tab: what was read and written for the one before goes, with a new page.
    if (WHOSE && WHOSE !== me.user.id) {
      forgetPerson();
      location.reload();
      return;
    }
    setWHOSE(me.user.id);
    setME(me);
    setLastDay(ME.today);
    pruneFilter();
  }
  // Once per page load, tell the server what Clerk now says about this person (their checked email), with no sign-out needed.
  if (state.clerk && !SYNCED) {
    setSYNCED(true);
    clerk(state.clerk)
      .then((c) => (c.user ? enter(c) : null))
      .catch(() => {});
  }
  const name = PAGES[page] ? page : 'home';
  const key = `${name}/${args.join('/')}`;
  if (name !== 'new' && name !== 'edit' && name !== 'add') {
    keepEdit(FORM);
    setFORM(null);
  }
  if (name !== 'home' && name !== 'welcome') document.body.classList.remove('onb');
  document.title = `${PAGES[name][0]} · ClaudeQL`;
  if (LIVE && LIVE.name === name && LIVE.main === document.getElementById('main') && SHELL_SIG === shellSig()) {
    shell(name);
    try {
      await LIVE.page.update(args);
      if (turn === RENDERING) PLACE.back();
    } catch (e) {
      const el = LIVE?.main;
      if (turn !== RENDERING || !el) return;
      endLive();
      failInto(el, name, e);
      delete el.dataset.drawn;
    }
    return;
  }
  const leaving = LIVE; // it stays drawn until the next page comes in
  const shownNow = document.getElementById('main');
  const same = shownNow?.dataset.page === key && 'drawn' in shownNow.dataset; // not one that is still on its way
  const scroll = same ? (document.querySelector('.content')?.scrollTop ?? 0) : 0;
  // The same page drawn again (a filter, a period): build it off screen and swap it in once its data is here, so nothing blanks.
  let main;
  let live = null;
  if (same) {
    main = document.createElement('main');
    main.turn = turn;
    try {
      live = await PAGES[name][1](main, ...args);
    } catch (e) {
      failInto(main, name, e);
    }
    if (turn !== RENDERING) {
      live?.destroy?.();
      return;
    } // a newer draw is on its way
    const el = document.activeElement;
    const focus = el?.id ? `#${el.id}` : el?.dataset?.filter ? `[data-filter="${el.dataset.filter}"]` : null;
    const built = shell(name);
    if (main.ask) askAbout(main.ask); // else what it said before stands: it is the same page
    (built.isConnected ? built : document.getElementById('main'))?.replaceWith(main);
    main.id = 'main';
    if (focus) main.querySelector(focus)?.focus();
  } else {
    // A page that was left before it came in is gone already: the sheet it was to take the place of is still the old one.
    const old = document.getElementById('main') ?? document.getElementById('main-old');
    main = shell(name);
    main.turn = turn;
    askAbout(ASK_OF[name] ?? {});
    main.dataset.page = key;
    // What shows while the page's data is on its way. It only appears when that takes a moment.
    main.innerHTML = loadingHtml(name);
    if (old && old !== main && old.isConnected) {
      // Another page: the old sheet stays (dimmed) while the new one draws, laid out but unseen, for up to 150ms; then
      // the new one comes in with a short fade. No blank flash between pages.
      old.id = 'main-old';
      old.classList.add('leaving');
      main.classList.add('arriving');
      old.before(main);
      let shown = false;
      const show = () => {
        if (shown || turn !== RENDERING) return;
        shown = true;
        main.classList.remove('arriving');
        if (leaving && leaving === LIVE) endLive();
        for (const m of $$(app, '.content > main')) if (m !== main) m.remove(); // the old sheet, and any a fast click left behind
        document.querySelector('.content').scrollTop = 0;
        pageIn(main);
      };
      const timer = setTimeout(show, 150);
      try {
        live = await PAGES[name][1](main, ...args);
      } catch (e) {
        failInto(main, name, e);
      }
      clearTimeout(timer);
      if (turn !== RENDERING) {
        if (!shown) main.remove();
        live?.destroy?.();
        return;
      } // a newer draw is on its way
      if (main.ask) askAbout(main.ask);
      show();
    } else {
      if (!main.isConnected) document.querySelector('.content').append(main);
      try {
        live = await PAGES[name][1](main, ...args);
      } catch (e) {
        failInto(main, name, e);
      }
      if (turn !== RENDERING) {
        live?.destroy?.();
        return;
      }
      if (main.ask) askAbout(main.ask);
      pageIn(main);
    }
  }
  if (live?.update) {
    if (LIVE) endLive();
    LIVE = { name, main, page: live };
  }
  main.dataset.page = key;
  main.dataset.drawn = '';
  document.querySelector('.content').scrollTop = scroll;
  PLACE.back();
}
/** Where one was on each page of the history: Back returns to it (web/place.mjs). */
export const PLACE = createPlace(window, {
  scroller: () => document.querySelector(document.body.classList.contains('noted') ? '#note' : '.content'),
  page: () => document.getElementById('main'),
});
/** The place a page of one thing belongs to: [its name there, its words when it is gone]. */
const PARENT = {
  c: ['campaigns', 'This campaign no longer exists'],
  edit: ['campaigns', 'This campaign no longer exists'],
  add: ['campaigns', 'This campaign no longer exists'],
  i: ['campaigns', 'This question no longer exists'],
  person: ['team', 'This person is no longer here'],
  team: ['team', 'This team no longer exists'],
  run: ['sessions', 'This session is no longer here'],
  board: ['views', 'This view no longer exists'],
};
/** Why something did not load, for a person: nothing when there is nothing they can do about it. A 403 says who can. */
const failWords = (e) =>
  !navigator.onLine || e?.offline ? 'Check your connection.' : e?.status === 403 ? esc(e.message) : '';
/** A page that did not load: what is gone sends the person back to its place, anything else can be tried again. */
export function failInto(main, name, e) {
  const [up, gone] = (e?.status === 404 && PARENT[name]) || [];
  if (gone) {
    // The list it was in comes in its place, so Back does not return to a dead address; the sidebar reads what is still there.
    main.ask = ASK_OF[up];
    const dead = location.hash;
    setTimeout(() => {
      if (location.hash !== dead) return;
      toast(gone, true);
      STORE.refresh('campaigns', 'people', 'boards').catch(() => {});
      lookAgain();
      location.replace(`#/${up}`);
    });
    return;
  }
  const head = headHtml({ path: [{ label: PAGES[name][0] }] });
  // Names are hidden, and it was about somebody else: to try again would not help.
  if (e?.status === 403 && e.message === HIDDEN) {
    main.innerHTML = head + blank(HIDDEN, { icon: 'lock', tone: 'quiet' });
    return;
  }
  main.innerHTML =
    head +
    blank('This page did not load', {
      text: failWords(e),
      icon: 'alert',
      tone: 'bad',
      action: '<button type="button" class="btn" data-reload>Try again</button>',
    });
}
/** What shows while a page's data is on its way: its bar at once, then the shape of a page, a figure and rows (the graph: its middle). That fades in only when it takes a moment. */
const loadingHtml = (name) => {
  const up = PARENT[name]?.[0];
  const graph = name === 'home' && !/\/(details|themes)\b|[?&]list=1/.test(location.hash);
  return `${name === 'welcome' ? '' : headHtml({ path: [...(up ? [{ label: PAGES[up][0], href: `#/${up}` }] : []), { label: up ? '' : name === 'home' ? ME.workspace.name : PAGES[name][0] }] })}<div class="loading${graph ? ' sk-graph' : ''}" role="status" aria-label="Loading">${
    graph
      ? '<span class="sk"></span>'
      : `<span class="sk sk-title"></span><span class="sk sk-line"></span>${'<div class="sk-row"><span class="sk"></span><span class="sk"></span></div>'.repeat(6)}`
  }</div>`;
};

/** Every project of the sidebar's tree, the one that costs most first, then those the tree does not hold. */
const everyProject = () => {
  const g = STORE.peek(savedDays(location.hash))?.graph;
  return [
    ...new Set([
      ...(g?.nodes ?? []).filter((n) => n.kind === 'project' && n.depth === 2).map((n) => n.name),
      ...(ME.projects ?? []),
    ]),
  ];
};
/** Views live in views.mjs, and get this file's helpers once, when one of them first opens. */
let VIEWS_UI = null;
export const viewsUi = () =>
  (VIEWS_UI ??= viewPages({
    api,
    icon,
    toast,
    undoToast,
    confirm: ppConfirm,
    menu,
    wireMenus,
    ask: askAbout,
    focusAsk: () => ASK?.focus(),
    openAsk,
    loadViews,
    store: STORE,
    views: () => NAV,
    viewsFailed: () => NAV_FAILED,
    people: whoShows,
    hidden: namesHidden,
    machines: machinesHref,
    projects: everyProject,
    connected: () => Boolean(ME.setup?.connected),
    chartBox,
    mount: (el) => {
      sizeBars(el);
      mountCharts(el);
    },
    fmtVal,
    slideHtml,
    bindDeploys,
    dateWords,
    followups: (el, id) =>
      mountFollowups(el, {
        load: () => api(`/api/app/followups?source=view&source_id=${u(id)}`),
        fmt: fmtUnit,
        link: claudeLink,
        toast,
        collapsed: true,
      }),
  }));
