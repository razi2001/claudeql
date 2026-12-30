// The picture people post (web/share-window.mjs): a period of a team's agents as one nerve cell of the graph. The team is in the middle, its
// projects stand round it with their cost, out of each project grow its skills and routines, and the one that cost most has a ring. This file
// says what is on it: plain functions on what the graph has read, tested in test/share.test.mjs. web/share-layout.mjs finds the places,
// web/share-draw.mjs draws it with the painter of the graph, so that it always looks like the app.
//
// Every word on the picture is made here. The name of a project, a skill or a routine leaves this file only while names are on; the name of a
// person never does, nor a name that holds one.
import { fmt, plural } from './compare.mjs';
import {
  dayWords,
  inPeriod,
  monthOf,
  periodName,
  periodRange,
  periodWord,
  rangeWords,
  sinceOf,
  weekOf,
} from './period.mjs';
import { usedNow } from './graph-data.mjs';
import { amount, labelOf, unpricedIn } from './world.mjs';

/** The shapes: [width, height, the word on the button]. */
export const SHAPES = { wide: [1600, 900, 'Wide'], square: [1200, 1200, 'Square'], tall: [1080, 1350, 'Tall'] };
/** What a picture shows when the window opens. */
export const SHOW = { names: false, amounts: true };
/** Where the picture comes from, small at the foot. */
export const MARK = 'claudeql.com';

/** So many projects stand on it, the largest first; so many of them have words; so many things grow out of one. The numbers count all of them. */
const MOST = {
  projects: 24,
  named: (n) => (n < 7 ? n : 5),
  things: (n, i) => (n < 7 ? 8 : n < 13 ? 5 : i < 5 ? 4 : i < 14 ? 2 : 0),
};
/** Below that a period is almost empty, and a picture of it would say nothing. */
const LEAST = { runs: 5, cost: 1 };
/** Everybody in the live demo (server/access.mjs), whose company is made up. */
const GUEST = 'guest';

// ---------- what was done ----------

/** Rows of a thing in one project, as the server sends them (server/world.mjs): now, before, failed ×2, answers ×2, then its other counts: minutes or runs first. */
const [NOW, COUNT] = [0, 6];
/** The projects somebody worked in, as the graph has them: the largest first. */
const usedIn = (map) => map.graph.nodes.filter((n) => n.kind === 'project' && usedNow(n)); // the small ones too
/** What a picture is of, from the project one is in: a project, or null for everything. The only project there is, is everything. */
export const placeOf = (map, project) => {
  const l = usedIn(map);
  return l.length === 1 && l[0].name === project ? null : project;
};

/**
 * What a picture is made of: { period, days (how many it holds), to, project (the one it is of, or null), own (all of it is one's own), made (the company is made up),
 * people (how many worked; where names are hidden, how many are here), runs (its sessions), word ('session'), cost, unpriced (models with no known price), hours, projects: [{ name, now,
 * people, things: [{ kind, name, label, now, times (how often it ran or was used) }] }], hidden (names no picture may say), cuts (the routines that cost less
 * since a day in the period: { name, day, was, now (how often it runs, in words), over (it stopped) }) }.
 * map: of web/store.mjs. project: a name, or null for the whole workspace. me: one's own id.
 */
export function factsOf(map, { project = null, me = null } = {}) {
  const w = map.world;
  const only = project == null ? null : (w.index.get(project) ?? -1); // -1: nothing is known of it in this period
  /** Who worked, in one project or in all of them. */
  const at = (p) =>
    w.byKind.person.filter((x) =>
      p == null ? x.now > 0 || x.more?.minutes?.now > 0 : x.in[p]?.[NOW] > 0 || x.in[p]?.[COUNT] > 0,
    );
  const thingsOf = (kinds, p) =>
    kinds.flatMap((kind) =>
      w.byKind[kind]
        .filter((t) => t.in[p]?.[NOW] > 0 || t.in[p]?.[COUNT] > 0)
        .map((t) => ({
          kind,
          name: t.name,
          label: t.label ?? labelOf(kind, t.name, w.twins),
          now: t.in[p][NOW] ?? 0,
          times: kind === 'model' ? 0 : (t.in[p][COUNT] ?? 0),
        })),
    );
  const used = usedIn(map).filter((n) => only == null || n.name === project);
  // Who uses no skill and no routine at all still has models.
  const grows =
    [['skill', 'routine'], ['model']].find((kinds) => used.some((n) => thingsOf(kinds, w.index.get(n.name)).length)) ??
    [];
  const total =
    only == null
      ? { cost: w.totals.cost?.now, minutes: w.totals.minutes?.now, sessions: w.totals.sessions?.now }
      : { cost: used[0]?.now, minutes: used[0]?.more?.minutes?.now, sessions: used[0]?.more?.sessions?.now };
  const active = at(only);
  // Where names are hidden nobody is told how many worked: with everybody who is here a sentence about them is still true.
  const all = w.hidden && !w.hidden.alone ? Math.max(2, map.people?.length ?? 0) : 0;
  const everybody = new Map([
    ...(map.people ?? []).map((x) => [x.id, x.name]),
    ...w.byKind.person.map((x) => [x.uid, x.name]),
  ]);
  const to = String(w.to).slice(0, 10);
  // Of the days before the first one that is known the picture says nothing: neither a date, nor that there were nights.
  const { from: begins, to: last } = periodRange(map.days, to);
  const from = [begins, w.firstDay ?? ''].sort()[1];
  return {
    period: map.days,
    days: (Date.parse(last) - Date.parse(from)) / 864e5 + 1,
    from,
    to,
    project,
    made: me === GUEST,
    own: !all && active.length === 1 && active[0].uid === me,
    people: all || active.length,
    runs: total.sessions ?? 0,
    word: 'session', // as the page of the sessions counts them, where one can look it up
    cost: total.cost ?? 0,
    unpriced: unpricedIn(w, project).length,
    hours: Math.round((total.minutes ?? 0) / 60),
    projects: used.map((n) => {
      const p = w.index.get(n.name);
      return { name: n.name, now: n.now, people: all || at(p).length, things: thingsOf(grows, p) };
    }),
    hidden: everybody.size > 1 ? [...everybody.values()] : [], // who works alone may say their own name
    cuts: cutsOf(map, project),
  };
}
function cutsOf(map, project) {
  const { from, to } = periodRange(map.days, String(map.world.to).slice(0, 10));
  return (map.weeks?.shifts ?? [])
    .filter(
      (s) =>
        s.kind === 'routine' &&
        s.now < s.before &&
        s.day > from &&
        s.day <= to &&
        (project == null || !s.project || s.project === project),
    )
    .map((s) => ({ name: s.name, day: s.day, was: s.rhythm?.before, now: s.rhythm?.now, over: !(s.now > 0) }));
}

/** What a picture of very many projects leaves out, in a sentence, or ''. */
export const moreThanDrawn = (d) =>
  d.projects.length > MOST.projects
    ? `It shows the ${MOST.projects} largest of ${num(d.projects.length)} projects. The numbers count all.`
    : '';

/** Why there is no picture of a period that is almost empty, or null. */
export function tooLittle(d) {
  if (d.runs >= LEAST.runs && d.cost >= LEAST.cost) return null;
  if (d.runs >= LEAST.runs && d.unpriced) return 'The models that were used have no known price.';
  return d.runs || d.cost > 0
    ? `${plural(d.runs, d.word)} and ${fmt(d.cost, 'usd')} ${inPeriod(d.period ?? d.days)}.`
    : `Nothing was used ${inPeriod(d.period ?? d.days)}.`;
}

// ---------- names ----------

/** The words of a name, small and without accents: 'AdamL-José2' is adam, l, jose, 2. */
const wordsIn = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
/** Whether a name gives a person away: by a word of theirs ('sara-scratch' does of Sara Haddad), or by a long one inside another. */
export function tells(name, person) {
  const has = wordsIn(name);
  const all = has.join('');
  return wordsIn(person).some(
    (w) => w.length > 1 && (has.includes(w) || ((w.length > 4 || /[^ -~]/.test(w)) && all.includes(w))),
  );
}
/** The name of a project or a thing as this picture may say it, or ''. */
const nameOf = (x, d, show) =>
  show.names && !d.hidden.some((p) => tells(x.name, p)) ? (x.label ?? labelOf('project', x.name)) : '';

// ---------- the one that cost most, and the one sentence ----------

const num = (v) => Math.round(v).toLocaleString('en-US');
/** What the name of a routine promises: [the test, its word, one, many, how many there are in so many days]. Only whole words: a fortnightly or a
 *  weekday routine promises something else. */
const whole = (w) => new RegExp(`(^|[^a-z])(${w})($|[^a-z])`, 'i');
const PROMISES = [
  [whole('(every-?|over|mid)?night|nightly'), 'nightly', 'night', 'nights', (d) => d],
  [whole('daily|every-?day'), 'daily', 'day', 'days', (d) => d],
  [whole('weekly|every-?week'), 'weekly', 'week', 'weeks', (d) => Math.max(1, Math.round(d / 7))],
  [whole('hourly|every-?hour'), 'hourly', 'hour', 'hours', (d) => d * 24],
];
/** The skill or routine that cost the most in one project, if it is anything next to the whole: { t, p (its project), promise (of PROMISES),
 *  word (what it is, without its name) }, or null. */
export function dearestOf(d) {
  let top = null;
  for (const p of d.projects.slice(0, MOST.projects))
    for (const t of p.things) if (!top || t.now > top.t.now) top = { t, p };
  if (!top || !(top.t.now > 0) || top.t.now < d.cost * 0.01) return null;
  const promise = top.t.kind === 'routine' ? PROMISES.find(([is]) => is.test(top.t.name)) : null;
  return { ...top, promise, word: `${promise ? promise[1] : 'one'} ${top.t.kind}` };
}
/** How often a thing ran in all that the picture is of, and for how many people: one of the same name can be in several projects, and there once
 *  for each who works in it. */
function ranOf(d, { kind, name }) {
  const all = { times: 0, of: 0 };
  for (const p of d.projects)
    for (const t of p.things)
      if (t.kind === kind && t.name === name) {
        all.times += t.times;
        all.of += Math.max(1, p.people);
      }
  return all;
}
/**
 * One sentence that the figures prove, in two parts, or []. It is about the dearest routine or about all agents, never about a person:
 * 1. it was cut in the period: how often it ran, and how often since; 2. it ran far more often than its own name says; 3. it says nothing of that,
 * and ran every hour or more often; 4. the agents were active for more hours than everybody together has in the period.
 */
export function lineOf(d, show) {
  const top = dearestOf(d);
  if (top?.t.kind === 'routine') {
    const { times, of } = ranOf(d, top.t);
    const name = nameOf(top.t, d, show);
    const who =
      name && name.length < 25
        ? name
        : `${top.promise?.[1] === 'hourly' ? 'An' : top.promise ? 'A' : ''} ${top.word}`.trim().replace(/^one/, 'One');
    const ran = `${who} ran ${num(times)} times.`;
    // What was cut is not told as if it went on. Without a rhythm there is nothing to say of it.
    const cut = d.cuts?.find((c) => c.name === top.t.name);
    if (cut?.was && (cut.now || cut.over))
      return [
        `${who} ran ${cut.was}.`,
        cut.over ? `It stopped on ${dayWords(cut.day)}.` : `Since ${dayWords(cut.day)} it runs ${cut.now}.`,
      ];
    if (cut) {
      // the hours below may still have something to say
    } else if (top.promise) {
      const [, , one, many, count] = top.promise;
      const due = count(d.days);
      if (times >= due * of * 1.5 && times >= due + 5)
        // a slip is not told
        return [ran, due === 1 ? `There was 1 ${one}.` : `There were ${num(due)} ${many}.`];
    } else if (times >= d.days * 24)
      return [ran, `That is ${times % d.days ? 'about ' : ''}${num(times / d.days)} a day.`];
  }
  return d.hours > d.days * 24 * Math.max(1, d.people)
    ? [
        `${d.project != null || d.made ? 'Its' : d.own ? 'My' : 'Our'} agents were active for ${num(d.hours)} hours.`,
        `${num(d.days)} days have only ${num(d.days * 24)}.`,
      ]
    : [];
}

// ---------- the picture ----------

/** When, in the title: "in 30 days", "last week", "in one week" for one further back, "since 27 Oct". Thirty days are no month. The dates stand under it. */
const whenOf = (period, days) => {
  if (sinceOf(period)) return periodWord(period);
  if (monthOf(period)) return inPeriod(period);
  if (!weekOf(period)) return `in ${plural(days, 'day')}`;
  const name = periodName(period);
  return /^\d/.test(name) ? 'in one week' : name.toLowerCase();
};

/** The words beside the cell: { title, time (the end of the title), when, numbers: [[the number, what it counts, a second line], …] (three at most), line: lineOf(), alt }. */
export function wordsOf(d, show) {
  const line = lineOf(d, show);
  const whose =
    d.project != null
      ? nameOf({ name: d.project }, d, show) || 'One project'
      : d.made
        ? 'A made-up team'
        : d.own
          ? 'My agents'
          : 'Our agents';
  const period = d.period ?? d.days;
  const time = whenOf(period, d.days);
  const title = `${whose} ${time}`;
  const { from, to } = periodRange(period, d.to);
  const when = `${d.made ? 'Made-up data' : 'Claude Code'}, ${rangeWords(d.from > from ? d.from : from, to)}`;
  const hours =
    d.hours > 0 && !line[0]?.includes('active') ? [num(d.hours), d.hours === 1 ? 'active hour' : 'active hours'] : null; // the sentence may say them
  const numbers = [
    !d.own
      ? [num(d.people), d.people === 1 ? 'person' : 'people']
      : d.projects.length > 1
        ? [num(d.projects.length), 'projects']
        : null,
    [num(d.runs), `${d.word}${d.runs === 1 ? '' : 's'}`],
    show.amounts
      ? [fmt(d.cost, 'usd'), 'at API prices, estimated', d.unpriced ? `without ${plural(d.unpriced, 'model')}` : '']
      : null,
  ].filter(Boolean);
  if (numbers.length < 3 && hours) numbers.splice(show.amounts ? numbers.length - 1 : numbers.length, 0, hours);
  return {
    title,
    time,
    when,
    numbers,
    line,
    alt: `${title}. ${when}. ${numbers.map((n) => n.filter(Boolean).join(' ')).join(', ')}. ${line.join(' ')}`.trim(),
  };
}
/** The name of its file. It says no name of anything, whatever the picture says: sites and mails show it. */
export const fileOf = (d, shape) => `${d.made ? 'made-up' : d.own ? 'my' : 'our'}-agents-${d.to}-${shape}.png`;

/**
 * The cell as a graph for the painter (nodes as in web/graph-data.mjs): the middle, the projects, what grew out of them. Of one project it is
 * the project that stands in the middle. A node has name (where the picture may say it, else ''), label (that, or what stands there without a
 * name), says (what stands under it) and roomy (it has room for words, said or not: nothing moves when names come). alert: the one with the
 * ring. No id holds a name. of: the facts, by which web/share-layout.mjs knows a cell again.
 */
export function cellOf(d, show) {
  const nodes = [];
  const byId = new Map();
  const put = (id, parent, n) => {
    const x = {
      id,
      parent: parent?.id ?? null,
      depth: parent ? parent.depth + 1 : 0,
      kids: [],
      before: 0,
      unit: 'usd',
      name: '',
      label: '',
      says: '',
      roomy: false,
      ...n,
    };
    nodes.push(x);
    byId.set(id, x);
    parent?.kids.push(id);
    return x;
  };
  const usd = (v) => (show.amounts && v > 0 ? amount(v, 'usd') : '');
  const top = dearestOf(d);
  /** The words at a dot that has room for them: its name over its amount, or the amount alone. */
  const words = (x) => {
    const name = nameOf(x, d, show);
    return { roomy: true, name, label: name || usd(x.now), says: name ? usd(x.now) : '' };
  };
  /** How often the one with the ring ran, or nothing where that would contradict the sentence, which counts a routine in all projects. */
  const often = (t) =>
    t.times > 0 && (t.kind !== 'routine' || t.times === ranOf(d, t).times)
      ? plural(t.times, t.kind === 'routine' ? 'run' : 'use')
      : '';
  const ringed = (t) => {
    const name = nameOf(t, d, show);
    return { alert: true, roomy: true, name, label: name || top.word, says: usd(t.now) || often(t) };
  };
  /** Things under a dot. One that was only used, at no cost of its own, is the smallest there is, but it has its colour. */
  const grow = (p, dot, most, named) =>
    [...p.things]
      .sort((a, b) => b.now - a.now || b.times - a.times)
      .slice(0, p === top?.p ? Math.max(1, most) : most)
      .forEach((t, i) =>
        put(`${dot.id}/${i}`, dot, {
          kind: t.kind,
          now: Math.max(t.now, Number.MIN_VALUE),
          ...(t === top?.t ? ringed(t) : i < named ? words(t) : {}),
        }),
      );
  const whole = put('all', null, { kind: 'all', now: d.cost });
  const projects = d.projects.slice(0, MOST.projects);
  const name = d.project == null ? '' : nameOf({ name: d.project }, d, show);
  const hub = put('usage', whole, {
    kind: 'region',
    now: d.cost,
    roomy: true,
    name,
    label: name || (d.project != null ? 'One project' : d.made ? 'Made-up team' : d.own ? 'Me' : 'Our team'),
  });
  if (d.project != null) grow(projects[0], hub, 12, 7);
  else
    projects.forEach((p, i) => {
      const dot = put(`p${i}`, hub, {
        kind: 'project',
        now: p.now,
        ...(i < MOST.named(projects.length) ? words(p) : {}),
      });
      grow(p, dot, MOST.things(projects.length, i), 0);
    });
  return { of: d, nodes, byId, links: [] };
}
