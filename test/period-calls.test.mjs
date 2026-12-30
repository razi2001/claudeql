// What the app asks the server while it stands on a week: each page and each part of the graph's data says the week, and none says days beside it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../web/store.mjs';
import { runsPages } from '../web/runs.mjs';
import { routinePages } from '../web/routines.mjs';
import { dayPlus, lastWeek, saveDays } from '../web/period.mjs';

const was = { document: globalThis.document, location: globalThis.location };
before(() => (globalThis.document = { title: '' }));
after(() => {
  Object.assign(globalThis, was);
  saveDays(30, null);
});

/** Opens a page at an address with a server that has nothing to tell, and answers what it asked: [path, body]. */
async function asked(pages, name, hash) {
  globalThis.location = { hash };
  const calls = [];
  const node = { textContent: '', innerHTML: '', querySelector: () => null, querySelectorAll: () => [], dataset: {} };
  const api = async (path, body) => {
    calls.push([path, body]);
    return { rows: [], runs: [], routines: [], total: 0, sessions: 0, summary: { runs: 0 } };
  };
  await pages({
    api,
    esc: (v) => String(v ?? ''),
    $: () => null,
    $$: () => [],
    icon: () => '',
    avatar: () => '',
    setCrumbs: () => {},
    claudeLink: () => '',
    fmtUsd: String,
    fmtBig: String,
    toast: () => {},
    people: () => [],
    projects: () => [],
  })[name]({ ...node, querySelector: () => node });
  return calls;
}
/** The period in an address or in the body of a question: 'days=30', 'week=last'. */
const periodIn = ([path, body]) => {
  const q = body ? body : Object.fromEntries(new URLSearchParams(path.split('?')[1]));
  return ['days', 'week']
    .filter((k) => q[k] != null)
    .map((k) => `${k}=${q[k]}`)
    .join('&');
};

const PAGES = [
  [runsPages, 'runsPage', '#/sessions'],
  [routinePages, 'routinesPage', '#/routines'],
];

test('sessions and routines ask for the week they stand on', async () => {
  const older = dayPlus(lastWeek(), -7);
  for (const [pages, name, path] of PAGES)
    for (const [query, sent] of [
      ['week=last', `week=${lastWeek()}`], // the server gets the day, so it counts the days the page says
      [`week=${older}`, `week=${older}`],
      [`week=${dayPlus(older, 3)}`, `week=${older}`], // any day of it
      ['days=7', `week=${lastWeek()}`],
      ['days=90', 'days=90'],
      ['', 'days=30'], // nothing is kept here: where the app opens
    ]) {
      const calls = await asked(pages, name, `${path}${query ? `?${query}` : ''}`);
      assert.ok(calls.length, `${path} asks`);
      assert.deepEqual([...new Set(calls.map(periodIn))], [sent], `${path}?${query}: ${JSON.stringify(calls)}`);
    }
});

test('the data of the graph is asked once for each period, by the same words', async () => {
  const calls = [];
  const answers = {
    world: { days: 7, projects: [], placed: {}, totals: {}, answered: {}, things: [] },
    campaigns: { campaigns: [] },
    people: { people: [] },
    boards: { boards: [] },
  };
  const store = createStore({
    api: async (path) => {
      calls.push(path);
      return structuredClone(answers[path.split('/')[3].split('?')[0]]);
    },
  });
  const older = dayPlus(lastWeek(), -7);
  for (const period of [lastWeek(), older, 30, older]) await store.mapOf(period);
  assert.deepEqual(
    calls.filter((c) => c.includes('/world')),
    [`week=${lastWeek()}`, `week=${older}`, 'days=30'].map((q) => `/api/app/world?${q}`),
  );
  assert.ok(!calls.some((c) => /week=.*days=|days=.*week=/.test(c)));
});
