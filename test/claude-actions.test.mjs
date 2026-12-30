// The Claude actions every page shares (web/claude.mjs): the state of an item, its assertive label and prompt, the box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeHref, boxPrompt, claudeState, claudeAction, campaignSuggestions, claudeButton } from '../web/claude.mjs';

test('a link opens Claude Code with the prompt', () => {
  assert.equal(claudeHref('/claudeql:why a & b'), 'claude://code/new?q=%2Fclaudeql%3Awhy%20a%20%26%20b');
});

test('the box sends the prefix and the sentence, or the prefix alone', () => {
  assert.equal(boxPrompt('/claudeql:campaign', '  ask why   deploy fails '), '/claudeql:campaign ask why deploy fails');
  assert.equal(boxPrompt('/claudeql:campaign ', ''), '/claudeql:campaign');
  assert.equal(boxPrompt('', 'hello'), 'hello');
  assert.equal(boxPrompt(null, null), '');
});

test('the state of an item', () => {
  assert.equal(claudeState({ unit: 'usd', value: 120, before: 100 }), 'rising');
  assert.equal(claudeState({ unit: 'usd', value: 100.5, before: 100 }), 'flat', 'under 10% is flat');
});

test('the floors and the other states', () => {
  assert.equal(claudeState({ unit: 'usd', value: 1.4, before: 1 }), 'flat', '$0.40 is under the $1 floor');
  assert.equal(claudeState({ unit: 'calls', value: 15, before: 10 }), 'flat', '5 calls is under the 10-call floor');
  assert.equal(claudeState({ unit: 'calls', value: 40, before: 10 }), 'rising');
  assert.equal(claudeState({ unit: 'usd', value: 50, before: 100 }), 'falling');
  assert.equal(claudeState({ unit: 'usd', value: 5, before: 0 }), 'new');
  assert.equal(claudeState({ unit: 'usd', value: 0, before: 0 }), 'idle');
  assert.equal(
    claudeState({ unit: 'usd', value: 5, before: 0, extra: { errors: { now: 2, before: 0 } } }),
    'failing',
    'failing wins',
  );
  assert.equal(claudeState({ kind: 'routine', value: 0, before: 3, alert: true, state: 'stopped' }), 'failing');
});

test('a cost that rose asks why it is expensive, and offers to cut it', () => {
  const a = claudeAction(
    { kind: 'project', name: 'api-gateway', unit: 'usd', value: 20116.4, before: 459 },
    { days: 30 },
  );
  assert.equal(a.label, 'Why is it expensive?');
  assert.equal(
    a.prompt,
    '/claudeql:why The project "api-gateway" cost $20,116.40 in the last 30 days, against $459.00 in the 30 days before. What drives the rise, by skill and model, and what should I change first?',
  );
  assert.equal(a.alt.label, 'Cut this cost');
  assert.match(a.alt.prompt, /^\/claudeql:why The project "api-gateway" cost .* List the 3 biggest ways to cut it/);
});

test('a routine runs by itself: the question is what its runs bring, with how often it runs and since when', () => {
  const it = { kind: 'routine', name: 'nightly-review', unit: 'usd', value: 1213.82, before: 401.62 };
  const a = claudeAction({ ...it, fact: 'Every hour since 26 Nov, was 8 times a day' }, { days: 30 });
  assert.equal(a.label, 'What do its runs bring?');
  assert.equal(
    a.prompt,
    '/claudeql:why The routine "nightly-review" cost $1,213.82 in the last 30 days, against $401.62 in the 30 days before. Every hour since 26 Nov, was 8 times a day. What did its runs bring, and how often does it need to run? Say what running it less often, or only when there is something new, saves in dollars.',
  );
  // It was cut: the sum of 30 days is still more than the one before, which is no rise to explain.
  const cut = claudeAction({ ...it, value: 651, fact: 'Once a day since 11 Dec, was every hour', cut: true });
  assert.equal(cut.label, 'Keep it down');
  assert.match(
    cut.prompt,
    /cost \$651\.00 in the last 30 days\. Once a day since 11 Dec, was every hour\. What made it fall/,
  );
  assert.doesNotMatch(cut.prompt, /against/);
  assert.equal(claudeAction({ ...it, errors: { now: 3 }, cut: true }).label, 'Fix what fails');
});

test('a person is never what drives a cost', () => {
  for (const kind of ['workspace', 'project', 'skill', 'server', 'model', 'routine'])
    for (const unit of ['usd', 'calls'])
      for (const [value, before] of [
        [300, 100],
        [100, 300],
        [100, 100],
        [300, 0],
      ])
        assert.doesNotMatch(claudeAction({ kind, name: 'x', unit, value, before }).prompt, /person|\bwho\b/i, kind);
});

test('the labels by state', () => {
  const lab = (it) => claudeAction(it).label;
  assert.equal(
    lab({ kind: 'routine', name: 'nightly', unit: 'usd', value: 4, before: 4, extra: { errors: { now: 6 } } }),
    'Fix what fails',
  );
  assert.equal(lab({ kind: 'skill', name: 'x', unit: 'usd', value: 100, before: 100 }), 'Find savings');
  assert.equal(lab({ kind: 'skill', name: 'x', unit: 'usd', value: 40, before: 100 }), 'Keep it down');
  assert.equal(lab({ kind: 'skill', name: 'x', unit: 'usd', value: 40, before: 0 }), 'Is it worth it?');
  assert.equal(lab({ kind: 'server', name: 'linear', unit: 'calls', value: 400, before: 100 }), 'Why so many calls?');
  assert.equal(lab({ kind: 'server', name: 'linear', unit: 'calls', value: 400, before: 0 }), 'What uses it?');
  assert.equal(lab({ kind: 'skill', name: 'x', unit: 'usd', value: 0, before: 0 }), 'Ask Claude');
});

test('a failing item names what fails, and the workspace says my workspace', () => {
  assert.equal(
    claudeAction(
      { kind: 'routine', name: 'nightly-report', unit: 'usd', value: 3, before: 3, extra: { errors: { now: 1 } } },
      { days: 7 },
    ).prompt,
    '/claudeql:why The routine "nightly-report" failed 1 tool call in the last 7 days. Find the cause from its sessions and help me fix it.',
  );
  assert.match(
    claudeAction({ kind: 'routine', name: 'r', alert: true, state: 'off', value: 0, before: 0 }).prompt,
    /runs but sends nothing/,
  );
  assert.match(
    claudeAction({ kind: 'workspace', name: 'Acme', unit: 'usd', value: 200, before: 100 }).prompt,
    /^\/claudeql:why My workspace cost \$200\.00/,
  );
  assert.match(
    claudeAction({ kind: 'server', name: 'linear', unit: 'calls', value: 400, before: 100 }).prompt,
    /had 400 calls in the last 30 days, against 100 calls/,
  );
});

test('campaign suggestions come from the workspace, failing first, watched left out', () => {
  const d = {
    skills: [
      { name: 'team:ship-change', value: 300, before: 100 },
      { name: 'evals', value: 400, before: 400 },
    ],
    servers: [
      { name: 'linear', value: 900, before: 800 },
      { name: 'notion', value: 100, errors: 4 },
    ],
    projects: [{ name: 'api-gateway', value: 2000, before: 100 }],
  };
  const s = campaignSuggestions(d);
  assert.deepEqual(
    s.map((x) => x.text),
    [
      'Ask agents why "notion" fails, after each task that used it',
      'Measure tokens and time on every "evals" task',
      'Ask agents when the "linear" server did not give them what they needed',
    ],
  );
  const w = campaignSuggestions(d, { watched: ['NOTION', 'evals'], max: 4 });
  assert.deepEqual(
    w.map((x) => x.name),
    ['team:ship-change', 'linear', 'api-gateway'],
  );
  assert.equal(w[0].text, 'Find out why "team:ship-change" costs more than before');
  assert.match(w[2].text, /^Ask agents in "api-gateway" if/);
  assert.deepEqual(campaignSuggestions({}), []);
});

test('the button and the box are escaped links and forms', () => {
  const b = claudeButton({ label: 'Why is it <b>?', prompt: '/claudeql:why "x"', size: 'sm' });
  assert.match(
    b,
    /^<a class="cq-btn cq-primary cq-sm" href="claude:\/\/code\/new\?q=%2Fclaudeql%3Awhy%20%22x%22" title="\/claudeql:why &quot;x&quot;">/,
  );
  assert.match(b, /Why is it &lt;b&gt;\?/);
  assert.equal(claudeButton({ label: '', prompt: 'x' }), '');
  assert.ok(!/style=/.test(b), 'no inline style');
});
