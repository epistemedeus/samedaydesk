import { readFileSync } from "node:fs";
import path from "node:path";
import { isUnassessed, publicRoute } from "./privacy.js";
import { githubRepoFromUrl, isMcpSubject, isX402Host } from "./subjects.js";

const ORIGIN = "https://agents.samedaydesk.com";
const HOST = new URL(ORIGIN).hostname;
const PUBLIC_REPO = "epistemedeus/x402-url-extractor";
export const CRAWL_SOURCE = "client/src/data/sellerConformanceCrawl.json";
export const PRESENCE_CATALOG = "fixtures/presence/catalog/x402.json";
export const PRESENCE_MCP = "fixtures/presence/listings/mcp-registry.json+mcp-initialize.json";
const SOURCES = new Set([CRAWL_SOURCE, PRESENCE_CATALOG, PRESENCE_MCP]);

function readJson(file) {
  const body = JSON.parse(readFileSync(file, "utf8"));
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid record file");
  return body;
}

export function publicSource(source) {
  return SOURCES.has(source) ? source : null;
}

export function mcpSubjectKey(subject) {
  if (!isMcpSubject(subject?.org, subject?.repo)) return null;
  return `${subject.org.toLowerCase()}/${subject.repo.toLowerCase()}`;
}

export function x402SubjectKey(subject) {
  return isX402Host(subject?.host) ? subject.host.toLowerCase() : null;
}

export function loadExistingProbeRecords(repoRoot) {
  const records = [];
  const crawl = readJson(path.join(repoRoot, CRAWL_SOURCE));
  const routes = (crawl.routes ?? []).filter((route) => route?.origin === ORIGIN && publicRoute(route.route));
  if (routes.length) {
    records.push({
      kind: "x402",
      subject: { host: HOST },
      checkedAt: crawl.checkedAt,
      source: CRAWL_SOURCE,
      postRoutesUntransmitted: routes.some((route) => route.method === "POST" && route.unpaid402OutputSchemaPresent === false),
      observations: routes.map((route) => ({
        method: route.method,
        route: route.route,
        registryStatus: route.registryStatus ?? "unknown",
        ...(isUnassessed(route) ? { status: "unassessed" } : {}),
        lastVerified: route.lastVerified,
        unpaid402: route.unpaid402,
        openapiPresent: route.openapiPresent,
        unpaid402OutputSchemaPresent: route.unpaid402OutputSchemaPresent,
      })),
      wellKnownPaths: (crawl.sources ?? []).includes(`${ORIGIN}/.well-known/x402`) ? ["/.well-known/x402"] : [],
    });
  }

  const presenceDir = path.join(repoRoot, "fixtures/presence");
  const meta = readJson(path.join(presenceDir, "meta.json"));
  const registry = readJson(path.join(presenceDir, "listings/mcp-registry.json"));
  const initialize = readJson(path.join(presenceDir, "listings/mcp-initialize.json"));
  const server = registry.servers?.[0]?.server;
  const official = registry.servers?.[0]?._meta?.["io.modelcontextprotocol.registry/official"];
  const repo = githubRepoFromUrl(server?.repository?.url);
  const initializeInfo = initialize.result?.serverInfo;
  if (meta.origin === ORIGIN && mcpSubjectKey(repo) === PUBLIC_REPO &&
      server.remotes?.some((remote) => remote.url === `${ORIGIN}/mcp`)) {
    const observations = [{
      id: "mcp-registry-listing",
      method: "GET",
      registryVersion: server.version,
      registrySchema: server.$schema ?? registry.$schema,
      registryStatus: official?.status ?? "unknown",
      publishedAt: official?.publishedAt,
      updatedAt: official?.updatedAt,
    }];
    if (isUnassessed(initialize)) {
      observations.push({ id: "mcp-initialize", method: "unpaid initialize", status: "unassessed" });
    } else if (initialize.jsonrpc === "2.0" && Number.isInteger(initialize.error?.code)) {
      observations.push({ id: "mcp-initialize", method: "unpaid initialize", status: "failed" });
    } else if (initializeInfo?.version && initialize.jsonrpc === "2.0") {
      observations.push({
        id: "mcp-initialize",
        method: "unpaid initialize",
        serverVersion: initializeInfo.version,
        protocolVersion: initialize.result.protocolVersion,
        jsonrpc: initialize.jsonrpc,
      });
    }
    records.push({
      kind: "mcp", subject: { ...repo, host: HOST }, checkedAt: meta.capturedAt,
      source: PRESENCE_MCP, observations,
    });
  }

  if (meta.origin === ORIGIN && typeof meta.files?.["catalog/x402.json"] === "string") {
    const catalog = readJson(path.join(repoRoot, PRESENCE_CATALOG));
    const presencePath = meta.files["catalog/x402.json"].match(/^Origin (\/\.well-known\/x402(?:\.json)?)(?: |$)/)?.[1];
    if (presencePath && Array.isArray(catalog.items)) {
      records.push({
        kind: "x402", subject: { host: HOST }, checkedAt: meta.capturedAt, source: PRESENCE_CATALOG,
        wellKnownPaths: [presencePath],
        observations: [{
          id: "presence-x402-catalog", method: "GET", route: presencePath, registryStatus: "captured",
          x402Version: catalog.x402Version, lastVerified: meta.capturedAt,
        }],
      });
    }
  }

  return records;
}
