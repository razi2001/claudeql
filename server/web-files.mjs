// The files of the web app: gzipped once, named by their content, sent with the headers every answer has.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fail } from './http.mjs';

export const zips = (req) => /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/.test(String(req.headers['accept-encoding'] ?? ''));

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

/** What the page may load and talk to: this server alone. To sign in with Clerk it needs Clerk's addresses too. */
const policyOf = (clerk) =>
  clerk
    ? [
        "default-src 'self'",
        `script-src 'self' https://${clerk.host} https://*.clerk.com https://challenges.cloudflare.com`,
        'frame-src https://challenges.cloudflare.com',
        `connect-src 'self' https://${clerk.host} https://*.clerk.com https://*.clerk.com:*`,
        "worker-src 'self' blob:",
        "style-src 'self'",
        "img-src 'self' data: https://img.clerk.com",
        "frame-ancestors 'none'",
      ].join('; ')
    : "default-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'";

export function webFiles(app) {
  const { secure, clerk, webDir } = app;
  const policy = policyOf(clerk);

  /** Said with every answer of this server: pages, files and data. */
  const HEADERS = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };

  /** A file of the web app as it is sent: gzipped once, named by its content, read again only when it changed on disk. */
  const sent = new Map();
  function staticFile(file) {
    const { mtimeMs, size } = fs.statSync(file);
    const had = sent.get(file);
    if (had?.mtimeMs === mtimeMs && had.size === size) return had;
    const body = fs.readFileSync(file);
    const text = Boolean(TYPES[path.extname(file)]);
    const f = {
      mtimeMs,
      size,
      body,
      gzip: text ? zlib.gzipSync(body, { level: 9 }) : null,
      etag: `W/"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
    };
    sent.set(file, f);
    return f;
  }

  function serveStatic(req, url, res) {
    let rel = 'index.html';
    try {
      if (url.pathname !== '/') rel = decodeURIComponent(url.pathname).slice(1);
    } catch {
      fail(400, 'Not an address');
    }
    if (rel.includes('\0')) fail(400, 'Not an address');
    let file = path.resolve(webDir, rel);
    if (!file.startsWith(path.resolve(webDir) + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
      file = path.join(webDir, 'index.html');
    const f = staticFile(file);
    const known = String(req.headers['if-none-match'] ?? '')
      .split(',')
      .some((t) => t.trim() === f.etag);
    const zipped = Boolean(f.gzip) && zips(req);
    res.writeHead(known ? 304 : 200, {
      'content-type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8`,
      etag: f.etag,
      vary: 'accept-encoding',
      ...(zipped && !known ? { 'content-encoding': 'gzip' } : {}),
      'content-security-policy': policy,
      'cache-control': 'no-cache',
    });
    res.end(known || req.method === 'HEAD' ? undefined : zipped ? f.gzip : f.body);
  }

  return { HEADERS, serveStatic };
}
