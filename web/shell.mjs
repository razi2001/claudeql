// What stays around every page: the sidebar, the Claude line at the bottom, the theme, the shortcuts.
import { savedDays, esc } from './compare.mjs';
import { mountTree } from './tree.mjs';
import { mountNote } from './note.mjs';
import { nodeOfPage } from './graph-data.mjs';
import { frameHtml, foldable, closeDrawer, roomOf } from './frame.mjs';
import { mountAsk } from './ask.mjs';
import { wireMenus } from './menus.mjs';
import { LOCAL } from './local.mjs';
import { app, u, $, $$, toast, undoToast } from './ui.mjs';
import { fmtDay } from './chart.mjs';
import { icon, avatar } from './icons.mjs';
import {
  SESSION,
  api,
  STORE,
  ME,
  loadViews,
  startInfo,
  startBadge,
  look,
  unasked,
  closed,
  setSTART,
  noAgent,
  whoShows,
} from './api.mjs';
import { signOut } from './signin.mjs';
import { ROUTE, LIVE, render } from './pages.mjs';
import { setCL_NEW } from './campaign-list.mjs';
import { ITEM_OF } from './question-page.mjs';
import { openClaude } from './machines.mjs';
import { inviteStep } from './invite.mjs';
import { firstQuestion } from './campaign-deploy.mjs';

/** The saved view on the screen, or null. */
const openView = () => (ROUTE.page === 'board' ? (ROUTE.args[0] ?? null) : null);
/** The Claude line at the bottom of the frame (web/ask.mjs). A page says what it is about with askAbout(); render() resets it. */
export let ASK = null;
export const askAbout = (ctx) => ASK?.set(ctx);
/** A page that is drawn off screen says it on its own element (main.ask); render() passes it on when the page comes in. */
/** Says that Claude can do nothing here while agent access is off, with the way to its switch. Answers whether it is. */
export async function stopped() {
  if (!(await noAgent())) return false;
  undoToast('Claude cannot use team data on your computer', () => (location.hash = '#/settings/machines'), {
    label: 'Turn it on',
  });
  return true;
}
/**
 * Opens Claude Code from the line. When the sentence makes a campaign or a view, or changes the view on the screen, the app looks
 * for it while it is on the screen (every five seconds, a quarter of an hour at most) and says when it is there.
 */
let LOOKING = 0;
export async function openAsk(href) {
  const asked = new URL(href).searchParams.get('q') ?? '';
  if (asked.startsWith('/claudeql:') && (await stopped())) return;
  const copied = openClaude(href);
  // The browser does not say whether Claude Code is there to open: the question stays at hand.
  if (!copied)
    undoToast(
      'Opening Claude Code',
      async () => {
        await navigator.clipboard.writeText(asked);
        toast('Question copied');
      },
      { label: 'Copy the question', ms: 6000 },
    );
  if (asked.includes('/claudeql:board')) return lookForView();
  if (!asked.includes('/claudeql:campaign')) return;
  clearInterval(LOOKING);
  let had;
  try {
    had = new Set((await campaignIds()).ids);
  } catch {
    return;
  }
  const until = Date.now() + 15 * 60000;
  let busy = false;
  const look = setInterval(async () => {
    if (Date.now() > until || !ME) {
      clearInterval(look);
      return;
    }
    if (document.hidden || busy) return; // one question at a time: a slow server is not asked again before it answered
    busy = true;
    const id = await campaignIds().then(
      ({ ids }) => ids.find((x) => !had.has(x)),
      () => null,
    );
    const made =
      id && look === LOOKING
        ? await api('/api/app/campaigns?days=7').then(
            (r) => r.campaigns.find((c) => c.id === id),
            () => null,
          )
        : null;
    busy = false;
    if (!made || look !== LOOKING) return;
    clearInterval(look);
    setSTART(null);
    startBadge();
    setCL_NEW(made.id);
    STORE.refresh('campaigns').catch(() => {});
    toast(`${made.name} is in your campaigns`);
    lightTree(ROUTE.page);
    if (ROUTE.page === 'campaigns') render();
  }, 5000);
  LOOKING = look;
}
/** The ids of the campaigns, newest first: all that is needed to see that one came. A server without this address has the whole list. */
export const campaignIds = () =>
  api('/api/app/campaigns/ids').catch(async (e) => {
    if (e.status !== 404) throw e;
    return { ids: (await api('/api/app/campaigns?days=7')).campaigns.map((c) => c.id) };
  });
/** The view Claude was asked for, once it is saved: a new one opens when New view is still there, the one on the screen is read again. */
async function lookForView() {
  clearInterval(LOOKING);
  const read = async () => (await api('/api/app/boards')).boards;
  const open = openView();
  let had;
  try {
    had = new Map((await read()).map((b) => [b.id, b.updatedAt]));
  } catch {
    return;
  }
  const until = Date.now() + 15 * 60000;
  let busy = false;
  LOOKING = setInterval(async () => {
    if (Date.now() > until || !ME) {
      clearInterval(LOOKING);
      return;
    }
    if (document.hidden || busy) return;
    busy = true;
    const list = await read().catch(() => []);
    busy = false;
    const made = list.find((b) => !had.has(b.id));
    const mine = open && list.find((b) => b.id === open && b.updatedAt !== had.get(open));
    if (!made && !mine) return;
    clearInterval(LOOKING);
    await loadViews();
    if (mine) {
      if (openView() === open) LIVE?.page.changed?.(mine.updatedAt);
      return;
    }
    toast(`${made.name} is in your views`);
    if (ROUTE.page === 'vnew' && !document.querySelector('dialog[open]')) location.hash = `#/board/${u(made.id)}`;
    else if (ROUTE.page === 'views') render();
  }, 5000);
}
/** What the line says on a page that does not say it itself. */
export const ASK_OF = {
  views: {
    about: 'your views',
    suggestions: [
      {
        text: 'What should I watch?',
        prompt: '/claudeql:board What my team should watch every week: what costs most, what changed and what fails',
      },
    ],
  },
  board: { about: 'this view' },
  vnew: { about: 'a new view', make: 'board' },
  campaigns: {
    about: 'your campaigns',
    suggestions: [
      {
        text: 'What did agents say?',
        prompt: '/claudeql:why What did my agents answer in the campaigns, and what should I change first?',
      },
    ],
  },
  c: { about: 'this campaign' },
  i: { about: 'this question' },
  new: { about: 'a new campaign' },
  edit: { about: 'this campaign' },
  add: { about: 'this campaign' },
  team: { about: 'your team' },
  person: { about: 'this person' },
  settings: { about: 'your setup' },
  sessions: { about: 'your sessions' },
  run: { about: 'this session' },
  routines: { about: 'your routines' },
  home: { about: 'your usage' },
  welcome: { hidden: true },
};
/** What one can name in the line to go there: what the search knows (web/palette.mjs): the things, the views, the campaigns, the people. */
let PLACES = { list: null, p: null };
const askPlaces = async () => {
  const list = await (await import('./palette.mjs')).entriesOf(STORE, savedDays(location.hash));
  if (PLACES.list !== list) {
    PLACES = {
      list,
      p: list
        .filter((e) => e.href && !['Places', 'Actions'].includes(e.group))
        .map((e) => ({
          text: e.text,
          keys: e.full ? [e.full] : [],
          href: e.href,
          sub: { People: 'Person' }[e.group] ?? e.group.replace(/s$/, ''),
        })),
    };
  }
  return PLACES.p;
};

/** Light, dark, or the system's. A person's pick is kept in this browser; until they pick, the page follows the system. */
const THEME_KEY = 'cq_theme';
export const THEMES = [
  ['light', 'Light', 'sun'],
  ['dark', 'Dark', 'moon'],
  ['system', 'Auto', 'monitor'],
];
export const themeOf = () => {
  const t = localStorage.getItem(THEME_KEY);
  return t === 'light' || t === 'dark' ? t : 'system';
};
export function setTheme(t) {
  if (t === 'light' || t === 'dark') {
    localStorage.setItem(THEME_KEY, t);
    document.documentElement.dataset.theme = t;
  } else {
    localStorage.removeItem(THEME_KEY);
    delete document.documentElement.dataset.theme;
  }
  $$(document, '[data-theme-set]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.themeSet === themeOf())),
  );
}
/** Whether the page shows dark now: the person's pick, else the system's. */
export function shownDark() {
  return document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
}
const themeSwitch = () =>
  `<span class="theme-sw" role="group" aria-label="Theme">${THEMES.map(([v, l, i]) => `<button type="button" data-theme-set="${v}" aria-pressed="${themeOf() === v}">${icon(i)}<span>${l}</span></button>`).join('')}</span>`;

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The keys of the app, in a small dialog: "?" opens it. */
export function showShortcuts() {
  if (document.querySelector('dialog.keys')) return;
  const k = IS_MAC ? '⌘' : 'Ctrl';
  const rows = [
    [`${k} K`, 'Search and jump anywhere'],
    [`${k} B`, 'Hide or show the sidebar'],
    ['1 – 5', 'Last week, 30 days, 3, 6 or 12 months'],
    ['/', 'Search in the page'],
    ['← · →', 'The one beside it, in the graph'],
    ['Enter', 'Open'],
    ['Esc', 'Up, or close'],
    ['?', 'These shortcuts'],
  ];
  const d = document.createElement('dialog');
  d.className = 'keys';
  d.setAttribute('aria-labelledby', 'keys-h');
  d.innerHTML = `<h2 id="keys-h">Keyboard shortcuts</h2><dl class="keys-l">${rows
    .map(
      ([a, b]) =>
        `<div><dt>${a
          .split(' ')
          .map((x) => (x === '·' ? '<span class="faint">or</span>' : `<kbd>${esc(x)}</kbd>`))
          .join(' ')}</dt><dd>${esc(b)}</dd></div>`,
    )
    .join('')}</dl>
    <div class="keys-f"><button type="button" class="btn" data-close>Close</button></div>`;
  document.body.append(d);
  d.addEventListener('close', () => setTimeout(() => d.remove(), 200));
  d.querySelector('[data-close]').onclick = () => d.close();
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  });
  d.showModal();
}

/** What the steps of the setup need (web/onboarding.mjs): where one stands, and what each step's button does. */
export const setupKit = () => ({
  icon,
  start: startInfo,
  user: () => ME.user,
  invite: inviteStep,
  act: {
    connected: () => {
      location.hash = '#/welcome?step=1';
    },
    campaign: firstQuestion,
  },
});

/**
 * The app's frame (web/frame.mjs): the tree, the note, the stage of the graph and the Claude line. It stays between pages: only the
 * row that is lit changes, and a new page comes in (render swaps it). FRAME is what the graph page draws with.
 */
export let SHELL_SIG = '';
export const setSHELL_SIG = (v) => (SHELL_SIG = v);
export const FRAME = { stage: null, tree: null, note: null, room: () => roomOf(app) };
/** The signature of what the frame shows about the person: when it changes, the frame is drawn again. */
export const shellSig = () => JSON.stringify([ME?.workspace?.name, ME?.user?.id, ME?.user?.name, ME?.account?.email]);
/** The person a list is narrowed to, by id or, from the bar of a view, by name. */
const personIn = (query) => {
  const x = query?.get('person');
  return (x && whoShows().find((p) => p.id === x || p.name === x)?.id) || null;
};
/** The tree on a page that is no place of the graph: its data, the period one looks at, and the node the page belongs to. */
function lightTree(page) {
  if (page === 'home') return; // the graph page says it itself
  const days = savedDays(location.hash);
  const map = STORE.peek(days);
  if (map) FRAME.tree.data(map.graph);
  FRAME.tree.look({ show: 'cost', days });
  const owner = page === 'i' && ITEM_OF.get(ROUTE.args[0]);
  FRAME.tree.here(owner ? nodeOfPage('c', [owner]) : nodeOfPage(page, ROUTE.args, { person: personIn(ROUTE.query) }));
  STORE.mapOf(days).then((m) => {
    if (ROUTE.page === page) FRAME.tree?.data(m.graph);
  });
}
/** What a new person gets around the graph: the next step of the setup, in the foot of the tree, and what the amounts are. */
export function mountRing() {
  import('./onboarding.mjs')
    .then((o) => {
      o.sayEstimate(document.getElementById('ask'), ME?.user);
      const slot = document.getElementById('setup-slot');
      if (slot) return o.mountSetup(slot, setupKit());
    })
    .catch(() => {});
}
export function shell(page) {
  if (unasked()) look(); // how things stand, asked before the page reads its data: what comes after is news
  STORE.sync();
  const gear = () => {
    const a = $(app, '[data-settings]');
    if (page === 'settings') a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  };
  if (SHELL_SIG && SHELL_SIG === shellSig() && document.getElementById('side')) {
    gear();
    lightTree(page);
    closeDrawer();
    const fresh = document.createElement('main');
    fresh.id = 'main';
    return fresh;
  }
  SHELL_SIG = shellSig();
  const account = LOCAL
    ? `<span class="lc-foot"><button type="button" class="lc-set-a" data-team-door aria-haspopup="dialog">${icon('people')}Add your team</button><a class="lc-set-a" href="#/settings">${icon('gear')}Settings</a></span>`
    : `<span class="dl acct"><button type="button" class="acct-btn" data-dl="start" aria-label="Account and theme">${avatar(ME.user.name)}<span class="acct-name ellipsis">${esc(ME.user.name)}</span></button>
        <span class="pop dl-pop acct-pop">
          ${ME.account.email ? `<span class="pop-k ellipsis">${esc(ME.account.email)}</span>` : ''}
          <a href="#/person/${u(ME.user.id)}">${icon('people')}Your profile</a>
          <button type="button" id="tour-again">${icon('sparkles')}Show me around</button>
          <span class="pop-k">Theme</span>${themeSwitch()}
          <span class="pop-sep"></span>
          <button type="button" class="bad" id="signout">${icon('enter')}Sign out</button></span></span>`;
  FRAME.tree?.destroy();
  FRAME.note?.destroy();
  app.innerHTML = frameHtml({ workspace: ME.workspace.name, icon, account, keyName: IS_MAC ? '⌘' : 'Ctrl' });
  FRAME.stage = $(app, '#stage');
  const tree = mountTree($(app, '#tree'), { onPoint: (id) => tree.onPoint?.(id), closed });
  const note = mountNote($(app, '#note'), {
    onPoint: (id) => note.onPoint?.(id),
    onDo: (what, b) => note.onDo?.(what, b),
  });
  Object.assign(FRAME, { tree, note });
  foldable(app);
  gear();
  lightTree(page);
  ASK = mountAsk($(app, '#ask'), { places: askPlaces, open: openAsk, closed });
  askAbout(ASK_OF[page] ?? {});
  wireMenus($(app, '.sd-f')); // the account menu opens like any [data-dl] menu
  $$(app, '[data-theme-set]').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.themeSet)));
  if (LOCAL) {
    loadViews();
    followReading();
    return $(app, '#main');
  }
  $(app, '#signout').onclick = signOut;
  // The tour of the graph plays when it is asked for: the graph page reads cq_tour (web/onboarding.mjs).
  $(app, '#tour-again').onclick = () => {
    localStorage.setItem('cq_tour', 'again');
    if (location.hash.split('?')[0] === '#/home') render();
    else location.hash = '#/home';
  };
  loadViews();
  startBadge();
  mountRing();
  sayNames();
  return $(app, '#main');
}
/** The owner shows names again: everybody reads so once, the next time they open the app, also when names are hidden since. */
function sayNames() {
  const { shown, hidden } = ME.names ?? {};
  const day = shown && fmtDay(shown.slice(0, 10));
  if (shown)
    undoToast(
      hidden
        ? `Names were shown on ${day}: everyone here could see what each person did.`
        : `Names show again since ${day}: everyone here sees what each person did.`,
      () => api('/api/app/names/seen', {}),
      { ms: 2 ** 31 - 1, label: 'OK' }, // until it is read
    );
}
/** The local version (local/server.mjs): says how far the reading of the history is, and draws again when there is something new. */
export let READING = null;
export const localPages = () => import('./local-pages.mjs');
const followReading = () => {
  READING ??= localPages()
    .then(
      (l) =>
        (READING = l.mountReading({
          changed: (first) => {
            SESSION.stale = true;
            if (!first) return STORE.refresh('world');
            STORE.forget();
            SESSION.wrote = true;
            return render();
          },
        })),
    )
    .catch(() => {
      READING = null;
    });
};
