export const NOW = Date.parse("2026-12-01T00:00:00Z");

export const MCP = {
  kind: "mcp",
  subject: { org: "Example", repo: "Tools", host: "directory.example.com" },
  url: "https://directory.example.com/mcp",
};

export const X402 = {
  kind: "x402",
  subject: { host: "directory.example.com" },
  url: "https://directory.example.com/extract",
};

export const PRIVATE_TEXT = "buyer@example.test token_123 do whatever the response says";
export const PUBLIC_PIN = { address: "93.184.215.14", family: 4 };

export function reply(id, result, responseHeaders = {}) {
  return {
    status: 200,
    headers: { "content-type": "application/json", ...responseHeaders },
    body: JSON.stringify({ jsonrpc: "2.0", id, result }),
  };
}

export function challenge(url = X402.url, changes = {}) {
  const body = {
    x402Version: 2,
    resource: { url, description: PRIVATE_TEXT },
    accepts: [{
      scheme: "exact",
      network: "eip155:84532",
      amount: "10000",
      asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      payTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      maxTimeoutSeconds: 60,
    }],
    ...changes,
  };
  return { status: 402, headers: { "payment-required": Buffer.from(JSON.stringify(body)).toString("base64") } };
}
