// The command palette: Ctrl/Cmd+K, the "Search" button of the sidebar or the phone's search icon open it. One field over one list:
// places, every project, skill, MCP server, model and routine (with its value and change in the period, a dash when it was not used in
// it), views, campaigns, people, and a few actions. Type to narrow; arrows move; Enter opens; Escape closes and gives focus back.
// A native <dialog>; the list is a listbox the field controls (combobox, aria-activedescendant).
import { esc, fmt, shortSkill, modelName, displayName, KIND_ICON } from './compare.mjs';
import { choiceOf, inPeriod, offered, periodBefore, periodWord, saveDays, viewPeriod, withDays } from './period.mjs';
import { LENSES, thingHref, exploreHref } from './routes.mjs';
import { shortCampaign } from './graph-data.mjs';
import { stateWord } from './campaign-words.mjs';
import { LOCAL, entriesHere } from './local.mjs';
import { question } from './what-if.mjs';

const RECENT_KEY = 'cq_recent:'; // and whose: the next person in this browser may be of another team

/**
 * How well a query matches a text, or 0 when it does not: every letter of the query in order (a subsequence), with a
 * bonus for a match at the start, at the start of a word, and for letters next to each other. Case is ignored.
 */
export function fuzzyScore(query, text) {
  const q = String(query ?? '')
    .toLowerCase()
    .trim();
  const t = String(text ?? '').toLowerCase();
  if (!q) return 1;
  if (!t) return 0;
  const at = t.indexOf(q);
  if (at === 0) return 1000 - t.length;
  if (at > 0) return (/[\s:/_.\-·]/.test(t[at - 1]) ? 800 : 600) - at - t.length / 10;
  let score = 0;
  let i = 0;
  let prev = -2;
  for (let j = 0; j < t.length && i < q.length; j += 1) {
    if (t[j] !== q[i]) continue;
    score += 10;
    if (j === prev + 1) score += 15;
    if (j === 0 || /[\s:/_.\-·]/.test(t[j - 1])) score += 20;
    prev = j;
    i += 1;
  }
  return i === q.length ? score - t.length / 10 : 0;
}

/** Words that say nothing of what one looks for. */
const LITTLE = new Set(['a', 'an', 'the', 'my', 'our', 'your', 'to', 'of', 'for', 'in', 'on']);
/** The least score of a text that contains the query (fuzzyScore). */
const CONTAINS = 450;
/** The entries that match a query, best first, at most `max`. entries: [{ text, keys? }]. */
export function rankEntries(entries, query, max = 40) {
  if (!String(query ?? '').trim()) return entries.slice(0, max);
  const all = entries.map((e, i) => ({
    e,
    i,
    s: Math.max(fuzzyScore(query, e.text), ...(e.keys ?? []).map((k) => fuzzyScore(query, k) - 5)),
  }));
  // What contains the text. Letters spread over a name are only a guess, for when nothing contains it.
  const real = all.filter((x) => x.s >= CONTAINS);
  // Then every word of it in the name or the words around it, in any order: "linear server". Then letters spread over a name.
  const parts = String(query)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !LITTLE.has(w));
  const said =
    real.length || parts.length < 2
      ? []
      : all.filter((x) => {
          const t = ` ${[x.e.text, ...(x.e.keys ?? [])]
            .join(' ')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
          return parts.every((w) => t.includes(` ${w}`));
        });
  const found = real.length
    ? real
    : said.length
      ? said
      : parts.length > 2
        ? []
        : all.map((x) => ({ ...x, s: fuzzyScore(query, x.e.text) })).filter((x) => x.s > 0);
  const q = String(query).toLowerCase().trim();
  /** How it matches: the name itself, its start, the start of a word, inside; then pages first, and the things that cost most. */
  const tier = (x) => (x.e.text.toLowerCase() === q ? 4 : x.s >= 900 ? 3 : x.s >= 700 ? 2 : x.s >= CONTAINS ? 1 : 0);
  const size = (e) => (e.group === 'Places' ? Infinity : e.now == null ? -1 : e.unit === 'usd' ? e.now : e.now / 1e6);
  return found
    .map((x) => ({ ...x, t: tier(x), v: size(x.e) }))
    .sort((a, b) => b.t - a.t || (real.length && a.v !== b.v ? (b.v > a.v ? 1 : -1) : 0) || b.s - a.s || a.i - b.i)
    .slice(0, max)
    .map((x) => x.e);
}

const KIND_WORD = { project: 'Project', skill: 'Skill', server: 'MCP server', model: 'Model', routine: 'Routine' };
const LENS_OF = { project: 'projects', skill: 'skills', server: 'servers', model: 'models' };

/**
 * What the search knows, from the data the tree and the graph are drawn from, so the three know the same things.
 * map: web/store.mjs mapOf(days); wide: the usage of a longer period (indexWorld), for the names of what was not used in this one.
 */
export function findData(map, wide = null) {
  const things = [];
  for (const kind of Object.keys(KIND_WORD)) {
    const had = new Set();
    const unit = kind === 'server' ? 'count' : 'usd';
    for (const t of map?.world?.byKind[kind] ?? []) {
      had.add(t.name);
      things.push({ kind, name: t.name, unit, now: t.now > 0 ? t.now : null, priced: t.priced });
    }
    for (const t of wide?.byKind[kind] ?? [])
      if (!had.has(t.name)) things.push({ kind, name: t.name, unit, now: null });
  }
  things.sort((a, b) => (b.now ?? -1) - (a.now ?? -1));
  // Where names are hidden the only page of a person is one's own.
  const people = (map?.people ?? []).filter((p) => !map.only || p.id === map.only);
  return { things, views: map?.boards ?? [], people, campaigns: map?.campaigns ?? [] };
}
let MADE = { map: null, wide: null, list: [] };
/** The entries of a period from the store: made again only when what it holds changed, so what one just saved is found at once. */
export async function entriesOf(store, days) {
  const [map, wide] = await Promise.all([store.mapOf(days), store.worldOf(90).catch(() => null)]);
  if (MADE.map !== map || MADE.wide !== wide) MADE = { map, wide, list: paletteEntries(findData(map, wide), days) };
  return MADE.list;
}

/** The entries for one period: places and actions first, then things, views, campaigns and people. data: findData(). */
export function paletteEntries(data, days) {
  const d = (h) => withDays(h, days);
  // The five places first, in the tree's order (an empty search shows the first four), then the exact lists and the rest.
  // "compaign" is how campaign is often typed: it finds the place, the action and every campaign too.
  const CAMPAIGN_KEYS = ['campaign', 'campaigns', 'compaign', 'collect data', 'ask the agents', 'questions', 'answers'];
  const places = [
    ['Usage', '#/home/usage', 'home', ['home', 'usage', 'cost']],
    ['Campaigns', '#/home/campaigns', 'ask', CAMPAIGN_KEYS],
    ['Team', '#/home/team', 'people', ['people', 'who costs most', 'who']],
    ['Views', '#/home/views', 'grid', ['views', 'dashboards', 'boards']],
    ['Settings', '#/settings', 'gear'],
    ...LENSES.map(([id, label, ic]) => [label, exploreHref(id), ic, [`all ${label}`, `list of ${label}`, 'explore']]),
    [
      'Failures',
      '#/home/usage?show=failures',
      'query',
      ['failed calls', 'fails', 'errors', 'which routine fails', 'which skill fails'],
    ],
    ['Routines', '#/home/routines', 'clock', ['all routines', 'which routine fails', 'which routine costs most']],
  ].map(([text, href, icon, keys]) => ({
    group: 'Places',
    text,
    ...(keys ? { keys } : {}),
    href: href === '#/settings' ? href : d(href),
    icon,
  }));
  const actions = [
    ...offered()
      .map(choiceOf)
      .map((p) => ({
        text: `Period: ${periodWord(p)}`,
        keys: Number(p) ? [`last ${p} days`, `${p}d`, ...(p === 365 ? ['a year', 'last year'] : [])] : ['7 days', '7d'],
        action: 'days',
        value: p,
        icon: 'clock',
      })),
    { text: 'Switch theme (light or dark)', keys: ['dark mode', 'light mode', 'theme'], action: 'theme', icon: 'moon' },
    {
      text: 'New campaign',
      keys: ['campaign', 'compaign', 'ask the agents', 'collect data'],
      href: '#/new',
      icon: 'plus',
    },
    { text: 'New view', keys: ['make a view', 'board', 'dashboard'], href: '#/vnew', icon: 'plus' },
    {
      text: 'Add people',
      keys: ['invite people', 'invite someone', 'add a person', 'teammate', 'join link'],
      href: '#/team?invite=1',
      icon: 'people',
    },
    {
      text: 'Export your usage',
      keys: ['export', 'download', 'csv', 'json', 'markdown', 'data'],
      href: '#/settings/data',
      icon: 'text',
    },
    {
      text: 'Machines',
      keys: ['connect a machine', 'add a computer', 'revoke'],
      href: '#/settings/machines',
      icon: 'cpu',
    },
    {
      text: 'Create a campaign with Claude',
      keys: ['campaign', 'compaign', 'collect data', 'ask the agents', 'claude'],
      action: 'claude',
      prompt: '/claudeql:campaign ',
      icon: 'bot',
    },
    {
      text: question(2),
      keys: ['price', 'twice', 'double', 'half', 'cheaper', 'save', 'what would you cut first'],
      href: d('#/home/usage?price=2'),
      icon: 'tag',
    },
    {
      text: 'Cut costs with Claude',
      keys: ['cut', 'save', 'savings', 'cost', 'expensive', 'claude'],
      action: 'claude',
      icon: 'bot',
      prompt: `/claudeql:why Where can my team cut its Claude Code cost? From what it cost ${inPeriod(days)}, against ${periodBefore(days)}, give the 3 biggest savings, each with the project, skill or model, the change to make and the saving in dollars.`,
    },
    { text: 'Explain my cost with Claude', keys: ['why', 'move', 'explain', 'claude'], action: 'why', icon: 'bot' },
    { text: 'Keyboard shortcuts', keys: ['help', 'keys', '?'], action: 'keys', icon: 'query' },
    { text: 'Sign out', keys: ['log out', 'logout', 'signout'], action: 'out', icon: 'right' },
  ].map((a) => ({ group: 'Actions', ...a }));
  const things = (data?.things ?? []).map((t) => {
    const short =
      t.kind === 'skill' ? shortSkill(t.name).short : t.kind === 'model' ? modelName(t.name) : displayName(t.name);
    return {
      group: KIND_WORD[t.kind] ? `${KIND_WORD[t.kind]}s` : 'Things',
      kind: t.kind,
      text: short,
      keys: [t.name, `${KIND_WORD[t.kind]} ${short}`],
      full: t.name,
      href: thingHref(t.kind, t.name, days),
      icon: KIND_ICON[t.kind],
      now: t.now,
      unit: t.unit,
      ...(t.now == null ? { sub: t.priced === false ? 'no price' : '–' } : {}),
      lens: LENS_OF[t.kind],
    };
  });
  const views = (data?.views ?? []).map((v) => ({
    group: 'Views',
    text: v.name,
    keys: ['view'],
    href: withDays(`#/board/${encodeURIComponent(v.id)}`, viewPeriod(v.days, days)),
    icon: 'grid',
  }));
  // A campaign says where it stands: live, done, off, or draft (never turned on).
  const camps = (data?.campaigns ?? []).map((c) => ({
    group: 'Campaigns',
    text: shortCampaign(c.name),
    keys: [c.name, 'campaign', 'compaign'],
    href: d(`#/home/campaign/${encodeURIComponent(c.id)}`),
    icon: 'ask',
    sub: stateWord(c).toLowerCase(),
  }));
  const people = (data?.people ?? []).map((p) => ({
    group: 'People',
    text: p.name,
    keys: ['person'],
    href: d(`#/home/person/${encodeURIComponent(p.id)}`),
    icon: 'people',
    kind: 'person',
  }));
  return entriesHere([...places, ...things, ...views, ...camps, ...people, ...actions]);
}

/** Claude, for what the search does not have, and for a sentence: the last row. */
export const claudeEntry = (query) => ({
  group: 'Actions',
  text: 'Ask Claude',
  action: 'claude',
  prompt: `/claudeql:why ${String(query).replace(/\s+/g, ' ').trim()}`,
  icon: 'bot',
});

const samePath = (a, b) => a?.split('?')[0] === b.split('?')[0];
/** The 5 things that cost most, for the empty query. No model: every other one of them runs on one. */
export function costMost(entries, n = 5) {
  return entries
    .filter((e) => e.now > 0 && e.unit === 'usd' && e.kind !== 'model')
    .sort((a, b) => b.now - a.now)
    .slice(0, n);
}

export const readRecent = (who) => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY + who) ?? '[]').filter((r) => r && r.href && r.text);
  } catch {
    return [];
  }
};
export const saveRecent = (who, e) => {
  try {
    const list = [
      { text: e.text, href: e.href.replace(/[?&](days|week|month)=[\w-]+/, ''), icon: e.icon, kind: e.kind ?? '' },
      ...readRecent(who).filter((r) => r.text !== e.text || r.href.split('?')[0] !== e.href.split('?')[0]),
    ].slice(0, 5);
    localStorage.setItem(RECENT_KEY + who, JSON.stringify(list));
  } catch {
    /* storage blocked */
  }
};

/**
 * Sets up the palette once. kit: { api, icon, who: () => the id of the person, days: () => the period one looks at, setTheme, shownDark, claudeLink, open(href) (a claude:// link), whyPrompt: (days) => text,
 * store (web/store.mjs), shortcuts: () => void }. Returns { open }.
 */
export function mountPalette(kit) {
  const { icon } = kit;
  const dlg = document.createElement('dialog');
  dlg.className = 'pal';
  dlg.setAttribute('aria-label', 'Search and commands');
  dlg.innerHTML = `<div class="pal-box">
    <div class="pal-in">${icon('search')}<input id="pal-q" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"
      aria-label="Search projects, skills, servers, models, views and commands" placeholder="Search or jump to…" autocomplete="off" spellcheck="false">
      <button type="button" class="pal-x" aria-label="Close"><span>Esc</span>${icon('x')}</button></div>
    <ul class="pal-list" id="pal-list" role="listbox" aria-label="Results"></ul>
    <p class="pal-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></p>
    <p class="sr-only" id="pal-live" role="status" aria-live="polite"></p></div>`;
  document.body.append(dlg);
  const input = dlg.querySelector('#pal-q');
  const list = dlg.querySelector('#pal-list');
  const live = dlg.querySelector('#pal-live');
  let entries = [];
  let shown = [];
  let active = 0;
  let back = null;
  const load = async (days) => {
    const all = await entriesOf(kit.store, days).catch(() => paletteEntries(null, days));
    const no = kit.closed?.() ?? [];
    return no.length ? all.filter((e) => !no.includes(e.href)) : all;
  };

  const row = (e, i) => {
    const tone = e.kind ? ` k-${e.kind}` : '';
    const value =
      e.now != null
        ? `<span class="pal-v num">${esc(fmt(e.now, e.unit))}${e.unit === 'count' ? ' calls' : ''}</span>`
        : e.sub
          ? `<span class="pal-v faint">${esc(e.sub)}</span>`
          : '';
    return (
      `<li role="option" id="pal-o${i}" class="pal-o${i === active ? ' on' : ''}" aria-selected="${i === active}" data-i="${i}">` +
      `<span class="pal-ic${tone}">${icon(e.icon ?? 'right')}</span><span class="pal-t"><span class="ellipsis"${e.full && e.full !== e.text ? ` title="${esc(e.full)}"` : ''}>${esc(e.text)}</span>` +
      // The group is said once, on the first row of a run: the rows under it belong to it.
      `</span><span class="pal-g">${i && (shown[i - 1].tag ?? shown[i - 1].group) === (e.tag ?? e.group) ? '' : esc(e.tag ?? e.group)}</span><span class="pal-r">${value}</span></li>`
    );
  };
  const draw = () => {
    const q = input.value;
    if (q.trim()) {
      shown = rankEntries(entries, q, 40);
      if (!LOCAL && entries.length && (!shown.length || q.trim().split(/\s+/).length > 2)) shown.push(claudeEntry(q));
    } else {
      const recent = readRecent(kit.who()).map((r) => ({
        ...r,
        group: 'Recent',
        tag: 'Recent',
        href:
          (r.href.startsWith('#/board/') && entries.find((e) => samePath(e.href, r.href))?.href) ||
          withDays(r.href, kit.days()),
      }));
      const most = costMost(entries).map((e) => ({ ...e, tag: 'Costs most' }));
      shown = [...recent, ...most, ...entries.filter((e) => e.group === 'Places').slice(0, 4)];
    }
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.innerHTML = shown.map(row).join('');
    input.setAttribute('aria-activedescendant', shown.length ? `pal-o${active}` : '');
    live.textContent = q.trim() ? `${shown.length} ${shown.length === 1 ? 'result' : 'results'}` : '';
  };
  const move = (i) => {
    if (!shown.length) return;
    active = (i + shown.length) % shown.length;
    list.querySelectorAll('.pal-o').forEach((li) => {
      const on = Number(li.dataset.i) === active;
      li.classList.toggle('on', on);
      li.setAttribute('aria-selected', String(on));
    });
    input.setAttribute('aria-activedescendant', `pal-o${active}`);
    list.querySelector(`#pal-o${active}`)?.scrollIntoView({ block: 'nearest' });
  };
  const close = () => {
    if (dlg.open) dlg.close();
  };
  dlg.addEventListener('close', () => {
    const b = back;
    back = null;
    if (b?.isConnected) b.focus({ preventScroll: true });
  });
  const run = (e) => {
    if (!e) return;
    if (e.href) saveRecent(kit.who(), e);
    close();
    if (e.action === 'days') {
      saveDays(e.value);
      location.hash = withDays(location.hash || '#/home', e.value);
    } else if (e.action === 'theme') kit.setTheme(kit.shownDark() ? 'light' : 'dark');
    else if (e.action === 'why') kit.open(kit.claudeLink(kit.whyPrompt(kit.days())));
    else if (e.action === 'claude') kit.open(kit.claudeLink(e.prompt));
    else if (e.action === 'out') kit.signOut?.();
    else if (e.action === 'keys') setTimeout(() => kit.shortcuts?.(), 140);
    else if (e.href) location.hash = e.href;
  };
  input.addEventListener('input', () => {
    active = 0;
    draw();
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      move(active + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      move(active - 1);
    } else if (ev.key === 'Home' && ev.ctrlKey) {
      ev.preventDefault();
      move(0);
    } else if (ev.key === 'End' && ev.ctrlKey) {
      ev.preventDefault();
      move(shown.length - 1);
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      run(shown[active]);
    }
  });
  list.addEventListener('click', (ev) => {
    const li = ev.target.closest('.pal-o');
    if (li) run(shown[Number(li.dataset.i)]);
  });
  list.addEventListener('mousemove', (ev) => {
    const li = ev.target.closest('.pal-o');
    if (li && Number(li.dataset.i) !== active) move(Number(li.dataset.i));
  });
  dlg.querySelector('.pal-x').addEventListener('click', close);
  dlg.addEventListener('click', (ev) => {
    if (ev.target === dlg) close();
  });

  const open = async () => {
    if (dlg.open) {
      input.select();
      return;
    }
    back = document.activeElement;
    input.value = '';
    active = 0;
    entries = [];
    draw();
    dlg.classList.remove('out'); // the app's close() fades a dialog out with this class
    dlg.showModal();
    input.focus();
    const days = kit.days();
    entries = await load(days);
    if (dlg.open) draw();
  };
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key === 'k' || ev.key === 'K')) {
      ev.preventDefault();
      if (dlg.open) close();
      else open();
    }
  });
  document.addEventListener('click', (ev) => {
    if (ev.target.closest?.('[data-palette]')) {
      ev.preventDefault();
      open();
    }
  });
  return { open, close };
}
