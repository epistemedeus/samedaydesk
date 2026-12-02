import { START_GUIDE_PATH } from "./start-guide.js";

export const MCP_SERVER_CARD_PATH = "/.well-known/mcp/server-card.json";
export const MCP_REGISTRY_PATHS = Object.freeze(["/.well-known/mcp/server.json", "/server.json"]);

// Paths whose GET is a machine-declaration fetch. Pulse reuses byPath for the
// count. Keep this list aligned with the apex routes that serve declarations.
export const DECLARATION_FETCH_PATHS = Object.freeze([
  "/openapi.json",
  START_GUIDE_PATH,
  "/skill.md",
  "/.well-known/api-catalog",
  "/.well-known/agent-card.json",
  MCP_SERVER_CARD_PATH,
  ...MCP_REGISTRY_PATHS,
]);
