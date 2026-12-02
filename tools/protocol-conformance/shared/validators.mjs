// Shared schema conformance validators for:
//   1. Official MCP Registry server.json (https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json)
//   2. MCP Server Card /.well-known/mcp/server-card.json (SEP-1649 / v1/server-card.schema.json)
//   3. A2A v1.0 Agent Card /.well-known/agent-card.json (+ RFC 8785 JCS / JWS signature verification)
// Plus cross-artifact consistency and cross-site brand/dash hygiene.

import { verifyAgentCardSignatures } from "./jcs-jws.mjs";

export const DEFAULT_MAX_CARD_BYTES = 153_600; // 150 KB
export const MAX_402_HEADER_BYTES = 8192; // aiohttp / Node safe header budget (x402#3803)
const DEFAULT_MAX_COLLECTION_BYTES = 2 * 1024 * 1024; // 2 MB for cq units / x402 catalogs

const KU_ID_RE = /^ku_[0-9a-f]{32}$/;
const CAIP2_RE = /^[a-z0-9-]{3,8}:[a-zA-Z0-9_-]{1,32}$/;
const CQ_API_VERSION_RE = /^v\d+$/;

const REVERSE_DNS_NAME_RE = /^[a-z0-9][a-z0-9.-]*\.[a-z0-9.-]+\/[a-z0-9][a-z0-9._-]*$/;
const SEMVER_OR_CALVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ISO_PROTOCOL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIME_TYPE_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;.*)?$/i;
const ICON_SIZE_RE = /^(?:any|\d+x\d+)$/i;

const MCP_REMOTE_TYPES = new Set(["streamable-http", "sse"]);
const MCP_SERVER_CARD_REMOTE_TYPES = new Set(["streamable-http", "sse", "stdio"]);
const MCP_PACKAGE_REGISTRIES = new Set(["npm", "pypi", "oci", "nuget", "mcpb"]);
const MCP_PACKAGE_TRANSPORTS = new Set(["stdio", "streamable-http", "sse"]);

const A2A_PROTOCOL_BINDINGS = new Set(["JSONRPC", "GRPC", "HTTP+JSON"]);
const A2A_SECURITY_SCHEME_TYPES = new Set(["apiKey", "http", "oauth2", "openIdConnect", "mutualTLS"]);

const DASH_CHAR_RE = /[\u2013\u2014]/g;
const INTERNAL_LEAK_RE =
  /\b(?:Sol handoff|owner QA|private controller|Alpha (?:desk|hunt|round)|N-(?:LAB|BTY)-\d+|H15-BEE|configured workbench|operator (?:handoff|queue|review)|(?:lane|gate|stage) [A-Z]\d?)\b/gi;
const ALLOWED_SDS_TECHNICAL_URL_RE =
  /https?:\/\/(?:neomorphic\.io\/downloads\/query-key\/[^\s)"']+|github\.com\/epistemedeus\/neomorphic-io\b[^\s)"']*)/gi;

const SITE_BRAND_RULES = {
  ein: {
    facingBrand: "EIN.LLC",
    forbiddenProviderOrgs: ["Neomorphic LLC", "Neomorphic", "SameDayDesk"],
    forbiddenTextPatterns: [
      { rule: "cross-brand-legal", re: /\bNeomorphic LLC\b/gi },
      { rule: "cross-brand-legal", re: /\b(?:portfolio (?:product|service|boundary)|trade name or DBA)\b/gi },
      { rule: "cross-brand-identity", re: /\bagentverse\b/gi },
      { rule: "cross-brand-sibling", re: /\b(?:SameDayDesk|samedaydesk\.com|Neomorphic|neomorphic\.io)\b/gi },
    ],
  },
  samedaydesk: {
    facingBrand: "SameDayDesk",
    forbiddenProviderOrgs: ["Neomorphic LLC", "Neomorphic", "EIN.LLC"],
    forbiddenTextPatterns: [
      { rule: "cross-brand-legal", re: /\bNeomorphic LLC\b/gi },
      { rule: "cross-brand-legal", re: /\b(?:portfolio (?:product|service|boundary)|trade name or DBA)\b/gi },
      { rule: "cross-brand-sibling", re: /\b(?:EIN\.LLC|ein\.llc)\b/gi },
      { rule: "cross-brand-identity", re: /\bagentverse\b/gi },
    ],
  },
  neomorphic: {
    facingBrand: "Neomorphic",
    forbiddenProviderOrgs: ["EIN.LLC", "SameDayDesk"],
    forbiddenTextPatterns: [
      { rule: "cross-brand-legal", re: /\b(?:trade name or DBA|portfolio boundary)\b/gi },
      { rule: "cross-brand-sibling", re: /\b(?:EIN\.LLC|ein\.llc)\b/gi },
    ],
  },
};

export function normalizeSiteId(site) {
  if (!site) return null;
  const s = String(site).trim().toLowerCase();
  if (s === "ein" || s === "ein.llc" || s === "ein-llc-lean") return "ein";
  if (s === "samedaydesk" || s === "sds" || s === "samedaydesk.com") return "samedaydesk";
  if (s === "neomorphic" || s === "neo" || s === "neomorphic.io" || s === "neomorphic-io") return "neomorphic";
  throw new Error(`Unknown --site "${site}". Expected one of: ein, samedaydesk, neomorphic`);
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function checkHttpsUrl(value, fieldPath, errors) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`${fieldPath} must be a non-empty HTTPS URL`);
    return null;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    errors.push(`${fieldPath} is not a valid URL: "${value}"`);
    return null;
  }
  if (parsed.protocol !== "https:") {
    errors.push(`${fieldPath} must use https:// (got "${parsed.protocol}")`);
    return null;
  }
  if (parsed.username || parsed.password) {
    errors.push(`${fieldPath} must not contain embedded credentials`);
    return null;
  }
  return parsed;
}

function parseInputDocument(rawOrObj, { maxBytes = DEFAULT_MAX_CARD_BYTES, label }) {
  if (typeof rawOrObj === "string" || Buffer.isBuffer(rawOrObj)) {
    const raw = Buffer.isBuffer(rawOrObj) ? rawOrObj.toString("utf8") : rawOrObj;
    const bytes = Buffer.byteLength(raw, "utf8");
    if (bytes === 0) return { data: null, bytes, error: `${label} is empty` };
    if (bytes > maxBytes) {
      return { data: null, bytes, error: `${label} exceeds ${maxBytes} bytes (${bytes} bytes)` };
    }
    try {
      const data = JSON.parse(raw);
      if (!isPlainObject(data)) return { data: null, bytes, error: `${label} root must be a JSON object` };
      return { data, bytes, error: null };
    } catch (error) {
      return { data: null, bytes, error: `${label} is not valid JSON: ${error.message}` };
    }
  }
  if (isPlainObject(rawOrObj)) {
    const bytes = Buffer.byteLength(JSON.stringify(rawOrObj), "utf8");
    if (bytes > maxBytes) {
      return { data: null, bytes, error: `${label} exceeds ${maxBytes} bytes (${bytes} bytes)` };
    }
    return { data: rawOrObj, bytes, error: null };
  }
  return { data: null, bytes: 0, error: `${label} must be a JSON string or object` };
}

function collectJsonStrings(value, path = "", out = []) {
  if (typeof value === "string") {
    out.push({ path: path || "$", value });
    return out;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      collectJsonStrings(value[i], `${path}[${i}]`, out);
    }
    return out;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      collectJsonStrings(v, path ? `${path}.${k}` : k, out);
    }
  }
  return out;
}

function registrableDomain(hostname) {
  const parts = String(hostname || "").toLowerCase().split(".").filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join(".") : hostname.toLowerCase();
}

function checkCopyAndBrandHygiene(data, { site, strictBrandHygiene = true, label, skipPaths = new Set(), errors, warnings, findingsOut = [] }) {
  const strings = collectJsonStrings(data);
  const siteId = site ? normalizeSiteId(site) : null;
  const siteRules = siteId ? SITE_BRAND_RULES[siteId] : null;
  const targetBucket = strictBrandHygiene ? errors : warnings;
  const record = (msg) => {
    findingsOut.push(msg);
    targetBucket.push(msg);
  };

  for (const { path, value } of strings) {
    // Skip cryptographic base64url signature values from prose hygiene scanning.
    if (path.startsWith("signatures[")) continue;
    for (const match of value.matchAll(DASH_CHAR_RE)) {
      const name = match[0] === "\u2014" ? "em dash (U+2014)" : "en dash (U+2013)";
      record(`[pilot-brand-policy] ${label} ${path}: contains forbidden ${name}`);
    }
    for (const match of value.matchAll(INTERNAL_LEAK_RE)) {
      record(`[pilot-brand-policy] ${label} ${path}: contains internal codename/process leak "${match[0]}"`);
    }
    if (siteRules && !skipPaths.has(path)) {
      const scrubbed = siteId === "samedaydesk" ? value.replace(ALLOWED_SDS_TECHNICAL_URL_RE, " ") : value;
      for (const { rule, re } of siteRules.forbiddenTextPatterns) {
        for (const match of scrubbed.matchAll(re)) {
          record(`[pilot-brand-policy] ${label} ${path}: ${rule} leak "${match[0]}" on site "${siteId}"`);
        }
      }
    }
  }
}

/**
 * Validates an official MCP Registry server.json manifest.
 */
export function validateMcpServerJson(
  rawOrObj,
  {
    site = null,
    strictBrandHygiene = true,
    maxBytes = DEFAULT_MAX_CARD_BYTES,
    allowMetadataOnly = false,
  } = {}
) {
  const errors = [];
  const warnings = [];
  const parsed = parseInputDocument(rawOrObj, { maxBytes, label: "server.json" });
  if (parsed.error) {
    return { ok: false, kind: "mcp-server-json", bytes: parsed.bytes, errors: [parsed.error], warnings };
  }
  const data = parsed.data;

  // $schema
  if (data.$schema === undefined) {
    warnings.push("server.json omits $schema (recommended: https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json)");
  } else {
    const schemaUrl = checkHttpsUrl(data.$schema, "server.json $schema", errors);
    if (schemaUrl && !/server\.schema\.json$/i.test(schemaUrl.pathname)) {
      warnings.push(`server.json $schema does not end in server.schema.json ("${data.$schema}")`);
    }
  }

  // name (reverse-DNS namespace/name)
  if (typeof data.name !== "string" || !data.name.trim()) {
    errors.push("server.json missing required string field \"name\"");
  } else {
    if (data.name.length < 3 || data.name.length > 200) {
      errors.push(`server.json name length must be 3..200 (got ${data.name.length})`);
    }
    if (!REVERSE_DNS_NAME_RE.test(data.name)) {
      errors.push(
        `server.json name "${data.name}" must follow reverse-DNS format "<reverse-domain>/<server-name>" (lowercase ASCII)`
      );
    }
  }

  // description (1..100 chars per official MCP Registry schema)
  if (typeof data.description !== "string" || !data.description.trim()) {
    errors.push("server.json missing required non-empty string field \"description\"");
  } else if (data.description.length > 100) {
    errors.push(`server.json description exceeds official MCP Registry 100-character limit (${data.description.length} chars)`);
  }

  // version
  if (typeof data.version !== "string" || !data.version.trim()) {
    errors.push("server.json missing required string field \"version\"");
  } else if (data.version.toLowerCase() === "latest") {
    errors.push("server.json version must be a pinned release version, not \"latest\"");
  } else if (data.version.length > 255) {
    errors.push(`server.json version exceeds 255 characters (${data.version.length})`);
  } else if (!SEMVER_OR_CALVER_RE.test(data.version)) {
    errors.push(`server.json version "${data.version}" must follow X.Y.Z semver/calver format`);
  }

  // optional title
  if (data.title !== undefined) {
    if (typeof data.title !== "string" || !data.title.trim()) {
      errors.push("server.json title must be a non-empty string when present");
    } else if (data.title.length > 100) {
      errors.push(`server.json title exceeds 100-character limit (${data.title.length} chars)`);
    }
  }

  // optional websiteUrl
  if (data.websiteUrl !== undefined) {
    checkHttpsUrl(data.websiteUrl, "server.json websiteUrl", errors);
  }

  // optional repository
  if (data.repository !== undefined) {
    if (!isPlainObject(data.repository)) {
      errors.push("server.json repository must be an object");
    } else {
      checkHttpsUrl(data.repository.url, "server.json repository.url", errors);
      if (typeof data.repository.source !== "string" || !data.repository.source.trim()) {
        errors.push("server.json repository.source must be a non-empty string (e.g. \"github\")");
      }
      if (data.repository.id !== undefined && (typeof data.repository.id !== "string" || !data.repository.id.trim())) {
        errors.push("server.json repository.id must be a non-empty string when present");
      }
      if (data.repository.subfolder !== undefined && typeof data.repository.subfolder !== "string") {
        errors.push("server.json repository.subfolder must be a string when present");
      }
    }
  }

  // optional icons
  if (data.icons !== undefined) {
    if (!Array.isArray(data.icons)) {
      errors.push("server.json icons must be an array");
    } else {
      for (let i = 0; i < data.icons.length; i += 1) {
        const icon = data.icons[i];
        if (!isPlainObject(icon)) {
          errors.push(`server.json icons[${i}] must be an object`);
          continue;
        }
        checkHttpsUrl(icon.src, `server.json icons[${i}].src`, errors);
        if (icon.mimeType !== undefined && (typeof icon.mimeType !== "string" || !MIME_TYPE_RE.test(icon.mimeType))) {
          errors.push(`server.json icons[${i}].mimeType must be a valid MIME type`);
        }
        if (icon.sizes !== undefined) {
          if (!Array.isArray(icon.sizes) || icon.sizes.some((sz) => typeof sz !== "string" || !ICON_SIZE_RE.test(sz))) {
            errors.push(`server.json icons[${i}].sizes must be an array of "WxH" or "any" strings`);
          }
        }
      }
    }
  }

  // remotes and packages
  const remotes = Array.isArray(data.remotes) ? data.remotes : [];
  const packages = Array.isArray(data.packages) ? data.packages : [];
  if (data.remotes !== undefined && !Array.isArray(data.remotes)) {
    errors.push("server.json remotes must be an array");
  }
  if (data.packages !== undefined && !Array.isArray(data.packages)) {
    errors.push("server.json packages must be an array");
  }
  if (!allowMetadataOnly && remotes.length === 0 && packages.length === 0) {
    errors.push("server.json must define at least one entry in remotes or packages");
  }

  const remoteUrls = [];
  for (let i = 0; i < remotes.length; i += 1) {
    const remote = remotes[i];
    if (!isPlainObject(remote)) {
      errors.push(`server.json remotes[${i}] must be an object`);
      continue;
    }
    if (typeof remote.type !== "string" || !MCP_REMOTE_TYPES.has(remote.type)) {
      errors.push(`server.json remotes[${i}].type must be one of: ${[...MCP_REMOTE_TYPES].join(", ")}`);
    }
    const url = checkHttpsUrl(remote.url, `server.json remotes[${i}].url`, errors);
    if (url) remoteUrls.push(url.toString());
    if (remote.headers !== undefined) {
      if (!Array.isArray(remote.headers)) {
        errors.push(`server.json remotes[${i}].headers must be an array`);
      } else {
        for (let j = 0; j < remote.headers.length; j += 1) {
          const hdr = remote.headers[j];
          if (!isPlainObject(hdr) || typeof hdr.name !== "string" || !hdr.name.trim()) {
            errors.push(`server.json remotes[${i}].headers[${j}] must be an object with non-empty name`);
          }
        }
      }
    }
  }

  for (let i = 0; i < packages.length; i += 1) {
    const pkg = packages[i];
    if (!isPlainObject(pkg)) {
      errors.push(`server.json packages[${i}] must be an object`);
      continue;
    }
    if (typeof pkg.registryType !== "string" || !MCP_PACKAGE_REGISTRIES.has(pkg.registryType)) {
      errors.push(`server.json packages[${i}].registryType must be one of: ${[...MCP_PACKAGE_REGISTRIES].join(", ")}`);
    }
    if (typeof pkg.identifier !== "string" || !pkg.identifier.trim()) {
      errors.push(`server.json packages[${i}].identifier must be a non-empty string`);
    }
    if (typeof pkg.version !== "string" || !pkg.version.trim()) {
      errors.push(`server.json packages[${i}].version must be a non-empty string`);
    }
    if (!isPlainObject(pkg.transport) || !MCP_PACKAGE_TRANSPORTS.has(pkg.transport.type)) {
      errors.push(
        `server.json packages[${i}].transport.type must be one of: ${[...MCP_PACKAGE_TRANSPORTS].join(", ")}`
      );
    }
  }

  if (data._meta !== undefined && !isPlainObject(data._meta)) {
    errors.push("server.json _meta must be a JSON object");
  }

  const schemaErrors = [...errors];
  const brandPolicyFindings = [];
  checkCopyAndBrandHygiene(data, {
    site,
    strictBrandHygiene,
    label: "server.json",
    errors,
    warnings,
    findingsOut: brandPolicyFindings,
  });

  return {
    ok: errors.length === 0,
    schemaOk: schemaErrors.length === 0,
    brandPolicyOk: brandPolicyFindings.length === 0,
    kind: "mcp-server-json",
    bytes: parsed.bytes,
    name: typeof data.name === "string" ? data.name : null,
    version: typeof data.version === "string" ? data.version : null,
    remoteUrls,
    packageCount: packages.length,
    schemaErrors,
    brandPolicyFindings,
    errors,
    warnings,
  };
}

/**
 * Validates an MCP Server Card (/.well-known/mcp/server-card.json).
 */
export function validateMcpServerCard(
  rawOrObj,
  {
    site = null,
    strictBrandHygiene = true,
    maxBytes = DEFAULT_MAX_CARD_BYTES,
  } = {}
) {
  const errors = [];
  const warnings = [];
  const parsed = parseInputDocument(rawOrObj, { maxBytes, label: "server-card.json" });
  if (parsed.error) {
    return { ok: false, kind: "mcp-server-card", bytes: parsed.bytes, errors: [parsed.error], warnings };
  }
  const data = parsed.data;

  if (data.$schema !== undefined) {
    checkHttpsUrl(data.$schema, "server-card.json $schema", errors);
  } else {
    warnings.push("server-card.json omits $schema (recommended: https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json)");
  }

  const name = data.name ?? data.serverInfo?.name;
  const version = data.version ?? data.serverInfo?.version;
  if (typeof name !== "string" || !name.trim()) {
    errors.push("server-card.json missing required non-empty \"name\" (or serverInfo.name)");
  }
  if (typeof version !== "string" || !version.trim()) {
    errors.push("server-card.json missing required non-empty \"version\" (or serverInfo.version)");
  }
  if (typeof data.description !== "string" || !data.description.trim()) {
    errors.push("server-card.json missing required non-empty \"description\"");
  }
  if (data.title !== undefined && (typeof data.title !== "string" || !data.title.trim())) {
    errors.push("server-card.json title must be a non-empty string when present");
  }
  if (data.websiteUrl !== undefined) {
    checkHttpsUrl(data.websiteUrl, "server-card.json websiteUrl", errors);
  }

  const remoteUrls = [];
  const hasRemotes = Array.isArray(data.remotes) && data.remotes.length > 0;
  const hasTransport = isPlainObject(data.transport) && typeof data.transport.endpoint === "string";

  if (data.remotes !== undefined && !Array.isArray(data.remotes)) {
    errors.push("server-card.json remotes must be an array");
  }
  if (!hasRemotes && !hasTransport) {
    errors.push("server-card.json must include a non-empty remotes array or transport.endpoint");
  }

  if (hasRemotes) {
    for (let i = 0; i < data.remotes.length; i += 1) {
      const remote = data.remotes[i];
      if (!isPlainObject(remote)) {
        errors.push(`server-card.json remotes[${i}] must be an object`);
        continue;
      }
      if (typeof remote.type !== "string" || !MCP_SERVER_CARD_REMOTE_TYPES.has(remote.type)) {
        errors.push(
          `server-card.json remotes[${i}].type must be one of: ${[...MCP_SERVER_CARD_REMOTE_TYPES].join(", ")}`
        );
      }
      if (remote.type !== "stdio") {
        const url = checkHttpsUrl(remote.url, `server-card.json remotes[${i}].url`, errors);
        if (url) remoteUrls.push(url.toString());
      }
      if (remote.supportedProtocolVersions !== undefined) {
        if (!Array.isArray(remote.supportedProtocolVersions) || remote.supportedProtocolVersions.length === 0) {
          errors.push(`server-card.json remotes[${i}].supportedProtocolVersions must be a non-empty array`);
        } else {
          for (const pv of remote.supportedProtocolVersions) {
            if (typeof pv !== "string" || !ISO_PROTOCOL_DATE_RE.test(pv)) {
              errors.push(
                `server-card.json remotes[${i}].supportedProtocolVersions entry "${pv}" must use YYYY-MM-DD format`
              );
            }
          }
        }
      }
    }
  }

  if (hasTransport) {
    const url = checkHttpsUrl(data.transport.endpoint, "server-card.json transport.endpoint", errors);
    if (url) remoteUrls.push(url.toString());
  }

  if (data.capabilities !== undefined && !isPlainObject(data.capabilities)) {
    errors.push("server-card.json capabilities must be an object when present");
  }
  if (data.tools !== undefined && !Array.isArray(data.tools)) {
    errors.push("server-card.json tools must be an array when present");
  }

  const schemaErrors = [...errors];
  const brandPolicyFindings = [];
  checkCopyAndBrandHygiene(data, {
    site,
    strictBrandHygiene,
    label: "server-card.json",
    errors,
    warnings,
    findingsOut: brandPolicyFindings,
  });

  return {
    ok: errors.length === 0,
    schemaOk: schemaErrors.length === 0,
    brandPolicyOk: brandPolicyFindings.length === 0,
    kind: "mcp-server-card",
    bytes: parsed.bytes,
    name: typeof name === "string" ? name : null,
    version: typeof version === "string" ? version : null,
    remoteUrls,
    schemaErrors,
    brandPolicyFindings,
    errors,
    warnings,
  };
}

/**
 * Validates an A2A v1.0 Agent Card (/.well-known/agent-card.json) including optional/required JWS signatures.
 */
export function validateA2aAgentCard(
  rawOrObj,
  {
    site = null,
    strictBrandHygiene = true,
    maxBytes = DEFAULT_MAX_CARD_BYTES,
    jwks = null,
    publicKeyPem = null,
    allowEmbeddedJwk = false,
    requireSignature = false,
  } = {}
) {
  const errors = [];
  const warnings = [];
  const parsed = parseInputDocument(rawOrObj, { maxBytes, label: "agent-card.json" });
  if (parsed.error) {
    return { ok: false, kind: "a2a-agent-card", bytes: parsed.bytes, errors: [parsed.error], warnings };
  }
  const data = parsed.data;
  const siteId = site ? normalizeSiteId(site) : null;

  // Core required fields
  for (const field of ["name", "description", "version"]) {
    if (typeof data[field] !== "string" || !data[field].trim()) {
      errors.push(`agent-card.json missing required non-empty string field "${field}"`);
    }
  }

  // A2A v1.0 supportedInterfaces
  const interfaceUrls = [];
  if (!Array.isArray(data.supportedInterfaces) || data.supportedInterfaces.length === 0) {
    errors.push("agent-card.json missing required non-empty A2A v1.0 supportedInterfaces array");
  } else {
    for (let i = 0; i < data.supportedInterfaces.length; i += 1) {
      const iface = data.supportedInterfaces[i];
      if (!isPlainObject(iface)) {
        errors.push(`agent-card.json supportedInterfaces[${i}] must be an object`);
        continue;
      }
      const url = checkHttpsUrl(iface.url, `agent-card.json supportedInterfaces[${i}].url`, errors);
      if (url) interfaceUrls.push(url.toString());
      if (typeof iface.protocolBinding !== "string" || !A2A_PROTOCOL_BINDINGS.has(iface.protocolBinding)) {
        errors.push(
          `agent-card.json supportedInterfaces[${i}].protocolBinding must be one of: ${[...A2A_PROTOCOL_BINDINGS].join(", ")}`
        );
      }
      if (typeof iface.protocolVersion !== "string" || !/^1(?:\.\d+){1,2}$/.test(iface.protocolVersion)) {
        errors.push(
          `agent-card.json supportedInterfaces[${i}].protocolVersion must be A2A v1.x (e.g. "1.0", got "${iface.protocolVersion ?? ""}")`
        );
      }
      if (iface.tenant !== undefined && typeof iface.tenant !== "string") {
        errors.push(`agent-card.json supportedInterfaces[${i}].tenant must be a string when present`);
      }
    }
  }

  // capabilities
  if (!isPlainObject(data.capabilities)) {
    errors.push("agent-card.json missing required object field \"capabilities\"");
  } else {
    for (const flag of ["streaming", "pushNotifications", "extendedAgentCard"]) {
      if (data.capabilities[flag] !== undefined && typeof data.capabilities[flag] !== "boolean") {
        errors.push(`agent-card.json capabilities.${flag} must be a boolean`);
      }
    }
    if (data.capabilities.extensions !== undefined) {
      if (!Array.isArray(data.capabilities.extensions)) {
        errors.push("agent-card.json capabilities.extensions must be an array");
      } else {
        for (let i = 0; i < data.capabilities.extensions.length; i += 1) {
          const ext = data.capabilities.extensions[i];
          if (!isPlainObject(ext) || typeof ext.uri !== "string" || !ext.uri.trim()) {
            errors.push(`agent-card.json capabilities.extensions[${i}] must be an object with non-empty uri`);
          } else if (ext.required !== undefined && typeof ext.required !== "boolean") {
            errors.push(`agent-card.json capabilities.extensions[${i}].required must be a boolean`);
          }
        }
      }
    }
  }

  // defaultInputModes & defaultOutputModes
  for (const field of ["defaultInputModes", "defaultOutputModes"]) {
    if (!Array.isArray(data[field]) || data[field].length === 0) {
      errors.push(`agent-card.json missing required non-empty array field "${field}"`);
    } else {
      for (let i = 0; i < data[field].length; i += 1) {
        const mode = data[field][i];
        if (typeof mode !== "string" || !MIME_TYPE_RE.test(mode)) {
          errors.push(`agent-card.json ${field}[${i}] must be a valid MIME type (got "${mode}")`);
        }
      }
    }
  }

  // skills
  const seenSkillIds = new Set();
  if (!Array.isArray(data.skills) || data.skills.length === 0) {
    errors.push("agent-card.json missing required non-empty array field \"skills\"");
  } else {
    for (let i = 0; i < data.skills.length; i += 1) {
      const skill = data.skills[i];
      if (!isPlainObject(skill)) {
        errors.push(`agent-card.json skills[${i}] must be an object`);
        continue;
      }
      for (const reqField of ["id", "name", "description"]) {
        if (typeof skill[reqField] !== "string" || !skill[reqField].trim()) {
          errors.push(`agent-card.json skills[${i}].${reqField} must be a non-empty string`);
        }
      }
      if (typeof skill.id === "string" && skill.id.trim()) {
        if (seenSkillIds.has(skill.id)) {
          errors.push(`agent-card.json skills[${i}].id "${skill.id}" is duplicated`);
        }
        seenSkillIds.add(skill.id);
      }
      if (!Array.isArray(skill.tags) || skill.tags.length === 0 || skill.tags.some((t) => typeof t !== "string" || !t.trim())) {
        errors.push(`agent-card.json skills[${i}].tags must be a non-empty array of strings`);
      }
      for (const modeField of ["inputModes", "outputModes"]) {
        if (skill[modeField] !== undefined) {
          if (!Array.isArray(skill[modeField]) || skill[modeField].some((m) => typeof m !== "string" || !MIME_TYPE_RE.test(m))) {
            errors.push(`agent-card.json skills[${i}].${modeField} must be an array of valid MIME types`);
          }
        }
      }
    }
  }

  // optional provider (official A2A v1.0 AgentProvider schema requires non-empty `organization`
  // string + valid `url` when present; it does NOT require a registered legal entity name.
  // Pilot facing-brand policy is tracked separately in brandPolicyFindings.)
  const skipBrandPaths = new Set();
  const brandPolicyFindings = [];
  if (data.provider !== undefined) {
    if (!isPlainObject(data.provider)) {
      errors.push("agent-card.json provider must be an object");
    } else {
      if (typeof data.provider.organization !== "string" || !data.provider.organization.trim()) {
        errors.push("agent-card.json provider.organization must be a non-empty string");
      } else if (siteId) {
        const siteRule = SITE_BRAND_RULES[siteId];
        if (siteRule.forbiddenProviderOrgs.some((f) => f.toLowerCase() === data.provider.organization.trim().toLowerCase())) {
          skipBrandPaths.add("provider.organization");
          const policyMsg = `[pilot-brand-policy] agent-card.json provider.organization cross-brand leak: "${data.provider.organization}" on site "${siteId}" (A2A v1.0 schema valid, but 06-SELLING-RULES.md §3/§7 restricts legal operator name to Terms/Privacy; expected facing brand "${siteRule.facingBrand}")`;
          brandPolicyFindings.push(policyMsg);
          if (strictBrandHygiene) errors.push(policyMsg);
          else warnings.push(policyMsg);
        }
      }
      checkHttpsUrl(data.provider.url, "agent-card.json provider.url", errors);
    }
  }

  // optional documentationUrl & iconUrl
  if (data.documentationUrl !== undefined) {
    checkHttpsUrl(data.documentationUrl, "agent-card.json documentationUrl", errors);
  }
  if (data.iconUrl !== undefined) {
    checkHttpsUrl(data.iconUrl, "agent-card.json iconUrl", errors);
  }

  // optional securitySchemes & securityRequirements
  const definedSchemes = new Set();
  if (data.securitySchemes !== undefined) {
    if (!isPlainObject(data.securitySchemes)) {
      errors.push("agent-card.json securitySchemes must be an object");
    } else {
      for (const [schemeName, schemeObj] of Object.entries(data.securitySchemes)) {
        definedSchemes.add(schemeName);
        if (!isPlainObject(schemeObj)) {
          errors.push(`agent-card.json securitySchemes.${schemeName} must be an object`);
          continue;
        }
        const schemeType = schemeObj.type || Object.keys(schemeObj)[0];
        if (!A2A_SECURITY_SCHEME_TYPES.has(schemeType) && !isPlainObject(schemeObj[schemeType])) {
          errors.push(`agent-card.json securitySchemes.${schemeName} has unsupported security scheme shape`);
        }
      }
    }
  }
  if (data.securityRequirements !== undefined) {
    if (!Array.isArray(data.securityRequirements)) {
      errors.push("agent-card.json securityRequirements must be an array");
    } else {
      for (let i = 0; i < data.securityRequirements.length; i += 1) {
        const req = data.securityRequirements[i];
        if (!isPlainObject(req)) {
          errors.push(`agent-card.json securityRequirements[${i}] must be an object`);
          continue;
        }
        const schemesMap = isPlainObject(req.schemes) ? req.schemes : req;
        for (const key of Object.keys(schemesMap)) {
          if (definedSchemes.size > 0 && !definedSchemes.has(key)) {
            errors.push(`agent-card.json securityRequirements[${i}] references undefined securityScheme "${key}"`);
          }
        }
      }
    }
  }

  // JWS signatures
  const signatureCheck = verifyAgentCardSignatures(data, {
    jwks,
    publicKeyPem,
    allowEmbeddedJwk,
    requireSignature,
  });
  errors.push(...signatureCheck.errors);
  warnings.push(...signatureCheck.warnings);

  // Guard against A2A section 8.4.1 / a2a-python #1278 signature canonicalization drift
  if (
    Array.isArray(data.signatures) &&
    data.signatures.length > 0 &&
    isPlainObject(data.capabilities) &&
    (!("streaming" in data.capabilities) || !("pushNotifications" in data.capabilities))
  ) {
    warnings.push(
      "Signed Agent Card omits default boolean capability fields (streaming/pushNotifications); Python/JS SDK canonicalization may diverge (a2a-py#1278)"
    );
  }

  // Separate official A2A v1.0 schema/JWS errors from Pilot brand-policy findings.
  const schemaErrors = errors.filter((e) => !brandPolicyFindings.includes(e));

  // Copy & brand hygiene (Pilot policy, separate from A2A v1.0 schema conformance)
  checkCopyAndBrandHygiene(data, {
    site,
    strictBrandHygiene,
    label: "agent-card.json",
    skipPaths: skipBrandPaths,
    errors,
    warnings,
    findingsOut: brandPolicyFindings,
  });

  return {
    ok: errors.length === 0,
    schemaOk: schemaErrors.length === 0,
    brandPolicyOk: brandPolicyFindings.length === 0,
    kind: "a2a-agent-card",
    bytes: parsed.bytes,
    name: typeof data.name === "string" ? data.name : null,
    version: typeof data.version === "string" ? data.version : null,
    interfaceUrls,
    skillCount: Array.isArray(data.skills) ? data.skills.length : 0,
    signatures: signatureCheck,
    schemaErrors,
    brandPolicyFindings,
    errors,
    warnings,
  };
}

/**
 * Checks consistency across artifacts belonging to the same site.
 */
export function validateCrossArtifactConsistency({ serverJsonResult, serverCardResult, agentCardResult }) {
  const errors = [];
  const warnings = [];

  if (serverJsonResult?.ok && serverCardResult?.ok) {
    const sjRemotes = new Set(serverJsonResult.remoteUrls || []);
    const scRemotes = new Set(serverCardResult.remoteUrls || []);
    if (sjRemotes.size > 0 && scRemotes.size > 0) {
      const overlap = [...sjRemotes].filter((u) => scRemotes.has(u));
      if (overlap.length === 0) {
        errors.push(
          `Cross-artifact mismatch: server.json remotes (${[...sjRemotes].join(", ")}) do not overlap server-card.json remotes (${[...scRemotes].join(", ")})`
        );
      }
    }
    if (serverJsonResult.version && serverCardResult.version && serverJsonResult.version !== serverCardResult.version) {
      warnings.push(
        `Version drift between server.json (${serverJsonResult.version}) and server-card.json (${serverCardResult.version})`
      );
    }
  }

  if (serverCardResult?.ok && agentCardResult?.ok) {
    const scHosts = new Set((serverCardResult.remoteUrls || []).map((u) => registrableDomain(new URL(u).hostname)));
    const acHosts = new Set((agentCardResult.interfaceUrls || []).map((u) => registrableDomain(new URL(u).hostname)));
    if (scHosts.size > 0 && acHosts.size > 0) {
      const sharedDomain = [...scHosts].some((h) => acHosts.has(h));
      if (!sharedDomain) {
        warnings.push(
          `Domain mismatch between server-card.json remotes (${[...scHosts].join(", ")}) and agent-card.json interfaces (${[...acHosts].join(", ")})`
        );
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

function codePointLength(str) {
  return Array.from(String(str || "")).length;
}

/**
 * Validates MCP tools/list manifests and flags JSON Schema draft-07 emission (mcp ts#2677/#2721).
 */
export function validateMcpTools(
  rawOrObj,
  { strictSchemaVersion = false, maxBytes = DEFAULT_MAX_COLLECTION_BYTES } = {}
) {
  const errors = [];
  const warnings = [];
  let data;
  let bytes = 0;

  if (typeof rawOrObj === "string" || Buffer.isBuffer(rawOrObj)) {
    const raw = Buffer.isBuffer(rawOrObj) ? rawOrObj.toString("utf8") : rawOrObj;
    bytes = Buffer.byteLength(raw, "utf8");
    if (bytes === 0) return { ok: false, kind: "mcp-tools", bytes: 0, count: 0, errors: ["mcp-tools is empty"], warnings };
    if (bytes > maxBytes) {
      return { ok: false, kind: "mcp-tools", bytes, count: 0, errors: [`mcp-tools exceeds ${maxBytes} bytes (${bytes})`], warnings };
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return { ok: false, kind: "mcp-tools", bytes, count: 0, errors: [`mcp-tools invalid JSON: ${error.message}`], warnings };
    }
  } else {
    data = rawOrObj;
    bytes = Buffer.byteLength(JSON.stringify(rawOrObj ?? null), "utf8");
  }

  const tools = Array.isArray(data) ? data : data?.tools || data?.result?.tools;
  if (!Array.isArray(tools) || tools.length === 0) {
    errors.push("MCP tools manifest must contain a non-empty tools array");
    return { ok: false, kind: "mcp-tools", bytes, count: 0, errors, warnings };
  }

  const seenNames = new Set();
  for (let i = 0; i < tools.length; i += 1) {
    const tool = tools[i];
    const prefix = `tools[${i}]`;
    if (!isPlainObject(tool)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    if (typeof tool.name !== "string" || !tool.name.trim()) {
      errors.push(`${prefix}.name must be a non-empty string`);
    } else if (seenNames.has(tool.name)) {
      errors.push(`${prefix}.name "${tool.name}" is duplicated`);
    } else {
      seenNames.add(tool.name);
    }

    if (typeof tool.description !== "string" || !tool.description.trim()) {
      warnings.push(`${prefix} (${tool.name || "unnamed"}) is missing description`);
    }

    const schema = tool.inputSchema;
    if (!isPlainObject(schema)) {
      errors.push(`${prefix} (${tool.name || "unnamed"}) missing object inputSchema`);
    } else {
      if (schema.type !== "object") {
        errors.push(`${prefix}.inputSchema.type must be "object"`);
      }
      if (typeof schema.$schema === "string" && schema.$schema.includes("draft-07")) {
        const msg = `${prefix}.inputSchema emits JSON Schema draft-07 (${schema.$schema}); prefer draft 2020-12 or omit (mcp ts#2677/#2721)`;
        if (strictSchemaVersion) errors.push(msg);
        else warnings.push(msg);
      }
      if (Array.isArray(schema.required)) {
        const props = isPlainObject(schema.properties) ? schema.properties : {};
        for (const reqField of schema.required) {
          if (typeof reqField !== "string" || !(reqField in props)) {
            errors.push(`${prefix}.inputSchema.required lists "${reqField}" which is absent from properties`);
          }
        }
      }
    }

    if (isPlainObject(tool.outputSchema) && typeof tool.outputSchema.$schema === "string" && tool.outputSchema.$schema.includes("draft-07")) {
      const msg = `${prefix}.outputSchema emits draft-07 (${tool.outputSchema.$schema}); strict 2020-12 clients reject it (mcp ts#2721)`;
      if (strictSchemaVersion) errors.push(msg);
      else warnings.push(msg);
    }
  }

  return { ok: errors.length === 0, kind: "mcp-tools", bytes, count: tools.length, errors, warnings };
}

/**
 * Validates x402 descriptors and 402 PAYMENT-REQUIRED header budget (<8KB per x402#3803).
 */
export function validateX402Descriptor(
  rawOrObj,
  {
    rawHeaderValue = null,
    maxHeaderBytes = MAX_402_HEADER_BYTES,
    maxBytes = DEFAULT_MAX_COLLECTION_BYTES,
  } = {}
) {
  const errors = [];
  const warnings = [];

  if (typeof rawHeaderValue === "string") {
    const headerBytes = Buffer.byteLength(rawHeaderValue, "utf8");
    if (headerBytes > maxHeaderBytes) {
      errors.push(`PAYMENT-REQUIRED header is ${headerBytes}B, exceeding ${maxHeaderBytes}B aiohttp/Node safety budget (x402#3803)`);
    }
  }

  const parsed = parseInputDocument(rawOrObj, { maxBytes, label: "x402" });
  if (parsed.error) {
    return { ok: false, kind: "x402", bytes: parsed.bytes, errors: [...errors, parsed.error], warnings };
  }
  const data = parsed.data;

  const accepts = Array.isArray(data.accepts)
    ? data.accepts
    : Array.isArray(data.items)
      ? data.items
      : Array.isArray(data.routes)
        ? data.routes
        : Array.isArray(data.resources)
          ? data.resources
          : null;

  if (!accepts || accepts.length === 0) {
    if (typeof data.x402Version === "number" || typeof data.version === "string" || typeof data.version === "number") {
      warnings.push("x402 document declares version metadata without an accepts/routes/resources array");
    } else {
      errors.push("x402 descriptor missing accepts, routes, or resources array");
    }
  } else {
    for (let i = 0; i < accepts.length; i += 1) {
      const item = accepts[i];
      if (!isPlainObject(item)) continue;
      if (typeof item.network === "string" && !CAIP2_RE.test(item.network)) {
        warnings.push(`x402 entry[${i}].network "${item.network}" is not CAIP-2 format (e.g., eip155:8453)`);
      }
      const amt = item.amount ?? item.maxAmountRequired;
      if (amt !== undefined) {
        const str = String(amt);
        if (!/^\d+$/.test(str) || BigInt(str) <= 0n) {
          errors.push(`x402 entry[${i}] atomic amount "${str}" must be a positive integer string`);
        }
      }
      if (typeof item.payTo === "string" && item.payTo.trim().length < 20) {
        errors.push(`x402 entry[${i}].payTo "${item.payTo}" appears malformed`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    kind: "x402",
    bytes: parsed.bytes,
    entryCount: accepts ? accepts.length : 0,
    errors,
    warnings,
  };
}

/**
 * Validates Mozilla cq v1 knowledge units list (e.g. /commons/units.json).
 */
export function validateCqKnowledgeUnits(rawOrObj, { maxBytes = DEFAULT_MAX_COLLECTION_BYTES } = {}) {
  const errors = [];
  const warnings = [];
  let data;
  let bytes = 0;

  if (typeof rawOrObj === "string" || Buffer.isBuffer(rawOrObj)) {
    const raw = Buffer.isBuffer(rawOrObj) ? rawOrObj.toString("utf8") : rawOrObj;
    bytes = Buffer.byteLength(raw, "utf8");
    if (bytes === 0) return { ok: false, kind: "cq-units", bytes: 0, count: 0, errors: ["cq-units is empty"], warnings };
    if (bytes > maxBytes) {
      return { ok: false, kind: "cq-units", bytes, count: 0, errors: [`cq-units exceeds ${maxBytes} bytes (${bytes})`], warnings };
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return { ok: false, kind: "cq-units", bytes, count: 0, errors: [`cq-units invalid JSON: ${error.message}`], warnings };
    }
  } else {
    data = rawOrObj;
    bytes = Buffer.byteLength(JSON.stringify(rawOrObj ?? null), "utf8");
  }

  const units = Array.isArray(data) ? data : data?.data || data?.units;
  if (!Array.isArray(units) || units.length === 0) {
    return { ok: false, kind: "cq-units", bytes, count: 0, errors: ["cq knowledge list must contain a non-empty array"], warnings };
  }

  const ids = new Set();
  for (let i = 0; i < units.length; i += 1) {
    const u = units[i];
    const p = `units[${i}]`;
    if (!isPlainObject(u)) {
      errors.push(`${p} must be an object`);
      continue;
    }
    if (typeof u.id !== "string" || !KU_ID_RE.test(u.id)) {
      errors.push(`${p}.id "${u.id}" does not match ku_<32 hex>`);
    } else if (ids.has(u.id)) {
      errors.push(`${p}.id "${u.id}" is duplicated`);
    } else {
      ids.add(u.id);
    }

    if (!Array.isArray(u.domains) || u.domains.length < 1 || u.domains.length > 16) {
      errors.push(`${p}.domains must have 1 to 16 entries`);
    } else {
      for (const d of u.domains) {
        if (typeof d !== "string" || !d.trim() || codePointLength(d) > 64) {
          errors.push(`${p}.domains contains invalid tag "${d}"`);
        }
      }
    }

    if (!isPlainObject(u.insight)) {
      errors.push(`${p}.insight object required`);
    } else {
      for (const [field, maxLen] of [
        ["summary", 500],
        ["detail", 8000],
        ["action", 2000],
      ]) {
        const val = u.insight[field];
        if (typeof val !== "string" || !val.trim()) {
          errors.push(`${p}.insight.${field} must be a non-empty string`);
        } else if (codePointLength(val) > maxLen) {
          errors.push(`${p}.insight.${field} length ${codePointLength(val)} exceeds ceiling ${maxLen}`);
        }
      }
    }

    if (isPlainObject(u.evidence) && u.evidence.confidence !== undefined) {
      const c = u.evidence.confidence;
      if (typeof c !== "number" || Number.isNaN(c) || c < 0 || c > 1) {
        errors.push(`${p}.evidence.confidence must be between 0.0 and 1.0`);
      }
    }
  }

  return { ok: errors.length === 0, kind: "cq-units", bytes, count: units.length, errors, warnings };
}

/**
 * Validates Mozilla cq v1 /.well-known/cq-node.json discovery document.
 */
export function validateCqNodeDiscovery(rawOrObj, { maxBytes = DEFAULT_MAX_CARD_BYTES } = {}) {
  const errors = [];
  const warnings = [];
  const parsed = parseInputDocument(rawOrObj, { maxBytes, label: "cq-node.json" });
  if (parsed.error) {
    return { ok: false, kind: "cq-node", bytes: parsed.bytes, errors: [parsed.error], warnings };
  }
  const data = parsed.data;

  if (data.version !== 1) errors.push("cq-node.version must be integer 1");
  checkHttpsUrl(data.api_base_url, "cq-node.api_base_url", errors);
  if (typeof data.api_version !== "string" || !CQ_API_VERSION_RE.test(data.api_version)) {
    errors.push('cq-node.api_version must match "^v\\d+$"');
  }
  if (data.node_name !== undefined && (typeof data.node_name !== "string" || codePointLength(data.node_name) > 200)) {
    errors.push("cq-node.node_name must be a string <= 200 characters");
  }
  return { ok: errors.length === 0, kind: "cq-node", bytes: parsed.bytes, errors, warnings };
}
