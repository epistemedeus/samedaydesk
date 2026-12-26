import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { receiveDirectoryRepresentations } from "./directory-representations.mjs";

const site = "https://samedaydesk.com";
const [packet, phase, transport = site] = process.argv.slice(2);
assert.ok(packet && ["before", "after"].includes(phase),
  "Usage: node s3-representations.mjs PACKET_DIR before|after [loopback-test-url]");
if (transport !== site) assert.match(transport, /^http:\/\/127\.0\.0\.1:\d+$/);
const json = async name => JSON.parse(await readFile(resolve(packet, name), "utf8"));
const identityFile = phase === "before" ? "S3-PREIMAGE-SOURCE.json" : "S3-INSTALLED-SOURCE.json";
const identity = await json(identityFile).catch(error => {
  if (error.code !== "ENOENT") throw error;
  throw new Error(`Missing ${identityFile}. Stage the completed deployment receipt in the packet directory before running ${phase}.`);
});
const manifest = await json("S3-INVENTORY.json");
const baseline = phase === "after" ? await json("S3-PREIMAGE-HTTP.json") : null;
assert.match(identity.source, /^[a-f0-9]{40}$/);
assert.match(identity.tree, /^[a-f0-9]{40}$/);
if (transport === site) {
  assert.equal(identity.state, "completed");
  assert.match(identity.operation, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
}
if (phase === "after") {
  assert.equal(identity.source, manifest.source, "Installed source must match the release inventory");
  assert.equal(identity.tree, manifest.tree, "Installed tree must match the release inventory");
  assert.equal(new URL(baseline.target).origin === site, transport === site,
    "Use a preimage from the same public or loopback receiving scope");
}
const sha256 = body => createHash("sha256").update(body).digest("hex");
const HTML = "text/html";
const MD = "text/markdown";
const hashes = [];

const request = (path, { method = "GET", headers } = {}) => fetch(new URL(path, transport), {
  method, redirect: "manual", headers, signal: AbortSignal.timeout(20_000),
});

async function get(path, accept, method = "GET", encoding) {
  const response = await request(path, { method, headers: { accept, ...(encoding ? { "accept-encoding": encoding } : {}) } });
  const body = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status, body, sha256: sha256(body), bytes: body.length,
    type: response.headers.get("content-type")?.split(";")[0],
    length: response.headers.get("content-length"), encoding: response.headers.get("content-encoding"),
    link: response.headers.get("link"),
    vary: response.headers.get("vary"), cacheControl: response.headers.get("cache-control"),
    robots: response.headers.get("x-robots-tag"), referrer: response.headers.get("referrer-policy"),
  };
}

function canonicalHtml(row, path) {
  assert.equal(row.status, 200, path);
  assert.equal(row.type, HTML, path);
  const tags = row.body.toString("utf8").match(/<link\b[^>]*>/gi) ?? [];
  const canonical = tags.find(tag => /\brel=["']canonical["']/i.test(tag));
  assert.equal(canonical?.match(/\bhref=["']([^"']+)["']/i)?.[1], site + path);
}

function htmlWithoutModuleFingerprints(body) {
  return sha256(body.toString("utf8").replace(
    /(<(?:script\b[^>]*\btype="module"[^>]*\bsrc|link\b[^>]*\brel="modulepreload"[^>]*\bhref)="\/assets\/[\w.-]+-)[\w-]{8}(\.js"[^>]*>)/g,
    "$1[build]$2",
  ));
}

function canonicalMarkdownHeaders(row, item) {
  assert.equal(row.status, 200, item.path);
  assert.equal(row.type, MD, item.path);
  assert.equal(row.link, `<${site}${item.path}>; rel="canonical"`);
  assert.match(row.vary, /\bAccept\b/i);
  assert.match(row.cacheControl, /\bno-store\b/);
}

function canonicalMarkdown(row, item) {
  canonicalMarkdownHeaders(row, item);
  assert.equal(row.sha256, item.markdownSha256, item.path);
}

for (const item of manifest.pages) {
  const path = item.path;
  if (phase === "before") {
    const [html, markdown] = await Promise.all([get(path, HTML), get(path, MD)]);
    canonicalHtml(html, path);
    assert.equal(markdown.status, 200, path);
    assert.ok([HTML, MD].includes(markdown.type), "Unexpected preimage representation");
    hashes.push({ path, htmlSha256: html.sha256, htmlWithoutModuleFingerprints: htmlWithoutModuleFingerprints(html.body),
      markdownType: markdown.type, markdownSha256: markdown.sha256 });
    continue;
  }
  const prior = baseline.pages.find(row => row.path === path);
  assert.ok(prior, `Missing preimage for ${path}`);
  const first = await get(path, MD);
  const html = await get(path, HTML);
  const repeatedHtml = await get(path, HTML);
  const repeatedMarkdown = await get(path, MD);
  canonicalMarkdown(first, item);
  canonicalMarkdown(repeatedMarkdown, item);
  for (const row of [html, repeatedHtml]) {
    canonicalHtml(row, path);
    assert.match(row.vary, /\bAccept\b/i);
    assert.match(row.cacheControl, /\bno-store\b/);
    if (manifest.privateBundleRefresh && item.sourceKind === "sealed first-render HTML") {
      assert.equal(htmlWithoutModuleFingerprints(row.body), prior.htmlWithoutModuleFingerprints,
        `Ordinary HTML changed beyond module fingerprints at ${path}`);
      if (transport !== site) assert.equal(row.sha256, item.htmlSha256, `Managed first render at ${path}`);
    } else {
      assert.equal(row.sha256, prior.htmlSha256, `Ordinary HTML changed at ${path}`);
    }
  }
  assert.equal(repeatedHtml.sha256, html.sha256, `Warmed ordinary HTML changed at ${path}`);
  hashes.push({ path, htmlSha256: html.sha256, htmlWithoutModuleFingerprints: htmlWithoutModuleFingerprints(html.body),
    markdownType: MD, markdownSha256: first.sha256,
    changed: prior.markdownType !== MD || prior.markdownSha256 !== first.sha256 });
}

const baseResult = { at: new Date().toISOString(), target: transport, phase, source: identity.source,
  tree: identity.tree, operation: identity.operation ?? null, pages: hashes };
if (phase === "before") {
  console.log(JSON.stringify(baseResult, null, 2));
} else {
  const focus = manifest.pages.find(page => page.path === "/guides/get-cited-by-ai-search.html");
  for (const query of ["?googsrc=ai-uk", "?googsrc=ai"]) canonicalMarkdown(await get(focus.path + query, MD), focus);
  const heads = [];
  for (const encoding of [undefined, "identity"]) {
    const head = await get(focus.path, MD, "HEAD", encoding);
    canonicalMarkdownHeaders(head, focus);
    assert.equal(head.bytes, 0);
    if (encoding === "identity") assert.ok(!head.encoding || head.encoding === "identity");
    if (head.length !== null) {
      assert.match(head.length, /^[1-9]\d*$/);
      if (!head.encoding || head.encoding === "identity") assert.equal(Number(head.length), focus.markdownBytes);
    }
    heads.push({ encoding: head.encoding, contentLength: head.length, receivedBodyBytes: head.bytes });
  }
  assert.equal((await get(focus.path, "*/*")).type, HTML);
  assert.equal((await get("/guides/unknown-plan33.html", MD)).status, 404);
  const privateBuy = await get("/care/buy?offer=machine_payment_route", MD);
  assert.equal(privateBuy.type, HTML);
  assert.match(privateBuy.robots, /noindex/);
  assert.match(privateBuy.cacheControl, /no-store/);
  assert.equal(privateBuy.referrer, "no-referrer");

  const [agent, server, registry, alias, offer] = await Promise.all([
    get("/.well-known/agent-card.json", "application/json"),
    get("/.well-known/mcp/server-card.json", "application/mcp-server-card+json"),
    get("/.well-known/mcp/server.json", "application/json"), get("/server.json", "application/json"),
    get("/api/checkout/offers/agent_first_use_report", "application/json"),
  ]);
  assert.ok([agent, server, registry, alias, offer].every(row => row.status === 200));
  assert.equal(agent.type, "application/json");
  const card = JSON.parse(agent.body);
  assert.deepEqual(card.supportedInterfaces, [manifest.gatewayInterface]);
  assert.ok(card["x-mcp-skills"].some(tool => tool.id === "check_ai_readiness"));
  assert.equal(server.type, "application/mcp-server-card+json");
  assert.equal(server.sha256, manifest.mcpServerCardSha256);
  assert.equal(registry.sha256, manifest.registrySha256);
  assert.equal(alias.sha256, manifest.registrySha256);
  const status = JSON.parse(offer.body);
  assert.equal(status.cents, 4900);
  assert.equal(status.status, "available");
  assert.ok(Array.isArray(status.methods) && status.methods[0] === "card");
  assert.ok(status.methods.every(method => method === "card" || method === "base_usdc"));
  assert.equal(new Set(status.methods).size, status.methods.length);
  const directory = manifest.directory ? await receiveDirectoryRepresentations(request, manifest.directory) : undefined;
  console.log(JSON.stringify({ ...baseResult, changedCanonicalUrls: hashes.filter(row => row.changed).map(row => site + row.path),
    cards: { agent: agent.sha256, server: server.sha256, registry: registry.sha256 },
    heads, directory,
    verified: transport === site ? "public-http" : "loopback-http" }, null, 2));
}
