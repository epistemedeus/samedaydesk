import assert from "node:assert/strict";
import test from "node:test";
import { rpcResult, toolsListSeen } from "../protocol.mjs";

test("one correlated complete SSE frame is required", () => {
  const reply = '{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}';
  const sse = (body) => ({ status: 200, headers: { "content-type": "text/event-stream" }, body });
  assert.deepEqual(rpcResult(sse(`: note\r\n\r\ndata: ${reply}\r\n\r\n`), 2), { tools: [] });
  assert.deepEqual(rpcResult(sse('data: {"jsonrpc":"2.0",\ndata: "id":2,"result":{"tools":[]}}\n\n'), 2), { tools: [] });
  assert.equal(rpcResult(sse(`data: ${reply}\n`), 2), null);
  assert.equal(rpcResult(sse(`data: ${reply}\n\ndata: ${reply}\n\n`), 2), null);
  assert.equal(rpcResult(sse(`data: ${reply.replace('"id":2', '"id":"2"')}\n\n`), 2), null);
});

test("tools/list accepts empty results and boolean subschemas", () => {
  assert.equal(toolsListSeen({ tools: [] }), true);
  assert.equal(toolsListSeen({ tools: [{ name: "example", inputSchema: { type: "object", properties: { option: false } } }] }), true);
  assert.equal(toolsListSeen({ tools: [{ name: "example", inputSchema: { type: "string" } }] }), false);
  assert.equal(toolsListSeen({ tools: [], nextCursor: null }), false);
});
