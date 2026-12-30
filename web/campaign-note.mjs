// What the note says of a campaign (web/notes.mjs asks here, web/note.mjs draws): what it found, since when, the weeks of its yes or no, and each question
// with what agents answered. A campaign has its own time, so nothing here knows the period of the graph. Tested in test/campaign-words.test.mjs.
import { plural } from './compare.mjs';
import { measuredIn, measuredText } from './results.mjs';
import { moreCauses, resultHtml, resultLines, turnWords, splitAsk, themeName } from './campaign-results.mjs';
import { FEW, saidParts } from './question-time.mjs';
import { questionWeeks } from './question-weeks.mjs';
import { askWords, asksDiffer, hasSaid, isResult, noneWords, whenAsked } from './campaign-words.mjs';

/** Questions in the note; the rest is on the campaign's page. */
const MOST = 5;
const enc = encodeURIComponent;

/** Its number is what one question was answered, not how far it is to its goal: that question stands under it, and not a second time in the list. */
const saysLead = (c) => Boolean(c.lead) && isResult(c);
/**
 * The part of a campaign's note that the list of campaigns already knows: its figure with since when, the question it answers, and the weeks.
 * c: of GET /api/app/campaigns; waits: why nothing came yet, in words, for one that has no answer. asked: the list the other questions come into.
 */
export function campaignFound(c, waits = '') {
  const measured =
    c.measures > 0 ? { of: 'measured', title: 'Measured', wait: Math.min(MOST, c.measures), rows: [] } : null;
  if (!hasSaid(c)) {
    const n = Math.min(MOST, c.questions ?? 0);
    return { figure: null, text: waits, asked: n ? { title: 'What it asks', wait: n, rows: [] } : null, measured };
  }
  const t = c.time;
  // Its number says what they say now, or how many tasks answered; the line says since when, else how many answers and the days they came in.
  const [, tasks, answered = ''] = /^(.+ (?:tasks?|runs?))( answered)?$/.exec(c.says.text) ?? [];
  const line = tasks
    ? `${answered} ${whenAsked(c)}`.trim()
    : t?.turn && saysLead(c)
      ? saidParts(t, c.says.text, c.lead.good)[1].trim()
      : [/%/.test(c.says.text) ? `${c.says.n} of ${c.says.of}` : '', whenAsked(c)].filter(Boolean).join(', ');
  const drawn = t ? questionWeeks(t, { size: 'note', live: Boolean(c.active) }) : '';
  const others = (c.questions ?? 0) - (saysLead(c) ? 1 : 0);
  return {
    when: whenAsked(c),
    over: saysLead(c) ? splitAsk(c.lead.text).ask : '',
    ...(saysLead(c) && c.questions > 1 && c.lead.no ? { overNo: c.lead.no } : {}),
    figure: { text: tasks ?? c.says.text },
    line: ['', line],
    ...(drawn
      ? {
          chart: { html: drawn },
          chartLabel:
            saysLead(c) || c.questions < 2 || !c.lead?.no ? 'Yes each week' : `Question ${c.lead.no}, yes each week`,
        }
      : {}),
    asked:
      others > 0
        ? {
            ...{ title: saysLead(c) ? 'Other questions' : 'Results', first: !saysLead(c), tall: true, rows: [] },
            wait: Math.min(MOST, others),
            ...(others > MOST && c.id
              ? { more: { href: `#/c/${enc(c.id)}`, text: `${plural(others - MOST, 'more question')}` } }
              : {}),
          }
        : null,
    measured,
  };
}

/**
 * What is in a campaign: each question the note does not lead with, with what agents answered since it was first asked, or what it waits for; and
 * what the tasks measured. { asked, measured: { title, rows } }
 */
export async function campaignMore(node, ctx, api) {
  const c = node.data;
  if (!hasSaid(c) && !c.questions && !c.measures) return null;
  try {
    const d = await api(`/api/app/campaigns/${enc(node.key)}?days=all`);
    const asks = d.items.filter((i) => i.type === 'question');
    // Of a draft too it is "not asked yet".
    const on = c.active || c.status?.state === 'draft';
    // Before the first answer the note says above what they wait for: a row has only what is its own.
    const none = !asks.some((it) => it.data?.n > 0);
    const row = (it) =>
      it.data?.n > 0
        ? answerRow(it, node.key, asks, on)
        : waitRow(it, node.key, asks, on, none && { differ: asksDiffer(asks) });
    return {
      // Its number is the one it has on the page.
      asked: asks
        .map((it, i) => ({ it, no: i + 1 }))
        .filter(({ it }) => !(saysLead(c) && it.id === c.lead.id))
        .slice(0, MOST)
        .map(({ it, no }) => ({ ...row(it), ...(asks.length > 1 ? { no } : {}) })),
      measured: measuredOf(d.items),
    };
  } catch {
    return { asked: [], measured: { rows: [] } };
  }
}
const isLive = (it, on) => Boolean(on && it.active !== false);
/** A question nobody answered yet: that, and why. none: nobody answered any of them, { differ: they are asked at different times }. */
const waitRow = (it, campaign, items, on, none = null) => {
  const { state, why } = noneWords(it, items, isLive(it, on));
  const plain = none && it.active !== false && !it.data?.asked;
  return {
    ...{ ask: true, off: true, label: splitAsk(it.text).ask, full: it.text, chg: null },
    href: `#/c/${enc(campaign)}?q=${enc(it.id)}`,
    text: plain ? '' : state,
    sub: !plain ? why : none.differ ? askWords(it, items).when : '',
  };
};
/** What the tasks measured: the figure of the task in the middle, and of how many tasks that is. */
function measuredOf(items) {
  const list = items.filter((i) => i.type === 'measure' && i.data?.n > 0).slice(0, MOST);
  const n = Math.max(0, ...list.map((i) => i.data.n));
  return { title: measuredIn(n), rows: list.map((i) => ({ label: i.text, text: measuredText(i), chg: null })) };
}
/** A question of a campaign with what agents answer: "86% yes since 6 Dec, 48% before", "Flaky test env, 12 of 40", "7 answers". */
export function answerRow(it, campaign, items = [], on = true) {
  const x = it.data;
  const top = (x.themes ?? []).find((t) => t.slug !== 'none') ?? x.themes?.[0];
  const text = it.time
    ? saidParts(it.time, it.says, it.good).join('')
    : top
      ? `${themeName(top)}, ${top.count} of ${x.n}`
      : plural(x.n, 'answer');
  const { why } = askWords(it, items, isLive(it, on));
  // A share says of how many answers it is; "3 of 9" does already.
  const of = turnWords(it) || (x.n > FEW ? plural(x.n, 'answer') : '');
  const sub = [of, why].filter(Boolean).join('. ');
  const lines = resultLines(it, 2);
  return {
    ...(sub ? { sub } : {}),
    ask: true,
    label: splitAsk(it.text).brief,
    result: resultHtml(lines, moreCauses(it, lines)),
    count: x.n,
    full: `${it.text} ${plural(x.n, 'answer')}`,
    href: `#/c/${enc(campaign)}?q=${enc(it.id)}`,
    text,
    chg: null,
  };
}
