// Context is kept 180 days, usage for good: over a longer period the pages say how much of it is known (web/context.mjs).
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CONTEXT_DAYS } from '../server/context.mjs';
import { KEPT, goneOf, nothingHtml } from '../web/context.mjs';
import { setFirstDay } from '../web/period.mjs';

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 12).getTime() }));
afterEach(() => {
  setFirstDay(null);
  mock.timers.reset();
});

test('twelve months and a month long past say that context is known for 180 days; what is all known says nothing', () => {
  assert.equal(KEPT, CONTEXT_DAYS, 'what the page says is what the server keeps');
  assert.deepEqual([30, 90, 180, '2026-11'].map(goneOf), ['', '', '', '']);
  assert.deepEqual([365, '2026-06', '2026-03'].map(goneOf), ['part', 'part', 'all']);
  setFirstDay('2026-11-21');
  assert.equal(goneOf(365), '', 'nothing older was ever there');
  const said = (period) => nothingHtml((...words) => words.join(' '), null, { period });
  assert.match(said('2026-03'), /Context is known for the last 180 days/);
  assert.doesNotMatch(said(30), /180 days/);
});
