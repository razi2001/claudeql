// Draws the picture people post: web/share.mjs says what is on it, web/share-layout.mjs where it stands, web/share-window.mjs is the window
// around it. The cell is drawn by the painter of the graph itself (web/graph-draw.mjs), with its colours and its type, on a canvas of its own.
import { layCell } from './share-layout.mjs';
import { makePainter, colours } from './graph-draw.mjs';
import { measurer, shortNames, fitName } from './graph-names.mjs';
import { slice, taper, sum, lerp, pointOn } from './graph-math.mjs';
import { SHAPES, MARK } from './share.mjs';

/**
 * Where all stands in each shape, in px of the drawing. k: px of the picture for one of the drawing. foot: the last line of all. title: [its
 * foot, how wide, its size]. numbers: [how wide, their size], in a row or, with down, so far one under the other. line, the sentence: [its size,
 * how much higher the numbers stand for it, whether it is in two rows]. cell, the room of the graph: [x, y, wide, high, how much less high for a
 * sentence]. large: the radius of its largest dot at most.
 */
const FORM = {
  wide: {
    k: 2.5,
    cell: [240, 28, 368, 272, 0],
    large: 27,
    title: [45, 206, 19],
    numbers: [190, 30],
    down: 60,
    line: [13, 34],
    foot: 331,
  },
  square: {
    k: 2.5,
    cell: [28, 86, 424, 300, 46],
    large: 27,
    title: [46, 424, 22],
    numbers: [330, 30],
    line: [13.5, 56, true],
    foot: 450,
  },
  tall: {
    k: 2.25,
    cell: [28, 92, 424, 400, 58],
    large: 33,
    title: [52, 424, 25],
    numbers: [330, 34],
    line: [14.5, 58, true],
    foot: 570,
  },
};
/** What is free at the left and at the right. */
const SIDE = 28;

/**
 * Draws a picture in its full size. canvas: where; graph: cellOf(); words: wordsOf(); shape: of SHAPES; el: an element that has the colours of
 * the graph (class "shr-ink").
 */
export function drawPicture(canvas, { graph, words, shape, el }) {
  const f = FORM[shape];
  const [W, H] = [SHAPES[shape][0] / f.k, SHAPES[shape][1] / f.k];
  [canvas.width, canvas.height] = SHAPES[shape];
  // It is read back, so the processor draws it, with finer edges than the graphics chip. Not opaque, as the graph is: on Windows its letters would have edges of red and blue, made for one's own screen.
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const font = getComputedStyle(el).fontFamily || 'sans-serif';
  const width = measurer(font);
  const C = colours(el);
  const said = words.line.length > 0;

  // ---------- the cell ----------
  const [x, y, w] = f.cell;
  const h = f.cell[3] - (said ? f.cell[4] : 0);
  const layout = layCell(graph, { w, h, large: f.large });
  const hub = layout.byId.get('usage');
  // The layout keeps so much room for a name; two that would read the same once they are cut say how they differ.
  const named = layout.all.filter((b) => b.node.label);
  const short = shortNames(named.map((b) => b.node.name).filter(Boolean), 96, (t) => width(t, 13, 600));
  const nameAt = (b) => short.get(b.node.name) ?? b.node.label;
  /** What the parts of the graph share (web/graph.mjs), for a graph that stands still. */
  const s = {
    graph,
    layout,
    at: hub,
    view: hub,
    move: null,
    hot: null,
    drag: null,
    panned: false,
    mark: { body: null, t: 0 },
    cam: { x: 0, y: 0, k: 1, cx: x + w / 2, cy: y + h / 2 },
    k0: 1,
    W,
    H,
    z: 1,
    dpr: f.k,
    narrow: false,
    calm: true,
    lens: 'cost',
    key: 'cost',
    C,
    font,
    width,
    frame: 0,
    moving: false,
    sight: [],
    fields: [],
    rings: [],
    twigs: [],
    shown: [],
    gone: [],
    // Every name stands under its dot, where the layout has kept its room.
    names: {
      inkOf: () => 'strong',
      rest() {
        s.shown = named.map((b) => {
          const name = nameAt(b);
          const { says } = b.node;
          return {
            body: b,
            prio: 6,
            name,
            says,
            size: 13,
            bold: 600,
            wn: width(name, 13, 600),
            ws: says ? width(says, 12) : 0,
            cx: b.x,
            t: b.y + b.r + 4,
            lax: 0,
            light: 1,
          };
        });
      },
    },
  };
  makePainter(
    s,
    pen,
    { radiusNow: () => 1, between: () => 1 },
    {
      room: () => ({ l: 0, t: 0, r: 0, b: 0 }),
      radius: () => 1,
      says: (b) => b.node.says,
      still: () => {
        splinters();
        signal();
      },
    },
  ).draw(1000);
  /** An arm of the middle from a to b (0 to 1), where it stands in the window. */
  function piece(o, a, b) {
    return slice(
      o.line.map((v, i) => v + (i % 2 ? s.cam.cy : s.cam.cx)),
      a,
      b,
      new Array(8),
    );
  }
  /** An arm that goes down runs behind the name of the middle. What one would see of it above the name is a splinter: it goes. */
  function splinters() {
    const half = width(nameAt(hub), 13, 600) / 2 + 3;
    pen.globalAlpha = 1;
    pen.fillStyle = C.bg;
    for (const b of hub.kids)
      for (let d = hub.r; d < hub.r + 13; d += 1) {
        const [px, py] = pointOn(b.line, d / b.reach);
        if (py + s.cam.cy < hub.y + hub.r + 5 || Math.abs(px + s.cam.cx - hub.x) > half) continue;
        const wide = 1.2 + b.r * 0.035; // a little more than the painter gives it
        pen.beginPath();
        taper(pen, piece(b, 0, (d + 2) / b.reach), wide, wide);
        pen.fill();
        break;
      }
  }
  /** The signal of the app, on its way to the largest project. */
  function signal() {
    const [b] = hub.kids;
    if (!b) return;
    const [from, to] = [(hub.r + 3) / b.reach, 1 - (b.r + 3) / b.reach]; // what one sees of it
    const line = piece(b, lerp(from, to, 0.38), lerp(from, to, 0.84));
    pen.globalAlpha = 1;
    pen.fillStyle = C.acc;
    pen.beginPath();
    taper(pen, line, 1.1, 1.4);
    pen.fill();
  }

  // ---------- the words ----------
  pen.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
  const text = (t, tx, ty, px, colour, { weight = 400, align = 'left', tight = 0 } = {}) => {
    pen.font = `${weight} ${px}px ${font}`;
    if ('letterSpacing' in pen) pen.letterSpacing = `${tight * px}px`;
    pen.textAlign = align;
    pen.textBaseline = 'alphabetic';
    pen.globalAlpha = 1;
    pen.fillStyle = C[colour];
    pen.fillText(t, tx, ty);
    if ('letterSpacing' in pen) pen.letterSpacing = '0px';
  };
  // The title in one line, or its time in a second one. The dates under it.
  const [ty, tw, tpx] = f.title;
  const fits = (t) => width(t, tpx, 600) <= tw;
  const cut = words.title.slice(0, -words.time.length - 1);
  const title = fits(words.title) ? [words.title] : [fitName(cut, tw, (t) => width(t, tpx, 600)), words.time];
  title.forEach((t, i) => text(t, SIDE, ty + i * tpx * 1.18, tpx, 'strong', { weight: 600, tight: -0.01 }));
  text(words.when, SIDE, ty + (title.length - 1) * tpx * 1.18 + 20, 12, 'muted');
  // The numbers, in a column or in a row: as large as all of them have room for. Without a sentence their row ends before the address, which stands on the same line.
  const [most, big] = f.numbers;
  const nw = f.down || said ? most : Math.min(most, W - 2 * SIDE - width(MARK, 13, 600) - 24);
  const foot = f.foot - (said ? f.line[1] : 0) - (words.numbers.some((n) => n[2]) ? 15 : 0);
  const wides = (px) =>
    words.numbers.map(([v, l, m]) => Math.max(width(v, px, 300), width(l, 12), m ? width(m, 12) : 0));
  let px = big;
  while (px > 20 && (f.down ? Math.max(...wides(px)) : sum(wides(px)) + 24 * (words.numbers.length - 1)) > nw) px -= 1;
  const gap = Math.min(40, (nw - sum(wides(px))) / Math.max(1, words.numbers.length - 1));
  let nx = SIDE;
  words.numbers.forEach(([v, l, m], i) => {
    const at = foot - (f.down ? (words.numbers.length - 1 - i) * f.down : 0);
    text(v, nx - px * 0.04, at - 18, px, 'strong', { weight: 300, tight: -0.03 });
    text(l, nx, at, 12, 'muted');
    if (m) text(m, nx, at + 15, 12, 'muted');
    if (!f.down) nx += wides(px)[i] + gap;
  });
  // The sentence at the foot: its first part is the one to read.
  if (said) {
    const [one, two] = words.line;
    const [lp, , rows] = f.line;
    text(one, SIDE, f.foot - (rows ? 20 : 0), lp, 'strong', { weight: 600 });
    text(two, SIDE + (rows ? 0 : width(one, lp, 600) + 4), f.foot, lp, 'ink');
  }
  text(MARK, W - SIDE, f.foot, 13, 'ink', { weight: 600, align: 'right' });
}
