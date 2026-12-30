// The header of a page (web/surfaces.mjs): its figure in words, and what a thing one can change adds to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { headHtml, headFigure, backTo } from '../web/surfaces.mjs';

test('a figure against the period before: what came on top, what it was, and the exact values', () => {
  const f = headFigure(150, 100);
  assert.equal(f.text, '$150');
  assert.deepEqual([f.change, f.was], [{ text: '+$50' }, 'was $100']);
  assert.match(f.exact, /now, .*before$/);
  assert.deepEqual(
    [headFigure(60, 100).change.text, headFigure(60, 100).was],
    ['−$40', 'was $100'],
    'less is no praise',
  );
  assert.deepEqual([headFigure(105, 100).change, headFigure(105, 100).was], [null, 'About the same, was $100']);
  const html = headHtml({ path: [{ label: 'x' }], figure: f });
  assert.doesNotMatch(html, /%|[↑↓]|good|bad|href/, 'no share, no arrow, no colour, and no way back in time');
  assert.equal(headFigure(3, 0, 'count', ['task', 'tasks']).text, '3 tasks');
  assert.equal(headFigure(1, 0, 'count', ['task', 'tasks']).text, '1 task');
  assert.deepEqual(
    [headFigure(3, 0, 'count').change, headFigure(3, 0, 'count').was],
    [null, 'none before'],
    'nothing before: said once',
  );
  assert.deepEqual(
    [headFigure(3, null).change, headFigure(3, null).was],
    [null, ''],
    'nothing known of before: nothing said of it',
  );
});

test('the header of a thing: its field for a title, its face before it and its state after it; everything typed is escaped', () => {
  const h = headHtml({
    path: [{ label: 'Team', href: '#/team' }, { label: '<Core>' }],
    leadHtml: '<i>L</i>',
    titleHtml: '<input id="t">',
    stateHtml: '<b>S</b>',
    saysHtml: '<a href="#/x">3 people</a>',
  });
  assert.match(
    h,
    /<span class="lq-lead"><i>L<\/i><\/span><h1[^>]*title="&lt;Core&gt;"[^>]*><input id="t"><\/h1><span class="lq-state"><b>S<\/b><\/span>/,
  );
  assert.match(
    h,
    /<a class="lq-back ib" href="#\/team" data-back aria-label="Up to Team"/,
    'the arrow goes to the place it is in',
  );
  assert.match(h, /<p><a href="#\/x">3 people<\/a><\/p>/);
  assert.equal(h.match(/<h1/g).length, 1);
});

test('the bar: tools and lenses stand in it, the figure under it; the arrow of a page goes to its node when the app knows one', () => {
  const shows = [
    { id: 'cost', label: 'Cost', href: '#/c', on: true, off: '' },
    { id: 'failures', label: 'Failures', href: '#/d', on: false, off: '' },
  ];
  const h = headHtml({
    path: [{ label: 'Usage', href: '#/home/usage' }, { label: 'List' }],
    shows,
    toolsHtml: '<b>T</b>',
    figure: { text: '$3', was: '' },
  });
  const bar = h.slice(0, h.indexOf('class="lq-fig"'));
  assert.match(bar, /data-show="cost"/);
  assert.match(bar, /<div class="lq-tools"><b>T<\/b><\/div>/);
  assert.ok(!bar.includes('$3'), 'no figure in the bar');
  assert.ok(
    !headHtml({ path: [{ label: 'All' }], shows: shows.slice(0, 1) }).includes('data-show'),
    'one lens is no choice',
  );
  assert.ok(!headHtml({ path: [{ label: 'All' }] }).includes('lq-back'), 'nothing is over the whole');
  backTo(() => ({ label: 'Ship', href: '#/home/campaign/c1' }));
  try {
    assert.match(
      headHtml({ path: [{ label: 'Campaigns', href: '#/x' }, { label: 'Ship' }] }),
      /href="#\/home\/campaign\/c1" data-back/,
    );
  } finally {
    backTo(() => null);
  }
});
