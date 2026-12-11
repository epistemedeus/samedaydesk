import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createSdsApp } from "../app.js";
import {
  BADGE_CACHE_TTL_MS,
  BATCH_CONCURRENCY,
  BATCH_TOOL_NAME,
  putBadgeCache,
  renderWireBadge,
  resetWireBadgeCache,
  takeBadgeCache,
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
const SHOP = "https://shop.example/";

const calls = [];
const lookups = [];
const hosts = new Map();
const hostCounts = new Map();
let delayMs = 0;
let maxHosts = 0;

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

function useHost(host, forUa, paths = {}) {
  hosts.set(host, { path: "/", forUa, paths: { ...discoveryPass, ...paths } });
}

async function lookup(host) {
  lookups.push(host);
  if (host === "rebind.example") return [{ address: "10.1.2.3", family: 4 }];
  if (host === "missing.example") return [];
  return [{ address: "93.184.216.34", family: 4 }];
}

async function exchange(target, { userAgent }) {
  const url = target instanceof URL ? target : new URL(String(target));
  calls.push({ host: url.hostname, path: url.pathname, ua: userAgent });
  const next = (hostCounts.get(url.hostname) || 0) + 1;
  hostCounts.set(url.hostname, next);
  if (next === 1) {
    const active = [...hostCounts.values()].filter((count) => count > 0).length;
    maxHosts = Math.max(maxHosts, active);
  }
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  try {
    const scene = hosts.get(url.hostname);
    if (!scene) throw new Error(`unexpected host ${url.hostname}`);
    const exact = scene.paths[url.pathname];
    if (exact) return typeof exact === "function" ? exact(userAgent) : exact;
    if (url.pathname === scene.path) return scene.forUa(userAgent);
    throw new Error(`unexpected path ${url.pathname}`);
  } finally {
    hostCounts.set(url.hostname, hostCounts.get(url.hostname) - 1);
  }
}

function resetProbe() {
  calls.length = 0;
  lookups.length = 0;
  hostCounts.clear();
  maxHosts = 0;
}

let base;
let server;

describe("wire badge and batch diagnostic", { concurrency: false }, () => {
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

  beforeEach(() => {
    process.env.AGENT_READINESS_RATE_LIMIT = "1000";
    resetRateLimits();
    resetWireBadgeCache();
    resetProbe();
    hosts.clear();
    delayMs = 0;
  });

  test("the badge escapes text and keeps the spoken label", () => {
    const svg = renderWireBadge({
      grade: "D",
      score: 66,
      usd: 149,
      href: "https://samedaydesk.com/checkout?offer=agent_workflow&x=\"><script>",
    });
    assert.equal(svg.includes("<script>"), false);
    assert.match(svg, /&quot;&gt;&lt;script&gt;/);
    assert.match(svg, /&amp;x=/);
    assert.match(svg, /role="img"/);
    assert.match(svg, /<title>SameDayDesk Wire \| D 66 · Fix \$149<\/title>/);
    assert.equal(svg.includes("\u2014"), false);
    assert.equal(svg.includes("\u2013"), false);
    const cached = { grade: "A", score: 94, href: "https://samedaydesk.com/" };
    putBadgeCache("https://public.example/", cached, 0);
    assert.deepEqual(takeBadgeCache("https://public.example/", BADGE_CACHE_TTL_MS - 1), cached);
    assert.equal(takeBadgeCache("https://public.example/", BADGE_CACHE_TTL_MS), null);
  });

  test("a live badge shows the grade, the repair price, and the checkout link", async () => {
    const challenge = page(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": RAY });
    useHost("public.example", split(page(200), challenge));
    const response = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^image\/svg\+xml/);
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const svg = await response.text();
    assert.equal(Buffer.byteLength(svg), Number(response.headers.get("content-length")));
    assert.match(svg, /SameDayDesk Wire \| D 66 · Fix \$149/);
    assert.match(svg, /href="https:\/\/samedaydesk\.com\/checkout\?offer=agent_workflow"/);
    assert.equal(svg.includes(LEAK), false);
    assert.equal(svg.includes(RAY), false);
    assert.equal(svg.includes("\u2014"), false);
    assert.equal(calls.length, 8);
    const seenLookups = lookups.length;
    assert.ok(seenLookups >= 1);

    const again = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(again.status, 200);
    assert.match(await again.text(), /D 66 · Fix \$149/);
    assert.equal(calls.length, 8);
    assert.equal(lookups.length, seenLookups);
  });

  test("a passing badge shows the letter and score", async () => {
    useHost("public.example", split(page(200), page(200)));
    const response = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    const svg = await response.text();
    assert.match(svg, /SameDayDesk Wire \| A 100/);
    assert.equal(svg.includes("Fix"), false);
    assert.match(svg, /href="https:\/\/samedaydesk\.com\/care\/buy\?offer=keep_it_working"/);
  });

  test("static score and grade skip the probe, and a mismatch stays on the badge", async () => {
    useHost("public.example", split(page(200), page(200)));
    const drawn = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}&score=88&grade=B`);
    assert.equal(drawn.status, 200);
    const svg = await drawn.text();
    assert.match(svg, /SameDayDesk Wire \| B 88/);
    assert.equal(svg.includes("Fix"), false);
    assert.match(svg, /href="https:\/\/samedaydesk\.com\/api\/wire-repair\/diagnose\?url=https%3A%2F%2Fpublic\.example%2F"/);
    assert.equal(calls.length, 0);

    const mismatch = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}&score=88&grade=A`);
    assert.equal(mismatch.status, 400);
    const bad = await mismatch.text();
    assert.match(bad, /SameDayDesk Wire \| invalid url/);
    assert.equal(bad.includes("B 88"), false);
    assert.equal(calls.length, 0);
  });

  test("an invalid or private URL returns the badge without the internal error", async () => {
    const blocked = [
      "http://public.example/",
      "https://127.0.0.1/",
      "https://10.0.0.1/",
      "https://alice:s3cret-pass@public.example/",
      "https://public.example/?token=super-secret-token",
      "https://rebind.example/",
      "https://missing.example/",
    ];
    for (const url of blocked) {
      resetProbe();
      const response = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(url)}`);
      assert.equal(response.status, 400, url);
      assert.match(response.headers.get("content-type"), /^image\/svg\+xml/);
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      const svg = await response.text();
      assert.match(svg, /SameDayDesk Wire \| invalid url/);
      assert.equal(svg.includes("s3cret-pass"), false, url);
      assert.equal(svg.includes("alice"), false, url);
      assert.equal(svg.includes("super-secret-token"), false, url);
      assert.equal(svg.includes("127.0.0.1"), false, url);
      assert.equal(svg.includes("PublicHostError"), false, url);
      assert.equal(svg.includes("Use https"), false, url);
      assert.equal(calls.length, 0, url);
    }
  });

  test("the single diagnostic returns badge markdown and an attributed checkout", async () => {
    const challenge = page(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": RAY });
    useHost("public.example", split(page(200), challenge));
    const response = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.score, 66);
    assert.equal(body.grade, "D");
    assert.equal(body.badgeUrl, `https://samedaydesk.com/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(body.badgeUrl.includes("attr_"), false);
    assert.match(body.badgeMarkdown, /^\[!\[SameDayDesk Wire\]\(https:\/\/samedaydesk\.com\/api\/wire-repair\/badge\.svg\?url=/);
    const claim = new URL(body.badgeMarkdown.slice(body.badgeMarkdown.lastIndexOf("](") + 2, -1));
    assert.equal(claim.searchParams.get("offer"), "agent_workflow");
    assert.equal(claim.searchParams.get("attr_tool"), "diagnose_endpoint_for_repair");
    assert.match(claim.searchParams.get("attr_ref") || "", /^[0-9a-f-]{36}$/);
    assert.equal(JSON.stringify(body).includes(LEAK), false);
    assert.equal(JSON.stringify(body).includes(RAY), false);
  });

  test("batch accepts one to five URLs and rejects the rest before any probe", async () => {
    useHost("public.example", split(page(200), page(403, { server: "cloudflare", "cf-ray": RAY })));
    const refused = [
      {},
      { urls: [] },
      { urls: ["https://one.example/", "https://two.example/", "https://three.example/", "https://four.example/", "https://five.example/", "https://six.example/"] },
      { urls: [PUBLIC, PUBLIC] },
      { urls: [PUBLIC], extra: true },
      { urls: "https://public.example/" },
    ];
    for (const body of refused) {
      resetProbe();
      const response = await fetch(`${base}/api/wire-repair/batch-diagnose`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400, JSON.stringify(body));
      const payload = await response.json();
      assert.equal(typeof payload.error, "string");
      assert.equal(payload.error.includes("\u2014"), false);
      assert.equal(calls.length, 0, JSON.stringify(body));
    }

    const mixed = await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: [PUBLIC, "https://10.0.0.1/"] }),
    });
    assert.equal(mixed.status, 400);
    const mixedBody = await mixed.json();
    assert.match(mixedBody.error, /public host/);
    assert.equal(mixedBody.error.includes("10.0.0.1"), false);
    assert.equal(calls.length, 0);
  });

  test("a batch returns per-URL scores, the distinct total, and one attributed checkout", async () => {
    useHost("public.example", split(page(200), page(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": RAY })));
    useHost("shop.example", split(page(404), page(404)));
    const response = await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: [PUBLIC, SHOP] }),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.count, 2);
    assert.deepEqual(body.results.map((row) => row.url), ["https://public.example/", "https://shop.example/"]);
    assert.equal(body.results[0].score, 66);
    assert.equal(body.results[0].grade, "D");
    assert.equal(body.results[0].recommended.usd, 149);
    assert.equal(body.results[1].score, 75);
    assert.equal(body.results[1].recommended.usd, 249);
    assert.equal(body.averageScore, 71);
    assert.equal(body.worstGrade, "D");
    assert.deepEqual(body.failingChecks, ["ai_bot_ua_blocked", "endpoint_dead"]);
    assert.equal(body.totalDistinctRepairUsd, 398);
    assert.equal(body.topRecommendedOffer.id, "agent_front_door");
    assert.equal(body.topRecommendedOffer.usd, 249);
    assert.equal(body.contact, "contact@samedaydesk.com");
    const claim = new URL(body.checkoutUrl);
    assert.equal(claim.searchParams.get("offer"), "agent_front_door");
    assert.equal(claim.searchParams.get("attr_tool"), "diagnose_endpoints_batch");
    assert.match(claim.searchParams.get("attr_ref") || "", /^[0-9a-f-]{36}$/);
    assert.equal(new URL(body.results[0].badgeMarkdown.slice(body.results[0].badgeMarkdown.lastIndexOf("](") + 2, -1)).searchParams.get("attr_tool"), "diagnose_endpoints_batch");
    assert.equal(JSON.stringify(body).includes(LEAK), false);
    assert.equal(JSON.stringify(body).includes(RAY), false);
    assert.equal(JSON.stringify(body).includes("\u2014"), false);
  });

  test("the same repair is counted once, and a clean URL uses the monthly price", async () => {
    useHost("public.example", split(page(200), page(403)));
    useHost("shop.example", split(page(200), page(403)));
    const same = await (await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: [PUBLIC, SHOP] }),
    })).json();
    assert.equal(same.totalDistinctRepairUsd, 149);
    assert.equal(same.topRecommendedOffer.usd, 149);
    assert.equal(same.worstGrade, "D");

    useHost("public.example", split(page(200), page(200)));
    const clean = await (await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: [PUBLIC] }),
    })).json();
    assert.equal(clean.count, 1);
    assert.equal(clean.averageScore, 100);
    assert.equal(clean.worstGrade, "A");
    assert.equal(clean.totalDistinctRepairUsd, 100);
    assert.equal(clean.topRecommendedOffer.id, "keep_it_working");
    assert.equal(clean.topRecommendedOffer.usd, publishedOffer("keep_it_working").usd);
    assert.equal(new URL(clean.checkoutUrl).searchParams.get("offer"), "keep_it_working");
  });

  test("batch probes stay within the concurrency cap", async () => {
    delayMs = 40;
    for (const host of ["a.example", "b.example", "c.example", "d.example"]) {
      useHost(host, split(page(200), page(200)));
    }
    const response = await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        urls: ["https://a.example/", "https://b.example/", "https://c.example/", "https://d.example/"],
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.count, 4);
    assert.ok(maxHosts >= 2);
    assert.ok(maxHosts <= BATCH_CONCURRENCY);
  });

  test("the MCP batch tool stamps the checkout and stays read only", async () => {
    useHost("public.example", split(page(200), page(403, { server: "cloudflare", "cf-mitigated": "challenge", "cf-ray": RAY })));
    const events = [];
    setGraphSignalSink((event) => { events.push(event); });
    try {
      const listed = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const tool = (await listed.json()).result.tools.find((item) => item.name === BATCH_TOOL_NAME);
      assert.equal(tool.title, "Diagnose Endpoints For Repair");
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.inputSchema.properties.urls.maxItems, 5);

      const called = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "batch",
          method: "tools/call",
          params: {
            name: BATCH_TOOL_NAME,
            arguments: { urls: [PUBLIC] },
            clientInfo: { name: "cursor", version: "1.2" },
            _meta: { baggage: { hop: 1, ref: REF } },
          },
        }),
      });
      const payload = await called.json();
      assert.equal(payload.result.isError, undefined);
      const structured = payload.result.structuredContent;
      assert.equal(structured.count, 1);
      assert.equal(structured.results[0].recommended.usd, 149);
      const claim = new URL(structured.checkoutUrl);
      assert.equal(claim.searchParams.get("offer"), "agent_workflow");
      assert.equal(claim.searchParams.get("attr_tool"), BATCH_TOOL_NAME);
      assert.equal(claim.searchParams.get("mcp_client"), "cursor/1.2");
      assert.equal(claim.searchParams.get("attr_hop"), "1");
      assert.equal(claim.searchParams.get("ref"), REF);
      assert.match(payload.result.content[0].text, /149 USD/);
      assert.equal(JSON.stringify(payload).includes(LEAK), false);
      assert.equal(JSON.stringify(payload).includes(RAY), false);
      const handoff = events.find((event) => event.kind === "mcp_handoff_issued");
      assert.equal(handoff.tool, BATCH_TOOL_NAME);
      assert.equal(handoff.buyerMetrics, false);
    } finally {
      setGraphSignalSink(null);
    }
  });

  test("badge and batch rate limits answer before another probe", async () => {
    process.env.AGENT_READINESS_RATE_LIMIT = "1";
    resetRateLimits();
    useHost("public.example", split(page(200), page(200)));
    useHost("shop.example", split(page(200), page(200)));
    const first = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(first.status, 200);
    await first.text();
    const seen = calls.length;
    const second = await fetch(`${base}/api/wire-repair/badge.svg?url=${encodeURIComponent(SHOP)}`);
    assert.equal(second.status, 429);
    assert.equal(second.headers.get("cache-control"), "no-store");
    assert.ok(second.headers.get("retry-after"));
    assert.match(await second.text(), /try later/);
    assert.equal(calls.length, seen);

    process.env.AGENT_READINESS_RATE_LIMIT = "2";
    resetRateLimits();
    resetProbe();
    const limited = await fetch(`${base}/api/wire-repair/batch-diagnose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: [PUBLIC, SHOP, "https://third.example/"] }),
    });
    assert.equal(limited.status, 429);
    assert.equal(calls.length, 0);
  });

  test("discovery names the badge and the batch tool and keeps the published prices", async () => {
    const services = await (await fetch(`${base}/discovery/services.jsonld`)).json();
    assert.equal(services.numberOfItems, 6);
    assert.deepEqual(services.itemListElement.map((row) => row.item.offers.price), ["149", "249", "349", "499", "999", "100"]);
    assert.ok(services.subjectOf.includes("https://samedaydesk.com/api/wire-repair/badge.svg"));
    assert.ok(services.subjectOf.includes("https://samedaydesk.com/api/wire-repair/batch-diagnose"));
    const llms = await (await fetch(`${base}/llms.txt`)).text();
    assert.match(llms, /\/api\/wire-repair\/badge\.svg/);
    assert.match(llms, /\/api\/wire-repair\/batch-diagnose/);
    assert.match(llms, /diagnose_endpoints_batch/);
    assert.equal(llms.includes("\u2014"), false);
    assert.equal(llms.includes("\u2013"), false);
    const full = await (await fetch(`${base}/llms-full.txt`)).text();
    assert.equal(full, llms);
    for (const needle of [
      "https://agents.samedaydesk.com/try/read?url=https://example.com",
      "https://agents.samedaydesk.com/try/extract?url=https://example.com",
      "0.05 USD",
      "0.25 USD",
      "5 USD",
      "0.0015 USD",
      "epistemedeus/x402-data-gateway-skills/actions/wire-check",
      "https://api.neomorphic.io/api/lab/v1/broken-hosts",
      "https://neomorphic.io/lab/wire-check",
      "https://apify.com/epistemedeus/ai-web-markdown-lead-extractor",
      "https://glama.ai/mcp/connectors/io.github.epistemedeus/x402-data-gateway",
      "https://samedaydesk.com/discovery/live-surfaces.json",
      "https://samedaydesk.com/.well-known/x402",
    ]) assert.ok(llms.includes(needle), needle);
    assert.equal(/\$\d/.test(llms), false);
    const surfaces = await (await fetch(`${base}/discovery/live-surfaces.json`)).json();
    assert.ok(surfaces.surfaces.some((row) => row.url === "https://glama.ai/mcp/connectors/io.github.epistemedeus/x402-data-gateway"));
    assert.equal(JSON.stringify(surfaces).includes("\u2014"), false);
    const x402 = await (await fetch(`${base}/.well-known/x402`)).json();
    assert.equal(x402.name, "SameDayDesk");
    assert.equal(Array.isArray(x402.resources), true);
    assert.ok(x402.resources.some((row) => row.priceUsd === "0.05"));
    assert.equal(JSON.stringify(x402).includes("0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee"), false);
    const openapi = await (await fetch(`${base}/openapi.json`)).json();
    assert.equal(openapi.paths["/discovery/live-surfaces.json"].get.operationId, "getLiveSurfaces");
    assert.equal(openapi.paths["/.well-known/x402"].get.operationId, "getApexX402");
    assert.equal(openapi.externalDocs.url, "https://glama.ai/mcp/connectors/io.github.epistemedeus/x402-data-gateway");
    assert.equal(openapi.paths["/api/wire-repair/badge.svg"].get.operationId, "getWireRepairBadge");
    assert.equal(openapi.paths["/api/wire-repair/batch-diagnose"].post.operationId, "diagnoseEndpointsBatch");
    const names = openapi["x-mcp-tools"].map((tool) => tool.name);
    assert.ok(names.includes("diagnose_endpoints_batch"));
    const doc = readFileSync(new URL("../../docs/machine-discovery/services.md", import.meta.url), "utf8");
    assert.match(doc, /badge\.svg/);
    assert.match(doc, /diagnose_endpoints_batch/);
    assert.match(doc, /glama\.ai\/mcp\/connectors\/io\.github\.epistemedeus\/x402-data-gateway/);
    assert.equal(doc.includes("\u2014"), false);
    const card = await (await fetch(`${base}/.well-known/agent-card.json`)).json();
    assert.ok(card["x-mcp-skills"].some((skill) => skill.id === "diagnose_endpoints_batch"));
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
});
