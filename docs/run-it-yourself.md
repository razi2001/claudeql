# Run it yourself

One Node process and one SQLite file. People sign in with a link that works once, so nobody needs an account anywhere.

## In one minute

| You ask | In short |
| --- | --- |
| What runs on the server? | One process, with [Docker](#for-your-team-on-a-server) 25 or with [Node](#without-docker) 22.13. No npm packages |
| Does anything still go to you, or to Clerk? | No, unless you set up [Clerk](#with-clerk). The laptops send to your server only |
| Where is the data? | In one SQLite file on your server. It is [not encrypted](data-and-privacy.md#where-the-server-keeps-it) |
| What is on the laptops? | A plugin for Claude Code, from GitHub. It updates itself, unless that laptop [names a version](data-and-privacy.md#read-this-before-you-trust-it). The command that connects a laptop comes from GitHub too, and needs Node 18.17 and git |
| How does a laptop find my server? | Your server shows each person one line with its address in it. They paste it into their terminal, once |
| How do people sign in? | With [a link that works once](#signing-in). Or by email or Google, [with Clerk](#with-clerk) |
| Who may do what? | One owner invites and removes people. Everybody sees the same numbers |
| HTTPS? | The server gets its own certificate, or stands [behind your proxy](#behind-your-own-proxy) |
| Backup? | [One command](#backup), while it runs |
| Update? | [`git pull`](#update) and start again. The only way back is the backup |
| And if it is down? | Claude goes on as usual. What was counted waits on each laptop, 14 days at most |
| How do I get rid of it? | [Disconnect](data-and-privacy.md#delete) each laptop, stop the server, delete the file |

## For your team, on a server

You need [Docker](https://docs.docker.com/engine/install/) 25 or later, a domain name that points to the server, and ports 80 and 443 open to the internet.

1. Get the code.

   ```sh
   git clone https://github.com/razi2001/claudeql && cd claudeql
   ```

2. Set the address, with your own domain in it.

   ```sh
   echo CLAUDEQL_ORIGIN=https://claudeql.example.com > .env
   ```

3. Start it. It gets its own certificate.

   ```sh
   docker compose --profile https up --detach
   ```

4. Open the link in its log and name your workspace. You are the owner.

   ```sh
   docker compose logs claudeql
   ```

5. The app shows you how to connect Claude Code. Then open **Team**, press **Add people**, and send each person their own link. It signs them in. A computer that was connected to another ClaudeQL server moves over with the new command.

### Behind your own proxy

Leave out `--profile https` in step 3, and let your proxy send the address on to port 4330 of the same machine. This is also the way for a server the internet cannot reach: step 3 gets no certificate there.

If your company signs its own certificates, set `NODE_EXTRA_CA_CERTS` to its certificate file on each computer that connects. The connect command and Claude Code read it.

### Without Docker

Node 22.13 or later, and a proxy with HTTPS in front of port 4330. Instead of steps 2 to 4, run this and open the link it prints:

```sh
CLAUDEQL_HOST=127.0.0.1 CLAUDEQL_ORIGIN=https://claudeql.example.com npm start
```

With `CLAUDEQL_HOST=127.0.0.1` only this machine reaches the port. Leave it out if the proxy is on another one.

Let your system start it again after a restart, for example with systemd.

### On a platform that builds images

- The file is `docker/Dockerfile`. Its context is the root of the repository.
- Set `CLAUDEQL_ORIGIN`. The port is 4330, or what `PORT` says.
- Put a disk at `/data` that outlives the container, and let the user `node` write there.
- Run one copy, and do not let the platform stop it when idle. Two servers must not share the file.
- `GET /api/auth/state` answers 200 when the server is up.

## On your computer

Node 22.13 or later. No npm packages.

```sh
git clone https://github.com/razi2001/claudeql
```

```sh
npm start --prefix claudeql
```

Open the link it prints. It answers this computer only. With Docker instead of Node, type `docker compose up` in the folder `claudeql`.

If PowerShell on Windows says that running scripts is disabled, type `npm.cmd start --prefix claudeql`.

## Signing in

A link signs in one person, once. Whoever opens it is that person, so send it to them alone.

| A link for | Comes from | Works for |
| --- | --- | --- |
| the first owner | the log of the server, at each start until one was used | 24 hours |
| a teammate | the owner: **Team**, **Add people** | 7 days |
| a teammate who lost a link or a laptop | the owner: **Team**, **Manage**, that person, **New sign-in link**. It signs them out everywhere | 7 days |
| another browser of your own | you: **Settings**, **Make a link** | 10 minutes |
| an owner who is locked out | the command below, on the server. It signs the owner out everywhere | 24 hours |

```sh
npm run owner-link
```

In the container:

```sh
docker compose exec claudeql npm run owner-link
```

- A new link does not disconnect a lost laptop: it goes on sending, and with agent access it reads the workspace. The owner stops it: **Team**, the number **connected**, **Revoke**.
- A browser stays signed in until nobody has used it for 60 days.
- The log holds a link for the owner until one was used. Whoever runs commands on the server can make another at any time.
- When the owner deletes the workspace, the log has a link to make a new one.

## Settings

Environment variables, all optional. With Docker they are lines of the file `.env`: after a change, do step 3 again.

| Variable | Does | Default |
| --- | --- | --- |
| `CLAUDEQL_ORIGIN` | the address people open. With `https://`, the session cookie is sent over HTTPS only | `http://localhost:<PORT>` |
| `PORT` | the port | `4330` |
| `CLAUDEQL_HOST` | the network address the server listens on | `127.0.0.1`, this computer only. With a public `CLAUDEQL_ORIGIN`, and in the container: every one |
| `CLAUDEQL_DB` | the database file | `data/claudeql.db`; in the container `/data/claudeql.db` |
| `CLAUDEQL_PLUGIN_SOURCE` | where the copy of the plugin for [cloud routines](../plugin/README.md#routines) is made from: `owner/repo` on GitHub. On a server for this computer only, the folder Claude Code loads the plugin from. The laptops of a team take it from `razi2001/claudeql` in any case | `razi2001/claudeql`. With `npm start` and no public address: this folder |
| `CLAUDEQL_API_URL` | a second address for agents. That host serves the API only, and the setup uses it | off |
| `CLAUDEQL_FRONT` | a module of yours that answers first, such as a site on another host name. Its default export gets the app's handler and gives back the one to use | off |
| `CLAUDEQL_OWNER_COMMAND` | what the sign-in page tells an owner to run for a new link | `npm run owner-link`; in the container the command above |
| `CLAUDEQL_DEV_LOGIN` | `1`: anyone signs in as the owner, without a link, as with `npm run dev`. Refused with a public address | off |

## With Clerk

[Clerk](https://clerk.com) signs people in with an email address or a Google account, instead of links. Choose it before you invite anybody: it does not know people who came with a link.

1. Make an application there and copy its publishable key (`pk_test_…` or `pk_live_…`).
2. Set `CLAUDEQL_CLERK_KEY` to that key and `CLAUDEQL_ORIGIN` to the address people open. A session made for another address is refused.
3. Start the server and sign in. The first person names the workspace and owns it.

The server checks Clerk's token against its public keys and keeps a session of its own for 14 days.

How the next person gets in:

| You want | Set |
| --- | --- |
| Colleagues with your company's email domain join by themselves | `CLAUDEQL_CLERK_SECRET`, before the owner signs in for the first time. It does not work for public mailboxes such as gmail.com |
| Anyone with a link joins. With the secret, invitations go out by email | `CLAUDEQL_INVITES=1` |
| Every person gets their own workspace | `CLAUDEQL_OPEN_SIGNUP=1` |

With none of them, a second person who signs in is told to ask for an invitation.

## Backup

This makes one complete file while the server runs. The target must not exist yet.

```sh
node -e "new (require('node:sqlite').DatabaseSync)('data/claudeql.db').exec('VACUUM INTO \'backup.db\'')"
```

In the container, two steps:

```sh
docker compose exec claudeql node -e "new (require('node:sqlite').DatabaseSync)('/data/claudeql.db').exec('VACUUM INTO \'/data/backup.db\'')"
```

```sh
docker compose cp claudeql:/data/backup.db .
```

Do not just copy `claudeql.db` from a running server: the newest rows are in `claudeql.db-wal`.

To restore: stop the server, move the three `claudeql.db*` files away, put the backup in place as `claudeql.db`, start.

The file holds your team's usage and answers. Store it as you would store the database.

## Update

Make a backup, then get the new code:

```sh
git pull
```

Start it again, in the container with:

```sh
docker compose --profile https up --detach --build
```

The server adds new tables and columns when it starts. There is no way down: to go back to an older version, restore the backup.

The plugin updates by itself, unless `autoUpdate` is off in the settings of Claude Code. So keep the server up to date too: the newest plugin expects the newest server.
