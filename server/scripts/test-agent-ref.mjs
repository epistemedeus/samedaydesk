import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import express from "express";
import { createSdsApp } from "../app.js";
import { CareError } from "../lib/care-contract.js";
import { sealCheckoutSession } from "../lib/checkout-attribution.js";
import { resetRateLimits } from "../lib/agent-readiness/rate-limit.js";
import { gptMigrationOffers } from "../lib/gpt-migration-catalog.js";
import {
  COOKIE_NAME,
  decodeAttribution,
  decorateCheckoutLinks,
  pilotAttributionMiddleware,
  resolveAgentRef,
} from "../lib/pilot-attribution.js";
import {
  AttributionError,
  FORBIDDEN_PII_KEYS,
  applyStripeCheckoutAttribution,
  assertNoForbiddenPii,
  canonicalAgentRef,
  inspectAgentRef,
} from "../vendor/agentic-attribution-kit/agentic-attribution.mjs";

process.env.AGENT_READINESS_RATE_LIMIT = "1000";

const REF = "11111111-1111-4111-8111-111111111111";
const SLUG = "wave14probe";
const OTHER = "other_partner";
const ADDRESS = `0x${"ab".repeat(20)}`;
const ADDRESS_MIXED = `0x${"AB".repeat(20)}`;
const PUBLIC = "https://public.example/";
const PUBLISHED_CENTS = [
  ["agent_workflow", 14900],
  ["agent_front_door", 24900],
  ["agent_mcp_server", 34900],
  ["machine_payment_route", 49900],
  ["agent_storefront", 99900],
  ["keep_it_working", 10000],
];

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

function cookieValue(response) {
  const rows = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  const row = rows.find((item) => item.startsWith(`${COOKIE_NAME}=`));
  if (!row) return null;
  return decodeURIComponent(row.slice(COOKIE_NAME.length + 1).split(";")[0]);
}

function checkoutOutcome(offer = "agent_front_door") {
  const url = `https://samedaydesk.com/care/buy?offer=${offer}`;
  return {
    ok: true,
    text: `Checkout: ${url}`,
    body: {
      recommended: { checkoutUrl: url, usd: offer === "keep_it_working" ? 100 : 249 },
      claimUrl: url,
    },
  };
}

test("the six published prices stay on their current USD amounts", () => {
  assert.deepEqual(gptMigrationOffers().map((offer) => [offer.id, offer.cents]), PUBLISHED_CENTS);
});

test("agent_ref accepts a slug or a 0x address and rejects a UUID", () => {
  assert.equal(canonicalAgentRef(SLUG), SLUG);
  assert.equal(canonicalAgentRef("a-b"), "a-b");
  assert.equal(canonicalAgentRef("a_b"), "a_b");
  assert.equal(canonicalAgentRef(`  ${SLUG}  `), SLUG);
  assert.equal(canonicalAgentRef(ADDRESS_MIXED), ADDRESS);
  assert.equal(canonicalAgentRef(REF), null);
  assert.equal(inspectAgentRef(REF).reason, "uuid_use_ref");
  assert.equal(inspectAgentRef(REF.toUpperCase()).reason, "uuid_use_ref");
  for (const bad of ["", "ab", "-ab", "ab-", "Wave14", "has space", "a@b.com", "a,b", `${"a".repeat(41)}b`, `0x${"a".repeat(39)}`]) {
    assert.equal(inspectAgentRef(bad).reason, "bad_syntax", bad);
    assert.equal(canonicalAgentRef(bad), null, bad);
  }
  assert.equal(inspectAgentRef(["a", "b"]).reason, "bad_syntax");
  assert.deepEqual(resolveAgentRef(SLUG, undefined), { value: SLUG, ignored: null });
  assert.deepEqual(resolveAgentRef(undefined, SLUG), { value: SLUG, ignored: null });
  assert.deepEqual(resolveAgentRef(SLUG, SLUG), { value: SLUG, ignored: null });
  assert.deepEqual(resolveAgentRef(SLUG, OTHER), { value: null, ignored: "mismatch" });
  assert.deepEqual(resolveAgentRef(REF, undefined), { value: null, ignored: "uuid_use_ref" });
  assert.deepEqual(resolveAgentRef(SLUG, REF), { value: null, ignored: "uuid_use_ref" });
  assert.deepEqual(resolveAgentRef("Nope", undefined), { value: null, ignored: "bad_syntax" });
  assert.deepEqual(resolveAgentRef(undefined, undefined), { value: null, ignored: null });
});

test("checkout links keep the UUID ref and add agent_ref beside the offer", () => {
  const decorated = decorateCheckoutLinks(checkoutOutcome(), {
    tool: "diagnose_endpoint_for_repair",
    mcpClient: "cursor/1.2",
    hop: 1,
    ref: REF,
    attrRef: REF,
    agentRef: ADDRESS_MIXED,
  });
  const url = new URL(decorated.outcome.body.claimUrl);
  assert.equal(url.origin + url.pathname, "https://samedaydesk.com/care/buy");
  assert.equal(url.searchParams.get("offer"), "agent_front_door");
  assert.equal(url.searchParams.get("agent_ref"), ADDRESS);
  assert.equal(url.searchParams.get("ref"), REF);
  assert.equal(url.searchParams.get("attr_ref"), REF);
  assert.equal(url.search, `?offer=agent_front_door&agent_ref=${ADDRESS}&attr_ref=${REF}&mcp_client=cursor%2F1.2&attr_tool=diagnose_endpoint_for_repair&attr_hop=1&ref=${REF}`);
  assert.equal(decorated.outcome.body.recommended.checkoutUrl, url.href);
  assert.equal(decorated.outcome.text.includes(`agent_ref=${ADDRESS}`), true);
  assert.equal(decorated.outcome.body.recommended.usd, 249);

  const uuidHandoff = decorateCheckoutLinks(checkoutOutcome("keep_it_working"), {
    tool: "diagnose_endpoint_for_repair",
    ref: REF,
    attrRef: REF,
    agentRef: REF,
  });
  const kept = new URL(uuidHandoff.outcome.body.claimUrl);
  assert.equal(kept.searchParams.get("agent_ref"), null);
  assert.equal(kept.searchParams.get("ref"), REF);
  assert.equal(kept.searchParams.get("offer"), "keep_it_working");
  assert.equal(uuidHandoff.outcome.body.recommended.usd, 100);
});

test("Stripe metadata stores agent_ref and still rejects the wallet key", () => {
  assert.equal(FORBIDDEN_PII_KEYS.includes("wallet"), true);
  assert.throws(
    () => assertNoForbiddenPii({ wallet: ADDRESS }),
    (error) => error instanceof AttributionError && error.code === "forbidden_pii",
  );
  const fields = {
    brand: "samedaydesk",
    stage: "checkout_start",
    channel: "care",
    attr_landing: "/care",
    hop: "1",
    ref: REF,
    agent_ref: ADDRESS_MIXED,
  };
  const sealed = applyStripeCheckoutAttribution({ mode: "payment", metadata: { offer: "agent_front_door" } }, fields);
  for (const slot of [sealed.metadata, sealed.payment_intent_data.metadata, sealed.invoice_creation.invoice_data.metadata]) {
    assert.equal(slot.agent_ref, ADDRESS);
    assert.equal(slot.ref, REF);
    assert.equal(Object.hasOwn(slot, "wallet"), false);
  }
  assert.throws(
    () => applyStripeCheckoutAttribution({ metadata: { attr_first: ADDRESS } }, fields),
    (error) => error instanceof AttributionError && error.code === "stripe_metadata",
  );
  assert.throws(
    () => applyStripeCheckoutAttribution({}, { ...fields, agent_ref: REF }),
    (error) => error instanceof AttributionError && error.code === "stripe_metadata",
  );

  const pilot = {
    firstTouch: "agent_ref",
    lastTouch: "agent_ref",
    firstLandingPath: "/care/buy",
    hop: 1,
    hopRef: REF,
    attrRef: REF,
    agentRef: SLUG,
    mcpClient: "cursor/1.2",
    tool: "diagnose_endpoint_for_repair",
  };
  const payment = sealCheckoutSession({
    mode: "payment",
    line_items: [],
    metadata: { offer: "agent_front_door" },
  }, { channel: "care", pilotAttribution: pilot });
  assert.equal(payment.metadata.agent_ref, SLUG);
  assert.equal(payment.metadata.ref, REF);
  assert.equal(payment.payment_intent_data.metadata.agent_ref, SLUG);
  assert.equal(payment.invoice_creation.invoice_data.metadata.agent_ref, SLUG);
  assert.equal(payment.metadata.offer, "agent_front_door");

  const subscription = sealCheckoutSession({
    mode: "subscription",
    metadata: { offer: "keep_it_working" },
  }, { channel: "care", pilotAttribution: { ...pilot, agentRef: ADDRESS } });
  assert.equal(subscription.metadata.agent_ref, ADDRESS);
  assert.equal(subscription.subscription_data.metadata.agent_ref, ADDRESS);
  assert.equal(subscription.subscription_data.metadata.ref, REF);
  assert.equal(subscription.metadata.offer, "keep_it_working");
  assert.throws(
    () => sealCheckoutSession({ mode: "payment", metadata: {} }, {
      channel: "care",
      body: { attribution: { wallet: ADDRESS } },
    }),
    (error) => error instanceof CareError && error.code === "forbidden_pii",
  );
});

test("the redirect cookie keeps agent_ref apart from the UUID ref", async () => {
  const app = express();
  app.use(pilotAttributionMiddleware);
  app.use((req, res) => res.json({ attr: req.pilotAttribution || null }));
  const server = await listen(app);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const only = await fetch(`${base}/care/buy?offer=keep_it_working&agent_ref=${ADDRESS_MIXED}`);
    const onlyBody = await only.json();
    assert.equal(onlyBody.attr.agentRef, ADDRESS);
    assert.equal(onlyBody.attr.hopRef, null);
    assert.equal(onlyBody.attr.firstTouch, "agent_ref");
    const stored = decodeAttribution(cookieValue(only));
    assert.equal(stored.agentRef, ADDRESS);
    assert.equal(stored.hopRef, null);

    const both = await fetch(`${base}/care/buy?offer=agent_front_door&ref=${REF}&agent_ref=${SLUG}`, {
      headers: { cookie: `${COOKIE_NAME}=${cookieValue(only)}` },
    });
    const bothBody = await both.json();
    assert.equal(bothBody.attr.agentRef, SLUG);
    assert.equal(bothBody.attr.hopRef, REF);
    assert.equal(bothBody.attr.attrRef, REF);

    const uuidAttempt = await fetch(`${base}/care/buy?utm_source=partner&agent_ref=${REF}`, {
      headers: { cookie: `${COOKIE_NAME}=${cookieValue(both)}` },
    });
    const uuidBody = await uuidAttempt.json();
    assert.equal(uuidBody.attr.agentRef, SLUG);
    assert.equal(uuidBody.attr.hopRef, REF);

    const sealed = sealCheckoutSession({
      mode: "payment",
      metadata: { offer: "agent_front_door" },
    }, { channel: "care", pilotAttribution: bothBody.attr });
    assert.equal(sealed.metadata.agent_ref, SLUG);
    assert.equal(sealed.metadata.ref, REF);
    assert.equal(sealed.payment_intent_data.metadata.agent_ref, SLUG);
  } finally {
    await close(server);
  }
});

function jsonBody(value) {
  return {
    status: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...value, leak: "SECRET_BODY_TOKEN_9f3a" }),
  };
}

const discoveryPass = {
  "/.well-known/mcp/server-card.json": jsonBody({ name: "Example" }),
  "/.well-known/ai-catalog.json": jsonBody({ specVersion: "1", entries: [] }),
  "/.well-known/agent-card.json": jsonBody({ name: "Example", skills: [] }),
  "/llms.txt": { status: 200, headers: { "content-type": "text/plain" }, body: "Example tools\n" },
};

function page(status = 200) {
  return { status, headers: { "content-type": "text/html" }, body: "<html>ok</html>" };
}

async function lookup() {
  return [{ address: "93.184.216.34", family: 4 }];
}

async function exchange(target) {
  const url = target instanceof URL ? target : new URL(String(target));
  const exact = discoveryPass[url.pathname];
  if (exact) return exact;
  if (url.pathname === "/") return page(200);
  throw new Error(`unexpected path ${url.pathname}`);
}

describe("diagnose checkout URLs carry agent_ref", { concurrency: false }, () => {
  let server;
  let base;

  before(async () => {
    resetRateLimits();
    const app = createSdsApp({ care: null });
    app.set("diagnosticTransport", { exchange, lookup });
    server = await listen(app);
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await close(server);
  });

  test("a header or query agent_ref is copied onto the care checkout URL", async () => {
    const header = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}&ref=${REF}`, {
      headers: { "x-agent-ref": SLUG },
    });
    assert.equal(header.status, 200);
    assert.equal(header.headers.get("x-agent-ref"), SLUG);
    assert.equal(header.headers.get("x-agent-ref-ignored"), null);
    const headerBody = await header.json();
    assert.equal(headerBody.recommended.usd, 100);
    assert.equal(headerBody.recommended.id, "keep_it_working");
    const headerUrl = new URL(headerBody.claimUrl);
    assert.equal(headerUrl.pathname, "/care/buy");
    assert.equal(headerUrl.searchParams.get("offer"), "keep_it_working");
    assert.equal(headerUrl.searchParams.get("agent_ref"), SLUG);
    assert.equal(headerUrl.searchParams.get("ref"), REF);
    assert.equal(new URL(headerBody.recommended.checkoutUrl).searchParams.get("agent_ref"), SLUG);
    assert.equal(headerBody.badgeMarkdown.includes(`agent_ref=${SLUG}`), true);
    assert.equal(JSON.stringify(headerBody).includes("SECRET_BODY_TOKEN_9f3a"), false);

    const query = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}&agent_ref=${ADDRESS_MIXED}`);
    assert.equal(query.headers.get("x-agent-ref"), ADDRESS);
    const queryUrl = new URL((await query.json()).recommended.checkoutUrl);
    assert.equal(queryUrl.searchParams.get("agent_ref"), ADDRESS);
    assert.equal(queryUrl.searchParams.get("ref"), null);

    const opened = await fetch(`${base}${queryUrl.pathname}${queryUrl.search}`);
    const attr = decodeAttribution(cookieValue(opened));
    assert.equal(attr.agentRef, ADDRESS);
    assert.equal(attr.hopRef, queryUrl.searchParams.get("attr_ref"));
    assert.notEqual(attr.hopRef, ADDRESS);
    const sealed = sealCheckoutSession({
      mode: "subscription",
      metadata: { offer: "keep_it_working" },
    }, { channel: "care", pilotAttribution: attr });
    assert.equal(sealed.metadata.agent_ref, ADDRESS);
    assert.equal(sealed.metadata.ref, attr.hopRef);
    assert.equal(sealed.subscription_data.metadata.agent_ref, ADDRESS);
    assert.equal(sealed.metadata.offer, "keep_it_working");
  });

  test("a missing, mismatched, or UUID agent_ref does not replace ref", async () => {
    const plain = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`);
    assert.equal(plain.headers.get("x-agent-ref"), null);
    assert.equal(plain.headers.get("x-agent-ref-ignored"), null);
    const plainUrl = new URL((await plain.json()).claimUrl);
    assert.equal(plainUrl.searchParams.get("agent_ref"), null);
    assert.equal(plainUrl.searchParams.get("offer"), "keep_it_working");

    const mismatch = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}&agent_ref=${OTHER}`, {
      headers: { "x-agent-ref": SLUG },
    });
    assert.equal(mismatch.headers.get("x-agent-ref-ignored"), "mismatch");
    assert.equal(mismatch.headers.get("x-agent-ref"), null);
    assert.equal(new URL((await mismatch.json()).claimUrl).searchParams.get("agent_ref"), null);

    const uuid = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}&ref=${REF}&agent_ref=${REF}`);
    assert.equal(uuid.headers.get("x-agent-ref-ignored"), "uuid_use_ref");
    const uuidUrl = new URL((await uuid.json()).claimUrl);
    assert.equal(uuidUrl.searchParams.get("agent_ref"), null);
    assert.equal(uuidUrl.searchParams.get("ref"), REF);

    const syntax = await fetch(`${base}/api/wire-repair/diagnose?url=${encodeURIComponent(PUBLIC)}`, {
      headers: { "x-agent-ref": "wave14probe, other_partner" },
    });
    assert.equal(syntax.headers.get("x-agent-ref-ignored"), "bad_syntax");
    assert.equal(new URL((await syntax.json()).claimUrl).searchParams.has("agent_ref"), false);
  });
});
