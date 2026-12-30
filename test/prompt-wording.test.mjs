import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeAction } from '../web/claude.mjs';
import { figures, topWords } from '../web/actions.mjs';

test('a prompt says "nothing before" instead of "against $0.00", and a row with nothing before reads (new)', () => {
  const a = claudeAction({ kind: 'skill', name: 'deploy', unit: 'usd', value: 120, before: 0 }, { days: 30 });
  assert.equal(a.label, 'Is it worth it?');
  assert.doesNotMatch(a.prompt, /\$0\.00|It is new/);
  assert.match(a.prompt, /\$120\.00 in the last 30 days, and nothing in the 30 days before\. What is it used for/);
  assert.equal(figures(5, 0), '$5.00 in the last 30 days, and nothing in the 30 days before');
  assert.equal(figures(5, null), '$5.00 in the last 30 days');
  assert.equal(topWords([{ text: 'a', now: 3, before: 0 }]), '"a" $3.00 (new)');
});

test('a rising item is not split by its own kind', () => {
  const p = claudeAction({ kind: 'project', name: 'api', unit: 'usd', value: 300, before: 100 }).prompt;
  assert.match(p, /by skill and model,/);
  const s = claudeAction({ kind: 'skill', name: 'deploy', unit: 'usd', value: 300, before: 100 }).prompt;
  assert.match(s, /by project and model,/);
});
