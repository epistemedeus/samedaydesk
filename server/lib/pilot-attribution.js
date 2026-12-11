// First-party redirect cookie and MCP handoff for Checkout session metadata.
// Hostname, campaign, and hop only. No raw IP, email, user agent, or query string.
import { randomUUID } from "node:crypto";
import { commerceUtm } from "./commerce-journey.js";
import {
  AttributionError,
  FORBIDDEN_PII_KEYS,
  canonicalAgentRef,
  inspectAgentRef,
  isPilotQa,
  readMcpBaggage,
} from "../vendor/agentic-attribution-kit/agentic-attribution.mjs";

export const COOKIE_NAME = "pilot_attr_v1";
export const COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const checkoutUrlPattern = () => /https:\/\/samedaydesk\.com\/(?:checkout|care\/buy)\?offer=[a-z0-9_]+/g;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STRIPE_VALUE = /^[A-Za-z0-9_.:/-]{1,180}$/;
const UTM_VALUE = /^[A-Za-z0-9_.-]{1,64}$/;
const CLIENT_VALUE = /^[A-Za-z0-9._-]{1,32}(?:\/[A-Za-z0-9._-]{1,32})?$/;
const PATH_VALUE = /^\/[A-Za-z0-9_./~-]{0,180}$/;
const TOKEN = /^[A-Za-z0-9._-]{1,32}$/;
const TOOL_NAME = /^[a-z0-9_]{1,64}$/;
const HOPS = new Set(["0", "1", "2"]);
const SPEC_KEYS = [
  "firstTouch",
  "lastTouch",
  "touchCount",
  "firstLandingPath",
  "firstSeenDate",
  "aiFlag",
  "hop",
  "hopRef",
  "attrRef",
  "agentRef",
  "mcpClient",
  "tool",
];

let graphSink = (event) => {
  console.log(JSON.stringify(event));
};

export function setGraphSignalSink(next) {
  const previous = graphSink;
  graphSink = typeof next === "function" ? next : (event) => console.log(JSON.stringify(event));
  return previous;
}

function forbiddenNorm(name) {
  return String(name).toLowerCase().replace(/[_-]/g, "");
}

const FORBIDDEN_NORM = new Set(FORBIDDEN_PII_KEYS.map(forbiddenNorm));

export function containsForbiddenKey(value, seen = new Set()) {
  if (value == null || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => containsForbiddenKey(item, seen));
  return Object.keys(value).some((key) => FORBIDDEN_NORM.has(forbiddenNorm(key)) || containsForbiddenKey(value[key], seen));
}

function one(query, key) {
  const value = query?.[key];
  return typeof value === "string" ? value : null;
}

function utmToken(value) {
  if (typeof value !== "string") return null;
  const token = value.normalize("NFKC").trim();
  if (!UTM_VALUE.test(token) || token.normalize("NFKC").includes("@")) return null;
  return token;
}

function clientQuery(value) {
  if (typeof value !== "string") return null;
  const token = value.normalize("NFKC").trim();
  if (!CLIENT_VALUE.test(token) || token.normalize("NFKC").includes("@")) return null;
  return token;
}

function isIpHost(host) {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(":");
}

export function refererHostname(header) {
  if (typeof header !== "string" || header.length === 0 || header.length > 2048) return null;
  try {
    const url = new URL(header);
    if (url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || host.length > 253 || isIpHost(host)) return null;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return null;
    if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith(".") || host.endsWith(".") || host.includes("..")) return null;
    return host;
  } catch {
    return null;
  }
}

function hopValue(value) {
  if (typeof value !== "string" || !HOPS.has(value)) return null;
  return Number(value);
}

function uuidValue(value) {
  if (typeof value !== "string") return null;
  const token = value.normalize("NFKC").trim().toLowerCase();
  return UUID_RE.test(token) ? token : null;
}

function clientPiece(value) {
  if (typeof value !== "string") return "";
  const token = value.normalize("NFKC").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32);
  return TOKEN.test(token) ? token : "";
}

export function clientParts(info) {
  return {
    name: clientPiece(info?.name),
    version: clientPiece(info?.version),
  };
}

export function clientToken(info) {
  const parts = clientParts(info);
  if (!parts.name) return "unknown";
  return parts.version ? `${parts.name}/${parts.version}` : parts.name;
}

function safePath(path) {
  if (typeof path !== "string" || !PATH_VALUE.test(path) || path.includes("..")) return "/";
  return path;
}

function touchLabel(signals) {
  const parts = [];
  if (signals.aiFlag) parts.push(signals.aiFlag);
  if (signals.utmSource) parts.push(`utm/${signals.utmSource}`);
  if (signals.utmMedium) parts.push(`medium/${signals.utmMedium}`);
  if (signals.utmCampaign) parts.push(`campaign/${signals.utmCampaign}`);
  if (signals.refererHost) parts.push(`host/${signals.refererHost}`);
  if (signals.mcpClient) parts.push(`mcp/${signals.mcpClient}`);
  if (signals.tool) parts.push(`tool/${signals.tool}`);
  if (signals.hop != null && !signals.tool && !signals.mcpClient) parts.push(`hop/${signals.hop}`);
  const label = parts.join("/");
  return STRIPE_VALUE.test(label) ? label : null;
}

export function resolveAgentRef(header, query) {
  const left = inspectAgentRef(header);
  const right = inspectAgentRef(query);
  if (left.status === "absent" && right.status === "absent") return { value: null, ignored: null };
  if (left.status === "accepted" && right.status === "accepted") {
    if (left.value === right.value) return { value: left.value, ignored: null };
    return { value: null, ignored: "mismatch" };
  }
  if (left.status === "accepted" && right.status === "absent") return { value: left.value, ignored: null };
  if (right.status === "accepted" && left.status === "absent") return { value: right.value, ignored: null };
  if (left.reason === "uuid_use_ref" || right.reason === "uuid_use_ref") {
    return { value: null, ignored: "uuid_use_ref" };
  }
  return { value: null, ignored: "bad_syntax" };
}

export function readRequestSignals(req) {
  const query = req?.query || {};
  const aiFlag = one(query, "googsrc") === "ai-uk" ? "google_ai_uk" : null;
  const tool = one(query, "attr_tool");
  const mcpClient = readMcpClient(query);
  const agent = resolveAgentRef(req?.headers?.["x-agent-ref"], query.agent_ref);
  return {
    aiFlag,
    utmSource: utmToken(one(query, "utm_source")),
    utmMedium: utmToken(one(query, "utm_medium")),
    utmCampaign: utmToken(one(query, "utm_campaign")),
    refererHost: refererHostname(req?.headers?.referer || req?.headers?.referrer),
    hop: hopValue(one(query, "hop")) ?? hopValue(one(query, "attr_hop")),
    hopRef: uuidValue(one(query, "ref")) || uuidValue(one(query, "attr_ref")),
    attrRef: uuidValue(one(query, "attr_ref")) || uuidValue(one(query, "ref")),
    agentRef: agent.value,
    mcpClient: mcpClient && mcpClient !== "unknown" ? mcpClient : null,
    tool: tool && TOOL_NAME.test(tool) ? tool : null,
  };
}

function readMcpClient(query) {
  return clientQuery(one(query, "mcp_client"));
}

export function preservedRedirectQuery(query) {
  const params = new URLSearchParams();
  const source = query || {};
  for (const [key, value] of Object.entries(commerceUtm(source))) params.set(key, value);
  if (one(source, "googsrc") === "ai-uk") params.set("googsrc", "ai-uk");
  const hop = hopValue(one(source, "hop"));
  if (hop != null) params.set("hop", String(hop));
  const ref = uuidValue(one(source, "ref"));
  if (ref) params.set("ref", ref);
  const agentRef = canonicalAgentRef(one(source, "agent_ref"));
  if (agentRef) params.set("agent_ref", agentRef);
  const attrRef = uuidValue(one(source, "attr_ref"));
  if (attrRef) params.set("attr_ref", attrRef);
  const mcpClient = readMcpClient(source);
  if (mcpClient) params.set("mcp_client", mcpClient);
  const tool = one(source, "attr_tool");
  if (tool && TOOL_NAME.test(tool)) params.set("attr_tool", tool);
  const attrHop = hopValue(one(source, "attr_hop"));
  if (attrHop != null) params.set("attr_hop", String(attrHop));
  return params.toString();
}

function canonical(value) {
  const next = {
    firstTouch: value.firstTouch,
    lastTouch: value.lastTouch,
    touchCount: value.touchCount,
    firstLandingPath: value.firstLandingPath,
    firstSeenDate: value.firstSeenDate,
    aiFlag: value.aiFlag ?? null,
    hop: value.hop ?? null,
    hopRef: value.hopRef ?? null,
    ...(value.attrRef ? { attrRef: value.attrRef } : {}),
    ...(value.agentRef ? { agentRef: value.agentRef } : {}),
  };
  if (value.mcpClient) next.mcpClient = value.mcpClient;
  if (value.tool) next.tool = value.tool;
  return next;
}

function validAttribution(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (containsForbiddenKey(value)) return null;
  if (Object.keys(value).some((key) => !SPEC_KEYS.includes(key))) return null;
  if (!STRIPE_VALUE.test(value.firstTouch || "") || !STRIPE_VALUE.test(value.lastTouch || "")) return null;
  if (!Number.isInteger(value.touchCount) || value.touchCount < 1 || value.touchCount > 99) return null;
  if (!PATH_VALUE.test(value.firstLandingPath || "") || value.firstLandingPath.includes("..")) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.firstSeenDate || "")) return null;
  if (value.aiFlag != null && value.aiFlag !== "google_ai_uk") return null;
  if (value.hop != null && ![0, 1, 2].includes(value.hop)) return null;
  if (value.hopRef != null && !UUID_RE.test(value.hopRef)) return null;
  if (value.attrRef != null && !UUID_RE.test(value.attrRef)) return null;
  if (value.agentRef != null && canonicalAgentRef(value.agentRef) !== value.agentRef) return null;
  if (value.mcpClient != null && !CLIENT_VALUE.test(value.mcpClient)) return null;
  if (value.tool != null && !TOOL_NAME.test(value.tool)) return null;
  return canonical(value);
}

export function encodeAttribution(value) {
  return Buffer.from(JSON.stringify(canonical(value)), "utf8").toString("base64url");
}

export function decodeAttribution(token) {
  if (typeof token !== "string" || token.length < 2 || token.length > 2048) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    return validAttribution(parsed);
  } catch {
    return null;
  }
}

function cookieToken(header) {
  const match = /(?:^|;\s*)pilot_attr_v1=([^;]+)/.exec(header || "");
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function readPilotAttribution(req) {
  return decodeAttribution(cookieToken(req?.headers?.cookie));
}

function foldSignals(current, signals, path, today) {
  const label = touchLabel(signals);
  const hasSignal = Boolean(
    label || signals.hop != null || signals.hopRef || signals.attrRef || signals.aiFlag || signals.agentRef,
  );
  if (!current && !hasSignal) return { attribution: null, changed: false };
  if (!current) {
    const first = label || (signals.hop != null ? `hop/${signals.hop}` : (signals.hopRef ? "handoff" : (signals.agentRef ? "agent_ref" : null)));
    if (!first || !STRIPE_VALUE.test(first)) return { attribution: null, changed: false };
    return {
      changed: true,
      attribution: canonical({
        firstTouch: first,
        lastTouch: first,
        touchCount: 1,
        firstLandingPath: safePath(path),
        firstSeenDate: today,
        aiFlag: signals.aiFlag,
        hop: signals.hop,
        hopRef: signals.hopRef,
        attrRef: signals.attrRef,
        agentRef: signals.agentRef,
        mcpClient: signals.mcpClient,
        tool: signals.tool,
      }),
    };
  }
  const next = { ...current };
  let changed = false;
  if (label && label !== current.lastTouch) {
    next.lastTouch = label;
    next.touchCount = Math.min(99, current.touchCount + 1);
    changed = true;
  }
  if (signals.aiFlag === "google_ai_uk" && next.aiFlag !== "google_ai_uk") {
    next.aiFlag = "google_ai_uk";
    changed = true;
  }
  if (signals.hop != null && next.hop !== signals.hop) {
    next.hop = signals.hop;
    changed = true;
  }
  if (signals.hopRef && next.hopRef !== signals.hopRef) {
    next.hopRef = signals.hopRef;
    changed = true;
  }
  if (signals.attrRef && next.attrRef !== signals.attrRef) {
    next.attrRef = signals.attrRef;
    changed = true;
  }
  if (signals.agentRef && next.agentRef !== signals.agentRef) {
    next.agentRef = signals.agentRef;
    changed = true;
  }
  if (signals.mcpClient && next.mcpClient !== signals.mcpClient) {
    next.mcpClient = signals.mcpClient;
    changed = true;
  }
  if (signals.tool && next.tool !== signals.tool) {
    next.tool = signals.tool;
    changed = true;
  }
  const attribution = validAttribution(canonical(next));
  return { attribution, changed: changed && attribution != null };
}

function safeStripeValue(key, value) {
  if (value == null) return null;
  const text = String(value);
  if ((key === "hop" || key === "attr_hop") && !HOPS.has(text)) return null;
  if ((key === "ref" || key === "attr_ref") && !UUID_RE.test(text)) return null;
  if (key === "agent_ref") return canonicalAgentRef(text);
  if (!STRIPE_VALUE.test(text) || text.normalize("NFKC").includes("@")) return null;
  return text;
}

export function attributionForStripe(pilot) {
  const fields = {};
  const extras = {};
  if (!pilot || typeof pilot !== "object") return { fields, extras };
  const put = (bag, key, value) => {
    const safe = safeStripeValue(key, value);
    if (safe) bag[key] = safe;
  };
  put(fields, "attr_first", pilot.firstTouch);
  put(fields, "attr_last", pilot.lastTouch);
  put(fields, "attr_landing", pilot.firstLandingPath);
  put(fields, "attr_ai_flag", pilot.aiFlag);
  put(fields, "attr_mcp_client", pilot.mcpClient);
  if (pilot.hop != null) put(fields, "hop", pilot.hop);
  put(fields, "ref", pilot.hopRef || pilot.attrRef);
  put(fields, "agent_ref", pilot.agentRef);
  put(extras, "attr_tool", pilot.tool);
  if (pilot.hop != null) put(extras, "attr_hop", pilot.hop);
  put(extras, "attr_ref", pilot.attrRef || pilot.hopRef);
  return { fields, extras };
}

export function stampStripeExtras(session, extras) {
  if (!session || !extras) return session;
  const entries = Object.entries(extras).filter(([, value]) => value != null);
  if (!entries.length) return session;
  const write = (metadata) => {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;
    for (const [key, value] of entries) metadata[key] = value;
  };
  write(session.metadata);
  if (session.payment_intent_data) write(session.payment_intent_data.metadata);
  if (session.subscription_data) write(session.subscription_data.metadata);
  if (session.invoice_creation?.invoice_data) write(session.invoice_creation.invoice_data.metadata);
  return session;
}

export function createPilotAttributionMiddleware(options = {}) {
  const now = options.now || (() => new Date());
  return function pilotAttribution(req, res, next) {
    try {
      const current = readPilotAttribution(req);
      const today = now().toISOString().slice(0, 10);
      const { attribution, changed } = foldSignals(current, readRequestSignals(req), req.path || "/", today);
      if (attribution) req.pilotAttribution = attribution;
      if (changed && attribution && res && typeof res.writeHead === "function") {
        const encoded = encodeAttribution(attribution);
        const original = res.writeHead;
        let armed = true;
        res.writeHead = function writeHead(...args) {
          if (armed) {
            armed = false;
            res.cookie(COOKIE_NAME, encoded, {
              maxAge: COOKIE_MAX_AGE_MS,
              sameSite: "lax",
              httpOnly: true,
              secure: process.env.NODE_ENV === "production",
              path: "/",
            });
          }
          return original.apply(this, args);
        };
      }
    } catch {
      // A bad cookie must not block the page or the payment.
    }
    if (typeof next === "function") next();
  };
}

export const pilotAttributionMiddleware = createPilotAttributionMiddleware();

export function readCallBaggage(params) {
  if (!params || !params._meta || params._meta.baggage == null) return { hop: null, ref: null };
  return readMcpBaggage(params);
}

export function isAttributionRefusal(error) {
  return error instanceof AttributionError;
}

function addHandoff(url, handoff) {
  const parsed = new URL(url);
  if (parsed.origin !== "https://samedaydesk.com") return url;
  if (parsed.pathname !== "/checkout" && parsed.pathname !== "/care/buy") return url;
  if (handoff.agentRef) parsed.searchParams.set("agent_ref", handoff.agentRef);
  parsed.searchParams.set("attr_ref", handoff.attrRef);
  parsed.searchParams.set("mcp_client", handoff.mcpClient);
  parsed.searchParams.set("attr_tool", handoff.tool);
  if (handoff.hop != null) parsed.searchParams.set("attr_hop", String(handoff.hop));
  if (handoff.ref) parsed.searchParams.set("ref", handoff.ref);
  return parsed.href;
}

export function decorateCheckoutLinks(outcome, handoff, random = randomUUID) {
  if (!outcome || outcome.ok !== true) return { outcome, attrRef: null };
  const attrRef = uuidValue(handoff.attrRef) || random();
  if (!UUID_RE.test(attrRef)) return { outcome, attrRef: null };
  const stamp = {
    attrRef,
    mcpClient: clientQuery(handoff.mcpClient) || "unknown",
    tool: TOOL_NAME.test(handoff.tool || "") ? handoff.tool : "tool",
    hop: [0, 1, 2].includes(handoff.hop) ? handoff.hop : null,
    ref: uuidValue(handoff.ref),
    agentRef: canonicalAgentRef(typeof handoff.agentRef === "string" ? handoff.agentRef : ""),
  };
  let used = false;
  const rewrite = (value) => value.replace(checkoutUrlPattern(), (match) => {
    used = true;
    return addHandoff(match, stamp);
  });
  const walk = (value) => {
    if (typeof value === "string") return rewrite(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      const next = {};
      for (const [key, item] of Object.entries(value)) next[key] = walk(item);
      return next;
    }
    return value;
  };
  const body = walk(outcome.body);
  const text = typeof outcome.text === "string" ? rewrite(outcome.text) : outcome.text;
  if (!used) return { outcome, attrRef: null };
  return { outcome: { ...outcome, body, text }, attrRef, mcpClient: stamp.mcpClient, tool: stamp.tool };
}

function defined(fields) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null && value !== ""));
}

export function emitGraphSignal(input = {}) {
  const qa = isPilotQa(input.headers);
  const event = defined({
    schema: "pilot.graph-signal.v1",
    direction: "graph_to_ledger",
    brand: "samedaydesk",
    kind: input.kind,
    partition: qa ? "qa" : "live",
    qaExcluded: qa,
    buyerMetrics: false,
    mcpClient: input.mcpClient,
    mcpClientName: input.mcpClientName,
    mcpClientVersion: input.mcpClientVersion,
    tool: input.tool,
    toolCount: Number.isInteger(input.toolCount) ? input.toolCount : undefined,
    status: input.status,
    hop: [0, 1, 2].includes(input.hop) ? input.hop : undefined,
    ref: uuidValue(input.ref) || undefined,
    attrRef: uuidValue(input.attrRef) || undefined,
  });
  if (containsForbiddenKey(event)) return null;
  if (event.buyerMetrics !== false) return null;
  graphSink(event);
  return event;
}

export function clientFromBatch(entries) {
  for (const message of entries || []) {
    const entry = message?.entry;
    if (entry?.method !== "initialize") continue;
    const parts = clientParts(entry.params?.clientInfo);
    if (!parts.name) continue;
    return {
      mcpClient: parts.version ? `${parts.name}/${parts.version}` : parts.name,
      mcpClientName: parts.name,
      mcpClientVersion: parts.version || undefined,
    };
  }
  return {};
}

export function emitMcpObservation(entry, result, ctx = {}) {
  const method = entry?.method;
  const headers = ctx.headers;
  const client = {
    headers,
    mcpClient: ctx.mcpClient,
    mcpClientName: ctx.mcpClientName,
    mcpClientVersion: ctx.mcpClientVersion,
  };
  if (method === "initialize") {
    const parts = clientParts(entry.params?.clientInfo);
    return emitGraphSignal({
      ...client,
      kind: "mcp_initialize",
      mcpClientName: parts.name || undefined,
      mcpClientVersion: parts.version || undefined,
      mcpClient: parts.name ? (parts.version ? `${parts.name}/${parts.version}` : parts.name) : undefined,
    });
  }
  if (method === "tools/list") {
    const tools = result?.result?.tools;
    return emitGraphSignal({ ...client, kind: "mcp_tools_list", toolCount: Array.isArray(tools) ? tools.length : undefined });
  }
  if (method === "tools/call") {
    const status = ctx.failed || result?.error || result?.result?.isError === true ? "error" : "ok";
    emitGraphSignal({
      ...client,
      kind: "mcp_tools_call",
      tool: typeof entry.params?.name === "string" ? entry.params.name : undefined,
      status,
      hop: ctx.hop,
      ref: ctx.ref,
    });
    if (ctx.attrRef) {
      return emitGraphSignal({
        ...client,
        kind: "mcp_handoff_issued",
        tool: ctx.tool || entry.params?.name,
        status: "ok",
        hop: ctx.hop,
        ref: ctx.ref,
        attrRef: ctx.attrRef,
      });
    }
  }
  return null;
}
