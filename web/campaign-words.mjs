// Where a campaign stands and who answered it, in plain words and counts: for its page (web/campaign-page.mjs). Plain functions, no page in them.
// Tested in test/campaign-words.test.mjs.
import { fmtMoney } from './chart.mjs';
import { plural, shortSkill } from './compare.mjs';
import { dayWords, rangeWords, toDay } from './period.mjs';
import { FIELDS, short } from './ql.mjs';

/** The reader's day of a moment. */
const dayHere = (at) => toDay(Date.parse(at) - new Date(at).getTimezoneOffset() * 60000);
/** The first and the last day it got something, or null. One that only measures counts from when it was turned on. */
const daysOf = ({ span, startedAt, lastData }) =>
  span ?? (startedAt && lastData ? [startedAt < lastData ? startedAt : lastData, lastData].map(dayHere) : null);
/** When it was asked, for a row of the list: "since 9 Dec" while it is live, "9 – 22 Dec" once it is over. */
export function whenAsked(c) {
  const days = daysOf(c);
  return !days ? '' : c.active ? `since ${dayWords(days[0])}` : rangeWords(...days);
}

/** The one word for what a campaign is doing, on every screen. c: with its says and its status. */
export const stateWord = (c) =>
  c?.active ? 'Live' : c?.says?.done ? 'Done' : c?.status?.state === 'draft' ? 'Draft' : 'Off';
/** Whether it was answered. The number of its result can be the yes among its answers: "0 of 3 yes" is a result, and a clear one. */
export const hasSaid = (c) => c?.says?.n > 0 || / yes$/.test(c?.says?.text ?? '');
/** What its asking cost: "$0.92", "about $0.92" where a few of the tasks have no price, '' where most have none. cost: { usd, of, measured }. */
export function costWords(cost) {
  if (!cost?.measured || cost.measured * 2 < cost.of) return '';
  return cost.measured === cost.of ? fmtMoney(cost.usd) : `about ${fmtMoney((cost.usd / cost.measured) * cost.of)}`;
}

/** What it counts, in one word: runs where every question is for a routine, as the rest of the app counts those; else tasks. */
export function unitOf(items) {
  const asks = items.filter((it) => it.type === 'question');
  return asks.length && asks.every((it) => it.conditions?.some((c) => c.f === 'routine')) ? 'run' : 'task';
}

/**
 * The line under a campaign's name, or '' while nothing came: "Done. 20 of 20 tasks answered, 9 – 22 Dec, $0.92",
 * "12 of 20 tasks answered since 9 Dec, $0.42 so far", "Off since 12 Dec. 6 tasks answered, 9 – 12 Dec". It counts tasks, each with one answer or more. Everything in it is counted since it was first asked.
 */
export function standWords({ campaign: c, status, cost, items, span, lastData, collected = status.collected }) {
  const days = daysOf({ span, lastData, startedAt: c.startedAt });
  if (!collected || !days) return '';
  const goal = c.goal;
  const unit = unitOf(items);
  const tasks = goal && collected <= goal ? `${collected} of ${plural(goal, unit)}` : plural(collected, unit);
  const count = `${tasks}${items.some((it) => it.type === 'question') ? ' answered' : ''}`;
  const usd = costWords(cost);
  if (c.active) return [`${count} since ${dayWords(days[0])}`, usd && `${usd} so far`].filter(Boolean).join(', ');
  const head =
    goal && collected >= goal ? 'Done' : `Off since ${dayWords(dayHere(c.offSince ?? c.since ?? status.at))}`;
  return `${head}. ${[count, rangeWords(...days), usd].filter(Boolean).join(', ')}`;
}

/** The button of one that has its goal: one that only measures asks nobody. */
export const moreWords = (items) => `${items.some((it) => it.type === 'question') ? 'Ask' : 'Measure'} 20 more`;

/** How many said yes: the server counts the good answers, and for some questions no is the good one. */
export const yesOf = (x, it) => (it.good === 'no' ? x.n - x.pos : x.pos);
/** Whether it found something nobody read yet: what the dot on Campaigns counts (server/routes/home.mjs). */
export const isUnread = (c) => {
  const { ready, analysis } = c?.status ?? {};
  return Boolean(ready && !(analysis && !analysis.newRuns));
};
/** Whether its line is what it found, and not only how far it is: "12 of 20 tasks answered". */
export const isResult = (c) => hasSaid(c) && !/ (tasks?|runs?)( answered)?$/.test(c.says.text);

/** The words an agent said with its answer, as a function of a row of the question: the reason of a yes or a no, or the answer. '' for "none" and the like. */
export const wordsWith = (it) => (r) => {
  const said = String((it.kind === 'yes_no' ? r.reason : r.text) ?? '').trim();
  return /^(none|n\/a|yes|no)\.?$/i.test(said) ? '' : said;
};
/**
 * What agents named, the most named first and "none" last, each with its count in words: says, "26 of 30". Where the yes or no above turned on a day, what counts
 * is what they named since; before: what they named until then, "41 of 54 before". head: the line over them, "7 answers since 7 Dec, 54 before".
 */
export function namedOf({ data: x, sinceDay: s }) {
  const was = s && x.n - s.n;
  const list = (x.themes ?? [])
    .filter((t) => t.count > 0)
    .map((t) => {
      const now = s ? (s.themes[t.slug] ?? 0) : t.count;
      return { ...t, now, says: `${now} of ${s ? s.n : x.n}`, before: s ? `${t.count - now} of ${was} before` : '' };
    })
    .sort((a, b) => (a.slug === 'none') - (b.slug === 'none') || b.now - a.now);
  return { head: s ? `${plural(s.n, 'answer')} since ${dayWords(s.day)}, ${was} before` : plural(x.n, 'answer'), list };
}

const TRIG_WORDS = {
  edits: 'files edited',
  commands: 'commands',
  tool_calls: 'tool calls',
  errors: 'failed calls',
  retries: 'repeats of a command',
  tokens: 'tokens',
  minutes: 'minutes',
};
/** The same condition: one field, one value (case aside). */
const cnSameCond = (a, b) =>
  Boolean(a && b) && a.f === b.f && String(a.v ?? '').toLowerCase() === String(b.v ?? '').toLowerCase();
const nth = (n) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
/**
 * When an item fires, in full words: what the task must have done, how often it is taken, and how far apart.
 * base: the condition (or conditions) the whole campaign shares. They are dropped, so a row says only what it adds;
 * '' when nothing else is left.
 */
export const whenWords = (q, { base = null } = {}) => {
  const session = q.scope === 'session';
  const shared = base == null ? [] : [base].flat().filter(Boolean);
  const own = (q.conditions ?? []).filter((c) => !shared.some((b) => cnSameCond(b, c)));
  const parts = own.map((c) => {
    const d = FIELDS[c.f];
    if (d.kind === 'flag') return 'was stopped by the person';
    if (c.f === 'project') return c.v ? `ran in the project ${c.v}` : 'ran in a project';
    if (c.f === 'model') return c.v ? `used the model ${c.v}` : 'used a model';
    if (d.kind === 'skill')
      return c.f === 'mcp'
        ? c.v
          ? `called the ${c.v} server`
          : 'called an MCP server'
        : c.f === 'routine'
          ? c.v
            ? `ran in the routine ${c.v}`
            : 'ran in a routine'
          : c.v
            ? `used the skill ${c.v}`
            : 'used a skill';
    if (d.kind === 'pattern') return `${c.f === 'files' ? 'edited a file like' : 'ran a command like'} ${c.v}`;
    if (c.f === 'tokens') return `${session ? 'has used' : 'used'} ${short(c.v)}+ tokens`;
    if (c.f === 'minutes') return `${session ? 'has lasted' : 'lasted'} ${c.v}+ minutes`;
    return `had ${c.v}+ ${TRIG_WORDS[c.f] ?? d.label.toLowerCase()}`;
  });
  const what = parts.join(' and ');
  const gap = q.cooldown ?? q.cooldown_h ?? 0;
  const pace = [
    q.every > 1 ? `every ${nth(q.every)} time` : '',
    q.chance < 100 ? `${q.chance}% of the time` : '',
    gap ? `at most once in ${gap} h` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  // Against a shared base, a row says only what it adds ("Only when it had 1+ failed calls"), or its pace, or nothing.
  const rel = base != null && !session;
  if (rel && !what) return pace ? pace[0].toUpperCase() + pace.slice(1) : '';
  const head = session
    ? what
      ? `Once per session, when the session ${what}`
      : 'Once per session'
    : rel
      ? `Only when it ${what}`
      : what
        ? `After each task that ${what}`
        : 'Every task';
  return pace ? `${head} · ${pace}` : head;
};

const SMALL = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** What the work had, as it stands after "with": "write-migration", "20+ tool calls". */
function withWords({ f, v }) {
  if (f === 'skill') return v ? shortSkill(v).short : 'a skill';
  if (f === 'mcp') return v ? `the ${v} server` : 'an MCP server';
  if (f === 'model') return v ? `the model ${v}` : 'a model';
  if (f === 'files') return `an edited file like ${v}`;
  if (f === 'command') return `a command like ${v}`;
  return `${f === 'tokens' ? short(v) : v}+ ${TRIG_WORDS[f] ?? f}`;
}
/** The work a question is about, as it stands after "a task": " with write-migration and 20+ tool calls", " of the routine nightly". '' for every task. */
function workOf(it) {
  const list = it.conditions ?? [];
  const of = (...fs) => list.filter((c) => fs.includes(c.f));
  const had = list.filter((c) => !['project', 'routine', 'interrupted'].includes(c.f)).map(withWords);
  return [
    ...of('routine').map((c) => (c.v ? ` of the routine ${c.v}` : ' of a routine')),
    ...of('project').map((c) => (c.v ? ` in the project ${c.v}` : ' in a project')),
    had.length ? ` with ${had.join(' and ')}` : '',
    of('interrupted').length ? ' that the person stopped' : '',
  ].join('');
}
/**
 * When a question is asked, in a few words, to stand under it: "After a task with write-migration and 20+ tool calls", "Once per session with
 * write-migration", "After one in four tasks", "After every task".
 */
export function askedWhen(it) {
  const session = it.scope === 'session';
  const [unit, units] = it.conditions?.some((c) => c.f === 'routine') ? ['run', 'runs'] : ['task', 'tasks'];
  const which = workOf(it);
  const { every = 1, chance = 100 } = it;
  const gap = it.cooldown ?? it.cooldown_h ?? 0;
  const one = (n) => `one in ${SMALL[n] ?? n}`;
  // A chance goes first where nothing else paces it; a session is counted by its own words, at the end.
  const head = session
    ? 'Once per session'
    : every > 1
      ? `After ${one(every)} ${units}`
      : chance < 100
        ? `After about ${100 % chance ? `${chance}% of` : one(100 / chance)} ${units}`
        : which
          ? `After a ${unit}`
          : 'After every task';
  return [
    head + which,
    session && every > 1 ? `every ${nth(every)} time` : '',
    chance < 100 && (session || every > 1) ? `${chance}% of the time` : '',
    gap ? `at most once in ${gap} h` : '',
  ]
    .filter(Boolean)
    .join(', ');
}
const times = (n) => (n === 1 ? 'once' : plural(n, 'time'));
/** Once it is over, nothing is "yet" or "so far". */
const said = (text, live) => (live ? text : text.replace(/ (yet|so far)$/, ''));

/** One condition as a tag: "skill write-migration", "20+ tool calls". */
function tagWords(c) {
  const { f, v } = c;
  if (f === 'skill') return v ? `skill ${shortSkill(v).short}` : 'any skill';
  if (f === 'mcp') return v ? `MCP server ${v}` : 'any MCP server';
  if (f === 'model') return v ? `model ${v}` : 'any model';
  if (f === 'routine') return v ? `routine ${v}` : 'any routine';
  if (f === 'project') return v ? `project ${v}` : 'any project';
  if (f === 'interrupted') return 'stopped by the person';
  return withWords(c);
}
/**
 * When a question is asked, in parts that can be seen one by one: { head: "After a task with", tags: ["skill write-migration", "20+ tool calls"],
 * tail: "both in the same task", count: "Happened in 1 task, asked once so far" }. count: how many tasks (or sessions) fitted and were asked, where that is known.
 */
export function ruleOf(it, live = true) {
  const session = it.scope === 'session';
  const tags = (it.conditions ?? []).map(tagWords);
  const { every = 1, chance = 100 } = it;
  const gap = it.cooldown ?? it.cooldown_h ?? 0;
  const many = tags.length > 2 ? 'all' : 'both';
  const { matched, asked } = it.reach ?? {};
  return {
    head: session
      ? `Once per session${tags.length ? ' with' : ''}`
      : tags.length
        ? 'After a task with'
        : 'After every task',
    tags,
    tail: [
      tags.length > 1 ? (session ? 'anywhere in the session' : `${many} in the same task`) : '',
      every > 1 ? `every ${nth(every)} time` : '',
      chance < 100 ? `${chance}% of the time` : '',
      gap ? `at most once in ${gap} h` : '',
    ]
      .filter(Boolean)
      .join(', '),
    count:
      matched == null || asked == null
        ? ''
        : said(
            matched
              ? `Happened in ${plural(matched, session ? 'session' : 'task')}, ${asked ? `asked ${times(asked)}` : 'not asked'} so far`
              : 'Has not happened yet',
            live,
          ),
  };
}

/** What only this question asks of a task, beside others that were answered: "Only this one needs 20+ tool calls". '' where there is no such thing. */
function onlyThis(it, items) {
  const others = items.filter((x) => x.type === 'question' && x.id !== it.id);
  if (!others.some((x) => x.data?.n > 0)) return '';
  const own = (it.conditions ?? []).filter((c) => !others.some((x) => x.conditions?.some((k) => cnSameCond(c, k))));
  const words = own.map((c) =>
    c.f === 'interrupted'
      ? 'a stop by the person'
      : c.f === 'project' || c.f === 'routine'
        ? `the ${c.f} ${c.v ?? ''}`.trim()
        : withWords(c),
  );
  return words.length ? `Only this one needs ${words.join(' and ')}` : '';
}
/** Whether it waits for its turn: every fourth time, a chance, or some hours between two. */
const isPaced = (it) => (it.every ?? 1) > 1 || (it.chance ?? 100) < 100 || (it.cooldown ?? it.cooldown_h ?? 0) > 0;
/** The tasks that fit it, counted: "4 tasks with write-migration", "no such task" where that is said above (shared). */
function tasksOf(it, n, shared) {
  const unit = it.scope === 'session' ? 'session' : unitOf([it]);
  const work = workOf(it);
  const count = (word) => (n ? plural(n, word) : `no ${word}`);
  return shared && work ? count(`such ${unit}`) : count(unit) + work;
}
/** The same tasks fit both. */
const fitsAs = (it) =>
  JSON.stringify([
    it.scope === 'session',
    it.teamId ?? '',
    it.project ?? '',
    ...(it.conditions ?? []).map((c) => `${c.f} ${c.v ?? ''}`.toLowerCase()).sort(),
  ]);
/** One that came later than another that the same tasks fit: "Added 21 Dec", which is why fewer fitted it. '' where nothing says so. */
function addedWords(it, twin) {
  if (!it.since || !twin.since || Date.parse(it.since) - Date.parse(twin.since) < 60000) return '';
  const before = it.data?.rows?.some((r) => r.at < it.since);
  return `${before ? 'Asked again since' : 'Added'} ${dayWords(dayHere(it.since))}`;
}
/** Why too few tasks fitted it: it came later, or there were no more. */
function fewTasks(it, items, shared) {
  const { matched } = it.reach;
  const twin = items.find(
    (x) => x.type === 'question' && x.id !== it.id && x.reach?.matched > matched && fitsAs(x) === fitsAs(it),
  );
  if (twin) return addedWords(it, twin);
  const tasks = tasksOf(it, matched, shared);
  return `${matched ? `Only ${tasks}` : `N${tasks.slice(1)}`} so far`;
}
const offWords = (it) => (it.offSince ? `Off since ${dayWords(dayHere(it.offSince))}` : 'Off');
/** Why a question has clearly fewer answers than the others: the step where most were lost. */
function whyFew(it, items, shared) {
  if (it.type !== 'question' || !it.data?.n) return '';
  const { matched, asked, answered } = it.reach ?? {};
  const others = items.filter((x) => x.type === 'question' && x.id !== it.id);
  const most = Math.max(0, ...others.map((x) => x.reach?.answered ?? x.data?.n ?? 0));
  const n = answered ?? it.data.n;
  if (it.active === false) return n < most ? offWords(it) : '';
  if (asked == null || it.data.n > answered) return '';
  if (answered * 2 > most || most - answered < 2) return '';
  if (asked - answered >= most - asked) return `Asked ${times(asked)}, answered ${answered}`;
  if (matched == null) return '';
  if (matched - asked <= most - matched) return fewTasks(it, items, shared);
  // Its pace is the reason; without one the limits are.
  if (isPaced(it)) return askedWhen(it);
  const tasks = tasksOf(it, matched, shared);
  return `${tasks}, asked in ${asked}`;
}
/**
 * What stands with a question beside its answers: { when, why }. when: when it is asked. why: one short sentence where it has clearly fewer answers
 * than the others and one knows why, or where it is off; else ''. items: all of the campaign, as GET /api/app/campaigns/:id gives them. live: whether
 * it is on. shared: what fits it is said above already.
 */
export const askWords = (it, items, live = true, shared = false) => ({
  when: askedWhen(it),
  why: said(whyFew(it, items, shared), live),
});
/** The same for a question without an answer: { state: "Not asked yet", "Asked 3 times, no answer yet" or "Off since 20 Dec", why: one reason }. */
export function noneWords(it, items, live = true, shared = false) {
  if (it.active === false) return { state: offWords(it), why: '' };
  const n = it.data?.asked ?? 0;
  if (n) return { state: said(`Asked ${times(n)}, no answer yet`, live), why: '' };
  const { matched } = it.reach ?? {};
  const when = shared ? '' : askedWhen(it);
  let why = when;
  if (matched == null) why = shared ? '' : onlyThis(it, items) || when;
  else if (!matched) why = fewTasks(it, items, shared) || when;
  else if (!isPaced(it)) why = `${tasksOf(it, matched, shared)} so far`;
  else why = askedWhen(it);
  return { state: said('Not asked yet', live), why: said(why, live) };
}
/** Whether many tasks fitted a question and it was asked after few of them, though nothing in it says so: the limits of the workspace hold it back. */
export const isHeldBack = (items) =>
  items.some((it) => {
    const { matched, asked } = it.reach ?? {};
    return (
      it.type === 'question' &&
      it.active !== false &&
      !isPaced(it) &&
      matched != null &&
      asked != null &&
      matched - asked > 2 &&
      matched >= asked * 2
    );
  });
/** The limits, in words: { task, day } as GET /api/app/campaigns/:id gives them. */
export const limitWords = ({ task, day }) =>
  `Some tasks were not asked: the limit is ${plural(task, 'question')} a task, and ${day} a day for each person.`;
/** Whether the questions are asked at different times: only then each has to say when. */
export const asksDiffer = (items) => new Set(items.filter((x) => x.type === 'question').map(askedWhen)).size > 1;
