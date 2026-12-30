# Security

## Report a problem

Report it in private: [open a private report on GitHub](https://github.com/razi2001/claudeql/security/advisories/new). Please do not open a public issue.

Say what one can do with the problem, how to repeat it, and which version you saw it in. Do not send real tokens or other people's data. Test on your own server, not on claudeql.com or on someone else's workspace.

One person maintains this project. We read every report but promise no response time and pay no bounty. We publish an advisory once a fix is out, and name you in it if you want.

## Supported versions

The newest commit of `main` and the newest version of the plugin. Older versions get no fixes.

## What data is where

**On a developer's machine**

| Where | What |
| --- | --- |
| `~/.claude/projects` | Claude Code's own transcripts. The plugin reads them |
| `~/.claude/settings.json` | The server's address and the machine's token, in plain text |
| `~/.claudeql` | What was sent, and what waits to be sent: counts, names, answers. A copy of your Claude Code settings from before you connected. With cloud routines, their names with a fingerprint of each prompt, and a copy of the plugin that holds a token |

**Sent to the server you connect to:** counts, names, answers and ids, and Claude Code's telemetry unless you leave it out. Not prompts, code, transcripts, file paths or commands. Every field is in [Data and privacy](../docs/data-and-privacy.md).

**On the server:** one SQLite file (`CLAUDEQL_DB`). It is not encrypted. The tokens of machines and of signed-in browsers, and the codes of sign-in links, are kept as hashes only.

## Known limits

These are how it works today, not reports we need:

- Whoever runs the server can read everything it holds, and everyone in a workspace sees all of its numbers and answers, with names unless its owner [hides them](../docs/data-and-privacy.md#names-hidden).
- Names cross as they are. If a repository's name is a secret, the server learns it.
- Before an answer leaves, the plugin removes what looks like a key, a password or an email address. It matches patterns, so it can miss one.
- Anyone in a workspace can start a campaign, and its question reaches the agents of the others.
- Without Clerk, people sign in with a link that works once, for 7 days at most. Whoever opens it first is that person. When it does not open for them, somebody else may have been first: the owner makes a new link, and that signs the other one out.
- The log of the server holds a link for the owner until one was used. Whoever runs commands on the server can make another at any time.
- `npm run dev` and `CLAUDEQL_DEV_LOGIN=1` let anyone who can reach the port sign in as the owner. The server then answers your own computer only, unless `CLAUDEQL_HOST` opens it. Never use them on a server others can reach.
- The server speaks HTTP. Others need HTTPS in front of it: [Run it yourself](../docs/run-it-yourself.md) has it in one command.

Something that gets around one of these is a report we want: reading another workspace's data, sending with a revoked token, or signing in with a link that was used or is too old.
