# Decisions

Why the code looks the way it does. To change one of these, open an issue first.

## No dependencies

`package.json` has none: not for the server, the web app, the plugin or the tests. The plugin runs on every developer's machine, next to their code and keys, so a person must be able to read all of it. It also means there is nothing to install and no supply chain to watch.

The price: some small things are written by hand, such as the router in `server/app.mjs`, the MCP server in `plugin/scripts/mcp.mjs` and the charts in `web/chart.mjs`. With Clerk turned on, the browser loads Clerk's own script from Clerk.

## No build step

The browser gets the files in `web/` as they are: JavaScript modules and CSS. What you read is what runs, a change shows after a reload, and the server and the browser share modules such as `web/ql.mjs`.

The price: no TypeScript and no JSX, and many small files to load. The server compresses each one, and `web/index.html` preloads them. Types are described in comments.

## One repository

Claude Code installs the plugin from this repository: `.claude-plugin/marketplace.json` points to `plugin/`. It keeps the whole repository on the computer, so `/claudeql` finds the app there, with no second download and no copy to build.

The price: an install downloads all of it, a few megabytes.

## SQLite, in Node

`node:sqlite` is part of Node, so a server is one process and one file. That is enough for a team: machines send counts, at most every 10 minutes and at each stop.

The price: Node 22.13 or later, one server at a time, and no managed database. The tables and their changes over time are in `server/db.mjs`, which brings an old file up to date when the server starts.

One server does one thing at a time, so it is fair about it: requests take turns by who asks (`server/turns.mjs`), a computer's month of usage waits behind the people who open a page, and an answer that took long is given again to the team for up to a minute (`server/kept.mjs`).

## A link signs in, not a password

On your own server a link that works once signs a person in, and their browser stays signed in. A forgotten password needs an email, and email needs a service with an account. A lost link needs only the owner, who makes a new one. For the owner there is a command on the server.

The price: a link is a key until somebody opens it, so it goes to one person alone, and each browser needs its own. Who wants email or Google instead turns on Clerk.

## The plugin counts, the server adds up

Transcripts stay on the machine. The plugin sends totals, and the server never sees the text behind them. So the server cannot answer "what was this task about?", and it is built not to.

The price: a new figure needs a new plugin version. `SHAPE` in `plugin/scripts/usage.mjs` is the version of what is sent. When it goes up, each machine sends its last 30 days again.

## Days are replaced, not added

A machine sends whole days, and the server replaces what that machine sent for them. A send that is repeated, late or cut off cannot count twice.

## A hook never blocks work

The hook has a deadline, writes a task down before it sends it, and lets Claude stop when anything fails. A missing question is fine; a stuck agent is not.

## Only a person turns a campaign on

A campaign puts questions in other people's agents. An agent can write one, but it starts as a Draft, and changing its questions turns it off.

## No model on the server

ClaudeQL calls no AI service. Buttons that ask Claude open Claude Code with a prompt, and the agent reads the data with the plugin's tools. So the server needs no API key, and it sends your usage and answers to nobody.
