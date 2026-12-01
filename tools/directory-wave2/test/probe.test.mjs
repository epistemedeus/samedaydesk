import assert from "node:assert/strict";
import test from "node:test";
import { probeDirectory } from "../probe.mjs";
import { MCP, X402, NOW, PRIVATE_TEXT, PUBLIC_PIN, challenge, reply } from "./fixtures.mjs";

const checkedAt = new Date(NOW).toISOString();
const availableTools = {
  tools: [{
    name: "lookup",
    description: PRIVATE_TEXT,
    inputSchema: { type: "object" },
    outputSchema: { type: "object", properties: { summary: true } },
  }],
  nextCursor: PRIVATE_TEXT,
};

function fixture(respond, lookup = async () => [PUBLIC_PIN]) {
  const calls = [];
  const exchange = async (url, request) => {
    assert.deepEqual(request.address, PUBLIC_PIN);
    assert.ok(request.timeoutMs > 0 && request.timeoutMs <= 6000);
    assert.ok(request.maxBytes <= 192 * 1024);
    for (const name of ["authorization", "cookie", "payment-signature", "x-payment", "payment-response"]) {
      assert.equal(request.headers[name], undefined);
    }
    const body = request.body && JSON.parse(request.body);
    assert.ok(!body || ["initialize", "notifications/initialized", "tools/list"].includes(body.method));
    calls.push({ url: url.href, request, body });
    return respond(url, request, body);
  };
  return { calls, options: { exchange, lookup, now: () => NOW } };
}

test("current MCP lists one page and unsigned GET records only a matching v2 challenge", async () => {
  const { calls, options } = fixture((url, request, body) => {
    if (request.method === "GET") {
      assert.equal(request.maxBytes, 0);
      return challenge(url.href);
    }
    assert.equal(request.headers["mcp-method"], "tools/list");
    assert.equal(request.headers["mcp-protocol-version"], "2026-07-28");
    assert.equal(body.params._meta["io.modelcontextprotocol/protocolVersion"], "2026-07-28");
    assert.equal(body.params.cursor, undefined);
    return reply(body.id, availableTools);
  });
  const result = await probeDirectory([MCP, X402], options);
  assert.deepEqual(calls.map(({ request, body }) => body?.method ?? request.method), ["tools/list", "GET"]);
  assert.equal(result.evidence, "fixture");
  assert.equal(result.mcp[0].subjectKey, "example/tools");
  assert.equal(result.mcp[0].checkedAt, checkedAt);
  assert.deepEqual(result.mcp[0].scope, ["mcp.tools.list"]);
  assert.equal(result.mcp[0].observedProtocolVersion, null);
  assert.equal(result.mcp[0].requestedProtocolVersion, "2026-07-28");
  assert.deepEqual(result.x402[0].scope, ["x402.unpaid-get"]);
  assert.equal(result.x402[0].observedX402Version, 2);
  assert.equal(result.x402[0].observations[0].unpaid402, undefined);
  assert.equal(result.x402[0].observations[0].route, "/extract");
  const serialized = JSON.stringify(result);
  for (const value of [PRIVATE_TEXT, "209693Bc6", "inputSchema", "nextCursor", "10000"]) {
    assert.ok(!serialized.includes(value), value);
  }
});

test("legacy initialization uses the negotiated version and session and consumes a bounded SSE result", async () => {
  const session = "session-fixture-123";
  const legacy = { ...MCP, protocolVersion: "2025-11-25" };
  const { calls, options } = fixture((_url, request, body) => {
    if (body.method === "initialize") {
      assert.equal(body.params.protocolVersion, "2025-11-25");
      assert.equal(request.headers["mcp-session-id"], undefined);
      return reply(body.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: PRIVATE_TEXT, version: "1.2.3" },
      }, { "mcp-session-id": session });
    }
    assert.equal(request.headers["mcp-session-id"], session);
    assert.equal(request.headers["mcp-protocol-version"], "2025-06-18");
    if (body.method === "notifications/initialized") {
      assert.equal(body.id, undefined);
      return { status: 202, body: "" };
    }
    const harmless = JSON.stringify({ jsonrpc: "2.0", id: 9, method: "sampling/createMessage", params: { prompt: PRIVATE_TEXT } });
    return {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8" },
      body: `: keepalive\r\n\r\ndata: ${harmless}\r\n\r\nevent: message\r\ndata: ${reply(body.id, availableTools).body}\r\n\r\n`,
    };
  });
  const { mcp: [card] } = await probeDirectory([legacy], options);
  assert.deepEqual(calls.map(({ body }) => body.method), ["initialize", "notifications/initialized", "tools/list"]);
  assert.equal(card.status, "checked");
  assert.equal(card.observedProtocolVersion, "2025-06-18");
  assert.doesNotMatch(JSON.stringify(card), /session-fixture|buyer@example|sampling/);
});

test("auth, unavailable, transport errors and rejected protocols remain distinct", async () => {
  for (const [response, status, reason] of [
    [{ status: 401 }, "auth-required", "http-auth"],
    [{ status: 403, headers: { "www-authenticate": "Bearer realm=example" } }, "auth-required", "http-auth"],
    [{ status: 403 }, "protocol-refused", "response"],
    [{ status: 429 }, "unavailable", "http-unavailable"],
    [{ status: 503 }, "unavailable", "http-unavailable"],
    [{ status: 200, error: "connection", body: reply(2, availableTools).body }, "unavailable", "connection"],
    [{ status: 200, headers: { "content-type": "text/html" }, body: "<html>Login</html>" }, "protocol-refused", "tools-list"],
    [reply("2", availableTools), "protocol-refused", "tools-list"],
    [reply(2, { tools: [{ name: "lookup" }] }), "protocol-refused", "tools-list"],
    [{ ...reply(2, availableTools), truncated: true }, "protocol-refused", "tools-list"],
    [reply(2, { tools: [], nextCursor: {} }), "protocol-refused", "tools-list"],
  ]) {
    const { options } = fixture(() => response);
    const { mcp: [card] } = await probeDirectory([MCP], options);
    assert.equal(card.status, status);
    assert.equal(card.observations[0].reason, reason);
    assert.deepEqual(card.scope, []);
    assert.equal(card.observedProtocolVersion, null);
  }
});

test("a raw 402, invalid base64, incomplete schema or mismatched resource never qualifies", async () => {
  for (const response of [
    { status: 402, headers: { "x-payment-required": challenge().headers["payment-required"] } },
    { status: 402, headers: { "payment-required": "not_valid!!" } },
    { status: 402, headers: { "payment-required": challenge().headers["payment-required"] + ", duplicate" } },
    challenge(X402.url, { accepts: [] }),
    challenge(X402.url, { accepts: [{ scheme: "exact" }] }),
    challenge(X402.url, { x402Version: 1 }),
    challenge("https://elsewhere.example.com/extract"),
    challenge("https://directory.example.com/read"),
    challenge("https://directory.example.com/extract?token=private"),
  ]) {
    const { options } = fixture(() => response);
    const { x402: [card] } = await probeDirectory([X402], options);
    assert.equal(card.status, "protocol-refused");
    assert.equal(card.observations[0].reason, "challenge");
    assert.equal(card.observedX402Version, null);
  }
});

test("unsigned GET allows a bounded same-origin redirect and admits DNS again", async () => {
  let lookups = 0;
  const { options, calls } = fixture((url) => url.pathname === "/extract"
    ? { status: 302, headers: { location: "/read" } }
    : challenge(url.href), async () => {
    lookups += 1;
    return [PUBLIC_PIN];
  });
  const { x402: [card] } = await probeDirectory([X402], options);
  assert.deepEqual(calls.map(({ url }) => url), [X402.url, "https://directory.example.com/read"]);
  assert.equal(lookups, 2);
  assert.equal(card.status, "checked");
  assert.equal(card.observations[0].route, "/read");
});

test("off-origin and unsafe redirect targets are never dialed", async () => {
  for (const location of [
    "https://other.example.com/read",
    "http://directory.example.com/read",
    "https://169.254.169.254/read",
    "https://[::1]/read",
    "https://secret@directory.example.com/read",
    "https://directory.example.com:8443/read",
    "/read?token=secret",
    "file:///etc/passwd",
  ]) {
    const { options, calls } = fixture(() => ({ status: 307, headers: { location } }));
    const { x402: [card] } = await probeDirectory([X402], options);
    assert.equal(calls.length, 1, location);
    assert.equal(card.status, "protocol-refused", location);
    assert.equal(card.observations[0].reason, "redirect", location);
    assert.ok(!JSON.stringify(card).includes(location), location);
  }
});

test("redirect loops stop after three requests, and MCP redirects never replay a POST", async () => {
  const repeating = fixture(() => ({ status: 308, headers: { location: "/extract" } }));
  const { x402: [payment] } = await probeDirectory([X402], repeating.options);
  assert.equal(repeating.calls.length, 3);
  assert.equal(payment.observations[0].reason, "redirect");
  const rewriting = fixture(() => ({ status: 307, headers: { location: "/new-mcp" } }));
  const { mcp: [mcp] } = await probeDirectory([MCP], rewriting.options);
  assert.deepEqual(rewriting.calls.map(({ body }) => body.method), ["tools/list"]);
  assert.equal(mcp.observations[0].reason, "redirect");
});

test("mixed, private and rebinding DNS results are rejected before a socket can be selected", async () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::ffff:192.168.1.1", "fd00::1", "2001:db8::1"]) {
    const { options, calls } = fixture(() => assert.fail("private lookup was dialed"), async () => [PUBLIC_PIN, { address }]);
    const { x402: [card] } = await probeDirectory([X402], options);
    assert.equal(calls.length, 0, address);
    assert.equal(card.observations[0].reason, "public-address", address);
  }
  let lookups = 0;
  const { options, calls } = fixture(() => ({ status: 302, headers: { location: "/read" } }),
    async () => (++lookups === 1 ? [PUBLIC_PIN] : [{ address: "127.0.0.1" }]));
  const { x402: [card] } = await probeDirectory([X402], options);
  assert.equal(calls.length, 1);
  assert.equal(card.observations[0].reason, "public-address");
});

test("an empty DNS answer recovers on the next independent probe", async () => {
  let dns = [];
  const { options, calls } = fixture(() => challenge(), async () => dns);
  const first = await probeDirectory([X402], options);
  assert.equal(first.x402[0].status, "unavailable");
  assert.equal(calls.length, 0);
  dns = [PUBLIC_PIN];
  const second = await probeDirectory([X402], options);
  assert.equal(second.x402[0].status, "checked");
  assert.equal(calls.length, 1);
  assert.equal(first.x402[0].status, "unavailable");
});

test("the entire manifest is admitted before network work", async () => {
  const { options, calls } = fixture(() => assert.fail("invalid manifest was dialed"));
  for (const bad of [
    { ...X402, url: "https://127.1/extract" },
    { ...X402, url: "https://metadata.google.internal/read" },
    { ...X402, url: "https://other.example.com/extract" },
    { ...X402, url: `${X402.url}?token=private` },
    { ...MCP, kind: "tools/call" },
    { ...MCP, protocolVersion: "1900-01-01" },
    X402,
  ]) {
    await assert.rejects(probeDirectory([X402, bad], options));
  }
  assert.equal(calls.length, 0);
});
