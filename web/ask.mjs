// The Claude line: one line at the bottom of every page that does one thing, ask Claude.
// Three things can happen, and it says which before one presses Enter:
//   the data has it        → "Shows here": the page goes there, nothing leaves the app;
//   it asks for a view or a campaign → Claude Code opens with /claudeql:board or /claudeql:campaign and the sentence;
//   anything else          → Claude Code opens with /claudeql:why, the sentence and what the page is about.
// understand() is a plain function (test/ask.test.mjs); mountAsk() is the line itself, mounted once in the frame.
import { esc } from './compare.mjs';
import { claudeHref, quoted } from './claude.mjs';
import { fuzzyScore } from './palette.mjs';
import { dropPeriod } from './period.mjs';
import { stateOf, hrefOf, countsFor } from './world.mjs';
import { routeOf } from './routes.mjs';

const VIEW = /\b(dashboards?|boards?|views?|charts?|graphs?|plots?)\b/i;
const MAKE = /\b(make|create|build|new|add|draw|give me|set up|show me an?)\b/i;
const CAMPAIGN =
  /\b(campaigns?|compaigns?|collect|survey|track|watch|measure|monitor)\b|\bask (the |my |our |every |all )?(agents?|team)\b/i;
/** A question, or something to do to what is there: it is no order to make a new campaign. */
const ASKS =
  /^(please )?(which|what|whats|what's|how|hows|how's|who|when|where|why|did|do|does|is|are|was|were|has|have|list|find|open|see|show|go|delete|remove|stop|pause|resume|end|close|turn (on|off))\b/i;
/** What /claudeql:review is made for: a look at everything, with no precise question. */
const REVIEW =
  /^(please )?(review|audit)\b|\b(what|where|which) (should|can|could|do|must) (i|we) (look|start|check|focus)( at| into| on)?( first| next)?$/i;
const CREATE = /\b(make|create|build|set up|start|launch|new)\b.*\bc[ao]mpaigns?\b/i;
/** What one asks of the view on the screen: "add tokens by day", "remove the table", "make the chart wider". */
const EDIT =
  /^(please )?(add|remove|delete|drop|rename|move|replace|swap|change|turn|make|put|show|split|group|sort)\b/i;
/** Another one than the one on the page. */
const NEW_ONE = /\b(a|an|another|new) (new )?c[ao]mpaigns?\b/i;
/** Words that say how a thing is shown, by the id of a Show choice. */
const SHOW_WORDS = [
  ['failures', /\b(fail(s|ed|ing|ures?)?|errors?|broken)\b/i],
  ['answers', /\b(answers?|say|said|told)\b/i],
  ['people', /\b(who|people|person|teammates?)\b/i],
  // What changed is seen where the cost is: a dot says what came on top.
  [
    'cost',
    /\b(costs?|spend|spent|expensive|usage|changed|changes|moved|went up|went down|rose|fell|increased|decreased)\b/i,
  ],
];
/** The lists of Home one can name in a question: "which skill costs most?" is the skills, by cost. */
const LISTS = [
  ['skill', 'Skills', /\bskills?\b/i],
  ['model', 'Models', /\bmodels?\b/i],
  ['server', 'MCP servers', /\b(mcps?|servers?)\b/i],
  ['routine', 'Routines', /\broutines?\b/i],
  ['person', 'People', /\b(who|people|person|teammates?)\b/i],
  ['project', 'Projects', /\b(projects?|repos?)\b/i],
];
const BY = { cost: 'by cost', failures: 'by failures', answers: 'what agents said' };
/** The pages and the actions, by the names people give them: [label, href, names]. */
const NAMED = [
  [
    'New campaign',
    '#/new',
    ['new campaign', 'campaign', 'create campaign', 'make campaign', 'add campaign', 'start campaign'],
  ],
  ['New view', '#/vnew', ['new view', 'view', 'create view', 'make view', 'add view', 'new board', 'new dashboard']],
  [
    'Add people',
    '#/team?invite=1',
    ['invite', 'invite people', 'invite team', 'invite someone', 'add people', 'add person'],
  ],
  ['Connect a machine', '#/settings/machines', ['connect', 'connect machine', 'machines', 'add machine']],
  ['Sessions', '#/sessions', ['sessions', 'session', 'runs']],
  ['Skills', '#/home/skills', ['skills']],
  ['Models', '#/home/models', ['models']],
  ['MCP servers', '#/home/servers', ['servers', 'mcp', 'mcps', 'mcp servers']],
  ['Routines', '#/home/routines', ['routines']],
  ['People', '#/home/usage?show=people', ['people']],
  ['Projects', '#/home/usage', ['projects', 'usage']],
  ['Everything', '#/home', ['home', 'everything', 'graph']],
  ['Context', '#/home/context', ['context', 'agent context']],
  ['Views', '#/home/views', ['views', 'boards', 'dashboards']],
  ['Campaigns', '#/home/campaigns', ['campaigns']],
  ['Team', '#/home/team', ['team', 'teams']],
  ['Settings', '#/settings', ['settings', 'setup', 'preferences']],
];
/** Words of ordinary sentences. A skill called "why" or a campaign called "Cost" is meant only when the sentence is that name and nothing else. */
const COMMON = new Set(
  (
    'a an the and or of in on at to for by per with from about against is are was were be do does did it its this that these those my our your we i you me us what which who whom whose why how when where ' +
    'most least more less all every any new last first next this week month day days year today yesterday now before after much many some only top best worst ' +
    'cost costs spend spent usage use used uses time tokens token sessions session runs run minutes hours errors error failures failure fail fails failed calls call tools tool data numbers changes change changed ' +
    'campaign campaigns view views board boards dashboard skill skills model models server servers mcp routine routines project projects person people team teams agent agents claude code task tasks test tests ' +
    'question questions answer answers review reviews ask make create build add show find check fix help explain compare open go get give settings home context'
  ).split(' '),
);
const ordinary = (name) =>
  name
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .every((w) => COMMON.has(w));
/** An address without its period: two that read the same are the same place. */
const place = (href) => {
  const [path, qs] = String(href ?? '').split('?');
  const q = new URLSearchParams(qs);
  dropPeriod(q);
  q.sort();
  return `${path}?${q}`;
};
/** Words that ask for a reason or for work: the data shows figures, it does not explain them. */
const THINK =
  /\b(why|how|should|could|can i|can we|explain|reduce|cut|save|savings?|improve|fix|compare|recommend|suggest|worth|write|help)\b/i;

/**
 * What the line can do with a sentence, best first, at most `max`: [{ kind: 'here' | 'claude', label, note, href?, prompt? }].
 * Enter takes the first one. ctx: { about: 'api-gateway' (what the page is about), context (one sentence of figures, for the
 * prompt), at (the address one is on: it is never offered), shows: [{ id, label, href, on, off }], places: [{ text, keys, href, sub }] (things and pages one can go to),
 * make: 'board' where every sentence describes a view to make, view: { id, name } on a view and campaign: { id, name } on a campaign, which Claude
 * can change, closed: addresses that are not for this person, or a part of one, as "show=people" }.
 * Never empty for a sentence: Claude can always be asked.
 */
export function understand(
  text,
  {
    about = '',
    context = '',
    shows = [],
    places = [],
    make = '',
    view = null,
    campaign = null,
    at = '',
    closed = [],
  } = {},
  max = 4,
) {
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return [];
  const claude = (label, skill, extra = '') => ({
    kind: 'claude',
    label,
    note: 'Opens Claude Code',
    prompt: `/claudeql:${skill} ${t}${extra}`,
  });
  // "it" in a sentence is what the page is about: every prompt says what that is.
  const why = claude('Ask Claude', 'why', context ? ` (${context})` : '');
  const extra = context && about && !about.startsWith('your ') ? ` (${context})` : ''; // over the whole usage there is no "it"
  const words = t
    .toLowerCase()
    .replace(/[?!.,]+/g, ' ')
    .trim();
  const here = [];
  const go = (label, note, href) => {
    if (href && place(href) !== place(at) && !closed.some((x) => href === x || (/^\w+=/.test(x) && href.includes(x))))
      here.push({ kind: 'here', label, note, href });
  };
  const only = words
    .replace(/^((please|go to|open|show me|show|see) )+/, '')
    .replace(/\b(a|an|the|my|our|all) /g, '')
    .trim();
  // A name that is in the sentence, or a sentence that is the start of a name.
  const named = places
    .map((p) => {
      const names = [p.text, ...(p.keys ?? [])].map((n) => String(n).toLowerCase()).filter((n) => n.length > 2);
      const said = names.find((n) => n === only || (!ordinary(n) && ` ${words} `.includes(` ${n} `)));
      const score = said
        ? 2000 + said.length
        : words.split(' ').length <= 3
          ? Math.max(...names.map((n) => fuzzyScore(words, n)), 0)
          : 0;
      return { p, said: Boolean(said), score };
    })
    .filter((x) => x.said || x.score >= 500)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const where = about && !about.startsWith('your ') ? ` in ${about}` : '';
  const how = SHOW_WORDS.map(([id, re]) => (re.test(t) ? id : null)).filter(Boolean);
  // The name of a page, or the start of one, is that page.
  const page =
    NAMED.find((n) => n[2].includes(only)) ??
    (only.length >= 4 && !only.includes(' ') ? NAMED.find((n) => n[2].some((w) => w.startsWith(only))) : null);
  // A question about the campaigns there are: they are here.
  const asks =
    ASKS.test(t) && !(CREATE.test(t) && !/^(what|which|who|when|did|delete|remove|stop|pause|open|show)\b/i.test(t));
  const theirs = asks && /\bc[ao]mpaigns?\b/i.test(t);
  if (!named.some((n) => n.said)) {
    const list = LISTS.find(([, , re]) => re.test(t));
    const by = how.find((id) => BY[id]);
    if (page && !how.includes(only)) go(page[0], 'Shows here', page[1]);
    else if (theirs) go('Campaigns', 'Shows here', '#/home/campaigns');
    else if (list && by) {
      // A question about skills opens the skills, in the project one is in; what is not counted for them is Claude's to answer.
      const r = routeOf(at);
      const who = r.query?.get('who'); // of one person's usage it stays theirs
      const s = stateOf(r.page === 'home' ? r.args : [], new URLSearchParams(who ? { who } : {}), null);
      const project = list[0] === 'project' ? null : s.at === 'thing' && s.kind === 'project' ? s.name : s.project;
      if (countsFor(by, list[0]))
        go(
          `${list[1]}, ${BY[by]}${project ? where : ''}`,
          'Shows here',
          hrefOf(s, { at: list[0] === 'project' ? 'home' : 'kind', kind: list[0], name: null, project, show: by }),
        );
    } else if (!list || how[0] === 'people') {
      const show = how.map((id) => shows.find((s) => s.id === id && !s.off && !s.on)).find(Boolean);
      if (show) go(`${show.label}${where}`, 'Shows here', show.href);
    }
  }
  // "the log-failures campaign" is the campaign, before the skill of that name.
  if (theirs) named.sort((a, b) => (b.p.sub === 'Campaign') - (a.p.sub === 'Campaign'));
  for (const { p } of named) go(p.text, p.sub ? `${p.sub} · shows here` : 'Shows here', p.href);
  if (make) return [claude('Make this view with Claude', make), ...here, why].slice(0, max);
  if (view && EDIT.test(t) && !CAMPAIGN.test(t) && !/\b(a|another|new) (new )?(view|dashboard|board)\b/i.test(t))
    return [
      {
        ...claude('Change this view with Claude', 'board'),
        prompt: `/claudeql:board Change the view ${quoted(view.name)} (id ${view.id}): ${t}`,
      },
      ...here,
      why,
    ].slice(0, max);
  // On a campaign, an order is about that one, and "ask why …" is a question for it.
  if (
    campaign &&
    !theirs &&
    !NEW_ONE.test(t) &&
    !/^(ask )?(claude )?(why|what|which|who|how|when)\b/i.test(t) &&
    (EDIT.test(t) || CAMPAIGN.test(t)) &&
    !(page && here[0]?.href === page[1])
  )
    return [
      {
        ...claude('Change this campaign with Claude', 'campaign'),
        prompt: `/claudeql:campaign Change the campaign ${quoted(campaign.name)} (id ${campaign.id}): ${t}`,
      },
      ...here,
      why,
    ].slice(0, max);
  if (REVIEW.test(words)) return [claude('Review with Claude', 'review', extra), ...here, why].slice(0, max);
  if (page && here[0]?.href === page[1])
    return [
      here[0],
      ...(/campaign/.test(only) ? [claude('Make a campaign with Claude', 'campaign', extra)] : []),
      ...here.slice(1),
      why,
    ].slice(0, max);
  // A view or a campaign to make; "watch" and "ask the agents" are what a campaign is.
  if (CAMPAIGN.test(t) && !asks && !(named[0]?.said && words.split(' ').length <= 2))
    return [claude('Make a campaign with Claude', 'campaign', extra), ...here, why].slice(0, max);
  if (VIEW.test(t) && MAKE.test(t))
    return [claude('Make a view with Claude', 'board', extra), ...here, why].slice(0, max);
  // A question that wants a reason goes to Claude first, even when it names a thing one can open.
  return (
    THINK.test(t) && !(theirs && here.length && !/\b(why|should|fix|improve|explain)\b/i.test(t))
      ? [why, ...here]
      : [...here, why]
  ).slice(0, max);
}

const SPARK =
  '<svg class="askl-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';
const OUT =
  '<svg class="askl-out" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';

/**
 * Mounts the line in `slot` (#ask of the frame). kit: { places: () => Promise<[{ text, keys, href, sub }]>, open: (href) => void, closed: () => [addresses] }.
 * Answers { set(ctx), focus() }. set() per page: { about, context, shows, suggestions: [{ text, href } | { text, prompt }] (at
 * most three), make, view, campaign, placeholder (in place of "Ask Claude about …"), hidden }. A suggestion with a href shows here; one with a prompt opens Claude Code and carries the arrow.
 */
export function mountAsk(
  slot,
  {
    places = async () => [],
    open = (href) => {
      location.href = href;
    },
    closed = () => [],
  } = {},
) {
  let ctx = {};
  let list = [];
  let options = [];
  let at = 0;
  slot.innerHTML = `<div class="askl-in">
    <div class="askl-panel" id="ask-list" role="listbox" aria-label="What happens" hidden></div>
    <div class="askl-chips" role="group" aria-label="Suggested questions"></div>
    <form class="askl-line" autocomplete="off">${SPARK}<input id="ask-q" type="text" role="combobox" aria-expanded="false" aria-controls="ask-list" aria-autocomplete="list" enterkeyhint="go" spellcheck="false" maxlength="300"><button type="submit" class="askl-go">Ask</button></form></div>`;
  const input = slot.querySelector('#ask-q');
  const panel = slot.querySelector('.askl-panel');
  const chips = slot.querySelector('.askl-chips');
  const form = slot.querySelector('form');

  const shut = () => {
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const draw = () => {
    options = understand(input.value, { ...ctx, places: list, at: location.hash, closed: closed() });
    at = Math.min(at, Math.max(0, options.length - 1));
    if (!options.length) {
      shut();
      return;
    }
    panel.innerHTML = options
      .map(
        (o, i) =>
          `<div class="askl-o ${o.kind}" role="option" id="askl-o${i}" data-i="${i}" aria-selected="${i === at}">${o.kind === 'claude' ? SPARK : '<span class="askl-dot"></span>'}<b class="ellipsis">${esc(o.label)}</b><small>${esc(o.note)}</small>${o.kind === 'claude' ? OUT : ''}</div>`,
      )
      .join('');
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', `askl-o${at}`);
  };
  /** One has asked: the focus leaves the line, or it would look as if one still wrote. */
  const leave = () => {
    if (slot.contains(document.activeElement)) document.activeElement.blur();
  };
  const run = (o) => {
    if (!o) {
      input.focus();
      return;
    }
    input.value = '';
    shut();
    leave();
    if (o.kind === 'claude' || o.prompt) open(claudeHref(o.prompt));
    else location.hash = o.href;
  };
  input.addEventListener('focus', async () => {
    slot.classList.add('live');
    try {
      list = await places();
    } catch {
      list = [];
    }
    if (document.activeElement === input && input.value.trim()) draw();
  });
  input.addEventListener('input', () => {
    at = 0;
    draw();
  });
  input.addEventListener('keydown', (e) => {
    // With nothing typed the arrows go into the suggestions.
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && !input.value.trim() && chips.firstChild) {
      e.preventDefault();
      (e.key === 'ArrowDown' ? chips.firstChild : chips.lastChild).focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length || panel.hidden) return;
      e.preventDefault();
      at = (at + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      draw();
    }
    // Escape belongs to the line while one is in it: it empties, then leaves.
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (input.value) {
        input.value = '';
        shut();
      } else input.blur();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!input.value.trim()) {
      input.focus();
      return;
    }
    if (panel.hidden) draw();
    run(options[at]);
  });
  // The field keeps the focus under a press: Safari gives none to a link, and what is shown while one writes would be gone before the click.
  for (const el of [panel, chips]) el.addEventListener('mousedown', (e) => e.preventDefault());
  panel.addEventListener('pointermove', (e) => {
    const i = Number(e.target.closest('.askl-o')?.dataset.i);
    if (Number.isInteger(i) && i !== at) {
      at = i;
      draw();
    }
  });
  panel.addEventListener('click', (e) => {
    const o = e.target.closest('.askl-o');
    if (o) run(options[Number(o.dataset.i)]);
  });
  slot.addEventListener('focusout', (e) => {
    if (!slot.contains(e.relatedTarget)) {
      slot.classList.remove('live');
      shut();
    }
  });
  chips.addEventListener('keydown', (e) => {
    const all = [...chips.children];
    const i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      (all[i + (e.key === 'ArrowDown' ? 1 : -1)] ?? input).focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      input.focus();
    }
  });
  chips.addEventListener('click', (e) => {
    const a = e.target.closest('.askl-chip');
    if (!a) return;
    leave();
    if (a.matches('[data-prompt]')) {
      e.preventDefault();
      open(a.href);
    }
  });

  return {
    set(next = {}) {
      ctx = next;
      slot.hidden = Boolean(next.hidden);
      const what = next.placeholder ?? `Ask Claude${next.about ? ` about ${next.about}` : ''}`;
      // On a phone the whole of it or less, never cut: a letter is about 7.8 px, beside the mark and the button.
      const narrow = slot.clientWidth < 480;
      input.placeholder = narrow && what.length > (slot.clientWidth - 130) / 7.8 ? 'Ask Claude' : what;
      input.setAttribute('aria-label', what);
      chips.innerHTML = (next.suggestions ?? [])
        .slice(0, 3)
        .map((s) =>
          s.prompt
            ? `<a class="askl-chip" href="${esc(claudeHref(s.prompt))}" data-prompt title="Opens Claude Code">${esc(s.text)}${OUT}<span class="sr-only"> (opens Claude Code)</span></a>`
            : `<a class="askl-chip" href="${esc(s.href)}">${esc(s.text)}</a>`,
        )
        .join('');
      if (!panel.hidden) draw();
    },
    focus: () => input.focus(),
  };
}
