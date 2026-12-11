// Machine index of the live calls an agent can make today.
// Prices here are per-call and per-pack figures. They are not the six published repairs.
import { ORIGIN } from "./gpt-migration-catalog.js";
import { BADGE_PATH, BATCH_PATH, BATCH_TOOL_NAME } from "./endpoint-diagnostic.js";
import { GATEWAY_ORIGIN, gatewayAvailability } from "./paid-gateway-availability.js";

export const LIVE_SURFACES_PATH = "/discovery/live-surfaces.json";
export const LIVE_SURFACES_MEDIA = "application/json";

export const SAMPLE_READ_URL = `${GATEWAY_ORIGIN}/try/read`;
export const SAMPLE_EXTRACT_URL = `${GATEWAY_ORIGIN}/try/extract`;
export const PAID_READ_URL = `${GATEWAY_ORIGIN}/read`;
export const PAID_EXTRACT_URL = `${GATEWAY_ORIGIN}/extract`;
export const PAID_ENRICH_URL = `${GATEWAY_ORIGIN}/enrich`;
export const CREDIT_PACK_URL = `${GATEWAY_ORIGIN}/credits/pack-100`;
export const GITHUB_ACTION_USES = "epistemedeus/x402-data-gateway-skills/actions/wire-check";
export const GITHUB_ACTION_URL = "https://github.com/epistemedeus/x402-data-gateway-skills/tree/main/actions/wire-check";
export const BROKEN_HOSTS_URL = "https://api.neomorphic.io/api/lab/v1/broken-hosts";
export const WIRE_CHECK_PAGE_URL = "https://neomorphic.io/lab/wire-check";
export const APIFY_ACTOR_URL = "https://apify.com/epistemedeus/ai-web-markdown-lead-extractor";
export const GLAMA_CONNECTOR_URL = "https://glama.ai/mcp/connectors/io.github.epistemedeus/x402-data-gateway";
export const X402_PATH = "/.well-known/x402";
export const X402_URL = `${ORIGIN}${X402_PATH}`;

const BADGE_URL = `${ORIGIN}${BADGE_PATH}`;
const BATCH_URL = `${ORIGIN}${BATCH_PATH}`;
const INDEX_URL = `${ORIGIN}${LIVE_SURFACES_PATH}`;

const row = (entry) => Object.freeze(entry);

const SURFACES = Object.freeze([
  row({
    id: "wire-badge",
    method: "GET",
    url: BADGE_URL,
    query: Object.freeze({ url: "https://example.com/" }),
    example: `${BADGE_URL}?url=https%3A%2F%2Fexample.com%2F`,
    mediaType: "image/svg+xml",
    free: true,
    description: "SVG badge with the wire letter and score for one public URL. The image links to that repair's checkout.",
  }),
  row({
    id: "wire-batch",
    method: "POST",
    url: BATCH_URL,
    mcp: `${ORIGIN}/mcp`,
    mcpTool: BATCH_TOOL_NAME,
    maxUrls: 5,
    example: Object.freeze({ urls: Object.freeze(["https://example.com/", "https://example.org/"]) }),
    mediaType: "application/json",
    free: true,
    description: "Score up to 5 unique public https URLs. The answer has each score and one checkout.",
  }),
  row({
    id: "sample-read",
    method: "GET",
    url: SAMPLE_READ_URL,
    query: Object.freeze({ url: "https://example.com" }),
    example: `${SAMPLE_READ_URL}?url=https://example.com`,
    mediaType: "application/json",
    free: true,
    gateway: true,
    description: "Read one public page before you pay.",
  }),
  row({
    id: "sample-extract",
    method: "GET",
    url: SAMPLE_EXTRACT_URL,
    query: Object.freeze({ url: "https://example.com" }),
    example: `${SAMPLE_EXTRACT_URL}?url=https://example.com`,
    mediaType: "application/json",
    free: true,
    gateway: true,
    description: "Extract one public page before you pay.",
  }),
  row({
    id: "paid-read",
    method: "GET",
    url: PAID_READ_URL,
    query: Object.freeze({ url: "https://example.com" }),
    example: `${PAID_READ_URL}?url=https://example.com`,
    mediaType: "application/json",
    priceUsd: "0.05",
    currency: "USD",
    gateway: true,
    description: "Read one public page. 0.05 USD.",
  }),
  row({
    id: "paid-extract",
    method: "GET",
    url: PAID_EXTRACT_URL,
    query: Object.freeze({ url: "https://example.com" }),
    example: `${PAID_EXTRACT_URL}?url=https://example.com`,
    mediaType: "application/json",
    priceUsd: "0.05",
    currency: "USD",
    gateway: true,
    description: "Extract one public page. 0.05 USD.",
  }),
  row({
    id: "paid-enrich",
    method: "GET",
    url: PAID_ENRICH_URL,
    query: Object.freeze({ domain: "example.com" }),
    example: `${PAID_ENRICH_URL}?domain=example.com`,
    mediaType: "application/json",
    priceUsd: "0.25",
    currency: "USD",
    gateway: true,
    description: "Enrich one domain. 0.25 USD.",
  }),
  row({
    id: "credit-pack",
    method: "GET",
    url: CREDIT_PACK_URL,
    calls: 100,
    priceUsd: "5",
    currency: "USD",
    gateway: true,
    description: "100 calls for 5 USD.",
  }),
  row({
    id: "github-wire-check",
    uses: GITHUB_ACTION_USES,
    url: GITHUB_ACTION_URL,
    free: true,
    description: "GitHub Action that scores one public URL.",
  }),
  row({
    id: "broken-hosts",
    method: "GET",
    url: BROKEN_HOSTS_URL,
    mediaType: "application/json",
    description: "Hosts from the latest wire check, each with a repair and a checkout.",
  }),
  row({
    id: "wire-check-page",
    method: "GET",
    url: WIRE_CHECK_PAGE_URL,
    example: `${WIRE_CHECK_PAGE_URL}?url=https://example.com`,
    description: "Score one public URL and open the repair.",
  }),
  row({
    id: "apify-lead-extractor",
    method: "GET",
    url: APIFY_ACTOR_URL,
    priceUsd: "0.0015",
    currency: "USD",
    unit: "saved page",
    description: "Turn one public page into markdown and leads. 0.0015 USD per saved page.",
  }),
  row({
    id: "glama-connector",
    method: "GET",
    url: GLAMA_CONNECTOR_URL,
    description: "Glama connector for paid page reads, extracts, and enrich. Badge A.",
  }),
  row({
    id: "x402",
    method: "GET",
    url: X402_URL,
    mediaType: "application/json",
    description: "Payment routes for the paid page calls, in USDC.",
  }),
]);

function publicRow(entry) {
  const { gateway, ...rest } = entry;
  void gateway;
  return rest;
}

export function liveSurfacesDocument() {
  const gateway = gatewayAvailability();
  return {
    name: "SameDayDesk live surfaces",
    contact: "contact@samedaydesk.com",
    service: INDEX_URL,
    gateway: {
      origin: GATEWAY_ORIGIN,
      state: gateway.state,
      callable: gateway.callable,
      status: `${ORIGIN}/discovery/paid-gateway.json`,
    },
    surfaces: SURFACES.map((entry) => publicRow(entry)),
  };
}

export function apexX402Document() {
  const gateway = gatewayAvailability();
  const resources = gateway.callable ? [
    { method: "GET", url: PAID_READ_URL, priceUsd: "0.05", currency: "USD", description: "Read one public page." },
    { method: "GET", url: PAID_EXTRACT_URL, priceUsd: "0.05", currency: "USD", description: "Extract one public page." },
    { method: "GET", url: PAID_ENRICH_URL, priceUsd: "0.25", currency: "USD", description: "Enrich one domain." },
    { method: "GET", url: CREDIT_PACK_URL, priceUsd: "5", currency: "USD", calls: 100, description: "100 calls for 5 USD." },
    { method: "GET", url: SAMPLE_READ_URL, description: "Read one public page before you pay." },
    { method: "GET", url: SAMPLE_EXTRACT_URL, description: "Extract one public page before you pay." },
  ] : [];
  return {
    name: "SameDayDesk",
    description: "Web data for AI agents, priced per call in USDC.",
    status: `${ORIGIN}/discovery/paid-gateway.json`,
    manifest: `${GATEWAY_ORIGIN}/.well-known/x402`,
    connector: GLAMA_CONNECTOR_URL,
    resources,
  };
}

export function liveSurfaceCatalogEntries() {
  const typeFor = (entry) => entry.mediaType || "text/html";
  return [
    { identifier: "urn:air:samedaydesk.com:http:live-surfaces", type: "application/json", url: INDEX_URL },
    ...SURFACES.map((entry) => ({
      identifier: `urn:air:samedaydesk.com:http:${entry.id}`,
      type: typeFor(entry),
      url: entry.url,
    })),
  ];
}

export function apexSurfaceLinks() {
  return [
    { rel: "describedby", href: INDEX_URL, type: "application/json", title: "Live surfaces" },
    { rel: "describedby", href: GITHUB_ACTION_URL, type: "text/html", title: "Wire check GitHub Action" },
    { rel: "describedby", href: BROKEN_HOSTS_URL, type: "application/json", title: "Host index" },
    { rel: "describedby", href: WIRE_CHECK_PAGE_URL, type: "text/html", title: "Wire score page" },
    { rel: "describedby", href: APIFY_ACTOR_URL, type: "text/html", title: "Saved page actor, 0.0015 USD" },
    { rel: "describedby", href: GLAMA_CONNECTOR_URL, type: "text/html", title: "Glama connector, badge A" },
    { rel: "describedby", href: X402_URL, type: "application/json", title: "Apex payment routes" },
  ];
}

export function paidSurfaceLinks() {
  return [
    { rel: "status", href: SAMPLE_READ_URL, type: "application/json", title: "Sample page read" },
    { rel: "status", href: SAMPLE_EXTRACT_URL, type: "application/json", title: "Sample page extract" },
    { rel: "status", href: PAID_READ_URL, type: "application/json", title: "Paid page read, 0.05 USD" },
    { rel: "status", href: PAID_EXTRACT_URL, type: "application/json", title: "Paid page extract, 0.05 USD" },
    { rel: "status", href: PAID_ENRICH_URL, type: "application/json", title: "Paid enrich, 0.25 USD" },
    { rel: "status", href: CREDIT_PACK_URL, type: "application/json", title: "100 calls for 5 USD" },
  ];
}

export function liveSurfaceSubjectUrls() {
  return SURFACES.map((entry) => entry.url);
}

export function liveSurfacesMarkdown() {
  const lines = [];
  if (gatewayAvailability().callable) {
    lines.push(
      "## Sample a page, then pay per call",
      "",
      `- Read one public page before you pay: GET ${SAMPLE_READ_URL}?url=https://example.com`,
      `- Extract one public page before you pay: GET ${SAMPLE_EXTRACT_URL}?url=https://example.com`,
      `- Paid read, 0.05 USD: GET ${PAID_READ_URL}?url=https://example.com`,
      `- Paid extract, 0.05 USD: GET ${PAID_EXTRACT_URL}?url=https://example.com`,
      `- Paid enrich, 0.25 USD: GET ${PAID_ENRICH_URL}?domain=example.com`,
      `- 100 calls for 5 USD: ${CREDIT_PACK_URL}`,
      "",
    );
  }
  lines.push(
    "## Share a wire score",
    "",
    `- GitHub Action ${GITHUB_ACTION_USES}: ${GITHUB_ACTION_URL}`,
    `- Host index: ${BROKEN_HOSTS_URL}`,
    `- Wire score page: ${WIRE_CHECK_PAGE_URL}`,
    `- Saved page on Apify, 0.0015 USD per saved page: ${APIFY_ACTOR_URL}`,
    `- Glama connector, badge A: ${GLAMA_CONNECTOR_URL}`,
    `- Payment routes: ${X402_URL}`,
    `- Machine list: ${INDEX_URL}`,
    "",
  );
  return lines.join("\n");
}
