// A day without data: a small line and a chart break there, and never fall to 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sparkSvg } from '../web/compare.mjs';

const pieces = (svg) => (/class="spk-l" d="([^"]*)"/.exec(svg)?.[1].match(/M/g) ?? []).length;

test('a sparkline breaks at a missing step, and its label is escaped', () => {
  const svg = sparkSvg([1, null, 3], { label: '<b>' });
  assert.match(svg, /aria-label="&lt;b&gt;"/);
  assert.ok(!svg.includes('<b>'), 'the label is escaped');
  assert.equal(pieces(svg), 2, 'two pieces around the gap');
  assert.match(svg, /class="spk-gap"/, 'a faint bridge shows the gap');
  assert.ok(!/style=/.test(svg), 'no inline style: the CSP blocks it');
  assert.equal(pieces(sparkSvg([1, 2, 3])), 1, 'no gap, one line');
  assert.equal(sparkSvg([null, null]), '', 'nothing known, nothing drawn');
  assert.equal(pieces(sparkSvg([0, 0, 1])), 1, 'zero is a value, not a gap');
});

test('a chart line breaks at a missing day and never dips to 0', async () => {
  const { chartSvg, linePieces } = await import('../web/chart.mjs');
  const times = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
  const svg = chartSvg({ times, grain: 'day', series: [{ name: 'Tokens', values: [5, null, 6, 7, 8] }] }, 600);
  const d = /class="tc-line[^"]*" d="([^"]*)"/.exec(svg)[1];
  assert.equal(d.match(/M/g).length, 2, 'two pieces around the missing day');
  assert.deepEqual(linePieces([1, null, null, 2, 3], 4), [[0], [3, 4]]);
});
