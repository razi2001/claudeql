// The first screen: what is worth a look in the note of all the usage, for a team and for one person alone (web/local.mjs), and for that person, who sees
// their own agents for the first time, how far the reading is and a place where there is something to see.
import { LOCAL } from './local.mjs';
import { PERIODS, periodRange, weekOf } from './period.mjs';
import { hrefOf } from './world.mjs';
import { nodeOf, hrefAt } from './graph-data.mjs';
import { question } from './what-if.mjs';

/**
 * What the figures hold while the history is read for the first time: its last `part` days, 0 once all of it is in. web/local-pages.mjs says
 * it; null until then, on a page that was opened while the first reading goes (data-local="first", local/server.mjs).
 */
export const READ = { part: globalThis.document?.documentElement?.dataset?.local === 'first' ? null : 0 };

/** What is worth a look (web/next-steps.mjs) as rows of a note: a press opens the price question with that done, and its dot is lit under the pointer. */
export function thoughtsOf(lines, { graph = null } = {}) {
  return (lines ?? []).map((a) => {
    const dot = !graph
      ? null
      : a.kind === 'cheaper'
        ? nodeOf({ at: 'project', project: a.name }, graph)
        : a.kind === 'routine'
          ? nodeOf({ at: 'thing', kind: 'routine', name: a.name }, graph)
          : null;
    return { label: a.fact, text: a.win, href: a.href, id: dot?.id, ask: true };
  });
}

/** The project of somebody who has only one, else null. */
const onlyProject = (map) => {
  const all = map.graph?.byId.get('usage')?.kids ?? [];
  const l = all.map((id) => map.graph.byId.get(id)).filter((n) => n.kind !== 'context');
  return l.length === 1 ? l[0] : null;
};
/** Where the note is the first screen: all the usage by what it costs now, of everybody, and for one person alone the only project there is. */
const isFirst = (node, { map, s }, local) =>
  s.show === 'cost' && !s.who && (node.id === 'usage' || (local && node.id === onlyProject(map)?.id));
/** The note of all the usage: what is worth a look stands in it, and while the history of this computer is read it says how far that is. */
export function noteFirst(n, node, ctx, local = LOCAL) {
  if (n.empty || !isFirst(node, ctx, local)) return n;
  const { days } = ctx.s;
  const asks = !weekOf(days); // of a week nothing is asked
  return {
    ...n,
    // The question stands in the note of all the usage. Who has one project starts in that one, and gets it there.
    ask: n.ask ?? (asks && node.now > 0 ? { label: question(2), href: hrefOf({ at: 'home', days, price: 2 }) } : null),
    text: [local && READ.part ? `The last ${READ.part} days so far` : '', n.text].filter(Boolean).join('. '),
    // It comes a moment later, so nothing but the question stands under it.
    lists: [...(n.lists ?? []), ...(asks ? [{ title: 'Worth a look', wait: 1, rows: [] }] : [])],
  };
}
let READING = { world: null, next: null };
/**
 * What is worth a look, once it is read: a promise of a patch for the note of all the usage, or null elsewhere. asked: its rows, one for a team, whose note says more, and
 * three for one person alone; what runs away stands before that one, not in its place; followups: whether there are any, for the menu. The same figures are read once. nextOf: of homeParts(h).
 */
export function thoughts(node, ctx, nextOf, local = LOCAL) {
  const { map } = ctx;
  if (!map.world || !isFirst(node, ctx, local)) return null;
  if (READING.world !== map.world) READING = { world: map.world, next: nextOf(map).catch(() => null) };
  const some = (lines = []) => lines.slice(0, local ? 3 : lines.filter((l) => l.cut === null).length + 1); // no cut: it runs away
  return READING.next.then((next) => ({
    asked: thoughtsOf(some(next?.lines), map),
    followups: next?.followups ?? false,
  }));
}

/**
 * Where the app starts when nobody chose a place or a period: { hash, days }, or null where it is. After a quiet month in a period that
 * holds something, not at a zero; and inside the only project, once the whole history is in: there is more to see there than one dot.
 */
export function startPlace(map, hash, local = LOCAL) {
  const w = map.world;
  if (!local || !w?.firstDay || /[?&](days|week|month)=/.test(hash)) return null;
  const from = (days) => periodRange(days, w.to).from;
  if (!weekOf(map.days) && (w.lastDay ?? '') < from(map.days)) {
    const days = PERIODS.find((d) => d > map.days && (w.lastDay ?? '') >= from(d)) ?? PERIODS.at(-1);
    return days > map.days ? { hash, days } : null;
  }
  const only = READ.part === 0 && hash === '#/home/usage' ? onlyProject(map) : null;
  return only ? { hash: hrefAt(only, { days: map.days }), days: map.days } : null;
}
