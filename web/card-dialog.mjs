// The dialog that makes a card of a view, or changes one: the card itself is drawn beside the form as one chooses.
// web/card-choices.mjs says what can be chosen, web/cards.mjs draws the card, web/views.mjs and web/view-page.mjs open the dialog.
import { esc } from './compare.mjs';
import { BLOCKS, WIDTHS, MAX_BLOCKS, MAX_TITLE, MAX_TEXT, cleanBlock } from './boards.mjs';
import { MEASURES, parseShow, toShow } from './show.mjs';
import { bare, cardInner, lastDayOf, readLine, titleFor, toneOf, WIDTH_NAMES } from './cards.mjs';
import {
  SHAPES,
  SPLITS,
  shapeOf,
  typeOf,
  fitLine,
  measuresFor,
  splitsFor,
  blockOf,
  nextCard,
} from './card-choices.mjs';

/** How long the name of a view may be. */
export const NAME_MAX = 40;
const $ = (el, s) => el.querySelector(s);
const $$ = (el, s) => [...el.querySelectorAll(s)];

// ---------- the form ----------

const field = (label, inner) => `<label class="vw-f"><span>${label}</span>${inner}</label>`;
const options = (list, cur) =>
  list
    .map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`)
    .join('');
const SHAPE_ICON = {
  number: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  time: '<path d="M3 17l5-6 4 3 8-9"/><path d="M3 21h18"/>',
  drops: '<circle cx="8.5" cy="13" r="6"/><circle cx="18.5" cy="14" r="3.5"/>',
  bars: '<path d="M3 5h17M3 12h11M3 19h6"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M10 4v16"/>',
  answers: '<path d="M4 5h16v11H9l-5 4z"/>',
  text: '<path d="M4 6h16M4 11h16M4 16h9"/>',
};
const shapeIcon = (s) =>
  `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SHAPE_ICON[s]}</svg>`;

/**
 * The fields for what the form says now (F), as HTML. camps: the campaigns one can choose from, null until they are read;
 * campsBad: why they could not be; dest: the views the card can go to, when that is asked.
 */
function formHtml(F, k, { camps, campsBad, dest }) {
  const { icon } = k;
  const q = F.q;
  const time = q.by.find((x) => ['day', 'week', 'hour'].includes(x));
  const things = q.by.filter((x) => x !== time);
  const cur = things.join(',');
  const can = splitsFor(q).filter((x) => x !== 'person' || !k.hidden?.()); // names are hidden: no card is by person
  const splits = [
    ...(F.shape === 'time' ? [['', 'Nothing']] : []),
    ...SPLITS.filter(([v]) => can.includes(v) || v === cur),
  ];
  if (cur && !splits.some(([v]) => v === cur))
    splits.push([cur, things.map((t) => SPLITS.find(([v]) => v === t)?.[1] ?? t).join(' and ')]);
  const projects = [...new Set([...k.projects(), ...q.where.filter((w) => w.f === 'project').map((w) => w.v)])];
  const inP = q.where.find((w) => w.f === 'project')?.v ?? '';
  const rest = q.where.filter((w) => w.f !== 'project');
  const figs = measuresFor(q);
  const lineShape = ['number', 'time', 'drops', 'bars', 'table'].includes(F.shape);
  return `<fieldset class="vw-shapes"><legend class="sr-only">Show it as</legend>${SHAPES.map(([s, l]) => `<label title="${l}"><input type="radio" name="shape" value="${s}"${F.shape === s ? ' checked' : ''}>${shapeIcon(s)}<span>${l}</span></label>`).join('')}</fieldset>
      ${
        lineShape
          ? `
        ${
          F.shape === 'table'
            ? `<fieldset class="vw-figs"><legend>Show</legend>${figs.map((m) => `<label><input type="checkbox" name="m" value="${m}"${q.measures.includes(m) ? ' checked' : ''}><span>${esc(MEASURES[m].label)}</span></label>`).join('')}</fieldset>`
            : field(
                'Show',
                `<select name="measure">${options(
                  figs.map((m) => [m, MEASURES[m].label]),
                  q.measures[0],
                )}</select>`,
              )
        }
        ${F.shape === 'number' ? '' : field('By', `<select name="split">${options(splits, cur)}</select>`)}
        ${
          F.shape === 'time'
            ? field(
                'Each',
                `<select name="step">${options([['day', 'Day'], ['week', 'Week'], ...(time === 'hour' ? [['hour', 'Hour']] : [])], time)}</select>`,
              ) +
              field(
                'Drawn as',
                `<select name="type">${options(
                  [
                    ['line', things.length ? 'Lines' : 'Line'],
                    ['bars', 'Bars'],
                  ],
                  F.type,
                )}</select>`,
              )
            : ''
        }
        ${field('In', `<select name="project">${options([['', 'Every project'], ...projects.map((p) => [p, p])], inP)}</select>`)}
        ${rest.length ? `<div class="vw-f"><span>Only</span><div class="vw-only">${rest.map((w, i) => `<button type="button" class="vw-tag" data-drop="${i}" aria-label="Remove ${esc(w.f)} ${esc(w.v)}">${esc(w.v)}${icon('x')}</button>`).join('')}</div></div>` : ''}`
          : ''
      }
      ${F.shape === 'answers' ? (camps == null ? `<p class="vw-hint">${esc(campsBad || 'Reading your campaigns…')}</p>` : camps.length ? field('Campaign', `<select name="campaign">${options([...(F.campaign && camps.some((c) => c.id === F.campaign) ? [] : [['', 'Choose one']]), ...camps.map((c) => [c.id, c.name])], F.campaign)}</select>`) : '<p class="vw-hint">You have no campaign yet. <a href="#/new" data-go>New campaign</a></p>') : ''}
      ${F.shape === 'text' ? field('Text', `<textarea name="text" rows="5" maxlength="${MAX_TEXT}">${esc(F.text)}</textarea>`) : ''}
      ${field('Title', `<input name="title" maxlength="${MAX_TITLE}" value="${esc(F.title)}" placeholder="${esc(lineShape ? titleFor(F.type, F.ql) : F.shape === 'answers' ? 'The name of the campaign' : 'None')}">`)}
      ${field(
        'Width',
        `<select name="w">${options(
          WIDTHS.map((w) => [w, WIDTH_NAMES[w]]),
          F.w,
        )}</select>`,
      )}
      ${dest ? field('Add to', `<select name="to">${options([['', 'A new view']], F.to)}${dest.map((v) => `<option value="${esc(v.id)}"${v.id === F.to ? ' selected' : ''}${v.blocks >= MAX_BLOCKS ? ' disabled' : ''}>${esc(v.name)}${v.blocks >= MAX_BLOCKS ? ' (full)' : ''}</option>`).join('')}</select>`) + (F.to === '' ? field('Its name', `<input name="name" maxlength="${NAME_MAX}" value="${esc(F.name)}">`) : '') : ''}
      ${lineShape ? `<details class="vw-line"${F.line ? ' open' : ''}><summary>Write it as a line</summary><input name="ql" maxlength="400" spellcheck="false" autocomplete="off" aria-label="SHOW line" value="${esc(F.ql)}"><p class="vw-hint">SHOW cost BY day, project WHERE skill = "deploy" LAST 30d TOP 8</p></details>` : ''}`;
}

// ---------- the dialog ----------

/** Makes cardDialog(). k: the app's helpers, as viewPages(k) has them. draw, cardKit: of web/views.mjs. */
export function cardDialogOf({ k, draw, cardKit }) {
  const { api, icon } = k;
  let dialog = null; // the open one: there is one at a time

  /**
   * The dialog that makes a card or changes one, with the card itself drawn as one chooses. Answers { block (with its data), to, name },
   * or null. o: { title, ok, block (the one to change), blocks (those the view has), days, dest: [{ id, name, blocks }] to ask
   * which view it goes to }.
   */
  function cardDialog({ title, ok, block = null, blocks = [], days, dest = null }) {
    const start = block ?? nextCard(blocks);
    // F: what the form says. The line is kept as parsed (q) and as written (ql): the choices change the first, the field the second.
    const F = {
      shape: shapeOf(start),
      type: start.type,
      title: start.title ?? '',
      w: start.w,
      own: Boolean(block),
      q: readLine(start.ql) ?? parseShow('SHOW cost'),
      ql: start.ql ?? 'SHOW cost',
      text: start.text ?? '',
      campaign: start.campaign ?? '',
      line: false,
      to: dest ? (dest.find((v) => v.blocks < MAX_BLOCKS)?.id ?? '') : null,
      name: 'My view',
    };
    if (F.title === titleFor(start.type, start.ql)) F.title = ''; // it was never named: the field says what it will be called
    let camps = null;
    let campsBad = '';
    let turn = 0;
    let timer = 0;
    let shown = null; // the card as the server drew it last
    const d = document.createElement('dialog');
    d.className = 'lq-dialog vw-dlg';
    d.setAttribute('aria-labelledby', 'vw-dlg-t');
    const made = () => {
      const base = { type: F.shape === 'time' || F.shape === 'bars' ? F.type : F.shape, title: F.title.trim(), w: F.w };
      const b =
        F.shape === 'text'
          ? { ...base, text: F.text }
          : F.shape === 'answers'
            ? { ...base, campaign: F.campaign }
            : { ...base, ql: F.ql };
      if (F.shape === 'answers' && !F.campaign) throw new Error('Choose a campaign');
      const clean = cleanBlock(b, 0);
      return clean.title || !clean.ql ? clean : { ...clean, title: titleFor(clean.type, clean.ql) };
    };
    const problem = () => {
      try {
        made();
        return '';
      } catch (e) {
        return e.message.replace(/^Block 1: /, '');
      }
    };

    const say = (msg) => {
      $(d, '.vw-dlg-e').textContent = msg;
    };
    /** A note with nothing in it is no card yet: its button waits for the first word. */
    const wait = () => {
      $(d, '[type="submit"]').disabled = F.shape === 'text' && !F.text.trim() && !F.title.trim();
    };
    /** Draws the card as the form says it now, a moment after the last choice. */
    const preview = (now = false) => {
      clearTimeout(timer);
      wait();
      const mine = (turn += 1);
      shown = null;
      const bad = problem();
      const box = $(d, '.vw-pre');
      if (bad) {
        say(F.shape === 'answers' || (F.shape === 'text' && !F.text.trim()) ? '' : bad);
        box.innerHTML = '';
        return;
      }
      say('');
      box.classList.add('wait');
      timer = setTimeout(
        async () => {
          try {
            const b = made();
            const read1 = await draw([b], days);
            const [got] = read1.blocks;
            if (mine !== turn || !d.isConnected) return;
            shown = got;
            box.innerHTML = `<section class="lq-card vw-c is-${b.type} lq-t-${toneOf(got)}">${cardInner(got, cardKit(days, lastDayOf(read1)))}</section>`;
            k.mount(box);
          } catch (e) {
            if (mine === turn) say(e.message);
          } finally {
            if (mine === turn) box.classList.remove('wait');
          }
        },
        now ? 0 : 250,
      );
    };
    const redraw = (focus) => {
      $(d, '.vw-form').innerHTML = formHtml(F, k, { camps, campsBad, dest });
      if (focus) ($(d, `[name="${focus}"]:checked`) ?? $(d, `[name="${focus}"]`))?.focus();
    };
    /** Takes a new parsed line: the field below says it too. */
    const setQ = (q) => {
      F.q = fitLine(F.shape, q);
      F.type = typeOf(F.shape, F.q, F.shape === 'time' ? F.type : null);
      F.ql = toShow(F.q);
    };
    const setShape = (s) => {
      F.shape = s;
      if (['text', 'answers'].includes(s)) F.type = s;
      else {
        if (s === 'time') F.type = F.q.by.filter((x) => !['day', 'week', 'hour'].includes(x)).length ? 'bars' : 'line';
        setQ(F.q);
      }
      if (!F.own) F.w = s === 'time' ? 12 : BLOCKS[F.type].w;
      if (s === 'answers' && camps == null) {
        api('/api/app/campaigns?days=30')
          .then(
            (r) => {
              camps = r.campaigns.map((c) => ({ id: c.id, name: c.name }));
              F.campaign ||= (r.campaigns.find((c) => c.collected > 0) ?? camps[0])?.id ?? '';
            },
            (e) => {
              campsBad = e.message;
            },
          )
          .then(() => {
            if (d.isConnected && F.shape === 'answers') {
              redraw();
              preview(true);
            }
          });
      }
    };
    d.innerHTML = `<div class="lq-dialog-h"><h2 id="vw-dlg-t">${esc(title)}</h2><button type="button" class="icon-btn" data-x aria-label="Close">${icon('x')}</button></div>
      <form class="vw-dlg-b" novalidate><div class="vw-form"></div><div class="vw-side"><div class="vw-pre" aria-label="Preview" role="group"></div></div>
      <div class="vw-dlg-f"><p class="vw-dlg-e" role="alert"></p><button type="button" class="btn" data-x>Cancel</button><button type="submit" class="btn primary">${esc(ok)}</button></div></form>`;
    if (F.shape === 'answers') setShape('answers');
    redraw();
    document.body.append(d);
    d.addEventListener('input', (e) => {
      const { name, value } = e.target;
      if (name === 'title') {
        F.title = value;
        preview();
      } else if (name === 'text') {
        F.text = value;
        preview();
      } else if (name === 'name') F.name = value;
      else if (name === 'ql') {
        F.ql = value;
        const q = readLine(value);
        // A line that reads moves the choices above it to what it says; one that does not says what to fix.
        if (q) {
          F.q = q;
          if (problem()) {
            F.shape = shapeOf(blockOf(value));
            F.type = blockOf(value).type;
          }
        }
        preview();
      }
    });
    d.addEventListener('change', (e) => {
      const { name, value } = e.target;
      const q = F.q;
      const things = (list) => q.by.filter((x) => ['day', 'week', 'hour'].includes(x)).concat(list);
      if (name === 'shape') setShape(value);
      else if (name === 'measure') setQ({ ...q, measures: [value] });
      else if (name === 'm') {
        const list = $$(d, '[name="m"]:checked').map((x) => x.value);
        if (!list.length) {
          e.target.checked = true;
          return;
        }
        setQ({
          ...q,
          measures: [...q.measures.filter((m) => list.includes(m)), ...list.filter((m) => !q.measures.includes(m))],
        });
      } else if (name === 'split') setQ({ ...q, by: things(value ? value.split(',') : []) });
      else if (name === 'step')
        setQ({ ...q, by: [value, ...q.by.filter((x) => !['day', 'week', 'hour'].includes(x))] });
      else if (name === 'type') F.type = value;
      else if (name === 'project')
        setQ({
          ...q,
          where: [...q.where.filter((w) => w.f !== 'project'), ...(value ? [{ f: 'project', op: '=', v: value }] : [])],
        });
      else if (name === 'campaign') F.campaign = value;
      else if (name === 'w') {
        F.w = Number(value);
        F.own = true;
        return;
      } else if (name === 'to') {
        F.to = value;
        redraw('to');
        return;
      } else if (name !== 'ql') return;
      redraw(name === 'm' ? null : name);
      if (name === 'm') $(d, `[name="m"][value="${value}"]`)?.focus();
      preview(true);
    });
    d.addEventListener(
      'toggle',
      (e) => {
        if (e.target.matches('.vw-line')) F.line = e.target.open;
      },
      true,
    );
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-x], [data-go]')) {
        d.close();
        return;
      }
      const drop = e.target.closest('[data-drop]');
      if (!drop) return;
      const rest = F.q.where.filter((w) => w.f !== 'project');
      setQ({ ...F.q, where: F.q.where.filter((w) => w !== rest[Number(drop.dataset.drop)]) });
      redraw('measure');
      preview(true);
    });
    // One dialog at a time, and it belongs to the page it was opened on.
    dialog?.close();
    dialog = d;
    const leave = () => d.close();
    addEventListener('hashchange', leave);
    return new Promise((done) => {
      let out = null;
      d.addEventListener('close', () => {
        removeEventListener('hashchange', leave);
        if (dialog === d) dialog = null;
        turn += 1;
        clearTimeout(timer);
        d.remove();
        done(out);
      });
      $(d, 'form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const bad = problem() || (dest && F.to === '' && !F.name.trim() ? 'Name the view' : '');
        if (bad) {
          say(bad);
          return;
        }
        const btn = $(d, '[type="submit"]');
        btn.disabled = true;
        try {
          const b = made();
          const same = shown && JSON.stringify(bare(shown)) === JSON.stringify(bare(b));
          out = { block: same ? shown : (await draw([b], days)).blocks[0], to: F.to, name: F.name.trim() };
          d.close();
        } catch (x) {
          say(x.message);
          btn.disabled = false;
        }
      });
      d.showModal();
      preview(true);
      $(d, '[name="shape"]:checked')?.focus();
    });
  }

  return cardDialog;
}
