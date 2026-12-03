import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { ALL_OFFERS, PAYMENT_LINKS, accountCheckoutEntry } from "../src/lib/services.ts";
import { authHandoff, checkoutLoginPath, safeAccountCheckoutNext } from "../src/lib/authHandoff.ts";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const checkout = readFileSync(join(here, "../src/pages/Checkout.tsx"), "utf8");

test("checkout remembers server attempt id across remount and clears it after paid navigation", () => {
  assert.match(checkout, /sdd:payment-attempt:\$\{slug\}/);
  assert.match(checkout, /sessionStorage\.getItem\(storageKey\)/);
  assert.match(checkout, /payment_attempt_id/);
  assert.match(checkout, /paymentAttemptId/);
  assert.match(checkout, /sessionStorage\.setItem\(storageKey, d\.paymentAttemptId\)/);
  assert.match(checkout, /sessionStorage\.removeItem\(`sdd:payment-attempt:\$\{offerSlug\}`\)/);
  assert.match(checkout, /navigate\("\/dashboard\?paid=1", \{ replace: true \}\)/);
  // Client still sends offer-only by default when no remembered attempt exists.
  assert.match(checkout, /const body: Record<string, string> = \{ offer: slug \}/);
});


test("all six displayed offers use their qualified purchase entry and price", () => {
  const manifest = JSON.parse(readFileSync(join(here, "../../release/offers.json"), "utf8"));
  assert.equal(ALL_OFFERS.length, 6);
  for (const offer of ALL_OFFERS) {
    const qualified = manifest.offers.find((item: { offer?: string }) => item.offer === offer.slug);
    assert.ok(qualified, `missing release qualification for ${offer.slug}`);
    assert.equal(PAYMENT_LINKS[offer.slug], qualified.entry, offer.slug);
    assert.equal(offer.price * 100, qualified.cents, offer.slug);
    assert.equal(qualified.currency, "usd", offer.slug);
  }
});


test("sign-in can resume only a known qualified account offer", () => {
  assert.equal(accountCheckoutEntry("agent_workflow"), "/checkout?offer=agent_workflow");
  assert.equal(accountCheckoutEntry("agent_mcp_server"), "/checkout?offer=agent_mcp_server");
  for (const slug of [null, undefined, "", "keep_it_working", "agent_front_door", "agent_storefront", "machine_payment_route", "__proto__", "toString", "https://outside.example/", "/checkout?offer=agent_workflow", "agent_workflow&next=https://outside.example/"]) {
    assert.equal(accountCheckoutEntry(slug), null, String(slug));
  }
});


test("both selected offers survive login, signup and the existing OAuth callback", () => {
  for (const offer of ["agent_workflow", "agent_mcp_server"]) {
    const entry = `/checkout?offer=${offer}`;
    const login = new URL(checkoutLoginPath("/checkout", `?offer=${offer}`), "https://samedaydesk.com");
    assert.equal(login.pathname, "/signup");
    const handoff = authHandoff(login.search);
    assert.equal(handoff.offer, offer); assert.equal(handoff.next, entry);
    const callback = new URL(handoff.destination, login.origin);
    assert.equal(callback.pathname, "/dashboard");
    assert.equal(authHandoff(callback.search).next, entry);
    assert.equal(authHandoff(new URL("/signup" + handoff.query, login.origin).search).next, entry);
    assert.equal(authHandoff("?next=" + encodeURIComponent(entry)).offer, offer);
  }
});

test("return destinations reject external URLs, mismatched offers and extra routing parameters", () => {
  for (const next of ["https://outside.example/", "//outside.example/", "/\\outside.example/", "javascript:alert(1)", "/%2f%2foutside.example", "/checkout?offer=agent_workflow&next=https://outside.example/", "/checkout?offer=agent_workflow&offer=agent_mcp_server", "/checkout?offer=agent_workflow#fragment", "/checkout?offer=toString", "/care/buy?offer=keep_it_working"]) {
    assert.equal(safeAccountCheckoutNext(next), null, next);
    const handoff = authHandoff("?offer=agent_workflow&next=" + encodeURIComponent(next));
    assert.equal(handoff.next, null, next); assert.equal(handoff.destination, "/dashboard?offer=agent_workflow");
  }
  assert.equal(authHandoff("?offer=agent_workflow&next=" + encodeURIComponent("/checkout?offer=agent_mcp_server")).next, null);
  assert.equal(authHandoff("").destination, "/dashboard");
  assert.equal(authHandoff("?offer=agent_workflow").next, null);
  assert.equal(checkoutLoginPath("/dashboard", "?next=https://outside.example/"), "/login");
});

test("the first-use report resumes through sign-in without becoming a service card", async () => {
  const { ACCOUNT_OFFERS, FIRST_USE_REPORT, FIRST_USE_REPORT_SLUG } = await import("../src/lib/services.ts");
  const entry = `/checkout?offer=${FIRST_USE_REPORT_SLUG}`;
  assert.equal(FIRST_USE_REPORT.price, 49);
  assert.equal(ALL_OFFERS.some((offer) => offer.slug === FIRST_USE_REPORT_SLUG), false);
  assert.ok(ACCOUNT_OFFERS.includes(FIRST_USE_REPORT));
  assert.equal(PAYMENT_LINKS[FIRST_USE_REPORT_SLUG], `/care/buy?offer=${FIRST_USE_REPORT_SLUG}`);
  assert.equal(accountCheckoutEntry(FIRST_USE_REPORT_SLUG), entry);
  const login = new URL(checkoutLoginPath("/checkout", `?offer=${FIRST_USE_REPORT_SLUG}`), "https://samedaydesk.com");
  const handoff = authHandoff(login.search);
  assert.equal(handoff.next, entry);
  assert.equal(authHandoff(new URL(handoff.destination, login.origin).search).next, entry);
  const manifest = JSON.parse(readFileSync(join(here, "../../release/offers.json"), "utf8"));
  assert.equal(manifest.offers.find((item: { offer?: string }) => item.offer === FIRST_USE_REPORT_SLUG).cents, FIRST_USE_REPORT.price * 100);
});

test("an existing embedded report checkout preserves its original task-bound attempt", () => {
  assert.match(checkout, /params\.get\("offer"\) === FIRST_USE_REPORT_SLUG \? <ReportCheckout \/> : <ServiceCheckout \/>/);
  assert.match(checkout, /intake: \{ targetUrl: next\.targetUrl\.trim\(\), details: next\.details\.trim\(\) \}/);
  assert.match(checkout, /\{frozen && \(\s*<>\s*<h2 className=\{styles\.payHead\}>Payment<\/h2>/);
});

test("the browser address check refuses what the server refuses", async () => {
  const { publicToolUrl, reportIntakeProblem } = await import("../src/lib/firstUseReport.ts");
  assert.equal(publicToolUrl("https://example.com/mcp"), "https://example.com/mcp");
  for (const url of ["http://example.com", "https://127.0.0.1/", "https://[::1]/", "https://localhost/",
    "https://host.internal/", "https://auth:password@example.com/", "https://example.com:8080/", "https://example.com/?secret=x",
    "https://example.com/#frag", "https://shop.example/", "not a url", ""]) assert.equal(publicToolUrl(url), null, url);
  assert.equal(reportIntakeProblem({ targetUrl: "https://example.com/mcp", details: "Find one price." }), null);
  assert.match(reportIntakeProblem({ targetUrl: "https://example.com/mcp", details: "  " }) ?? "", /task/);
  assert.match(reportIntakeProblem({ targetUrl: "https://example.com/mcp", details: "é".repeat(2001) }) ?? "", /4,000/);
});
