// A small made-up workspace for the tests of the graph and the notes.
import { indexWorld } from '../web/world.mjs';
import { OTHERS, graphOf } from '../web/graph-data.mjs';

/** The graph with every small project beside the large ones, as many as there are: the layout is tested with a crowd. */
export const crowd = (o) => {
  const g = graphOf(o);
  const small = g.byId.get(OTHERS)?.kids;
  if (!small) return g;
  const usage = g.byId.get('usage');
  usage.kids = [...usage.kids.filter((k) => k !== OTHERS), ...small];
  for (const k of small) g.byId.get(k).parent = 'usage';
  g.byId.delete(OTHERS);
  g.nodes.splice(
    g.nodes.findIndex((n) => n.id === OTHERS),
    1,
  );
  return g;
};
export const thing = (kind, name, rows, o = {}) => ({
  kind,
  name,
  unit: kind === 'server' ? 'calls' : 'usd',
  now: Object.values(rows).reduce((a, r) => a + (r[0] ?? 0), 0),
  before: Object.values(rows).reduce((a, r) => a + (r[1] ?? 0), 0),
  more: {},
  in: rows,
  ...o,
});
/** Two projects (one with a "/" in its name), three skills, a server, a routine that needs a look, two people of whom one spent nothing. */
export const world = () =>
  indexWorld({
    name: 'Acme',
    days: 30,
    projects: ['api', 'a/b'],
    placed: {},
    totals: { cost: { now: 150, before: 60 }, errors: { now: 9, before: 3 }, answers: { now: 4, before: 0 } },
    answered: { skill: { now: 3, before: 0, in: { 0: [3, 0] } } },
    things: [
      {
        ...thing('project', 'api', { 0: [100, 40, 9, 3, 4, 0] }),
        errors: { now: 9, before: 3 },
        answers: { now: 4, before: 0 },
      },
      thing('project', 'a/b', { 1: [50, 20] }),
      thing('model', 'claude-opus-5', { 0: [100, 40], 1: [50, 20] }),
      thing('person', 'Ana', { 0: [100, 40], 1: [50, 20] }, { uid: 'u1' }),
      thing('skill', 'x:ship', { 0: [80, 10, 5, 0, 2, 0], 1: [10, 0] }),
      thing('skill', 'y:ship', { 0: [60, 0, 0, 0, 2, 0] }),
      thing('skill', 'gone', { 1: [0, 5] }),
      thing('server', 'linear', { 0: [30, 60] }),
      thing('routine', 'nightly', { 0: [2, 0, 1, 0] }, { alert: true }),
      thing('theme', 'flaky', { 0: [0, 0, 0, 0, 4, 0] }),
    ],
  });
export const campaigns = [
  { id: 'c1', name: 'Off', active: false, runs: 90, trend: { before: 2 }, covers: { skill: ['*'] } },
  {
    id: 'c2',
    name: 'Ship watch',
    active: true,
    runs: 12,
    trend: { before: 24 },
    covers: { skill: ['x:ship'], project: ['API'], mcp: ['nobody'] },
  },
];
export const people = [
  { id: 'u1', name: 'Ana', teams: ['t1'] },
  { id: 'u2', name: 'Ben', teams: ['t1'] },
];
/** What web/store.mjs mapOf() answers. */
export const mapOf = (o = {}) => {
  const m = {
    world: world(),
    campaigns,
    people,
    teams: [{ id: 't1', name: 'Core' }],
    boards: [{ id: 'b1', name: 'Overview', blocks: 8 }],
    days: 30,
    ...o,
  };
  return { ...m, graph: graphOf(m) };
};
