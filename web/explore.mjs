// What Home says about lists and things:
//   listActions(...)     what to do about a whole list (a question for Claude, a campaign, a view);
//   thingPage(...)       the page of one thing (a project, a skill, a server, a model, a routine, a person), inside Home.
// Plain functions over the helpers web/pages.mjs hands in (h). The pure parts are exported for test/explore.test.mjs.
import { thingHref, exploreHref } from './routes.mjs';
import * as C from './compare.mjs';
import {
  cameFrom,
  inPeriod,
  periodBefore,
  periodParams,
  periodQuery,
  linkQuery,
  linkParams,
  weekOf,
} from './period.mjs';
import { evolutionIn, thingTable } from './rank.mjs';
import { timeSpec } from './chart.mjs';
import { runsHref, latelyWords, latestHtml, whatRan } from './runs.mjs';
import { claudeHref, quoted, CLAUDE_MARK } from './claude.mjs';
import { accountActions, lensAction, thingAction, peopleAction } from './actions.mjs';
import { splitOf } from './split.mjs';
import { askAgentsHref } from './newcampaign.mjs';
import { wireMenus } from './menus.mjs';
import { story } from './story.mjs';
import { drawAround, weekBars } from './week-bars.mjs';
import { hrefOf, withoutWords, KINDS } from './world.mjs';
import { onlyOf } from './store.mjs';
import { showName } from './show.mjs';

const { fmt, fmtExact, savedDays, esc: escH, plural, shortSkill, modelName, displayName } = C;

/**
 * What each list reads and says. measures[0] is the one it opens with (the drops and
 * the sheet use it too): cost for projects, skills and models; calls for servers.
 */
export const RANKED = {
  projects: {
    label: 'Projects',
    kind: 'projects',
    thing: 'project',
    one: 'project',
    many: 'projects',
    by: 'project',
    preset: 'project',
    measures: [
      { id: 'cost', label: 'Cost', unit: 'usd', upIs: 'bad' },
      { id: 'minutes', label: 'Active time', unit: 'minutes', upIs: 'none' },
      { id: 'sessions', label: 'Sessions', unit: 'count', upIs: 'none', noun: 'sessions' },
    ],
  },
  skills: {
    label: 'Skills',
    kind: 'skills',
    thing: 'skill',
    one: 'skill',
    many: 'skills',
    by: 'skill',
    preset: 'skill',
    measures: [
      { id: 'cost', label: 'Cost', unit: 'usd', upIs: 'bad' },
      { id: 'uses', label: 'Uses', unit: 'count', upIs: 'none', noun: 'uses' },
      { id: 'seconds', label: 'Time', unit: 'seconds', upIs: 'none' },
    ],
  },
  servers: {
    label: 'MCP servers',
    kind: 'mcp',
    thing: 'server',
    one: 'MCP server',
    many: 'MCP servers',
    by: 'mcp',
    preset: 'mcp',
    measures: [{ id: 'uses', label: 'Calls', unit: 'count', upIs: 'none', noun: 'calls' }],
  },
  models: {
    label: 'Models',
    kind: 'models',
    thing: 'model',
    one: 'model',
    many: 'models',
    by: 'model',
    preset: 'model',
    measures: [
      { id: 'cost', label: 'Cost', unit: 'usd', upIs: 'bad' },
      { id: 'tokens', label: 'Tokens', unit: 'tokens', upIs: 'bad' },
    ],
  },
  routines: {
    label: 'Routines',
    kind: 'routines',
    thing: 'routine',
    one: 'routine',
    many: 'routines',
    by: 'routine',
    preset: 'routine',
    measures: [
      { id: 'cost', label: 'Cost', unit: 'usd', upIs: 'bad' },
      { id: 'runs', label: 'Runs', unit: 'count', upIs: 'none', noun: 'runs' },
      { id: 'minutes', label: 'Active time', unit: 'minutes', upIs: 'none' },
    ],
  },
};

/**
 * What to do about a whole list, or null for a kind with no list of its own:
 * { act: { label, prompt } or null, collect, review: { label, prompt }, board: { label, prompt }, viewHref, campaignHref }.
 * kind: a kind of web/world.mjs; m: the measure (null: the first); project: only what ran in it; rows: [{ text, now, before }].
 */
export function listActions(kind, { m = null, now = 0, before = null, days = 30, rows = [], project = null } = {}) {
  const at = project ? ` in the project ${quoted(project)}` : '';
  if (kind === 'person') {
    const act = peopleAction({ who: `My team${at}`, now, before, days }); // who spends most is not the question
    return { act, collect: null, review: null, board: null, viewHref: '', campaignHref: '' };
  }
  const L = Object.values(RANKED).find((x) => x.thing === kind);
  if (!L) return null;
  const M = L.measures.find((x) => x.id === m) ?? L.measures[0];
  const by = M.label.toLowerCase();
  const ql = `SHOW ${M.id} BY ${L.by}${project ? ` WHERE project = "${qlName(project)}"` : ''} TOP 10`;
  return {
    act: now > 0 || before > 0 ? lensAction({ ...L, many: `${L.many}${at}` }, M, { now, before, days, rows }) : null,
    collect: {
      label: 'Let Claude collect this for you',
      prompt: `/claudeql:campaign Watch every ${L.one}${at}: measure tokens and time per task, and ask the agent what slowed it down`,
    },
    review: {
      label: `Review each ${L.one}`,
      prompt: `/claudeql:review Review my ${L.many}${at} by ${by} ${inPeriod(days)}, against ${periodBefore(days)}: which to cut, fix or use more, and what each change saves in dollars.`,
    },
    board: {
      label: 'Ask Claude for a view of it',
      prompt: `/claudeql:board A view of ${L.many}${at} by ${by} ${inPeriod(days)}, against ${periodBefore(days)} (${ql})`,
    },
    viewHref: `#/vnew?ql=${encodeURIComponent(ql)}`,
    campaignHref: `#/new?from=${L.preset}`,
  };
}

/**
 * A thing, per kind: its word, the field of a SHOW line that picks it, what is counted of it first, and how its sessions are picked ('': they
 * do not say it).
 */
export const THING_KINDS = {
  skill: { label: 'Skill', field: 'skill', measure: 'cost', runs: 'skill' },
  project: { label: 'Project', field: 'project', measure: 'cost', runs: 'project' },
  server: { label: 'MCP server', field: 'mcp', measure: 'uses', runs: '' },
  model: { label: 'Model', field: 'model', measure: 'cost', runs: '' },
  routine: { label: 'Routine', field: 'routine', measure: 'cost', runs: 'routine' },
  person: { label: 'Person', field: 'person', measure: 'cost', runs: 'person' },
};
/** The kind of an address; an unknown one is a skill. */
export const kindOf = (k) => (THING_KINDS[k] ? k : 'skill');

/** A name for a SHOW line: quotes and backslashes cannot end it. */
export const qlName = showName;

/**
 * The rows of a SHOW line split by `key`, each with its value in the period before: [{ key, now, before }]. Rows that had
 * something before and nothing now are kept (now 0), so a total before is whole. data: a /api/app/query answer or null.
 */
export function splitRows(data, key, measure) {
  const was = new Map((data?.before?.rows ?? []).map((r) => [r[key], Number(r[measure]) || 0]));
  const rows = (data?.rows ?? []).map((r) => ({
    key: r[key],
    now: Number(r[measure]) || 0,
    before: was.get(r[key]) ?? 0,
    ...(measure === 'cost' && r.priced === false && !(Number(r.cost) > 0) ? { priced: false } : {}),
  }));
  for (const [k, v] of was) if (!rows.some((r) => r.key === k)) rows.push({ key: k, now: 0, before: v });
  return rows;
}
/** The totals of split rows: { now, before }. */
export const totalOf = (rows) => ({
  now: rows.reduce((a, r) => a + r.now, 0),
  before: rows.reduce((a, r) => a + r.before, 0),
});
/** How many rows a table shows (something now): the count on a tab. */
export const countOf = (rows) => rows.filter((r) => r.now > 0 || r.ran || r.priced === false).length;

/** What stands in a project, and where a thing is: the lists of a page, always in this order. what: the field of a SHOW line. */
const INSIDE = {
  project: ['routine', 'skill', 'server', 'model'],
  skill: ['project', 'model'],
  routine: ['project', 'model'],
  model: ['project', 'skill', 'person'],
  server: ['project', 'person'],
  person: ['project', 'routine', 'skill', 'model'],
};
/** Where a row of the world counts how often a thing was used or ran. */
const USES = { skill: ['uses', 'use'], routine: ['runs', 'run'] };

const cap = (w) => w[0].toUpperCase() + w.slice(1);
/** The most answers a page lists. */
const SAID_MOST = 200;
/** How many sessions a page shows. */
const LATEST = 5;

export function explorePages(h) {
  const { api, $, $$ } = h;
  const esc = h.esc ?? escH;
  const icon = h.icon ?? (() => '');
  const query = () => location.hash.split('?')[1] ?? '';
  // alone: the page of a model is about its own row; its requests that cost more have a row, and a page, of their own.
  const show = (ql, days, who = null) =>
    onlyOf(api, who)('/api/app/query', { ql, ...periodParams(days), alone: true }).catch(() => null);
  const people = () => h.people?.() ?? [];

  // ---------- the lines over the weeks ----------

  /** The sum and what moved it, word for word as the note has them (story.mjs). */
  const linesHtml = (s, { text, exact, line, facts, hrefTo }) => {
    const [ink, plain] = line ?? s.line;
    const c = s.cause;
    const own = s.own ? `<p class="xi-c">${esc(s.own)}</p>` : '';
    const cause = c
      ? `<p class="xi-c"><span><a href="${esc(hrefTo(c))}"><b>${esc([c.label, c.first].filter(Boolean).join(' '))}</b></a>${c.words ? `${c.first ? ', ' : ' '}${esc(c.words)}` : ''}</span></p>`
      : '';
    const more = [s.connected, facts].filter(Boolean).map((x) => `<p class="xi-f">${esc(x)}</p>`);
    const [, n, noun] = /^(\S*\d\S*)( \D.*)$/.exec(text) ?? [null, text, ''];
    return `<div class="xi-sum"><p class="xi-n num" title="${esc(exact ?? '')}">${esc(n)}${noun ? `<small>${esc(noun)}</small>` : ''}</p>
      <p class="xi-w num">${ink ? `<b>${esc(ink)}</b> ` : ''}${esc(plain)}</p>${own}${cause}${more.join('')}</div>`;
  };
  /** Its button and the rest behind three dots. */
  const actsHtml = (ask, menu) =>
    `<div class="xi-acts">${ask ? `<a class="btn" href="${esc(ask)}">Ask its agents</a>` : ''}<span class="dl"><button type="button" class="btn ghost xi-more" data-dl="end" aria-label="More" title="More">${icon('dots')}</button><span class="pop dl-pop dl-menu">${menu}</span></span></div>`;

  // ---------- the lists ----------

  /** The names of the things of a kind that two plugins have. */
  const twinsOf = (list) => {
    const seen = new Set();
    return new Set(list.map((n) => shortSkill(n).short).filter((s) => seen.has(s) || !seen.add(s)));
  };
  const nameHtml = (kind, name, twins) => {
    if (kind !== 'skill')
      return esc(kind === 'model' ? modelName(name) : kind === 'project' ? displayName(name) : name);
    const { short, plugin } = shortSkill(name);
    return `${esc(short)}${plugin && twins.has(short) ? ` <span class="tag-faint">${esc(plugin)}</span>` : ''}`;
  };
  /** One list: of what is in a project, or of the projects a thing is in, as the world knows them: with their weeks and what moved. */
  function fromWorld(world, weeks, of, { kind, name, project, days, unit, failed, who = null }) {
    const at = (p) => world.index.get(p);
    if (failed) return failedIn(world, of, { kind, name, project, days, who });
    const tell = evolutionIn({ world, weeks, project: of === 'project' ? null : name, period: days });
    const row = (t, [now = 0, before = 0, , , , , runs = 0] = [], more) =>
      now > 0 || before > 0 || runs > 0 || (t.priced === false && of !== 'project')
        ? [
            {
              text: t.name,
              now,
              ran: runs > 0 && !(now > 0),
              ...(t.priced === false ? { priced: false } : {}),
              ...more(),
            },
          ]
        : [];
    if (of !== 'project')
      return world.byKind[of].flatMap((t) =>
        t.in?.[at(name)]
          ? row(t, t.in[at(name)], () => ({
              ...tell(of, t.name),
              href: hrefOf({ at: 'thing', kind: of, name: t.name, project: name, days, show: 'cost', who }),
            }))
          : [],
      );
    const t = world.byKind[kind].find((x) => (kind === 'person' ? x.uid : x.name) === name);
    return world.byKind.project.flatMap((p) => {
      const here = t?.in?.[at(p.name)];
      if (!here || (project && p.name !== project)) return [];
      // Its weeks in that project; what lasts is said over the list already.
      const more = () => ({
        ...evolutionIn({ world, weeks, project: p.name, period: days })(kind, t.name),
        since: '',
        href: hrefOf({ at: 'thing', kind, name, project: p.name, days, show: 'cost', who }),
      });
      return row(p, here, unit === 'usd' ? more : () => ({ href: more().href, bars: more().bars }));
    });
  }
  /** The same list of who came through the failed calls: how many each had, without weeks. */
  function failedIn(world, of, { kind, name, project, days, who }) {
    const things = of === 'project' ? world.byKind.project : world.byKind[of];
    const mine = of === 'project' && world.byKind[kind].find((x) => (kind === 'person' ? x.uid : x.name) === name);
    return things.flatMap((t) => {
      if (of === 'project' && project && t.name !== project) return [];
      const [, , now = 0] =
        (of === 'project' ? mine?.in?.[world.index.get(t.name)] : t.in?.[world.index.get(name)]) ?? [];
      const to = of === 'project' ? { kind, name, project: t.name } : { kind: of, name: t.name, project: name };
      return now > 0 ? [{ text: t.name, now, href: hrefOf({ at: 'thing', ...to, days, show: 'failures', who }) }] : [];
    });
  }
  /** One list the world does not have, such as the models of a skill: names and amounts. data: a SHOW line's answer. */
  function fromQuery(data, of, measure, { days, project, who }) {
    return splitRows(data, THING_KINDS[of].field, measure)
      .filter((r) => r.key && (r.now > 0 || r.priced === false))
      .map((r) => {
        // A person is met by who they are.
        const id = of === 'person' ? people().find((x) => x.name === r.key)?.id : r.key;
        return {
          ...r,
          text: String(r.key),
          href: id ? hrefOf({ at: 'thing', kind: of, name: id, project, days, show: 'cost', who }) : '',
        };
      });
  }
  const panesHtml = (panes, on) => {
    if (!panes.length) return '';
    const mine = panes.find((p) => p.of === on) ?? panes.find((p) => p.html) ?? panes[0];
    const tabs =
      panes.length > 1
        ? `<div class="xi-tabs" role="tablist" aria-label="What is in it">${panes
            .map(
              (p) =>
                `<button type="button" role="tab" id="xi-t-${p.of}" aria-controls="xi-p-${p.of}" aria-selected="${p === mine}" tabindex="${p === mine ? 0 : -1}">${esc(p.title)}<span class="num">${p.n ?? ''}</span></button>`,
            )
            .join('')}</div>`
        : '';
    return `<section class="xi-inside">${tabs}${panes
      .map(
        (p) =>
          `<div class="xi-pane"${tabs ? ` role="tabpanel" id="xi-p-${p.of}" aria-labelledby="xi-t-${p.of}"` : ''}${p === mine ? '' : ' hidden'}>${p.html}</div>`,
      )
      .join('')}</section>`;
  };

  // ---------- the sessions and the answers ----------

  /** The latest sessions of a thing, as rows that open one session: what ran, who, when and how long, cost. */
  const runsHtml = (d, K, name, days, project = null, failed = false, who = null) => {
    const link = (words) =>
      `<a class="xi-all" href="${esc(runsHref({ ...(project ? { project } : {}), ...(who ? { person: who } : {}), [K.runs]: name, days }))}">${words}</a>`;
    const all = failed ? link('All sessions') : link(`All ${esc(fmtExact(d.summary?.sessions ?? d.total))}`);
    const last = d.runs.slice(0, LATEST);
    // What tells them apart: what ran, or where, or when.
    const inOne = !['project', 'person'].includes(K.runs) && last.every((r) => r.project === last[0].project);
    return latestHtml(
      failed ? 'Sessions with failed calls' : 'Latest sessions',
      all,
      last.map((r) => {
        const when = latelyWords(r.start);
        const what = inOne ? cap(when) : ['project', 'person'].includes(K.runs) ? whatRan(r) : displayName(r.project);
        const by = [
          K.runs === 'person' ? displayName(r.project) : r.person?.name,
          inOne ? '' : when,
          fmt(r.minutes, 'minutes'),
        ];
        return { r, what, by, failed };
      }),
    );
  };
  /** The room of the sessions while they come. */
  const runsWait = `<section class="xi-sec" aria-hidden="true"><div class="xi-h"><h2>Latest sessions</h2></div><ol class="xi-runs">${'<li><span class="xi-run"></span></li>'.repeat(LATEST)}</ol></section>`;

  /** What agents answered about it: the answer, who, where and when; the whole campaign behind each. d: /api/app/said; kind: of the page, whose own name is not said again. */
  const saidHtml = (d, kind, project = null) => {
    if (!d?.rows?.length) return '';
    const when = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const rows = d.rows
      .map((a) => {
        const words = [a.yes == null ? '' : a.yes ? 'Yes' : 'No', a.text ?? ''].filter(Boolean).join('. ');
        const by = [
          kind === 'person' ? '' : a.person,
          a.project && kind !== 'project' && !project ? displayName(a.project) : '',
          when(a.at),
          kind === 'theme' ? '' : (a.theme ?? ''),
          a.times > 1 ? `${a.times} times` : '',
        ]
          .filter(Boolean)
          .join(', ');
        const body = `<span class="xi-said-t">${esc(words)}</span><small title="${esc(a.question)}">${esc(by)}</small>`;
        return `<li>${a.campaign ? `<a class="xi-said-a" href="#/c/${encodeURIComponent(a.campaign.id)}" title="${esc(`${a.question} · ${a.campaign.name}`)}">${body}</a>` : `<span class="xi-said-a">${body}</span>`}</li>`;
      })
      .join('');
    const most = Math.min(d.total, SAID_MOST);
    const more =
      d.total <= d.rows.length
        ? ''
        : d.rows.length < SAID_MOST
          ? `<button type="button" class="xi-all" data-said>All ${esc(fmtExact(most))}</button>`
          : `<span class="faint num">The latest ${d.rows.length} of ${esc(fmtExact(d.total))}</span>`;
    return `<section class="xi-sec xi-said"><div class="xi-h"><h2>What agents said</h2>${more}</div><ul>${rows}</ul></section>`;
  };
  /** "All 12": the same section with every answer, in its place. */
  const bindSaid = (main, load, kind, project) => {
    const b = $(main, '[data-said]');
    if (b)
      b.onclick = async () => {
        b.disabled = true;
        const html = saidHtml(await load(SAID_MOST), kind, project);
        if (!html) {
          b.disabled = false;
          h.toast?.('The answers did not load. Try again.', true);
          return;
        }
        const sec = b.closest('.xi-said');
        sec.outerHTML = html;
        $(main, '.xi-said-a')?.focus?.({ preventScroll: true });
      };
  };

  /** An MCP server known only by its id can be named here. */
  const namingHtml = (con) =>
    con && !con.named
      ? `<form class="ex-name" data-name-con><div><b>Name this connector</b><p class="faint" title="claude.ai reports it only by its id. What was counted under the id moves to the new name.">Known only by its id${con.tools?.length ? `, tools: ${esc(con.tools.slice(0, 3).join(', '))}` : ''}</p></div>
          <label class="sr-only" for="ex-con-name">Connector name</label><input id="ex-con-name" name="name" placeholder="like notion or linear" maxlength="40" required><button class="btn" type="submit">Save</button></form>`
      : '';
  const bindNaming = (main, con, days, changed) => {
    const form = $(main, '[data-name-con]');
    if (!form || !con || con.named) return;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v = form.name.value.trim();
      try {
        await api('/api/app/mcp-names', { raw: con.raw, name: v });
        h.toast('Named');
        changed();
        location.hash = thingHref('server', v, days);
      } catch (err) {
        h.toast(err.message, true);
      }
    };
  };

  /** The tabs: a press or the arrows; which one was open stays while the page is drawn again. */
  function bindTabs(main) {
    const all = $$(main, '.xi-tabs [role="tab"]');
    const pick = (btn, focus = false) => {
      for (const t of all) {
        const on = t === btn;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        const p = main.querySelector(`#${t.getAttribute('aria-controls')}`);
        if (p) p.hidden = !on;
      }
      kept.tab = btn.id.replace('xi-t-', '');
      if (focus) btn.focus();
    };
    all.forEach((t, i) => {
      t.onclick = () => pick(t);
      t.onkeydown = (e) => {
        const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
        if (to == null) return;
        e.preventDefault();
        pick(all[(to + all.length) % all.length], true);
      };
    });
  }

  // ---------- the page ----------

  // What was read for the page that is open, by its period: the weeks may come later, and the page is drawn again around them.
  let kept = { of: '', tab: '', read: new Map() };

  /**
   * The page of one thing, the same for every kind: how much, what moved it and since when (story.mjs), its weeks, what is in it beside its latest
   * sessions and what agents said. project: only what happened in it. A person is named by their id. world, weeks: as the server answers them (weeks
   * 'wait' while they come, null where they did not); what they know is there at once, the rest comes into the room kept for it.
   * total: { text, exact, was } of what one looks at (world.mjs viewOf). first: 'failures': its failed calls by day and the sessions that had them;
   * 'answers': what agents said, before the rest; else its cost, or its calls. who: the id of the one person whose usage `world` is. changed(): something was renamed, so what was read is old.
   */
  async function thingPage(
    main,
    kindArg,
    name,
    {
      project = null,
      days = savedDays(query()),
      world,
      weeks = null,
      me = null,
      total = null,
      first: lead = 'cost',
      who = null,
      changed = () => {},
    } = {},
  ) {
    const [failed, spoken] = [lead === 'failures', lead === 'answers'];
    const fetchIt = onlyOf(api, who);
    const answers = (limit) =>
      fetchIt(
        `/api/app/said?${new URLSearchParams({ kind: kindArg, name, ...periodParams(days), limit: String(limit), ...(project ? { project } : {}) })}`,
      ).catch(() => null);
    // A theme has no figures of its own: it is what agents said.
    if (kindArg === 'theme') {
      main.innerHTML =
        saidHtml(await answers(20), kindArg, project) || `<p class="xi-none faint">No answers ${inPeriod(days)}.</p>`;
      bindSaid(main, answers, kindArg, project);
      return;
    }
    const kind = kindOf(kindArg);
    const K = THING_KINDS[kind];
    const of = `${kind}|${name}|${project ?? ''}|${who ?? ''}`;
    if (kept.of !== of) kept = { of, tab: '', read: new Map() };
    const thing = world.byKind[kind].find((t) => (kind === 'person' ? t.uid : t.name) === name);
    if (!thing) throw new Error('Its figures did not load.');
    const p = project == null ? null : world.index.get(project);
    const here = p == null ? null : (thing.in?.[p] ?? []);
    const [now, before] = here ? [here[0] ?? 0, here[1] ?? 0] : [thing.now, thing.before];
    const [uses, use] = USES[kind] ?? [];
    const often = !uses ? 0 : here ? (here[6] ?? 0) : (thing.more?.[uses]?.now ?? 0);
    // A skill used at no cost of its own (it ran inside another) is told by its uses; what has no price is not $0.
    const free = thing.priced === false && !(now > 0);
    const byUse = kind === 'skill' && !free && !(now > 0) && often > 0;
    const unit = kind === 'server' ? 'count' : 'usd';

    const week = weekOf(days);
    const long = week ? (cameFrom(days) ?? undefined) : days;
    const known = weeks === 'wait' ? null : weeks;
    const told = story(
      { kind, name: thing.name, uid: thing.uid, project },
      { world, weeks: known, week, days: long, me },
    );
    const text = total?.text ?? (free ? 'no price' : fmt(now, unit));
    // What moved the cost is said of the cost alone.
    const lines = linesHtml(failed || spoken ? { line: ['', ''] } : told, {
      text:
        failed || spoken
          ? text
          : byUse
            ? plural(often, use)
            : free
              ? 'No price'
              : kind === 'server'
                ? plural(now, 'call')
                : text,
      exact: total?.exact ?? (failed || spoken ? '' : fmtExact(now, unit)),
      line: failed || spoken ? ['', total?.was ?? ''] : free ? ['', ''] : null,
      facts:
        failed || spoken || byUse || !(often > 0) || !(now > 0)
          ? ''
          : `${plural(often, use)}, ${fmt(now / often, 'usd')} each`,
      hrefTo: (c) =>
        hrefOf({
          at: 'thing',
          kind: c.kind,
          name: c.name,
          project: c.kind === 'project' ? null : (c.project ?? project),
          days,
          show: 'cost',
          who,
        }),
    });
    const bars =
      failed || spoken
        ? ''
        : weekBars(weeks === 'wait' ? 'wait' : told.bars, { size: 'page', tone: kind, legend: told.splits });

    // What the world has not: how it splits by a model, a skill or a person, its sessions, what agents said.
    const where = `WHERE ${K.field} = "${qlName(name)}"${project ? ` AND project = "${qlName(project)}"` : ''}`;
    const lists = INSIDE[kind].filter(
      (x) => !(project && x === 'project') && !((who || world?.hidden) && x === 'person'),
    );
    const measure = kind === 'server' || byUse ? 'uses' : 'cost';
    const asked =
      kind === 'project' || failed ? [] : lists.filter((x) => x !== 'project' && !(byUse && x !== 'person'));
    const load = () =>
      Promise.all([
        K.runs
          ? fetchIt(
              `/api/app/runs?${new URLSearchParams({ ...(project ? { project } : {}), [K.runs]: name, ...periodParams(days), limit: String(LATEST), ...(failed ? { failed: '1' } : {}) })}`,
            ).catch(() => null)
          : null,
        kind === 'model' || kind === 'routine' ? null : answers(spoken ? 20 : LATEST),
        failed && kind !== 'routine' ? show(`SHOW errors BY day ${where}`, days, who) : null, // a routine's are not counted per day
        kind === 'server'
          ? fetchIt(`/api/app/tool?kind=mcp&name=${encodeURIComponent(name)}&${periodQuery(days)}`).catch(() => null)
          : null,
        measure === 'cost' ? show(`SHOW cost ${where}`, days, who) : null, // what in it has no price
        ...asked.map((x) => show(`SHOW ${measure} BY ${THING_KINDS[x].field} ${where}`, days, who)),
      ]);

    const draw = (got) => {
      const [runs, said, failDay, tool, whole, ...splits] = got ?? [];
      const panes = lists.flatMap((x) => {
        const i = asked.indexOf(x);
        const wait = i >= 0 && !got;
        const lost = i >= 0 && got && !splits[i];
        const rows =
          i >= 0
            ? fromQuery(splits[i], x, measure, { days, project, who })
            : fromWorld(world, known, x, { kind, name, project, days, unit, failed, who });
        if (!rows.length && !wait && !lost) return [];
        const twins = x === 'skill' ? twinsOf(rows.map((r) => r.text)) : null;
        const count = failed || x === 'server' || measure === 'uses';
        const what = failed
          ? ['Failed calls', ['failed call', 'failed calls']]
          : byUse
            ? ['Uses', 'uses']
            : ['Calls', 'calls'];
        const html = lost
          ? '<p class="xi-none faint">This did not load.</p>'
          : thingTable(
              rows.map((r) => ({
                ...r,
                name: nameHtml(x, r.text, twins),
                ...(weeks === 'wait' && i < 0 && !failed ? { bars: 'wait' } : {}),
              })),
              {
                kind: x,
                unit: count ? 'count' : 'usd',
                noun: count ? what[1] : null,
                nameLabel: THING_KINDS[x].label,
                nowLabel: count ? what[0] : 'Cost',
                top: 8,
                label: `${KINDS[x].title} of ${thing.name}`,
              },
            );
        return [{ of: x, title: KINDS[x].title, n: wait || lost ? '' : countOf(rows), html }];
      });
      const quotes = saidHtml(said, kind, project);
      // No session and no recorded run at all: the hook that sends them may be off.
      const hint =
        K.runs && runs && !runs.runs?.length && runs.recorded === false && !failed
          ? `<p class="xi-none faint">Sessions show here once the ClaudeQL hook runs. <a class="link" href="#/settings/machines">Turn it on</a></p>`
          : '';
      const latest = !K.runs
        ? ''
        : !got
          ? runsWait
          : runs?.runs?.length
            ? runsHtml(runs, K, name, days, project, failed, who)
            : hint;
      const side = `${latest}${spoken ? '' : quotes}`;
      const inside = panesHtml(panes, kept.tab);
      const camps = tool?.campaigns ?? [];
      const rowsOf = panes.length ? (lists[0] === 'project' ? 'project' : lists[0]) : null;
      const drivers =
        rowsOf && !asked.includes(rowsOf) ? fromWorld(world, null, rowsOf, { kind, name, project, days, unit }) : [];
      const item = {
        kind,
        name: thing.name,
        unit: unit === 'usd' ? 'usd' : 'calls',
        value: now,
        before: before ?? NaN,
      };
      const act =
        kind === 'person'
          ? accountActions({
              ...splitOf(thing),
              who: quoted(thing.name),
              whose: `on the account of ${quoted(thing.name)}`,
              days,
            })[0]
          : thingAction(failed ? { ...item, alert: true, errors: { now: total?.now ?? 0 } } : item, {
              days,
              told,
              drivers: drivers.length
                ? {
                    title: `By ${rowsOf}`,
                    unit: unit === 'usd' ? 'usd' : 'count',
                    noun: unit === 'usd' ? '' : 'calls',
                    rows: drivers.map((r) => ({ text: r.text, now: r.now, before: null })),
                  }
                : null,
            });
      const go = (href, icn, words) => `<a href="${esc(href)}">${icon(icn)}${esc(words)}</a>`;
      const menu = [
        act && !who
          ? `<a href="${esc(claudeHref(act.prompt))}" title="${esc(act.prompt)}" data-claude>${CLAUDE_MARK}Ask Claude why</a>`
          : '',
        ...camps.slice(0, 3).map((c) => go(`#/c/${encodeURIComponent(c.id)}`, 'ask', c.name)),
        who ? '' : go(`#/vnew?ql=${encodeURIComponent(`SHOW ${K.measure} BY day ${where}`)}`, 'grid', 'New view'),
        project ? go(thingHref(kind, name, days, who), 'compass', 'See it in every project') : '',
        kind === 'person'
          ? go(`#/person/${encodeURIComponent(name)}?${linkQuery(days)}`, 'people', 'Open their page')
          : '',
        kind === 'routine'
          ? go(exploreHref('routines', linkParams(days)), 'clock', 'All routines and their state')
          : '',
      ].join('');
      const ask = kind === 'person' || who ? '' : askAgentsHref({ kind, name: thing.name, project: project ?? '' });
      const without = (whole?.unpriced ?? []).length && !free ? withoutWords(whole.unpriced) : '';
      const none = free ? 'ClaudeQL has no price for this model yet.' : '';
      const byDay = failed && failDay?.columns ? timeSpec(failDay, 'bar', { known: world.lastDay }) : null;
      if (byDay) byDay.fmt = (v) => fmt(v, 'count');
      const held = main.contains?.(document.activeElement) ? document.activeElement.id : '';
      drawAround(
        main,
        `<div class="xi"><div class="xi-top">${lines}${actsHtml(ask, menu)}</div>${none ? `<p class="xi-none faint">${none}</p>` : ''}${namingHtml(tool?.connector)}${spoken ? quotes : ''}
        ${bars ? `<div class="xi-weeks">${bars}</div>` : ''}${byDay ? `<div class="xi-chart"><h2>Failed calls each day</h2>${h.chartBox(byDay)}</div>` : ''}
        <div class="xi-cols${inside && side ? '' : ' one'}">${inside}${side ? `<div class="xi-side">${side}</div>` : ''}</div>${without ? `<p class="xi-none faint">${esc(without)}</p>` : ''}</div>`,
      );
      if (byDay) h.mountCharts?.(main);
      bindSaid(main, answers, kind, project);
      bindTabs(main);
      bindNaming(main, tool?.connector, days, changed);
      wireMenus(main);
      if (held) main.querySelector(`#${CSS.escape(held)}`)?.focus({ preventScroll: true });
    };

    const at = `${days}|${lead}`;
    main.dataset.at = at;
    const mine = kept;
    const had = mine.read.get(at);
    kept.draw = draw;
    draw(had?.got ?? null);
    if (had?.world === world) return;
    mine.read.set(at, { ...had, world });
    const got = await load();
    if (mine.read.get(at).world !== world) return; // something newer is on its way
    mine.read.set(at, { world, got });
    if (kept === mine && main.isConnected !== false && main.dataset.at === at) mine.draw(got); // around the weeks, should they have come since
  }

  return { thingPage };
}
