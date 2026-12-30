# My team asks me to connect. What do they see of me?

What your agents used and did, with your name. Not what you wrote, and not your code. Your boss sees what everybody sees, and no more.

**They see**

- each day: your cost, your tokens and how many minutes Claude worked
- each session: its project, when it began and ended, how many prompts and tool calls, and how many of those calls failed. The errors are Claude's, not yours
- the names of your projects, skills, routines and MCP servers, your email, and what kind of computer you connected
- what your agent answers when somebody asks it

**They never get** your prompts, Claude's replies, code, file paths, commands or transcripts. But an answer is free text: it can name a file or a customer. A filter takes out what looks like a key, a password or an email address. It can miss one.

**Know this first.** It begins with your last 30 days, from every project on this computer, private ones too. To keep a folder out, [say so before you connect](../plugin/README.md#leave-a-folder-out): nothing of it is sent. And hours show: everybody can see that you worked on a Sunday.

## What it costs you

- **Time:** about a second when a session begins and each time Claude finishes. Nothing [while it works](how-it-works.md#does-it-slow-claude-down).
- **Tokens:** about 600 when a session begins, a cent or two over a long one.
- **Questions:** anybody in your team can ask everybody's agents, and so can you. Your agent answers when it has finished a task, for about 5 cents out of your own limits. At most 3 after a task and 20 a day, unless your team changes that.

## What you can do

| You want | Do this |
| --- | --- |
| To look first, alone | [Install it and type `/claudeql`](../README.md#just-you). You see your own numbers, and nothing is sent |
| No questions | **Settings**, **Questions to agents**: turn off **Campaigns ask your agents**. A campaign is a question to agents. The others see how many people answer, never who does not |
| No name on your numbers | Ask the owner to hide names, best before you connect: **Settings**, **Privacy**. Then nobody sees what another person used or answered, the owner included. A project that only you, or you and one other, work on still gives you away |
| To see an answer before it goes | Claude Code [asks you once](../plugin/README.md#install), the first time an agent answers. To send none, turn questions off |
| To see what is sent | Before: `npm run proof -- --all`, in a copy of this repository, prints every request of a made-up session. After: **Settings**, **Data export** |
| To leave | Run `npx -y github:razi2001/claudeql disconnect` on each computer. The plugin goes, and your settings are as they were. What was sent stays with your team until the owner removes you. Then it is deleted |

Every field, one by one: [Data and privacy](data-and-privacy.md). It begins with [a short part](data-and-privacy.md#for-whoever-has-to-approve-it) for your works council or data protection officer. The plugin updates itself, unless you [pin a version](data-and-privacy.md#read-this-before-you-trust-it).
