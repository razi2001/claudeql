// The campaigns list and New campaign lead with Claude: the suggested sentences come from the workspace's own data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchedNames, suggestionInput } from '../web/presets.mjs';
import { campaignSuggestions } from '../web/claude.mjs';

test('the names campaigns watch, lower case, without "every one"', () => {
  assert.deepEqual(
    watchedNames([
      { covers: { skill: ['Ship-Change'], mcp: ['*'] } },
      { covers: { project: ['api-gateway', 'ship-change'] } },
      {},
    ]).sort(),
    ['api-gateway', 'ship-change'],
  );
  assert.deepEqual(watchedNames(), []);
});

test('orbit nodes become the input of the suggestions, with their cost, calls and failures', () => {
  const d = suggestionInput([
    { kind: 'workspace', name: 'all', value: 9 },
    { kind: 'skill', name: 'team:ship-change', value: 120.5, before: 10 },
    { kind: 'server', name: 'Linear', unit: 'calls', value: 1400, before: 900, extra: {} },
    { kind: 'routine', name: 'nightly', value: 20, before: 0, extra: { errors: { now: 4, before: 0 } } },
    { kind: 'project', name: 'api-gateway', value: 3000, before: 200 },
    { kind: 'project', name: 'local_scratch', value: 9000 },
    { kind: 'model', name: 'claude-opus', value: 50 },
  ]);
  assert.deepEqual(d.skills, [{ name: 'team:ship-change', value: 120.5, before: 10 }]);
  assert.deepEqual(d.servers, [{ name: 'Linear', value: 1400, before: 900 }]);
  assert.deepEqual(d.routines, [{ name: 'nightly', value: 20, before: 0, errors: 4 }]);
  assert.deepEqual(
    d.projects.map((p) => p.name),
    ['api-gateway'],
  );
  assert.deepEqual(suggestionInput(null), { skills: [], servers: [], routines: [], projects: [] });
});

test('the failing routine comes first, and a watched skill is left out', () => {
  const d = suggestionInput([
    { kind: 'skill', name: 'team:ship-change', value: 120, before: 10 },
    { kind: 'skill', name: 'evals', value: 80, before: 0 },
    { kind: 'routine', name: 'nightly', value: 20, extra: { errors: { now: 4 } } },
    { kind: 'server', name: 'Linear', value: 1400, before: 900 },
  ]);
  const s = campaignSuggestions(d, { watched: watchedNames([{ covers: { skill: ['team:ship-change'] } }]) });
  assert.equal(s[0].text, 'Ask agents why "nightly" fails, after each task that used it');
  assert.equal(s[1].name, 'evals');
  assert.equal(s.length, 3);
});
