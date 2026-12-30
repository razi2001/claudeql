// Sign-in with Clerk: reads the instance from its publishable key and checks a session token against the instance's public keys.
import crypto from 'node:crypto';

const dec = (s) => Buffer.from(String(s), 'base64url');
const SKEW = 10; // seconds of clock difference that are fine
const KEYS_MS = 60 * 60 * 1000;

/** `pk_test_…` or `pk_live_…` holds the instance's address. Returns { key, host, issuer, jwksUrl }, or null with no key. */
export function clerkFromKey(key) {
  if (!key) return null;
  const m = /^pk_(test|live)_([A-Za-z0-9_\-=+/]+)$/.exec(String(key).trim());
  if (!m) throw new Error('CLAUDEQL_CLERK_KEY is not a Clerk publishable key');
  const host = Buffer.from(m[2], 'base64').toString('utf8').replace(/\$$/, '');
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('CLAUDEQL_CLERK_KEY is not a Clerk publishable key');
  return { key: m[0], host, issuer: `https://${host}`, jwksUrl: `https://${host}/.well-known/jwks.json` };
}

/**
 * Returns verify(token): the claims of a Clerk session token, or an Error thrown.
 * `origins` are the web addresses the token may have been made for. `jwks` skips the fetch (tests).
 */
export function clerkVerifier({ issuer, jwksUrl, jwks = null, origins = [], nowMs = Date.now }) {
  let keys = jwks?.keys ?? null;
  let fetchedAt = 0;
  async function keyFor(kid) {
    const find = () => keys?.find((k) => k.kid === kid);
    if (!jwks && (!find() || nowMs() - fetchedAt > KEYS_MS) && nowMs() - fetchedAt > 5000) {
      const res = await fetch(jwksUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error('Sign-in service is not reachable');
      keys = (await res.json()).keys ?? [];
      fetchedAt = nowMs();
    }
    return find() ?? null;
  }
  return async function verify(token) {
    const parts = String(token ?? '').split('.');
    if (parts.length !== 3) throw new Error('Not signed in');
    let head;
    let claims;
    try {
      head = JSON.parse(dec(parts[0]));
      claims = JSON.parse(dec(parts[1]));
    } catch {
      throw new Error('Not signed in');
    }
    if (head.alg !== 'RS256') throw new Error('Not signed in');
    const jwk = await keyFor(head.kid);
    if (!jwk) throw new Error('Not signed in');
    const ok = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      crypto.createPublicKey({ key: jwk, format: 'jwk' }),
      dec(parts[2]),
    );
    if (!ok) throw new Error('Not signed in');
    const t = nowMs() / 1000;
    if (!(claims.exp > t - SKEW) || (claims.nbf && claims.nbf > t + SKEW))
      throw new Error('Sign-in expired. Reload the page.');
    if (claims.iss !== issuer) throw new Error('Not signed in');
    if (claims.azp && origins.length && !origins.includes(claims.azp)) throw new Error('Signed in on another site');
    if (!claims.sub) throw new Error('Not signed in');
    return claims;
  };
}

/**
 * Clerk's server API, for the three things a session token cannot do: read a person's checked email, send an invitation email, delete a sign-in.
 * Needs the secret key. Returns null without one, and the app then works with invite links only.
 */
export function clerkApi(secret) {
  if (!secret) return null;
  const call = async (method, path, body) => {
    const res = await fetch(`https://api.clerk.com/v1${path}`, {
      method,
      signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok)
      throw Object.assign(
        new Error(data.errors?.[0]?.long_message ?? data.errors?.[0]?.message ?? `Clerk said ${res.status}`),
        { status: res.status },
      );
    return data;
  };
  return {
    /** The person's primary email, if they proved it is theirs. */
    async emailOf(userId) {
      const u = await call('GET', `/users/${encodeURIComponent(userId)}`);
      const e = (u.email_addresses ?? []).find((x) => x.id === u.primary_email_address_id);
      return e && e.verification?.status === 'verified' ? String(e.email_address).toLowerCase() : null;
    },
    /** Deletes a person's sign-in. One that is gone already is fine. */
    forget: (userId) =>
      call('DELETE', `/users/${encodeURIComponent(userId)}`).catch((e) => {
        if (e.status !== 404) throw e;
      }),
    /** Sends Clerk's invitation email. The link in it ends on `redirectUrl`. */
    invite: (email, redirectUrl) =>
      call('POST', '/invitations', {
        email_address: email,
        redirect_url: redirectUrl,
        notify: true,
        ignore_existing: true,
      }),
  };
}
