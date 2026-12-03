import assert from "node:assert/strict";
import test from "node:test";
import { withAgentWebMcp } from "./agent-webmcp-head.mjs";
import { registerSameDayDeskWebMcp } from "../public/webmcp/samedaydesk.mjs";
import { LIVE_INVENTORY } from "../src/data/machineEntry.mjs";

function browser() {
  const tools = new Map();
  const signals = [];
  let ready;
  const cleanup = registerSameDayDeskWebMcp({ modelContext: {
    async registerTool(tool, { signal }) {
      tools.set(tool.name, tool);
      signals.push(signal);
    },
    waitForToolsUntil(value) { ready = value; },
  } });
  return { tools, signals, ready, cleanup };
}

test("Both read-only tools return published audit requirements and discovery routes", async () => {
  const { tools, ready } = browser();
  await ready;
  assert.deepEqual([...tools.keys()], ["samedaydesk_check_seller_audit_requirements", "samedaydesk_get_agent_discovery_routes"]);
  for (const tool of tools.values()) {
    assert.deepEqual(tool.annotations, { readOnlyHint: true, consequentialHint: false });
    assert.deepEqual(tool.inputSchema, { type: "object", properties: {}, additionalProperties: false });
  }
  const requirements = await tools.get("samedaydesk_check_seller_audit_requirements").execute({});
  assert.deepEqual(Object.keys(requirements.required), ["origin", "route"]);
  assert.equal(requirements.guide, "https://samedaydesk.com/x402/seller-conformance");
  const { guide, ...endpoints } = await tools.get("samedaydesk_get_agent_discovery_routes").execute({});
  assert.equal(guide, "https://samedaydesk.com/for-agents");
  const published = new Set(LIVE_INVENTORY.map(({ href }) => href));
  for (const route of Object.values(endpoints)) assert.ok(published.has(route), route);
});

test("Unsupported documents, execution cancellation and unregistration resolve safely", async () => {
  assert.equal(registerSameDayDeskWebMcp({}), undefined);
  assert.equal(registerSameDayDeskWebMcp({ modelContext: {} }), undefined);
  const { tools, signals, cleanup, ready } = browser();
  await ready;
  const tool = tools.get("samedaydesk_check_seller_audit_requirements");
  await assert.rejects(tool.execute({ origin: "https://fixture.invalid" }), TypeError);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(tool.execute({}, { signal: controller.signal }), { name: "AbortError" });
  cleanup();
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true]);
  await assert.rejects(tool.execute({}), { name: "AbortError" });
});

test("The normal first-render head adds a module only to the agent page", () => {
  const html = '<!doctype html><html><head><title>Original</title></head><body><main>Original</main></body></html>';
  for (const path of ["/", "/x402", "/x402/seller-conformance", "/dashboard", "/for-agents/record-repeat"]) {
    assert.equal(withAgentWebMcp(html, path), html);
  }
  const source = '<script type="module" src="/webmcp/samedaydesk.mjs"></script>\n';
  const emitted = withAgentWebMcp(html, "/for-agents");
  assert.ok(emitted.includes(`${source}</head>`));
  assert.equal(emitted.replace(source, ""), html);
});
