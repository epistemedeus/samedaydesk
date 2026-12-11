import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import express from "express";
import { createSdsApp } from "../app.js";
import { sealCheckoutSession } from "../lib/checkout-attribution.js";
import {
  COOKIE_NAME,
  decodeAttribution,
  pilotAttributionMiddleware,
  setGraphSignalSink,
} from "../lib/pilot-attribution.js";
import { estimateWireRepair } from "../lib/wire-repair-catalog.js";
import { FORBIDDEN_PII_KEYS } from "../vendor/agentic-attribution-kit/agentic-attribution.mjs";
import { hostSourceSha256 } from "../../vendor/hosted-wallet-market/src/native-debt.mjs";

const repo = fileURLToPath(new URL("../..", import.meta.url));
const REF = "11111111-1111-4111-8111-111111111111";
const PRICES = ["149", "249", "349", "499", "999", "100"];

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

test("the redirect cookie keeps the first touch and only the referer hostname", async (t) => {
  const app = express();
  app.use(pilotAttributionMiddleware);
  app.use((req, res) => res.json({ attr: req.pilotAttribution || null }));
  const server = await listen(app);
  t.after(() => close(server));
  const base = `http://127.0.0.1:${server.address().port}`;

  const first = await fetch(`${base}/start?googsrc=ai-uk&note=buyer@example.com`);
  const firstCookie = cookieValue(first);
  const firstBody = await first.json();
  assert.ok(firstCookie);
  assert.match(first.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(first.headers.get("set-cookie"), /SameSite=Lax/i);
  if (process.env.NODE_ENV === "production") assert.match(first.headers.get("set-cookie"), /Secure/i);
  else assert.doesNotMatch(first.headers.get("set-cookie"), /Secure/i);
  assert.equal(firstBody.attr.firstTouch, "google_ai_uk");
  assert.equal(firstBody.attr.lastTouch, "google_ai_uk");
  assert.equal(firstBody.attr.touchCount, 1);
  assert.equal(firstBody.attr.aiFlag, "google_ai_uk");
  assert.equal(firstBody.attr.firstLandingPath, "/start");
  assert.equal(JSON.stringify(firstBody).includes("buyer@example.com"), false);

  const second = await fetch(`${base}/next?utm_source=chatgpt.com&hop=3&ref=not-a-uuid`, {
    headers: {
      cookie: `${COOKIE_NAME}=${firstCookie}`,
      referer: "https://user:secret@chatgpt.com/c/private?q=hidden-query",
    },
  });
  const secondBody = await second.json();
  assert.equal(secondBody.attr.touchCount, 2);
  assert.equal(secondBody.attr.hop, null);
  assert.equal(secondBody.attr.lastTouch, "utm/chatgpt.com");
  assert.equal(JSON.stringify(secondBody).includes("secret"), false);
  assert.equal(JSON.stringify(secondBody).includes("hidden-query"), false);

  const third = await fetch(`${base}/next?utm_source=chatgpt.com&hop=1`, {
    headers: {
      cookie: `${COOKIE_NAME}=${firstCookie}`,
      referer: "https://chatgpt.com/c/private?q=hidden-query",
    },
  });
  const thirdBody = await third.json();
  const stored = JSON.stringify(thirdBody);
  assert.equal(thirdBody.attr.firstTouch, "google_ai_uk");
  assert.equal(thirdBody.attr.aiFlag, "google_ai_uk");
  assert.equal(thirdBody.attr.firstLandingPath, "/start");
  assert.equal(thirdBody.attr.firstSeenDate, firstBody.attr.firstSeenDate);
  assert.equal(thirdBody.attr.touchCount, 2);
  assert.equal(thirdBody.attr.hop, 1);
  assert.match(thirdBody.attr.lastTouch, /^utm\/chatgpt\.com\/host\/chatgpt\.com/);
  assert.equal(stored.includes("hidden-query"), false);
  assert.equal(stored.includes("/c/private"), false);
  assert.equal(stored.includes("buyer@example.com"), false);

  const repeat = await fetch(`${base}/again?utm_source=chatgpt.com&hop=1`, {
    headers: {
      cookie: `${COOKIE_NAME}=${cookieValue(third)}`,
      referer: "https://chatgpt.com/c/other",
    },
  });
  const repeatBody = await repeat.json();
  assert.equal(repeatBody.attr.touchCount, 2);
  assert.equal(repeatBody.attr.firstTouch, "google_ai_uk");
});

test("a hostile cookie is ignored and cannot reach checkout metadata", async () => {
  assert.equal(FORBIDDEN_PII_KEYS.length, 17);
  const app = express();
  app.use(pilotAttributionMiddleware);
  app.use((req, res) => res.json({ attr: req.pilotAttribution || null }));
  const server = await listen(app);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const key of FORBIDDEN_PII_KEYS) {
      const raw = Buffer.from(JSON.stringify({
        firstTouch: "google_ai_uk",
        lastTouch: "google_ai_uk",
        touchCount: 1,
        firstLandingPath: "/",
        firstSeenDate: "2026-12-11",
        [key]: "secret-value",
      })).toString("base64url");
      assert.equal(decodeAttribution(raw), null, key);
      const response = await fetch(base + "/", { headers: { cookie: `${COOKIE_NAME}=${raw}` } });
      const body = await response.json();
      assert.equal(body.attr, null, key);
      assert.equal(JSON.stringify(body).includes("secret-value"), false, key);
    }
  } finally {
    await close(server);
  }

  const poisoned = {
    firstTouch: "google_ai_uk",
    lastTouch: "utm/chatgpt.com",
    firstLandingPath: "/care/buy",
    aiFlag: "google_ai_uk",
    hop: 1,
    hopRef: REF,
    mcpClient: "cursor/1.2",
    tool: "estimate_wire_repair",
    email: "buyer@example.com",
    userId: "secret-user",
  };
  const sealed = sealCheckoutSession({
    mode: "payment",
    line_items: [],
    metadata: { offer: "agent_front_door" },
  }, { channel: "care", pilotAttribution: poisoned });
  const text = JSON.stringify(sealed);
  assert.equal(text.includes("buyer@example.com"), false);
  assert.equal(text.includes("secret-user"), false);
  assert.equal(text.includes("userId"), false);
  for (const slot of [sealed.metadata, sealed.payment_intent_data.metadata, sealed.invoice_creation.invoice_data.metadata]) {
    assert.equal(slot.attr_mcp_client, "cursor/1.2");
    assert.equal(slot.attr_tool, "estimate_wire_repair");
    assert.equal(slot.attr_hop, "1");
    assert.equal(slot.attr_ref, REF);
    assert.equal(slot.ref, REF);
  }
  const subscription = sealCheckoutSession({
    mode: "subscription",
    metadata: { offer: "keep_it_working" },
  }, { channel: "care", pilotAttribution: poisoned });
  assert.equal(subscription.subscription_data.metadata.attr_ref, REF);
  assert.equal(subscription.payment_intent_data, undefined);
});

test("an MCP checkout link joins the same attr_ref in Stripe metadata", async (t) => {
  const events = [];
  const previous = setGraphSignalSink((event) => events.push(event));
  t.after(() => setGraphSignalSink(previous));
  const server = await listen(createSdsApp({ care: null }));
  t.after(() => close(server));
  const base = `http://127.0.0.1:${server.address().port}`;
  const direct = estimateWireRepair({ failureCodes: ["sep2127_missing_ai_catalog"] });
  assert.equal(direct.body.recommended.checkoutUrl, "https://samedaydesk.com/care/buy?offer=agent_front_door");

  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "estimate",
      method: "tools/call",
      params: {
        name: "estimate_wire_repair",
        arguments: { failureCodes: ["sep2127_missing_ai_catalog"] },
        clientInfo: { name: "cursor", version: "1.2" },
        _meta: { baggage: { hop: 1, ref: REF } },
      },
    }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  const checkout = payload.result.structuredContent.recommended.checkoutUrl;
  const url = new URL(checkout);
  assert.equal(url.origin + url.pathname, "https://samedaydesk.com/care/buy");
  assert.equal(url.searchParams.get("offer"), "agent_front_door");
  assert.equal(url.searchParams.get("mcp_client"), "cursor/1.2");
  assert.equal(url.searchParams.get("attr_tool"), "estimate_wire_repair");
  assert.equal(url.searchParams.get("attr_hop"), "1");
  assert.equal(url.searchParams.get("ref"), REF);
  assert.match(url.searchParams.get("attr_ref"), /^[0-9a-f-]{36}$/);
  assert.equal(payload.result.content[0].text.includes(url.searchParams.get("attr_ref")), true);

  const handoff = events.find((event) => event.kind === "mcp_handoff_issued");
  assert.equal(handoff.attrRef, url.searchParams.get("attr_ref"));
  assert.equal(handoff.buyerMetrics, false);
  assert.equal(handoff.qaExcluded, false);
  assert.equal(handoff.partition, "live");
  assert.equal(handoff.schema, "pilot.graph-signal.v1");
  for (const key of FORBIDDEN_PII_KEYS) {
    assert.equal(Object.hasOwn(handoff, key), false, key);
  }

  const opened = await fetch(`${base}${url.pathname}${url.search}`);
  const openedCookie = cookieValue(opened);
  const attr = decodeAttribution(openedCookie);
  assert.equal(attr.attrRef, url.searchParams.get("attr_ref"));
  assert.equal(attr.hopRef, REF);
  assert.equal(attr.hop, 1);
  assert.equal(attr.mcpClient, "cursor/1.2");
  assert.equal(attr.tool, "estimate_wire_repair");
  const sealed = sealCheckoutSession({
    mode: "payment",
    line_items: [],
    metadata: { offer: "agent_front_door" },
  }, { channel: "care", pilotAttribution: attr });
  assert.equal(sealed.metadata.attr_ref, handoff.attrRef);
  assert.equal(sealed.payment_intent_data.metadata.attr_ref, handoff.attrRef);
  assert.equal(sealed.invoice_creation.invoice_data.metadata.attr_tool, "estimate_wire_repair");
  assert.equal(sealed.metadata.ref, REF);

  const refused = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "refused",
      method: "tools/call",
      params: {
        name: "estimate_wire_repair",
        arguments: { failureCodes: ["sep2127_missing_ai_catalog"] },
        _meta: { baggage: { userId: "secret-user" } },
      },
    }),
  });
  assert.equal(refused.status, 400);
  const refusedBody = await refused.text();
  assert.equal(refusedBody.includes("secret-user"), false);
  assert.equal(events.some((event) => JSON.stringify(event).includes("secret-user")), false);

  events.length = 0;
  const qa = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "x-pilot-qa": "1",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list" }),
  });
  assert.equal(qa.status, 200);
  await qa.json();
  assert.ok(events.length > 0);
  for (const event of events) {
    assert.equal(event.qaExcluded, true);
    assert.equal(event.partition, "qa");
    assert.equal(event.buyerMetrics, false);
  }
  assert.equal(events.some((event) => event.partition === "live" && event.buyerMetrics === true), false);

  const preview = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "preview",
      method: "tools/call",
      params: {
        name: "preview_gpt_migration_plan",
        arguments: { authTypes: ["custom-header-auth"], targetRuntime: "vercel" },
      },
    }),
  });
  const previewBody = await preview.json();
  assert.match(previewBody.result.structuredContent.recommended.checkoutUrl, /attr_ref=/);
  assert.match(previewBody.result.structuredContent.recommended.checkoutUrl, /attr_tool=preview_gpt_migration_plan/);
});

test("published repairs, the discovery document, and context7 stay on the six prices", async (t) => {
  const server = await listen(createSdsApp({ care: null }));
  t.after(() => close(server));
  const base = `http://127.0.0.1:${server.address().port}`;
  const services = await fetch(`${base}/discovery/services.jsonld`);
  assert.equal(services.status, 200);
  assert.match(services.headers.get("content-type"), /^application\/ld\+json/);
  const list = await services.json();
  assert.equal(list["@type"], "ItemList");
  assert.equal(list.itemListElement.length, 6);
  assert.deepEqual(list.itemListElement.map((item) => item.item.offers.price), PRICES);
  const watch = list.itemListElement.find((item) => item.item.offers.unitText === "month");
  assert.equal(watch.item.offers.price, "100");
  const linked = JSON.stringify(list.subjectOf);
  assert.match(linked, /\/mcp\/server-card/);
  assert.match(linked, /\/\.well-known\/ai-catalog\.json/);
  assert.match(linked, /\/api\/wire-repair\/route/);
  const clean = JSON.stringify(list);
  assert.equal(clean.includes("\u2014"), false);
  assert.equal(clean.includes("\u2013"), false);
  assert.equal(clean.includes("$49"), false);
  assert.doesNotMatch(clean, /\$\s*\d/);
  const emails = clean.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  assert.deepEqual([...new Set(emails)], ["contact@samedaydesk.com"]);

  const route = await fetch(`${base}/api/wire-repair/route`);
  assert.equal(route.status, 200);
  const routeBody = await route.json();
  assert.deepEqual(routeBody.offers.map((row) => row.cents), [14900, 24900, 34900, 49900, 99900, 10000]);
  assert.equal(routeBody.serverCard, "https://samedaydesk.com/mcp/server-card");

  const llms = await fetch(`${base}/llms.txt`);
  const llmsBody = await llms.text();
  assert.match(llmsBody, /## Published repairs/);
  assert.match(llmsBody, /149 USD/);
  assert.match(llmsBody, /349 USD/);
  assert.doesNotMatch(llmsBody, /\/care\/buy\?offer=/);
  assert.equal([...llmsBody.matchAll(/https:\/\/neomorphic\.io\/commons\/index\.md/g)].length, 1);
  const { mountApexDeclarations } = await import("../lib/apex-declarations.js");
  const priced = express();
  priced.set("sdsCare", {});
  const previous = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "sk_test_discovery_fixture",
    SUPABASE_URL: "https://discovery.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-only",
  });
  mountApexDeclarations(priced);
  const pricedServer = await listen(priced);
  try {
    const pricedLlms = await (await fetch(`http://127.0.0.1:${pricedServer.address().port}/llms.txt`)).text();
    for (const price of ["149 USD", "249 USD", "349 USD", "499 USD", "999 USD", "100 USD a month"]) {
      assert.match(pricedLlms, new RegExp(price));
    }
    assert.match(pricedLlms, /\/mcp\/server-card/);
    assert.match(pricedLlms, /\/\.well-known\/ai-catalog\.json/);
    assert.match(pricedLlms, /\/api\/wire-repair\/route/);
  } finally {
    await close(pricedServer);
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }

  const sitemap = await fetch(`${base}/sitemap.xml`);
  const sitemapBody = await sitemap.text();
  for (const loc of [
    "https://samedaydesk.com/discovery/services.jsonld",
    "https://samedaydesk.com/api/wire-repair/route",
    "https://samedaydesk.com/mcp/server-card",
    "https://samedaydesk.com/.well-known/ai-catalog.json",
  ]) assert.match(sitemapBody, new RegExp(`<loc>${loc.replace(/[.]/g, "\\.")}</loc>`));

  const alias = await fetch(`${base}/guides/how-to-get-cited-by-ai-search-2026.html?utm_source=owner-qa-search`, { redirect: "manual" });
  assert.equal(alias.status, 301);
  assert.equal(alias.headers.get("location"), "/guides/get-cited-by-ai-search.html?utm_source=owner-qa-search");
  const kept = await fetch(`${base}/guides/how-to-get-cited-by-ai-search-2026.html?utm_source=owner-qa-search&googsrc=ai-uk`, { redirect: "manual" });
  assert.equal(kept.headers.get("location"), "/guides/get-cited-by-ai-search.html?utm_source=owner-qa-search&googsrc=ai-uk");
  assert.ok(cookieValue(kept));

  const context = JSON.parse(readFileSync(new URL("../../context7.json", import.meta.url), "utf8"));
  assert.equal(context.projectTitle, "SameDayDesk");
  assert.ok(context.folders.includes("docs/machine-discovery"));
  assert.equal(JSON.stringify(context).includes("\u2014"), false);
  const doc = readFileSync(new URL("../../docs/machine-discovery/services.md", import.meta.url), "utf8");
  for (const price of PRICES) assert.match(doc, new RegExp(`${price} USD`));
  assert.equal(doc.includes("\u2014"), false);
  assert.equal(doc.includes("$49"), false);

  const registration = JSON.parse(readFileSync(new URL("../config/agent-registration.json", import.meta.url), "utf8"));
  assert.deepEqual(registration.registrations, [
    {
      agentId: "597bPBEpu6ebAtzrWKeckgVYovBcfLfCML6iwhrj1j3g",
      agentRegistry: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:8oo4dC4JvBLwy5tGgiH3WwK4B9PWxL9Z4XjA2jzkQMbQ",
    },
    {
      agentId: 60634,
      agentRegistry: "eip155:8453:0x8004a169fb4a3325136eb29fa0ceb6d2e539a432",
    },
  ]);

  const dirty = execFileSync("git", ["status", "--porcelain", "--", "client"], { cwd: repo, encoding: "utf8" });
  assert.equal(dirty, "");
  assert.equal(typeof hostSourceSha256(repo), "string");
});
