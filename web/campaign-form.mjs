// The full form of a campaign, to make one or to change one: its questions and measures, when they run, and who is asked.
import { FIELDS } from './ql.mjs';
import {
  METRICS,
  WHENS,
  PRESETS,
  baseConditions,
  BASE_FIELDS,
  sharedBase,
  samePiece,
  dropWords,
  setAside,
  putBack,
  goneOf,
  guessTone,
  paceWords,
} from './presets.mjs';
import { shortCampaign } from './graph-data.mjs';
import { swapTo } from './routes.mjs';
import { headHtml } from './surfaces.mjs';
import { wireMenus, openMenu } from './menus.mjs';
import { cameFrom, GOAL, GOALS, nameOf, paceQuery, untilWords } from './newcampaign.mjs';
import { newPages } from './newcampaign-page.mjs';
import { esc } from './compare.mjs';
import { filterBar, bindFilterBar } from './filter-bar.mjs';
import { quoted } from './claude.mjs';
import { plural, u, $, $$, toast, undoToast, leave, claudeLink, opts, ppConfirm } from './ui.mjs';
import { icon, avatar } from './icons.mjs';
import { api, ME, team, person, namesHidden, whoAnswers } from './api.mjs';
import { askAbout } from './shell.mjs';
import { titled, render } from './pages.mjs';
import { cpLine } from './campaign-cards.mjs';
import { whenWords } from './campaign-words.mjs';
import { cnReachOf, confirmDeploy, reachCount } from './campaign-deploy.mjs';
import { cpOrbit, cpSuggest, cpBindHero } from './campaign-list.mjs';

/** What a campaign can watch by name: how each is worded, and the ones seen in this workspace. */
const WATCH = {
  skill: {
    one: 'skill',
    many: 'skills',
    any: 'Any skill',
    ph: 'ship-change',
    why: 'Skill your agents use',
    seen: (w) => w.skills ?? [],
  },
  mcp: {
    one: 'server',
    many: 'servers',
    any: 'Any server',
    ph: 'linear',
    why: 'Server your agents call',
    seen: (w) => w.mcps ?? [],
  },
  routine: {
    one: 'routine',
    many: 'routines',
    any: 'Any routine',
    ph: 'Code Review',
    why: 'Routine that runs',
    seen: (w) => w.routines ?? [],
  },
  project: {
    one: 'project',
    many: 'projects',
    any: 'Any project',
    ph: 'api-gateway',
    why: 'Project your agents work in',
    seen: (w) => w.projects ?? [],
  },
  model: {
    one: 'model',
    many: 'models',
    any: 'Any model',
    ph: 'opus-5-5',
    why: 'Model your agents use',
    seen: (w) => w.models ?? [],
  },
};
/** Where a campaign runs: every task, any routine ('') or one routine. Kept on each item as its routine condition. */
const ALL_TASKS = '*all';
function runsInOf(items) {
  const each = items.map((it) => it.conditions.find((c) => c.f === 'routine'));
  if (!each.length || each.some((c) => !c)) return ALL_TASKS;
  const v = each[0].v ?? '';
  return each.every((c) => (c.v ?? '') === v) ? v : ALL_TASKS;
}
function withRunsIn(it, runsIn) {
  it.conditions = it.conditions.filter((c) => c.f !== 'routine');
  if (runsIn !== ALL_TASKS) it.conditions.push({ f: 'routine', v: runsIn || null });
}

export let FORM = null;
export const setFORM = (v) => (FORM = v);
/** What was changed in the edit form of a campaign and not saved, per campaign, while the tab is open: { form, was: the campaign as it was then }. */
export const EDITS_KEY = 'claudeql-edits';
const EDITS = new Map(
  (() => {
    try {
      return JSON.parse(sessionStorage.getItem(EDITS_KEY)) ?? [];
    } catch {
      return [];
    }
  })(),
);
export const formSig = (F) => JSON.stringify([F.name, F.targets, F.items.map(({ n, ...x }) => x)]);
const keepEdits = () => {
  try {
    sessionStorage.setItem(EDITS_KEY, JSON.stringify([...EDITS]));
  } catch {
    /* private mode: kept as long as the page */
  }
};
export function keepEdit(F) {
  if (!F?.id || !F.was) return;
  if (formSig(F) === F.was) EDITS.delete(F.id);
  else EDITS.set(F.id, F);
  keepEdits();
}
/** From its edit form to the campaign: back to it where one came from it, else in the place of the form. */
const toCampaign = (id) => {
  const to = `#/c/${u(id)}`;
  if (cameFrom().split('?')[0] === to) history.back();
  else swapTo(to);
};
const dropEdit = (id) => {
  if (EDITS.delete(id)) keepEdits();
  if (FORM?.id === id) FORM = null;
};
const whenOf = (id) => WHENS.find((w) => w.id === id).conditions;
export const fromPreset = (p) => (x) => {
  const conditions = [...baseConditions(p.base, p.pattern ?? ''), ...whenOf(x.when)].map((c) => ({ ...c }));
  return x.type === 'measure'
    ? { type: 'measure', metric: x.metric, conditions }
    : {
        type: 'question',
        text: x.text,
        kind: x.kind,
        good: x.good ?? 'yes',
        problems: Boolean(x.problems),
        conditions,
      };
};
/** The same question or measure, leaving out what the whole campaign watches (skip: those fields). */
const sameItem = (a, b, skip = []) => samePiece(a, b, skip);
const condLabel = (f) => (f === 'interrupted' ? 'The person stopped or refused it' : FIELDS[f].label);
const blankCond = (f) => ({
  f,
  v: FIELDS[f].kind === 'num' ? FIELDS[f].def : FIELDS[f].kind === 'pattern' ? '' : null,
});

/**
 * New campaign lives in newcampaign.mjs: what do you want to know, about what, then the review. It keeps one draft per
 * address; the full form below ("Edit details", ?edit=1) edits the same draft.
 */
let NEW_UI = null;
export const newUi = () =>
  (NEW_UI ??= newPages({
    api,
    esc,
    $,
    $$,
    icon,
    toast,
    render,
    me: () => ME,
    whenWords,
    reachOf: cnReachOf,
    whoAnswers,
    save: saveForm,
    claude: {
      bind: cpBindHero,
      suggest: async () => {
        const [{ campaigns }, orbit] = await Promise.all([api('/api/app/campaigns?days=7'), cpOrbit()]);
        return cpSuggest(orbit, campaigns).map((s) => ({
          text: s.text,
          href: claudeLink(`/claudeql:campaign ${s.text}`),
        }));
      },
    },
  }));

/**
 * Saves the form being edited: Turn on (new), Save as draft (new, off), or Save (edit, keeps its state). Turning a new
 * campaign on asks first, with who it reaches and what it costs; seen: that is on the page already, so only a campaign that
 * reaches nobody asks. openRow(i): shows the row that is not complete.
 */
async function saveForm(F, { on = true, btn, openRow = () => {}, seen = false }) {
  const { id } = F;
  // A saved question with no words left is not a question taken out: its answers would go with it.
  const empty = F.items.findIndex((it) => it.type === 'question' && it.id && !it.text?.trim());
  if (empty >= 0) {
    openRow(empty);
    toast('Write the question', true);
    return;
  }

  F.runsIn ??= runsInOf(F.items);
  F.items.forEach((it) => withRunsIn(it, F.runsIn));
  const bad = F.items.findIndex((it) => it.conditions.some((c) => FIELDS[c.f].kind === 'pattern' && !c.v));
  if (bad >= 0) {
    openRow(bad);
    toast('Write the pattern to match', true);
    return;
  }
  const body = {
    name: F.name,
    base: null,
    targets: F.targets,
    ...(id ? {} : { active: on, goal: F.goal ?? null }),
    ...goneOf(F),
    items: F.items
      .filter((it) => it.type === 'measure' || it.text?.trim())
      .map((it) =>
        it.type === 'measure'
          ? { id: it.id, type: 'measure', metric: it.metric, conditions: it.conditions }
          : {
              id: it.id,
              type: 'question',
              text: it.text,
              kind: it.kind,
              good: it.good,
              problems: it.kind === 'text' && it.problems,
              conditions: it.conditions,
            },
      ),
  };
  try {
    if (!id && on && !(await confirmDeploy(body, { onlyWarnings: seen }))) return;
    btn.disabled = true;
    const send = () => api(id ? `/api/app/campaigns/${u(id)}` : '/api/app/campaigns', body);
    // A row that was empty when the form opened got answers since: the server says so, and the person decides.
    const r = await send().catch(async (e) => {
      if (e.status !== 409 || !body.known || body.drop) throw e;
      if (!(await ppConfirm({ title: 'Remove it with its answers?', text: esc(e.message), ok: 'Remove' }))) return null;
      body.drop = true;
      return send();
    });
    if (!r) {
      btn.disabled = false;
      return;
    }
    if (id) dropEdit(id);
    FORM = null;
    if (!id) newUi().done(F);
    const name = F.name.trim() || 'The campaign';
    const msg = id ? `${name} is saved` : on ? `${name} is on` : `${name} is saved as a draft`;
    // Undo of a new campaign: delete it and bring its draft back as it was.
    const undo = id
      ? null
      : async () => {
          await api(`/api/app/campaigns/${u(r.id)}/delete`, {});
          const to = newUi().open(F);
          if (location.hash.startsWith(`#/c/${u(r.id)}`)) swapTo(to);
          else location.hash = to;
        };
    if (undo) undoToast(msg, undo);
    else toast(msg);
    if (id) toCampaign(id);
    else swapTo(`#/c/${u(r.id)}`);
  } catch (e) {
    btn.disabled = false;
    toast(e.message, true);
  }
}

/**
 * Takes a row out of the form, wherever that is done. One that holds answers or measured tasks asks first. A saved row is
 * kept aside, so the same question or measure taken in again is the same row, with its data. Resolves false when it stays.
 */
async function takeOut(F, it, leaving = null) {
  const warn = dropWords(it);
  if (warn && !(await ppConfirm({ title: 'Remove this row?', text: esc(warn), ok: 'Remove' }))) return false;
  await leaving?.();
  return setAside(F, it, Boolean(warn));
}

/** A campaign: its name, its people, and its data. Each piece of data has its own trigger, built from conditions. */
export async function formPage(main, id) {
  const key = id ?? 'new';
  if (!id) {
    FORM = await newUi().page(main);
    if (!FORM) return;
  }
  if (FORM?.key !== key) {
    if (id) {
      keepEdit(FORM);
      const [{ campaign: c, items }, all] = await Promise.all([
        api(`/api/app/campaigns/${u(id)}?days=7`),
        api('/api/app/campaigns?days=7').catch(() => ({ campaigns: [] })),
      ]);
      const listed = all.campaigns.find((x) => x.id === id);
      FORM = {
        key,
        id,
        name: c.name,
        topic: PRESETS[0].id,
        open: null,
        fresh: false,
        targets: c.targets,
        state: c.active ? 'on' : listed?.status?.state === 'draft' ? 'draft' : 'off',
        // n: its answers or measured tasks, so removing a row that holds data asks first. It is never sent back.
        items: items.map((it) => ({
          id: it.id,
          type: it.type,
          metric: it.metric,
          text: it.text,
          kind: it.kind,
          good: it.good,
          problems: it.problems,
          n: it.n,
          conditions: it.conditions.map((x) => ({ ...x })),
        })),
      };
      FORM.known = FORM.items.map((it) => it.id);
      FORM.runsIn = runsInOf(FORM.items);
      FORM.was = formSig(FORM);
      // What was left unsaved is still there, unless the campaign was changed since.
      const kept = EDITS.get(id);
      if (kept?.was === FORM.was) FORM = kept;
      else if (EDITS.delete(id)) keepEdits();
    } else {
      FORM = {
        key,
        id: null,
        name: '',
        topic: PRESETS[0].id,
        open: 0,
        fresh: false,
        focus: true,
        targets: { everyone: true, teams: [], people: [] },
        items: [{ type: 'question', text: '', kind: 'yes_no', good: 'yes', problems: false, conditions: [] }],
      };
    }
  }
  const F = FORM;
  if (F.focus) {
    F.fresh = true;
  }
  F.runsIn ??= runsInOf(F.items);
  const [w, { people: folks }] = await Promise.all([
    api('/api/app/workspace'),
    api('/api/app/people').catch(() => ({ people: [] })),
  ]);
  const titleOf = (it) => (it.type === 'measure' ? METRICS[it.metric].label : it.text?.trim() || 'New question');
  const kindOf = (it) => (it.type === 'measure' ? '' : it.kind === 'yes_no' ? 'Yes or no' : 'Answer in words');
  // A row says only what it adds to what the whole campaign shares: the "When" and "Only if it used" rows say the rest once.
  const trigWords = (it) => whenWords(it, { base: sharedBase(F.items) });
  // A skill or an MCP server is picked from the ones agents were seen using. A name not seen yet can be typed.
  const pickSeen = (c, at, d) => {
    const seen = WATCH[c.f].seen(w);
    const names = c.v && !seen.some((n) => n.toLowerCase() === String(c.v).toLowerCase()) ? [c.v, ...seen] : seen;
    const cur = names.find((n) => n.toLowerCase() === String(c.v ?? '').toLowerCase()) ?? '';
    return `<select class="grow pick" data-cv="${at}" data-pick aria-label="${esc(d.label)}">${opts([['', WATCH[c.f].any], ...names.map((n) => [n, n]), ['__other', 'Another name…']], cur)}</select>`;
  };
  const condLine = (c, i, j) => {
    const d = FIELDS[c.f];
    const at = `${i}:${j}`;
    return `<div class="cline"><span class="cl-k">${condLabel(c.f)}</span>
      ${
        d.kind === 'flag'
          ? '<span class="grow"></span>'
          : d.kind === 'num'
            ? `<span class="faint">at least</span><input type="number" min="1" max="100000000" data-cv="${at}" value="${Number(c.v)}" aria-label="${esc(d.label)}"><span class="grow"></span>`
            : WATCH[c.f] && !TYPED.has(c)
              ? pickSeen(c, at, d)
              : `<input class="grow" data-cv="${at}" maxlength="200" value="${esc(c.v ?? '')}" placeholder="${esc(WATCH[c.f] ? `Name of the ${WATCH[c.f].one}` : d.hint)}" aria-label="${esc(d.label)}">`
      }
      ${F.items.length > 1 ? `<button type="button" class="btn ghost small" data-call="${at}" title="Use this condition on every row">All rows</button>` : ''}
      <button type="button" class="btn ghost small" data-crm="${at}" aria-label="Remove condition">${icon('x')}</button></div>`;
  };
  // A row reads as a line. Clicking it opens its editor in place; one is open at a time.
  const closed = (it, i) => `<div class="irow"><button type="button" class="irow-main" data-open="${i}">
      <span class="irow-text${it.type === 'question' && !it.text?.trim() ? ' faint' : ''}">${esc(titleOf(it))}</span>
      <span class="irow-meta">${esc([kindOf(it), trigWords(it)].filter(Boolean).join(' · '))}</span></button>
      <button type="button" class="btn ghost small" data-rm="${i}" aria-label="Remove ${esc(titleOf(it))}">${icon('x')}</button></div>`;
  const opened = (it, i) => `<div class="iedit${F.fresh ? ' fresh' : ''}">
      ${
        it.type === 'measure' && it.id
          ? `<b class="imetric-t" title="A saved measure keeps what it counts. Add another for something else.">${esc(METRICS[it.metric].label)}</b>`
          : it.type === 'measure'
            ? `<select data-metric="${i}" class="imetric" aria-label="Measure">${Object.entries(METRICS)
                .map(([k, m]) => `<option value="${k}"${it.metric === k ? ' selected' : ''}>${m.label}</option>`)
                .join('')}</select>`
            : `<textarea data-text="${i}" rows="2" maxlength="${ME.limits.maxQuestionLength}" placeholder="Write your question" aria-label="Question">${esc(it.text ?? '')}</textarea>
        <div class="iedit-line"><span class="iedit-l">Answer</span><span class="vs">${[
          ['yes_no', 'Yes or no'],
          ['text', 'In words'],
        ]
          .map(
            ([k, l]) =>
              `<button type="button" data-kind="${i}:${k}" class="${it.kind === k ? 'on' : ''}">${l}</button>`,
          )
          .join('')}</span></div>
        ${
          it.kind === 'yes_no'
            ? `<div class="iedit-line"><span class="iedit-l">Good answer</span><span class="vs">${[
                ['yes', 'Yes'],
                ['no', 'No'],
              ]
                .map(
                  ([k, l]) =>
                    `<button type="button" data-good="${i}:${k}" class="${(it.good === 'no') === (k === 'no') ? 'on' : ''}" aria-pressed="${(it.good === 'no') === (k === 'no')}">${l}</button>`,
                )
                .join('')}</span></div>`
            : `<div class="iedit-line"><span class="iedit-l"></span><label class="check"><input type="checkbox" data-bad="${i}"${it.problems ? ' checked' : ''}><span>Counts as a problem</span></label></div>`
        }`
      }
      <div class="iedit-line top"><span class="iedit-l">When</span><div class="iconds">
        <div class="trig-base" title="One prompt, until the agent stops"><b>After each task</b></div>
        ${it.conditions.length ? `<div class="trig-and">and, in that task</div>${it.conditions.map((c, j) => condLine(c, i, j)).join('')}` : ''}
        ${
          it.conditions.length < 6
            ? `<select data-cadd="${i}" aria-label="Add a condition"><option value="">+ Condition</option>${Object.keys(
                FIELDS,
              )
                .filter((f) => !it.conditions.some((c) => c.f === f))
                .map((f) => `<option value="${f}">${condLabel(f)}</option>`)
                .join('')}</select>`
            : ''
        }</div></div>
      <div class="iedit-foot"><button type="button" class="btn ghost small bad" data-rm="${i}">Remove</button><span class="grow"></span><button type="button" class="btn small" data-done>Done</button></div></div>`;
  // What the campaign watches: one skill, server or routine for every piece, or files and a command. Changing it changes every piece.
  const BASES = ['skill', 'mcp', 'routine', 'project', 'model', 'files', 'command'];
  const baseOf = () =>
    BASES.find(
      (f) =>
        F.items.length &&
        (f !== 'routine' || F.runsIn === ALL_TASKS) && // the row above says the routine
        F.items.every((it) => it.conditions.some((c) => c.f === f)),
    );
  const baseVal = (f) => {
    const vs = new Set(F.items.map((it) => String(it.conditions.find((c) => c.f === f)?.v ?? '')));
    return vs.size === 1 ? [...vs][0] : null;
  };
  const watchRow = () => {
    const f = baseOf();
    if (!f) return '';
    const v = baseVal(f);
    const label = f === 'project' ? 'Only if it ran in' : 'Only if it used';
    // Where they share more than one thing, the second is said beside the first: it can only be changed question by question.
    const rest = sharedBase(F.items).filter((c) => c.f !== f && c.f !== 'routine');
    const and = rest.length
      ? `<span class="faint">and ${esc(whenWords({ conditions: rest }).replace(/^After each task that /, ''))}</span>`
      : '';
    if (v == null)
      return `<div class="brow"><label>${label}</label><span class="faint">Each question or measure has its own ${esc(WATCH[f]?.one ?? FIELDS[f].label.toLowerCase())}</span></div>`;
    if (WATCH[f]) {
      const seen = WATCH[f].seen(w);
      const names = v && !seen.some((n) => n.toLowerCase() === v.toLowerCase()) ? [v, ...seen] : seen;
      return `<div class="brow"><label for="f-base">${label}</label><div class="cp-line"><select id="f-base" data-base="${f}">${opts([['', WATCH[f].any], ...names.map((n) => [n, f === 'mcp' ? `The ${n} server` : `The ${WATCH[f].one} ${n}`])], v)}</select>${and}</div></div>`;
    }
    return `<div class="brow"><label for="f-base">${f === 'files' ? 'Files like' : 'Command like'}</label><input id="f-base" class="grow" data-base="${f}" maxlength="200" value="${esc(v)}" placeholder="${esc(FIELDS[f].hint ?? '')}"></div>`;
  };
  // What to know before it is saved: who it reaches, what to fix, then the ClaudeQL lines, folded.
  const summary = () => {
    const qs = F.items.filter((it) => it.type === 'question' && it.text?.trim());
    const ms = F.items.filter((it) => it.type === 'measure');
    const { t, reach, off } = cnReachOf(folks, F.targets);
    const always = qs.filter((it) => !it.conditions.length).length;
    const warn = [
      !F.name.trim() ? 'Give it a name' : '',
      !qs.length && !ms.length ? 'Add a question or a measure' : '',
      folks.length && !reach.length ? 'Nobody is in this campaign' : '',
      reach.length && off?.length === reach.length ? 'Nobody in it has Claude Code connected' : '',
      always ? `${plural(always, 'question')} asked after every task` : '',
    ].filter(Boolean);
    const answer = qs.length ? whoAnswers(!t.everyone) : '';
    return `${folks.length ? `<p>Reaches ${reachCount({ t, reach, off })}</p>` : ''}
      ${answer ? `<p>${answer}</p>` : ''}
      ${paceWords(qs.length, w) ? `<p>${esc(paceWords(qs.length, w))}</p>` : ''}
      ${warn.map((x) => `<p class="cp-warn">${esc(x)}</p>`).join('')}
      ${F.items.length ? `<details class="cc-ql"><summary>Show as ClaudeQL</summary><ol class="cp-sum-ql">${F.items.map((it) => `<li><code class="cp-ql">${cpLine(it.type === 'measure' ? it : { ...it, text: it.text?.trim() || '…' })}</code></li>`).join('')}</ol></details>` : ''}`;
  };
  const askForm = () =>
    id
      ? {
          about: shortCampaign(F.name) || 'this campaign',
          context: `the ClaudeQL campaign ${quoted(F.name)}, id ${id}`,
          suggestions: [
            {
              text: 'Change it with Claude',
              prompt: `/claudeql:campaign Change the campaign ${quoted(F.name)} (id ${id}): `,
            },
          ],
        }
      : {
          about: 'this new campaign',
          suggestions: [{ text: 'Write it with Claude', prompt: `/claudeql:campaign ${F.name}`.trimEnd() + ' ' }],
        };
  main.ask = askForm();
  // How long a new one asks, and what that costs, as the short form says it.
  const pace = new Map();
  const cost = id
    ? null
    : api('/api/app/ask-cost')
        .then((r) => r.cost)
        .catch(() => null);
  const estimate = async () => {
    const q = paceQuery(F);
    if (q != null && !pace.has(q))
      pace.set(
        q,
        api(`/api/app/ask-pace?${q}`)
          .then((r) => r.tasks)
          .catch(() => 0),
      );
    const [usd, tasks] = await Promise.all([cost, pace.get(q) ?? 0]);
    const el = $(main, '#f-est');
    if (el && q === paceQuery(F))
      el.textContent = untilWords({
        goal: F.goal,
        tasks,
        cost: usd,
        asks: F.items.some((it) => it.type === 'question'),
      });
  };
  const paint = () => {
    const el = $(main, '#f-sum');
    if (el) el.innerHTML = summary();
  };
  const draw = () => {
    const picked = F.targets.everyone
      ? '<span class="cp-who">Everyone</span>'
      : [
          ...F.targets.teams
            .map(team)
            .filter(Boolean)
            .map(
              (t) =>
                `<span class="cp-who">${esc(t.name)}<button type="button" data-pick="team:${esc(t.id)}" aria-label="Remove ${esc(t.name)}">${icon('x')}</button></span>`,
            ),
          ...F.targets.people
            .map(person)
            .filter(Boolean)
            .map(
              (p) =>
                `<span class="cp-who">${esc(p.name)}<button type="button" data-pick="person:${esc(p.id)}" aria-label="Remove ${esc(p.name)}">${icon('x')}</button></span>`,
            ),
        ].join('');
    const box = (on) => `<span class="cb${on ? ' on' : ''}">${on ? icon('check') : ''}</span>`;
    const full = F.items.length >= 12;
    /** The questions, or the measures, under the heading the short form has for them. */
    const part = (title, type) => {
      const rows = F.items.map((it, i) => (it.type !== type ? '' : F.open === i ? opened(it, i) : closed(it, i)));
      return rows.some(Boolean)
        ? `<h2 class="cp-h">${title}</h2><div class="cp-rows ilist">${rows.join('')}</div>`
        : '';
    };
    const routines = w.routines ?? [];
    const runsAfter = opts(
      [
        [ALL_TASKS, 'After each task'],
        ['', 'After each run of a routine'],
        ...(F.runsIn && F.runsIn !== ALL_TASKS && !routines.includes(F.runsIn)
          ? [F.runsIn, ...routines]
          : routines
        ).map((n) => [n, `After each run of ${n}`]),
      ],
      F.runsIn,
    );
    const word = F.items.some((it) => it.type === 'question') ? 'tasks answered' : 'tasks';
    const goals = [...new Set([...GOALS, F.goal ?? GOAL])].sort((a, b) => a - b);
    // A saved one has its goal on its own page.
    const until = id
      ? ''
      : `<div class="brow"><label for="f-goal">Until</label><div class="cp-line"><select id="f-goal">${opts([...goals.map((n) => [n, `${n} ${word}`]), ['', 'you turn it off']], F.goal ?? '')}</select><span class="faint num" id="f-est"></span></div></div>`;
    titled(main, id ? `Edit ${shortCampaign(F.name) || 'campaign'}` : 'New campaign');
    main.innerHTML = `${headHtml({
      path: [
        { label: 'Campaigns', href: '#/home/campaigns' },
        ...(id ? [{ label: shortCampaign(F.name) || 'Campaign', full: F.name, href: `#/c/${u(id)}` }] : []),
        { label: id ? 'Edit' : 'New campaign' },
      ],
      toolsHtml: id
        ? `<a class="btn small ghost f-cancel" href="#/c/${u(id)}">Cancel</a><button type="button" class="btn primary" id="f-save">Save</button>`
        : '<button type="button" class="btn small ghost" id="f-draft">Save as draft</button><button type="button" class="btn primary" id="f-save">Turn on</button>',
    })}
      <div class="cp-builder">
        <div class="cp-rows"><div class="brow"><label for="f-name">Name</label><input id="f-name" maxlength="40" value="${esc(F.name)}" placeholder="Ship-change skill"></div></div>
        ${part('Agents are asked', 'question') + part('Also recorded', 'measure') || '<div class="cp-rows ilist"><div class="nodata">Nothing yet</div></div>'}
        ${full ? '' : `<a class="cc-link cp-add" href="#/add/${u(key)}">${icon('plus')}Add a question or measure</a>`}
        <div class="cp-rows cp-when"><div class="brow"><label for="f-runs">When</label><select id="f-runs" class="grow">${runsAfter}</select></div>${watchRow()}
          <div class="brow"><label>Who</label><div class="picker">${picked}<span class="dl"${namesHidden() ? ' hidden' : ''}><button type="button" class="btn ghost small" data-dl="start">Change</button>
            <span class="pop dl-pop dl-menu picklist"><button type="button" data-pick="everyone">${box(F.targets.everyone)}Everyone</button>
              ${ME.teams.length ? `<span class="pop-k">Teams</span>${ME.teams.map((t) => `<button type="button" data-pick="team:${esc(t.id)}">${box(F.targets.teams.includes(t.id))}${esc(t.name)}<span class="faint">${plural(t.members, 'person', 'people')}</span></button>`).join('')}` : ''}
              <span class="pop-k">People</span>${ME.people.map((p) => `<button type="button" data-pick="person:${esc(p.id)}">${box(F.targets.people.includes(p.id))}${avatar(p.name)}${esc(p.name)}</button>`).join('')}</span></span></div></div>
          ${until}</div>
        <div class="cp-sum" id="f-sum">${summary()}</div>
        ${id ? '<button type="button" class="cc-link bad" id="f-del">Delete campaign</button>' : ''}</div>
      <datalist id="skills">${w.skills.map((x) => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="mcps">${(w.mcps ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="projects">${(w.projects ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="models">${(w.models ?? []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
    wireMenus(main);
    const open = (i) => {
      F.open = i;
      F.fresh = true;
      draw();
      F.fresh = false;
    };
    $(main, '#f-name').oninput = (e) => {
      F.name = e.target.value;
      F.autoName = false;
      // What the line offers carries the name typed so far.
      if (!id) askAbout(askForm());
    };
    const builder = $(main, '.cp-builder');
    builder.addEventListener('input', paint);
    builder.addEventListener('change', paint);
    if (!id)
      $(main, '[data-back]').onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        newUi().back();
      };
    const base = $(main, '#f-base');
    if (base) {
      base.oninput = () => {
        const f = base.dataset.base;
        const v = base.value.trim();
        F.items.forEach((it) => {
          const c = it.conditions.find((x) => x.f === f);
          if (c) c.v = v || (FIELDS[f].kind === 'pattern' ? '' : null);
        });
        if (F.autoName && WATCH[f]) {
          F.name = nameOf({ ask: F.ask, from: f, v }) || F.name;
          $(main, '#f-name').value = F.name;
        }
        if (base.tagName === 'SELECT') draw();
      };
    }
    if (!id) {
      $(main, '#f-goal').onchange = (e) => {
        F.goal = Number(e.target.value) || null;
        estimate();
      };
      estimate();
    }
    $(main, '#f-runs').onchange = (e) => {
      F.runsIn = e.target.value;
      F.items.forEach((it) => withRunsIn(it, F.runsIn));
      draw();
    };
    $$(main, '[data-pick]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const [kind, tid] = b.dataset.pick.split(':');
        const t = F.targets;
        if (kind === 'everyone') F.targets = { everyone: true, teams: [], people: [] };
        else {
          const list = kind === 'team' ? t.teams : t.people;
          const k = list.indexOf(tid);
          if (k >= 0) list.splice(k, 1);
          else list.push(tid);
          t.everyone = !t.teams.length && !t.people.length;
        }
        // The menu stays open for the next pick, where it was: same scroll, same row.
        const pop = b.closest('.dl.open .dl-pop');
        const at = pop?.scrollTop;
        draw();
        if (!pop) return;
        const now = $(main, '.picker .dl-pop');
        openMenu($(main, '.picker [data-dl]'), now, { at: null });
        now.scrollTop = at;
        now.querySelector(`[data-pick="${CSS.escape(b.dataset.pick)}"]`)?.focus({ preventScroll: true });
      };
    });
    const at = (el, k) => {
      const [i, j] = el.dataset[k].split(':').map(Number);
      return [F.items[i], j, i];
    };
    $$(main, '[data-open]').forEach((b) => {
      b.onclick = () => open(Number(b.dataset.open));
    });
    $$(main, '[data-done]').forEach((b) => {
      b.onclick = () => {
        F.open = null;
        draw();
      };
    });
    $$(main, '[data-text]').forEach((el) => {
      el.oninput = () => {
        const was = F.items[el.dataset.text].kind;
        const it = guessTone(Object.assign(F.items[el.dataset.text], { text: el.value }));
        if (it.kind !== was) {
          // its answer has other controls: the row is drawn again, the cursor stays
          const at = el.selectionStart;
          draw();
          const again = $(main, `[data-text="${el.dataset.text}"]`);
          again?.focus();
          again?.setSelectionRange(at, at);
          return;
        }
        const bad = $(main, `[data-bad="${el.dataset.text}"]`);
        if (bad) bad.checked = Boolean(it.problems);
        $$(main, `[data-good^="${el.dataset.text}:"]`).forEach((b) => {
          const on = b.dataset.good.endsWith(it.good === 'no' ? ':no' : ':yes');
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', String(on));
        });
      };
      el.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          F.open = null;
          draw();
        }
      };
    });
    $$(main, '[data-kind]').forEach((b) => {
      b.onclick = () => {
        const [i, k] = b.dataset.kind.split(':');
        Object.assign(F.items[i], { kind: k, picked: true });
        guessTone(F.items[i]);
        draw();
      };
    });
    $$(main, '[data-good]').forEach((b) => {
      b.onclick = () => {
        const [i, k] = b.dataset.good.split(':');
        Object.assign(F.items[i], { good: k, told: true });
        draw();
        $(main, `[data-good="${i}:${k}"]`)?.focus();
      };
    });
    $$(main, '[data-bad]').forEach((el) => {
      el.onchange = () => {
        Object.assign(F.items[el.dataset.bad], { problems: el.checked, told: true });
      };
    });
    $$(main, '[data-metric]').forEach((el) => {
      el.onchange = () => {
        F.items[el.dataset.metric].metric = el.value;
      };
    });
    $$(main, '[data-cv]').forEach((el) => {
      el.oninput = () => {
        const [it, j] = at(el, 'cv');
        const c = it.conditions[j];
        if (el.dataset.pick != null && el.value === '__other') {
          TYPED.add(c);
          c.v = null;
          draw();
          $(main, `input[data-cv="${el.dataset.cv}"]`)?.focus();
          return;
        }
        c.v =
          FIELDS[c.f].kind === 'num'
            ? Math.max(1, Number(el.value) || 1)
            : el.value.trim() || (FIELDS[c.f].kind === 'pattern' ? '' : null);
      };
    });
    $$(main, '[data-crm]').forEach((b) => {
      b.onclick = () => {
        const [it, j] = at(b, 'crm');
        it.conditions.splice(j, 1);
        draw();
      };
    });
    $$(main, '[data-call]').forEach((b) => {
      b.onclick = () => {
        const [it, j] = at(b, 'call');
        const c = it.conditions[j];
        for (const other of F.items) {
          if (other === it) continue;
          const k = other.conditions.findIndex((x) => x.f === c.f);
          if (k >= 0) other.conditions[k] = { ...c };
          else if (other.conditions.length < 6) other.conditions.push({ ...c });
        }
        toast('Set on all rows');
      };
    });
    $$(main, '[data-cadd]').forEach((el) => {
      el.onchange = () => {
        if (el.value) {
          F.items[el.dataset.cadd].conditions.push(blankCond(el.value));
          draw();
          $(main, '.iconds .cline:last-of-type input')?.focus();
        }
      };
    });
    // A saved row that holds answers or measured tasks loses them on Save: the person says yes first.
    $$(main, '[data-rm]').forEach((b) => {
      b.onclick = async () => {
        if (!(await takeOut(F, F.items[Number(b.dataset.rm)], () => leave(b.closest('.iedit') ?? b.closest('.irow')))))
          return;
        F.open = null;
        draw();
      };
    });
    const cancel = $(main, '.f-cancel');
    if (cancel)
      cancel.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        dropEdit(id);
        toCampaign(id);
      };
    const save = (on, btn) => saveForm(F, { on, btn, openRow: open });
    $(main, '#f-save').onclick = (e) => save(true, e.currentTarget);
    const draft = $(main, '#f-draft');
    if (draft) draft.onclick = (e) => save(false, e.currentTarget);
    const del = $(main, '#f-del');
    if (del) {
      del.onclick = async () => {
        if (
          !(await ppConfirm({
            title: `Delete ${esc(F.name)}?`,
            text: 'The answers and measures it collected go with it. This cannot be undone.',
            ok: 'Delete',
          }))
        )
          return;
        try {
          await api(`/api/app/campaigns/${u(id)}/delete`, {});
          dropEdit(id);
          toast(`${shortCampaign(F.name)} is deleted`);
          location.replace('#/campaigns');
        } catch (e) {
          toast(e.message, true);
        }
      };
    }
  };
  draw();
  F.fresh = false;
  if (F.focus) {
    F.focus = false;
    const at = () => $(main, '[data-text]')?.focus();
    if (main.isConnected) at();
    setTimeout(at, 60);
  }
}

/** Adding data is its own page: write your own, or pick from ideas by topic. It fills the campaign being edited. */
export async function addPage(main, key) {
  const back = key === 'new' ? newUi().editHref(FORM) : `#/edit/${u(key)}`;
  if (FORM?.key !== key) {
    location.hash = back;
    return;
  }
  const F = FORM;
  // A new row watches what the whole campaign watches (or, with nothing shared, what the row above it watches).
  const inherit = () => {
    const common = sharedBase(F.items);
    return (common.length ? common : (F.items.at(-1)?.conditions ?? []).filter((c) => BASE_FIELDS.includes(c.f))).map(
      (c) => ({ ...c }),
    );
  };
  // An idea is built with the campaign's own watched name, so it never comes in with an empty skill or project.
  const ideaOf = (topic, x) => {
    const own = inherit();
    const pattern =
      ['files', 'command'].includes(topic.base) && !own.some((c) => c.f === topic.base)
        ? baseConditions(topic.base, topic.pattern ?? '')
        : [];
    const conditions = [...own, ...pattern, ...whenOf(x.when)].map((c) => ({ ...c }));
    return x.type === 'measure'
      ? { type: 'measure', metric: x.metric, conditions }
      : {
          type: 'question',
          text: x.text,
          kind: x.kind,
          good: x.good ?? 'yes',
          problems: Boolean(x.problems),
          told: true,
          conditions,
        };
  };
  const topics = PRESETS.filter((p) => p.items.length);
  const draw = () => {
    const left = 12 - F.items.length;
    const topic = topics.find((p) => p.id === F.topic) ?? topics[0];
    const recs = topic.items.map((x) => ideaOf(topic, x));
    const common = sharedBase(F.items);
    const skip = common.map((c) => c.f);
    const has = (x) => F.items.some((it) => sameItem(it, x, skip));
    const meta = (x) =>
      [x.type === 'measure' ? '' : x.kind === 'yes_no' ? 'Yes / No' : 'Text', whenWords(x, { base: common })]
        .filter(Boolean)
        .join(' · ');
    const pickRow = (attr, text, sub, on) =>
      `<button type="button" class="ca-row${on ? ' on' : ''}" ${attr} aria-pressed="${on}"${!on && !left ? ' disabled' : ''}><span class="ca-t">${esc(text)}</span>${sub ? `<span class="ca-s">${esc(sub)}</span>` : ''}${icon(on ? 'check' : 'plus')}</button>`;
    titled(main, `Add to ${shortCampaign(F.name) || 'campaign'}`);
    main.innerHTML = `${headHtml({ path: [{ label: 'Campaigns', href: '#/home/campaigns' }, { label: shortCampaign(F.name) || (F.id ? 'Campaign' : 'New campaign'), full: F.name || undefined, href: back }, { label: 'Add' }], toolsHtml: `<span class="faint num">${F.items.length} of 12</span><a class="btn small primary" href="${back}">Done</a>` })}
      <div class="addpage">
      <button type="button" class="ca-row own" id="own"${left ? '' : ' disabled'}><span class="ca-t">Write your own question</span>${icon('chevron')}</button>
      <div class="cl-gh"><h2 class="cp-h">Ideas</h2>${filterBar([{ key: 'topic', label: 'Topic', value: topic.id, options: topics.map((p) => [p.id, p.name]) }], { clear: false })}</div>
      <div class="cp-rows">${recs.map((x, i) => (x.type === 'measure' ? '' : pickRow(`data-rec="${i}"`, x.text, meta(x), has(x)))).join('')}</div>
      <h2 class="cp-h">Measures</h2>
      <div class="cp-rows">${Object.entries(METRICS)
        .map(([k, m]) =>
          pickRow(
            `data-m="${k}"`,
            m.label,
            '',
            F.items.some((it) => it.type === 'measure' && it.metric === k),
          ),
        )
        .join('')}</div>
      </div>`;
    // A click adds; a second click takes it back, asking first when it holds data; a third brings the same row back.
    const flip = async (match, make) => {
      const it = F.items.find(match);
      if (it) {
        if (!(await takeOut(F, it))) return;
      } else if (!putBack(F, match)) F.items.push(make());
      F.open = null;
      const was = document.activeElement?.dataset ?? {};
      draw();
      (was.m ? $(main, `[data-m="${was.m}"]`) : was.rec ? $(main, `[data-rec="${was.rec}"]`) : null)?.focus({
        preventScroll: true,
      });
    };
    $(main, '#own').onclick = () => {
      F.items.push({ type: 'question', text: '', kind: 'yes_no', good: 'yes', problems: false, conditions: inherit() });
      Object.assign(F, { open: F.items.length - 1, focus: true });
      location.hash = back;
    };
    $$(main, '[data-m]').forEach((b) => {
      b.onclick = () =>
        flip(
          (it) => it.type === 'measure' && it.metric === b.dataset.m,
          () => ({ type: 'measure', metric: b.dataset.m, conditions: inherit() }),
        );
    });
    bindFilterBar(main, (patch) => {
      if (patch.topic) {
        F.topic = patch.topic;
        draw();
        $(main, '.fb[data-fb="topic"] .fb-btn')?.focus();
      }
    });
    $$(main, '[data-rec]').forEach((b) => {
      const x = recs[Number(b.dataset.rec)];
      b.onclick = () =>
        flip(
          (it) => sameItem(it, x, skip),
          () => x,
        );
    });
  };
  draw();
}

/** Conditions whose skill or server name is typed, not picked. */
const TYPED = new WeakSet();
