// The live demo's story (server.mjs puts this on the page; the app itself never loads it). It opens in the dark with one question, puts
// the lights on, goes where a person would go, and asks the agents. From its first line and from its last one goes to the other question: what
// one would cut first if Claude cost twice as much. It draws nothing of its own: it opens places of the app, points at dots, and says one
// sentence in the line at the bottom, which is the place of the Claude line. Any touch stops it, and the line leads on from there.
import { esc } from '/compare.mjs';
import { question } from '/what-if.mjs';

const story = JSON.parse(document.getElementById('demo-story').textContent);
const { classList } = document.documentElement;
const usd = (v) => `$${v.toLocaleString('en-US')}`;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const HOME = '#/home',
  IT = `#/home/routine/${encodeURIComponent(story.routine)}`,
  SAID = `#/home/campaign/${encodeURIComponent(story.campaign)}`,
  WHAT_IF = '#/home/usage?price=2&days=30',
  CUT = `#/home/usage?price=1&days=30&cut=${encodeURIComponent(`daily.${story.routine}`)}`; // what the line has just said: once a day, at today's price
/** How long each step stands before the next one comes by itself, in ms: the question in the dark, the whole company, the routine, the question it
 *  is asked, the answers before one of them is read, and each of these. */
const STAND = { dark: 2100, whole: 2100, it: 3300, ask: 800, said: 1900, word: 3000 };

let auto = !calm && classList.contains('dm-dark'); // it goes on by itself
let led = false; // the visitor pressed the line's button: the agents may speak then too
let done = false; // the answers were seen
let asking = false;
let speaks = 0; // how often the agents began to speak: only the last one goes on
let place = null; // what the page shows: { graph, node, note, map }
let since = document.hidden ? null : 0; // when the page was seen first: a tab opened behind the others waits for its visitor
let timer = 0;
const later = (ms, fn) => {
  clearTimeout(timer);
  timer = setTimeout(fn, ms);
};
const wait = (ms) =>
  new Promise((then) => {
    setTimeout(then, ms);
  });
const at = () => location.hash.split('?')[0].replace(/^#?\/?$/, HOME);
/** The amounts one sees are not today's (web/what-if.mjs): no figure of the story stands beside them. */
const priced = () => /[?&]price=/.test(location.hash);
const dark = () => classList.contains('dm-dark');
/** Its own steps leave nothing in the history: one Back goes to where the visitor came from. */
const open = (href) => {
  if (auto) location.replace(href);
  else location.hash = href;
};

// ---------- the line ----------

const line = document.createElement('div');
line.className = 'askl-in dm';
line.innerHTML = '<div class="askl-line"><p role="status"></p><span></span></div>';
const [words, acts] = line.firstChild.children;
let said = '';
/** act: what one can do here. ask: the other question beside it. ways: the two ways to have it for one's own team. small: over the other places,
 *  where the line only stands by. */
function say(html, { act = '', ask = false, ways = false, small = false } = {}) {
  if (said === `${html}|${act}`) return;
  said = `${html}|${act}`;
  words.innerHTML = html;
  acts.innerHTML = act
    ? `<button type="button" class="btn primary" data-go>${esc(act)}</button>${ask ? `<a class="btn" href="${WHAT_IF}">${esc(question(2))}</a>` : ''}`
    : ways
      ? waysHtml()
      : '';
  line.classList.toggle('dm-small', small);
  if (!calm) line.firstChild.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260 });
}
/** The first way is the one that stands out. Without an address for Start free (it is not open yet) there is one way. */
const waysHtml = () =>
  [story.start && ['Start free', story.start], story.repo && ['Host it yourself', story.repo]]
    .filter(Boolean)
    .map(
      ([label, href], i) =>
        `<a class="btn${i ? '' : ' primary'}" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`,
    )
    .join('');

/** What the line says here: at the places of the story its next step, everywhere else the two ways. The question is about 30 days: over another
 *  period its figure would not add up. */
function tell() {
  if (asking) return;
  if (priced()) say('This company is made up. What would yours say?', { ways: true, small: true });
  else if (at() === IT)
    say(`${usd(story.cost)} went to one agent. It is called nightly-review. It runs every hour.`, {
      act: 'Ask it why',
    });
  else if (at() === SAID)
    say(
      `We asked ${story.of} runs: ${story.no} had nothing new. <b title="30 runs at $${(story.cost / story.runs).toFixed(2)} each">Once a day, it would cost ${usd(story.nightly)} a month.</b>`,
      { act: 'What would you cut first?' },
    );
  else if (at() === HOME && !done && (place?.map.days ?? 30) === 30)
    say(`Where did ${usd(story.total)} go?`, { act: 'Show me', ask: true });
  else say('This company is made up. What would yours say?', { ways: true, small: true });
}

// ---------- the steps ----------

/** What comes next by itself, from the place one is at. Whoever points around is waited for: each move starts the wait again. */
function step() {
  if (document.hidden || asking || !place?.graph) return;
  if (at() === SAID) {
    if (auto || led) later(STAND.said, speak);
    return;
  }
  if (!auto) return;
  acts.querySelector('.dm-on')?.classList.remove('dm-on');
  if (dark())
    later(Math.max(400, STAND.dark - (performance.now() - since)), () => {
      lights();
      step();
    });
  else if (at() === HOME) later(STAND.whole, press);
  else if (at() === IT) later(STAND.it, press);
}
/** The question goes to the line, where it stays, and the app comes out of the dark. */
function lights() {
  const h1 = document.querySelector('.dm-open h1');
  if (!dark() || !h1) return;
  const [a, b] = [h1, words].map((el) => el.getBoundingClientRect());
  classList.replace('dm-dark', 'dm-lit');
  h1.animate(
    [
      { transform: 'none', opacity: 1 },
      { opacity: 0.5, offset: 0.55 },
      {
        transform: `translate(${b.x + (b.width - a.width) / 2 - a.x}px, ${b.y + (b.height - a.height) / 2 - a.y}px) scale(.34)`,
        opacity: 0,
      },
    ],
    { duration: 620, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' },
  ).finished.then(clear, clear);
}
const clear = () => document.querySelector('.dm-open')?.remove();
/** Shows the button pressed, then does what it does. */
function press() {
  acts.querySelector('[data-go]')?.classList.add('dm-on');
  later(240, go);
}
const go = () => (at() === IT ? ask() : open(at() === SAID ? CUT : `${IT}?days=30`));
/** The question types itself, goes to the runs, and what they said grows round it. */
async function ask() {
  asking = true;
  say(`<q aria-hidden="true"></q><span class="sr-only">${esc(story.ask)}</span>`);
  const q = words.querySelector('q');
  for (let n = calm ? story.ask.length : 1; asking && n <= story.ask.length; n += 1) {
    q.textContent = story.ask.slice(0, n);
    await wait(n < story.ask.length ? 12 : 0);
  }
  place?.graph?.fire(`campaigns/${story.campaign}`);
  await wait(calm ? 0 : STAND.ask);
  if (!asking) return;
  asking = false;
  open(`${SAID}?days=30`);
}
/** A few of the agents say their own words, each different one once. Of the runs that said the same, the lowest one: there is room under it. Where
 *  its words find no place (a phone), the next one says them: no run is lit without a word. */
function speak() {
  const { graph } = place;
  const mine = (speaks += 1);
  const on = () => mine === speaks && (auto || led) && place.graph === graph && at() === SAID;
  const by = new Map();
  for (const t of graph.twigs()) {
    const k = `${t.name}|${t.says}`;
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  const some = [...by.values()].slice(0, 3).map((same) => same.sort((a, b) => b.y - a.y));
  const next = () => {
    if (!on()) return;
    const t = some[0]?.shift();
    if (t) {
      graph.point(t.id);
      // The next picture has its words, or not.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!on()) return;
          if (!graph.labels().includes(t.name)) return next();
          some.shift();
          later(STAND.word, next);
        }),
      );
      return;
    }
    some.shift();
    if (some.length) return next();
    graph.point(null);
    quiet();
  };
  next();
}
/** Whoever takes the lead has it from there. */
function quiet() {
  auto = false;
  led = false;
  clearTimeout(timer);
}
function hold() {
  if (!auto) return;
  quiet();
  acts.querySelector('.dm-on')?.classList.remove('dm-on');
  lights();
}

// ---------- the page ----------

/** The line stands in the place of the Claude line of every page. The app may make its frame again: the line then comes along. */
function attach() {
  const slot = document.getElementById('ask');
  if (slot && line.parentElement !== slot) {
    slot.append(line);
    tell();
  }
  // The app did not come: its own page says why, and that must be read.
  if (!slot && !document.querySelector('#app .boot')) {
    quiet();
    classList.remove('dm-dark');
    clear();
  }
}
new MutationObserver(attach).observe(document.getElementById('app'), { childList: true });

/** In the dark one place goes on working. */
function beat() {
  if (!dark()) return;
  if (!document.hidden) place.graph?.fire(`usage/${story.project}`);
  setTimeout(beat, 520);
}
document.addEventListener('cq:place', (e) => {
  const first = !place;
  place = e.detail;
  attach();
  if (at() !== IT) asking = false;
  if (at() === SAID) done = true;
  tell();
  if (!place.map.world) hold(); // the usage did not load: there is nowhere to go
  if (first && auto) {
    if (innerWidth <= 900) place.note.size('low');
    setTimeout(beat, 200);
  }
  step();
});
addEventListener('hashchange', () => {
  if (at() !== IT) asking = false;
  if (/^#\/(settings|welcome|person\/guest)/.test(location.hash)) location.replace(HOME); // a guest has nothing to set up
  tell();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(timer);
    return;
  }
  since ??= performance.now();
  step();
});
for (const type of ['pointerdown', 'wheel', 'gesturestart', 'keydown'])
  addEventListener(
    type,
    (e) => {
      if (e.isTrusted) hold();
    },
    { capture: true, passive: true },
  );
document.getElementById('app').addEventListener('pointermove', (e) => {
  if (e.isTrusted && e.target.closest('#stage, .gp') && !dark()) {
    if (at() === SAID) quiet();
    else step();
  }
});
line.addEventListener('click', (e) => {
  if (e.target.closest('[data-go]') && !asking) {
    led = true;
    go();
  }
});
// What opens Claude Code in one's own ClaudeQL has nothing to open here.
addEventListener(
  'click',
  (e) => {
    if (!e.target.closest?.('a[href^="claude:"], [data-claude]')) return;
    e.preventDefault();
    e.stopPropagation();
    say('In your own ClaudeQL, this opens Claude Code.', { ways: true });
    setTimeout(tell, 5000);
  },
  true,
);
