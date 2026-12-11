// Machine-readable repairs, prices, and discovery links.
// Prices come from the published offer table.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ORIGIN } from "./gpt-migration-catalog.js";
import { publishedOffer, wireRepairCatalogDocument } from "./wire-repair-catalog.js";
import {
  BADGE_PATH,
  BATCH_PATH,
  BATCH_TOOL_NAME,
  DIAGNOSE_PATH,
  DIAGNOSE_TOOL_NAME,
  LLMS_TXT_OVERSIZE_SENTENCE,
  handleBatchDiagnose,
  handleEndpointDiagnose,
  handleWireBadge,
} from "./endpoint-diagnostic.js";
import {
  LIVE_SURFACES_PATH,
  X402_PATH,
  apexX402Document,
  liveSurfaceSubjectUrls,
  liveSurfacesDocument,
  liveSurfacesMarkdown,
} from "./live-surfaces.js";

export const SERVICES_JSONLD_PATH = "/discovery/services.jsonld";
export const WIRE_REPAIR_ROUTE_PATH = "/api/wire-repair/route";
export { BADGE_PATH, BATCH_PATH, BATCH_TOOL_NAME, DIAGNOSE_PATH };

const SITEMAP_PATH = fileURLToPath(new URL("../../client/public/sitemap.xml", import.meta.url));

const COPY = Object.freeze({
  agent_workflow: Object.freeze({
    serviceType: "Wire discovery repair",
    description: "A wire check on your public site maps to one published repair and its checkout.",
  }),
  agent_front_door: Object.freeze({
    serviceType: "Custom GPT action to MCP migration",
    description: "A Custom GPT action moves to the line your customers' AI calls.",
  }),
  agent_mcp_server: Object.freeze({
    serviceType: "Full agent rail setup",
    description: "The MCP server your customers' AI calls, with the tool list and the checkout.",
  }),
  machine_payment_route: Object.freeze({
    serviceType: "x402 and MPP paid rail",
    description: "The paid rail an agent reads and pays, on x402 and MPP.",
  }),
  agent_storefront: Object.freeze({
    serviceType: "Enterprise multi-rail integration",
    description: "The shop agents buy from, across the published rails.",
  }),
  keep_it_working: Object.freeze({
    serviceType: "Continuous monitoring",
    description: "The monthly watch on the rail you bought.",
  }),
});

const ORDER = Object.freeze(Object.keys(COPY));

export const DISCOVERY_LINKS = Object.freeze({
  serverCard: `${ORIGIN}/mcp/server-card`,
  aiCatalog: `${ORIGIN}/.well-known/ai-catalog.json`,
  wireRepairRoute: `${ORIGIN}${WIRE_REPAIR_ROUTE_PATH}`,
  diagnose: `${ORIGIN}${DIAGNOSE_PATH}`,
  badge: `${ORIGIN}${BADGE_PATH}`,
  batch: `${ORIGIN}${BATCH_PATH}`,
  services: `${ORIGIN}${SERVICES_JSONLD_PATH}`,
});

export const SITEMAP_DISCOVERY_LOCS = Object.freeze([
  DISCOVERY_LINKS.services,
  DISCOVERY_LINKS.wireRepairRoute,
  DISCOVERY_LINKS.diagnose,
  DISCOVERY_LINKS.badge,
  DISCOVERY_LINKS.serverCard,
  DISCOVERY_LINKS.aiCatalog,
  `${ORIGIN}${LIVE_SURFACES_PATH}`,
  `${ORIGIN}${X402_PATH}`,
  `${ORIGIN}/llms-full.txt`,
]);

function priceText(offer) {
  return offer.interval ? `${offer.usd} USD a ${offer.interval}` : `${offer.usd} USD`;
}

function serviceRows() {
  return ORDER.map((id) => {
    const offer = publishedOffer(id);
    const copy = COPY[id];
    return { offer, copy, price: priceText(offer) };
  });
}

export function serviceDiscoveryDocument() {
  const rows = serviceRows();
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "SameDayDesk repairs",
    url: DISCOVERY_LINKS.services,
    numberOfItems: rows.length,
    itemListElement: rows.map((row, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: {
        "@type": "Service",
        name: row.offer.name,
        serviceType: row.copy.serviceType,
        description: `${row.copy.description} ${row.price}.`,
        provider: {
          "@type": "Organization",
          name: "SameDayDesk",
          url: ORIGIN,
          email: "contact@samedaydesk.com",
        },
        url: row.offer.checkoutUrl,
        offers: {
          "@type": "Offer",
          name: row.offer.name,
          price: String(row.offer.usd),
          priceCurrency: "USD",
          url: row.offer.checkoutUrl,
          ...(row.offer.interval ? { unitText: row.offer.interval } : {}),
        },
      },
    })),
    subjectOf: [
      DISCOVERY_LINKS.serverCard,
      DISCOVERY_LINKS.aiCatalog,
      DISCOVERY_LINKS.wireRepairRoute,
      DISCOVERY_LINKS.diagnose,
      DISCOVERY_LINKS.badge,
      DISCOVERY_LINKS.batch,
      ...liveSurfaceSubjectUrls().filter((url) => !Object.values(DISCOVERY_LINKS).includes(url)),
    ],
  };
}

export function serviceDiscoveryMarkdown({ includeCare = true } = {}) {
  const lines = ["## Published repairs", ""];
  const rows = serviceRows().filter((row) => includeCare || !row.offer.checkoutUrl.includes("/care/buy"));
  for (const row of rows) {
    lines.push(`- ${row.copy.serviceType}. ${row.offer.name}. ${row.price}. ${row.copy.description} Checkout: ${row.offer.checkoutUrl}`);
  }
  lines.push(
    "",
    `- [MCP server card](${DISCOVERY_LINKS.serverCard})`,
    `- [AI catalog](${DISCOVERY_LINKS.aiCatalog})`,
    `- [Wire repair route](${DISCOVERY_LINKS.wireRepairRoute})`,
    `- [Service and price list](${DISCOVERY_LINKS.services})`,
    "",
    "## Endpoint diagnostic",
    "",
    "Paste one public https URL. The grade is a wire score and a letter. Each check that needs a repair names the published price and the checkout.",
    "A browser read is compared with GPTBot, ClaudeBot, and PerplexityBot. HTTP 403 to those bots is the 149 USD repair.",
    "HTTP 401, including an OAuth sign-in, an API key, or Cloudflare Access, is the 349 USD server.",
    "HTTP 404 or 5xx is the 249 USD front door.",
    LLMS_TXT_OVERSIZE_SENTENCE,
    "The answer includes a badge URL and markdown for a README.",
    "Send one to five public https URLs. The answer includes each score, the total of the distinct prices, and one checkout link.",
    "",
    `- Endpoint diagnostic: ${DISCOVERY_LINKS.diagnose}?url=https://example.com/`,
    `- Wire badge: ${DISCOVERY_LINKS.badge}?url=https://example.com/`,
    `- Multi-URL diagnostic: POST ${DISCOVERY_LINKS.batch}`,
    `- MCP tool ${DIAGNOSE_TOOL_NAME}: ${ORIGIN}/mcp`,
    `- MCP tool ${BATCH_TOOL_NAME}: ${ORIGIN}/mcp`,
    "",
    liveSurfacesMarkdown().trimEnd(),
    "",
  );
  return lines.join("\n");
}

export function wireRepairRouteDocument() {
  return {
    ...wireRepairCatalogDocument(),
    route: DISCOVERY_LINKS.wireRepairRoute,
    serverCard: DISCOVERY_LINKS.serverCard,
    aiCatalog: DISCOVERY_LINKS.aiCatalog,
    services: DISCOVERY_LINKS.services,
    liveSurfaces: `${ORIGIN}${LIVE_SURFACES_PATH}`,
    x402: `${ORIGIN}${X402_PATH}`,
  };
}

export function enrichSitemap(xml) {
  if (typeof xml !== "string" || !xml.includes("</urlset>")) return xml;
  const additions = SITEMAP_DISCOVERY_LOCS
    .filter((loc) => !xml.includes(`<loc>${loc}</loc>`))
    .map((loc) => `  <url>\n    <loc>${loc}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>0.8</priority>\n  </url>\n`)
    .join("");
  if (!additions) return xml;
  return xml.replace("</urlset>", `${additions}</urlset>`);
}

function sendDocument(res, body, type) {
  const payload = Buffer.from(JSON.stringify(body));
  res.status(200);
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "no-cache");
  res.set("Content-Type", type);
  res.set("Content-Length", String(payload.length));
  return payload;
}

export function mountServiceDiscovery(app) {
  const services = (req, res) => {
    const payload = sendDocument(res, serviceDiscoveryDocument(), "application/ld+json; charset=utf-8");
    if (req.method === "HEAD") return res.end();
    return res.end(payload);
  };
  app.get(SERVICES_JSONLD_PATH, services);
  app.head(SERVICES_JSONLD_PATH, services);

  const route = (req, res) => {
    const payload = sendDocument(res, wireRepairRouteDocument(), "application/json; charset=utf-8");
    if (req.method === "HEAD") return res.end();
    return res.end(payload);
  };
  app.get(WIRE_REPAIR_ROUTE_PATH, route);
  app.head(WIRE_REPAIR_ROUTE_PATH, route);
  app.get(DIAGNOSE_PATH, handleEndpointDiagnose);
  app.get(BADGE_PATH, handleWireBadge);
  app.post(BATCH_PATH, handleBatchDiagnose);

  const surfaces = (req, res) => {
    const payload = sendDocument(res, liveSurfacesDocument(), "application/json; charset=utf-8");
    if (req.method === "HEAD") return res.end();
    return res.end(payload);
  };
  app.get(LIVE_SURFACES_PATH, surfaces);
  app.head(LIVE_SURFACES_PATH, surfaces);

  const x402 = (req, res) => {
    const payload = sendDocument(res, apexX402Document(), "application/json; charset=utf-8");
    if (req.method === "HEAD") return res.end();
    return res.end(payload);
  };
  app.get(X402_PATH, x402);
  app.head(X402_PATH, x402);

  const sitemap = (req, res, next) => {
    let xml;
    try {
      xml = readFileSync(SITEMAP_PATH, "utf8");
    } catch {
      return next();
    }
    const body = Buffer.from(enrichSitemap(xml));
    res.status(200);
    res.set("Cache-Control", "no-cache");
    res.set("Content-Type", "application/xml; charset=utf-8");
    res.set("Content-Length", String(body.length));
    if (req.method === "HEAD") return res.end();
    return res.end(body);
  };
  app.get("/sitemap.xml", sitemap);
  app.head("/sitemap.xml", sitemap);
}
