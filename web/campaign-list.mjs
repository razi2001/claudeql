// The list of campaigns: what each one found, since when, and whether it still asks. The same line for each as its note and its page say.
import { shortCampaign } from './graph-data.mjs';
import { routeOf } from './routes.mjs';
import { headHtml } from './surfaces.mjs';
import { wireMenus } from './menus.mjs';
import { shortName } from './newcampaign.mjs';
import { watchFor } from './analysis.mjs';
import { esc } from './compare.mjs';
import { hasSaid, isResult, isUnread, stateWord, whenAsked } from './campaign-words.mjs';
import { saidParts } from './question-time.mjs';
import { questionWeeks } from './question-weeks.mjs';
import { quoted, bindClaudeBoxes, campaignSuggestions } from './claude.mjs';
import { watchedNames, suggestionInput } from './presets.mjs';
import { plural, dateLabel, u, $, $$, toast, leave, blank, menu, cpFold, cpBindFolds, ppConfirm } from './ui.mjs';
import { icon } from './icons.mjs';
import { api, ME, noAgent, startBadge, setSTART } from './api.mjs';
import { campaignIds, ASK_OF } from './shell.mjs';
import { render } from './pages.mjs';
import { cpAfterWords, cpReason, cpSwitchTo, cpState, reachWords } from './campaign-deploy.mjs';
import { newUi } from './campaign-form.mjs';

export const campaignRows = (list, note) =>
  `<div class="moves">${list
    .map(
      (
        c,
      ) => `<a class="move camp" href="#/c/${u(c.id)}"><span class="ellipsis"><span class="dot ${c.active ? 'on' : ''}"></span><span title="${esc(c.name)}">${esc(shortCampaign(c.name))}</span></span>
  <span class="faint">${[note(c), c.measures ? plural(c.measures, 'measure') : '', c.questions ? plural(c.questions, 'question') : ''].filter(Boolean).join(' · ')}</span><b class="num">${plural(c.runs, c.unit)}</b></a>`,
    )
    .join('')}</div>`;
let CSEARCH = '';

/** What Claude is asked when a campaign has enough to read. */
export const analyzePrompt = (c) =>
  `/claudeql:why Analyze the campaign ${quoted(c.name)} (id ${c.id}): read its results, write the analysis with save_campaign, and add follow-ups`;
/** A campaign that was just turned on from a start card: its row pulses in once when the list draws again. */
let CL_NEW = null;
export const setCL_NEW = (v) => (CL_NEW = v);
/** What a campaign asks and records, and who and when, in one plain line: "3 questions · 3 measures · Everyone · after X". */
const clLine = (c) => {
  const what =
    [c.questions ? plural(c.questions, 'question') : '', c.measures ? plural(c.measures, 'measure') : '']
      .filter(Boolean)
      .join(' · ') || 'Nothing asked yet';
  const who = reachWords(c.targets ?? { everyone: true, teams: [], people: [] });
  const after = cpAfterWords(c);
  // "after team:ship-change" under the name "team:ship-change skill" says it twice: the name is enough.
  const core = after
    .toLowerCase()
    .replace(/^the (routine|model) /, '')
    .replace(/ (server|project)$/, '');
  const when = !after ? 'every task' : c.name.toLowerCase().includes(core) ? '' : `after ${after}`;
  return [what, `${who.charAt(0).toUpperCase()}${who.slice(1)}`, when].filter(Boolean).join(' · ');
};

/** The sentences suggested under the box, from the workspace's own last 30 days (none when the data does not come). */
export const cpOrbit = () => api('/api/app/orbit?days=30').catch(() => null);
export const cpSuggest = (o, campaigns) =>
  o ? campaignSuggestions(suggestionInput(o.nodes ?? []), { watched: watchedNames(campaigns), max: 2 }) : [];
/** Wires the box: it opens Claude, then the page waits for the campaign Claude makes, and shows it (the new row pulses in). */
export const cpBindHero = (main) => {
  const button = $(main, '#cp-ask button[type="submit"]');
  if (!button) return;
  const note = $(main, '.cp-hero-wait');
  const ids = (d) => [...(d.ids ?? [])].sort().join(',');
  const wait = watchFor({
    key: 'cnew',
    button,
    auto: false,
    read: campaignIds,
    changed: ids,
    onChange: (d, was) => {
      const before = new Set(String(was).split(','));
      const made = (d.ids ?? []).filter((x) => !before.has(x));
      if (made.length) CL_NEW = made[0];
      setSTART(null);
      startBadge();
      newUi().clearText();
      if (routeOf(location.hash).page === 'campaigns') return render();
      location.hash = '#/campaigns';
    },
  });
  const show = () => {
    if (note) note.hidden = !button.classList.contains('working');
  };
  show();
  new MutationObserver(show).observe(button, { attributes: true, attributeFilter: ['class'] });
  const off = async () => {
    const is = await noAgent();
    const line = $(main, '.nc-off');
    if (line) line.hidden = !is;
    return is;
  };
  off();
  bindClaudeBoxes(main, {
    may: async () => !(await off()),
    onOpen: () => {
      wait.start().then(show);
    },
  });
};

/** In the words the README and the docs have too. */
const WHAT_IT_IS = 'A campaign is a question to your agents';
/** Which group a campaign stands in: it is asked, it is over, it was never turned on, or it is off before its goal. */
const groupOf = (c) => ({ Live: 'on', Done: 'done', Draft: 'draft', Off: 'off' })[stateWord(c)];
/** Where each row of the list stands while one looks at it, and which head comes first: a switch never moves its row, only coming back to the page sorts again. */
let CL_ORDER = null;
let CL_FIRST = 'on';

/** What it found, in one line, with since when where that is more than chance; else why nothing came yet. */
const found = (c) => {
  if (!hasSaid(c)) return `<span class="cl-why">${esc(c.active ? cpReason(c) : 'No answer')}</span>`;
  const rest = c.time?.turn && c.lead && isResult(c) ? saidParts(c.time, c.says.text, c.lead.good)[1] : '';
  return `<b>${esc(c.says.text)}</b>${esc(rest)}`;
};

export async function campaignsPage(main) {
  const fresh = main.isConnected; // the page opens; else it is drawn again where it is
  const [{ campaigns }, orbit] = await Promise.all([api('/api/app/campaigns'), cpOrbit()]);
  // The list does not say why one waits; its own status does. Asked for those that wait, a few at most, so both say the same.
  await Promise.all(
    campaigns
      .filter((c) => c.active && !hasSaid(c) && !c.status?.reasons?.length)
      .slice(0, 8)
      .map((c) =>
        api(`/api/app/campaigns/${u(c.id)}?only=status`).then(
          (r) => {
            if (r.status) c.status = r.status;
          },
          () => {},
        ),
      ),
  );
  // What to ask next, from the workspace's own names: a tap opens Claude Code with the campaign to make.
  const sugg = cpSuggest(orbit, campaigns);
  const connected = Boolean(ME.setup?.connected);
  // The newest answers first; what waits for its first one goes last.
  const byLast = (a, b) => Date.parse(b.lastData ?? 0) - Date.parse(a.lastData ?? 0) || a.name.localeCompare(b.name);
  const was = fresh ? null : CL_ORDER;
  const groups = Object.fromEntries(
    ['on', 'done', 'draft', 'off'].map((g) => [
      g,
      campaigns
        .filter((c) => (was?.get(c.id)?.group ?? groupOf(c)) === g)
        .sort((a, b) => (was ? (was.get(a.id)?.at ?? -1) - (was.get(b.id)?.at ?? -1) : 0) || byLast(a, b)),
    ]),
  );
  // A result nobody read yet is the reason to come: then what is over stands above what is still asked.
  if (!was) CL_FIRST = groups.done.some(isUnread) ? 'done' : 'on';
  CL_ORDER = new Map(Object.entries(groups).flatMap(([group, list]) => list.map((c, at) => [c.id, { group, at }])));

  const row = (c) => {
    const line = `${groupOf(c) === 'off' && c.offSince ? `Off since ${dateLabel(c.offSince)} · ` : ''}${clLine(c)}`;
    const draft = groupOf(c) === 'draft';
    return `<div class="cl-row${CL_NEW === c.id ? ' cl-in' : ''}" role="listitem" data-id="${esc(c.id)}" data-name="${esc(c.name.toLowerCase())}">
      <a class="cl-name" href="#/c/${u(c.id)}" title="${esc(`${c.name} · ${line}`)}"><span class="ellipsis">${esc(shortCampaign(c.name))}</span></a>
      <div class="cl-says">${draft ? '' : found(c)}</div>
      <div class="cl-weeks">${draft || !c.time ? '' : questionWeeks(c.time, { size: 'list', live: c.active })}</div>
      <div class="cl-when">${draft ? '' : esc(whenAsked(c))}</div>
      <div class="cl-act">${cpState(c, `data-toggle="${esc(c.id)}"`)}
        ${menu(icon('dots'), `<a href="#/edit/${u(c.id)}">Edit</a><a href="/api/app/campaigns/${u(c.id)}/export" download>Export for an agent</a><button type="button" class="bad" data-del="${esc(c.id)}">Delete</button>`, 'ghost small', c.name)}</div></div>`;
  };
  const list = (rows, label) =>
    `<div class="cl-list" role="list" aria-label="${esc(label)}">${rows.map(row).join('')}</div>`;
  const search0 =
    campaigns.length > 6
      ? `<input id="csearch" class="search cl-search" type="search" placeholder="Find" value="${esc(CSEARCH)}" aria-label="Find a campaign">`
      : '';
  const open = [
    ['on', 'Live'],
    ['done', 'Done'],
  ]
    .sort((a, b) => (b[0] === CL_FIRST) - (a[0] === CL_FIRST))
    .filter(([g]) => groups[g].length);
  const fold = (key, title, isOpen) =>
    groups[key].length
      ? cpFold(`cl-${key}`, title, groups[key].length, list(groups[key], title), { open: isOpen })
      : '';
  // The live ones and what is over stand open; drafts and the ones that are off are folded, unless there is nothing else.
  const lists = campaigns.length
    ? `${open
        .map(
          ([g, title], i) =>
            `<div class="cl-gh"><h2 class="cp-h">${title}</h2>${i ? '' : search0}</div>${list(groups[g], title)}`,
        )
        .join('')}
    ${open.length || !search0 ? '' : `<div class="cl-gh bare">${search0}</div>`}
    <div class="cl-folds">${fold('draft', 'Drafts', !open.length)}${fold('off', 'Off', !open.length && !groups.draft.length)}</div>
    <p class="cl-none nodata" hidden></p>`
    : blank(WHAT_IT_IS, {
        icon: 'ask',
        text: '',
        action: `<a class="btn primary" href="#/new">${icon('plus')}New campaign</a>`,
      });

  // Until a first one was answered the page says what a campaign is.
  const unasked = campaigns.length > 0 && !campaigns.some(hasSaid);
  const line = unasked ? WHAT_IT_IS + '.' : connected ? '' : 'Connect Claude Code to start asking.';
  main.innerHTML = `${headHtml({
    path: [{ label: 'Campaigns' }],
    toolsHtml: campaigns.length
      ? `<a class="btn primary" href="#/new">${icon('plus')}<span>New campaign</span></a>`
      : '',
  })}
    ${line ? `<p class="cl-connect"><span class="grow">${line}</span>${connected ? '' : `<a class="btn small" href="#/settings/machines">${unasked ? 'Connect Claude Code' : 'Connect'}</a>`}</p>` : ''}
    ${lists}`;
  main.ask = {
    about: 'your campaigns',
    context: groups.on.length ? plural(groups.on.length, 'live campaign') : '',
    suggestions: [
      ...(campaigns.some(hasSaid) ? ASK_OF.campaigns.suggestions : []),
      ...sugg.map((x) => ({
        text: `Ask agents about ${shortName(x.kind, x.name)}`,
        prompt: `/claudeql:campaign ${x.text}`,
      })),
    ],
  };
  wireMenus(main);
  cpBindFolds(main);
  // The row that just arrived pulses once (cl-in, no motion under reduced motion), then it is a row like the others.
  if (CL_NEW) {
    const r = main.querySelector(`.cl-row[data-id="${CSS.escape(CL_NEW)}"]`);
    r?.scrollIntoView?.({ block: 'nearest' });
    CL_NEW = null;
  }

  const search = $(main, '#csearch');
  if (search) {
    const filter = () => {
      const q = CSEARCH.trim().toLowerCase();
      const rows = [...$$(main, '.cl-row')];
      rows.forEach((r) => {
        r.hidden = Boolean(q) && !r.dataset.name.includes(q);
      });
      if (q)
        $$(main, '.cl-folds details').forEach((d) => {
          if ([...d.querySelectorAll('.cl-row')].some((r) => !r.hidden)) d.open = true;
        });
      const none = $(main, '.cl-none');
      none.hidden = !q || rows.some((r) => !r.hidden);
      none.textContent = `No campaign named “${CSEARCH.trim()}”`;
    };
    search.oninput = () => {
      CSEARCH = search.value;
      filter();
    };
    if (CSEARCH) filter();
  }

  // The switch flips where it is, its row stays where it is, then "X is off · Undo". The figures above are drawn again.
  // Drawn again while the list is still the page (an undo can come after the list was drawn again once).
  const redraw = async () => {
    if (routeOf(location.hash).page === 'campaigns') await render();
  };
  $$(main, '[data-toggle]').forEach((b) => {
    const c = campaigns.find((x) => x.id === b.dataset.toggle);
    b.onclick = async () => {
      try {
        await cpSwitchTo(c, !c.active, { after: redraw, button: b });
      } catch (e) {
        toast(e.message, true);
      }
    };
  });
  $$(main, '[data-del]').forEach((b) => {
    b.onclick = async () => {
      const c = campaigns.find((x) => x.id === b.dataset.del);
      if (
        !(await ppConfirm({
          title: `Delete ${esc(shortCampaign(c.name))}?`,
          text: 'Its answers and measures go with it. This cannot be undone.',
          ok: 'Delete',
        }))
      )
        return;
      try {
        await api(`/api/app/campaigns/${u(c.id)}/delete`, {});
        await leave(b.closest('.cl-row'));
        toast(`${shortCampaign(c.name)} is deleted`);
        setSTART(null);
        startBadge();
        render();
      } catch (e) {
        toast(e.message, true);
        if (e.status === 404) render();
      }
    };
  });
}
