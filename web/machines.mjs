// The computers of a person: the list in Settings, one more of them, their cloud routines, and what opens Claude Code.
import { removePrompt, cloudSteps } from './routines.mjs';
import { esc } from './compare.mjs';
import { plural, ago, dateLabel, u, $, $$, toast, copy, act, claudeLink, sw, ppConfirm } from './ui.mjs';
import { icon } from './icons.mjs';
import { api, ME, namesHidden } from './api.mjs';
import { render } from './pages.mjs';
import { ppRecent, ppKind, ppSeen } from './people.mjs';

/** What the switch of a computer is, in words: off looks like a computer that does not work. */
export const AGENT_ACCESS =
  'On: Claude on that computer can read everyone’s numbers, and make views and campaigns (agent access). Off: it cannot. Usage and campaign answers come in either way.';
/** One connection as a row: its state, its name and kind, whose it is, agent access for a machine, and Revoke. who: show the person. */
export const ppConnRow = (c, { who = null } = {}) => {
  const s = ppSeen(c);
  const machine = !c.cloud && !c.routine;
  // Another person's machine: only the owner of the workspace changes it.
  const theirs = who && who.id !== ME.user.id;
  const may = !theirs || ME.user.role === 'owner';
  return `<li class="pp-conn" data-conn="${esc(c.id)}"><span class="dot ${s.tone}" aria-hidden="true"></span>
    <span class="pp-conn-t"><b class="ellipsis pp-conn-n">${esc(c.label)}</b><span class="pp-conn-k">${[machine ? '' : esc(ppKind(c)), who ? `<a href="#/person/${u(who.id)}">${esc(who.name)}</a>` : ''].filter(Boolean).join(' · ')}</span></span>
    <span class="pp-conn-s" title="${esc(c.last_used_at ? new Date(c.last_used_at).toLocaleString() : 'No call yet')}">${s.fix && !theirs ? `<a class="link" href="${s.fix}">${esc(s.words)}</a>` : esc(s.words)}</span>
    ${machine && may ? `<label class="pp-conn-a">${sw(Boolean(c.agent), `data-agent="${esc(c.id)}" aria-label="${esc(`Claude can use team data on ${c.label}`)}"`)}<span>Claude can use team data</span></label>` : '<span class="pp-conn-a"></span>'}
    ${may ? `<button type="button" class="btn small ghost pp-revoke" data-revoke="${esc(c.id)}"${c.cloud_copy ? ' data-cloud' : ''}${machine && !theirs ? ' data-mine' : ''} data-name="${esc(theirs ? `${c.label} of ${who.name}` : c.label)}">Revoke</button>` : ''}</li>`;
};
/** Rows of a list, five at once: the rest open under "Show all N". rows: HTML of each <li>. cls: the list's classes. */
export const ppFive = (rows, cls) =>
  `<ul class="${cls}">${rows.slice(0, 5).join('')}</ul>${rows.length > 5 ? `<details class="rk-more"><summary><span class="rk-all">Show all ${rows.length}</span><span class="rk-less">Show fewer</span></summary><ul class="${cls}">${rows.slice(5).join('')}</ul></details>` : ''}`;
/** Revoke asks first; agent access switches at once. Both redraw the page. */
export function ppBindConns(main) {
  $$(main, '[data-revoke]').forEach((b) => {
    b.onclick = async () => {
      const yes = await ppConfirm({
        title: `Revoke ${esc(b.dataset.name)}?`,
        text: `What uses its token stops sending data until it is set up again.${'cloud' in b.dataset ? ' Your cloud routines stop too.' : ''} This cannot be undone.`,
        ok: 'Revoke',
        check: 'mine' in b.dataset ? 'Remove it from this computer, with Claude' : '',
      });
      if (!yes) return;
      try {
        await api(`/api/app/connections/${u(b.dataset.revoke)}/revoke`, {});
        toast('Revoked');
        render();
      } catch (e) {
        toast(e.message, true);
        return;
      }
      if (yes !== 'checked') return;
      const { command } = ME.setup;
      openClaude(claudeLink(removePrompt(command)));
    };
  });
  $$(main, '[data-agent]').forEach((b) => {
    b.onclick = act(() => api(`/api/app/connections/${u(b.dataset.agent)}/agent`, { on: !b.classList.contains('on') }));
  });
}

/** What a page asks while it waits, one at a time: fn every ms while it is on the screen, and at once when one comes back to it. Another page ends it (render). */
let POLL = { id: 0, fn: null };
export function endPoll() {
  clearInterval(POLL.id);
  POLL = { id: 0, fn: null };
}
export function poll(fn, ms) {
  endPoll();
  POLL = {
    fn,
    id: setInterval(() => {
      if (!document.hidden) fn();
    }, ms),
  };
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) POLL.fn?.();
});

/** Opens a claude:// link: the app asks to open, and this page stays where it is. */
export function openClaude(href) {
  const a = document.createElement('a');
  a.href = href;
  a.click();
  return handOver(href);
}
/** On a phone Claude Code may not be there to open, and nothing says so: what it was to be asked is copied too. Answers whether it was. */
export function handOver(href) {
  if (!matchMedia('(pointer: coarse) and (hover: none)').matches) return false;
  const text = new URL(href).searchParams.get('q');
  if (!text || !navigator.clipboard) return false;
  navigator.clipboard.writeText(text).then(
    () => toast('Copied. Paste it in Claude Code on your computer.'),
    () => {},
  );
  return true;
}

/**
 * What Claude is asked, to set up cloud routines: the cloud copy of the plugin, saved to claude.ai, then the routines listed in
 * ClaudeQL. It takes no token: the cloud copy reads this computer's from its settings. Claude changes no routine.
 */
export function cloudPrompt() {
  // The repository the plugin comes from: the one the server names, or ClaudeQL's own. A cloud session cannot read a folder of this computer.
  const src = /^[\w.-]+\/[\w.-]+$/.test(ME.setup.pluginDir ?? '') ? ME.setup.pluginDir : ME.setup.repo;
  return `Set up ClaudeQL for my Claude Code cloud routines, with the token this machine already has. Work quietly: no tables, no ids, no narration.

${cloudSteps(1, src)}

Then reply with one message and nothing else:
- All went well: "Done. Your cloud routines (<their names>) now send their usage to ClaudeQL. See them at ${location.origin}/#/explore/routines"
- I have no cloud routines: "Done. Your cloud sessions now send their usage to ClaudeQL."
- There was no SavePlugin tool: "Cloud routines need a claude.ai login. Sign in to Claude Code with your claude.ai account, then send this again."
- A step failed: say which one in one sentence, and what I can do about it in one more.`;
}

/** A person's routines with their state: cloud ones by their connection, scheduled tasks by the runs a machine sent. */
function routineRows(d) {
  const sent = new Map(d.routines.map((r) => [r.name.toLowerCase(), r]));
  const all = d.connections
    .filter((c) => c.cloud)
    .map((c) => ({
      name: 'Every cloud routine',
      cloud: c.id,
      shared: true,
      runs: 0,
      reached: c.last_used_at,
      since: c.created_at,
    }));
  const cloud = d.connections
    .filter((c) => c.routine)
    .map((c) => {
      const r = sent.get(c.routine.toLowerCase());
      sent.delete(c.routine.toLowerCase());
      return {
        name: c.routine,
        cloud: c.id,
        runs: r?.runs ?? 0,
        lastDay: r?.lastDay,
        reached: c.last_used_at,
        since: c.created_at,
      };
    });
  return [...all, ...cloud, ...[...sent.values()].map((r) => ({ name: r.name, runs: r.runs, lastDay: r.lastDay }))];
}

/** Settings, Machines, for you only: your computers (agent access, Revoke), one more, and your routines. d: /api/app/people/<you>. */
export function ppMachinesHtml(d, people) {
  const machines = d.connections.filter((c) => !c.routine && !c.cloud);
  const routines = routineRows(d);
  const all = people.reduce((a, p) => a + (p.connections || 0), 0);
  const idle = people.filter((p) => p.connections && p.lastSeen && !ppRecent(p.lastSeen)).length;
  const routineRow = (
    r,
  ) => `<li class="pp-conn"><span class="dot ${r.runs ? 'on' : r.reached ? 'idle' : ''}" aria-hidden="true"></span>
    <span class="pp-conn-t"><b class="ellipsis pp-conn-n">${esc(r.name)}</b><span class="pp-conn-k">${r.cloud ? 'Cloud' : 'Scheduled task'}</span></span>
    <span class="pp-conn-s">${esc(r.shared ? (r.reached ? `Seen ${ago(r.reached)}` : `Waiting since ${ago(r.since)}`) : r.runs ? `${plural(r.runs, 'run')} · last ${dateLabel(r.lastDay)}` : r.reached ? `Reached ${ago(r.reached)}, no run yet` : `Waiting since ${ago(r.since)}`)}</span>
    ${r.cloud ? `<span class="pp-conn-a"></span><button type="button" class="btn small ghost pp-revoke" data-revoke="${esc(r.cloud)}" data-name="${esc(r.name)}">Revoke</button>` : ''}</li>`;
  return `<div class="pp-sblock"><div class="pp-sblock-h"><b>Your machines</b><span class="faint num">${machines.length || ''}</span></div>
      ${
        machines.length
          ? ppFive(
              machines.map((c) => ppConnRow(c)),
              'pp-conns',
            )
          : '<ul class="pp-conns"><li class="pp-pad faint">None yet</li></ul>'
      }${machines.length ? `<p class="faint pp-aa">${AGENT_ACCESS}</p>` : ''}
      <div id="connect"><div class="pp-adder">${icon('plus')}<span class="grow">${machines.length ? 'Another computer' : 'This computer'}</span><button type="button" class="btn small${machines.length ? '' : ' primary'}">Connect Claude Code</button></div></div></div>
    <div class="pp-sblock"><div class="pp-sblock-h"><b>Your routines</b><span class="faint num">${routines.length || ''}</span></div>
      ${routines.length ? ppFive(routines.map(routineRow), 'pp-conns') : '<ul class="pp-conns"><li class="pp-pad faint">None yet</li></ul>'}
      <div class="pp-adder">${icon('bot')}<span class="grow">Cloud routines</span><a class="btn small" href="${esc(claudeLink(cloudPrompt()))}">Set up in Claude</a></div></div>
    ${!namesHidden() && ((ME.user.role === 'owner' && all) || all > machines.length) ? `<div class="srow pp-srow"><div class="grow"><div class="srow-k">Everyone's machines</div><div class="sub">${esc(`${plural(all, 'connection')}${idle ? ` · ${plural(idle, 'person', 'people')} quiet 7+ days` : ''}`)}</div></div><a class="btn" href="#/team?tab=machines">See all</a></div>` : ''}`;
}
/** What is said once a computer ran the command, by its state (server/routes/connect.mjs). */
const CONNECTED = {
  done: 'Connected. Its last 30 days are in.',
  none: 'Connected. No session there in the last 30 days.',
  late: 'Connected. Its last 30 days come with its next session.',
};
/** Binds Settings, Machines: the command for a computer, where its button was, then Revoke and agent access. more: this person has one already. */
export function ppBindMachines(main, more) {
  const slot = $(main, '#connect');
  const end = (said) => {
    endPoll();
    if (said) toast(said);
    render();
  };
  $(slot, 'button').onclick = async () => {
    try {
      const { onPhone, connectBox } = await import('./onboarding.mjs');
      if (onPhone()) {
        location.hash = '#/welcome?step=1';
        return;
      } // Claude Code does not run on a phone: that page says where to open it
      const box = document.createElement('div');
      await connectBox(
        box,
        { api, $, icon, copy, claudeLink, poll, openClaude, toast, setup: () => ME.setup, me: () => ME.user },
        {
          more: true,
          leave: { label: 'Cancel', run: () => end() },
          on: (state) => {
            if (CONNECTED[state]) end(CONNECTED[state]);
            else box.innerHTML = '<p class="onb-wait"><span class="spin"></span>Reading its last 30 days</p>';
          },
        },
      );
      slot.innerHTML = `<div class="pp-connect"><p>Run this in a terminal${more ? ' on that computer' : ''}.</p></div>`;
      slot.firstChild.append(box);
      $(box, 'button').focus({ preventScroll: true });
    } catch (e) {
      toast(e.message, true);
    }
  };
  ppBindConns(main);
}
