// Bug bash, the pages of the app: what a campaign's form saves, what a question counts as, and the words of each page.
import './london.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setAside, putBack, goneOf, soundsBad, soundsKind, guessTone, paceWords, PRESETS } from '../web/presets.mjs';
import { newForm } from '../web/newcampaign.mjs';
import { themeLabel } from '../web/results.mjs';
import { standWords } from '../web/campaign-words.mjs';
import { readFileSync } from 'node:fs';
import { webSource } from './source.mjs';
import { thingTable } from '../web/rank.mjs';
import { figureOf as cardFigure, cardBody } from '../web/cards.mjs';
import { timeSpec, chartSvg } from '../web/chart.mjs';
import { listActions, splitRows, countOf } from '../web/explore.mjs';
import { indexWorld, viewOf, stateOf } from '../web/world.mjs';
import { createPlace } from '../web/place.mjs';

const form = () => {
  const items = [
    { id: 'q_1', type: 'question', text: 'Why?', n: 3 },
    { id: 'm_1', type: 'measure', metric: 'tokens', n: 9 },
    { id: 'q_2', type: 'question', text: 'How?', n: 0 },
  ];
  return { id: 'c_1', items, known: items.map((x) => x.id) };
};

test('the edit form says which rows it knew, and that the person agreed to lose the ones with data', () => {
  const F = form();
  assert.deepEqual(goneOf(F), { known: ['q_1', 'm_1', 'q_2'] });
  setAside(F, F.items[1], true);
  assert.deepEqual(goneOf(F), { known: ['q_1', 'm_1', 'q_2'], drop: true });
  // A row that was empty when the form opened: nobody agreed to anything, so the server may still refuse.
  setAside(F, F.items[1]);
  assert.equal(goneOf(F).drop, undefined);
  assert.deepEqual(goneOf({ ...form(), id: null }), {}, 'a new campaign');
  assert.deepEqual(goneOf({ id: 'c_1', items: [] }), {}, 'an edit kept from an older page');
});

test('a row taken out and picked again is the same row, at its place', () => {
  const F = form();
  const [, m] = F.items;
  setAside(F, m, true);
  assert.equal(F.items.length, 2);
  assert.equal(
    putBack(F, (it) => it.metric === 'minutes'),
    false,
  );
  assert.equal(
    putBack(F, (it) => it.metric === 'tokens'),
    true,
  );
  assert.equal(F.items[1], m);
  assert.equal(goneOf(F).drop, undefined, 'and it is no longer agreed to lose it');
});

test('a question about something bad starts as a problem, its yes is not the good answer', () => {
  for (const t of [
    'What blocked you?',
    'What failed, and why?',
    'What was missing?',
    'Which part was slow?',
    'What went wrong?',
  ])
    assert.ok(soundsBad(t), t);
  for (const t of ['Which file helped?', 'How did you fix the failing test?', 'Did it run without errors?', ''])
    assert.ok(!soundsBad(t), t);
  assert.equal(guessTone({ type: 'question', kind: 'yes_no', text: 'Did anything fail?' }).good, 'no');
  assert.equal(guessTone({ type: 'question', kind: 'text', text: 'What blocked you?' }).problems, true);
  // What the person chose, and what is saved, is not guessed again.
  assert.equal(
    guessTone({ type: 'question', kind: 'text', text: 'What blocked you?', problems: false, told: true }).problems,
    false,
  );
  assert.equal(
    guessTone({ id: 'q_1', type: 'question', kind: 'yes_no', text: 'Did anything fail?', good: 'yes' }).good,
    'yes',
  );
});

test('how a question starts says how it is answered, until the person picks it', () => {
  assert.equal(guessTone({ type: 'question', kind: 'yes_no', text: 'What blocked you?' }).kind, 'text');
  assert.equal(guessTone({ type: 'question', kind: 'text', text: 'Did anything fail?' }).good, 'no');
  assert.equal(guessTone({ type: 'question', kind: 'yes_no', picked: true, text: 'What blocked you?' }).kind, 'yes_no');
  assert.equal(guessTone({ id: 'q_1', type: 'question', kind: 'yes_no', text: 'What blocked you?' }).kind, 'yes_no');
  for (const t of ['', 'What', 'Issues seen', 'Qu’est-ce qui a manqué ?']) assert.equal(soundsKind(t), null, t);
});

test('the ready-made questions keep the answer that is good', () => {
  const asked = newForm({ from: 'stops' }).items.find((x) => /asked before/.test(x.text ?? ''));
  assert.equal(asked.good, 'no');
  assert.equal(newForm({ from: 'every' }).items.find((x) => x.kind === 'yes_no').good, 'yes');
  // A question of words that sounds bad counts as a problem in every preset.
  for (const p of PRESETS)
    for (const x of p.items) if (x.kind === 'text' && soundsBad(x.text)) assert.ok(x.problems, `${p.id}: ${x.text}`);
});

test('from the question that no longer fits in one task, one line says how many are asked', () => {
  assert.equal(paceWords(3), '');
  assert.equal(paceWords(4), 'Each task gets 3 of these at most, and a person 20 a day.');
  assert.equal(paceWords(4, { maxPerTask: 5, dailyCap: 40 }), '');
});

test('a campaign with no answer to lead with says what is true of it', () => {
  const says = (collected, goal, type) =>
    standWords({
      campaign: { active: true, startedAt: '2026-12-08T12:00:00Z', goal },
      status: { state: 'collecting', collected },
      items: [{ id: 'x', type }],
      lastData: '2026-12-12T12:00:00Z',
    });
  // One that only measures counts tasks and answers nothing; one that asks says nothing until somebody answered.
  assert.equal(says(5, null, 'measure'), '5 tasks since 8 Dec');
  assert.equal(says(1, null, 'measure'), '1 task since 8 Dec');
  assert.equal(says(1200, null, 'measure'), '1,200 tasks since 8 Dec');
  assert.equal(says(5, 20, 'measure'), '5 of 20 tasks since 8 Dec');
  assert.equal(says(0, 20, 'question'), '');
  assert.match(webSource('campaign-page.mjs'), /noneWords\(it, /); // what it says: test/campaign-words.test.mjs
});

test('CI is CI however the server wrote it', () => {
  assert.equal(themeLabel('Ci'), 'CI');
  assert.equal(themeLabel('Slow ci'), 'Slow CI');
  assert.equal(themeLabel('Prs without tests'), 'PRs without tests');
});

test('sessions split by time have the figure of the whole period, or none', () => {
  const data = {
    days: 30,
    from: '2026-11-25',
    columns: [
      { key: 'week', type: 'split', time: true },
      { key: 'sessions', type: 'measure', label: 'Sessions', unit: 'count' },
    ],
    rows: [
      { week: '2026-11-23', sessions: 5 },
      { week: '2026-11-30', sessions: 6 },
    ],
  };
  const block = { type: 'bars', ql: 'SHOW sessions BY week', data };
  assert.equal(cardFigure(block), null, 'an older server sends no total: 11 would count a session twice');
  assert.equal(cardFigure({ ...block, data: { ...data, total: 9 }, beforeData: { rows: [], total: 4 } }).now, 9);
});

test('a week that is not whole is drawn lighter and says so', () => {
  const data = {
    from: '2026-12-01',
    columns: [
      { key: 'week', type: 'split', time: true },
      { key: 'cost', type: 'measure', label: 'Cost', unit: 'usd' },
    ],
    rows: [
      { week: '2026-11-30', cost: 5 },
      { week: '2026-12-07', cost: 6 },
      { week: '2026-12-14', cost: 6 },
    ],
  };
  const spec = timeSpec(data, 'bars', { now: Date.parse('2026-12-16T10:00:00Z') });
  assert.deepEqual(spec.partial, [0, 2]);
  assert.equal((chartSvg(spec, 600).match(/tc-part/g) ?? []).length, 2);
  assert.equal(
    timeSpec(data, 'bars', { now: Date.parse('2026-12-20T10:00:00Z') }).partial.length,
    1,
    'on its last day a week is whole',
  );
});

test('what Claude is asked for is there to do', () => {
  assert.match(listActions('skill', { now: 5 }).collect.prompt, /measure tokens and time per task/);
});

test('a model without a known price says so, and is never $0', () => {
  const data = {
    days: 30,
    unpriced: ['glm-5'],
    columns: [
      { key: 'model', type: 'split' },
      { key: 'cost', type: 'measure', label: 'Cost', unit: 'usd' },
    ],
    rows: [
      { model: 'claude-opus-4', cost: 5 },
      { model: 'glm-5', cost: 0, priced: false },
    ],
  };
  for (const type of ['bars', 'table']) {
    const { body } = cardBody({ type, title: 'Models', ql: 'SHOW cost BY model', data });
    assert.match(body, /no price/, type);
    assert.doesNotMatch(body, /\$0/, type);
  }
  const number = (cost) =>
    cardBody({
      type: 'number',
      title: 'Cost',
      ql: 'SHOW cost',
      data: { days: 30, unpriced: ['glm-5'], columns: [data.columns[1]], rows: [{ cost }] },
    }).body;
  assert.match(number(0), /no price/);
  assert.doesNotMatch(number(0), /\$0/);
  assert.match(number(5), /\$5.*Without glm-5, which has no known price/s);
  const rows = splitRows(data, 'model', 'cost').map((r) => ({ ...r, name: r.key, text: r.key }));
  assert.equal(countOf(rows), 2);
  assert.match(thingTable(rows, { kind: 'model', label: 'Cost by model' }), /no price/);
});

test('the title of a place is its name, on its details and in its list too', () => {
  const world = indexWorld({
    days: 30,
    name: 'Acme',
    projects: ['shop'],
    things: [],
    totals: { cost: { now: 0, before: 0 } },
  });
  const at = (q, args = []) => viewOf(world, stateOf(args, new URLSearchParams(q), 30)).title;
  assert.equal(at('list=1', ['usage']), 'Usage');
  assert.equal(at('', ['skill', 'deploy', 'details']), 'deploy');
});

test('Back gives a page its place again, a link opens it at the top', () => {
  const box = { scrollTop: 0 };
  const win = {
    history: {
      state: null,
      replaceState(s) {
        this.state = s;
      },
    },
    performance: { now: () => 0 },
    setTimeout() {},
    clearTimeout() {},
    addEventListener() {},
    removeEventListener() {},
  };
  let shown = 30;
  const main = { querySelectorAll: () => [], querySelector: () => ({ dataset: { shown: String(shown) } }) };
  const place = createPlace(win, { scroller: () => box, page: () => main });
  const list = win.history.state;
  box.scrollTop = 1500;
  shown = 80;
  win.history.state = null; // a link
  place.mark();
  box.scrollTop = 0;
  place.back();
  assert.equal(box.scrollTop, 0);
  assert.equal(place.shown, 0);
  win.history.state = list; // Back
  place.mark();
  assert.equal(place.shown, 80, 'the rows it had');
  place.back();
  assert.equal(box.scrollTop, 1500);
  // The note goes there itself while it is drawn: nothing scrolls it again afterwards, when one has moved on.
  win.history.state = null; // a link
  place.mark();
  assert.equal(place.top(), 0);
  win.history.state = list; // Back
  place.mark();
  assert.equal(place.top(), 1500);
  box.scrollTop = 40;
  place.back();
  assert.equal(box.scrollTop, 40);
});

test('Back gives the focus to the link one left by', () => {
  const body = {};
  const link = { getAttribute: () => '#/run/1', focus: () => (doc.activeElement = link) };
  const doc = { body, activeElement: link };
  const history = {
    state: null,
    replaceState(s) {
      this.state = s;
    },
  };
  const main = {
    contains: (x) => x === link,
    querySelectorAll: (s) => (s === 'details' ? [] : [link]),
    querySelector: () => null,
  };
  const place = createPlace({ history, document: doc }, { scroller: () => ({ scrollTop: 0 }), page: () => main });
  const list = history.state;
  history.state = null; // the link
  place.mark();
  doc.activeElement = body;
  history.state = list; // Back
  place.mark();
  place.back();
  assert.equal(doc.activeElement, link);
});

test('on a touch screen no field is under 16px, which would make iPhone zoom in', () => {
  const css = readFileSync(new URL('../web/css/liquid.css', import.meta.url), 'utf8');
  assert.match(
    css,
    /@media \(pointer: coarse\) \{\s*:is\(input[^{]*select, textarea\) \{ font-size: 1rem !important; \}/,
  );
});
