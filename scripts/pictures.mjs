// The moving picture at the top of README.md, made out of the demo company with the functions the app itself uses.
//
//   npm run pictures                 writes docs/images/team-dark.svg, team-light.svg, team-phone-dark.svg, team-phone-light.svg
//   npm run pictures -- <folder>     writes them there
//   npm run pictures -- --social     writes social-preview.png there, with the Chrome of this computer (chrome.mjs): what a link to the
//                                    repository shows. GitHub reads it from the settings of the repository, so put it there, too.
//
// Whoever looks for two seconds should know: a whole team, what each thing costs, one agent stands out, and it said itself that it had nothing
// to do. So it is the app: the graph with a name and a price at every dot, and beside it the note of the agent that is open. Eight of nine strangers
// chose that over a list of the agents, a graph alone, and both. What they stumbled over in the draft is gone, and what they missed is there: the
// question from the list, a word for the blue dots, and the company as one white circle from the graph alone. The first moment says all of it.
// Four more strangers then asked how one can ask an agent that has finished (it is asked as a run ends), what the 720 runs were (every hour, which
// stands there already), and if $1,214 comes on top of checkout (it is in it). So the picture has two large amounts, every hour and once a day.
// After a while the one that stands out runs once a day, as in the app's price question, and goes back: all of it at one moment.
//
// The sums and the words come from the app: the graph (web/graph-data.mjs), its note (web/notes.mjs), the price question (web/what-if.mjs)
// and what the agents answered (web/graph-twigs.mjs). How it looks and where things stand: picture-parts.mjs. test/pictures.test.mjs counts again.
// The photos of the app further down the page: photos.mjs.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.mjs';
import { indexWorld } from '../web/world.mjs';
import { graphOf } from '../web/graph-data.mjs';
import { noteOf } from '../web/notes.mjs';
import { twigsOf } from '../web/graph-twigs.mjs';
import { answerOf } from '../web/what-if.mjs';
import { dollars } from '../web/story.mjs';
import { lerp } from '../web/graph-math.mjs';
import { withChrome } from './chrome.mjs';
import {
  coloursOf,
  cssOf,
  SHAPES,
  LINK,
  CUT,
  esc,
  say,
  pen,
  arm,
  lineOf,
  circle,
  dot,
  outline,
  faces,
  icon,
  speech,
  reel,
} from './picture-parts.mjs';

export { SHAPES };

const ROOT = path.resolve(import.meta.dirname, '..');
const DAYS = 30;

// ---------- what the picture says ----------

/** Until the function it answers is called every clock is so many ms ahead. It uses nothing from outside: photos.mjs also runs it in a page. */
export function setAhead(ms) {
  const Clock = Date;
  globalThis.Date = class extends Clock {
    constructor(...a) {
      super(...(a.length ? a : [Clock.now() + ms]));
    }
    static now() {
      return Clock.now() + ms;
    }
  };
  return () => {
    globalThis.Date = Clock;
  };
}

/** How often a routine runs, from its runs in so many days. */
const oftenOf = (runs) => ({ [DAYS * 24]: 'every hour', [DAYS]: 'once a day' })[runs] ?? `${runs} times`;

/**
 * What the app says about the demo company: { company, people (their names), total, was, agents (what starts by itself, the dearest first:
 * [{ name, now, before, runs, often }]), asked (how many runs of the first of them were asked, and how many had what: { m, n, had }), quote (what most
 * of those wrote: the first sentence, the rest), once (the first one, once a day instead: { now, total }) }.
 */
export async function readDemo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudeql-pictures-'));
  const dbFile = path.join(dir, 'demo.db');
  // A minute to midnight on one day for the demo and the server, 25 December 2026: the picture stays true and the same on whatever day it is drawn or
  // tested, and its last day is a whole one.
  const now = setAhead(new Date(2026, 11, 25, 23, 59) - Date.now());
  const { fillDemo } = await import('./demo-data.mjs');
  await fillDemo(dbFile);
  const server = http.createServer((req, res) => app.handle(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const app = createApp({ dbFile, origin: `http://localhost:${port}`, devLogin: true, webDir: path.join(ROOT, 'web') });
  const tz = String(-new Date().getTimezoneOffset()); // as a browser does: without it the last day would be that of UTC
  let cookie = '';
  const api = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-claudeql': '1', 'x-claudeql-tz': tz, cookie },
      body: body && JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data = await res.json();
    if (!res.ok) throw new Error(`${route}: ${data.error}`);
    return data;
  };
  try {
    await api('/api/auth/dev-login', {});
    const map = {
      days: DAYS,
      world: indexWorld(await api(`/api/app/world?days=${DAYS}`)),
      weeks: await api('/api/app/weeks'),
      campaigns: (await api(`/api/app/campaigns?days=${DAYS}`)).campaigns,
      people: (await api(`/api/app/people?days=${DAYS}`)).people,
    };
    const graph = graphOf(map);
    const whole = noteOf(graph.byId.get('usage'), { g: graph, map, s: { days: DAYS, show: 'cost', at: 'home' } });
    const agents = graph.nodes
      .filter((n) => n.kind === 'routine')
      .sort((a, b) => b.now - a.now)
      .map((n) => {
        const { runs } = map.world.byKind.routine.find((t) => t.name === n.name).more;
        return {
          id: n.id,
          name: n.name,
          in: n.project,
          now: n.now,
          before: n.before,
          runs: runs.now,
          often: oftenOf(runs.now),
        };
      });
    const projects = graph.nodes
      .filter((n) => n.kind === 'project')
      .sort((a, b) => b.now - a.now)
      .map((n) => ({ id: n.id, name: n.name, now: n.now }));
    // The one that stands out, and the question that was put to its runs.
    const [star] = agents;
    const campaign = graph.byId.get(graph.links.find((l) => l.kind === 'covers' && l.b === star.id)?.a);
    const cuts = await api(`/api/app/cuts?days=${DAYS}`);
    const { why, once } =
      answerOf(map.world, cuts, { price: 1, cut: [] }).lines.find((l) => l.name === star.name) ?? {};
    if (!campaign || why?.of !== 'said' || once == null)
      throw new Error(
        'The dearest routine of the demo company runs more than once a day, and a campaign asks about it. scripts/demo-data.mjs has lost one of the two.',
      );
    const said = twigsOf(campaign, await api(`/api/app/campaigns/${campaign.key}?days=${DAYS}`)) // the largest group of answers first
      .flatMap((g) => g.twigs)
      .slice(0, why.n);
    const same = (a) => said.filter((x) => x.name === a.name && x.says === a.says).length;
    const [most] = said.sort((a, b) => same(b) - same(a));
    return {
      company: graph.byId.get('all').label,
      people: map.people.map((p) => p.name),
      total: map.world.totals.cost.now,
      was: whole.line[1],
      projects,
      agents,
      asked: why,
      quote: [most.name, most.says],
      once: { now: once, total: answerOf(map.world, cuts, { price: 1, cut: [`daily.${star.name}`] }).total },
    };
  } finally {
    now();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    app.db?.close?.();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* the system clears it */
    }
  }
}

// ---------- the picture ----------

/** The project that the agent that stands out runs in. */
const homeOf = (D) => D.projects.find((p) => p.name === D.agents[0].in);
/** The way from the company to that agent, through its project, in the violet the app gives what is open. Answers its two arms. */
function wayTo(ink, D, S) {
  const [[star], home] = [D.agents, homeOf(D)];
  const radius = (v) => S.k * Math.sqrt(v);
  const thick = [1.7 * S.arm, S.arm];
  return [
    arm(ink, S.sun, radius(D.total), S.at[home.name], home.id, S.bend, ...thick),
    arm(ink, S.at[home.name], radius(home.now), S.star, star.id, S.turn, ...thick),
  ];
}
/** The company: a white circle, as large as its projects together, with its people and its amount. */
function company(C, D, S, amount) {
  const [x, y] = S.sun;
  const [up, r, step] = S.faces;
  return (
    circle(S.sun, S.k * Math.sqrt(D.total), `fill="${C.raise}" stroke="${C['line-2']}"`) +
    faces(C, [x, y + up, r, step], D.people) +
    amount([x - 1, y + S.total]) +
    say([x, y + S.per], 'k m', 'a month')
  );
}
/** When it is asked, and the question of the demo, "Was there anything new to review since your last run?", in the three words of the film. */
const WHEN = 'Asked as a run ends:';
const PUT = 'any new code?';
/** What the agent that stands out says about itself, in its box. */
const spoken = (C, S, D, fill) =>
  speech(C, S, fill) + say(S.says[0], 'q', D.quote[0]) + say(S.says[1], 'w', D.quote[1]);
/** The icons of the bar (web/icons.mjs). */
const SIDEBAR = '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9.5 4v16"/>';
const DOWN = '<path d="m6 9 6 6 6-6"/>';
const SHARE = '<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>';

/** One picture. S: WIDE or PHONE of picture-parts.mjs. */
export function film(D, S, dark) {
  const C = coloursOf(dark);
  const R = reel();
  const radius = (v) => S.k * Math.sqrt(v);
  const [star] = D.agents;
  const home = homeOf(D);
  const lost = D.projects.filter((p) => !S.at[p.name]).map((p) => p.name);
  if (lost.length || !home)
    throw new Error(`A project of the demo company has no place in the picture: ${lost.join(', ')}. SHAPES in scripts/picture-parts.mjs has them.`); // prettier-ignore

  // What is there at rest, and what only while the first agent runs once a day.
  const { once, back, turn, round } = CUT;
  const now = (...times) => `<g class="${R.there(...times)}">`;
  const then = (...times) => `<g opacity="0" class="${R.there(...times)}">`;
  /** Words that are others while it runs once a day. */
  const either = (place, cls, a, b, more) =>
    `${now([0, once], [back, round])}${say(place, cls, a, more?.[0])}</g>${then([once, back])}${say(place, cls, b, more?.[1])}</g>`;
  /** The same for an amount. It does not count down: a price between the two would stand beside words that are true of only one of them. */
  const costs = (place, cls, a, b, more = '') => either(place, cls, dollars(a), dollars(b), [more, more]);
  /** What costs less for a while: it shrinks inside a dashed line that says how large it was, as in the app. */
  const less = (at, r, left, colour, line, ground) =>
    `${then([once, back + turn])}${circle(at, r, `fill="${C[ground]}"`)}${outline(C, at, r, line)}</g>` +
    `<g class="${R.shrink(at, left / r)}">${circle(at, r, `fill="${C[colour]}"`)}</g>`;

  // ---------- the graph ----------
  // The company in the middle, and its projects round it. The way to the agent that is open goes on from the project it runs in.
  const [ink, lit] = [pen(), pen()];
  for (const p of D.projects)
    if (p !== home)
      arm(ink, S.sun, radius(D.total), S.at[p.name], p.id, S.bend, S.arm * lerp(1.1, 4.4, Math.sqrt(p.now / home.now)), 0.45 * S.arm); // prettier-ignore
  const way = lineOf(...wayTo(lit, D, S));
  const light = R.light(way, C.acc, C.bg, S.narrow ? 7 : 9, 1.6, [0.8, 2.6, 4.4, 6.2, 9.8, 14.6, 16.4, 18.2]);

  const cheaper = home.now - star.now + D.once.now;
  const by = S.size.price * 1.17; // from a name to its price
  const projects = D.projects.map((p) => {
    const [x, y, side, up = 0] = S.at[p.name];
    const r = radius(p.now);
    const [nx, ny, end] = {
      b: [x, y + r + S.gap + S.size.project * 0.76, ' m'],
      r: [x + r + S.gap + 2, y - 2 - up, ''],
      l: [x - r - S.gap - 2, y - 2 - up, ' e'],
    }[side];
    const hole = circle([x, y], r + 2, `fill="${C.bg}"`);
    return (
      hole +
      (p === home
        ? less([x, y], r, radius(cheaper), 'pale', 'k-project', 'bg')
        : circle([x, y], r, `fill="${C.pale}"`)) +
      (p === home
        ? say([nx, ny], `n${end}`, p.name) +
          costs([nx, ny + by], `p${end}`, p.now, cheaper) +
          say([nx, ny + 2 * by], `k${end}`, `with ${star.name}`)
        : say([nx, ny], `v${end}`, p.name) + say([nx, ny + by], `g${end}`, dollars(p.now)))
    );
  });

  const middle = company(C, D, S, (place) => costs(place, 't m', D.total, D.once.total));

  // The bar of the app: whose graph it is, and that a blue dot is a project.
  const end = S.narrow ? S.w : S.edge;
  const mid = S.bar / 2;
  const word = mid + S.size.company * 0.35;
  const bar =
    `<path d="M0 ${S.bar - 0.5}H${end}" class="ln"/>${icon(C, [S.narrow ? 24 : 27, mid], S.narrow ? 17 : 18, SIDEBAR)}` +
    say([S.narrow ? 40 : 46, word], 'c', D.company, `${D.people.length} people`) +
    circle([S.projects + 5, mid + 0.5], 5, `fill="${C.pale}"`) +
    say([S.projects + 16, word], 'k', `${D.projects.length} projects`) +
    (S.narrow
      ? icon(C, [end - 26, mid - 0.5], 16, SHARE)
      : say([end - 40, word], 'k e', 'Cost') + icon(C, [end - 27, mid + 1], 15, DOWN));

  // ---------- the note ----------
  // The dot stands on its edge: it is a dot of the graph, and the face of who speaks here.
  const sheet = S.narrow ? `M0 ${S.edge}H${S.w}V${S.h}H0Z` : `M${S.edge} 0H${S.w}V${S.h}H${S.edge}Z`;
  const rim = S.narrow ? `M0 ${S.edge + 0.5}H${S.w}` : `M${S.edge + 0.5} 0V${S.h}`;
  const r = radius(star.now);
  const { m, n, had } = D.asked;
  const [ox, oy, oe] = S.once;
  const [up, down, out] = S.row;
  const place = `x="${ox - out}" y="${oy - up}" width="${oe - ox + 2 * out}" height="${up + down}" rx="8"`;
  const note =
    `<path d="${sheet}" fill="${C.raise}"/><path d="${rim}" class="ln"/>` +
    say(S.ask, 'o', 'Which agent runs too often?') +
    circle(S.star, r + (S.narrow ? 6 : 8), `fill="${C.soft}"`) +
    less(S.star, r, radius(D.once.now), 'k-routine', 'k-routine', 'soft') +
    say(S.name, 'h', star.name) +
    either(S.how, 'k', `agent, runs ${star.often}`, 'agent, runs once a day') +
    (S.each
      ? costs(S.sum, 'x e', star.now, D.once.now) + say(S.each, 'k e', 'a month')
      : costs(S.sum, 'x', star.now, D.once.now, 'a month')) +
    say(S.put, 'j', `${WHEN} ${PUT}`) +
    spoken(C, S, D, 'soft') +
    say(S.asked, 'j', `${m} runs asked, ${n} ${had}.`) +
    // The last line of the app's note, as large as the first amount: the eye ends there. In the app it is pressed, and the graph then shows it: here
    // it lights up.
    `<path d="M${ox} ${S.rule}H${oe}" class="ln"/>` +
    `${then([once, back])}<rect ${place} fill="${C.soft}"/></g>` +
    either([ox, oy], 'i', 'Once a day instead', 'You save') +
    costs([oe, oy], 'x e', D.once.now, star.now - D.once.now, 'a month');

  const [width, height] = S.narrow ? [480, Math.round((480 / S.w) * S.h)] : [S.w, S.h];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${S.w} ${S.h}" role="img"><title>${esc(`${D.company}, ${D.people.length} people: ${dollars(D.total)} a month, ${dollars(star.now)} of it for ${star.name}`)}</title>
<style>${cssOf(C, S)}
${R.css()}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>
<clipPath id="c"><rect width="${S.w}" height="${S.h}" rx="12"/></clipPath>
<g clip-path="url(#c)">
<rect width="${S.w}" height="${S.h}" fill="${C.bg}"/>
<path d="${ink.d}" class="fb"/><path d="${lit.d}" fill="${C.acc}"/>${light}
${projects.join('\n')}
${middle}
${bar}
${note}
</g>
<rect x=".5" y=".5" width="${S.w - 1}" height="${S.h - 1}" rx="11.5" fill="none" stroke="${C['line-2']}"/>
</svg>
`;
}

// ---------- what a link shows ----------

const LINE = ['See what each', 'Claude Code agent', 'costs your team,', 'and ask it', 'what it did.'];
/**
 * The name, the sentence of the README and the way through the same picture: the company, the project, the agent that stands out and what it says.
 * 1280 x 640. It can still be read when a chat shows it 600 px wide.
 */
export function social(D) {
  const [C, S] = [coloursOf(true), LINK];
  const radius = (v) => S.k * Math.sqrt(v);
  const [[star], home, ink] = [D.agents, homeOf(D), pen()];
  wayTo(ink, D, S);
  const [x, y, step] = S.line;
  const [hx, hy] = S.at[home.name];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S.w}" height="${S.h}" viewBox="0 0 ${S.w} ${S.h}">
<style>${cssOf(C, S)}.l{font-size:50px;font-weight:600;letter-spacing:-.015em}</style>
<rect width="${S.w}" height="${S.h}" fill="${C.bg}"/>
${say(S.brand, 'h', 'ClaudeQL')}
${LINE.map((s, i) => `<text x="${x}" y="${y + i * step}" class="l" fill="${i < 3 ? C.strong : C['acc-ink']}">${s}</text>`).join('')}
${say(S.when, 'k', `${D.company}, ${D.people.length} people`)}
<path d="${ink.d}" fill="${C.acc}"/>
${company(C, D, S, (place) => say(place, 't m', dollars(D.total)))}
${dot(C, S.at[home.name], radius(home.now), 'pale')}${say([hx, hy - 4], 'n m', home.name)}${say([hx, hy + 30], 'p m', dollars(home.now))}
${dot(C, S.star, radius(star.now))}
${say(S.name, 'h e', star.name)}${say(S.sum, 'u e', dollars(star.now), 'a month')}
${say(S.put, 'k', `Asked: ${PUT}`)}${spoken(C, S, D, 'soft')}
</svg>
`;
}

// ---------- the command ----------

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'docs', 'images'));
  fs.mkdirSync(out, { recursive: true });
  const D = await readDemo();
  const files = {};
  if (args.includes('--social'))
    await withChrome(async (page) => {
      await page.size(LINK.w, LINK.h, 1);
      await page.show(`<!doctype html><body style="margin:0">${social(D)}`);
      files.link = path.join(out, 'social-preview.png');
      fs.writeFileSync(files.link, Buffer.from(await page.photo(), 'base64'));
    });
  else
    for (const [shape, S] of Object.entries(SHAPES))
      for (const theme of ['dark', 'light']) {
        const file = (files[`${shape}-${theme}`] = path.join(out, `${shape}-${theme}.svg`));
        fs.writeFileSync(file, film(D, S, theme === 'dark'));
      }
  for (const f of Object.values(files))
    console.log(`${path.relative(ROOT, f)} ${Math.round(fs.statSync(f).size / 1024)} KB`);
}
