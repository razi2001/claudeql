// The result of a question in one look, the same on the page of a campaign and in its note: a short question, and a line for its yes and its no, or for each
// of the causes named most, with a bar and a figure. Plain functions that return words or HTML.
import { esc, plural } from './compare.mjs';
import { namedOf, yesOf } from './campaign-words.mjs';
import { dayWords } from './period.mjs';
import { FEW, partOf } from './question-time.mjs';
import { themeLabel } from './results.mjs';

/** Causes in the overview: the rest is with the answers. */
const TOP = 3;

export const themeName = (t) => (t.slug === 'none' ? 'None' : themeLabel(t.label ?? t.slug));

const ASKS = /^(what|which|who|where|when|why|how|did|do|does|was|were|is|are|has|have|had|could|can|would)\b/i;
/** A list to choose from: "tests, code-search or another cause". */
const isList = (s) => /,| or /.test(s);
/**
 * A question and the list one chooses from, which many write into it: "What took the most steps: tests, review or another cause?" is
 * { ask: "What took the most steps?", choices: "tests, review or another cause" }. brief: the question without its "and not …" for a narrow line.
 */
export function splitAsk(text) {
  const all = String(text ?? '').trim();
  let [ask, choices] = [all, ''];
  const inside = /^([^:(?]{8,}?)\s*[:(]\s*([^?]+?)\)?\s*\?$/.exec(all);
  const after =
    /^([^?]{8,}\?)\s+(?:(?:please )?(?:answer|choose|pick|say|one|options?|choices)\b[^:]*:\s*)?([^?]+?)\.?$/i.exec(
      all,
    );
  if (inside && ASKS.test(inside[1]) && isList(inside[2])) [ask, choices] = [`${inside[1]}?`, inside[2]];
  else if (after && ASKS.test(after[1]) && isList(after[2])) [ask, choices] = [after[1], after[2]];
  const cut = /^(.{16,}?),? (?:and not|not just|rather than|instead of) .+\?$/i.exec(ask);
  return { ask, choices, brief: cut && ASKS.test(cut[1]) ? `${cut[1]}?` : ask };
}

/** A bar: n of all in the colour of campaigns. Few answers are pieces one can count. */
export function barHtml(n, all) {
  const gap = all > 1 && all <= FEW ? 1.4 : 0;
  const w = (100 - gap * (all - 1)) / all;
  const parts = gap
    ? Array.from({ length: all }, (_, i) => [i * (w + gap), w, i < n])
    : [
        [0, (n / all) * 100, true],
        [(n / all) * 100, 100 - (n / all) * 100, false],
      ].filter((p) => p[1] > 0);
  return `<svg class="rs-b" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">${parts
    .map(
      ([x, wide, on]) => `<rect${on ? ' class="on"' : ''} x="${x.toFixed(2)}" width="${wide.toFixed(2)}" height="8"/>`,
    )
    .join('')}</svg>`;
}
/** The lines of a result: [{ label, text, n, all, no? }]. A no is an answer like a yes: it has its own line, also where nobody said it. Where the answers turned on a day, they count from that day. Of causes named as often as each other all are there or none. */
export function resultLines(it, top = TOP) {
  const x = it.data;
  if (!x?.n) return [];
  if (it.kind === 'yes_no') {
    const { n: all, yes: n } = it.time?.turn?.now ?? { n: x.n, yes: yesOf(x, it) };
    const yes = partOf({ n: all, yes: n });
    const whole = /^(\d+)%$/.exec(yes); // the two shares are 100% together, however they are rounded
    return [
      { label: 'Yes', text: yes, n, all },
      { label: 'No', text: whole ? `${100 - whole[1]}%` : partOf({ n: all, yes: all - n }), n: all - n, all, no: true },
    ];
  }
  const all = it.sinceDay?.n ?? x.n;
  const list = namedOf(it).list.filter((t) => t.now > 0);
  const [last, next] = [list[top - 1]?.now, list[top]?.now];
  const shown = last === next && list[0]?.now > last ? list.filter((t) => t.now > last) : list;
  return shown.slice(0, top).map((t) => ({ label: themeName(t), text: partOf({ n: all, yes: t.now }), n: t.now, all }));
}
/** How many causes the lines leave out. */
export const moreCauses = (it, lines) =>
  it.kind === 'yes_no' || !it.data?.n ? 0 : namedOf(it).list.filter((t) => t.now > 0).length - lines.length;
/** Which answers a result counts, where they turned on a day: "The last 65 answers, since 6 Dec. 48% before". Else ''. */
export function turnWords(it) {
  const now = it.time?.turn ? { ...it.time.turn.now, day: it.time.turn.day } : it.sinceDay;
  if (!now) return '';
  const before = it.time?.turn ? `. ${partOf(it.time.turn.before)} before` : '';
  return `The last ${plural(now.n, 'answer')}, since ${dayWords(now.day)}${before}`;
}
export const resultHtml = (lines, more = 0) =>
  lines.length
    ? `<span class="rs">${lines.map((l) => `<span class="rs-l${l.n === Math.max(...lines.map((x) => x.n)) ? ' top' : ''}${l.no ? ' no' : ''}"><span class="rs-t">${esc(l.label)}</span>${barHtml(l.n, l.all)}<b class="rs-n num">${esc(l.text)}</b></span>`).join('')}${more > 0 ? `<span class="rs-m">${more} more</span>` : ''}</span>`
    : '';
