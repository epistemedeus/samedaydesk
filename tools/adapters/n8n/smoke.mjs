import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const workflowVersion = require("n8n-workflow/package.json").version;
const nodeVersion = require("n8n-nodes-base/package.json").version;
assert.equal(workflowVersion, "2.49.7", "Use n8n-workflow 2.49.7 for this fixture");
assert.equal(nodeVersion, "2.49.9", "Use n8n-nodes-base 2.49.9 for this fixture");

const { Workflow } = require("n8n-workflow");
const { HttpRequestV3 } = require("n8n-nodes-base/dist/nodes/HttpRequest/V3/HttpRequestV3.node.js");
const { ManualTrigger } = require("n8n-nodes-base/dist/nodes/ManualTrigger/ManualTrigger.node.js");
const { SetV2 } = require("n8n-nodes-base/dist/nodes/Set/v2/SetV2.node.js");
const workflowSource = JSON.parse(readFileSync(new URL("samedaydesk.json", import.meta.url), "utf8"));
const mcpUrl = "https://samedaydesk.com/mcp";
const extractUrl = "https://agents.samedaydesk.com/extract";
const bazaarUrl = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant";
const merchant = "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee";
const target = "https://example.com/a?name=A+B&lang=日本語";
const protocolVersion = "2025-11-25";
const quoteHeader = Buffer.from(JSON.stringify({
  x402Version: 2,
  resource: { url: extractUrl },
  accepts: [{ scheme: "exact", network: "eip155:8453", amount: "5000" }],
})).toString("base64");

function response(body, statusCode = 200, headers = {}) {
  return {
    body,
    statusCode,
    headers: { "content-type": "application/json", ...headers },
    __bodyResolved: true,
  };
}

function runtime() {
  const nodeTypes = {
    "n8n-nodes-base.httpRequest": new HttpRequestV3({ name: "httpRequest", displayName: "HTTP Request" }),
    "n8n-nodes-base.manualTrigger": new ManualTrigger(),
    "n8n-nodes-base.set": new SetV2({ name: "set", displayName: "Edit Fields" }),
  };
  const workflow = new Workflow({
    ...structuredClone(workflowSource),
    nodeTypes: {
      getByNameAndVersion(type, version) {
        const nodeType = nodeTypes[type];
        assert.ok(nodeType, `Unsupported node type ${type}`);
        const versions = [nodeType.description.version].flat();
        assert.ok(versions.includes(version), `Unsupported ${type} node version ${version}`);
        return nodeType;
      },
    },
  });

  const results = { resultData: { runData: {} } };
  function record(name, output) {
    results.resultData.runData[name] = [{ data: { main: output } }];
    return output[0];
  }

  async function execute(name, input, helpers) {
    const node = workflow.getNode(name);
    assert.equal(node.retryOnFail ?? false, false);
    assert.equal(node.credentials, undefined);
    const output = await nodeTypes[node.type].execute.call({
      getNode: () => node,
      getInputData: () => input,
      getNodeParameter(path, index, fallback, options) {
        const value = path.split(".").reduce((level, part) => level?.[part], node.parameters) ?? fallback;
        if (options?.rawExpressions) return value;
        return workflow.expression.getParameterValue(value, results, 0, index, name, input, "manual", {});
      },
      getExecutionCancelSignal: () => undefined,
      continueOnFail: () => false,
      getMode: () => "manual",
      getContext: () => ({}),
      isToolExecution: () => false,
      sendMessageToUI() {},
      helpers,
    });
    assert.equal(output[0].length, 1);
    return record(name, output);
  }

  async function start(overrides) {
    const form = workflow.getNode("Inputs").parameters.assignments.assignments;
    for (const field of form) {
      if (Object.hasOwn(overrides, field.name)) field.value = overrides[field.name];
    }
    let emitted;
    const trigger = await nodeTypes["n8n-nodes-base.manualTrigger"].trigger.call({
      emit: output => { emitted = record("Run manually", output); },
      helpers: { returnJsonArray: values => values.map(json => ({ json })) },
    });
    await trigger.manualTriggerFunction();
    return execute("Inputs", emitted, {});
  }

  function runHttp(name, input, request) {
    assert.equal(workflow.getNode(name).type, "n8n-nodes-base.httpRequest");
    return execute(name, input, {
      async request(options) {
        assert.equal(options.followRedirect, false);
        assert.equal(options.followAllRedirects ?? false, false);
        assert.equal(options.rejectUnauthorized, true);
        assert.equal(options.timeout, 10_000);
        assert.equal(options.auth, undefined);
        for (const header of ["authorization", "cookie", "payment-signature", "x-payment"]) {
          assert.equal(options.headers[header], undefined, header);
        }
        return request(options);
      },
    });
  }

  return { workflow, start, runHttp };
}

test("n8n Workflow resolves the import and HTTP Request V3 sends the stateless MCP sequence", async () => {
  const { workflow, start, runHttp } = runtime();
  assert.equal(workflow.active, false);
  assert.deepEqual(workflow.getChildNodes("Initialize MCP", "main", 1), ["Acknowledge initialization"]);
  assert.deepEqual(workflow.getChildNodes("Acknowledge initialization", "main", 1).sort(), [
    "Get AI readiness fixes", "Get agent readiness fixes",
  ]);

  const inputs = await start({ url: target, host: "example.com" });
  const calls = [];
  const send = ({ uri, method, headers, body }) => {
    assert.equal(uri, mcpUrl);
    assert.equal(method, "POST");
    assert.equal(headers.accept, "application/json, text/event-stream");
    assert.equal(headers["content-type"], "application/json");
    assert.equal(headers["mcp-session-id"], undefined);
    calls.push(body);
    assert.equal(body.jsonrpc, "2.0");
    if (body.method === "initialize") {
      assert.equal(headers["mcp-protocol-version"], undefined);
      assert.equal(body.params.protocolVersion, protocolVersion);
      return response({ jsonrpc: "2.0", id: body.id, result: { protocolVersion } });
    }
    assert.equal(headers["mcp-protocol-version"], protocolVersion);
    if (body.method === "notifications/initialized") return response("", 202);
    return response({ jsonrpc: "2.0", id: body.id, result: { content: [] } });
  };

  const init = await runHttp("Initialize MCP", inputs, send);
  const acknowledged = await runHttp("Acknowledge initialization", init, send);
  assert.equal(acknowledged[0].json.statusCode, 202);
  const ai = await runHttp("Get AI readiness fixes", acknowledged, send);
  const agent = await runHttp("Get agent readiness fixes", acknowledged, send);
  assert.equal(ai[0].json.id, 2);
  assert.equal(agent[0].json.id, 3);
  assert.deepEqual(calls.slice(1), [
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "check_ai_readiness", arguments: { url: target } } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "check_agent_readiness", arguments: { host: "example.com" } } },
  ]);
});

test("n8n HTTP Request V3 retains the unsigned quote and sends the merchant pagination", async () => {
  const { start, runHttp } = runtime();
  const inputs = await start({ url: target, textExcerptLimitChars: 217, limit: 17, offset: 24 });
  const quote = await runHttp("Get unsigned extract quote", inputs, ({ uri, method, qs, simple, body }) => {
    assert.equal(uri, extractUrl);
    assert.equal(method, "GET");
    assert.deepEqual(qs, { url: target, textExcerptLimitChars: 217 });
    assert.equal(simple, false);
    assert.equal(body, undefined);
    return response("fixture", 402, { "payment-required": quoteHeader });
  });
  assert.equal(quote[0].json.statusCode, 402);
  assert.equal(quote[0].json.headers["payment-required"], quoteHeader);
  assert.equal(quote[0].json.body, "fixture");

  const page = { payTo: merchant, resources: [], pagination: { limit: 17, offset: 24, total: 0 } };
  const catalog = await runHttp("Browse SameDayDesk on Bazaar", inputs, ({ uri, method, qs, body }) => {
    assert.equal(uri, bazaarUrl);
    assert.equal(method, "GET");
    assert.deepEqual(qs, { payTo: merchant, limit: 17, offset: 24 });
    assert.equal(body, undefined);
    return response(page);
  });
  assert.deepEqual(catalog[0].json.body, page);
});
