---
name: claudeql
description: Your own agents as a graph, from the history on this computer. No account, nothing sent until you connect a team.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/open.mjs"), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/open.mjs")
---

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/open.mjs"; echo ""`

Answer with the line above, word for word, and nothing else. Use no tool.
If it says that node was not found, answer this instead: ClaudeQL needs Node 22.13 or later. Get it from https://nodejs.org, then open Claude Code again.
