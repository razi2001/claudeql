// What is worth a look: the few things that win money, worked out from what could be cut first (server/cuts.mjs). Each line is a fact and what
// changes with it: "nightly-review runs every hour. Once a day saves about $1,163." Failed calls, a rise, or what costs a dollar are no
// advice, and where nothing wins enough there is no line and no heading. Plain functions, no page: tested in test/next-steps.test.mjs.
import { displayName, fmt, plural } from './compare.mjs';
import { daysFrom, inPeriod } from './period.mjs';
import { quoted } from './claude.mjs';
import { answerOf, familiesOf, reasonOf } from './what-if.mjs';
import { dollars, movesAt } from './story.mjs';
import { hrefOf } from './world.mjs';

/** What a line wins at least: so many dollars, and this part of all one pays in the period, or a hundred dollars a month where that is less. */
export const WORTH = { usd: 5, ofAll: 0.1, aMonth: 100 };
/** The most lines. */
const MOST = 3;
/** What is said of the last days alone, with the time beside each amount: "a month", and "in 11 days" where no more are known. */
export function overWords(world, days = 30) {
  const known = world?.firstDay && world.to ? Math.min(days, daysFrom(world.firstDay, world.to)) : days;
  return days === 30 && known >= 28 ? 'a month' : `in ${plural(known, 'day')}`;
}
/** A routine without a rhythm runs away when it ran so many times as often as before, and that really shows in what one pays (story.mjs). */
const RUNAWAY = 3;

/**
 * What one can do about a line of the price question, as an address has it, or null. A skill somebody uses and a routine that runs once a day have nothing: that they cost
 * much is no advice. Of a project one says that it "runs on Opus" only while most of it does.
 */
const cutOf = (l) => {
  if (l.kind === 'routine') return l.daily == null ? null : `daily.${l.name}`;
  if (l.kind === 'cheaper') return l.why.most ? l.id : null;
  return ['server', 'idle'].includes(l.kind) ? l.id : null;
};
const many = (l, one, more) => (l.why.many === 1 ? one : more);
/** What a line says, by kind: { fact, win }. l: a line of answerOf(); sum: what it wins, in words; at: "in the last 30 days"; over: "a month". */
const WORDS = {
  routine: (l, sum, { at, over }) => ({
    fact: `${l.name} ${l.often ? `runs ${l.often}` : `ran ${plural(l.runs, 'time')} ${at}`}`,
    win: `Once a day saves about ${sum} ${over}`,
  }),
  cheaper: (l, sum, { over }) => ({
    fact: `${displayName(l.name)} runs on ${familiesOf(l.why.from)}`,
    win: `The same tokens on Sonnet cost about ${sum} less ${over}`,
  }),
  server: (l, sum, { over }) => ({
    fact: `${l.name} loads in ${plural(l.why.n, 'session')} and was never called`,
    win: `Without it about ${sum} less ${over}`,
  }),
  idle: (l, sum, { over }) => ({
    fact: `${plural(l.why.many, 'skill')} ${many(l, 'loads and was', 'load and were')} never used`,
    win: `Without ${many(l, 'it', 'them')} about ${sum} less ${over}`,
  }),
};
/** What to ask Claude Code about it, by kind: { label (of the button), prompt }. at: "in the last 30 days". Routines come together: they are asked for in one question. */
const ASKS = {
  routine(list, at) {
    const [it, its, is] = list.length > 1 ? ['them', 'their', 'are they'] : ['it', 'its', 'is it'];
    const ran = (l) => {
      const nothing = l.why.had === 'had nothing new' ? ` ${reasonOf(l)}.` : '';
      return `The routine ${quoted(l.name)} ran ${plural(l.runs, 'time')} ${at}${l.often ? `, ${l.often}` : ''}, for ${dollars(l.usd)}.${nothing} Once a day would save about ${dollars(l.now)}.`;
    };
    return {
      label: `Run ${it} once a day`,
      prompt: `${list.map(ran).join(' ')} Whose ${is}, how often ${is} meant to run, and what did ${its} runs bring? Then help me run ${it} that often, at most once a day, or only when there is something new.`,
    };
  },
  cheaper: ([l], at) => ({
    label: 'Try Sonnet',
    prompt: `The project ${quoted(l.name)} spent ${dollars(l.usd)} on ${familiesOf(l.why.from)} ${at}. The same tokens on Sonnet would cost about ${dollars(l.now)} less. Which of that work would come out as well on Sonnet? Then help me switch it.`,
  }),
  server: ([l], at) => ({
    label: 'Take it out',
    prompt: `The MCP server ${quoted(l.name)} was loaded in ${plural(l.why.n, 'session')} ${at} and never called. Without it I would pay about ${dollars(l.now)} less. Help me load it only where it is used.`,
  }),
  idle([l], at) {
    const it = many(l, 'it', 'them');
    return {
      label: `Take ${it} out`,
      prompt: `${plural(l.why.many, 'skill')} ${many(l, 'was', 'were')} loaded into my sessions ${at} and never used. Without ${it} I would pay about ${dollars(l.now)} less. Show me which, then help me take out what nobody needs.`,
    };
  },
};
/** The way to do what somebody ticked in the price question: the routines set to once a day, else the one thing that is ticked. { label, prompt }, or null. a: of answerOf(). */
export function wayTo(a, days) {
  const on = a.lines.filter((l) => l.on);
  const often = on.filter((l) => l.on === 'daily');
  const list = often.length ? often : on.length === 1 && on[0].kind !== 'routine' ? on : [];
  const ask = list.length ? ASKS[list[0].kind]?.(list, inPeriod(days)) : null;
  return ask && { ...ask, prompt: `/claudeql:why ${ask.prompt}` };
}

/**
 * The routines that run away, the dearest first: [{ name, sum, fact, win, href }]. What happened, and no promise: nobody knows what a month of it would cost, and once a
 * day may be more than it was meant to run. Where most of it was in the running week, or in the last one, that week is what is said.
 */
function runaways(world, cuts, weeks, days) {
  const moves = movesAt({ world, weeks, period: days });
  const steady = (name) =>
    cuts.lines.some((l) => l.kind === 'routine' && l.name === name && l.often) ||
    (weeks?.shifts ?? []).some((s) => s.kind === 'routine' && s.name === name && s.rhythm?.now);
  const out = [];
  for (const t of world?.byKind?.routine ?? []) {
    const r = t.more?.runs ?? {};
    const sum = moves(t)?.delta ?? 0;
    if (!(r.before > 0 && r.now >= RUNAWAY * r.before && sum > 0) || steady(t.name)) continue;
    const w = weeks?.things.find((x) => x.kind === 'routine' && x.name === t.name);
    const last = (weeks?.weeks.length ?? 0) - 1;
    const i = [last, last - 1].find((n) => n > 0 && w?.runs?.[n] >= RUNAWAY * w.runs[n - 1] && w.w[n] >= t.now / 2);
    const [now, before, ran, was] =
      i == null ? [t.now, t.before, r.now, r.before] : [w.w[i], w.w[i - 1], w.runs[i], w.runs[i - 1]];
    const when = i == null ? '' : i === last && weeks.running ? ' this week' : ' last week';
    out.push({
      ...{ cut: null, kind: 'routine', name: t.name, sum },
      fact: `${t.name} ran ${plural(ran, 'time')}${when}, was ${fmt(was)}`,
      win: `${dollars(now)}, was ${dollars(before)}`,
      href: hrefOf({ at: 'thing', kind: 'routine', name: t.name, days }),
    });
  }
  return out.sort((a, b) => b.sum - a.sum);
}

/**
 * At most three things to do, a routine that runs away first, then the one that wins most: [{ cut, kind, name, sum, fact, win, href }]. What two of them
 * hold together counts for the first alone, so the sums add up to what all of them win. href: the list of the price question at today's price, with this one ticked;
 * of what runs away its own note, where one sees since when.
 * world: of indexWorld(); cuts: of /api/app/cuts for the same period, or null; weeks: of /api/app/weeks, or null.
 */
export function doNext(world, cuts, { days = 30, weeks = null } = {}) {
  const all = world?.totals?.cost?.now ?? 0;
  if (!cuts || !(all > 0)) return [];
  const least = Math.max(WORTH.usd, Math.min(WORTH.ofAll * all, (WORTH.aMonth * days) / 30));
  const away = runaways(world, cuts, weeks, days).slice(0, MOST);
  const out = [];
  while (away.length + out.length < MOST) {
    const taken = out.map((x) => x.cut);
    const { lines } = answerOf(world, cuts, { price: 1, cut: taken });
    const [best] = lines
      .filter((l) => !l.on && cutOf(l) && !(l.kind === 'routine' && away.some((x) => x.name === l.name)))
      .map((l) => {
        const then = answerOf(world, cuts, { price: 1, cut: [...taken, cutOf(l)] });
        return { l, sum: then.lines.find((x) => x.id === l.id).saves };
      })
      .filter((x) => x.sum >= least)
      .sort((a, b) => b.sum - a.sum);
    if (!best) break;
    const { l, sum } = best;
    const cut = cutOf(l);
    const words = WORDS[l.kind](l, dollars(sum), { at: inPeriod(days), over: overWords(world, days) });
    out.push({
      cut,
      kind: l.kind,
      name: l.name,
      sum,
      ...words,
      href: hrefOf({ at: 'home', days, price: 1, cut: [cut] }),
    });
  }
  return [...away, ...out];
}
