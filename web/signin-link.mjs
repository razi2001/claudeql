// Signing in with a link, on a server without Clerk (server/links.mjs): the page a link opens, and the links people make for each other.
import { esc } from './compare.mjs';
import { u, copy, toast, ppConfirm } from './ui.mjs';
import { icon } from './icons.mjs';
import { START } from './local.mjs';
import { api, ME, SESSION } from './api.mjs';
import { render } from './pages.mjs';
import { onPhone } from './onboarding.mjs';
import { namesLine } from './invite.mjs';

/** Into the app. The code leaves the address: it is used, or not needed. */
const go = (to) => {
  history.replaceState(null, '', to);
  return render();
};

/**
 * What a link opens, #/join/<code>, and what one sees who comes without a link. Looking uses nothing up: only the button does, and it says
 * who one becomes. page(inner, line) draws the sign-in page; dev: the quick button of `npm run dev`, or ''; next: the page one asked for.
 */
export async function linkPage({ state, code, page, dev, next }) {
  const at = location.hash;
  const draw = (title, inner) => page(inner, `<span role="heading" aria-level="1">${title}.</span>`);
  const send = (more) => api('/api/auth/link', { code, ...more });
  const none = (why = '') => {
    // Some people keep the link they came with. It is used, and they are in: the app opens.
    if (state.signedIn) return go(START);
    const [title, text, run] = state.canCreateWorkspace
      ? [
          'Open the setup link',
          why ? '' : 'The server printed it, in its terminal or its log.',
          'For a new one, run this on the server:',
        ]
      : [
          'Open your sign-in link',
          'Signed in on another browser? Make a link there, in Settings. If not, ask the owner.',
          'The owner gets one on the server:',
        ];
    return draw(
      esc(why || title),
      `<div class="auth-card">${text ? `<p class="auth-say">${text}</p>` : ''}<p class="auth-say">${run}<code>${esc(state.ownerCommand)}</code></p>${dev}</div>`,
    );
  };
  if (!code) return none();
  let who;
  try {
    who = await send();
  } catch (e) {
    if (e.status === 404) return none(e.message);
    page(
      `<div class="auth-card"><div class="err" role="alert">${esc(e.message)}</div><button type="button" class="btn primary big" id="retry">Try again</button></div>`,
    );
    document.getElementById('retry').onclick = render;
    return;
  }
  if (location.hash !== at) return; // another link was opened meanwhile
  if (who.at)
    return draw(
      'This link opens at another address',
      `<div class="auth-card"><a class="btn primary big" href="${esc(`${who.at}/${at}`)}">Open ${esc(new URL(who.at).host)}</a></div>`,
    );
  if (who.me?.same) return go(START);

  const [name, ws, here] = [who.name, who.workspace, who.me?.name].map((x) => esc(x ?? ''));
  draw(
    who.first ? 'Set up ClaudeQL' : here ? `This link is for ${name}` : who.joined ? `Sign in to ${ws}` : `Join ${ws}`,
    `<form class="auth-card" id="link-form">${
      who.first
        ? `<input name="workspaceName" placeholder="Workspace, like Acme engineering" aria-label="Workspace name" maxlength="60" autocomplete="organization" required autofocus>
      <input name="name" placeholder="Your name" aria-label="Your name" maxlength="40" autocomplete="name" required>
      <button class="btn primary big">Create workspace</button>`
        : here
          ? `<p class="auth-say">You are signed in as ${here}.</p>
      <button type="button" class="btn primary big" id="link-stay" autofocus>Stay signed in as ${here}</button><button class="btn big">Continue as ${name}</button>`
          : // One use, and Claude Code is not on a phone: the browser that needs it most is on the computer.
            !who.joined && onPhone()
            ? `<p class="auth-say">This link works once. Open it on the computer where you use Claude Code.</p>
      <button type="button" class="btn primary big" id="link-copy">${icon('copy')}Copy link</button><button class="btn big">Continue here as ${name}</button>`
            : `<button class="btn primary big" autofocus>Continue as ${name}</button>`
    }<div class="err" role="alert"></div></form>`,
  );

  const f = document.getElementById('link-form');
  const stay = f.querySelector('#link-stay');
  if (stay) stay.onclick = () => go(START);
  const cp = f.querySelector('#link-copy');
  if (cp) cp.onclick = () => copy(location.href, cp);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector('.btn:not([type="button"])');
    if (b.disabled) return;
    b.disabled = true;
    f.querySelector('.err').textContent = '';
    try {
      const { joined } = await send({ accept: true, ...Object.fromEntries(new FormData(f)) });
      go(joined ? next : '#/welcome'); // the first time, everybody connects their Claude Code
    } catch (x) {
      if (x.status === 404) return none(x.message);
      f.querySelector('.err').textContent = x.message;
      b.disabled = false;
    }
  };
}

// ---------- the links people make ----------

function dialog(onclose) {
  const d = document.createElement('dialog');
  d.className = 'ask pp-ask';
  d.setAttribute('aria-labelledby', 'lk-t');
  d.addEventListener('close', () => {
    d.remove();
    onclose?.();
  });
  document.body.append(d);
  return d;
}
/** The link, to copy. x: { name, link, own }: own is for another browser of one's own. again: makes one for somebody else. */
function showLink(d, { name, link, own }, again = null) {
  const here = /^(localhost|127\.|\[::1\])/.test(new URL(link).hostname);
  d.innerHTML = `<h3 id="lk-t">${own ? 'Sign in on another browser' : `A link for ${esc(name)}`}</h3>
    <p class="pp-ask-s">${own ? 'Open this link there. It works once, for 10 minutes.' : `Send it to ${esc(name)} only: whoever opens it is signed in as ${esc(name)}. It works once, for 7 days.`}</p>
    <div class="pp-link"><code class="ellipsis">${esc(link)}</code><button type="button" class="btn small primary" data-copy>${icon('copy')}Copy link</button></div>
    ${here ? '<p class="pp-ask-s">It opens on this computer only. For others, start ClaudeQL with its address in <code>CLAUDEQL_ORIGIN</code>.</p>' : ''}
    <div class="ask-actions">${again ? '<button type="button" class="btn" data-again>Add another</button>' : ''}<button type="button" class="btn" data-x>Done</button></div>`;
  d.querySelector('[data-x]').onclick = () => d.close();
  if (again) d.querySelector('[data-again]').onclick = again;
  const cp = d.querySelector('[data-copy]');
  cp.onclick = () => copy(link, cp);
  if (!d.open) d.showModal();
  cp.focus();
}

/** Add people: a name, then a link for that one person. The dialog stays open for the next one. team: the one they are put in, { id, name }, or null. */
export function inviteByLink(team = null) {
  if (ME.user.role !== 'owner') return toast('Only the owner invites people');
  let made = false;
  const d = dialog(() => {
    if (made) render();
  });
  const ask = () => {
    d.innerHTML = `<form><h3 id="lk-t">Add people to ${esc((team ?? ME.workspace).name)}</h3>
      <p class="pp-ask-s">Write a name: you get a link for that person.</p>
      <input class="pp-ask-in" name="name" maxlength="40" placeholder="Their name" aria-label="Their name" autocomplete="off" required><div class="err" role="alert"></div>${namesLine()}
      <div class="ask-actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Make a link</button></div></form>`;
    const [input, b] = [d.querySelector('input'), d.querySelector('.btn.primary')];
    for (const x of ['[data-x]', '[data-names]'].map((s) => d.querySelector(s))) if (x) x.onclick = () => d.close();
    d.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      b.disabled = true;
      try {
        const x = await api('/api/app/invite/link', { name: input.value });
        made = true;
        if (team) await api(`/api/app/teams/${u(team.id)}/members`, { userId: x.id });
        showLink(d, x, ask);
      } catch (x) {
        d.querySelector('.err').textContent = x.message;
        b.disabled = false;
        input.select();
      }
    };
    if (!d.open) d.showModal();
    input.focus();
  };
  ask();
}

/** A new link: for another browser of one's own, or, from the owner, for anybody. p: { id, name, joined }. */
export async function newLink(p) {
  if (
    p.joined &&
    p.id !== ME.user.id &&
    !(await ppConfirm({
      title: `Make a new link for ${esc(p.name)}?`,
      ok: 'Make a link',
      tone: 'primary',
      text: 'They are signed out everywhere, and the link signs them in again. Their machines stay connected: <a class="link" href="#/team?tab=machines">revoke a lost one</a>.',
    }))
  )
    return;
  try {
    showLink(dialog(), await api(`/api/app/people/${u(p.id)}/link`, {}));
  } catch (e) {
    toast(e.message, true);
  }
}

/** A link is used up, so whoever signs out needs another one: said before. */
export const askSignOut = () =>
  ppConfirm({
    title: 'Sign out?',
    ok: 'Sign out',
    text:
      ME.user.role === 'owner'
        ? `To sign in again you need a new link: run <code>${esc(SESSION.auth.ownerCommand)}</code> on the server.`
        : 'To sign in again you need a new link from the owner.',
  });
