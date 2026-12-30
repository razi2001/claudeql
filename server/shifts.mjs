// What changed to stay: since one day a routine, a skill or a project has cost clearly more, or clearly less. Two rules, and in doubt both
// say nothing: with the days of a company put in another order, at most two companies of a hundred name a day (test/weeks.test.mjs).
//
// - What runs by itself has a rhythm (stepOfRuns). Only days on which it ran count, so a weekend and a computer that was off say nothing: the
//   seven before a day against all since, three at least, twice as often or half. A routine that was switched off has stopped, and one that
//   had never run is new.
// - Everything else, and a routine that costs more in the rhythm it had, has weeks (stepOfWeeks): seven whole days at a time to both sides of
//   a day, two on each side and five in all. Every week since lies above every week before, or below, and the gap is three times what the
//   weeks differ among themselves. What is used now and then has no level: on the dearer side it is there on three days of every week.
//   What is new and what has ended has its exact day, from the database. Of any other level the days say no more than its week (weekOfStep).
//
// Every list here holds one figure a day, the oldest first, and ends with the last whole day.

/** What a change is worth at least: so many dollars a week, this part of what the thing cost before, and of a week of the place it is in. */
export const LEAST = { usd: 5, ofItself: 0.2, ofPlace: 0.04 };
/** So many days of the rhythm before, so many since; the dollars before are those of two weeks. */
const DAYS = { before: 7, since: 3, dollars: 14 };
/** How many of them keep to their own side of the middle, once a week has passed: a computer slept, somebody ran it by hand. */
const KEEP = { before: 6 / 7, since: 0.9 };
/** On so many days of a week something is there that has a level. */
const USED = 3;
/** A silence that comes about by chance once in so many times says nothing. */
const CHANCE = 0.005;
/** A week is named when it is this sure to be the one in which a level changed. */
const SURE = 0.9;

const add = (list) => list.reduce((a, b) => a + b, 0);
const mean = (list) => (list.length ? add(list) / list.length : 0);
const range = (list) => Math.max(...list) - Math.min(...list);
const r2 = (v) => Math.round(v * 100) / 100;
function median(list) {
  const s = [...list].sort((a, b) => a - b);
  const half = s.length >> 1;
  return !s.length ? 0 : s.length % 2 ? s[half] : (s[half - 1] + s[half]) / 2;
}

/** What the others did since day k against the same weekdays of the two weeks before: 0.5 is half of it. null: they never do much. */
function othersSince(rest, k) {
  let [now, usual] = [0, 0];
  for (let i = k; i < rest.length; i += 1) {
    const same = k - 7 + ((i - k) % 7);
    now += rest[i];
    usual += same >= 7 ? (rest[same] + rest[same - 7]) / 2 : (rest[same] ?? 0);
  }
  return usual >= 1 ? now / usual : null;
}

/** Whether everybody else moved the same way, by half as much of their own cost at least: then it is the company that changed. */
const alike = ([b, a], [rb, ra]) => {
  const move = (x, y) => (Math.max(x, y) > 0 ? (y - x) / Math.max(x, y) : 0);
  return move(b, a) * move(rb, ra) > 0 && Math.abs(move(rb, ra)) >= Math.abs(move(b, a)) / 2;
};

/**
 * Since when something costs more, or less, every week: { k, now, before } (k: a day, by its place in the list; dollars a week), or null.
 * - It is new: before is 0, and k the first day on which anybody used it, two silent weeks later at least.
 * - It has ended: now is 0, and k the last day on which anybody did.
 * - It has another level: k is the Monday of the week in which that began.
 * least: what the change is worth at least, in dollars a week. rest: what the others did by hand. A week in which that was less than half of
 * their usual week, a holiday, says nothing and is left out. used: () → the first and the last day of its use by anybody, in the places of the
 * list, also before and after it; null where a begin and an end are told by something else. monday: of the week a day is in.
 */
export function stepOfWeeks(
  cost,
  {
    rest = null,
    least = LEAST.usd,
    used = () => [cost.findIndex((v) => v > 0), cost.findLastIndex((v) => v > 0)],
    monday = (i) => i - (i % 7),
  } = {},
) {
  /** Running sums, and out of them the weeks before and after a day, the nearest first. */
  const sums = (list) => list.reduce((out, v) => (out.push(out[out.length - 1] + v), out), [0]);
  const around = (s, k) => {
    const [before, after] = [[], []];
    for (let i = k; i >= 7; i -= 7) before.push(s[i] - s[i - 7]);
    for (let i = k; i + 7 < s.length; i += 7) after.push(s[i + 7] - s[i]);
    return [before, after];
  };
  const [own, others, there] = [sums(cost), rest && sums(rest), sums([...cost].map((v) => (v > 0 ? 1 : 0)))];
  const sidesOf = (k) => {
    const [before, after] = around(own, k);
    const [rb, ra] = others ? around(others, k) : [[], []];
    const [ub, ua] = around(there, k);
    const usual = median([...rb, ...ra]);
    if (usual < LEAST.usd) return { before, after, rb, ra, ub, ua };
    const worked = (list, rest) => list.filter((_, i) => rest[i] >= usual / 2);
    return {
      ...{ before: worked(before, rb), after: worked(after, ra), ub: worked(ub, rb), ua: worked(ua, ra) },
      ...{ rb: worked(rb, rb), ra: worked(ra, ra) },
    };
  };
  let best = null;
  for (let k = 14; k <= cost.length - 14; k += 1) {
    const { before, after, rb, ra, ub, ua } = sidesOf(k);
    if (before.length < 2 || after.length < 2 || before.length + after.length < 5) continue;
    const [b, a] = [mean(before), mean(after)];
    const [gap, swing] = [Math.abs(a - b), Math.max(range(before), range(after))];
    const apart = a > b ? Math.min(...after) > Math.max(...before) : Math.max(...after) < Math.min(...before);
    // Two weeks alone on one side say less than three, and few in all less than many: then the gap is wider.
    const wide = (Math.min(before.length, after.length) > 2 ? 3 : 5) + 2 ** (8 - before.length - after.length);
    if (!apart || gap < least || gap < LEAST.ofItself * b || gap < wide * swing) continue;
    if (Math.min(...(a > b ? ua : ub)) < USED) continue;
    if (others && alike([b, a], [mean(rb), mean(ra)])) continue;
    const score = gap / (swing + 1);
    if (!best || score > best.score) best = { k, now: a, before: b, score };
  }
  // Best of all on the first or the last day there is to try: the true day may lie beyond it.
  if (!best || best.k === 14 || best.k === cost.length - 14) return null;
  const { k, now, before } = best;
  const [first, last] = used?.() ?? [];
  if (now > before && Math.abs(first - k) < 7 && first >= 14)
    return { k: first, now: mean(sidesOf(first).after) || now, before: 0 };
  if (now < before && Math.abs(last + 1 - k) < 7) return { k: last, now: 0, before: mean(sidesOf(last + 1).before) };
  // Nothing on one side, and yet somebody used it then: it only rested, or a computer that is not known did.
  if (!r2(now) || !r2(before)) return null;
  const week = weekOfStep(cost, k, monday);
  return week == null ? null : { k: week, now, before };
}

/**
 * The Monday of the week in which another level began, near day k, or null when that is not sure (SURE): every day of the week before k and of the
 * week after is held against what its weekday costs on either side of the two.
 */
function weekOfStep(cost, k, monday) {
  const [from, to] = [k - 7, k + 7];
  const days = [...cost.keys()];
  const sides = [days.slice(0, from), days.slice(to)];
  const usual = sides.map((side) =>
    days.slice(0, 7).map((w) => mean(side.filter((i) => i % 7 === w).map((i) => cost[i]))),
  );
  const level = usual.map(mean);
  if (!level[0] || !level[1]) return null;
  /** How far a day lies from what it would cost on a side, as a part of that level: the week has the same shape on both. */
  const off = (i, side) => cost[i] / level[side] - (usual[0][i % 7] + usual[1][i % 7]) / (level[0] + level[1]);
  const swing = Math.max(0.01, Math.sqrt(mean(sides.flatMap((side, s) => side.map((i) => off(i, s) ** 2)))));
  const unlikely = (i, side) => (off(i, side) / swing) ** 2 / 2 + Math.log(level[side]);
  // What begins on a quiet day, a Sunday, cannot be told from what begins on the next day of work: that one is meant.
  const quiet = (i) => usual[0][i % 7] + usual[1][i % 7] < (level[0] + level[1]) / 2;
  const begins = (i) => (quiet(i) ? begins(i + 1) : i);
  const near = days.slice(from, to);
  const all = days
    .slice(from, to + 1)
    .map((d) => [monday(begins(d)), add(near.map((i) => unlikely(i, i < d ? 0 : 1)))]);
  const least = Math.min(...all.map(([, v]) => v));
  const weeks = new Map();
  for (const [week, v] of all) weeks.set(week, (weeks.get(week) ?? 0) + Math.exp(least - v));
  const [[week, sure]] = [...weeks].sort((a, b) => b[1] - a[1]);
  return sure >= SURE * add([...weeks.values()]) ? week : null;
}

/**
 * The day since which a routine runs in another rhythm: { k, now, before, runs, rhythm }, or null. now, before: dollars a week over the days
 * since, and over the two weeks before. runs: { now, before, per: 'day' | 'week' }; rhythm: the same in words, 'stopped' and 'new' among them.
 * rest: what the others did by hand; heard: () → the last day on which its computer was heard of: when nobody was there, nothing has stopped.
 * seen: () → the first day on which it would have been seen: what came with the computer it ran on is not new.
 */
export function stepOfRuns(
  runs,
  cost,
  { rest = null, least = LEAST.usd, heard = () => Infinity, seen = () => 0 } = {},
) {
  const on = [...runs.keys()].filter((i) => runs[i] > 0);
  if (on.length < DAYS.since) return null;
  const [head, tail] = [on[0], runs.length - 1 - on[on.length - 1]]; // days of silence before the first run and after the last
  const s = saysMore(tail, on)
    ? stopped(runs, on, { rest, heard })
    : (changed(runs, on) ??
      (head >= DAYS.dollars && saysMore(head, on) && head - seen() >= DAYS.dollars ? { k: head, from: head } : null));
  if (!s) return null;
  const { k } = s;
  const week = (from, to) => (to > from ? (7 * add(cost.slice(from, to))) / (to - from) : 0);
  const [now, before] = [week(k, cost.length), week(Math.max(0, k - DAYS.dollars), k)];
  if (Math.abs(now - before) < least) return null;
  const [n, b] = [rhythmOf(runs.slice(k)), rhythmOf(runs.slice(s.from, k))];
  const per = !n.n ? b.per : !b.n || n.per === b.per ? n.per : 'week';
  const often = (r) => (r.per === per ? r.n : r.week);
  return {
    k,
    now,
    before,
    runs: { now: often(n), before: often(b), per },
    rhythm: { now: n.n ? n.words : 'stopped', before: b.n ? b.words : 'new' },
  };
}
/**
 * Whether so many days of silence say that something does not run any more, or did not yet: three at least, and twice its longest pause. Unless
 * it keeps to its days of the week, or pauses evenly, also so many that it is no chance: what runs now and then is silent now and then.
 */
function saysMore(silent, on) {
  const [first, last] = [on[0], on[on.length - 1]];
  const pauses = on.slice(1).map((d, i) => d - on[i]);
  const [longest, usual] = [Math.max(...pauses), median(pauses)];
  if (silent < Math.max(3, 2 * longest)) return false;
  if (longest <= 1.5 * usual && usual <= 1.5 * Math.min(...pauses)) return true;
  const due = new Set(on.map((i) => i % 7));
  let days = 0;
  for (let i = first; i <= last; i += 1) if (due.has(i % 7)) days += 1;
  if (on.length >= 0.9 * days) return true;
  return (1 - silent / (last - first + 1 + silent)) ** pauses.length <= CHANCE;
}
/** Switched off: { k, from }, k the first day on which it should have run. Or null. */
function stopped(runs, on, { rest, heard }) {
  if (on.length < DAYS.before) return null;
  const last = on[on.length - 1];
  const due = new Set(on.filter((i) => i > last - 14).map((i) => i % 7));
  let k = last + 1;
  while (!due.has(k % 7)) k += 1;
  // Its computer was not heard of since, or nobody else worked either: it may only rest.
  if (heard() <= k) return null;
  const others = rest && othersSince(rest, k);
  return others != null && others < 0.5 ? null : { k, from: on[on.length - DAYS.before] };
}
/**
 * The day that begins another rhythm: { k, from }, from the first of the seven days before it, or null. Of several days that part the two
 * rhythms as well, the newest: what it did two changes ago is not what it did before.
 */
function changed(runs, on) {
  let best = null;
  for (let j = DAYS.before; j <= on.length - DAYS.since; j += 1) {
    if (runs[on[j]] === runs[on[j - 1]]) continue;
    const [b, a] = [on.slice(j - DAYS.before, j), on.slice(j)].map((list) => list.map((i) => runs[i]));
    const [was, is] = [median(b), median(a)];
    if (Math.max(was, is) < 2 * Math.min(was, is)) continue;
    const middle = Math.sqrt(was * is);
    const newer = (n) => (is > was ? n > middle : n < middle);
    const [ka, kb] = [a.filter(newer).length / a.length, b.filter((n) => !newer(n)).length / b.length];
    if (ka < KEEP.since || kb < (a.length < DAYS.before ? 1 : KEEP.before) - 1e-9) continue;
    // Day k is of the new rhythm, and the last day before it of the old one.
    if (!newer(a[0]) || newer(b[b.length - 1])) continue;
    if (!best || ka + kb >= best.keep) best = { k: on[j], from: on[j - DAYS.before], keep: ka + kb };
  }
  // Now and then more, now and then less is no rhythm: what it costs says it then, week by week.
  return best && rhythmOf(runs.slice(best.k)).words ? best : null;
}

/** How often in words: 24 runs a day are "every hour". per: day or week. As web/story.mjs says it of what has no date. */
export function rhythmWords(n, per = 'day') {
  if (per === 'day' && n >= 22) {
    if (n <= 26) return 'every hour';
    const apart = [30, 20, 15, 10, 5].find((m) => Math.abs(n - 1440 / m) <= 1440 / m / 20) ?? Math.round(1440 / n);
    return apart > 1 ? `every ${apart} minutes` : 'every minute';
  }
  return n === 1 ? `once a ${per}` : `${Math.round(n)} times a ${per}`;
}
/**
 * How often something ran on some days: { n, per, words, week }. n: on a day on which it ran, or in a week where it rests on most days; week:
 * in a week. words: null where the days are too different to have a rhythm.
 */
export function rhythmOf(runs) {
  const steady = (list, n) =>
    list.filter((v) => Math.abs(v - n) <= Math.max(n >= 8 ? 1 : 0, n / 10)).length >= 0.8 * list.length;
  const on = runs.filter((n) => n > 0);
  const week = Math.round(7 * mean(runs));
  if (on.length > runs.length / 2) {
    const n = median(on);
    return { n, per: 'day', words: steady(on, n) ? rhythmWords(n) : null, week };
  }
  const weeks = [];
  for (let i = runs.length; i >= 7; i -= 7) weeks.push(add(runs.slice(i - 7, i)));
  const n = median(weeks);
  return n >= 1 && steady(weeks, n)
    ? { n, per: 'week', words: rhythmWords(n, 'week'), week: n }
    : { n: week, per: 'week', words: null, week };
}

/**
 * The lasting changes of a company, the strongest first: [{ kind, name, project, day, now, before, runs, rhythm }], see the head of weeks.mjs.
 * Never one of a person, a model or a server. The same money is told once: a routine is asked first, then the skills without what ran inside
 * the routines told, then the projects in which nothing was told, and those in which all work has ended.
 *
 * things: { routine, skill, project }, each a map of name → [{ from, cost, runs?, auto? }], one entry for all the computers known from the
 * same day on: from is that day, the lists hold one figure a day. auto: the part of a project that ran by itself.
 * placeOf: (kind, name) → the project most of it is in; weekOf: (project or null, the company) → what a week of it costs.
 * earlier, on a routine that changed twice: { day, now, before, runs, rhythm } of the change before this one, for the weeks between the two.
 * inside: name of a routine → [{ name, from, i, cost }], what of the skills it was. heard, seen: name of a routine → a day, as in stepOfRuns.
 * used: (kind, name) → the first and the last day of its use by anybody; monday: a day → the Monday of its week.
 */
export function lastingChanges({
  things,
  days,
  dayOf,
  placeOf,
  weekOf,
  inside,
  used,
  monday,
  heard = () => days,
  seen = () => 0,
}) {
  const together = (lists, from) => {
    const out = new Array(days - from).fill(0);
    for (const list of lists) if (list) for (let i = from; i < days; i += 1) out[i - from] += list[i];
    return out;
  };
  /** From which day on four fifths of a thing come from computers that were known by then: only they count. Or null: too few days. */
  const windowOf = (groups) => {
    if (groups.length === 1) return groups[0].from <= days - 10 ? groups[0].from : null;
    const of = (since) => groups.map((g) => [g.from, add(g.cost.slice(since))]).sort((a, b) => a[0] - b[0]);
    let shares = of(Math.max(0, days - 28));
    if (!add(shares.map((s) => s[1]))) shares = of(0);
    const all = add(shares.map((s) => s[1]));
    let sum = 0;
    const from = shares.find((s) => (sum += s[1]) >= 0.8 * all)?.[0];
    return all > 0 && from <= days - 10 ? from : null;
  };
  /** What everybody did by hand, of the computers known by a day: worked out once for each of them. */
  const hands = new Map();
  const byHand = (from) => {
    if (!hands.has(from)) {
      const known = [...things.project.values()].flat().filter((g) => g.from <= from);
      const [all, auto] = ['cost', 'auto'].map((k) =>
        together(
          known.map((g) => g[k]),
          from,
        ),
      );
      hands.set(
        from,
        all.map((v, i) => Math.max(0, v - auto[i])),
      );
    }
    return hands.get(from);
  };
  const found = [];
  const ask = (kind, step) => {
    for (const [name, all] of things[kind]) {
      const place = kind === 'project' ? name : placeOf(kind, name);
      const told = kind === 'project' && found.some((f) => f.project === name);
      const from = windowOf(all);
      if (from == null) continue;
      const groups = all.filter((g) => g.from <= from);
      const of = (k) =>
        together(
          groups.map((g) => g[k]),
          from,
        );
      const cost = of('cost');
      const least = Math.max(LEAST.usd, LEAST.ofPlace * weekOf(place));
      // Cents, and what never made such a difference: most of the things of a large company.
      if (7 * Math.max(...cost) < least) continue;
      const own = kind === 'routine' ? null : kind === 'project' ? of('auto').map((v, i) => cost[i] - v) : cost;
      const rest = own ? byHand(from).map((v, i) => Math.max(0, v - own[i])) : byHand(from);
      const runs = kind === 'routine' ? of('runs') : null;
      const upTo = (k) => {
        const [c, n, o] = [cost, runs, rest].map((list) => list?.slice(0, k) ?? null);
        return step({ name, cost: c, runs: n, rest: o, least, from, monday: (i) => monday(from + i) - from });
      };
      const said = (x) => ({
        day: dayOf(from + x.k),
        now: r2(x.now),
        before: r2(x.before),
        runs: x.runs ?? null,
        rhythm: x.rhythm ?? null,
      });
      const s = upTo(days);
      if (!s || (told && r2(s.now) > 0)) continue;
      // What it did before that had begun one day too: whoever goes back to the weeks between reads why they cost what they did.
      const e = s.rhythm ? upTo(s.k) : null;
      const earlier = e?.rhythm && e.now > 0 ? { earlier: said(e) } : {};
      found.push({ kind, name, project: place, ...said(s), ...earlier });
      if (kind !== 'routine') continue;
      for (const x of inside(name)) {
        const g = things.skill.get(x.name)?.find((o) => o.from === x.from);
        if (g) g.cost[x.i] = Math.max(0, g.cost[x.i] - x.cost);
      }
    }
  };
  ask(
    'routine',
    ({ name, runs, cost, from, ...o }) =>
      stepOfRuns(runs, cost, { ...o, heard: () => heard(name) - from, seen: () => Math.max(0, seen(name) - from) }) ??
      stepOfWeeks(cost, { ...o, used: null }), // whether it is new or has stopped, its runs say
  );
  for (const kind of ['skill', 'project'])
    ask(kind, ({ name, cost, from, ...o }) =>
      stepOfWeeks(cost, { ...o, used: () => used(kind, name).map((day) => day - from) }),
    );
  return found.sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before) || a.name.localeCompare(b.name));
}
