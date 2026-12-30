// What a campaign measured, the names of its themes and where it stands on a view (web/results.mjs). What its questions say, and when that is more
// than chance, is in test/question-time.test.mjs and test/campaign-words.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignCard, figureOf, themeLabel } from '../web/results.mjs';

const said = (it) => {
  const f = figureOf({ type: 'measure', ...it });
  return [f.text, f.unitWord, f.n];
};

test('a measure reads its typical task, a flag its share, and a count that is mostly 0 its average (R1, R4)', () => {
  const tokens = { n: 52, median: 11502068, beforeMedian: 9067492, avg: 12540316, before: 9670395, p90: 17074819 };
  assert.deepEqual(said({ metric: 'tokens', data: tokens }), ['11.5M', 'tokens', 52]);
  assert.deepEqual(said({ metric: 'interrupts', flag: true, data: { n: 52, avg: 0.29, median: 0 } }), [
    '29%',
    'of tasks',
    52,
  ]);
  const errors = { n: 21, sum: 27, avg: 1.29, median: 0, before: 1.73, beforeMedian: 2 };
  assert.deepEqual(said({ metric: 'errors', data: errors }), ['1.3', 'on average', 21]);
  // One that only measures: 0 failed calls is what it found, and it says so.
  assert.deepEqual(said({ metric: 'errors', data: { n: 5, median: 0, avg: 0, sum: 0 } }), ['0', 'on average', 5]);
  assert.deepEqual(said({ metric: 'edits', data: { n: 14, median: 7, avg: 7.4 } }), ['7', 'files edited', 14]);
  assert.deepEqual(said({ metric: 'edits', data: { n: 14, median: 1, avg: 1.2 } }), ['1', 'file edited', 14]);
  assert.equal(figureOf({ type: 'measure', metric: 'tokens', data: { n: 0 } }).value, null);
  // It is a level. How it moved is no part of it: a period before is not the time of a campaign.
  assert.deepEqual(Object.keys(figureOf({ metric: 'tokens', data: tokens })), ['value', 'n', 'text', 'unitWord']);
});

test('theme names write the short words they know in capitals (R6)', () => {
  assert.deepEqual(
    ['Slow ci', 'Notion api timeout', 'Flaky test env', 'Linear mcp auth', 'Old prs', 'Capital CI stays', ''].map(
      themeLabel,
    ),
    ['Slow CI', 'Notion API timeout', 'Flaky test env', 'Linear MCP auth', 'Old PRs', 'Capital CI stays', ''],
  );
});

test('on a view a campaign is Live, a Draft, Off or Done, also one that Claude read', () => {
  const at = '2026-12-15T10:00:00.000Z';
  const state = (active, s) => {
    const c = { id: 'c_1', name: 'tests', active, items: [], status: { at, collected: 6, goal: 20, runs: 6, ...s } };
    const html = campaignCard(c, { esc: String, fmtVal: String, tz: 'UTC' });
    return html.match(/vc-status">([^<]*)</)[1].split(' ')[0];
  };
  assert.equal(state(false, { state: 'draft', collected: 0, runs: 0 }), 'Draft');
  assert.equal(state(true, { state: 'waiting', collected: 0, runs: 0, reasons: [] }), 'Live');
  assert.equal(state(true, { state: 'collecting' }), 'Live');
  assert.equal(state(false, { state: 'paused' }), 'Off');
  assert.equal(state(false, { state: 'reached', collected: 20 }), 'Done');
  const analysis = { runs: 6 };
  assert.equal(state(true, { state: 'analyzed', analysis }), 'Live');
  assert.equal(state(false, { state: 'analyzed', analysis }), 'Off');
  assert.equal(state(false, { state: 'analyzed', analysis, collected: 20 }), 'Done');
});
