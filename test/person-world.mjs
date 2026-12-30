// A made-up company with one large project full of things and many small ones, and what each person used of it: the graph of everybody and of one person.
import { indexWorld } from '../web/world.mjs';
import { drawn, graphOf } from '../web/graph-data.mjs';

const WEEKS = [
  '2026-11-02',
  '2026-11-09',
  '2026-11-16',
  '2026-11-23',
  '2026-11-30',
  '2026-12-07',
  '2026-12-14',
  '2026-12-21',
];
const PEOPLE = ['sara', 'adam', 'john', 'lina'];
const HAS = { model: 4, skill: 26, server: 12, routine: 8 };
/** The large project: the place the tests look at. */
export const MAIN = 'usage/main';
const add = (a, b) => a.map((v, i) => v + b[i]);
const none = WEEKS.map(() => 0);
const sum = (w, from, to) => w.slice(Math.max(0, from), Math.max(0, to)).reduce((a, v) => a + v, 0);

/** seed: another company for each. Answers (who, days, { late }) → the graph as it is drawn; who null: everybody; late: its weeks are not here yet. */
export function company(seed) {
  let s = seed * 7919 + 13;
  const chance = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const projects = ['main', ...Array.from({ length: 11 }, (_, i) => `small-${i}`)];
  const rows = projects.flatMap((_, p) =>
    Object.entries(p ? { model: 1, skill: 1 } : HAS).flatMap(([kind, n]) =>
      Array.from({ length: n }, (_, i) =>
        PEOPLE.flatMap((who) => {
          const share = i && chance() > 0.55 ? 0 : 0.1 + chance() ** 2; // each uses some of it, and most of each thing is one person's
          if (!share) return [];
          const w = WEEKS.map(() =>
            chance() < (i < 3 ? 0.8 : 0.3) ? ((p ? 3 : 1000) * share * chance() ** 2) / (i + 1) : 0,
          );
          return [{ who, p, kind, name: `${kind}-name-${i}`, w }];
        }),
      ).flat(),
    ),
  );
  const count = (who, days) => {
    const by = new Map();
    const put = (kind, name, p, w, more = {}) => {
      const key = `${kind}:${name}`;
      const t = by.get(key) ?? { kind, name, w: none, in: {}, ...more };
      by.set(key, { ...t, w: add(t.w, w), in: { ...t.in, [p]: add(t.in[p] ?? none, w) } });
    };
    for (const r of rows.filter((x) => !who || x.who === who)) {
      put(r.kind, r.name, r.p, r.w);
      if (r.kind !== 'model') continue;
      put('project', projects[r.p], r.p, r.w);
      put('person', r.who, r.p, r.w, { uid: r.who });
    }
    const from = days === 30 ? 4 : WEEKS.indexOf(days);
    const to = days === 30 ? 8 : from + 1;
    const twice = (w) => [sum(w, from, to), sum(w, 2 * from - to, from)];
    const things = [...by.values()]
      .map((t) => {
        const [now, before] = twice(t.w);
        const rows = Object.entries(t.in).map(([p, w]) => [p, twice(w)]);
        const own = Object.fromEntries(rows.filter(([, [a, b]]) => a || b));
        return { ...t, unit: t.kind === 'server' ? 'calls' : 'usd', more: {}, now, before, in: own };
      })
      .filter((t) => t.now || t.before);
    const all = [...by.values()].filter((t) => t.kind === 'project');
    const [now, before] = twice(all.reduce((a, t) => add(a, t.w), none));
    const zero = { now: 0, before: 0 };
    const totals = { cost: { now, before }, errors: zero, answers: zero };
    const weeks = {
      weeks: WEEKS,
      running: true,
      projects,
      shifts: [],
      things: [...by.values()],
      total: all.reduce((a, t) => add(a, t.w), none),
    };
    return {
      weeks,
      world: indexWorld({ name: 'Acme', days, projects, placed: {}, firstDay: WEEKS[0], totals, answered: {}, things }),
    };
  };
  const people = PEOPLE.map((id) => ({ id, name: id, teams: [] }));
  return (who, days, { late = false } = {}) => {
    const { world, weeks } = count(who, days);
    const whole = who ? count(null, days).world : null;
    const all = { world, weeks: late ? null : weeks, whole, who, people, days, campaigns: [], boards: [], teams: [] };
    return drawn(graphOf(all), MAIN);
  };
}
