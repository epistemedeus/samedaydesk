// Late binding so the MCP router can serve /mcp/server-card without importing
// the declaration module (that module already imports the MCP router).
let send = (_req, res) => {
  res.status(404).json({ error: "MCP server card is not mounted" });
};

export function registerMcpServerCard(handler) {
  send = handler;
}

export function mcpServerCardRoute(req, res) {
  return send(req, res);
}
