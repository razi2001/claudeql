// The names of MCP servers: a connector of claude.ai sends only an id, and a person gives it a name.

export function mcpNames(app) {
  const { db } = app;

  /** What the team calls an MCP server. A connector id is noted the first time it shows up, with a few of its tools. */
  function mcpName(ws, raw, tools) {
    if (!/^connector-[0-9a-f]{8}$/.test(raw)) return raw;
    const hint = Array.isArray(tools)
      ? tools
          .filter((t) => typeof t === 'string' && /^[\w.-]{1,60}$/.test(t))
          .slice(0, 4)
          .join(',')
      : null;
    const row = db.get('SELECT name, tools FROM mcp_names WHERE workspace_id = ? AND raw = ?', ws, raw);
    if (!row) db.run('INSERT INTO mcp_names (workspace_id, raw, tools) VALUES (?,?,?)', ws, raw, hint);
    else if (hint && !row.tools)
      db.run('UPDATE mcp_names SET tools = ? WHERE workspace_id = ? AND raw = ?', hint, ws, raw);
    return row?.name ?? raw;
  }

  /** Gives a connector its name, or takes it back. What was counted under the old name moves to the new one. */
  function renameMcp(ws, cur, name) {
    const [old, next] = [cur.name ?? cur.raw, name ?? cur.raw];
    if (old === next) return;
    db.run('UPDATE mcp_names SET name = ? WHERE workspace_id = ? AND raw = ?', name, ws, cur.raw);
    // A server that already has that name keeps its uses: those of the two are added up.
    db.run(
      `INSERT INTO usage_tools (workspace_id, user_id, machine, day, project, kind, name, uses)
      SELECT workspace_id, user_id, machine, day, project, kind, ?, uses FROM usage_tools
      WHERE workspace_id = ? AND kind = 'mcp' AND name = ?
      ON CONFLICT(workspace_id, user_id, machine, day, project, kind, name) DO UPDATE SET uses = uses + excluded.uses`,
      next,
      ws,
      old,
    );
    db.run("DELETE FROM usage_tools WHERE workspace_id = ? AND kind = 'mcp' AND name = ?", ws, old);
    db.run('DELETE FROM mcps_seen WHERE workspace_id = ? AND name = ?', ws, next);
    db.run('UPDATE mcps_seen SET name = ? WHERE workspace_id = ? AND name = ?', next, ws, old);
  }

  /** The names the team gave its connectors, by raw key. */
  const connectorNames = (ws) =>
    Object.fromEntries(
      db
        .all('SELECT raw, name FROM mcp_names WHERE workspace_id = ? AND name IS NOT NULL', ws)
        .map((r) => [r.raw, r.name]),
    );

  return { mcpName, renameMcp, connectorNames };
}
