# Changelog

What changes for the people who use ClaudeQL, the newest first. The form is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The app and the plugin have the same version.

## [0.24.0] - 2026-12-31

The first public version.

### Added

- **The graph:** what Claude Code cost, by project, skill, MCP server, routine, model and person. A routine or a skill opens with its last runs around it.
- **How it moved:** every cost with its weeks, what it was, and the one thing behind the difference, with the day it began: `nightly-review +$812, every hour since 26 Nov`. The bars have two colors with their names: people, and the routines that run by themselves. Press a week, and the whole app shows it until you go back.
- **Periods:** the last week, 30 days, or 3, 6 and 12 months. Where less is known, the app says since when.
- **What to cut first:** set the price to twice as much, tick what you would stop, run once a day or do on Sonnet, and see what is left.
- **Connect:** one command joins a computer to your team and shows its last 30 days. `disconnect` puts the settings back.
- **Invite:** one link for everybody, or one for each person on your own server.
- **Names hidden:** the owner can hide who used, cost or answered what, from everyone and from themselves. Where only one or two people work on a project, somebody who knows them can still work it out.
- **No questions:** each person can turn questions off for their own agents. The others see how many people answer, never who does not.
- **Leave a folder out:** `exclude <folder>` sends nothing of the sessions that begin there, from then on. Everything is counted unless you ask. Cost is an estimate while a folder is left out.
- **Campaigns:** ask agents a question when they stop, or measure the tasks that match, in one line. Only a person turns one on, and it stops by itself at its goal. Each question says when it is asked, and how often that happened. A change in the answers has a day only when it is more than chance. What many runs said in the same words stands once, with how many times.
- **Sessions:** each run with its cost, tokens, minutes, errors and the skills it used.
- **Context:** a place of its own beside Usage, for what every session loads first, in the company and in each project: what it is made of, what of it is hardly or never used, with one prompt to cut it, the day it grew and by what, and the cuts that worked.
- **Views:** charts and tables you build yourself, or that Claude builds from a sentence.
- **Share:** one click makes a picture of the month, with no names on it until you turn them on.
- **Export:** every table as CSV, JSON or Markdown.
- **Delete:** the owner removes a person or the whole workspace, with everything they sent.
- **The plugin:** sends counts, names and answers. Prompts, code, transcripts, file paths and commands stay on the computer.
- **For yourself:** `/claudeql` shows what your own agents did and cost, and what is worth a look. No account, and nothing leaves the computer until you add your team there and press **Connect**.
- **Your own server:** Node 22.13 or a container, one SQLite file, no dependencies. People sign in with a link that works once, without an account anywhere.
- **A live demo** for your own host: the app with a made-up company, for anybody to look at and nobody to change.

### If you had the plugin before

- It now comes from `razi2001/claudeql`. On a team, run the command in **Settings**, **Machines**: it moves the plugin. For yourself, run `claude plugin marketplace remove claudeql`, then install it again.
- If you run your own server, update it before the plugin.
- On a computer you connect, Claude can read the workspace's numbers and make views and campaigns (agent access) from the start. You turn it off in **Settings**, **Machines**, **Claude can use team data**. Computers that are connected already stay as they are.
- A campaign that has all the answers you asked for turns itself off and is **Done**. **Ask 20 more** on its page goes on.
- Fast mode, and long prompts on Claude Haiku 5.5, now have their real price, in the last 30 days too. So these days can show a higher cost than before.
- The start of the context no longer counts your first prompt, sessions copied from another one, or files that were loaded later. So it can be lower than before. For about a month it is not compared with the days that an older plugin counted.
- A server is rarely used by the sessions that called it, not by its calls.

### Known limits

- It reads Claude Code only: no Codex, no Cursor.
- It shows what was spent. It sets no limit and stops no agent.
- A cost is an estimate at API list prices, unless Claude Code's own cost counter reached the server. On a subscription it is not what you pay.
- It starts with the last 30 days: Claude Code deletes older sessions unless you tell it not to.
