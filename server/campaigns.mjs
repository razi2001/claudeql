// Turns a campaign's raw rows into what its charts draw: a series over time, a distribution, a split by person.
// Pure functions over rows, so they are easy to test.
import { DAY } from './insights.mjs';

const round = (n, d = 2) => (n == null ? null : Number(n.toFixed(d)));

/**
 * Day buckets up to 30 days, week buckets past that. Each is [fromIso, toIso] with to excluded, oldest first: whole days, the last one
 * the day of `now`.
 */
export function buckets(days, now = Date.now()) {
  const step = days > 30 ? 7 : 1;
  const n = Math.max(1, Math.round(days / step));
  const last = (Math.floor(now / DAY) + 1) * DAY;
  return Array.from({ length: n }, (_, i) => {
    const end = last - (n - 1 - i) * step * DAY;
    // 90 days are 12 weeks and 6 days: the first one starts with the period.
    return [new Date(Math.max(end - step * DAY, last - days * DAY)).toISOString(), new Date(end).toISOString()];
  });
}

/** n, sum, average, median, the slowest tenth (p90) and the largest of a list of numbers. */
export function numStats(values) {
  if (!values.length) return { n: 0, sum: 0, avg: null, median: null, p90: null, max: null };
  const s = [...values].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    sum: round(sum),
    avg: round(sum / s.length),
    median: at(0.5),
    p90: at(0.9),
    max: s[s.length - 1],
  };
}

/** A step like 1, 2, 5, 10, 20, 50… that splits `max` into about `parts` bins. */
function niceStep(max, parts) {
  const raw = Math.max(1, max / parts);
  const pow = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw);
}

/** How the values spread: up to seven bins from zero to the largest. */
export function histogram(values, parts = 6) {
  if (!values.length) return [];
  const max = values.reduce((a, v) => (v > a ? v : a), 0); // a loop: a list of 130,000 is too long to spread
  const step = niceStep(max, parts);
  const bins = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => ({
    lo: i * step,
    hi: (i + 1) * step,
    n: 0,
  }));
  for (const v of values) bins[Math.min(bins.length - 1, Math.floor(v / step))].n += 1;
  return bins;
}

/**
 * One row per person, keyed by user_id when the rows carry it (by name otherwise).
 * prev: the same rows for the period before, so each person carries `before` (what `was` returns for their old rows).
 */
const byPerson = (rows, value, { prev = [], was = () => null, extra = () => ({}) } = {}) => {
  const key = (r) => r.user_id ?? r.person;
  const group = (list) => {
    const m = new Map();
    for (const r of list) (m.get(key(r)) ?? m.set(key(r), []).get(key(r))).push(r);
    return m;
  };
  const old = group(prev);
  return [...group(rows)]
    .map(([k, list]) => ({
      ...(list[0].user_id != null ? { id: k } : {}),
      name: list[0].person,
      ...value(list),
      before: old.has(k) ? was(old.get(k)) : null,
      ...extra(list),
    }))
    .sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)))
    .slice(0, 12);
};

/**
 * One row per team, from `teams`: [{ id, name, emoji, members: Set of user ids }]. A person in two teams counts in both.
 * Teams with no row in the period are left out.
 */
const byTeam = (rows, value, { teams = [], prev = [], was = () => null } = {}) =>
  teams
    .map((t) => {
      const mine = rows.filter((r) => t.members.has(r.user_id));
      if (!mine.length) return null;
      const old = prev.filter((r) => t.members.has(r.user_id));
      return { id: t.id, name: t.name, emoji: t.emoji, ...value(mine), before: old.length ? was(old) : null };
    })
    .filter(Boolean)
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));

/** One row per project, the one with the most first; what ran in none is left out. */
const byProject = (rows, value) => {
  const m = new Map();
  for (const r of rows) if (r.project) (m.get(r.project) ?? m.set(r.project, []).get(r.project)).push(r);
  return [...m]
    .map(([name, list]) => ({ name, ...value(list) }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .slice(0, 12);
};

/**
 * A value per bucket. series: false leaves it out, for a reader that wants the totals of a long period alone.
 * zone: the reader's minutes ahead of UTC, when `now` is their local time: a bucket is one of their days, named by it, and holds
 * what was said between their midnights.
 */
const each = (series, days, now, value, zone = 0) => {
  const real = (iso) => (zone ? new Date(Date.parse(iso) - zone * 60000).toISOString() : iso);
  return series ? buckets(days, now).map(([a, b]) => ({ from: a, to: b, ...value(real(a), real(b)) })) : [];
};
/** The same buckets one period earlier: the series of the period before, the same length as `series`. */
const eachBefore = (series, days, now, value, zone = 0) => each(series, days, now - days * DAY, value, zone);

/**
 * One measure. rows: samples { value, at, person, project } from the period before `from` on, oldest first.
 * flag: each value is 1 or 0, so the average is a share.
 */
export function measureData(rows, { from, days, limit = 50, now = Date.now(), zone = 0, series = true, teams = [] }) {
  const cur = rows.filter((r) => r.at >= from);
  const prev = rows.filter((r) => r.at < from);
  const stats = (list) => numStats(list.map((r) => r.value));
  const old = stats(prev);
  // Tasks with a value above 0: for counts that are often 0 (errors, retries, interrupts), how many tasks had any.
  const hit = (list) => list.filter((r) => r.value > 0).length;
  const person = (list) => {
    const s = stats(list);
    return { n: s.n, avg: s.avg, median: s.median, sum: s.sum };
  };
  const was = (list) => stats(list).median;
  return {
    ...stats(cur),
    // The period before, for the headline's change: its average, and its median, which is what the headline shows.
    before: old.avg,
    beforeMedian: old.median,
    beforeP90: old.p90,
    beforeN: old.n,
    days,
    hit: hit(cur),
    beforeHit: hit(prev),
    series: each(series, days, now, (a, b) => stats(cur.filter((r) => r.at >= a && r.at < b)), zone),
    beforeSeries: eachBefore(series, days, now, (a, b) => stats(prev.filter((r) => r.at >= a && r.at < b)), zone),
    hist: histogram(cur.map((r) => r.value)),
    people: byPerson(cur, person, { prev, was }),
    teams: byTeam(cur, person, { teams, prev, was }),
    rows: cur.slice(-limit).reverse(),
  };
}

/** The theme named most in these rows: { slug, label, count }, or null. */
function topTheme(list, label) {
  const m = new Map();
  for (const r of list) if (r.theme && r.theme !== 'none') m.set(r.theme, (m.get(r.theme) ?? 0) + 1);
  const [slug, count] = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [];
  return slug ? { slug, label: label(slug), count } : null;
}

/**
 * One question. rows: its answers { yes, text, theme, at, person, project } from the period before `from` on.
 * A yes/no question gives a good rate, and each row its reason; a text question gives themes.
 * A reason is stored in the answer's text: here it is moved to `reason`, so nothing reads it as a text answer.
 */
export function answerData(
  q,
  rows,
  { from, days, label, limit = 50, now = Date.now(), zone = 0, series = true, teams = [] },
) {
  const cur = rows.filter((r) => r.at >= from);
  const prev = rows.filter((r) => r.at < from);
  const yn = q.kind === 'yes_no';
  const good = (r) => Boolean(r.yes) === ((q.good ?? 'yes') === 'yes');
  const rate = (list) => {
    const a = list.filter((r) => r.yes != null);
    const pos = a.filter(good).length;
    return { n: a.length, pos, neg: a.length - pos, rate: a.length ? round(pos / a.length, 3) : null };
  };
  const base = {
    n: cur.length,
    rows: cur
      .slice(-limit)
      .reverse()
      .map((r) => ({
        ...r,
        ...(yn ? { text: null, reason: r.text || null } : {}),
        good: yn ? good(r) : null,
        themeLabel: r.theme ? label(r.theme) : null,
      })),
  };
  if (yn) {
    return {
      ...base,
      ...rate(cur),
      before: rate(prev).rate,
      days,
      series: each(series, days, now, (a, b) => rate(cur.filter((r) => r.at >= a && r.at < b)), zone),
      beforeSeries: eachBefore(series, days, now, (a, b) => rate(prev.filter((r) => r.at >= a && r.at < b)), zone),
      beforeN: rate(prev).n,
      projects: byProject(cur, rate),
      people: byPerson(cur, rate, { prev, was: (list) => rate(list).rate }),
      teams: byTeam(cur, rate, { teams, prev, was: (list) => rate(list).rate }),
    };
  }
  const counts = new Map();
  for (const r of cur) if (r.theme) counts.set(r.theme, (counts.get(r.theme) ?? 0) + 1);
  // Each theme's count in the period before, so a theme shows whether it grew.
  const was = new Map();
  for (const r of prev) if (r.theme) was.set(r.theme, (was.get(r.theme) ?? 0) + 1);
  // An issue is an answer that named a theme other than "none": words with no theme say nothing to count.
  const real = (list) => list.filter((r) => r.theme && r.theme !== 'none');
  return {
    ...base,
    issues: real(cur).length,
    before: real(prev).length,
    // "Nothing" goes last: it is the good news, not a theme to fix.
    themes: [...counts]
      .map(([slug, count]) => ({ slug, label: label(slug), count, before: was.get(slug) ?? 0 }))
      .sort((a, b) => (a.slug === 'none') - (b.slug === 'none') || b.count - a.count),
    series: each(series, days, now, (a, b) => ({ n: real(cur.filter((r) => r.at >= a && r.at < b)).length }), zone),
    beforeSeries: eachBefore(
      series,
      days,
      now,
      (a, b) => ({ n: real(prev.filter((r) => r.at >= a && r.at < b)).length }),
      zone,
    ),
    projects: byProject(real(cur), (list) => ({ n: list.length })),
    // Per person: problems named, the same count before, and the theme they named most.
    people: byPerson(real(cur), (list) => ({ n: list.length }), {
      prev: real(prev),
      was: (list) => list.length,
      extra: (list) => ({ top: topTheme(list, label) }),
    }),
    teams: byTeam(real(cur), (list) => ({ n: list.length }), { teams, prev: real(prev), was: (list) => list.length }),
  };
}
