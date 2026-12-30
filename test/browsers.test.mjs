// What was right in Chrome and wrong in Safari or Firefox, and can be read in the files: each rule was a fault once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PICKS, widthOf } from '../web/fit.mjs';
import { sparkSvg } from '../web/compare.mjs';
import { installFilterBars } from '../web/filter-bar.mjs';
import { measurer } from '../web/graph-names.mjs';
import { flat } from './source.mjs';

const ROOT = new URL('../', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, ROOT), 'utf8').replace(/\r\n/g, '\n');
const list = (dir, end) =>
  fs
    .readdirSync(new URL(dir, ROOT))
    .filter((f) => f.endsWith(end))
    .map((f) => `${dir}${f}`);
const SHEETS = ['web/style.css', ...list('web/css/', '.css'), 'demo/story.css'];

test('with less motion nothing has a very short transition: in Safari a page that came in stayed empty', () => {
  // What a thing inherits (visibility) waits for its parent's transition to end, one level after the other.
  for (const f of SHEETS) assert.ok(!/transition(-duration)?:[^;}]*[^\d]0?\.\d+ms/.test(read(f)), f);
  assert.match(
    read('web/style.css'),
    /prefers-reduced-motion: reduce\) \{\s*\*,[^{]*\{[^}]*transition: none !important/,
  );
});

test('an underline has its colour and its dashes in rules of their own: Safari draws none when they stand in one', () => {
  for (const f of SHEETS)
    for (const [, v] of read(f).matchAll(/[^-]text-decoration:\s*([^;}"]+)/g))
      assert.match(v.trim(), /^(none|underline|line-through|inherit)$/, f);
});

test('a press beside an open menu closes it: Safari gives no click for a tap on a plain place, only the pointer', () => {
  const on = {},
    menu = { hidden: false },
    btn = { setAttribute() {}, focus() {} },
    at = new Set(['fb', 'open']);
  const fb = {
    classList: { remove: (c) => at.delete(c), contains: (c) => at.has(c) },
    querySelector: (s) => (s === '.fb-menu' ? menu : btn),
  };
  installFilterBars({
    addEventListener: (type, fn, o) => {
      on[o?.capture ? `${type} first` : type] = fn;
    },
    querySelector: () => (at.has('open') ? fb : null),
    querySelectorAll: () => (at.has('open') ? [fb] : []),
  });
  /** Whether the click that follows a press is kept from what lies under it. */
  const kept = (detail = 1) => {
    let n = 0;
    const stop = () => (n += 1);
    on['click first']({ detail, preventDefault: stop, stopImmediatePropagation: stop });
    return n === 2;
  };
  on.pointerdown({ target: { closest: (s) => (s === '.fb.open' ? fb : null) } });
  assert.ok(at.has('open') && !menu.hidden, 'a press in the menu leaves it open');
  assert.ok(!kept(), 'and picks in it');
  on.pointerdown({ target: { closest: () => null } });
  assert.ok(!at.has('open') && menu.hidden, 'a press beside it closes it');
  assert.ok(kept(), 'and does not follow the link under it');
  on.pointerdown({ target: { closest: () => null } });
  assert.ok(!kept(), 'the next press does');
  at.add('open');
  on.pointerdown({ target: { closest: (s) => (s === '.fb-btn' ? {} : null) } });
  assert.ok(!kept(), 'the button of another menu opens it');
  at.add('open');
  on.pointerdown({ target: { closest: () => null } });
  assert.ok(!kept(0), 'nor is a click of the keyboard taken');
  // the menu of a row
  for (const f of list('web/', '.mjs'))
    assert.doesNotMatch(
      flat(read(f)),
      /document\.addEventListener\('click'[^}]*contains\(e\.target\)[^}]*open ?= ?false/,
      f,
    );
  assert.match(flat(read('web/analysis.mjs')), /document\.addEventListener\('pointerdown'[^}]*open ?= ?false/);
});

test('the link of a table row is held by its first cell: Safari takes no row as a box, and there each link covered the page', () => {
  const css = SHEETS.map(read).join('\n');
  const rows = new Set(
    list('web/', '.mjs').flatMap((f) =>
      [...read(f).matchAll(/<tr class="([\w -]+)/g)].flatMap((m) => m[1].trim().split(/\s+/)),
    ),
  );
  assert.ok(rows.has('rt-row'));
  for (const c of rows)
    assert.ok(
      !new RegExp(`\\.${c}(?![\\w-])[^{},>]*\\{[^}]*position: relative`).test(css.replace(/\/\*[\s\S]*?\*\//g, '')),
      c,
    );
  assert.match(css, /\n\.rt-name \{ position: relative; \}/);
  assert.match(css, /\.rtw \{[^}]*container-type: inline-size/);
  assert.match(css, /a\.rt-a::after \{[^}]*inset: 0 auto 0 0; width: 100cqw/);
});

test('what a finger does is heard as the pointer: Safari gives a tap no mouse, and its click does not say that it was a finger', () => {
  assert.ok(!/addEventListener\('mousemove'/.test(read('web/app.js')), 'the label of a chart mark');
  const dive = read('web/views.mjs').match(/const dive = \(e\) => \{[\s\S]*?\n {2}\};/)[0];
  assert.ok(/finger/.test(dive) && !/e\.pointerType/.test(dive), 'a tap on the chart of a card reads the chart');
  assert.match(
    flat(read('web/chart.mjs')),
    /addEventListener\?\.\('pointerdown', \(e\) => \{[^}]*held\.hide\(\)/,
    'a tap beside a chart takes its label away',
  );
});

test('the halo round a name of the graph is drawn once and kept: Safari takes half of every frame to draw them all anew', () => {
  const draw = flat(read('web/graph-draw.mjs'));
  assert.ok(!/\bpen\.strokeText/.test(draw), 'no outline of a word in the frames themselves');
  assert.match(draw, /own\.strokeText\(words[^;]*; halos\.set\(key/);
  // Another theme, density or font: the kept ones have the wrong colour or size.
  assert.match(
    draw,
    /const look = `\$\{s\.dpr\} \$\{C\.bg\} \$\{s\.font\}`; if \(look !== haloOf \|\| halos\.size > \d+\) \{ halos\.clear\(\)/,
  );
});

test('a select has its own arrow: Safari paints the one of the system as a grey button', () => {
  assert.match(read('web/style.css'), /\nselect \{[^}]*appearance: none; background-image: var\(--arrow\)/);
  // with the colours of the system, a box to tick is the one of the system
  for (const f of SHEETS)
    for (const [, at] of read(f).matchAll(/([^{}]+)\{[^{}]*appearance: auto/g))
      assert.match(at, / input\s*$/, `${f}: ${at.trim()}`);
});

test('a field as wide as its text works without field-sizing: Firefox and Safari before 26 do not know it', () => {
  // the box of a question grows in newcampaign.mjs, the name of a team has a size
  const known = [...PICKS.split(', '), '.nc-q textarea', '.title-in'];
  let n = 0;
  for (const f of SHEETS)
    for (const [, at] of read(f).matchAll(/([^{}]+)\{[^{}]*field-sizing: content/g)) {
      n += 1;
      assert.ok(
        known.some((k) => at.includes(k)),
        `${f}: ${at.trim()}`,
      );
    }
  assert.ok(n >= known.length, `${n} of ${known.length} found`);
  const look = {
    paddingLeft: '4px',
    paddingRight: '20px',
    borderLeftWidth: '0px',
    borderRightWidth: '0px',
    fontWeight: '400',
    fontSize: '14px',
    fontFamily: 'Arial',
  };
  const pick = { options: [{ text: 'Cost' }, { text: 'Failed tool calls' }], selectedIndex: 0 };
  const seen = [];
  const measure = (text, font) => {
    seen.push([text, font]);
    return text.length * 7.1;
  };
  assert.equal(widthOf(pick, look, measure), 54);
  pick.selectedIndex = 1;
  assert.equal(widthOf(pick, look, measure), 146);
  assert.deepEqual(seen, [
    ['Cost', '400 14px Arial'],
    ['Failed tool calls', '400 14px Arial'],
  ]);
  assert.equal(widthOf({ options: [], selectedIndex: -1 }, look, measure), 25);
});

test('the dot at the end of a stretched line has a length: Safari stretches one without', () => {
  for (const svg of [sparkSvg([1, 2, 3]), sparkSvg([null, 2, null, 3])]) {
    assert.match(svg, /preserveAspectRatio="none"/);
    assert.match(svg, /class="spk-dot" d="M[\d.,]+h\.01"/);
    assert.ok(!/h0"/.test(svg));
  }
  assert.ok(!/h0[`'"]/.test(read('web/campaign-page.mjs')));
});

test('a chart is drawn before its size is watched, in a card that already stands in its place: else Safari writes an error', () => {
  for (const f of ['web/chart.mjs', 'web/views.mjs'])
    assert.match(read(f), /\n {2}fit\(\);[^\n]*\n {2}new ResizeObserver\(fit\)\.observe\(box\);/, f);
  const view = read('web/view-page.mjs');
  assert.ok(
    view.indexOf('grid.insertBefore(el,') > 0 && view.indexOf('grid.insertBefore(el,') < view.indexOf('k.mount(el)'),
  );
});

test('a text that is still on its way is copied within the press: Safari refuses a copy after a wait', () => {
  for (const f of list('web/', '.mjs')) assert.ok(!/copy\(await /.test(read(f)), f);
  assert.match(
    flat(read('web/ui.mjs')),
    /if \(later\) await navigator\.clipboard\.write\(\[new ClipboardItem\(\{ 'text\/plain': text\.then/,
  );
});

test('a menu is as high as what is in it: Safari draws a popover that is a grid as high as the screen', () => {
  assert.match(read('web/style.css'), /\n\.pop\.pop-top \{[^}]*align-content: start/);
  // every element of the top layer that is a grid while it is open
  const grids = (css) => [...css.matchAll(/[^\s{}]+:popover-open \{[^}]*display: grid[^}]*\}/g)].map((m) => m[0]);
  assert.equal(grids('.a { color: red; } .b:popover-open { display: grid; gap: 8px; }').length, 1, 'one is found');
  for (const g of SHEETS.flatMap((f) => grids(read(f)))) assert.match(g, /align-content: start/);
});

test('a word is measured in the size it is drawn in: the small letters of a Mac, and those of Segoe UI in Firefox, are wider than the large ones', () => {
  const pen = {
    font: '',
    measureText: (t) => {
      const px = parseFloat(pen.font.split(' ')[1]);
      return { width: t.length * px * (px < 20 ? 0.55 : 0.5) };
    },
  };
  const width = measurer('Any', pen);
  assert.equal(width('0123456789', 13, 600).toFixed(2), '71.50');
  assert.equal(width('0123456789', 100, 600), 500);
  assert.equal(pen.font, '600 100px Any');
});

test('the field for the code of a mail is as wide as its card: Firefox counts the room between its letters, and on a phone it stood out of the page', () => {
  assert.match(read('web/style.css'), /\n\.auth-card \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});

test('on a small phone the line one ticks stays in sight: the foot, which comes with the first cut, stood over it', () => {
  assert.match(
    read('web/css/what-if.css'),
    /\.wx-f \{ position: sticky;[^}]*\}\s*#note:has\(\.wx-f\) \{ scroll-padding-bottom: 76px; \}/,
  );
  const page = flat(read('web/what-if-page.mjs'));
  assert.match(page, /ticked = value; go\(/);
  assert.match(page, /line\.scrollIntoView\(\{ block: 'nearest'/);
});

test('on a phone "Saved", and "Not saved" with "Try again", stand at the end of the name of a view: under "Done" nobody could read or press them', () => {
  const phone = read('web/css/views.css').split('@media (max-width: 640px)')[1];
  assert.match(
    phone,
    /\.vw-saved \{ position: absolute; top: calc\(100% \+ 10px\);[^}]*\} \.vw-saved:empty \{ display: none; \}/,
  );
});
