// Turning a campaign on and off: who it reaches, what is said before, and the switch.
import { METRICS, PRESETS, paceWords, sharedBase } from './presets.mjs';
import { shortCampaign } from './graph-data.mjs';
import { swapTo } from './routes.mjs';
import { esc } from './compare.mjs';
import { plural, dateLabel, u, $$, toast, undoToast, pause, fmtUsd, sw, SW_WORD, swSet } from './ui.mjs';
import { api, team, startBadge, person, setSTART, namesHidden, whoAnswers } from './api.mjs';
import { render } from './pages.mjs';
import { whenWords } from './campaign-words.mjs';
import { FORM, fromPreset, newUi, setFORM } from './campaign-form.mjs';
import { GOAL } from './newcampaign.mjs';
import { stateWord } from './campaign-words.mjs';

/** Who a campaign's targets reach, from the people list: everyone in it, and those with no machine connected (null: names are hidden, nobody is told). */
export const cnReachOf = (people, targets) => {
  const t = targets ?? { everyone: true, teams: [], people: [] };
  const reach = people.filter(
    (p) => t.everyone || (t.people ?? []).includes(p.id) || p.teams.some((id) => (t.teams ?? []).includes(id)),
  );
  return { t, reach, off: namesHidden() ? null : reach.filter((p) => !p.connections) };
};
/** How many people that is, in words: "4 people, 3 connected". asks: it has a question, so it also says how many answer, when not all do. */
export const reachCount = ({ t, reach, off }, asks) => {
  const answer = asks ? whoAnswers(!t.everyone) : '';
  return [
    t.everyone && answer ? answer : plural(reach.length, 'person', 'people'),
    off ? `${reach.length - off.length} connected` : '',
    t.everyone ? '' : answer,
  ]
    .filter(Boolean)
    .join(', ');
};

/**
 * Before a campaign is turned on: who gets it, what their agents will do, and what to know first.
 * Resolves true when the person says Turn on.
 * onlyWarnings: resolve true with no dialog unless nobody is reached or nobody reached has Claude Code connected.
 */
export async function confirmDeploy(
  { name, targets, items, goal = GOAL },
  { editable = false, onlyWarnings = false } = {},
) {
  const [{ people }, ask, ws] = await Promise.all([
    api('/api/app/people'),
    onlyWarnings ? {} : api('/api/app/ask-cost').catch(() => ({})),
    onlyWarnings ? {} : api('/api/app/workspace').catch(() => ({})),
  ]);
  const { t, reach, off } = cnReachOf(people, targets);
  const blocking = !reach.length || off?.length === reach.length;
  if (onlyWarnings && !blocking) return true;
  const qs = items.filter((x) => x.type === 'question');
  const nq = qs.length;
  const nm = items.length - nq;
  const always = qs.filter((x) => !(x.conditions ?? []).length).length;
  // What they all wait for is said once, and beside one only what it adds.
  const base = sharedBase(items);
  const when = base.length
    ? whenWords({ conditions: base })
    : items.some((x) => x.conditions?.length)
      ? ''
      : 'After every task';
  const who = t.everyone
    ? 'Everyone'
    : [
        ...(t.teams ?? [])
          .map((id) => team(id))
          .filter(Boolean)
          .map((x) => `${x.emoji} ${x.name}`),
        ...people.filter((p) => (t.people ?? []).includes(p.id)).map((p) => p.name),
      ].join(', ');
  const names = (list) =>
    `${list
      .slice(0, 3)
      .map((p) => esc(p.name))
      .join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;
  const warns = [
    !reach.length ? 'Nobody is in this campaign' : '',
    reach.length && off?.length === reach.length
      ? 'Nobody in it has Claude Code connected'
      : off?.length
        ? `Not connected: ${names(off)}`
        : '',
    always > 3 ? `${plural(always, 'question')} asked after every task` : '', // up to three is what a task answers anyway
  ].filter(Boolean);
  const d = document.createElement('dialog');
  d.className = 'ask deploy';
  d.setAttribute('aria-labelledby', 'cn-dlg-t');
  d.innerHTML = `<h3 id="cn-dlg-t">Turn on ${esc((name || 'this campaign').replace(/\?+$/, ''))}?</h3>
    <dl class="cd-facts">
      <div><dt>Who</dt><dd>${esc(who || 'Nobody')}<small>${reachCount({ t, reach, off }, nq > 0)}</small></dd></div>
      ${when ? `<div><dt>When</dt><dd>${esc(when)}</dd></div>` : ''}
      ${nq ? `<div><dt>Asks</dt><dd>${plural(nq, 'question')}${ask.cost != null ? `<small>about ${fmtUsd(ask.cost)} a task</small>` : ''}</dd></div>` : ''}
      ${nm ? `<div><dt>Records</dt><dd>${plural(nm, 'measure')}</dd></div>` : ''}
    </dl>
    ${
      items.length
        ? `<ul class="cd-list">${items
            .slice(0, 10)
            .map(
              (x) =>
                `<li><span>${esc(x.type === 'measure' ? (METRICS[x.metric]?.label ?? x.metric) : x.text)}</span>${whenWords({ conditions: x.conditions }, { base }) ? `<small>${esc(whenWords({ conditions: x.conditions }, { base }))}</small>` : ''}</li>`,
            )
            .join('')}</ul>`
        : ''
    }
    ${paceWords(nq, ws) ? `<p class="cd-note">${esc(paceWords(nq, ws))}</p>` : ''}
    ${warns.map((w) => `<p class="cd-warn">${w}</p>`).join('')}
    <div class="ask-actions">${editable ? '<button type="button" class="btn ghost" data-edit>Change first</button><span class="grow"></span>' : ''}<button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn primary" data-ok${blocking ? '' : ' autofocus'}>${blocking ? 'Turn on anyway' : 'Turn on'}</button></div>`;
  document.body.append(d);
  return new Promise((done) => {
    let ok = false;
    d.addEventListener('close', () => {
      d.remove();
      done(ok);
    });
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('[data-ok]').onclick = () => {
      ok = true;
      d.close();
    };
    if (editable) {
      d.querySelector('[data-edit]').onclick = () => {
        // The same campaign, opened in the editor: nothing is turned on until Turn on is pressed there.
        setFORM({
          key: 'new',
          id: null,
          name,
          topic: PRESETS[0].id,
          open: null,
          fresh: false,
          targets: t,
          goal,
          items: items.map((x) => ({
            type: x.type,
            metric: x.metric,
            text: x.text,
            kind: x.kind ?? 'yes_no',
            good: x.good ?? 'yes',
            problems: Boolean(x.problems),
            conditions: (x.conditions ?? []).map((c) => ({ ...c })),
          })),
        });
        d.close();
        location.hash = newUi().open(FORM);
      };
    }
    d.showModal();
  });
}
/** Creates a campaign once the person has confirmed, then opens it. */
async function deployNew(body) {
  if (!(await confirmDeploy(body, { editable: true }))) return false;
  const { id } = await api('/api/app/campaigns', body);
  toast(`${body.name} is on`);
  if (/^#\/(new|edit)/.test(location.hash)) swapTo(`#/c/${u(id)}`);
  else location.hash = `#/c/${u(id)}`;
  return true;
}
/** The ready-made campaign of one skill: what its runs cost and what agents say after them. Resolves true once it is deployed. */
export function deploySkill(name) {
  const p = PRESETS.find((x) => x.id === 'skill');
  return deployNew({
    name: `${name} skill`.slice(0, 40),
    base: null,
    goal: GOAL,
    targets: { everyone: true, teams: [], people: [] },
    items: p.items.filter((x) => !x.rec).map(fromPreset({ ...p, pattern: name })),
  });
}
/** Deploy buttons on the campaigns of a view: the same confirmation as on the campaign's page, then the view is drawn again. */
export function bindDeploys(main) {
  $$(main, '[data-deploy]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const d = await api(`/api/app/campaigns/${u(btn.dataset.deploy)}`);
        if (!(await confirmDeploy({ name: d.campaign.name, targets: d.campaign.targets, items: d.items }))) return;
        await api(`/api/app/campaigns/${u(d.campaign.id)}`, { active: true });
        toast(`${d.campaign.name} is on`);
        render();
      } catch (e) {
        toast(e.message, true);
      }
    };
  });
}

export const GOALS = [10, 20, 50, 100, 200, 500];

/** What a campaign runs after, in words ("team:ship-change", "Linear server"), or '' when it runs after every task. */
export function cpAfterWords(c) {
  if (c.afterText != null) return c.afterText;
  const cv = c.covers ?? {};
  const any = {
    skill: 'any skill',
    mcp: 'any server',
    routine: 'any routine',
    project: 'any project',
    model: 'any model',
  };
  const word = (f, n) =>
    n === '*'
      ? any[f]
      : f === 'mcp'
        ? `${n} server`
        : f === 'routine'
          ? `the routine ${n}`
          : f === 'project'
            ? `${n} project`
            : f === 'model'
              ? `the model ${n}`
              : n;
  const names = ['skill', 'mcp', 'routine', 'project', 'model'].flatMap((f) => (cv[f] ?? []).map((n) => word(f, n)));
  if (!names.length && c.baseValue)
    names.push(
      c.base === 'project'
        ? `${c.baseValue} project`
        : c.base === 'model'
          ? `the model ${c.baseValue}`
          : String(c.baseValue),
    );
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ');
}
/**
 * The plain why of a campaign with no answer yet, in one register: "No task used team:ship-change since 9 Dec",
 * "… · no machine in it ran Claude Code this week", "Off · nothing is asked", "Draft · turn it on to start asking".
 */
export function cpReason(c) {
  const s = c.status ?? {};
  if (s.state === 'draft') return 'Draft · turn it on to start asking';
  if (!c.active) return 'Off · nothing is asked';
  const since = dateLabel(s.at ?? c.since);
  const reasons = s.reasons ?? [];
  if (reasons.some((r) => r.kind === 'nobody')) return 'It asks nobody: who it asked has left';
  if (reasons.some((r) => r.kind === 'cap')) return "Today's questions are used up · it asks again tomorrow";
  // A task was counted: it waits for an answer, not for a task.
  if (s.runs > 0) return 'No answer yet';
  const ran = reasons.find((r) => r.kind === 'ran');
  const idle = reasons.find((r) => r.kind === 'idle');
  const machines = reasons.find((r) => r.kind === 'machines');
  const after = idle?.name ?? cpAfterWords(c);
  if (!ran && Date.now() - Date.parse(s.at ?? c.since) < 864e5 && !(machines && !machines.n))
    return 'Waiting for the first task in a new Claude Code session'; // just turned on: nothing is wrong
  const what = ran
    ? `No answer yet · ${ran.name} last ran ${dateLabel(ran.at)}`
    : after
      ? `No task used ${after} since ${since}`
      : `No task since ${since}`;
  if (machines && !machines.n) return `${what} · no machine in it ran Claude Code this week`;
  if (machines && !ran && !after) return `No task since ${since} · ${plural(machines.n, 'machine')} active this week`;
  return what;
}
/**
 * Turns a campaign on or off where it is: on asks first (its impact, confirmDeploy), then the save shown on the control,
 * "X is live · Undo", and the Campaigns badge. after(): what the page does once it changed (and again after an undo).
 * Resolves true when it changed. A press while the last one is still at work does nothing. leave: after() opens another page, so nothing is waited for here.
 */
export async function cpSwitchTo(c, on, { after, button, leave = false } = {}) {
  if (button?.dataset.wait) return false;
  if (button) button.dataset.wait = '1';
  try {
    // What agents will be asked is said before: a list of campaigns has the counts only.
    if (
      on &&
      !(await confirmDeploy({
        name: shortCampaign(c.name),
        targets: c.targets,
        items: c.items ?? (await api(`/api/app/campaigns/${u(c.id)}`)).items,
      }))
    )
      return false;
    const set = async (v) => {
      await api(`/api/app/campaigns/${u(c.id)}`, { active: v });
      c.active = v;
      setSTART(null);
      startBadge();
    };
    // The control shows the deploy while it is saved, then the new state, before the page draws again.
    cpStateSet(button, on ? 'busy-on' : 'busy-off');
    try {
      await Promise.all([set(on), pause(on && !leave ? 900 : 250)]);
    } catch (e) {
      cpStateSet(button, c.active ? 'on' : 'off');
      throw e;
    }
    const focused = Boolean(button) && document.activeElement === button;
    cpStateSet(button, on ? 'on' : 'off', true);
    if (on && !leave) await pause(650);
    // The page is drawn again: the focus goes to the same switch, wherever its row went.
    const refocus = () => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const again = document.querySelector(`[data-toggle="${CSS.escape(c.id)}"], #toggle`);
      (again?.closest('details:not([open])')?.querySelector('summary') ?? again)?.focus({ preventScroll: true });
    };
    undoToast(
      on ? `${shortCampaign(c.name)} is live · agents get it on their next task` : `${shortCampaign(c.name)} is off`,
      async () => {
        await set(!on);
        toast(`${shortCampaign(c.name)} is ${on ? 'off' : 'live'}`);
        await after?.();
        refocus();
      },
    );
    await after?.();
    if (focused) refocus();
    return true;
  } finally {
    if (button) delete button.dataset.wait;
  }
}
/** The step "Ask your agents" of the setup (web/onboarding.mjs): the campaign that is there and off, turned on from any page. Else a new one. */
export async function firstQuestion(button) {
  try {
    const c = (await api('/api/app/campaigns')).campaigns.find((x) => !x.active);
    const to = c ? `#/c/${u(c.id)}` : '#/new';
    const open = () => {
      if (location.hash.startsWith(to)) render();
      else location.hash = to;
    };
    if (!c) open();
    else await cpSwitchTo(c, true, { button, after: open, leave: true });
  } catch (e) {
    toast(e.message, true);
  }
}
/** A campaign's switch, with its state in a word: Live, Draft, Off, Done. c: with its says and its status. */
export const cpState = (c, attrs = '') =>
  sw(Boolean(c.active), `${attrs} aria-label="${esc(c.name)}" title="${c.active ? 'Turn off' : 'Turn on'}"`, {
    word: stateWord(c),
  });
/** Shows a state on the control that was pressed: the switch, or a plain Turn on button (its words come back if it fails). */
function cpStateSet(b, state, just = false) {
  if (!b?.isConnected) return;
  if (b.classList.contains('tgl')) {
    swSet(b, state, just);
    return;
  }
  const busy = state.startsWith('busy');
  b.dataset.was ??= b.innerHTML;
  b.disabled = busy;
  if (busy) b.textContent = SW_WORD[state];
  else if (state === 'off') b.innerHTML = b.dataset.was;
}
/** Who a campaign asks, in words for a sentence. */
export const reachWords = (t) =>
  t.everyone
    ? 'everyone'
    : [
        ...t.teams
          .map(team)
          .filter(Boolean)
          .map((x) => x.name),
        ...t.people
          .map(person)
          .filter(Boolean)
          .map((p) => p.name),
      ].join(', ') || 'nobody';
