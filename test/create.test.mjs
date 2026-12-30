// The create flow's pure parts: auto-names, the condition a campaign shares, and when two questions are the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, autoName, sharedBase, samePiece } from '../web/presets.mjs';

test('a campaign is named after what it watches, with "server" for an MCP server', () => {
  assert.equal(autoName('mcp', 'Linear'), 'Linear server');
  assert.equal(autoName('project', ' api-gateway '), 'api-gateway project');
  assert.equal(autoName('skill', 'team:ship-change'), 'team:ship-change skill');
  assert.equal(autoName('mcp', ''), '');
  assert.equal(autoName('files', 'src/**'), '');
  assert.ok(autoName('skill', 'x'.repeat(60)).length <= 40);
  assert.ok(!PRESETS.some((p) => /MCP/.test(p.name)), 'no preset is named with "MCP"');
});

test('the shared base is the watched condition every item carries, case aside', () => {
  const items = [
    {
      conditions: [
        { f: 'project', v: 'api-gateway' },
        { f: 'errors', v: 1 },
      ],
    },
    { conditions: [{ f: 'project', v: 'API-gateway' }] },
  ];
  assert.deepEqual(sharedBase(items), [{ f: 'project', v: 'api-gateway' }]);
  assert.deepEqual(
    sharedBase([{ conditions: [{ f: 'skill', v: 'a' }] }, { conditions: [{ f: 'skill', v: 'b' }] }]),
    [],
  );
  assert.deepEqual(sharedBase([{ conditions: [] }]), []);
  assert.deepEqual(sharedBase([]), []);
});

test('an idea already in the campaign matches it, whatever its watched value or condition order', () => {
  const inForm = { type: 'measure', metric: 'tokens', conditions: [{ f: 'project', v: 'api-gateway' }] };
  const idea = { type: 'measure', metric: 'tokens', conditions: [{ f: 'project', v: null }] };
  assert.ok(!samePiece(inForm, idea), 'different watched values differ by default');
  assert.ok(samePiece(inForm, idea, ['project']), 'the base condition is left out');
  const a = {
    type: 'question',
    text: 'What blocked you?',
    conditions: [
      { f: 'errors', v: 1 },
      { f: 'skill', v: 'x' },
    ],
  };
  const b = {
    type: 'question',
    text: 'What blocked you? ',
    conditions: [
      { f: 'skill', v: 'X' },
      { f: 'errors', v: 1 },
    ],
  };
  assert.ok(samePiece(a, b));
  assert.ok(!samePiece(a, { ...b, conditions: [{ f: 'skill', v: 'x' }] }), 'its own condition still counts');
  assert.ok(!samePiece(a, { ...b, type: 'measure' }));
});
