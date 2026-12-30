// The weeks of a question, drawn (web/question-weeks.mjs): a point a week where there was one, joined only where both weeks have enough answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placesOf, questionWeeks } from '../web/question-weeks.mjs';
import { timeOf } from '../web/question-time.mjs';
import { dayPlus } from '../web/period.mjs';

const TODAY = '2026-12-23'; // a Wednesday
const week = (from, n, yes) => ({ day: dayPlus(from, 2), n, yes });
const count = (html, re) => (html.match(re) ?? []).length;

test('a point stands in its own week, a week with few answers is hollow, and no line leads to it', () => {
  // 7 Sep to 5 Oct: enough, enough, few, none, enough.
  const time = timeOf(
    [week('2026-09-07', 12, 6), week('2026-09-14', 20, 10), week('2026-09-21', 9, 9), week('2026-10-05', 10, 5)],
    TODAY,
  );
  const p = placesOf(time, { live: false, today: TODAY });
  assert.equal(p.n, 5, 'five weeks from the first answer to the last, the empty one has its room');
  assert.deepEqual(
    p.points.map((q) => [q.x.toFixed(2), q.y, q.solid]),
    [
      ['0.10', '50.00%', true],
      ['0.30', '50.00%', true],
      ['0.50', '0.00%', false],
      ['0.90', '50.00%', true],
    ],
  );
  const html = questionWeeks(time, { live: false, today: TODAY });
  assert.equal(count(html, /<circle/g), 4);
  assert.equal(count(html, /qw-p few/g), 1);
  assert.equal(count(html, /class="qw-j"/g), 1, 'only the first two follow each other and both have enough');
  assert.equal(p.points[2].text, '100% yes, 9 of 9');
  assert.equal(p.points[2].when, '21 – 27 Sep');
});

test('while it is asked the drawing goes on to this week, once it is over it ends with its last answer', () => {
  const time = timeOf(
    ['11-16', '11-23', '11-30', '12-07'].map((d) => week(`2026-${d}`, 12, 6)),
    TODAY,
  );
  assert.equal(placesOf(time, { live: false, today: TODAY }).n, 4);
  assert.equal(placesOf(time, { live: true, today: TODAY }).n, 6);
  assert.match(questionWeeks(time, { live: true, today: TODAY }), />this week</);
  const over = questionWeeks(time, { live: false, today: TODAY });
  assert.ok(!over.includes('this week'));
  assert.match(over, />18 Nov<.*>9 Dec</s);
});

test('nothing is drawn where no evolution is to be seen: under four weeks, or with enough answers in one of them only', () => {
  const drawn = (weeks, live = false) => questionWeeks(timeOf(weeks, TODAY), { live, today: TODAY }) !== '';
  assert.equal(questionWeeks(null), '', 'nobody answered');
  assert.equal(drawn([week('2026-12-07', 30, 6)]), false, 'one week');
  // The three campaigns of the made-up company: two dots, four hollow ones, and answers of a night.
  assert.equal(drawn([week('2026-12-14', 9, 5), week('2026-12-21', 31, 22)]), false);
  assert.equal(drawn(['11-30', '12-07', '12-14', '12-21'].map((d) => week(`2026-${d}`, 4, 3))), false);
  assert.equal(drawn([week('2026-11-23', 9, 3), week('2026-11-30', 9, 3), week('2026-12-14', 40, 9)]), false);
  // While it is asked it goes on to this week: the empty ones after the last answer count too, they are to be seen.
  const two = [week('2026-11-30', 12, 6), week('2026-12-07', 12, 6)];
  assert.equal(drawn(two), false);
  assert.equal(drawn(two, true), true);
});

test('where agents say something else since a day, the two levels and the day are drawn, each with its number', () => {
  const days = [];
  for (let i = 0; i < 34; i += 1) days.push({ day: dayPlus('2026-11-02', i), n: 6, yes: 3 });
  for (let i = 34; i < 48; i += 1) days.push({ day: dayPlus('2026-11-02', i), n: 6, yes: i % 6 ? 6 : 5 });
  const time = timeOf(days, TODAY);
  assert.equal(time.turn.day, '2026-12-06');
  const html = questionWeeks(time, { live: false, today: TODAY });
  assert.equal(count(html, /class="qw-l was"/g), 1);
  assert.equal(count(html, /class="qw-l"/g), 1);
  assert.equal(count(html, /class="qw-t"/g), 1);
  assert.match(html, /class="qw-n was" x="0"[^>]*>50%</);
  assert.match(html, /class="qw-d ink"[^>]*>6 Dec</);
  // The end of the scale gives its place to the number that stands there.
  assert.ok(!html.includes('>100%<') && html.includes('>0%<'));
  assert.match(html, /role="slider" tabindex="0" aria-label="Yes each week\. 9\d% yes since 6 Dec, 50% before"/);
  assert.ok(!/ style=/.test(html), 'the content policy allows no inline style');
});

test('in a note the head says the week under the pointer; a list, a note and a page draw the same questions', () => {
  const few = timeOf([week('2026-12-07', 3, 1), week('2026-12-14', 4, 4)], TODAY);
  const sure = timeOf([week('2026-11-23', 13, 4), week('2026-12-07', 3, 1), week('2026-12-14', 14, 4)], TODAY);
  for (const size of ['list', 'note', 'page']) {
    assert.equal(questionWeeks(few, { size, today: TODAY }), '', size);
    assert.notEqual(questionWeeks(sure, { size, today: TODAY }), '', size);
  }
  assert.match(questionWeeks(sure, { size: 'list', today: TODAY }), /^<svg class="qw-list" aria-hidden="true">/);
  const note = questionWeeks(sure, { size: 'note', today: TODAY });
  assert.match(note, /data-day="7 – 13 Dec, 33% yes, 1 of 3"/);
  assert.ok(!note.includes('role="slider"') && !note.includes('<h3>'));
});
