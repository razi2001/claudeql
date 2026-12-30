// The window of the picture people post: the picture, already made, and beside it what one can choose: its shape, names and amounts. It is
// made here, from the figures the graph has (web/share.mjs says what is on it, web/share-draw.mjs draws it); only how many runs there were is
// asked of the server, as the list of the sessions does. Nothing of it is sent anywhere. Share in the head of the graph (web/graph-page.mjs)
// opens it, and this file and its styles come with the first press.
import { periodWord } from './period.mjs';
import { SHAPES, SHOW, placeOf, factsOf, tooLittle, wordsOf, cellOf, moreThanDrawn, fileOf } from './share.mjs';
import { drawPicture } from './share-draw.mjs';
import { LOCAL } from './local.mjs';
import { READ } from './local-home.mjs';

const SWITCHES = [
  ['names', 'Project and skill names'],
  ['amounts', 'Amounts'],
];
const sleep = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });

/** The styles of the window, once: it opens when they are there. */
let styled = null;
const styles = () =>
  (styled ??= new Promise((ok, no) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = '/css/share.css';
    l.onload = ok;
    l.onerror = () => {
      styled = null;
      l.remove();
      no(new Error('The styles did not load.'));
    };
    document.head.append(l);
  }));
/**
 * On one's own computer the history may still be read for the first time (local/server.mjs): a month that is not all there would be a wrong
 * picture. Resolves when it is all there, with whether the page may still hold less. tell: hears how far it is, in percent. over: a signal that
 * ends it.
 */
export async function wholeHistory(tell, over) {
  for (let waited = false; ; waited = true) {
    const s = await fetch('/local/status', { signal: over }).then((r) => r.json());
    if (s.failed && !s.at) throw new Error('Your Claude Code history could not be read.');
    if (!s.reading || !s.first) return waited || READ.part !== 0;
    tell(s.pct ?? 0);
    await sleep(400);
  }
}

/**
 * Opens the window. k: { icon, failWords, store (web/store.mjs), me: one's own id }; at: { days, project (the one the page is in, or null) }.
 */
export async function openShare({ icon, failWords, store, me }, { days, project = null }) {
  await styles();
  if (document.querySelector('dialog.shr[open]')) return;
  const show = { ...SHOW };
  const over = new AbortController();
  const canvas = document.createElement('canvas'); // the picture in its full size: what one sees is what one copies and saves
  let shape = innerWidth < 700 ? 'tall' : 'wide';
  let facts = null;
  // A phone gives a picture to the app one picks, or keeps it with the photos; elsewhere it is copied. Where a browser can do neither, it is saved.
  const hands =
    matchMedia('(pointer: coarse)').matches &&
    Boolean(navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }));
  const copies = Boolean(navigator.clipboard?.write) && 'ClipboardItem' in globalThis;
  const buttons = [
    hands ? ['hand', 'Share'] : copies ? ['copy', 'Copy picture'] : null,
    ['save', hands || copies ? 'Save' : 'Save picture'],
  ].filter(Boolean);

  const d = document.createElement('dialog');
  d.className = 'shr';
  d.setAttribute('aria-labelledby', 'shr-t');
  d.innerHTML = `<div class="shr-pic"><img alt="" hidden><i class="shr-ink" aria-hidden="true"></i><div class="shr-say" role="status"></div></div>
    <div class="shr-side"><h2 id="shr-t">Share a picture</h2>
      <div class="shr-set"><div class="seg" role="group" aria-label="Shape">${Object.entries(SHAPES)
        .map(([id, [w, h, word]]) => `<button type="button" data-shape="${id}" title="${w} by ${h}">${word}</button>`)
        .join('')}</div>
        ${SWITCHES.map(([id, word]) => `<label>${word}<button type="button" class="tgl" role="switch" data-show="${id}"><i class="tgl-k" aria-hidden="true"></i></button></label>`).join('')}
        <p class="shr-more" hidden></p></div>
      <div class="shr-do">${buttons.map(([id, word], i) => `<button type="button" class="btn${i ? '' : ' primary'}" data-do="${id}">${word}</button>`).join('')}
        <p class="shr-note">Made on this device, never uploaded.</p><p class="shr-bad" role="alert"></p></div>
      <button type="button" class="ib shr-x" data-x title="Close" aria-label="Close">${icon('x')}</button></div>`;
  const $ = (s) => d.querySelector(s);
  const img = $('img');

  // ---------- the picture ----------
  function draw() {
    const words = wordsOf(facts, show);
    drawPicture(canvas, { graph: cellOf(facts, show), words, shape, el: $('.shr-ink') });
    [img.width, img.height] = SHAPES[shape];
    img.alt = words.alt;
    img.src = canvas.toDataURL('image/png');
    img.hidden = false;
    for (const b of d.querySelectorAll('[data-shape]'))
      b.setAttribute('aria-pressed', String(b.dataset.shape === shape));
    for (const b of d.querySelectorAll('[data-show]')) {
      const on = show[b.dataset.show];
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
  }
  const png = () =>
    new Promise((ok, no) => {
      canvas.toBlob((b) => (b ? ok(b) : no(new Error('This browser could not make the picture.'))), 'image/png');
    });
  const DO = {
    async copy(b) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]).catch(() => {
        throw new Error('The browser did not let it copy. Save it instead.');
      });
      const word = buttons[0][1];
      b.textContent = 'Copied';
      clearTimeout(b.back);
      b.back = setTimeout(() => {
        b.textContent = word;
      }, 1600);
    },
    async hand() {
      await navigator.share({ files: [new File([await png()], fileOf(facts, shape), { type: 'image/png' })] });
    },
    async save() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await png());
      a.download = fileOf(facts, shape);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    },
  };

  // ---------- opening ----------
  /** While there is no picture: why, in a few words and a line, both HTML. state: 'wait', 'none' or 'bad'. */
  function say(state, title, line, button = '') {
    d.dataset.state = state;
    $('.shr-say').innerHTML =
      `${title ? `<b>${title}</b>` : '<span class="spin"></span>'}${line ? `<p>${line}</p>` : ''}${button}`;
  }
  async function read() {
    if (
      LOCAL &&
      (await wholeHistory((pct) => say('wait', '', `Reading your Claude Code history, ${pct}%`), over.signal))
    )
      await store.refresh();
    const map = await store.mapOf(days);
    if (!map.world) throw map.failed;
    const of = placeOf(map, project);
    return factsOf(map, { project: of, me });
  }
  async function load() {
    say('wait', '', `Reading ${periodWord(days)}`);
    try {
      facts = await read();
    } catch (e) {
      if (!d.isConnected) return;
      say(
        'bad',
        'Your usage did not load',
        failWords(e),
        '<button type="button" class="btn" data-again>Try again</button>',
      );
      $('[data-again]').focus();
      return;
    }
    if (!d.isConnected) return;
    const little = tooLittle(facts);
    if (little) {
      say('none', 'Not enough for a picture yet', little);
      return;
    }
    const more = moreThanDrawn(facts);
    $('.shr-more').textContent = more;
    $('.shr-more').hidden = !more;
    draw();
    d.dataset.state = 'ready';
    $('.shr-do .btn').focus({ preventScroll: true });
  }

  // ---------- listening ----------
  let busy = false;
  d.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (e.target === d || (b && 'x' in b.dataset)) {
      d.close();
      return;
    }
    if (!b || busy) return;
    if ('again' in b.dataset) {
      load();
      return;
    }
    $('.shr-bad').textContent = '';
    if (b.dataset.shape) {
      shape = b.dataset.shape;
      draw();
    }
    if (b.dataset.show) {
      show[b.dataset.show] = !show[b.dataset.show];
      draw();
    }
    if (!b.dataset.do) return;
    busy = true;
    try {
      await DO[b.dataset.do](b);
    } catch (err) {
      if (err.name !== 'AbortError') $('.shr-bad').textContent = err.message;
    }
    busy = false;
  });
  window.addEventListener('hashchange', () => d.close(), { signal: over.signal }); // the page moved under it (Back)
  matchMedia('(prefers-color-scheme: dark)').addEventListener(
    'change',
    () => {
      if (d.dataset.state === 'ready') draw();
    },
    { signal: over.signal },
  );
  d.addEventListener('close', () => {
    over.abort();
    d.remove();
    canvas.width = 0;
    // The head of the graph may have been drawn again meanwhile, with a button of its own.
    if (document.activeElement === document.body)
      document.querySelector('[data-share]')?.focus({ preventScroll: true });
  });
  document.body.append(d);
  d.showModal();
  await load();
}
