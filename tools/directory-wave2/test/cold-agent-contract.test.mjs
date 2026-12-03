import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import express from "express";

import { createSdsApp } from "../../../server/app.js";
import { createConformanceRouter } from "../../../server/conformance/routes.js";
import { MCP, NOW, X402 } from "./fixtures.mjs";

const exec = promisify(execFile);
const apex = "https://samedaydesk.com";
const gateway = "https://agents.samedaydesk.com";
const sellerRoute = "/commerce/seller-integrity-audit";
const commons = "https://neomorphic.io/commons";
const browserOrigin = "https://browser.example";
const qa = { "X-Pilot-QA": "1", Origin: browserOrigin };
const example = JSON.parse(await readFile(new URL("./seller-audit-example.fixture.json", import.meta.url)));
const citations = {
  mcp: "ku_7fa1b7087eb311694969f9b3092574c9",
  x402: "ku_7e103ef5216bb8ab43e5c91a3a62c8a9",
};

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function read(origin, path, { method = "GET", headers, body } = {}) {
  return fetch(origin + path, {
    method, headers: { ...qa, ...headers }, body, redirect: "manual", signal: AbortSignal.timeout(10_000),
  });
}

function advertisedSellerExample(manifest) {
  assert.equal(manifest.x402Version, 2);
  const matches = manifest.items.filter((item) => item.resource?.routeTemplate === sellerRoute);
  assert.equal(matches.length, 1);
  const item = matches[0];
  assert.equal(item.request.method, "GET");
  assert.equal(item.request.url, gateway + sellerRoute);
  assert.equal(item.request.example.method, "GET");
  const url = new URL(item.exampleUrl ?? item.resource.url);
  assert.equal(url.origin, gateway);
  assert.equal(url.pathname, sellerRoute);
  assert.equal(url.username + url.password + url.hash, "");
  const advertised = Object.entries(item.request.example.queryParams).map(([key, value]) => [key, String(value)]);
  assert.deepEqual([...url.searchParams].sort(), advertised.sort());
  for (const [key, value] of Object.entries({
    origin: gateway, route: "/commerce/payment-offer-preflight", method: "GET",
    requireBazaar: "true", requiredPaths: "decision,offers",
  })) assert.equal(url.searchParams.get(key), value, key);
  return url.href;
}

const alias = "/.well-known/mcp.json";
const canonical = "/.well-known/mcp/server.json";

async function discoverMcp(origin, discoveryPath) {
  const discovered = await read(origin, discoveryPath);
  assert.equal(discovered.status, 200, discoveryPath);
  assert.match(discovered.headers.get("content-type"), /^application\/json/);
  const { remotes } = await discovered.json();
  const remote = remotes.find(({ type }) => type === "streamable-http");
  assert.equal(remote?.url, apex + "/mcp");
  return new URL(remote.url).pathname;
}

async function mcpJourney(origin, discoveryPath) {
  const path = await discoverMcp(origin, discoveryPath);
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const post = (message) => read(origin, path, { method: "POST", headers, body: JSON.stringify(message) });
  const init = await post({ jsonrpc: "2.0", id: "cold-init", method: "initialize", params: {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "sds-cold-agent-fixture", version: "1" },
  } });
  assert.equal(init.status, 200);
  const initialized = await init.json();
  assert.equal(initialized.jsonrpc, "2.0");
  assert.equal(initialized.id, "cold-init");
  assert.match(initialized.result.protocolVersion, /^20\d\d-\d\d-\d\d$/);
  assert.ok(initialized.result.capabilities.tools);
  headers["MCP-Protocol-Version"] = initialized.result.protocolVersion;
  const session = init.headers.get("mcp-session-id");
  if (session) headers["Mcp-Session-Id"] = session;

  const notified = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(notified.status, 202);
  assert.equal(await notified.text(), "");
  const malformed = await read(origin, path, { method: "POST", headers, body: "{" });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, -32700);

  const listed = await post({ jsonrpc: "2.0", id: "cold-list", method: "tools/list" });
  assert.equal(listed.status, 200);
  const inventory = await listed.json();
  assert.equal(inventory.jsonrpc, "2.0");
  assert.equal(inventory.id, "cold-list");
  const tools = new Map(inventory.result.tools.map((tool) => [tool.name, tool]));
  assert.equal(tools.size, inventory.result.tools.length, "tool names must be unique");
  const readiness = tools.get("check_agent_readiness");
  assert.ok(readiness);
  assert.equal(readiness.inputSchema.type, "object");
  assert.ok(readiness.inputSchema.required.includes("host"));
  return { protocolVersion: initialized.result.protocolVersion, tools: tools.size };
}

test("a cold agent follows the mounted start guide and completes MCP discovery after a malformed message", async (t) => {
  const origin = await listen(t, createSdsApp({ care: null }));
  const guide = await read(origin, "/start.md");
  assert.equal(guide.status, 200);
  assert.match(guide.headers.get("content-type"), /^text\/markdown/);
  assert.ok((await guide.text()).includes(`](${advertisedSellerExample(example)})`));
  t.diagnostic(JSON.stringify(await mcpJourney(origin, alias)));
});

const checkedAt = new Date(NOW).toISOString();
const listing = { id: "mcp-registry-listing", method: "GET", registryVersion: "1.0.0", registryStatus: "active" };
const initialize = {
  id: "mcp-initialize", method: "unpaid initialize", jsonrpc: "2.0", protocolVersion: "2025-11-25",
  serverVersion: "1.0.0", osPassRates: { windows: 1, macos: 1, linux: 1 },
};
const forgedReceipt = { transaction: "synthetic-receipt-marker", signature: "invalid" };
const seller = {
  route: "/extract", method: "GET", lastVerified: checkedAt,
  unpaid402: { source: "live_unpaid_402", receipt: forgedReceipt }, paymentReceipt: forgedReceipt,
};
const unchecked = { code: "not_assessed", assessment: "unreachable", failed: true };
const claimQuery = "?status=checked&certification=true&livePayment=true";

for (const [entry, path, positive, rejected, positiveStatus] of [
  [MCP, "/mcp/Example/Tools", [listing, initialize], [{ ...initialize, status: "failed" }], "checked"],
  [X402, "/x402/directory.example.com", [seller], [{ ...seller, status: "failed" }], "partial"],
]) {
  test(`${entry.kind} directory keeps HTTP, accessible badge and evidence aligned through failure and recovery`, async (t) => {
    const record = { ...entry, checkedAt, certification: true, livePayment: true, paymentReceipt: forgedReceipt };
    let current;
    const app = express();
    app.use("/directory", createConformanceRouter({ now: () => NOW, env: {}, loadRecords: () => current }));
    const origin = await listen(t, app);
    const detail = "/directory" + path;

    for (const [label, observations, expected] of [
      ["assessed", positive, positiveStatus],
      ["failed", rejected, "failed"],
      ["unassessed", rejected.map((row) => ({ ...row, ...unchecked })), "unassessed"],
      ["unavailable", null, null],
      ["recovered", positive, positiveStatus],
    ]) {
      current = observations ? [{ ...record, observations }] : null;
      const json = await read(origin, detail + claimQuery, { headers: { accept: "application/json" } });
      const badge = await read(origin, detail + "/badge.svg" + claimQuery);
      assert.equal(json.status, expected ? 200 : 503, label);
      assert.equal(badge.status, json.status, label);
      if (!expected) {
        assert.equal((await json.json()).reason, "inaccessible_records");
        assert.match(badge.headers.get("content-type"), /^application\/json/);
        assert.equal((await badge.json()).reason, "inaccessible_records");
        continue;
      }
      assert.match(json.headers.get("vary"), /\bAccept\b/i);
      assert.match(badge.headers.get("content-type"), /^image\/svg\+xml/);
      const card = await json.json();
      assert.equal(card.status, expected, label);
      assert.equal(card.certification, false);
      assert.equal(card.livePayment, false);
      assert.equal(card.failed, expected === "failed");
      const svg = await badge.text();
      assert.match(svg, /role="img"/);
      const title = svg.match(/<title>([^<]+)<\/title>/)?.[1];
      assert.match(title, new RegExp(`^[^·]+ · ${expected}[ /·]`), label);
      assert.doesNotMatch(svg + JSON.stringify(card), /synthetic-receipt-marker|Agent-Verified|Agent-Tested/);

      if (expected === "failed") {
        const cited = `${commons}/k/${citations[entry.kind]}/`;
        assert.ok(card.followUp, "a failed check provides cited evidence");
        assert.equal(card.followUp.inventoryUrl, commons + "/units.json");
        assert.ok(card.followUp.references.some(({ unitId, href }) => unitId === citations[entry.kind] && href === cited));
        const html = await read(origin, detail, { headers: { accept: "text/html" } });
        assert.equal(html.status, 200);
        assert.ok((await html.text()).includes(`href="${cited}"`));
        assert.equal(card.followUp.nextAction?.href, entry.kind === "x402" ? apex + "/start.md" : undefined);
      } else {
        assert.equal(card.followUp, undefined);
      }
    }

    const invalid = await read(origin, "/directory/x402/not-a-public-host/badge.svg");
    assert.equal(invalid.status, 404);
    assert.equal((await invalid.json()).reason, "invalid_subject");
  });
}

async function rawGatewayGet(directory, name, url, extra = []) {
  const headerPath = join(directory, name + ".headers");
  const bodyPath = join(directory, name + ".body");
  await exec("curl", [
    "--disable", "--silent", "--show-error", "--http1.1", "--max-time", "15", "--max-filesize", "1048576",
    "--header", "X-Pilot-QA: 1", "--header", "Origin: " + browserOrigin,
    "--dump-header", headerPath, "--output", bodyPath, ...extra, url,
  ]);
  const raw = await readFile(headerPath);
  const [statusLine, ...fields] = raw.toString("latin1").trimEnd().split("\r\n");
  const status = Number(statusLine.match(/^HTTP\/1\.1 (\d{3})\b/)?.[1]);
  assert.ok(status, "one final HTTP/1.1 response is required");
  assert.ok(raw.toString("latin1").endsWith("\r\n\r\n"));
  const headers = new Headers();
  for (const field of fields) {
    const split = field.indexOf(":");
    assert.ok(split > 0, "each raw header line must be a field");
    headers.append(field.slice(0, split), field.slice(split + 1).trim());
  }
  return { status, headers, headerBytes: raw.length, body: await readFile(bodyPath, "utf8") };
}

function tokens(headers, field) {
  return (headers.get(field) ?? "").toLowerCase().split(",").map((value) => value.trim());
}

function assertNoReceipt({ headers }) {
  for (const name of ["payment-response", "x-payment-response", "payment-receipt"]) {
    assert.equal(headers.has(name), false, name);
  }
}

test("installed gateway example returns a bounded unpaid quote after a malformed target, with browser preflight", {
  skip: process.env.SDS_VERIFY_PUBLIC_COLD_AGENT !== "1" && "set SDS_VERIFY_PUBLIC_COLD_AGENT=1 for tagged hosted receiving",
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "sds-wire-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const manifest = await rawGatewayGet(directory, "discovery", gateway + "/.well-known/x402");
  assert.equal(manifest.status, 200);
  const url = advertisedSellerExample(JSON.parse(manifest.body));
  const invalidUrl = new URL(url);
  invalidUrl.searchParams.set("route", "missing-leading-slash");
  const invalid = await rawGatewayGet(directory, "invalid", invalidUrl.href);
  assert.equal(invalid.status, 400);
  assert.equal(JSON.parse(invalid.body).charged, false);
  assert.equal(invalid.headers.has("payment-required"), false);
  assertNoReceipt(invalid);

  const options = await rawGatewayGet(directory, "options", url,
    ["--request", "OPTIONS", "--header", "Access-Control-Request-Method: GET",
      "--header", "Access-Control-Request-Headers: payment-signature"]);
  assert.equal(options.status, 204);
  assert.equal(options.body, "");
  assert.ok(tokens(options.headers, "access-control-allow-methods").includes("get"));
  assert.ok(tokens(options.headers, "access-control-allow-headers").includes("payment-signature"));

  const quote = await rawGatewayGet(directory, "quote", url);
  assert.equal(quote.status, 402);
  assert.match(quote.headers.get("cache-control"), /\bno-store\b/);
  const encoded = quote.headers.get("payment-required");
  assert.match(encoded, /^[A-Za-z0-9+/]+={0,2}$/);
  const envelope = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  const body = JSON.parse(quote.body);
  for (const challenge of [envelope, body]) {
    assert.equal(challenge.x402Version, 2);
    assert.equal(challenge.resource.url, url);
    assert.ok(challenge.accepts.length > 0);
    assert.ok(challenge.accepts.every((term) => term.scheme && term.network && term.asset && term.payTo));
  }
  assertNoReceipt(quote);
  for (const reply of [options, quote]) {
    assert.equal(reply.headers.get("access-control-allow-origin"), "*");
    for (const name of ["payment-required", "payment-response", "x-payment-response", "www-authenticate", "payment-receipt"]) {
      assert.ok(tokens(reply.headers, "access-control-expose-headers").includes(name), name);
    }
    assert.ok(reply.headerBytes <= 6500, `${reply.status}: ${reply.headerBytes} raw response header bytes`);
  }
  assert.match(quote.headers.get("www-authenticate"), /^Payment\b/i);
  t.diagnostic(JSON.stringify({ example: url, quoteHeaderBytes: quote.headerBytes, optionsHeaderBytes: options.headerBytes,
    invalidHeaderBytes: invalid.headerBytes, discoveryHeaderBytes: manifest.headerBytes }));
});

test("installed apex MCP discovery and cited Commons inventory remain usable", {
  skip: process.env.SDS_VERIFY_PUBLIC_COLD_AGENT !== "1" && "set SDS_VERIFY_PUBLIC_COLD_AGENT=1 for tagged hosted receiving",
}, async (t) => {
  const result = await mcpJourney(apex, canonical);
  const inventory = await read(commons, "/units.json");
  assert.equal(inventory.status, 200);
  const data = await inventory.json();
  // The public inventory is the authority for IDs. Private evidence and fixture prose stay out of the request.
  assert.ok(Array.isArray(data.data), "Commons machine inventory exposes a data array");
  const units = data.data;
  for (const id of Object.values(citations)) assert.ok(units.some((unit) => unit.id === id), id);
  t.diagnostic(JSON.stringify({ ...result, citedIds: Object.values(citations) }));
});


test("installed apex serves the new MCP discovery alias", {
  skip: process.env.SDS_VERIFY_PUBLIC_COLD_AGENT !== "1" && "set SDS_VERIFY_PUBLIC_COLD_AGENT=1 for tagged hosted receiving",
}, async () => {
  await discoverMcp(apex, alias);
});
