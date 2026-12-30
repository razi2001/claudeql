// A campaign can watch one project or one model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches, sameModel, pickQueries } from '../server/pick.mjs';
import { cleanCondition } from '../web/ql.mjs';
import { PRESETS, baseConditions } from '../web/presets.mjs';

test('a model is named with or without its prefix and date', () => {
  assert.ok(sameModel('claude-opus-5-5', 'opus-5-5'));
  assert.ok(sameModel('claude-opus-5-5-20261001', 'opus-5-5'));
  assert.ok(sameModel('claude-opus-5-5', 'claude-opus-5-5'));
  assert.ok(!sameModel('claude-opus-5-5', 'opus-5'));
  assert.ok(!sameModel('claude-sonnet-5-5', 'opus-5-5'));
});

test('project and model conditions match the turn', () => {
  const work = { edits: 1, commands: 0, skills: [], project: 'api-gateway', models: ['claude-opus-5-5'] };
  assert.ok(matches({ id: 'a', conditions: [{ f: 'project', v: 'API-gateway' }] }, work));
  assert.ok(!matches({ id: 'b', conditions: [{ f: 'project', v: 'brief' }] }, work));
  assert.ok(matches({ id: 'c', conditions: [{ f: 'model', v: 'opus-5-5' }] }, work));
  assert.ok(!matches({ id: 'd', conditions: [{ f: 'model', v: 'sonnet-5-5' }] }, work));
  assert.ok(
    matches(
      {
        id: 'e',
        conditions: [
          { f: 'project', v: null },
          { f: 'model', v: null },
        ],
      },
      work,
    ),
  );
  const { picked } = pickQueries(
    [
      { id: 'x', conditions: [{ f: 'project', v: 'api-gateway' }] },
      { id: 'y', conditions: [{ f: 'project', v: 'brief' }] },
    ],
    work,
    { random: () => 0 },
  );
  assert.deepEqual(
    picked.map((q) => q.id),
    ['x'],
  );
});

test('project and model conditions are cleaned, and their presets watch one', () => {
  assert.deepEqual(cleanCondition({ f: 'project', v: ' my project ' }), { f: 'project', v: 'my project' });
  assert.deepEqual(cleanCondition({ f: 'model', v: 'opus-5-5' }), { f: 'model', v: 'opus-5-5' });
  assert.throws(() => cleanCondition({ f: 'model', v: 'opus 5' }), /opus-5-5/);
  for (const id of ['project', 'model']) {
    const p = PRESETS.find((x) => x.id === id);
    assert.equal(p.base, id);
    assert.deepEqual(baseConditions(id, 'api-gateway'), [{ f: id, v: 'api-gateway' }]);
  }
});
