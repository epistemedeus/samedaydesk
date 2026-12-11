// Machine-readable Custom GPT action replacement catalog.
// Prices are the server offer tables. Human pages stay on their own files.
import { CARE_OFFERS } from "./care-contract.js";
import { OFFERS } from "../pricing.js";

export const ORIGIN = "https://samedaydesk.com";
export const GPT_MIGRATION_JSONLD_PATH = "/discovery/gpt-migration.jsonld";
export const GPT_MIGRATION_MEDIA = "application/ld+json";

const EXPECTED_CENTS = Object.freeze({
  agent_workflow: 14900,
  agent_front_door: 24900,
  agent_mcp_server: 34900,
  machine_payment_route: 49900,
  agent_storefront: 99900,
  keep_it_working: 10000,
});

const ROWS = Object.freeze([
  Object.freeze({
    id: "agent_workflow",
    name: "Hand one job to AI",
    cents: OFFERS.agent_workflow.amount,
    currency: "usd",
    mode: "payment",
    path: "/checkout?offer=agent_workflow",
  }),
  Object.freeze({
    id: "agent_front_door",
    name: CARE_OFFERS.agent_front_door.title,
    cents: CARE_OFFERS.agent_front_door.cents,
    currency: "usd",
    mode: "payment",
    path: "/care/buy?offer=agent_front_door",
  }),
  Object.freeze({
    id: "agent_mcp_server",
    name: "Put your app inside ChatGPT and Claude",
    cents: OFFERS.agent_mcp_server.amount,
    currency: "usd",
    mode: "payment",
    path: "/checkout?offer=agent_mcp_server",
  }),
  Object.freeze({
    id: "machine_payment_route",
    name: CARE_OFFERS.machine_payment_route.title,
    cents: CARE_OFFERS.machine_payment_route.cents,
    currency: "usd",
    mode: "payment",
    path: "/care/buy?offer=machine_payment_route",
  }),
  Object.freeze({
    id: "agent_storefront",
    name: CARE_OFFERS.agent_storefront.title,
    cents: CARE_OFFERS.agent_storefront.cents,
    currency: "usd",
    mode: "payment",
    path: "/care/buy?offer=agent_storefront",
  }),
  Object.freeze({
    id: "keep_it_working",
    name: CARE_OFFERS.keep_it_working.title,
    cents: CARE_OFFERS.keep_it_working.cents,
    currency: "usd",
    mode: "subscription",
    interval: "month",
    path: "/care/buy?offer=keep_it_working",
  }),
]);

for (const row of ROWS) {
  if (row.cents !== EXPECTED_CENTS[row.id]) {
    throw new Error(`SameDayDesk offer ${row.id} no longer matches the published USD price`);
  }
}
if (OFFERS.machine_payment_route.amount !== CARE_OFFERS.machine_payment_route.cents) {
  throw new Error("machine_payment_route prices diverged");
}
if (OFFERS.agent_storefront.amount !== CARE_OFFERS.agent_storefront.cents) {
  throw new Error("agent_storefront prices diverged");
}

export const GPT_MIGRATION_FACTS = Object.freeze({
  retirementStatus: "scheduled",
  scheduledRetirement: "2026-12-11",
  deferredRetirement: "2027-02-28",
  deferredWorkspaces: Object.freeze([
    "FedRAMP",
    "Enterprise with an approved deferral",
  ]),
  migrationUses: "latest published version",
  draftsTransfer: false,
  unpublishedEditsTransfer: false,
  customActionsTransfer: false,
  customHeaderApiKeyPortable: false,
  deletionCompleted: false,
});

export function gptMigrationSummary() {
  return [
    "Custom GPTs are scheduled to retire on Dec 11, 2026.",
    "FedRAMP workspaces and Enterprise workspaces with an approved deferral are scheduled to retire on Feb 28, 2027.",
    "Migration uses the latest published version.",
    "Drafts and unpublished edits do not transfer.",
    "Custom actions do not transfer.",
    "A custom-header API key has no portable owner secret on the plugin path.",
    "Retirement remains scheduled.",
    "SameDayDesk builds the MCP server your customers' AI calls for 349 USD, and keeps that server working for 100 USD a month.",
  ].join(" ");
}

export function gptMigrationOffers() {
  return ROWS.map((row) => ({
    id: row.id,
    name: row.name,
    cents: row.cents,
    currency: row.currency,
    mode: row.mode,
    ...(row.interval ? { interval: row.interval } : {}),
    url: `${ORIGIN}${row.path}`,
  }));
}

export function gptMigrationDocument() {
  return {
    summary: gptMigrationSummary(),
    facts: GPT_MIGRATION_FACTS,
    offers: gptMigrationOffers(),
    service: `${ORIGIN}${GPT_MIGRATION_JSONLD_PATH}`,
    serverCard: `${ORIGIN}/mcp/server-card`,
    legacyServerCard: `${ORIGIN}/.well-known/mcp/server-card.json`,
    aiCatalog: `${ORIGIN}/.well-known/ai-catalog.json`,
    contact: "contact@samedaydesk.com",
  };
}

export function gptMigrationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: "Custom GPT action replacement",
    serviceType: "MCP server",
    provider: {
      "@type": "Organization",
      name: "SameDayDesk",
      url: ORIGIN,
      email: "contact@samedaydesk.com",
    },
    url: `${ORIGIN}/checkout?offer=agent_mcp_server`,
    description: gptMigrationSummary(),
    offers: gptMigrationOffers().map((offer) => ({
      "@type": "Offer",
      name: offer.name,
      sku: offer.id,
      price: String(offer.cents / 100),
      priceCurrency: "USD",
      url: offer.url,
      ...(offer.interval ? { unitText: offer.interval } : {}),
    })),
  };
}

export function gptMigrationMarkdown(activeOffers) {
  const rows = gptMigrationOffers().filter((offer) => {
    if (!offer.url.includes("/care/buy")) return true;
    if (!Array.isArray(activeOffers)) return true;
    return activeOffers.some((item) => item.id === offer.id);
  });
  const lines = ["## Replace a Custom GPT action", "", gptMigrationSummary(), ""];
  for (const offer of rows) {
    const amount = String(offer.cents / 100);
    const interval = offer.interval ? ` a ${offer.interval}` : "";
    lines.push(`- [${offer.name}](${offer.url}), ${amount} USD${interval}.`);
  }
  lines.push(
    "",
    `- [Service and offer data](${ORIGIN}${GPT_MIGRATION_JSONLD_PATH})`,
    `- [MCP server card](${ORIGIN}/mcp/server-card)`,
    `- [AI catalog](${ORIGIN}/.well-known/ai-catalog.json)`,
    "",
  );
  return lines.join("\n");
}
