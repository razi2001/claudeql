// What a campaign asks, in words and as ClaudeQL, and the slides of an analysis.
import { toQL, tokenize } from './ql.mjs';
import { esc } from './compare.mjs';
import { cardBody, toneOf } from './cards.mjs';
import { campaignCard } from './results.mjs';
import { claudeButton, quoted } from './claude.mjs';
import { pct, u, claudeLink, fmtBig, chartBox } from './ui.mjs';
import { icon } from './icons.mjs';
import { ME } from './api.mjs';

/** Words the language knows that are not keywords. */
const WORDS = new Set(['any', 'change', 'yes/no', 'text']);
/** A ClaudeQL line with its words colored: keywords, fields, operators, values. */
const highlight = (src) =>
  tokenize(src)
    .map((t) => {
      const cls =
        t.type === 'word' && WORDS.has(t.value)
          ? 'k'
          : { keyword: 'k', field: 'f', op: 'o', string: 's', number: 'n', word: 'w' }[t.type];
      return cls ? `<span class="t-${cls}">${esc(t.text)}</span>` : esc(t.text);
    })
    .join('');

export const fmtVal = (v, it) =>
  v == null ? '–' : it.flag ? pct(v) : it.metric === 'minutes' ? (v < 1 ? '< 1 min' : `${fmtBig(v)} min`) : fmtBig(v);
/** The proof of a slide: the card of its line, with its figure over it. */
function slideChart(s) {
  const { head, body } = cardBody(s, { tall: true, days: s.data?.days, people: ME.people, chartBox, fmtVal });
  return `<div class="brief-chart is-${esc(s.type)} lq-t-${toneOf(s)}${s.type === 'number' ? ' bd-stat' : ''}">${head ? `<div class="vw-h">${head}</div>` : ''}${body}</div>`;
}
/**
 * One slide: the finding, the words behind it, the chart that proves it, and the next step.
 * o, for slides that are not a view's brief: again (false for no link to write it again), done (the last button's words).
 */
export function slideHtml(s, b, i, n, o = {}) {
  // What the slide's campaign collected so far, when the view carries it.
  const camp = s.campaign ? (b.campaigns ?? []).find((c) => c.id === s.campaign.id) : null;
  const next = [
    s.campaign
      ? `<a class="btn primary" href="#/c/${u(s.campaign.id)}">${icon('flag')}${s.campaign.active ? 'Open' : 'Turn on'} ${esc(s.campaign.name)}</a>`
      : '',
    s.ask ? claudeButton({ label: 'Act on it with Claude', prompt: s.ask, tone: 'quiet' }) : '',
  ].join('');
  return `<article class="brief">
    <div class="brief-n">${i + 1} / ${n}</div>
    <h2 class="brief-title">${esc(s.title)}</h2>
    ${s.text ? `<p class="brief-text">${esc(s.text)}</p>` : ''}
    ${camp ? `<div class="brief-camp">${campaignCard(camp, RESULT_HELPERS)}</div>` : ''}
    ${s.ql ? slideChart(s) : ''}
    ${next ? `<div class="brief-next">${next}</div>` : ''}
    <footer class="brief-foot"><button type="button" class="btn" id="br-prev"${i ? '' : ' disabled'}>${icon('left')}Back</button>
      <span class="brief-dots">${Array.from({ length: n }, (_, k) => `<button type="button" data-slide="${k}" class="${k === i ? 'on' : ''}" aria-label="Slide ${k + 1}"></button>`).join('')}</span>
      ${o.again === false ? '' : `<a class="btn ghost" id="br-again" href="${esc(claudeLink(`/claudeql:board Write the brief of the view ${quoted(b.name)} (id ${b.id}) again from today's data.`))}">Rewrite brief</a>`}
      ${i < n - 1 ? `<button type="button" class="btn primary" id="br-next">Next${icon('right')}</button>` : `<button type="button" class="btn primary" id="br-done">${o.done ?? 'Open the view'}</button>`}</footer></article>`;
}

/** What a campaign's card needs from this page. */
const RESULT_HELPERS = { esc, fmtVal };
/** One piece of data as its ClaudeQL line, coloured: a question starts with ASK, a measure with MEASURE. */
export const cpLine = (it) => {
  const conditions = it.conditions ?? [];
  if (it.type === 'question') {
    try {
      return highlight(toQL({ ...it, conditions, text: it.text || '…' }));
    } catch {
      return esc(it.text ?? '');
    }
  }
  let rest = '';
  try {
    rest = highlight(toQL({ conditions }));
  } catch {
    rest = '';
  }
  return `<span class="t-k">MEASURE</span> <span class="t-f">${esc(it.metric ?? '')}</span> ${rest}`;
};
