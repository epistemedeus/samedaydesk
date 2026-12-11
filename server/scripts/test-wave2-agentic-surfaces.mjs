import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import express from "express";
import { CARE_OFFERS, CareError, checkoutArgs } from "../lib/care-contract.js";
import { sealCheckoutSession } from "../lib/checkout-attribution.js";
import { apexAiCatalog } from "../lib/ai-catalog.js";
import { gptMigrationDocument, gptMigrationJsonLd, gptMigrationOffers } from "../lib/gpt-migration-catalog.js";
import { createStripeWebhookRouter } from "../routes/stripe-webhook.js";
import {
  AttributionError,
  FORBIDDEN_PII_KEYS,
  applyStripeCheckoutAttribution,
  assertNoForbiddenPii,
  canonicalTxHash,
  createLedger,
  fetchSignatureDirectory,
  parseSignatureAgent,
  readDirectoryJwks,
} from "../vendor/agentic-attribution-kit/agentic-attribution.mjs";
import { recordStripeSettlement, recordUnpaidQuote } from "../lib/checkout-attribution.js";

const REF = "11111111-1111-4111-8111-111111111111";
const SECRET = "s".repeat(64);
const ORDER_ID = "6f1c1f0e-8a7b-4c1d-9e2f-0123456789ab";
const HASH = `0x${"ab".repeat(32)}`;

function careOrder(offer) {
  return {
    id: ORDER_ID,
    offer,
    amount_cents: CARE_OFFERS[offer].cents,
    integration_id: "sameday-care-abcdefgh",
    checkout_expires_at: new Date(Date.now() + 3600_000).toISOString(),
    checkout_origin: "https://samedaydesk.com",
    journey_session: ORDER_ID,
  };
}

function baggageBody(hop = "1") {
  return { _meta: { baggage: { hop, ref: REF } } };
}

function quotedSha256(body) {
  return `"${createHash("sha256").update(body).digest("hex")}"`;
}

async function assertConditionalGet(get, path, body, response) {
  const etag = quotedSha256(body);
  assert.equal(response.headers.get("etag"), etag, path);
  assert.equal(response.headers.get("access-control-expose-headers"), "ETag", path);
  assert.equal(response.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match", path);
  const fresh = await get(path, { headers: { "if-none-match": etag } });
  assert.equal(fresh.status, 304, path);
  assert.equal(await fresh.text(), "");
  assert.equal(fresh.headers.get("etag"), etag, path);
  assert.equal(fresh.headers.get("access-control-expose-headers"), "ETag", path);
  const stale = await get(path, { headers: { "if-none-match": "\"missing\"" } });
  assert.equal(stale.status, 200, path);
  assert.equal(await stale.text(), body);
}

function assertClean(text, label) {
  assert.equal(text.includes("\u2014"), false, `${label} em dash`);
  assert.equal(text.includes("\u2013"), false, `${label} en dash`);
  assert.equal(text.includes("Neomorphic LLC"), false, `${label} legal name`);
  assert.doesNotMatch(text, /\$49(?!\d)/, `${label} dollar 49`);
  assert.doesNotMatch(text, /(?<![0-9])49 USD/, `${label} 49 USD`);
  assert.doesNotMatch(text, /have been deleted|hard deletion complete|retirement is complete/i, `${label} deletion claim`);
}

async function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

test("canonical discovery routes match the legacy server card and AI catalog", async (t) => {
  const { createSdsApp } = await import("../app.js");
  const server = await listen(createSdsApp({ care: null }));
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, options) => fetch(base + path, options);

  const canonical = await get("/mcp/server-card");
  const legacy = await get("/.well-known/mcp/server-card.json");
  const catalog = await get("/.well-known/ai-catalog.json");
  const jsonld = await get("/discovery/gpt-migration.jsonld");
  const llms = await get("/llms.txt");
  const openapi = await get("/openapi.json");
  const card = await get("/.well-known/agent-card.json");
  const skill = await get("/skill.md");
  const mcp = await get("/mcp");
  assert.equal(canonical.status, 200);
  assert.equal(legacy.status, 200);
  assert.equal(canonical.headers.get("content-type").split(";")[0], "application/mcp-server-card+json");
  assert.equal(legacy.headers.get("content-type").split(";")[0], "application/mcp-server-card+json");
  assert.equal(catalog.headers.get("content-type").split(";")[0], "application/ai-catalog+json");
  assert.equal(jsonld.headers.get("content-type").split(";")[0], "application/ld+json");
  const canonicalBody = await canonical.text();
  const legacyBody = await legacy.text();
  const catalogText = await catalog.text();
  assert.equal(canonicalBody, legacyBody);
  const serverCard = JSON.parse(canonicalBody);
  assert.equal(Object.hasOwn(serverCard, "specVersion"), false);
  assert.equal(canonicalBody, JSON.stringify((await import("../lib/apex-declarations.js")).apexMcpServerCard()));
  const catalogBody = JSON.parse(catalogText);
  await assertConditionalGet(get, "/mcp/server-card", canonicalBody, canonical);
  await assertConditionalGet(get, "/.well-known/mcp/server-card.json", legacyBody, legacy);
  await assertConditionalGet(get, "/.well-known/ai-catalog.json", catalogText, catalog);
  const head = await get("/mcp/server-card", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("etag"), quotedSha256(canonicalBody));
  assert.equal(await head.text(), "");
  const anyCatalog = await get("/.well-known/ai-catalog.json", { headers: { "if-none-match": "*" } });
  assert.equal(anyCatalog.status, 304);
  assert.equal(catalogBody.specVersion, "0.9");
  assert.equal(catalogBody.host.displayName, "SameDayDesk");
  assert.equal(catalogBody.host.identifier, "samedaydesk.com");
  assert.equal(catalogBody.host.documentationUrl, "https://samedaydesk.com/docs/gpt-migration.md");
  assert.deepEqual(catalogBody, apexAiCatalog());
  const mcpEntry = catalogBody.entries.find((entry) => entry.identifier === "urn:air:samedaydesk.com:mcp:samedaydesk-agent-tools");
  assert.equal(mcpEntry.type, "application/mcp-server-card+json");
  assert.equal(mcpEntry.url, "https://samedaydesk.com/mcp/server-card");
  assert.equal(Object.hasOwn(mcpEntry, "data"), false);
  for (const entry of catalogBody.entries) {
    assert.equal(typeof entry.identifier, "string");
    assert.equal(typeof entry.type, "string");
    assert.equal(typeof entry.url, "string");
    assert.equal(Object.hasOwn(entry, "data"), false);
    assert.match(entry.url, /^https:\/\/samedaydesk\.com\//);
  }
  const service = await jsonld.json();
  assert.equal(service["@type"], "Service");
  assert.equal(service.provider.name, "SameDayDesk");
  assert.equal(service.provider.email, "contact@samedaydesk.com");
  assert.deepEqual(service.offers.map((offer) => offer.price), ["149", "249", "349", "499", "999", "100"]);
  assert.equal(service.offers.find((offer) => offer.sku === "keep_it_working").unitText, "month");
  const llmsBody = await llms.text();
  assert.match(llmsBody, /## Replace a Custom GPT action/);
  assert.match(llmsBody, /349 USD/);
  assert.match(llmsBody, /100 USD a month/);
  assert.match(llmsBody, /scheduled to retire on Dec 11, 2026/);
  assert.match(llmsBody, /Feb 28, 2027/);
  assert.match(llmsBody, /Custom actions do not transfer/);
  assert.match(llmsBody, /## Use query-key locally|## Reuse an accepted query-key result/);
  const spec = await openapi.json();
  assert.equal(spec.paths["/mcp/server-card"].get.operationId, "getCanonicalMcpServerCard");
  assert.equal(spec.paths["/.well-known/ai-catalog.json"].get.operationId, "getAiCatalog");
  assert.equal(spec["x-gpt-migration"].facts.retirementStatus, "scheduled");
  assert.equal(spec["x-gpt-migration"].facts.deletionCompleted, false);
  assert.equal(spec["x-gpt-migration"].facts.draftsTransfer, false);
  assert.equal(spec["x-gpt-migration"].facts.customActionsTransfer, false);
  assert.equal(spec["x-gpt-migration"].facts.customHeaderApiKeyPortable, false);
  const agent = await card.json();
  assert.equal(agent.provider.organization, "SameDayDesk");
  assert.equal(agent["x-gpt-migration"].facts.scheduledRetirement, "2026-12-11");
  assert.deepEqual(agent["x-gpt-migration"].offers.map((offer) => offer.cents), [14900, 24900, 34900, 49900, 99900, 10000]);
  assert.equal(mcp.status, 200);
  assert.match(mcp.headers.get("content-type"), /^text\/plain/);
  const preflight = await get("/mcp/server-card", { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");
  const legacyPreflight = await get("/.well-known/mcp/server-card.json", { method: "OPTIONS" });
  assert.equal(legacyPreflight.status, 204);
  assert.equal(legacyPreflight.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");
  const catalogPreflight = await get("/.well-known/ai-catalog.json", { method: "OPTIONS" });
  assert.equal(catalogPreflight.status, 204);
  assert.equal(catalogPreflight.headers.get("access-control-allow-headers"), "Accept, Content-Type, If-None-Match");
  assert.equal(openapi.headers.get("access-control-allow-headers"), "Accept, Content-Type");
  const surfaces = [canonicalBody, legacyBody, JSON.stringify(catalogBody), JSON.stringify(service), llmsBody, JSON.stringify(spec), JSON.stringify(agent), await skill.text()];
  for (const surface of surfaces) assertClean(surface, "machine surface");
  const refused = await get("/api/care/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ attribution: { email: "buyer@example.test" } }),
  });
  assert.equal(refused.status, 400);
  const receiptEmail = await get("/api/care/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "buyer@example.test", offer: "agent_front_door", order: ORDER_ID }),
  });
  assert.equal(receiptEmail.status, 503);
  const seller = await get("/api/checkout/seller-repair-session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ finding_id: "hypernatt-liq-radar-20260830", attribution: { userId: "buyer" } }),
  });
  assert.equal(seller.status, 400);
});

test("GPT migration offers stay on the published USD tiers", () => {
  const offers = gptMigrationOffers();
  assert.deepEqual(offers.map((offer) => [offer.id, offer.cents]), [
    ["agent_workflow", 14900],
    ["agent_front_door", 24900],
    ["agent_mcp_server", 34900],
    ["machine_payment_route", 49900],
    ["agent_storefront", 99900],
    ["keep_it_working", 10000],
  ]);
  const doc = gptMigrationDocument();
  assert.equal(doc.facts.retirementStatus, "scheduled");
  assert.equal(doc.facts.migrationUses, "latest published version");
  assert.equal(doc.contact, "contact@samedaydesk.com");
  assert.equal(gptMigrationJsonLd().offers.length, 6);
  assertClean(JSON.stringify(doc), "migration document");
});

test("checkout sessions keep operational metadata and dual attribution", () => {
  const source = { channel: "care", body: baggageBody("1") };
  const payment = sealCheckoutSession(checkoutArgs(careOrder("agent_front_door"), SECRET), source);
  assert.equal(payment.mode, "payment");
  assert.equal(payment.metadata.sds_care_order, ORDER_ID);
  assert.equal(payment.metadata.hop, "1");
  assert.equal(payment.metadata.ref, REF);
  assert.equal(payment.metadata.brand, "samedaydesk");
  assert.equal(payment.metadata.channel, "care");
  assert.equal(payment.payment_intent_data.metadata.sds_care_order, ORDER_ID);
  assert.equal(payment.payment_intent_data.metadata.hop, "1");
  assert.equal(payment.payment_intent_data.metadata.ref, REF);
  assert.equal(payment.subscription_data, undefined);
  assert.equal(payment.invoice_creation.enabled, true);
  assert.equal(payment.invoice_creation.invoice_data.metadata.hop, "1");

  const subscription = sealCheckoutSession(checkoutArgs(careOrder("keep_it_working"), SECRET), {
    channel: "care",
    body: baggageBody("2"),
  });
  assert.equal(subscription.mode, "subscription");
  assert.equal(subscription.metadata.sds_care_order, ORDER_ID);
  assert.equal(subscription.subscription_data.metadata.sds_care_order, ORDER_ID);
  assert.equal(subscription.subscription_data.metadata.journey_session, ORDER_ID);
  assert.equal(subscription.subscription_data.metadata.hop, "2");
  assert.equal(subscription.subscription_data.metadata.ref, REF);
  assert.equal(subscription.payment_intent_data, undefined);

  const both = sealCheckoutSession({ metadata: { offer: "agent_mcp_server" }, line_items: [] }, source);
  assert.equal(both.metadata.offer, "agent_mcp_server");
  assert.equal(both.payment_intent_data.metadata.hop, "1");
  assert.equal(both.subscription_data.metadata.ref, REF);
  assert.equal(JSON.stringify(payment).includes("@"), false);
});

test("attribution fails closed on forbidden keys and still allows a receipt email", () => {
  assert.equal(FORBIDDEN_PII_KEYS.length, 17);
  const base = checkoutArgs(careOrder("agent_front_door"), SECRET);
  const clean = sealCheckoutSession(base, {
    channel: "care",
    body: { email: "buyer@example.test", offer: "agent_front_door" },
  });
  assert.equal(clean.metadata.sds_care_order, ORDER_ID);
  assert.equal(JSON.stringify(clean).includes("buyer@example.test"), false);
  for (const key of FORBIDDEN_PII_KEYS) {
    assert.throws(() => assertNoForbiddenPii({ [key]: "secret" }), (error) => error instanceof AttributionError && error.code === "forbidden_pii", key);
    assert.throws(() => assertNoForbiddenPii({ nested: { [key]: "secret" } }), (error) => error.code === "forbidden_pii", key);
    assert.throws(() => assertNoForbiddenPii({ list: [{ [key]: "secret" }] }), (error) => error.code === "forbidden_pii", key);
    assert.throws(() => sealCheckoutSession(base, { channel: "care", body: { attribution: { [key]: "secret" } } }), (error) => error instanceof CareError && error.status === 400 && error.code === "forbidden_pii", key);
  }
});

test("private JWKs, disguised keys, identity-bearing values, and child metadata stay closed", () => {
  const publicX = Buffer.alloc(32, 7).toString("base64url");
  const open = readDirectoryJwks({ keys: [{ kty: "OKP", crv: "Ed25519", x: publicX }] });
  assert.equal(open.ok, true);
  assert.equal(open.keys.length, 1);
  for (const field of ["d", "p", "q", "dp", "dq", "qi", "oth", "k"]) {
    const closed = readDirectoryJwks({ keys: [{ kty: "OKP", crv: "Ed25519", x: publicX, [field]: "secret" }] });
    assert.equal(closed.ok, false, field);
    assert.equal(closed.reason, "jwk_private_field", field);
  }

  for (const key of ["user_Id", "from_address", "user-id", "from-address", "pay_to", "to_address", "Pay-To", "TO_ADDRESS"]) {
    assert.throws(() => assertNoForbiddenPii({ [key]: "secret" }), (error) => error.code === "forbidden_pii", key);
    assert.throws(() => assertNoForbiddenPii({ nested: { [key]: "secret" } }), (error) => error.code === "forbidden_pii", key);
  }

  const fields = {
    brand: "samedaydesk",
    stage: "checkout_start",
    channel: "care",
    attr_landing: "/care",
    hop: "1",
    ref: REF,
  };
  const identities = ["buyer@example.test", "203.0.113.10", `0x${"ab".repeat(20)}`, "edge 8.8.4.4 now", "buyer\uFF20example.test"];
  for (const value of identities) {
    assert.throws(
      () => applyStripeCheckoutAttribution({ metadata: { attr_first: value } }, fields),
      (error) => error instanceof AttributionError && error.code === "stripe_metadata",
      value,
    );
    assert.throws(
      () => applyStripeCheckoutAttribution({}, { ...fields, attr_mcp_client: value }),
      (error) => error instanceof AttributionError && error.code === "stripe_metadata",
      value,
    );
    assert.throws(
      () => sealCheckoutSession({
        mode: "payment",
        metadata: { attr_first: value },
        payment_intent_data: { metadata: { finding_id: "find-1", sds_care_order: ORDER_ID } },
      }, { channel: "care", body: { email: "buyer@example.test" } }),
      (error) => error instanceof CareError && error.status === 400 && error.code === "stripe_metadata",
      value,
    );
  }
  assert.throws(
    () => applyStripeCheckoutAttribution({
      mode: "payment",
      payment_intent_data: { metadata: { finding_id: "find-pay", attr_first: "203.0.113.10" } },
    }, fields),
    (error) => error.code === "stripe_metadata",
  );
  assert.throws(
    () => sealCheckoutSession({
      mode: "subscription",
      subscription_data: { metadata: { sds_care_order: ORDER_ID, attr_last: "10.1.2.3" } },
    }, { channel: "care", body: {} }),
    (error) => error instanceof CareError && error.code === "stripe_metadata",
  );

  const kept = applyStripeCheckoutAttribution({
    payment_intent_data: { metadata: { sds_care_order: ORDER_ID, finding_id: "find-pay" } },
    subscription_data: { metadata: { sds_care_order: ORDER_ID, finding_id: "find-sub" } },
  }, fields);
  assert.equal(kept.payment_intent_data.metadata.sds_care_order, ORDER_ID);
  assert.equal(kept.payment_intent_data.metadata.finding_id, "find-pay");
  assert.equal(kept.payment_intent_data.metadata.hop, "1");
  assert.equal(kept.subscription_data.metadata.finding_id, "find-sub");
  assert.equal(kept.subscription_data.metadata.ref, REF);

  const payment = applyStripeCheckoutAttribution({
    mode: "payment",
    payment_intent_data: { metadata: { sds_care_order: ORDER_ID, finding_id: "find-pay" } },
  }, fields);
  assert.equal(payment.payment_intent_data.metadata.sds_care_order, ORDER_ID);
  assert.equal(payment.payment_intent_data.metadata.finding_id, "find-pay");
  assert.equal(payment.payment_intent_data.metadata.brand, "samedaydesk");
  assert.equal(payment.invoice_creation.invoice_data.metadata.hop, "1");

  const subscription = applyStripeCheckoutAttribution({
    mode: "subscription",
    subscription_data: { metadata: { sds_care_order: ORDER_ID, finding_id: "find-sub", journey_session: ORDER_ID } },
  }, fields);
  assert.equal(subscription.subscription_data.metadata.sds_care_order, ORDER_ID);
  assert.equal(subscription.subscription_data.metadata.finding_id, "find-sub");
  assert.equal(subscription.subscription_data.metadata.journey_session, ORDER_ID);
  assert.equal(subscription.subscription_data.metadata.channel, "care");

  const replaced = applyStripeCheckoutAttribution({
    mode: "payment",
    payment_intent_data: { metadata: { sds_care_order: ORDER_ID, attr_landing: "203.0.113.10" } },
  }, fields);
  assert.equal(replaced.payment_intent_data.metadata.attr_landing, "/care");
  assert.equal(replaced.payment_intent_data.metadata.sds_care_order, ORDER_ID);
});

test("canonical refs, signature directories, and settlement partitions stay closed", async () => {
  assert.equal(canonicalTxHash(`  ${HASH}\u200b`), HASH);
  const wide = [...HASH].map((ch) => {
    const code = ch.codePointAt(0);
    return code >= 0x21 && code <= 0x7e ? String.fromCodePoint(code + 0xfee0) : ch;
  }).join("");
  assert.equal(canonicalTxHash(wide), HASH);
  assert.throws(() => canonicalTxHash(`${HASH.slice(0, 12)} ${HASH.slice(12)}`), (error) => error.code === "invalid_canonical_ref");

  const dictionary = parseSignatureAgent('sig1="https://example.com/"');
  assert.equal(dictionary.ok, true);
  assert.equal(dictionary.headerForm, "dictionary");
  const legacy = parseSignatureAgent('"https://example.com/"');
  assert.equal(legacy.headerForm, "sf_string");
  const redirected = await fetchSignatureDirectory("https://example.com/", {
    fetchImpl: async (_url, init) => {
      assert.equal(init.redirect, "error");
      return { status: 302, headers: { get: () => null } };
    },
  });
  assert.equal(redirected.ok, false);
  assert.equal(redirected.reason, "redirect_refused");
  const privateKey = readDirectoryJwks({ keys: [{ kty: "OKP", crv: "Ed25519", x: "abc", d: "secret" }] });
  assert.equal(privateKey.ok, false);
  assert.equal(privateKey.reason, "jwk_private_field");

  const quote = recordUnpaidQuote({ isReceipt: true });
  assert.equal(quote.isReceipt, false);
  assert.equal(quote.reason, "false_edge_quote");
  const ledger = createLedger();
  assert.throws(() => ledger.commit({ httpStatus: 402, isReceipt: true, settlement_id: "cs_quote_false_edge" }), (error) => error.code === "false_edge_quote");

  const paid = (id, livemode) => ({
    id: `evt_${id}`,
    type: "checkout.session.completed",
    livemode,
    data: { object: { id, object: "checkout.session", payment_status: "paid", livemode, metadata: { offer: "agent_mcp_server" } } },
  });
  const live = recordStripeSettlement(paid("cs_live_wave2_paid", true), {}, { webhookVerified: true, ledger });
  assert.equal(live.admitted, true);
  assert.equal(live.decision.isReceipt, true);
  assert.equal(ledger.buyerMetrics().length, 1);
  const blocked = recordStripeSettlement(paid("cs_test_wave2_paid", false), {}, { webhookVerified: true, ledger });
  assert.equal(blocked.admitted, false);
  assert.equal(blocked.decision.reason, "livemode_false");
  assert.equal(blocked.decision.isReceipt, false);
  assert.equal(ledger.buyerMetrics().length, 1);
  assert.equal(ledger.qaRows().length, 0);
  assert.equal(ledger.falseEdgesAdmitted(), 0);
  const qa = recordStripeSettlement(paid("cs_qa_wave2_paid", false), { "x-pilot-qa": "1" }, { webhookVerified: true, ledger });
  assert.equal(qa.admitted, true);
  assert.equal(qa.decision.ledger, "qa");
  assert.equal(ledger.buyerMetrics().length, 1);
  assert.equal(ledger.qaRows().length, 1);
  assert.equal(ledger.falseEdgesAdmitted(), 0);
});

test("verified paid webhooks record live receipts and keep QA out of buyer metrics", async (t) => {
  const previous = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = "test-webhook-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previous;
  });
  const ledger = createLedger();
  const app = express();
  app.use("/api/stripe/webhook", express.raw({ type: "application/json" }), (req, _res, next) => {
    req.rawBody = req.body;
    next();
  });
  app.use("/api/stripe", createStripeWebhookRouter({
    stripeConfigured: () => true,
    stripeClient: {
      webhooks: { constructEvent: (body) => JSON.parse(Buffer.from(body).toString("utf8")) },
      paymentIntents: { retrieve: async () => ({ id: "pi_unused", metadata: {} }) },
    },
    fulfill: async () => ({ ok: true }),
    notify: async () => {},
    care: { eventIsCare: async () => false },
    attributionLedger: ledger,
  }));
  const server = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const post = (event, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/stripe/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": "valid-fixture-signature", ...headers },
    body: JSON.stringify(event),
  });
  const live = await post({
    id: "evt_route_live",
    type: "checkout.session.completed",
    livemode: true,
    data: { object: { id: "cs_route_live_paid", object: "checkout.session", payment_status: "paid", livemode: true, metadata: { offer: "agent_mcp_server" } } },
  });
  assert.equal(live.status, 200);
  assert.equal(ledger.buyerMetrics().length, 1);
  assert.equal(ledger.buyerMetrics()[0].isReceipt, true);
  const qa = await post({
    id: "evt_route_qa",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: "cs_route_qa_paid", object: "checkout.session", payment_status: "paid", livemode: false, metadata: { offer: "agent_mcp_server" } } },
  }, { "x-pilot-qa": "1" });
  assert.equal(qa.status, 200);
  assert.equal(ledger.buyerMetrics().length, 1);
  assert.equal(ledger.qaRows().length, 1);
  const testMode = await post({
    id: "evt_route_test",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: "cs_route_test_paid", object: "checkout.session", payment_status: "paid", livemode: false, metadata: {} } },
  });
  assert.equal(testMode.status, 200);
  assert.equal(ledger.buyerMetrics().some((row) => row.settlement_id === "cs_route_test_paid"), false);
  assert.equal(ledger.qaRows().some((row) => row.settlement_id === "cs_route_test_paid"), false);
});

test("the apex does not serve its own HTTP 402 routes", () => {
  const roots = ["server/routes", "server/lib", "server/vendor"].map((dir) => join(process.cwd(), dir));
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.(js|mjs)$/.test(name)) continue;
      const text = readFileSync(path, "utf8");
      if (/\.status\(402\)|sendStatus\(402\)|writeHead\(402\)/.test(text)) hits.push(path);
    }
  };
  for (const root of roots) walk(root);
  assert.deepEqual(hits, []);
});

test("touched machine files contain no em dash or en dash", () => {
  const files = [
    "server/app.js",
    "server/lib/ai-catalog.js",
    "server/lib/apex-agent-card.js",
    "server/lib/apex-declarations.js",
    "server/lib/care-service.js",
    "server/lib/checkout-attribution.js",
    "server/lib/declaration-paths.js",
    "server/lib/gpt-migration-catalog.js",
    "server/lib/hosted-rail.js",
    "server/lib/mcp-http.js",
    "server/lib/mcp-server-card-route.js",
    "server/lib/seller-repair-checkout.js",
    "server/routes/care.js",
    "server/routes/checkout.js",
    "server/routes/mcp.js",
    "server/routes/stripe-webhook.js",
    "server/routes/x402-quote.js",
    "server/scripts/test-seller-repair-webhook.js",
    "server/scripts/test-wave2-agentic-surfaces.mjs",
    "server/vendor/agentic-attribution-kit/agentic-attribution.mjs",
    "server/vendor/agentic-attribution-kit/SOURCE.json",
    "server/vendor/agentic-attribution-kit/schema/agentic-attribution-journey.schema.json",
    "package.json",
  ];
  for (const file of files) {
    const text = readFileSync(join(process.cwd(), file), "utf8");
    assert.equal(text.includes("\u2014"), false, file);
    assert.equal(text.includes("\u2013"), false, file);
  }
});
