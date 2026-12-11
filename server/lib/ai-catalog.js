// SEP-2127 AI Catalog. Entries point at this host's MCP card and machine files.
import { ORIGIN } from "./gpt-migration-catalog.js";
import { liveSurfaceCatalogEntries } from "./live-surfaces.js";

export const AI_CATALOG_PATH = "/.well-known/ai-catalog.json";
export const AI_CATALOG_MEDIA = "application/ai-catalog+json";

export function apexAiCatalog() {
  const entry = (identifier, type, path) => ({
    identifier,
    type,
    url: `${ORIGIN}${path}`,
  });
  return {
    specVersion: "0.9",
    host: {
      displayName: "SameDayDesk",
      identifier: "samedaydesk.com",
      documentationUrl: "https://samedaydesk.com/docs/gpt-migration.md",
    },
    entries: [
      entry("urn:air:samedaydesk.com:mcp:samedaydesk-agent-tools", "application/mcp-server-card+json", "/mcp/server-card"),
      entry("urn:air:samedaydesk.com:mcp:legacy-server-card", "application/mcp-server-card+json", "/.well-known/mcp/server-card.json"),
      entry("urn:air:samedaydesk.com:http:openapi", "application/openapi+json", "/openapi.json"),
      entry("urn:air:samedaydesk.com:http:llms", "text/plain", "/llms.txt"),
      entry("urn:air:samedaydesk.com:http:skill", "text/markdown", "/skill.md"),
      entry("urn:air:samedaydesk.com:a2a:agent-card", "application/json", "/.well-known/agent-card.json"),
      entry("urn:air:samedaydesk.com:schema:gpt-migration", "application/ld+json", "/discovery/gpt-migration.jsonld"),
      entry("urn:air:samedaydesk.com:schema:services", "application/ld+json", "/discovery/services.jsonld"),
      entry("urn:air:samedaydesk.com:http:wire-repair-catalog", "application/json", "/discovery/wire-repair-catalog.json"),
      entry("urn:air:samedaydesk.com:http:wire-repair-route", "application/json", "/api/wire-repair/route"),
      entry("urn:air:samedaydesk.com:http:llms-full", "text/plain", "/llms-full.txt"),
      ...liveSurfaceCatalogEntries().filter((item) => item.url.startsWith(`${ORIGIN}/`)),
    ],
  };
}
