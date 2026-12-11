import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createSdsApp } from "../app.js";
import {
  CHECK_WEIGHTS,
  DISCOVERY_BODY_BYTES,
  BARE_402_CODE,
  BARE_402_SENTENCE,
  diagnoseEndpoint,
  gradeFor,
  resetWireBadgeCache,
  LLMS_TXT_BUDGET_BYTES,
  LLMS_TXT_MEASURE_BYTES,
  LLMS_TXT_OVERSIZE_DEDUCTION,
  resolveLlmsTxtBytes,
} from "../lib/endpoint-diagnostic.js";
import { setGraphSignalSink } from "../lib/pilot-attribution.js";
import { resetRateLimits } from "../lib/agent-readiness/rate-limit.js";
import { publishedOffer } from "../lib/wire-repair-catalog.js";

process.env.AGENT_READINESS_RATE_LIMIT = "1000";

const repo = fileURLToPath(new URL("../..", import.meta.url));
const LEAK = "SECRET_BODY_TOKEN_9f3a";
const RAY = "cf-ray-secret-9f3a";
const REF = "11111111-1111-4111-8111-111111111111";
const PUBLIC = "https://public.example/";

const calls = [];
const lookups = [];
let scene = null;

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function close(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(resolve);
  });
}

function jsonBody(value, status = 200, headers = {}) {
  return {
    status,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ ...value, leak: LEAK }),
  };
}

const discoveryPass = {
  "/.well-known/mcp/server-card.json": jsonBody({ name: "Example" }),
  "/.well-known/ai-catalog.json": jsonBody({ specVersion: "1", entries: [] }),
  "/.well-known/agent-card.json": jsonBody({ name: "Example", skills: [] }),
  "/llms.txt": { status: 200, headers: { "content-type": "text/plain" }, body: `Example tools\n${LEAK}\n` },
};

function page(status, headers = {}, body = `<html>${LEAK}</html>`) {
  return { status, headers: { "content-type": "text/html", "set-cookie": `session=${LEAK}`, ...headers }, body };
}

function split(browser, bot) {
  return (ua) => (/GPTBot|ClaudeBot|PerplexityBot/.test(ua || "") ? bot : browser);
}

function useScene(forUa, paths = {}) {
  scene = { path: "/", forUa, paths: { ...discoveryPass, ...paths } };
}

async function lookup(host) {
  lookups.push(host);
  if (host === "rebind.example") return [{ address: "10.1.2.3", family: 4 }];
  if (host === "missing.example") return [];
  return [{ address: "93.184.216.34", family: 4 }];
}

function llmsText(bytes, head = "Example tools\n") {
  const size = Buffer.byteLength(head);
  if (bytes < size) throw new Error("llms fixture is shorter than its heading");
  return head + "a".repeat(bytes - size);
}

async function exchange(target, { userAgent, maxBytes }) {
  const url = target instanceof URL ? target : new URL(String(target));
  calls.push({ path: url.pathname, ua: userAgent, href: `${url.origin}${url.pathname}`, maxBytes });
  if (!scene) throw new Error("exchange should not run");
  const exact = scene.paths[url.pathname];
  if (exact) return typeof exact === "function" ? exact(userAgent) : exact;
  if (url.pathname === scene.path) return scene.forUa(userAgent);
  throw new Error(`unexpected path ${url.pathname}`);
}

function resetProbe() {
  calls.length = 0;
  lookups.length = 0;
}

async function diagnose(url) {
  resetProbe();
  return diagnoseEndpoint({ url }, { exchange, lookup });
}

let base;
let server;

describe("live endpoint diagnostic", { concurrency: false }, () => {
  before(async () => {
    resetRateLimits();
    const app = createSdsApp();
    app.set("diagnosticTransport", { exchange, lookup });
    server = await listen(app);
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await close(server);
  });

  test("grades use the published bands", () => {
    assert.equal(gradeFor(100), "A");
    assert.equal(gradeFor(90), "A");
    assert.equal(gradeFor(80), "B");
    assert.equal(gradeFor(70), "C");
    assert.equal(gradeFor(66), "D");
    assert.equal(gradeFor(59), "F");
  });

  test("rejects private, loopback, link-local, http, and credentialed URLs before any probe", async () => {
    const blocked = [
      "http://public.example/",
      "https://127.0.0.1/",
      "https://localhost/",
      "https://10.0.0.1/",
      "https://192.168.1.20/",
      "https://169.254.169.254/",
      "https://[::1]/",
      "https://[::ffff:127.0.0.1]/",
      "https://alice:s3cret-pass@public.example/",
      "https://public.example/?token=super-secret-token",
    ];
    for (const url of blocked) {
      const outcome = await diagnose(url);
      assert.equal(outcome.ok, false, url);
      assert.equal(outcome.status, 400, url);
      assert.equal(calls.length, 0, url);
      const text = JSON.stringify(outcome);
      assert.equal(text.includes("s3cret-pass"), false);
      assert.equal(text.includes("alice"), false);
      assert.equal(text.includes("super-secret-token"), false);
    }
    const http = await diagnose("http://public.example/");
    assert.match(http.text, /Use https/);
    const creds = await diagnose("https://alice:s3cret-pass@public.example/");
    assert.match(creds.text, /username and password/);
  });

  test("rejects a DNS answer that is not a public address", async () => {
    const rebound = await diagnose("https://rebind.example/");
    assert.equal(rebound.ok, false);
    assert.equal(calls.length, 0);
    assert.match(rebound.text, /public host/);
    const missing = await diagnose("https://missing.example/");
    assert.equal(missing.ok, false);
    assert.equal(calls.length, 0);
    assert.match(missing.text, /did not resolve/);
  });

  test("a passing URL scores 100 and the HTTP route attributes the care checkout", async () => {
    useScene(split(page(200), page(200)));
    const direct = await diagnose(PUBLIC);
    assert.equal(direct.ok, true);
    assert.equal(direct.body.score, 100);
    assert.equal(direct.body.grade, "A");
    assert.deepEqual(direct.body.failingChecks, []);
    assert.equal(direct.body.recommended.id, "keep_it_working");
    assert.equal(direct.body.recommended.usd, 100);
    assert.equal(direct.body.claimUrl, publishedOffer("keep_it_working").checkoutUrl);
    assert.equal(calls.length, 8);
    assert.ok(calls.some((call) => call.ua.includes("GPTBot")));
    assert.ok(calls.some((call) => call.ua.includes("ClaudeBot")));
    assert.ok(calls.some((call) => call.ua.includes("PerplexityBot")));
    assert.equal(JSON.stringify(direct).includes(LEAK), false);

    const skills = Array.from({ length: 40 }, (_, index) => ({
      id: `skill-${index}`,
      name: `Skill ${index}`,
      description: "x".repeat(200),
    }));
    const card = JSON.stringify({ name: "Wide card", skills, supportedInterfaces: [] });
    assert.ok(Buffer.byteLength(card) > 8192);
    useScene(split(page(200), page(200)), {
      "/.well-known/agent-card.json": { status: 200, headers: { "content-type": "application/json" }, body: card },
    });
    const wide = await diagnose(PUBLIC);
    assert.equal(wide.body.checks.find((check) => check.id === "agent_card").status, "pass");
    assert.equal(wide.body.score, 100);

    const response = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.score, 100);
    assert.equal(body.url, "https://public.example/");
    const claim = new URL(body.claimUrl);
    assert.equal(claim.origin + claim.pathname, "https://samedaydesk.com/care/buy");
    assert.equal(claim.searchParams.get("offer"), "keep_it_working");
    assert.match(claim.searchParams.get("attr_ref") || "", /^[0-9a-f-]{36}$/);
    assert.equal(claim.searchParams.get("attr_tool"), "diagnose_endpoint_for_repair");
    assert.equal(JSON.stringify(body).includes(LEAK), false);
  });

  test("HTTP 403 to GPTBot, ClaudeBot, and PerplexityBot maps to the 149 USD repair", async () => {
    const challenge = page(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": RAY });
    useScene(split(page(200), challenge));
    const outcome = await diagnose(PUBLIC);
    assert.equal(outcome.body.score, 66);
    assert.equal(outcome.body.grade, "D");
    assert.deepEqual(outcome.body.failingChecks, ["ai_bot_ua_blocked"]);
    assert.equal(outcome.body.recommended.id, "agent_workflow");
    assert.equal(outcome.body.recommended.usd, 149);
    assert.equal(outcome.body.recommended.name, publishedOffer("agent_workflow").name);
    assert.equal(outcome.body.claimUrl, publishedOffer("agent_workflow").checkoutUrl);
    const check = outcome.body.checks.find((item) => item.id === "ai_bot_user_agent");
    assert.equal(check.browserStatus, 200);
    assert.equal(check.challenge, true);
    assert.deepEqual(check.bots.map((bot) => bot.id), ["gptbot", "claudebot", "perplexitybot"]);
    assert.ok(check.bots.every((bot) => bot.blocked && bot.httpStatus === 403));
    assert.match(check.detail, /149 USD/);
    assert.equal(JSON.stringify(outcome).includes(RAY), false);
    assert.equal(JSON.stringify(outcome).includes(LEAK), false);

    const response = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
    const body = await response.json();
    assert.equal(body.recommended.usd, 149);
    assert.equal(new URL(body.claimUrl).searchParams.get("offer"), "agent_workflow");
  });

  test("HTTP 401 is sign-in at 349 USD and a dead URL is 249 USD", async () => {
    useScene(split(
      page(401, { "www-authenticate": `Bearer realm="${LEAK}"` }),
      page(401, { "www-authenticate": `Bearer realm="${LEAK}"` }),
    ));
    const oauth = await diagnose(PUBLIC);
    assert.equal(oauth.body.score, 75);
    assert.equal(oauth.body.grade, "C");
    assert.deepEqual(oauth.body.failingChecks, ["auth_required"]);
    assert.equal(oauth.body.recommended.id, "agent_mcp_server");
    assert.equal(oauth.body.recommended.usd, 349);
    const oauthCheck = oauth.body.checks.find((item) => item.id === "primary_endpoint");
    assert.equal(oauthCheck.authClass, "oauth");
    assert.equal(oauthCheck.httpStatus, 401);
    assert.match(oauthCheck.detail, /349 USD/);
    assert.equal(JSON.stringify(oauth).includes(LEAK), false);

    useScene(split(page(401, { "www-authenticate": "ApiKey" }), page(401, { "www-authenticate": "ApiKey" })));
    const key = await diagnose(PUBLIC);
    assert.equal(key.body.checks.find((item) => item.id === "primary_endpoint").authClass, "api_key");
    assert.equal(key.body.recommended.usd, 349);

    useScene(split(page(403, { "cf-access-domain": "access.example" }), page(200)));
    const access = await diagnose(PUBLIC);
    const accessCheck = access.body.checks.find((item) => item.id === "primary_endpoint");
    assert.equal(accessCheck.authClass, "cloudflare_access");
    assert.equal(access.body.recommended.id, "agent_mcp_server");
    assert.equal(access.body.failingChecks.includes("ai_bot_ua_blocked"), false);
    assert.equal(JSON.stringify(access).includes("access.example"), false);

    for (const status of [404, 500]) {
      useScene(split(page(status), page(status)));
      const dead = await diagnose(PUBLIC);
      assert.equal(dead.body.score, 75, String(status));
      assert.equal(dead.body.grade, "C", String(status));
      assert.deepEqual(dead.body.failingChecks, ["endpoint_dead"]);
      assert.equal(dead.body.recommended.id, "agent_front_door");
      assert.equal(dead.body.recommended.usd, 249);
      assert.equal(dead.body.claimUrl, publishedOffer("agent_front_door").checkoutUrl);
      const deadCheck = dead.body.checks.find((item) => item.id === "primary_endpoint");
      assert.equal(deadCheck.httpStatus, status);
      assert.match(deadCheck.detail, /249 USD/);
    }
  });

  test("an HTTP 402 with Bazaar metadata and an oversized payment header recommends 499 USD", async () => {
    const mark = "PAY_SECRET_9f3a";
    const bazaar = {
      x402Version: 2,
      accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1", extra: mark }],
      resource: { description: "d".repeat(12_000) },
      extensions: { bazaar: { schema: { properties: { output: { type: "object" } } } } },
    };
    const encoded = Buffer.from(JSON.stringify(bazaar)).toString("base64");
    assert.ok(Buffer.byteLength(encoded) > 8192);
    const pay = (body) => ({
      status: 402,
      headers: {
        "content-type": "application/json",
        "payment-required": encoded,
        "set-cookie": `session=${mark}`,
        authorization: `Bearer ${mark}`,
      },
      body,
    });
    useScene(split(pay(JSON.stringify(bazaar)), pay("")));
    const sized = await diagnose(PUBLIC);
    assert.equal(sized.body.recommended.id, "machine_payment_route");
    assert.equal(sized.body.recommended.usd, 499);
    assert.equal(sized.body.recommended.usd, publishedOffer("machine_payment_route").usd);
    assert.equal(sized.body.failingChecks.includes("x402_missing_bazaar_extension"), false);
    assert.equal(sized.body.failingChecks.includes("x402_header_overflow_8192"), true);
    assert.notEqual(sized.body.recommended.id, "agent_storefront");
    const dumped = JSON.stringify(sized);
    assert.equal(dumped.includes(mark), false);
    assert.equal(dumped.includes(encoded.slice(0, 80)), false);
    assert.equal(dumped.includes("payment-required"), false);

    useScene(split(pay(""), pay("")));
    const headerOnly = await diagnose(PUBLIC);
    assert.equal(headerOnly.body.recommended.id, "machine_payment_route");
    assert.equal(headerOnly.body.recommended.usd, 499);
    assert.equal(headerOnly.body.failingChecks.includes("x402_missing_bazaar_extension"), false);

    const bodyOnly = {
      status: 402,
      headers: {
        "content-type": "application/json",
        "payment-required": "x".repeat(7000),
      },
      body: JSON.stringify({ extensions: { bazaar: { info: { input: { method: "GET" } } }, note: mark } }),
    };
    useScene(split(bodyOnly, bodyOnly));
    const fromBody = await diagnose(PUBLIC);
    assert.equal(fromBody.body.recommended.id, "machine_payment_route");
    assert.equal(fromBody.body.recommended.usd, 499);
    assert.equal(fromBody.body.failingChecks.includes("x402_header_over_6500"), true);
    assert.equal(fromBody.body.failingChecks.includes("cors_missing_payment_required"), false);
    assert.equal(fromBody.body.failingChecks.includes("x402_missing_bazaar_extension"), false);
    assert.equal(JSON.stringify(fromBody).includes(mark), false);

    const corsOnly = {
      status: 402,
      headers: {
        "content-type": "application/json",
        "payment-required": Buffer.from(JSON.stringify({
          x402Version: 2,
          extensions: { bazaar: { schema: {} } },
        })).toString("base64"),
      },
      body: "",
    };
    useScene(split(corsOnly, corsOnly));
    const cors = await diagnose(PUBLIC);
    assert.deepEqual(cors.body.failingChecks, ["cors_missing_payment_required"]);
    assert.equal(cors.body.recommended.id, "machine_payment_route");
    assert.equal(cors.body.recommended.usd, 499);

    const bare = {
      status: 402,
      headers: {
        "content-type": "application/json",
        "payment-required": Buffer.from(JSON.stringify({ x402Version: 2, accepts: [] })).toString("base64"),
        "access-control-allow-origin": "*",
        "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
      },
      body: JSON.stringify({ x402Version: 2, accepts: [] }),
    };
    useScene(split(bare, bare));
    const missing = await diagnose(PUBLIC);
    assert.deepEqual(missing.body.failingChecks, ["x402_missing_bazaar_extension"]);
    assert.equal(missing.body.recommended.id, "agent_storefront");
    assert.equal(missing.body.recommended.usd, 999);

    useScene(split(pay(JSON.stringify(bazaar)), pay("")));
    const response = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(response.status, 200);
    const httpBody = await response.json();
    assert.equal(httpBody.recommended.id, "machine_payment_route");
    assert.equal(httpBody.recommended.usd, 499);
    assert.equal(JSON.stringify(httpBody).includes(mark), false);
    const badge = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    const svg = await badge.text();
    assert.equal(svg.includes(mark), false);
    assert.equal(svg.includes(encoded.slice(0, 40)), false);
    assert.match(svg, /Fix \$499/);
  });

  test("HTTP 402 with no valid payment header flags bare_402 at 499 USD", async () => {
    assert.deepEqual(
      ["agent_workflow", "agent_front_door", "agent_mcp_server", "machine_payment_route", "agent_storefront", "keep_it_working"].map((id) => publishedOffer(id).usd),
      [149, 249, 349, 499, 999, 100],
    );
    const challenge = Buffer.from(JSON.stringify({
      x402Version: 2,
      resource: { url: PUBLIC, description: "Read a public page", mimeType: "application/json" },
      accepts: [{
        scheme: "exact",
        network: "eip155:8453",
        amount: "50000",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee",
        maxTimeoutSeconds: 60,
      }],
      extensions: { bazaar: { schema: { properties: { output: { type: "object" } } } } },
    })).toString("base64");
    const paid = (headerName) => ({
      status: 402,
      headers: {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "access-control-expose-headers": "PAYMENT-REQUIRED, X-PAYMENT-REQUIRED",
        [headerName]: challenge,
      },
      body: "",
    });

    const expectBare = async (response, label) => {
      useScene(split(response, response));
      const outcome = await diagnose(PUBLIC);
      assert.equal(outcome.ok, true, label);
      assert.deepEqual(outcome.body.failingChecks, [BARE_402_CODE], label);
      assert.equal(outcome.body.recommended.id, "machine_payment_route", label);
      assert.equal(outcome.body.recommended.usd, 499, label);
      assert.equal(outcome.body.recommended.usd, publishedOffer("machine_payment_route").usd, label);
      assert.equal(outcome.body.recommended.checkoutUrl, publishedOffer("machine_payment_route").checkoutUrl, label);
      const check = outcome.body.checks.find((item) => item.id === "cors_and_headers");
      assert.equal(check.code, BARE_402_CODE, label);
      assert.equal(check.offerId, "machine_payment_route", label);
      assert.equal(check.usd, 499, label);
      assert.match(check.detail, /Do not sign this HTTP 402/);
      assert.match(check.detail, /499 USD/);
      assert.equal(check.detail.includes("\u2014"), false, label);
      assert.equal(check.detail.includes("\u2013"), false, label);
      assert.equal(JSON.stringify(outcome).includes(BARE_402_SENTENCE), false);
    };

    await expectBare(page(402, { "content-type": "application/json" }, "{\"error\":\"credits\"}"), "missing header");
    await expectBare(page(402, { "payment-required": "" }), "empty header");
    await expectBare(page(402, { "payment-required": "   " }), "blank header");
    await expectBare(page(402, { "PAYMENT-REQUIRED": "not_valid!!" }), "invalid header");

    for (const headerName of ["payment-required", "PAYMENT-REQUIRED", "x-payment-required"]) {
      useScene(split(paid(headerName), paid(headerName)));
      const outcome = await diagnose(PUBLIC);
      assert.equal(outcome.body.failingChecks.includes(BARE_402_CODE), false, headerName);
      const check = outcome.body.checks.find((item) => item.id === "cors_and_headers");
      assert.equal(check.status, "pass", headerName);
      assert.equal(outcome.body.score, 100, headerName);
      assert.equal(outcome.body.recommended.id, "keep_it_working", headerName);
      assert.equal(outcome.body.recommended.usd, 100, headerName);
    }

    for (const status of [200, 404]) {
      useScene(split(page(status), page(status)));
      const outcome = await diagnose(PUBLIC);
      assert.equal(outcome.body.failingChecks.includes(BARE_402_CODE), false, String(status));
      if (status === 200) assert.deepEqual(outcome.body.failingChecks, []);
      if (status === 404) {
        assert.deepEqual(outcome.body.failingChecks, ["endpoint_dead"]);
        assert.equal(outcome.body.recommended.usd, 249);
      }
    }

    const openapi = await (await fetch(`${base}/openapi.json`)).json();
    assert.match(openapi.paths["/api/wire-repair/diagnose"].get.description, /HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair/);
    assert.match(openapi.paths["/api/wire-repair/batch-diagnose"].post.description, /499 USD/);
    const card = await (await fetch(`${base}/.well-known/agent-card.json`)).json();
    assert.match(JSON.stringify(card), /HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair/);
  });

  test("a bot block plus a missing server card recommends the higher published repair", async () => {
    useScene(
      split(page(200), page(403, { server: "cloudflare", "cf-ray": RAY }, "Just a moment")),
      { "/.well-known/mcp/server-card.json": page(404) },
    );
    const outcome = await diagnose(PUBLIC);
    assert.equal(outcome.body.score, 56);
    assert.equal(outcome.body.grade, "F");
    assert.ok(outcome.body.failingChecks.includes("ai_bot_ua_blocked"));
    assert.ok(outcome.body.failingChecks.includes("sep2127_missing_canonical_server_card"));
    assert.equal(outcome.body.recommended.id, "agent_front_door");
    assert.equal(outcome.body.recommended.usd, 249);
    const bot = outcome.body.checks.find((item) => item.id === "ai_bot_user_agent");
    assert.equal(bot.challenge, true);
  });

  test("a timeout still returns the dead-endpoint repair", async () => {
    useScene(() => { throw new Error("timed out"); });
    const outcome = await diagnose(PUBLIC);
    assert.equal(outcome.ok, true);
    assert.equal(outcome.body.recommended.id, "agent_front_door");
    assert.equal(outcome.body.recommended.usd, 249);
    assert.ok(outcome.body.failingChecks.includes("endpoint_dead"));
    assert.equal(outcome.body.checks.find((item) => item.id === "primary_endpoint").httpStatus, 0);
  });

  test("the MCP tool returns the same repair and an attributed handoff", async () => {
    useScene(split(page(200), page(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": RAY })));
    const events = [];
    setGraphSignalSink((event) => { events.push(event); });
    try {
      const listed = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const listedBody = await listed.json();
      const tool = listedBody.result.tools.find((item) => item.name === "diagnose_endpoint_for_repair");
      assert.ok(tool);
      assert.equal(tool.title, "Diagnose Endpoint For Repair");
      assert.deepEqual(tool.annotations, {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
        title: "Diagnose Endpoint For Repair",
      });

      events.length = 0;
      const called = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "diagnose",
          method: "tools/call",
          params: {
            name: "diagnose_endpoint_for_repair",
            arguments: { url: PUBLIC },
            clientInfo: { name: "cursor", version: "1.2" },
            _meta: { baggage: { hop: 1, ref: REF } },
          },
        }),
      });
      assert.equal(called.status, 200);
      const payload = await called.json();
      assert.equal(payload.result.isError, undefined);
      const structured = payload.result.structuredContent;
      assert.equal(structured.recommended.usd, 149);
      assert.equal(structured.failingChecks.includes("ai_bot_ua_blocked"), true);
      const claim = new URL(structured.claimUrl);
      assert.equal(claim.searchParams.get("offer"), "agent_workflow");
      assert.equal(claim.searchParams.get("attr_tool"), "diagnose_endpoint_for_repair");
      assert.equal(claim.searchParams.get("mcp_client"), "cursor/1.2");
      assert.equal(claim.searchParams.get("attr_hop"), "1");
      assert.equal(claim.searchParams.get("ref"), REF);
      assert.match(claim.searchParams.get("attr_ref") || "", /^[0-9a-f-]{36}$/);
      assert.match(payload.result.content[0].text, /149 USD/);
      assert.equal(JSON.stringify(payload).includes(LEAK), false);
      assert.equal(JSON.stringify(payload).includes(RAY), false);
      const handoff = events.find((event) => event.kind === "mcp_handoff_issued");
      assert.ok(handoff);
      assert.equal(handoff.schema, "pilot.graph-signal.v1");
      assert.equal(handoff.buyerMetrics, false);
      assert.equal(handoff.tool, "diagnose_endpoint_for_repair");
      assert.equal(events.every((event) => event.buyerMetrics === false), true);

      const refused = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "refused",
          method: "tools/call",
          params: {
            name: "diagnose_endpoint_for_repair",
            arguments: { url: PUBLIC },
            _meta: { baggage: { userId: "secret-user" } },
          },
        }),
      });
      assert.equal(refused.status, 400);
      const refusedText = await refused.text();
      assert.equal(refusedText.includes("secret-user"), false);
      assert.equal(events.some((event) => JSON.stringify(event).includes("secret-user")), false);
    } finally {
      setGraphSignalSink(null);
    }
  });

  test("discovery documents name the diagnostic and keep the six prices", async () => {
    const services = await (await fetch(`${base}/discovery/services.jsonld`)).json();
    assert.equal(services.numberOfItems, 6);
    assert.deepEqual(services.itemListElement.map((row) => row.item.offers.price), ["149", "249", "349", "499", "999", "100"]);
    assert.ok(services.subjectOf.includes("https://samedaydesk.com/api/wire-repair/diagnose"));
    const llms = await (await fetch(`${base}/llms.txt`)).text();
    assert.match(llms, /\/api\/wire-repair\/diagnose/);
    assert.match(llms, /diagnose_endpoint_for_repair/);
    assert.match(llms, /149 USD/);
    assert.match(llms, /249 USD/);
    assert.match(llms, /349 USD/);
    assert.equal(llms.includes("\u2014"), false);
    assert.equal(llms.includes("\u2013"), false);
    const openapi = await (await fetch(`${base}/openapi.json`)).json();
    assert.ok(openapi.paths["/api/wire-repair/diagnose"].get);
    const doc = readFileSync(new URL("../../docs/machine-discovery/services.md", import.meta.url), "utf8");
    assert.match(doc, /\/api\/wire-repair\/diagnose/);
    assert.equal(doc.includes("\u2014"), false);
    const registrations = JSON.parse(readFileSync(new URL("../../server/config/agent-registration.json", import.meta.url), "utf8"));
    assert.deepEqual(registrations.registrations.map((row) => row.agentId), [
      "597bPBEpu6ebAtzrWKeckgVYovBcfLfCML6iwhrj1j3g",
      60634,
    ]);
    execFileSync("git", ["diff", "--exit-code", "origin/main", "--", "client"], { cwd: repo });
    for (const [id, cents] of [
      ["agent_workflow", 14900],
      ["agent_front_door", 24900],
      ["agent_mcp_server", 34900],
      ["machine_payment_route", 49900],
      ["agent_storefront", 99900],
      ["keep_it_working", 10000],
    ]) assert.equal(publishedOffer(id).cents, cents);
  });

  test("compact llms.txt at and under 100000 bytes passes", async () => {
    const sizes = [10585, 9459, 26751, LLMS_TXT_BUDGET_BYTES];
    for (const bytes of sizes) {
      useScene(split(page(200), page(200)), {
        "/llms.txt": { status: 200, headers: { "content-type": "text/plain" }, body: llmsText(bytes) },
      });
      const outcome = await diagnose(PUBLIC);
      assert.equal(outcome.body.score, 100, String(bytes));
      assert.equal(outcome.body.grade, "A", String(bytes));
      assert.deepEqual(outcome.body.failingChecks, [], String(bytes));
      const check = outcome.body.checks.find((item) => item.id === "llms_txt");
      assert.equal(check.status, "pass", String(bytes));
      assert.equal(check.bytes, bytes, String(bytes));
      assert.equal(check.budgetBytes, LLMS_TXT_BUDGET_BYTES, String(bytes));
      assert.equal(check.code, undefined, String(bytes));
    }
    assert.equal(calls.find((call) => call.path === "/llms.txt").maxBytes, LLMS_TXT_MEASURE_BYTES);
    assert.equal(calls.find((call) => call.path === "/.well-known/mcp/server-card.json").maxBytes, DISCOVERY_BODY_BYTES);
    assert.equal(calls.find((call) => call.path === "/").maxBytes, 8192);
  });

  test("llms.txt over 100000 bytes is context bloat and recommends the 149 USD repair", async () => {
    const tail = "TAIL_SECRET_9f3a";
    const marked = llmsText(135734).slice(0, -tail.length) + tail;
    assert.equal(Buffer.byteLength(marked), 135734);
    useScene(split(page(200), page(200)), {
      "/llms.txt": { status: 200, headers: { "content-type": "text/plain" }, body: marked },
    });
    const outcome = await diagnose(PUBLIC);
    const score = 100 - LLMS_TXT_OVERSIZE_DEDUCTION;
    assert.equal(outcome.body.score, score);
    assert.equal(outcome.body.grade, "B");
    assert.equal(gradeFor(outcome.body.score), "B");
    assert.equal(outcome.body.score, outcome.body.checks.reduce((sum, item) => sum + item.earned, 0));
    assert.deepEqual(outcome.body.failingChecks, ["llms_txt_oversized"]);
    assert.equal(outcome.body.recommended.id, "agent_workflow");
    assert.equal(outcome.body.recommended.usd, 149);
    assert.equal(outcome.body.recommended.name, publishedOffer("agent_workflow").name);
    const check = outcome.body.checks.find((item) => item.id === "llms_txt");
    assert.equal(check.status, "repair");
    assert.equal(check.family, "context-bloat");
    assert.equal(check.warning, "context-bloat");
    assert.match(check.detail, /context-bloat:/);
    assert.equal(check.points, CHECK_WEIGHTS.llms_txt);
    assert.equal(check.earned, CHECK_WEIGHTS.llms_txt - LLMS_TXT_OVERSIZE_DEDUCTION);
    assert.equal(check.deduction, LLMS_TXT_OVERSIZE_DEDUCTION);
    assert.equal(check.bytes, 135734);
    assert.equal(check.budgetBytes, LLMS_TXT_BUDGET_BYTES);
    assert.equal(check.exact, true);
    assert.equal(check.usd, 149);
    assert.match(check.detail, /llms\.txt is 135734 bytes/);
    assert.match(check.detail, /The budget is 100000 bytes/);
    assert.match(check.detail, /under 100 KB/);
    assert.match(check.detail, /\/llms-full\.txt/);
    assert.match(check.detail, /149 USD/);
    const dumped = JSON.stringify(outcome);
    assert.equal(dumped.includes(tail), false);
    assert.equal(dumped.includes("\u2014"), false);

    const response = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(response.status, 200);
    const httpBody = await response.json();
    assert.deepEqual(httpBody.failingChecks, ["llms_txt_oversized"]);
    assert.equal(httpBody.score, score);
    assert.equal(httpBody.grade, "B");
    assert.equal(httpBody.recommended.usd, 149);
    assert.equal(JSON.stringify(httpBody).includes(tail), false);

    resetWireBadgeCache();
    const badge = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    const svg = await badge.text();
    assert.match(svg, /B 85/);
    assert.match(svg, /Fix \$149/);
    assert.equal(svg.includes(tail), false);

    const batch = await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: [PUBLIC] }),
    });
    assert.equal(batch.status, 200);
    const batchBody = await batch.json();
    assert.deepEqual(batchBody.results[0].failingChecks, ["llms_txt_oversized"]);
    assert.equal(batchBody.results[0].score, score);
    assert.equal(batchBody.topRecommendedOffer.id, "agent_workflow");
    assert.equal(batchBody.topRecommendedOffer.usd, 149);

    const called = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "oversize",
        method: "tools/call",
        params: {
          name: "diagnose_endpoint_for_repair",
          arguments: { url: PUBLIC },
        },
      }),
    });
    const payload = await called.json();
    assert.equal(payload.result.structuredContent.score, score);
    assert.deepEqual(payload.result.structuredContent.failingChecks, ["llms_txt_oversized"]);
    assert.equal(payload.result.structuredContent.recommended.usd, 149);
    assert.match(payload.result.content[0].text, /135734 bytes/);
    assert.equal(JSON.stringify(payload).includes(tail), false);

    const batched = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "oversize-batch",
        method: "tools/call",
        params: {
          name: "diagnose_endpoints_batch",
          arguments: { urls: [PUBLIC] },
        },
      }),
    });
    const batchPayload = await batched.json();
    assert.equal(batchPayload.result.structuredContent.results[0].score, score);
    assert.deepEqual(batchPayload.result.structuredContent.results[0].failingChecks, ["llms_txt_oversized"]);

    const openapi = await (await fetch(`${base}/openapi.json`)).json();
    assert.match(openapi.paths["/api/wire-repair/diagnose"].get.description, /100000 bytes/);
    assert.match(openapi.paths["/api/wire-repair/batch-diagnose"].post.description, /149 USD/);
    const guide = await (await fetch(`${base}/llms.txt`)).text();
    assert.match(guide, /larger than 100000 bytes/);
    assert.match(guide, /\/llms-full\.txt/);
    assert.equal(guide.includes("\u2014"), false);
    assert.ok(Buffer.byteLength(guide) < LLMS_TXT_BUDGET_BYTES);
  });

  test("a 64 KB read still flags llms.txt when the byte count is over 100000", async () => {
    const capped = {
      status: 200,
      headers: { "content-type": "text/plain", "content-length": "135734" },
      body: llmsText(DISCOVERY_BODY_BYTES),
      bytes: DISCOVERY_BODY_BYTES,
      truncated: true,
    };
    assert.equal(resolveLlmsTxtBytes(capped).bytes, 135734);
    assert.equal(resolveLlmsTxtBytes(capped).source, "content-length");
    useScene(split(page(200), page(200)), { "/llms.txt": capped });
    const outcome = await diagnose(PUBLIC);
    const check = outcome.body.checks.find((item) => item.id === "llms_txt");
    assert.equal(check.code, "llms_txt_oversized");
    assert.equal(check.bytes, 135734);
    assert.equal(check.exact, true);
    assert.equal(outcome.body.score, 100 - LLMS_TXT_OVERSIZE_DEDUCTION);
    assert.equal(outcome.body.grade, "B");

    const boundary = {
      status: 200,
      headers: { "content-type": "text/plain", "content-length": String(LLMS_TXT_BUDGET_BYTES) },
      body: "Example tools\n",
      bytes: Buffer.byteLength("Example tools\n"),
      truncated: true,
    };
    assert.equal(resolveLlmsTxtBytes(boundary).bytes, LLMS_TXT_BUDGET_BYTES);
    useScene(split(page(200), page(200)), { "/llms.txt": boundary });
    const exact = await diagnose(PUBLIC);
    assert.equal(exact.body.score, 100);
    assert.equal(exact.body.checks.find((item) => item.id === "llms_txt").bytes, LLMS_TXT_BUDGET_BYTES);
    assert.deepEqual(exact.body.failingChecks, []);

    useScene(split(page(200), page(200)), {
      "/llms.txt": { status: 200, headers: { "content-type": "text/plain" }, body: llmsText(LLMS_TXT_BUDGET_BYTES + 1) },
    });
    const over = await diagnose(PUBLIC);
    assert.equal(over.body.checks.find((item) => item.id === "llms_txt").bytes, LLMS_TXT_BUDGET_BYTES + 1);
    assert.equal(over.body.checks.find((item) => item.id === "llms_txt").code, "llms_txt_oversized");
    assert.equal(over.body.score, 100 - LLMS_TXT_OVERSIZE_DEDUCTION);

    const unread = {
      status: 200,
      headers: { "content-type": "text/plain" },
      body: "Example tools\n",
      bytes: LLMS_TXT_MEASURE_BYTES,
      truncated: true,
    };
    assert.equal(resolveLlmsTxtBytes(unread).exact, false);
    useScene(split(page(200), page(200)), { "/llms.txt": unread });
    const partial = await diagnose(PUBLIC);
    const partialCheck = partial.body.checks.find((item) => item.id === "llms_txt");
    assert.equal(partialCheck.code, "llms_txt_oversized");
    assert.equal(partialCheck.bytes, LLMS_TXT_MEASURE_BYTES);
    assert.equal(partialCheck.exact, false);
    assert.match(partialCheck.detail, /at least 262144 bytes/);
  });

  test("a missing llms.txt stays on the existing repair", async () => {
    useScene(split(page(200), page(200)), { "/llms.txt": page(404) });
    const outcome = await diagnose(PUBLIC);
    assert.deepEqual(outcome.body.failingChecks, ["llms_txt_missing"]);
    assert.equal(outcome.body.score, 100 - CHECK_WEIGHTS.llms_txt);
    assert.equal(outcome.body.grade, "A");
    assert.equal(outcome.body.recommended.id, "agent_front_door");
    assert.equal(outcome.body.recommended.usd, 249);
    const check = outcome.body.checks.find((item) => item.id === "llms_txt");
    assert.equal(check.code, "llms_txt_missing");
    assert.equal(check.status, "repair");
    assert.equal(check.warning, undefined);
    assert.equal(check.earned, 0);
    assert.match(check.detail, /249 USD/);
  });

  test("the route rate limit answers 429 without a second probe", async () => {
    const previous = process.env.AGENT_READINESS_RATE_LIMIT;
    process.env.AGENT_READINESS_RATE_LIMIT = "1";
    resetRateLimits();
    useScene(split(page(200), page(200)));
    try {
      const first = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
      assert.equal(first.status, 200);
      await first.json();
      const seen = calls.length;
      const second = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
      assert.equal(second.status, 429);
      assert.ok(second.headers.get("retry-after"));
      const body = await second.json();
      assert.match(body.error, /Too many checks/);
      assert.equal(calls.length, seen);
    } finally {
      process.env.AGENT_READINESS_RATE_LIMIT = previous;
      resetRateLimits();
    }
  });
});
