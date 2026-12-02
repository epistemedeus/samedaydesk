import { parseX402Challenge } from "agent-payment-integrity";
import { mcpSubjectKey, x402SubjectKey } from "../../server/conformance/records.js";
import { assertPublicUrl } from "../../server/lib/agent-readiness/ssrf.js";
import { rawExchange } from "../../server/lib/agent-readiness/probe.js";
import { createRequestBudget } from "../../server/lib/agent-readiness/request-budget.js";
import { createChecksSnapshot, MAX_CHECKS } from "./index.mjs";
import { CLIENT_INFO, MCP_CURRENT, MCP_VERSIONS, object, rpcResult, toolsListSeen } from "./protocol.mjs";

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const GET_LIMIT = 2;
const SESSION_ID = /^[\x21-\x2b\x2d-\x7e]{1,256}$/;
const ROUTE = /^\/(?:[A-Za-z0-9_.~-]+\/)*[A-Za-z0-9_.~-]*$/;
const PUBLIC_QUERY = new Map([["https://agents.samedaydesk.com/extract", "?url=https%3A%2F%2Fexample.com"]]);
const USER_AGENT = "SameDayDeskDirectory/1.0 (+https://samedaydesk.com/directory)";

function admittedUrl(input, kind) {
  if (typeof input !== "string" || input.length > 2048 || /[\s\\#]/.test(input)) {
    throw new Error("Invalid public probe URL");
  }
  const url = new URL(input);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !x402SubjectKey({ host: url.hostname }) || !ROUTE.test(url.pathname) ||
      (url.search && (kind !== "x402" || PUBLIC_QUERY.get(url.origin + url.pathname) !== url.search))) {
    throw new Error("Invalid public probe URL");
  }
  return url;
}

function admitTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0 || targets.length > MAX_CHECKS) {
    throw new Error("Supply a nonempty, bounded target list");
  }
  const seen = new Set();
  return targets.map((target) => {
    const { kind, subject, url, protocolVersion = MCP_CURRENT } = target ?? {};
    const key = kind === "mcp" ? mcpSubjectKey(subject) : kind === "x402" ? x402SubjectKey(subject) : null;
    if (!key || seen.has(`${kind}:${key}`)) throw new Error("Invalid or duplicate directory subject");
    const endpoint = admittedUrl(url, kind);
    const host = x402SubjectKey(subject);
    if (host !== endpoint.hostname || (kind === "mcp" && !MCP_VERSIONS.includes(protocolVersion))) {
      throw new Error("Target does not match its directory subject or protocol revision");
    }
    seen.add(`${kind}:${key}`);
    return { kind, subject, endpoint, protocolVersion };
  });
}

function refusal(status, reason, details = {}) {
  return { status, reason, ...details };
}

function responseRefusal(response) {
  if (response.error || !response.status) return refusal("unavailable", "connection");
  const httpStatus = response.status;
  if (httpStatus === 401 || (httpStatus === 403 && response.headers?.["www-authenticate"])) {
    return refusal("auth-required", "http-auth", { httpStatus });
  }
  if ([404, 408, 410, 425, 429].includes(httpStatus) || httpStatus >= 500) {
    return refusal("unavailable", "http-unavailable", { httpStatus });
  }
  if (REDIRECTS.has(httpStatus)) return refusal("protocol-refused", "redirect", { httpStatus });
  return refusal("protocol-refused", "response", { httpStatus });
}

async function verifiedExchange(endpoint, budget, deps, fields) {
  if (budget.exhausted) return { error: "deadline" };
  let addresses;
  try {
    ({ addresses } = await assertPublicUrl(endpoint, deps.lookup, { signal: budget.signal }));
  } catch (error) {
    if (budget.exhausted || error.message === "Could not resolve that host") return { error: "connection" };
    if (error.code === "ssrf") return { refused: true };
    throw error;
  }
  return deps.exchange(endpoint, {
    address: addresses[0],
    timeoutMs: Math.max(1, budget.remaining()),
    signal: budget.signal,
    userAgent: USER_AGENT,
    ...fields,
  });
}

function exchangeRefusal(response) {
  return response.refused ? refusal("protocol-refused", "public-address") : responseRefusal(response);
}

function matchesResource(resourceUrl, endpoint) {
  try {
    const resource = new URL(resourceUrl);
    return resource.origin === endpoint.origin && resource.pathname === endpoint.pathname &&
      !resource.username && !resource.password && !resource.hash &&
      (!resource.search || resource.search === endpoint.search);
  } catch {
    return false;
  }
}

async function x402Check(start, budget, deps) {
  let endpoint = start;
  for (let hop = 0; ; hop += 1) {
    const response = await verifiedExchange(endpoint, budget, deps, {
      method: "GET",
      maxBytes: 0,
      headers: { accept: "application/json" },
    });
    const status = response.status;
    if (response.refused || response.error || !status) return exchangeRefusal(response);
    if (REDIRECTS.has(status)) {
      if (hop === GET_LIMIT || !response.headers?.location) return responseRefusal(response);
      const location = response.headers.location;
      let next;
      try {
        next = admittedUrl(new URL(location, endpoint).href, "x402");
      } catch {
        return responseRefusal(response);
      }
      if (next.origin !== start.origin) return responseRefusal(response);
      endpoint = next;
      continue;
    }
    if (status !== 402) return responseRefusal(response);
    const header = response.headers?.["payment-required"];
    const canonical = typeof header === "string" && header.length <= 32_768
      ? Buffer.from(header, "base64").toString("base64") : null;
    if (!canonical || (header !== canonical && header !== canonical.replace(/=+$/, ""))) {
      return refusal("protocol-refused", "challenge", { httpStatus: 402 });
    }
    const checked = parseX402Challenge(header);
    if (checked.error || !matchesResource(checked.payload.resource.url, endpoint)) {
      return refusal("protocol-refused", "challenge", { httpStatus: 402 });
    }
    return { status: "checked", httpStatus: 402, x402Version: 2, route: endpoint.pathname };
  }
}

async function mcpCheck({ endpoint, protocolVersion }, budget, deps) {
  const headers = { accept: "application/json, text/event-stream", "content-type": "application/json" };
  const post = (message, requestHeaders = {}) => verifiedExchange(endpoint, budget, deps, {
    method: "POST",
    maxBytes: 192 * 1024,
    headers: { ...headers, ...requestHeaders },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
  });
  let version = protocolVersion;
  let listParams = {};
  let listHeaders;
  if (version === MCP_CURRENT) {
    listHeaders = { "mcp-protocol-version": version, "mcp-method": "tools/list" };
    listParams = {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    };
  } else {
    const init = await post({
      id: 1, method: "initialize",
      params: { protocolVersion: version, capabilities: {}, clientInfo: CLIENT_INFO },
    });
    if (init.refused || init.error || init.status !== 200) return exchangeRefusal(init);
    const result = rpcResult(init, 1);
    version = result?.protocolVersion;
    const session = init.headers?.["mcp-session-id"];
    if (version === MCP_CURRENT || !MCP_VERSIONS.includes(version) ||
        !object(result.capabilities?.tools) || !object(result.serverInfo) ||
        typeof result.serverInfo.name !== "string" || typeof result.serverInfo.version !== "string" ||
        (session !== undefined && !SESSION_ID.test(session))) {
      return refusal("protocol-refused", "initialize", { httpStatus: init.status });
    }
    listHeaders = { "mcp-protocol-version": version, ...(session ? { "mcp-session-id": session } : {}) };
    const initialized = await post({ method: "notifications/initialized" }, listHeaders);
    if (initialized.refused || initialized.error || initialized.status !== 202) return exchangeRefusal(initialized);
    if (initialized.body || initialized.truncated) return refusal("protocol-refused", "initialize", { httpStatus: 202 });
  }
  const listed = await post({ id: 2, method: "tools/list", params: listParams }, listHeaders);
  if (listed.refused || listed.error || listed.status !== 200) return exchangeRefusal(listed);
  if (!toolsListSeen(rpcResult(listed, 2))) return refusal("protocol-refused", "tools-list", { httpStatus: listed.status });
  const revision = version === MCP_CURRENT ? { requestedProtocolVersion: version } : { protocolVersion: version };
  return { status: "checked", httpStatus: 200, ...revision };
}

export async function probeDirectory(targets, { signal, lookup, exchange, now = Date.now } = {}) {
  const admitted = admitTargets(targets);
  const run = createRequestBudget(24_000, signal);
  const checks = [];
  const deps = { lookup, exchange: exchange ?? rawExchange };
  try {
    for (const target of admitted) {
      if (run.exhausted) throw new Error("Directory probe deadline expired before the next target");
      const budget = createRequestBudget(6_000, run.signal);
      try {
        const result = target.kind === "mcp" ? await mcpCheck(target, budget, deps)
          : await x402Check(target.endpoint, budget, deps);
        signal?.throwIfAborted();
        checks.push({
          kind: target.kind,
          subject: target.subject,
          checkedAt: new Date(now()).toISOString(),
          ...result,
        });
      } finally {
        budget.dispose();
      }
    }
  } finally {
    run.dispose();
  }
  return createChecksSnapshot(checks, { evidence: lookup || exchange || now !== Date.now ? "fixture" : "public-read", now: now() });
}
