// Inviting people. There is one dialog, and it says what is true on this server: a company's people sign in with their address, a link
// lets in whoever has it, the owner makes a link for each person (web/signin-link.mjs), or the server is this computer and nobody else
// can open it.
import { esc } from './compare.mjs';
import { ago, copy, toast, ppConfirm } from './ui.mjs';
import { icon } from './icons.mjs';
import { api, ME, noInvite, namesHidden } from './api.mjs';

/** Without Clerk the owner lets each person in, with a link of their own. */
export const byLink = () => ME.account.signIn === 'link';
export const HOW = () => `https://github.com/${ME.setup.repo}/blob/main/docs/run-it-yourself.md`;
/** Said where the server answers this computer only (ME.setup.here). */
export const HERE = 'Your colleagues need an address they can open. This server answers this computer only.';

/** Who gets in, as HTML: the people of the company, or whoever has the link. '' when nobody does yet. */
const ruleOf = ({ domains, link }) =>
  domains.length
    ? `Anyone with an ${domains.map((x) => `<b>@${esc(x)}</b>`).join(' or ')} email can join`
    : link
      ? 'Anyone who has the link can join'
      : '';
/** What the dialog that removes a person says where a company's address lets people in: it lets this one in again. '' elsewhere. */
export const backIn = (domains) =>
  domains.length
    ? ` With an ${domains.map((x) => `<b>@${esc(x)}</b>`).join(' or ')} email they can join again: <a class="link" href="#/settings/workspace">Settings</a> turns that off.`
    : '';
/** One quiet line where people are invited: what the others will see of them, and for the owner the way to change it. HTML. */
export const namesLine = () =>
  `<p class="pp-ask-s pp-names">${
    namesHidden()
      ? 'Names are hidden: nobody sees what one person did.'
      : `Everyone here sees what each person used.${ME.user.role === 'owner' ? ' <a class="link" href="#/settings/privacy" data-names>Hide names</a>' : ''}`
  }</p>`;
/** What is copied: the link, and which address to sign in with when that decides. */
const wordsOf = ({ domains, link }) =>
  `Join ${ME.workspace.name} on ClaudeQL: ${link ?? `${location.origin}/`}${domains.length ? ` (sign in with your ${domains.map((x) => `@${x}`).join(' or ')} email)` : ''}`;

/** The step "Add your team" of the setup (web/onboarding.mjs): what it says and does here, or null for who can let nobody in. */
export async function inviteStep() {
  if (noInvite()) return null;
  if (ME.setup.here) return { sub: 'Needs a server they can reach', go: 'How', href: HOW() };
  const open = (button, sent) => invitePeople(sent);
  if (byLink()) return { sub: 'Each gets a link of their own', run: open };
  const inv = await api('/api/app/invite').catch(() => null);
  if (!inv) return null;
  const sub = ruleOf(inv);
  return sub
    ? {
        sub,
        go: 'Copy link',
        icon: 'copy',
        run: async (button, sent) => {
          if (await copy(wordsOf(inv), button)) sent?.();
        },
      }
    : { run: open };
}

/** Makes a new join link after asking: the one before stops working. Answers it, or null. */
async function newLink() {
  if (
    !(await ppConfirm({
      title: 'Make a new join link?',
      text: 'The link you shared stops working at once. People already in the workspace stay. This cannot be undone.',
      ok: 'Make a new link',
    }))
  )
    return null;
  try {
    return (await api('/api/app/invite/reset', {})).link;
  } catch (e) {
    toast(e.message, true);
    return null;
  }
}

/** Opens the dialog. Where the owner makes a link for each person, that is another one, and it puts them in the team. sent(): the link was copied. */
export async function invitePeople(sent, team = null) {
  if (byLink() && !ME.setup.here) return (await import('./signin-link.mjs')).inviteByLink(team);
  let inv = null;
  if (!ME.setup.here)
    try {
      inv = await api('/api/app/invite');
    } catch (e) {
      return toast(e.message, true);
    }
  const d = document.createElement('dialog');
  d.className = 'ask pp-ask pp-invite';
  d.setAttribute('aria-labelledby', 'iv-t');
  let refused = ''; // why the domain could not be turned on
  const draw = () => {
    const rule = inv && ruleOf(inv);
    const mine = inv && !rule && !refused && inv.myDomain;
    // A link that lets in whoever has it: who came, and a new one, are at hand.
    const open = rule && !inv.domains.length;
    d.innerHTML = `<h3 id="iv-t">Add people to ${esc(ME.workspace.name)}</h3>
      <p class="pp-ask-s">${!inv ? HERE : rule ? `Send them this link. ${rule}.` : refused ? `${esc(refused)}.` : 'Nobody can join at the moment.'}</p>
      ${rule ? `<div class="pp-link"><code class="ellipsis">${esc(inv.link ?? `${location.origin}/`)}</code><button type="button" class="btn small primary" data-copy>${icon('copy')}Copy link</button></div>` : ''}
      ${mine ? `<div class="pp-adder"><span class="grow">Let anyone with an <b>@${esc(mine)}</b> email join</span><button type="button" class="btn small primary" data-domain>Turn on</button></div>` : ''}
      ${
        open && inv.joined.length
          ? `<ul class="pp-came" aria-label="Joined with the link">${inv.joined
              .slice(0, 5)
              .map(
                (p) =>
                  `<li><span class="ellipsis">${esc(p.name)}</span><span class="faint">joined ${esc(ago(p.created_at))}</span></li>`,
              )
              .join('')}</ul>`
          : ''
      }
      ${rule || mine ? namesLine() : ''}
      <div class="ask-actions">${open && ME.user.role === 'owner' ? '<button type="button" class="btn ghost" data-new>New link</button><span class="grow"></span>' : ''}<button type="button" class="btn" data-x>Done</button>${inv ? '' : `<a class="btn primary" href="${esc(HOW())}" target="_blank" rel="noopener">How</a>`}</div>`;
    const on = (what, fn) => {
      const b = d.querySelector(`[data-${what}]`);
      if (b) b.onclick = () => fn(b);
    };
    on('x', () => d.close());
    on('names', () => d.close());
    on('copy', async (b) => {
      if (await copy(wordsOf(inv), b)) sent?.();
    });
    on('new', async () => {
      const link = await newLink();
      if (link) {
        inv.link = link;
        draw();
        d.querySelector('[data-copy]').focus();
      }
    });
    on('domain', async (b) => {
      b.disabled = true;
      try {
        inv.domains = (await api('/api/app/invite/domain', { domain: mine, on: true })).domains;
      } catch (e) {
        refused = e.message.replace(/\.$/, '');
      }
      draw();
      d.querySelector('[data-copy], [data-x]').focus();
    });
  };
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  draw();
  d.showModal();
  d.querySelector('[data-copy], [data-domain], .btn.primary, [data-x]').focus();
  return undefined;
}
