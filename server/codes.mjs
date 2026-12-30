// Codes that work once: in a link that signs somebody in, or in a command that connects a computer. The database keeps only the hash of
// a code, so a copy of it opens nothing. A code says what it is for (its kind): one for a machine never signs anybody in.
import crypto from 'node:crypto';
import { now, hashToken } from './db.mjs';

/** 128 random bits in letters and digits: nobody guesses it, it fits on one line of a terminal, and no chat cuts a sign off its end. */
const make = () => crypto.randomBytes(16).toString('hex');
const hashOf = (code) => (typeof code === 'string' && /^[0-9a-f]{32}$/.test(code) ? hashToken(code) : null);

/**
 * A new code: { code, until }. It works for `lives` milliseconds, for one person or, without a userId, for whoever has it. The unused
 * ones of the same kind and person stop working, so the newest is the only one. keep: they go on until one of them is used.
 */
export function makeCode(db, kind, { userId = null, lives, keep = false }) {
  const code = make();
  const until = new Date(Date.now() + lives).toISOString();
  db.tx(() => {
    if (!keep) db.run('DELETE FROM one_time_codes WHERE kind = ? AND user_id IS ?', kind, userId);
    db.run(
      'INSERT INTO one_time_codes (code_hash, kind, user_id, expires_at) VALUES (?, ?, ?, ?)',
      hashOf(code),
      kind,
      userId,
      until,
    );
  });
  return { code, until };
}

/** Whose code it is, { user_id }, or null when it was used, is too old or never was one. Looking uses nothing up. */
export const lookAt = (db, kind, code) =>
  db.get(
    'SELECT user_id FROM one_time_codes WHERE code_hash = ? AND kind = ? AND expires_at > ?',
    hashOf(code),
    kind,
    now(),
  ) ?? null;

/**
 * Uses a code up, and with it the others of its kind and person. Answers as lookAt does. One statement takes it, so of two people at
 * the same moment only one gets it. Call it first inside db.tx: when what follows fails, the code is not used up.
 */
export function useCode(db, kind, code) {
  const it =
    db.get(
      'DELETE FROM one_time_codes WHERE code_hash = ? AND kind = ? AND expires_at > ? RETURNING user_id',
      hashOf(code),
      kind,
      now(),
    ) ?? null;
  if (it) db.run('DELETE FROM one_time_codes WHERE kind = ? AND user_id IS ?', kind, it.user_id);
  return it;
}
