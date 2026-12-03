import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";

test("SDS counts emitted HTTP and MCP failures once through the static K8 contract", async t => {
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.COMMONS_CALLER_ERRORS_KEY;
  const previousQaKey = process.env.COMMONS_CALLER_ERRORS_QA_KEY;
  process.env.COMMONS_CALLER_ERRORS_KEY = "s".repeat(43);
  delete process.env.COMMONS_CALLER_ERRORS_QA_KEY;
  const events = [];
  const requests = [];
  let sinkStatus = 204;
  globalThis.fetch = async (input, options) => {
    if (input !== "https://api.neomorphic.io/internal/commons/caller-errors") return originalFetch(input, options);
    requests.push({ method: options.method, redirect: options.redirect, credentials: options.credentials });
    events.push(JSON.parse(options.body));
    return new Response(null, { status: sinkStatus });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.COMMONS_CALLER_ERRORS_KEY;
    else process.env.COMMONS_CALLER_ERRORS_KEY = previousKey;
    if (previousQaKey === undefined) delete process.env.COMMONS_CALLER_ERRORS_QA_KEY;
    else process.env.COMMONS_CALLER_ERRORS_QA_KEY = previousQaKey;
  });
  const { createSdsApp } = await import("../app.js");
  const { observeCallerErrorResponse } = await import("../lib/caller-errors/samedaydesk.mjs");
  const { createX402QuoteRouter } = await import("../routes/x402-quote.js");
  const production = createSdsApp({ care: null });
  const fixture = express();
  fixture.use(observeCallerErrorResponse);
  fixture.get("/unpaid", (_req, res) => res.status(402).json({ paymentRequired: true }));
  let quoteCalls = 0;
  fixture.use("/quote-refused", createX402QuoteRouter({ fetchImpl: async () => {
    quoteCalls++;
    return new Response("Upstream unavailable", { status: 503 });
  } }));
  const app = express();
  app.use(fixture);
  app.use(production);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(done => {
    server.closeAllConnections();
    server.close(done);
  }));
  const base = "http://127.0.0.1:" + server.address().port;
  const send = async (pathname, method = "GET", body, headers = {}) => {
    const response = await originalFetch(base + pathname, {
      method, headers: { ...headers, ...(body !== undefined && { "Content-Type": "application/json" }) }, body,
    });
    const text = await response.text();
    return { status: response.status, text };
  };
  const rpc = (id, name, args = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const expected = (surface, code = "uncatalogued", messageTemplate = "uncatalogued") =>
    ({ version: 1, site: "samedaydesk.com", surface, code, messageTemplate });

  assert.equal((await send("/api/unlisted?credential=qa-raw-url-sentinel")).status, 404);
  assert.equal((await send("/api/unlisted", "GET", undefined, { "X-Pilot-QA": "1" })).status, 404);
  assert.equal((await send("/mcp", "POST", "{")).status, 400);
  assert.equal((await send("/mcp", "POST", "{", { "X-Pilot-QA": "1" })).status, 400);
  assert.equal((await send("/api/unlisted", "POST", "{")).status, 400);
  assert.equal((await send("/mcp", "POST", JSON.stringify(rpc("qa-id", "qa-invented-tool")))).status, 200);
  assert.equal((await send("/mcp", "POST", JSON.stringify(rpc(2, "check_ai_readiness")))).status, 200);
  assert.equal((await send("/mcp", "GET")).status, 200);
  assert.equal((await send("/mcp", "OPTIONS")).status, 204);
  assert.equal((await send("/unpaid")).status, 402);
  for (let attempt = 0; attempt < 2; attempt++) {
    const refusal = await send("/quote-refused");
    assert.equal(refusal.status, 200);
    assert.equal(JSON.parse(refusal.text).status, 503);
  }
  assert.equal(quoteCalls, 1);

  sinkStatus = 503;
  assert.equal((await send("/api/unlisted")).status, 404);
  sinkStatus = 204;
  assert.equal((await send("/mcp", "POST", JSON.stringify(rpc(3, "qa-recovery-tool")))).status, 200);

  assert.deepEqual(events, [
    expected("http"),
    expected("mcp", "bad_json", "commons_json_object"),
    expected("http", "bad_json", "commons_json_object"),
    expected("mcp", "tool_not_found", "commons_list_tools"),
    expected("mcp", "invalid_input", "commons_tool_arguments"),
    expected("http"),
    expected("http"),
    expected("http"),
    expected("mcp", "tool_not_found", "commons_list_tools"),
  ]);
  assert.equal(requests.length, events.length);
  for (const request of requests) assert.deepEqual(request, { method: "POST", redirect: "error", credentials: "omit" });
});
