// The campaign pages: a saved filter that is gone, a switch with its state, the address of a question, one bar that stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webSource } from './source.mjs';
import { stateWord } from '../web/campaign-words.mjs';

const read = (f) => fs.readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
const app = webSource();
const cut = (from, to) => {
  const a = app.indexOf(from);
  assert.ok(a >= 0, from);
  return app.slice(a, app.indexOf(to, a) + to.length);
};

test('a saved filter for a team, a person or a project that is gone is dropped, the others are kept', () => {
  const src = cut('function pruneFilter(', '\n}');
  const run = (filter, hidden) => {
    const ME = { teams: [{ id: 't1' }], people: [{ id: 'p1' }], projects: ['api'] };
    const prune = new Function('FILTER', 'ME', 'namesHidden', 'saveFilter', `${src}; pruneFilter(); return FILTER;`);
    return prune(
      filter,
      ME,
      () => hidden,
      () => {},
    );
  };
  const left = (f, hidden = false) => Object.fromEntries(Object.entries(run(f, hidden)).filter(([, v]) => v));
  assert.deepEqual(left({ team: 'gone', person: 'p1', project: 'api' }), { person: 'p1', project: 'api' });
  assert.deepEqual(left({ team: 't1', person: 'gone', project: 'gone' }), { team: 't1' });
  assert.deepEqual(left({}), {});
  const kept = left({ team: 't1', person: 'p1', project: 'api' }, true);
  assert.deepEqual(kept, { project: 'api' }, 'names are hidden: nobody is filtered by');
});

test('the switch of a campaign says its state in the one word every screen has for it', () => {
  const src = cut('const cpState = ', '\n  });').replace('const cpState = ', 'return ');
  const cpState = new Function('sw', 'esc', 'stateWord', src)((on, attrs, o) => [on, o.word], String, stateWord);
  const word = (c) => cpState({ name: 'x', ...c });
  assert.deepEqual(word({ active: 1 }), [true, 'Live']);
  assert.deepEqual(word({ active: 0, says: { done: true } }), [false, 'Done']);
  assert.deepEqual(word({ active: 0, says: { done: false }, status: { state: 'draft' } }), [false, 'Draft']);
  assert.deepEqual(word({ active: 0, status: { state: 'paused' } }), [false, 'Off']);
});

test('why a campaign has no answer yet: the limit, a task that was counted, or the first task that did not end; nothing that is not so', () => {
  const src = cut('export function cpReason(', '\n}').replace('export function cpReason', 'return function');
  const cpReason = new Function('dateLabel', 'cpAfterWords', 'plural', src)(
    (at) => at.slice(0, 10),
    () => 'deploy',
    (n, one) => `${n} ${one}s`,
  );
  const now = new Date().toISOString();
  const says = (status, since = now) => cpReason({ active: true, since, status });
  const cap = { kind: 'cap', n: 20 };
  assert.equal(
    says({ state: 'waiting', runs: 0, reasons: [{ kind: 'machines', n: 1 }] }),
    'Waiting for the first task in a new Claude Code session',
  );
  // A task was counted: whatever the reason, it does not wait for the first one.
  assert.match(says({ state: 'collecting', runs: 1, reasons: [cap] }), /^Today's questions are used up/);
  assert.equal(says({ state: 'collecting', runs: 1, reasons: [] }), 'No answer yet');
  // It ran after the campaign was turned on (server/followups.mjs): "before it was on" was not so.
  const ran = { kind: 'ran', name: 'deploy', at: '2026-12-17T14:32:10.000Z' };
  assert.equal(
    says({ state: 'waiting', runs: 0, reasons: [ran] }, '2026-12-15T09:05:00.000Z'),
    'No answer yet · deploy last ran 2026-12-17',
  );
});

test('the address of a question still opens its answers: at its campaign, with the theme or the yes or no it names', async () => {
  const src = cut('async function itemPage(', '\n}\n');
  const open = async (hash, campaign) => {
    let to = null;
    const location = { hash, replace: (x) => (to = x) };
    const itemPage = new Function('location', 'ITEM_OF', 'api', 'u', 'failInto', `${src}; return itemPage;`)(
      location,
      new Map(),
      async () => ({ campaign }),
      encodeURIComponent,
      () => assert.fail('it did not load'),
    );
    await itemPage(null, 'q_1');
    return to;
  };
  assert.equal(await open('#/i/q_1?days=30&theme=slow-ci', { id: 'c_1' }), '#/c/c_1?q=q_1&theme=slow-ci');
  assert.equal(await open('#/i/q_1?answer=no', { id: 'c_1' }), '#/c/c_1?q=q_1&answer=no');
  assert.equal(await open('#/i/q_1', null), '#/campaigns');
});

test('the bar of a page stays while it scrolls: its header is no box that takes it away', () => {
  assert.match(read('css/frame.css'), /main:not\(\.fill\) > \.lq-head \{ display: contents; \}/);
});

test('a page is printed whole and light: no box keeps the height of the window, and the graph is left as it is', () => {
  const [, print] = read('css/frame.css').split('@media print {');
  const rule = (selector) => print.split(/\r?\n/).find((line) => line.trim().startsWith(selector)) ?? '';
  const boxes = rule('body:not(.graphed) :is(.layout, .deck, .content) {');
  for (const said of ['position: static', 'height: auto', 'overflow: visible']) assert.ok(boxes.includes(said), said);
  assert.match(rule(':root:has(body:not(.graphed)) {'), /color-scheme: light;/);
  const gone = rule('body:not(.graphed) :is(#side');
  assert.match(gone, /display: none;/);
  for (const id of ['#side', '#stage', '#note', '#ask']) assert.ok(gone.includes(id), id);
  assert.match(rule('body:not(.graphed) main :is(.wb, .tc) *'), /print-color-adjust: exact;/);
});
