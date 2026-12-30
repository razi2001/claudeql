// Team: the people, the teams, and the page of one team and of one person. Names that begin with pp are what these pages share.
// Nobody is ranked here and nobody is compared: two amounts a person, by name (web/split.mjs). Only one's own page says how it moved.
import { rangeWords, fmt, fmtExact, savedDays, staleNote, displayName, shortSkill, esc } from './compare.mjs';
import { inPeriod, linkQuery, periodParams, periodQuery, weekOf } from './period.mjs';
import { thingTable } from './rank.mjs';
import { filterBar, periodFilter, bindFilterBar, withQuery } from './filter-bar.mjs';
import { runsHref, latelyWords, latestHtml, whatRan } from './runs.mjs';
import { shortCampaign } from './graph-data.mjs';
import { headHtml } from './surfaces.mjs';
import { wireMenus, openMenu, closeMenu } from './menus.mjs';
import { thingHref } from './routes.mjs';
import { quoted } from './claude.mjs';
import { accountActions } from './actions.mjs';
import { splitOf, splitList, together, byName } from './split.mjs';
import { dollars, story, sinceWords } from './story.mjs';
import { weekBars, drawAround } from './week-bars.mjs';
import { plural, ago, u, $, $$, toast, act, blank, menu, ppConfirm, ppAsk } from './ui.mjs';
import { icon, avatar } from './icons.mjs';
import { api, ME, STORE, team, noInvite, namesHidden, machinesHref } from './api.mjs';
import { HIDDEN } from './names.mjs';
import { titled, render } from './pages.mjs';
import { FILTER, saveFilter } from './campaign-filter.mjs';
import { campaignRows } from './campaign-list.mjs';
import { AGENT_ACCESS, ppConnRow, ppFive, ppBindConns } from './machines.mjs';
import { HERE, HOW, byLink, invitePeople, backIn } from './invite.mjs';

const TEAM_EMOJI = ['🦊', '🐙', '🦉', '🐝', '🐳', '🦔', '🐢', '🦜', '🐼', '🦄', '🐧', '🦖'];

function emojiPicker(el, list, onPick) {
  el.onclick = (e) => {
    e.stopPropagation();
    if (el.getAttribute('aria-expanded') === 'true') return closeMenu({ focus: true });
    const pop = document.createElement('div');
    pop.className = 'pop emoji-pop';
    pop.innerHTML = list.map((x) => `<button type="button">${x}</button>`).join('');
    el.after(pop);
    pop.onclick = (ev) => {
      if (ev.target.tagName === 'BUTTON') onPick(ev.target.textContent);
    };
    openMenu(el, pop, { temp: true });
  };
}

function titleInput(el, save) {
  if (!el) return;
  const was = el.value;
  el.onkeydown = (e) => {
    if (e.key === 'Enter') el.blur();
    if (e.key === 'Escape') {
      el.value = was;
      el.blur();
    }
  };
  el.onblur = () => {
    if (el.value.trim() && el.value.trim() !== was) act(() => save(el.value.trim()))();
    else el.value = was;
  };
}

/**
 * "9 Dec" when the last day with usage is 2 or more days old, else '' (fresh, or no day at all). The words every page uses
 * for a quiet connection: the Team list, the person page, Settings, the setup list. day: YYYY-MM-DD.
 */
const quietSince = (day, now = new Date().toISOString().slice(0, 10)) => {
  if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return '';
  const gap = Math.round((Date.parse(`${now}T12:00:00Z`) - Date.parse(`${day.slice(0, 10)}T12:00:00Z`)) / 86400000);
  return gap >= 2 ? rangeWords(day.slice(0, 10), day.slice(0, 10)) : '';
};
/** The period the team pages show: the app's one period (?days= or ?week= in the address, else the one kept, else 30). */
const ppDays = () => savedDays(location.hash);
const WEEK_MS = 7 * 86400000;
export const ppRecent = (iso) => Boolean(iso) && Date.now() - Date.parse(iso) < WEEK_MS;
/** A person's Claude Code state: a dot tone and words. p: a row of /api/app/people. */
const ppState = (p) => {
  if (!p.connections)
    return { tone: '', words: p.joined || p.role === 'owner' ? 'Not connected' : 'Not signed in yet' };
  // One state from one day: the last day usage came in (the same day the stale note counts from).
  const q = quietSince(p.lastDay);
  if (q) return { tone: 'idle', words: `Connected · quiet since ${q}` };
  if (p.lastDay) return { tone: 'on', words: 'Connected · sending' };
  if (!p.lastSeen) return { tone: 'idle', words: 'Connected, not used yet' };
  return { tone: ppRecent(p.lastSeen) ? 'on' : 'idle', words: `Seen ${ago(p.lastSeen)}` };
};
/** A section title with an optional note and action on the right. title is text; note and right are HTML. */
const ppSec = (title, { note = '', right = '', id = '' } = {}) =>
  `<div class="sec pp-sec"><h2${id ? ` id="${esc(id)}"` : ''}>${esc(title)}</h2>${note ? `<span class="faint">${note}</span>` : ''}${right}</div>`;
/** The address's query: ?tab=, ?days=, ?manage=. */
const ppQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
/** Where "Check connections" goes: your own machines are in Settings, everyone's under Team. */
const ppConnHref = (mine) => (mine ? '#/settings/machines' : machinesHref());
/** "Data to 9 Dec", when nothing has come in since then. */
const ppStale = (world, days) => staleNote(world.lastDay, { href: ppConnHref(false), compact: true, period: days });
/**
 * The header of the team pages (surfaces.mjs headHtml): where you are, one line, then the period.
 * h: { path, says (HTML), tools and action (HTML, before and after the period), days (0: no period), lead, stale,
 * state, editable: the title is a field that renames }.
 */
const ppHead = ({
  path,
  says = '',
  tools = '',
  action = '',
  days = 0,
  lead = '',
  state = '',
  editable = false,
  stale = '',
}) => {
  const name = path[path.length - 1].label;
  return headHtml({
    path,
    saysHtml: says,
    leadHtml: lead,
    stateHtml: state,
    noteHtml: stale,
    titleHtml: editable
      ? `<input class="title-in" id="title" value="${esc(name)}" size="${Math.max(4, name.length)}" maxlength="40" aria-label="Name" title="Rename" autocomplete="off">`
      : '',
    toolsHtml: `${tools}${days ? filterBar([periodFilter(days)]) : ''}${action}`,
  });
};

/** The parts of Team: links, so each one has an address and Back works. Where names are hidden nobody's machines are listed. */
const PP_TABS = [
  ['people', 'People'],
  ['teams', 'Teams'],
  ['machines', 'Machines'],
];
const ppTabsHere = () => PP_TABS.filter(([id]) => id !== 'machines' || !namesHidden());
const ppTabs = (tab, days, counts) =>
  `<nav class="pp-seg" aria-label="Team">${ppTabsHere()
    .map(
      ([id, label]) =>
        `<a class="pp-seg-i${id === tab ? ' on' : ''}" href="#/team?tab=${id}${days ? `&amp;${linkQuery(days)}` : ''}"${id === tab ? ' aria-current="page"' : ''}>${label}${counts[id] ? `<span class="pp-tab-n num">${counts[id]}</span>` : ''}</a>`,
    )
    .join('')}${
    tab === 'teams'
      ? `<button type="button" class="icon-btn pp-tab-add" id="new-team" aria-label="New team" title="New team">${icon('plus')}</button>`
      : ''
  }</nav>`;

/** What one connection is, in words: a machine, every cloud routine, or one routine. c: a row of a person's connections. */
export const ppKind = (c) => (c.cloud ? 'Cloud routines' : c.routine ? 'Cloud routine' : 'Machine');
/** A connection's state: a dot tone and words. */
export const ppSeen = (c) =>
  c.fresh
    ? { tone: 'idle', words: 'No new session yet' }
    : !c.last_used_at
      ? { tone: '', words: 'Not connected yet' }
      : // Claude Code calls and the plugin never did: its cost comes in, and nothing else.
        !c.cloud && !c.routine && 'plugin_at' in c && !c.plugin_at
        ? { tone: 'bad', words: 'Plugin not running', fix: '#/welcome?step=1' }
        : {
            tone: Date.now() - Date.parse(c.last_used_at) < WEEK_MS ? 'on' : 'idle',
            words: `Seen ${ago(c.last_used_at)}`,
          };

// ---------- what they cost, by name ----------

/** People with what the world says of each in the period, A to Z: [{ ...person, own, runs, top }]. */
const ppSplit = (people, world) => {
  const used = new Map(world.things.filter((t) => t.kind === 'person').map((t) => [t.uid, t]));
  return people.map((p) => ({ ...p, ...splitOf(used.get(p.id)) })).sort(byName);
};
/**
 * People as rows of the list: the face, the name, their teams, and what is wrong when their figures may be missing. Who sends as they should
 * needs no word. teams: whether to say them.
 */
const ppRows = (list, days, { teams = true } = {}) =>
  list.map((p) => {
    const s = ppState(p);
    const names = teams ? p.teams.map((id) => team(id)?.name).filter(Boolean) : [];
    const look = s.tone === 'on' ? '' : `<span class="dot ${s.tone}"></span>${esc(s.words)}`;
    return {
      ...p,
      href: `#/person/${u(p.id)}?${linkQuery(days)}`,
      face: avatar(p.name),
      tag: p.id === ME.user.id ? 'You' : '',
      sub: [look, esc(names.join(', '))].filter(Boolean).join(' · '),
    };
  });
/** What Claude can be asked of these accounts, as the suggestions of the Claude line. */
const ppAsks = (what) => accountActions(what).map((a) => ({ text: a.label, prompt: a.prompt }));

/**
 * Team (#/team): People · Teams · Machines, under one period. What all of it costs stands on the usage and is not said again here: only what
 * people started themselves and what runs by itself.
 */
export async function peoplePage(main) {
  const days = ppDays();
  const q = ppQuery();
  const tab = ppTabsHere().some(([t]) => t === q.get('tab')) ? q.get('tab') : 'people';
  const mach = tab === 'machines';
  if (namesHidden()) return ppWho(main, tab);
  const [{ people }, world] = await Promise.all([api('/api/app/people'), STORE.worldOf(days)]);
  const list = ppSplit(people, world);
  const all = together(list);
  const alone = list.length === 1;
  main.ask = {
    about: 'your team',
    context: `${plural(list.length, 'person', 'people')}, ${fmtExact(all.own + all.runs, 'usd')} ${inPeriod(days)}`,
    suggestions: mach
      ? []
      : ppAsks({
          ...all,
          days,
          who: alone ? 'I' : 'my team',
          whose: alone ? 'on my account' : "on my team's accounts",
        }),
  };
  const head = `${ppHead({
    path: [{ label: 'Team' }],
    days: mach ? 0 : days,
    stale: mach ? '' : ppStale(world, days),
    tools: mach ? `<a class="btn small ghost" href="${ppConnHref(true)}">Your machines</a>` : '',
    action:
      (alone && tab === 'people') || noInvite()
        ? ''
        : `<button type="button" class="btn primary" id="pp-add">${icon('plus')}<span>Add people</span></button>`,
  })}
    ${ppTabs(tab, days, {
      people: list.length,
      teams: ME.teams.length,
      machines: list.reduce((a, p) => a + p.connections, 0),
    })}`;
  if (tab === 'teams') ppTeamsTab(main, head, list, days);
  else if (mach) await ppMachinesTab(main, head, list);
  else ppPeopleTab(main, head, list, all, days);
  bindFilterBar(main);
  ppBindTeam(main, people);
}
/** The buttons of Team, whatever is on it: a new team, an invite, a link. people: rows of /api/app/people. */
function ppBindTeam(main, people) {
  $$(main, '#new-team, [data-new-team]').forEach((b) => {
    b.onclick = ppNewTeam;
  });
  $$(main, '#pp-add, [data-invite]').forEach((b) => {
    b.onclick = () => invitePeople();
  });
  ppBindLinks(main, people);
  // #/team?invite=1 (search, the tree, the note, the Claude line): the page with the dialog open.
  if (ppQuery().get('invite')) {
    history.replaceState(history.state, '', withQuery(location.hash, { invite: '' }));
    invitePeople();
  }
}

/** Team where names are hidden: who is here and in which team, and what one may do about it. Not a figure, and no page of anybody but oneself. */
async function ppWho(main, tab) {
  const { people } = await api('/api/app/people');
  const list = [...people].sort(byName);
  const add = noInvite()
    ? ''
    : `<button type="button" class="btn primary" id="pp-add">${icon('plus')}<span>Add people</span></button>`;
  const person = (p) => {
    const isMe = p.id === ME.user.id;
    const name = `<b>${esc(p.name)}</b>`;
    const tags = [isMe ? 'You' : '', p.role === 'owner' ? 'Owner' : ''].filter(Boolean).join(', ');
    const waits = p.joined || p.role === 'owner' ? '' : `Not signed in yet${ppLinkBtn(p, 'New link', 'btn small')}`;
    const teams = p.teams.map((id) => team(id)?.name).filter(Boolean);
    return `<li data-who="${esc(p.id)}">${avatar(p.name)}<span class="grow ellipsis">${isMe ? `<a href="#/person/${u(p.id)}">${name}</a>` : name}${tags ? ` <span class="pp-tag">${tags}</span>` : ''}</span>
      <span class="pp-state ellipsis">${waits || esc(teams.join(', '))}</span>${ppMoreMenu({ person: p, teams: p.teams }, { isMe, canRemove: ME.user.role === 'owner' && !isMe && p.role !== 'owner' })}</li>`;
  };
  const oneTeam = (t) =>
    `<li><span class="pp-emo" aria-hidden="true">${esc(t.emoji)}</span><a class="grow ellipsis" href="#/team/${u(t.id)}"><b>${esc(t.name)}</b></a><span class="pp-state ellipsis">${esc(
      list
        .filter((p) => p.teams.includes(t.id))
        .map((p) => p.name)
        .join(', ') || 'Nobody yet',
    )}</span></li>`;
  const rows = tab === 'teams' ? [...ME.teams].sort(byName).map(oneTeam) : list.map(person);
  main.innerHTML = `${ppHead({ path: [{ label: 'Team' }], action: add })}
    ${ppTabs(tab, 0, { people: list.length, teams: ME.teams.length })}
    <p class="pp-hid">${HIDDEN} <a class="link" href="#/settings/privacy">Settings</a></p>
    ${
      rows.length
        ? `<ul class="pp-idle">${rows.join('')}</ul>`
        : blank('No teams yet', {
            icon: 'people',
            action: `<button type="button" class="btn" data-new-team>${icon('plus')}New team</button>`,
          })
    }`;
  for (const p of tab === 'teams' ? [] : list)
    ppBindMore($(main, `[data-who="${CSS.escape(p.id)}"]`), { id: p.id, d: { teams: p.teams, joined: p.joined }, p });
  ppBindTeam(main, people);
}

/** Makes a team from its name alone, and opens it. */
async function ppNewTeam() {
  const name = await ppAsk({ title: 'New team', ok: 'Create', max: 40 });
  if (!name) return;
  try {
    const { id } = await api('/api/app/teams', { name, emoji: TEAM_EMOJI[ME.teams.length % TEAM_EMOJI.length] });
    location.hash = `#/team/${id}`;
  } catch (x) {
    toast(x.message, true);
  }
}

/** From so many people on there is a field to find one. */
const PP_MANY = 8;
/** The People tab: everybody whose Claude Code is connected; then who has not started, which is the owner's to do. */
function ppPeopleTab(main, head, list, total, days) {
  const alone = list.length === 1;
  const idle = list.filter((p) => !p.connections && !(p.own + p.runs > 0));
  const rows = ppRows(
    list.filter((p) => !idle.includes(p)),
    days,
  );
  // A team of one: the invite first, then one's own row.
  const invite =
    alone && !noInvite()
      ? `<div class="pp-alone">${blank('Add your team', {
          icon: 'people',
          ...(ME.setup.here
            ? { text: HERE, action: `<a class="btn" href="${HOW()}" target="_blank" rel="noopener">How</a>` }
            : { action: `<button type="button" class="btn primary" data-invite>${icon('plus')}Add people</button>` }),
        })}</div>`
      : '';
  const lead =
    rows.length > PP_MANY
      ? '<input class="search" id="pp-find" type="search" placeholder="Find a person" aria-label="Find a person">'
      : '';
  const start = (p) =>
    p.id === ME.user.id
      ? `<a class="btn small" href="${ppConnHref(true)}">Connect</a>`
      : p.joined
        ? ''
        : ppLinkBtn(p, 'New link', 'btn small');
  main.innerHTML = `${head}${invite}
    ${rows.length ? `<div id="pp-people">${splitList(rows, { total, label: 'People', lead })}</div><p class="pp-none faint" hidden>Nobody by that name</p>` : ''}
    ${
      idle.length && (rows.length || !alone)
        ? `${ppSec('Not connected yet', { note: String(idle.length) })}
    <ul class="pp-idle">${idle
      .map((p) => {
        const s = ppState(p);
        return `<li>${avatar(p.name)}<a class="grow ellipsis" href="#/person/${u(p.id)}">${esc(p.name)}</a><span class="pp-state"><span class="dot ${s.tone}"></span>${esc(s.words)}</span>${start(p)}</li>`;
      })
      .join('')}</ul>`
        : ''
    }`;
  const find = $(main, '#pp-find');
  if (find)
    find.oninput = () => {
      const s = find.value.trim().toLowerCase();
      let n = 0;
      $$(main, '#pp-people li').forEach((li) => {
        li.hidden = Boolean(s) && !li.querySelector('.sp-n b').textContent.toLowerCase().includes(s);
        n += li.hidden ? 0 : 1;
      });
      $(main, '.pp-none').hidden = n > 0;
    };
}

/** The Teams tab: the same list, a team a row. Somebody can be in two teams, so the columns have no sum. */
function ppTeamsTab(main, head, list, days) {
  const rows = ME.teams
    .map((t) => {
      const mem = list.filter((p) => p.teams.includes(t.id));
      return {
        ...together(mem),
        id: t.id,
        name: t.name,
        href: `#/team/${u(t.id)}?${linkQuery(days)}`,
        face: `<span class="pp-emo" aria-hidden="true">${esc(t.emoji)}</span>`,
        sub: esc(mem.map((p) => p.name).join(', ') || 'Nobody yet'),
      };
    })
    .sort(byName);
  main.innerHTML = `${head}
    ${
      rows.length
        ? splitList(rows, { label: 'Teams' })
        : blank('No teams yet', {
            icon: 'people',
            action: `<button type="button" class="btn" data-new-team>${icon('plus')}New team</button>`,
          })
    }`;
}

/** The Machines tab: every connection in the workspace, the ones that need a look first. */
async function ppMachinesTab(main, head, list) {
  const owners = list.filter((p) => p.connections);
  const details = await Promise.all(owners.map((p) => api(`/api/app/people/${u(p.id)}`)));
  const all = details
    .flatMap((d) => d.connections.map((c) => ({ c, who: d.person })))
    .sort((a, b) => (Date.parse(b.c.last_used_at ?? 0) || 0) - (Date.parse(a.c.last_used_at ?? 0) || 0));
  const week = all.filter((x) => ppRecent(x.c.last_used_at));
  const quiet = all.filter((x) => x.c.last_used_at && !ppRecent(x.c.last_used_at));
  const never = all.filter((x) => !x.c.last_used_at);
  const group = (title, rows, tip = '') =>
    rows.length
      ? `${ppSec(title, { note: `<span class="num"${tip ? ` title="${esc(tip)}"` : ''}>${rows.length}</span>` })}${ppFive(
          rows.map((x) => ppConnRow(x.c, { who: x.who })),
          'pp-conns pp-list',
        )}`
      : '';
  main.innerHTML = `${head}
    ${all.length ? '' : `<div class="pp-empty">${blank('No machine connected yet', { tone: 'quiet', icon: 'monitor', action: `<a class="btn" href="${ppConnHref(true)}">Connect yours</a>` })}</div>`}
    ${group('Quiet 7+ days', quiet, 'Their data may be missing: check they still run Claude Code')}
    ${group('Sent data this week', week)}
    ${group('Not connected yet', never, 'Its token was made, and nothing called with it')}
    ${all.length ? `<p class="faint pp-aa">${AGENT_ACCESS}</p>` : ''}`;
  ppBindConns(main);
}

// ---------- a list of what they work with ----------

/** One list of things with their cost, or their calls: the biggest first, nothing compared. */
const ppThings = (rows, { kind, unit = 'usd', noun = null, label, nowLabel = 'Cost' }) =>
  thingTable(rows, { kind, unit, noun, top: 6, label, nameLabel: PP_KINDS[kind], nowLabel });
const PP_KINDS = { project: 'Project', routine: 'Routine', skill: 'Skill', server: 'MCP server' };
const ppThing =
  (kind, days, who = null) =>
  (x) => ({
    key: x.name ?? '',
    text: x.name || 'No project',
    name: esc(kind === 'skill' ? shortSkill(x.name).short : displayName(x.name || 'No project')),
    now: kind === 'server' ? x.uses : x.cost,
    before: null,
    href: x.name ? thingHref(kind, x.name, days, who) : '',
  });

/** Adds people to one team: who is here already, each with a button, or somebody new. others: who is not in it. */
function ppAddTo(t, others) {
  const d = document.createElement('dialog');
  d.className = 'ask pp-ask';
  d.setAttribute('aria-labelledby', 'at-t');
  const list = [...others].sort(byName);
  d.innerHTML = `<h3 id="at-t">Add people to ${esc(t.name)}</h3>
    ${list.length > PP_MANY ? '<input class="search" type="search" placeholder="Find a person" aria-label="Find a person">' : ''}
    ${
      list.length
        ? `<ul class="pp-pick">${list.map((p) => `<li>${avatar(p.name)}<span class="grow ellipsis">${esc(p.name)}</span><button type="button" class="btn small" data-id="${esc(p.id)}" aria-label="${esc(`Add ${p.name}`)}">Add</button></li>`).join('')}</ul>`
        : '<p class="pp-ask-s">Everybody here is in it already.</p>'
    }
    ${noInvite() ? '' : `<div class="pp-adder"><span class="grow">Not here yet?${byLink() ? '' : ' Add them to the team once they joined.'}</span><button type="button" class="btn small" data-new>Add somebody new</button></div>`}
    <div class="ask-actions"><button type="button" class="btn primary" data-x>Done</button></div>`;
  let made = false;
  d.addEventListener('close', () => {
    d.remove();
    if (made) render();
  });
  d.querySelector('[data-x]').onclick = () => d.close();
  $$(d, '[data-id]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api(`/api/app/teams/${u(t.id)}/members`, { userId: b.dataset.id });
        made = true;
        b.textContent = 'Added';
      } catch (e) {
        toast(e.message, true);
        b.disabled = false;
      }
    };
  });
  const fresh = d.querySelector('[data-new]');
  if (fresh)
    fresh.onclick = () => {
      d.close();
      invitePeople(undefined, t);
    };
  const find = d.querySelector('input');
  if (find)
    find.oninput = () => {
      const q = find.value.trim().toLowerCase();
      $$(d, '.pp-pick li').forEach((li, i) => {
        li.hidden = !list[i].name.toLowerCase().includes(q);
      });
    };
  document.body.append(d);
  d.showModal();
  (find ?? d.querySelector('[data-id], [data-new], [data-x]')).focus();
}

/** One team: its people as on Team, the projects they work in; then who is in it and the campaigns that reach it. */
export async function teamPage(main, id) {
  const days = ppDays();
  const hid = namesHidden(); // then it is who is in it, and nothing they did
  const [d, { people }, { campaigns }, use, world] = await Promise.all([
    api(`/api/app/teams/${u(id)}`),
    api('/api/app/people'),
    hid ? { campaigns: [] } : api('/api/app/campaigns?days=7'),
    hid ? { byProject: [] } : api(`/api/app/usage?${periodQuery(days)}&team=${u(id)}`),
    STORE.worldOf(days),
  ]);
  const t = d.team;
  // Drawn again after a change made in it: it stays open for the next one.
  const managing =
    document.getElementById('main')?.dataset.page === `team/${id}` && document.getElementById('pp-manage')?.open;
  const ids = new Set(d.members.map((m) => m.id));
  const others = people.filter((p) => !ids.has(p.id));
  titled(main, t.name);
  const reach = campaigns.filter((c) => c.active && (c.targets.everyone || c.targets.teams.includes(id)));
  const mem = ppSplit(
    people.filter((p) => ids.has(p.id)),
    world,
  );
  const all = together(mem);
  const projects = use.byProject.filter((x) => x.cost > 0).map(ppThing('project', days));
  const member = (p) => {
    const s = ppState(p);
    const name = hid
      ? `<span class="grow ellipsis">${esc(p.name)}</span>`
      : `<a class="grow ellipsis" href="#/person/${u(p.id)}">${esc(p.name)}</a>
      <span class="pp-state"><span class="dot ${s.tone}"></span>${esc(s.words)}</span>`;
    return `<li class="pp-mrow">${avatar(p.name)}${name}
      <button type="button" class="icon-btn" data-remove="${esc(p.id)}" aria-label="${esc(`Remove ${p.name} from ${t.name}`)}" title="Remove from the team">${icon('x')}</button></li>`;
  };
  const who = `the team ${quoted(t.name)}`;
  if (!hid)
    main.ask = {
      about: t.name,
      context: `${who}: ${plural(mem.length, 'person', 'people')}, ${fmtExact(all.own + all.runs, 'usd')} ${inPeriod(days)}`,
      suggestions: ppAsks({ ...all, days, who, whose: `on the accounts of ${who}` }),
    };
  // A team with nobody in it has nothing to say yet: only the way to add people.
  const empty = !mem.length;
  const drop = `<p class="pp-tdel"><button type="button" class="btn small ghost" id="delete">${icon('trash')}Delete team</button></p>`;
  // Who can let nobody in still puts in the team who is here.
  const canAdd = others.length > 0 || !noInvite();
  main.innerHTML = `${ppHead({
    path: [{ label: 'Team', href: '#/home/team' }, { label: t.name }],
    days: empty || hid ? 0 : days,
    editable: true,
    action:
      canAdd && !empty
        ? `<button type="button" class="btn primary" id="add-people">${icon('plus')}<span>Add people</span></button>`
        : '',
    lead: `<button type="button" class="emoji-btn pp-avatar-emo" id="emoji" data-dl="start" title="Change icon" aria-label="Change the team's icon">${esc(t.emoji)}</button>`,
    stale: empty || hid ? '' : ppStale(world, days),
  })}
    ${
      empty
        ? `${blank('Nobody yet', { icon: 'people', action: canAdd ? `<button type="button" class="btn primary" id="add-people">${icon('plus')}Add people</button>` : '' })}${drop}`
        : hid
          ? `<ul class="pp-mlist pp-first">${mem.map(member).join('')}</ul>${drop}`
          : `<div class="pp-first">${splitList(ppRows(mem, days, { teams: false }), { total: all, label: `The people of ${t.name}` })}</div>
    ${projects.length ? `${ppSec('Works in')}${ppThings(projects, { kind: 'project', label: `${t.name}: cost per project` })}` : ''}
    <details class="pp-manage" id="pp-manage"${ppQuery().get('manage') || managing ? ' open' : ''}><summary><b>Manage</b>${icon('chevron')}</summary>
    <div class="pp-mgrid">
      <section class="pp-mbox"><h3 class="pp-h3">People <span class="faint">${mem.length}</span></h3>
        <ul class="pp-mlist">${mem.map(member).join('')}</ul></section>
      <section class="pp-mbox"><h3 class="pp-h3">Campaigns that reach it <span class="faint">${reach.length}</span></h3>
        <div class="pp-chips">${reach.map((c) => `<a class="cchip" href="#/c/${u(c.id)}" title="${esc(c.name)}"><span class="dot on"></span>${esc(shortCampaign(c.name))}</a>`).join('') || `<p class="faint pp-pad">None is on. <a href="#/new">Ask its agents</a></p>`}</div></section>
    </div>
    <section class="pp-danger"><div class="grow"><b>Delete this team</b></div><button type="button" class="btn bad" id="delete">${icon('trash')}Delete team</button></section>
    </details>`
    }`;
  bindFilterBar(main);
  titleInput($(main, '#title'), (name) => api(`/api/app/teams/${u(id)}`, { name }));
  emojiPicker(
    $(main, '#emoji'),
    TEAM_EMOJI,
    act((emoji) => api(`/api/app/teams/${u(id)}`, { emoji })),
  );
  $$(main, '[data-remove]').forEach((x) => {
    x.onclick = act(() => api(`/api/app/teams/${u(id)}/members`, { userId: x.dataset.remove, add: false }));
  });
  const add = $(main, '#add-people');
  if (add) add.onclick = () => ppAddTo(t, others);
  // #/team/<id>?add=1 (the note of the team): the page with the dialog open.
  if (ppQuery().get('add')) {
    history.replaceState(history.state, '', withQuery(location.hash, { add: '' }));
    if (canAdd) ppAddTo(t, others);
  }
  $(main, '#delete').onclick = async () => {
    if (
      !(await ppConfirm({
        title: `Delete ${esc(t.name)}?`,
        text: `${plural(d.members.length, 'person', 'people')} leave the team and stay in the workspace. This cannot be undone.`,
        ok: 'Delete team',
      }))
    )
      return;
    try {
      await api(`/api/app/teams/${u(id)}/delete`, {});
    } catch (e) {
      toast(e.message, true);
      return;
    }
    if (FILTER.team === id) {
      FILTER.team = undefined;
      saveFilter();
    }
    toast('Team deleted');
    location.replace('#/team?tab=teams');
  };
}

// ---------- one person ----------

/** The sum of a person, and on the reader's own page how it moved and because of what (told: story()): of somebody else that is not said. Its two parts stand over the weeks. */
export function ppFigures(cost, told, days) {
  const [moved, plain] = told?.line ?? [];
  const c = told?.cause;
  const why = !c
    ? ''
    : `<p class="pp-why num"><a href="${esc(thingHref(c.kind, c.name, days))}" title="${esc(c.name)}"><b>${esc(c.label)}</b></a><span><b>${esc(c.first)}</b>${c.words ? `${c.first ? ', ' : ''}${esc(c.words)}` : ''}</span></p>`;
  return `<div class="pp-fig${told?.bars ? ' own' : ''}"><p class="pp-sum num" title="${esc(fmtExact(cost, 'usd'))}">${cost > 0 ? fmt(cost, 'usd') : '$0'}</p>
    ${moved || plain ? `<p class="pp-moved num">${moved ? `<b>${esc(moved)}</b> ` : ''}${esc(plain)}</p>` : ''}${why}</div>`;
}

/** The latest sessions of a person, as on Details. */
const ppSessions = ({ runs, summary, total }, id, days) =>
  latestHtml(
    'Latest sessions',
    `<a class="xi-all" href="${esc(runsHref({ person: id, days }))}">All ${fmtExact(summary?.sessions ?? total)}</a>`,
    runs.map((r) => ({
      r,
      what: whatRan(r),
      by: [displayName(r.project), latelyWords(r.start), fmt(r.minutes, 'minutes')],
    })),
  );

/**
 * One person, their data only: the sum and its two parts, where it goes, their latest sessions and the campaigns that ask them. How it moved is said
 * to themselves alone. Machines, agent access and routines are configuration: they live in Settings > Machines.
 */
export async function personPage(main, id) {
  const isMe = id === ME.user.id;
  // A link with ?manage: your own machines are in Settings; on someone else's page there is nothing to manage, so the flag goes.
  if (ppQuery().get('manage')) {
    if (isMe) {
      location.replace('#/settings/machines');
      return;
    }
    history.replaceState(history.state, '', ppWithout(location.hash, 'manage'));
  }
  const days = ppDays();
  const q = new URLSearchParams({ ...periodParams(days), person: id });
  const [d, rel, use, ran, { routines }, world, weeks] = await Promise.all([
    api(`/api/app/people/${u(id)}`),
    api(`/api/app/related?${q}`),
    api(`/api/app/usage?${q}`),
    api(`/api/app/runs?${q}&limit=5`),
    api(`/api/app/routines?${q}`),
    STORE.worldOf(days),
    STORE.weeksOf(days).catch(() => null),
  ]);
  const p = d.person;
  titled(main, p.name);
  const machines = d.connections.filter((c) => !c.routine && !c.cloud);
  const first = p.name.split(' ')[0];
  const thing = world.things.find((t) => t.kind === 'person' && t.uid === id) ?? null;
  const split = splitOf(thing);
  const cost = split.own + split.runs;
  const had = cost > 0 || use.totals.sessions > 0;
  const week = weekOf(days);
  const told = story(
    { kind: 'person', name: p.name, uid: id },
    { world, weeks, week, days: week ? null : days, me: ME.user.id },
  );
  const bars = weekBars(told.bars, { size: 'page' });
  const myTeams = ME.teams.filter((t) => d.teams.includes(t.id));
  // One state from one day, as on Team (ppState), and only when something is wrong. Their teams stand beside the name.
  const st = ppState({ ...p, connections: machines.length, joined: d.joined });
  const says =
    st.tone === 'on' || (!machines.length && !had)
      ? ''
      : `<span class="dot ${st.tone}"></span> ${esc(st.words)}${isMe ? ' · <a href="#/settings/machines">Check connections</a>' : ''}`;
  const state = [
    p.role === 'owner' ? '<span class="pp-tag">Owner</span>' : '',
    myTeams.length
      ? `<span class="pp-tag pp-of">${myTeams.map((t) => `<a href="#/team/${u(t.id)}">${esc(t.name)}</a>`).join(', ')}</span>`
      : '',
  ];
  const tabs = [
    ['project', 'Projects', use.byProject.filter((x) => x.cost > 0)],
    ['routine', 'Routines', routines.map((r) => ({ name: r.name, cost: r.now?.cost ?? 0 })).filter((x) => x.cost > 0)],
    ['skill', 'Skills', use.skills.filter((x) => x.cost > 0)],
    ['server', 'MCP servers', use.mcps.filter((x) => x.uses > 0)],
  ].filter(([, , rows]) => rows.length);
  const where = tabs.length
    ? `<section class="pp-where">
    <div class="xi-tabs pp-wtabs" role="tablist" aria-label="Where it goes">${tabs.map(([k, label, rows], i) => `<button type="button" role="tab" id="pw-t-${k}" aria-controls="pw-${k}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${label} <span class="num">${rows.length}</span></button>`).join('')}</div>
    ${tabs
      .map(
        ([k, label, rows], i) =>
          `<div role="tabpanel" id="pw-${k}" aria-labelledby="pw-t-${k}"${i ? ' hidden' : ''}>${ppThings(
            rows.map(ppThing(k, days, id)),
            {
              kind: k,
              label: `${p.name}: ${label}`,
              ...(k === 'server' ? { unit: 'count', noun: ['call', 'calls'], nowLabel: 'Calls' } : {}),
            },
          )}</div>`,
      )
      .join('')}</section>`
    : '';
  // The owner removes anyone but themselves and other owners.
  const canRemove = ME.user.role === 'owner' && !isMe && p.role !== 'owner';
  const since = isMe && split.top ? sinceWords({ kind: 'routine', name: split.top.name }, { weeks, week }) : '';
  main.ask = {
    about: isMe ? 'your usage' : p.name,
    context: `${p.name}: ${fmtExact(cost, 'usd')} ${inPeriod(days)}`,
    suggestions: ppAsks({
      ...split,
      since,
      days,
      who: isMe ? 'I' : quoted(p.name),
      whose: isMe ? 'on my account' : `on the account of ${quoted(p.name)}`,
    }),
  };
  // Without Clerk the name says who somebody is: it is theirs and the owner's to change.
  const renames = isMe || ME.user.role === 'owner' || ME.account.signIn !== 'link';
  // One went to another week by its bar: the bars that are the same stay where they are.
  drawAround(
    main,
    `${ppHead({
      path: [
        { label: 'Team', href: '#/home/team' },
        ...myTeams.slice(0, 1).map((t) => ({ label: t.name, href: `#/home/team/${u(t.id)}` })), // the one they stand under in the graph
        { label: p.name },
      ],
      days,
      editable: renames,
      lead: avatar(p.name),
      state: state.filter(Boolean).join(' '),
      says,
      action: ppMoreMenu(d, { isMe, canRemove }),
    })}
    ${
      had || bars
        ? `${ppFigures(cost, isMe ? told : null, days)}${bars}
    ${had ? `<div class="pp-two">${where}${ran.runs.length ? ppSessions(ran, id, days) : ''}</div>` : ''}`
        : `<div class="pp-empty">${blank(
            machines.length
              ? 'No usage in this period'
              : isMe
                ? 'Connect your Claude Code'
                : `${esc(first)} has not connected Claude Code yet`,
            {
              tone: 'quiet',
              icon: 'monitor',
              action: isMe
                ? `<a class="btn${machines.length ? '' : ' primary'}" href="${ppConnHref(true)}">${machines.length ? 'Check machines' : 'Connect'}</a>`
                : d.joined
                  ? ''
                  : ppLinkBtn(p, 'New sign-in link', 'btn'),
            },
          )}</div>`
    }
    ${
      rel.campaigns.length
        ? `${ppSec(`Asking ${isMe ? 'your agents' : `${first}'s agents`}`, { note: `<span class="num">${rel.campaigns.length}</span>` })}
    <div class="pp-camps">${campaignRows(rel.campaigns, (c) => (c.lastData ? `last data ${ago(c.lastData)}` : 'no data yet'))}</div>`
        : ''
    }`,
  );
  bindFilterBar(main);
  bindTabs($(main, '.pp-wtabs'));
  titleInput($(main, '#title'), (name) => api(`/api/app/people/${u(id)}`, { name }));
  ppBindMore(main, { id, d, p });
}

/**
 * A row of tabs (role=tab buttons, each aria-controls its panel): a click or the arrows show one panel and hide the
 * others; only the selected tab is in the Tab order.
 */
function bindTabs(list) {
  if (!list) return;
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const pick = (t, focus = false) => {
    tabs.forEach((x) => {
      const on = x === t;
      x.setAttribute('aria-selected', String(on));
      x.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(x.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => pick(t);
    t.onkeydown = (e) => {
      const j =
        e.key === 'ArrowRight'
          ? i + 1
          : e.key === 'ArrowLeft'
            ? i - 1
            : e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? tabs.length - 1
                : null;
      if (j == null) return;
      e.preventDefault();
      pick(tabs[(j + tabs.length) % tabs.length], true);
    };
  });
}

/** The address without one query key. */
const ppWithout = (hash, key) => {
  const [path, qs = ''] = String(hash).split('?');
  const q = new URLSearchParams(qs);
  q.delete(key);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
};

/** Without Clerk the owner makes the link that lets a person in, and a new one when it was lost (web/signin-link.mjs). */
const ppLinkBtn = (p, words, cls = '') =>
  ME.account.signIn === 'link' && ME.user.role === 'owner'
    ? `<button type="button"${cls ? ` class="${cls}"` : ''} data-link="${esc(p.id)}">${words}</button>`
    : '';
/** people: rows of /api/app/people, which say who has signed in (joined). */
const ppBindLinks = (main, people) =>
  $$(main, '[data-link]').forEach((b) => {
    b.onclick = async () => (await import('./signin-link.mjs')).newLink(people.find((p) => p.id === b.dataset.link));
  });

/** The "…" of a person's head: their teams (a click adds or removes), your machines on your own page, and for the owner a new link and Remove. */
function ppMoreMenu(d, { isMe, canRemove }) {
  return menu(
    icon('dots'),
    [
      ...ME.teams.map(
        (t) =>
          `<button type="button" data-team="${esc(t.id)}"><span class="cb${d.teams.includes(t.id) ? ' on' : ''}">${icon('check')}</span>${esc(t.emoji)} ${esc(t.name)}</button>`,
      ),
      ME.teams.length ? '' : '<a href="#/team?tab=teams">Make a team</a>',
      isMe ? `<a href="${ppConnHref(true)}">Machines and routines</a>` : '',
      isMe || namesHidden() ? '' : ppLinkBtn(d.person, 'New sign-in link'), // a new link would open what they did
      canRemove ? '<button type="button" class="bad" data-remove-person>Remove from workspace</button>' : '',
    ].join(''),
    'small ghost',
  );
}
/** Binds the items of the "…" menu (menus.mjs opens it). */
function ppBindMore(main, { id, d, p }) {
  wireMenus(main);
  $$(main, '[data-team]').forEach((x) => {
    x.onclick = act(() =>
      api(`/api/app/teams/${u(x.dataset.team)}/members`, { userId: id, add: !d.teams.includes(x.dataset.team) }),
    );
  });
  const rm = $(main, '[data-remove-person]');
  if (rm) rm.onclick = () => ppRemove(p);
  ppBindLinks(main, [{ ...p, joined: d.joined }]);
}

/** The owner removes a person, after a confirmation that says what goes with them. */
async function ppRemove(p) {
  if (
    !(await ppConfirm({
      title: `Remove ${esc(p.name)}?`,
      text: `They are signed out. Their machines stop sending, and their usage, answers and team places are deleted. This cannot be undone.${backIn(ME.workspace.domains)}`,
      ok: 'Remove',
    }))
  )
    return;
  try {
    await api(`/api/app/people/${u(p.id)}/remove`, {});
  } catch (e) {
    toast(e.message, true);
    return;
  }
  ME.people = ME.people.filter((x) => x.id !== p.id);
  toast(`${p.name} removed`);
  location.replace('#/team');
}
