import { availableCatalogOffers } from "./catalog.js";
import { failureFollowUp } from "./follow-up.js";
import { CRAWL_SOURCE, PRESENCE_CATALOG, PRESENCE_MCP, mcpSubjectKey, publicSource, x402SubjectKey } from "./records.js";
import { isUnassessed, publicObservation, publicRoute, publicTime } from "./privacy.js";
import { isX402Host } from "./subjects.js";

export const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const CHECK_SCOPE = "SameDayDesk’s own dated check";
const OFFICIAL_MCP_PROTOCOL_VERSIONS = new Set([
  "2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28",
]);
const OFFICIAL_MCP_PROTOCOL_VERSIONS_RETRIEVED_AT = "2026-11-26T12:48:26Z";
const FAILURES = new Set(["failed", "fail", "error"]);
const PARTIAL = new Set(["unknown", "unsupported", "unavailable", "partial", "incomplete", "stale", "inactive", "deprecated"]);
const SOURCE_METHODS = {
  [CRAWL_SOURCE]: "Public catalog and unpaid GET 402 probes",
  [PRESENCE_CATALOG]: "Public GET of the x402 catalog",
  [PRESENCE_MCP]: "Public registry GET and unpaid initialize capture",
};

function isFailed(item) {
  return !isUnassessed(item) && (item.failed === true || FAILURES.has(item.status) || FAILURES.has(item.registryStatus));
}

function dateState(dates, now, staleAfterMs) {
  const times = dates.map((date) => date ? Date.parse(date) : NaN);
  if (times.some((time) => Number.isFinite(time) && now - time > staleAfterMs)) return "stale";
  if (!times.length || times.some((time) => !Number.isFinite(time) || time > now)) return "unknown";
  return "current";
}

function mcpEvidence(observations, flags) {
  const listings = observations.filter((item) => item.id === "mcp-registry-listing");
  const initializations = observations.filter((item) => item.id === "mcp-initialize");
  const listing = listings[0];
  const initialize = initializations[0];
  const scope = [];
  if (listing?.method === "GET" && listing.registryVersion) scope.push("mcp.registry.listing");
  if (initialize?.method === "unpaid initialize" && initialize.protocolVersion && initialize.jsonrpc === "2.0") scope.push("mcp.initialize");
  if (listings.length !== 1 || initializations.length !== 1 || scope.length !== 2) {
    flags.push("A complete check requires a registry listing and an initialize response from the same capture.");
  }
  if (listing?.registryStatus !== "active" || !initialize?.serverVersion) {
    flags.push("A complete check requires an active listing and the server version returned by initialize.");
  } else if (listing.registryVersion && listing.registryVersion !== initialize.serverVersion) {
    flags.push(`Version drift. The listing gives ${listing.registryVersion} and the server returned ${initialize.serverVersion}.`);
  }
  const protocolVersion = initialize?.protocolVersion ?? null;
  if (protocolVersion && !OFFICIAL_MCP_PROTOCOL_VERSIONS.has(protocolVersion)) {
    flags.push("Review the returned protocol revision against the dated MCP references.");
  }
  const rates = initialize?.osPassRates;
  if (!["windows", "macos", "linux"].every((os) => rates?.[os] === 1)) {
    flags.push("A complete check requires passing runs on Windows, macOS, and Linux.");
  }
  const later = [...OFFICIAL_MCP_PROTOCOL_VERSIONS].filter((version) => protocolVersion && version > protocolVersion);
  const notes = later.length ? [`Later revisions outside this check include ${later.join(", ")}. Official references read ${OFFICIAL_MCP_PROTOCOL_VERSIONS_RETRIEVED_AT}.`] : [];
  return { scope, protocolVersion, registrySchema: listing?.registrySchema ?? null, notes };
}

function x402Evidence(observations, records, flags) {
  const capture = observations.find((item) => item.id === "presence-x402-catalog" && item.method === "GET");
  const scope = [];
  if (observations.some((item) => item.unpaid402)) scope.push("x402.unpaid-get");
  if (capture) scope.push("x402.catalog-capture");
  if (records.some((record) => record.postRoutesUntransmitted)) flags.push("POST routes were read from the catalog. Their response schemas remain unchecked.");
  if (observations.some((item) => item.registryStatus === "alternate")) flags.push("The catalog lists an alternate route awaiting a response check.");
  // The retained producer captures listings and unpaid responses. It has no
  // authorized settlement record format. Loose booleans cannot grant a pass.
  flags.push("A paid receipt is required to assess settlement.");
  if (capture && capture.x402Version == null) flags.push("The catalog capture needs a recorded x402 version.");
  const notes = [];
  const paths = [...new Set(records.flatMap((record) => record.wellKnownPaths ?? []).map(publicRoute)
    .filter((route) => route === "/.well-known/x402" || route === "/.well-known/x402.json"))];
  if (paths.length > 1) notes.push(`The two captures record different paths. See ${paths.join(" and ")}.`);
  return { scope, x402Version: capture?.x402Version ?? null, paths, notes };
}

export function buildScorecard(kind, subject, records, { now = Date.now(), staleAfterMs = STALE_AFTER_MS, env = process.env } = {}) {
  const flags = [];
  const dates = records.map((record) => publicTime(record.checkedAt));
  const sources = [...new Set(records.map((record) => publicSource(record.source)).filter(Boolean))];
  const observations = records.flatMap((record, i) => (record.observations ?? []).flatMap((raw) => {
    const observation = publicObservation(raw, isUnassessed(record));
    if (!observation) return [];
    const checkedAt = kind === "mcp" ? dates[i] : observation.lastVerified ?? null;
    const source = publicSource(record.source);
    return [{ ...observation, checkedAt, ...(source ? { source } : {}) }];
  }));
  if (records.some((record) => record.incomplete || record.partial || PARTIAL.has(record.status)) ||
      observations.some((item) => PARTIAL.has(item.status) || PARTIAL.has(item.registryStatus))) {
    flags.push("Some observations need a follow-up check.");
  }
  if (!observations.length && records.some((record) => record.httpStatus != null)) {
    flags.push("An HTTP status needs a matching response check.");
  }
  if (kind === "mcp" && records.length > 1) flags.push("Read each MCP capture on its own date.");
  const assessed = observations.filter((item) => !isUnassessed(item));
  const hasUnassessed = observations.some(isUnassessed) || records.some(isUnassessed);
  if (hasUnassessed) flags.push("Some responses could not be assessed.");
  const facts = kind === "mcp" ? mcpEvidence(assessed, flags) : x402Evidence(assessed, records, flags);
  const relevantDates = [...dates, ...observations.map((item) => item.checkedAt).filter(Boolean)];
  const freshness = dateState(relevantDates, now, staleAfterMs);
  const knownDates = [...new Set(relevantDates.filter((date) => date && Date.parse(date) <= now))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const failed = records.some((record) => !isUnassessed(record) &&
    (isFailed(record) || (record.observations ?? []).some((item) => item && isFailed(item))));
  const unassessed = hasUnassessed && assessed.length === 0 && !failed;
  const completeness = !records.length || unassessed ? "unknown" : flags.length ? "incomplete" : "complete";
  let status = "checked";
  if (failed) status = "failed";
  else if (unassessed) status = "unassessed";
  else if (freshness === "stale") status = "stale";
  else if (freshness === "unknown") status = "unknown";
  else if (completeness === "incomplete") status = "partial";
  const publicSubject = kind === "mcp"
    ? { org: subject.org, repo: subject.repo, ...(isX402Host(subject.host) ? { host: subject.host } : {}) }
    : { host: subject.host };
  const methods = [...new Set([...sources.map((source) => SOURCE_METHODS[source]), ...observations.map((item) => item.method).filter(Boolean)])];
  return {
    kind,
    subject: publicSubject,
    subjectKey: kind === "mcp" ? mcpSubjectKey(subject) : x402SubjectKey(subject),
    status, freshness, completeness, failed,
    checkedAt: knownDates.at(-1) ?? null,
    evidenceFrom: knownDates[0] ?? null,
    methods,
    scope: facts.scope,
    observedProtocolVersion: facts.protocolVersion ?? null,
    observedX402Version: facts.x402Version ?? null,
    registrySchema: facts.registrySchema ?? null,
    wellKnownPaths: facts.paths ?? [],
    observations, sources,
    ...(failed ? { followUp: failureFollowUp(kind, assessed.filter(isFailed)) } : {}),
    limitations: [...flags, ...facts.notes],
    catalog: availableCatalogOffers(env),
    evidenceOwner: "SameDayDesk",
    certification: false,
    livePayment: false,
    authorityClaim: false,
  };
}

export function listDirectory(records, options = {}) {
  const mcp = new Map();
  const x402 = new Map();
  for (const record of records) {
    const group = record?.kind === "mcp" ? mcp : record?.kind === "x402" ? x402 : null;
    if (!group) continue;
    const key = group === mcp ? mcpSubjectKey(record.subject) : x402SubjectKey(record.subject);
    if (!key) continue;
    const list = group.get(key) ?? [];
    list.push(record);
    group.set(key, list);
  }
  return {
    mcp: [...mcp.values()].map((list) => buildScorecard("mcp", list[0].subject, list, options)),
    x402: [...x402.values()].map((list) => buildScorecard("x402", list[0].subject, list, options)),
    catalog: availableCatalogOffers(options.env),
    evidenceOwner: "SameDayDesk",
  };
}
