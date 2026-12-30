// How the pictures of scripts/pictures.mjs look and move: the colours of the app, the two shapes, the dots, arms, faces and words, and the moves.
import fs from 'node:fs';
import path from 'node:path';
import { lerp, smooth, sum, curve, taper, pointOn, swayOf } from '../web/graph-math.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

// ---------- how it looks ----------

const FONT = 'Inter,"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif';
/** The colours of the app in one theme, by the names they have in web/style.css. */
export function coloursOf(dark) {
  const css =
    fs.readFileSync(path.join(ROOT, 'web', 'style.css'), 'utf8') +
    fs.readFileSync(path.join(ROOT, 'web', 'css', 'graph.css'), 'utf8');
  const read = (name) => {
    const v = new RegExp(`--${name}:\\s*([^;]+);`).exec(css)[1].trim();
    const ref = /^var\(--([\w-]+)\)$/.exec(v);
    if (ref) return read(ref[1]);
    const both = /^light-dark\(((?:[^(),]|\([^)]*\))+),\s*((?:[^()]|\([^)]*\))+)\)$/.exec(v);
    return both ? both[dark ? 2 : 1].trim() : v;
  };
  const ground = /body\.graphed \{ --bg: light-dark\((#\w+), (#\w+)\)/.exec(css); // the graph has a ground of its own
  const out = { bg: ground[dark ? 2 : 1] };
  for (const k of [
    'raise',
    'line',
    'line-2',
    'line-3',
    'ink',
    'strong',
    'muted',
    'acc',
    'acc-ink',
    'fibre',
    'k-project',
    'k-routine',
  ])
    out[k] = read(k);
  // The soft violet of the app on the white of the note, as one colour: it covers the edge of the note.
  const [r, g, b, part] = read('acc-soft')
    .match(/[\d.]+/g)
    .map(Number);
  out.soft = mix(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`, out.raise, part);
  // A project is paler than in the app, as it shows what one does not look at: the agent that is open is then the one strong colour.
  out.pale = mix(out['k-project'], out.bg, 0.5);
  return out;
}
/** So much of the colour a, the rest of b. Both as #rrggbb. */
export const mix = (a, b, part) =>
  `#${[1, 3, 5]
    .map((i) => Math.round(lerp(parseInt(b.slice(i, i + 2), 16), parseInt(a.slice(i, i + 2), 16), part))) // prettier-ignore
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;

/**
 * The two shapes, each laid out for itself: the app with its graph and, beside or under it, the note of the agent that is open. GitHub shows the
 * wide one 838 px wide and the one for phones 324 px. The smallest letters, 14 px and 13.5 px, are then still larger than 12 px on the screen.
 *
 * k: the radius of a dollar. size: of the letters (cssOf). bar: how high it is; projects: where it says how many. edge: where the note begins.
 * sun: the middle of the company; faces: how far above it they stand, their radius and the step to the next; total, per: how far from it its amount
 * stands. at: the projects, the largest first and then round the company like the hands of a clock: x, y, where the name goes (b: under the dot, r:
 * right of it, l: left of it) and how much higher. arm: how thick the arms are; bend, turn: how far they turn, those of the company and that of the agent.
 * star: the agent that stands out, on the edge of its note; ask, name, how, sum, each: the words there (each: a line of its own, on a phone).
 * put: when it is asked, and what. box: what it speaks in, with its corners; tip: where that points up to it, half as wide as it starts, and where it starts; says: its two lines;
 * asked: how many runs were asked. rule: the line above the last one. once: the last line, with its left and right end; row: how far it reaches up and
 * down, and out at both sides.
 */
export const WIDE = {
  w: 864,
  h: 476,
  k: 1.2,
  size: {
    company: 14.5,
    project: 15,
    price: 15,
    total: 36,
    ask: 18,
    name: 22,
    sum: 54,
    said: 24,
    more: 16.5,
    row: 17,
    small: 14.5,
    letter: 14,
  },
  bar: 44,
  projects: 240,
  edge: 500,
  sun: [214, 262],
  faces: [-40, 13, 19.5],
  total: 17,
  per: 42,
  gap: 8,
  arm: 1,
  bend: 0.28,
  turn: 0.2,
  at: {
    checkout: [404, 306, 'b'],
    'mobile-app': [192, 424, 'r'],
    'data-pipeline': [72, 366, 'b'],
    'docs-site': [62, 212, 'b'],
    'design-system': [142, 102, 'l'],
    infra: [310, 108, 'r'],
  },
  star: [500, 136],
  ask: [526, 46],
  name: [568, 102],
  how: [568, 125],
  sum: [565, 178],
  put: [568, 214],
  box: [526, 228, 312, 88, 12],
  tip: [540, 188, 9, 552],
  says: [
    [546, 264],
    [546, 295],
  ],
  asked: [526, 343],
  rule: 368.5,
  once: [526, 430, 838],
  row: [50, 20, 12],
};
export const PHONE = {
  w: 360,
  h: 496,
  narrow: true,
  k: 0.8,
  size: {
    company: 14,
    project: 14,
    price: 14,
    total: 26,
    ask: 16,
    name: 17,
    sum: 31,
    said: 20,
    more: 15.5,
    row: 15.5,
    small: 13.5,
    letter: 13.4,
  },
  bar: 36,
  projects: 219,
  edge: 256,
  sun: [198, 148],
  faces: [-27, 9.5, 14],
  total: 10,
  per: 28,
  gap: 6,
  arm: 0.75,
  bend: -0.24,
  turn: -0.2,
  at: {
    checkout: [92, 202, 'r', -15],
    'mobile-app': [48, 86, 'b'],
    'data-pipeline': [138, 64, 'r'],
    'docs-site': [302, 60, 'b'],
    'design-system': [304, 146, 'b'],
    infra: [270, 226, 'r'],
  },
  star: [50, 280],
  ask: [96, 276],
  name: [96, 307],
  how: [96, 325],
  sum: [340, 311],
  each: [340, 326],
  put: [70, 350],
  box: [20, 359, 320, 60, 10],
  tip: [50, 326, 7],
  says: [
    [36, 384],
    [36, 407],
  ],
  asked: [20, 438],
  rule: 448.5,
  once: [20, 481, 340],
  row: [27, 9, 8],
};
/** The pictures of README.md: docs/images/<name>-dark.svg and -light.svg. */
export const SHAPES = { team: WIDE, 'team-phone': PHONE };
/**
 * What a link to the repository shows: the name, the sentence of the README and the way through the same picture. A chat shows it 600 px wide or less,
 * so no letter is smaller than 28 px. The words keep away from the edges: some places cut them off.
 */
export const LINK = {
  w: 1280,
  h: 640,
  narrow: true,
  k: 1.6,
  size: { project: 30, price: 30, total: 52, name: 36, amount: 58, said: 42, more: 30, small: 28, letter: 28 },
  brand: [80, 132],
  line: [80, 230, 60],
  when: [80, 538],
  arm: 2,
  bend: 0.3,
  turn: 0.3,
  sun: [724, 170],
  faces: [-52, 22, 34],
  total: 24,
  per: 64,
  at: { checkout: [950, 142] },
  star: [1140, 306],
  name: [1058, 298],
  sum: [1058, 360],
  put: [616, 428],
  box: [616, 448, 584, 130, 16],
  tip: [1140, 382],
  says: [
    [646, 504],
    [646, 549],
  ],
};

const num = (v) => String(Math.round(v * 10) / 10).replace(/^(-?)0\./, '$1.');
export const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
/** Words at x, y in the look of the class cls (cssOf). then: quieter ones after them, on the same line. */
export const say = ([x, y], cls, s, then = '') =>
  `<text x="${num(x)}" y="${num(y)}" class="${cls}">${esc(s)}${then && `<tspan class="k" dx="4"> ${esc(then)}</tspan>`}</text>`;

/** A pen that writes down what the app's taper() draws with it. */
export function pen() {
  let d = '';
  const at = (...p) => p.map(num).join(' ');
  return {
    moveTo: (...p) => {
      d += `M${at(...p)}`;
    },
    lineTo: (...p) => {
      d += `L${at(...p)}`;
    },
    bezierCurveTo: (...p) => {
      d += `C${at(...p)}`;
    },
    closePath: () => {
      d += 'Z';
    },
    get d() {
      return d;
    },
  };
}
/**
 * An arm of the graph, drawn with the app's own curve: it grows out of the edge of a circle of radius r at a, thick there (h0, half its width), turns
 * a little and arrives thin at b (h1). name: how it sways, as in the app. Answers the curve, for the light that runs on it.
 */
export function arm(ink, a, r, b, name, bend, h0, h1) {
  const way = Math.atan2(b[1] - a[1], b[0] - a[0]) + bend;
  const root = [a[0] + Math.cos(way) * (r - 4), a[1] + Math.sin(way) * (r - 4)];
  const c = curve(new Float64Array(8), ...root, b[0], b[1], bend, swayOf(name));
  taper(ink, c, h0, h1);
  return c;
}
/** Arms one after the other as one line: { d, long (how long it is, near enough) }. */
export function lineOf(...arms) {
  const d = arms
    .map((c, i) => `${i ? 'L' : 'M'}${num(c[0])} ${num(c[1])}C${[...c.slice(2)].map(num).join(' ')}`)
    .join('');
  const points = arms.flatMap((c) => Array.from({ length: 41 }, (_, i) => pointOn(c, i / 40)));
  return { d, long: sum(points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]))) };
}

export const circle = ([x, y], r, more) => `<circle cx="${num(x)}" cy="${num(y)}" r="${num(r)}" ${more}/>`;
/**
 * A dot, as large as what it costs, with a hole in the ground round it. The app also shows what came on top since the month before, as a ring
 * (web/graph-draw.mjs). Not here: nothing on the page says what a ring means, and eight of nine strangers asked.
 */
export const dot = (C, at, r, colour = 'k-routine', ground = 'bg') =>
  circle(at, r + 1.5, `fill="${C[ground]}"`) + circle(at, r, `fill="${C[colour]}"`);
/** The dashed line, as large as a dot was, that the app leaves round what is left of it after a cut. */
export const outline = (C, at, r, colour) =>
  circle(at, r - 0.6, `fill="none" stroke="${C[colour]}" stroke-width="1.25" stroke-dasharray="3 3"`);
/**
 * The people of the team, as the app shows them in a list: a circle with a first letter, in the order of the alphabet and never in that of a cost.
 * They stand on the white of the company.
 */
export const faces = (C, [x, y, r, step], names) =>
  names
    .map((n) => n[0].toUpperCase())
    .sort()
    .map((letter, i) => {
      const at = [x + (i - (names.length - 1) / 2) * step, y];
      return (
        circle(at, r + 1.5, `fill="${C.raise}"`) +
        circle(at, r, `fill="${C.bg}" stroke="${C['line-3']}"`) +
        say([at[0], y + r * 0.36], 'a', letter)
      );
    })
    .join('');
/** An icon of the app (web/icons.mjs) with its middle at x, y. */
export const icon = (C, [x, y], px, inside) =>
  `<g transform="translate(${num(x - px / 2)} ${num(y - px / 2)}) scale(${Math.round((px / 24) * 1000) / 1000})" fill="none" stroke="${C.muted}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inside}</g>`;
/** The box an agent speaks in, with a point that leads up to it. */
export function speech(C, S, fill = 'raise') {
  const [x, y, w, h, r] = S.box;
  const [px, py, half = r, from = px] = S.tip;
  return (
    `<path d="M${x + r} ${y}H${from - half}L${px} ${py}L${from + half} ${y}H${x + w - r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}H${x + r}q${-r} 0 ${-r} ${-r}V${y + r}q0 ${-r} ${r} ${-r}Z" ` +
    `fill="${C[fill]}" stroke="${C.acc}" stroke-width="${num(r * (fill === 'raise' ? 0.15 : 0.11))}" stroke-linejoin="round"/>`
  );
}

/** The look of the words: sizes and weights of the app, larger where they must be read in two seconds. */
export function cssOf(C, { size, narrow }) {
  const look = {
    c: [size.company, 600, 'strong', 0],
    n: [size.project, 600, 'strong', 0],
    p: [size.price, 600, 'strong', 0],
    v: [size.project, 400, 'muted', 0], // the projects the way does not lead through: quieter
    g: [size.price, 400, 'ink', 0],
    t: [size.total, 400, 'strong', -0.03],
    o: [size.ask, narrow ? 400 : 600, 'strong', 0], // on a phone it stands right over the name of the agent, and one of the two leads
    h: [size.name, 600, 'strong', -0.01],
    x: [size.sum, 400, 'strong', -0.035],
    u: [size.amount, 600, 'strong', -0.02],
    q: [size.said, 600, 'strong', -0.01],
    w: [size.more, 400, 'strong', 0],
    i: [size.row, 400, 'strong', 0],
    j: [size.small, 400, 'ink', 0],
    k: [size.small, 400, 'muted', 0],
    a: [size.letter, 550, 'ink', 0],
  };
  return (
    `text{font-family:${FONT};font-variant-numeric:tabular-nums}` +
    Object.entries(look)
      .filter(([, [px]]) => px)
      .map(
        ([k, [px, weight, colour, apart]]) =>
          `.${k}{font-size:${px}px;font-weight:${weight};letter-spacing:${apart}em;fill:${C[colour]}}`,
      )
      .join('') +
    `.a,.m{text-anchor:middle}.e{text-anchor:end}.fb{fill:${C.fibre}}.ln{fill:none;stroke:${C.line}}`
  );
}

// ---------- how it moves ----------

/**
 * When what happens, in seconds. The picture says all of it at once, and its words stand still. Then the agent that stands out runs once a day instead
 * of every hour (once), and goes back (back): words and amounts all at that moment, its dot in the time turn. It does that ROUNDS times and rests as it began. Whoever scrolls to it later
 * comes in at any second: two of three then still see what it says first.
 */
export const CUT = { once: 8, back: 12.6, turn: 0.8, round: 20 };
const ROUNDS = 4;

/** The moves of a picture, each a class with its keyframes. */
export function reel() {
  const known = [];
  const pc = (t) => `${Math.round((t / CUT.round) * 1e4) / 100}%`;
  const add = (keys, pace, more = '') => {
    const name = `m${known.length.toString(36)}`;
    const body = keys.map(([t, css]) => `${pc(t)}{${css}}`).join('');
    known.push(`@keyframes ${name}{${body}}.${name}{animation:${name} ${CUT.round}s ${pace} ${ROUNDS};${more}}`);
    return name;
  };
  return {
    /** Is there from a to b, whole at once and gone at once. times: [[a, b], …], in their order. */
    there: (...times) =>
      add(
        [
          [0, times[0][0] ? 'opacity:0' : 'opacity:1'],
          ...times.flatMap(([a, b]) => [
            ...(a ? [[a, 'opacity:1']] : []),
            ...(b < CUT.round ? [[b, 'opacity:0']] : []),
          ]),
        ],
        'step-end',
      ),
    /** Goes from its whole size to the part k of it, round the point at, and back again. */
    shrink: ([x, y], k) => {
      const way = (a, from, to) =>
        Array.from({ length: 9 }, (_, i) => [a + (CUT.turn * i) / 8, lerp(from, to, smooth(0, 1, i / 8))]);
      return add(
        [[0, 1], ...way(CUT.once, 1, k), ...way(CUT.back, k, 1), [CUT.round, 1]].map(([t, size]) => [
          t,
          `transform:scale(${Math.round(size * 1000) / 1000})`,
        ]),
        'linear',
        `transform-origin:${num(x)}px ${num(y)}px`,
      );
    },
    /**
     * A light that runs along a line (lineOf) from its start to its end, in so many seconds, each time one of these seconds comes: so the app shows
     * what is at work. A small dot and no thread: a thread that stands still in a photo of the page looked like a mistake to seven of nine. It is
     * not there when nothing moves.
     */
    light: ({ d, long }, colour, ground, width, takes, times) => {
      const [from, to] = [`stroke-dashoffset:${Math.ceil(width)}`, `stroke-dashoffset:${-Math.ceil(long)}`];
      const cls = add(
        [
          [0, from],
          ...times.flatMap((t) => [
            [t, from],
            [t + takes, `${to};animation-timing-function:step-end`], // back in one jump: nobody sees it on its way
            [t + takes + 0.02, from],
          ]),
          [CUT.round, from],
        ],
        'cubic-bezier(.45,.05,.55,.95)',
      );
      const bead = (stroke, w) => `<path d="${d}" stroke="${stroke}" stroke-width="${w}"/>`;
      return `<g fill="none" stroke-linecap="round" stroke-dasharray=".1 2000" stroke-dashoffset="${Math.ceil(width)}" class="${cls}">${bead(ground, width + 4)}${bead(colour, width)}</g>`;
    },
    css: () => known.join('\n'),
  };
}
