// Apex machine declarations. Generated from the mounted MCP inventory and the
// HTTP routes this process actually serves. Paid gateway documents stay on
// agents.samedaydesk.com; canonical links do not establish availability.
import { createHash } from "node:crypto";
import { keccak256 } from "./keccak256.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gatewayAvailability, gatewayGuideBlock } from "./paid-gateway-availability.js";
import { APEX_ORIGIN } from "./apex-agent-card.js";
import { FOR_AGENTS_CRAWLER_HTML } from "../../client/src/data/machineEntry.mjs";
import { QUERY_KEY_CONSUMER } from "./query-key-caller.mjs";
import { publicAcceptedWork, queryKeyDiscovery, queryKeyDiscoveryMarkdown } from "./query-key-discovery.mjs";
import { indexWithStartGuide, offersForApp, START_GUIDE_LINK, START_GUIDE_PATH, startGuideMarkdown, withDiscoveryOffers } from "./start-guide.js";
import { AI_CATALOG_MEDIA, apexAiCatalog } from "./ai-catalog.js";
import {
  AGENT_REGISTRATION_PATH, AI_CATALOG_PATH, AUTH_GUIDE_PATHS, BILLING_GUIDE_PATHS, DECLARATION_FETCH_PATHS,
  GPT_MIGRATION_JSONLD_PATH, MCP_CANONICAL_SERVER_CARD_PATH, MCP_REGISTRY_ALIAS_PATH, MCP_REGISTRY_PATHS, MCP_SERVER_CARD_PATH,
  WIRE_REPAIR_CATALOG_PATH,
} from "./declaration-paths.js";
import {
  GPT_MIGRATION_MEDIA, gptMigrationDocument, gptMigrationJsonLd, gptMigrationMarkdown, gptMigrationSummary,
} from "./gpt-migration-catalog.js";
import { WIRE_REPAIR_MEDIA, wireRepairCatalogDocument } from "./wire-repair-catalog.js";
import {
  BADGE_PATH,
  BATCH_PATH,
  BATCH_TOOL_NAME,
  DIAGNOSE_PATH,
  SERVICES_JSONLD_PATH,
  WIRE_REPAIR_ROUTE_PATH,
  serviceDiscoveryDocument,
  serviceDiscoveryMarkdown,
} from "./service-discovery.js";
import {
  GLAMA_CONNECTOR_URL,
  LIVE_SURFACES_PATH,
  X402_PATH,
  apexSurfaceLinks,
  liveSurfacesMarkdown,
  paidSurfaceLinks,
} from "./live-surfaces.js";
import { registerMcpServerCard } from "./mcp-server-card-route.js";
import { DOCUMENTATION_READINESS_FORMAT, DOCUMENTATION_READINESS_SCHEMA } from "./agent-readiness/documentation.js";
import {
  AGENT_READINESS_RATE_LIMIT_DEFAULT,
  AGENT_READINESS_RATE_WINDOW_MS_DEFAULT,
} from "./agent-readiness/rate-limit.js";
import { publicDeploymentBody } from "./public-readiness-mount.js";
import { buildTaskMarketDelegationPlan } from "./taskmarket.js";
import { parseNetworkInfo } from "./taskmarket-networks.js";
import { SERVER_INFO, SUPPORTED_PROTOCOL_VERSIONS } from "../routes/mcp.js";
import { mcpTools } from "./first-use-usdc.js";
import { MCP_BATCH_MIN, MCP_BATCH_MAX, MCP_BATCH_PROTOCOL_VERSIONS, MCP_BODY_LIMIT, rpcMessageSchema, rpcIdSchema, rpcBatchSchema } from "./mcp-admission.js";

export const PAID_ORIGIN = "https://agents.samedaydesk.com";
const AGENT_REGISTRATION_JSON = readFileSync(new URL("../config/agent-registration.json", import.meta.url), "utf8");
const REGISTRY_JSON = readFileSync(new URL("../../server.json", import.meta.url), "utf8");
const registry = JSON.parse(REGISTRY_JSON);
const SERVER_CARD_MEDIA = "application/mcp-server-card+json";

export function apexMcpServerCard() {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    ...SERVER_INFO,
    title: registry.title,
    description: `${registry.description} Glama connector: ${GLAMA_CONNECTOR_URL}.`,
    websiteUrl: registry.websiteUrl,
    remotes: registry.remotes.map(remote => ({ ...remote, supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS })),
  };
}

const DOCUMENTATION_READINESS_PATH = `/agent-readiness?host=example.com&format=${DOCUMENTATION_READINESS_FORMAT}`;
const DOCUMENTATION_READINESS_RESPONSE = {
  type: "object",
  required: ["schema", "host", "origin", "free", "generatedAt", "checks", "topFixes", "evidence"],
  not: { required: ["score"] },
  properties: {
    schema: { const: DOCUMENTATION_READINESS_SCHEMA },
    host: { type: "string" },
    origin: { type: "string" },
    free: { const: true },
    generatedAt: { type: "string", format: "date-time" },
    checks: { type: "array", items: {
      type: "object", required: ["id", "status", "reason"], properties: {
        id: { type: "string" }, status: { enum: ["pass", "warn", "fail", "unknown"] },
        reason: { type: "string" }, fix: { type: "string" },
      },
    } },
    nextAction: {
      description: "Optional caller-selected read of a same-origin text alternate declared by an over-cap homepage response. The target was not verified or fetched by this check.",
      type: "object",
      additionalProperties: false,
      required: ["kind", "path", "mediaTypeHint", "verified"],
      properties: {
        kind: { const: "read-declared-alternate" },
        path: { type: "string", maxLength: 1024, pattern: "^/(?!/)[^\\s?#\\\\]*$", description: "Resolve this path against the report origin." },
        mediaTypeHint: { enum: ["text/plain", "text/markdown"] },
        verified: { const: false },
      },
    },
    topFixes: { type: "array", items: {
      type: "object", required: ["id", "fix"], properties: { id: { type: "string" }, fix: { type: "string" } },
    } },
    evidence: { type: "array", items: {
      type: "object", required: ["path", "httpStatus", "outcome", "contentType"], properties: {
        path: { type: "string" }, httpStatus: { type: ["integer", "null"] },
        outcome: { type: "string" }, contentType: { type: ["string", "null"] },
      },
    } },
  },
};

// Historical canonical paid documents observed with anonymous GET on 2026-10-04.
// /.well-known/api-catalog on that host was HTTP 404 and is not linked.
// Do not copy route counts, prices, or payment addresses from those bodies.
export const PAID_GATEWAY_LINKS = Object.freeze([
  { rel: "status", href: `${APEX_ORIGIN}/discovery/paid-gateway.json`, type: "application/json", title: "Paid gateway availability" },
  { rel: "service-desc", href: `${PAID_ORIGIN}/openapi.json`, type: "application/json", title: "Paid gateway OpenAPI" },
  { rel: "service-desc", href: `${PAID_ORIGIN}/.well-known/x402`, type: "application/json", title: "Paid gateway x402 manifest" },
  { rel: "service-doc", href: `${PAID_ORIGIN}/llms.txt`, type: "text/plain", title: "Paid gateway llms.txt" },
  { rel: "service-meta", href: `${PAID_ORIGIN}/.well-known/agent-card.json`, type: "application/json", title: "Paid gateway agent card" },
  { rel: "status", href: `${PAID_ORIGIN}/mcp`, type: "application/json", title: "Paid gateway MCP" },
  { rel: "status", href: `${PAID_ORIGIN}/healthz`, type: "application/json", title: "Paid gateway health" },
  { rel: "service-desc", href: `${PAID_ORIGIN}/api/actions`, type: "application/json", title: "Paid gateway action catalog" },
]);

const REGISTERED_LINK_RELS = new Set(["service-desc", "service-doc", "service-meta", "status", "describedby"]);

const TOOL_AUTHORITY = Object.freeze({
  check_ai_readiness: {
    tier: "free",
    executesPayment: false,
    network: "public-url",
    http: "GET /api/tools/ai-readiness?url=",
  },
  check_agent_readiness: {
    tier: "free",
    executesPayment: false,
    network: "public-host",
    http: "GET /agent-readiness?host=&format=json",
    rateLimit: `${AGENT_READINESS_RATE_LIMIT_DEFAULT} per ${AGENT_READINESS_RATE_WINDOW_MS_DEFAULT}ms per client key`,
  },
  generate_complete_fix_pack: {
    tier: "paid-license",
    executesPayment: false,
    network: "public-url",
    note: "Accepts an existing Stripe checkout-session license. This apex call does not create a charge.",
  },
  plan_taskmarket_delegation: {
    tier: "free",
    executesPayment: false,
    network: "taskmarket-read",
    note: "Returns an approval plan. request.executed and official_cli.executed stay false.",
  },
  browse_taskmarket_tasks: {
    tier: "free",
    executesPayment: false,
    network: "taskmarket-read",
  },
  track_taskmarket_task: {
    tier: "free",
    executesPayment: false,
    network: "taskmarket-read",
  },
  project_funnel_evidence: {
    tier: "free",
    executesPayment: false,
    network: "none",
    http: "POST /api/funnel-evidence",
    note: "Projects a caller-supplied packet. This call does not fetch, store, or spend.",
  },
  estimate_wire_repair: {
    tier: "free",
    executesPayment: false,
    network: "none",
    http: "GET /discovery/wire-repair-catalog.json",
    note: "Returns a published repair, a checklist, and the checkout link.",
  },
  preview_gpt_migration_plan: {
    tier: "free",
    executesPayment: false,
    network: "none",
    http: "GET /discovery/gpt-migration.jsonld",
    note: "Returns the migration checklist, the command npx gpt-action-to-mcp, and the 349 USD server.",
  },
  diagnose_endpoint_for_repair: {
    tier: "free",
    executesPayment: false,
    network: "public-url",
    http: "GET /api/wire-repair/diagnose?url=",
    rateLimit: `${AGENT_READINESS_RATE_LIMIT_DEFAULT} per ${AGENT_READINESS_RATE_WINDOW_MS_DEFAULT}ms per client key`,
    note: "Reads one public https URL. HTTP 403 to GPTBot, ClaudeBot, or PerplexityBot is the 149 USD repair. HTTP 401 is the 349 USD server. HTTP 404 or 5xx is the 249 USD front door. An llms.txt larger than 100000 bytes is the 149 USD repair: a compact /llms.txt index under 100 KB, with long docs at /llms-full.txt. HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair. The response includes a badge URL and README markdown.",
  },
  [BATCH_TOOL_NAME]: {
    tier: "free",
    executesPayment: false,
    network: "public-url",
    http: "POST /api/wire-repair/batch-diagnose",
    rateLimit: `${AGENT_READINESS_RATE_LIMIT_DEFAULT} per ${AGENT_READINESS_RATE_WINDOW_MS_DEFAULT}ms per client key`,
    note: "Reads one to five public https URLs. HTTP 403 to GPTBot, ClaudeBot, or PerplexityBot is the 149 USD repair. HTTP 401 is the 349 USD server. HTTP 404 or 5xx is the 249 USD front door. An llms.txt larger than 100000 bytes is the 149 USD repair: a compact /llms.txt index under 100 KB, with long docs at /llms-full.txt. HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair. The checkout is the highest published price.",
  },
});

const PLAN_ARGUMENTS = Object.freeze({
  chain_id: 8453,
  token_address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  request: "Compare the public status pages and list sections that changed",
  deliverable: "A markdown list of changed sections with URLs",
  acceptance_criteria: ["Each item names the section and the URL"],
  reward_usdc: "2",
  max_spend_usdc: "2",
  deadline_hours: 24,
  mode: "bounty",
  tags: ["status-page"],
});

const PLAN_EXAMPLE_NOW = new Date("2026-10-04T00:00:00.000Z");

export function planToolArguments() {
  return structuredClone(PLAN_ARGUMENTS);
}

export function planToolResult(args = PLAN_ARGUMENTS, now = PLAN_EXAMPLE_NOW) {
  // Illustrative declaration only, never runtime metadata or a creation default.
  const metadata = parseNetworkInfo({ result: { data: { chains: [{ chainId: 8453, networkName: "Base", tokenAddress: PLAN_ARGUMENTS.token_address, tokenSymbol: "USDC", paymentProtocol: "x402", paymentMethod: "eip3009" }] } } }, PLAN_EXAMPLE_NOW.toISOString());
  return buildTaskMarketDelegationPlan(args, now, metadata);
}

function jsonRpc(id, method, params) {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

function planCallBody(args = PLAN_ARGUMENTS, id = "plan-1") {
  return jsonRpc(id, "tools/call", { name: "plan_taskmarket_delegation", arguments: args });
}

export function mcpToolDeclarations(tools = mcpTools()) {
  return tools.map((tool) => {
    const authority = TOOL_AUTHORITY[tool.name];
    if (!authority) throw new Error(`No apex authority for MCP tool ${tool.name}`);
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
      annotations: tool.annotations,
      authority,
    };
  });
}

function errorContent(example) {
  return {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorObject" },
      example,
    },
  };
}

function readinessErrorContent(example) {
  return {
    ...errorContent(example),
    "text/html": { schema: { type: "string" }, example: "<!doctype html><html><body>Could not score that host</body></html>" },
  };
}

function jsonContent(schema, example) {
  return {
    "application/json": { schema, example },
  };
}

function operation({ operationId, summary, description, parameters, requestBody, responses, idempotent }) {
  return {
    operationId,
    summary,
    description,
    security: [],
    ...(idempotent === undefined ? {} : { "x-idempotent": idempotent }),
    ...(parameters ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
  };
}

const queryParam = (name, schema, description, required = false) => ({
  name,
  in: "query",
  required,
  description,
  schema,
});

function apexPaths(catalog, skillMarkdown) {
  const planResult = planToolResult();
  const rate = `Defaults to ${AGENT_READINESS_RATE_LIMIT_DEFAULT} calls per ${AGENT_READINESS_RATE_WINDOW_MS_DEFAULT / 1000} seconds per client key (AGENT_READINESS_RATE_LIMIT, AGENT_READINESS_RATE_WINDOW_MS). Client keys use the normalized socket peer by default. AGENT_READINESS_TRUSTED_PROXIES may explicitly list literal proxy IPs/CIDRs; a validated forwarded chain stops at the nearest untrusted hop. Invalid policy or addresses fall back to the peer.`;
  return {
    "/api/health": {
      get: operation({
        operationId: "getHealth",
        summary: "Process health and which optional providers are configured",
        description: "Anonymous liveness. configured booleans report this process only. They do not mean a hosted consumer is enrolled. No credentials.",
        responses: {
          "200": {
            description: "Process is answering.",
            content: jsonContent(
              {
                type: "object",
                required: ["ok", "service", "time", "configured"],
                properties: {
                  ok: { type: "boolean" },
                  service: { const: "samedaydesk" },
                  time: { type: "string" },
                  configured: {
                    type: "object",
                    required: ["supabase", "stripe", "email"],
                    properties: {
                      supabase: { type: "boolean" },
                      stripe: { type: "boolean" },
                      email: { type: "boolean" },
                    },
                  },
                },
              },
              { ok: true, service: "samedaydesk", time: "2026-10-04T00:00:00.000Z", configured: { supabase: false, stripe: false, email: false } },
            ),
          },
        },
      }),
    },
    "/api/funnel-evidence": {
      post: operation({
        operationId: "project_funnel_evidence",
        summary: "Project one declared funnel observation packet",
        description: "Free bounded projection of a caller-supplied packet. Retries are idempotent because nothing is stored. This is not a paginated collection. The call does not fetch input URLs, query customers, or spend.",
        idempotent: true,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                description: "A neomorphic.funnel-decision-request.v1 packet or a neomorphic.live-measurement-input.v1 packet. URLs inside it are not fetched.",
              },
              example: {
                schema: "neomorphic.funnel-decision-request.v1",
                asOf: "2026-10-10T03:42:00.000Z",
                sources: [],
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Typed projection and next action. Not a paginated collection.",
            content: jsonContent(
              {
                type: "object",
                required: ["schema", "evidenceAuthority", "inputFetched", "projection", "nextAction"],
                properties: {
                  schema: { const: "samedaydesk.funnel-evidence.v1" },
                  evidenceAuthority: { const: "caller-declared" },
                  inputFetched: { const: false },
                  hostedAcquisitionVerified: { const: false },
                  recognizedIncomeAtomic: { type: "null" },
                  independentCustomers: { type: "null" },
                  projection: { type: "object" },
                  nextAction: {
                    type: "object",
                    required: ["action", "changes"],
                    properties: {
                      action: { type: "string" },
                      changes: { type: "string" },
                    },
                  },
                },
              },
              {
                schema: "samedaydesk.funnel-evidence.v1",
                evidenceAuthority: "caller-declared",
                inputFetched: false,
                hostedAcquisitionVerified: false,
                recognizedIncomeAtomic: null,
                independentCustomers: null,
                projection: {
                  schema: "neomorphic.funnel-decision.v1",
                  decision: { kind: "measure", reasons: ["a_decision_changing_join_is_missing"] },
                },
                nextAction: {
                  action: "One source-separated discovery, signup, task, delivery, or payment export with explicit task, operation, or stored-event refs and a stated coverage.",
                  changes: "Which stage is observed. Provider observations are optional.",
                },
              },
            ),
          },
          "400": {
            description: "The packet was rejected.",
            content: errorContent({ error: { code: "request_schema" } }),
          },
          "413": {
            description: "The body is over the byte bound.",
            content: errorContent({ error: { code: "oversize" } }),
          },
        },
      }),
    },
    "/api/tools/ai-readiness": {
      get: operation({
        operationId: "check_ai_readiness",
        summary: "Free AI-readiness score for one public website",
        description: "Same check as the MCP tool check_ai_readiness. Fetches the public page, robots.txt, sitemap, and llms.txt. Private, loopback, and link-local hosts are refused with HTTP 400 before a fetch. The checks list is bounded to the fixed checker and is not paginated. No account.",
        parameters: [queryParam("url", { type: "string" }, "Public http(s) website, for example https://example.com", true)],
        responses: {
          "200": {
            description: "Score, grade, and one row per fixed check.",
            content: jsonContent(
              {
                type: "object",
                required: ["url", "score", "grade", "checks"],
                properties: {
                  url: { type: "string" },
                  score: { type: "integer" },
                  grade: { type: "string" },
                  checks: { type: "array", items: { type: "object" } },
                },
              },
              {
                url: "https://example.com/",
                score: 0,
                grade: "F",
                checks: [{ id: "crawlers", label: "AI crawlers", status: "fail", detail: "Illustrative row. Run the call for a live score." }],
                checkedAt: "2026-10-04T00:00:00.000Z",
              },
            ),
          },
          "400": { description: "Missing URL, non-public host, or a host that does not resolve to a public address.", content: errorContent({ error: "That host is not a public address" }) },
          "502": { description: "The public site could not be read.", content: errorContent({ error: "Could not check that site" }) },
        },
      }),
    },
    "/api/tools/llms-txt": {
      get: operation({
        operationId: "generate_llms_txt",
        summary: "Free llms.txt draft from one public site",
        description: "Builds a llms.txt draft from the public sitemap or homepage links. The same SSRF guard as the AI-readiness check refuses private hosts. The page list is capped at 50 and is not paginated. This does not publish the draft.",
        parameters: [queryParam("url", { type: "string" }, "Public http(s) website", true)],
        responses: {
          "200": {
            description: "Draft text plus the page count.",
            content: jsonContent(
              {
                type: "object",
                required: ["origin", "siteName", "count", "llmsTxt"],
                properties: {
                  origin: { type: "string" },
                  siteName: { type: "string" },
                  count: { type: "integer" },
                  llmsTxt: { type: "string" },
                },
              },
              { origin: "https://example.com", siteName: "Example", count: 1, llmsTxt: "# Example\n\n## Pages\n\n- [Home](https://example.com/)\n" },
            ),
          },
          "400": { description: "The URL is missing or not a public host.", content: errorContent({ error: "That host isn't a public website" }) },
          "502": { description: "The public site could not be read.", content: errorContent({ error: "Could not generate llms.txt" }) },
        },
      }),
    },
    "/agent-readiness": {
      get: operation({
        operationId: "check_agent_readiness",
        summary: "Free agent-readiness score or documentation discovery report",
        description: `Use format=json for the existing score, format=${DOCUMENTATION_READINESS_FORMAT} for an unscored public homepage, sitemap and llms.txt report, or format=fix-pack for Markdown. Omit format for HTML. ${rate} The named formats require a public host; missing host is HTTP 400. No account or payment is required. The bounded checks do not call tools on the target.`,
        parameters: [
          queryParam("host", { type: "string" }, "Public host, for example example.com"),
          queryParam("format", { type: "string", enum: ["json", "fix-pack", DOCUMENTATION_READINESS_FORMAT] }, "json for a score, documentation for unscored discovery, fix-pack for Markdown. Omit for HTML."),
          queryParam("require_mcp", { type: "string", enum: ["1"] }, "With format=json, return HTTP 422 if MCP initialize fails."),
        ],
        responses: {
          "200": {
            description: "JSON score or documentation report as selected by format. Other representations are the HTML view and Markdown fix pack.",
            content: {
              "application/json": {
                schema: { oneOf: [{
                  type: "object",
                  required: ["host", "score", "checks"],
                  not: { required: ["schema"], properties: { schema: { const: DOCUMENTATION_READINESS_SCHEMA } } },
                  properties: {
                    host: { type: "string" },
                    score: { type: "number" },
                    checks: { type: "array", items: { type: "object" } },
                    topFixes: { type: "array", items: { type: "object" } },
                  },
                }, DOCUMENTATION_READINESS_RESPONSE] },
                examples: {
                  score: { value: { host: "example.com", score: 0, free: true, checks: [], topFixes: [] } },
                  documentation: { value: {
                    schema: DOCUMENTATION_READINESS_SCHEMA, host: "example.com", origin: "https://example.com",
                    free: true, generatedAt: "2026-11-08T00:00:00Z", checks: [], topFixes: [], evidence: [],
                  } },
                },
              },
              "text/html": { schema: { type: "string" }, example: "<!doctype html><html><body>Agent readiness checker</body></html>" },
              "text/markdown": { schema: { type: "string" }, example: "# Agent readiness fix pack\n\nHost: example.com\n" },
            },
          },
          "400": { description: "Missing or rejected public host. The json, documentation and fix-pack modes return a JSON error; the HTML view returns HTML.", content: readinessErrorContent({ error: "Provide a host, for example example.com" }) },
          "422": {
            description: "The requested MCP initialize check failed. Returned only for format=json with require_mcp=1.",
            content: { "application/problem+json": { schema: {
              type: "object", required: ["type", "title", "status", "detail", "help"],
              properties: { type: { type: "string" }, title: { type: "string" }, status: { const: 422 },
                detail: { type: "string" }, help: { type: "object" } },
            } } },
          },
          "429": {
            description: "Client key exceeded the agent-readiness rate limit. Retry-After is set.",
            headers: { "Retry-After": { schema: { type: "string" } } },
            content: readinessErrorContent({ error: "Too many checks from this client. Retry in 1s." }),
          },
          "502": { description: "The host could not be probed.", content: readinessErrorContent({ error: "Could not probe that host" }) },
        },
      }),
    },
    "/mcp": {
      get: operation({
        operationId: "describeMcpEndpoint",
        summary: "Plain-text description of the apex MCP server",
        description: "Anonymous setup text. A cs query shows a buyer their already-issued license code and is not a machine tool call. Protocol calls use POST.",
        responses: {
          "200": {
            description: "Endpoint instructions.",
            content: {
              "text/plain": {
                schema: { type: "string" },
                example: "samedaydesk agent tools MCP server (Streamable HTTP).\n",
              },
            },
          },
        },
      }),
      post: operation({
        operationId: "mcpJsonRpc",
        summary: "MCP JSON-RPC for the apex tool inventory",
        description: `Streamable HTTP body. Supported MCP-Protocol-Version values: ${SUPPORTED_PROTOCOL_VERSIONS.join(", ")}. initialize negotiates the body protocolVersion and echoes a supported one, otherwise ${SUPPORTED_PROTOCOL_VERSIONS[0]}. Only a valid singleton initialize is exempt from the unsupported-header HTTP 400 gate. A missing header stays accepted using the inherited March-2025 compatibility path. Headers 2025-06-18 and 2025-11-25 require one message per POST. Compatibility batches of ${MCP_BATCH_MIN}..${MCP_BATCH_MAX} entries are accepted without a header or with ${MCP_BATCH_PROTOCOL_VERSIONS.join(" or ")}; the 2024 path is an SDS extension, not deprecated HTTP+SSE. Valid calls in mixed compatibility batches execute even if another entry is invalid. Requests use string/integer IDs; notifications omit ID and never receive results, including unknown methods and tool errors. Accepted responses are no-ops with HTTP 202. Invalid envelopes return -32600, invalid parameters -32602, unknown methods -32601, and malformed JSON -32700. Supplied tool argument types are checked before execution; missing tool fields retain useful isError results. tools/list returns one bounded tool array for this server, not a paginated collection. Repeating a read or plan_taskmarket_delegation is not a purchase: that plan keeps request.executed false and does not accept an Idempotency-Key because it does not create or fund a task. generate_complete_fix_pack does not charge; it only accepts an existing license. Unknown tool names return JSON-RPC error -32602.`,
        idempotent: false,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { anyOf: [
                { $ref: "#/components/schemas/JsonRpcRequest" },
                rpcBatchSchema({ anyOf: [{ $ref: "#/components/schemas/JsonRpcRequest" }, { $ref: "#/components/schemas/JsonRpcClientResponse" }] }),
                { $ref: "#/components/schemas/JsonRpcClientResponse" },
              ] },
              example: planCallBody(),
            },
          },
        },
        responses: {
          "200": {
            description: "JSON-RPC result, or a JSON-RPC error object for an unknown tool or a bad request body that still parsed.",
            content: jsonContent(
              { anyOf: [
                { $ref: "#/components/schemas/JsonRpcSuccess" },
                { $ref: "#/components/schemas/JsonRpcError" },
                rpcBatchSchema({ anyOf: [
                  { $ref: "#/components/schemas/JsonRpcSuccess" },
                  { $ref: "#/components/schemas/JsonRpcError" },
                ] }),
              ] },
              { jsonrpc: "2.0", id: "plan-1", result: { content: [{ type: "text", text: "TaskMarket plan" }], structuredContent: planResult } },
            ),
          },
          "202": { description: "Accepted notifications or responses only; no body." },
          "400": {
            description: "Unsupported protocol header (-32000), invalid envelope or rejected compatibility batch (-32600), or malformed JSON (-32700). No tool executes for these transport failures.",
            content: {
              ...jsonContent(
                { $ref: "#/components/schemas/JsonRpcError" },
                { jsonrpc: "2.0", id: null, error: { code: -32000, message: `Bad Request: Unsupported protocol version: 1999-01-01 (supported versions: ${SUPPORTED_PROTOCOL_VERSIONS.join(", ")})` } },
              ),
            },
          },
          "413": { description: `MCP parser rejects a body larger than ${MCP_BODY_LIMIT} before execution.`, content: jsonContent({ $ref: "#/components/schemas/JsonRpcError" }, { jsonrpc: "2.0", id: null, error: { code: -32000, message: `Request body exceeds ${MCP_BODY_LIMIT}. Next: send one JSON-RPC body at or below ${MCP_BODY_LIMIT}. Do not retry with a payment header.` } }) },
          "415": { description: "Unsupported JSON charset or content encoding.", content: jsonContent({ $ref: "#/components/schemas/JsonRpcError" }, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Invalid request body. Next: send Content-Type application/json with one JSON-RPC 2.0 object. Do not send a payment header." } }) },
        },
      }),
    },
    "/.well-known/agent-card.json": {
      get: operation({
        operationId: "getAgentCard",
        summary: "SameDayDesk A2A discovery card",
        description: "The A2A 1.0 interface uses the gateway's mounted HTTP+JSON transport. Apex MCP tools are listed separately in the x-mcp-skills extension. The bounded interfaces and skills belong to one card, not a paginated collection.",
        responses: {
          "200": {
            description: "Agent card JSON.",
            content: jsonContent(
              { type: "object", required: ["name", "skills", "supportedInterfaces"], properties: { name: { type: "string" }, skills: { type: "array", items: { type: "object" } }, supportedInterfaces: { type: "array", minItems: 1, items: { type: "object" } } } },
              { name: "SameDayDesk", skills: [{ id: "discover-x402-paid-actions" }], supportedInterfaces: [{ protocolBinding: "HTTP+JSON", protocolVersion: "1.0", url: `${PAID_ORIGIN}/a2a` }] },
            ),
          },
          "503": { description: "The gateway lacks a current callable declaration." },
        },
      }),
    },
    "/.well-known/mcp-registry-auth": {
      get: operation({
        operationId: "getMcpRegistryAuth",
        summary: "Domain proof for the MCP registry namespace",
        description: "Plain-text registry challenge. Not a tool and not a paid manifest.",
        responses: {
          "200": {
            description: "Registry auth line.",
            content: { "text/plain": { schema: { type: "string" }, example: "v=MCPv1; k=ed25519; p=j1v9MjBVY0nqrVTwoNqXomOhEAisPObP5Fnq+J7Zc88=" } },
          },
        },
      }),
    },
    [MCP_SERVER_CARD_PATH]: {
      get: operation({
        operationId: "getMcpServerCard",
        summary: "Apex MCP server card",
        description: "One descriptor with the mounted Streamable HTTP remote and its supported protocol versions, not a paginated collection.",
        responses: { "200": { description: "MCP server card.",
          content: { [SERVER_CARD_MEDIA]: { schema: { type: "object" }, example: apexMcpServerCard() } } } },
      }),
    },
    [MCP_CANONICAL_SERVER_CARD_PATH]: {
      get: operation({
        operationId: "getCanonicalMcpServerCard",
        summary: "Canonical MCP server card",
        description: "SEP-2127 server card for the apex MCP endpoint. The JSON body matches the legacy server card.",
        responses: { "200": { description: "MCP server card.",
          content: { [SERVER_CARD_MEDIA]: { schema: { type: "object" }, example: apexMcpServerCard() } } } },
      }),
    },
    [AI_CATALOG_PATH]: {
      get: operation({
        operationId: "getAiCatalog",
        summary: "SEP-2127 AI catalog",
        description: "Lists the apex MCP server card and the machine files on this host.",
        responses: { "200": { description: "AI catalog.",
          content: { [AI_CATALOG_MEDIA]: { schema: { type: "object", required: ["specVersion", "entries"] }, example: apexAiCatalog() } } } },
      }),
    },
    [GPT_MIGRATION_JSONLD_PATH]: {
      get: operation({
        operationId: "getGptMigrationJsonLd",
        summary: "Custom GPT action replacement offers",
        description: gptMigrationSummary(),
        responses: { "200": { description: "Schema.org Service and Offer data.",
          content: { [GPT_MIGRATION_MEDIA]: { schema: { type: "object" }, example: gptMigrationJsonLd() } } } },
      }),
    },
    [WIRE_REPAIR_CATALOG_PATH]: {
      get: operation({
        operationId: "getWireRepairCatalog",
        summary: "Wire repair prices and proof checks",
        description: "Maps wire failures and Custom GPT migration warnings to the published SameDayDesk repairs.",
        responses: { "200": { description: "Wire repair catalog.",
          content: { [WIRE_REPAIR_MEDIA]: { schema: { type: "object" }, example: wireRepairCatalogDocument() } } } },
      }),
    },
    [SERVICES_JSONLD_PATH]: {
      get: operation({
        operationId: "getServiceDiscovery",
        summary: "Published SameDayDesk repairs and prices",
        description: "The six repairs, the price of each, and the checkout link.",
        responses: { "200": { description: "Service list.",
          content: { "application/ld+json": { schema: { type: "object" }, example: serviceDiscoveryDocument() } } } },
      }),
    },
    [WIRE_REPAIR_ROUTE_PATH]: {
      get: operation({
        operationId: "getWireRepairRoute",
        summary: "Wire failure mapped to a published repair",
        description: "Read the published repair, its price, and the checkout link for a wire failure.",
        responses: { "200": { description: "Wire repair route.",
          content: { "application/json": { schema: { type: "object" }, example: { name: "SameDayDesk", route: "https://samedaydesk.com/api/wire-repair/route" } } } } },
      }),
    },
    [DIAGNOSE_PATH]: {
      get: operation({
        operationId: "diagnoseEndpointForRepair",
        summary: "Score one public URL and name the repair",
        description: "Read one public https URL. Returns the wire score, the letter, each check that needs a repair, the checkout link, and a badge for a README. HTTP 403 to GPTBot, ClaudeBot, or PerplexityBot is the 149 USD repair. HTTP 401 is the 349 USD server. HTTP 404 or 5xx is the 249 USD front door. An llms.txt larger than 100000 bytes is the 149 USD repair: a compact /llms.txt index under 100 KB, with long docs at /llms-full.txt. HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair.",
        parameters: [queryParam("url", { type: "string", format: "uri" }, "One public https URL.", true)],
        responses: {
          "200": {
            description: "Wire score, failing checks, and the checkout link.",
            content: {
              "application/json": {
                schema: { type: "object" },
                example: {
                  url: "https://example.com/",
                  score: 66,
                  grade: "D",
                  failingChecks: ["ai_bot_ua_blocked"],
                  recommended: {
                    id: "agent_workflow",
                    name: "Hand one job to AI",
                    usd: 149,
                    currency: "USD",
                    checkoutUrl: "https://samedaydesk.com/checkout?offer=agent_workflow",
                  },
                  claimUrl: "https://samedaydesk.com/checkout?offer=agent_workflow",
                  badgeUrl: "https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.com%2F",
                  badgeMarkdown: "[![SameDayDesk Wire](https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.com%2F)](https://samedaydesk.com/checkout?offer=agent_workflow)",
                  contact: "contact@samedaydesk.com",
                },
              },
            },
          },
        },
      }),
    },
    [BADGE_PATH]: {
      get: operation({
        operationId: "getWireRepairBadge",
        summary: "SVG badge for one public URL",
        description: "Returns an SVG badge with the wire letter and score. A repair shows the published price on the badge and the image links to that checkout. Add score and grade together to draw the badge from those figures. Cached for 5 minutes.",
        parameters: [
          queryParam("url", { type: "string", format: "uri" }, "One public https URL.", true),
          queryParam("score", { type: "integer", minimum: 0, maximum: 100 }, "Wire score from 0 to 100. Send it with grade."),
          queryParam("grade", { type: "string", enum: ["A", "B", "C", "D", "F"] }, "Letter for that score. Send it with score."),
        ],
        responses: {
          "200": {
            description: "SVG badge. SameDayDesk Wire, then the letter and score.",
            content: {
              "image/svg+xml": {
                schema: { type: "string" },
                example: "<svg xmlns=\"http://www.w3.org/2000/svg\" role=\"img\" aria-label=\"SameDayDesk Wire | A 94\"><title>SameDayDesk Wire | A 94</title></svg>",
              },
            },
          },
          "400": {
            description: "The URL needs to be a public https URL.",
            content: {
              "image/svg+xml": {
                schema: { type: "string" },
                example: "<svg xmlns=\"http://www.w3.org/2000/svg\" role=\"img\" aria-label=\"SameDayDesk Wire | invalid url\"><title>SameDayDesk Wire | invalid url</title></svg>",
              },
            },
          },
        },
      }),
    },
    [BATCH_PATH]: {
      post: operation({
        operationId: "diagnoseEndpointsBatch",
        summary: "Score up to five public URLs and name one repair",
        description: "Read one to five unique public https URLs. Returns each wire score, the failing checks, the total of the distinct published prices, and one checkout link for the highest price. An llms.txt larger than 100000 bytes is the 149 USD repair: a compact /llms.txt index under 100 KB, with long docs at /llms-full.txt. HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair.",
        idempotent: true,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["urls"],
                additionalProperties: false,
                properties: {
                  urls: {
                    type: "array",
                    minItems: 1,
                    maxItems: 5,
                    uniqueItems: true,
                    items: { type: "string", format: "uri" },
                  },
                },
              },
              example: { urls: ["https://example.com/", "https://example.org/"] },
            },
          },
        },
        responses: {
          "200": {
            description: "Per-URL scores, the distinct price total, and one checkout link.",
            content: jsonContent(
              { type: "object" },
              {
                count: 2,
                averageScore: 83,
                worstGrade: "D",
                failingChecks: ["ai_bot_ua_blocked"],
                results: [
                  {
                    url: "https://example.com/",
                    score: 66,
                    grade: "D",
                    failingChecks: ["ai_bot_ua_blocked"],
                    recommended: {
                      id: "agent_workflow",
                      name: "Hand one job to AI",
                      usd: 149,
                      currency: "USD",
                      checkoutUrl: "https://samedaydesk.com/checkout?offer=agent_workflow",
                    },
                    badgeUrl: "https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.com%2F",
                    badgeMarkdown: "[![SameDayDesk Wire](https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.com%2F)](https://samedaydesk.com/checkout?offer=agent_workflow)",
                  },
                  {
                    url: "https://example.org/",
                    score: 100,
                    grade: "A",
                    failingChecks: [],
                    recommended: {
                      id: "keep_it_working",
                      name: "Keep it working",
                      usd: 100,
                      currency: "USD",
                      interval: "month",
                      checkoutUrl: "https://samedaydesk.com/care/buy?offer=keep_it_working",
                    },
                    badgeUrl: "https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.org%2F",
                    badgeMarkdown: "[![SameDayDesk Wire](https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.org%2F)](https://samedaydesk.com/care/buy?offer=keep_it_working)",
                  },
                ],
                topRecommendedOffer: {
                  id: "agent_workflow",
                  name: "Hand one job to AI",
                  usd: 149,
                  currency: "USD",
                  checkoutUrl: "https://samedaydesk.com/checkout?offer=agent_workflow",
                },
                totalDistinctRepairUsd: 249,
                checkoutUrl: "https://samedaydesk.com/checkout?offer=agent_workflow",
                contact: "contact@samedaydesk.com",
              },
            ),
          },
          "400": {
            description: "Send 1 to 5 unique public https URLs.",
            content: jsonContent(
              { type: "object", required: ["error"], properties: { error: { type: "string" } } },
              { error: "Send 1 to 5 unique public https URLs." },
            ),
          },
        },
      }),
    },
    [LIVE_SURFACES_PATH]: {
      get: operation({
        operationId: "getLiveSurfaces",
        summary: "Live calls an agent can make today",
        description: "Badge, five-URL diagnostic, sample reads, per-call prices, the credit pack, the GitHub Action, the host index, the Apify actor, and the Glama connector.",
        responses: {
          "200": {
            description: "Live surface index.",
            content: jsonContent({ type: "object" }, { name: "SameDayDesk live surfaces", connector: GLAMA_CONNECTOR_URL }),
          },
        },
      }),
    },
    [X402_PATH]: {
      get: operation({
        operationId: "getApexX402",
        summary: "Payment routes for paid page calls",
        description: "JSON payment routes for the paid page calls, in USDC. Prices are 0.05 USD, 0.25 USD, and 5 USD for 100 calls.",
        responses: {
          "200": {
            description: "Payment routes.",
            content: jsonContent({ type: "object" }, { name: "SameDayDesk", connector: GLAMA_CONNECTOR_URL }),
          },
        },
      }),
    },
    ...Object.fromEntries(MCP_REGISTRY_PATHS.map((route, index) => [route, {
      get: operation({
        operationId: index === 0 ? "getMcpRegistryDescriptor" : "getMcpRegistryDescriptorAlias",
        summary: "Apex MCP registry descriptor",
        description: "One source-controlled registry descriptor with the mounted MCP remote.",
        responses: { "200": { description: "Registry descriptor.", content: jsonContent({ type: "object" }, registry) } },
      }),
    }])),
    "/openapi.json": {
      get: operation({
        operationId: "getOpenApi",
        summary: "This OpenAPI document",
        description: "Returns the JSON document you are reading, with content type application/openapi+json. GET and HEAD share headers. OPTIONS is a CORS preflight.",
        responses: {
          "200": {
            description: "OpenAPI 3.1 document.",
            content: { "application/openapi+json": { schema: { type: "object", required: ["openapi", "info", "paths"] }, example: { openapi: "3.1.0", info: { title: "SameDayDesk tools", version: SERVER_INFO.version }, paths: {} } } },
          },
        },
      }),
    },
    "/skill.md": {
      get: operation({
        operationId: "getSkillMarkdown",
        summary: "Markdown instructions for the apex MCP tools",
        description: "Generated from the mounted tool names, input schemas, and protocol versions. Content type text/markdown.",
        responses: {
          "200": {
            description: "Skill markdown.",
            content: { "text/markdown": { schema: { type: "string" }, example: skillMarkdown.slice(0, 240) } },
          },
        },
      }),
    },
    "/.well-known/api-catalog": {
      get: operation({
        operationId: "getApiCatalog",
        summary: "RFC 9727 linkset for apex and paid-gateway documents",
        description: "Content type application/linkset+json. The linkset is a bounded pair of anchors, not a paginated collection. Apex links are same-origin. Paid links use absolute URLs on the paid host and are not proxied.",
        responses: {
          "200": {
            description: "Linkset.",
            content: {
              "application/linkset+json": {
                schema: { type: "object", required: ["linkset"], properties: { linkset: { type: "array", items: { type: "object" } } } },
                example: catalog,
              },
            },
          },
        },
      }),
    },
    "/api/correspondence/healthz": {
      get: operation({
        operationId: "getCorrespondenceHealth",
        summary: "Correspondence mount health, disabled unless configured",
        description: "Always mounted. Without CORRESPONDENCE_DATABASE_URL and CORRESPONDENCE_ADMIN_TOKEN the body is enabled false. That response is not a working mailbox. Other correspondence routes then answer 503.",
        responses: {
          "200": {
            description: "Enabled flag for this process.",
            content: jsonContent(
              { type: "object", required: ["ok", "enabled"], properties: { ok: { type: "boolean" }, enabled: { type: "boolean" }, reason: { type: "string" } } },
              { ok: false, enabled: false, reason: "unconfigured" },
            ),
          },
        },
      }),
    },
    "/api/hosted-useful/healthz": {
      get: operation({
        operationId: "getHostedUsefulHealth",
        summary: "Hosted useful-journey health, not a hosted consumer",
        description: "The route source is mounted. productionReady and publicationVerified stay false until a separate enrollment. Do not call job admission from this document. An unconfigured process returns the example body.",
        responses: {
          "200": {
            description: "Enrollment flag. enabled true is still not productionReady.",
            content: jsonContent(
              {
                type: "object",
                required: ["enabled", "publicationVerified", "productionReady"],
                properties: {
                  enabled: { type: "boolean" },
                  store: {},
                  reason: { type: ["string", "null"] },
                  publicEvaluation: { type: "boolean" },
                  publicationVerified: { const: false },
                  productionReady: { const: false },
                },
              },
              { enabled: false, store: null, reason: "unconfigured", publicEvaluation: true, publicationVerified: false, productionReady: false },
            ),
          },
        },
      }),
    },
    "/api/public-readiness/healthz": {
      get: operation({
        operationId: "getPublicReadinessHealth",
        summary: "Vendored checker health inside this process",
        description: "Reports whether the vendored checker loaded. publicDeployment.activated stays false. This is not a public-host deployment and not a hosted consumer.",
        responses: {
          "200": {
            description: "Checker availability. publicDeployment is the source helper's body.",
            content: jsonContent(
              {
                type: "object",
                required: ["publicDeployment"],
                properties: {
                  ok: { type: "boolean" },
                  enabled: { type: "boolean" },
                  publicDeployment: {
                    type: "object",
                    required: ["activated"],
                    properties: { activated: { const: false }, readback: {}, reason: { type: "string" } },
                  },
                },
              },
              { ok: false, enabled: false, reason: "checker_unavailable", publicDeployment: publicDeploymentBody() },
            ),
          },
        },
      }),
    },
  };
}

export function apexApiCatalog(env = process.env) {
  const apexLinks = [
    { rel: "service-desc", href: `${APEX_ORIGIN}/openapi.json`, type: "application/openapi+json", title: "Apex OpenAPI" },
    { rel: "service-doc", href: `${APEX_ORIGIN}/skill.md`, type: "text/markdown", title: "Apex skill" },
    { rel: "service-doc", href: `${APEX_ORIGIN}/llms.txt`, type: "text/plain", title: "Apex llms.txt" },
    { rel: "describedby", href: `${APEX_ORIGIN}/discovery/original-task-correspondence.json`, type: "application/json", title: "Original-task help descriptor" },
    ...(publicAcceptedWork(env) ? [{ rel: "describedby", href: QUERY_KEY_CONSUMER.acceptedWork, type: "application/json", title: "Accepted work" }] : []),
    { rel: "service-meta", href: `${APEX_ORIGIN}/.well-known/agent-card.json`, type: "application/json", title: "Apex agent card" },
    { rel: "service-meta", href: `${APEX_ORIGIN}${MCP_SERVER_CARD_PATH}`, type: SERVER_CARD_MEDIA, title: "Apex MCP server card" },
    { rel: "service-meta", href: `${APEX_ORIGIN}${MCP_CANONICAL_SERVER_CARD_PATH}`, type: SERVER_CARD_MEDIA, title: "Canonical MCP server card" },
    { rel: "service-desc", href: `${APEX_ORIGIN}${AI_CATALOG_PATH}`, type: AI_CATALOG_MEDIA, title: "AI catalog" },
    { rel: "describedby", href: `${APEX_ORIGIN}${GPT_MIGRATION_JSONLD_PATH}`, type: GPT_MIGRATION_MEDIA, title: "Custom GPT action replacement" },
    { rel: "describedby", href: `${APEX_ORIGIN}${SERVICES_JSONLD_PATH}`, type: "application/ld+json", title: "Published repairs" },
    { rel: "describedby", href: `${APEX_ORIGIN}${WIRE_REPAIR_ROUTE_PATH}`, type: "application/json", title: "Wire repair route" },
    { rel: "describedby", href: `${APEX_ORIGIN}${DIAGNOSE_PATH}`, type: "application/json", title: "Endpoint diagnostic" },
    { rel: "describedby", href: `${APEX_ORIGIN}${BADGE_PATH}`, type: "image/svg+xml", title: "Wire score badge" },
    { rel: "describedby", href: `${APEX_ORIGIN}${BATCH_PATH}`, type: "application/json", title: "Multi-URL diagnostic" },
    ...apexSurfaceLinks(),
    { rel: "service-meta", href: `${APEX_ORIGIN}${MCP_REGISTRY_PATHS[0]}`, type: "application/json", title: "Apex MCP registry descriptor" },
    { rel: "status", href: `${APEX_ORIGIN}/mcp`, type: "text/plain", title: "Apex MCP" },
    { rel: "status", href: `${APEX_ORIGIN}/api/health`, type: "application/json", title: "Apex health" },
  ];
  return {
    linkset: [
      linksetEntry(`${APEX_ORIGIN}/.well-known/api-catalog`, apexLinks),
      linksetEntry(`${PAID_ORIGIN}/`, [...PAID_GATEWAY_LINKS, ...paidSurfaceLinks()].map((link) => ({ ...link, title: `${link.title} (${gatewayAvailability().state})` }))),
    ],
  };
}

function linksetEntry(anchor, links) {
  const entry = { anchor };
  for (const link of links) {
    if (!REGISTERED_LINK_RELS.has(link.rel)) throw new Error(`Unregistered link relation ${link.rel}`);
    const target = { href: link.href, title: link.title };
    if (link.type) target.type = link.type;
    entry[link.rel] = [...(entry[link.rel] || []), target];
  }
  return entry;
}

export function copyableNoKeyExamples() {
  return [
    {
      id: "get_health",
      method: "GET",
      path: "/api/health",
      headers: { accept: "application/json" },
      expect: { status: 200, contentTypeIncludes: "application/json", equals: { ok: true, service: "samedaydesk" } },
    },
    {
      id: "mcp_initialize",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json", accept: "application/json", "mcp-protocol-version": SUPPORTED_PROTOCOL_VERSIONS[0] },
      body: jsonRpc("init-1", "initialize", {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS[0],
        capabilities: {},
        clientInfo: { name: "apex-discovery-replay", version: "0" },
      }),
      expect: { status: 200, equals: { "result.protocolVersion": SUPPORTED_PROTOCOL_VERSIONS[0], "result.serverInfo.name": SERVER_INFO.name } },
    },
    {
      id: "mcp_tools_list",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: jsonRpc("list-1", "tools/list"),
      expect: { status: 200, toolsMatchPublished: true },
    },
    {
      id: "plan_taskmarket_delegation",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: planCallBody(),
      expect: {
        status: 200,
        absent: ["result.isError"],
        equals: {
          "result.structuredContent.authorization.state": "approval_required",
          "result.structuredContent.request.executed": false,
          "result.structuredContent.official_cli.executed": false,
          "result.structuredContent.request.x402_required": true,
        },
      },
    },
  ];
}

export function usefulNegativeExamples() {
  const overSpend = { ...PLAN_ARGUMENTS, reward_usdc: "5", max_spend_usdc: "2" };
  const missingDeadline = { ...PLAN_ARGUMENTS };
  delete missingDeadline.deadline_hours;
  return [
    {
      id: "plan_missing_deadline",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json" },
      body: planCallBody(missingDeadline, "plan-missing"),
      expect: { status: 200, equals: { "result.isError": true }, bodyIncludes: "deadline_hours", absent: ["result.structuredContent.plan_id"] },
    },
    {
      id: "plan_reward_over_max",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json" },
      body: planCallBody(overSpend, "plan-over"),
      expect: { status: 200, equals: { "result.isError": true }, bodyIncludes: "max_spend_usdc", absent: ["result.structuredContent.request.executed"] },
    },
    {
      id: "unknown_tool",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json" },
      body: jsonRpc("bad-tool", "tools/call", { name: "not_a_real_apex_tool", arguments: {} }),
      expect: { status: 200, equals: { "error.code": -32602 }, bodyIncludes: "Unknown tool" },
    },
    {
      id: "unsupported_protocol_header",
      method: "POST",
      path: "/mcp",
      headers: { "content-type": "application/json", "mcp-protocol-version": "1999-01-01" },
      body: jsonRpc("bad-version", "tools/list"),
      expect: { status: 400, equals: { "error.code": -32000 }, bodyIncludes: "1999-01-01" },
    },
    {
      id: "ai_readiness_private_url",
      method: "GET",
      path: "/api/tools/ai-readiness?url=http%3A%2F%2F127.0.0.1%2F",
      headers: { accept: "application/json" },
      expect: { status: 400, contentTypeIncludes: "application/json", bodyIncludes: "not a public address" },
    },
    {
      id: "ai_readiness_private_url_v1",
      method: "GET",
      path: "/api/tools/ai-readiness?version=1&url=http%3A%2F%2F127.0.0.1%2F",
      headers: { accept: "application/json" },
      expect: { status: 400, contentTypeIncludes: "application/json", bodyIncludes: "isn't reachable" },
    },
    {
      id: "agent_readiness_json_without_host",
      method: "GET",
      path: "/agent-readiness?format=json",
      headers: { accept: "application/json" },
      expect: { status: 400, equals: { error: "Provide a host, for example example.com" } },
    },
    {
      id: "documentation_readiness_without_host",
      method: "GET",
      path: `/agent-readiness?format=${DOCUMENTATION_READINESS_FORMAT}`,
      headers: { accept: "application/json" },
      expect: { status: 400, equals: { error: "Provide a host, for example example.com" } },
    },
  ];
}

export function apexSkillMarkdown(offers = []) {
  const tools = mcpToolDeclarations();
  const plan = copyableNoKeyExamples().find((example) => example.id === "plan_taskmarket_delegation");
  const lines = [
    "# SameDayDesk tools",
    "",
    "Check whether your customers' AI can read your website. Free. Receive each check and the fixes.",
    "",
    "## First action",
    "",
    `Run: curl -s "${APEX_ORIGIN}/api/tools/ai-readiness?url=https://example.com"`,
    "",
    `For MCP, POST to ${APEX_ORIGIN}/mcp with Content-Type application/json:`,
    "",
    "```json",
    JSON.stringify(jsonRpc("check-1", "tools/call", { name: "check_ai_readiness", arguments: { url: "https://example.com" } }), null, 2),
    "```",
    "",
    `Open ${APEX_ORIGIN}/tools/ai-readiness to use the form. For a fixed-price build, choose your offer at ${APEX_ORIGIN}/llms.txt.`,
    "",
    "## Free documentation discovery (HTTP)",
    "",
    `GET \`${APEX_ORIGIN}${DOCUMENTATION_READINESS_PATH}\`. Replace example.com with the public docs host.`,
    "Checks initial HTML, sitemap discoverability and the optional llms.txt. Returns evidence and prioritized fixes without a score. It does not follow sitemap or index entries, invoke tools, sign up, or pay. This format is HTTP-only; the MCP checker remains scored.",
    "",
    "- [Neomorphic Commons](https://neomorphic.io/commons/index.md). Browse troubleshooting notes and source links for agent and payment integrations.",
    "",
    "## Protocol",
    "",
    `POST ${APEX_ORIGIN}/mcp with Content-Type application/json.`,
    `Supported MCP-Protocol-Version values, newest first: ${SUPPORTED_PROTOCOL_VERSIONS.join(", ")}.`,
    "initialize echoes a supported client protocolVersion. Otherwise it answers the newest supported version.",
    "A present unsupported MCP-Protocol-Version header on a later request is HTTP 400 with JSON-RPC code -32000.",
    "A missing header stays accepted.",
    `Compatibility batches contain ${MCP_BATCH_MIN}..${MCP_BATCH_MAX} entries, without a header or with ${MCP_BATCH_PROTOCOL_VERSIONS.join(" or ")}. The 2024 batch path is an SDS extension.`,
    "Headers 2025-06-18 and 2025-11-25 require one message per POST. Only a valid singleton initialize negotiates despite an unsupported header.",
    "Notifications and accepted responses return 202 with no body. Malformed JSON returns 400/-32700; invalid envelopes and rejected batches return 400/-32600.",
    "An unknown tool name returns JSON-RPC error -32602.",
    `Server: ${SERVER_INFO.name} ${SERVER_INFO.version}.`,
    "",
    "## Free plan that returns useful output",
    "",
    "Call `plan_taskmarket_delegation`. It prepares a TaskMarket payload and does not create a task, hold a wallet, or spend funds.",
    "`request.executed` and `official_cli.executed` are false. `authorization.state` is `approval_required`.",
    "Copy this request. Change the request and deliverable to your own words before you trust the plan id.",
    "",
    "```json",
    JSON.stringify(plan.body, null, 2),
    "```",
    "",
    "## Tools",
    "",
  ];
  for (const tool of tools) {
    lines.push(`### \`${tool.name}\``, "");
    lines.push(tool.description, "");
    lines.push(`Tier: ${tool.authority.tier}. Executes payment: ${tool.authority.executesPayment}. Network: ${tool.authority.network}.`);
    if (tool.authority.http) lines.push(`HTTP: \`${tool.authority.http}\`.`);
    if (tool.authority.rateLimit) lines.push(`Rate limit: ${tool.authority.rateLimit}.`);
    if (tool.authority.note) lines.push(tool.authority.note);
    lines.push("", "Input schema:", "", "```json", JSON.stringify(tool.inputSchema, null, 2), "```", "");
  }
  lines.push(
    "## Send one public task",
    "",
    "`GET /discovery/original-task-correspondence.json` returns the client download, digest and commands to send your public task and read its reply.",
    "",
    "## HTTP contracts and paid web data",
    "",
    `HTTP inputs, outputs and errors: ${APEX_ORIGIN}/openapi.json`,
    gatewayAvailability().summary,
    `Next action: ${gatewayAvailability().nextAction}`,
  );
  if (gatewayAvailability().callable) for (const link of PAID_GATEWAY_LINKS) lines.push(`- ${link.title}: ${link.href}`);
  lines.push("", liveSurfacesMarkdown().trimEnd(), "");
  return `${withDiscoveryOffers(lines.join("\n"), offers).trimEnd()}\n\n${gptMigrationMarkdown(offers)}`;
}

export function apexOpenApiDocument(env = process.env) {
  const catalog = apexApiCatalog(env);
  const skillMarkdown = apexSkillMarkdown();
  return {
    openapi: "3.1.0",
    info: {
      title: "SameDayDesk tools",
      version: SERVER_INFO.version,
      description: [
        "Check whether your customers' AI can read your website. Free. Receive each check and the fixes.",
        `Start with GET ${APEX_ORIGIN}/api/tools/ai-readiness?url=https://example.com or call check_ai_readiness through MCP.`,
        `Choose a fixed-price build at ${APEX_ORIGIN}/llms.txt. For web data priced per call in USDC, use ${PAID_ORIGIN}/llms.txt. The live call list is ${APEX_ORIGIN}${LIVE_SURFACES_PATH}. Glama connector: ${GLAMA_CONNECTOR_URL}.`,
        "GET routes also answer HEAD with the same headers and an empty body. Declaration routes answer OPTIONS with CORS.",
        gptMigrationSummary(),
      ].join(" "),
    },
    externalDocs: { description: "Glama connector, badge A", url: GLAMA_CONNECTOR_URL },
    servers: [{ url: APEX_ORIGIN, description: "Apex free tools" }],
    paths: apexPaths(catalog, skillMarkdown),
    components: {
      schemas: {
        ErrorObject: {
          type: "object",
          required: ["error"],
          properties: { error: { type: "string" } },
        },
        JsonRpcRequest: rpcMessageSchema(),
        JsonRpcClientResponse: {
          anyOf: [
            { $ref: "#/components/schemas/JsonRpcSuccess" },
            { type: "object", required: ["jsonrpc", "id", "error"], properties: { jsonrpc: { const: "2.0" }, id: rpcIdSchema(), error: { type: "object", required: ["code", "message"], properties: { code: { type: "integer" }, message: { type: "string" } } } } },
          ],
        },
        JsonRpcSuccess: {
          type: "object",
          required: ["jsonrpc", "id", "result"],
          properties: {
            jsonrpc: { const: "2.0" },
            id: rpcIdSchema(),
            result: { type: "object" },
          },
        },
        JsonRpcError: {
          type: "object",
          required: ["jsonrpc", "id", "error"],
          properties: {
            jsonrpc: { const: "2.0" },
            id: { type: ["string", "integer", "null"] },
            error: {
              type: "object",
              required: ["code", "message"],
              properties: { code: { type: "integer" }, message: { type: "string" } },
            },
          },
        },
      },
    },
    "x-mcp-tools": mcpToolDeclarations(mcpTools(env)),
    "x-protocol-versions": [...SUPPORTED_PROTOCOL_VERSIONS],
    "x-copyable-no-key-examples": copyableNoKeyExamples(),
    "x-useful-negatives": usefulNegativeExamples(),
    "x-paid-gateway": {
      ...gatewayAvailability(),
      links: PAID_GATEWAY_LINKS.map((link) => ({ rel: link.rel, href: link.href, type: link.type })),
      note: "When available, gateway documents own current terms. Canonical links and historical launches do not establish availability.",
    },
    "x-query-key-caller": queryKeyDiscovery(env),
    "x-gpt-migration": gptMigrationDocument(),
  };
}

export function declarationBodies() {
  const openapi = apexOpenApiDocument();
  const skill = apexSkillMarkdown();
  const catalog = apexApiCatalog();
  return {
    "/openapi.json": { contentType: "application/openapi+json; charset=utf-8", body: JSON.stringify(openapi) },
    "/skill.md": { contentType: "text/markdown; charset=utf-8", body: skill },
    "/.well-known/api-catalog": {
      contentType: 'application/linkset+json; charset=utf-8; profile="https://www.rfc-editor.org/info/rfc9727"',
      body: JSON.stringify(catalog),
    },
  };
}

function lookup(value, path) {
  if (!path) return value;
  return String(path).split(".").reduce((current, key) => (current == null ? undefined : current[key]), value);
}

export function machineDeclarationProblems(openapi, skillMarkdown, catalog, tools = mcpTools()) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!openapi || openapi.openapi !== "3.1.0") fail("openapi version must be 3.1.0");
  if (openapi?.servers?.some((server) => server.url !== APEX_ORIGIN)) fail("OpenAPI servers must stay on the apex origin");
  const published = Array.isArray(openapi?.["x-mcp-tools"]) ? openapi["x-mcp-tools"] : null;
  const expected = mcpToolDeclarations(tools);
  if (!published) fail("x-mcp-tools missing");
  else if (JSON.stringify(published) !== JSON.stringify(expected)) fail("x-mcp-tools drifted from the mounted MCP inventory");
  if (JSON.stringify(openapi?.["x-protocol-versions"]) !== JSON.stringify([...SUPPORTED_PROTOCOL_VERSIONS])) {
    fail("protocol versions drifted");
  }
  const ids = new Set();
  for (const [path, item] of Object.entries(openapi?.paths || {})) {
    for (const [method, op] of Object.entries(item || {})) {
      if (!op || typeof op !== "object" || Array.isArray(op)) continue;
      if (!op.operationId) fail(`${method} ${path} missing operationId`);
      else if (ids.has(op.operationId)) fail(`duplicate operationId ${op.operationId}`);
      else ids.add(op.operationId);
      if (!op.summary) fail(`${op.operationId || path} missing summary`);
      if (!Array.isArray(op.security)) fail(`${op.operationId || path} missing security`);
      const responses = op.responses || {};
      const success = Object.entries(responses).find(([code]) => code.startsWith("2") && code !== "202");
      if (!success) fail(`${op.operationId || path} missing 2xx response`);
      else {
        const content = success[1]?.content || {};
        const hasExample = Object.values(content).some((media) => media && (media.example !== undefined || media.examples));
        if (!hasExample) fail(`${op.operationId || path} missing success example`);
      }
      for (const [code, response] of Object.entries(responses)) {
        if (!/^4/.test(code)) continue;
        const content = response?.content || {};
        const hasSchema = Object.values(content).some((media) => media?.schema);
        if (!hasSchema) fail(`${op.operationId || path} ${code} missing schema`);
      }
    }
  }
  for (const id of ["getHealth", "check_ai_readiness", "check_agent_readiness", "mcpJsonRpc"]) {
    if (!ids.has(id)) fail(`missing operation ${id}`);
  }
  for (const tool of tools) {
    if (!skillMarkdown.includes(`\`${tool.name}\``)) fail(`skill.md missing ${tool.name}`);
    if (!skillMarkdown.includes(JSON.stringify(tool.inputSchema, null, 2))) fail(`skill.md schema drifted for ${tool.name}`);
  }
  for (const version of SUPPORTED_PROTOCOL_VERSIONS) {
    if (!skillMarkdown.includes(version)) fail(`skill.md missing protocol ${version}`);
  }
  if (!catalog || !Array.isArray(catalog.linkset) || catalog.linkset.length < 2) fail("api-catalog linkset missing");
  const seenHrefs = [];
  for (const entry of catalog?.linkset || []) {
    if (typeof entry.anchor !== "string") fail("linkset entry missing anchor");
    for (const [rel, value] of Object.entries(entry)) {
      if (rel === "anchor") continue;
      if (!REGISTERED_LINK_RELS.has(rel)) fail(`unregistered relation ${rel}`);
      if (!Array.isArray(value)) fail(`${rel} is not a link array`);
      for (const link of value || []) {
        if (typeof link?.href !== "string" || !/^https:\/\//.test(link.href)) fail(`bad href on ${rel}`);
        else seenHrefs.push(link.href);
      }
    }
  }
  const apexAnchor = catalog?.linkset?.find((entry) => entry.anchor === `${APEX_ORIGIN}/.well-known/api-catalog`);
  const paidAnchor = catalog?.linkset?.find((entry) => entry.anchor === `${PAID_ORIGIN}/`);
  if (!apexAnchor) fail("apex catalog anchor missing");
  if (!paidAnchor) fail("paid catalog anchor missing");
  for (const link of PAID_GATEWAY_LINKS) {
    if (!seenHrefs.includes(link.href)) fail(`paid link missing ${link.href}`);
  }
  if (seenHrefs.some((href) => href.startsWith(PAID_ORIGIN) && href.includes("/.well-known/api-catalog"))) {
    fail("paid api-catalog was not a live canonical document");
  }
  const blob = JSON.stringify({ openapi, catalog });
  if (/toolCount"\s*:/.test(blob) || blob.includes("0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee")) {
    fail("paid gateway mutable authority was copied");
  }
  const copyable = openapi?.["x-copyable-no-key-examples"];
  if (!Array.isArray(copyable) || !copyable.some((example) => example.id === "plan_taskmarket_delegation")) {
    fail("copyable plan example missing");
  }
  const planExample = (copyable || []).find((example) => example.id === "plan_taskmarket_delegation");
  if (planExample && !skillMarkdown.includes(JSON.stringify(planExample.body, null, 2))) fail("skill.md plan example drifted");
  if (lookup(planToolResult(), "request.executed") !== false) fail("plan contract executed a payment");
  return problems;
}

export function assertMachineDeclarationContract(openapi, skillMarkdown, catalog, tools) {
  const problems = machineDeclarationProblems(openapi, skillMarkdown, catalog, tools);
  if (problems.length) {
    const error = new Error(problems.join("; "));
    error.problems = problems;
    throw error;
  }
}

const registryReadPaths = [...MCP_REGISTRY_PATHS, MCP_REGISTRY_ALIAS_PATH];
const markdownGuides = [START_GUIDE_PATH, ...AUTH_GUIDE_PATHS, ...BILLING_GUIDE_PATHS];
const readAuthGuide = () => readFileSync(new URL("../../client/public/AUTH.md", import.meta.url), "utf8");
const readBillingGuide = app => withDiscoveryOffers(
  readFileSync(new URL("../../client/public/BILLING.md", import.meta.url), "utf8"), offersForApp(app),
);

const DECLARATION_TYPES = Object.freeze({
  ...Object.fromEntries(markdownGuides.map(route => [route, "text/markdown; charset=utf-8"])),
  "/openapi.json": "application/openapi+json; charset=utf-8",
  "/skill.md": "text/markdown; charset=utf-8",
  "/.well-known/api-catalog": 'application/linkset+json; charset=utf-8; profile="https://www.rfc-editor.org/info/rfc9727"',
  [AGENT_REGISTRATION_PATH]: "application/json; charset=utf-8",
  [MCP_SERVER_CARD_PATH]: SERVER_CARD_MEDIA + "; charset=utf-8",
  [MCP_CANONICAL_SERVER_CARD_PATH]: SERVER_CARD_MEDIA + "; charset=utf-8",
  [AI_CATALOG_PATH]: AI_CATALOG_MEDIA + "; charset=utf-8",
  [GPT_MIGRATION_JSONLD_PATH]: GPT_MIGRATION_MEDIA + "; charset=utf-8",
  [WIRE_REPAIR_CATALOG_PATH]: WIRE_REPAIR_MEDIA + "; charset=utf-8",
  ...Object.fromEntries(registryReadPaths.map(route => [route, "application/json; charset=utf-8"])),
});

const DECLARATION_ALLOW_HEADERS = "Accept, Content-Type, If-None-Match";

function sendPreflight(res) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.set("Access-Control-Allow-Headers", DECLARATION_ALLOW_HEADERS);
  res.set("Access-Control-Max-Age", "600");
  res.set("Link", '</.well-known/api-catalog>; rel="api-catalog"');
  res.sendStatus(204);
}

const ETAG_MEDIA = new Set(["application/mcp-server-card+json", "application/ai-catalog+json"]);
const ETAG_PATHS = new Set([AGENT_REGISTRATION_PATH, GPT_MIGRATION_JSONLD_PATH, WIRE_REPAIR_CATALOG_PATH]);
const RESPONSE_HASH_PATHS = new Set([GPT_MIGRATION_JSONLD_PATH, WIRE_REPAIR_CATALOG_PATH]);

function quotedSha256(payload) {
  return `"${createHash("sha256").update(payload).digest("hex")}"`;
}

function ifNoneMatchHits(header, etag) {
  if (typeof header !== "string" || header.length === 0) return false;
  for (const part of header.split(",")) {
    const token = part.trim();
    if (token === "*") return true;
    const bare = token.startsWith("W/") ? token.slice(2).trim() : token;
    if (bare === etag) return true;
  }
  return false;
}

function sendDeclaration(req, res, body, contentType, routePath) {
  const payload = Buffer.from(body, "utf8");
  const media = contentType.split(";")[0].trim();
  const etag = ETAG_MEDIA.has(media) || ETAG_PATHS.has(routePath) ? quotedSha256(payload) : null;
  const responseHash = RESPONSE_HASH_PATHS.has(routePath) ? keccak256(payload) : null;
  const matched = etag && ifNoneMatchHits(req.headers["if-none-match"], etag);
  res.status(matched ? 304 : 200);
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.set("Access-Control-Allow-Headers", DECLARATION_ALLOW_HEADERS);
  const expose = [];
  if (etag) expose.push("ETag");
  if (responseHash) expose.push("X-ERC8004-Response-Hash");
  if (expose.length) res.set("Access-Control-Expose-Headers", expose.join(", "));
  res.set("Cache-Control", "no-cache");
  res.set("Link", '</.well-known/api-catalog>; rel="api-catalog"');
  res.set("Content-Type", contentType);
  if (etag) res.set("ETag", etag);
  if (responseHash) res.set("X-ERC8004-Response-Hash", responseHash);
  if (matched) return res.end();
  res.set("Content-Length", String(payload.length));
  if (req.method === "HEAD") return res.end();
  return res.end(payload);
}

function sendMcpServerCard(req, res) {
  if (req.method === "OPTIONS") return sendPreflight(res);
  return sendDeclaration(req, res, JSON.stringify(apexMcpServerCard()), DECLARATION_TYPES[MCP_CANONICAL_SERVER_CARD_PATH], MCP_CANONICAL_SERVER_CARD_PATH);
}

registerMcpServerCard(sendMcpServerCard);

export function mountApexDeclarations(app, { env = process.env } = {}) {
  app.get("/discovery/paid-gateway.json", (_req, res) => {
    res.set("Cache-Control", "no-cache");
    res.set("Access-Control-Allow-Origin", "*");
    res.json(gatewayAvailability());
  });
  const builders = {
    [START_GUIDE_PATH]: () => startGuideMarkdown(offersForApp(app)),
    ...Object.fromEntries(AUTH_GUIDE_PATHS.map(route => [route, readAuthGuide])),
    ...Object.fromEntries(BILLING_GUIDE_PATHS.map(route => [route, () => readBillingGuide(app)])),
    "/openapi.json": () => JSON.stringify(apexOpenApiDocument(env)),
    "/skill.md": () => apexSkillMarkdown(offersForApp(app)),
    "/.well-known/api-catalog": () => JSON.stringify(apexApiCatalog(env)),
    [AGENT_REGISTRATION_PATH]: () => AGENT_REGISTRATION_JSON,
    [MCP_SERVER_CARD_PATH]: () => JSON.stringify(apexMcpServerCard()),
    [MCP_CANONICAL_SERVER_CARD_PATH]: () => JSON.stringify(apexMcpServerCard()),
    [AI_CATALOG_PATH]: () => JSON.stringify(apexAiCatalog()),
    [GPT_MIGRATION_JSONLD_PATH]: () => JSON.stringify(gptMigrationJsonLd()),
    [WIRE_REPAIR_CATALOG_PATH]: () => JSON.stringify(wireRepairCatalogDocument()),
    ...Object.fromEntries(registryReadPaths.map(route => [route, () => REGISTRY_JSON])),
  };
  for (const path of Object.keys(builders)) {
    if (!DECLARATION_FETCH_PATHS.includes(path)) throw new Error(`declaration path ${path} is not classified`);
    const handler = (req, res) => {
      if (req.method === "OPTIONS") return sendPreflight(res);
      return sendDeclaration(req, res, builders[path](), DECLARATION_TYPES[path], path);
    };
    app.options(path, handler);
    app.head(path, handler);
    app.get(path, handler);
  }
  app.options("/.well-known/agent-card.json", (_req, res) => sendPreflight(res));
  // Compose discovery and the accepted-work appendix from the retained index
  // before production static. The managed client trees stay byte-identical.
  const llmsPath = fileURLToPath(new URL("../../client/public/llms.txt", import.meta.url));
  const sendLlms = (req, res) => {
    const index = indexWithStartGuide(readFileSync(llmsPath, "utf8"))
      .replace(/<!-- paid-gateway:start -->[\s\S]*?<!-- paid-gateway:end -->/, () => gatewayGuideBlock());
    const offers = offersForApp(app);
    const body = Buffer.from(`${withDiscoveryOffers(index, offers).trimEnd()}\n\n${gptMigrationMarkdown(offers)}${serviceDiscoveryMarkdown({ includeCare: offers.some((offer) => String(offer.url).includes("/care/buy")) })}${queryKeyDiscoveryMarkdown(env)}`);
    res.status(200);
    res.set("Cache-Control", "no-cache");
    res.set("Link", START_GUIDE_LINK);
    res.set("Content-Type", "text/plain; charset=utf-8");
    res.set("Content-Length", String(body.length));
    if (req.method === "HEAD") return res.end();
    return res.end(body);
  };
  app.head("/llms.txt", sendLlms);
  app.get("/llms.txt", sendLlms);
  app.head("/llms-full.txt", sendLlms);
  app.get("/llms-full.txt", sendLlms);
  // Production keeps the SPA shell for /for-agents. A host without that client
  // still returns the same crawler copy the shell places in the page.
  if (process.env.NODE_ENV !== "production") {
    const page = Buffer.from(
      `<!doctype html><html><head><title>Practical agent jobs | SameDayDesk</title></head><body>${FOR_AGENTS_CRAWLER_HTML}</body></html>`,
      "utf8",
    );
    const sendAgents = (req, res) => {
      res.status(200);
      res.set("Cache-Control", "no-cache");
      res.set("Content-Type", "text/html; charset=utf-8");
      res.set("Content-Length", String(page.length));
      if (req.method === "HEAD") return res.end();
      return res.end(page);
    };
    app.head("/for-agents", sendAgents);
    app.get("/for-agents", sendAgents);
  }
  return app;
}
