// The time of a question (web/question-time.mjs): a change is said only when it is more than chance, and the weeks are the ones there were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chanceOf, turnOf, weeksOf, timeOf, timeWords } from '../web/question-time.mjs';
import { dayPlus } from '../web/period.mjs';

/** The same made-up answers every time. */
const dice = (seed) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
/** Days from `from`, `per` answers a day, each a yes with the chance p(day number). */
const asked = (from, days, per, p, roll) =>
  Array.from({ length: days }, (_, i) => {
    const n = per;
    let yes = 0;
    for (let k = 0; k < n; k += 1) if (roll() < p(i)) yes += 1;
    return { day: dayPlus(from, i), n, yes };
  });

test('how often chance does as much: the exact test, checked against known tables', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0051, `${a} is not ${b}`);
  near(chanceOf(11, 14, 18, 19), 0.29);
  near(chanceOf(9, 17, 18, 23), 0.17);
  near(chanceOf(3, 4, 1, 4), 0.486);
  assert.ok(chanceOf(48, 100, 86, 100) < 1e-7);
  assert.equal(chanceOf(5, 10, 5, 10), 1);
});

test('a real change is found, on its day, with what was said before it', () => {
  // Four answers a day, the same share every day: 48% until 5 December, 86% from the 6th on.
  const even = (from, n, p) =>
    Array.from({ length: n }, (_, i) => ({
      day: dayPlus(from, i),
      n: 4,
      yes: Math.round((i + 1) * 4 * p) - Math.round(i * 4 * p),
    }));
  const t = timeOf([...even('2026-11-02', 34, 0.48), ...even('2026-12-06', 19, 0.86)], '2026-12-25');
  assert.equal(timeWords(t), '86% yes since 6 Dec, 48% before');
  assert.equal(t.turn.now.n + t.turn.before.n, t.n);
  assert.equal(t.steady, false);
});

test('of two changes the last one is said, against what came between them', () => {
  const roll = dice(11);
  const days = asked('2026-09-07', 90, 5, (i) => (i < 30 ? 0.2 : i < 60 ? 0.9 : 0.4), roll);
  const { turn } = timeOf(days, '2026-12-25');
  assert.ok(Math.abs(Date.parse(turn.day) - Date.parse('2026-11-06')) <= 3 * 86400000, turn.day);
  assert.ok(turn.before.yes / turn.before.n > 0.8, 'before is the time between the two');
});

test('chance alone shows a change in at most two of a hundred questions', () => {
  for (const [per, share] of [
    [1, 0.5],
    [3, 0.7],
    [10, 0.5],
    [6, 0.93],
  ]) {
    let said = 0;
    for (let k = 0; k < 300; k += 1)
      if (turnOf(asked('2026-10-05', 56, per, () => share, dice(k * 977 + per)))) said += 1;
    assert.ok(said <= 6, `${said} of 300 with ${per} a day at ${share}`);
  }
});

test('few answers, one busy day or a small move are no change', () => {
  assert.equal(
    turnOf([
      { day: '2026-12-01', n: 9, yes: 0 },
      { day: '2026-12-08', n: 9, yes: 9 },
    ]),
    null,
    'under ten on each side',
  );
  assert.equal(
    turnOf([
      { day: '2026-12-01', n: 40, yes: 0 },
      { day: '2026-12-02', n: 40, yes: 40 },
    ]),
    null,
    'one day on each side can be one person, or one bad morning',
  );
  const small = Array.from({ length: 40 }, (_, i) => ({
    day: dayPlus('2026-11-01', i),
    n: 400,
    yes: i < 20 ? 200 : 228,
  }));
  assert.equal(turnOf(small), null, 'seven points are sure with 16,000 answers, and not worth a word');
});

test('a week is Monday to Sunday, and one without an answer is not there', () => {
  assert.deepEqual(
    weeksOf([
      { day: '2026-11-29', n: 2, yes: 1 },
      { day: '2026-11-30', n: 1, yes: 1 },
      { day: '2026-12-06', n: 3, yes: 0 },
      { day: '2026-12-21', n: 1, yes: 1 },
    ]),
    [
      { from: '2026-11-23', n: 2, yes: 1 },
      { from: '2026-11-30', n: 4, yes: 1 },
      { from: '2026-12-21', n: 1, yes: 1 },
    ],
  );
});

test('what is said: steady only after two whole weeks that say the same, else what is there', () => {
  const week = (from, n, yes) => ({ day: from, n, yes });
  const say = (days, today = '2026-12-25') => timeWords(timeOf(days, today));
  assert.equal(
    say([week('2026-12-14', 23, 15), week('2026-12-21', 17, 12)]),
    '68% yes, 27 of 40',
    'this week is not over',
  );
  assert.equal(say([week('2026-12-07', 25, 18), week('2026-12-14', 25, 18)]), '72% yes, steady since 7 Dec');
  assert.equal(
    say([week('2026-12-07', 10, 4), week('2026-12-14', 10, 7)]),
    '55% yes, 11 of 20',
    'not sure of a change, and not the same',
  );
  assert.equal(say([week('2026-10-05', 3, 2)]), '2 of 3 yes');
  assert.equal(timeOf([], '2026-12-25'), null);
});
