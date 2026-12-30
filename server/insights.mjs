// Turns answer rows into what a leader reads: rates and trends, themes, top problems, before and after a change.
// Pure functions over rows, so they are easy to test.

export const DAY = 86400000;
const rate = (yes, no) => (yes + no ? Number((yes / (yes + no)).toFixed(3)) : null);

/** The share of good answers to a yes/no question. good: the answer that means things went well. */
function goodRate(rows, good) {
  let yes = 0;
  let no = 0;
  for (const r of rows) if (r.yes != null) Boolean(r.yes) === (good === 'yes') ? yes++ : no++;
  return { pos: yes, neg: no, rate: rate(yes, no) };
}

/**
 * Per question for a period, with the period before it to show a trend.
 * rows: answers from `prevFrom` on. Returns { tasks, people, projects, questions: [...] }.
 */
export function summarize({ questions, rows, label, from, prevFrom, days, now = Date.now(), zone = 0 }) {
  const cur = rows.filter((r) => r.at >= from);
  const prev = rows.filter((r) => r.at >= prevFrom && r.at < from);
  // Day bars up to two weeks, week bars past that: a single weekend task should not look like a trend.
  const step = days > 14 ? 7 : 1;
  const ends = Array.from(
    { length: Math.max(1, Math.floor(days / step)) },
    (_, i) => (Math.floor(now / DAY) + 1 - i * step) * DAY,
  ).reverse();
  // zone: the reader's minutes ahead of UTC, when `now` is their local time. A bar is named by their day.
  const real = (iso) => (zone ? new Date(Date.parse(iso) - zone * 60000).toISOString() : iso);
  const out = questions.map((q) => {
    const mine = cur.filter((r) => r.question_id === q.id);
    const base = {
      id: q.id,
      text: q.text,
      kind: q.kind,
      good: q.good,
      problems: Boolean(q.problems),
      active: Boolean(q.active),
      answers: mine.length,
    };
    if (q.kind === 'yes_no') {
      return {
        ...base,
        ...goodRate(mine, q.good),
        before: goodRate(
          prev.filter((r) => r.question_id === q.id),
          q.good,
        ).rate,
        bars: ends.map((end) => {
          const start = new Date(end - step * DAY).toISOString();
          const stop = new Date(end).toISOString();
          return {
            from: start,
            to: stop,
            ...goodRate(
              mine.filter((r) => r.at >= real(start) && r.at < real(stop)),
              q.good,
            ),
          };
        }),
      };
    }
    const counts = new Map();
    for (const r of mine) if (r.theme) counts.set(r.theme, (counts.get(r.theme) ?? 0) + 1);
    return {
      ...base,
      // "Nothing" goes last: it is the good news, not a theme to fix.
      themes: [...counts]
        .map(([slug, count]) => ({ slug, label: label(slug), count }))
        .sort((a, b) => (a.slug === 'none') - (b.slug === 'none') || b.count - a.count),
    };
  });
  return {
    tasks: new Set(cur.map((r) => r.task_id)).size,
    tasksBefore: new Set(prev.map((r) => r.task_id)).size,
    people: new Set(cur.map((r) => r.user_id)).size,
    projects: new Set(cur.filter((r) => r.project).map((r) => r.project)).size,
    questions: out,
  };
}

/**
 * The biggest blockers: themes of answers to problem questions, not "none", ranked by how many tasks hit them.
 * rows: answers since `prevFrom`. Returns at most `limit` themes with last period's count and a few answers.
 */
export function topProblems({ questions, rows, label, from, prevFrom, limit = 5, examples = 3 }) {
  const problemIds = new Set(questions.filter((q) => q.kind === 'text' && q.problems).map((q) => q.id));
  const hits = rows.filter((r) => problemIds.has(r.question_id) && r.theme && r.theme !== 'none');
  const tally = (list) => {
    const m = new Map();
    for (const r of list) {
      if (!m.has(r.theme)) m.set(r.theme, new Set());
      m.get(r.theme).add(r.task_id);
    }
    return m;
  };
  const cur = hits.filter((r) => r.at >= from);
  const now = tally(cur);
  const before = tally(hits.filter((r) => r.at >= prevFrom && r.at < from));
  const tasks = new Set(rows.filter((r) => r.at >= from).map((r) => r.task_id)).size;
  return {
    tasks,
    problems: [...now]
      .map(([slug, set]) => ({
        slug,
        label: label(slug),
        count: set.size,
        before: before.get(slug)?.size ?? 0,
        share: tasks ? Number((set.size / tasks).toFixed(3)) : 0,
        people: new Set(cur.filter((r) => r.theme === slug).map((r) => r.user_id)).size,
        examples: cur
          .filter((r) => r.theme === slug)
          .sort((a, b) => b.at.localeCompare(a.at))
          .slice(0, examples),
      }))
      .sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug))
      .slice(0, limit),
  };
}

/**
 * Before and after a change: `window` days on each side of its date (the after side stops today).
 * Yes/no questions compare good rates; problem themes compare how many tasks in 100 hit them.
 */
export function beforeAfter({ change, questions, rows, label, window = 14, now = Date.now() }) {
  const at = Date.parse(change.at);
  const startIso = new Date(at - window * DAY).toISOString();
  const endIso = new Date(Math.min(now, at + window * DAY)).toISOString();
  const before = rows.filter((r) => r.at >= startIso && r.at < change.at);
  const after = rows.filter((r) => r.at >= change.at && r.at <= endIso);
  const tasks = (list) => new Set(list.map((r) => r.task_id)).size;
  const per100 = (list, slug, n) =>
    n ? Math.round((new Set(list.filter((r) => r.theme === slug).map((r) => r.task_id)).size / n) * 100) : null;
  const problemIds = new Set(questions.filter((q) => q.kind === 'text' && q.problems).map((q) => q.id));
  const tb = tasks(before);
  const ta = tasks(after);
  const slugs = [
    ...new Set(
      [...before, ...after]
        .filter((r) => problemIds.has(r.question_id) && r.theme && r.theme !== 'none')
        .map((r) => r.theme),
    ),
  ];
  return {
    days: { before: window, after: Math.max(0, Math.round((Date.parse(endIso) - at) / DAY)) },
    tasks: { before: tb, after: ta },
    rates: questions
      .filter((q) => q.kind === 'yes_no')
      .map((q) => ({
        id: q.id,
        text: q.text,
        before: goodRate(
          before.filter((r) => r.question_id === q.id),
          q.good,
        ).rate,
        after: goodRate(
          after.filter((r) => r.question_id === q.id),
          q.good,
        ).rate,
      }))
      .filter((x) => x.before != null || x.after != null),
    themes: slugs
      .map((slug) => {
        const filter = (list) => list.filter((r) => problemIds.has(r.question_id));
        return {
          slug,
          label: label(slug),
          before: per100(filter(before), slug, tb),
          after: per100(filter(after), slug, ta),
        };
      })
      .sort((a, b) => (b.before ?? 0) + (b.after ?? 0) - (a.before ?? 0) - (a.after ?? 0))
      .slice(0, 8),
  };
}
