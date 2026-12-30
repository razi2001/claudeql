// Menus and the switch: a row's menu is never cut by its list and stays on screen (web/menus.mjs), and the app has one switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { placeMenu, menuStep, ringForKeys } from '../web/menus.mjs';
import { webSource, flat } from './source.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const APP = webSource();
const CSS = read('web/style.css');
const CAMP = read('web/css/campaigns.css');
const view = { w: 1000, h: 700 };
const btn = (x, y, w = 36, h = 28) => ({ left: x, right: x + w, top: y, bottom: y + h });

test('a menu opens under its button, right edges in line', () => {
  const p = placeMenu(btn(900, 100), { w: 200, h: 140 }, view);
  assert.deepEqual([p.left, p.top, p.up], [736, 134, false]);
  assert.equal(placeMenu(btn(300, 100), { w: 200, h: 140 }, view, { align: 'start' }).left, 300);
});

test('on the last row it opens upward, against its button', () => {
  const p = placeMenu(btn(900, 660), { w: 200, h: 140 }, view);
  assert.equal(p.up, true);
  assert.equal(p.top + 140 + 6, 660);
});

test('it never leaves the screen: a phone, a narrow side, a menu taller than the room', () => {
  const phone = { w: 390, h: 844 };
  for (const x of [0, 4, 180, 350]) {
    for (const align of ['start', 'end']) {
      const p = placeMenu(btn(x, 400), { w: 200, h: 180 }, phone, { align });
      assert.ok(p.left >= 8 && p.left + 200 <= 382, `${align} at ${x}: ${p.left}`);
    }
  }
  const tall = placeMenu(btn(100, 500), { w: 200, h: 900 }, view);
  assert.equal(tall.up, true);
  assert.equal(tall.top, 8);
  assert.equal(tall.top + tall.maxH + 6, 500, 'what does not fit scrolls inside it');
  // More room below than above: it stays below, with its height cut to the room.
  const low = placeMenu(btn(100, 200), { w: 200, h: 900 }, view);
  assert.deepEqual([low.up, low.top, low.maxH], [false, 234, 458]);
});

test('the arrows go round, Home and End jump, other keys do nothing', () => {
  assert.equal(menuStep('ArrowDown', -1, 4), 0);
  assert.equal(menuStep('ArrowDown', 3, 4), 0);
  assert.equal(menuStep('ArrowUp', 0, 4), 3);
  assert.equal(menuStep('ArrowUp', -1, 4), 3);
  assert.equal(menuStep('ArrowUp', 2, 4), 1);
  assert.equal(menuStep('Home', 2, 4), 0);
  assert.equal(menuStep('End', 0, 4), 3);
  assert.equal(menuStep('a', 0, 4), null);
  assert.equal(menuStep('ArrowDown', -1, 0), null);
});

test('every menu goes through menus.mjs, and its class is not the phone menu button', () => {
  assert.match(webSource('app.js'), /^installMenus\(document\);$/m);
  assert.doesNotMatch(APP, /wireDownloads|querySelector\('\.pop'\)/);
  // .menu is the phone's 32px menu button: a menu with that class was cut to 32px there.
  assert.doesNotMatch(APP, /class="pop[^"]*[ "]menu[ "]/);
  assert.doesNotMatch(/\n\.cl-list \{[^}]*\}/.exec(CAMP)[0], /overflow/);
});

test('one switch in the app: role switch, the state in aria-checked, no words that swap on hover', () => {
  assert.equal(webSource('ui.mjs').match(/role="switch"/g).length, 1);
  assert.match(flat(APP), /const cpState = \(c, attrs = ''\) => sw\(/);
  assert.doesNotMatch(APP + CAMP + CSS, /\bcst\b|cst-/);
  const rules = CSS.split('\n')
    .filter((l) => /^\.tgl[^{]*:hover/.test(l))
    .join('\n');
  assert.ok(rules.length > 0);
  assert.doesNotMatch(rules, /display|content:/, 'hover changes no word');
  assert.match(
    CSS,
    /@media \(hover: none\), \(max-width: 900px\) \{ \.tgl::before \{ inset: -12px -6px; \} \}/,
    '20px and 12px on each side: 44px',
  );
});

test('the focus ring is for the keyboard: a focus a script gives says what led to it (Safari goes by something else)', () => {
  const on = {},
    said = [];
  class HTMLElement {
    constructor(tagName) {
      this.tagName = tagName;
    }
    focus(o) {
      said.push(o);
    }
  }
  let shown = null;
  class HTMLDialogElement extends HTMLElement {
    showModal() {
      this.open = true;
    }
    querySelector(sel) {
      assert.equal(sel, ':focus-visible');
      return shown;
    }
  }
  ringForKeys({
    HTMLElement,
    HTMLDialogElement,
    addEventListener: (type, f, capture) => {
      assert.equal(capture, true);
      on[type] = f;
    },
  });
  const button = new HTMLElement('BUTTON');
  on.pointerdown({});
  button.focus();
  on.keydown({ key: 'ArrowDown' });
  button.focus({ preventScroll: true });
  on.pointerdown({});
  on.keydown({ key: 'c', metaKey: true });
  button.focus();
  new HTMLElement('INPUT').focus({ preventScroll: true });
  assert.deepEqual(said, [
    { focusVisible: false },
    { focusVisible: true, preventScroll: true },
    { focusVisible: false },
    { preventScroll: true },
  ]);
  // a dialog opened by a press: its first button keeps the focus and loses the ring; opened with a key it keeps both
  const dialog = new HTMLDialogElement('DIALOG');
  let left = 0;
  shown = Object.assign(new HTMLElement('BUTTON'), {
    blur() {
      left += 1;
    },
  });
  on.pointerdown({});
  dialog.showModal();
  assert.deepEqual([dialog.open, left, said.at(-1)], [true, 1, { focusVisible: false }]);
  on.keydown({ key: '?' });
  dialog.showModal();
  assert.equal(left, 1);
  assert.match(webSource('app.js'), /^ringForKeys\(window\);$/m);
});

test('the arrows of a menu go over the entries one sees: a menu keeps some for a phone', () => {
  const code = read('web/menus.mjs');
  assert.match(code, /shownOf = \(pop\) => itemsOf\(pop\)\.filter\(\(x\) => x\.getClientRects\(\)\.length\)/);
  assert.equal(code.match(/const items = shownOf\(pop\);/g).length, 2);
});

test('a question asked from a menu gives the focus back to the button of that menu: the menu is closed by then', async () => {
  const put = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const body = { append() {} };
  const button = { isConnected: true, focus: () => (document.activeElement = button) };
  const entry = {
    closest: (s) => (s === '.dl' ? { querySelector: (q) => (q === '[data-dl]' ? button : null) } : null),
  };
  let dialog = null;
  const page = {
    addEventListener() {},
    querySelector: () => null,
    getElementById: () => null,
    documentElement: { dataset: {} },
    body,
    activeElement: body,
    createElement: () => {
      const parts = {};
      const on = {};
      dialog = {
        setAttribute() {},
        querySelector: (s) => (parts[s] ??= { focus: () => (document.activeElement = parts[s]) }),
        addEventListener: (type, f) => (on[type] = f),
        showModal() {},
        remove() {},
        // the browser looks for the entry that had the focus: it is hidden, so the page has it
        close() {
          document.activeElement = body;
          on.close();
        },
      };
      return dialog;
    },
  };
  for (const [k, v] of Object.entries({
    window: globalThis,
    HTMLDialogElement: class {},
    document: page,
    localStorage: store,
    sessionStorage: store,
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    location: { hash: '#/home', origin: 'https://app.claudeql.test' },
    history: { state: null, replaceState() {} },
  }))
    put(k, v);
  const { ppConfirm } = await import('../web/ui.mjs');
  /** What has the focus after the question, asked from here and left with this button of it. */
  const after = async (from, press, there = true) => {
    page.activeElement = from;
    button.isConnected = there;
    const said = ppConfirm({ title: 'Delete it?', text: '' });
    press ? dialog.querySelector(press).onclick() : dialog.close();
    return [await said, page.activeElement];
  };
  assert.deepEqual(await after(entry, '[data-x]'), [false, button]);
  assert.deepEqual(await after(entry, null), [false, button], 'Escape');
  assert.deepEqual(await after(entry, '[data-ok]', false), [true, body], 'the row went with its button');
  assert.deepEqual(await after(body, '[data-x]'), [false, body], 'no menu, nothing to give it to');
});
