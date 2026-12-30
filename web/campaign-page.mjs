// The page of one campaign, results first: where it stands; one row for each question with its result and how many answered; what the tasks measured. Then every
// question as its own part, with what agents answered, each answer the way to its session; then its setup. A campaign has its own time: everything is counted since it
// was first asked (days=all), never over the period of a page. Names that begin with cc are the blocks of this page; cp stands for what all pages of campaigns share.
import { esc, plural } from './compare.mjs';
import { shortCampaign } from './graph-data.mjs';
import { headHtml } from './surfaces.mjs';
import { wireMenus } from './menus.mjs';
import { watchFor, mountFollowups } from './analysis.mjs';
import { figureOf, measuredIn, measuredText } from './results.mjs';
import { quoted, claudeButton } from './claude.mjs';
import { dayWords } from './period.mjs';
import { FEW, partOf, share, timeParts } from './question-time.mjs';
import { questionWeeks, bindQuestionWeeks } from './question-weeks.mjs';
import { barHtml, moreCauses, resultHtml, resultLines, turnWords, splitAsk, themeName } from './campaign-results.mjs';
import {
  askWords,
  asksDiffer,
  costWords,
  isHeldBack,
  limitWords,
  moreWords,
  namedOf,
  ruleOf,
} from './campaign-words.mjs';
import { noneWords, standWords, whenWords, wordsWith, yesOf } from './campaign-words.mjs';
import { ago, dateLabel, u, $, $$, toast, copy, CALM, act, claudeLink, menu, fmtUnit } from './ui.mjs';
import { mountCharts, cpFold, cpBindFolds, CC_FOLD, opts, ppAsk, ppConfirm } from './ui.mjs';
import { icon } from './icons.mjs';
import { api, ME, whoAnswers } from './api.mjs';
import { stopped } from './shell.mjs';
import { openClaude } from './machines.mjs';
import { titled, render, failInto, PLACE } from './pages.mjs';
import { runHref } from './runs.mjs';
import { slideHtml, cpLine } from './campaign-cards.mjs';
import { GOALS, cpReason, cpSwitchTo, cpState, reachWords } from './campaign-deploy.mjs';
import { analyzePrompt } from './campaign-list.mjs';

const DAY = 86400000;
/** Answers of a question at first, and all of them; causes before "more". */
const [FIRST, ALL, MANY] = [3, 500, 6];
/** "Why did it change?" is a question worth asking with so many answers on each side. */
const ENOUGH = 20;
/** A longer answer is cut to a few lines, with a button for the rest. */
const LONG = 240;
/**
 * What is open while the app is: the slide of the analysis (i); of each question how many answers (rows) and which ones (only: { theme } or { answer });
 * and the entries of the history that were here already (seen), so a link opens its question and Back does not; and the question
 * whose button is gone once the page is drawn again (to).
 */
const viewOf = (id) => ({ id, i: 0, rows: new Map(), only: new Map(), seen: new Set(), to: null });
let CVIEW = viewOf(null);

/** The conditions every item of a campaign shares: said once, on the page, as "After each task that used X". */
const ccBase = (items) => {
  if (!items.length) return [];
  const has = (it, c) => (it.conditions ?? []).some((k) => k.f === c.f && (k.v ?? null) === (c.v ?? null));
  return (items[0].conditions ?? []).filter((c) => items.every((it) => has(it, c))).map((c) => ({ ...c }));
};
/** The shared condition in a few words: "after team:ship-change", "after every task". */
const ccAfter = (base) => {
  const w = base.find((c) => ['skill', 'mcp', 'project', 'model', 'routine', 'files', 'command'].includes(c.f));
  if (!w)
    return base.length
      ? whenWords({ conditions: base }).replace(/^After each task that /, 'after tasks that ')
      : 'after every task';
  const any = { skill: 'skill', mcp: 'server', project: 'project', model: 'model', routine: 'routine' }[w.f];
  if (!w.v) return any ? `after any ${any}` : 'after every task';
  return `after ${{ mcp: `${w.v} server`, project: `${w.v} project`, model: `the model ${w.v}`, routine: `the routine ${w.v}`, files: `files like ${w.v}`, command: `commands like ${w.v}` }[w.f] ?? w.v}`;
};

/** The one line under the name: where it stands, or why nothing came yet, with the one thing to do about it. */
function ccStand(d, base) {
  const { campaign: c, status: st, items } = d;
  const words = standWords(d);
  const p = (text, more = '') =>
    `<p class="cc-now">${/^Done\. /.test(text) ? `<b>Done.</b>${esc(text.slice(5))}` : esc(text)}</p>${more}`;
  if (words) {
    const over = !c.active && c.goal && d.collected >= c.goal;
    return p(words, over ? `<button type="button" class="btn" id="cc-more">${moreWords(items)}</button>` : '');
  }
  if (!items.length)
    return p(
      'Nothing is asked yet.',
      `<a class="btn primary" href="#/add/${u(c.id)}">${icon('plus')}Add a question</a>`,
    );
  if (!c.active)
    return p(
      st.state === 'draft' ? 'A draft. Nothing is asked yet.' : 'Off. No answer came while it was live.',
      '<button type="button" class="btn primary" id="cc-on">Turn on</button>',
    );
  const why = (kind) => (st.reasons ?? []).find((r) => r.kind === kind);
  const reason = cpReason({ ...c, status: st, afterText: base.length ? ccAfter(base).replace(/^after /, '') : '' });
  const machines = why('machines');
  return p(
    reason,
    `${
      why('nobody')
        ? `<a class="btn primary" href="#/edit/${u(c.id)}">Pick who it asks</a>`
        : why('cap')
          ? '<a class="btn" href="#/settings/questions">Change the limit</a>'
          : machines && !machines.n
            ? '<a class="btn" href="#/settings/machines">Connect Claude Code</a>'
            : ''
    }`,
  );
}

/** The change somebody noted on the day agents began to say something else, or the day before: "5 Dec, Tests run in the hook". */
const ccNoted = (turn, changes) => {
  const at = Date.parse(turn.day);
  const near = (changes ?? [])
    .map((x) => ({ ...x, far: at - Date.parse(String(x.at).slice(0, 10)) }))
    .filter((x) => x.far >= 0 && x.far <= 2 * DAY)
    .sort((a, b) => a.far - b.far)[0];
  return near ? `<p class="cc-q-c">${esc(dayWords(String(near.at).slice(0, 10)))}, ${esc(near.label)}</p>` : '';
};
/** The weeks of a yes or no, and why it changed. '' where there is no evolution to see. */
function ccWeeks(it, c, changes) {
  const t = it.time;
  const why =
    t.turn && Math.min(t.turn.now.n, t.turn.before.n) >= ENOUGH
      ? claudeButton({
          label: 'Why did it change?',
          tone: 'quiet',
          prompt: `/claudeql:why Campaign ${quoted(c.name)} (id ${c.id}): to ${quoted(it.text)} agents said yes in ${share(t.turn.before)} of tasks before ${dayWords(t.turn.day)} (${t.turn.before.n} answers) and in ${share(t.turn.now)} since (${t.turn.now.n} answers). What changed then, and should we keep it?`,
        })
      : '';
  return `${t.turn ? ccNoted(t.turn, changes) : ''}${questionWeeks(t, { live: Boolean(c.active && it.active !== false) })}${why ? `<div class="cc-q-a">${why}</div>` : ''}`;
}
/** What agents named most, one line each, with the figure it has in the overview; of a share the count stands beside it. A press leaves only their answers below. */
function ccThemes(it, only) {
  const { head, list } = namedOf(it);
  const of = it.sinceDay?.n ?? it.data.n;
  const count = (t) => {
    const words = [of > FEW ? t.says : '', t.before].filter(Boolean).join(', ');
    return words && `<span class="cc-c-c num">${words}</span>`;
  };
  const open = CC_FOLD.has(`more:${it.id}`) || list.slice(MANY).some((t) => t.slug === only.theme);
  const row = (t, i) =>
    `<li${i >= MANY && !open ? ' hidden' : ''}><button type="button" class="cc-c" data-only="theme" data-v="${esc(t.slug)}" aria-pressed="${only.theme === t.slug}"><span class="cc-c-t">${esc(themeName(t))}</span>${barHtml(t.now, of)}<b class="cc-c-n num">${partOf({ n: of, yes: t.now })}</b>${count(t)}</button></li>`;
  const more = list.length - MANY;
  const rest = `<button type="button" class="cc-link cc-more" data-causes="${more}" aria-expanded="${open}">${open ? 'Show fewer' : `${more} more`}</button>`;
  return `${it.sinceDay ? `<p class="cc-q-n">${head}</p>` : ''}${list.length ? `<ul class="cc-cs" aria-label="Causes">${list.map(row).join('')}</ul>` : ''}${more > 0 ? rest : ''}`;
}
/** One that is off in a live campaign can be asked again. */
const ccAgain = (it, c) =>
  c.active && it.active === false
    ? `<button type="button" class="cc-link cc-again" data-again="${esc(it.id)}">Ask it again</button>`
    : '';
const ccOff = (it, c) => {
  const again = ccAgain(it, c);
  return again && `<span class="cc-off">Off ${again}</span>`;
};
const isLive = (it, c) => Boolean(c.active && it.active !== false);
/** When a question is asked: each thing the work needs is a tag, then how many tasks had it. counted: false where it stands for more questions. */
function ccRule(it, st, { live = true, counted = true } = {}) {
  const r = ruleOf(it, live);
  const tags = r.tags.map((t) => `<b class="cc-tag">${esc(t)}</b>`).join(' and ');
  const count = counted && st?.state !== 'draft' ? r.count : '';
  const head = `${st?.state === 'draft' ? 'Will be asked' : 'Asked'} ${r.head.charAt(0).toLowerCase()}${r.head.slice(1)}`;
  return `<p class="cc-rule">${esc(head)}${tags && ` ${tags}`}${r.tail && `<span>, ${esc(r.tail)}</span>`}</p>${count ? `<p class="cc-rule-n">${esc(count)}</p>` : ''}`;
}
/** Its number, which the overview has too; the question; the list to choose from; and when it is asked, unless all are asked at the same moment: that is said once, at the top. */
function ccAsked(it, d) {
  const { ask, choices } = splitAsk(it.text);
  const no = d.asks.length > 1 ? `<span class="cc-no" aria-hidden="true">${d.asks.indexOf(it) + 1}</span>` : '';
  const when = d.when ? '' : ccRule(it, d.status, { live: isLive(it, d.campaign) });
  return `<header class="cc-q-h">${no}<h3 class="cc-q-t" id="q-${esc(it.id)}" tabindex="-1">${esc(ask)}</h3>${choices ? `<p class="cc-q-o">Choices: ${esc(choices)}</p>` : ''}${when}${ccOff(it, d.campaign)}</header>`;
}
/**
 * The overview: one row for each question, its result as bars and how many answered. A row leads to its answers below. A question without an answer has
 * no part below: its row says all there is.
 */
function ccResults(d) {
  const row = (it, i) => {
    const { ask, brief } = splitAsk(it.text);
    const n = it.data?.n ?? 0;
    const no = `<span class="cc-no" aria-hidden="true">${i + 1}</span>`;
    const count = `<span class="cc-r-n num">${n.toLocaleString('en-US')}<span class="cc-r-w"> ${n === 1 ? 'answer' : 'answers'}</span></span>`;
    if (!n) {
      const { state, why } = noneWords(it, d.asks, isLive(it, d.campaign), Boolean(d.when));
      return `<li><div class="cc-r none" data-q="${esc(it.id)}">${no}<span class="cc-r-t" id="q-${esc(it.id)}" tabindex="-1">${esc(ask)}</span><span class="cc-r-s"><span class="cc-r-0">${esc(state)}</span>${why ? `<span>${esc(why)}</span>` : ''}${ccAgain(it, d.campaign)}</span>${count}</div></li>`;
    }
    const more = [turnWords(it), askWords(it, d.asks, isLive(it, d.campaign), Boolean(d.when)).why].filter(Boolean);
    const lines = resultLines(it);
    return `<li><a class="cc-r" href="#/c/${u(d.campaign.id)}?q=${u(it.id)}" data-go="${esc(it.id)}" title="${esc(it.text)}">${no}<span class="cc-r-t">${esc(brief)}</span><span class="cc-r-s">${resultHtml(lines, moreCauses(it, lines))}${more.map((w) => `<span>${esc(w)}</span>`).join('')}</span>${count}</a></li>`;
  };
  return `<section class="cc-sec" aria-labelledby="cc-res"><h2 class="cc-h" id="cc-res">Results</h2><div class="cc-r cc-r-h" aria-hidden="true"><span>Question</span><span>Result</span><span>Answers</span></div><ol class="cc-rs">${d.asks.map(row).join('')}</ol></section>`;
}
/** All, yes or no: where there are more answers than one sees at once, and both were given. */
function ccSides(it, only) {
  const yes = yesOf(it.data, it);
  const no = it.data.n - yes;
  if (!only.answer && (it.data.n <= FIRST + 1 || !yes || !no)) return '';
  const side = (v, label, n) =>
    `<button type="button" data-only="answer" data-v="${v}" aria-pressed="${(only.answer ?? '') === v}">${label} ${n}</button>`;
  return `<div class="seg cc-sides" role="group" aria-label="Answers">${side('', 'All', it.data.n)}${side('yes', 'Yes', yes)}${side('no', 'No', no)}</div>`;
}
/** One question: what was asked, its result, and what agents answered. One without an answer says so, and what it waits for. */
function ccQuestion(it, d) {
  const only = CVIEW.only.get(it.id) ?? {};
  const part = (body) =>
    `<section class="cc-q${d.asks.length > 1 ? '' : ' alone'}" data-q="${esc(it.id)}" aria-labelledby="q-${esc(it.id)}">${ccAsked(it, d)}${body}</section>`;
  if (!it.data?.n) {
    // That it is off or that no task came is said above; here only what is known of this one.
    const { state, why } = noneWords(it, d.asks, isLive(it, d.campaign), true);
    const text = it.active === false ? '' : it.data?.asked ? state : /^No /.test(why) ? '' : why;
    return part(text ? `<p class="cc-q-n">${esc(text)}</p>` : '');
  }
  let [body, sides] = ['', ''];
  if (it.kind === 'yes_no' && it.time) {
    const weeks = ccWeeks(it, d.campaign, d.changes);
    // The overview has the figure: it stands here with its weeks, or where there is no overview, and then with a bar.
    if (weeks || d.asks.length < 2) {
      const [first, rest] = timeParts(it.time); // the question stands right above: always the figure, never its words again
      body = `<p class="cc-q-s"><b class="num">${esc(first)}</b>${esc(rest)}</p>${weeks || barHtml(it.time.yes, it.time.n)}`;
    }
    sides = ccSides(it, only);
  } else body = ccThemes(it, only);
  return part(
    `${body}${sides ? `<div class="cc-ah">${sides}</div>` : ''}<div class="cc-as" data-answers>${ccAnswers(it, d.campaign)}</div>`,
  );
}
/** What the address asks of a question: { theme } or { answer }, where it has such answers, else {}. */
function onlyOf(it, p) {
  const [theme, answer] = [p.get('theme'), p.get('answer')];
  if (it.kind !== 'yes_no') return it.data?.themes?.some((t) => t.slug === theme && t.count > 0) ? { theme } : {};
  if (!it.data?.n || !['yes', 'no'].includes(answer)) return {};
  const yes = yesOf(it.data, it);
  return (answer === 'yes' ? yes : it.data.n - yes) > 0 ? { answer } : {};
}
/** What the tasks measured, each figure over its name. */
function ccMeasures(items) {
  const ms = items.filter((it) => it.type === 'measure' && it.data?.n > 0);
  if (!ms.length) return '';
  const n = Math.max(...ms.map((it) => it.data.n));
  return `<section class="cc-sec" aria-labelledby="cc-ms-h"><h2 class="cc-h" id="cc-ms-h">${measuredIn(n)}</h2><dl class="cc-ms">${ms
    .map(
      (it) =>
        `<div title="${esc(`Of ${plural(it.data.n, 'task')}`)}"><dt>${esc(it.text)}</dt><dd class="num">${esc(measuredText(it))}</dd></div>`,
    )
    .join('')}</dl></section>`;
}
/** The answers of one question, newest first, each the way to the session it was given in. Over them how many there are, where a list of causes stands
 * between them and the question; or the cause that is picked, and what one can do about it. */
function ccAnswers(it, c) {
  const x = it.data;
  const { theme, answer } = CVIEW.only.get(it.id) ?? {};
  // Its own words alone: what the same task said to another question would read here as the reason of its yes.
  const said = wordsWith(it);
  const yn = it.kind === 'yes_no';
  const named = namedOf(it).list;
  const list = x.rows.filter(
    (r) => (!theme || r.theme === theme) && (!answer || (answer === 'yes') === Boolean(r.yes)),
  );
  const known = theme && named.find((t) => t.slug === theme);
  const yes = yn ? yesOf(x, it) : 0;
  const total = known ? known.count : answer ? (answer === 'yes' ? yes : x.n - yes) : x.n;
  const row = (r) => {
    const words = said(r) || (yn ? '' : (r.text ?? ''));
    // Which of the causes above an answer belongs to; with one picked, the line over them says it.
    const t = !yn && !known && r.theme && named.find((k) => k.slug === r.theme);
    const cause = t && themeName(t) !== words ? `<b class="cc-a-c">${esc(themeName(t))}</b> ` : '';
    const text = cause || words ? `${cause}${esc(words)}` : '<i>No reason given</i>';
    const long = words.length > LONG;
    const inner = `${yn ? `<b class="cc-a-v${r.yes ? ' yes' : ''}">${r.yes ? 'Yes' : 'No'}</b>` : ''}<span class="cc-a-t${long ? ' long' : ''}">${text}</span><span class="cc-a-m">${[r.project, r.person, ago(r.at)].filter(Boolean).map(esc).join(' · ')}</span>`;
    return `<li>${r.run ? `<a class="cc-a" href="${esc(runHref(r.run))}" title="Open the session">${inner}</a>` : `<div class="cc-a">${inner}</div>`}${long ? `<button type="button" class="cc-link cc-a-x" data-long aria-expanded="false"><span>Read all</span><span class="sr-only"> of: ${esc(words.slice(0, 60))}</span></button>` : ''}</li>`;
  };
  const rows = CVIEW.rows.get(it.id) ?? FIRST;
  const shown = list.slice(0, list.length === rows + 1 ? rows + 1 : rows); // a button for one more answer takes the room of that answer
  const more =
    list.length > shown.length
      ? list.length < total
        ? `Show the newest ${list.length} of ${plural(total, 'answer')}`
        : `Show all ${plural(total, 'answer')}`
      : list.length > FIRST + 1
        ? 'Show fewer'
        : '';
  const label = known ? themeName(known) : '';
  const fix =
    known && it.problems && theme !== 'none'
      ? claudeButton({
          label: 'Fix this with Claude',
          tone: 'quiet',
          size: 'sm',
          prompt: `/claudeql:why Campaign ${quoted(c.name)} (id ${c.id}): to ${quoted(it.text)} agents named ${quoted(label)} in ${known.says} answers${it.sinceDay ? ` since ${dayWords(it.sinceDay.day)}, ${known.before}` : ''}. Read those answers and propose the smallest change to the skill or setup that removes it.`,
        })
      : '';
  const bar = known
    ? `<div class="cc-only"><span class="cc-only-t"><b>${esc(label)}</b> ${plural(total, 'answer')}</span><button type="button" class="btn small ghost cc-clear" data-only="theme" data-v="" aria-label="Clear filter">${icon('x')}<span>Clear filter</span></button>${fix}${theme === 'none' ? '' : `<button type="button" class="btn small ghost" data-rename="${esc(theme)}" data-label="${esc(known.label)}">Rename</button>`}</div>`
    : named.length
      ? `<h4 class="cc-ah num">${plural(x.n, 'answer')}</h4>`
      : '';
  return `${bar}<ul class="cc-al${yn ? ' cc-yn' : ''}" aria-label="What agents said">${shown.map(row).join('')}</ul>${more ? `<button type="button" class="cc-link cc-a-more" data-more="${more === 'Show fewer' ? FIRST : ALL}"><span>${more}</span><span class="sr-only"> to: ${esc(splitAsk(it.text).ask)}</span></button>` : ''}`;
}

/** What it asks and records, when, whom, and until how many answers. */
function ccSetup(c, items, base, open) {
  const people = c.targets.everyone ? ME.people.length : null;
  const asks = items.some((x) => x.type === 'question');
  const word = asks ? 'tasks answered' : 'tasks';
  const answer = asks ? whoAnswers(!c.targets.everyone) : '';
  const goals = [...new Set([...GOALS, c.goal].filter(Boolean))].sort((a, b) => a - b);
  // One moment for all is said once, over them; else each says its own.
  const every = items.every((it) => whenWords(it) === 'Every task');
  const row = (it) => {
    const own = base.length ? whenWords(it, { base }) : every ? '' : whenWords(it).replace(/^Every/, 'After every');
    const only = own.charAt(0).toLowerCase() + own.slice(1);
    const f = it.type === 'measure' && it.data?.n > 0 ? figureOf(it) : null;
    const typical = f ? `${f.text}${f.unitWord ? ` ${f.unitWord}` : ''}` : '';
    return `<li><span class="cc-plan-t">${esc(it.text)}</span><span class="cc-plan-w">${esc([only, typical].filter(Boolean).join(', '))}</span></li>`;
  };
  const list = (type, title) => {
    const of = items.filter((it) => it.type === type);
    return of.length ? `<h3 class="cc-plan-k">${title}</h3><ul class="cc-plan">${of.map(row).join('')}</ul>` : '';
  };
  const rows = list('question', 'Questions') + list('measure', 'Measures');
  return cpFold(
    'setup',
    'Setup',
    '',
    `${base.length || every ? `<p class="cc-plan-h">${esc(base.length ? whenWords({ conditions: base }) : 'After every task')}</p>` : ''}${rows ? `${rows}<details class="cc-ql"><summary>Show as ClaudeQL</summary>${items.map((it) => `<code class="cp-ql">${cpLine(it)}</code>`).join('')}</details>` : ''}
      <div class="cc-setup-r"><span>${esc([`Asks ${reachWords(c.targets)}`, answer || (people != null ? plural(people, 'person', 'people') : '')].filter(Boolean).join(', '))}</span><a class="cc-link" href="#/edit/${u(c.id)}">Change</a></div>
      <div class="cc-setup-r"><label for="goal">Until</label><select id="goal" class="cp-goal-sel">${opts([...goals.map((n) => [n, `${n} ${word}`]), ['', 'you turn it off']], c.goal ?? '')}</select></div>
      ${items.length ? `<div class="cc-setup-r"><a class="cc-link" href="#/add/${u(c.id)}">${icon('plus')}Add a question or measure</a></div>` : ''}`,
    { id: 'cc-setup', open },
  );
}

export async function campaignPage(main, id) {
  if (CVIEW.id !== id) {
    CVIEW = viewOf(id);
    document.querySelector('.content')?.scrollTo?.(0, 0);
  }
  let d;
  try {
    const [x, noted] = await Promise.all([
      api(`/api/app/campaigns/${u(id)}?days=all`),
      api('/api/app/changes').catch(() => null),
    ]);
    const asks = x.items.filter((it) => it.type === 'question');
    // when: the one moment all its questions are asked at, else ''.
    d = {
      ...x,
      changes: noted?.changes ?? [],
      asks,
      when: asks.length && !asksDiffer(asks) ? askWords(asks[0], asks).when : '',
    };
  } catch (e) {
    failInto(main, 'c', e);
    return;
  }
  const c = d.campaign;
  const st = d.status;
  titled(main, shortCampaign(c.name));
  const slides = d.analysis?.slides ?? [];
  CVIEW.i = Math.min(CVIEW.i, Math.max(0, slides.length - 1));
  const base = ccBase(d.items);
  // Before the first answer there is nothing to read: the page says why, and what it asks.
  const plain = st.state === 'draft' || !d.items.some((it) => it.data?.n);
  const { asks } = d;
  const said = asks.reduce((a, it) => a + (it.data?.n ?? 0), 0);
  const fresh = st.analysis?.newRuns ?? 0;
  // A link to one question opens it, with the theme or the yes or no it names. Back, and the same page drawn again, keep what was open.
  const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const entry = history.state?.at;
  const linked = CVIEW.seen.has(entry) ? null : asks.find((it) => it.id === params.get('q'));
  CVIEW.seen.add(entry);
  if (linked) CVIEW.only.set(linked.id, onlyOf(linked, params));
  const analyze =
    plain || (d.collected ?? 0) < 5
      ? ''
      : claudeButton({
          label: st.analysis
            ? fresh
              ? `Analyze ${plural(fresh, 'new task')}`
              : 'Analyze again'
            : 'Analyze with Claude',
          prompt: analyzePrompt(c),
          tone: 'quiet',
          id: 'analyze',
        });
  const read =
    slides.length && !plain
      ? cpFold(
          'read',
          "Claude's read",
          `${dateLabel(d.analysis.written ?? st.at)}${fresh ? `, ${plural(fresh, 'new task')} since` : ''}`,
          `<div class="cc-read">${slideHtml(slides[CVIEW.i], c, CVIEW.i, slides.length, { again: false, done: 'Back to the top' })}</div>`,
        )
      : '';
  // One question alone is its own overview.
  const part = (title, list) =>
    `<section class="cc-sec${plain ? ' asks' : ''}"><h2 class="cc-h">${title}</h2>${list.map((it) => ccQuestion(it, d)).join('')}</section>`;
  const many = asks.length > 1;
  const questions = plain && asks.length ? part('What it asks', asks) : '';
  const results = plain || !asks.length ? '' : many ? ccResults(d) : part('Result', asks);
  const answers =
    results && many
      ? part(
          'Answers',
          asks.filter((it) => it.data?.n),
        )
      : '';
  main.innerHTML = `${headHtml({
    path: [
      { label: 'Campaigns', href: '#/home/campaigns' },
      { label: shortCampaign(c.name), full: c.name },
    ],
    stateHtml: cpState({ ...c, says: d.says, status: st }, 'id="toggle"'),
    toolsHtml: `<a class="btn small ghost cp-edit" href="#/edit/${u(c.id)}">Edit</a>
      ${menu(icon('dots'), `<a class="cp-edit-m" href="#/edit/${u(c.id)}">Edit</a><button id="copy-agent">Copy for an agent</button><a href="/api/app/campaigns/${u(c.id)}/export" download>Markdown, for an agent</a><a href="/api/app/campaigns/${u(c.id)}/export?format=json" download>JSON</a><button class="bad" id="c-del">Delete the campaign</button>`, 'small ghost')}`,
  })}
    <div class="cc-page"><div class="cc-stand">${ccStand(d, base)}${analyze ? `<div class="cc-act">${analyze}</div>` : ''}${d.when ? ccRule(asks[0], st, { counted: asks.length === 1, live: c.active }) : ''}${c.active && !plain && d.limits && isHeldBack(asks) ? `<p class="cc-when">${limitWords(d.limits)} <a class="cc-link" href="#/settings/questions">Change the limits</a></p>` : ''}</div>
    ${plain ? questions : results}${plain ? '' : ccMeasures(d.items)}${answers}
    ${plain ? '' : '<div class="fu" id="c-fu" hidden></div>'}
    <div class="cp-folds">${read}${ccSetup(c, d.items, base, plain && !questions)}</div></div>`;
  main.ask = {
    about: shortCampaign(c.name),
    campaign: { id: c.id, name: c.name },
    context: `the ClaudeQL campaign ${quoted(c.name)}, id ${c.id}: ${plural(said, 'answer')} since it was first asked${costWords(d.cost) ? `, asking cost ${costWords(d.cost)}` : ''}`,
    suggestions: [
      {
        text: 'Change this campaign',
        prompt: `/claudeql:campaign Change the campaign ${quoted(c.name)} (id ${c.id}): `,
      },
    ],
  };
  document.onkeydown = null;
  cpBindFolds(main);
  wireMenus(main);
  bindQuestionWeeks(main);

  // ---------- the answers: how many of a question, and which; the address keeps the last one picked, so the view can be shared ----------
  const page = $(main, '.cc-page');
  const redraw = (sec, it) => {
    $(sec, '[data-answers]').innerHTML = ccAnswers(it, c);
    const only = CVIEW.only.get(it.id) ?? {};
    $$(sec, '[aria-pressed]').forEach((b) =>
      b.setAttribute('aria-pressed', String((only[b.dataset.only] ?? '') === b.dataset.v)),
    );
  };
  const pick = (sec, it, b) => {
    const [k, was] = [b.dataset.only, CVIEW.only.get(it.id) ?? {}];
    const v = b.dataset.v === was[k] ? '' : b.dataset.v; // a second press takes it off
    CVIEW.only.set(it.id, v ? { [k]: v } : {});
    const to = new URLSearchParams(location.hash.split('?')[1] ?? '');
    for (const x of ['theme', 'answer']) to.delete(x);
    to.set('q', it.id);
    if (v) to.set(k, v);
    history.replaceState(history.state, '', `${location.hash.split('?')[0]}?${to}`);
    redraw(sec, it);
    // What was picked, and its first answers, come into sight under the causes.
    if (v && k === 'theme')
      for (const el of [sec.querySelector('.cc-al > li:nth-child(2)'), sec.querySelector('.cc-only')])
        el?.scrollIntoView({ block: 'nearest' });
    // The button that cleared the filter is gone with it: the cause it stood for gets the focus.
    if (!b.isConnected) sec.querySelector(`[data-v="${CSS.escape(was[k])}"]`)?.focus({ preventScroll: true });
  };
  const more = (sec, it, b) => {
    const at = sec.querySelectorAll('.cc-al > li').length;
    CVIEW.rows.set(it.id, Number(b.dataset.more));
    redraw(sec, it);
    if (Number(b.dataset.more) === ALL)
      sec.querySelectorAll('.cc-al > li')[at]?.querySelector('a')?.focus({ preventScroll: true });
    else {
      sec.scrollIntoView({ block: 'start' });
      $(sec, '.cc-a-more')?.focus({ preventScroll: true });
    }
  };
  const show = (id, behavior = 'auto') => {
    const head = $(main, `#q-${CSS.escape(id)}`);
    head?.closest('[data-q]').scrollIntoView({ block: 'start', behavior });
    head?.focus({ preventScroll: true });
  };
  /** From a row of the overview to its answers; the address says which, with what is picked there, and Back leads to the row again. */
  const goTo = (id) => {
    const to = `${location.hash.split('?')[0]}?${new URLSearchParams({ q: id, ...CVIEW.only.get(id) })}`;
    if (to !== location.hash) {
      history.pushState(null, '', to);
      PLACE.mark();
      CVIEW.seen.add(history.state?.at);
    }
    show(id, CALM.matches ? 'auto' : 'smooth');
  };
  page.addEventListener('click', (e) => {
    const b = e.target.closest('[data-only], [data-more], [data-rename], [data-long], [data-go], [data-causes]');
    if (!b) return;
    if (b.dataset.go) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return; // a new tab: the link does it
      e.preventDefault();
      goTo(b.dataset.go);
      return;
    }
    if (b.hasAttribute('data-long')) {
      const open = b.previousElementSibling.classList.toggle('open');
      b.setAttribute('aria-expanded', String(open));
      b.firstChild.textContent = open ? 'Show less' : 'Read all';
      return;
    }
    const sec = b.closest('[data-q]');
    const it = asks.find((x) => x.id === sec.dataset.q);
    if (b.dataset.causes) {
      const open = b.getAttribute('aria-expanded') !== 'true';
      CC_FOLD[open ? 'add' : 'delete'](`more:${it.id}`);
      b.setAttribute('aria-expanded', String(open));
      b.textContent = open ? 'Show fewer' : `${b.dataset.causes} more`;
      $$(sec, '.cc-cs > li').forEach((li, i) => (li.hidden = !open && i >= MANY));
      return;
    }
    if (b.dataset.rename) rename(b);
    else (b.dataset.more ? more : pick)(sec, it, b);
  });
  if (linked) requestAnimationFrame(() => show(linked.id));
  // The button that was pressed is gone: its question has the focus.
  const { to } = CVIEW;
  CVIEW.to = null;
  if (to) requestAnimationFrame(() => $(main, `#q-${CSS.escape(to)}`)?.focus({ preventScroll: true }));
  const rename = async (b) => {
    const label = await ppAsk({ title: 'Rename the theme', value: b.dataset.label, ok: 'Rename' });
    if (!label || label === b.dataset.label) return;
    try {
      await api(`/api/app/themes/${u(b.dataset.rename)}`, { label });
      toast('Renamed');
      render();
    } catch (e) {
      toast(e.message, true);
    }
  };

  // ---------- what Claude made of it ----------
  if (read) {
    const go = (i) => {
      if (i < 0 || i >= slides.length) return;
      CVIEW.i = i;
      render();
    };
    $$(main, '[data-slide]').forEach((b) => {
      b.onclick = () => go(Number(b.dataset.slide));
    });
    $(main, '#br-prev').onclick = () => go(CVIEW.i - 1);
    if ($(main, '#br-next')) $(main, '#br-next').onclick = () => go(CVIEW.i + 1);
    if ($(main, '#br-done'))
      $(main, '#br-done').onclick = () =>
        $(main, '.cc-stand').scrollIntoView({ behavior: CALM.matches ? 'auto' : 'smooth', block: 'center' });
    mountCharts(main);
  }
  // Analyze opens Claude, and the page waits for what it writes: the analysis comes in by itself.
  const ask = $(main, '#analyze');
  const wait = watchFor({
    key: `campaign:${id}`,
    button: ask,
    auto: false,
    data: d,
    read: () => api(`/api/app/campaigns/${u(id)}?only=status`),
    changed: (x) => x.analysis?.written ?? '',
    onChange: () => {
      CVIEW.i = 0;
      CC_FOLD.add('read');
      return render();
    },
  });
  if (ask)
    ask.onclick = async (e) => {
      e.preventDefault();
      const { href } = ask; // none while Claude is working
      if (!href || (await stopped())) return;
      openClaude(href);
      wait.start();
    };
  if ($(main, '#c-fu'))
    mountFollowups($(main, '#c-fu'), {
      load: () => api(`/api/app/followups?source=campaign&source_id=${u(id)}`),
      fmt: fmtUnit,
      link: claudeLink,
      toast,
    });

  // ---------- on, off, more, and the rest ----------
  const save = (body) => api(`/api/app/campaigns/${u(c.id)}`, body);
  $(main, '#goal').onchange = act((e) => save({ goal: Number(e.target.value) || null }));
  // On and off: the switch shows the save, the page is drawn again once it is done, and a toast offers to undo.
  const turn = async (on) => {
    try {
      await cpSwitchTo({ ...c, status: st, items: d.items }, on, { after: () => render(), button: $(main, '#toggle') });
    } catch (x) {
      toast(x.message, true);
    }
  };
  $(main, '#toggle').onclick = (e) => {
    e.preventDefault();
    turn(!c.active);
  };
  if ($(main, '#cc-on')) $(main, '#cc-on').onclick = () => turn(true);
  if ($(main, '#cc-more'))
    $(main, '#cc-more').onclick = act(() => save({ goal: Math.min(10000, d.collected + 20), active: true }));
  $$(main, '[data-again]').forEach((b) => {
    b.onclick = act(async () => {
      await api(`/api/app/questions/${u(b.dataset.again)}`, { active: true });
      CVIEW.to = b.dataset.again;
    });
  });
  $(main, '#copy-agent').onclick = async () => {
    if (await copy(fetch(`/api/app/campaigns/${u(c.id)}/export`, { credentials: 'same-origin' }).then((r) => r.text())))
      toast('Copied');
  };
  $(main, '#c-del').onclick = async () => {
    if (
      !(await ppConfirm({
        title: `Delete ${esc(shortCampaign(c.name))}?`,
        text: 'The answers and measures it collected go with it. This cannot be undone.',
        ok: 'Delete',
      }))
    )
      return;
    try {
      await api(`/api/app/campaigns/${u(c.id)}/delete`, {});
      toast(`${shortCampaign(c.name)} is deleted`);
      location.replace('#/campaigns');
    } catch (x) {
      toast(x.message, true);
    }
  };
}
