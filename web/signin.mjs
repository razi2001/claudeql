// Signing in and out: the page with every way in that this server offers (Clerk, a link, or the sign-in for development).
import { esc } from './compare.mjs';
import { app, plural, u, $, toast } from './ui.mjs';
import { icon } from './icons.mjs';
import { START } from './local.mjs';
import { SESSION, api, setME } from './api.mjs';
import { setSHELL_SIG } from './shell.mjs';
import { PAGES, ROUTE, render } from './pages.mjs';
import { EDITS_KEY } from './campaign-form.mjs';

let CLERK = null;
/** One press, and no code to wait for: [Clerk's name of it, its name, its sign]. */
const ONE_PRESS = [
  [
    'oauth_google',
    'Google',
    '<svg class="g" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.96 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3 2.33C4.67 5.16 6.66 3.58 9 3.58z"/></svg>',
  ],
  [
    'oauth_github',
    'GitHub',
    '<svg class="g" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>',
  ],
];
export let SYNCED = false;
export const setSYNCED = (v) => (SYNCED = v);
/** Loads Clerk for this instance once. Sign-in happens on Clerk's own pages: the app shows none of its screens. */
export function clerk(cfg) {
  CLERK ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    // Clerk blocks sign-in from v5 (Core 2) with action_blocked. v6 has no headless build; this page mounts none of Clerk's screens anyway.
    el.src = `https://${cfg.host}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
    el.async = true;
    el.crossOrigin = 'anonymous';
    el.dataset.clerkPublishableKey = cfg.key;
    el.onload = () => window.Clerk.load().then(() => resolve(window.Clerk), reject);
    el.onerror = () => reject(new Error('Sign-in did not load. Check your connection.'));
    document.head.append(el);
  });
  return CLERK.catch((e) => {
    CLERK = null;
    throw e;
  });
}
/** Trades the Clerk sign-in for a session here. Returns { ok } or { needs: 'workspace' | 'invite' }. */
export async function enter(c, extra = {}) {
  const res = await (async () =>
    fetch('/api/auth/clerk', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-claudeql': '1',
        authorization: `Bearer ${await c.session.getToken()}`,
      },
      body: JSON.stringify({
        name: c.user.fullName || c.user.firstName || c.user.username || '',
        email: c.user.primaryEmailAddress?.emailAddress ?? '',
        ...extra,
      }),
    }))().catch(() => {
    throw new Error('Check your connection.');
  }); // the token and the call
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
const JOIN_KEY = 'claudeql-join';
const NEXT_KEY = 'claudeql-next';
const CODE_KEY = 'claudeql-code'; // { email, up, second } while a code is on its way, so a reload is still at that step

/** Clerk wants a second proof of a sign-in: always, or on a device it does not know. */
const SECOND = ['needs_second_factor', 'needs_client_trust'];
const emailCode = (factors) => factors?.find((x) => x.strategy === 'email_code');
/** A sign-up whose code was right, and that is not an account yet. */
const proven = (up) => up?.status === 'missing_requirements' && up.verifications?.emailAddress?.status === 'verified';
/** 48 random bytes as letters and digits: at most 64 of them, and Clerk takes 72. */
const anyPassword = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(48)))).replace(/[^a-zA-Z0-9]/g, '');

export async function renderAuth(state, joinCode) {
  const links = state.signIn === 'link'; // without Clerk: links that sign one person in, once (web/signin-link.mjs)
  // An invite survives the trip to the sign-in page and back. A sign-in link makes no trip, and is not kept.
  if (joinCode && !links) sessionStorage.setItem(JOIN_KEY, joinCode);
  if (!links) joinCode ??= sessionStorage.getItem(JOIN_KEY) ?? undefined;
  // A teammate who came with an invite goes on to connect their own machine (#/welcome); anyone else lands on Home,
  // which sends a workspace with no machine yet to the first run itself.
  // One who asked for a page before signing in gets that page, also after the trip to the sign-in page.
  if (!joinCode && PAGES[ROUTE.page] && !/^#\/(home(\/usage)?|welcome)$/.test(location.hash))
    sessionStorage.setItem(NEXT_KEY, location.hash);
  const next = sessionStorage.getItem(NEXT_KEY) || START;
  const done = (joined = Boolean(joinCode)) => {
    const to = joined && !next.startsWith('#/welcome?') ? '#/welcome' : next;
    sessionStorage.removeItem(JOIN_KEY);
    sessionStorage.removeItem(NEXT_KEY);
    if (location.hash === to) render();
    else location.hash = to;
  };
  // The sign-in page around the card: what ClaudeQL gives, with an example of it (web/onboarding.mjs).
  const onb = await import('./onboarding.mjs');
  const page = (inner, line = 'Your team’s Claude Code, in numbers.') => {
    app.innerHTML = onb.authShell({ inner, line, icon });
    app.querySelector('[autofocus]')?.focus(); // the attribute works once per document
    document.getElementById('dev')?.addEventListener('click', async () => {
      await api('/api/auth/dev-login', {});
      done();
    });
  };
  const dev = state.devLogin
    ? `<button class="btn big${state.clerk ? '' : ' primary'}" id="dev">Dev sign in</button>`
    : '';
  if (links && (joinCode || !dev)) {
    if (joinCode) sessionStorage.removeItem(NEXT_KEY);
    return (await import('./signin-link.mjs')).linkPage({ state, code: joinCode, page, dev, next });
  }
  if (!state.clerk)
    return page(
      `<div class="auth-card"><h1 class="auth-h">Sign in</h1>${dev ? dev : '<div class="err">Sign-in is not set up on this server.</div>'}</div>`,
    );

  let invite = null;
  if (joinCode) invite = await api(`/api/auth/invite/${u(joinCode)}`).catch((e) => ({ error: e.message }));
  if (invite?.error) {
    sessionStorage.removeItem(JOIN_KEY);
    joinCode = undefined;
  }
  const line = invite?.workspace ? `Join ${esc(invite.workspace)}.` : undefined;
  let c;
  try {
    c = await clerk(state.clerk);
  } catch (e) {
    page(
      `<div class="auth-card"><div class="err">${esc(e.message || 'Sign-in did not load. Check your connection.')}</div><button type="button" class="btn primary big" id="retry">Try again</button>${dev}</div>`,
      line,
    );
    document.getElementById('retry').onclick = () => render();
    return;
  }

  const back = location.origin + location.pathname;
  const hosted = () =>
    c.redirectToSignIn({ redirectUrl: back, signInForceRedirectUrl: back, signUpForceRedirectUrl: back });
  // A sign-up Clerk wants more for than a password goes on on Clerk's sign-up page, which picks up the one in progress.
  const hostedUp = () =>
    c.redirectToSignUp({ redirectUrl: back, signInForceRedirectUrl: back, signUpForceRedirectUrl: back });
  // Back from Google or GitHub: Clerk finishes the sign-in, or makes the account, and reloads the page.
  if (new URLSearchParams(location.search).has('sso')) {
    page('<div class="auth-card"><div class="auth-wait"><span class="spin"></span>Signing in</div></div>', line);
    try {
      await c.handleRedirectCallback({
        signInForceRedirectUrl: back,
        signUpForceRedirectUrl: back,
        signInFallbackRedirectUrl: back,
        signUpFallbackRedirectUrl: back,
      });
    } catch {
      /* shown below as signed out */
    }
    history.replaceState(null, '', back + location.hash);
  }
  if (!c.user) {
    // Clerk's own answers carry errors; without them the call did not get through.
    const why = (e) =>
      e?.errors
        ? (e.errors[0]?.longMessage ?? e.errors[0]?.message ?? 'Something went wrong')
        : 'Check your connection.';
    // Offline, clerk-js throws nothing: it gives back the same object, as if nothing was asked.
    const got = async (asked) => {
      const r = await asked;
      if (navigator.onLine === false) throw new Error('offline');
      return r;
    };
    // { r, email }: the finished sign-in or sign-up while the app is not in it yet. Clerk's own object for it may be a new, empty one by then.
    let made = null;
    const waits = (v) => {
      try {
        if (v) sessionStorage.setItem(CODE_KEY, JSON.stringify(v));
        else sessionStorage.removeItem(CODE_KEY);
      } catch {
        /* private mode: the step lasts as long as the page */
      }
    };
    const social = c.__unstable__environment?.userSettings?.social; // what is switched on in Clerk; when it does not say, Google is
    const one = ONE_PRESS.filter(([k]) => (social ? social[k]?.enabled : k === 'oauth_google'));
    const ask = (email = '', err = '') => {
      page(
        `<form class="auth-card" id="email-form">
          <h1 class="auth-h">${invite?.workspace ? `Join ${esc(invite.workspace)}` : 'Sign in or create an account'}</h1>
          ${invite?.error ? `<div class="err">${esc(invite.error)}</div>` : ''}
          ${one.map(([k, name, sign]) => `<button type="button" class="btn big" data-one="${k}">${sign}Continue with ${name}</button>`).join('')}
          ${one.length ? '<div class="auth-or"><span>or</span></div>' : ''}
          <input name="email" type="email" placeholder="you@company.com" aria-label="Email" autocomplete="email" value="${esc(email)}" required${one.length && !email ? '' : ' autofocus'}>
          <button class="btn primary big">Continue with email</button>
          <div class="err" id="ask-err" role="alert">${esc(err)}</div>
          <div id="clerk-captcha"></div>
          ${dev}
        </form>`,
        line,
      );
      const said = document.getElementById('ask-err');
      const f = document.getElementById('email-form');
      f.querySelectorAll('[data-one]').forEach((b) => {
        b.onclick = async () => {
          b.disabled = true;
          try {
            await c.client.signIn.authenticateWithRedirect({
              strategy: b.dataset.one,
              redirectUrl: `${back}?sso=1`,
              redirectUrlComplete: back,
            });
          } catch (e) {
            said.textContent = why(e);
            b.disabled = false;
          }
        };
      });
      f.onsubmit = async (e) => {
        e.preventDefault();
        const address = new FormData(f).get('email').trim();
        const btn = f.querySelector('.btn.primary');
        if (btn.disabled) return;
        btn.disabled = true;
        said.textContent = '';
        try {
          // One field for both: someone Clerk does not know gets an account, with the same code step.
          let up = false;
          if (made?.email.toLowerCase() === address.toLowerCase())
            try {
              return await goOn(made.r, address);
            } catch (y) {
              if (!y?.errors) throw y; // Clerk refuses it: from the start
            }
          made = null;
          try {
            const si = await got(c.client.signIn.create({ identifier: address }));
            const factor = emailCode(si.supportedFirstFactors);
            if (!factor) return hosted();
            await got(si.prepareFirstFactor({ strategy: 'email_code', emailAddressId: factor.emailAddressId }));
          } catch (x) {
            if (x?.errors?.[0]?.code !== 'form_identifier_not_found') throw x;
            up = true;
            // They typed the right code before and stopped half way: no second code for that.
            const half = c.client.signUp;
            if (proven(half) && half.emailAddress?.toLowerCase() === address.toLowerCase())
              try {
                return await goOn(half, address, true);
              } catch (y) {
                if (!y?.errors) throw y; // Clerk no longer has it: from the start
              }
            await got(c.client.signUp.create({ emailAddress: address }));
            await got(c.client.signUp.prepareEmailAddressVerification({ strategy: 'email_code' }));
          }
          waits({ email: address, up });
          code(address, up);
        } catch (x) {
          // A mistyped address or a lost connection is said here. Anything else (Clerk's bot check, a rule we do not know) goes to Clerk's own page, which handles it.
          if (x?.errors && !/^form_(param|identifier)/.test(x.errors[0]?.code ?? '')) return hosted();
          said.textContent = why(x);
          btn.disabled = false;
        }
      };
    };
    /** The code was right: in, or what Clerk still wants. */
    const goOn = async (r, address, up) => {
      // Clerk wants a password for every account, and nobody here ever types one: people come back with a code.
      // So the account gets a random one, which is kept nowhere.
      if (up && proven(r) && !r.unverifiedFields?.length && r.missingFields?.join() === 'password')
        try {
          r = await got(r.update({ password: anyPassword() }));
        } catch (x) {
          // A password refused: on to Clerk's own page. Asked twice, as the first answer got lost: the account is there. Else the button tries again.
          if (!x?.errors) throw x;
          if (!/^form_/.test(x.errors[0]?.code ?? '') && (r = await got(r.reload())).status !== 'complete') throw x;
        }
      if (r.status === 'complete') {
        made = { r, email: address };
        await got(c.setActive({ session: r.createdSessionId }));
        made = null;
        waits(null);
        return render();
      }
      const factor = !up && SECOND.includes(r.status) && emailCode(r.supportedSecondFactors);
      if (factor) {
        await got(r.prepareSecondFactor({ strategy: 'email_code', emailAddressId: factor.emailAddressId }));
        waits({ email: address, up, second: true });
        return code(address, up, true);
      }
      waits(null);
      return up ? hostedUp() : hosted(); // one more step that this page does not know: Clerk's own page knows them all
    };
    const code = (address, up, second = false) => {
      page(
        `<form class="auth-card" id="code-form">
          <h1 class="auth-h">${second ? 'One more code' : 'Check your email'}</h1>
          <div class="faint">${second ? 'A second code was sent to' : 'Code sent to'} ${esc(address)}</div>
          <input name="code" class="auth-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" aria-label="Code" required autofocus>
          <button class="btn primary big">${up ? 'Create account' : 'Sign in'}</button>
          <div class="err" role="alert"></div>
          <div class="faint"><button type="button" class="link" id="again">Send a new code</button> · <button type="button" class="link" id="back">Use another email</button></div>
        </form>`,
        line,
      );
      const f = document.getElementById('code-form');
      const err = f.querySelector('.err');
      document.getElementById('back').onclick = () => {
        waits(null);
        ask(address);
      };
      const again = document.getElementById('again');
      const btn = f.querySelector('.btn.primary');
      let wrong = ''; // the code Clerk just refused: the button does not send it once more
      // Past this code already: only what came after it did not get through.
      const past = () => {
        if (made) return true;
        const at = up ? c.client.signUp : c.client.signIn;
        return at.status === 'complete' || (up ? proven(at) : !second && SECOND.includes(at.status));
      };
      again.onclick = async () => {
        if (again.disabled || btn.disabled) return;
        if (past()) return send();
        again.disabled = true;
        try {
          if (up) await got(c.client.signUp.prepareEmailAddressVerification({ strategy: 'email_code' }));
          else {
            const at = c.client.signIn;
            const { emailAddressId } = emailCode(second ? at.supportedSecondFactors : at.supportedFirstFactors);
            await got(
              at[second ? 'prepareSecondFactor' : 'prepareFirstFactor']({ strategy: 'email_code', emailAddressId }),
            );
          }
          f.code.value = '';
          wrong = '';
          err.textContent = '';
          toast('New code sent');
        } catch (x) {
          err.textContent = why(x);
        }
        again.disabled = false;
        f.code.focus();
      };
      const send = async () => {
        const value = f.code.value.trim();
        if (btn.disabled || again.disabled || (wrong && value === wrong)) return;
        btn.disabled = true;
        err.textContent = '';
        try {
          const at = up ? c.client.signUp : c.client.signIn;
          let r = made?.r ?? at;
          if (!past())
            try {
              r = await got(
                up
                  ? at.attemptEmailAddressVerification({ code: value })
                  : at[second ? 'attemptSecondFactor' : 'attemptFirstFactor']({ strategy: 'email_code', code: value }),
              );
            } catch (x) {
              // The code got through before, and Clerk's answer did not.
              if (x?.errors?.[0]?.code !== 'verification_already_verified') throw x;
              r = await got(at.reload());
            }
          await goOn(r, address, up);
        } catch (x) {
          const no = x?.errors?.[0]?.code;
          if (no === 'form_code_incorrect') wrong = value;
          err.textContent = no === 'verification_expired' ? 'This code is too old. Send a new one.' : why(x);
          btn.disabled = false;
          f.code.select();
        }
      };
      f.onsubmit = (e) => {
        e.preventDefault();
        send();
      };
      f.code.oninput = () => {
        f.code.value = f.code.value.replace(/\D/g, '');
        if (f.code.value.length === 6) send();
      };
    };
    // The page was loaded again while a code is on its way: the same step, when Clerk still has that attempt.
    let on = null;
    try {
      on = JSON.parse(sessionStorage.getItem(CODE_KEY));
    } catch {
      /* the first step */
    }
    const at = on?.up ? c.client?.signUp : c.client?.signIn;
    if (on?.email && (on.up ? proven(at) : !on.second && SECOND.includes(at?.status))) {
      // The code was right, and the page went away before the rest.
      page('<div class="auth-card"><div class="auth-wait"><span class="spin"></span>Signing in</div></div>', line);
      try {
        return await goOn(at, on.email, on.up);
      } catch (e) {
        waits(null);
        return ask(on.email, why(e));
      }
    }
    if (
      on?.email &&
      (on.second ? SECOND : [on.up ? 'missing_requirements' : 'needs_first_factor']).includes(at?.status)
    )
      return code(on.email, on.up, on.second);
    waits(null);
    ask(on?.email);
    return;
  }

  // Signed in with Clerk: find their place here.
  const who = esc(c.user.primaryEmailAddress?.emailAddress ?? c.user.fullName ?? '');
  const other = `<button type="button" class="link" id="other">Use another account</button>`;
  const wire = () => {
    const o = document.getElementById('other');
    if (o)
      o.onclick = async () => {
        await c.signOut();
        render();
      };
  };
  let r;
  try {
    r = await enter(c, joinCode ? { inviteCode: joinCode } : {});
  } catch (e) {
    page(
      `<div class="auth-card"><div class="err">${esc(e.message)}</div><button type="button" class="btn primary big" id="retry">Try again</button><div class="faint">${who} · ${other}</div></div>`,
      line,
    );
    document.getElementById('retry').onclick = () => render();
    return wire();
  }
  if (r.ok) return done();
  if (r.needs === 'invite') {
    page(
      `<div class="auth-card"><div class="auth-label">${who}</div><div class="err">Ask a teammate for an invite link.</div>${other}</div>`,
    );
    return wire();
  }
  const mail = c.user.primaryEmailAddress?.emailAddress ?? '';
  const w = r.needs === 'join' ? r.workspace : null;
  const create = () => {
    const at = onb.companyOf(mail);
    page(`<form class="auth-card" id="create" novalidate>
      <div class="auth-label">New workspace</div>
      <input name="ws" placeholder="Workspace, like Acme engineering" aria-label="Workspace name" maxlength="60" value="${esc(w ? '' : onb.workspaceName(mail, c.user.firstName))}" autofocus>
      <button class="btn primary big">Create workspace</button>
      <div class="err" role="alert"></div>
      <div class="faint">${
        w
          ? `${who} · ${other}<br><button type="button" class="link" id="team">Join ${esc(w.name)} instead</button>`
          : `Is your team here already? <button type="button" class="link" id="other">Sign in with ${at ? 'the address they use' : 'your work address'}</button>`
      }</div>
    </form>`);
    wire();
    const f = document.getElementById('create');
    f.ws.select();
    const shown = Date.now(); // the Enter that ended the code is not a yes to the name filled in here
    if (w) document.getElementById('team').onclick = offer;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $(f, '.btn.primary');
      if (btn.disabled || Date.now() - shown < 600) return;
      const name = f.ws.value.trim();
      $(f, '.err').textContent = name ? '' : 'Give your workspace a name.';
      if (!name) return f.ws.focus();
      btn.disabled = true;
      try {
        const x = await enter(c, { workspaceName: name });
        if (x.ok) return done();
        throw new Error('Ask a teammate for an invite link.');
      } catch (err) {
        $(f, '.err').textContent = err.message;
        btn.disabled = false;
      }
    });
  };
  // Their company is already here, or somebody added them: shown first, and joined only when they say so.
  const offer = () => {
    page(
      `<div class="auth-card">
      <div class="auth-ws"><span class="logo">${esc(w.name.slice(0, 2).toUpperCase())}</span><div><b>${esc(w.name)}</b><span>${r.by ? `${esc(r.by)} added you` : [w.domain ? `@${esc(w.domain)}` : '', w.people ? plural(w.people, 'person', 'people') : ''].filter(Boolean).join(' · ')}</span></div></div>
      <button class="btn primary big" id="joinws">Join ${esc(w.name)}</button>
      <div class="err" id="join-err" role="alert"></div>
      <div class="faint">${who} · ${other}${r.canCreate ? '<br><button type="button" class="link" id="own">New workspace instead</button>' : ''}</div>
    </div>`,
      w.domain ? 'Your team is on ClaudeQL.' : 'You are invited.',
    );
    wire();
    const join = document.getElementById('joinws');
    join.onclick = async () => {
      join.disabled = true;
      document.getElementById('join-err').textContent = '';
      try {
        const x = await enter(c, { join: true });
        if (x.ok) return done(true);
        throw new Error('Could not join. Reload the page.');
      } catch (err) {
        document.getElementById('join-err').textContent = err.message;
        join.disabled = false;
      }
    };
    const own = document.getElementById('own');
    if (own) own.onclick = create;
  };
  return w ? offer() : create();
}

/** What this browser keeps of whoever was in, their drafts, a machine on its way and what they searched: gone when they sign out, and before somebody else reads on. */
export function forgetPerson() {
  const clear = () => {
    try {
      for (const k of [
        NEXT_KEY,
        EDITS_KEY,
        CODE_KEY,
        'cq_new',
        'cq_who',
        ...Object.keys(sessionStorage).filter((x) => x.startsWith('cq_fresh:')),
      ])
        sessionStorage.removeItem(k); // cq_fresh: a token that earlier versions left in this tab
      for (const k of Object.keys(localStorage)) if (k.startsWith('cq_recent')) localStorage.removeItem(k);
    } catch {
      /* storage blocked: nothing was kept */
    }
  };
  clear();
  addEventListener('pagehide', clear); // a page that closes writes its drafts down once more
}

/** Ends the session here and with Clerk, then shows the sign-in page. ask: false when there is nothing left to come back to. */
export async function signOut({ ask = true } = {}) {
  if (
    ask &&
    SESSION.auth?.signIn === 'link' &&
    !SESSION.auth.devLogin &&
    !(await (await import('./signin-link.mjs')).askSignOut())
  )
    return;
  await api('/api/auth/logout', {}).catch(() => {});
  SESSION.auth = SESSION.me = setME(null);
  setSHELL_SIG('');
  forgetPerson();
  const st = await api('/api/auth/state').catch(() => null);
  const c = st?.clerk ? await clerk(st.clerk).catch(() => null) : null;
  if (c?.user) await c.signOut().catch(() => {});
  // The page starts anew: nothing one person read is there for the next.
  history.replaceState(history.state, '', '#/');
  location.reload();
}
