// The Claude action of each page outside Home and Campaigns: one label picked from where the numbers stand, and a prompt that
// carries the names, the period, the figures, what the page says of them (since when, how often) and what to produce. Who spends is never the question.
// Plain functions over plain numbers (tested in test/page-actions.test.mjs); the pages draw them with claude.mjs.
import { claudeState, claudeAction, quoted } from './claude.mjs';
import { fmtExact } from './compare.mjs';
import { inPeriod, periodBefore } from './period.mjs';

const num = (v) => Number(v) || 0;
/** A figure with its unit, exact: "$1,240.37", "1,204 calls", "3 h 20 min", "1,204,000 tokens". */
export function figure(v, unit = 'usd', noun = '') {
  if (unit === 'count') return `${fmtExact(num(v))}${noun ? ` ${noun}` : ''}`;
  return fmtExact(num(v), unit);
}
/** "$14,792.00 in the last 30 days, against $93.99 in the 30 days before" (no "against" when nothing is known before). */
export function figures(now, before, { unit = 'usd', noun = '', days = 30 } = {}) {
  return `${figure(now, unit, noun)} ${inPeriod(days)}${before == null ? '' : num(before) > 0 ? `, against ${figure(before, unit, noun)} in ${periodBefore(days)}` : `, and nothing in ${periodBefore(days)}`}`;
}
/** A name in quotes, once: some callers hand over names that have them. */
const inQuotes = (t) => (/^"[^"\n]*"$/.test(String(t)) ? String(t) : quoted(t));
/** '"ship-change" $2,997.00 (was $8.58), "evals" $2,506.00 (was $14.98)': the biggest rows, at most `n`. */
export function topWords(rows = [], { unit = 'usd', noun = '', n = 3 } = {}) {
  return [...rows]
    .filter((r) => r && (num(r.now) > 0 || num(r.before) > 0))
    .sort((a, b) => num(b.now) - num(a.now) || num(b.before) - num(a.before))
    .slice(0, n)
    .map(
      (r) =>
        `${inQuotes(r.text ?? r.name ?? r.key)} ${figure(r.now, unit, noun)}${r.before == null ? '' : num(r.before) > 0 ? ` (was ${figure(r.before, unit, noun)})` : ' (new)'}`,
    )
    .join(', ');
}
/** The state of a total: claudeState with calls for counts. */
const stateOf = (now, before, unit) =>
  claudeState({ unit: unit === 'usd' ? 'usd' : 'calls', value: num(now), before: before == null ? NaN : num(before) });

/**
 * The action at the head of an Explore lens (skills, projects, servers, models): the total of the lens against before.
 * L: { many: 'skills', one: 'skill' }; M: { id, label, unit, noun }; rows: [{ text, now, before }].
 * Returns { state, label, prompt }.
 */
const BRING =
  'What did their runs bring, and which could run less often or stop? Say for each what that saves in dollars.';
export function lensAction(L, M, { now, before, days = 30, rows = [] } = {}) {
  const unit = M.unit ?? 'usd';
  const noun = M.noun ?? '';
  const state = stateOf(now, before, unit);
  const up = state === 'rising' || state === 'new';
  const what = unit === 'usd' ? 'cost' : M.label.toLowerCase();
  const top = topWords(rows, { unit, noun });
  const verb =
    unit === 'usd' ? 'cost' : unit === 'tokens' ? 'used' : unit === 'minutes' || unit === 'seconds' ? 'took' : 'had';
  const head = `/claudeql:why My ${L.many} ${verb} ${figures(now, before, { unit, noun, days })}.${top ? ` The biggest: ${top}.` : ''}`;
  if (unit === 'usd' && L.one === 'routine')
    return { state, label: 'What do the routines bring?', prompt: `${head} ${BRING}` };
  if (unit === 'usd' || unit === 'tokens') {
    return up
      ? {
          state,
          label: 'Why is it expensive?',
          prompt: `${head} Which ${L.many} drive the rise and why? Then give the 3 biggest ways to cut it, each with the ${L.one}, the change and the saving in dollars.`,
        }
      : {
          state,
          label: 'Find savings',
          prompt: `${head} Where can they cost less with the same results? Give the 3 biggest savings, each with the ${L.one}, the change and the saving in dollars.`,
        };
  }
  if (unit === 'minutes' || unit === 'seconds') {
    return {
      state,
      label: 'Where does the time go?',
      prompt: `${head} Which ${L.many} take the most time and why? Give the 3 biggest ways to save time, each with the ${L.one}, the change and the hours saved.`,
    };
  }
  const things = noun || what;
  return up
    ? {
        state,
        label: `Why so many ${things}?`,
        prompt: `${head} What drives the extra ${things}, by ${L.one} and project? Which of them can go, and what would that save?`,
      }
    : {
        state,
        label: 'Find savings',
        prompt: `${head} Which of these ${things} could go or cost less? Give the 3 biggest savings, each with the ${L.one} and the change.`,
      };
}

/** What the page says of a thing, for its prompt: how often it runs and since when, else what moved it most. told: of story() (web/story.mjs). */
const factOf = ({ own, cause } = {}) =>
  own ?? (cause ? `${quoted(cause.name)}: ${[cause.first, cause.words].filter(Boolean).join(', ')}` : '');
/**
 * The action of one thing's page (a skill, a project, a server, a model): the state words of claudeAction, with a prompt
 * that adds what the page says of it and where it runs. it: { kind, name, unit: 'usd' | 'calls', value, before, errors? }; told: what story() of web/story.mjs says.
 * drivers: { title: 'Where it runs', rows: [{ text, now, before }], unit, noun } (the first "What's inside" split).
 * Returns { state, label, prompt, alt } as claudeAction.
 */
export function thingAction(it, { days = 30, drivers = null, told = null } = {}) {
  const top = drivers
    ? topWords(drivers.rows, { unit: drivers.unit === 'count' ? 'count' : 'usd', noun: drivers.noun ?? '' })
    : '';
  const facts = [told && factOf(told), top && `${drivers.title}: ${top}`].filter(Boolean).join('. ');
  const less = Boolean(told?.own && told.rate && told.rate.now < told.rate.before);
  // What was cut inside speaks against the sum of the period: nobody is asked what drives a rise that is over.
  const over = Boolean(told?.held && it.value > it.before);
  return claudeAction({ ...it, before: told?.held ? NaN : it.before, fact: facts, cut: less || over }, { days });
}

/**
 * The action of a whole team, or of a list: its cost against before, what drove it, and the 3 ways to cut it. For one person: accountActions().
 * who: 'The team "Platform" (4 people)' | 'My team' | 'My sessions'; rows: the biggest projects [{ text, now, before }].
 * Returns { state, label, prompt }, or null when there is no cost either time.
 */
export function peopleAction({
  who,
  now,
  before,
  days = 30,
  rows = [],
  by = 'project, skill and model',
  rowsTitle = 'The biggest projects',
} = {}) {
  const state = stateOf(now, before, 'usd');
  if (state === 'idle') return null;
  const top = topWords(rows);
  const head = `/claudeql:why ${who} spent ${figures(now, before, { days })}.${top ? ` ${rowsTitle}: ${top}.` : ''}`;
  const cut = 'Then give the 3 biggest ways to cut it, each with the change and the saving in dollars.';
  if (state === 'rising' || state === 'new')
    return { state, label: 'Why is it expensive?', prompt: `${head} What drives it, by ${by}? ${cut}` };
  if (state === 'falling')
    return {
      state,
      label: 'Keep it down',
      prompt: `${head} What made it fall, by ${by}, and how do we keep it there?`,
    };
  return {
    state,
    label: 'Find savings',
    prompt: `${head} Where can it cost less with the same results? ${cut.replace('Then give', 'Give')}`,
  };
}

/** An amount worth a question: five dollars, and a tenth of all of it. */
const matters = (v, all) => v >= 5 && v >= all / 10;
/**
 * What to ask about somebody's accounts, a team's or everybody's: what the routines bring, then how the work is set up. Who spends is never the
 * question. who: 'I', 'my team', 'the team "Platform"', a name through quoted(); whose: 'on my account', "on my team's accounts"; own, runs: dollars; top: the largest routine,
 * { name, now }; since: 'every hour since 26 Nov'. A list of { label, prompt }, empty where nothing is worth it.
 */
export function accountActions({ who, whose, own = 0, runs = 0, top = null, since = '', days = 30 } = {}) {
  const all = own + runs;
  const most = top ? `, ${quoted(top.name)} ${figure(top.now)} of it${since ? ` (${since})` : ''}` : '';
  return [
    matters(runs, all) && {
      label: 'What do the routines bring?',
      prompt: `/claudeql:why The routines ${whose} cost ${figure(runs)} ${inPeriod(days)}${most}. ${BRING}`,
    },
    matters(own, all) && {
      label: 'Where can the work cost less?',
      prompt: `/claudeql:why Without routines, what ${who} started cost ${figure(own)} ${inPeriod(days)}. Where can it cost less with the same results: the model, a skill, the context, calls that fail? Not who does it: how it is set up. Give the 3 biggest changes, each with the saving in dollars.`,
    },
  ].filter(Boolean);
}

/**
 * The action of the Sessions list: its cost, else its failed calls: one call of hundreds that fails is no advice.
 * s: { cost, errors, runs }; b: the same before or null; scope: ' of the skill "x"' (what the filters keep, '' for all).
 */
export function sessionsAction(s = {}, b = null, { days = 30, scope = '' } = {}) {
  const errs = num(s.errors);
  const where = `my sessions${scope}`;
  if (errs > 0 && !(num(s.cost) > 0)) {
    const was = b ? ` (${fmtExact(num(b.errors))} in ${periodBefore(days)})` : '';
    return {
      state: 'failing',
      label: 'Fix what fails',
      prompt: `/claudeql:why ${fmtExact(errs)} tool ${errs === 1 ? 'call' : 'calls'} failed in ${where} ${inPeriod(days)}${was}, over ${fmtExact(num(s.sessions ?? s.runs))} sessions. Which tools fail and why? Find the top cause from the sessions and help me fix it.`,
    };
  }
  const a = peopleAction({
    who: `My sessions${scope}`,
    now: s.cost,
    before: b ? b.cost : null,
    days,
    by: 'skill and project',
  });
  return a
    ? { ...a, prompt: a.prompt.replace(' spent ', ` (${fmtExact(num(s.sessions ?? s.runs))} of them) spent `) }
    : null;
}

/**
 * The action of one session: its cost where that is more than a typical session of the same skill or project, else its failed calls.
 * r: { id, skill, project, cost, minutes, errors }; typical: the median cost of the same kind over 30 days, or null.
 */
export function sessionAction(r = {}, typical = null) {
  const name = r.skill ? `the ${quoted(r.skill)} session` : `the session in ${quoted(r.project)}`;
  const errs = num(r.errors);
  const t = num(typical);
  if (t > 0 && num(r.cost) >= t * 1.15)
    return {
      state: 'rising',
      label: 'Why is it expensive?',
      prompt: `/claudeql:why ${name[0].toUpperCase()}${name.slice(1)} ${r.id} cost ${figure(r.cost)}, ${(num(r.cost) / t).toFixed(1)}× a typical one (${figure(t)} over the last 30 days). What made it cost more, turn by turn, and what would have made it cheaper?`,
    };
  if (errs > 0)
    return {
      state: 'failing',
      label: 'Fix what fails',
      prompt: `/claudeql:why In ${name} ${r.id}, ${fmtExact(errs)} tool ${errs === 1 ? 'call' : 'calls'} failed. Which ones, why, and how do I stop it next time?`,
    };
  return {
    state: 'flat',
    label: 'Find savings',
    prompt: `/claudeql:why ${name[0].toUpperCase()}${name.slice(1)} ${r.id} cost ${figure(r.cost)}. Which turns cost the most, and how could it cost less next time?`,
  };
}

/**
 * The action of the Routines list: the routines that need a look first, else their cost.
 * look: [{ name, why }] (why: "stopped 3 days ago", "12 failed calls"); now: their cost; runs: how many runs; top: the largest, { name, now, since }.
 */
export function routinesAction({ look = [], now = 0, runs = 0, count = 0, days = 30, top = null } = {}) {
  if (look.length) {
    const list = look
      .slice(0, 5)
      .map((x) => `${quoted(x.name)} (${x.why})`)
      .join(', ');
    return {
      state: 'failing',
      label: 'Fix what fails',
      prompt: `/claudeql:why ${look.length === 1 ? '1 routine needs' : `${look.length} routines need`} a look ${inPeriod(days)}: ${list}. Find the cause of each from its runs, and help me fix the first.`,
    };
  }
  if (!(num(now) > 0)) return null;
  const most = top ? `, ${quoted(top.name)} ${figure(top.now)} of it${top.since ? ` (${top.since})` : ''}` : '';
  return {
    state: 'flat',
    label: 'What do the routines bring?',
    prompt: `/claudeql:why My ${count === 1 ? 'routine' : `${count} routines`} (${fmtExact(num(runs))} runs) cost ${figure(now)} ${inPeriod(days)}${most}. ${BRING}`,
  };
}
