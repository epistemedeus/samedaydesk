// Machine catalog of the six published SameDayDesk repairs.
// Checkout URLs are the existing care and checkout routes.
import { ORIGIN, gptMigrationOffers, gptMigrationSummary } from "./gpt-migration-catalog.js";

export const WIRE_REPAIR_CATALOG_PATH = "/discovery/wire-repair-catalog.json";
export const WIRE_REPAIR_MEDIA = "application/json";
export const CONTACT = "contact@samedaydesk.com";

const PUBLISHED_CENTS = Object.freeze({
  agent_workflow: 14900,
  agent_front_door: 24900,
  agent_mcp_server: 34900,
  machine_payment_route: 49900,
  agent_storefront: 99900,
  keep_it_working: 10000,
});

const OFFER_ORDER = Object.freeze(Object.keys(PUBLISHED_CENTS));

export function publishedOffer(id) {
  const row = gptMigrationOffers().find((offer) => offer.id === id);
  if (!row || row.cents !== PUBLISHED_CENTS[id]) {
    throw new Error(`Unpublished SameDayDesk offer ${id}`);
  }
  if (id === "keep_it_working") {
    if (row.interval !== "month") throw new Error("keep_it_working interval drifted");
  } else if (row.interval) {
    throw new Error(`${id} interval drifted`);
  }
  return {
    id: row.id,
    name: row.name,
    cents: row.cents,
    usd: row.cents / 100,
    currency: "USD",
    ...(row.interval ? { interval: row.interval } : {}),
    checkoutUrl: row.url,
  };
}

const repair = (code, kind, offerId, deliverables, proof) => Object.freeze({
  code, kind, offerId, deliverables: Object.freeze(deliverables), proof: Object.freeze(proof),
});

const REPAIRS = Object.freeze([
  repair("sep2127_missing_canonical_server_card", "wire", "agent_front_door", [
    "Publish GET /mcp/server-card with media type application/mcp-server-card+json.",
    "Match the legacy server card and leave specVersion off the card.",
  ], [
    "GET /mcp/server-card returns 200.",
    "Content-Type starts with application/mcp-server-card+json.",
    "The JSON body has no specVersion field.",
    "The response carries a quoted SHA-256 ETag.",
  ]),
  repair("sep2127_missing_ai_catalog", "wire", "agent_front_door", [
    "Publish GET /.well-known/ai-catalog.json with specVersion 0.9 and host.displayName.",
    "Each entry carries identifier, type, and url.",
  ], [
    "GET /.well-known/ai-catalog.json returns 200.",
    "specVersion is 0.9 and host.displayName is SameDayDesk.",
    "Every entry has identifier, type, and url.",
  ]),
  repair("cors_missing_payment_required", "wire", "machine_payment_route", [
    "Send Access-Control-Allow-Origin * on the payment response.",
    "Expose the PAYMENT-REQUIRED header.",
  ], [
    "Access-Control-Allow-Origin is *.",
    "Access-Control-Expose-Headers includes PAYMENT-REQUIRED.",
  ]),
  repair("a2a_invalid_or_missing_card", "wire", "agent_workflow", [
    "Publish GET /.well-known/agent-card.json with name, skills, and supportedInterfaces.",
  ], [
    "GET /.well-known/agent-card.json returns 200 JSON.",
    "The body includes name, skills, and supportedInterfaces.",
  ]),
  repair("x402_header_overflow_8192", "wire", "machine_payment_route", [
    "Keep the full HTTP/1 header block under 8192 bytes.",
  ], [
    "The header block length is under 8192 bytes.",
  ]),
  repair("mcp_missing_readonly_hint", "wire", "agent_mcp_server", [
    "Set annotations.readOnlyHint and annotations.destructiveHint on every MCP tool.",
    "The read-only hint and the destructive hint differ.",
  ], [
    "tools/list returns readOnlyHint true on a read-only tool.",
    "destructiveHint is false.",
    "The two hints differ.",
  ]),
  repair("x402_header_over_6500", "wire", "machine_payment_route", [
    "Keep the PAYMENT-REQUIRED header value at or under 6500 bytes.",
  ], [
    "The PAYMENT-REQUIRED value is 6500 bytes or fewer.",
  ]),
  repair("x402_missing_bazaar_extension", "wire", "agent_storefront", [
    "Add extensions.bazaar on the payment-required body so an agent can read the offer.",
  ], [
    "The payment-required JSON contains extensions.bazaar.",
  ]),
  repair("bare_402", "wire", "machine_payment_route", [
    "Return HTTP 402 with a PAYMENT-REQUIRED header an agent can read and pay.",
  ], [
    "HTTP 402 includes PAYMENT-REQUIRED or X-PAYMENT-REQUIRED.",
    "The header decodes to a version 2 payment challenge.",
  ]),
  repair("custom-header-auth", "migration", "agent_mcp_server", [
    "Take the custom-header owner secret on the proxy.",
    "Publish the MCP server your customers' AI calls.",
  ], [
    "The owner secret stays on the proxy.",
    "The proxy receives the owner secret from the owner.",
    "Run npx gpt-action-to-mcp.",
  ]),
  repair("query-api-key-auth", "migration", "agent_mcp_server", [
    "Move the query API key into the owner secret.",
    "Call the upstream without the key in the query string.",
  ], [
    "The public request has no API key query parameter.",
    "Run npx gpt-action-to-mcp.",
  ]),
  repair("schema-composition", "migration", "agent_mcp_server", [
    "Flatten composed schemas into one input schema on the MCP tool.",
  ], [
    "The MCP input schema has no allOf, oneOf, or anyOf composition.",
    "Run npx gpt-action-to-mcp.",
  ]),
  repair("zero-tools-skills-only-risk", "migration", "agent_mcp_server", [
    "Publish at least one MCP tool for the action.",
    "Pair the tool with the 349 USD server and the 100 USD monthly watch when you want it kept working.",
  ], [
    "tools/list returns at least one tool.",
    "Run npx gpt-action-to-mcp.",
  ]),
]);

const BY_CODE = new Map(REPAIRS.map((row) => [row.code, row]));

export const WIRE_FAILURE_CODES = Object.freeze(REPAIRS.filter((row) => row.kind === "wire").map((row) => row.code));
export const GPT_MIGRATION_WARNING_CODES = Object.freeze(REPAIRS.filter((row) => row.kind === "migration").map((row) => row.code));
export const WIRE_AND_MIGRATION_CODES = Object.freeze(REPAIRS.map((row) => row.code));
export const GPT_AUTH_TYPES = Object.freeze(["custom-header-auth", "query-api-key-auth"]);
export const GPT_TARGET_RUNTIMES = Object.freeze(["node", "cloudflare-worker", "vercel"]);

function repairView(row) {
  const offer = publishedOffer(row.offerId);
  return {
    code: row.code,
    kind: row.kind,
    offerId: offer.id,
    usd: offer.usd,
    currency: offer.currency,
    ...(offer.interval ? { interval: offer.interval } : {}),
    checkoutUrl: offer.checkoutUrl,
    deliverables: [...row.deliverables],
    proof: [...row.proof],
  };
}

export function wireRepairCatalogDocument() {
  return {
    name: "SameDayDesk",
    contact: CONTACT,
    summary: "Map a Dec 11 wire failure or a Custom GPT migration warning to a published SameDayDesk repair and its checkout link.",
    offers: OFFER_ORDER.map((id) => publishedOffer(id)),
    repairs: REPAIRS.map((row) => repairView(row)),
    service: `${ORIGIN}${WIRE_REPAIR_CATALOG_PATH}`,
  };
}

function invalid(text) {
  return { ok: false, text, body: { error: "invalid_input", contact: CONTACT } };
}

function plainObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function allowedKeys(args, allowed) {
  return Object.keys(args).every((key) => allowed.has(key));
}

function recommendOffer(codes) {
  let best = null;
  for (const code of codes) {
    const offer = publishedOffer(BY_CODE.get(code).offerId);
    if (!best || offer.cents > best.cents) best = offer;
  }
  return best;
}

export function estimateWireRepair(args) {
  const input = args == null ? {} : args;
  if (!plainObject(input) || !allowedKeys(input, new Set(["failureCodes", "hostCount", "recurringWatch"]))) {
    return invalid("Invalid input. Next: send failureCodes, and optionally hostCount and recurringWatch.");
  }
  const { failureCodes, hostCount, recurringWatch } = input;
  if (!Array.isArray(failureCodes) || failureCodes.length < 1 || failureCodes.length > WIRE_AND_MIGRATION_CODES.length) {
    return invalid("Invalid input. Next: send failureCodes as an array of known wire or migration codes.");
  }
  if (failureCodes.some((code) => typeof code !== "string" || !BY_CODE.has(code))) {
    return invalid("Invalid input. Next: use a code from the wire repair catalog.");
  }
  if (new Set(failureCodes).size !== failureCodes.length) {
    return invalid("Invalid input. Next: send each failure code once.");
  }
  if (hostCount !== undefined && (!Number.isInteger(hostCount) || hostCount < 0 || hostCount > 100000)) {
    return invalid("Invalid input. Next: send hostCount as a whole number from 0 through 100000.");
  }
  if (recurringWatch !== undefined && typeof recurringWatch !== "boolean") {
    return invalid("Invalid input. Next: send recurringWatch as true or false.");
  }
  const recommended = recommendOffer(failureCodes);
  const watch = recurringWatch === true ? publishedOffer("keep_it_working") : undefined;
  const checklist = failureCodes.map((code) => repairView(BY_CODE.get(code)));
  const body = {
    contact: CONTACT,
    recommended,
    ...(watch ? { watch } : {}),
    ...(hostCount !== undefined ? { hostCount } : {}),
    checklist,
  };
  const lines = [
    `Recommended repair: ${recommended.name}, ${recommended.usd} USD.`,
    `Checkout: ${recommended.checkoutUrl}`,
  ];
  if (watch) lines.push(`Monthly watch: ${watch.name}, ${watch.usd} USD a month. Checkout: ${watch.checkoutUrl}`);
  if (hostCount !== undefined) lines.push(`Hosts: ${hostCount}.`);
  for (const item of checklist) {
    lines.push(`${item.code}: ${item.deliverables.join(" ")} Proof: ${item.proof.join(" ")} Checkout: ${item.checkoutUrl}`);
  }
  lines.push(`Contact: ${CONTACT}`);
  return { ok: true, text: lines.join("\n"), body };
}

export function previewGptMigrationPlan(args) {
  const input = args == null ? {} : args;
  if (!plainObject(input) || !allowedKeys(input, new Set(["authTypes", "operationCount", "hasSchemaComposition", "targetRuntime"]))) {
    return invalid("Invalid input. Next: send authTypes, operationCount, hasSchemaComposition, and targetRuntime only.");
  }
  const { authTypes, operationCount, hasSchemaComposition, targetRuntime } = input;
  if (authTypes !== undefined) {
    if (!Array.isArray(authTypes) || authTypes.length > GPT_AUTH_TYPES.length) {
      return invalid("Invalid input. Next: send authTypes as custom-header-auth, query-api-key-auth, or both.");
    }
    if (authTypes.some((item) => typeof item !== "string" || !GPT_AUTH_TYPES.includes(item))) {
      return invalid("Invalid input. Next: send authTypes as custom-header-auth, query-api-key-auth, or both.");
    }
    if (new Set(authTypes).size !== authTypes.length) {
      return invalid("Invalid input. Next: send each auth type once.");
    }
  }
  if (operationCount !== undefined && (!Number.isInteger(operationCount) || operationCount < 0 || operationCount > 10000)) {
    return invalid("Invalid input. Next: send operationCount as a whole number from 0 through 10000.");
  }
  if (hasSchemaComposition !== undefined && typeof hasSchemaComposition !== "boolean") {
    return invalid("Invalid input. Next: send hasSchemaComposition as true or false.");
  }
  if (targetRuntime !== undefined && !GPT_TARGET_RUNTIMES.includes(targetRuntime)) {
    return invalid("Invalid input. Next: send targetRuntime as node, cloudflare-worker, or vercel.");
  }
  const recommended = publishedOffer("agent_mcp_server");
  const watch = publishedOffer("keep_it_working");
  const checklist = [
    "Custom GPTs are scheduled to retire on Dec 11, 2026.",
    "FedRAMP workspaces and Enterprise workspaces with an approved deferral are scheduled to retire on Feb 28, 2027.",
    "A custom-header API key has no portable owner secret. The owner supplies that secret to the proxy.",
    "Run npx gpt-action-to-mcp.",
    `Done for you: ${recommended.name}, ${recommended.usd} USD. Checkout: ${recommended.checkoutUrl}`,
    `Keep it working: ${watch.usd} USD a month. Checkout: ${watch.checkoutUrl}`,
  ];
  if (authTypes?.includes("query-api-key-auth")) {
    checklist.push("Move the query API key into the owner secret.");
  }
  if (hasSchemaComposition === true) {
    checklist.push("Flatten composed schemas into one input schema on the MCP tool.");
  }
  if (operationCount === 0) {
    checklist.push("This action lists no operations. Publish at least one MCP tool with the server.");
  }
  if (targetRuntime) checklist.push(`Build the proxy for the ${targetRuntime} runtime.`);
  const body = {
    contact: CONTACT,
    summary: gptMigrationSummary(),
    command: "npx gpt-action-to-mcp",
    recommended,
    watch,
    ...(authTypes ? { authTypes: [...authTypes] } : {}),
    ...(operationCount !== undefined ? { operationCount } : {}),
    ...(hasSchemaComposition !== undefined ? { hasSchemaComposition } : {}),
    ...(targetRuntime ? { targetRuntime } : {}),
    checklist,
  };
  return { ok: true, text: [body.summary, ...checklist, `Contact: ${CONTACT}`].join("\n"), body };
}
