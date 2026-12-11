import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { discoveryOffers, prefersMarkdown, startGuideMarkdown, START_GUIDE_LINK } from "../lib/start-guide.js";

const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const MARKDOWN_ACCEPT = { accept: "text/markdown" };

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function request(port, { method = "GET", path = "/", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

test("Markdown requires an explicit, acceptable media range with priority over HTML", () => {
  const cases = [
    [undefined, false],
    ["", false],
    [BROWSER_ACCEPT, false],
    ["*/*", false],
    ["text/*", false],
    ["text/*, text/html;q=0", false],
    ["text/markdown", true],
    ["text/markdown, text/html;q=0.9", true],
    ["text/html, text/markdown", true],
    ["text/html, text/markdown;q=0.5", false],
    ["text/markdown;q=0, text/*;q=0.8, text/html;q=0.2", false],
    ["text/markdown;q=0.5, text/html;q=0, text/*;q=0.8", true],
    ["text/markdown;q=2, text/html", false],
    ["text/markdown; charset=iso-8859-1", false],
    ['TEXT/MARKDOWN; charset="UTF-8"; Q=0.6, text/html;q=0.4', true],
    ['text/markdown; charset=utf-8;q=0, text/markdown', false],
    ['text/plain; other="anything,text/markdown,", text/html', false],
    ["text/markdown/extra", false],
  ];
  for (const [header, expected] of cases) {
    assert.equal(prefersMarkdown(header), expected, String(header));
  }
});

test("machine offer projection follows enabled checkout and keeps both report prices distinct", () => {
  const configured = {
    STRIPE_SECRET_KEY: "fixture", SUPABASE_URL: "https://example.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture", SDS_CARE_CHECKOUT: "1",
  };
  const offers = discoveryOffers(configured);
  assert.equal(offers.find(offer => offer.id === "agent_workflow").cents, 14900);
  assert.equal(offers.find(offer => offer.id === "keep_it_working").interval, "month");
  assert.equal(offers.find(offer => offer.id === "seller_conformance_report").cents, 49000);
  assert.equal(offers.some(offer => offer.id === "agent_first_use_report"), false);
  const firstUse = discoveryOffers({ ...configured, SDS_AGENT_FIRST_USE_REPORT: "1" });
  assert.equal(firstUse.find(offer => offer.id === "agent_first_use_report").cents, 4900);
  assert.deepEqual(discoveryOffers({ SDS_PRIVATE_PREVIEW: "1" }), []);
});

test("the production app negotiates GET and HEAD without changing HTML or canonical routes", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "markdown-accept-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const oldNodeEnv = process.env.NODE_ENV;
  const oldDist = process.env.SAMEDAYDESK_CLIENT_DIST;
  process.env.NODE_ENV = "production";
  process.env.SAMEDAYDESK_CLIENT_DIST = dist;
  t.after(() => {
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldNodeEnv;
    if (oldDist === undefined) delete process.env.SAMEDAYDESK_CLIENT_DIST;
    else process.env.SAMEDAYDESK_CLIENT_DIST = oldDist;
  });

  const home = Buffer.from(`<!doctype html><html><body>${"retained homepage ".repeat(100)}</body></html>`);
  writeFileSync(join(dist, "index.html"), home);
  const { createSdsApp } = await import("../app.js");
  const { server, port } = await listen(createSdsApp({ care: null }));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const guideSource = readFileSync(new URL("../../client/public/start.md", import.meta.url), "utf8");
  const guide = Buffer.from(startGuideMarkdown(discoveryOffers(process.env, false)));
  const canonical = await request(port, { path: "/start.md", headers: { accept: "text/html" } });
  assert.equal(canonical.status, 200);
  assert.equal(canonical.headers["content-type"], "text/markdown; charset=utf-8");
  assert.deepEqual(canonical.body, guide);
  assert.ok(guide.toString().includes(guideSource.trimEnd()));
  const card = JSON.parse((await request(port, { path: "/.well-known/agent-card.json" })).body);
  for (const { name, url } of card["x-offers"]) {
    const listed = `[${name}](${url})`;
    for (const path of ["/start.md", "/llms.txt", "/skill.md"]) {
      assert.ok((await request(port, { path })).body.toString().includes(listed), path);
    }
  }

  const html = await request(port, { headers: { accept: BROWSER_ACCEPT, "accept-encoding": "gzip" } });
  assert.equal(html.status, 200);
  assert.match(html.headers["content-type"], /^text\/html\b/);
  assert.equal(html.headers.link, START_GUIDE_LINK);
  assert.match(html.headers.vary, /\bAccept\b(?!-)/i);
  assert.match(html.headers.vary, /\bAccept-Encoding\b/i);
  assert.equal(html.headers["content-encoding"], "gzip");
  assert.deepEqual(gunzipSync(html.body), home);

  const cachedHtml = await request(port, { headers: { accept: BROWSER_ACCEPT, "if-none-match": html.headers.etag } });
  assert.equal(cachedHtml.status, 304);
  assert.match(cachedHtml.headers.vary, /\bAccept\b(?!-)/i);

  const refused = await request(port, { headers: { accept: "text/markdown;q=0, text/*;q=0.8, text/html;q=0.2" } });
  assert.equal(refused.status, 200);
  assert.match(refused.headers["content-type"], /^text\/html\b/);
  assert.deepEqual(refused.body, home);

  const markdown = await request(port, { headers: { ...MARKDOWN_ACCEPT, "if-none-match": html.headers.etag } });
  assert.equal(markdown.status, 200);
  assert.equal(markdown.headers["content-type"], "text/markdown; charset=utf-8");
  assert.equal(markdown.headers["cache-control"], "no-cache");
  assert.equal(markdown.headers.link, START_GUIDE_LINK);
  assert.match(markdown.headers.vary, /\bAccept\b(?!-)/i);
  assert.deepEqual(markdown.body, guide);

  const head = await request(port, { method: "HEAD", headers: MARKDOWN_ACCEPT });
  assert.equal(head.status, 200);
  assert.equal(head.headers["content-type"], markdown.headers["content-type"]);
  assert.equal(head.headers.link, START_GUIDE_LINK);
  assert.match(head.headers.vary, /\bAccept\b(?!-)/i);
  assert.equal(Number(head.headers["content-length"]), guide.length);
  assert.equal(head.body.length, 0);

  const none = await request(port);
  assert.equal(none.status, 200);
  assert.match(none.headers["content-type"], /^text\/html\b/);
  assert.deepEqual(none.body, home);

  const www = await request(port, { path: "/?ref=agent", headers: { ...MARKDOWN_ACCEPT, host: "www.samedaydesk.com" } });
  assert.equal(www.status, 301);
  assert.equal(www.headers.location, "https://samedaydesk.com/?ref=agent");
  const alias = await request(port, { path: "/x402/seller-conformance/?ref=agent", headers: MARKDOWN_ACCEPT });
  assert.equal(alias.status, 301);
  assert.equal(alias.headers.location, "/x402/seller-conformance?ref=agent");
  const explicitHtml = await request(port, { path: "/index.html", headers: MARKDOWN_ACCEPT });
  assert.equal(explicitHtml.status, 200);
  assert.deepEqual(explicitHtml.body, home);
  const unknown = await request(port, { path: "/missing.md", headers: MARKDOWN_ACCEPT });
  assert.equal(unknown.status, 404);
  assert.equal((await request(port, { method: "POST", headers: MARKDOWN_ACCEPT })).status, 404);
});

test("the apex declaration handler serves both existing ERC-8004 identities", async (t) => {
  const { createSdsApp } = await import("../app.js");
  const { server, port } = await listen(createSdsApp({ care: null }));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const path = "/.well-known/agent-registration.json";
  const probe = (method, target = path) => request(port, {
    method, path: target, headers: { "X-Pilot-QA": "1", accept: "application/json" },
  });
  const get = await probe("GET");
  assert.equal(get.status, 200);
  assert.equal(get.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(get.headers["access-control-allow-origin"], "*");
  const registration = JSON.parse(get.body);
  assert.equal(registration.type, "https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
  assert.equal(registration.x402Support, true);
  assert.equal(registration.contact, "contact@samedaydesk.com");
  assert.deepEqual(registration.registrations, [
    {
      agentId: "597bPBEpu6ebAtzrWKeckgVYovBcfLfCML6iwhrj1j3g",
      agentRegistry: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:8oo4dC4JvBLwy5tGgiH3WwK4B9PWxL9Z4XjA2jzkQMbQ",
    },
    {
      agentId: 60634,
      agentRegistry: "eip155:8453:0x8004a169fb4a3325136eb29fa0ceb6d2e539a432",
    },
  ]);
  assert.equal(registration.registrations.length, 2);
  const endpoints = Object.fromEntries(registration.services.map(({ name, endpoint }) => [name, endpoint]));
  assert.equal(endpoints["MCP server card"], "https://samedaydesk.com/mcp/server-card");
  assert.equal(endpoints["AI catalog"], "https://samedaydesk.com/.well-known/ai-catalog.json");
  assert.equal(endpoints.OpenAPI, "https://samedaydesk.com/openapi.json");
  assert.equal(endpoints["Wire repair"], "https://samedaydesk.com/discovery/wire-repair-catalog.json");
  assert.equal(endpoints.MCP, "https://samedaydesk.com/mcp");
  assert.equal(endpoints.A2A, "https://agents.samedaydesk.com/.well-known/agent-card.json");
  assert.equal(endpoints.x402, "https://agents.samedaydesk.com/.well-known/x402");
  assert.equal(endpoints.MPP, "https://agents.samedaydesk.com/mpp-openapi.json");
  const head = await probe("HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers["content-length"], get.headers["content-length"]);
  assert.equal(head.body.length, 0);
  const preflight = await probe("OPTIONS");
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers["access-control-allow-methods"], "GET, HEAD, OPTIONS");
  assert.equal((await probe("GET", path + ".missing")).status, 404);
  assert.deepEqual((await probe("GET")).body, get.body);
});
