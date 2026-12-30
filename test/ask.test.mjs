// The Claude line says what will happen before one presses Enter: shown here, a view or a campaign made in Claude Code, or a
// question for it. And the frame and header around it: the saved views in the sidebar, the Show control, the path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webSource } from './source.mjs';
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { understand } = await import('../web/ask.mjs');
const { frameHtml } = await import('../web/frame.mjs');
const { headHtml, showHtml } = await import('../web/surfaces.mjs');

const ctx = {
  about: 'api-gateway',
  context: 'About api-gateway: $20 now, $10 before',
  shows: [
    { id: 'cost', label: 'Cost', off: '', href: '#/c' },
    { id: 'failures', label: 'Failures', off: '', href: '#/f' },
    { id: 'answers', label: "Agents' answers", off: 'No answers yet', href: '#/a' },
  ],
  places: [
    { text: 'api-gateway', href: '#/home/project/api-gateway', sub: 'Project' },
    { text: 'ship-change', keys: ['team:ship-change'], href: '#/home/skill/team%3Aship-change', sub: 'Skill' },
    { text: 'Overview', href: '#/board/b1', sub: 'View' },
  ],
};
const first = (t, c = ctx) => understand(t, c)[0];

test('a sentence: shown here when the data has it, else Claude Code, and Claude can always be asked', () => {
  assert.deepEqual(understand('   ', ctx), []);
  assert.deepEqual(
    [first('what changed?').kind, first('what changed?').href],
    ['here', '#/c'],
    'what came on top stands where the cost is',
  );
  assert.equal(first('what fails').href, '#/f');
  assert.equal(first('ship-change').href, '#/home/skill/team%3Aship-change');
  assert.equal(first('ship').href, '#/home/skill/team%3Aship-change', 'the start of a name is enough');
  assert.equal(first('overv').href, '#/board/b1');
  assert.ok(
    !understand('what did agents say', ctx).some((o) => o.href === '#/a'),
    'a choice with nothing to show is not offered',
  );
  assert.equal(first('invite').href, '#/team?invite=1');
  assert.ok(
    !understand('invite', { ...ctx, closed: ['#/team?invite=1'] }).some((o) => o.href),
    'an address that is not for this person is not offered',
  );
  for (const t of [
    'what changed?',
    'ship-change',
    'zzz',
    'why is it so expensive',
    'make a dashboard of cost',
    'ask agents why deploys fail',
  ]) {
    const all = understand(t, ctx);
    assert.ok(
      all.some((o) => o.kind === 'claude' && o.prompt.includes(t)),
      `${t}: Claude can be asked`,
    );
    assert.ok(all.length <= 4);
    for (const o of all) assert.ok(o.label && o.note && (o.href || o.prompt.startsWith('/claudeql:')), t);
  }
});

test('a question names its list; the page one is on is never the answer', () => {
  const c = {
    ...ctx,
    about: 'your usage',
    at: '#/home/usage?days=30',
    shows: ctx.shows.map((s) => (s.id === 'cost' ? { ...s, on: true, href: '#/home/usage?days=30' } : s)),
  };
  assert.deepEqual(
    [first('which skill costs most?', c).label, first('which skill costs most?', c).href],
    ['Skills, by cost', '#/home/skills'],
  );
  assert.equal(first('which model costs the most', c).href, '#/home/models');
  assert.equal(first('which skill fails most?', c).href, '#/home/skills?show=failures');
  assert.equal(first('who spent the most?', c).href, '#/home/usage?show=people');
  assert.equal(first('which model fails most?', c).kind, 'claude', 'failures are not counted per model');
  assert.equal(first('which project costs most?', c).kind, 'claude', 'it is on the screen already');
  assert.equal(first('what costs most?', c).kind, 'claude');
  assert.equal(
    first('which skill costs most?', { ...c, about: 'api-gateway', at: '#/home/project/api-gateway?days=7' }).href,
    '#/home/project/api-gateway/skills',
  );
});

test('page names open pages, and an ordinary word is not the skill or the campaign called that', () => {
  const c = {
    about: 'your usage',
    at: '#/home',
    places: [
      { text: 'campaign', keys: ['claudeql:campaign'], href: '#/s/campaign', sub: 'Skill' },
      { text: 'why', href: '#/s/why', sub: 'Skill' },
      { text: 'Cost', href: '#/c/cost', sub: 'Campaign' },
      { text: 'bb-sessions-web', href: '#/p/bb', sub: 'Project' },
      { text: 'evals', href: '#/s/evals', sub: 'Skill' },
    ],
  };
  assert.equal(first('new campaign', c).href, '#/new');
  for (const [t, href] of [
    ['sessions', '#/sessions'],
    ['settings', '#/settings'],
    ['sett', '#/settings'],
    ['team', '#/home/team'],
    ['routines', '#/home/routines'],
    ['open my views', '#/home/views'],
    ['invite', '#/team?invite=1'],
  ])
    assert.equal(first(t, c).href, href, t);
  assert.deepEqual(
    understand('why did evals cost so much last week?', c).map((o) => o.label),
    ['Ask Claude', 'evals'],
  );
  assert.deepEqual(
    understand('why is it slow?', c).map((o) => o.label),
    ['Ask Claude'],
  );
  assert.ok(
    understand('why', c).some((o) => o.href === '#/s/why'),
    'a sentence that is only its name means it',
  );
  assert.ok(understand('cost', c).some((o) => o.href === '#/c/cost'));
});

test('a reason goes to Claude with what the page shows; making a view or a campaign goes to its own command', () => {
  const why = first('why is it so expensive?');
  assert.deepEqual([why.kind, why.note], ['claude', 'Opens Claude Code']);
  assert.match(why.prompt, /^\/claudeql:why why is it so expensive\? \(About api-gateway: \$20 now/);
  assert.match(first('make a dashboard of what skills cost').prompt, /^\/claudeql:board make a dashboard/);
  assert.match(first('ask the agents what slows them down').prompt, /^\/claudeql:campaign /);
  assert.match(first('watch the deploy skill').prompt, /^\/claudeql:campaign /);
});

test('the frame: a tree, a page, a note and the Claude line, each once, and every control says what it does', () => {
  const f = frameHtml({ workspace: '<Acme>', icon: () => '', account: '<i id="me"></i>', keyName: 'Ctrl' });
  for (const id of ['stage', 'side', 'tree', 'setup-slot', 'main', 'note', 'ask', 'fold', 'menu', 'nav-scrim'])
    assert.equal(f.split(`id="${id}"`).length, 2, id);
  assert.equal(f.match(/aria-controls="side"/g).length, 2, 'the button that folds it and the one that brings it back');
  for (const b of f.match(/<button[^>]*>|<a class="ib"[^>]*>/g)) assert.match(b, /aria-label="[^"]+"/);
  assert.match(f, /<aside id="note" aria-label="Note" inert>/, 'closed until a node is open');
  assert.ok(f.includes('<i id="me"></i>') && f.includes('href="#/settings"') && f.includes('data-palette'));
  assert.ok(!f.includes('<Acme>'));
  assert.ok(!/ style=/.test(f), 'the content policy allows no inline style');
});

test('the header and the Show control: one title, a reason on what is off, nothing unescaped', () => {
  const html = headHtml({
    path: [
      { label: 'Home', href: '#/home' },
      { label: '<i>x', full: 'full <i>' },
    ],
    figure: { text: '$20', exact: '$20.01', change: { text: '+$19' }, was: 'was $1' },
    says: 'What it costs',
    facts: ['3 h active'],
    noteHtml: '<em>n</em>',
  });
  assert.equal(html.match(/<h1/g).length, 1);
  assert.match(
    html,
    /<h1 tabindex="-1" title="full &#60;i&#62;">&#60;i&#62;x<\/h1>|<h1 tabindex="-1" title="full &lt;i&gt;">&lt;i&gt;x<\/h1>/,
  );
  assert.match(html, /<nav aria-label="Where you are"><ol><li><a href="#\/home"/);
  assert.match(html, /<span class="lq-chg num">\+\$19<\/span><span class="lq-was num">was \$1<\/span>/);
  assert.doesNotMatch(html, /role="button"/, 'a link that is called a button must work with Space; this one is a link');
  assert.match(html, /lq-facts"> · 3 h active/);
  assert.match(
    headHtml({ path: [{ label: 'x' }], figure: { text: '$1' }, noteHtml: '<em>n</em>' }),
    /<div class="lq-side"><em>n<\/em><\/div>/,
    'with no line under the figure the note stands beside it',
  );
  const show = showHtml([
    { id: 'cost', label: 'Cost', href: '#/c', on: true, off: '' },
    { id: 'people', label: 'People', href: '#/p', on: false, off: 'Not counted per skill' },
  ]);
  assert.match(show, /data-show="cost" aria-current="true"/);
  assert.match(show, /aria-disabled="true" title="Not counted per skill"/);
  assert.match(show, /<option value="#\/p" disabled>/);
  assert.equal(showHtml([]), '');
});

test('on New view every sentence makes the view; on a view a sentence that changes it says so', () => {
  const made = first('cost of each project', { ...ctx, make: 'board' });
  assert.deepEqual(
    [made.kind, made.label, made.prompt],
    ['claude', 'Make this view with Claude', '/claudeql:board cost of each project'],
  );
  const on = { ...ctx, view: { id: 'b_1', name: 'Overview' } };
  for (const t of ['add a card with failures per day', 'remove the last card', 'rename this view to Costs']) {
    assert.equal(first(t, on).label, 'Change this view with Claude', t);
    assert.ok(
      first(t, on).prompt.startsWith('/claudeql:board Change the view "Overview" (id b_1)') &&
        first(t, on).prompt.includes(t),
    );
  }
  assert.notEqual(first('make a new view of failures', on).label, 'Change this view with Claude');
  assert.notEqual(first('ask agents why deploys fail', on).label, 'Change this view with Claude');
});

test('a press on what the line shows does not take the focus from its field: Safari gives a link none, and it would be hidden before the click', () => {
  // mousedown, not pointerdown: with a finger, WebKit moves the focus whatever became of the pointerdown.
  assert.match(
    webSource('ask.mjs'),
    /for \(const el of \[panel, chips\]\) el\.addEventListener\('mousedown', \(e\) => e\.preventDefault\(\)\);/,
  );
});
