// Charts over time, drawn at the real size of their box: round ticks on the left, dates under, lines or bars per step,
// and a crosshair that reads every series at the pointer. What a chart shows is worked out by plain functions
// (data in, numbers and text out), so it can be checked without a page; only mountChart touches the document.

const NS = 'http://www.w3.org/2000/svg';
const H = 220;
const BAR = 24; // the widest a bar gets; the rest of its slot is air
/** The most series a chart names. More fold into Other. */
export const MAX_SERIES = 6;

const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
const div = (cls, text) => {
  const n = document.createElement('div');
  n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

// ---------- dates, in English whatever the language of the browser ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n) => String(n).padStart(2, '0');
/** A day or an hour as rows carry it, 2026-12-17 or 2026-12-17T14, read as written: no time zone moves it. */
const cut = (s) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d))?/.exec(String(s ?? ''));
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), h: m[4] == null ? 0 : Number(m[4]) } : null;
};
const weekday = (p) => WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
const words = (make) => (s) => {
  const p = cut(s);
  return p ? make(p) : String(s ?? '');
};
/** 17 Dec */
export const fmtDay = words((p) => `${p.d} ${MONTHS[p.m - 1]}`);
/** Tue 3 Dec: a day as a tooltip names it. */
export const fmtDayLong = words((p) => `${weekday(p)} ${p.d} ${MONTHS[p.m - 1]}`);
/** Mon 15 */
export const fmtWeekday = words((p) => `${weekday(p)} ${p.d}`);
/** 14:00 */
export const fmtHour = words((p) => `${two(p.h)}:00`);
/** Wed 17 Dec · 14:00 */
export const fmtHourLong = words((p) => `${weekday(p)} ${p.d} ${MONTHS[p.m - 1]} · ${two(p.h)}:00`);
/** 17 Dec, from a day as written (2026-12-17) or from a moment, which is read in the time of this machine. */
export function dateWords(v) {
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) return fmtDay(v);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

// ---------- numbers ----------

const strip = (s) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);
const UNITS = [
  [1e3, 'K'],
  [1e6, 'M'],
  [1e9, 'B'],
];
/** Tokens and counts, three figures at most: 950, 2.8K, 124K, 8.13B. */
export function fmtShort(v) {
  if (v == null || Number.isNaN(v)) return '–';
  const a = Math.abs(v);
  if (a < 999.95) return String(Math.round(v * 10) / 10);
  for (let k = 0; k < UNITS.length; k += 1) {
    const n = a / UNITS[k][0];
    const text = n.toFixed(n < 9.995 ? 2 : n < 99.95 ? 1 : 0);
    if (Number(text) < 1000 || k === UNITS.length - 1) return `${v < 0 ? '-' : ''}${strip(text)}${UNITS[k][1]}`;
  }
  return String(v);
}
/** Dollars: $0.42, $12.40, $1,240. An amount under a cent is not shown as nothing. */
export function fmtMoney(v) {
  if (v == null || Number.isNaN(v)) return '–';
  if (v > 0 && v < 0.005) return '<$0.01';
  return Math.round(v * 100) / 100 >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : `$${v.toFixed(2)}`;
}

// ---------- the value axis ----------

const tidy = (v) => Number(v.toPrecision(12));
/** Round steps from 0 to just above max: 0, 100, 200, 300. whole: no step under 1, for things that are counted. */
export function ticksFor(max, about = 4, whole = false) {
  if (!(max > 0)) return [0, 1];
  const raw = max / about;
  const pow = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => tidy(m * pow)).find((s) => s >= raw * 0.999999);
  if (whole) step = step < 1 ? 1 : Math.ceil(step);
  const out = [];
  for (let k = 0; k < 50; k += 1) {
    out.push(tidy(k * step));
    if (k * step >= max - step * 1e-9) break;
  }
  return out;
}
/** How many decimals a step needs to be written exactly: 0.25 needs 2. */
const decimalsOf = (step) => {
  for (let d = 0; d < 9; d += 1) if (Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) return d;
  return 9;
};
/** No two labels in a row say the same: the second of a pair goes, with its line. */
function distinct(ticks, labels) {
  const keep = labels.map((l, i) => i === 0 || l !== labels[i - 1]);
  return { ticks: ticks.filter((_, i) => keep[i]), labels: labels.filter((_, i) => keep[i]) };
}
const TIMES = {
  minutes: [
    [90, 60, ' h'],
    [0, 1, ' min'],
  ],
  seconds: [
    [5400, 3600, ' h'],
    [90, 60, ' min'],
    [0, 1, ' s'],
  ],
};
/**
 * The ticks of the value axis and what each says, as precise as the step between them:
 * $0.00 $0.01 $0.02, never $0.01 twice. unit: usd, tokens, count, minutes or seconds.
 * Returns { ticks: [value], labels: [text] }.
 */
export function axisFor(max, unit = 'count', about = 4) {
  if (unit === 'usd') {
    const ticks = ticksFor(max, about);
    const d = Math.max(decimalsOf(tidy(ticks[1] - ticks[0])), 0);
    const places = d === 1 ? 2 : d;
    return distinct(
      ticks,
      ticks.map(
        (t) => `$${t.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })}`,
      ),
    );
  }
  let scale = 1;
  let suffix = '';
  let whole = true;
  if (TIMES[unit]) {
    [, scale, suffix] = TIMES[unit].find(([floor]) => max >= floor);
    whole = scale === 1;
  }
  const ticks = ticksFor(max / scale, about, whole);
  if (!TIMES[unit]) [scale, suffix] = [...UNITS].reverse().find(([u]) => ticks[ticks.length - 1] >= u) ?? [1, ''];
  const shown = TIMES[unit] ? ticks : ticks.map((t) => t / scale);
  const d = Math.min(decimalsOf(tidy(shown[1] - shown[0])), 4);
  return distinct(
    TIMES[unit] ? ticks.map((t) => tidy(t * scale)) : ticks,
    shown.map((t) => (t === 0 && !TIMES[unit] ? '0' : `${strip(t.toFixed(d))}${suffix}`)),
  );
}

// ---------- the time axis ----------

/** Which labels fit under the plot: every step-th one, counted back from the last, so the spacing is even. */
function xLabels(n, width, each) {
  const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(width / each))));
  const out = [];
  for (let i = n - 1; i >= 0; i -= step) out.unshift(i);
  return out;
}
/**
 * The ticks under a chart by the hour. Two days or less: every 3, 4, 6 or 12 hours, as 09:00. More: one a day, at midnight, as Mon 15.
 * times: hours as rows carry them. room: how many labels fit. Returns [{ i, label }].
 */
export function hourTicks(times, room = 8) {
  const at = times.map((t, i) => ({ i, p: cut(t), t })).filter((x) => x.p);
  if (times.length <= 48) {
    const step = [3, 4, 6, 12].find((s) => at.filter((x) => x.p.h % s === 0).length <= room) ?? 12;
    const days = new Set(at.map((x) => x.t.slice(0, 10))).size;
    return at
      .filter((x) => x.p.h % step === 0)
      .map((x) => ({ i: x.i, label: days > 1 && x.p.h === 0 ? fmtWeekday(x.t) : fmtHour(x.t) }));
  }
  const nights = at.filter((x) => x.p.h === 0);
  const step = Math.max(1, Math.ceil(nights.length / Math.max(1, room)));
  return nights.filter((_, k) => (nights.length - 1 - k) % step === 0).map((x) => ({ i: x.i, label: fmtWeekday(x.t) }));
}

/**
 * Every step of a period, so a chart has no holes: the hours or days from `from` to the last one known, or the weeks between the first and the last.
 * have: the steps the rows hold, sorted. now: this hour or this day, written the same way. A period by the hour runs to the end of its last day.
 */
export function fillTimes(have, { grain = 'day', from = null, now = null } = {}) {
  const last = [...have, ...(now && grain !== 'week' ? [now] : [])].sort().pop();
  const first = grain === 'week' ? have[0] : (from ?? have[0]);
  if (!first || !last) return [...have];
  const hour = grain === 'hour';
  const ms = (s) => {
    const p = cut(s);
    return Date.UTC(p.y, p.m - 1, p.d, hour ? p.h : 0);
  };
  const step = hour ? 3600000 : grain === 'week' ? 7 * 86400000 : 86400000;
  const stop = hour ? ms(`${last.slice(0, 10)}T23`) : ms(last);
  const out = [];
  for (let t = ms(hour ? `${first.slice(0, 10)}T00` : first); t <= stop && out.length < 5000; t += step)
    out.push(new Date(t).toISOString().slice(0, hour ? 13 : 10));
  return out;
}

// ---------- series ----------

/** The last step where any series has something: what comes after has not been reported yet, and is not drawn. -1 when none has. */
export function lastData(series) {
  let end = -1;
  for (const s of series)
    for (let i = s.values.length - 1; i > end; i -= 1)
      if (s.values[i] > 0) {
        end = i;
        break;
      }
  return end;
}
/** The day data stopped, when that is more than a day before now; null otherwise. last, now: a day or an hour as rows carry them. */
export function staleSince(last, now) {
  const a = cut(last);
  const b = cut(now);
  if (!a || !b) return null;
  return (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000 > 1 ? String(last).slice(0, 10) : null;
}
/**
 * One series per value of the second split, biggest first, each with a value for every step. No more than `max`: the smallest fold into Other.
 * Returns [{ name, values, tone }]: tone is the place in the colour order, 'o' for Other.
 */
export function splitSeries(rows, { time, other, measure, times, max = MAX_SERIES, label = (v) => String(v || '–') }) {
  const at = new Map(times.map((t, i) => [t, i]));
  const by = new Map();
  for (const r of rows) {
    const i = at.get(r[time]);
    if (i == null) continue;
    const k = r[other] ?? '';
    if (!by.has(k)) by.set(k, { k, total: 0, values: times.map(() => 0) });
    by.get(k).values[i] += r[measure] ?? 0;
    by.get(k).total += r[measure] ?? 0;
  }
  const ranked = [...by.values()].sort((a, b) => b.total - a.total || (String(a.k) < String(b.k) ? -1 : 1));
  // What the server already added up as Other stays last, with what does not fit here.
  const named = ranked.filter((s) => s.k !== 'Other');
  const keep = named.length < ranked.length || ranked.length > max ? named.slice(0, max - 1) : ranked;
  const out = keep.map((s, j) => ({ name: label(s.k), values: s.values, tone: j }));
  const rest = ranked.filter((s) => !keep.includes(s));
  if (rest.length)
    out.push({ name: 'Other', values: times.map((_, i) => rest.reduce((a, s) => a + s.values[i], 0)), tone: 'o' });
  return out;
}

/** The last day of the period a result was read for ({ from, days }), or null where it does not say. */
const endOf = ({ from, days }) =>
  cut(from) && days > 0
    ? new Date(Date.parse(`${from.slice(0, 10)}T12:00:00Z`) + (days - 1) * 86400000).toISOString().slice(0, 10)
    : null;
/**
 * What a block over time draws, from the result of its query: { times, grain, unit, bars, series, stale }.
 * data: { columns, rows, from, days } as a SHOW query returns it. type: 'bars' stacks the second split, anything else draws a line for each.
 * stale: the day data stopped, when it stopped more than a day ago.
 */
export function timeSpec(data, type, { now = Date.now(), label, max = MAX_SERIES, known = null } = {}) {
  const splits = data.columns.filter((c) => c.type === 'split');
  const m = data.columns.find((c) => c.type === 'measure');
  const time = splits.find((c) => c.time);
  const other = splits.find((c) => !c.time);
  const grain = time.key;
  // Now as the server writes it, so the last step is the same one on both sides.
  const nowKey = new Date(now).toISOString().slice(0, grain === 'hour' ? 13 : 10);
  // The steps end where the period does: after the Sunday of a week that is over nothing was read, and that is not a zero.
  const over = endOf(data);
  const endKey = over && over < nowKey.slice(0, 10) ? `${over}${grain === 'hour' ? 'T23' : ''}` : nowKey;
  const have = [...new Set(data.rows.map((r) => r[time.key]))].sort();
  const times = fillTimes(have, { grain, from: data.from, now: endKey });
  let series;
  if (other)
    series = splitSeries(data.rows, {
      time: time.key,
      other: other.key,
      measure: m.key,
      times,
      max,
      ...(label ? { label } : {}),
    });
  else {
    const at = new Map(times.map((t, i) => [t, i]));
    const values = times.map(() => 0);
    for (const r of data.rows) if (at.has(r[time.key])) values[at.get(r[time.key])] += r[m.key] ?? 0;
    series = [{ name: m.label, values, tone: 0 }];
  }
  // known: a day that has data elsewhere (the workspace's last one): up to it, nothing here is a true zero, not missing.
  const last =
    known && lastData(series) >= 0
      ? times.filter((t) => String(t).slice(0, 10) <= String(known).slice(0, 10)).length - 1
      : -1;
  const end = Math.max(lastData(series), last);
  const stale = grain === 'week' || end < 0 ? null : staleSince(times[end], [endKey, ...have].sort().pop());
  // A step that is not over (this hour, today, this week), or a week that began before the period, holds less than the others: drawn lighter.
  const partial =
    grain === 'week'
      ? times
          .map((_, i) => i)
          .filter(
            (i) =>
              (data.from && times[i] < data.from) ||
              Date.parse(`${times[i]}T00:00:00Z`) + 7 * 86400000 > Date.parse(`${nowKey}T00:00:00Z`) + 86400000,
          )
      : times.flatMap((t, i) => (t === nowKey ? [i] : []));
  return {
    times,
    grain,
    unit: m.unit,
    bars: type === 'bars',
    series,
    stale,
    ...(partial.length ? { partial } : {}),
    ...(last >= 0 ? { end } : {}),
  };
}

// ---------- drawing ----------

/**
 * Where everything of a chart goes, at a width. spec: { series: [{ name, values, tone? }], bars, fmt?, and either
 * times: [day or hour per step] with grain and unit, or labels: [text per step] }.
 * With times, the steps after the last one with data (or after spec.end, when it is later) are left empty; with labels, every step is drawn.
 * A line breaks at a null value (a step with no data), never drops to 0.
 */
export function chartPlan(spec, W) {
  const { series } = spec;
  const times = spec.times ?? null;
  const n = (times ?? spec.labels).length;
  const grain = spec.grain ?? (times && String(times[0]).length > 10 ? 'hour' : 'day');
  const bars = Boolean(spec.bars);
  const stacked = bars && series.length > 1;
  const fmt = spec.fmt ?? ((v) => (spec.unit === 'usd' ? fmtMoney(v) : fmtShort(v)));
  const sums = Array.from({ length: n }, (_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const max = Math.max(0, ...(stacked ? sums : series.flatMap((s) => s.values)));
  const raw = ticksFor(max);
  const axis = spec.unit
    ? axisFor(max, spec.unit)
    : distinct(
        raw,
        raw.map((t) => fmt(t)),
      );
  const top = axis.ticks[axis.ticks.length - 1];
  const end = times ? Math.max(lastData(series), Math.min(spec.end ?? -1, n - 1)) : n - 1;
  const left = Math.ceil(Math.max(...axis.labels.map((l) => l.length)) * 6.6) + 12;
  const Ht = spec.height > 80 ? Math.round(spec.height) : H;
  const pad = { l: left, r: 12, t: 10, b: 24 };
  const pw = Math.max(1, W - pad.l - pad.r);
  const ph = Ht - pad.t - pad.b;
  const band = pw / n;
  const x = (i) => (bars ? pad.l + band * (i + 0.5) : n === 1 ? pad.l + pw / 2 : pad.l + (i / (n - 1)) * pw);
  const y = (v) => pad.t + ph - (v / top) * ph;
  const hover = times ? times.map(grain === 'hour' ? fmtHourLong : fmtDay) : spec.labels;
  const xticks =
    times && grain === 'hour'
      ? hourTicks(times, Math.max(2, Math.floor(pw / 64)))
      : xLabels(n, pw, 64).map((i) => ({ i, label: times ? fmtDay(times[i]) : spec.labels[i] }));
  // What the tooltip and the spoken line call a step: with its weekday, as "Tue 3 Dec".
  const long = grain === 'hour' ? fmtHourLong : grain === 'day' ? fmtDayLong : fmtDay;
  const when = times ? times.map(long) : spec.labels;
  for (const i of times ? (spec.partial ?? []) : [])
    if (when[i]) when[i] += grain === 'week' ? ', not a whole week' : ', not over yet';
  // The exact value, for the tooltip: the page may give a longer form than the one on the axis.
  const exact = spec.exact ?? fmt;
  // The steps after the last one with data, when data stopped days ago: left empty, with a word that says so, not as zeros.
  const stale = times && spec.stale && end >= 0 && end < n - 1 ? spec.stale : null;
  return {
    W,
    H: Ht,
    n,
    pad,
    pw,
    ph,
    band,
    x,
    y,
    top,
    axis,
    xticks,
    end,
    hover,
    bars,
    stacked,
    fmt,
    series,
    stale,
    when,
    exact,
  };
}

/** The runs of steps with a value, up to `end`: [[i, …], …]. A null value splits a line. */
export function linePieces(values, end) {
  const out = [];
  for (let i = 0; i <= end; i += 1) {
    if (values[i] == null || Number.isNaN(values[i])) continue;
    const p = out.at(-1);
    if (p && p.at(-1) === i - 1) p.push(i);
    else out.push([i]);
  }
  return out;
}

const toneOf = (s, j) => s.tone ?? j;
/** One bar, or one piece of a stack, from y0 up by h. Only the top of a bar is rounded. */
function barPath(x0, y0, w, h, round) {
  const r = round ? Math.min(4, w / 2, h) : 0;
  const f = (v) => Number(v.toFixed(2));
  return r
    ? `M${f(x0)},${f(y0)}V${f(y0 - h + r)}Q${f(x0)},${f(y0 - h)} ${f(x0 + r)},${f(y0 - h)}H${f(x0 + w - r)}Q${f(x0 + w)},${f(y0 - h)} ${f(x0 + w)},${f(y0 - h + r)}V${f(y0)}Z`
    : `M${f(x0)},${f(y0)}V${f(y0 - h)}H${f(x0 + w)}V${f(y0)}Z`;
}

/** A piece of a line in parts: what touches a step that is not whole (part) apart from the rest. Two parts share their point. */
function cutAt(piece, part) {
  const out = [];
  let was = null;
  for (let k = 1; k < piece.length; k += 1) {
    const light = part.has(piece[k - 1]) || part.has(piece[k]);
    if (light === was) out.at(-1).push(piece[k]);
    else out.push([piece[k - 1], piece[k]]);
    was = light;
  }
  return out.length ? out : [piece];
}

/** The chart as SVG text: grid, ticks, and the lines or bars. Names and labels are escaped. */
export function chartSvg(spec, W, plan = chartPlan(spec, W)) {
  const { n, pad, pw, ph, band, x, y, top, axis, xticks, end, hover, bars, stacked, series, stale, H } = plan;
  const out = [];
  const label = `${series.map((s) => s.name).join(', ')} from ${hover[0]} to ${hover[n - 1]}`;
  out.push(
    `<svg xmlns="${NS}" class="tc-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(label)}">`,
  );
  if (stale) {
    // Where no data came in yet: the plot stays empty from the last step with data to the end, and says the day it stopped.
    const x0 = bars ? x(end) + band / 2 : x(end);
    const wv = pad.l + pw - x0;
    if (wv > 92)
      out.push(
        `<text class="tc-void-t" x="${(x0 + wv / 2).toFixed(1)}" y="${pad.t + 16}" text-anchor="middle">No data since ${esc(fmtDay(stale))}</text>`,
      );
  }
  axis.ticks.forEach((t, k) => {
    out.push(`<line class="${t ? 'tc-grid' : 'tc-base'}" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/>`);
    out.push(
      `<text class="tc-tick" x="${pad.l - 8}" y="${y(t) + 3.5}" text-anchor="end">${esc(axis.labels[k])}</text>`,
    );
  });
  for (const { i, label: text } of xticks) {
    const anchor = bars || n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    out.push(`<text class="tc-tick" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}">${esc(text)}</text>`);
  }
  const part = new Set(spec.partial ?? []);
  if (bars) {
    const w = Math.max(2, Math.min(BAR, band - 2));
    for (let i = 0; i < n; i += 1) {
      const parts = series.map((s, j) => ({ v: s.values[i] ?? 0, tone: toneOf(s, j) })).filter((p) => p.v > 0);
      let base = pad.t + ph;
      parts.forEach((p, k) => {
        const last = k === parts.length - 1;
        const full = (p.v / top) * ph;
        const h = stacked ? Math.max(1, full) : Math.max(2, full);
        // A hair of the surface between two pieces of a stack, when the piece is tall enough to give it.
        const gap = stacked && !last && h > 3 ? 1 : 0;
        out.push(
          `<path class="tc-bar${stacked ? ` tc-f${p.tone}` : ''}${part.has(i) ? ' tc-part' : ''}" data-i="${i}" d="${barPath(x(i) - w / 2, base, w, h - gap, last)}"/>`,
        );
        base -= h;
      });
    }
  } else if (end >= 0) {
    series.forEach((s, j) => {
      const tone = toneOf(s, j);
      const pieces = linePieces(s.values, end);
      if (!pieces.length) return;
      const pt = (i) => `${x(i).toFixed(1)},${y(s.values[i]).toFixed(1)}`;
      // A step into or out of one that is not whole is a lighter piece of the line.
      const cuts = part.size ? pieces.flatMap((p) => cutAt(p, part)) : pieces;
      const path = (list) => list.map((p) => `M${p.map(pt).join('L')}${p.length === 1 ? 'h0' : ''}`).join('');
      const light = cuts.filter((p) => p.some((i, k) => part.has(i) || (k && part.has(p[k - 1]))));
      const d = path(cuts.filter((p) => !light.includes(p)));
      if (d) out.push(`<path class="tc-line tc-s${tone}" d="${d}"/>`);
      if (light.length) out.push(`<path class="tc-line tc-s${tone} tc-part" d="${path(light)}"/>`);
      // The last point is marked, so the reader sees where the line stands now.
      const last = pieces.at(-1).at(-1);
      out.push(
        `<circle class="tc-dot tc-f${tone}" cx="${x(last).toFixed(1)}" cy="${y(s.values[last]).toFixed(1)}" r="4"/>`,
      );
    });
  }
  out.push(`<rect class="tc-hit" x="${pad.l}" y="0" width="${pw}" height="${H}"/></svg>`);
  return out.join('');
}

/** What the pointer reads at one step: the series with their values, largest first. Empty after the last step with data, and where nothing is known. */
export function readAt(plan, i) {
  if (i > plan.end) return [];
  const rows = plan.series
    .map((s, j) => ({ name: s.name, tone: toneOf(s, j), value: s.values[i] ?? null }))
    .filter((r) => r.value != null); // not known: that is no zero
  return rows.length > 1 ? rows.sort((a, b) => b.value - a.value) : rows;
}

/** The chart a finger reads: { svg, hide }. Safari takes no focus away for a tap on a plain place, so the next press elsewhere hides the label. */
let held = null;
globalThis.document?.addEventListener?.(
  'pointerdown',
  (e) => {
    if (held && !held.svg.contains(e.target)) {
      held.hide();
      held = null;
    }
  },
  true,
);

/**
 * Draws a chart into `box`, and again whenever its width changes. spec: see chartPlan.
 * A shorter form draws too: { labels: [text per step], series: [{ name, values }], bars, fmt }.
 */
export function mountChart(box, spec) {
  box.classList.add('tc');
  let at = -1;
  const many = spec.series.length > 1;
  box.classList.toggle('several', many);
  const draw = () => {
    const W = Math.floor(box.clientWidth);
    if (W < 40) return;
    const plan = chartPlan(spec, W);
    const { n, pad, pw, ph, band, x, y, series, fmt } = plan;
    // Our own markup, with every name escaped: no style and no handler in it.
    box.innerHTML = chartSvg(spec, W, plan);
    const svg = box.firstElementChild;
    const marks = [...svg.querySelectorAll('[data-i]')];
    const cross = el('line', { class: 'tc-cross', y1: pad.t, y2: pad.t + ph });
    const dots = plan.bars ? [] : series.map((s, j) => el('circle', { class: `tc-dot tc-f${toneOf(s, j)}`, r: 4.5 }));
    const hover = el('g', { class: 'tc-hover' });
    if (!plan.bars) hover.append(cross, ...dots);
    svg.insertBefore(hover, svg.lastElementChild);
    const tip = div('tc-tip');
    box.append(tip);
    if (many) {
      // The names sit over the plot, right under the title of the card.
      // Each name says its total over the period, so the reader can compare without hovering.
      const legend = div(`tc-legend${plan.bars ? ' sq' : ''}`);
      const key = (cls, name, total) => {
        const item = div('tc-key');
        const i = document.createElement('i');
        i.className = cls;
        const v = document.createElement('b');
        v.className = 'tc-key-v';
        v.textContent = fmt(total);
        item.append(i, document.createTextNode(name), v);
        return item;
      };
      const sum = (list) => list.reduce((a, v) => a + (v ?? 0), 0);
      series.forEach((s, j) => legend.append(key(`tc-b${toneOf(s, j)}`, s.name, sum(s.values))));
      box.prepend(legend);
    }

    // What the pointer reads, said once more for a screen reader when the arrow keys move it.
    const live = div('tc-live sr-only');
    live.setAttribute('aria-live', 'polite');
    box.append(live);
    const exact = plan.exact;
    const show = (i, said = false) => {
      at = i;
      const on = i >= 0 && i < n;
      box.classList.toggle('on', on);
      marks.forEach((m) => m.classList.toggle('on', on && Number(m.dataset.i) === i));
      if (!on) return;
      const read = readAt(plan, i);
      hover.classList.toggle('off', !read.length);
      cross.setAttribute('x1', x(i));
      cross.setAttribute('x2', x(i));
      dots.forEach((d, j) => {
        d.setAttribute('cx', x(i));
        d.setAttribute('cy', y(series[j].values[i] ?? 0));
      });
      // Pieces of a stack, or several lines: their total closes the list.
      const totalRow = () => {
        const row = div('tc-tip-r tc-tip-sum');
        const val = document.createElement('b');
        val.textContent = exact(read.reduce((a, r) => a + r.value, 0));
        row.append(document.createTextNode('Total'), val);
        return row;
      };
      tip.replaceChildren(
        div('tc-tip-h', plan.when[i]),
        ...(read.length
          ? read.map((r) => {
              const row = div('tc-tip-r');
              const key = document.createElement('i');
              key.className = `tc-b${r.tone}`;
              const val = document.createElement('b');
              val.textContent = exact(r.value);
              row.append(key, val, ...(many ? [document.createTextNode(r.name)] : []));
              return row;
            })
          : [div('tc-tip-r tc-tip-none', 'No data')]),
        ...(many && read.length > 1 && plan.stacked ? [totalRow()] : []),
      );
      if (said) {
        const parts = read.length ? read.map((r) => `${many ? `${r.name} ` : ''}${exact(r.value)}`) : ['no data'];
        live.textContent = `${plan.when[i]}: ${parts.join(', ')}.`;
      }
      const tw = tip.offsetWidth;
      const tx = x(i) + 12 + tw > W ? x(i) - 12 - tw : x(i) + 12;
      tip.style.setProperty('left', `${Math.max(0, tx)}px`);
      tip.style.setProperty('top', `${svg.getBoundingClientRect().top - box.getBoundingClientRect().top + pad.t}px`);
    };
    const nearest = (clientX) => {
      const px = clientX - svg.getBoundingClientRect().left;
      const i = plan.bars ? Math.floor((px - pad.l) / band) : Math.round(((px - pad.l) / pw) * (n - 1));
      return Math.max(0, Math.min(n - 1, i));
    };
    svg.addEventListener('pointermove', (e) => show(nearest(e.clientX)));
    svg.addEventListener('pointerdown', (e) => {
      show(nearest(e.clientX));
      held = { svg, hide: () => show(-1) };
    });
    svg.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch') show(-1);
    });
    svg.addEventListener('blur', () => show(-1));
    // Keyboard: the chart takes focus on its last step with data; the arrows move a step, Home and End go to the ends.
    svg.addEventListener('focus', () => {
      if (svg.matches(':focus-visible')) show(Math.max(0, plan.end), true);
    });
    svg.addEventListener('keydown', (e) => {
      const keys = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
      if (!(e.key in keys)) return;
      e.preventDefault();
      const from = at < 0 ? Math.max(0, plan.end) : at;
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? Math.max(0, plan.end) : from + keys[e.key];
      show(Math.max(0, Math.min(n - 1, to)), true);
    });
  };
  let last = 0;
  const fit = () => {
    const w = Math.floor(box.clientWidth);
    if (w !== last) {
      last = w;
      draw();
    }
  };
  fit(); // drawn before its size is watched: a box that grows while it is told its size is an error in Safari's console
  new ResizeObserver(fit).observe(box);
}

// ---------- names, and lists of bars ----------
