// The picture at the top of README.md says figures and names: they are those of the demo company on the day the picture was drawn for,
// 25 December 2026 (scripts/pictures.mjs), whatever today is. And it is a picture of GitHub's kind: it loads nothing, runs nothing and stands
// still for who asked for that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { SHAPES, film, readDemo, social } from '../scripts/pictures.mjs';
import { CUT, coloursOf } from '../scripts/picture-parts.mjs';
import { AMOUNTS, ANSWERS, PHOTOS } from '../scripts/photos.mjs';
import { dollars } from '../web/story.mjs';

const dir = path.join(ROOT, 'docs', 'images');
/** The words of a picture, in their order: all of them, those that are there at a second of its round, or those that are there when nothing moves ('still'). */
function words(svg, second) {
  const there = Object.fromEntries(
    [...svg.matchAll(/@keyframes (\w+)\{((?:[\d.]+%\{opacity:[01]\})+)\}/g)].map(([, name, keys]) => [
      name,
      [...keys.matchAll(/([\d.]+)%\{opacity:([01])\}/g)]
        .filter(([, at]) => (at / 100) * CUT.round <= second + 1e-9)
        .at(-1)?.[2],
    ]),
  );
  const out = [];
  const open = []; // for each group that is open: can it be seen?
  for (const [, end, group, text] of svg.matchAll(/(<\/g>)|<g([^>]*)>|<text[^>]*>(.*?)<\/text>/gs)) {
    if (end) open.pop();
    else if (group != null)
      open.push(second === 'still' ? !/opacity="0"/.test(group) : there[/class="(\w+)"/.exec(group)?.[1]] !== '0');
    else if (second == null || open.every(Boolean))
      out.push(
        text
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      );
  }
  return out;
}
const files = Object.keys(SHAPES).flatMap((s) => [`${s}-dark.svg`, `${s}-light.svg`]);
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

const D = await readDemo();
const [star] = D.agents;

test('the pictures say what the demo company holds: after a change of it, run npm run pictures', () => {
  /** A picture without its colours: what the light one and the dark one share. */
  const bare = (svg) => svg.replace(/#[\da-f]{6}\b|rgba\([^)]*\)/gi, '');
  for (const [name, S] of Object.entries(SHAPES)) {
    for (const dark of [true, false]) {
      const f = `${name}-${dark ? 'dark' : 'light'}.svg`;
      const drawn = film(D, S, dark);
      assert.deepEqual(words(read(f)), words(drawn), `docs/images/${f} is old`);
      assert.ok(read(f) === drawn, `docs/images/${f} is old: its words are right, but not how it looks or moves`);
      assert.doesNotMatch(drawn, /NaN|undefined/, f);
    }
    assert.equal(
      bare(read(`${name}-dark.svg`)),
      bare(read(`${name}-light.svg`)),
      `${name}: light and dark are one picture`,
    );
  }
  // The sums of the price question, counted again: an agent that ran every hour, once a day.
  assert.equal(star.runs, 24 * 30);
  assert.ok(Math.abs(D.once.now - star.now / 24) < 0.01);
  assert.ok(Math.abs(D.total - star.now + D.once.now - D.once.total) < 0.01);
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const t of [dollars(D.total), dollars(star.now), `${star.runs} runs`, `${dollars(D.once.now)} a month`])
    assert.ok(readme.includes(t), `README.md does not say ${t}`);
  for (const p of D.projects) assert.ok(readme.includes(`${p.name} ${dollars(p.now)}`), `README.md: ${p.name}`);
});

test('the first moment tells the whole story, on a computer and on a phone, and without a name of a person', () => {
  for (const S of Object.values(SHAPES)) {
    const said = words(film(D, S, true), 0);
    assert.deepEqual(words(film(D, S, true), 'still'), said, 'who asked for less motion sees the first moment');
    const whole = said.join(' ');
    for (const t of [
      'Demo company',
      '4 people',
      '6 projects', // beside a dot of their blue: six of nine took the blue ones for agents
      '$4,600 a month',
      'Which agent runs too often?', // what one is looking for: eight of nine missed it in the draft without
      'nightly-review',
      'agent, runs every hour', // what the brown dot is: two of four asked
      '$1,214',
      // It is a part of checkout: two of four thought it comes on top.
      `checkout ${dollars(D.projects[0].now)} with nightly-review`,
      // When it is asked: all four asked how one can ask an agent that has finished. And the question stands over the answer.
      'Asked as a run ends: any new code? Nothing new. I read everything again, to be sure.',
      '30 runs asked, 26 had nothing new.',
      'Once a day instead $51 a month',
    ])
      assert.ok(whole.includes(t), t);
    // No dot without a name and a price: the company, each project, and the one agent that stands out. And what that one would cost.
    for (const p of D.projects) assert.ok(whole.includes(`${p.name} ${dollars(p.now)}`), p.name);
    const amounts = said.filter((t) => /^\$[\d,]+( a month)?$/.test(t));
    assert.equal(amounts.length, D.projects.length + 3);
    // What it costs and what it would cost are the two largest amounts, and equally large: the eye ends at the second one.
    const largest = [...film(D, S, true).matchAll(/<text[^>]* class="x( e)?">(\$[\d,]+)/g)].map((m) => m[2]);
    assert.deepEqual([...new Set(largest)].slice(0, 2), [dollars(star.now), dollars(D.once.now)]);
    assert.ok(S.size.sum > 1.15 * S.size.total && S.size.sum > S.size.said);
    // 720 runs are every hour for a month: all four had to work that out, so only "every hour" stands there.
    assert.doesNotMatch(whole, /\b720\b/);
    // One word for the time, not two: three of nine asked if 30 days and a month are the same.
    assert.doesNotMatch(whole, /\b30 days\b/);
    // A dot is one plain circle: nothing on the page says what a ring round it would mean.
    assert.doesNotMatch(film(D, S, true), /stroke-opacity/);
    // Words that only somebody who knows the app understands, and signs that the app itself has given up.
    assert.doesNotMatch(whole, /campaign|routine|task|%|[\u2190-\u21ff]/i);
    // No person beside an amount: a first letter each, in the order of the alphabet, in the circle of the company.
    for (const name of D.people) assert.doesNotMatch(whole, new RegExp(`\\b${name}\\b`, 'i'));
    const letters = said.filter((t) => /^[A-Z]$/.test(t));
    assert.equal(letters.length, D.people.length);
    assert.deepEqual(letters, [...letters].sort());
  }
  const link = words(social(D)).join(' ');
  assert.match(link, /Demo company/, 'a link shows that the company is made up');
  for (const t of ['$4,600 a month', 'checkout $2,104', 'nightly-review $1,214 a month', 'any new code? Nothing new.'])
    assert.ok(link.includes(t), t);
  const { description } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(link.includes(description), 'and says the sentence of the README');
});

test('each circle is as large as what it costs, the company as its projects together, and they go round it from the largest to the smallest', () => {
  assert.ok(Math.abs(D.projects.reduce((x, p) => x + p.now, 0) - D.total) < 0.01);
  for (const dark of [true, false])
    for (const [name, S] of Object.entries(SHAPES)) {
      const C = coloursOf(dark);
      const holes = [C.bg, C.soft]; // round a dot, in the ground it stands on
      const circles = [
        ...film(D, S, dark).matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)" fill="([^"]+)"/g),
      ].map(([, x, y, r, fill]) => ({ x: Number(x), y: Number(y), r: Number(r), fill }));
      /** The largest circle at a place that is no hole. */
      const at = ([x, y]) =>
        circles
          .filter((c) => Math.hypot(c.x - x, c.y - y) < 0.1 && !holes.includes(c.fill) && c.fill !== 'none')
          .sort((a, b) => b.r - a.r)[0];
      const true_ = (place, v, fill, what) => {
        const c = at(place);
        const cost = (c.r / S.k) ** 2;
        assert.ok(Math.abs(cost / v - 1) < 0.02, `${name}, ${what}: ${Math.round(cost)} for ${v}`);
        assert.equal(c.fill, fill, `${name}, ${what}`);
      };
      true_(S.sun, D.total, C.raise, 'the company');
      true_(S.star, star.now, C['k-routine'], star.name);
      for (const p of D.projects) true_(S.at[p.name], p.now, C.pale, p.name);
      // One dot has the strong colour, and the one in the bar says what the pale ones are.
      assert.equal(circles.filter((c) => c.fill === C['k-routine']).length, 1, name);
      assert.equal(circles.filter((c) => c.fill === C.pale).length, D.projects.length + 1, name);
      const turn = D.projects.map((p) => Math.atan2(S.at[p.name][1] - S.sun[1], S.at[p.name][0] - S.sun[0]));
      const steps = turn.slice(1).map((a, i) => (a - turn[i] + 4 * Math.PI) % (2 * Math.PI));
      assert.ok(steps.every((a) => a > 0.3 && a < 2) && steps.reduce((x, a) => x + a) < 2 * Math.PI, name);
    }
});

test('at every moment the picture is whole: no word is half there, each dot has its amount, and they add up', () => {
  const sum = (t) => Number(/^\$([\d,]+)/.exec(t)[1].replace(/,/g, ''));
  for (const [name, S] of Object.entries(SHAPES)) {
    const svg = film(D, S, false);
    for (const [, v] of svg.matchAll(/(?<![-\w])opacity[:=]"?([\d.]+)/g))
      assert.match(v, /^[01]$/, `${name}: opacity ${v}`);
    const first = words(svg, 0);
    let less = 0;
    for (let s = 0; s < CUT.round; s += 0.05) {
      const said = words(svg, s);
      const at = `${name}, second ${s.toFixed(2)}`;
      /** The amount that comes after a word. */
      const costs = (label) => {
        assert.equal(said.filter((t) => t === label).length, 1, `${at}: ${label}`);
        return sum(said.slice(said.indexOf(label)).find((t) => /^\$[\d,]+/.test(t)));
      };
      const total = costs([...first].filter((t) => /^[A-Z]$/.test(t)).at(-1)); // after the last of the people
      const parts = D.projects.map((p) => costs(p.name));
      assert.ok(Math.abs(total - parts.reduce((x, y) => x + y)) <= 1, `${at}: ${total} is not ${parts.join(' + ')}`);
      assert.ok(costs(star.name) < parts[0], `${at}: it is a part of its project`);
      assert.equal(said.length, first.length, at);
      if (s < CUT.once - 0.01) assert.deepEqual(said, first, at); // eight seconds in which no word changes
      const [rests, saves] = [total === Math.round(D.total), total === Math.round(D.once.total)];
      if (saves) {
        less += 0.05;
        assert.equal(costs(star.name), Math.round(D.once.now), at);
        assert.equal(
          costs(star.name) + costs('You save'),
          Math.round(star.now),
          `${at}: what is left and what is saved`,
        );
        assert.ok(said.includes('agent, runs once a day') && !said.includes('Once a day instead'), at);
      }
      // Nothing between the two: an amount on its way stood beside words that were not true of it.
      assert.ok(rests ? said.join() === first.join() : saves, `${at}: ${total}`);
    }
    assert.ok(less > 3 && less < 5, `${name}: once a day for ${less.toFixed(1)} seconds, enough to read and no more`);
  }
});

test('the smallest letter has 12 px on the screen, as wide as GitHub shows each picture', () => {
  const smallest = (svg) => Math.min(...[...svg.matchAll(/font-size[:=]"?([\d.]+)/g)].map((m) => Number(m[1])));
  // The README is 450 px narrower than the window of a computer, and 324 px wide on a phone of 390 px. The wide picture starts at a width of the window.
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const starts = [
    ...readme.matchAll(/<source media="\(min-width: (\d+)px\)[^"]*" srcset="docs\/images\/team-(?:dark|light)\.svg">/g),
  ];
  assert.equal(starts.length, 2);
  for (const [, window] of starts)
    assert.ok(
      (smallest(film(D, SHAPES.team, true)) * (window - 450)) / SHAPES.team.w >= 12,
      `wide, from ${window} px on`,
    );
  assert.ok((smallest(film(D, SHAPES['team-phone'], true)) * 324) / SHAPES['team-phone'].w >= 12, 'on a phone');
  assert.ok((smallest(social(D)) * 600) / 1280 >= 12, 'in a chat that shows the link 600 px wide');
});

test('a picture loads nothing, runs nothing and can stand still', () => {
  for (const f of files) {
    const svg = read(f);
    assert.doesNotMatch(svg, /<script|<foreignObject|<image|<use|<a\b|\son\w+=|@import|url\((?!#)|href=/i, f);
    assert.deepEqual([...new Set(svg.match(/https?:[^"' )]+/g))], ['http://www.w3.org/2000/svg'], f);
    assert.match(svg, /@media \(prefers-reduced-motion:reduce\)\{\*\{animation:none!important\}\}/, f);
    assert.match(svg, /^<svg [^>]*role="img"><title>[^<]+<\/title>/, f);
    // Each thing that moves has its keyframes: without them all that is there at one time only would be there always.
    const moves = [...svg.matchAll(/class="(m\w+)"/g)].map(([, name]) => name);
    const known = [...svg.matchAll(/@keyframes (m\w+)\{/g)].map(([, name]) => name);
    assert.deepEqual([...new Set(moves)].sort(), [...known].sort(), f);
    assert.ok(svg.length < 100_000, `${f} has ${svg.length} bytes`);
  }
});

test('the picture for links has the size GitHub asks for, and says nothing about its maker', () => {
  const png = fs.readFileSync(path.join(dir, 'social-preview.png'));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 640]);
  assert.ok(png.length < 600_000); // WhatsApp shows no larger one
  assert.doesNotMatch(png.toString('latin1'), /tEXt|iTXt|zTXt|eXIf/);
});

test('the photos of the app are those that npm run photos takes, and the README says what is on them', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const [, says] = /<img src="docs\/images\/just-you-phone-light\.png" alt="([^"]+)"/.exec(readme);
  const [whole, most, next] = AMOUNTS;
  for (const t of [`${whole} in 30 days`, `checkout cost the most, ${most},`, `mobile-app, ${next}`])
    assert.ok(says.includes(t), `README.md does not say of the photo: ${t}`);
  const [, told] = /<img src="docs\/images\/answers-phone-light\.png" alt="([^"]+)"/.exec(readme);
  const { yes, of, asked, says: answer } = ANSWERS;
  for (const t of [asked, `${Math.round((yes / of) * 100)}% yes, ${yes} of ${of}.`, `The other ${of - yes} `, answer])
    assert.ok(told.includes(t), `README.md does not say of the photo: ${t}`);
  // Each picture of the README is drawn or taken by a command: none is there that nobody can make again.
  const shown = [...readme.matchAll(/docs\/images\/([\w-]+)-(?:dark|light)\.\w+/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(shown)].sort(), [...Object.keys(SHAPES), ...Object.keys(PHOTOS)].sort());
  for (const [name, { width, show, scale }] of Object.entries(PHOTOS))
    for (const theme of ['dark', 'light']) {
      const png = fs.readFileSync(path.join(dir, `${name}-${theme}.png`));
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width * scale, show * scale], name);
      assert.ok(png.length < 250_000, `${name}-${theme}.png has ${png.length} bytes`);
    }
});
