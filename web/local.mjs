// The local version of the app (local/server.mjs): one person, on their own computer. The server says so on <html data-local>. What
// makes no sense alone is not there: the campaigns and what Claude answers need the plugin and a server, the team needs a team.
// Every module that differs asks here; css/local.css hides the stray links. The pages of the local version are in local-pages.mjs.
export const LOCAL = globalThis.document?.documentElement?.dataset?.local != null;

const OWN = 'cq_own';
/**
 * What only this page knows: the server puts it behind the # of the first address (local/server.mjs). It stays in this browser, for this port
 * alone, which a cookie does not, and it opens the way to a team. page: the window.
 */
export function keepOwn(page = globalThis) {
  const own = /^#own=(.+)/.exec(page.location.hash)?.[1];
  if (!own) return;
  page.history.replaceState(null, '', '/');
  try {
    page.localStorage.setItem(OWN, own);
  } catch {
    /* storage blocked: "Start free" leads to the page with the command */
  }
}
if (LOCAL) keepOwn();
/** Where "Start free" leads. */
export function startHref(page = globalThis) {
  let own = '';
  try {
    own = page.localStorage.getItem(OWN) ?? '';
  } catch {
    /* as above */
  }
  return `/local/start?own=${own}`;
}

const PAGES = new Set(['home', 'sessions', 'run', 'routines', 'views', 'board', 'vnew', 'settings']);
/** Whether a page of the app is there. */
export const hasPage = (page, local = LOCAL) => !local || PAGES.has(page);
/** Where the app opens when no address says it: on all the usage, with its sum, how it moved and why. All that there is stands one step back. */
export const START = '#/home/usage';
export const opensAt = (hash) => (hash ? null : START);

const GONE = /^(campaigns|team)(\/|$)/;
/**
 * The graph without the regions of a team: the usage and the views. While there is no view but the "Overview" that the app makes by itself
 * (server/routes/boards.mjs), Views has no island on the opening map (away); the tree leads to it.
 */
export function graphHere(g, local = LOCAL) {
  if (!local) return g;
  const gone = (id) => GONE.test(id);
  const nodes = g.nodes.filter((n) => !gone(n.id));
  for (const n of nodes) n.kids = n.kids.filter((k) => !gone(k));
  const views = nodes.find((n) => n.id === 'views');
  if (views) views.away = !views.kids.some((k) => g.byId.get(k)?.label !== 'Overview');
  return {
    ...g,
    nodes,
    byId: new Map(nodes.map((n) => [n.id, n])),
    links: g.links.filter((l) => !gone(l.a) && !gone(l.b)),
  };
}

const NOT_HERE = new Set(['#/new', '#/settings/machines', '#/team?invite=1']);
/** The entries of the search that lead somewhere here. */
export const entriesHere = (list, local = LOCAL) =>
  !local
    ? list
    : list.filter(
        (e) =>
          !['Campaigns', 'People'].includes(e.group) &&
          !['claude', 'why', 'out'].includes(e.action) &&
          !NOT_HERE.has(e.href) &&
          !/^#\/home\/(campaigns|team)\b/.test(e.href ?? ''),
      );

/** A note without its buttons for Claude, and a menu that neither starts nor ends with a line. */
export function noteHere(n, local = LOCAL) {
  if (!local) return n;
  const ok = (b) => !b || (!b.prompt && !/^#\/(new|c|campaigns|team|person|welcome)\b/.test(b.href ?? ''));
  const menu = (n.menu ?? []).filter(ok).filter((b, i, l) => b || (i > 0 && l[i - 1] && l.slice(i + 1).some(Boolean)));
  return { ...n, buttons: (n.buttons ?? []).filter((b) => b && ok(b)), menu };
}
