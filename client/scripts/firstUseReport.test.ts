import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  canOrderFirstUse,
  composeFirstUseRequest,
  FALLBACK_PATH,
  FIRST_USE_FIELD_MAX,
  FIRST_USE_SHELL,
  FIRST_USE_TASK_LABEL,
  FIRST_USE_TASK_LIMIT,
  firstUseRequestProblem,
  REQUEST_PATH,
  REQUEST_URL,
} from "../src/data/firstUsePage.mjs";
import { FIRST_USE_REPORT, PAYMENT_LINKS } from "../src/lib/services.ts";
import { SPA_ROUTE_SHELLS } from "../../server/lib/spa-route-shells.js";

const here = dirname(fileURLToPath(import.meta.url));
const card = { offer: "agent_first_use_report", cents: 4900, currency: "usd", status: "available", methods: ["card"] };
const allows = (body: unknown, status = 200) => canOrderFirstUse(status, body, FIRST_USE_REPORT);

test("first-use order link requires the exact card offer on each read", () => {
  assert.equal(PAYMENT_LINKS[FIRST_USE_REPORT.slug], "/checkout?offer=agent_first_use_report");
  assert.equal(allows(card), true);
  assert.equal(allows({ ...card, status: "unavailable", methods: [] }), false);
  assert.equal(allows(card, 202), false);
  assert.equal(allows(null), false);
  for (const change of [
    { offer: "other" }, { status: undefined }, { status: "unavailable" },
    { cents: "4900" }, { cents: 49000 }, { currency: "USD" },
  ]) assert.equal(allows({ ...card, ...change }), false);
  for (const methods of [undefined, "card", [], ["base_usdc"], ["card", "card"], ["card", "other"], ["card", "base_usdc", "card"]]) {
    assert.equal(allows({ ...card, methods }), false);
  }
  for (const methods of [["card", "base_usdc"], ["base_usdc", "card"]]) {
    assert.equal(allows({ ...card, methods }), true);
  }
});

test("the public first-use offer requests the report through one on-page form", () => {
  assert.equal(REQUEST_PATH, "/first-use-report#request");
  assert.equal(REQUEST_URL, "https://samedaydesk.com/first-use-report#request");
  assert.equal(FALLBACK_PATH, "/#task");
  assert.match(FIRST_USE_SHELL.crawlerHtml, /Request the 49 USD report/);
  assert.match(FIRST_USE_SHELL.crawlerHtml, /https:\/\/samedaydesk\.com\/first-use-report#request/);
  assert.match(FIRST_USE_SHELL.crawlerHtml, /https:\/\/samedaydesk\.com\/#task/);
  assert.match(FIRST_USE_SHELL.crawlerHtml, /one public HTTPS URL, the task and the expected result/);
  assert.match(FIRST_USE_SHELL.crawlerHtml, /github\.com\/VishAlgoDev\/praman-desk\/issues\/1/);
  assert.doesNotMatch(FIRST_USE_SHELL.crawlerHtml, /checkout|Order the report/i);
  const page = readFileSync(join(here, "../src/pages/FirstUseReport.tsx"), "utf8");
  const form = readFileSync(join(here, "../src/components/TaskForm.tsx"), "utf8");
  const home = readFileSync(join(here, "../src/components/Services.tsx"), "utf8");
  assert.match(page, /Request the 49 USD report/);
  assert.match(page, /canOrderFirstUse/);
  assert.match(page, /<TaskForm report \/>/);
  assert.match(page, /id=\{REQUEST_ANCHOR\}/);
  assert.match(page, /available \?/);
  assert.doesNotMatch(page, /Prefer the homepage form|Send the request there|FALLBACK_PATH/);
  assert.doesNotMatch(page, /sessionStorage|localStorage|RequestDraft/);
  assert.match(form, /report = false/);
  assert.match(form, /composeFirstUseRequest/);
  assert.doesNotMatch(form, /sessionStorage|localStorage/);
  assert.match(home, /<TaskForm \/>/);
  assert.doesNotMatch(home, /sessionStorage|localStorage|<TaskForm report/);
  const composed = composeFirstUseRequest({
    url: "https://tool.example/app",
    task: "Reconcile the invoice.",
    expected: "Report the true difference.",
  });
  assert.equal(composed.startsWith(FIRST_USE_TASK_LABEL), true);
  assert.equal(composed.includes("Expected result: Report the true difference."), true);
  assert.equal(firstUseRequestProblem({
    url: "https://tool.example/app",
    task: "Reconcile the invoice.",
    expected: "Report the true difference.",
  }), null);
  assert.equal(firstUseRequestProblem({
    url: "http://tool.example/app",
    task: "Reconcile the invoice.",
    expected: "Report the true difference.",
  }), "website");
  assert.equal(firstUseRequestProblem({
    url: "https://tool.example/app",
    task: "x".repeat(FIRST_USE_FIELD_MAX + 1),
    expected: "Report the true difference.",
  }), "long");
  assert.ok(composeFirstUseRequest({
    url: "https://tool.example/" + "a".repeat(270),
    task: "t".repeat(FIRST_USE_FIELD_MAX),
    expected: "e".repeat(FIRST_USE_FIELD_MAX),
  }).length <= FIRST_USE_TASK_LIMIT);
});

test("seller-conformance first render sells a written GET report, not a guaranteed repair", () => {
  const seller = SPA_ROUTE_SHELLS.find((route) => route.path === "/x402/seller-conformance");
  assert.ok(seller);
  for (const copy of [seller.description, seller.crawlerHtml]) {
    assert.match(copy, /0\.01 USDC/);
    assert.match(copy, /written report on one\s+public GET with recommended fixes is 490 USD/);
    assert.doesNotMatch(copy, /fixed repair|keep fixing it/i);
  }
  const page = readFileSync(join(here, "../src/pages/SellerConformance.tsx"), "utf8");
  assert.match(page, /written\s+report for one public GET, with the recommended fixes, is 490 USD/);
  assert.doesNotMatch(page, /and fix it/);
  assert.match(page, /sellerConformanceCheckout/);
});
