// Loaded before the made-up company is written (node --import, server.mjs): its ids are the same every time, so a page that is
// open when the company is made again still finds its people and its campaigns. They guard nothing: the demo has no account to steal.
import crypto from 'node:crypto';
let n = 0;
crypto.randomBytes = (size) => {
  const parts = [];
  for (let have = 0; have < size; have += 32)
    parts.push(
      crypto
        .createHash('sha256')
        .update(`demo ${(n += 1)}`)
        .digest(),
    );
  return Buffer.concat(parts).subarray(0, size);
};
