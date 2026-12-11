import { AI_CATALOG_PATH } from "./ai-catalog.js";
import { GPT_MIGRATION_JSONLD_PATH } from "./gpt-migration-catalog.js";
import { START_GUIDE_PATH } from "./start-guide.js";
import { WIRE_REPAIR_CATALOG_PATH } from "./wire-repair-catalog.js";

export const AGENT_REGISTRATION_PATH = "/.well-known/agent-registration.json";
export const MCP_SERVER_CARD_PATH = "/.well-known/mcp/server-card.json";
export const MCP_CANONICAL_SERVER_CARD_PATH = "/mcp/server-card";
export { AI_CATALOG_PATH, GPT_MIGRATION_JSONLD_PATH, WIRE_REPAIR_CATALOG_PATH };
export const MCP_REGISTRY_ALIAS_PATH = "/.well-known/mcp.json";
export const AUTH_GUIDE_PATHS = Object.freeze(["/AUTH.md", "/auth.md"]);
export const BILLING_GUIDE_PATHS = Object.freeze(["/BILLING.md", "/billing.md"]);
export const MCP_REGISTRY_PATHS = Object.freeze(["/.well-known/mcp/server.json", "/server.json"]);

// Paths whose GET is a machine-declaration fetch. Pulse reuses byPath for the
// count. Keep this list aligned with the apex routes that serve declarations.
export const DECLARATION_FETCH_PATHS = Object.freeze([
  "/openapi.json",
  START_GUIDE_PATH,
  ...AUTH_GUIDE_PATHS,
  ...BILLING_GUIDE_PATHS,
  "/skill.md",
  "/llms.txt",
  "/llms-full.txt",
  "/discovery/live-surfaces.json",
  "/.well-known/x402",
  "/.well-known/api-catalog",
  "/.well-known/agent-card.json",
  AGENT_REGISTRATION_PATH,
  MCP_SERVER_CARD_PATH,
  MCP_CANONICAL_SERVER_CARD_PATH,
  AI_CATALOG_PATH,
  GPT_MIGRATION_JSONLD_PATH,
  WIRE_REPAIR_CATALOG_PATH,
  MCP_REGISTRY_ALIAS_PATH,
  ...MCP_REGISTRY_PATHS,
]);
