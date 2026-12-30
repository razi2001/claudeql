// The period of the whole app: its dates, its words, its place in an address and in a call to the server. It is one value: a number of days up
// to today (30, 90, 180, 365, and 1 for today), a week, Monday to Sunday, by its Monday ('2026-12-07'), or a month of the calendar ('2026-11').
// Plain functions, no document: tested in test/period.test.mjs. web/compare.mjs hands them on, so a page has one import.

const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------- days and weeks ----------

export const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const noon = (day) => Date.parse(`${day}T12:00:00Z`);
/** A day as it is written, 2026-12-09, that is in the calendar. */
const isDay = (s) => /^\d{4}-\d\d-\d\d$/.test(s ?? '') && !Number.isNaN(noon(s)) && toDay(noon(s)) === s;
/** So many days later: dayPlus('2026-12-09', -7) is '2026-12-02'. Days are read as written: no time zone moves them. */
export const dayPlus = (day, n) => toDay(noon(day) + n * DAY);
/** The Monday of the week a day is in. */
export const mondayOf = (day) => dayPlus(day, -((new Date(noon(day)).getUTCDay() + 6) % 7));

/** The names of the months, for a period that is one. */
const LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const parts = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d };
};
/** "3 – 9 Dec", "26 Nov – 2 Dec", "9 Dec". */
export function rangeWords(first, last) {
  const a = parts(first);
  const b = parts(last);
  if (first === last) return `${b.d} ${MONTHS[b.m - 1]}`;
  if (a.y === b.y && a.m === b.m) return `${a.d} – ${b.d} ${MONTHS[b.m - 1]}`;
  return `${a.d} ${MONTHS[a.m - 1]}${a.y !== b.y ? ` ${a.y}` : ''} – ${b.d} ${MONTHS[b.m - 1]}${a.y !== b.y ? ` ${b.y}` : ''}`;
}
/** One day: "26 Nov". */
export const dayWords = (day) => rangeWords(day, day);

/**
 * The last day of every period: the reader's own today, by the clock of their computer, which every call tells the server. The server says it
 * too (/api/app/me), for a computer whose clock is behind.
 */
let LAST_DAY = '';
export const setLastDay = (day) => {
  LAST_DAY = isDay(day) ? day : '';
};
export const today = () => {
  const t = toDay(Date.now() - new Date().getTimezoneOffset() * 60000);
  return LAST_DAY > t ? LAST_DAY : t;
};

let [asked, monday] = [null, null];
/** The Monday of a period that is a week, else null. The graph asks it for every one of its dots, always of the same period. */
export const weekOf = (period) => {
  if (period !== asked) [asked, monday] = [period, isDay(period) ? mondayOf(period) : null];
  return monday;
};
/** The month a period is ('2026-11'), else null. */
export const monthOf = (period) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(period ?? '') ? String(period) : null);
export const thisMonth = () => today().slice(0, 7);
/** The first day of the month after it. */
const nextMonth = (month) => `${dayPlus(`${month}-28`, 4).slice(0, 7)}-01`;
/** The month n months later, or earlier: monthPlus('2026-01', -1) is '2025-12'. */
export function monthPlus(month, n) {
  const [y, m] = month.split('-').map(Number);
  const k = y * 12 + m - 1 + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
}
export const thisWeek = () => mondayOf(today());
export const lastWeek = () => dayPlus(thisWeek(), -7);
/** The week or the month that is not over yet: it is compared with nothing. */
export const isRunning = (period) => (monthOf(period) ? period === thisMonth() : weekOf(period) === thisWeek());
/** A week or a month that is over: what came in since then is not in its figures, so they do not say how fresh the data is. */
export const isOver = (period) => Boolean(weekOf(period) ?? monthOf(period)) && !isRunning(period);

/**
 * The dates of a period and of the one before it: { now: '3 – 9 Dec', before: '26 Nov – 2 Dec', from, to, beforeFrom, beforeTo }.
 * end: today, as 2026-12-09 (default: the reader's). The running week or month ends there, and nothing stands before it. Before a month stand as many
 * days as it has: a longer month is no rise.
 */
export function periodRange(period, end = today()) {
  const month = monthOf(period);
  const week = month ? `${month}-01` : weekOf(period);
  const from = week ?? dayPlus(end, 1 - period);
  const last = month ? dayPlus(nextMonth(month), -1) : week ? dayPlus(week, 6) : end;
  const runs = week != null && week <= end && end < last;
  const to = runs ? end : last;
  if (runs) return { now: rangeWords(from, to), before: '', from, to, beforeFrom: null, beforeTo: null };
  const beforeTo = dayPlus(from, -1);
  const beforeFrom = dayPlus(from, month ? -daysFrom(from, last) : week ? -7 : -period);
  return { now: rangeWords(from, to), before: rangeWords(beforeFrom, beforeTo), from, to, beforeFrom, beforeTo };
}

/** How many days a period holds: 30, 7 for a week, and in the running week the days so far. */
export function daysIn(period, end = today()) {
  const r = periodRange(period, end);
  return Math.round((noon(r.to) - noon(r.from)) / DAY) + 1;
}

// ---------- its words ----------

/** What a period is compared with, in words. */
export function vsWords(period) {
  if (weekOf(period) || period === 7) return 'vs the week before';
  if (period === 1) return 'vs yesterday';
  if (period === 14) return 'vs the 2 weeks before';
  if (period % 7 === 0 && period <= 28) return `vs the ${period / 7} weeks before`;
  return `vs ${periodBefore(period)}`;
}
/** A week by its name: "This week", "Last week", "7 – 13 Dec". */
const weekName = (week) =>
  week === thisWeek() ? 'This week' : week === lastWeek() ? 'Last week' : rangeWords(week, dayPlus(week, 6));
/** The first day with data, once the usage has said it (web/store.mjs). */
let FIRST_DAY = '';
export const setFirstDay = (day) => {
  FIRST_DAY = isDay(day) ? day : '';
};
/** The first day the app knows, where that is later than a long period begins: the sum of 60 days must not read as one of 90. Else ''. */
export const sinceOf = (period) =>
  !weekOf(period) && !monthOf(period) && period > 30 && FIRST_DAY > periodRange(period).from ? FIRST_DAY : '';
/** So many days from one to the other, both counted. */
export const daysFrom = (from, to) => Math.round((noon(to) - noon(from)) / DAY) + 1;
/** The long periods by their name; any other number is so many days. */
const MONTHS_IN = { 90: 3, 180: 6, 365: 12 };
const lengthOf = (days) => (MONTHS_IN[days] ? `${MONTHS_IN[days]} months` : `${days} days`);
/** How many days a period of days has data of: "90 days", or "60 days" where no more are known. */
export const daysOf = (period) => {
  const since = sinceOf(period);
  return `${since ? daysFrom(since, today()) : period} days`;
};
/** A month by its name: "This month", "November", "December 2025" for one of another year. */
export const monthName = (month) =>
  month === thisMonth()
    ? 'This month'
    : `${LONG[month.slice(5) - 1]}${month.slice(0, 4) === today().slice(0, 4) ? '' : ` ${month.slice(0, 4)}`}`;
/** Under its bar: "Nov", and "Jan 2026" where a year begins. */
export const monthWords = (month) =>
  `${MONTHS[month.slice(5) - 1]}${month.endsWith('-01') ? ` ${month.slice(0, 4)}` : ''}`;
/**
 * The period as its button says it: "This week", "Last week", "7 – 13 Dec", "November", "30 days", "3 months", "Today", and "Since 27 Oct" where that is
 * all the app knows.
 */
export const periodName = (period) =>
  weekOf(period)
    ? weekName(weekOf(period))
    : monthOf(period)
      ? monthName(monthOf(period))
      : period === 1
        ? 'Today'
        : sinceOf(period)
          ? `Since ${dayWords(sinceOf(period))}`
          : lengthOf(period);
/** The same inside a line: "last week", "since 27 Oct", "November". */
export const periodWord = (period) => periodName(period).replace(/^(This|Last|Today|Since)\b/, (w) => w.toLowerCase());
/** The period in a sentence: "in the last 30 days", "today", "this week", "last week", "in the week 7 – 13 Dec", "since 27 Oct". */
export function inPeriod(period) {
  const name = periodName(period);
  if (monthOf(period)) return isRunning(period) ? 'this month' : `in ${name}`;
  if (!weekOf(period))
    return period === 1 ? 'today' : sinceOf(period) ? periodWord(period) : `in the last ${lengthOf(period)}`;
  return /^\d/.test(name) ? `in the week ${name}` : name.toLowerCase();
}
/** Its dates, for a text that is read on another day: "26 Nov – 25 Dec", from the first day the app knows on. */
export const datesOf = (period) => {
  const { from, to, now } = periodRange(period);
  return sinceOf(period) ? rangeWords(sinceOf(period), to) : now || rangeWords(from, to);
};
/** The period before it in a sentence: "the 30 days before", "the 3 months before", "the day before", "the week before". */
export const periodBefore = (period) =>
  weekOf(period)
    ? 'the week before'
    : period === 1
      ? 'the day before'
      : `the ${monthOf(period) ? `${daysIn(period)} days` : lengthOf(period)} before`;

// ---------- the choice ----------

/**
 * The periods every page offers, in the order of the menu and of the keys 1 to 5: the last whole week, whatever day it is, then the days: 30, and 3, 6
 * and 12 months. Sessions and views add today (1). Any other week, and a month, is reached by its bar (goWeek).
 * The pages of campaigns have none: a question has its own time.
 */
export const PERIODS = ['last', 30, 90, 180, 365];
/** Whether a shorter period of the choices has all there is already: this one would show the same days. */
export const showsNoMore = (period, choices = PERIODS) =>
  Boolean(FIRST_DAY) && choices.some((p) => p >= 30 && p < period && periodRange(p).from <= FIRST_DAY);
/** Those of the choices that have something of their own to show. The menu has the others too, in grey (periodFilter() of web/filter-bar.mjs). */
export const offered = (choices = PERIODS) => choices.filter((p) => !showsNoMore(p, choices));
/** A choice by its own name, whatever is known of it: "Last week", "30 days", "12 months". */
export const choiceName = (choice) => (sinceOf(choice) ? lengthOf(choice) : periodName(choiceOf(choice)));
/** The longest period that has something of its own: where one is sent who finds nothing. */
export const widest = () => offered().at(-1);
export const widestWords = () => `Last ${lengthOf(widest())}`;
/** From so many days on a period has a bar for each month (web/story.mjs), if so much is known. */
const BY_MONTH = 180;
export const byMonth = (period) => monthOf(period) != null || period >= BY_MONTH;
/** Where the app opens. */
const FIRST = 30;
/** What a choice stands for today: 'last' is the Monday of last week. */
export const choiceOf = (choice) => (choice === 'last' ? lastWeek() : choice);
/** A period as a button or an address writes it: '30' is 30, 'last' and '2026-12-09' the Monday of that week, '2026-11' that month, anything else null. */
export const periodOf = (text) =>
  weekOf(choiceOf(text)) ?? monthOf(text) ?? (/^\d{1,3}$/.test(text ?? '') && Number(text) > 0 ? Number(text) : null);

export const DAYS_KEY = 'cq_days';
const store = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
/** What is looked at in this visit alone: a week by its date or by its bar, or today. The next visit opens on what was picked in the menu. */
let VISIT = null;
/** Before another period is taken, the address one is on says the one it shows: Back then finds the page as it was. */
function leave(s) {
  const { location: loc, history: past } = globalThis;
  if (!loc?.hash || !past?.replaceState || /[?&](days|week|month)=/.test(loc.hash)) return;
  const at = savedDays(loc.hash, { choices: [1, ...PERIODS], storage: s });
  past.replaceState(past.state, '', withDays(loc.hash, at));
}
/** Takes the period one picks, for every page: last week and the days for the next visit too; a date, the week or month of a bar and today for this one. */
export function saveDays(period, s = store()) {
  leave(s);
  const last = period === 7 || weekOf(period) === lastWeek();
  VISIT = cameFrom(period) != null || (!last && (weekOf(period) || monthOf(period) || period === 1)) ? period : null;
  if (VISIT) return;
  try {
    s?.setItem(DAYS_KEY, last ? 'last' : String(period));
  } catch {
    /* storage blocked: the hash still carries it */
  }
}
/** What was picked before, or null. Seven days, kept before the app had weeks, are last week. */
function kept(s) {
  try {
    const text = s?.getItem(DAYS_KEY);
    return periodOf(text === '7' ? 'last' : text);
  } catch {
    return null; // blocked
  }
}
/**
 * The period a page shows: the one in its hash when it is one of `choices` (and it is kept for the next page), else the one looked at in this visit,
 * else the one picked before, else `fallback`. The last week a view is made for (viewPeriod) is of that view alone and is not kept. query: the hash
 * ('#/home?days=30', '#/home?week=last', '#/home?week=2026-12-07', '#/home?month=2026-11'), its query or URLSearchParams. An old address with 7 days opens last week. Any week
 * and any month is a period; choices: which days are.
 */
export function savedDays(query = '', { choices = PERIODS, fallback = FIRST, storage = store() } = {}) {
  const q =
    query instanceof URLSearchParams
      ? query
      : new URLSearchParams(
          String(query).includes('?')
            ? String(query).split('?')[1]
            : String(query).startsWith('#')
              ? ''
              : String(query),
        );
  const fits = (p) => Boolean(weekOf(p) ?? monthOf(p)) || choices.includes(p);
  const week = weekOf(choiceOf(q.get('week')));
  const month = monthOf(q.get('month'));
  const days = Number(q.get('days'));
  // What has not begun is the week or the month of today.
  const asked = week
    ? [week, thisWeek()].sort()[0]
    : month
      ? [month, thisMonth()].sort()[0]
      : days === 7
        ? lastWeek()
        : days;
  if (fits(asked)) {
    if (!(asked === lastWeek() && String(query).startsWith('#/board/'))) saveDays(asked, storage);
    return asked;
  }
  return [VISIT, kept(storage)].find((p) => p && fits(p)) ?? fallback;
}

/** The period a view opens on where its address names none: one made for a week (its own days are 7) on last week, any other on the period of the app. */
export const viewPeriod = (own, period) => (own === 7 ? lastWeek() : period);

// ---------- in an address ----------

/** The period as the server takes it: { days: 30 }, { week: '2026-12-07' }, a week by its Monday, or { month: '2026-11' }, so a page asks for the days it says. */
export const periodParams = (period) =>
  weekOf(period) ? { week: weekOf(period) } : monthOf(period) ? { month: period } : { days: period };
/** The same as text: "days=30", "week=2026-12-07". */
export const periodQuery = (period) => new URLSearchParams(periodParams(period)).toString();
/** The period in the address of a page, where last week is a word: { days: 30 }, { week: 'last' }, { week: '2026-12-07' }. */
export const linkParams = (period) => (weekOf(period) === lastWeek() ? { week: 'last' } : periodParams(period));
/** The same as text: "week=last". */
export const linkQuery = (period) => new URLSearchParams(linkParams(period)).toString();
/** Takes the period out of the query of an address. */
export function dropPeriod(q) {
  for (const k of ['days', 'week', 'month']) q.delete(k);
}
/** Puts a period into the query of a page's address (URLSearchParams), in the place of the one there: days, a week and a month are never both in it. */
export function putPeriod(q, period) {
  dropPeriod(q);
  for (const [k, v] of Object.entries(linkParams(period))) q.set(k, String(v));
}
/** The same hash with another period: withDays('#/home?x=1', 30) is '#/home?x=1&days=30'. */
export function withDays(hash, period) {
  const [path, qs = ''] = String(hash).split('?');
  const q = new URLSearchParams(qs);
  putPeriod(q, period);
  return `${path}?${q}`;
}
/** The same hash with last week by its date: who opens it in a month sees the week it was sent for. */
export const fixedDays = (hash) => String(hash).replace(/([?&]week=)last\b/, (_, x) => x + lastWeek());
/** The week or the month a bar led to, and the period one had before: { week, from }. */
let BAR = null;
/** The period one leaves for the week or month of a bar, or null when no bar led here. The bars of 3 months stay as many as they were (story()). */
export const cameFrom = (period) => (BAR && BAR.week === period ? BAR.from : null);
/** What one picks in the menu: also the week whose bar one pressed before is then a choice, and is kept. */
export function pickDays(period, s = store()) {
  BAR = null;
  saveDays(period, s);
}
/** Where the week one stands on leads back to: the period one had before the first bar, else the one picked in the menu. */
export function backTo(period, storage = store()) {
  const picked = kept(storage);
  return cameFrom(period) ?? (picked === period ? FIRST : (picked ?? FIRST));
}
/**
 * Takes the whole app to one week, by any day of it, or to one month, and back: a press on a bar. The week one is on already leads back to the period one had before
 * the first bar. Everything else in the address stays. Answers the period it goes to.
 */
export function goWeek(day, { loc = globalThis.location, storage = store() } = {}) {
  const at = savedDays(loc.hash, { choices: [1, ...PERIODS], storage });
  const week = weekOf(day) ?? monthOf(day);
  const to = week && week !== at ? week : backTo(at, storage);
  BAR = to === week ? { week, from: cameFrom(at) ?? at } : null;
  saveDays(to, storage);
  loc.hash = withDays(loc.hash || '#/home', to);
  return to;
}
