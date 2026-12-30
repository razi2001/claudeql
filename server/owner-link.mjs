// npm run owner-link: a new sign-in link for the owner, for one who is locked out. Whoever can run it can read the database anyway, so
// it opens nothing new. It works while the server runs.
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.mjs';
import { ownerLink, sayLink } from './links.mjs';

const refuse = (why) => {
  console.error(why);
  process.exit(1);
};
if (process.env.CLAUDEQL_CLERK_KEY) refuse('People sign in with Clerk on this server. There are no sign-in links.');
const file = path.resolve(process.env.CLAUDEQL_DB || path.join(import.meta.dirname, '..', 'data', 'claudeql.db'));
// A new database here would give a link that no server knows.
if (!fs.existsSync(file))
  refuse(`There is no database at ${file}. Start ClaudeQL first, or name its database in CLAUDEQL_DB.`);

// The address in the link: as given here, else the one the server last started with.
const given = process.env.CLAUDEQL_ORIGIN ? URL.parse(process.env.CLAUDEQL_ORIGIN) : null;
if (process.env.CLAUDEQL_ORIGIN && !/^https?:$/.test(given?.protocol))
  refuse('CLAUDEQL_ORIGIN must be a whole address, such as https://claudeql.example.com.');

const db = openDb(file);
const { name, link } = ownerLink(
  db,
  given?.origin ?? db.get("SELECT v FROM meta WHERE k = 'origin'")?.v ?? `http://localhost:${process.env.PORT || 4330}`,
);
db.close();
console.log(`${name ? `${name} is signed out everywhere. ` : ''}${sayLink({ name, link })}`);
