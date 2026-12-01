import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { availableCatalogOffers } from "../conformance/catalog.js";
import { publicObservation } from "../conformance/privacy.js";
import { loadExistingProbeRecords } from "../conformance/records.js";
import { createConformanceRouter } from "../conformance/routes.js";
import { badgeMessage, badgeStatusLabel, renderBadgeSvg } from "../conformance/badge.js";
import { STALE_AFTER_MS, buildScorecard } from "../conformance/scorecard.js";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import { isMcpSubject, isX402Host } from "../conformance/subjects.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const NOW = Date.parse("2026-11-26T12:40:00.000Z");
const FRESH = "2026-11-20T00:00:00.000Z";

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function mount(t, options = {}) {
  const app = express();
  app.use("/directory", createConformanceRouter({
    repoRoot: options.repoRoot ?? REPO_ROOT,
    now: () => options.now ?? NOW,
    env: options.env || {},
    loadRecords: options.loadRecords,
    staleAfterMs: options.staleAfterMs ?? STALE_AFTER_MS,
  }));
  const { server, base } = await listen(app);
  t.after(() => new Promise((resolve) => {
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    server.close(resolve);
  }));
  return { base, port: Number(new URL(base).port) };
}

test("catalog omits the unavailable 49 offer and keeps 100 and 499", () => {
  const off = availableCatalogOffers({});
  assert.deepEqual(off.map((item) => item.offer), ["keep_it_working", "machine_payment_route"]);
  assert.equal(off.find((item) => item.offer === "keep_it_working").cents, 10000);
  assert.equal(off.find((item) => item.offer === "machine_payment_route").cents, 49900);
  const on = availableCatalogOffers({ SDS_AGENT_FIRST_USE_REPORT: "1" });
  assert.deepEqual(on.map((item) => item.offer), ["agent_first_use_report", "keep_it_working", "machine_payment_route"]);
});

test("public observation projection admits only closed facts", () => {
  const cleaned = publicObservation({
    id: "customer-name",
    route: "/extract",
    method: "GET",
    email: "buyer@example.test",
    customer_id: "cus_secret",
    customerId: "cus_mixed",
    orderId: "ord_1",
    endpoint: "https://private.example/tokens",
    details: { arbitrary: { deeply: { nested: { privateKey: "secret" } } } },
  });
  assert.deepEqual(cleaned, { id: "GET /extract", method: "GET", route: "/extract" });
});

test("existing presence and crawl records stay stale, partial, and uncertified", () => {
  const records = loadExistingProbeRecords(REPO_ROOT);
  const mcp = records.filter((record) => record.kind === "mcp");
  const x402 = records.filter((record) => record.kind === "x402" && record.subject.host === "agents.samedaydesk.com");
  const mcpCard = buildScorecard("mcp", mcp[0].subject, mcp, { now: NOW, env: {} });
  const x402Card = buildScorecard("x402", x402[0].subject, x402, { now: NOW, env: {} });
  assert.equal(mcpCard.subjectKey, "epistemedeus/x402-url-extractor");
  assert.equal(mcpCard.checkedAt, "2026-09-03T17:03:44Z");
  assert.equal(mcpCard.status, "stale");
  assert.equal(mcpCard.freshness, "stale");
  assert.equal(mcpCard.completeness, "incomplete");
  assert.match(mcpCard.limitations.join("\n"), /version drift/i);
  assert.match(mcpCard.limitations.join("\n"), /Windows, macOS, and Linux/);
  assert.equal(mcpCard.certification, false);
  assert.equal(mcpCard.livePayment, false);
  assert.equal(x402Card.status, "stale");
  assert.equal(x402Card.checkedAt, "2026-09-07T18:50:05.000Z");
  assert.match(x402Card.methods.join("; "), /unpaid GET 402/);
  assert.match(x402Card.limitations.join("\n"), /POST routes were read from the catalog/);
  assert.match(x402Card.limitations.join("\n"), /paid receipt is required/);
  assert.ok(x402Card.observations.some((item) => item.registryStatus === "alternate"));
  assert.deepEqual(mcpCard.catalog.map((item) => item.offer), ["keep_it_working", "machine_payment_route"]);
  assert.equal(mcpCard.observedProtocolVersion, "2025-03-26");
  assert.match(mcpCard.limitations.join("\n"), /2026-07-28/);
  assert.match(mcpCard.limitations.join("\n"), /Later revisions outside this check/);
  assert.match(mcpCard.registrySchema, /server\.schema\.json/);
  assert.doesNotMatch(mcpCard.limitations.join("\n"), /SUPPORTED_PROTOCOL_VERSIONS|mcp-admission/);
  assert.equal(x402Card.observedX402Version, 2);
  assert.ok(x402Card.wellKnownPaths.includes("/.well-known/x402.json"));
  assert.ok(x402Card.wellKnownPaths.includes("/.well-known/x402"));
  assert.equal(x402Card.evidenceFrom, "2026-09-03T17:03:44Z");
});

test("a current complete MCP record is checked without becoming a certification", () => {
  const records = [{
    kind: "mcp",
    subject: { org: "example", repo: "ok-server" },
    checkedAt: FRESH,
    method: "unpaid initialize and registry GET",
    source: "test-fixture",
    observations: [
      { id: "mcp-registry-listing", method: "GET", registryVersion: "2.0.0", registryStatus: "active" },
      { id: "mcp-initialize", method: "unpaid initialize", serverVersion: "2.0.0", protocolVersion: "2025-03-26", jsonrpc: "2.0", osPassRates: { windows: 1, macos: 1, linux: 1 } },
    ],
  }];
  const card = buildScorecard("mcp", records[0].subject, records, { now: NOW, env: {} });
  assert.equal(card.status, "checked");
  assert.equal(card.freshness, "current");
  assert.equal(card.completeness, "complete");
  assert.equal(card.certification, false);
  assert.equal(card.livePayment, false);
  const svg = renderBadgeSvg(card);
  assert.match(svg, /checked · registry listing \+ initialize 2025-03-26 · 2026-11-20/);
  assert.doesNotMatch(svg, /Agent-Verified|Agent-Tested/);
  assert.match(svg, /SameDayDesk MCP self-check/);
});

test("HTTP 200 alone is not a pass", () => {
  const records = [{
    kind: "mcp",
    subject: { org: "example", repo: "status-only" },
    checkedAt: FRESH,
    method: "GET",
    httpStatus: 200,
    observations: [],
  }];
  const card = buildScorecard("mcp", records[0].subject, records, { now: NOW, env: {} });
  assert.notEqual(card.status, "checked");
  assert.equal(card.completeness, "incomplete");
  assert.deepEqual(card.scope, []);
  assert.equal(card.limitations.filter((line) => /HTTP status needs a matching response check/.test(line)).length, 1);
});

test("failed and unknown observation states are preserved", () => {
  const failed = buildScorecard("x402", { host: "fail.example" }, [{
    kind: "x402",
    subject: { host: "fail.example" },
    checkedAt: FRESH,
    method: "GET unpaid 402",
    observations: [{ id: "route-a", method: "GET", route: "/pay", registryStatus: "failed" }],
  }], { now: NOW, env: {} });
  assert.equal(failed.status, "failed");
  assert.equal(failed.failed, true);
  const unknown = buildScorecard("mcp", { org: "example", repo: "missing" }, [], { now: NOW, env: {} });
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.freshness, "unknown");
});

test("directory and badge HTTP surfaces consume real records and refuse bad subjects", async (t) => {
  const { base } = await mount(t, { env: {} });
  const index = await fetch(`${base}/directory?format=json`);
  assert.equal(index.status, 200);
  const listing = await index.json();
  assert.ok(listing.mcp.some((item) => item.subjectKey === "epistemedeus/x402-url-extractor" && item.status === "stale"));
  assert.ok(listing.x402.some((item) => item.subjectKey === "agents.samedaydesk.com" && item.status === "stale"));
  assert.deepEqual(listing.catalog.map((item) => item.offer), ["keep_it_working", "machine_payment_route"]);
  assert.equal(listing.evidenceOwner, "SameDayDesk");

  const mcp = await fetch(`${base}/directory/mcp/epistemedeus/x402-url-extractor?format=json`);
  assert.equal(mcp.status, 200);
  const mcpBody = await mcp.json();
  assert.equal(mcpBody.status, "stale");
  assert.equal("email" in mcpBody, false);
  assert.equal(mcpBody.certification, false);

  const badge = await fetch(`${base}/directory/mcp/epistemedeus/x402-url-extractor/badge.svg`);
  assert.equal(badge.status, 200);
  assert.match(badge.headers.get("content-type"), /image\/svg\+xml/);
  const svg = await badge.text();
  assert.match(svg, /stale\/partial · registry listing \+ initialize 2025-03-26 · 2026-09-03/);
  assert.match(svg, /SameDayDesk MCP self-check/);

  const x402 = await fetch(`${base}/directory/x402/agents.samedaydesk.com?format=json`);
  assert.equal(x402.status, 200);
  const x402Body = await x402.json();
  assert.ok(x402Body.observations.some((item) => item.registryStatus === "alternate"));
  assert.ok(x402Body.observations.some((item) => item.method === "POST") === false || x402Body.limitations.join(" ").includes("POST routes were read from the catalog"));

  const missing = await fetch(`${base}/directory/mcp/epistemedeus/does-not-exist?format=json`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).reason, "no_public_check");

  const invalid = await fetch(`${base}/directory/mcp/../etc/passwd?format=json`);
  assert.ok([404, 400].includes(invalid.status));

  const badHost = await fetch(`${base}/directory/x402/localhost?format=json`);
  assert.equal(badHost.status, 404);

  const privateRecords = [{
    kind: "mcp",
    subject: { org: "example", repo: "leaky" },
    checkedAt: FRESH,
    method: "GET",
    email: "buyer@example.test",
    observations: [
      { id: "mcp-registry-listing", method: "GET", registryVersion: "1.0.0", registryStatus: "active", customer_email: "buyer@example.test" },
      { id: "mcp-initialize", method: "unpaid initialize", serverVersion: "1.0.0", osPassRates: { windows: 1, macos: 1, linux: 1 }, payment_intent: "pi_hidden" },
    ],
  }];
  const { base: privateBase } = await mount(t, { env: {}, loadRecords: () => privateRecords, now: NOW });
  const leaked = await (await fetch(`${privateBase}/directory/mcp/example/leaky?format=json`)).json();
  assert.equal(leaked.email, undefined);
  assert.ok(!JSON.stringify(leaked).includes("buyer@example.test"));
  assert.ok(!JSON.stringify(leaked).includes("pi_hidden"));
});

test("IP literals and internal hosts are invalid subjects, not missing public checks", async (t) => {
  const { base } = await mount(t, { env: {} });
  for (const host of ["127.0.0.1", "169.254.169.254", "10.0.0.1", "metadata.google.internal"]) {
    const res = await fetch(`${base}/directory/x402/${host}?format=json`);
    assert.equal(res.status, 404, host);
    assert.equal((await res.json()).reason, "invalid_subject", host);
  }
  const mcpDot = await fetch(`${base}/directory/mcp/./repo?format=json`);
  assert.ok([404, 400].includes(mcpDot.status));
});

test("inaccessible records fail honestly instead of throwing a missing check", async (t) => {
  const { base } = await mount(t, {
    env: {},
    loadRecords: () => {
      throw new Error("cannot read records");
    },
  });
  const res = await fetch(`${base}/directory?format=json`);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).reason, "inaccessible_records");
  const missing = await fetch(`${base}/directory/mcp/epistemedeus/x402-url-extractor?format=json`);
  assert.equal(missing.status, 503);
  assert.equal((await missing.json()).reason, "inaccessible_records");
});

function rawGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: urlPath, method: "GET" }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    req.end();
  });
}

function temporaryRecords(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sds-directory-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

test("failed stale incomplete badges keep partial in the visible label", () => {
  const card = buildScorecard("mcp", { org: "example", repo: "failed-stale" }, [{
    kind: "mcp",
    subject: { org: "example", repo: "failed-stale" },
    checkedAt: "2026-09-03T17:03:44Z",
    method: "GET",
    observations: [
      { id: "mcp-registry-listing", method: "GET", registryVersion: "1.23.36", registryStatus: "failed" },
      { id: "mcp-initialize", method: "unpaid initialize", serverVersion: "1.23.40", protocolVersion: "2025-03-26", jsonrpc: "2.0" },
    ],
  }], { now: NOW, env: {} });
  assert.equal(card.status, "failed");
  assert.equal(card.freshness, "stale");
  assert.equal(card.completeness, "incomplete");
  assert.equal(badgeStatusLabel(card), "failed/stale/partial");
  assert.match(badgeMessage(card), /failed\/stale\/partial · registry listing \+ initialize 2025-03-26 · 2026-09-03/);
});

test("empty parseable probe files do not invent SameDayDesk subjects", (t) => {
  const dir = temporaryRecords(t);
  writeJson(path.join(dir, "client/src/data/sellerConformanceCrawl.json"), {});
  writeJson(path.join(dir, "fixtures/presence/meta.json"), {});
  writeJson(path.join(dir, "fixtures/presence/listings/mcp-registry.json"), {});
  writeJson(path.join(dir, "fixtures/presence/listings/mcp-initialize.json"), {});
  const records = loadExistingProbeRecords(dir);
  assert.deepEqual(records, []);
});

test("a registry listing without a GitHub repo URL is not attributed to the SDS subject", (t) => {
  const dir = temporaryRecords(t);
  writeJson(path.join(dir, "client/src/data/sellerConformanceCrawl.json"), {});
  writeJson(path.join(dir, "fixtures/presence/meta.json"), { capturedAt: FRESH, origin: "https://other.example.test" });
  writeJson(path.join(dir, "fixtures/presence/listings/mcp-registry.json"), {
    servers: [{
      server: {
        name: "io.github.someone/other-server",
        version: "1.0.0",
        remotes: [{ url: "https://other.example.test/mcp" }],
      },
    }],
  });
  writeJson(path.join(dir, "fixtures/presence/listings/mcp-initialize.json"), {
    result: { protocolVersion: "2025-03-26", serverInfo: { name: "other-server", version: "1.0.0" } },
  });
  const records = loadExistingProbeRecords(dir);
  assert.ok(records.every((record) => record.kind !== "mcp" || `${record.subject.org}/${record.subject.repo}` !== "epistemedeus/x402-url-extractor"));
  assert.ok(!records.some((record) => record.kind === "mcp"));
});

test("parser refuses IP literals, blocked names, leftover authority, and mid-dot MCP ids", () => {
  for (const host of [
    "127.0.0.1",
    "127.1",
    "0x7f.0.0.1",
    "0177.0.0.1",
    "1.1",
    "8.8.8.8",
    "localhost.localdomain",
    "foo.localhost",
    "metadata.google.com",
    "metadata.google.internal",
    "example.com.",
    "example.com:443",
    "user:pass@example.com",
  ]) {
    assert.equal(isX402Host(host), false, host);
  }
  assert.equal(isX402Host("agents.samedaydesk.com"), true);
  assert.equal(isX402Host("example.com"), true);
  assert.equal(isMcpSubject("epistemedeus", "x402-url-extractor"), true);
  assert.equal(isMcpSubject("foo..bar", "repo"), false);
  assert.equal(isMcpSubject("a".repeat(300), "repo"), false);
});

test("directory HTTP surfaces refuse residual invalid subjects and set nosniff", async (t) => {
  const { base } = await mount(t, { env: {} });
  const port = Number(new URL(base).port);
  for (const host of ["127.1", "0x7f.0.0.1", "localhost.localdomain", "metadata.google.com"]) {
    const res = await fetch(`${base}/directory/x402/${host}?format=json`);
    assert.equal(res.status, 404, host);
    assert.equal((await res.json()).reason, "invalid_subject", host);
  }
  const encoded = await rawGet(port, "/directory/mcp/%2e%2e/etc/passwd?format=json");
  assert.equal(encoded.status, 404);
  assert.match(encoded.body, /invalid_subject/);
  const midDots = await fetch(`${base}/directory/mcp/foo..bar/repo?format=json`);
  assert.equal(midDots.status, 404);
  assert.equal((await midDots.json()).reason, "invalid_subject");
  const json = await fetch(`${base}/directory?format=json`);
  assert.equal(json.headers.get("x-content-type-options"), "nosniff");
  assert.match(json.headers.get("content-security-policy") || "", /default-src 'none'/);
  const badge = await fetch(`${base}/directory/mcp/epistemedeus/x402-url-extractor/badge.svg`);
  assert.equal(badge.headers.get("x-content-type-options"), "nosniff");
  const html = await fetch(`${base}/directory/mcp/epistemedeus/x402-url-extractor`);
  const page = await html.text();
  assert.match(page, /protocolVersion 2025-03-26/);
  assert.match(page, /stale\/partial/);
  assert.match(page, /SameDayDesk MCP self-check/);
  assert.doesNotMatch(page, /mcp-admission|SUPPORTED_PROTOCOL_VERSIONS/);
  const x402Html = await (await fetch(`${base}/directory/x402/agents.samedaydesk.com`)).text();
  assert.match(x402Html, /x402Version 2/);
  assert.match(x402Html, /response schema unchecked/);
});

test("served badges require complete, current evidence and ignore caller claims", async (t) => {
  const subject = { org: "example", repo: "compatibility" };
  const listing = { id: "mcp-registry-listing", method: "GET", registryVersion: "2.0.0", registryStatus: "active" };
  const initialize = {
    id: "mcp-initialize", method: "unpaid initialize", protocolVersion: "2025-03-26",
    jsonrpc: "2.0", serverVersion: "2.0.0", osPassRates: { windows: 1, macos: 1, linux: 1 },
  };
  const original = { kind: "mcp", subject, checkedAt: FRESH, observations: [listing, initialize] };
  let records = [original];
  const { base } = await mount(t, { loadRecords: () => records });
  const url = `${base}/directory/mcp/example/compatibility/badge.svg?status=checked&scope=settlement&certification=true`;
  const badgeRead = async () => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    return response.text();
  };
  assert.match(await badgeRead(), /checked · registry listing \+ initialize 2025-03-26/);
  for (const change of [
    { checkedAt: undefined },
    { checkedAt: "2027-01-01T00:00:00Z" },
    { checkedAt: "2026-09-03T17:03:44Z" },
    { observations: [listing, { ...initialize, osPassRates: {} }] },
    { observations: [listing, { ...initialize, osPassRates: { windows: 1, macos: 1, linux: 0 } }] },
    { observations: [listing, { ...initialize, protocolVersion: "2099-01-01" }] },
    { observations: [listing, { ...initialize, protocolVersion: ["2025-03-26"] }] },
    { observations: [listing, { ...initialize, status: "unavailable" }] },
    { observations: [listing, { ...initialize, status: "failed" }] },
    { observations: [listing, { ...initialize, serverVersion: undefined }] },
  ]) {
    records = [{ ...original, ...change, certification: true }];
    assert.doesNotMatch(await badgeRead(), /checked ·|settlement|certification/);
  }
  records = [
    { ...original, checkedAt: "2026-09-03T17:03:44Z", observations: [listing, initialize] },
    { ...original, observations: [] },
  ];
  assert.match(await badgeRead(), /stale\/partial/);
  records = [original];
  assert.match(await badgeRead(), /checked ·/);
});

test("retained inputs recover from missing data without publishing private fields or forged payments", async (t) => {
  const root = temporaryRecords(t);
  const relativeInputs = [
    "client/src/data/sellerConformanceCrawl.json", "fixtures/presence/meta.json",
    "fixtures/presence/listings/mcp-registry.json", "fixtures/presence/listings/mcp-initialize.json",
    "fixtures/presence/catalog/x402.json",
  ];
  const { base } = await mount(t, { repoRoot: root });
  const response = () => fetch(`${base}/directory?format=json`);
  assert.equal((await response()).status, 503);
  for (const input of relativeInputs) writeJson(path.join(root, input), JSON.parse(fs.readFileSync(path.join(REPO_ROOT, input))));
  assert.equal((await response()).status, 200);
  const marker = "DeliberatePrivateCaptureMarker";
  const crawlFile = path.join(root, relativeInputs[0]);
  const crawl = JSON.parse(fs.readFileSync(crawlFile));
  crawl.sources.push(`https://private.example/${marker}?key=token`);
  crawl.limitations.push(marker);
  Object.assign(crawl.routes[0], {
    id: marker, customerName: marker, settlement: true, paymentReceipt: { owner: marker },
    cdpBazaar: { resource: `https://private.example/${marker}` },
  });
  crawl.routes[0].unpaid402.authentication = { token: marker };
  crawl.routes.push({ ...crawl.routes[0], origin: "https://private.example", route: "/scan" });
  crawl.routes.push({ ...crawl.routes[0], route: `/customers/${marker}` });
  writeJson(crawlFile, crawl);
  const catalogFile = path.join(root, relativeInputs[4]);
  const catalog = JSON.parse(fs.readFileSync(catalogFile));
  catalog.items.push({ customer: { fullName: marker }, token: marker });
  writeJson(catalogFile, catalog);
  const index = await (await response()).text();
  assert.doesNotMatch(index, new RegExp(`${marker}|private\\.example|paymentReceipt`));
  for (const path of ["", "?format=json", "/badge.svg?settlement=true&status=checked"]) {
    const detail = await fetch(`${base}/directory/x402/agents.samedaydesk.com${path}`);
    assert.equal(detail.status, 200);
    const body = await detail.text();
    assert.doesNotMatch(body, new RegExp(`${marker}|private\\.example|paymentReceipt|checked ·`));
  }
  fs.writeFileSync(catalogFile, "{");
  assert.equal((await response()).status, 503);
  writeJson(catalogFile, catalog);
  assert.equal((await response()).status, 200);
});

test("normal server mount serves the directory before the site fallback", async (t) => {
  const { createSdsApp } = await import("../app.js");
  const { server, base } = await listen(createSdsApp());
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const index = await fetch(`${base}/directory`, { headers: { accept: "application/json" } });
  assert.equal(index.status, 200);
  assert.match(index.headers.get("vary"), /Accept/i);
  const { mcp, x402 } = await index.json();
  assert.equal(mcp[0].subjectKey, "epistemedeus/x402-url-extractor");
  assert.equal(x402[0].subjectKey, "agents.samedaydesk.com");
  for (const entry of [...mcp, ...x402]) {
    const href = `${base}/directory/${entry.kind}/${entry.subjectKey}`;
    assert.match(await (await fetch(href)).text(), /Read the JSON record/);
    const badge = await fetch(`${href}/badge.svg?status=certified`);
    assert.match(badge.headers.get("content-type"), /image\/svg\+xml/);
    assert.doesNotMatch(await badge.text(), /certified|checked ·/);
  }
  const malformed = await fetch(`${base}/directory/mcp/%FF/test`);
  assert.equal(malformed.status, 404);
  assert.equal((await malformed.json()).reason, "invalid_subject");
});
