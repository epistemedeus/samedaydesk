// Only these retained public routes are admitted for display. A URL, arbitrary
// route string, or extra property embedded in a capture is never a public fact.
const PUBLIC_ROUTES = new Set([
  "/.well-known/x402", "/.well-known/x402.json",
  "/extract", "/read", "/scan", "/schemaforge", "/enrich", "/wallet-enrich", "/deep-audit",
  "/defi/morpho-position", "/defi/morpho-protection", "/defi/morpho-market-underwrite",
  "/defi/morpho-preliquidation-replay", "/work/opportunity-preflight",
  "/distribution/agent-discoverability-audit", "/distribution/agent-surface-budget-audit",
  "/commerce/payment-offer-preflight", "/commerce/settlement-proof", "/commerce/seller-integrity-audit",
  "/commerce/contract-qualified-search", "/gateway/commerce/payment-offer-preflight",
  "/chain/transaction-receipt", "/chain/solana-transaction-receipt",
  "/security/wallet-policy-conformance", "/security/stateful-wallet-policy-conformance",
]);
const KNOWN_IDS = new Set(["mcp-registry-listing", "mcp-initialize", "presence-x402-catalog"]);
const STATUS = new Set([
  "active", "captured", "green", "alternate", "unknown", "failed", "error", "fail",
  "deprecated", "unsupported", "unavailable", "inactive", "partial", "stale", "incomplete",
]);
const METHODS = new Set(["GET", "POST", "unpaid initialize"]);

export function publicRoute(value) {
  return PUBLIC_ROUTES.has(value) ? value : null;
}

export function publicTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return null;
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return null;
  return time.toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, "$1.000Z") ? value : null;
}

export function publicRegistrySchema(value) {
  return typeof value === "string" && /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/\d{4}-\d\d-\d\d\/server\.schema\.json$/.test(value) ? value : null;
}

function version(value) {
  return typeof value === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value) ? value : null;
}

export function isUnassessed(item) {
  return item?.code === "not_assessed" ||
    item?.assessment === "not_assessed" || item?.assessment === "unreachable" ||
    item?.status === "unassessed" || item?.registryStatus === "unassessed";
}

export function publicObservation(item, unassessedCapture = false) {
  if (!item || typeof item !== "object") return null;
  const method = METHODS.has(item.method) ? item.method : null;
  const route = publicRoute(item.route);
  const id = KNOWN_IDS.has(item.id) ? item.id : route && method ? `${method} ${route}` : null;
  if (!id) return null;
  const facts = { id, method };
  if (route) facts.route = route;
  if (unassessedCapture || isUnassessed(item)) {
    facts.status = "unassessed";
  } else {
    if (item.registryStatus != null) facts.registryStatus = STATUS.has(item.registryStatus) ? item.registryStatus : "unknown";
    if (item.status != null) facts.status = STATUS.has(item.status) ? item.status : "unknown";
    if (item.failed === true) facts.failed = true;
  }
  for (const key of ["openapiPresent", "unpaid402OutputSchemaPresent"]) {
    if (typeof item[key] === "boolean") facts[key] = item[key];
  }
  for (const key of ["lastVerified", "publishedAt", "updatedAt"]) {
    const date = publicTime(item[key]);
    if (date) facts[key] = date;
  }
  const registryVersion = version(item.registryVersion);
  const serverVersion = version(item.serverVersion);
  const registrySchema = publicRegistrySchema(item.registrySchema);
  const protocolVersion = typeof item.protocolVersion === "string" && publicTime(`${item.protocolVersion}T00:00:00Z`)
    ? item.protocolVersion : null;
  if (registryVersion) facts.registryVersion = registryVersion;
  if (serverVersion) facts.serverVersion = serverVersion;
  if (registrySchema) facts.registrySchema = registrySchema;
  if (protocolVersion) facts.protocolVersion = protocolVersion;
  if (Number.isInteger(item.x402Version) && item.x402Version > 0 && item.x402Version < 100) facts.x402Version = item.x402Version;
  if (item.jsonrpc === "2.0") facts.jsonrpc = item.jsonrpc;
  if (method === "GET" && route && item.unpaid402?.source === "live_unpaid_402" && facts.lastVerified) {
    facts.unpaid402 = { source: "live_unpaid_402" };
  }
  if (item.osPassRates && typeof item.osPassRates === "object") {
    facts.osPassRates = Object.fromEntries(["windows", "macos", "linux"].flatMap((os) => {
      const rate = item.osPassRates[os];
      return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? [[os, rate]] : [];
    }));
  }
  return facts;
}
