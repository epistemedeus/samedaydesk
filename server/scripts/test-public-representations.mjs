import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { checkBothOrderMarkdownNegotiation } from "../../tools/protocol-conformance/shared/pilot-live-health-check.mjs";
import {
  validateA2aAgentCard, validateCrossArtifactConsistency, validateMcpServerCard, validateMcpServerJson,
} from "../../tools/protocol-conformance/shared/validators.mjs";
import { publicMarkdownFiles } from "../lib/negotiated-public-pages.js";

const site = "https://samedaydesk.com";
const dist = fileURLToPath(new URL("../../client/dist/", import.meta.url));
const guide = "/guides/get-cited-by-ai-search.html";
const report = "/first-use-report";
const html = "text/html";
const markdown = "text/markdown";

async function mounted(t) {
  process.env.NODE_ENV = "production";
  const { createSdsApp } = await import("../app.js");
  const server = await new Promise(resolve => {
    const listener = createSdsApp({ care: null }).listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return (route, accept, options = {}) => fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    redirect: "manual", ...options, headers: { ...(accept && { accept }), ...options.headers },
  });
}

test("mounted canonical guide and offer pages retain HTML bytes and negotiate Markdown in both orders", async t => {
  const get = await mounted(t);
  const files = publicMarkdownFiles(dist);
  for (const route of [guide, report, "/for-agents", "/x402", "/x402/seller-conformance"]) {
    const expectedHtml = await readFile(files.get(route).file, "utf8");
    let expectedMarkdown;
    for (const accept of [markdown, html, html, markdown]) {
      const response = await get(route, accept);
      assert.equal(response.status, 200, route);
      assert.equal(response.headers.get("content-type").split(";")[0], accept);
      assert.match(response.headers.get("vary"), /\bAccept\b/);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      const body = await response.text();
      if (accept === html) {
        assert.equal(body, expectedHtml, route);
      } else {
        assert.equal(response.headers.get("link"), `<${site}${route}>; rel="canonical"`);
        assert.match(body, /^# /m);
        assert.doesNotMatch(body, /<script|<form/);
        expectedMarkdown ??= body;
        assert.equal(body, expectedMarkdown);
      }
    }
    if (route === "/x402") {
      assert.match(expectedMarkdown, /Either call costs 0\.05 USDC on Base\./);
      assert.match(expectedMarkdown, /GET \/extract\?url=[^\n]*\n[^\n]*PAYMENT-REQUIRED`\s*0\.05 USDC on Base/);
      assert.match(expectedMarkdown, /^- `extract`\s*0\.05 USDC$/m);
      assert.match(expectedMarkdown, /^- `read`\s*0\.05 USDC$/m);
      assert.match(expectedMarkdown, /^- `payment_offer_preflight`\s*0\.005 USDC$/m);
      assert.match(expectedMarkdown, /^- `settlement_proof`\s*0\.005 USDC$/m);
    }
    if (route === guide) {
      assert.match(expectedMarkdown, /https:\/\/samedaydesk\.com\/tools\/ai-readiness/);
      assert.match(expectedMarkdown, /https:\/\/samedaydesk\.com\/\)/);
    }
    if (route === report) {
      assert.match(expectedMarkdown, /\/first-use-report#request|\/#task/);
      assert.match(expectedMarkdown, /Request the 49 USD report|49 USD/);
      assert.doesNotMatch(expectedMarkdown, /\/checkout\?offer=agent_first_use_report/);
      assert.doesNotMatch(expectedMarkdown, /Report checkout is unavailable/);
      assert.match(expectedMarkdown, /49 USD/);
    }
  }
});

test("canonical selectors keep defaults, source parameters and transaction boundaries", async t => {
  const get = await mounted(t);
  const plainMarkdown = await (await get(guide, markdown)).text();
  const legacyGuide = "/guides/generative-engine-optimization-checklist-2026.html";
  assert.match(await (await get(legacyGuide, html)).text(), /buy\.stripe\.com/);
  const legacyProjection = await (await get(legacyGuide, markdown)).text();
  assert.doesNotMatch(legacyProjection, /buy\.stripe\.com|Do it yourself \(9 USD\)|Prove it \(199 USD\)/);
  assert.match(legacyProjection, /https:\/\/samedaydesk\.com\/tools\/ai-readiness/);
  for (const query of ["", "?googsrc=ai-uk", "?googsrc=ai", "?utm_source=owner-qa-search&googsrc=ai-uk"]) {
    const response = await get(guide + query, markdown);
    assert.equal(response.headers.get("link"), `<${site}${guide}>; rel="canonical"`);
    assert.equal(await response.text(), plainMarkdown);
  }
  for (const accept of [null, "*/*", "text/html;q=1,text/markdown;q=0.4", "text/markdown;q=0,text/*"]) {
    const response = await get(guide, accept);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    await response.arrayBuffer();
  }
  const specific = await get(guide, "text/html;q=0.5,text/markdown;q=1", { method: "HEAD" });
  assert.match(specific.headers.get("content-type"), /^text\/markdown/);
  assert.equal(Number(specific.headers.get("content-length")), Buffer.byteLength(plainMarkdown));
  assert.equal(await specific.text(), "");
  const selectState = await get("/x402/seller-conformance?resolved=gentech", markdown);
  assert.match(selectState.headers.get("content-type"), /^text\/html/);
  assert.equal((await get("/guides/missing.html", markdown)).status, 404);
  const alias = await get("/guides/how-to-get-cited-by-ai-search-2026.html?utm_source=owner-qa-search", markdown);
  assert.equal(alias.status, 301);
  assert.equal(alias.headers.get("location"), guide + "?utm_source=owner-qa-search");

  const buy = await get("/care/buy?offer=machine_payment_route", markdown);
  assert.match(buy.headers.get("content-type"), /^text\/html/);
  assert.match(buy.headers.get("x-robots-tag"), /noindex/);
  assert.equal(buy.headers.get("cache-control"), "no-store");
  assert.equal(buy.headers.get("referrer-policy"), "no-referrer");
  assert.match(await buy.text(), /499 USD/);
  const offer = await (await get("/api/checkout/offers/agent_first_use_report", "application/json")).json();
  assert.deepEqual({ status: offer.status, cents: offer.cents, methods: offer.methods },
    { status: "unavailable", cents: 4900, methods: [] });
});

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const unavailableOffer = { status: "unavailable", cents: 4900, methods: [] };
const availableCardOffer = { status: "available", cents: 4900, methods: ["card"] };
const availableMixedOffer = { status: "available", cents: 4900, methods: ["card", "base_usdc"] };

async function mountedOffer(extraEnv = {}) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", `
    process.env.NODE_ENV = "production";
    const { createSdsApp } = await import("./server/app.js");
    const server = createSdsApp({ care: null }).listen(0, "127.0.0.1", async () => {
      const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/checkout/offers/agent_first_use_report", {
        headers: { accept: "application/json" },
      });
      const body = await response.json();
      process.stdout.write(JSON.stringify({
        http: response.status,
        cache: response.headers.get("cache-control"),
        offer: { status: body.status, cents: body.cents, methods: body.methods },
      }));
      server.closeAllConnections();
      server.close();
    });
  `], {
    cwd: repoRoot,
    env: { PATH: process.env.PATH, NODE_ENV: "production", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-2000); });
  const [code] = await once(child, "exit");
  assert.equal(code, 0, stderr);
  return JSON.parse(stdout);
}

test("mounted first-use offer stays unavailable without payment capability and recovers with fixture keys", async () => {
  const defaults = await mountedOffer();
  assert.equal(defaults.http, 200);
  assert.equal(defaults.cache, "no-store");
  assert.deepEqual(defaults.offer, unavailableOffer);

  const capabilityAbsent = await mountedOffer({ SDS_AGENT_FIRST_USE_REPORT: "1" });
  assert.deepEqual(capabilityAbsent.offer, unavailableOffer);

  const explicitOff = await mountedOffer({
    SDS_AGENT_FIRST_USE_REPORT: "0",
    STRIPE_SECRET_KEY: "sk_test_fixture_not_a_real_key",
  });
  assert.deepEqual(explicitOff.offer, unavailableOffer);

  const recovered = await mountedOffer({
    STRIPE_SECRET_KEY: "sk_test_fixture_not_a_real_key",
  });
  assert.equal(recovered.http, 200);
  assert.equal(recovered.cache, "no-store");
  assert.deepEqual(recovered.offer, availableCardOffer);

  const recoveredExplicitOn = await mountedOffer({
    SDS_AGENT_FIRST_USE_REPORT: "1",
    STRIPE_SECRET_KEY: "sk_test_fixture_not_a_real_key",
  });
  assert.deepEqual(recoveredExplicitOn.offer, availableCardOffer);

  const mixedRails = await mountedOffer({
    STRIPE_SECRET_KEY: "sk_test_fixture_not_a_real_key",
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
    SDS_ORDER_USDC: "1",
    SDS_AGENT_FIRST_USE_REPORT_USDC: "1",
    ORDER_PAYMENTS_SDS_TOKEN: "fixture-only".repeat(4),
  });
  assert.deepEqual(mixedRails.offer, availableMixedOffer);

  const lostActivation = await mountedOffer({
    SDS_AGENT_FIRST_USE_REPORT: "0",
    STRIPE_SECRET_KEY: "sk_test_fixture_not_a_real_key",
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
    SDS_ORDER_USDC: "1",
    SDS_AGENT_FIRST_USE_REPORT_USDC: "1",
    ORDER_PAYMENTS_SDS_TOKEN: "fixture-only".repeat(4),
  });
  assert.deepEqual(lostActivation.offer, unavailableOffer);
});

test("mounted cards separate the gateway's A2A v1 binding and the apex MCP contract", async t => {
  const get = await mounted(t);
  const agent = await get("/.well-known/agent-card.json", "application/json");
  assert.equal(agent.status, 200);
  const card = await agent.json();
  assert.deepEqual(card.provider, { organization: "SameDayDesk", url: site });
  assert.deepEqual(card.supportedInterfaces, [{
    url: "https://agents.samedaydesk.com/a2a", protocolBinding: "HTTP+JSON", protocolVersion: "1.0",
  }]);
  assert.equal(card.protocolVersion, undefined);
  assert.equal(card.url, undefined);
  assert.deepEqual(card.skills.map(skill => skill.id), ["discover-x402-paid-actions"]);
  assert.ok(card["x-mcp-skills"].some(tool => tool.id === "check_ai_readiness"));
  const response = await get("/.well-known/mcp/server-card.json", "application/mcp-server-card+json");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/mcp-server-card\+json/);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const serverCard = await response.json();
  const remote = serverCard.remotes[0];
  assert.equal(remote.type, "streamable-http");
  assert.equal(remote.url, site + "/mcp");
  const initialized = await get("/mcp", "application/json", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: remote.supportedProtocolVersions[0] } }),
  });
  const { result } = await initialized.json();
  assert.equal(result.serverInfo.name, serverCard.name);
  assert.equal(result.serverInfo.version, serverCard.version);
  assert.equal(result.protocolVersion, remote.supportedProtocolVersions[0]);
  const registryBytes = await readFile(new URL("../../server.json", import.meta.url), "utf8");
  for (const route of ["/server.json", "/.well-known/mcp/server.json"]) {
    const registry = await get(route, "application/json");
    assert.equal(registry.status, 200);
    assert.equal(await registry.text(), registryBytes);
  }
});

test("shared NF-1 validates the mounted Accept orders on guide and offer routes", async t => {
  const get = await mounted(t);
  for (const route of [guide, report]) {
    const result = await checkBothOrderMarkdownNegotiation(site, route, { id: "samedaydesk" }, {
      fetchImpl: (url, { headers, signal }) => get(new URL(url).pathname, null, { headers, signal }),
    });
    assert.deepEqual(result.errors, [], route);
    assert.equal(result.steps.length, 6);
    assert.ok(result.ok);
  }
});

test("shared NF-2 checks served A2A and MCP documents and distinguishes schema from brand policy", async t => {
  const get = await mounted(t);
  const options = { site: "samedaydesk" };
  const documents = await Promise.all([
    ["/.well-known/agent-card.json", "application/json", validateA2aAgentCard],
    ["/.well-known/mcp/server-card.json", "application/mcp-server-card+json", validateMcpServerCard],
    ["/.well-known/mcp/server.json", "application/json", validateMcpServerJson],
  ].map(async ([route, accept, validate]) => {
    const response = await get(route, accept);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get("content-type").split(";")[0], accept, route);
    const raw = await response.text();
    const check = validate(raw, options);
    assert.deepEqual(check.errors, [], route);
    assert.equal(check.brandPolicyOk, true, route);
    return { raw, check };
  }));
  const [agentCard, serverCard, serverJson] = documents;
  const parity = validateCrossArtifactConsistency({
    serverJsonResult: serverJson.check, serverCardResult: serverCard.check, agentCardResult: agentCard.check,
  });
  assert.deepEqual(parity.errors, []);
  const legalOperator = JSON.parse(agentCard.raw);
  legalOperator.provider.organization = "Neomorphic LLC";
  const old = validateA2aAgentCard(legalOperator, options);
  assert.equal(old.schemaOk, true);
  assert.equal(old.brandPolicyOk, false);
  assert.equal(old.ok, false);
  assert.equal(validateA2aAgentCard(agentCard.raw, options).ok, true);
});

test("the shared validators match the selected source digests", async () => {
  const base = new URL("../../tools/protocol-conformance/shared/", import.meta.url);
  const source = JSON.parse(await readFile(new URL("SOURCE.json", base), "utf8"));
  assert.deepEqual(Object.keys(source.files).sort(), ["jcs-jws.mjs", "pilot-live-health-check.mjs", "validators.mjs"]);
  for (const [file, { sha256 }] of Object.entries(source.files)) {
    assert.equal(createHash("sha256").update(await readFile(new URL(file, base))).digest("hex"), sha256, file);
  }
});
