// The server, and what is kept of its answers: requests, who is signed in, the views, the first steps.
import { savedDays, setLastDay } from './compare.mjs';
import { createStore, touchedBy } from './store.mjs';
import { SHELL_SIG, FRAME, shellSig, mountRing } from './shell.mjs';
import { nothingYet, ROUTE, render } from './pages.mjs';
import { LOCAL } from './local.mjs';
import { agentOff } from './claude.mjs';

/**
 * Who is signed in and their workspace, kept for the session so a click to another page asks the server nothing it
 * already said. Read again after 60 seconds, on window focus, and after any write.
 */
export const SESSION = { auth: null, me: null, at: 0, stale: true, wrote: true };
export const sessionFresh = () => !SESSION.stale && SESSION.auth && Date.now() - SESSION.at < 60000;
/**
 * Who one is and their workspace, asked again behind a page that is already on its way: only a write is waited for. One question at a
 * time. A session that ended shows the sign-in page (api); another name of the workspace or the person draws the page again.
 */
let LOOKS = null;
export function lookAgain() {
  if (!SESSION.me || LOOKS) return;
  const was = SESSION.me;
  LOOKS = Promise.all([api('/api/auth/state'), api('/api/app/me')])
    .then(
      ([auth, me]) => {
        if (SESSION.me !== was || SESSION.wrote) return; // one has signed out, or saved something since
        const sig = shellSig();
        const empty = nothingYet();
        Object.assign(SESSION, { auth, me, at: Date.now(), stale: false });
        ME = me;
        setLastDay(ME.today);
        // The first usage came in, or the first call: what was read while the workspace was empty is dropped. The local version
        // hears it from its own reader.
        // So is what was read before the owner hid the names, or showed them again.
        const named = Boolean(was.names?.hidden) !== namesHidden();
        const moved = named || (!LOCAL && empty !== nothingYet() && ROUTE?.page !== 'welcome');
        if (moved) {
          START = null;
          STORE.forget();
        }
        if (SHELL_SIG && (moved || sig !== shellSig())) render();
      },
      () => {},
    )
    .finally(() => {
      LOOKS = null;
    });
}

/** Questions that are sent as a POST: they change nothing. */
const READS = new Set(['/api/app/query', '/api/app/blocks']);
export async function api(path, body) {
  if (body !== undefined && !READS.has(path)) SESSION.stale = SESSION.wrote = true; // a write may change who I am, my workspace or its views: read them again
  // A period ends on the reader's own day: how far their clock is ahead of UTC, in minutes.
  const tz = { 'x-claudeql-tz': String(-new Date().getTimezoneOffset()) };
  const res = await fetch(
    path,
    body === undefined
      ? { headers: tz }
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-claudeql': '1', ...tz },
          body: JSON.stringify(body),
        },
  ).catch(() => {
    throw Object.assign(new Error('Check your connection.'), { offline: true });
  }); // the browser's own words differ and help nobody
  const data = await res.json().catch(() => ({}));
  // The session ended. The sign-in page is drawn once: a second answer does not take away what is being typed on it.
  if (res.status === 401 && path.startsWith('/api/app/') && (ME || SESSION.me)) {
    SESSION.auth = SESSION.me = ME = null;
    render();
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  // What was saved shows in the tree and the graph too: that part of them is read again.
  const touched = body === undefined ? [] : touchedBy(path);
  if (touched.length) queueMicrotask(() => STORE.refresh(...touched));
  if (touched.some((t) => t === 'campaigns' || t === 'boards')) {
    START = null;
    if (SHELL_SIG) mountRing();
  } // a step of the setup may be done
  return data;
}
/** The data the tree, the graph and the notes share (web/store.mjs). */
export const STORE = createStore({
  api,
  teams: () => ME?.teams ?? [],
  only: () => (namesHidden() ? ME.user.id : null),
});

export let ME = null;
export const setME = (v) => (ME = v);
/** Whose data this tab holds, kept with it: its drafts outlive a reload, and the next person must not read them. */
const WHO_KEY = 'cq_who';
export let WHOSE = (() => {
  try {
    return sessionStorage.getItem(WHO_KEY) ?? '';
  } catch {
    return '';
  }
})();
export const setWHOSE = (v) => {
  WHOSE = v;
  try {
    sessionStorage.setItem(WHO_KEY, v);
  } catch {
    /* private mode: as long as the page */
  }
};
export const team = (id) => ME.teams.find((t) => t.id === id);

/** The views of the workspace, kept between pages for the pickers that list them ("Add it to a view"). */
export let NAV = [];
export let NAV_FAILED = null; // why the views did not load, or null
export async function loadViews() {
  // The last changed first, in the sidebar and in the gallery.
  try {
    NAV = (await api('/api/app/boards')).boards.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    NAV_FAILED = null;
    STORE.put('boards', NAV);
  } catch (e) {
    NAV_FAILED = e;
    return;
  }
  // The graph page hears it from the store; the tree beside a full page is told here, so a new name shows at once.
  const map = ROUTE.page === 'home' ? null : STORE.peek(savedDays(location.hash));
  if (map) FRAME.tree?.data(map.graph);
}

/**
 * Where the workspace stands (/api/app/start): its setup steps and the campaigns with results to read. One call, kept for
 * a minute and shared by the sidebar (the Ask badge, the setup ring) and any page that asks: `startInfo()`.
 */
let START = null;
export const setSTART = (v) => (START = v);
export const startInfo = () => {
  if (!START || Date.now() - START.at > 60000) START = { at: Date.now(), p: api('/api/app/start').catch(() => null) };
  return START.p;
};
/** Whether none of one's computers lets Claude read and write here. Not asked on this computer alone, nor of the guest of the live demo. */
export const noAgent = async () =>
  !LOCAL &&
  ME?.user.id !== 'guest' &&
  agentOff((fresh) => {
    if (fresh) START = null;
    return startInfo();
  });
/** The number on Campaigns: campaigns with results ready to read. Hidden at 0. */
export async function startBadge() {
  const s = await startInfo();
  FRAME.tree?.ready(s?.ready?.length ?? 0);
}
export const person = (id) => ME.people.find((p) => p.id === id);
/**
 * Whether the owner hid the names here: nobody sees what somebody else did, and the app offers nothing by person or by team (server/hidden.mjs).
 * The version for one person knows nothing of it.
 */
export const namesHidden = () => Boolean(ME?.names?.hidden);
/** Whose work one can look at: everybody's, or where names are hidden only one's own. */
export const whoShows = () => (namesHidden() ? [{ id: ME.user.id, name: ME.user.name }] : ME.people);
/**
 * How many people let campaigns ask their agents: "3 of 4 people answer". '' while all do, or where it would say who does not
 * (server/routes/quiet.mjs). some: said of a campaign that asks only some of them. The number is still of everybody, as theirs could say who.
 */
export const whoAnswers = (some = false) => {
  const { n, of, most } = ME?.answers ?? {};
  return of ? `${n}${most ? ' or fewer' : ''} of ${of} people ${some ? 'in the workspace ' : ''}answer` : '';
};
/** Where one looks when figures stop: everybody's machines, or where names are hidden one's own. */
export const machinesHref = () => (namesHidden() ? '#/settings/machines' : '#/team?tab=machines');
/** Nobody is offered to invite who can let nobody in. On a server that is only this computer its owner is, and reads why (web/invite.mjs). */
export const noInvite = () => ME?.canInvite === false && !(ME.setup?.here && ME.user.role === 'owner');
/** The addresses that are not for this person: neither the search nor the Ask line offers them. */
export const closed = () => [...(noInvite() ? ['#/team?invite=1'] : []), ...(namesHidden() ? ['show=people'] : [])];

/**
 * What others send shows by itself: an open page asks one light question every ten seconds, and reads again only when the answer changed.
 * At once on a person's first day, when they watch for it, and once a minute after that. Not on the live demo, where nothing comes in.
 */
let PULSE = { at: null, read: 0 };
export const unasked = () => PULSE.at === null;
export async function look() {
  if (LOCAL || document.hidden || !ME || ME.still || ROUTE?.page === 'welcome') return;
  const at = await api('/api/app/pulse').then(
    (r) => r.at,
    () => null,
  );
  if (!at || at === PULSE.at || !ME) return;
  const first = PULSE.at === null;
  if (!first && Date.now() - Date.parse(ME.user.since ?? 0) > 864e5 && Date.now() - PULSE.read < 60000) return;
  PULSE = { at, read: Date.now() };
  if (first || !SHELL_SIG) return;
  SESSION.stale = true;
  lookAgain();
  START = null;
  startBadge();
  mountRing();
  await STORE.refresh().catch(() => {});
  // A page that is a list or a result is drawn again, but never under somebody who is typing or answering.
  const busy =
    document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
  if (!busy && ['c', 'campaigns', 'team'].includes(ROUTE?.page)) render();
}
