// The time of a question: what agents said week by week from the day it was first asked, and since when they say something else. Never the
// period of the page: a question asked in October keeps its October. Shared by the server, the page of a campaign and its note; plain functions,
// tested in test/question-time.test.mjs.
import { dayPlus, dayWords, mondayOf } from './period.mjs';

/** A week with fewer answers is a hollow point: no line leads to it, and no sentence rests on it alone. */
export const SOLID = 10;
/** Up to so many answers are a count, "2 of 3", and each is a piece of its bar; more are a share. */
export const FEW = 12;
/** So many answers, on so many days, stand on each side of a change. */
const SIDE = 10;
const DAYS = 3;
/** A smaller move is not worth a word, however sure it is. */
const MOVE = 0.1;
/** A change is said when chance alone would show one like it less than once in a hundred, whatever day it falls on. */
const CHANCE = 0.01;

const LOG = [0];
/** The logarithm of n! */
const logFact = (n) => {
  for (let i = LOG.length; i <= n; i += 1) LOG.push(LOG[i - 1] + Math.log(i));
  return LOG[n];
};
const choose = (n, k) => logFact(n) - logFact(k) - logFact(n - k);
/** How often chance alone sets two shares at least so far apart: a yes of n and b yes of m (Fisher's exact test, both sides). */
export function chanceOf(a, n, b, m) {
  const yes = a + b;
  const all = choose(n + m, yes);
  const p = (k) => Math.exp(choose(n, k) + choose(m, yes - k) - all);
  const seen = p(a) * (1 + 1e-7);
  let sum = 0;
  for (let k = Math.max(0, yes - m); k <= Math.min(n, yes); k += 1) if (p(k) <= seen) sum += p(k);
  return Math.min(1, sum);
}

const add = (list) => list.reduce((a, d) => ({ n: a.n + d.n, yes: a.yes + d.yes }), { n: 0, yes: 0 });
const rate = (x) => (x.n ? x.yes / x.n : 0);

/** The day that parts these days best: its place in the list, or -1 when chance would do as much. */
function split(days) {
  const all = add(days);
  const mean = rate(all);
  let [best, at, tried] = [0, -1, 0];
  let left = { n: 0, yes: 0 };
  for (let i = 1; i < days.length; i += 1) {
    left = add([left, days[i - 1]]);
    const right = { n: all.n - left.n, yes: all.yes - left.yes };
    if (i < DAYS || days.length - i < DAYS || left.n < SIDE || right.n < SIDE) continue;
    tried += 1;
    const far = Math.abs(rate(right) - rate(left)) / Math.sqrt(mean * (1 - mean) * (1 / left.n + 1 / right.n) || 1);
    if (far > best) [best, at] = [far, i];
  }
  if (at < 0) return -1;
  const [a, b] = [add(days.slice(0, at)), add(days.slice(at))];
  // Every day that was tried had its own chance to look like a change.
  return Math.abs(rate(b) - rate(a)) >= MOVE && chanceOf(a.yes, a.n, b.yes, b.n) * tried <= CHANCE ? at : -1;
}
/**
 * Since when agents say something else: { day, now: { n, yes }, from, before: { n, yes } } with the last change there was, or null.
 * before is counted from the day `from`: the change before that one, else the first answer.
 * days: [{ day, n, yes }], the days with an answer, oldest first.
 */
export function turnOf(days) {
  let [from, at] = [0, -1];
  for (let next = split(days); next > 0; next = split(days.slice(at))) {
    if (at > 0) from = at;
    at = (at > 0 ? at : 0) + next;
  }
  return at < 0
    ? null
    : { day: days[at].day, now: add(days.slice(at)), from: days[from].day, before: add(days.slice(from, at)) };
}

/** The weeks with an answer, Monday to Sunday: [{ from, n, yes }]. A week nobody answered in is not there. */
export function weeksOf(days) {
  const out = [];
  for (const d of days) {
    const from = mondayOf(d.day);
    if (out.at(-1)?.from !== from) out.push({ from, n: 0, yes: 0 });
    out.at(-1).n += d.n;
    out.at(-1).yes += d.yes;
  }
  return out;
}

/**
 * All there is to say about the time of a yes/no question: { n, yes, first, last, weeks, turn, steady }, or null without an answer.
 * steady: it was asked for at least two whole weeks with enough answers, nothing changed, and the first half says what the second does.
 * today: the reader's day.
 */
export function timeOf(days, today) {
  if (!days.length) return null;
  const weeks = weeksOf(days);
  const turn = turnOf(days);
  const over = weeks.filter((w) => w.n >= SOLID && dayPlus(w.from, 6) < today);
  const half = Math.floor(over.length / 2);
  const alike = over.length > 1 && Math.abs(rate(add(over.slice(half))) - rate(add(over.slice(0, half)))) < MOVE;
  return { ...add(days), first: days[0].day, last: days.at(-1).day, weeks, turn, steady: !turn && alike };
}

/**
 * What agents named since the day the yes or no above it turned: { day, n, themes: { slug: n } }, or null where nothing turned, or every answer is from one
 * side of that day. A reason from before the change is not what stops anybody now. rows: its answers, { at, theme }. zone: minutes ahead of UTC.
 */
export function namedSince(turn, rows, zone = 0) {
  if (!turn) return null;
  const dayOf = (at) => new Date(Date.parse(at) + zone * 60000).toISOString().slice(0, 10);
  const since = rows.filter((r) => dayOf(r.at) >= turn.day);
  if (!since.length || since.length === rows.length) return null;
  const themes = {};
  for (const r of since) if (r.theme) themes[r.theme] = (themes[r.theme] ?? 0) + 1;
  return { day: turn.day, n: since.length, themes };
}

export const share = (x) => `${Math.round(rate(x) * 100)}%`;
/** So many of so many, the one way it is written everywhere: "2 of 3", "68%". x: { n, yes } */
export const partOf = (x) => (x.n <= FEW ? `${x.yes} of ${x.n}` : share(x));
/**
 * The sentence under a question, in two parts, the one that matters first: "86% yes" and " since 6 Dec, 48% before", "72% yes" and ", steady
 * since 7 Dec", or what is there: "68% yes" and ", 27 of 40", with few answers "2 of 3 yes". The list and the note say the same share (saysOf of
 * server/said.mjs).
 */
export function timeParts(t) {
  if (!t?.n) return ['', ''];
  if (t.turn) return [`${partOf(t.turn.now)} yes`, ` since ${dayWords(t.turn.day)}, ${partOf(t.turn.before)} before`];
  if (t.n <= FEW) return [`${partOf(t)} yes`, ''];
  return [`${share(t)} yes`, t.steady ? `, steady since ${dayWords(t.first)}` : `, ${t.yes} of ${t.n}`];
}
export const timeWords = (t) => timeParts(t).join('');
/**
 * The same two parts for the words of a result (resultOf of server/said.mjs). Where most gave the answer nobody wants, those say that one, and what was
 * before counts it too: "Nothing new, 40 of 45" and " since 6 Dec, 26 of 50 before". good: the answer one wants.
 */
export function saidParts(t, text, good = 'yes') {
  if (!text || / yes$/.test(text)) return timeParts(t);
  const was = t?.turn?.before;
  const of = was && (good === 'no' ? was.yes : was.n - was.yes);
  return [text, was ? ` since ${dayWords(t.turn.day)}, ${of} of ${was.n} before` : ''];
}
