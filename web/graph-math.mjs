// Small sums and curves the graph is drawn with (web/graph.mjs). A line of the graph is a cubic of eight numbers:
// [x0, y0, x1, y1, x2, y2, x3, y3]. Nothing here knows of dots or pages; what a frame calls often writes into an array it is given.
export const TAU = 2 * Math.PI;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** 0 before a, 1 after b, and soft at both ends. */
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeOut = (t) => 1 - (1 - t) ** 3;
export const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3);
export const sum = (list) => list.reduce((a, b) => a + b, 0);
/** A number between 0 and 1 that is always the same for the same words: the graph has no dice. */
export const hash = (s) => {
  let h = 7;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return h / 9973;
};
/** An angle between -π and π. */
export const turn = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

/** A line from a body to a tip: it leaves in a direction that is `out` off the straight one, and arrives with a little sway. Written into o. */
export function curve(o, ax, ay, bx, by, out, sway) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1e-9;
  const a = Math.atan2(dy, dx) + out;
  o[0] = ax;
  o[1] = ay;
  o[2] = ax + Math.cos(a) * len * 0.36;
  o[3] = ay + Math.sin(a) * len * 0.36;
  o[4] = bx - dx * 0.34 - dy * sway;
  o[5] = by - dy * 0.34 + dx * sway;
  o[6] = bx;
  o[7] = by;
  return o;
}
/** How far a line sways, from its name: to either side, never quite straight. */
export const swayOf = (name) => {
  const h = hash(name) - 0.5;
  return Math.sign(h || 1) * (0.035 + Math.abs(h) * 0.13);
};
/** The straight way between the ends of a line. */
export const lengthOf = (c) => Math.hypot(c[6] - c[0], c[7] - c[1]);
export const pointOn = (c, t) => {
  const u = 1 - t;
  const [a, b, d, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [a * c[0] + b * c[2] + d * c[4] + e * c[6], a * c[1] + b * c[3] + d * c[5] + e * c[7]];
};
/** The part of a line between two of its times, into o (which may be c itself). */
export function slice(c, t0, t1, o) {
  for (let i = 0; i < 2; i += 1) {
    const p = c[i],
      q = c[i + 2],
      r = c[i + 4],
      s = c[i + 6];
    const a0 = p + (q - p) * t0,
      b0 = q + (r - q) * t0,
      d0 = r + (s - r) * t0,
      e0 = a0 + (b0 - a0) * t0,
      f0 = b0 + (d0 - b0) * t0;
    const a1 = p + (q - p) * t1,
      b1 = q + (r - q) * t1,
      d1 = r + (s - r) * t1,
      e1 = a1 + (b1 - a1) * t1,
      f1 = b1 + (d1 - b1) * t1;
    o[i] = e0 + (f0 - e0) * t0;
    o[i + 2] = e0 + (f0 - e0) * t1;
    o[i + 4] = e1 + (f1 - e1) * t0;
    o[i + 6] = e1 + (f1 - e1) * t1;
  }
  return o;
}
/** Adds the outline of a line to the open path of a pen: half as wide as h0 at the body and h1 at the tip. */
export function taper(pen, c, h0, h1) {
  const ax = c[2] - c[0],
    ay = c[3] - c[1],
    al = Math.hypot(ax, ay) || 1;
  const bx = c[6] - c[4],
    by = c[7] - c[5],
    bl = Math.hypot(bx, by) || 1;
  const nx = -ay / al,
    ny = ax / al,
    mx = -by / bl,
    my = bx / bl;
  const p = h0 * 0.5 + h1 * 0.5,
    q = h0 * 0.2 + h1 * 0.8;
  pen.moveTo(c[0] + nx * h0, c[1] + ny * h0);
  pen.bezierCurveTo(c[2] + nx * p, c[3] + ny * p, c[4] + mx * q, c[5] + my * q, c[6] + mx * h1, c[7] + my * h1);
  pen.lineTo(c[6] - mx * h1, c[7] - my * h1);
  pen.bezierCurveTo(c[4] - mx * q, c[5] - my * q, c[2] - nx * p, c[3] - ny * p, c[0] - nx * h0, c[1] - ny * h0);
  pen.closePath();
}
