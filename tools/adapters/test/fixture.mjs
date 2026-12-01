import assert from "node:assert/strict";

export const protocolVersion = "2025-11-25";
export const extractionTarget = "https://example.com/a?name=A+B&lang=日本語";
export const challenge = {
  x402Version: 2,
  resource: { url: "https://agents.samedaydesk.com/extract", description: "Extract a page" },
  accepts: [{
    scheme: "exact", network: "eip155:8453", amount: "5000",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo: "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee",
    maxTimeoutSeconds: 60,
  }],
};
export const paymentRequiredHeader = Buffer.from(JSON.stringify(challenge)).toString("base64");
export const merchantPage = {
  x402Version: 2, payTo: challenge.accepts[0].payTo,
  resources: [], pagination: { limit: 20, offset: 0, total: 0 },
};

export function fixtureFetch() {
  const requests = [];
  const fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const captured = { method: request.method, url, headers: request.headers };
    requests.push(captured);
    for (const field of ["authorization", "cookie", "payment-signature", "x-payment"]) {
      assert.equal(request.headers.has(field), false, field);
    }
    assert.equal(request.redirect, "error");

    if (url.href === "https://samedaydesk.com/mcp") {
      if (request.method === "GET") {
        assert.equal(request.headers.get("accept"), "text/event-stream");
        assert.equal(request.headers.get("mcp-protocol-version"), protocolVersion);
        return new Response("SameDayDesk MCP fixture banner");
      }
      assert.equal(request.method, "POST");
      const { id, method, params } = await request.json();
      captured.rpc = { id, method, params };
      assert.match(request.headers.get("accept"), /application\/json.*text\/event-stream/);
      if (method === "initialize") {
        return Response.json({
          jsonrpc: "2.0", id, result: {
            protocolVersion, serverInfo: { name: "fixture", version: "1" },
            capabilities: { tools: {} },
          },
        });
      }
      assert.equal(request.headers.get("mcp-protocol-version"), protocolVersion);
      if (method === "notifications/initialized") return new Response(null, { status: 202 });
      assert.equal(method, "tools/call");
      assert.ok(["check_ai_readiness", "check_agent_readiness"].includes(params.name));
      return Response.json({ jsonrpc: "2.0", id, result: {
        content: [{ type: "text", text: "Fixture readiness review" }],
      } });
    }

    assert.equal(request.method, "GET");
    if (url.origin === "https://agents.samedaydesk.com" && url.pathname === "/extract") {
      return new Response("fixture", { status: 402, headers: { "payment-required": paymentRequiredHeader } });
    }
    assert.equal(url.origin + url.pathname, "https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant");
    assert.equal(url.searchParams.get("payTo"), challenge.accepts[0].payTo);
    return Response.json(merchantPage);
  };
  return { requests, fetch };
}
