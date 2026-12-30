// What agents said, in a few plain words: the row under a number ("Nothing new", 26 of 30 asked), and what a campaign says so far, for its
// line in a list and the words under its dot.
import { answersOf, turned } from './cuts.mjs';
import { themeLabel } from '../web/results.mjs';
import { FEW, SOLID, partOf, turnOf } from '../web/question-time.mjs';
import { unitOf } from '../web/campaign-words.mjs';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Where the thing a question names ends, and where it says when or why. */
const REST =
  /,? (?:to|for|in|on|at|of|from|with|about|since|during|before|after|when|while|that|which|because|as well)\b.*$/i;
/**
 * The answer nobody wants to a yes/no question, as the head of a row: "Nothing new", "No new commit", "Did not run the tests". What
 * turned() of cuts.mjs says of a run, without the words a row does not need. Where it says nothing, the question with its answer.
 */
export function inShort(question, yes) {
  const had = turned(question, yes);
  if (!had) return `${question.trim().replace(/[\s?]+$/, '')}? ${yes ? 'Yes' : 'No'}`;
  // "had nothing new" says it of a run. Beside a number the thing itself is named.
  const named = had === 'had nothing new' ? /\b(?:an?|any) (new .+)$/i.exec(question.replace(/[\s?]+$/, '')) : null;
  if (named) return `No ${named[1].replace(REST, '')}`;
  return cap(had.replace(/^had (?=no\b|nothing\b)/, '').replace(/ (?:since|before|after|when|while|during) .*$/, ''));
}

/** Things agents can be asked about. */
const THINGS = ['routine', 'skill', 'project', 'server', 'model'];

/**
 * What at least half of the runs of one thing said when they were asked about it, in the words of a row, or null:
 * { n, m, words, question, campaign: { id, name } | null, at (the last of these answers) }: "Nothing new", 26 of 30 asked.
 * kind: routine | skill | project | server | model. project: only the runs there. from, end: days, end excluded.
 */
export function topSaid(db, ws, { kind, name, project = null, ...o }) {
  if (!THINGS.includes(kind) || !name) return null;
  const x = answersOf(db, ws, [{ id: 'it', kind, name }], { ...o, project: kind === 'project' ? null : project }).get(
    'it',
  );
  if (!x) return null;
  const c = db.get('SELECT id, name FROM campaigns WHERE id = ? AND workspace_id = ?', x.campaign, ws);
  return {
    n: x.why.n,
    m: x.why.m,
    words: x.why.theme ? themeLabel(x.why.theme) : inShort(x.question, x.yes),
    question: x.question,
    campaign: c ? { id: c.id, name: c.name } : null,
    at: x.at,
  };
}

const plural = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/**
 * What the questions of campaigns were answered, all time: a Map of a campaign's id to its questions in their order, each { type, id, text, kind, good,
 * problems, conditions, n, themes: [[slug, n], ...] the most named first, days: [{ day, n, yes }] of a yes or no, oldest first }.
 * only: one campaign. zone: the reader's minutes ahead of UTC, whose days these are.
 */
export function answersIn(db, ws, { only = null, zone = 0 } = {}) {
  const out = new Map();
  const by = new Map();
  for (const q of db.all(
    `SELECT id, campaign_id AS cid, text, kind, good, problems, conditions FROM questions WHERE workspace_id = ? AND campaign_id IS NOT NULL
    ${only ? 'AND campaign_id = ?' : ''} ORDER BY position, created_at`,
    ws,
    ...(only ? [only] : []),
  )) {
    if (!out.has(q.cid)) out.set(q.cid, []);
    const it = {
      type: 'question',
      id: q.id,
      text: q.text,
      kind: q.kind,
      conditions: JSON.parse(q.conditions || '[]'),
      good: q.good ?? 'yes',
      problems: Boolean(q.problems),
      n: 0,
      themes: [],
      days: [],
      first: null,
      last: null,
    };
    out.get(q.cid).push(it);
    by.set(q.id, it);
  }
  const on = (at) => `strftime('%Y-%m-%d', ${at}, '${Math.trunc(zone)} minutes')`;
  const day = on('a.at');
  for (const r of db.all(
    `SELECT a.question_id AS id, CASE WHEN q.kind = 'yes_no' THEN ${day} END AS day, a.theme, COUNT(*) AS n, COUNT(a.yes) AS said, SUM(a.yes) AS yes,
      ${on('MIN(a.at)')} AS first, ${on('MAX(a.at)')} AS last
    FROM questions q CROSS JOIN answers a ON a.workspace_id = q.workspace_id AND a.question_id = q.id
    WHERE q.workspace_id = ? AND q.campaign_id IS NOT NULL${only ? ' AND q.campaign_id = ?' : ''} GROUP BY 1, 2, 3 ORDER BY 2, 4 DESC, 3`,
    ws,
    ...(only ? [only] : []),
  )) {
    const it = by.get(r.id);
    if (!it.first || r.first < it.first) it.first = r.first;
    if (!it.last || r.last > it.last) it.last = r.last;
    if (it.kind !== 'yes_no') {
      it.n += r.n;
      if (r.theme && r.theme !== 'none') it.themes.push([r.theme, r.n]);
    } else if (r.said) {
      it.n += r.said;
      if (it.days.at(-1)?.day !== r.day) it.days.push({ day: r.day, n: 0, yes: 0 });
      it.days.at(-1).n += r.said;
      it.days.at(-1).yes += r.yes;
    }
  }
  return out;
}

/** The first and the last day agents answered a campaign on, or null: [first, last]. */
export const spanOf = (questions) => {
  const has = questions.filter((q) => q.first);
  return has.length
    ? [
        has.map((q) => q.first).sort()[0],
        has
          .map((q) => q.last)
          .sort()
          .at(-1),
      ]
    : null;
};
/** The question a campaign is read by: its first yes or no with an answer, else the first that agents named something in, else any with an answer. */
export const leadOf = (questions) => {
  const has = questions.filter((q) => q.n > 0);
  return (
    has.find((q) => q.kind === 'yes_no') ??
    has.find((q) => q.problems && q.themes.length) ??
    has.find((q) => q.themes.length) ??
    has[0] ??
    null
  );
};

/**
 * What a yes or no was answered, in a few plain words, the same in every list, note and page: { text, n, of }. "2 of 3 yes" with few answers, "86% yes",
 * and where at least half gave the answer nobody wants, that one: "Nothing new, 26 of 30". Since the last change there was. null: no answer.
 */
export function resultOf(q) {
  if (q?.kind !== 'yes_no' || !q.n) return null;
  const it = turnOf(q.days)?.now ?? { n: q.n, yes: q.days.reduce((a, d) => a + d.yes, 0) };
  const [yes, of] = [it.yes, it.n];
  if (of <= FEW) return { text: `${partOf(it)} yes`, n: yes, of };
  const bad = q.good === 'no';
  const unwanted = bad ? yes : of - yes;
  const short = unwanted * 2 >= of && turned(q.text, bad) ? inShort(q.text, bad) : null;
  return short
    ? { text: `${short}, ${unwanted} of ${of}`, n: unwanted, of }
    : { text: `${partOf(it)} yes`, n: yes, of };
}

/**
 * What a campaign says, in one line: { text, n, of, done }. On its way to its goal how far it is, "12 of 20 tasks answered"; then, and for ever, what
 * it found: "86% yes", "Nothing new, 26 of 30", "2 of 3 yes". "Draft" before it was ever on. n of of: the count behind it, all time.
 * status: campaignStatus(). questions: answersIn(). label(slug): a theme's name.
 */
export function saysOf(status, questions, { label }) {
  const { collected = 0, goal = null } = status;
  const done = Boolean(goal) && collected >= goal;
  if (status.state === 'draft') return { text: 'Draft', n: 0, of: goal, done: false };
  if (!collected) return { text: `No ${questions.length ? 'answer' : 'task'} yet`, n: 0, of: goal, done };
  // What is counted is tasks, each with one answer or more: never "7 answers" over questions that have 3 and 4.
  const unit = unitOf(questions);
  const answered = questions.length ? ' answered' : '';
  // A result before its goal is read as one: until then only how far it is.
  if (goal && !done && status.state !== 'paused')
    return { text: `${collected} of ${plural(goal, unit)}${answered}`, n: collected, of: goal, done };
  const q = leadOf(questions);
  const result = resultOf(q);
  if (result) return { ...result, done };
  if (q?.themes.length && q.n >= SOLID && q.themes[0][1] * 2 >= q.n) {
    const [slug, n] = q.themes[0];
    return { text: `${themeLabel(label(slug))}, ${n} of ${q.n}`, n, of: q.n, done };
  }
  return { text: `${plural(collected, unit)}${answered}`, n: collected, of: goal, done };
}
