// Views: the ready-made ones are valid views, so one click makes one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, cleanBlocks, MAX_BLOCKS } from '../web/boards.mjs';

test('every template of New view is a valid view, with a name, words and a unique id', () => {
  const ids = new Set();
  for (const t of TEMPLATES) {
    assert.ok(t.name && t.text, `${t.id} has a name and words`);
    assert.ok(!ids.has(t.id), `${t.id} is unique`);
    ids.add(t.id);
    assert.ok(t.blocks.length && t.blocks.length <= MAX_BLOCKS);
    assert.doesNotThrow(() => cleanBlocks(t.blocks), t.id);
  }
});
