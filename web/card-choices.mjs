// What the editor of a card offers: the ways to draw it, the figures and splits that fit together, and the card to begin with.
// Plain functions, no document: tested in test/cards.test.mjs.
import { parseShow, toShow, cleanShow, MEASURES } from './show.mjs';
import { BLOCKS, cleanBlock } from './boards.mjs';
import { readLine, isTime, titleFor } from './cards.mjs';

/** The ways to draw a card, in the order the editor offers them: [id, label]. "time" is a block of type line or bars split by day. */
export const SHAPES = [
  ['number', 'Number'],
  ['time', 'Over time'],
  ['drops', 'Dots'],
  ['bars', 'Ranking'],
  ['table', 'Table'],
  ['answers', 'Answers'],
  ['text', 'Note'],
];
/** The splits the editor offers, in order: [id, label]. */
export const SPLITS = [
  ['project', 'Project'],
  ['skill', 'Skill'],
  ['mcp', 'MCP server'],
  ['model', 'Model'],
  ['person', 'Person'],
  ['routine', 'Routine'],
];
/** The way a block is drawn, as the editor calls it. */
export const shapeOf = (b) =>
  ['line', 'bars'].includes(b.type) && (b.type === 'line' || readLine(b.ql)?.by.some(isTime)) ? 'time' : b.type;
const valid = (q) => {
  try {
    return cleanShow(q);
  } catch {
    return null;
  }
};
/** The figures that can be read for a line's splits and filters. */
export const measuresFor = (q) => Object.keys(MEASURES).filter((m) => valid({ ...q, measures: [m] }));
/** The splits that can be read with a line's filters, by at least one figure. */
export const splitsFor = (q) =>
  SPLITS.filter(([d]) => measuresFor({ ...q, by: [...q.by.filter(isTime), d] }).length).map(([d]) => d);

/**
 * A line made right for a shape, keeping what it can: its filters, its period, its split, its figure.
 * number: no split · time: by day (or week) and at most one thing · drops, bars: one thing · table: things, several figures.
 */
export function fitLine(shape, q) {
  const thing = q.by.filter((d) => !isTime(d));
  const time = q.by.find(isTime);
  const by =
    shape === 'number'
      ? []
      : shape === 'time'
        ? [time ?? 'day', ...thing.slice(0, 1)]
        : shape === 'table'
          ? q.by.length
            ? q.by
            : ['project']
          : [thing[0] ?? 'project'];
  const next = {
    ...q,
    by,
    top: shape === 'number' || shape === 'drops' || by.some(isTime) ? null : (q.top ?? (shape === 'table' ? 20 : 8)),
  };
  const can = measuresFor(next);
  const measures = q.measures.filter((m) => can.includes(m));
  next.measures =
    shape === 'table'
      ? measures.length
        ? measures
        : can.slice(0, 1)
      : [measures[0] ?? (can.includes('cost') ? 'cost' : can[0])].filter(Boolean);
  return (
    valid(next) ?? {
      measures: ['cost'],
      by: shape === 'number' ? [] : shape === 'time' ? ['day'] : ['project'],
      where: [],
      days: null,
      top: null,
    }
  );
}
/** The type of block a shape and a line make. draw: how a line over time is drawn, 'line' or 'bars'. */
export const typeOf = (shape, q, draw = null) =>
  shape === 'time' ? (q.by.length > 1 ? (draw ?? 'bars') : (draw ?? 'line')) : shape;

/** The way a line reads best when it does not say: over time as a line, one split as a ranking, several figures as a table. */
export function guessType(ql) {
  const q = readLine(ql);
  if (!q) return 'bars';
  if (q.by.some(isTime)) return q.by.length > 1 ? 'bars' : 'line';
  return q.by.length
    ? q.measures.length > 1 || q.by.length > 1
      ? 'table'
      : 'bars'
    : q.measures.length > 1
      ? 'table'
      : 'number';
}
/** A block from a line alone (Home's "Add to view", an old link): its type, its title and its width. */
export const blockOf = (ql, { type, title = '', w } = {}) => {
  const t = BLOCKS[type] ? type : guessType(ql);
  return cleanBlock({ type: t, title: title || titleFor(t, ql), ql, w: w ?? (t === 'line' ? 12 : BLOCKS[t].w) });
};

const FIRST = [
  'SHOW cost',
  'SHOW cost BY day',
  'SHOW cost BY project',
  'SHOW cost BY skill TOP 8',
  'SHOW cost BY model',
  'SHOW uses BY mcp TOP 8',
  'SHOW errors BY project TOP 8',
  'SHOW minutes BY project TOP 8',
];
/** The card the editor opens on: the first usual one this view does not have. */
export function nextCard(blocks) {
  const have = new Set(
    blocks.map((b) => {
      const q = readLine(b.ql);
      return q && toShow({ ...q, top: null });
    }),
  );
  const ql = FIRST.find((l) => !have.has(toShow({ ...parseShow(l), top: null }))) ?? 'SHOW cost BY project';
  return blockOf(ql, { type: ql === 'SHOW cost BY project' || ql === 'SHOW cost BY model' ? 'drops' : undefined });
}
