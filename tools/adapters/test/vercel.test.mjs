import assert from "node:assert/strict";
import test from "node:test";
import { ToolLoopAgent } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { sameDayDeskTools } from "@samedaydesk/framework-adapters/vercel";
import { createSameDayDesk, prepareExtractBatch } from "@samedaydesk/framework-adapters";
import { challenge, extractionTarget, fixtureFetch, merchantPage, paymentRequiredHeader } from "./fixture.mjs";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};
const calls = [
  ["sds_check_ai_readiness", { url: "https://example.com" }],
  ["sds_check_agent_readiness", { host: "example.com" }],
  ["sds_quote_extract", { url: extractionTarget, textExcerptLimitChars: 217 }],
  ["sds_bazaar_list", { limit: 17, offset: 24 }],
];

test("Vercel AI SDK ToolLoopAgent runs four tools using MockLanguageModelV4", async () => {
  const { fetch, requests } = fixtureFetch();
  const model = new MockLanguageModelV4({
    doGenerate: [
      {
        content: calls.map(([toolName, input], index) => ({
          type: "tool-call", toolCallId: `call-${index}`, toolName, input: JSON.stringify(input),
        })),
        finishReason: { unified: "tool-calls", raw: undefined },
        usage,
        warnings: [],
      },
      {
        content: [{ type: "text", text: "Fixture complete" }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      },
    ],
  });
  const agent = new ToolLoopAgent({ model, tools: sameDayDeskTools(createSameDayDesk({ fetch })) });
  const result = await agent.generate({ prompt: "Check a site and show the quote and catalog." });
  assert.equal(model.doGenerateCalls.length, 2);
  assert.equal(result.text, "Fixture complete");
  assert.equal(result.steps[0].toolResults.length, 4);
  const outputs = Object.fromEntries(result.steps[0].toolResults.map(entry => [entry.toolName, entry.output]));
  assert.deepEqual(outputs.sds_quote_extract, {
    status: 402, request: { method: "GET", url: requests.find(row => row.url.pathname === "/extract").url.href },
    paymentRequiredHeader, paymentRequired: challenge,
  });
  assert.deepEqual(outputs.sds_bazaar_list, merchantPage);
  for (const name of ["sds_check_ai_readiness", "sds_check_agent_readiness"]) {
    assert.equal(outputs[name].content[0].text, "Fixture readiness review");
  }
  assert.deepEqual(requests.filter(row => row.rpc?.method === "tools/call").map(row => row.rpc.params)
    .sort((a, b) => a.name.localeCompare(b.name)), [
    { name: "check_agent_readiness", arguments: { host: "example.com" } },
    { name: "check_ai_readiness", arguments: { url: "https://example.com" } },
  ]);
  assert.equal(requests.filter(row => row.rpc?.method === "initialize").length, 2);
  assert.equal(requests.filter(row => row.rpc?.method === "notifications/initialized").length, 2);
  const extract = requests.find(row => row.url.pathname === "/extract");
  assert.deepEqual(Object.fromEntries(extract.url.searchParams), {
    url: extractionTarget,
    textExcerptLimitChars: "217",
  });
  const bazaar = requests.find(row => row.url.pathname.endsWith("/merchant"));
  assert.deepEqual(Object.fromEntries(bazaar.url.searchParams), {
    payTo: challenge.accepts[0].payTo, limit: "17", offset: "24",
  });
});

test("model tools reject additional fields and expose no approval or payment operations", () => {
  const tools = sameDayDeskTools(createSameDayDesk({ fetch: fixtureFetch().fetch }));
  assert.deepEqual(Object.keys(tools), calls.map(([name]) => name));
  assert.throws(() => tools.sds_quote_extract.inputSchema.parse({
    url: extractionTarget, approved: true, paymentSignature: "fake",
  }));
  assert.throws(() => tools.sds_bazaar_list.inputSchema.parse({ limit: -1 }));
  assert.throws(() => tools.sds_check_agent_readiness.inputSchema.parse({ url: "example.com" }));
});

test("batch handoff retains a byte-for-byte snapshot and caller key", async () => {
  const body = new TextEncoder().encode('{ "urls": ["https://example.com/日本語"], "fields": ["title"] }\n');
  const original = new Uint8Array(body);
  const request = prepareExtractBatch(body, "request_123");
  body.fill(0);
  assert.equal(request.url, "https://agents.samedaydesk.com/extract/batch");
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.equal(request.headers.get("idempotency-key"), "request_123");
  assert.equal(request.headers.has("payment-signature"), false);
  assert.deepEqual(new Uint8Array(await request.arrayBuffer()), original);
  assert.throws(() => prepareExtractBatch(original, " bad"));
  assert.throws(() => prepareExtractBatch(new TextEncoder().encode('{"urls":["http://example.com"]}'), "ok"));
  assert.throws(() => prepareExtractBatch(new TextEncoder().encode('{"urls":["https://example.com"],"fields":["bogus"]}'), "ok"));
});

test("quote fails closed and never retries a missing challenge or network failure", async () => {
  for (const response of [
    () => new Response("fixture", { status: 200 }),
    () => new Response("fixture", { status: 402 }),
    () => new Response("fixture", { status: 402, headers: {
      "payment-required": paymentRequiredHeader, "payment-response": "fixture",
    } }),
    () => { throw new Error("fixture network failure"); },
  ]) {
    let attempts = 0;
    const client = createSameDayDesk({ fetch() { attempts++; return response(); } });
    await assert.rejects(client.quoteExtract(extractionTarget));
    assert.equal(attempts, 1);
  }
});
