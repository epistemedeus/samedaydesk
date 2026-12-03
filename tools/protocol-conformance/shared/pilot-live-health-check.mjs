#!/usr/bin/env node
// Unified read-only cross-site live health and regression CLI (Plan 31/32 NF-1 / L30-P4).
// Verifies ein.llc, samedaydesk.com, and neomorphic.io for:
//   - HTTP 200 on core HTML, API catalog, Agent Commons (cq v1), and agent discovery surfaces
//   - Both-order Accept: text/markdown negotiation with Cache-Control / Vary safety
//   - llms.txt, start.md, /.well-known/agent-card.json, /.well-known/mcp/server-card.json
//   - SameDayDesk /.well-known/x402 descriptor and 402 payment header budget (<8KB, x402#3803)
//   - Neomorphic Agent Commons (/commons/, /commons/units.json, /commons/skill.md, optional cq-node API)
//   - sitemap.xml, robots.txt, and homepage JSON-LD
//   - Zero em/en dashes, zero cross-brand legal/identity leaks, zero internal codename leaks
//
// Strictly read-only: GET only, no credentials, no writes, no signing, no spend.

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const SITEMAP_MAX_BYTES = 5 * 1024 * 1024;
const MAX_CARD_BYTES = 150 * 1024;
export const DEFAULT_HEADER_BUDGET_BYTES = 8192;
const DEFAULT_MIN_COMMONS_UNITS = 40;
const KU_ID_RE = /^ku_[0-9a-f]{32}$/;

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const AGENT_USER_AGENT = "Pilot-Live-Health-Check/1.0 (+https://github.com/epistemedeus/pilot)";

export const DEFAULT_SITES = Object.freeze([
  Object.freeze({
    id: "ein",
    label: "EIN.LLC",
    origin: "https://ein.llc",
    aliases: ["ein", "ein.llc", "https://ein.llc"],
    expectedProviderOrgs: ["EIN.LLC"],
    forbiddenProviderOrgs: ["Neomorphic LLC", "Neomorphic", "SameDayDesk"],
    markdownPaths: ["/"],
  }),
  Object.freeze({
    id: "samedaydesk",
    label: "SameDayDesk",
    origin: "https://samedaydesk.com",
    agentsOrigin: "https://agents.samedaydesk.com",
    aliases: ["samedaydesk", "sds", "samedaydesk.com", "https://samedaydesk.com"],
    expectedProviderOrgs: ["SameDayDesk"],
    forbiddenProviderOrgs: ["Neomorphic LLC", "Neomorphic", "EIN.LLC"],
    markdownPaths: ["/"],
  }),
  Object.freeze({
    id: "neomorphic",
    label: "Neomorphic",
    origin: "https://neomorphic.io",
    commonsApiOrigin: "https://api.neomorphic.io",
    aliases: ["neomorphic", "neo", "neomorphic.io", "https://neomorphic.io"],
    expectedProviderOrgs: ["Neomorphic", "Neomorphic LLC", "Neomorphic House"],
    forbiddenProviderOrgs: ["EIN.LLC", "SameDayDesk"],
    markdownPaths: ["/"],
  }),
]);

const INTERNAL_LEAK_RE =
  /\b(?:Sol handoff|owner QA|private controller|Alpha (?:desk|hunt|round)|N-(?:LAB|BTY)-\d+|H15-BEE|configured workbench|operator (?:handoff|queue|review)|(?:lane|gate|stage) [A-Z]\d?)\b/gi;

const DASH_CHAR_RE = /[\u2013\u2014]/g;

const CHALLENGE_MARKERS = [
  /checking your browser/i,
  /just a moment\.\.\./i,
  /cf-browser-verification/i,
  /challenge-platform/i,
];

function decodeHtmlEntities(input) {
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|nbsp|amp|quot|apos|rsquo|lsquo|ndash|mdash|lt|gt);/gi,
    (entity, code) => {
      const named = {
        nbsp: " ",
        amp: "&",
        quot: '"',
        apos: "'",
        rsquo: "'",
        lsquo: "'",
        ndash: "\u2013",
        mdash: "\u2014",
        lt: "<",
        gt: ">",
      };
      if (code[0] !== "#") return named[code.toLowerCase()] ?? entity;
      const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      if (!Number.isFinite(value) || value <= 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) {
        return "\ufffd";
      }
      return String.fromCodePoint(value);
    }
  );
}

export function extractVisibleHtmlText(html) {
  const withoutIgnored = String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(?:br|\/p|\/h[1-6]|\/li|\/div|\/tr|\/section|\/dt|\/dd|\/a|\/button|\/td|\/th)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withoutIgnored)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

export function extractJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(String(html || ""))) !== null) {
    const raw = match[1].trim();
    try {
      const parsed = JSON.parse(raw);
      const hasContext =
        Boolean(parsed && typeof parsed === "object" && ("@context" in parsed || "@graph" in parsed)) ||
        (Array.isArray(parsed) && parsed.some((item) => item && typeof item === "object" && "@context" in item));
      blocks.push({ valid: true, hasContext, parsed });
    } catch (error) {
      blocks.push({ valid: false, hasContext: false, error: String(error?.message || error) });
    }
  }
  return blocks;
}

function snippetAround(text, index, length) {
  const start = Math.max(0, index - 30);
  const end = Math.min(text.length, index + length + 30);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

export function findDashes(text) {
  const findings = [];
  const source = String(text || "");
  for (const match of source.matchAll(DASH_CHAR_RE)) {
    const ch = match[0];
    findings.push({
      char: ch === "\u2014" ? "U+2014 (em dash)" : "U+2013 (en dash)",
      index: match.index,
      snippet: snippetAround(source, match.index, ch.length),
    });
  }
  return findings;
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
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      collectJsonStrings(child, path ? `${path}.${key}` : key, out);
    }
  }
  return out;
}

// Technical download/source URLs explicitly published on SameDayDesk (query-key archive/source).
const ALLOWED_TECHNICAL_URL_RE =
  /https?:\/\/(?:neomorphic\.io\/downloads\/query-key\/[^\s)"']+|github\.com\/epistemedeus\/neomorphic-io\b[^\s)"']*)/gi;

export function findCrossBrandLeaks(text, siteId, { surface = "page" } = {}) {
  const findings = [];
  const source = String(text || "");
  const scrubbed = siteId === "samedaydesk" ? source.replace(ALLOWED_TECHNICAL_URL_RE, " ") : source;

  const rules = [];
  if (siteId === "ein") {
    rules.push(
      { rule: "cross-brand-legal", re: /\bNeomorphic LLC\b/gi },
      { rule: "cross-brand-legal", re: /\b(?:portfolio (?:product|service|boundary)|trade name or DBA)\b/gi },
      { rule: "cross-brand-identity", re: /\bagentverse\b/gi },
      { rule: "cross-brand-sibling", re: /\b(?:SameDayDesk|samedaydesk\.com|Neomorphic|neomorphic\.io)\b/gi }
    );
  } else if (siteId === "samedaydesk") {
    rules.push(
      { rule: "cross-brand-legal", re: /\bNeomorphic LLC\b/gi },
      { rule: "cross-brand-legal", re: /\b(?:portfolio (?:product|service|boundary)|trade name or DBA)\b/gi },
      { rule: "cross-brand-sibling", re: /\b(?:EIN\.LLC|ein\.llc)\b/gi },
      { rule: "cross-brand-identity", re: /\bagentverse\b/gi }
    );
  } else if (siteId === "neomorphic") {
    rules.push(
      { rule: "cross-brand-legal", re: /\b(?:trade name or DBA|portfolio boundary)\b/gi },
      { rule: "cross-brand-sibling", re: /\b(?:EIN\.LLC|ein\.llc)\b/gi }
    );
  }

  for (const { rule, re } of rules) {
    for (const match of scrubbed.matchAll(re)) {
      findings.push({
        rule,
        surface,
        match: match[0],
        snippet: snippetAround(scrubbed, match.index, match[0].length),
      });
    }
  }
  return findings;
}

export function findInternalLeaks(text, { surface = "page" } = {}) {
  const findings = [];
  const source = String(text || "");
  for (const match of source.matchAll(INTERNAL_LEAK_RE)) {
    findings.push({
      rule: "internal-name",
      surface,
      match: match[0],
      snippet: snippetAround(source, match.index, match[0].length),
    });
  }
  return findings;
}

export function validateOriginUrl(raw, { allowLocal = false } = {}) {
  const url = new URL(raw);
  if (url.username || url.password || url.hash) {
    throw new Error(`Origin must be credential-free without fragment: ${raw}`);
  }
  const isLocal = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1";
  if (url.protocol === "https:") return url.origin;
  if (allowLocal && url.protocol === "http:" && isLocal) return url.origin;
  throw new Error(`Origin must use HTTPS (pass --allow-local for localhost): ${raw}`);
}

function getHeader(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") return headers.get(name) || "";
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v.join(", ") : String(v ?? "");
  }
  return "";
}

function parseVaryTokens(varyValue) {
  return String(varyValue || "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

export function checkCacheControlAndVary(headers) {
  const cacheControl = getHeader(headers, "cache-control");
  const vary = getHeader(headers, "vary");
  const ccLower = cacheControl.toLowerCase();
  const varyTokens = parseVaryTokens(vary);

  const hasNonSharedCacheControl =
    /\b(?:private|no-store|no-cache)\b/.test(ccLower) ||
    /\bs-maxage\s*=\s*0\b/.test(ccLower) ||
    /\bmax-age\s*=\s*0\b/.test(ccLower);
  const variesOnAccept = varyTokens.includes("accept") || varyTokens.includes("*");

  return {
    cacheControl,
    vary,
    hasNonSharedCacheControl,
    variesOnAccept,
    safeForNegotiation: hasNonSharedCacheControl && variesOnAccept,
    safeAgainstSharedPoisoning: hasNonSharedCacheControl || variesOnAccept,
  };
}

export function measurePaymentHeaderBytes(headers) {
  let paymentHeaderBytes = 0;
  let totalHeaderBytes = 0;
  let paymentHeaderFound = false;
  if (!headers) return { paymentHeaderFound, paymentHeaderBytes, totalHeaderBytes };
  const entries = typeof headers.entries === "function" ? Array.from(headers.entries()) : Object.entries(headers);
  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey).toLowerCase();
    const val = Array.isArray(rawVal) ? rawVal.join(", ") : String(rawVal ?? "");
    totalHeaderBytes += Buffer.byteLength(`${key}: ${val}\r\n`, "utf8");
    if (key === "payment-required" || key === "www-authenticate" || key === "x-payment-required") {
      paymentHeaderFound = true;
      const valBytes = Buffer.byteLength(val, "utf8");
      if (valBytes > paymentHeaderBytes) paymentHeaderBytes = valBytes;
    }
  }
  return { paymentHeaderFound, paymentHeaderBytes, totalHeaderBytes };
}

async function fetchBounded(url, { fetchImpl = fetch, headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const started = Date.now();
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers,
  });
  const contentLength = Number(getHeader(response.headers, "content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Response from ${url} exceeds ${maxBytes} bytes (${contentLength})`);
  }
  const body = await response.text();
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > maxBytes) {
    throw new Error(`Response body from ${url} exceeds ${maxBytes} bytes (${bytes})`);
  }
  return {
    url,
    status: response.status,
    ok: response.status === 200,
    headers: response.headers,
    contentType: getHeader(response.headers, "content-type"),
    body,
    bytes,
    elapsedMs: Date.now() - started,
  };
}

function isHtmlContentType(contentType) {
  return /\btext\/html\b/i.test(String(contentType || ""));
}

function isMarkdownContentType(contentType) {
  return /\btext\/markdown\b/i.test(String(contentType || ""));
}

function looksLikeHtmlDocument(body) {
  const trimmed = String(body || "").trimStart();
  return /^<!doctype\s+html\b/i.test(trimmed) || /^<html\b/i.test(trimmed);
}

function looksLikeChallengePage(body) {
  const sample = String(body || "").slice(0, 8192);
  return CHALLENGE_MARKERS.some((re) => re.test(sample));
}

export function validateAgentCardSurface(text, siteConfig) {
  const schemaErrors = [];
  const brandPolicyErrors = [];
  const bytes = Buffer.byteLength(String(text || ""), "utf8");
  if (bytes === 0) {
    return { ok: false, schemaOk: false, brandPolicyOk: true, schemaErrors: ["empty response"], brandPolicyErrors: [], errors: ["empty response"], bytes };
  }
  if (bytes > MAX_CARD_BYTES) schemaErrors.push(`exceeds ${MAX_CARD_BYTES} bytes (${bytes})`);

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    const err = `invalid JSON: ${error.message}`;
    return { ok: false, schemaOk: false, brandPolicyOk: true, schemaErrors: [err], brandPolicyErrors: [], errors: [err], bytes };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    const err = "root must be a JSON object";
    return { ok: false, schemaOk: false, brandPolicyOk: true, schemaErrors: [err], brandPolicyErrors: [], errors: [err], bytes };
  }

  for (const field of ["name", "description", "version"]) {
    if (typeof data[field] !== "string" || !data[field].trim()) {
      schemaErrors.push(`missing non-empty string field "${field}"`);
    }
  }

  const hasSupportedInterfaces = Array.isArray(data.supportedInterfaces) && data.supportedInterfaces.length > 0;
  const hasLegacyUrl = typeof data.url === "string" && data.url.startsWith("https://");
  if (!hasSupportedInterfaces && !hasLegacyUrl) {
    schemaErrors.push("missing non-empty supportedInterfaces (A2A v1.0) or HTTPS url");
  }
  if (hasSupportedInterfaces) {
    for (let i = 0; i < data.supportedInterfaces.length; i += 1) {
      const iface = data.supportedInterfaces[i];
      if (!iface || typeof iface !== "object") {
        schemaErrors.push(`supportedInterfaces[${i}] must be an object`);
        continue;
      }
      if (typeof iface.url !== "string" || !iface.url.startsWith("https://")) {
        schemaErrors.push(`supportedInterfaces[${i}].url must be HTTPS`);
      }
      if (typeof iface.protocolBinding !== "string" || !iface.protocolBinding.trim()) {
        schemaErrors.push(`supportedInterfaces[${i}].protocolBinding missing`);
      }
      if (typeof iface.protocolVersion !== "string" || !iface.protocolVersion.trim()) {
        schemaErrors.push(`supportedInterfaces[${i}].protocolVersion missing`);
      }
    }
  }

  if (!Array.isArray(data.skills) || data.skills.length === 0) {
    schemaErrors.push("missing non-empty skills array");
  }

  // Official A2A v1.0 AgentProvider schema: optional object; when present, both non-empty
  // string `organization` and valid HTTPS `url` are required. Schema does NOT require a
  // registered legal entity suffix; Pilot facing-brand policy is checked separately below.
  let providerOrg = null;
  let providerOrgFlagged = false;
  if (data.provider !== undefined) {
    if (!data.provider || typeof data.provider !== "object" || Array.isArray(data.provider)) {
      schemaErrors.push("provider must be an object");
    } else {
      if (typeof data.provider.organization !== "string" || !data.provider.organization.trim()) {
        schemaErrors.push("provider.organization must be a non-empty string");
      } else {
        providerOrg = data.provider.organization;
        const forbidden = siteConfig.forbiddenProviderOrgs || [];
        if (forbidden.some((item) => item.toLowerCase() === providerOrg.trim().toLowerCase())) {
          providerOrgFlagged = true;
          const expected = (siteConfig.expectedProviderOrgs || [siteConfig.label]).join(" / ");
          brandPolicyErrors.push(
            `[pilot-brand-policy] provider.organization cross-brand leak: "${providerOrg}" on ${siteConfig.id} (A2A v1.0 schema valid, but 06-SELLING-RULES.md §3/§7 restricts legal operator name to Terms/Privacy; expected facing brand ${expected})`
          );
        }
      }
      if (typeof data.provider.url !== "string" || !data.provider.url.startsWith("https://")) {
        schemaErrors.push("provider.url must be HTTPS");
      }
    }
  }

  const strings = collectJsonStrings(data);
  const dashes = [];
  const crossBrand = [];
  const internalLeaks = [];
  for (const entry of strings) {
    for (const d of findDashes(entry.value)) dashes.push({ ...d, path: entry.path });
    for (const b of findCrossBrandLeaks(entry.value, siteConfig.id, { surface: `agent-card:${entry.path}` })) {
      crossBrand.push(b);
    }
    for (const l of findInternalLeaks(entry.value, { surface: `agent-card:${entry.path}` })) {
      internalLeaks.push(l);
    }
  }
  if (dashes.length) brandPolicyErrors.push(`[pilot-brand-policy] contains ${dashes.length} em/en dash(es)`);
  const nonProviderCrossBrand = providerOrgFlagged
    ? crossBrand.filter((c) => c.surface !== "agent-card:provider.organization")
    : crossBrand;
  if (nonProviderCrossBrand.length) {
    brandPolicyErrors.push(`[pilot-brand-policy] contains ${nonProviderCrossBrand.length} cross-brand leak(s)`);
  }
  if (internalLeaks.length) {
    brandPolicyErrors.push(`[pilot-brand-policy] contains ${internalLeaks.length} internal-name leak(s)`);
  }

  const errors = [...schemaErrors, ...brandPolicyErrors];
  return {
    ok: errors.length === 0,
    schemaOk: schemaErrors.length === 0,
    brandPolicyOk: brandPolicyErrors.length === 0,
    bytes,
    name: data.name || null,
    version: data.version || null,
    skillCount: Array.isArray(data.skills) ? data.skills.length : 0,
    providerOrganization: providerOrg,
    dashes,
    crossBrand,
    internalLeaks,
    schemaErrors,
    brandPolicyErrors,
    errors,
  };
}

export function validateServerCardSurface(text, siteConfig) {
  const errors = [];
  const bytes = Buffer.byteLength(String(text || ""), "utf8");
  if (bytes === 0) return { ok: false, errors: ["empty response"], bytes };
  if (bytes > MAX_CARD_BYTES) errors.push(`exceeds ${MAX_CARD_BYTES} bytes (${bytes})`);

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`invalid JSON: ${error.message}`], bytes };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ["root must be a JSON object"], bytes };
  }

  const name = data.name || data.serverInfo?.name;
  const version = data.version || data.serverInfo?.version;
  if (typeof name !== "string" || !name.trim()) errors.push("missing non-empty name");
  if (typeof version !== "string" || !version.trim()) errors.push("missing non-empty version");

  const remotes = Array.isArray(data.remotes) ? data.remotes : [];
  const hasTransportEndpoint =
    typeof data.transport?.endpoint === "string" && data.transport.endpoint.startsWith("https://");
  if (remotes.length === 0 && !hasTransportEndpoint) {
    errors.push("missing non-empty remotes array or HTTPS transport.endpoint");
  }
  for (let i = 0; i < remotes.length; i += 1) {
    const remote = remotes[i];
    if (!remote || typeof remote !== "object") {
      errors.push(`remotes[${i}] must be an object`);
      continue;
    }
    if (typeof remote.type !== "string" || !remote.type.trim()) {
      errors.push(`remotes[${i}].type missing`);
    }
    if (typeof remote.url !== "string" || !remote.url.startsWith("https://")) {
      errors.push(`remotes[${i}].url must be HTTPS`);
    }
  }

  const strings = collectJsonStrings(data);
  const dashes = [];
  const crossBrand = [];
  const internalLeaks = [];
  for (const entry of strings) {
    for (const d of findDashes(entry.value)) dashes.push({ ...d, path: entry.path });
    for (const b of findCrossBrandLeaks(entry.value, siteConfig.id, { surface: `server-card:${entry.path}` })) {
      crossBrand.push(b);
    }
    for (const l of findInternalLeaks(entry.value, { surface: `server-card:${entry.path}` })) {
      internalLeaks.push(l);
    }
  }
  if (dashes.length) errors.push(`contains ${dashes.length} em/en dash(es)`);
  if (crossBrand.length) errors.push(`contains ${crossBrand.length} cross-brand leak(s)`);
  if (internalLeaks.length) errors.push(`contains ${internalLeaks.length} internal-name leak(s)`);

  return {
    ok: errors.length === 0,
    bytes,
    name: name || null,
    version: version || null,
    remoteCount: remotes.length,
    dashes,
    crossBrand,
    internalLeaks,
    errors,
  };
}

export function validateSitemapXml(xml, origin) {
  const errors = [];
  const source = String(xml || "");
  if (!/<(?:urlset|sitemapindex)\b/i.test(source)) {
    errors.push("sitemap.xml missing <urlset> or <sitemapindex> root element");
  }
  const locs = [...source.matchAll(/<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi)].map((m) => m[1].trim());
  if (locs.length === 0) {
    errors.push("sitemap.xml contains zero <loc> entries");
  }
  const originHost = new URL(origin).host.toLowerCase();
  const matchingHost = locs.filter((loc) => {
    try {
      return new URL(loc).host.toLowerCase() === originHost;
    } catch {
      return false;
    }
  });
  if (locs.length > 0 && matchingHost.length === 0) {
    errors.push(`sitemap.xml contains no <loc> URLs for host ${originHost}`);
  }
  return {
    ok: errors.length === 0,
    urlCount: locs.length,
    matchingOriginCount: matchingHost.length,
    errors,
  };
}

export function validateRobotsTxt(text) {
  const errors = [];
  const source = String(text || "");
  if (!source.trim()) {
    return { ok: false, errors: ["robots.txt is empty"] };
  }
  const lines = source.split(/\r?\n/).map((line) => line.replace(/#.*$/, "").trim()).filter(Boolean);
  let activeAgents = [];
  let sawRuleAfterAgent = false;
  const blockedRootAgents = [];
  const protectedAgents = new Set(["*", "googlebot", "bingbot", "oai-searchbot", "perplexitybot"]);

  for (const line of lines) {
    const uaMatch = /^user-agent:\s*(.+)$/i.exec(line);
    if (uaMatch) {
      if (sawRuleAfterAgent) {
        activeAgents = [];
        sawRuleAfterAgent = false;
      }
      activeAgents.push(uaMatch[1].trim().toLowerCase());
      continue;
    }
    const disallowMatch = /^disallow:\s*(.*)$/i.exec(line);
    if (disallowMatch) {
      sawRuleAfterAgent = true;
      if (disallowMatch[1].trim() === "/") {
        for (const ua of activeAgents) {
          if (protectedAgents.has(ua)) blockedRootAgents.push(ua);
        }
      }
    } else if (/^allow:/i.test(line)) {
      sawRuleAfterAgent = true;
    }
  }

  if (blockedRootAgents.length) {
    errors.push(`robots.txt disallows "/" for protected user-agent(s): ${[...new Set(blockedRootAgents)].join(", ")}`);
  }
  const hasSitemap = /^sitemap:\s*https?:\/\//im.test(source);
  return {
    ok: errors.length === 0,
    hasSitemap,
    blockedRootAgents: [...new Set(blockedRootAgents)],
    errors,
  };
}

export async function checkBothOrderMarkdownNegotiation(
  origin,
  path,
  siteConfig,
  {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    browserUa = BROWSER_USER_AGENT,
    agentUa = AGENT_USER_AGENT,
  } = {}
) {
  const targetUrl = new URL(path, origin).toString();
  const htmlHeaders = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "user-agent": browserUa };
  const mdHeaders = { accept: "text/markdown, text/html;q=0.8", "user-agent": agentUa };

  const fetchHtml = () => fetchBounded(targetUrl, { fetchImpl, headers: htmlHeaders, timeoutMs, maxBytes });
  const fetchMd = () => fetchBounded(targetUrl, { fetchImpl, headers: mdHeaders, timeoutMs, maxBytes });

  // Order A: HTML -> Markdown -> HTML (proves Markdown request does not poison browser HTML cache)
  const aHtml1 = await fetchHtml();
  const aMd = await fetchMd();
  const aHtml2 = await fetchHtml();

  // Order B: Markdown -> HTML -> Markdown (proves HTML request does not poison Markdown cache)
  const bMd1 = await fetchMd();
  const bHtml = await fetchHtml();
  const bMd2 = await fetchMd();

  const errors = [];
  const summarizeStep = (label, res, expectedKind) => {
    const cache = checkCacheControlAndVary(res.headers);
    const stepErrors = [];
    if (res.status !== 200) stepErrors.push(`${label}: HTTP ${res.status} (expected 200)`);
    if (expectedKind === "html") {
      if (!isHtmlContentType(res.contentType)) {
        stepErrors.push(`${label}: content-type "${res.contentType}" is not text/html`);
      }
      if (!looksLikeHtmlDocument(res.body)) {
        stepErrors.push(`${label}: body does not look like an HTML document`);
      }
    } else if (expectedKind === "markdown") {
      if (!isMarkdownContentType(res.contentType)) {
        stepErrors.push(`${label}: content-type "${res.contentType}" is not text/markdown`);
      }
      if (looksLikeHtmlDocument(res.body)) {
        stepErrors.push(`${label}: returned HTML markup instead of Markdown`);
      }
      if (!res.body.trim()) {
        stepErrors.push(`${label}: empty Markdown response`);
      }
      if (!cache.hasNonSharedCacheControl) {
        stepErrors.push(`${label}: missing non-shared Cache-Control directive (got "${cache.cacheControl || "none"}")`);
      }
      if (!cache.variesOnAccept) {
        stepErrors.push(`${label}: missing Vary: Accept header (got "${cache.vary || "none"}")`);
      }
    }
    errors.push(...stepErrors);
    return {
      label,
      expectedKind,
      status: res.status,
      contentType: res.contentType,
      bytes: res.bytes,
      cacheControl: cache.cacheControl,
      vary: cache.vary,
      hasNonSharedCacheControl: cache.hasNonSharedCacheControl,
      variesOnAccept: cache.variesOnAccept,
      ok: stepErrors.length === 0,
      errors: stepErrors,
    };
  };

  const steps = [
    summarizeStep("html_first.1_html", aHtml1, "html"),
    summarizeStep("html_first.2_markdown", aMd, "markdown"),
    summarizeStep("html_first.3_html_after_markdown", aHtml2, "html"),
    summarizeStep("markdown_first.1_markdown", bMd1, "markdown"),
    summarizeStep("markdown_first.2_html_after_markdown", bHtml, "html"),
    summarizeStep("markdown_first.3_markdown_after_html", bMd2, "markdown"),
  ];

  // Check copy hygiene on the negotiated markdown body when markdown was actually served.
  const markdownBody = isMarkdownContentType(aMd.contentType)
    ? aMd.body
    : isMarkdownContentType(bMd1.contentType)
      ? bMd1.body
      : "";
  const dashes = markdownBody ? findDashes(markdownBody) : [];
  const crossBrand = markdownBody
    ? findCrossBrandLeaks(markdownBody, siteConfig.id, { surface: `markdown:${path}` })
    : [];
  const internalLeaks = markdownBody ? findInternalLeaks(markdownBody, { surface: `markdown:${path}` }) : [];
  if (dashes.length) errors.push(`markdown ${path}: contains ${dashes.length} em/en dash(es)`);
  if (crossBrand.length) errors.push(`markdown ${path}: contains ${crossBrand.length} cross-brand leak(s)`);
  if (internalLeaks.length) errors.push(`markdown ${path}: contains ${internalLeaks.length} internal-name leak(s)`);

  return {
    ok: errors.length === 0,
    url: targetUrl,
    path,
    steps,
    dashes,
    crossBrand,
    internalLeaks,
    errors,
  };
}

export async function checkSiteHealth(
  siteConfig,
  {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    headerBudgetBytes = DEFAULT_HEADER_BUDGET_BYTES,
    minCommonsUnits = DEFAULT_MIN_COMMONS_UNITS,
    includeCommonsApi = false,
    requireCommonsApi = false,
    markdownPaths,
  } = {}
) {
  const origin = siteConfig.origin;
  const checks = {};
  const errors = [];
  const warnings = [];

  // 1. Homepage HTML + JSON-LD + visible copy hygiene
  try {
    const home = await fetchBounded(new URL("/", origin).toString(), {
      fetchImpl,
      headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "user-agent": BROWSER_USER_AGENT },
      timeoutMs,
      maxBytes,
    });
    const homeErrors = [];
    if (home.status !== 200) homeErrors.push(`HTTP ${home.status} (expected 200)`);
    if (!isHtmlContentType(home.contentType)) homeErrors.push(`content-type "${home.contentType}" is not text/html`);
    if (looksLikeChallengePage(home.body)) homeErrors.push("homepage returned an anti-bot/challenge page");
    const visibleText = extractVisibleHtmlText(home.body);
    if (visibleText.length < 40) homeErrors.push("homepage visible text is unexpectedly short");
    const jsonLd = extractJsonLdBlocks(home.body);
    const invalidJsonLd = jsonLd.filter((b) => !b.valid);
    if (jsonLd.length === 0) homeErrors.push("homepage missing application/ld+json structured data");
    if (invalidJsonLd.length) homeErrors.push(`homepage has ${invalidJsonLd.length} invalid JSON-LD block(s)`);
    const dashes = findDashes(visibleText);
    const crossBrand = findCrossBrandLeaks(visibleText, siteConfig.id, { surface: "home:html" });
    const internalLeaks = findInternalLeaks(visibleText, { surface: "home:html" });
    if (dashes.length) homeErrors.push(`homepage contains ${dashes.length} em/en dash(es)`);
    if (crossBrand.length) homeErrors.push(`homepage contains ${crossBrand.length} cross-brand leak(s)`);
    if (internalLeaks.length) homeErrors.push(`homepage contains ${internalLeaks.length} internal-name leak(s)`);
    checks.homepage = {
      ok: homeErrors.length === 0,
      status: home.status,
      contentType: home.contentType,
      bytes: home.bytes,
      elapsedMs: home.elapsedMs,
      jsonLdCount: jsonLd.length,
      dashes,
      crossBrand,
      internalLeaks,
      errors: homeErrors,
    };
    errors.push(...homeErrors.map((e) => `homepage: ${e}`));
  } catch (error) {
    const msg = String(error?.message || error);
    checks.homepage = { ok: false, errors: [msg] };
    errors.push(`homepage: ${msg}`);
  }

  // 2. Both-order Accept: text/markdown + Cache-Control / Vary safety
  const paths = markdownPaths?.length ? markdownPaths : siteConfig.markdownPaths || ["/"];
  checks.markdownNegotiation = [];
  for (const path of paths) {
    try {
      const mdResult = await checkBothOrderMarkdownNegotiation(origin, path, siteConfig, {
        fetchImpl,
        timeoutMs,
        maxBytes,
      });
      checks.markdownNegotiation.push(mdResult);
      errors.push(...mdResult.errors.map((e) => `markdown(${path}): ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.markdownNegotiation.push({ ok: false, path, errors: [msg] });
      errors.push(`markdown(${path}): ${msg}`);
    }
  }

  // 3. /llms.txt and /start.md
  for (const surface of [
    { key: "llmsTxt", path: "/llms.txt", expectedTypes: [/text\/plain/i, /text\/markdown/i] },
    { key: "startMd", path: "/start.md", expectedTypes: [/text\/markdown/i, /text\/plain/i] },
  ]) {
    try {
      const res = await fetchBounded(new URL(surface.path, origin).toString(), {
        fetchImpl,
        headers: { accept: "text/markdown, text/plain, */*;q=0.5", "user-agent": AGENT_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const sErrors = [];
      if (res.status !== 200) sErrors.push(`HTTP ${res.status} (expected 200)`);
      if (!surface.expectedTypes.some((re) => re.test(res.contentType))) {
        sErrors.push(`unexpected content-type "${res.contentType}"`);
      }
      if (!res.body.trim() || looksLikeHtmlDocument(res.body)) {
        sErrors.push(`${surface.path} returned empty or HTML body`);
      }
      const dashes = findDashes(res.body);
      const crossBrand = findCrossBrandLeaks(res.body, siteConfig.id, { surface: surface.path });
      const internalLeaks = findInternalLeaks(res.body, { surface: surface.path });
      if (dashes.length) sErrors.push(`contains ${dashes.length} em/en dash(es)`);
      if (crossBrand.length) sErrors.push(`contains ${crossBrand.length} cross-brand leak(s)`);
      if (internalLeaks.length) sErrors.push(`contains ${internalLeaks.length} internal-name leak(s)`);
      checks[surface.key] = {
        ok: sErrors.length === 0,
        status: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        elapsedMs: res.elapsedMs,
        dashes,
        crossBrand,
        internalLeaks,
        errors: sErrors,
      };
      errors.push(...sErrors.map((e) => `${surface.path}: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks[surface.key] = { ok: false, errors: [msg] };
      errors.push(`${surface.path}: ${msg}`);
    }
  }

  // 4. /.well-known/agent-card.json
  try {
    const res = await fetchBounded(new URL("/.well-known/agent-card.json", origin).toString(), {
      fetchImpl,
      headers: { accept: "application/json", "user-agent": AGENT_USER_AGENT },
      timeoutMs,
      maxBytes: MAX_CARD_BYTES + 65_536,
    });
    const validated = res.status === 200
      ? validateAgentCardSurface(res.body, siteConfig)
      : { ok: false, errors: [`HTTP ${res.status} (expected 200)`] };
    checks.agentCard = {
      status: res.status,
      contentType: res.contentType,
      elapsedMs: res.elapsedMs,
      ...validated,
    };
    errors.push(...validated.errors.map((e) => `agent-card.json: ${e}`));
  } catch (error) {
    const msg = String(error?.message || error);
    checks.agentCard = { ok: false, errors: [msg] };
    errors.push(`agent-card.json: ${msg}`);
  }

  // 5. /.well-known/mcp/server-card.json
  try {
    const res = await fetchBounded(new URL("/.well-known/mcp/server-card.json", origin).toString(), {
      fetchImpl,
      headers: { accept: "application/mcp-server-card+json, application/json", "user-agent": AGENT_USER_AGENT },
      timeoutMs,
      maxBytes: MAX_CARD_BYTES + 65_536,
    });
    const validated = res.status === 200
      ? validateServerCardSurface(res.body, siteConfig)
      : { ok: false, errors: [`HTTP ${res.status} (expected 200)`] };
    checks.serverCard = {
      status: res.status,
      contentType: res.contentType,
      elapsedMs: res.elapsedMs,
      ...validated,
    };
    errors.push(...validated.errors.map((e) => `server-card.json: ${e}`));
  } catch (error) {
    const msg = String(error?.message || error);
    checks.serverCard = { ok: false, errors: [msg] };
    errors.push(`server-card.json: ${msg}`);
  }

  // 6. /sitemap.xml
  try {
    const res = await fetchBounded(new URL("/sitemap.xml", origin).toString(), {
      fetchImpl,
      headers: { accept: "application/xml, text/xml, */*;q=0.5", "user-agent": AGENT_USER_AGENT },
      timeoutMs,
      maxBytes: SITEMAP_MAX_BYTES,
    });
    const validated = res.status === 200
      ? validateSitemapXml(res.body, origin)
      : { ok: false, errors: [`HTTP ${res.status} (expected 200)`] };
    checks.sitemap = {
      status: res.status,
      contentType: res.contentType,
      bytes: res.bytes,
      elapsedMs: res.elapsedMs,
      ...validated,
    };
    errors.push(...validated.errors.map((e) => `sitemap.xml: ${e}`));
  } catch (error) {
    const msg = String(error?.message || error);
    checks.sitemap = { ok: false, errors: [msg] };
    errors.push(`sitemap.xml: ${msg}`);
  }

  // 7. /robots.txt
  try {
    const res = await fetchBounded(new URL("/robots.txt", origin).toString(), {
      fetchImpl,
      headers: { accept: "text/plain", "user-agent": AGENT_USER_AGENT },
      timeoutMs,
      maxBytes,
    });
    const validated = res.status === 200
      ? validateRobotsTxt(res.body)
      : { ok: false, errors: [`HTTP ${res.status} (expected 200)`] };
    checks.robots = {
      status: res.status,
      contentType: res.contentType,
      bytes: res.bytes,
      elapsedMs: res.elapsedMs,
      ...validated,
    };
    errors.push(...validated.errors.map((e) => `robots.txt: ${e}`));
  } catch (error) {
    const msg = String(error?.message || error);
    checks.robots = { ok: false, errors: [msg] };
    errors.push(`robots.txt: ${msg}`);
  }

  // 8. Site-specific API, x402, and Agent Commons (cq v1) checks (consolidated with PR #791)
  if (siteConfig.id === "ein") {
    try {
      const res = await fetchBounded(new URL("/api/v1/service-catalog", origin).toString(), {
        fetchImpl,
        headers: { accept: "application/json", "user-agent": AGENT_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const cErrors = [];
      let parsed = null;
      if (res.status !== 200) {
        cErrors.push(`HTTP ${res.status} (expected 200)`);
      } else {
        try {
          parsed = JSON.parse(res.body);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            cErrors.push("service-catalog root must be a JSON object");
          }
        } catch (error) {
          cErrors.push(`invalid JSON: ${error.message}`);
        }
      }
      const dashes = [];
      const crossBrand = [];
      const internalLeaks = [];
      if (parsed && typeof parsed === "object") {
        for (const entry of collectJsonStrings(parsed)) {
          for (const d of findDashes(entry.value)) dashes.push({ ...d, path: entry.path });
          for (const b of findCrossBrandLeaks(entry.value, "ein", { surface: `service-catalog:${entry.path}` })) {
            crossBrand.push(b);
          }
          for (const l of findInternalLeaks(entry.value, { surface: `service-catalog:${entry.path}` })) {
            internalLeaks.push(l);
          }
        }
      }
      if (dashes.length) cErrors.push(`contains ${dashes.length} em/en dash(es)`);
      if (crossBrand.length) cErrors.push(`contains ${crossBrand.length} cross-brand leak(s)`);
      if (internalLeaks.length) cErrors.push(`contains ${internalLeaks.length} internal-name leak(s)`);
      checks.serviceCatalog = {
        ok: cErrors.length === 0,
        status: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        elapsedMs: res.elapsedMs,
        dashes,
        crossBrand,
        internalLeaks,
        errors: cErrors,
      };
      errors.push(...cErrors.map((e) => `service-catalog: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.serviceCatalog = { ok: false, errors: [msg] };
      errors.push(`service-catalog: ${msg}`);
    }
  }

  if (siteConfig.id === "samedaydesk") {
    const agentsOrigin = siteConfig.agentsOrigin || origin;
    // /.well-known/x402 descriptor
    try {
      const res = await fetchBounded(new URL("/.well-known/x402", agentsOrigin).toString(), {
        fetchImpl,
        headers: { accept: "application/json", "user-agent": AGENT_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const xErrors = [];
      if (res.status !== 200) {
        xErrors.push(`HTTP ${res.status} (expected 200)`);
      } else {
        try {
          const parsed = JSON.parse(res.body);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            xErrors.push("root must be a JSON object");
          }
        } catch (error) {
          xErrors.push(`invalid JSON: ${error.message}`);
        }
      }
      checks.x402Descriptor = {
        ok: xErrors.length === 0,
        url: new URL("/.well-known/x402", agentsOrigin).toString(),
        status: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        elapsedMs: res.elapsedMs,
        errors: xErrors,
      };
      errors.push(...xErrors.map((e) => `x402-descriptor: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.x402Descriptor = { ok: false, errors: [msg] };
      errors.push(`x402-descriptor: ${msg}`);
    }

    // 402 payment challenge header budget (<8KB per x402#3803; strictly read-only GET, zero spend)
    try {
      const challengeUrl = new URL("/commerce/seller-integrity-audit", agentsOrigin).toString();
      const res = await fetchBounded(challengeUrl, {
        fetchImpl,
        headers: { accept: "application/json", "user-agent": AGENT_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const bErrors = [];
      const budget = measurePaymentHeaderBytes(res.headers);
      if (res.status !== 402) {
        bErrors.push(`HTTP ${res.status} (expected 402)`);
      } else if (!budget.paymentHeaderFound) {
        bErrors.push("missing payment challenge header (payment-required / www-authenticate / x-payment-required)");
      }
      if (budget.totalHeaderBytes > headerBudgetBytes) {
        bErrors.push(`total headers ${budget.totalHeaderBytes}B exceed ${headerBudgetBytes}B budget (x402#3803)`);
      }
      if (budget.paymentHeaderBytes > headerBudgetBytes) {
        bErrors.push(`payment header ${budget.paymentHeaderBytes}B exceeds ${headerBudgetBytes}B budget (x402#3803)`);
      }
      checks.x402Challenge402 = {
        ok: bErrors.length === 0,
        url: challengeUrl,
        status: res.status,
        elapsedMs: res.elapsedMs,
        headerBudgetBytes,
        ...budget,
        errors: bErrors,
      };
      errors.push(...bErrors.map((e) => `x402-402-budget: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.x402Challenge402 = { ok: false, errors: [msg] };
      errors.push(`x402-402-budget: ${msg}`);
    }
  }

  if (siteConfig.id === "neomorphic") {
    // /commons/ HTML page (contact@neomorphic.io present, abuse@ absent, zero dashes)
    try {
      const res = await fetchBounded(new URL("/commons/", origin).toString(), {
        fetchImpl,
        headers: { accept: "text/html,application/xhtml+xml", "user-agent": BROWSER_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const cErrors = [];
      if (res.status !== 200) cErrors.push(`HTTP ${res.status} (expected 200)`);
      if (!isHtmlContentType(res.contentType)) cErrors.push(`content-type "${res.contentType}" is not text/html`);
      const visible = extractVisibleHtmlText(res.body);
      if (!res.body.includes("contact@neomorphic.io")) cErrors.push("missing required contact@neomorphic.io");
      if (res.body.includes("abuse@neomorphic.io")) cErrors.push("forbidden abuse@neomorphic.io present");
      const dashes = findDashes(visible);
      const internalLeaks = findInternalLeaks(visible, { surface: "/commons/" });
      if (dashes.length) cErrors.push(`contains ${dashes.length} em/en dash(es)`);
      if (internalLeaks.length) cErrors.push(`contains ${internalLeaks.length} internal-name leak(s)`);
      checks.commonsHome = {
        ok: cErrors.length === 0,
        status: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        elapsedMs: res.elapsedMs,
        dashes,
        internalLeaks,
        errors: cErrors,
      };
      errors.push(...cErrors.map((e) => `/commons/: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.commonsHome = { ok: false, errors: [msg] };
      errors.push(`/commons/: ${msg}`);
    }

    // /commons/units.json (cq v1 knowledge units >= minCommonsUnits)
    try {
      const res = await fetchBounded(new URL("/commons/units.json", origin).toString(), {
        fetchImpl,
        headers: { accept: "application/json", "user-agent": AGENT_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const uErrors = [];
      let unitCount = 0;
      if (res.status !== 200) {
        uErrors.push(`HTTP ${res.status} (expected 200)`);
      } else {
        try {
          const parsed = JSON.parse(res.body);
          const arr = Array.isArray(parsed) ? parsed : parsed?.data;
          if (!Array.isArray(arr)) {
            uErrors.push("missing data array");
          } else {
            unitCount = arr.length;
            if (unitCount < minCommonsUnits) {
              uErrors.push(`unit count ${unitCount} < ${minCommonsUnits}`);
            }
            const badIds = arr.filter((u) => typeof u?.id !== "string" || !KU_ID_RE.test(u.id));
            if (badIds.length) {
              uErrors.push(`${badIds.length} unit(s) missing valid ku_<32 hex> id`);
            }
          }
        } catch (error) {
          uErrors.push(`invalid JSON: ${error.message}`);
        }
      }
      checks.commonsUnits = {
        ok: uErrors.length === 0,
        status: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        elapsedMs: res.elapsedMs,
        unitCount,
        errors: uErrors,
      };
      errors.push(...uErrors.map((e) => `/commons/units.json: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.commonsUnits = { ok: false, errors: [msg] };
      errors.push(`/commons/units.json: ${msg}`);
    }

    // /commons/skill.md
    try {
      const res = await fetchBounded(new URL("/commons/skill.md", origin).toString(), {
        fetchImpl,
        headers: { accept: "text/markdown, text/plain", "user-agent": AGENT_USER_AGENT },
        timeoutMs,
        maxBytes,
      });
      const sErrors = [];
      if (res.status !== 200) sErrors.push(`HTTP ${res.status} (expected 200)`);
      if (!isMarkdownContentType(res.contentType)) sErrors.push(`content-type "${res.contentType}" is not text/markdown`);
      if (!res.body.includes("contact@neomorphic.io")) sErrors.push("missing required contact@neomorphic.io");
      if (res.body.includes("abuse@neomorphic.io")) sErrors.push("forbidden abuse@neomorphic.io present");
      const dashes = findDashes(res.body);
      if (dashes.length) sErrors.push(`contains ${dashes.length} em/en dash(es)`);
      checks.commonsSkill = {
        ok: sErrors.length === 0,
        status: res.status,
        contentType: res.contentType,
        bytes: res.bytes,
        elapsedMs: res.elapsedMs,
        dashes,
        errors: sErrors,
      };
      errors.push(...sErrors.map((e) => `/commons/skill.md: ${e}`));
    } catch (error) {
      const msg = String(error?.message || error);
      checks.commonsSkill = { ok: false, errors: [msg] };
      errors.push(`/commons/skill.md: ${msg}`);
    }

    // Optional live Commons cq API probes (--check-commons-api / --require-commons-api)
    if (includeCommonsApi || requireCommonsApi) {
      const commonsApiOrigin = siteConfig.commonsApiOrigin || origin;
      const optionalTargets = [
        { key: "cqNodeDiscovery", label: "/.well-known/cq-node.json", url: new URL("/.well-known/cq-node.json", origin).toString() },
        { key: "commonsApiKnowledge", label: "/api/v1/knowledge", url: new URL("/api/v1/knowledge", commonsApiOrigin).toString() },
      ];
      for (const target of optionalTargets) {
        try {
          const res = await fetchBounded(target.url, {
            fetchImpl,
            headers: { accept: "application/json", "user-agent": AGENT_USER_AGENT },
            timeoutMs,
            maxBytes,
          });
          const tErrors = [];
          if (res.status !== 200) {
            tErrors.push(`HTTP ${res.status} (expected 200)`);
          } else {
            try {
              JSON.parse(res.body);
            } catch (error) {
              tErrors.push(`invalid JSON: ${error.message}`);
            }
          }
          checks[target.key] = {
            ok: tErrors.length === 0,
            required: Boolean(requireCommonsApi),
            url: target.url,
            status: res.status,
            elapsedMs: res.elapsedMs,
            errors: tErrors,
          };
          const bucket = requireCommonsApi ? errors : warnings;
          bucket.push(...tErrors.map((e) => `${target.label}: ${e}`));
        } catch (error) {
          const msg = String(error?.message || error);
          checks[target.key] = { ok: false, required: Boolean(requireCommonsApi), url: target.url, errors: [msg] };
          const bucket = requireCommonsApi ? errors : warnings;
          bucket.push(`${target.label}: ${msg}`);
        }
      }
    }
  }

  return {
    site: siteConfig.id,
    label: siteConfig.label,
    origin,
    ok: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings,
    checks,
  };
}

export function resolveSiteSelection(requestedSites = [], { originOverride = null, allowLocal = false } = {}) {
  const selected = requestedSites.length
    ? requestedSites.map((raw) => {
        const needle = String(raw || "").trim().toLowerCase();
        const found = DEFAULT_SITES.find((s) => s.aliases.includes(needle));
        if (!found) {
          throw new Error(`Unknown --site "${raw}". Expected one of: ein, samedaydesk, neomorphic`);
        }
        return { ...found };
      })
    : DEFAULT_SITES.map((s) => ({ ...s }));

  const deduped = [...new Map(selected.map((s) => [s.id, s])).values()];
  if (originOverride) {
    if (deduped.length !== 1) {
      throw new Error("--origin can only be used when exactly one --site is selected");
    }
    const validated = validateOriginUrl(originOverride, { allowLocal });
    deduped[0].origin = validated;
    if (deduped[0].agentsOrigin) deduped[0].agentsOrigin = validated;
    if (deduped[0].commonsApiOrigin) deduped[0].commonsApiOrigin = validated;
  } else {
    for (const site of deduped) {
      site.origin = validateOriginUrl(site.origin, { allowLocal });
    }
  }
  return deduped;
}

export async function runLiveHealthCheck({
  sites = [],
  originOverride = null,
  markdownPaths = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
  headerBudgetBytes = DEFAULT_HEADER_BUDGET_BYTES,
  minCommonsUnits = DEFAULT_MIN_COMMONS_UNITS,
  includeCommonsApi = false,
  requireCommonsApi = false,
  allowLocal = false,
  fetchImpl = fetch,
} = {}) {
  const resolvedSites = resolveSiteSelection(sites, { originOverride, allowLocal });
  const checkedAt = new Date().toISOString();
  const results = await Promise.all(
    resolvedSites.map((site) =>
      checkSiteHealth(site, {
        fetchImpl,
        timeoutMs,
        maxBytes,
        headerBudgetBytes,
        minCommonsUnits,
        includeCommonsApi,
        requireCommonsApi,
        markdownPaths,
      })
    )
  );
  const failedSites = results.filter((r) => !r.ok).map((r) => r.site);
  return {
    schema: "pilot.live-health.v2",
    ok: failedSites.length === 0,
    checkedAt,
    siteCount: results.length,
    passedSites: results.filter((r) => r.ok).map((r) => r.site),
    failedSites,
    results,
    boundary: {
      readOnly: true,
      credentialsUsed: false,
      mutations: false,
      paymentSigned: false,
      spend: 0,
    },
  };
}

export function formatHumanSummary(report) {
  const lines = [];
  lines.push(`Pilot Cross-Site Live Health Check (${report.checkedAt})`);
  lines.push(`Overall: ${report.ok ? "PASS" : "FAIL"} (${report.passedSites.length}/${report.siteCount} sites clean)`);
  for (const site of report.results) {
    lines.push("");
    lines.push(`[${site.ok ? "PASS" : "FAIL"}] ${site.label} (${site.origin})`);
    const c = site.checks;
    const mark = (ok) => (ok ? "PASS" : "FAIL");
    lines.push(`  homepage:        ${mark(c.homepage?.ok)} (HTTP ${c.homepage?.status ?? "err"}, JSON-LD ${c.homepage?.jsonLdCount ?? 0})`);
    const mdOk = Array.isArray(c.markdownNegotiation) && c.markdownNegotiation.every((m) => m.ok);
    lines.push(`  markdown(2x):    ${mark(mdOk)} (${(c.markdownNegotiation || []).map((m) => m.path).join(", ")})`);
    lines.push(`  llms.txt:        ${mark(c.llmsTxt?.ok)} (HTTP ${c.llmsTxt?.status ?? "err"})`);
    lines.push(`  start.md:        ${mark(c.startMd?.ok)} (HTTP ${c.startMd?.status ?? "err"})`);
    lines.push(`  agent-card:      ${mark(c.agentCard?.ok)} (HTTP ${c.agentCard?.status ?? "err"}, skills ${c.agentCard?.skillCount ?? 0})`);
    lines.push(`  server-card:     ${mark(c.serverCard?.ok)} (HTTP ${c.serverCard?.status ?? "err"}, remotes ${c.serverCard?.remoteCount ?? 0})`);
    lines.push(`  sitemap.xml:     ${mark(c.sitemap?.ok)} (HTTP ${c.sitemap?.status ?? "err"}, urls ${c.sitemap?.urlCount ?? 0})`);
    lines.push(`  robots.txt:      ${mark(c.robots?.ok)} (HTTP ${c.robots?.status ?? "err"})`);
    if (c.serviceCatalog) {
      lines.push(`  service-catalog: ${mark(c.serviceCatalog.ok)} (HTTP ${c.serviceCatalog.status ?? "err"})`);
    }
    if (c.x402Descriptor) {
      lines.push(`  x402-descriptor: ${mark(c.x402Descriptor.ok)} (HTTP ${c.x402Descriptor.status ?? "err"})`);
    }
    if (c.x402Challenge402) {
      lines.push(
        `  x402-402-budget: ${mark(c.x402Challenge402.ok)} (HTTP ${c.x402Challenge402.status ?? "err"}, headers ${c.x402Challenge402.totalHeaderBytes ?? 0}B/${c.x402Challenge402.headerBudgetBytes ?? DEFAULT_HEADER_BUDGET_BYTES}B)`
      );
    }
    if (c.commonsHome) {
      lines.push(`  commons-home:    ${mark(c.commonsHome.ok)} (HTTP ${c.commonsHome.status ?? "err"})`);
    }
    if (c.commonsUnits) {
      lines.push(`  commons-units:   ${mark(c.commonsUnits.ok)} (HTTP ${c.commonsUnits.status ?? "err"}, units ${c.commonsUnits.unitCount ?? 0})`);
    }
    if (c.commonsSkill) {
      lines.push(`  commons-skill:   ${mark(c.commonsSkill.ok)} (HTTP ${c.commonsSkill.status ?? "err"})`);
    }
    if (c.cqNodeDiscovery) {
      lines.push(`  cq-node-api:     ${c.cqNodeDiscovery.ok ? "PASS" : c.cqNodeDiscovery.required ? "FAIL" : "WARN"} (HTTP ${c.cqNodeDiscovery.status ?? "err"})`);
    }
    if (c.commonsApiKnowledge) {
      lines.push(`  commons-api:     ${c.commonsApiKnowledge.ok ? "PASS" : c.commonsApiKnowledge.required ? "FAIL" : "WARN"} (HTTP ${c.commonsApiKnowledge.status ?? "err"})`);
    }
    for (const err of site.errors) {
      lines.push(`    - ${err}`);
    }
    for (const warn of site.warnings || []) {
      lines.push(`    ! WARN: ${warn}`);
    }
  }
  return lines.join("\n");
}

export function formatMarkdownSummary(report) {
  const lines = [
    `# Pilot Cross-Site Live Health Check (${report.checkedAt})`,
    "",
    `Overall: **${report.ok ? "PASS" : "FAIL"}** (${report.passedSites.length}/${report.siteCount} sites clean)`,
    "",
    "| Site | Origin | Status | Errors | Warnings | Details |",
    "| --- | --- | --- | ---: | ---: | --- |",
  ];
  for (const site of report.results) {
    const details = site.errors.length ? site.errors.join("; ") : site.warnings?.length ? `WARN: ${site.warnings.join("; ")}` : "ok";
    lines.push(
      `| ${site.label} | ${site.origin} | ${site.ok ? "PASS" : "FAIL"} | ${site.errorCount} | ${site.warningCount ?? 0} | ${details} |`
    );
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const opts = {
    sites: [],
    originOverride: null,
    markdownPaths: [],
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxBytes: DEFAULT_MAX_BYTES,
    headerBudgetBytes: DEFAULT_HEADER_BUDGET_BYTES,
    includeCommonsApi: false,
    requireCommonsApi: false,
    allowLocal: false,
    json: false,
    markdown: false,
    out: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--markdown") {
      opts.markdown = true;
    } else if (arg === "--allow-local") {
      opts.allowLocal = true;
    } else if (arg === "--check-commons-api") {
      opts.includeCommonsApi = true;
    } else if (arg === "--require-commons-api") {
      opts.includeCommonsApi = true;
      opts.requireCommonsApi = true;
    } else if (arg === "--site") {
      if (!argv[i + 1]) throw new Error("--site requires a value");
      opts.sites.push(argv[++i]);
    } else if (arg === "--origin") {
      if (!argv[i + 1]) throw new Error("--origin requires a value");
      opts.originOverride = argv[++i];
    } else if (arg === "--markdown-path") {
      if (!argv[i + 1]) throw new Error("--markdown-path requires a value");
      opts.markdownPaths.push(argv[++i]);
    } else if (arg === "--timeout-ms") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 500 || value > 120_000) {
        throw new Error("--timeout-ms must be between 500 and 120000");
      }
      opts.timeoutMs = value;
    } else if (arg === "--max-bytes") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 1024) {
        throw new Error("--max-bytes must be >= 1024");
      }
      opts.maxBytes = value;
    } else if (arg === "--header-budget-bytes") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 256) {
        throw new Error("--header-budget-bytes must be >= 256");
      }
      opts.headerBudgetBytes = value;
    } else if (arg === "--out") {
      if (!argv[i + 1]) throw new Error("--out requires a file path");
      opts.out = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

const USAGE = `Usage: node tools/ops/pilot-live-health-check.mjs [options]

Read-only cross-site live health and regression checker for ein.llc, samedaydesk.com, and neomorphic.io.

Options:
  --site <id>                  Select site(s): ein, samedaydesk, neomorphic (repeatable; default: all 3)
  --origin <url>               Override origin when a single --site is selected
  --markdown-path <path>       Path to verify with both-order Accept: text/markdown (repeatable; default: /)
  --check-commons-api          Also probe live Commons cq-node/API endpoints (non-blocking)
  --require-commons-api        Fail if live Commons cq-node/API endpoints are not HTTP 200
  --header-budget-bytes <n>    Max 402 header budget in bytes (default: 8192, x402#3803)
  --timeout-ms <ms>            Per-request timeout in ms (default: 15000)
  --max-bytes <bytes>          Max response body bytes for non-sitemap endpoints (default: 2097152)
  --allow-local                Allow http://127.0.0.1 / http://localhost origins for local preview checks
  --json                       Emit JSON report to stdout
  --markdown                   Emit Markdown table to stdout
  --out <file>                 Write JSON report to a file
  -h, --help                   Show this help message
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }
  try {
    const report = await runLiveHealthCheck(opts);
    if (opts.out) {
      await writeFile(opts.out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    }
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else if (opts.markdown) {
      console.log(formatMarkdownSummary(report));
    } else {
      console.log(formatHumanSummary(report));
    }
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: String(error?.message || error) }));
    process.exitCode = 2;
  }
}
