// The example picture: a month as the graph draws it, on made-up figures that add up.
import { fmt, esc } from './compare.mjs';

const EX = { x: 250, y: 214, r: 15, cost: 1241 };
/** [label, cost, x, y, radius, its leaves]. A leaf: [kind, dx, dy, radius]. */
const EX_PROJECTS = [
  [
    'checkout',
    512,
    402,
    128,
    26,
    [
      ['skill', 62, -34, 8],
      ['model', 74, 14, 10],
      ['server', 54, 56, 5],
      ['skill', 12, -62, 5],
    ],
  ],
  [
    'mobile-app',
    338,
    116,
    116,
    21,
    [
      ['model', -62, -20, 9],
      ['skill', -52, 28, 6],
      ['skill', 6, -56, 5],
    ],
  ],
  [
    'docs-site',
    201,
    372,
    330,
    16,
    [
      ['model', 58, -22, 7],
      ['server', 62, 14, 5],
      ['skill', 48, 46, 4],
    ],
  ],
  [
    'data-jobs',
    134,
    142,
    336,
    13,
    [
      ['routine', -54, 18, 7],
      ['model', -50, -22, 5],
    ],
  ],
  ['infra', 56, 62, 226, 8, []],
];
/** A line from one dot to another, bent a little. */
const bend = (x1, y1, x2, y2, by = 0.14) =>
  `M${x1} ${y1}Q${((x1 + x2) / 2 + (y2 - y1) * by).toFixed(1)} ${((y1 + y2) / 2 - (x2 - x1) * by).toFixed(1)} ${x2} ${y2}`;
/** What stands there once there is usage, drawn small and still: beside the sign-in, and where one person's own graph waits for the first session. */
export function pictureHtml(whose = 'Your team') {
  const lines = EX_PROJECTS.map(
    ([, , x, y, , kids], i) =>
      `<path d="${bend(EX.x, EX.y, x, y, i % 2 ? -0.14 : 0.14)}"/>${kids.map(([, dx, dy], j) => `<path class="far" d="${bend(x, y, x + dx, y + dy, j % 2 ? -0.18 : 0.18)}"/>`).join('')}`,
  ).join('');
  const dots = EX_PROJECTS.map(
    ([, , x, y, r, kids]) =>
      `<circle class="k-project" cx="${x}" cy="${y}" r="${r}"/>${kids.map(([k, dx, dy, kr]) => `<circle class="k-${k}" cx="${x + dx}" cy="${y + dy}" r="${kr}"/>`).join('')}`,
  ).join('');
  const names = EX_PROJECTS.map(
    ([label, cost, x, y, r]) =>
      `<text x="${x}" y="${y + r + 17}">${esc(label)}</text><text class="v" x="${x}" y="${y + r + 33}">${fmt(cost, 'usd')}</text>`,
  ).join('');
  return `<figure class="onb-pic"><svg viewBox="0 0 500 420" role="img" aria-label="${esc(`Example: a month of ${fmt(EX.cost, 'usd')}, one dot for each project, as large as what it cost`)}"><g class="ln">${lines}</g>${dots}<circle class="k-region" cx="${EX.x}" cy="${EX.y}" r="${EX.r}"/>${names}<text class="top" x="${EX.x}" y="${EX.y + EX.r + 18}">${esc(whose)}</text><text class="v" x="${EX.x}" y="${EX.y + EX.r + 34}">${fmt(EX.cost, 'usd')}</text></svg>
    <figcaption>Example, estimated at API list prices</figcaption></figure>`;
}
