import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CareError } from "../lib/care-contract.js";
import { sealCheckoutSession } from "../lib/checkout-attribution.js";
import { keccak256 } from "../lib/keccak256.js";
import { mcpTools } from "../lib/first-use-usdc.js";
import {
  CONTACT,
  GPT_AUTH_TYPES,
  GPT_MIGRATION_WARNING_CODES,
  WIRE_AND_MIGRATION_CODES,
  WIRE_FAILURE_CODES,
  estimateWireRepair,
  previewGptMigrationPlan,
  publishedOffer,
  wireRepairCatalogDocument,
} from "../lib/wire-repair-catalog.js";
import { AttributionError, applyStripeCheckoutAttribution } from "../vendor/agentic-attribution-kit/agentic-attribution.mjs";

const PUBLISHED = [149, 249, 349, 499, 999, 100];
const FOX = "The quick brown fox jumps over the lazy dog";
const MINTED_REGISTRATIONS = [
  {
    agentId: "597bPBEpu6ebAtzrWKeckgVYovBcfLfCML6iwhrj1j3g",
    agentRegistry: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:8oo4dC4JvBLwy5tGgiH3WwK4B9PWxL9Z4XjA2jzkQMbQ",
  },
  {
    agentId: 60634,
    agentRegistry: "eip155:8453:0x8004a169fb4a3325136eb29fa0ceb6d2e539a432",
  },
];

function quotedSha256(body) {
  return `"${createHash("sha256").update(body).digest("hex")}"`;
}

function assertClean(text, label, { mintedRegistration = false } = {}) {
  assert.equal(text.includes("\u2014"), false, `${label} em dash`);
  assert.equal(text.includes("\u2013"), false, `${label} en dash`);
  assert.equal(text.includes("Neomorphic LLC"), false, `${label} legal name`);
  assert.doesNotMatch(text, /\$49(?!\d)/, `${label} dollar 49`);
  assert.doesNotMatch(text, /(?<![0-9])49 USD/, `${label} 49 USD`);
  if (!mintedRegistration) assert.equal(text.includes("agentId"), false, `${label} agent id`);
  const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  assert.deepEqual([...new Set(emails)], [CONTACT], `${label} email`);
}

function assertXor(tool) {
  assert.equal(tool.annotations.readOnlyHint, true, tool.name);
  assert.equal(tool.annotations.destructiveHint, false, tool.name);
  assert.equal(tool.annotations.readOnlyHint !== tool.annotations.destructiveHint, true, tool.name);
}

async function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("keccak256 matches the empty, abc, and fox vectors and differs from SHA3-256", () => {
  assert.equal(keccak256(""), "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  assert.equal(keccak256("abc"), "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
  assert.equal(keccak256(FOX), "0x4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15");
  assert.equal(keccak256(new Uint8Array(Buffer.from("abc"))), keccak256("abc"));
  const sha3 = `0x${createHash("sha3-256").update("").digest("hex")}`;
  assert.notEqual(keccak256(""), sha3);
  assert.notEqual(keccak256(FOX), `0x${createHash("sha3-256").update(FOX).digest("hex")}`);
  assert.match(readFileSync(new URL("../lib/keccak256.js", import.meta.url), "utf8"), /0x01/);
});

test("the wire repair catalog stays on the six published prices", () => {
  assert.deepEqual(WIRE_FAILURE_CODES, [
    "sep2127_missing_canonical_server_card",
    "sep2127_missing_ai_catalog",
    "cors_missing_payment_required",
    "a2a_invalid_or_missing_card",
    "x402_header_overflow_8192",
    "mcp_missing_readonly_hint",
    "x402_header_over_6500",
    "x402_missing_bazaar_extension",
    "bare_402",
  ]);
  assert.deepEqual(GPT_MIGRATION_WARNING_CODES, [
    "custom-header-auth",
    "query-api-key-auth",
    "schema-composition",
    "zero-tools-skills-only-risk",
  ]);
  const doc = wireRepairCatalogDocument();
  assert.deepEqual(doc.offers.map((offer) => offer.usd), PUBLISHED);
  assert.equal(doc.offers.find((offer) => offer.id === "keep_it_working").interval, "month");
  assert.equal(doc.contact, CONTACT);
  assert.equal(Object.hasOwn(doc, "responseHash"), false);
  const prices = new Map(doc.repairs.map((row) => [row.code, row.usd]));
  assert.equal(prices.get("a2a_invalid_or_missing_card"), 149);
  assert.equal(prices.get("sep2127_missing_canonical_server_card"), 249);
  assert.equal(prices.get("sep2127_missing_ai_catalog"), 249);
  assert.equal(prices.get("mcp_missing_readonly_hint"), 349);
  assert.equal(prices.get("custom-header-auth"), 349);
  assert.equal(prices.get("query-api-key-auth"), 349);
  assert.equal(prices.get("schema-composition"), 349);
  assert.equal(prices.get("zero-tools-skills-only-risk"), 349);
  assert.equal(prices.get("cors_missing_payment_required"), 499);
  assert.equal(prices.get("x402_header_overflow_8192"), 499);
  assert.equal(prices.get("x402_header_over_6500"), 499);
  assert.equal(prices.get("x402_missing_bazaar_extension"), 999);
  assert.equal(prices.get("bare_402"), 499);
  for (const row of doc.repairs) {
    assert.ok(row.deliverables.length > 0, row.code);
    assert.ok(row.proof.length > 0, row.code);
    assert.ok(PUBLISHED.includes(row.usd), row.code);
    assert.match(row.checkoutUrl, /^https:\/\/samedaydesk\.com\/(?:checkout|care\/buy)\?offer=/);
  }
  assertClean(JSON.stringify(doc), "catalog");
});

test("estimate_wire_repair and preview_gpt_migration_plan validate and stay read only", () => {
  const one = estimateWireRepair({ failureCodes: ["mcp_missing_readonly_hint"], hostCount: 2214 });
  assert.equal(one.ok, true);
  assert.equal(one.body.recommended.usd, 349);
  assert.equal(one.body.recommended.checkoutUrl, "https://samedaydesk.com/checkout?offer=agent_mcp_server");
  assert.equal(one.body.hostCount, 2214);
  assert.equal(one.body.watch, undefined);
  assert.equal(one.body.checklist.length, 1);

  const mixed = estimateWireRepair({
    failureCodes: ["a2a_invalid_or_missing_card", "x402_missing_bazaar_extension"],
    recurringWatch: true,
  });
  assert.equal(mixed.body.recommended.usd, 999);
  assert.equal(mixed.body.watch.usd, 100);
  assert.equal(mixed.body.watch.interval, "month");
  assert.equal(mixed.body.watch.checkoutUrl, "https://samedaydesk.com/care/buy?offer=keep_it_working");

  for (const args of [
    {},
    { failureCodes: [] },
    { failureCodes: ["unknown_code"] },
    { failureCodes: ["mcp_missing_readonly_hint", "mcp_missing_readonly_hint"] },
    { failureCodes: ["mcp_missing_readonly_hint"], hostCount: 1.5 },
    { failureCodes: ["mcp_missing_readonly_hint"], hostCount: -1 },
    { failureCodes: ["mcp_missing_readonly_hint"], recurringWatch: "yes" },
    { failureCodes: ["mcp_missing_readonly_hint"], email: "buyer@example.test" },
    [],
  ]) {
    const refused = estimateWireRepair(args);
    assert.equal(refused.ok, false, JSON.stringify(args));
    assert.equal(refused.body.error, "invalid_input");
    assert.equal(JSON.stringify(refused).includes("buyer@example.test"), false);
  }

  const plan = previewGptMigrationPlan({
    authTypes: ["custom-header-auth", "query-api-key-auth"],
    operationCount: 0,
    hasSchemaComposition: true,
    targetRuntime: "cloudflare-worker",
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.body.command, "npx gpt-action-to-mcp");
  assert.equal(plan.body.recommended.usd, 349);
  assert.equal(plan.body.watch.usd, 100);
  assert.match(plan.text, /Dec 11, 2026/);
  assert.match(plan.text, /Feb 28, 2027/);
  assert.match(plan.text, /owner secret/);
  assert.match(plan.text, /cloudflare-worker/);
  assert.equal(plan.body.checklist.some((line) => line.includes("no operations")), true);

  const bare = previewGptMigrationPlan({});
  assert.equal(bare.ok, true);
  assert.equal(bare.body.recommended.id, "agent_mcp_server");
  assert.equal(bare.body.operationCount, undefined);

  for (const args of [
    { authTypes: ["schema-composition"] },
    { authTypes: ["custom-header-auth", "custom-header-auth"] },
    { operationCount: -1 },
    { operationCount: 1.2 },
    { hasSchemaComposition: "yes" },
    { targetRuntime: "browser" },
    { email: "buyer@example.test" },
    "node",
  ]) {
    assert.equal(previewGptMigrationPlan(args).ok, false, JSON.stringify(args));
  }
  assert.deepEqual(GPT_AUTH_TYPES, ["custom-header-auth", "query-api-key-auth"]);
  assert.equal(publishedOffer("agent_workflow").usd, 149);
  assertClean(JSON.stringify(one.body), "estimate");
  assertClean(JSON.stringify(plan.body), "preview");

  const tools = mcpTools().filter((tool) => tool.name === "estimate_wire_repair" || tool.name === "preview_gpt_migration_plan");
  assert.equal(tools.length, 2);
  for (const tool of tools) assertXor(tool);
});

test("fullwidth commercial at is refused before it reaches Stripe metadata", () => {
  const fields = {
    brand: "samedaydesk",
    stage: "checkout_start",
    channel: "care",
    attr_landing: "/care",
    hop: "1",
    ref: "11111111-1111-4111-8111-111111111111",
  };
  const value = "buyer\uFF20example.test";
  assert.throws(
    () => applyStripeCheckoutAttribution({ metadata: { attr_first: value } }, fields),
    (error) => error instanceof AttributionError && error.code === "stripe_metadata",
  );
  assert.throws(
    () => sealCheckoutSession({ metadata: { attr_first: value } }, { channel: "care", body: {} }),
    (error) => error instanceof CareError && error.status === 400 && error.code === "stripe_metadata",
  );
});

test("registration, repair catalog, and migration document expose ERC-8004 headers outside the body", async (t) => {
  const { createSdsApp } = await import("../app.js");
  const server = await listen(createSdsApp({ care: null }));
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, options) => fetch(base + path, options);

  const registration = await get("/.well-known/agent-registration.json");
  const registrationBody = await registration.text();
  const registrationJson = JSON.parse(registrationBody);
  assert.equal(registration.status, 200);
  assert.equal(registration.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(registration.headers.get("access-control-allow-origin"), "*");
  assert.equal(registration.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");
  assert.equal(registration.headers.get("access-control-expose-headers"), "ETag");
  assert.equal(registration.headers.get("etag"), quotedSha256(registrationBody));
  assert.equal(registrationJson.type, "https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
  assert.equal(registrationJson.name, "SameDayDesk");
  assert.equal(registrationJson.contact, CONTACT);
  assert.deepEqual(registrationJson.registrations, MINTED_REGISTRATIONS);
  assert.equal(registrationJson.registrations.length, MINTED_REGISTRATIONS.length);
  const endpoints = registrationJson.services.map((service) => service.endpoint);
  for (const path of ["/mcp/server-card", "/.well-known/ai-catalog.json", "/openapi.json", "/discovery/wire-repair-catalog.json"]) {
    assert.equal(endpoints.includes(`https://samedaydesk.com${path}`), true, path);
  }
  assertClean(registrationBody, "registration", { mintedRegistration: true });
  const registrationHead = await get("/.well-known/agent-registration.json", { method: "HEAD" });
  assert.equal(registrationHead.status, 200);
  assert.equal(await registrationHead.text(), "");
  assert.equal(registrationHead.headers.get("etag"), registration.headers.get("etag"));
  const registrationFresh = await get("/.well-known/agent-registration.json", {
    headers: { "if-none-match": registration.headers.get("etag") },
  });
  assert.equal(registrationFresh.status, 304);
  assert.equal(await registrationFresh.text(), "");
  const registrationAny = await get("/.well-known/agent-registration.json", { headers: { "if-none-match": "*" } });
  assert.equal(registrationAny.status, 304);
  const registrationOptions = await get("/.well-known/agent-registration.json", { method: "OPTIONS" });
  assert.equal(registrationOptions.status, 204);
  assert.equal(registrationOptions.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");

  for (const path of ["/discovery/wire-repair-catalog.json", "/discovery/gpt-migration.jsonld"]) {
    const response = await get(path);
    const body = await response.text();
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type"), /charset=utf-8/, path);
    assert.equal(response.headers.get("access-control-allow-origin"), "*", path);
    assert.equal(response.headers.get("access-control-expose-headers"), "ETag, X-ERC8004-Response-Hash", path);
    assert.equal(response.headers.get("etag"), quotedSha256(body), path);
    const hash = response.headers.get("x-erc8004-response-hash");
    assert.equal(hash, keccak256(body), path);
    assert.equal(body.includes(hash), false, path);
    assert.equal(body.includes("responseHash"), false, path);
    assertClean(body, path);
    const head = await get(path, { method: "HEAD" });
    assert.equal(head.status, 200, path);
    assert.equal(await head.text(), "", path);
    assert.equal(head.headers.get("x-erc8004-response-hash"), hash, path);
    assert.equal(head.headers.get("etag"), response.headers.get("etag"), path);
    const fresh = await get(path, { headers: { "if-none-match": response.headers.get("etag") } });
    assert.equal(fresh.status, 304, path);
    assert.equal(await fresh.text(), "", path);
    assert.equal(fresh.headers.get("x-erc8004-response-hash"), hash, path);
    const any = await get(path, { headers: { "if-none-match": "*" } });
    assert.equal(any.status, 304, path);
    const options = await get(path, { method: "OPTIONS" });
    assert.equal(options.status, 204, path);
    assert.equal(options.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS", path);
    assert.equal(options.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match", path);
  }

  const catalog = await (await get("/.well-known/ai-catalog.json")).json();
  assert.equal(catalog.specVersion, "0.9");
  assert.equal(catalog.host.displayName, "SameDayDesk");
  const repairEntry = catalog.entries.find((entry) => entry.url.endsWith("/discovery/wire-repair-catalog.json"));
  assert.equal(repairEntry.type, "application/json");
  assert.equal(Object.hasOwn(repairEntry, "data"), false);
  const card = await get("/mcp/server-card");
  const cardBody = await card.text();
  assert.equal(Object.hasOwn(JSON.parse(cardBody), "specVersion"), false);
  assert.equal(card.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");
  const catalogResponse = await get("/.well-known/ai-catalog.json");
  assert.equal(catalogResponse.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");

  const call = async (name, arguments_) => {
    const response = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: name, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    return response.json();
  };
  const listed = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list", params: {} }),
  });
  const tools = (await listed.json()).result.tools.filter((tool) => (
    tool.name === "estimate_wire_repair" || tool.name === "preview_gpt_migration_plan"
  ));
  assert.equal(tools.length, 2);
  for (const tool of tools) assertXor(tool);

  const estimated = await call("estimate_wire_repair", { failureCodes: ["sep2127_missing_ai_catalog"], hostCount: 8 });
  assert.equal(estimated.error, undefined);
  assert.equal(estimated.result.isError, undefined);
  assert.equal(estimated.result.structuredContent.recommended.usd, 249);
  const badEstimate = await call("estimate_wire_repair", { failureCodes: ["not-a-code"] });
  assert.equal(badEstimate.result.isError, true);
  assert.equal(badEstimate.result.structuredContent.error, "invalid_input");
  const planned = await call("preview_gpt_migration_plan", { authTypes: ["custom-header-auth"], targetRuntime: "vercel" });
  assert.equal(planned.result.structuredContent.command, "npx gpt-action-to-mcp");
  assert.equal(planned.result.structuredContent.recommended.usd, 349);
  assert.match(planned.result.structuredContent.summary, /Feb 28, 2027/);
  const badPlan = await call("preview_gpt_migration_plan", { targetRuntime: "edge" });
  assert.equal(badPlan.result.isError, true);
  assertClean(JSON.stringify(estimated.result), "estimate call");
  assertClean(JSON.stringify(planned.result), "preview call");
});
