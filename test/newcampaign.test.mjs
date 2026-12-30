import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASKS,
  KINDS,
  newHref,
  askAgentsHref,
  parseNew,
  parentOf,
  nameOf,
  nameFrom,
  newForm,
  targetOf,
  setTarget,
  whenIdOf,
  setWhen,
  thingsOf,
  findThings,
  trackDepth,
  stepsBack,
  namedIn,
  paceQuery,
  untilWords,
  waitWords,
} from '../web/newcampaign.mjs';
import { PRESETS, METRICS, WHENS, sharedBase } from '../web/presets.mjs';
import { agentOff, bindClaudeBoxes } from '../web/claude.mjs';
import { flat, webSource } from './source.mjs';

const page = webSource('newcampaign.mjs') + webSource('newcampaign-page.mjs');

test('new campaign: every step has its own address, and every old link still opens', () => {
  assert.equal(parseNew('#/new').step, 'ask');
  assert.equal(parseNew('#/new?ask=fails').step, 'about');
  assert.equal(parseNew('#/new?ask=skill').step, 'about');
  assert.equal(parseNew('#/new?start=all').step, 'all');
  assert.equal(parseNew('#/new?ask=nope').step, 'ask');
  assert.equal(parseNew('#/new?from=nope').step, 'ask');
  const old = parseNew('#/new?from=skill&v=team%3Aship-change');
  assert.deepEqual([old.step, old.from, old.v, old.edit], ['review', 'skill', 'team:ship-change', false]);
  // URLSearchParams writes a space as +: the item pages link that way.
  assert.equal(parseNew(`#/new?${new URLSearchParams({ from: 'project', v: 'my app & co' })}`).v, 'my app & co');
  for (const p of PRESETS) assert.equal(parseNew(`#/new?from=${p.id}`).step, 'review', p.id);
  const at = newHref({ ask: 'fails', from: 'skill', v: 'a b&c' });
  assert.equal(parseNew(at).via, at);
  assert.equal(parseNew(`${at}&edit=1`).via, at);
  assert.equal(parseNew(`${at}&edit=1`).edit, true);
});

test('new campaign: a page opened straight on a step has a step before it', () => {
  assert.equal(parentOf('#/new'), '#/campaigns');
  assert.equal(parentOf('#/new?ask=fails'), '#/new');
  assert.equal(parentOf('#/new?ask=skill'), '#/new?start=all');
  assert.equal(parentOf('#/new?start=all'), '#/new');
  assert.equal(parentOf('#/new?ask=fails&from=skill&v=x'), '#/new?ask=fails');
  assert.equal(parentOf('#/new?from=skill&v=x'), '#/new');
  assert.equal(parentOf('#/new?from=skill&v=x&edit=1'), '#/new?from=skill&v=x');
});

test('new campaign: the four answers ask short questions and record known measures', () => {
  assert.equal(ASKS.length, 4);
  for (const a of ASKS) {
    for (const x of [...a.items(true), ...a.items(false)]) {
      if (x.type === 'question') {
        assert.ok(x.text.length <= 160, x.text);
        assert.match(x.text, /\?$/);
      } else assert.ok(METRICS[x.metric], x.metric);
      assert.ok(
        WHENS.some((w) => w.id === x.when),
        x.when,
      );
    }
  }
  // About everything, the costly and slow answers ask only after the tasks that matter.
  for (const id of ['fails', 'cost', 'slow'])
    assert.ok(
      ASKS.find((a) => a.id === id)
        .items(true)
        .filter((x) => x.type === 'question')
        .every((x) => x.when !== 'always'),
      id,
    );
});

test('new campaign: names are plain, without a plugin, and fit', () => {
  assert.equal(nameOf({ ask: 'fails', from: 'skill', v: 'team:ship-change' }), 'Why ship-change fails');
  assert.equal(nameOf({ from: 'skill', v: 'team:ship-change' }), 'ship-change skill');
  assert.equal(nameOf({ ask: 'cost', from: 'every' }), 'What costs the most');
  for (const a of ASKS)
    for (const [k] of KINDS) {
      const n = nameOf({ ask: a.id, from: k, v: 'x'.repeat(90) });
      assert.ok(n.length <= 40 && n.includes('…'), n);
    }
});

test('new campaign: a draft watches what was picked, and blank starts with one empty question', () => {
  const F = newForm({ ask: 'fails', from: 'skill', v: 'team:ship-change' });
  assert.deepEqual(targetOf(F.items), { f: 'skill', v: 'team:ship-change' });
  assert.deepEqual(F.targets, { everyone: true, teams: [], people: [] });
  assert.equal(whenIdOf(F.items[0], sharedBase(F.items)), 'errors');
  assert.deepEqual(targetOf(newForm({ ask: 'slow', from: 'every' }).items), { f: '', v: '' });
  const blank = newForm({ from: 'blank' });
  assert.equal(blank.items.length, 1);
  assert.equal(blank.items[0].text, '');
  for (const p of PRESETS) assert.ok(newForm({ from: p.id }).items.length, p.id);
});

test('from a number to asking about it: the review of one thing in one project, with questions about its cost', () => {
  const at = askAgentsHref({ kind: 'skill', name: 'team:fix-flaky-tests', project: 'checkout' });
  assert.equal(at, '#/new?ask=cost&from=skill&v=team%3Afix-flaky-tests&in=checkout');
  const p = parseNew(at);
  assert.deepEqual(
    [p.step, p.ask, p.from, p.v, p.in, p.via],
    ['review', 'cost', 'skill', 'team:fix-flaky-tests', 'checkout', at],
  );
  const F = newForm(p);
  assert.deepEqual(targetOf(F.items), { f: 'skill', v: 'team:fix-flaky-tests', in: 'checkout' });
  assert.equal(F.name, 'What fix-flaky-tests costs in checkout');
  const asked = F.items.filter((x) => x.type === 'question');
  assert.match(asked[0].text, /used the most tokens in this task, and was it needed\?$/);
  assert.ok(asked.every((x) => whenIdOf(x, sharedBase(F.items)) === 'always'));
  assert.ok(asked.find((x) => x.kind === 'text').problems, 'what it names comes back beside the number');
  // A routine is first asked if it had anything to do.
  const R = newForm(parseNew(askAgentsHref({ kind: 'routine', name: 'nightly-review', project: 'checkout' })));
  assert.deepEqual(
    R.items.filter((x) => x.type === 'question').map((x) => x.text),
    ['Did this run have anything new to do?', 'What used the most tokens in this run, and was it needed?'],
  );
  assert.deepEqual(targetOf(newForm(parseNew(askAgentsHref({ kind: 'project', name: 'api', project: 'web' }))).items), {
    f: 'project',
    v: 'api',
  });
  assert.deepEqual(targetOf(newForm(parseNew(askAgentsHref({ kind: 'server', name: 'linear' }))).items), {
    f: 'mcp',
    v: 'linear',
  });
  for (const x of [undefined, {}, { kind: 'person', name: 'sara' }, { kind: 'skill' }])
    assert.equal(askAgentsHref(x), '#/new?ask=cost&from=every');
});

test('a new campaign says when it will be over and what it will cost, from what is known here', () => {
  // 40 tasks in 30 days: 20 answers take 15 days. Not measured yet, a task costs about 5 cents to ask.
  assert.equal(untilWords({ goal: 20, tasks: 40 }), 'about 2 weeks, about $1');
  assert.equal(untilWords({ goal: 20, tasks: 40, cost: 0.021 }), 'about 2 weeks, about $0.42');
  assert.equal(untilWords({ goal: 200, tasks: 60, cost: 0.06 }), 'about 3 months, about $12');
  assert.equal(untilWords({ goal: 20, tasks: 40, asks: false }), 'about 2 weeks', 'a measure costs nothing');
  assert.equal(untilWords({ goal: 20, tasks: 0 }), 'about $1', 'nothing came up in 30 days: no date is invented');
  assert.equal(untilWords({ goal: null, tasks: 40 }), '', 'until you turn it off');
  assert.deepEqual(
    [1200, 500, 200, 60, 12, 1].map((n) => waitWords(20, n)),
    ['less than a day', 'about a day', 'about 3 days', 'about 10 days', 'about 7 weeks', 'more than a year'],
  );
  // One that is made in one press has a goal too, and "Change first" keeps it.
  const made = webSource('campaign-deploy.mjs');
  assert.match(made, /base: null,\s+goal: GOAL,/);
  assert.match(made, /targets: t,\s+goal,/);
  assert.equal(newForm({ from: 'blank' }).goal, 20);
});

test('both forms ask alike how often a campaign would have come up, and say no time where nobody knows', () => {
  const everyone = { everyone: true, teams: [], people: [] };
  const about = (more) => [{ f: 'skill', v: 'review-pr' }, { f: 'project', v: 'checkout' }, ...more];
  const items = (...more) => [
    { type: 'question', text: 'Why?', kind: 'text', conditions: about(more) },
    { type: 'measure', metric: 'tokens', conditions: about([]) },
  ];
  assert.equal(paceQuery({ items: items(), targets: everyone }), 'f=skill&v=review-pr&in=checkout&asks=1');
  assert.equal(
    paceQuery({ items: items(), targets: { everyone: false, teams: ['t1'], people: ['u1', 'u2'] } }),
    'f=skill&v=review-pr&in=checkout&teams=t1&people=u1%2Cu2&asks=1',
  );
  assert.equal(paceQuery({ items: items({ f: 'errors', v: 1 }), targets: everyone }), null, 'how often it fails');
  const form = flat(webSource('campaign-form.mjs'));
  assert.match(form, /const q = paceQuery\(F\);/);
  // The full form of the same draft says its headings in the words of the short one.
  for (const word of ['Agents are asked', 'Also recorded', 'When', 'Who', 'Until']) {
    assert.ok(page.includes(`<dt>${word}</dt>`), word);
    assert.match(form, new RegExp(`(part\\('|<label[^>]*>)${word}`), word);
  }
});

test('a question that names a skill, a routine or a project is about it, and says so', () => {
  const d = {
    skill: ['team:fix-flaky-tests', 'tools:deploy', 'team:review', 'fix-flaky'],
    routine: ['nightly-review'],
    mcp: ['linear'],
    project: ['checkout', 'mobile-app', 'web'],
  };
  const about = (text) => namedIn(text, d);
  assert.deepEqual(about('Why does fix-flaky-tests cost so much in checkout?'), {
    f: 'skill',
    v: 'team:fix-flaky-tests',
    in: 'checkout',
  });
  assert.deepEqual(about('Did nightly-review find anything new?'), { f: 'routine', v: 'nightly-review' });
  assert.deepEqual(about('What slows you down in mobile-app?'), { f: 'project', v: 'mobile-app' });
  assert.deepEqual(about('Is the Linear server worth its context?'), { f: 'mcp', v: 'linear' });
  assert.deepEqual(about('Why does the deploy skill fail?'), { f: 'skill', v: 'tools:deploy' });
  // A name that is also a plain word names nothing unless the sentence says what it is.
  for (const text of [
    'Why do our deploys fail?',
    'Did you deploy?',
    'Did the review help?',
    'Was the web search useful?',
    '',
  ])
    assert.equal(about(text), null, text);
  assert.deepEqual(about('Did the tests pass in web?'), { f: 'project', v: 'web' });
  assert.equal(namedIn('Why does fix-flaky-tests fail?'), null, 'no name is known');
});

test('new campaign: one thing in one project is still one thing, and either can be changed', () => {
  const F = newForm({ ask: 'cost', from: 'skill', v: 'a:b', in: 'checkout' });
  setTarget(F.items, 'skill', 'a:b', 'web');
  assert.deepEqual(targetOf(F.items), { f: 'skill', v: 'a:b', in: 'web' });
  setTarget(F.items, 'skill', 'a:b');
  assert.deepEqual(targetOf(F.items), { f: 'skill', v: 'a:b' });
  setTarget(F.items, 'skill', 'a:b', 'web');
  setTarget(F.items, 'project', 'api', 'web');
  assert.deepEqual(targetOf(F.items), { f: 'project', v: 'api' });
  assert.equal(
    nameOf({ ask: 'cost', from: 'skill', v: 'x'.repeat(30), in: 'checkout' }),
    nameOf({ ask: 'cost', from: 'skill', v: 'x'.repeat(30) }),
  );
});

test('new campaign: a question typed on the first page can be set up without Claude, and is asked the way it sounds', () => {
  const [why] = newForm({ from: 'blank', text: 'Why do our deploys fail?' }).items;
  assert.deepEqual([why.text, why.kind, why.problems], ['Why do our deploys fail?', 'text', true]);
  const [did] = newForm({ from: 'blank', text: 'Would a cheaper model have done this task as well?' }).items;
  assert.deepEqual([did.kind, did.good, did.problems], ['yes_no', 'yes', false]);
  // The way there stands in the box, beside the button that opens Claude.
  assert.match(page, /Set it up with Claude<\/span>[^<]*<\/button><a class="nc-quiet" id="nc-own" href=/);
});

test('new campaign: a campaign without a name takes its question, cut after a whole word', () => {
  assert.equal(nameFrom('Did it work?'), 'Did it work?');
  assert.equal(nameFrom('Would a cheaper model have done this task as well?'), 'Would a cheaper model have done this…');
  for (const t of ['x'.repeat(41), `${'x'.repeat(40)} y`, `${'x'.repeat(39)} yy`, 'word '.repeat(9).trim()]) {
    assert.ok(nameFrom(t).length <= 40, t);
    assert.match(nameFrom(t), /\S…$/, t);
  }
});

test('new campaign: changing what it is about, or when one is asked, leaves the rest alone', () => {
  const F = newForm({ ask: 'fails', from: 'skill', v: 'a:b' });
  setTarget(F.items, 'project', 'api');
  assert.deepEqual(targetOf(F.items), { f: 'project', v: 'api' });
  assert.equal(whenIdOf(F.items[0], sharedBase(F.items)), 'errors');
  setWhen(F.items[0], 'always', sharedBase(F.items));
  assert.equal(whenIdOf(F.items[0], sharedBase(F.items)), 'always');
  assert.deepEqual(targetOf(F.items), { f: 'project', v: 'api' });
  setTarget(F.items, '');
  assert.deepEqual(targetOf(F.items), { f: '', v: '' });
});

test('new campaign: the list mixes the kinds, most used first, and tells two short names apart', () => {
  const things = thingsOf({ skill: ['a:deploy', 'b:deploy', 'a:deploy', '_tmp'], mcp: ['linear'], project: ['api'] });
  assert.deepEqual(
    things.slice(0, 3).map((x) => x.kind),
    ['skill', 'project', 'mcp'],
  );
  assert.deepEqual(
    things.filter((x) => x.label === 'deploy').map((x) => x.hint),
    ['a', 'b'],
  );
  assert.ok(!findThings(things, '').some((x) => x.name === '_tmp'));
  assert.ok(findThings(things, '_tmp').some((x) => x.name === '_tmp'));
  const s = thingsOf({ skill: ['re-ship', 'ownership', 'ship-change'] });
  assert.deepEqual(
    findThings(s, 'ship').map((x) => x.name),
    ['ship-change', 're-ship', 'ownership'],
  );
  assert.deepEqual(findThings(s, 'zzz'), []);
});

test('new campaign: Back treats the pages of one draft as one step', () => {
  const r = '#/new?ask=fails&from=skill&v=x';
  assert.equal(stepsBack(['#/campaigns', '#/new'], 1), 1);
  assert.equal(stepsBack(['#/new', '#/new?ask=fails', r], 2), 1);
  assert.equal(stepsBack(['#/new?ask=fails', r, `${r}&edit=1`], 2), 1);
  assert.equal(stepsBack(['#/new?ask=fails', r, `${r}&edit=1`, '#/add/new', `${r}&edit=1`], 4), 3);
  assert.equal(stepsBack(['#/new?ask=fails', r, '#/c/c_1', r], 3), 3, 'after an Undo');
  assert.equal(stepsBack([undefined, r], 1), 1, 'before a reload');
});

test('new campaign: the history is numbered, going back and forward included', () => {
  const on = {};
  const win = {
    location: { hash: '#/new' },
    history: {
      state: null,
      replaceState(s) {
        this.state = s;
      },
    },
    addEventListener: (k, f) => {
      on[k] = f;
    },
  };
  trackDepth(win);
  assert.equal(win.history.state.nc, 0);
  win.history.state = null;
  win.location.hash = '#/new?ask=fails';
  on.hashchange();
  assert.equal(win.history.state.nc, 1);
  win.history.state = { nc: 0 };
  win.location.hash = '#/new';
  on.hashchange();
  win.history.state = null;
  win.location.hash = '#/new?ask=cost';
  on.hashchange();
  assert.equal(win.history.state.nc, 1);
});

test('new campaign: the page has no inline style, loads its own files, and shows every ready-made start', () => {
  assert.doesNotMatch(page, /\sstyle="/);
  assert.match(readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), /css\/newcampaign\.css/);
  assert.match(webSource('app.js'), /from '\.\/newcampaign\.mjs'/);
  const css = readFileSync(new URL('../web/css/newcampaign.css', import.meta.url), 'utf8');
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b(?![^{]*\{)/i, 'colors come from the tokens');
  for (const id of ['skill', 'mcp', 'project', 'routine', 'model', 'every', 'blank'])
    assert.ok(
      PRESETS.some((p) => p.id === id),
      id,
    );
});

test('Claude boxes read a text area as well as a field', () => {
  assert.equal(typeof bindClaudeBoxes, 'function');
  assert.match(String(bindClaudeBoxes), /input, textarea/);
});

test('while no computer has agent access nothing opens and nothing waits: the page says where to turn it on', async () => {
  // Off as it was read a moment ago is read anew; what is on is not, and what did not come stops nobody.
  const read = [];
  const from = (old, now) => (fresh) => (read.push(fresh), Promise.resolve(fresh ? now : old));
  const [on, off] = [true, false].map((agent) => ({ steps: { agent } }));
  assert.deepEqual([await agentOff(from(off, off)), await agentOff(from(off, on))], [true, false]);
  assert.deepEqual([await agentOff(from(on, off)), await agentOff(from(null, off))], [false, false]);
  assert.deepEqual(read, [false, true, false, true, false, false]);
  const sent = async (may) => {
    const did = [];
    let submit;
    const form = {
      dataset: { cqPrefix: '/claudeql:campaign' },
      addEventListener: (_, fn) => (submit = fn),
      querySelector: () => ({ value: 'Why do my tests fail?' }),
      querySelectorAll: () => [],
    };
    bindClaudeBoxes(
      { querySelectorAll: () => [form] },
      { may, open: () => did.push('open'), onOpen: () => did.push('wait') },
    );
    await submit({ preventDefault() {} });
    return did;
  };
  assert.deepEqual(await sent(async () => false), []);
  assert.deepEqual(await sent(async () => true), ['open', 'wait']);
  assert.match(
    webSource('newcampaign-page.mjs'),
    /Claude cannot use team data[^`]*href="#\/settings\/machines">Turn it on/,
  );
  assert.match(flat(webSource('campaign-list.mjs')), /may: async \(\) => !\(await off\(\)\)/);
  // The Ask line and Analyze ask the same before they open anything.
  const ask = flat(webSource('shell.mjs')).match(/function openAsk\(href\) \{.*?openClaude\(href\)/)[0];
  assert.match(ask, /await stopped\(\)/);
  assert.match(flat(webSource('campaign-page.mjs')), /await stopped\(\)\)\) return; openClaude\(href\); wait\.start/);
});

test('on a phone the bar of a new campaign stands at the bottom, and what one opens comes into view above it', () => {
  const css = readFileSync(new URL('../web/css/newcampaign.css', import.meta.url), 'utf8');
  assert.match(css, /\.nc-acts \{ position: fixed; inset: auto 0 0;[^}]*env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.content:has\(\.nc-acts\) \{ scroll-padding-bottom: /);
  const code = webSource('newcampaign-page.mjs');
  assert.match(code, /if \(who\) \$\(root, '#nc-whos'\)\.scrollIntoView\(\{ block: 'nearest' \}\)/);
});
