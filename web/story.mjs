// The story of a place, in figures and in words: how much, how it moved, because of what and since when, week by week. The note, the graph, the
// lists and the pages all ask here, so they say the same with the same words. What is not known, or did not really change, says nothing.
// world: the answer of /api/app/world; weeks: of /api/app/weeks. Plain functions, no document: tested in test/story.test.mjs.
import { fmt, plural, signed } from './compare.mjs';
import {
  byMonth,
  cameFrom,
  choiceOf,
  dayPlus,
  dayWords,
  isRunning,
  mondayOf,
  monthName,
  monthOf,
  monthPlus,
  periodRange,
  rangeWords,
  weekOf,
} from './period.mjs';
import { amount, labelOf } from './world.mjs';

// ---------- the rules, each in one place ----------

/** To have really moved: by a fifth of what it was, by five dollars, and by so much of what the place one stands in cost before, in days or in a week. */
const MOVED = { part: 0.2, dollars: 5, ofPlace: { days: 0.04, week: 0.1 } };
/** A sum says a difference from so much of its before on: less than that the calendar alone makes. */
const DIFFERS = 0.1;
/** What has no date is the cause of a difference only when it explains so much of it. */
const EXPLAINS = 2 / 3;
/** A dated change is worth at least so much of a week of the place that names it. */
const WORTH = 0.04;
/** Where nothing is known of the time before, a routine that makes so much of the sum is named. */
const LARGE = 0.1;
/** What cost so many times its last whole week before this one is over runs away. */
export const RUNAWAY = 3;
/** What rounds to no cent is no part of anything. */
export const CENT = 0.005;
/** So many weeks that are over have a bar, and more when the period is long; the running one comes on top. */
const barsFor = (days) => (days >= 90 ? 13 : 8);
/** The same of months: the whole ones of a year, or of half of it. */
const monthsFor = (days) => ((monthOf(days) ? (cameFrom(days) ?? 365) : days) > 180 ? 12 : 6);
/** With fewer whole months known than this, the weeks say more. */
const MONTHS_KNOWN = 3;
/**
 * What the bars of a period are drawn from: the weeks, or for a long one the months that came with them (web/store.mjs), which are written alike. null: the
 * months are on their way.
 */
export function barSource(weeks, days) {
  const months = byMonth(days) ? weeks?.months : null;
  if (months === 'wait') return null;
  return months?.weeks.length > MONTHS_KNOWN ? months : weeks;
}
/** What can really move, and be a cause: what one can do something about. Never a person, a model or a server. */
const MOVES = new Set(['project', 'skill', 'routine']);
/** What a place is made of, the first kind first. */
const INSIDE = { all: ['routine', 'skill', 'project'], project: ['routine', 'skill'] };
/** What counts how often a thing ran: its place in `more`, and in a row of `in` (MORE of server/world.mjs). */
const RUNS = { routine: 'runs', skill: 'uses' };

// ---------- figures ----------

const num = (v) => (Number.isFinite(v) ? v : 0);
const sum = (list) => list.reduce((a, b) => a + num(b), 0);
/** Whether the time before is known whole: without that nothing is compared. As indexWorld() of world.mjs sees it. */
const known = (w) => Boolean(w) && w.before !== null && !(w.firstDay && w.before?.from && w.firstDay > w.before.from);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** A sum as it is written (fmt() of compare.mjs): whole dollars from 100 on, cents below. */
const written = (v) => (Math.abs(v) >= 99.995 ? Math.round(v) : Math.round(v * 100) / 100);
/** An amount as a sentence says it: whole dollars from 10 on. A difference is worked out from what is written and what is said, so it adds up by hand. */
const spoken = (v) => (Math.abs(v) >= 9.995 ? Math.round(v) : Math.round(v * 100) / 100);
const usd = (v) => (v ? fmt(v, 'usd') : '$0');
/** Dollars in a sentence: "$1,038", "$55", "$2.10". */
export const dollars = (v) => (v >= 9.995 ? `$${Math.round(v).toLocaleString('en-US')}` : usd(v));
/** What it is more or less, in a sentence, beside a name in a list, under a dot: "+$812", "−$54", "+$0.15". */
export const moveWords = (d) => `${d < 0 ? '−' : '+'}${dollars(Math.abs(d))}`;

/**
 * What a thing of the world counts, whole or in one project (its index in world.projects): { now, before, fresh, runs: [now, before] | null }.
 * fresh: the part of now from computers that are not known over both periods; their part of before is not in before.
 */
function figureOf(t, p = null) {
  const row = p == null || !t.in ? null : (t.in[p] ?? []);
  const [now, before] = row ? row : [t.now, t.before];
  // Where it is not told apart by project, a project has its part of it.
  const part = (all, here, whole) => (row ? (whole > 0 ? (num(all) * num(here)) / whole : 0) : num(all));
  const [fresh, freshBefore] =
    row && t.freshIn ? (t.freshIn[p] ?? [0, 0]) : [part(t.fresh, now, t.now), part(t.freshBefore, before, t.before)];
  const more = t.more?.[RUNS[t.kind]];
  return {
    now: num(now),
    before: Math.max(0, num(before) - num(freshBefore)),
    fresh: Math.min(num(now), num(fresh)),
    runs: !RUNS[t.kind] ? null : row ? [num(row[6]), num(row[7])] : [num(more?.now), num(more?.before)],
  };
}
/** What it costs more or less than before, without the computers that are new. */
const differenceOf = (f) => Math.round((written(f.now) - spoken(f.fresh ?? 0) - spoken(f.before)) * 100) / 100;
const really = (d, before, placeBefore, period) =>
  Math.abs(d) >=
  Math.max(MOVED.part * before, MOVED.dollars, MOVED.ofPlace[weekOf(period) ? 'week' : 'days'] * num(placeBefore));

/**
 * Whether a thing really moved against the period before, and by how much: { delta }, or null. The one judge for the lists and the rings of the
 * graph. thing: of the world, or a node of the graph, with its now and before (and fresh) at the place one stands in; placeBefore: what that place
 * cost before, the company or the project; days or week: the period. weeks: the answer of /api/app/weeks: a cut that worked still reads as a rise
 * in the sum of 30 days, and then its date wins and nothing moved, neither the routine nor the project it is in. p: the project one stands in, by its
 * index in world.projects, for a thing of the world with its figures of every project (and `project`: its name).
 */
export function moved(thing, { placeBefore, days = 30, week = null, weeks = null, p = null } = {}) {
  const period = week ? weekOf(choiceOf(week)) : days;
  if (!MOVES.has(thing?.kind) || thing.priced === false || (thing.unit ?? 'usd') !== 'usd' || isRunning(period))
    return null;
  if (![thing.now, thing.before, placeBefore].every(Number.isFinite)) return null; // nothing is known of the time before
  const f = figureOf(thing, p);
  const delta = differenceOf(f);
  if (!delta || !really(delta, f.before, placeBefore, period)) return null;
  const { beforeFrom, to } = periodRange(period);
  return against(delta, heldBy(weeks, thing, thing.project, to), beforeFrom) ? null : { delta };
}
/**
 * The same judge for all that is at one place: a function of a thing of the world, with the figures it has there. The lists, the rings of the graph and
 * what a thing says of itself ask here, so one of them never says what another does not. project: the one looked at, by its name, or null for all of
 * them; period: 30, 90 or a week.
 */
export function movesAt({ world, weeks = null, project = null, period = 30 }) {
  const p = project == null ? null : indexOf(world?.projects, project);
  const place = project == null ? world?.totals?.cost : thingOf(world?.things, { kind: 'project', name: project });
  if (project != null && place?.before === 0) return () => null; // all that is in a new project is new: that says each amount twice
  const at = { placeBefore: place?.before, days: period, week: weekOf(period), weeks, p };
  return (thing) => (thing ? moved({ ...thing, project }, at) : null);
}

// ---------- changes with a date ----------

/** Dollars a week more or less since that day. */
const worth = (s) => num(s.now) - num(s.before);
/** The day from which a change shows. An end has the day of the last use: a week in which it was used till Friday does not know of it yet. */
const shows = (s) => (ended(s) && !s.rhythm ? dayPlus(s.day, 3) : s.day);
/** All of them, those that a later one of the same routine has ended too. The same list for the same answer: its changes are told apart by what they are. */
const SHIFTS = new WeakMap();
function shiftsOf(weeks) {
  const list = weeks?.shifts;
  if (!list) return [];
  if (!SHIFTS.has(list))
    SHIFTS.set(
      list,
      list.flatMap(({ earlier, ...s }) => (earlier ? [s, { ...s, ...earlier }] : [s])),
    );
  return SHIFTS.get(list);
}
/** The change of a thing that holds on a day: the last one up to it, or null. project: the one looked at. */
const lastingOf = (weeks, { kind, name }, project, day) =>
  shiftsOf(weeks)
    .filter(
      (s) =>
        s.kind === kind &&
        s.name === name &&
        (kind === 'project' || !s.project || !project || s.project === project) &&
        (!day || shows(s) <= day),
    )
    .sort((a, b) => b.day.localeCompare(a.day))[0] ?? null;
/** Whether the date speaks against a difference: a change since then that goes the other way. */
const against = (delta, s, since) => Boolean(s && (!since || s.day > since) && worth(s) * delta < 0);

const ENDS = { routine: 'stopped on', skill: 'not used since', project: 'no work since' };
const ended = (s) => !(s.now > 0);
const begun = (s) => s.rhythm?.before === 'new' || !(s.before > 0);
/** What happened and when: "every hour since 26 Nov", "stopped on 11 Dec", "new on 5 Dec", and without a rhythm "since the week of 23 Nov". */
const happened = (s) =>
  ended(s)
    ? `${ENDS[s.kind]} ${dayWords(s.day)}`
    : begun(s)
      ? `new on ${dayWords(s.day)}`
      : s.rhythm?.now
        ? `${s.rhythm.now} since ${dayWords(s.day)}`
        : `since the week of ${dayWords(s.day)}`;
/**
 * The same as a thing says it of itself: "Every hour since 26 Nov, was 8 times a day", "New on 5 Dec, every hour". Without a rhythm its runs say whether
 * it ran more often or cost more each time: "Since the week of 23 Nov, $17 each, was $5.73".
 */
function ownWords(s, runs = '') {
  const { now, before } = s.rhythm ?? {};
  if (!now && !before && !ended(s) && !begun(s)) return [cap(happened(s)), runs].filter(Boolean).join(', ');
  const then = ended(s) || !begun(s) ? (before && before !== 'new' ? `, was ${before}` : '') : now ? `, ${now}` : '';
  return `${cap(happened(s))}${then}`;
}
/**
 * A change in dollars a week, for a line that has no difference: [what stands beside the name, the rest]. of: what it cost in the one week that is looked
 * at: then that is said, and not what a week of it costs since: two amounts for one week read as a mistake.
 */
const rateWords = (s, of = 0) =>
  ended(s)
    ? [happened(s), `was ${dollars(s.before)} a week`]
    : begun(s)
      ? [happened(s), of > 0 ? dollars(of) : `${dollars(s.now)} a week`]
      : [
          of > 0
            ? `${dollars(of)}, was ${dollars(s.before)} a week`
            : `${dollars(s.now)} a week, was ${dollars(s.before)}`,
          happened(s),
        ];

/** What lasts, for the line under a name in a list: "every hour since 26 Nov", or ''. thing: as for moved(); week: a change after it is not said. */
export function sinceWords(thing, { weeks = null, week = null } = {}) {
  const day = week ? dayPlus(weekOf(choiceOf(week)), 6) : null;
  const s = MOVES.has(thing?.kind) ? lastingOf(weeks, thing, thing.project, day) : null;
  return s ? happened(s) : '';
}

/** So many runs a day, in words: "every hour", "3 times a day", "once a week"; '' when it is no rhythm. */
function rhythmWords(perDay) {
  if (perDay > 26) return `every ${plural(Math.round(1440 / perDay), 'minute')}`;
  if (perDay >= 22) return 'every hour';
  if (perDay >= 1.5) return `${Math.round(perDay)} times a day`;
  if (perDay >= 0.9 && perDay <= 1.1) return 'once a day';
  const n = Math.round(perDay * 7);
  return n > 1 && n < 7 ? `${n} times a week` : n === 1 ? 'once a week' : '';
}

/** Why it cost more or less, from its runs: "5 runs, was 13" or "$5.57 each, was $2.10", whichever changed by the larger factor; '' for neither. */
function runWords({ now, before, fresh, runs }, d) {
  const [n, was] = (runs ?? []).map(Math.round);
  if (!(n > 0 || was > 0) || fresh > 0) return ''; // whose runs they are is not told apart
  if (!was) return `${plural(n, 'run')}, none before`;
  if (!n) return `no runs, was ${fmt(was)}`;
  const each = [now / n, before / was];
  const by = (a, b) =>
    a > 0 && b > 0 && (a - b) * d > 0 && Math.abs(a - b) >= MOVED.part * b ? Math.abs(Math.log(a / b)) : 0;
  const [more, dearer] = [by(n, was), by(...each)];
  if (!more && !dearer) return '';
  return more >= dearer ? `${plural(n, 'run')}, was ${fmt(was)}` : `${dollars(each[0])} each, was ${dollars(each[1])}`;
}

// ---------- the place ----------

/**
 * What a node stands for: { kind: 'all' | 'group' | a kind of thing, name, uid, project }, or null for what has no such story (a campaign, a view, a team).
 * A thing with a project is looked at there; without one, over all of them.
 */
function placeOf(node, place) {
  const { kind, id, name } = node ?? { kind: 'all' };
  if (kind === 'all' || (kind === 'region' && !['campaigns', 'views', 'team'].includes(id)))
    return { kind: 'all', project: null };
  const project = place ?? node.project ?? node.state?.project ?? null;
  if (kind === 'group') return { kind, of: node.of, project };
  if (!['project', 'skill', 'routine', 'model', 'server', 'person'].includes(kind)) return null;
  return { kind, name, uid: node.uid ?? node.key, project: kind === 'project' ? name : project };
}
/** A thing of a list by its kind and name; a person by who they are. */
const thingOf = (list, { kind, name, uid }) =>
  (list ?? []).find((t) => t.kind === kind && (kind === 'person' && uid ? t.uid === uid : t.name === name)) ?? null;
const indexOf = (projects, name) => (name == null ? null : (projects ?? []).indexOf(name));
/** The project a thing is in, when it is only in one: where its link leads. */
function onlyProject(t, projects) {
  const at = Object.entries(t?.in ?? {}).filter(([, row]) => row.some((v) => v > 0));
  return at.length === 1 ? (projects?.[at[0][0]] ?? null) : null;
}

/** The things of a kind at a place, each with its figures there, of the period against the one before. */
const inWorld = (w, kind, p) =>
  (w.things ?? [])
    .filter((t) => t.kind === kind && t.priced !== false && (p == null || t.in?.[p]))
    .map((t) => ({ t, ...figureOf(t, p) }));
/** The same of a week, by its place in weeks.weeks, against the one before it: of the last whole one, if nothing is said. */
const inWeeks = (weeks, kind, p, i = wholeOnes(weeks) - 1) =>
  weeks.things
    .filter((t) => t.kind === kind && (p == null || t.in?.[p]))
    .map((t) => {
      const w = p == null ? t.w : t.in[p];
      const runs = t.runs && (p == null || onlyProject(t, weeks.projects)) ? [t.runs[i], t.runs[i - 1]] : null;
      return { t, now: num(w[i]), before: num(w[i - 1]), fresh: 0, runs };
    });

/**
 * What explains a difference without a date: the largest routine, else skill, else project that really moved the same way and makes two thirds of it.
 * of(kind): the things there with their figures; period: 30, or a week; day: the last one looked at, since: the first of the time before.
 */
function explains(delta, at, of, { placeBefore, period, weeks, day, since }) {
  for (const kind of at.kind === 'person' ? ['project'] : (INSIDE[at.kind] ?? [])) {
    const [first] = of(kind)
      .map((x) => ({ ...x, d: differenceOf(x) }))
      .filter(
        (x) =>
          x.d * delta > 0 &&
          Math.abs(x.d) >= Math.abs(delta) * EXPLAINS &&
          really(x.d, x.before, placeBefore, period) &&
          !against(x.d, heldBy(weeks, x.t, at.project, day), since),
      )
      .sort((a, b) => Math.abs(b.d) - Math.abs(a.d) || b.now - a.now || a.t.name.localeCompare(b.t.name));
    if (first) return first;
  }
  return null;
}

/**
 * The changes a place names: of what is in it, each still holding on that day and worth it there. A project whose routine or skill has a date has none, but
 * where all work ended that is the change, and not what stopped with it.
 */
function changesIn(weeks, at, day) {
  const p = ['project', 'group'].includes(at.kind) ? at.project : null;
  const kinds = at.kind === 'group' ? [at.of] : (INSIDE[at.kind] ?? []);
  const least = WORTH * weekOfPlace(weeks, at);
  const list = [];
  for (const s of shiftsOf(weeks)) {
    if (!kinds.includes(s.kind) || (p && s.project !== p) || lastingOf(weeks, s, null, day) !== s) continue;
    if (Math.abs(worth(s)) >= least) list.push(s);
  }
  const over = new Set(list.filter((s) => s.kind === 'project' && ended(s)).map((s) => s.name));
  const told = new Set(list.filter((s) => s.kind !== 'project').map((s) => s.project));
  return list.filter((s) => (s.kind === 'project' ? over.has(s.name) || !told.has(s.name) : !over.has(s.project)));
}

/** The change worth most. */
const largest = (list) =>
  [...list].sort((a, b) => Math.abs(worth(b)) - Math.abs(worth(a)) || a.name.localeCompare(b.name))[0] ?? null;
/**
 * The change that a difference must agree with: of a thing its own, of a project or of all that is of one kind the largest one inside, of a person that of
 * what runs most by itself.
 */
function heldBy(weeks, thing, project, day) {
  if (thing.kind === 'group') return weeks ? largest(changesIn(weeks, { ...thing, project }, day)) : null;
  if (thing.kind === 'person')
    return thing.byItself?.top ? lastingOf(weeks, { kind: 'routine', name: thing.byItself.top.name }, null, day) : null;
  const own = lastingOf(weeks, thing, project, day);
  if (own || !weeks || thing.kind !== 'project') return own;
  return largest(changesIn(weeks, { kind: 'project', name: thing.name, project: thing.name }, day));
}

// ---------- week by week ----------

/** How many weeks of an answer are over. */
const wholeOnes = (weeks) => weeks.weeks.length - (weeks.running ? 1 : 0);
/** What a place cost each week, or null when nothing is known of it. */
function valuesOf(weeks, at) {
  const p = at.kind === 'project' ? null : indexOf(weeks.projects, at.project);
  const zero = weeks.weeks.map(() => 0);
  const of = (t) => (p == null ? t.w : (t.in?.[p] ?? zero)).map(num);
  if (at.kind === 'all') return { values: weeks.total.map(num), unit: 'usd' };
  if (at.kind === 'group') {
    const list = weeks.things.filter((t) => t.kind === at.of && (p == null || t.in?.[p]));
    return { values: zero.map((_, i) => sum(list.map((t) => of(t)[i]))), unit: list[0]?.unit ?? 'usd' };
  }
  const t = thingOf(weeks.things, at);
  return t ? { values: of(t), unit: t.unit ?? 'usd' } : null;
}
/** What ran by itself each week at a place, or null where that is not told apart: only of everything, of a project and of a person it is. */
function runsOf(weeks, at) {
  if (at.kind === 'person') return at.project == null ? (thingOf(weeks.things, at)?.byItself ?? null) : null;
  if (!['all', 'project'].includes(at.kind)) return null;
  const p = at.kind === 'project' ? indexOf(weeks.projects, at.name) : null;
  const list = weeks.things.filter((t) => t.kind === 'routine').map((t) => (p == null ? t.w : t.in?.[p]));
  return weeks.weeks.map((_, i) => sum(list.map((w) => w?.[i])));
}
/** The same of the period: the routines of the world, with the figures they have there. */
function runsNow(world, at, thing) {
  if (at.kind === 'person') return at.project == null ? num(thing?.byItself?.now) : 0;
  if (!world || !['all', 'project'].includes(at.kind)) return 0;
  return sum(
    inWorld(world, 'routine', at.kind === 'project' ? indexOf(world.projects, at.name) : null).map((x) => x.now),
  );
}
/**
 * A sum in its two parts, as they are written: [what people started, what ran by itself]. The smaller one is rounded and the other is the rest, so that
 * both add up to the sum over them by hand.
 */
export function partWords(all, runs) {
  const total = written(all);
  const small = Math.max(0, Math.min(runs, all - runs));
  const whole = total >= 100;
  const less = whole && small >= 1 ? Math.round(small) : written(small);
  const say = (v) => (whole && v >= 1 ? `$${Math.round(v).toLocaleString('en-US')}` : usd(v));
  const words = [say(total - less), say(less || small)];
  return runs > all - runs ? words.reverse() : words;
}
/** What a week of a place costs, over the weeks that are over and known whole. */
function weekOfPlace(weeks, at) {
  const all = valuesOf(weeks, at)?.values ?? [];
  const known = all.slice(0, wholeOnes(weeks)).filter((_, i) => !weeks.part?.[i]);
  return known.length ? sum(known) / known.length : 0;
}

/** Which weeks of a place are known in part only: where no computer that came later did anything, nobody was missing. */
const partOf = (weeks, at) =>
  weeks.part && (['all', 'group'].includes(at.kind) || thingOf(weeks.things, at)?.late)
    ? weeks.part
    : weeks.weeks.map(() => false);
/**
 * The bars, one a week: { tone, weeks, part, values, unit, parts, mark, running, say, at }. tone: the kind whose colour they have. parts: where routines
 * ran in these weeks, of everything, of a project and of a person, what each bar is made of: { names: [what people started, 'Routines'], runs: what of
 * each week ran by itself, now: { all, runs } of the period | null, week: the one the period is, or null }. What the line names has no part: a colour
 * means one thing. mark: the bar of the day the line names; say: the bars that carry their amount, only with such a day, and none
 * where the line itself says dollars a week (rate): the week before it, and the last one that is over, less those known in part; at: the week one looks at, or null.
 */
function barsOf(all, at, { now = null, own = 'People', change, rate = false, week, days }) {
  const weeks = barSource(all, days);
  if (!weeks?.weeks?.length) return null;
  const mine = valuesOf(weeks, at);
  const whole = wholeOnes(weeks);
  const { from: earliest, here } = seen(weeks, { week, days });
  const slot = (day) => (weeks.by === 'month' ? day.slice(0, 7) : mondayOf(day));
  // Of a person the weeks begin with the first one they did something in: before it they were not there, or it is not known.
  const begins = at.kind === 'person' && mine ? mine.values.findIndex((v) => v > 0) : 0;
  const from = Math.max(earliest, Math.min(begins, whole - 1, here < 0 ? whole : here));
  const cut = (list) => list.slice(from);
  if (!mine || !cut(mine.values).some((v) => v > 0)) return null;
  const runs = cut((runsOf(weeks, at) ?? []).map((v, i) => Math.min(num(v), mine.values[i])));
  const index = change ? cut(weeks.weeks).indexOf(slot(change.day)) : -1;
  const last = whole - 1 - from;
  const missing = cut(partOf(weeks, at));
  // Two amounts are there to be compared: one of a week in which a computer was missing is not said.
  const say = !change || rate || last < 0 ? [] : index > 0 && index < last ? [index - 1, last] : [last];
  // What runs away in the week that is not over yet: the highest bar of all is the one the eye asks about.
  const values = cut(mine.values);
  if (weeks.running && last >= 0 && values[last + 1] >= RUNAWAY * Math.max(...values.slice(0, -1))) say.push(last + 1);
  return {
    ...(weeks.by ? { by: weeks.by } : {}),
    tone: ['all', 'person'].includes(at.kind) ? 'project' : (at.of ?? at.kind),
    weeks: cut(weeks.weeks),
    part: missing,
    values,
    unit: mine.unit,
    parts: runs.some((v) => v >= CENT) ? { names: [own, 'Routines'], runs, now, week: week ?? monthOf(days) } : null,
    mark: index >= 0 ? { index, day: change.day } : null,
    running: Boolean(weeks.running),
    say: say.filter((i) => !missing[i]),
    at: here >= 0 ? here - from : null,
  };
}
/** Which weeks have a bar: as many as the period has, and as many as it takes to show the week one looks at: { from: the first, here: that one or -1 }. */
function seen(weeks, { week, days }) {
  const whole = wholeOnes(weeks);
  const at = week ?? monthOf(days);
  const here = at ? weeks.weeks.indexOf(at) : -1;
  return {
    from: Math.max(
      0,
      Math.min(whole - (weeks.by === 'month' ? monthsFor(days) : barsFor(days)), here < 0 ? whole : here),
    ),
    here,
  };
}
/**
 * The same bars of what the weeks do not count, failed calls and tokens. all: { weeks: [monday], values: [n], running }, the oldest first; unit: what
 * they count; tone: the kind whose colour they have; week, days: as for story(). null when there is nothing in them.
 */
export function countedBars(all, { unit, tone, week = null, days = 30 }) {
  if (!all.weeks.length) return null;
  const { from, here } = seen(all, { week, days });
  const values = all.values.slice(from).map(num);
  const weeks = all.weeks.slice(from);
  const at = here >= 0 ? here - from : null;
  if (!values.some((v) => v > 0)) return null;
  const rest = { part: weeks.map(() => false), parts: null, mark: null, say: [], ...(all.by ? { by: all.by } : {}) };
  return { tone, weeks, values, unit, running: Boolean(all.running), at, ...rest };
}
/** What a bar says when one points at it: { when: '7 – 13 Dec', text: '$1,038', parts: ['$752', '$286'] | null }. */
export function barWords(bars, i) {
  const running = bars.running && i === bars.weeks.length - 1;
  const v = bars.values[i];
  const text = bars.unit === 'usd' ? usd(v) : amount(v, bars.unit);
  const parts = bars.parts ? partWords(v, bars.parts.runs[i]) : null;
  if (bars.by === 'month') return { when: running ? 'This month so far' : monthName(bars.weeks[i]), text, parts };
  const last = bars.weeks[i] === dayPlus(bars.weeks.at(-1), bars.running ? -7 : 0);
  return {
    when: running ? 'This week so far' : last ? 'Last week' : rangeWords(bars.weeks[i], dayPlus(bars.weeks[i], 6)),
    text,
    parts,
  };
}

// ---------- the story ----------

const NOTHING = {
  delta: null,
  held: false,
  was: null,
  same: false,
  rate: null,
  own: null,
  cause: null,
  lastWeek: null,
  connected: null,
  bars: null,
  splits: false,
  line: ['', ''],
};
/** "and $385 from 2 computers connected since 8 Dec". cost: what of the sum here is theirs; all: of everything, so all of them are in it. */
function connectedWords(c, cost, all) {
  if (!(written(cost) > 0)) return null;
  if (!c?.day) return `and ${dollars(cost)} from new computers`;
  const who = c.n === 1 ? 'a computer connected on' : `${all ? `${c.n} ` : ''}computers connected since`;
  return `and ${dollars(cost)} from ${who} ${dayWords(c.day)}`;
}

/**
 * node: of web/graph-data.mjs, or { kind, name, project? }. place: the project one stands in, else that of the node; without one a thing is looked at
 * over all of them. world, weeks: as the server answers them, null while they are not there. week: the week the app stands on, null for days. days:
 * how long the period is (of the world, if nothing is said), or the month it is ('2026-11'): it says how many bars there are. me: the id of the reader, whose own page has the line of
 * every other thing; of another person nothing is compared. Answers
 * - line: the line under the sum, ready: [in ink, plain]: ['+$794', 'was $3,806'], ['', 'About the same, was $4,238'], ['$289 a week', 'was $90'],
 *   ['', 'Last week $1,159, was $1,038'], ['', 'this week so far'], ['', 'none before'], ['', ''];
 * - delta, was, same: the figures of it, without the computers that are new; held: there is a difference, but what changed for good inside speaks
 *   against it (a project whose routine was cut), so the line says only what it was;
 * - own: what a thing with a dated change says of itself: 'Every hour since 26 Nov, was 8 times a day'. Over it stands the difference of the period
 *   while the day lies in it and points the same way, and wherever its row in a list and its dot say one (movesAt()); else rate takes its place: what it
 *   costs a week, now and before;
 * - cause: { kind, name, label, project, delta | null, week: { now, before } | null, first: '+$812', words: 'every hour since 26 Nov' }, or null. first
 *   stands beside the name, words may go to the next line. causeWords() makes one text of it;
 * - lastWeek: { now, before }, where nothing is known of the time before; connected: a line of its own, or null; bars: barsOf(), or null;
 * - splits: whether routines are a part of the sum, so that the bars will have a legend: known before the weeks are.
 */
export function story(node, { world = null, weeks = null, week = null, place = null, days = null, me = null } = {}) {
  let at = placeOf(node, place);
  if (!at) return NOTHING;
  const people = (world?.things ?? []).filter((t) => t.kind === 'person');
  const self = at.kind === 'person' && Boolean(me) && at.uid === me;
  const picked = week ? weekOf(choiceOf(week)) : null;
  const month = monthOf(days);
  const long = days ?? (num(world?.days) || 30);
  // Who works alone is the whole of it, and so is the one person a world is of. Where names are hidden one is alone in the list, and not in the sums.
  const alone = people.length === 1 && (!world.hidden || Boolean(world.hidden.alone || world.one));
  if (self && alone) at = { kind: 'all', project: null };

  const p = at.kind === 'project' ? null : indexOf(world?.projects, at.project);
  const thing = world && !['all', 'group'].includes(at.kind) ? thingOf(world.things, at) : null;
  const f = figuresAt(world, at, thing, p);
  // In a week where one of several was at work they are still several.
  const single = alone && (self || !weeks?.things?.some((t) => t.kind === 'person' && t.uid !== people[0].uid));
  const now = f && { all: f.now, runs: Math.min(f.now, runsNow(world, at, thing)) };
  const drawn = { now, own: single || at.kind === 'person' ? 'Own work' : 'People', week: picked, days: long };
  const splits = now?.runs > 0;
  if (at.kind === 'person' && !self) return { ...NOTHING, splits, bars: barsOf(weeks, at, drawn) };

  const running = picked ? isNow(weeks, picked) : Boolean(month) && isRunning(month);
  const compares = Boolean(f) && known(world) && !running && thing?.priced !== false;
  const end = picked ? dayPlus(picked, 6) : (world?.to?.slice(0, 10) ?? null);
  const from = picked ?? world?.from?.slice(0, 10) ?? null;
  const since = world?.before?.from?.slice(0, 10) ?? null;
  const unit = thing?.unit === 'calls' ? 'calls' : 'usd';
  const d = compares ? differenceOf(f) : 0;
  const was = compares ? spoken(f.before) : null;
  const differs = compares && (was > 0 ? Math.abs(d) >= DIFFERS * was : d > 0);

  // Of itself: the difference of the period, while the day of its change lies in it and points the same way, or when a list and the graph say one. Else,
  // and when it is new, what it costs a week.
  const over = weeks && at.kind === 'project' ? lastingOf(weeks, at, null, end) : null;
  const inside = weeks && INSIDE[at.kind] && !(over && ended(over)) ? changesIn(weeks, at, end) : [];
  const mine = weeks && MOVES.has(at.kind) && !inside.length ? lastingOf(weeks, at, at.project, end) : null;
  const listed = () =>
    movesAt({ world, weeks, project: p == null ? null : at.project, period: picked ?? month ?? world.days })(thing);
  const agrees =
    mine && !begun(mine) && differs && f.now > 0 && ((mine.day >= from && worth(mine) * d > 0) || Boolean(listed()));
  const rate = mine && !agrees ? { now: num(mine.now), before: num(mine.before) } : null;
  // What was cut in a project or in one's own work still reads as a rise in the sum of 30 days: then it says what it was, and no difference.
  const changes = at.kind === 'group' ? at : thing;
  const held = differs && !rate && Boolean(changes) && against(d, heldBy(weeks, changes, at.project, end), since);
  const says = differs && !rate && !held;
  const same = compares && !rate && !differs && was > 0;

  // Who has just joined is in a first month of their own, however long the company is known: all they did is from a computer that is new.
  const joined = self && at.kind === 'person' && f?.now > 0 && !f.before && written(f.now - f.fresh) <= 0;
  const first = !picked && !month && Boolean(world) && (!known(world) || joined);
  const cause =
    weeks && !mine
      ? running && picked
        ? causeSoFar(at, inside, weeks, picked)
        : causeOf({ at, inside, weeks, world, f, p, delta: says ? d : 0, first, picked, end, since })
      : null;
  const named = cause && told(cause, at, world, weeks);
  const lastWeek = first && !mine && thing?.priced !== false ? lastWeekOf(weeks, at) : null;
  return {
    delta: says ? d : null,
    held,
    was: rate ? null : was,
    same,
    rate,
    own: mine
      ? ownWords(mine, agrees ? runWords(f, d) : '')
      : first && at.kind === 'routine'
        ? cap(rhythmOf({ t: thing, runs: f?.runs }, weeks, world)) || null
        : null,
    cause: named,
    lastWeek,
    connected: says || held || same ? connectedWords(world.connected, f.fresh, at.kind === 'all') : null,
    bars: barsOf(weeks, at, {
      ...drawn,
      change: mine ?? cause?.change ?? (at.kind === 'person' && thing ? heldBy(weeks, thing, null, end) : null),
      rate: Boolean(rate ?? cause?.week),
    }),
    splits,
    line:
      running && f?.now > 0
        ? ['', `this ${month ? 'month' : 'week'} so far`]
        : rate
          ? picked // its sum is that of the week already
            ? ['', rate.before > 0 ? `was ${dollars(rate.before)} a week` : '']
            : [`${dollars(rate.now)} a week`, rate.before > 0 ? `was ${dollars(rate.before)}` : '']
          : lastWeek
            ? ['', lastWeekWords(lastWeek, unit)]
            : held
              ? ['', `was ${money(was, unit)}`]
              : compares && !(was === 0 && f.fresh > 0)
                ? sumWords(f.now, was, unit, d)
                : ['', ''],
  };
}
/** Worked out from what is written, so that it adds up by hand: a time has whole hours from ten on (fmt() of compare.mjs). */
function plainDifference(now, before, unit) {
  const whole = (v) => (unit === 'minutes' && v >= 597 ? Math.round(v / 60) * 60 : v);
  return unit === 'usd' ? differenceOf({ now, before }) : whole(now) - whole(before);
}
/**
 * The line under a sum, of anything that is counted: ['+340', 'was 5,913'], ['', 'About the same, was 1,700'], ['', 'The same as before'], ['', 'none before']. d: the difference,
 * where it is not the plain one. Nothing where the time before is not known (before: null or NaN).
 */
export function sumWords(now, before, unit = 'usd', d = plainDifference(now, before, unit)) {
  if (!Number.isFinite(before)) return ['', ''];
  if (!(before > 0)) return ['', now > 0 && d > 0 ? 'none before' : ''];
  const was = `was ${money(before, unit)}`;
  if (!(now > 0)) return ['', was];
  if (money(now, unit) === money(before, unit)) return ['', 'The same as before'];
  if (Math.abs(d) < DIFFERS * before) return ['', `About the same, ${was}`];
  return [unit === 'usd' ? moveWords(d) : signed(d, unit), was];
}
/** The cause as one text: "nightly-review +$812, every hour since 26 Nov". */
export const causeWords = (c) => (c ? `${c.label} ${[c.first, c.words].filter(Boolean).join(', ')}` : '');

const money = (v, unit) => (unit === 'usd' ? dollars(v) : fmt(v, unit));
const isNow = (weeks, week) => (weeks?.running ? weeks.weeks.at(-1) === week : isRunning(week));
/** What a place counts in the period and the one before. */
function figuresAt(world, at, thing, p) {
  if (!world) return null;
  if (at.kind === 'all') return figureOf({ kind: 'all', ...world.totals?.cost });
  if (at.kind !== 'group') return thing && figureOf(thing, p);
  const list = inWorld(world, at.of, p);
  const [now, before, fresh] = ['now', 'before', 'fresh'].map((k) => sum(list.map((x) => x[k])));
  return { now, before, fresh, runs: null };
}

/** The one cause of a place, by the four steps of the plan: { kind, name, delta?, now?, first, words, change? }, or null. */
function causeOf({ at, inside, weeks, world, f, p, delta, first, picked, end, since }) {
  if (at.kind === 'person') return first ? lastWeekCause(at, weeks, end, () => ofPerson(weeks, at)) : null;
  if (!INSIDE[at.kind]) return null;
  const q = indexOf(world?.projects, at.project);
  const figure = (s) => {
    const t = thingOf(world?.things, s);
    return t && figureOf(t, s.kind === 'project' ? null : q);
  };
  // 1. A change whose day lies in the period, that points the way the sum went. In the time before it, while it still makes a real difference.
  // One without a rhythm has the Monday of its week: it may have come later in the first one.
  const from = picked ?? world?.from?.slice(0, 10);
  const lies = (s, x, d) =>
    s.day >= from ||
    ((s.rhythm ? s.day > since : s.day >= since) && really(d, x.before, f.before, picked ?? num(world.days)));
  const [now] = inside
    .map((s) => ({ s, x: figure(s) }))
    .map(({ s, x }) => ({ s, x, d: x ? differenceOf(x) : 0 }))
    .filter(({ s, x, d }) => delta && d * delta > 0 && worth(s) * delta > 0 && lies(s, x, d))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d) || b.x.now - a.x.now || a.s.name.localeCompare(b.s.name));
  if (now) return { ...pick(now.s), delta: now.d, first: moveWords(now.d), words: happened(now.s), change: now.s };
  // 2. The largest change that holds.
  // In a week that moved it is not said when it points the other way: under a sum that fell it would read as the reason.
  const holds = largest(inside);
  const speaksAgainst = picked && holds && worth(holds) * delta < 0;
  if (holds && !speaksAgainst) return lasting(holds, picked ? figure(holds)?.now : 0);
  // 3. What explains the difference; where nothing is known of the time before, a large routine, else what moved last week.
  if (first) {
    const [big] = inWorld(world, 'routine', q)
      .filter((x) => x.now >= LARGE * num(f?.now) && x.now >= MOVED.dollars)
      .sort((a, b) => b.now - a.now || a.t.name.localeCompare(b.t.name));
    if (big) return { ...pick(big.t), now: big.now, first: dollars(big.now), words: rhythmOf(big, weeks, world) };
    const r = indexOf(weeks.projects, at.project);
    return lastWeekCause(at, weeks, end, (kind) => inWeeks(weeks, kind, r));
  }
  if (Math.abs(delta) < MOVED.dollars) return null;
  const period = picked ?? num(world.days);
  return undated(
    explains(delta, at, (kind) => inWorld(world, kind, q), { placeBefore: f.before, period, weeks, day: end, since }),
    world,
  );
}
/** A change that holds, in dollars a week: where there is no difference it could be a part of. */
function lasting(s, of = 0) {
  const [first, words] = rateWords(s, of);
  return { ...pick(s), week: { now: of || num(s.now), before: num(s.before) }, first, words, change: s };
}
/**
 * The one cause in the week that is not over, which is compared with nothing. A routine or skill that has cost several times its last whole week already:
 * that is why the bar is high. Else a change of this week, or an older one while what it names still costs most.
 */
function causeSoFar(at, inside, weeks, week) {
  if (at.kind === 'person' || !INSIDE[at.kind]) return null;
  const n = wholeOnes(weeks);
  const q = indexOf(weeks.projects, at.project);
  const soFar = ['routine', 'skill'].flatMap((kind) => inWeeks(weeks, kind, q, n)).sort((a, b) => b.now - a.now);
  const place = weekOfPlace(weeks, at);
  const away = soFar.find(
    (x) =>
      x.now >= RUNAWAY * x.before &&
      x.now - x.before >= Math.max(MOVED.dollars, MOVED.ofPlace.week * place) &&
      !inside.some((s) => s.day >= week && s.kind === x.t.kind && s.name === x.t.name),
  );
  if (away) return { ...pick(away.t), now: away.now, first: dollars(away.now), words: runWords(away, away.now) };
  const holds = largest(inside);
  return holds && (holds.day >= week || soFar[0]?.t.name === holds.name) ? lasting(holds) : null;
}
/** What explains how the last whole week moved against the one before it, or null. of(kind): the things there, each with its figures of these two weeks. */
function lastWeekCause(at, weeks, day, of) {
  const pair = lastWeekOf(weeks, at);
  const d = pair ? differenceOf(pair) : 0;
  if (!pair || Math.abs(d) < Math.max(DIFFERS * pair.before, MOVED.dollars)) return null;
  const period = weeks.weeks[wholeOnes(weeks) - 1];
  return undated(explains(d, at, of, { placeBefore: pair.before, period, weeks, day }));
}
/** The projects of a person, with what that person spent in each last week and in the week before it. */
function ofPerson(weeks, at) {
  const n = wholeOnes(weeks);
  return Object.entries(thingOf(weeks.things, at)?.in ?? {}).map(([p, w]) => ({
    ...{ t: { kind: 'project', name: weeks.projects[p] }, runs: null, fresh: 0 },
    ...{ now: num(w[n - 1]), before: num(w[n - 2]) },
  }));
}
const pick = ({ kind, name }) => ({ kind, name });
/** A cause without a date: its difference, and its runs when they say why. new: its first day ever lies in the period. */
function undated(x, world = null) {
  if (!x) return null;
  const isNew = x.t.since && !x.before && x.t.since >= world?.from?.slice(0, 10);
  const words = isNew ? `new on ${dayWords(x.t.since)}` : x.t.kind === 'project' ? '' : runWords(x, x.d);
  return { ...pick(x.t), delta: x.d, first: moveWords(x.d), words };
}
/** How often a routine runs, in words, from the last week that is over; in the first days from all of them. One that ran away this week has no rhythm: its runs are said. */
function rhythmOf({ t, runs }, weeks, world) {
  const w = thingOf(weeks.things, t);
  const n = wholeOnes(weeks);
  const [was, runsNow] = [w?.runs?.[n - 1], weeks.running ? w?.runs?.[n] : 0];
  if (n > 0 && was > 0 && runsNow >= RUNAWAY * was) return `ran ${fmt(runsNow)} times this week, was ${fmt(was)}`;
  if (n > 0 && w?.runs) return w.runs[n - 1] > 0 ? rhythmWords(w.runs[n - 1] / 7) : ''; // it did not run last week: no rhythm
  const from = [world.from, world.firstDay ?? ''].sort()[1].slice(0, 10);
  const known = (Date.parse(world.to.slice(0, 10)) - Date.parse(from)) / 86400000; // today is not over
  return known >= 3 && runs?.[0] > 0 ? rhythmWords(runs[0] / known) : '';
}
/** A cause as it is told: with the name one reads and the project its link leads to. */
function told(c, at, world, weeks) {
  const t = thingOf(world?.things, c) ?? thingOf(weeks.things, c);
  return {
    kind: c.kind,
    name: c.name,
    label: t?.label ?? labelOf(c.kind, c.name, world?.twins),
    project: c.kind === 'project' ? c.name : (at.project ?? onlyProject(t, world?.projects ?? weeks.projects)),
    delta: c.delta ?? null,
    week: c.week ?? null,
    first: c.first,
    words: c.words,
  };
}
/** Last week against the week before it: { now, before }, or null without two weeks that are over and known whole. */
function lastWeekOf(weeks, at) {
  const n = weeks?.weeks?.length ? wholeOnes(weeks) : 0;
  const part = n > 1 ? partOf(weeks, at) : [];
  const mine = n > 1 && !part[n - 1] && !part[n - 2] ? valuesOf(weeks, at) : null;
  const [now, before] = mine ? [mine.values[n - 1], mine.values[n - 2]] : [0, 0];
  return now > 0 || before > 0 ? { now: spoken(now), before: spoken(before) } : null;
}
const lastWeekWords = ({ now, before }, unit) =>
  `Last week ${money(now, unit)}, ${before > 0 ? `was ${money(before, unit)}` : 'none the week before'}`;
