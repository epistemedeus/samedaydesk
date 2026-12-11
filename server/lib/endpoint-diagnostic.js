// Read-only diagnostic for one public HTTPS endpoint.
// Scores discovery, bot access, and whether the URL is a sign-in or a dead page.
// Maps each failing check to a published SameDayDesk repair. No checkout, no mail, no stored state.
import { ORIGIN } from "./gpt-migration-catalog.js";
import { decorateCheckoutLinks, resolveAgentRef } from "./pilot-attribution.js";
import { CONTACT, publishedOffer } from "./wire-repair-catalog.js";
import { PublicHostError, assertPublicUrl } from "./agent-readiness/ssrf.js";
import { createRequestBudget } from "./agent-readiness/request-budget.js";
import { PAYMENT_BODY_BYTES, rawExchange } from "./agent-readiness/probe.js";
import { RateLimitError, clientKey, consumeClient } from "./agent-readiness/rate-limit.js";

export const DIAGNOSE_PATH = "/api/wire-repair/diagnose";
export const DIAGNOSE_TOOL_NAME = "diagnose_endpoint_for_repair";
export const BADGE_PATH = "/api/wire-repair/badge.svg";
export const BATCH_PATH = "/api/wire-repair/batch-diagnose";
export const BATCH_TOOL_NAME = "diagnose_endpoints_batch";
export const BATCH_MAX_URLS = 5;
export const BATCH_CONCURRENCY = 2;
export const BADGE_CACHE_TTL_MS = 5 * 60 * 1000;
export const DIAGNOSE_TIMEOUT_MS = 5000;
export const DIAGNOSE_MAX_BYTES = 8192;
export const DISCOVERY_BODY_BYTES = 65536;
export const LLMS_TXT_BUDGET_BYTES = 100_000;
export const LLMS_TXT_MEASURE_BYTES = 262_144;
export const LLMS_TXT_OVERSIZE_CODE = "llms_txt_oversized";
export const LLMS_TXT_OVERSIZE_WARNING = "context-bloat";
// mcp-wire-check prices llms_txt at 15 points. That drop takes 100 A to 85 B.
export const LLMS_TXT_OVERSIZE_DEDUCTION = 15;
export const LLMS_TXT_OVERSIZE_SENTENCE =
  "An llms.txt larger than 100000 bytes is the 149 USD repair: a compact /llms.txt index under 100 KB, with long docs at /llms-full.txt.";
export const BARE_402_CODE = "bare_402";
export const BARE_402_SENTENCE = "HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair.";
const BARE_402_DETAIL = "Do not sign this HTTP 402. It is a credit or empty response with no PAYMENT-REQUIRED header.";
const PAYMENT_CHALLENGE_HEADERS = Object.freeze(["payment-required", "x-payment-required"]);

function pathOf(target) {
  return target instanceof URL ? target.pathname : "";
}

function readCapFor(target) {
  const path = pathOf(target);
  if (path.startsWith("/.well-known/") || path === "/llms.txt" || path === "/llms-full.txt" || path === "/openapi.json" || path === "/skill.md") {
    return DISCOVERY_BODY_BYTES;
  }
  return DIAGNOSE_MAX_BYTES;
}

function fetchCapFor(target, measureLlms) {
  if (measureLlms || pathOf(target) === "/llms.txt") return LLMS_TXT_MEASURE_BYTES;
  return readCapFor(target);
}

export const CHECK_WEIGHTS = Object.freeze({
  mcp_server_card: 10,
  ai_catalog: 8,
  agent_card: 10,
  llms_txt: 8,
  cors_and_headers: 5,
  ai_bot_user_agent: 34,
  primary_endpoint: 25,
});

const WEIGHT_TOTAL = Object.values(CHECK_WEIGHTS).reduce((sum, points) => sum + points, 0);
if (WEIGHT_TOTAL !== 100) throw new Error("diagnostic weights must total 100");

export const DIAGNOSTIC_REPAIR = Object.freeze({
  ai_bot_ua_blocked: "agent_workflow",
  auth_required: "agent_mcp_server",
  endpoint_dead: "agent_front_door",
  sep2127_missing_canonical_server_card: "agent_front_door",
  sep2127_missing_ai_catalog: "agent_front_door",
  a2a_invalid_or_missing_card: "agent_workflow",
  llms_txt_missing: "agent_front_door",
  llms_txt_oversized: "agent_workflow",
  cors_missing_payment_required: "machine_payment_route",
  x402_header_overflow_8192: "machine_payment_route",
  x402_header_over_6500: "machine_payment_route",
  x402_missing_bazaar_extension: "agent_storefront",
  [BARE_402_CODE]: "machine_payment_route",
});

const PUBLIC_URL = "Use a public https URL such as https://example.com/.";
const HTTP_ONLY = "Use https. Paste a public URL such as https://example.com/.";
const CREDENTIALS = "Remove the username and password from the URL, then paste the https URL again.";
const PRIVATE_HOST = "Use a public host such as example.com.";
const UNRESOLVED = "That host did not resolve to a public address.";
const SECRET_QUERY = /(?:^|&)(?:access_token|token|password|passwd|secret|api_key|apikey|auth|signature|sig|jwt|session)=/i;

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BOTS = Object.freeze([
  { id: "gptbot", label: "GPTBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot" },
  { id: "claudebot", label: "ClaudeBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0; +https://www.anthropic.com" },
  { id: "perplexitybot", label: "PerplexityBot", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot" },
]);

const DISCOVERY = Object.freeze([
  { id: "mcp_server_card", path: "/.well-known/mcp/server-card.json", code: "sep2127_missing_canonical_server_card", missing: "Publish the MCP server card.", found: "Found the MCP server card." },
  { id: "ai_catalog", path: "/.well-known/ai-catalog.json", code: "sep2127_missing_ai_catalog", missing: "Publish the AI catalog.", found: "Found the AI catalog." },
  { id: "agent_card", path: "/.well-known/agent-card.json", code: "a2a_invalid_or_missing_card", missing: "Publish the agent card.", found: "Found the agent card." },
  { id: "llms_txt", path: "/llms.txt", code: "llms_txt_missing", missing: "Publish llms.txt.", found: "Found llms.txt." },
]);

export const diagnoseMcpTool = Object.freeze({
  name: DIAGNOSE_TOOL_NAME,
  title: "Diagnose Endpoint For Repair",
  annotations: Object.freeze({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  }),
  description:
    "Free. Read one public https URL and return the wire score, the letter grade, each check that needs a repair, the published price, and the checkout link. " +
    "Compares a browser read with GPTBot, ClaudeBot, and PerplexityBot. " +
    "HTTP 403 to those bots maps to the 149 USD repair. HTTP 401 maps to the 349 USD server. HTTP 404 or 5xx maps to the 249 USD front door. " +
    `${LLMS_TXT_OVERSIZE_SENTENCE} ` +
    `${BARE_402_SENTENCE} ` +
    "The response includes a badge URL and markdown for a README.",
  inputSchema: Object.freeze({
    type: "object",
    additionalProperties: false,
    required: ["url"],
    properties: Object.freeze({
      url: {
        type: "string",
        minLength: 8,
        maxLength: 2048,
        description: "One public https URL, such as https://example.com/.",
      },
    }),
  }),
});

export const batchMcpTool = Object.freeze({
  name: BATCH_TOOL_NAME,
  title: "Diagnose Endpoints For Repair",
  annotations: Object.freeze({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  }),
  description:
    "Free. Read one to five public https URLs and return each wire score, the letter, the published repair, the total of the distinct prices, and one checkout link. " +
    "HTTP 403 to GPTBot, ClaudeBot, or PerplexityBot maps to the 149 USD repair. HTTP 401 maps to the 349 USD server. HTTP 404 or 5xx maps to the 249 USD front door. " +
    `${LLMS_TXT_OVERSIZE_SENTENCE} ${BARE_402_SENTENCE}`,
  inputSchema: Object.freeze({
    type: "object",
    additionalProperties: false,
    required: ["urls"],
    properties: Object.freeze({
      urls: Object.freeze({
        type: "array",
        minItems: 1,
        maxItems: BATCH_MAX_URLS,
        uniqueItems: true,
        description: "One to five unique public https URLs.",
        items: Object.freeze({
          type: "string",
          minLength: 8,
          maxLength: 2048,
          description: "One public https URL, such as https://example.com/.",
        }),
      }),
    }),
  }),
});

function invalid(text, status = 400, code = "invalid_url") {
  return { ok: false, status, text, body: { error: code } };
}

function limited(error) {
  return {
    ok: false,
    status: 429,
    retryAfterSec: error.retryAfterSec || 60,
    text: "Too many checks. Please try again later.",
    body: { error: "rate_limit" },
  };
}

function plainObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function refusalFor(error) {
  if (error instanceof PublicHostError && error.message === "Could not resolve that host") return UNRESOLVED;
  return PRIVATE_HOST;
}

export function gradeFor(score) {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

if (gradeFor(100 - LLMS_TXT_OVERSIZE_DEDUCTION) === "A") {
  throw new Error("oversized llms.txt still scores an A");
}

function repairSentence(offer) {
  const price = offer.interval ? `${offer.usd} USD a ${offer.interval}` : `${offer.usd} USD`;
  return `The repair is ${offer.name}, ${price}.`;
}

function offerFor(code) {
  return publishedOffer(DIAGNOSTIC_REPAIR[code]);
}

function recommend(codes) {
  let best = null;
  for (const code of codes) {
    if (!DIAGNOSTIC_REPAIR[code]) continue;
    const offer = offerFor(code);
    if (!best || offer.cents > best.cents) best = offer;
  }
  return best || publishedOffer("keep_it_working");
}

function parseArgs(input) {
  if (typeof input === "string") return { ok: true, url: input };
  if (!plainObject(input) || Object.keys(input).some((key) => key !== "url") || typeof input.url !== "string") {
    return { ok: false, result: invalid("Invalid input. Next: send a url.") };
  }
  return { ok: true, url: input.url };
}

function parseDiagnoseUrl(raw) {
  if (typeof raw !== "string") return invalid(PUBLIC_URL);
  const text = raw.trim();
  if (!text || text.length > 2048 || /[\s\u0000]/.test(text)) return invalid(PUBLIC_URL);
  let parsed;
  try { parsed = new URL(text); }
  catch { return invalid(PUBLIC_URL); }
  if (parsed.username || parsed.password) return invalid(CREDENTIALS);
  if (SECRET_QUERY.test(parsed.search.slice(1))) return invalid(CREDENTIALS);
  if (parsed.protocol === "http:") return invalid(HTTP_ONLY);
  if (parsed.protocol !== "https:") return invalid(PUBLIC_URL);
  parsed.hash = "";
  return { ok: true, url: parsed };
}

function schemeOf(value) {
  const token = String(value || "").slice(0, 64).split(/[^A-Za-z0-9-]/)[0] || "";
  return /^[A-Za-z][A-Za-z0-9-]{0,31}$/.test(token) ? token : "";
}

function sanitizeHeaders(headers) {
  const out = {
    allowOrigin: "",
    exposePayment: false,
    scheme: "",
    access: false,
    challengeHeader: false,
    cloudflare: false,
    cfRay: false,
    paymentLength: 0,
    contentType: "",
    bytes: 0,
    overflow: false,
  };
  if (!headers || typeof headers !== "object") return out;
  const entries = Object.entries(headers).slice(0, 48);
  if (Object.keys(headers).length > 48) out.overflow = true;
  for (const [key, raw] of entries) {
    const name = String(key).toLowerCase();
    if (["set-cookie", "cookie", "authorization", "proxy-authorization"].includes(name)) continue;
    const text = Array.isArray(raw) ? raw.map((item) => String(item)).join(", ") : String(raw ?? "");
    out.bytes += Buffer.byteLength(name) + Buffer.byteLength(text) + 4;
    if (name === "payment-required" || name === "x-payment-required") {
      const length = Buffer.byteLength(text);
      if (length > out.paymentLength) out.paymentLength = length;
      continue;
    }
    if (name === "www-authenticate") {
      out.scheme = schemeOf(text);
      if (/cloudflareaccess/i.test(text.slice(0, 240))) out.access = true;
      continue;
    }
    if (name === "cf-mitigated") {
      out.challengeHeader = /challenge/i.test(text.slice(0, 64));
      continue;
    }
    if (name === "server") {
      out.cloudflare = /cloudflare/i.test(text.slice(0, 80));
      continue;
    }
    if (name === "cf-ray") {
      out.cfRay = text.length > 0;
      continue;
    }
    if (name === "cf-access-domain" || name === "cf-access-aud") {
      out.access = text.length > 0;
      continue;
    }
    if (name === "access-control-allow-origin") {
      out.allowOrigin = text === "*" ? "*" : (text ? "set" : "");
      continue;
    }
    if (name === "access-control-expose-headers") {
      out.exposePayment = /(?:^|,)\s*(?:x-)?payment-required\s*(?:,|$)/i.test(text.slice(0, 2000));
      continue;
    }
    if (name === "content-type") {
      const base = text.split(";")[0].trim().toLowerCase();
      out.contentType = /^[\w.+-]{1,64}\/[\w.+-]{1,64}$/.test(base) ? base : "";
    }
  }
  if (out.bytes > 8192) out.overflow = true;
  return out;
}

function challengeBody(body) {
  const sample = String(body || "").slice(0, 1500).toLowerCase();
  return sample.includes("cf-browser-verification") || sample.includes("just a moment") || sample.includes("attention required");
}

function bodyText(value) {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return "";
}

export function contentLengthOf(headers) {
  if (!headers || typeof headers !== "object") return null;
  for (const [key, raw] of Object.entries(headers)) {
    if (String(key).toLowerCase() !== "content-length") continue;
    const text = Array.isArray(raw) ? raw.map((item) => String(item)).join(",") : String(raw ?? "");
    const token = text.split(",")[0].trim();
    if (!/^\d{1,15}$/.test(token)) return null;
    const value = Number(token);
    return Number.isSafeInteger(value) ? value : null;
  }
  return null;
}

export function resolveLlmsTxtBytes(raw) {
  const text = bodyText(raw?.body);
  const fromBody = Buffer.byteLength(text);
  const measured = Number.isInteger(raw?.bytes) && raw.bytes >= 0 ? raw.bytes : fromBody;
  const declared = contentLengthOf(raw?.headers);
  if (declared != null && declared > measured) {
    return { bytes: declared, exact: true, source: "content-length" };
  }
  return { bytes: measured, exact: raw?.truncated !== true, source: "body" };
}

function inspect(raw, cap = DIAGNOSE_MAX_BYTES) {
  const full = bodyText(raw?.body);
  const measured = resolveLlmsTxtBytes(raw);
  const body = full.slice(0, cap);
  const headers = sanitizeHeaders(raw?.headers);
  const status = Number(raw?.status) || 0;
  const challenge = headers.challengeHeader || (status === 403 && headers.cloudflare && (headers.cfRay || challengeBody(body)));
  const paymentBazaar = status === 402 && (headerHasBazaar(raw?.headers) || hasBazaarExtension(full));
  const paymentChallenge = hasPaymentChallenge(raw?.headers);
  return {
    status,
    headers,
    body,
    challenge,
    paymentBazaar,
    paymentChallenge,
    bodyBytes: measured.bytes,
    bodyBytesExact: measured.exact,
  };
}

function authClass(res) {
  if (res.headers.access) return "cloudflare_access";
  const scheme = res.headers.scheme.toLowerCase();
  const sniff = res.body.slice(0, 180).toLowerCase();
  if (scheme.includes("apikey") || scheme.includes("api-key") || sniff.includes("api key") || sniff.includes("x-api-key")) return "api_key";
  if (scheme === "bearer" || scheme.includes("oauth") || sniff.includes("oauth")) return "oauth";
  return "sign_in";
}

const AUTH_LABEL = Object.freeze({
  oauth: "OAuth sign-in",
  api_key: "API key sign-in",
  cloudflare_access: "Cloudflare Access sign-in",
  sign_in: "sign-in",
});

function isAuthWall(res) {
  if (res.headers.access) return true;
  if (res.status === 401) return true;
  if (res.status === 403 && res.headers.scheme && !res.challenge) return true;
  return false;
}

function jsonObject(body) {
  if (!body) return null;
  try {
    const value = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function decodePaymentText(text) {
  const compact = String(text || "").replace(/\s+/g, "");
  if (compact.length < 8 || compact.length > 96_000) return "";
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return "";
  try {
    const encoding = compact.includes("-") || compact.includes("_") ? "base64url" : "base64";
    return Buffer.from(compact, encoding).toString("utf8");
  } catch {
    return "";
  }
}

function paymentObject(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const direct = jsonObject(raw.length > PAYMENT_BODY_BYTES ? raw.slice(0, PAYMENT_BODY_BYTES) : raw);
  if (direct) return direct;
  const decoded = decodePaymentText(raw);
  return decoded ? jsonObject(decoded) : null;
}

function hasBazaarExtension(text) {
  const extensions = paymentObject(text)?.extensions;
  return Boolean(extensions && typeof extensions === "object" && !Array.isArray(extensions) && extensions.bazaar != null);
}

function headerValues(headers, names) {
  const wanted = new Set(names);
  const values = [];
  if (!headers || typeof headers !== "object") return values;
  for (const [key, raw] of Object.entries(headers)) {
    if (!wanted.has(String(key).toLowerCase())) continue;
    const text = Array.isArray(raw) ? raw.map((item) => String(item)).join(", ") : String(raw ?? "");
    const trimmed = text.trim();
    if (trimmed) values.push(trimmed);
  }
  return values;
}

function recognizesPaymentChallenge(text) {
  const parsed = paymentObject(text);
  if (!parsed) return false;
  return parsed.x402Version === 2 || parsed.x402Version === "2";
}

function hasPaymentChallenge(headers) {
  return headerValues(headers, PAYMENT_CHALLENGE_HEADERS).some((text) => recognizesPaymentChallenge(text));
}

function headerHasBazaar(headers) {
  if (!headers || typeof headers !== "object") return false;
  for (const text of headerValues(headers, PAYMENT_CHALLENGE_HEADERS)) {
    if (hasBazaarExtension(text)) return true;
  }
  return false;
}

function discoveryPasses(spec, res) {
  if (res.status !== 200) return false;
  if (spec.id === "llms_txt") {
    const text = res.body.trim();
    return text.length > 0 && !res.headers.contentType.includes("html") && !/^<!doctype html|^<html/i.test(text.slice(0, 32));
  }
  const json = jsonObject(res.body);
  if (!json) return false;
  if (spec.id === "mcp_server_card") return true;
  if (spec.id === "ai_catalog") return Array.isArray(json.entries) || typeof json.specVersion === "string";
  if (spec.id === "agent_card") {
    return typeof json.name === "string" && json.name.length > 0 && json.name.length <= 200
      && (Array.isArray(json.skills) || Array.isArray(json.supportedInterfaces));
  }
  return false;
}

function passCheck(id, family, detail, extra = {}) {
  const points = CHECK_WEIGHTS[id];
  return { id, status: "pass", family, points, earned: points, detail, ...extra };
}

function repairCheck(id, family, code, detail, extra = {}) {
  const offer = offerFor(code);
  const points = CHECK_WEIGHTS[id];
  return {
    id,
    status: "repair",
    family,
    points,
    earned: 0,
    code,
    offerId: offer.id,
    offerName: offer.name,
    usd: offer.usd,
    currency: offer.currency,
    detail,
    ...extra,
  };
}

function statusPhrase(status) {
  return status > 0 ? `HTTP ${status}` : "The URL did not answer within 5 seconds";
}

function llmsSizePhrase(bytes, exact) {
  return exact ? `${bytes} bytes` : `at least ${bytes} bytes`;
}

function llmsOversizeCheck(res) {
  const offer = offerFor(LLMS_TXT_OVERSIZE_CODE);
  const points = CHECK_WEIGHTS.llms_txt;
  const bytes = res.bodyBytes;
  const exact = res.bodyBytesExact !== false;
  return {
    id: "llms_txt",
    status: "repair",
    family: LLMS_TXT_OVERSIZE_WARNING,
    warning: LLMS_TXT_OVERSIZE_WARNING,
    points,
    earned: points - LLMS_TXT_OVERSIZE_DEDUCTION,
    deduction: LLMS_TXT_OVERSIZE_DEDUCTION,
    code: LLMS_TXT_OVERSIZE_CODE,
    offerId: offer.id,
    offerName: offer.name,
    usd: offer.usd,
    currency: offer.currency,
    bytes,
    budgetBytes: LLMS_TXT_BUDGET_BYTES,
    exact,
    httpStatus: res.status,
    detail: `context-bloat: llms.txt is ${llmsSizePhrase(bytes, exact)}. The budget is ${LLMS_TXT_BUDGET_BYTES} bytes. Keep a compact /llms.txt index under 100 KB and put long docs in /llms-full.txt. ${repairSentence(offer)}`,
  };
}

function discoveryCheck(spec, res) {
  const httpStatus = res.status;
  if (isAuthWall(res)) {
    const kind = authClass(res);
    const offer = offerFor("auth_required");
    return repairCheck(spec.id, "auth", "auth_required", `${AUTH_LABEL[kind]}. ${statusPhrase(httpStatus)}. ${repairSentence(offer)}`, { httpStatus, authClass: kind });
  }
  if (httpStatus === 0 || httpStatus >= 500) {
    const offer = offerFor("endpoint_dead");
    return repairCheck(spec.id, "dead", "endpoint_dead", `${statusPhrase(httpStatus)} on ${spec.path}. ${repairSentence(offer)}`, { httpStatus });
  }
  if (spec.id === "llms_txt" && httpStatus === 200 && res.bodyBytes > LLMS_TXT_BUDGET_BYTES) {
    return llmsOversizeCheck(res);
  }
  if (!discoveryPasses(spec, res)) {
    const offer = offerFor(spec.code);
    return repairCheck(spec.id, "discovery", spec.code, `${spec.missing} ${repairSentence(offer)}`, { httpStatus });
  }
  if (spec.id === "llms_txt") {
    return passCheck(spec.id, "discovery", spec.found, {
      httpStatus,
      bytes: res.bodyBytes,
      budgetBytes: LLMS_TXT_BUDGET_BYTES,
      exact: res.bodyBytesExact !== false,
    });
  }
  return passCheck(spec.id, "discovery", spec.found, { httpStatus });
}

function headerCheck(res) {
  const headers = res.headers;
  // A present payment header stays on the size and Bazaar checks. bare_402 is the empty case.
  if (res.status === 402 && !res.paymentChallenge && headers.paymentLength <= 6500) {
    const offer = offerFor(BARE_402_CODE);
    return repairCheck(
      "cors_and_headers",
      "headers",
      BARE_402_CODE,
      `${BARE_402_DETAIL} ${repairSentence(offer)}`,
      { httpStatus: res.status },
    );
  }
  const codes = [];
  if (headers.overflow) codes.push("x402_header_overflow_8192");
  if (headers.paymentLength > 6500) codes.push("x402_header_over_6500");
  const paymentSignal = res.status === 402 || headers.paymentLength > 0;
  if (paymentSignal && (headers.allowOrigin !== "*" || !headers.exposePayment)) codes.push("cors_missing_payment_required");
  if (res.status === 402 && res.paymentChallenge && !res.paymentBazaar) codes.push("x402_missing_bazaar_extension");
  if (!codes.length) return passCheck("cors_and_headers", "headers", "Response headers fit the published payment checks.", { httpStatus: res.status });
  let best = codes[0];
  for (const code of codes) {
    if (offerFor(code).cents > offerFor(best).cents) best = code;
  }
  const offer = offerFor(best);
  return repairCheck("cors_and_headers", "headers", best, `Payment headers need a repair. ${repairSentence(offer)}`, { httpStatus: res.status });
}

function wafBlocked(res) {
  if (res.challenge) return true;
  return res.status === 403 && !isAuthWall(res);
}

function botView(bot, res) {
  return {
    id: bot.id,
    label: bot.label,
    httpStatus: res.status,
    challenge: res.challenge === true,
    blocked: wafBlocked(res),
  };
}

function botCheck(browser, botReads) {
  const bots = BOTS.map((bot, index) => botView(bot, botReads[index]));
  const extra = { httpStatus: browser.status, browserStatus: browser.status, challenge: browser.challenge === true || bots.some((bot) => bot.challenge), bots };
  if (!wafBlocked(browser) && bots.every((bot) => !bot.blocked)) {
    return passCheck("ai_bot_user_agent", "waf", "GPTBot, ClaudeBot, and PerplexityBot agree with the browser read.", extra);
  }
  const names = bots.filter((bot) => bot.blocked).map((bot) => bot.label);
  const who = names.length ? names.join(", ") : "The browser read";
  const offer = offerFor("ai_bot_ua_blocked");
  const challenge = extra.challenge ? " Cloudflare returned a 403 challenge." : "";
  return repairCheck(
    "ai_bot_user_agent",
    "waf",
    "ai_bot_ua_blocked",
    `${who} received HTTP 403.${challenge} The browser read returned ${browser.status >= 200 && browser.status < 400 ? `HTTP ${browser.status}` : statusPhrase(browser.status)}. ${repairSentence(offer)}`,
    extra,
  );
}

function primaryCheck(res) {
  const httpStatus = res.status;
  if (isAuthWall(res)) {
    const kind = authClass(res);
    const offer = offerFor("auth_required");
    return repairCheck("primary_endpoint", "auth", "auth_required", `${AUTH_LABEL[kind]}. ${statusPhrase(httpStatus)}. ${repairSentence(offer)}`, { httpStatus, authClass: kind });
  }
  if (httpStatus === 404 || httpStatus >= 500 || httpStatus === 0) {
    const offer = offerFor("endpoint_dead");
    return repairCheck("primary_endpoint", "dead", "endpoint_dead", `${statusPhrase(httpStatus)}. ${repairSentence(offer)}`, { httpStatus });
  }
  return passCheck("primary_endpoint", "live", "The URL answered.", { httpStatus });
}

function publicUrl(url) {
  return `${url.origin}${url.pathname}`;
}

async function defaultExchange(target, { userAgent, address, signal, maxBytes }) {
  const res = await rawExchange(target, {
    method: "GET",
    address,
    userAgent,
    signal,
    maxBytes,
    timeoutMs: DIAGNOSE_TIMEOUT_MS,
    headers: { accept: "application/json, text/plain;q=0.5, */*;q=0.1" },
  });
  const limit = res.status === 402 ? Math.max(maxBytes, PAYMENT_BODY_BYTES) : maxBytes;
  const text = typeof res.body === "string" ? res.body : "";
  const measured = Number.isInteger(res.bytes) ? res.bytes : Buffer.byteLength(text);
  return {
    status: res.status || 0,
    headers: res.headers || {},
    body: text.slice(0, Math.min(limit, DISCOVERY_BODY_BYTES)),
    bytes: measured,
    truncated: res.truncated === true,
  };
}

async function readOnce(target, context) {
  const exchange = context.exchange || defaultExchange;
  try {
    if (context.signal?.aborted) return inspect({ status: 0, headers: {}, body: "" });
    const cap = context.measureLlms ? DISCOVERY_BODY_BYTES : readCapFor(target);
    const raw = await exchange(target, {
      userAgent: context.userAgent,
      address: context.address,
      signal: context.signal,
      maxBytes: fetchCapFor(target, context.measureLlms),
    });
    const status = Number(raw?.status) || 0;
    const location = raw?.headers?.location || raw?.headers?.Location;
    if (status >= 300 && status < 400 && context.redirectsLeft > 0 && location) {
      try {
        const next = new URL(String(location), target);
        if (next.protocol === "https:" && next.origin === target.origin && !next.username && !next.password) {
          const admitted = await assertPublicUrl(next, context.lookup, { signal: context.signal, timeoutMs: 1000 });
          return readOnce(admitted.url, {
            ...context,
            address: admitted.addresses[0],
            redirectsLeft: context.redirectsLeft - 1,
          });
        }
      } catch {
        return inspect({ status, headers: raw?.headers || {}, body: "" });
      }
    }
    return inspect(raw, cap);
  } catch {
    return inspect({ status: 0, headers: {}, body: "" });
  }
}

const GRADE_COLORS = Object.freeze({
  A: "#1b7f3a",
  B: "#3d7a2a",
  C: "#8a6a00",
  D: "#a15c00",
  F: "#a32219",
  invalid: "#535a66",
});

const badgeCache = new Map();
const BADGE_CACHE_MAX = 200;

export function resetWireBadgeCache() {
  badgeCache.clear();
}

export function takeBadgeCache(key, now = Date.now()) {
  const row = badgeCache.get(key);
  if (!row) return null;
  if (now >= row.expires) {
    badgeCache.delete(key);
    return null;
  }
  return row.value;
}

export function putBadgeCache(key, value, now = Date.now()) {
  if (!badgeCache.has(key) && badgeCache.size >= BADGE_CACHE_MAX) badgeCache.clear();
  badgeCache.set(key, { value, expires: now + BADGE_CACHE_TTL_MS });
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function bandWidth(text) {
  return Math.max(68, Math.round(String(text).length * 7.2) + 18);
}

export function renderWireBadge({ grade = "invalid", score = null, usd = null, href = `${ORIGIN}/`, message = "" } = {}) {
  const text = message || (grade === "invalid"
    ? "invalid url"
    : (usd == null ? `${grade} ${score}` : `${grade} ${score} · Fix $${usd}`));
  const tone = /^[A-F]$/.test(grade) && !message ? grade : "invalid";
  const color = GRADE_COLORS[tone] || GRADE_COLORS.invalid;
  const label = "SameDayDesk Wire";
  const spoken = `${label} | ${text}`;
  const labelWidth = bandWidth(label);
  const messageWidth = bandWidth(text);
  const width = labelWidth + messageWidth;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="24" viewBox="0 0 ${width} 24" role="img" aria-label="${escapeXml(spoken)}">
  <title>${escapeXml(spoken)}</title>
  <defs>
    <clipPath id="sds-wire"><rect width="${width}" height="24" rx="3"/></clipPath>
  </defs>
  <a href="${escapeXml(href)}" xlink:href="${escapeXml(href)}">
    <g clip-path="url(#sds-wire)">
      <rect width="${labelWidth}" height="24" fill="#242629"/>
      <rect x="${labelWidth}" width="${messageWidth}" height="24" fill="${color}"/>
    </g>
    <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
      <text x="${labelWidth / 2}" y="16">${escapeXml(label)}</text>
      <text x="${labelWidth + messageWidth / 2}" y="16">${escapeXml(text)}</text>
    </g>
  </a>
</svg>
`;
}

function badgeKey(url) {
  return `${url.origin}${url.pathname}${url.search}`;
}

function shareFields(publicHref, claimUrl) {
  const badgeUrl = `${ORIGIN}${BADGE_PATH}?url=${encodeURIComponent(publicHref)}`;
  return {
    badgeUrl,
    badgeMarkdown: `[![SameDayDesk Wire](${badgeUrl})](${claimUrl})`,
  };
}

function offerView(offer) {
  return {
    id: offer.id,
    name: offer.name,
    usd: offer.usd,
    currency: offer.currency,
    ...(offer.interval ? { interval: offer.interval } : {}),
    checkoutUrl: offer.checkoutUrl,
  };
}

function parseBadgeQuery(query) {
  if (!query || typeof query !== "object" || Array.isArray(query.url) || Array.isArray(query.score) || Array.isArray(query.grade)) {
    return { ok: false };
  }
  const hasScore = query.score !== undefined && query.score !== "";
  const hasGrade = query.grade !== undefined && query.grade !== "";
  if (hasScore !== hasGrade) return { ok: false };
  let staticScore = null;
  if (hasScore) {
    if (typeof query.score !== "string" && typeof query.score !== "number") return { ok: false };
    const scoreText = String(query.score);
    if (!/^(?:100|[1-9]?\d)$/.test(scoreText)) return { ok: false };
    const score = Number(scoreText);
    if (query.grade !== gradeFor(score)) return { ok: false };
    staticScore = { score, grade: query.grade };
  }
  const parsed = parseDiagnoseUrl(typeof query.url === "string" ? query.url : "");
  if (!parsed.ok) return { ok: false };
  return { ok: true, url: parsed.url, staticScore };
}

function badgeFailure(status, retryAfterSec) {
  return {
    status,
    retryAfterSec,
    svg: renderWireBadge({
      grade: "invalid",
      message: status === 429 ? "try later" : "",
      href: `${ORIGIN}/`,
    }),
  };
}

export async function wireBadge(query, options = {}) {
  const parsed = parseBadgeQuery(query);
  if (!parsed.ok) return badgeFailure(400);
  const key = badgeKey(parsed.url);
  if (!parsed.staticScore) {
    const cached = takeBadgeCache(key);
    if (cached) return { status: 200, svg: renderWireBadge(cached) };
  }
  if (options.clientKey) {
    try { consumeClient(`badge:${options.clientKey}`); }
    catch (error) {
      if (error instanceof RateLimitError) return badgeFailure(429, error.retryAfterSec);
      throw error;
    }
  }
  let admitted;
  try {
    admitted = await assertPublicUrl(parsed.url, options.lookup, { signal: options.signal, timeoutMs: 2000 });
  } catch {
    return badgeFailure(400);
  }
  const shown = publicUrl(admitted.url);
  if (parsed.staticScore) {
    return {
      status: 200,
      svg: renderWireBadge({
        grade: parsed.staticScore.grade,
        score: parsed.staticScore.score,
        href: `${ORIGIN}${DIAGNOSE_PATH}?url=${encodeURIComponent(shown)}`,
      }),
    };
  }
  const outcome = await diagnoseEndpoint({ url: admitted.url.href }, {
    exchange: options.exchange,
    lookup: options.lookup,
    signal: options.signal,
  });
  if (!outcome.ok || !outcome.body?.recommended) return badgeFailure(400);
  const recommended = outcome.body.recommended;
  const view = {
    grade: outcome.body.grade,
    score: outcome.body.score,
    usd: recommended.id === "keep_it_working" ? null : recommended.usd,
    href: recommended.checkoutUrl,
  };
  putBadgeCache(key, view);
  return { status: 200, svg: renderWireBadge(view) };
}

function parseBatch(input) {
  if (!plainObject(input) || Object.keys(input).some((key) => key !== "urls") || !Array.isArray(input.urls)) {
    return { ok: false, result: invalid("Invalid input. Next: send urls.") };
  }
  if (input.urls.length < 1 || input.urls.length > BATCH_MAX_URLS) {
    return { ok: false, result: invalid("Send 1 to 5 unique public https URLs.") };
  }
  const urls = [];
  const seen = new Set();
  for (const raw of input.urls) {
    const one = parseDiagnoseUrl(raw);
    if (!one.ok) return { ok: false, result: one };
    const key = badgeKey(one.url);
    if (seen.has(key)) return { ok: false, result: invalid("Send 1 to 5 unique public https URLs.") };
    seen.add(key);
    urls.push(one.url);
  }
  return { ok: true, urls };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function linesFor(score, grade, offer, checks, claimUrl, badgeUrl) {
  const price = offer.interval ? `${offer.usd} USD a ${offer.interval}` : `${offer.usd} USD`;
  const lines = [
    `Wire score ${score}/100. Grade ${grade}.`,
    `Recommended repair: ${offer.name}, ${price}.`,
    `Checkout: ${claimUrl}`,
  ];
  for (const check of checks) {
    if (check.status === "repair") lines.push(check.detail);
  }
  if (badgeUrl) lines.push(`Badge: ${badgeUrl}`);
  lines.push(`Contact: ${CONTACT}`);
  return lines.join("\n");
}

function batchLines(body) {
  const offer = body.topRecommendedOffer;
  const price = offer.interval ? `${offer.usd} USD a ${offer.interval}` : `${offer.usd} USD`;
  const lines = [
    `Wire scores for ${body.count} URLs. Average ${body.averageScore}. Worst grade ${body.worstGrade}.`,
    `Recommended repair: ${offer.name}, ${price}.`,
    `The distinct published prices total ${body.totalDistinctRepairUsd} USD.`,
    `Checkout: ${body.checkoutUrl}`,
  ];
  for (const result of body.results) {
    lines.push(`${result.url} scores ${result.score}/100, grade ${result.grade}.`);
  }
  lines.push(`Contact: ${body.contact}`);
  return lines.join("\n");
}

export async function diagnoseEndpoint(input, options = {}) {
  const parsedArgs = parseArgs(input);
  if (!parsedArgs.ok) return parsedArgs.result;
  const parsed = parseDiagnoseUrl(parsedArgs.url);
  if (!parsed.ok) return parsed;
  if (options.clientKey) {
    try { consumeClient(`diagnose:${options.clientKey}`); }
    catch (error) {
      if (error instanceof RateLimitError) return limited(error);
      throw error;
    }
  }
  const budget = createRequestBudget(DIAGNOSE_TIMEOUT_MS, options.signal);
  try {
    let admitted;
    try {
      admitted = await assertPublicUrl(parsed.url, options.lookup, { signal: budget.signal, timeoutMs: 2000 });
    } catch (error) {
      if (error instanceof PublicHostError) return invalid(refusalFor(error));
      return invalid(PRIVATE_HOST);
    }
    const origin = admitted.url.origin;
    const target = new URL(admitted.url.pathname + admitted.url.search, origin);
    const contextFor = (userAgent, address) => ({
      userAgent,
      address,
      signal: budget.signal,
      lookup: options.lookup,
      exchange: options.exchange,
      redirectsLeft: 1,
    });
    const jobs = [
      readOnce(target, contextFor(BROWSER_UA, admitted.addresses[0])),
      ...BOTS.map((bot) => readOnce(target, contextFor(bot.ua, admitted.addresses[0]))),
      ...DISCOVERY.map((spec) => readOnce(new URL(spec.path, origin), {
        ...contextFor(BROWSER_UA, admitted.addresses[0]),
        measureLlms: spec.id === "llms_txt",
      })),
    ];
    const reads = await Promise.all(jobs);
    const browser = reads[0];
    const botReads = reads.slice(1, 1 + BOTS.length);
    const discoveryReads = reads.slice(1 + BOTS.length);
    const checks = [
      ...DISCOVERY.map((spec, index) => discoveryCheck(spec, discoveryReads[index])),
      headerCheck(browser),
      botCheck(browser, botReads),
      primaryCheck(browser),
    ];
    const score = checks.reduce((sum, check) => sum + check.earned, 0);
    const grade = gradeFor(score);
    const failing = checks.filter((check) => check.status === "repair");
    const recommended = recommend(failing.map((check) => check.code));
    const claimUrl = recommended.checkoutUrl;
    const shown = publicUrl(target);
    const share = shareFields(shown, claimUrl);
    const body = {
      url: shown,
      score,
      grade,
      checks,
      failingChecks: failing.map((check) => check.code),
      recommended: offerView(recommended),
      claimUrl,
      ...share,
      contact: CONTACT,
    };
    return { ok: true, status: 200, text: linesFor(score, grade, recommended, checks, claimUrl, share.badgeUrl), body };
  } finally {
    budget.dispose();
  }
}

export async function diagnoseEndpointsBatch(input, options = {}) {
  const parsed = parseBatch(input);
  if (!parsed.ok) return parsed.result;
  if (options.clientKey) {
    try {
      for (let index = 0; index < parsed.urls.length; index += 1) consumeClient(`batch:${options.clientKey}`);
    } catch (error) {
      if (error instanceof RateLimitError) return limited(error);
      throw error;
    }
  }
  const admitted = [];
  for (const url of parsed.urls) {
    try {
      const row = await assertPublicUrl(url, options.lookup, { signal: options.signal, timeoutMs: 2000 });
      admitted.push(row.url);
    } catch (error) {
      if (error instanceof PublicHostError) return invalid(refusalFor(error));
      return invalid(PRIVATE_HOST);
    }
  }
  const outcomes = await mapLimit(admitted, BATCH_CONCURRENCY, (url) => diagnoseEndpoint(
    { url: url.href },
    { exchange: options.exchange, lookup: options.lookup, signal: options.signal },
  ));
  for (const outcome of outcomes) {
    if (!outcome?.ok) return outcome?.ok === false ? outcome : invalid(PRIVATE_HOST);
  }
  const results = outcomes.map((outcome) => ({
    url: outcome.body.url,
    score: outcome.body.score,
    grade: outcome.body.grade,
    failingChecks: outcome.body.failingChecks,
    recommended: outcome.body.recommended,
    badgeUrl: outcome.body.badgeUrl,
    badgeMarkdown: outcome.body.badgeMarkdown,
  }));
  const distinct = new Map();
  for (const result of results) distinct.set(result.recommended.id, result.recommended);
  let topId = results[0].recommended.id;
  for (const id of distinct.keys()) {
    if (publishedOffer(id).cents > publishedOffer(topId).cents) topId = id;
  }
  const top = publishedOffer(topId);
  const scores = results.map((result) => result.score);
  const failingChecks = [];
  const seenCodes = new Set();
  for (const result of results) {
    for (const code of result.failingChecks) {
      if (seenCodes.has(code)) continue;
      seenCodes.add(code);
      failingChecks.push(code);
    }
  }
  const body = {
    count: results.length,
    averageScore: Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length),
    worstGrade: gradeFor(Math.min(...scores)),
    failingChecks,
    results,
    topRecommendedOffer: offerView(top),
    totalDistinctRepairUsd: [...distinct.values()].reduce((sum, offer) => sum + offer.usd, 0),
    checkoutUrl: top.checkoutUrl,
    contact: CONTACT,
  };
  return { ok: true, status: 200, text: batchLines(body), body };
}

export function handoffFromPilot(pilot) {
  if (!pilot || typeof pilot !== "object") return { tool: DIAGNOSE_TOOL_NAME };
  return {
    tool: DIAGNOSE_TOOL_NAME,
    mcpClient: pilot.mcpClient || undefined,
    hop: pilot.hop ?? null,
    ref: pilot.hopRef || null,
    attrRef: pilot.attrRef || null,
  };
}

function agentRefDecision(req) {
  return resolveAgentRef(req?.headers?.["x-agent-ref"], req?.query?.agent_ref);
}

function stampAgentRef(res, resolved) {
  if (resolved?.value) res.set("X-Agent-Ref", resolved.value);
  else if (resolved?.ignored) res.set("X-Agent-Ref-Ignored", resolved.ignored);
}

function handoffWithAgentRef(pilot, resolved) {
  const handoff = handoffFromPilot(pilot);
  if (resolved?.value) handoff.agentRef = resolved.value;
  return handoff;
}

export async function handleEndpointDiagnose(req, res) {
  const resolved = agentRefDecision(req);
  const configured = req.app?.get?.("diagnosticTransport") || {};
  const queryUrl = Array.isArray(req.query?.url) ? null : req.query?.url;
  const outcome = await diagnoseEndpoint(
    { url: typeof queryUrl === "string" ? queryUrl : "" },
    {
      exchange: configured.exchange,
      lookup: configured.lookup,
      clientKey: clientKey(req),
    },
  );
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "no-store");
  stampAgentRef(res, resolved);
  if (!outcome.ok) {
    if (outcome.retryAfterSec) res.set("Retry-After", String(outcome.retryAfterSec));
    return res.status(outcome.status || 400).json({ error: outcome.text });
  }
  const decorated = decorateCheckoutLinks(outcome, handoffWithAgentRef(req.pilotAttribution, resolved));
  return res.status(200).json(decorated.outcome.body);
}

function sendSvg(res, outcome) {
  const body = Buffer.from(outcome.svg);
  res.status(outcome.status);
  res.set("Content-Type", "image/svg+xml; charset=utf-8");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", outcome.status === 429 ? "no-store" : "public, max-age=300");
  if (outcome.retryAfterSec) res.set("Retry-After", String(outcome.retryAfterSec));
  res.set("Content-Length", String(body.length));
  return res.end(body);
}

export async function handleWireBadge(req, res) {
  const configured = req.app?.get?.("diagnosticTransport") || {};
  const outcome = await wireBadge(req.query, {
    exchange: configured.exchange,
    lookup: configured.lookup,
    clientKey: clientKey(req),
  });
  return sendSvg(res, outcome);
}

export async function handleBatchDiagnose(req, res) {
  const resolved = agentRefDecision(req);
  const configured = req.app?.get?.("diagnosticTransport") || {};
  const outcome = await diagnoseEndpointsBatch(req.body, {
    exchange: configured.exchange,
    lookup: configured.lookup,
    clientKey: clientKey(req),
  });
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "no-store");
  stampAgentRef(res, resolved);
  if (!outcome.ok) {
    if (outcome.retryAfterSec) res.set("Retry-After", String(outcome.retryAfterSec));
    return res.status(outcome.status || 400).json({ error: outcome.text });
  }
  const pilot = handoffWithAgentRef(req.pilotAttribution, resolved);
  const decorated = decorateCheckoutLinks(outcome, { ...pilot, tool: BATCH_TOOL_NAME });
  return res.status(200).json(decorated.outcome.body);
}
