import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { UNKNOWN_TOOL_NAME, guardedExchange, mcpRpcBody, probeHost, rawExchange } from "../../lib/agent-readiness/probe.js";
import { DISCOVERY_BODY_BYTES, LLMS_TXT_MEASURE_BYTES, resolveLlmsTxtBytes } from "../../lib/endpoint-diagnostic.js";
import { PublicHostError, isPrivateIp } from "../../lib/agent-readiness/ssrf.js";
import { resetRateLimits } from "../../lib/agent-readiness/rate-limit.js";
import { PUBLIC_IP, wireSockets } from "./fixtures/socket-controls.mjs";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("private, loopback, and link-local addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.20", "172.16.0.4", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fe80::1", "fd00::1"]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  assert.equal(isPrivateIp("1.1.1.1"), false);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("172.32.0.1"), false);
});

test("seeded loopback server is never contacted", async () => {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    res.end(`secret ${req.url}`);
  });
  const port = await listen(server);
  try {
    await assert.rejects(() => probeHost(`http://127.0.0.1:${port}/`), PublicHostError);
    await assert.rejects(() => probeHost("localhost"), PublicHostError);
    await assert.rejects(() => probeHost("http://169.254.169.254/latest/meta-data"), PublicHostError);
    await assert.rejects(() => probeHost("http://[::1]/"), PublicHostError);
    assert.equal(hits, 0);
  } finally {
    await close(server);
  }
});

test("DNS that resolves to a private address is refused before connect", async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits += 1;
    res.end("nope");
  });
  const port = await listen(server);
  try {
    await assert.rejects(
      () => probeHost("evil.example", {
        lookup: async () => [{ address: "10.0.0.8", family: 4 }],
        rawExchange(_url) {
          hits += 1;
          return { status: 200, headers: {}, body: "should not run" };
        },
      }),
      /not a public address/,
    );
    assert.equal(hits, 0);
    assert.equal(port > 0, true);
  } finally {
    await close(server);
  }
});

test("a redirect to a loopback address is refused and not fetched", async () => {
  const calls = [];
  await assert.rejects(
    () => guardedExchange("https://ok.example/llms.txt", {
      lookup: async (hostname) => {
        if (hostname === "ok.example") return [{ address: "1.1.1.1", family: 4 }];
        return [{ address: "127.0.0.1", family: 4 }];
      },
      rawExchange(url) {
        calls.push(String(url));
        return {
          status: 302,
          headers: { location: "http://127.0.0.1/secret" },
          body: "",
        };
      },
    }),
    /Redirect target is not a public address/,
  );
  assert.deepEqual(calls, ["https://ok.example/llms.txt"]);
});

test("the probe calls only initialize, tools/list, and the unknown tool", async () => {
  const calls = [];
  const publicLookup = async () => [{ address: "1.1.1.1", family: 4 }];
  const bundle = await probeHost("linked.example", {
    lookup: publicLookup,
    exchange: async (url, options = {}) => {
      const target = String(url);
      calls.push({ url: target, method: options.method, body: options.body || "" });
      if (options.method === "POST") {
        const message = JSON.parse(options.body);
        if (message.method === "tools/call" && message.params.name !== UNKNOWN_TOOL_NAME) {
          throw new Error(`real tool executed: ${message.params.name}`);
        }
        if (message.method === "initialize") {
          return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-11-25", serverInfo: { name: "fixture", version: "1" } } }), finalUrl: target };
        }
        if (message.method === "tools/list") {
          return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "real_tool", description: "do not call", inputSchema: { type: "object" } }] } }), finalUrl: target };
        }
        return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, error: { code: -32602, message: "Unknown tool" } }), finalUrl: target };
      }
      if (target.endsWith("/llms.txt")) {
        return { status: 200, headers: { "content-type": "text/plain" }, body: "mcp-endpoint: https://mcp.partner.example/mcp\n", finalUrl: target };
      }
      if (target === "https://linked.example/" ) {
        return { status: 200, headers: { "content-type": "text/html" }, body: "<html>ok</html>", finalUrl: target };
      }
      return { status: 404, headers: {}, body: "", finalUrl: target };
    },
  });
  const toolCalls = calls.filter((call) => call.method === "POST").map((call) => JSON.parse(call.body));
  assert.deepEqual([...new Set(toolCalls.filter((call) => call.method === "tools/call").map((call) => call.params.name))], [UNKNOWN_TOOL_NAME]);
  assert.equal(toolCalls.some((call) => call.method === "tools/call" && call.params.name === "real_tool"), false);
  assert.equal(bundle.linkedMcp?.[0]?.url, "https://mcp.partner.example/mcp");
  assert.equal(mcpRpcBody("unknown").params.name, UNKNOWN_TOOL_NAME);
  assert.throws(() => mcpRpcBody("tools/call"));
});

test("HTTP 402 keeps a bounded body and other error bodies stay empty", async () => {
  const secret = "payment-body-secret";
  const server = http.createServer((req, res) => {
    if (req.url === "/pay") {
      res.writeHead(402, { "content-type": "application/json", "set-cookie": `session=${secret}` });
      res.end(JSON.stringify({ extensions: { bazaar: { ok: true } }, secret }));
      return;
    }
    res.writeHead(req.url === "/missing" ? 404 : 503);
    res.end(secret);
  });
  const port = await listen(server);
  const wiring = wireSockets([{ address: PUBLIC_IP, server }]);
  try {
    const pay = await rawExchange(new URL(`http://pay.example:${port}/pay`), {
      address: { address: PUBLIC_IP, family: 4 },
      maxBytes: 1000,
      timeoutMs: 2000,
    });
    assert.equal(pay.status, 402);
    assert.match(pay.body, /"bazaar"/);
    assert.equal(pay.disposed, undefined);
    const missing = await rawExchange(new URL(`http://pay.example:${port}/missing`), {
      address: { address: PUBLIC_IP, family: 4 },
      timeoutMs: 2000,
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.body, "");
    assert.equal(missing.disposed, true);
    assert.equal(String(missing.body).includes(secret), false);
  } finally {
    wiring.restore();
    await close(server);
  }
});

test("response bodies are capped", async () => {
  const server = http.createServer((_req, res) => {
    res.end("x".repeat(250_000));
  });
  const port = await listen(server);
  const wiring = wireSockets([{ address: PUBLIC_IP, server }]);
  try {
    const got = await rawExchange(new URL(`http://body.example:${port}/big`), {
      address: { address: PUBLIC_IP, family: 4 },
      maxBytes: 1000,
      timeoutMs: 2000,
    });
    assert.equal(got.status, 200);
    assert.equal(got.truncated, true);
    assert.equal(got.bytes, 1000);
    assert.equal(got.headers["content-length"], "250000");
    assert.ok(got.body.length <= 1000, String(got.body.length));
  } finally {
    wiring.restore();
    await close(server);
  }
});

test("pinned lookup connects to the resolved address, not a second name", async () => {
  let hostHeader = "";
  const server = http.createServer((req, res) => {
    hostHeader = req.headers.host || "";
    res.end("pinned");
  });
  const port = await listen(server);
  const wiring = wireSockets([{ address: PUBLIC_IP, server }]);
  try {
    const got = await rawExchange(new URL(`http://example.com:${port}/pinned`), {
      address: { address: PUBLIC_IP, family: 4 },
      timeoutMs: 2000,
    });
    assert.equal(got.body, "pinned");
    assert.match(hostHeader, /example\.com/);
    assert.deepEqual(wiring.attempts.map((x) => x.address), [PUBLIC_IP]);
  } finally {
    wiring.restore();
    await close(server);
  }
});

test("a 135734 byte body is counted past the 64 KB discovery cap", async () => {
  const bytes = 135_734;
  const body = Buffer.alloc(bytes, 0x61);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain", "content-length": String(bytes) });
    res.end(body);
  });
  const port = await listen(server);
  const wiring = wireSockets([{ address: PUBLIC_IP, server }]);
  const read = (maxBytes) => rawExchange(new URL(`http://llms.example:${port}/llms.txt`), {
    address: { address: PUBLIC_IP, family: 4 },
    maxBytes,
    timeoutMs: 2000,
  });
  try {
    const capped = await read(DISCOVERY_BODY_BYTES);
    assert.equal(capped.status, 200);
    assert.equal(capped.truncated, true);
    assert.equal(capped.bytes, DISCOVERY_BODY_BYTES);
    assert.equal(Buffer.byteLength(capped.body), DISCOVERY_BODY_BYTES);
    const fromHeader = resolveLlmsTxtBytes(capped);
    assert.equal(fromHeader.bytes, bytes);
    assert.equal(fromHeader.exact, true);
    assert.equal(fromHeader.source, "content-length");

    const measured = await read(LLMS_TXT_MEASURE_BYTES);
    assert.equal(measured.truncated, undefined);
    assert.equal(measured.bytes, bytes);
    assert.equal(Buffer.byteLength(measured.body), bytes);
    const fromBody = resolveLlmsTxtBytes(measured);
    assert.equal(fromBody.bytes, bytes);
    assert.equal(fromBody.exact, true);
    assert.equal(fromBody.source, "body");
  } finally {
    wiring.restore();
    await close(server);
  }
});

test.after(() => {
  resetRateLimits();
});
