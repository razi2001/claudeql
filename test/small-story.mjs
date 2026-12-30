// The made-up company as /api/app/world and /api/app/weeks answer it, cut down to what the story reads.
// A test changes what it is about: worldOf({ things: [...] }), weeksOf({ shifts: [CUT] }).
const PROJECTS = ['checkout', 'mobile-app', 'data-pipeline'];
/** A thing with its rows by project: [now, before, errors, errors before, answers, answers before, runs, runs before]. */
export const thing = (kind, name, rows, o = {}) => {
  const add = (i) => Object.values(rows).reduce((a, r) => a + (r[i] ?? 0), 0);
  const runs = { routine: 'runs', skill: 'uses' }[kind];
  return {
    kind,
    name,
    unit: kind === 'server' ? 'calls' : 'usd',
    now: add(0),
    before: add(1),
    ...(runs ? { more: { [runs]: { now: add(6), before: add(7) } } } : {}),
    in: rows,
    ...o,
  };
};
/** A row of `in`: what it cost, now and before, and how often it ran. */
export const row = (now, before, runs = 0, runsBefore = 0) => [now, before, 0, 0, 0, 0, runs, runsBefore];
const THINGS = () => [
  thing('project', 'checkout', { 0: [2104, 1180] }),
  thing('project', 'mobile-app', { 1: [1808, 1724] }),
  thing('project', 'data-pipeline', { 2: [688, 902] }),
  thing('routine', 'nightly-review', { 0: row(1214, 402, 720, 240) }, { state: 'ok' }),
  thing('routine', 'check-schema', { 2: row(64, 66, 30, 30) }),
  thing('skill', 'fix-flaky-tests', { 0: row(236, 212, 42, 38), 1: row(282, 246, 51, 44) }),
  thing('skill', 'team:write-migration', { 0: row(148, 131, 12, 11), 2: row(206, 260, 14, 18) }),
  thing('model', 'claude-opus-5-5', { 0: [1388, 610], 1: [802, 640], 2: [410, 520] }),
  thing('server', 'github', { 0: [3860, 2165], 1: [610, 590] }),
  thing('person', 'sara', { 0: [1654, 860], 2: [156, 152] }, { uid: 'u1' }),
  thing('person', 'adam', { 1: [1322, 1290], 0: [450, 320] }, { uid: 'u2' }),
  thing('person', 'john', { 2: [532, 750], 1: [486, 434] }, { uid: 'u3' }),
];
/** The last 30 days against the 30 before, on Friday 25 December. */
export const worldOf = (o = {}) => ({
  days: 30,
  from: '2026-11-26',
  to: '2026-12-25',
  before: { from: '2026-10-27', to: '2026-11-25' },
  firstDay: '2026-09-25',
  lastDay: '2026-12-25',
  name: 'Demo company',
  totals: { cost: { now: 4600, before: 3806 } },
  projects: PROJECTS,
  things: THINGS(),
  ...o,
});
/** The first month: nothing is known of the time before. */
export const firstMonth = (o = {}) => worldOf({ before: null, firstDay: '2026-11-26', ...o });
/** A week, Monday to Sunday, against the one before. */
export const weekOf = (from, to, before, o = {}) =>
  worldOf({ days: 7, from, to, before, totals: { cost: { now: 1038, before: 1004 } }, ...o });

/** Thirteen whole weeks and the running one. */
const WEEKS = ['09-21', '09-28', '10-05', '10-12', '10-19', '10-26', '11-02', '11-09', '11-16', '11-23', '11-30']
  .concat(['12-07', '12-14', '12-21'])
  .map((d) => `2026-${d}`);
const NIGHTLY = [90, 96, 88, 92, 95, 91, 98, 93, 87, 211, 299, 275, 286, 183];
const RUNS = [56, 56, 55, 56, 56, 56, 56, 56, 56, 120, 168, 167, 168, 110];
const MIGRATION = {
  0: [12, 20, 0, 31, 8, 14, 16, 0, 34, 42, 0, 9, 41, 88],
  2: [60, 71, 55, 64, 80, 52, 35, 77, 62, 122, 33, 15, 56, 65],
};
/** A change as the server names it: nightly-review runs every hour since 26 November. */
export const SINCE = {
  kind: 'routine',
  name: 'nightly-review',
  project: 'checkout',
  day: '2026-11-26',
  now: 288.2,
  before: 93.1,
  runs: { now: 24, before: 8, per: 'day' },
  rhythm: { now: 'every hour', before: '8 times a day' },
};
/** After a cut: once a day since 11 December. */
export const CUT = {
  ...SINCE,
  day: '2026-12-11',
  now: 11.48,
  before: 294,
  runs: { now: 1, before: 24, per: 'day' },
  rhythm: { now: 'once a day', before: 'every hour' },
};
export const STOPPED = {
  ...CUT,
  now: 0,
  runs: { now: 0, before: 24, per: 'day' },
  rhythm: { now: 'stopped', before: 'every hour' },
};
export const BEGUN = { ...SINCE, day: '2026-12-05', now: 286, before: 0, rhythm: { now: 'every hour', before: 'new' } };
export const weeksOf = (o = {}) => ({
  weeks: WEEKS,
  part: WEEKS.map(() => false),
  running: true,
  projects: PROJECTS,
  total: [801, 822, 838, 815, 851, 829, 846, 835, 924, 999, 1004, 1038, 1062, 910],
  things: [
    { kind: 'project', name: 'checkout', w: [240, 251, 236, 262, 249, 244, 322, 223, 235, 381, 473, 470, 498, 410] },
    { kind: 'project', name: 'mobile-app', w: [381, 370, 402, 366, 391, 383, 396, 368, 460, 385, 363, 417, 400, 372] },
    {
      kind: 'project',
      name: 'data-pipeline',
      w: [180, 201, 200, 187, 211, 202, 128, 244, 229, 233, 168, 151, 164, 128],
    },
    { kind: 'routine', name: 'nightly-review', w: NIGHTLY, in: { 0: NIGHTLY }, runs: RUNS },
    { kind: 'skill', name: 'team:write-migration', w: MIGRATION[0].map((v, i) => v + MIGRATION[2][i]), in: MIGRATION },
    {
      kind: 'person',
      name: 'sara',
      uid: 'u1',
      w: [210, 205, 214, 219, 208, 216, 220, 214, 230, 330, 420, 405, 410, 300],
      byItself: [91, 97, 90, 92, 96, 93, 101, 97, 92, 220, 306, 281, 294, 190],
    },
    {
      kind: 'server',
      name: 'github',
      unit: 'calls',
      w: [480, 470, 510, 495, 505, 500, 500, 510, 490, 700, 900, 910, 905, 640],
    },
  ].map((t) => ({ unit: 'usd', ...t })),
  shifts: [SINCE],
  connected: null,
  ...o,
});
/** The first month: four whole weeks and the running one. */
export const firstWeeks = (o = {}, n = 5) => {
  const w = weeksOf({ shifts: [] });
  const last = (list) => list.slice(-n);
  return {
    ...w,
    weeks: last(w.weeks),
    part: last(w.part),
    total: last(w.total),
    things: w.things.map((t) => ({
      ...t,
      w: last(t.w),
      ...(t.runs ? { runs: last(t.runs) } : {}),
      ...(t.byItself ? { byItself: last(t.byItself) } : {}),
      ...(t.in ? { in: Object.fromEntries(Object.entries(t.in).map(([p, v]) => [p, last(v)])) } : {}),
    })),
    ...o,
  };
};
