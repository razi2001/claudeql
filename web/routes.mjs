// The map of the app: five places (Home, Views, Campaigns, Team, Settings), the pages under each, and where links to earlier addresses
// lead. Plain data and functions, no document, so the routes are tested in test/routes.test.mjs.
// The addresses under #/home (a project, a kind, a thing) are read and written by web/world.mjs (stateOf, hrefOf).
import { linkQuery } from './period.mjs';

/**
 * The five places, in the order of the sidebar and of the phone's tab bar: [id, href, icon, label, pages under it].
 * Home is the usage itself: its projects, kinds and things, the context of each, and the sessions and routines under them.
 */
export const SECTIONS = [
  ['home', '#/home', 'home', 'Home', ['home', 'welcome', 'sessions', 'run', 'routines']],
  ['views', '#/views', 'grid', 'Views', ['views', 'board', 'vnew']],
  ['campaigns', '#/campaigns', 'ask', 'Campaigns', ['campaigns', 'c', 'i', 'new', 'edit', 'add']],
  ['team', '#/team', 'people', 'Team', ['team', 'person']],
  ['settings', '#/settings', 'gear', 'Settings', ['settings']],
];
/** Goes to an address in the place of the one that is open: Back does not come to a form that is done with. */
export function swapTo(hash) {
  history.replaceState(history.state, '', hash);
  dispatchEvent(new HashChangeEvent('hashchange'));
}
/** The place a page is under: 'home' for 'run'; null for an unknown page. */
export const sectionOf = (page) => SECTIONS.find((s) => s[4].includes(page))?.[0] ?? null;

/** The lists of Home, for the search and the links: [id, label, icon]. The first four are Home's own; Sessions and Routines are pages. */
export const LENSES = [
  ['projects', 'Projects', 'folder'],
  ['skills', 'Skills', 'wand'],
  ['servers', 'MCP servers', 'server'],
  ['models', 'Models', 'cpu'],
  ['sessions', 'Sessions', 'text'],
  ['routines', 'Routine schedules', 'clock'],
  ['context', 'Context', 'layers'],
];

/**
 * Where an old address lives now, or null when it is not an old one. The ?query is kept.
 *   #/ and #/today → #/home · #/runs, #/explore/sessions → #/sessions · #/explore/routines → #/routines
 *   #/context, #/explore/context → #/home/context, with ?project=a → #/home/project/a/context
 *   #/explore → #/home/usage · #/explore/projects → #/home/usage?list=1 · #/explore/skills (servers, models) → #/home/skills?list=1
 *   #/bedit/<id> → #/board/<id>?edit=1 · #/bnew?t=skills → #/vnew/skills · #/bnew?t=blank (or ql=…) → #/vnew?t=blank
 *   #/x/<kind>/<name>, #/skill/<name> → #/home/<kind>/<name> · #/people → #/team · #/ask, #/collect → #/campaigns · #/boards → #/views
 *   #/add → #/new · anything that is no page → #/home
 */
export function aliasOf(hash) {
  const [path, qs] = String(hash ?? '')
    .replace(/^#?\/?/, '')
    .split('?');
  const q = qs ? `?${qs}` : '';
  const list = `?list=1${qs ? `&${qs}` : ''}`;
  const [page, arg, name] = path.split('/');
  if (!page || page === 'today') return `#/home${q}`;
  if (page === 'home') {
    // ?lens=failures of an earlier address is ?show=failures.
    const p = new URLSearchParams(qs);
    // The list and the people are the usage's, one level in.
    const inside = !arg && (p.get('list') === '1' || (p.get('show') ?? p.get('lens')) === 'people');
    const where = inside || path === 'home/projects' ? 'home/usage' : path;
    if (!p.has('lens') && !p.has('depth') && where === path) return null;
    if (p.has('lens') && !p.has('show')) p.set('show', p.get('lens'));
    p.delete('lens');
    p.delete('depth');
    return `#/${where}${String(p) ? `?${p}` : ''}`;
  }
  if (page === 'context' || (page === 'explore' && arg === 'context')) {
    const p = new URLSearchParams(qs);
    const project = p.get('project');
    for (const k of ['project', 'person', 'team']) p.delete(k); // a context is of a project, never of one person
    return `#/home${project ? `/project/${encodeURIComponent(project)}` : ''}/context${String(p) ? `?${p}` : ''}`;
  }
  if (page === 'runs') return `#/sessions${q}`;
  if (page === 'explore') {
    if (['sessions', 'routines'].includes(arg)) return `#/${arg}${q}`;
    if (arg === 'people') return `#/team${q}`;
    if (['skills', 'servers', 'models'].includes(arg)) return `#/home/${arg}${list}`;
    return `#/home/usage${arg === 'projects' ? list : q}`;
  }
  if (page === 'x')
    return arg && name
      ? `#/home/${['project', 'server', 'model', 'routine'].includes(arg) ? arg : 'skill'}/${name}${q}`
      : `#/home${q}`;
  if (page === 'skill') return arg ? `#/home/skill/${arg}${q}` : `#/home/skills${list}`;
  if (page === 'people') return `#/team${q}`;
  if (page === 'boards') return `#/views${q}`;
  if (page === 'add' && !arg) return `#/new${q}`;
  if (page === 'bedit') return arg ? `#/board/${arg}?edit=1${qs ? `&${qs}` : ''}` : '#/views';
  if (page === 'bnew') {
    const t = new URLSearchParams(qs).get('t');
    return t && t !== 'blank' ? `#/vnew/${encodeURIComponent(t)}` : `#/vnew${q}`;
  }
  if (page === 'ask' || page === 'collect') return `#/campaigns${q}`;
  // An address that is no page of the app goes to Home, and the address says it.
  return page === 'join' || sectionOf(page) ? null : '#/home';
}

/** An address read into its page, its arguments (decoded) and its query: #/home/skill/a%3Ab?days=7 → { page: 'home', args: ['skill', 'a:b'], query }. */
export function routeOf(hash) {
  const [path, qs = ''] = String(hash ?? '')
    .replace(/^#?\/?/, '')
    .split('?');
  const [page, ...rest] = path.split('/');
  const dec = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  return { page: page || 'home', args: rest.filter((s) => s !== '').map(dec), query: new URLSearchParams(qs) };
}

/** The address of one thing on Home: thingHref('skill', 'team:deploy', 30) is '#/home/skill/team%3Adeploy?days=30'. who: what this person alone used of it. kind: project, skill, server, model, routine. */
export const thingHref = (kind, name, days, who = null) =>
  `#/home/${kind}/${encodeURIComponent(name)}${days ? `?${linkQuery(days)}` : ''}${who ? `${days ? '&' : '?'}who=${encodeURIComponent(who)}` : ''}`;
/** The address of a list (LENSES), with its filters: exploreHref('sessions', { project: 'api' }) is '#/sessions?project=api'. */
export function exploreHref(lens, params = {}) {
  const page = ['sessions', 'routines'].includes(lens);
  const q = new URLSearchParams(page || lens === 'context' ? {} : { list: '1' });
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return `#/${page ? lens : `home/${lens === 'projects' ? 'usage' : lens}`}${s ? `?${s}` : ''}`;
}

/** The word for each kind of thing a campaign can watch, on its suggestion chips ("Watch api-gateway · project"). */
export const KIND_WORD = {
  skill: 'skill',
  mcp: 'server',
  server: 'server',
  routine: 'routine',
  project: 'project',
  model: 'model',
};
