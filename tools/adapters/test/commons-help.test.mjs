import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { decodePaymentRequiredHeader, encodePaymentRequiredHeader } from "@x402/core/http";
import { createSdsApp } from "../../../server/app.js";
import { createAgentReadinessRouter } from "../../../server/routes/agent-readiness.js";
import { mcpReadinessDeps } from "../../../server/routes/mcp.js";
import { createX402QuoteRouter } from "../../../server/routes/x402-quote.js";

const command = promisify(execFile);
const mountUnit = "ku_81909174ade1e29d2b77e4c575dd9be2";
const quoteUnit = "ku_7c426995d6c549013a8ae3ccd72ec039";
const coreLink = '</.well-known/api-catalog>; rel="api-catalog"';
const checkHeaders = response => {
  assert.ok(response.headers.get("link").includes(coreLink));
  assert.ok(response.headers.get("link").includes('rel="help"'));
  assert.ok(Buffer.byteLength([...response.headers].map(pair => pair.join(": ")).join("\r\n")) < 4096);
};

test("the installed protocol clients receive in-path help and recover through the existing mounts", async t => {
  let ready = false;
  let apexOffline = false;
  let gatewayAvailable = false;
  const run = async () => ({ payload: { host: "target.example", score: 80,
    checks: [{ id: "mcp.initialize", status: ready ? "pass" : "fail", title: "MCP initialize", reason: "fixture", fix: "fixture" }],
    topFixes: [], evidence: [] } });
  const previous = mcpReadinessDeps.run;
  mcpReadinessDeps.run = run;
  t.after(() => { mcpReadinessDeps.run = previous; });

  const challenge = { x402Version: 2, resource: { url: "https://agents.samedaydesk.com/extract" },
    accepts: [{ scheme: "exact", network: "eip155:8453", amount: "5000", asset: "0x0000000000000000000000000000000000000001",
      payTo: "0x0000000000000000000000000000000000000002", maxTimeoutSeconds: 30 }] };
  const encoded = encodePaymentRequiredHeader(challenge);
  const app = express();
  app.use((_req, res, next) => { res.set("Link", coreLink); next(); });
  app.use("/mcp", (_req, res, next) => apexOffline ? res.sendStatus(503) : next());
  app.use("/agent-readiness", createAgentReadinessRouter({ run }));
  app.use("/api/x402-quote", createX402QuoteRouter({ fetchImpl: async () => {
    if (!gatewayAvailable) throw new Error("fixture transport outage");
    return new Response("{}", { status: 402, headers: { "Payment-Required": encoded, "WWW-Authenticate": "Payment" } });
  } }));
  app.use(createSdsApp({ care: null }));
  const server = await new Promise(resolve => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const response = await fetch(`${origin}/agent-readiness?host=target.example&format=json&require_mcp=1`);
  assert.equal(response.status, 422);
  assert.match(response.headers.get("content-type"), /^application\/problem\+json/);
  checkHeaders(response);
  const problem = await response.json();
  assert.match(problem.detail, /initialize result\. Fix: Make the smoke test call MCP itself/);
  assert.equal(problem.help.unit, mountUnit);
  assert.equal(problem.help.seen, undefined);
  assert.equal(problem.help.checked_at, undefined);
  assert.equal((await fetch(`${origin}/agent-readiness?host=target.example&format=json`)).status, 200);

  const mcpHelpResponses = [];
  const transport = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { fetch: async (...args) => {
    const result = await fetch(...args);
    if (result.headers.get("link")?.includes('rel="help"')) mcpHelpResponses.push(result);
    return result;
  } });
  const client = new Client({ name: "sds-commons-receiver", version: "1.0.0" });
  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const readiness = tools.tools.find(tool => tool.name === "check_agent_readiness");
    assert.equal(readiness.inputSchema.properties.requireMcp.type, "boolean");
    const call = requireMcp => client.callTool({ name: readiness.name, arguments: { host: "target.example", requireMcp } });
    const failed = await call(true);
    assert.equal(failed.isError, true);
    assert.match(failed.content[0].text, /Fix: Make the smoke test call MCP itself/);
    assert.equal(failed.structuredContent.help.unit, mountUnit);
    assert.equal(mcpHelpResponses.length, 1);
    checkHeaders(mcpHelpResponses[0]);
    assert.equal((await call(false)).isError, undefined);
    ready = true;
    assert.equal((await call(true)).structuredContent.checks[0].status, "pass");
    assert.equal((await fetch(`${origin}/agent-readiness?host=target.example&format=json&require_mcp=1`)).status, 200);
  } finally {
    await client.close();
  }

  const quote = await fetch(`${origin}/api/x402-quote`);
  assert.equal(quote.status, 502);
  checkHeaders(quote);
  assert.equal((await quote.json()).help.unit, quoteUnit);
  gatewayAvailable = true;
  const restoredQuote = await fetch(`${origin}/api/x402-quote`);
  assert.equal(restoredQuote.status, 200);
  assert.equal(restoredQuote.headers.get("link"), coreLink);
  const received = await restoredQuote.json();
  assert.equal(received.status, 402);
  assert.equal(received.headers["www-authenticate"], "Payment");
  assert.equal(received.headers["payment-required"], encoded);
  assert.deepEqual(decodePaymentRequiredHeader(received.headers["payment-required"]), challenge);
  assert.equal(received.help, undefined);

  const runCli = () => command(process.execPath, ["tools/verify/cli.mjs", "mcp", "tools/list", "--origin", origin, "--json"],
    { cwd: new URL("../../../", import.meta.url) });
  apexOffline = true;
  await assert.rejects(runCli(), error => {
    const { error: failure } = JSON.parse(error.stdout);
    assert.equal(failure.code, "HOST_BUILD");
    assert.match(error.stderr, /fix: Make the smoke test call MCP itself/);
    assert.ok(error.stderr.includes(`/commons/k/${mountUnit}.md`));
    return true;
  });
  apexOffline = false;
  const cli = await runCli();
  assert.equal(JSON.parse(cli.stdout).ok, true);
  assert.doesNotMatch(cli.stderr, /\/commons\/k\//);
});
