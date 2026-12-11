import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import mcpRouter, {
  SUPPORTED_PROTOCOL_VERSIONS,
  isInitializationRequest,
  negotiateProtocolVersion,
  unsupportedProtocolMessage,
} from "../routes/mcp.js";
import { MCP_TOOL_NAMES } from "../lib/mcp-tool-inventory.js";
import { wave4McpTools } from "../lib/wave4-mcp-tools.js";

const LATEST_PROTOCOL = "2025-11-25";
const APEX_SERVER_INFO = { name: "samedaydesk-agent-tools", version: "1.2.0" };
const EXPECTED_ANNOTATIONS = {
  check_ai_readiness: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  check_agent_readiness: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  generate_complete_fix_pack: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  plan_taskmarket_delegation: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  browse_taskmarket_tasks: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  track_taskmarket_task: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  project_funnel_evidence: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  estimate_wire_repair: { readOnlyHint: true, destructiveHint: false },
  preview_gpt_migration_plan: { readOnlyHint: true, destructiveHint: false },
  diagnose_endpoint_for_repair: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  diagnose_endpoints_batch: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};
const EXPECTED_TOOL_NAMES = [...MCP_TOOL_NAMES];
const LIVE_TOOL_NAMES = [...EXPECTED_TOOL_NAMES, "estimate_wire_repair", "preview_gpt_migration_plan", "diagnose_endpoint_for_repair", "diagnose_endpoints_batch"];
// The existing apex contract stays bound around the two approved opt-in Commons fields.
const FROZEN_TOOL_CONTRACT_SHA256 = "885e92eefc353527258390dcac5d0ebc4d9d75777e14cf6ce12c28d35ceb8b0a";
const FROZEN_TOOLS_BLOCK_SHA256 = "9739a9bee986ea24342820b2de97e296a423fd07c11d65502605bdaf8c220719";

const MCP_SOURCE_PATH = join(dirname(fileURLToPath(import.meta.url)), "../routes/mcp.js");
const MCP_SOURCE = readFileSync(MCP_SOURCE_PATH, "utf8");
const TOOLS_SOURCE = readFileSync(join(dirname(MCP_SOURCE_PATH), "../lib/mcp-tool-inventory.js"), "utf8");

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function extractBlock(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start);
  assert.ok(start >= 0, `missing start marker ${startMarker}`);
  assert.ok(end > start, `missing end marker ${endMarker}`);
  return src.slice(start, end);
}

function liveTools() {
  return [...toolsFromSource(), ...wave4McpTools()];
}

function toolsFromSource() {
  const block = TOOLS_SOURCE.slice(TOOLS_SOURCE.indexOf("const TOOLS = ["));
  const link = MCP_SOURCE.match(/const FIXPACK_LINK = "([^"]+)"/);
  assert.ok(link, "FIXPACK_LINK missing from MCP source");
  const load = new Function("FIXPACK_LINK", "MCP_TOOL_NAMES", `${block}\nreturn TOOLS;`);
  return load(link[1], MCP_TOOL_NAMES);
}

function rpcPayload(method, params, id = 1) {
  assert.notEqual(method, "tools/call", "this gate must not invoke tools/call");
  const msg = { jsonrpc: "2.0", id, method };
  if (params !== undefined) msg.params = params;
  return msg;
}

let server;
let mcpUrl;

before(async () => {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/mcp", mcpRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  mcpUrl = `http://127.0.0.1:${port}/mcp`;
});

after(async () => {
  if (!server) return;
  await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

async function postMcp(body) {
  const encoded = JSON.stringify(body);
  assert.equal(encoded.includes('"tools/call"'), false, "request must not include tools/call");
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: encoded,
  });
  const json = await response.json();
  return { response, json };
}

async function initialize(params, expectedVersion, id = 1) {
  const { response, json } = await postMcp(rpcPayload("initialize", params, id));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(json.jsonrpc, "2.0");
  assert.equal(json.id, id);
  assert.equal(json.error, undefined);
  assert.equal(json.result.protocolVersion, expectedVersion);
  assert.deepEqual(json.result.serverInfo, APEX_SERVER_INFO);
  assert.deepEqual(json.result.capabilities, { tools: {} });
  return json;
}

test("negotiation echoes only the four supported versions and otherwise returns the latest", () => {
  assert.deepEqual(SUPPORTED_PROTOCOL_VERSIONS, [
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
  ]);
  assert.equal(negotiateProtocolVersion("2025-11-25"), "2025-11-25");
  assert.equal(negotiateProtocolVersion("2025-06-18"), "2025-06-18");
  assert.equal(negotiateProtocolVersion("2025-03-26"), "2025-03-26");
  assert.equal(negotiateProtocolVersion("2024-11-05"), "2024-11-05");
  assert.equal(negotiateProtocolVersion("2026-07-28"), LATEST_PROTOCOL);
  assert.equal(negotiateProtocolVersion("2999-01-01"), LATEST_PROTOCOL);
  assert.equal(negotiateProtocolVersion(undefined), LATEST_PROTOCOL);
  assert.equal(MCP_SOURCE.includes("params?.protocolVersion || "), false);
  assert.equal(MCP_SOURCE.includes("2026-07-28"), false);
  assert.equal(MCP_SOURCE.includes("2999-01-01"), false);
});

test("apex tools remain listed; tools/call still serves readiness, Fix Pack, and TaskMarket", () => {
  const toolsBlock = TOOLS_SOURCE.slice(TOOLS_SOURCE.indexOf("const TOOLS = [")).trimEnd() + "\n\n";
  const optionalInput = '        requireMcp: { type: "boolean", description: "Return a tool error when MCP initialize fails." },\n';
  const optionalOutput = '        help: { type: "object" },\n';
  assert.equal(toolsBlock.split(optionalInput).length, 2);
  assert.equal(toolsBlock.split(optionalOutput).length, 2);
  const titleProjection = `].map(tool => ({
  ...tool,
  annotations: { ...tool.annotations, title: tool.title },
}));`;
  assert.equal(toolsBlock.split(titleProjection).length, 2);
  const titles = /^    title: "[^"\n]+",\n/gm;
  assert.equal([...toolsBlock.matchAll(titles)].length, EXPECTED_TOOL_NAMES.length);
  const priorBlock = toolsBlock.replace(titleProjection, "];").replace(titles, "");
  assert.equal(sha256(priorBlock.replace(optionalInput, "").replace(optionalOutput, "")), FROZEN_TOOLS_BLOCK_SHA256);

  const tools = toolsFromSource();
  const agent = tools.find(tool => tool.name === "check_agent_readiness");
  assert.deepEqual(agent.inputSchema.properties.requireMcp, { type: "boolean", description: "Return a tool error when MCP initialize fails." });
  assert.deepEqual(agent.outputSchema.properties.help, { type: "object" });
  const previousTools = structuredClone(tools);
  for (const tool of previousTools) {
    delete tool.title;
    delete tool.annotations.title;
  }
  const previousAgent = previousTools.find(tool => tool.name === "check_agent_readiness");
  delete previousAgent.inputSchema.properties.requireMcp;
  delete previousAgent.outputSchema.properties.help;
  const withoutDescriptions = value => Array.isArray(value) ? value.map(withoutDescriptions)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "description").map(([key, item]) => [key, withoutDescriptions(item)])) : value;
  assert.equal(sha256(JSON.stringify(withoutDescriptions(previousTools))), FROZEN_TOOL_CONTRACT_SHA256);

  const callBlock = extractBlock(
    MCP_SOURCE,
    'case "tools/call":',
    "    default:\n",
  );
  assert.match(callBlock, /validateFixPackLicense/);
  assert.match(callBlock, /generateStarterFixPack/);
  assert.match(callBlock, /generateCompleteFixPack/);
  assert.match(callBlock, /check_ai_readiness/);
  assert.match(callBlock, /check_agent_readiness/);
  assert.match(MCP_SOURCE, /mcpReadinessDeps = \{ run: runAgentReadinessCheck \}/);
  assert.match(callBlock, /mcpReadinessDeps\.run/);
  assert.match(callBlock, /plan_taskmarket_delegation/);
  assert.equal(callBlock.includes("FIXPACK_MIN_CENTS"), false);
  assert.equal(callBlock.includes("amount_total || 0) >="), false);

  assert.deepEqual(tools.map((tool) => tool.name), EXPECTED_TOOL_NAMES);
  assert.equal(tools.length, MCP_TOOL_NAMES.length);
  assert.equal(agent.annotations.readOnlyHint, true);
  assert.equal(agent.outputSchema.required.includes("score"), true);
  assert.equal(agent.description.startsWith("Free."), true);
});

const initializeCases = [
  { name: "missing params", params: undefined, expected: LATEST_PROTOCOL },
  {
    name: "missing protocolVersion",
    params: { capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: LATEST_PROTOCOL,
  },
  {
    name: "2025-11-25",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: "2025-11-25",
  },
  {
    name: "2025-06-18",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: "2025-06-18",
  },
  {
    name: "2025-03-26",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: "2025-03-26",
  },
  {
    name: "2024-11-05",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: "2024-11-05",
  },
  {
    name: "2026-07-28 rejected",
    params: { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: LATEST_PROTOCOL,
  },
  {
    name: "2999-01-01 rejected",
    params: { protocolVersion: "2999-01-01", capabilities: {}, clientInfo: { name: "apex-mcp-gate", version: "0" } },
    expected: LATEST_PROTOCOL,
  },
];

for (const { name, params, expected } of initializeCases) {
  test(`initialize ${name} returns ${expected}`, async () => {
    const json = await initialize(params, expected);
    if (params?.protocolVersion && !SUPPORTED_PROTOCOL_VERSIONS.includes(params.protocolVersion)) {
      assert.notEqual(json.result.protocolVersion, params.protocolVersion);
    }
  });
}

test("a 2024-11-05-only client still lists the apex inventory after initialize", async () => {
  await initialize({
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "legacy-2024-11-05", version: "1" },
  }, "2024-11-05", 11);
  const { response, json } = await postMcp(rpcPayload("tools/list", {}, 12));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(json.result.tools.map((tool) => tool.name), LIVE_TOOL_NAMES);
});

test("tools/list exposes annotations on every apex tool", async () => {
  const { response, json } = await postMcp(rpcPayload("tools/list", {}, 7));
  assert.equal(response.status, 200);
  assert.equal(json.id, 7);
  assert.equal(json.error, undefined);
  const listed = json.result.tools;
  assert.deepEqual(listed.map((tool) => tool.name), LIVE_TOOL_NAMES);
  assert.deepEqual(listed, liveTools());
  assert.equal(JSON.stringify(json).includes("tools/call"), false);
  for (const tool of listed) {
    assert.match(tool.title, /^[A-Z][A-Za-z ]+$/);
    assert.deepEqual(tool.annotations, { ...EXPECTED_ANNOTATIONS[tool.name], title: tool.title });
    if (tool.name === "check_ai_readiness" || tool.name === "browse_taskmarket_tasks" || tool.name === "track_taskmarket_task") {
      assert.equal(tool.annotations.readOnlyHint, true);
    }
  }
  assert.equal(listed.find((tool) => tool.name === "plan_taskmarket_delegation").annotations.openWorldHint, true);
  assert.equal(listed.find((tool) => tool.name === "generate_complete_fix_pack").annotations.idempotentHint, true);
});

test("unknown tool is JSON-RPC -32602 and execution errors are isError results", async () => {
  const unknown = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 21, method: "tools/call", params: { name: "not_a_real_tool", arguments: {} } }),
  });
  const unknownJson = await unknown.json();
  assert.equal(unknown.status, 200);
  assert.equal(unknown.headers.get("access-control-allow-origin"), "*");
  assert.equal(unknownJson.error.code, -32602);
  assert.equal(unknownJson.result, undefined);

  const broken = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 22,
      method: "tools/call",
      params: { name: "plan_taskmarket_delegation", arguments: {} },
    }),
  });
  const brokenJson = await broken.json();
  assert.equal(broken.status, 200);
  assert.equal(brokenJson.error, undefined);
  assert.equal(brokenJson.result.isError, true);
  assert.match(brokenJson.result.content[0].text, /chain_id is required/);
});

test("server.json names the apex remote and keeps CORS star", () => {
  const registryPath = join(dirname(fileURLToPath(import.meta.url)), "../../server.json");
  const registry = JSON.parse(readFileSync(registryPath, "utf8"));
  assert.equal(registry.name, "com.samedaydesk/task-evidence");
  assert.equal(registry.description.length <= 100, true);
  assert.deepEqual(registry.remotes, [{ type: "streamable-http", url: "https://samedaydesk.com/mcp" }]);
  assert.equal(JSON.stringify(registry).includes("registry.modelcontextprotocol.io"), false);
  assert.match(readFileSync(join(dirname(MCP_SOURCE_PATH), "../lib/mcp-http.js"), "utf8"), /"Access-Control-Allow-Origin": "\*"/);
});

test("seeded unsupported protocol is rejected instead of echoed", () => {
  const seeded = "1999-01-01";
  assert.equal(SUPPORTED_PROTOCOL_VERSIONS.includes(seeded), false);
  assert.equal(negotiateProtocolVersion(seeded), LATEST_PROTOCOL);
  assert.notEqual(negotiateProtocolVersion(seeded), seeded);
  assert.equal(isInitializationRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }), true);
  // Only a validated singleton negotiates; it cannot exempt unrelated messages.
  assert.equal(isInitializationRequest({ method: "initialize" }), false);
  assert.equal(isInitializationRequest([{ jsonrpc: "2.0", id: 2, method: "tools/list" }, { jsonrpc: "2.0", id: 1, method: "initialize" }]), false);
  assert.equal(isInitializationRequest({ method: "tools/list" }), false);
  assert.match(unsupportedProtocolMessage(seeded), /1999-01-01/);
  assert.match(unsupportedProtocolMessage(seeded), /2025-11-25/);
});

async function postRaw(body, headers = {}) {
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { response, json, text };
}

const toolsList = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };

test("canonical MCP-Protocol-Version lists tools", async () => {
  const { response, json } = await postRaw(toolsList, { "mcp-protocol-version": LATEST_PROTOCOL });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(json.error, undefined);
  assert.deepEqual(json.result.tools.map((tool) => tool.name), LIVE_TOOL_NAMES);
});

test("a missing MCP-Protocol-Version stays compatible with the readiness probe", async () => {
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "*/*" },
    body: JSON.stringify(toolsList),
  });
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.error, undefined);
  assert.deepEqual(json.result.tools.map((tool) => tool.name), LIVE_TOOL_NAMES);
});

test("seeded unsupported MCP-Protocol-Version is HTTP 400 and not a tool result", async () => {
  const seeded = "1999-01-01";
  const { response, json } = await postRaw(toolsList, { "mcp-protocol-version": seeded });
  assert.equal(response.status, 400);
  assert.notEqual(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(json.id, null);
  assert.equal(json.result, undefined);
  assert.equal(json.error.code, -32000);
  assert.match(json.error.message, new RegExp(seeded));
  assert.match(json.error.message, /2025-11-25/);
  assert.equal(JSON.stringify(json).includes("check_ai_readiness"), false);
});

test("an empty or non-canonical unsupported header is HTTP 400 and a supported older header is not", async () => {
  const empty = await postRaw(toolsList, { "mcp-protocol-version": "" });
  assert.equal(empty.response.status, 400);
  assert.equal(empty.json.result, undefined);
  const older = await postRaw(toolsList, { "mcp-protocol-version": "2024-11-05" });
  assert.equal(older.response.status, 200);
  assert.equal(older.json.error, undefined);
  const future = await postRaw(toolsList, { "mcp-protocol-version": "2026-07-28" });
  assert.equal(future.response.status, 400);
  assert.equal(future.json.error.code, -32000);
  assert.equal(future.json.result, undefined);
});

test("initialize negotiates the body version and does not reject the header", async () => {
  const { response, json } = await postRaw({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "header-on-initialize", version: "0" },
    },
  }, { "mcp-protocol-version": "1999-01-01" });
  assert.equal(response.status, 200);
  assert.equal(json.error, undefined);
  assert.equal(json.result.protocolVersion, "2025-06-18");
  assert.notEqual(json.result.protocolVersion, "1999-01-01");
});

test("a batch after initialize rejects an unsupported header and accepts a missing one", async () => {
  const rejected = await postRaw([
    { jsonrpc: "2.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ], { "mcp-protocol-version": "1999-01-01" });
  assert.equal(rejected.response.status, 400);
  assert.equal(Array.isArray(rejected.json), false);
  assert.equal(rejected.json.error.code, -32000);
  assert.equal(rejected.json.result, undefined);

  const accepted = await postRaw([
    { jsonrpc: "2.0", id: 3, method: "ping" },
    { jsonrpc: "2.0", id: 4, method: "ping" },
  ]);
  assert.equal(accepted.response.status, 200);
  assert.equal(Array.isArray(accepted.json), true);
  assert.equal(accepted.json.length, 2);
  assert.equal(accepted.json[0].error, undefined);
  assert.equal(accepted.json[1].result !== undefined, true);

  const notes = await postRaw([
    { jsonrpc: "2.0", method: "notifications/initialized" },
  ], { "mcp-protocol-version": "1999-01-01" });
  assert.equal(notes.response.status, 400);
  assert.equal(notes.json.error.code, -32000);

  const quiet = await postRaw([
    { jsonrpc: "2.0", method: "notifications/initialized" },
  ]);
  assert.equal(quiet.response.status, 202);
  assert.equal(quiet.text, "");
});

test("legacy initialize batches negotiate without bypassing the unsupported-header gate", async () => {
  const body = [
    {
      jsonrpc: "2.0",
      id: 8,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "batch-init", version: "0" },
      },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
  ];
  const { response, json } = await postRaw(body, { "mcp-protocol-version": "2024-11-05" });
  assert.equal(response.status, 200);
  assert.equal(Array.isArray(json), true);
  assert.equal(json.length, 1);
  assert.equal(json[0].result.protocolVersion, "2024-11-05");
  // Initialization's body negotiation cannot admit unrelated messages under
  // an unsupported transport header (MCP Streamable HTTP version gate).
  const rejected = await postRaw(body, { "mcp-protocol-version": "1999-01-01" });
  assert.equal(rejected.response.status, 400);
  assert.equal(rejected.json.error.code, -32000);
});

test("existing error paths stay JSON-RPC results on HTTP 200", async () => {
  const missing = await postRaw({ jsonrpc: "2.0", id: 9, method: "no-such-method" });
  assert.equal(missing.response.status, 200);
  assert.equal(missing.json.error.code, -32601);
  assert.equal(missing.json.result, undefined);
  const listed = await postRaw(
    { jsonrpc: "2.0", id: 10, method: "no-such-method" },
    { "mcp-protocol-version": LATEST_PROTOCOL },
  );
  assert.equal(listed.response.status, 200);
  assert.equal(listed.json.error.code, -32601);
});

test("GET /mcp stays a public read when the protocol header is unsupported", async () => {
  const response = await fetch(mcpUrl, { headers: { "mcp-protocol-version": "1999-01-01" } });
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.match(text, /samedaydesk agent tools MCP server/);
  assert.match(text, new RegExp(`Tools \\(${LIVE_TOOL_NAMES.length}\\): ${LIVE_TOOL_NAMES.join(", ")}`));
  assert.match(text, /project_funnel_evidence/);
  assert.match(text, /Next: POST JSON-RPC initialize, then tools\/list/);
});
