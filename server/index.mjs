// Starts ClaudeQL. Its settings are environment variables: docs/run-it-yourself.md lists them.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.mjs';
import { clerkFromKey, clerkApi } from './clerk.mjs';
import { isLocal } from './http.mjs';
import { startLink, sayLink } from './links.mjs';

const ROOT = path.join(import.meta.dirname, '..');
/** A setting. One that is there and empty, as in a .env file, is not set. */
const env = (k) => process.env[`CLAUDEQL_${k}`] || undefined;
const dev = process.argv.includes('--dev') || env('DEV_LOGIN') === '1';
const PORT = Number(process.env.PORT || 4330);
/** Says in one sentence why it does not start. Nothing was opened or written yet. */
const refuse = (why) => {
  fs.writeSync(2, `${why}\n`);
  process.exit(1);
};

/** The address people open. Without one, ClaudeQL is for this computer. */
const address = URL.parse(env('ORIGIN') ?? 'http://localhost');
if (!/^https?:$/.test(address?.protocol))
  refuse('CLAUDEQL_ORIGIN must be a whole address, such as https://claudeql.example.com.');
const local = isLocal(address.hostname);
if (dev && !local)
  refuse(
    `The dev sign in lets anybody in as the owner, so it does not go with ${address.origin}. Leave out --dev and CLAUDEQL_DEV_LOGIN, or CLAUDEQL_ORIGIN.`,
  );
// Only this computer is answered, unless the address is one for others (undefined: every interface) or CLAUDEQL_HOST says so, as in a container.
const HOST = env('HOST') ?? (local ? '127.0.0.1' : undefined);

/** A module of your own that answers first, such as a site on another host name: its default export gets the app's handler and gives back the one to use. */
const front = env('FRONT')
  ? (await import(pathToFileURL(path.resolve(ROOT, env('FRONT'))).href)).default
  : (app) => app;

const server = http.createServer();
server.keepAliveTimeout = 65000; // longer than clients and proxies keep idle sockets
server.headersTimeout = 66000;
const noStart = (e) =>
  refuse(
    e.code === 'EADDRINUSE'
      ? `Port ${PORT} is taken. Stop the other one, or set PORT.`
      : `ClaudeQL cannot listen on port ${PORT}: ${e.message}`,
  );
server.once('error', noStart);
// The port comes first: a second start by mistake never opens the database of the first.
server.listen({ port: PORT, host: HOST }, () => {
  server.off('error', noStart);
  const origin = env('ORIGIN') ? address.origin : `http://localhost:${server.address().port}`;
  const app = createApp({
    dbFile: env('DB') ?? path.join(ROOT, 'data', 'claudeql.db'),
    origin,
    apiUrl: env('API_URL') ?? null,
    clerk: clerkFromKey(env('CLERK_KEY')),
    clerkApi: clerkApi(env('CLERK_SECRET')),
    signIn: 'link', // without a key for Clerk
    ownerCommand: env('OWNER_COMMAND') ?? undefined,
    devLogin: dev,
    openSignup: env('OPEN_SIGNUP') === '1',
    invites: env('INVITES') === '1',
    webDir: path.join(ROOT, 'web'),
    pluginDir: env('PLUGIN_SOURCE') ?? (local ? ROOT.replace(/\\/g, '/') : 'razi2001/claudeql'), // nobody else can read a folder of this computer
  });
  server.on('request', front(app.handle));
  const say = [];
  if (dev && !isLocal(HOST)) say.push('Anybody who reaches this port can sign in as the owner.');
  say.push(`ClaudeQL on ${origin}${dev ? ' (dev login on)' : ''}`);
  if (app.signIn === 'link') {
    if (!local && address.protocol === 'http:')
      say.push('This address has no https: others on the network can read what is sent, the sign-in too.');
    app.db.run("INSERT OR REPLACE INTO meta (k, v) VALUES ('origin', ?)", origin); // for owner-link.mjs, which may run without the settings of this server
    const link = dev ? null : startLink(app.db, origin);
    if (link) say.push(sayLink(link));
    if (link && local) say.push('It opens on this computer only. For a team: docs/run-it-yourself.md');
  }
  console.log(say.join('\n')); // at once: a log keeps the link beside its words
});
