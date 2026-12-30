// Settings, one section at a time: the account, the setup, the machines, the workspace, the limits on questions, data export, privacy.
import { headHtml } from './surfaces.mjs';
import { LOCAL } from './local.mjs';
import { esc } from './compare.mjs';
import { plural, ago, u, $, $$, toast, act, sw, opts, ppConfirm } from './ui.mjs';
import { fmtDay } from './chart.mjs';
import { icon, avatar } from './icons.mjs';
import { api, ME, startInfo, noInvite, namesHidden, whoAnswers } from './api.mjs';
import { signOut } from './signin.mjs';
import { THEMES, themeOf, setTheme, READING, localPages, setupKit } from './shell.mjs';
import { titled, render } from './pages.mjs';
import { ppMachinesHtml, ppBindMachines } from './machines.mjs';
import { invitePeople } from './invite.mjs';

const RAW = [
  ['usage', 'Usage: cost and tokens', 'Per person, day, project and model'],
  ['usage_work', 'Usage: sessions', 'Sessions, active minutes and tool calls per day'],
  ['usage_tools', 'Usage: skills and servers', 'Skills and MCP servers used per day'],
  ['answers', 'Answers', 'Every answer agents gave'],
  ['asks', 'Questions asked', 'Every time a question was put to an agent'],
  ['queries', 'Questions', 'Every question and when it is asked'],
  ['measures', 'Measures', 'Every value a campaign measured'],
  ['members', 'Teams', 'Who is in which team'],
];
/** What can be downloaded: where names are hidden not who is in which team, and nothing by person. */
const rawHere = () =>
  !namesHidden()
    ? RAW
    : RAW.filter(([id]) => id !== 'members').map(([id, label, about]) => [
        id,
        label,
        about.replace('Per person, day', 'Per day'),
      ]);
/** The sections of Settings, in order: [id, title]. Each has its address, #/settings/<id>; the index on the left lists them. */
const PP_SET = [
  ['account', 'Account'],
  ['setup', 'Setup'],
  ['machines', 'Machines'],
  ['workspace', 'Workspace'],
  ['questions', 'Questions to agents'],
  ['data', 'Data export'],
  ['privacy', 'Privacy'],
];
/** What hiding names cannot do, said where it is promised. */
const FEW = 'Where only one or two people work on a project, somebody who knows them can still work it out.';
/** Settings, Privacy: whether names are hidden, since when, and for the owner the switch (server/hidden.mjs does it). row: of settingsPage. */
function namesRow(row) {
  const { hidden = false, since = null, alone = false } = ME.names ?? {};
  const owner = ME.user.role === 'owner';
  const how = ME.setup.repo && `https://github.com/${ME.setup.repo}/blob/main/docs/data-and-privacy.md#names-hidden`;
  const what = hidden
    ? `Since ${fmtDay(since.slice(0, 10))}. Nobody sees what one person used, cost or answered, ${owner ? 'you included' : 'the owner included'}. ${FEW}`
    : owner
      ? `Nobody sees what one person used, cost or answered, you included. ${FEW} Campaigns that ask only some people pause.`
      : 'Everyone here sees what each person used, cost and answered. The owner can hide it.';
  const few = alone
    ? ' Fewer than two others were at work in the last 30 days: until then you see your own work alone.'
    : '';
  return row(
    owner ? 'Hide names' : 'Names',
    owner
      ? sw(hidden, 'id="names" aria-label="Hide names"')
      : `<span class="pp-state">${hidden ? 'Hidden' : 'Shown'}</span>`,
    `${what}${few}${how ? ` <a class="link" href="${esc(how)}" target="_blank" rel="noopener">How it works</a>` : ''}`,
  );
}
/** The owner hides names, or shows them again: that opens what each person did meanwhile, so it is asked first. */
async function switchNames(hidden) {
  if (
    !hidden &&
    !(await ppConfirm({
      title: 'Show names again?',
      text: 'Everyone here sees what each person did, also while names were hidden. Everyone is told.',
      ok: 'Show names',
      tone: 'primary',
    }))
  )
    return;
  await act(async () => {
    const { paused } = await api('/api/app/names', { hidden });
    toast(
      !hidden
        ? 'Names show again'
        : `Names are hidden${paused ? `, and ${plural(paused, 'campaign')} that ${paused === 1 ? 'asks' : 'ask'} only some people paused` : ''}`,
    );
  })();
}
/** The index was used: the section that comes takes the focus on its heading. */
let SET_FOCUS = false;

/**
 * Settings, one section at a time with an index on the left: your account, what is left of the setup, your machines and
 * routines, the workspace and how people join it, the limits on questions, raw data, and what leaves a machine.
 */
export async function settingsPage(main, section) {
  if (LOCAL)
    return (await localPages()).localSettings(main, {
      icon,
      toast,
      ago,
      themes: THEMES,
      themeOf,
      setTheme,
      reading: () => READING,
    });
  const [w, inv, { people }, mine, start, onb] = await Promise.all([
    api('/api/app/workspace'),
    api('/api/app/invite').catch(() => null),
    api('/api/app/people'),
    api(`/api/app/people/${u(ME.user.id)}`),
    startInfo(),
    import('./onboarding.mjs').catch(() => null),
  ]);
  const steps = start?.steps && onb ? await onb.setupSteps(setupKit(), start.steps) : [];
  const row = (k, v, sub = '', id = '') =>
    `<div class="srow pp-srow"><div class="grow">${id ? `<label class="srow-k" for="${id}">${k}</label>` : `<div class="srow-k">${k}</div>`}${sub ? `<div class="sub">${sub}</div>` : ''}</div>${v}</div>`;
  const sec = ([id, title], inner, { note = '' } = {}) =>
    `<section class="pp-ssec" id="set-${id}" aria-labelledby="set-${id}-h"><div class="pp-ssec-h"><h2 id="set-${id}-h" tabindex="-1">${esc(title)}</h2>${note ? `<span class="faint">${note}</span>` : ''}</div><div class="scard">${inner}</div></section>`;
  const S = Object.fromEntries(PP_SET.map((x) => [x[0], x]));
  // The setup leaves the list once it is done.
  const list = PP_SET.filter(([id]) => id !== 'setup' || steps.some((s) => !s.done));
  const on = list.some(([id]) => id === section) ? section : list[0][0];
  const part = (id, html) => (id === on ? html() : '');
  const nums = (n, cur) =>
    opts(
      Array.from({ length: n }, (_, i) => [i + 1, String(i + 1)]),
      cur,
    );
  const domains = inv?.domains ?? ME.workspace.domains;
  const myDom = inv?.myDomain;
  const domainRows = [...new Set([...domains, ...(myDom ? [myDom] : [])])]
    .map((dm) =>
      row(
        `Anyone at @${esc(dm)} joins`,
        sw(
          domains.includes(dm),
          `data-domain="${esc(dm)}" aria-label="${esc(`Anyone who signs in with @${dm} joins`)}"`,
        ),
      ),
    )
    .join('');
  main.innerHTML = `${headHtml({ path: [{ label: 'Settings' }] })}
    <div class="pp-set">
    <nav class="pp-idx" aria-label="Settings sections">${list.map(([id, title]) => `<a href="#/settings/${id}" data-goto="${id}"${id === on ? ' aria-current="page"' : ''}>${esc(title)}</a>`).join('')}</nav>
    <div class="pp-set-body">
    ${part('account', () =>
      sec(
        S.account,
        `<div class="srow pp-srow">${avatar(ME.user.name, true)}<div class="grow"><div class="srow-k">${esc(ME.user.name)}${ME.user.role === 'owner' ? ' <span class="pp-tag">Owner</span>' : ''}</div>${ME.account.email ? `<div class="sub">${esc(ME.account.email)}</div>` : ''}</div><a class="btn" href="#/person/${u(ME.user.id)}">Your usage</a></div>
      ${row('Theme', `<div class="seg" role="group" aria-label="Theme">${THEMES.map(([v, l]) => `<button type="button" data-theme-set="${v}" class="${themeOf() === v ? 'on' : ''}" aria-pressed="${themeOf() === v}"${v === 'system' ? ' title="Follows your system"' : ''}>${l}</button>`).join('')}</div>`)}
      ${ME.account.signIn === 'link' ? row('Sign in on another browser', '<button type="button" class="btn" id="own-link">Make a link</button>') : ''}
      ${row('This browser', '<button type="button" class="btn" id="logout">Sign out</button>')}`,
      ),
    )}
    ${part('setup', () => sec(S.setup, '<div class="pp-setup" id="steps"></div>', { note: `${steps.filter((s) => s.done).length} of ${steps.length} done` }))}
    ${part('machines', () => sec(S.machines, ppMachinesHtml(mine, people)))}
    ${part('workspace', () =>
      sec(
        S.workspace,
        `${row('Name', `<input id="ws-name" class="pp-in" value="${esc(w.name)}" maxlength="60" autocomplete="off">`, '', 'ws-name')}
      ${domainRows}
      ${row('People and teams', `${noInvite() ? '' : '<button type="button" class="btn" id="invite">Add people</button>'}<a class="btn" href="#/team">Open Team</a>`, `${plural(people.length, 'person', 'people')} · ${plural(ME.teams.length, 'team')}`)}
      ${ME.user.role === 'owner' ? row('Delete workspace', '<button type="button" class="btn" id="ws-delete">Delete</button>', 'With everything in it, for everyone') : ''}`,
      ),
    )}
    ${part('questions', () =>
      sec(
        S.questions,
        `${row(
          'Campaigns ask your agents',
          sw(ME.answers.mine, 'id="my-questions" aria-label="Campaigns ask your agents"'),
          'For all your computers, from your next task on. Others see how many people answer, never who does not.',
        )}
      ${row('Questions per task, at most', `<select id="max-per-task">${nums(ME.limits.maxQuestions, w.maxPerTask)}</select>`, '', 'max-per-task')}
      ${row(
        'Questions per person per day, at most',
        `<select id="daily-cap">${opts(
          [5, 10, 20, 40, 80, 200]
            .concat(w.dailyCap)
            .filter((v, i, a) => a.indexOf(v) === i)
            .sort((a, b) => a - b)
            .map((n) => [n, String(n)]),
          w.dailyCap,
        )}</select>`,
        '',
        'daily-cap',
      )}
      <div class="srow col pp-srow"><div class="pp-intro-h"><label class="srow-k" for="intro">What the agent reads first</label><span class="faint num" id="intro-n"></span><button type="button" class="link" id="intro-reset"${w.custom ? '' : ' hidden'}>Back to the default</button></div><textarea id="intro" maxlength="${w.maxIntro}" rows="4">${esc(w.intro)}</textarea></div>`,
        { note: whoAnswers() },
      ),
    )}
    ${part('data', () =>
      sec(
        S.data,
        `<table class="tbl pp-dl"><thead><tr><th>Data</th><th class="pp-dl-what">What is in it</th><th class="r"><span class="sr-only">Download</span></th></tr></thead><tbody>${rawHere()
          .map(
            ([
              t,
              label,
              about,
            ]) => `<tr><td><b title="${esc(about)}">${esc(label)}</b></td><td class="pp-dl-what faint">${esc(about)}</td>
      <td class="r"><span class="pp-fmts" role="group" aria-label="${esc(`Download ${label}`)}">${[
        ['csv', 'CSV'],
        ['json', 'JSON'],
        ['md', 'MD'],
      ]
        .map(
          ([f, l]) =>
            `<a class="btn small ghost" href="/api/app/export/${t}?format=${f}" download title="${f === 'md' ? 'Markdown, for an agent' : l}">${l}</a>`,
        )
        .join('')}</span></td></tr>`,
          )
          .join('')}</tbody></table>`,
      ),
    )}
    ${part('privacy', () =>
      sec(
        S.privacy,
        `${namesRow(row)}<div class="pp-sblock"><div class="pp-sblock-h"><b>What leaves a machine</b></div><ul class="pp-priv">
      <li>${icon('check', 'goodc')}<span>Agents' answers to your questions</span></li>
      <li>${icon('check', 'goodc')}<span>Counts per task and per day: tokens by model, cost, minutes, sessions, tool calls, errors, skills and MCP servers</span></li>
      <li>${icon('lock')}<span>File and command patterns are matched on the machine: paths and commands stay there</span></li>
      <li>${icon('x', 'bad')}<span>Never prompts, code or transcripts. Secrets and emails are removed from answers.</span></li></ul></div>`,
      ),
    )}
    </div></div>`;
  titled(main, S[on][1]);
  if (on === 'machines')
    ppBindMachines(
      main,
      mine.connections.some((c) => !c.routine && !c.cloud),
    );
  if (on === 'setup') onb.drawSteps($(main, '#steps'), steps, icon);
  if ($(main, '#invite')) $(main, '#invite').onclick = () => invitePeople();
  // From the index the focus goes to the heading of the section that came, never to a control in it.
  $$(main, '[data-goto]').forEach((x) => {
    x.onclick = () => {
      SET_FOCUS = true;
    };
  });
  const nav = $(main, '.pp-idx');
  const cur = $(main, '.pp-idx [aria-current]');
  setTimeout(() => {
    if (SET_FOCUS) $(main, '.pp-ssec h2')?.focus({ preventScroll: true });
    SET_FOCUS = false;
    if (nav.scrollWidth > nav.clientWidth) nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - 16; // a phone: the index scrolls sideways
  });
  $$(main, '[data-theme-set]').forEach((x) =>
    x.addEventListener('click', () => {
      setTheme(x.dataset.themeSet);
      $$(main, '[data-theme-set]').forEach((y) => y.classList.toggle('on', y === x));
    }),
  );
  if ($(main, '#logout')) $(main, '#logout').onclick = signOut;
  if ($(main, '#own-link'))
    $(main, '#own-link').onclick = async () => (await import('./signin-link.mjs')).newLink(ME.user);
  const quiet = (body, done = 'Saved') =>
    api('/api/app/workspace', body).then(
      () => toast(done),
      (e) => {
        toast(e.message, true);
        throw e;
      },
    );
  const name = $(main, '#ws-name');
  let named = w.name;
  if (name)
    name.onkeydown = (e) => {
      if (e.key === 'Enter') name.blur();
      if (e.key === 'Escape') {
        name.value = named;
        name.blur();
      }
    };
  if (name)
    name.onblur = () => {
      const v = name.value.trim();
      if (!v) {
        name.value = named;
        return;
      }
      if (v !== named)
        quiet({ name: v }).then(
          () => {
            named = v;
            ME.workspace.name = v;
            render();
          },
          () => {
            name.value = named;
          },
        );
    };
  if (on === 'questions') {
    $(main, '#my-questions').onclick = act(async () => {
      const { mine } = await api('/api/app/my-questions', { on: !ME.answers.mine });
      toast(mine ? 'Campaigns ask your agents again' : 'No campaign asks your agents');
    });
    $(main, '#max-per-task').onchange = (e) => quiet({ maxPerTask: Number(e.target.value) });
    $(main, '#daily-cap').onchange = (e) => quiet({ dailyCap: Number(e.target.value) });
    const intro = $(main, '#intro');
    const back = $(main, '#intro-reset');
    const count = () => {
      $(main, '#intro-n').textContent = `${intro.value.length} / ${w.maxIntro}`;
    };
    count();
    intro.oninput = count;
    let saved = w.intro;
    // An empty text is the default one: it is put back where one reads it.
    const toDefault = () =>
      quiet({ intro: '' }, 'Back to the default').then(
        () => {
          if (!w.defaultIntro) return render();
          saved = intro.value = w.defaultIntro;
          back.hidden = true;
          count();
        },
        () => {},
      );
    intro.onblur = () => {
      const text = intro.value.trim();
      if (text === saved) return;
      if (!text) {
        toDefault();
        return;
      }
      saved = text;
      quiet({ intro: text }).then(
        () => {
          back.hidden = text === w.defaultIntro;
        },
        () => {},
      );
    };
    back.onclick = toDefault;
  }
  $$(main, '[data-domain]').forEach((x) => {
    x.onclick = act(() => api('/api/app/invite/domain', { domain: x.dataset.domain, on: !x.classList.contains('on') }));
  });
  const names = $(main, '#names');
  if (names) names.onclick = () => switchNames(!namesHidden());
  const drop = $(main, '#ws-delete');
  if (drop)
    drop.onclick = async () =>
      (await import('./forget.mjs')).askToForget({ name: ME.workspace.name, people: people.length });
}
