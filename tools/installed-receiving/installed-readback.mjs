import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { MAX_PNG_BYTES, REPORT_IMAGE_PATH, qualifyReportImage, sha256, verifyInstalledImage, verifyPublicReportImage } from "./report-image.mjs";

const [packet, testTransport, ...extra] = process.argv.slice(2);
assert.ok(packet && extra.length === 0, "Usage: node installed-readback.mjs PACKET_DIR [loopback-test-url]");
const json = async file => JSON.parse(await readFile(resolve(packet, file), "utf8"));
const [qualification, control, imageContract, installed, sealedImage] = await Promise.all([
  json("QUALIFICATION.json"), json("NEEDS-CONTROLLER.json"), json("REPORT-IMAGE.json"),
  json("INSTALLED-SOURCE.json"), readFile(resolve(packet, "SEALED-REPORT.png")),
]);
assert.equal(control.source, qualification.source);
assert.equal(control.tree, qualification.tree);
assert.deepEqual(imageContract, qualifyReportImage(qualification, sealedImage, sealedImage), "Qualified image producer readback");
verifyInstalledImage(imageContract, installed);
const base = "https://samedaydesk.com";
const transport = testTransport || base;
if (transport !== base) {
  assert.match(transport, /^http:\/\/127\.0\.0\.1:\d+$/, "The optional test target must be loopback");
}
const request = (path, options = {}) => fetch(new URL(path, transport), {
  redirect: "manual",
  signal: AbortSignal.timeout(30_000),
  ...options,
  headers: { "cache-control": "no-cache", ...options.headers },
});

const guidePath = "/guides/get-cited-by-ai-search.html";
const offerPath = "/api/checkout/offers/agent_first_use_report";
const buyPath = "/care/buy?offer=machine_payment_route";
const [report, image, offer, buy, methods, guide, home] = await Promise.all([
  request("/first-use-report"),
  request(REPORT_IMAGE_PATH),
  request(offerPath),
  request(buyPath),
  request("/api/care/methods", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ offer: "machine_payment_route" }),
  }),
  request(guidePath),
  request("/"),
]);

assert.equal(report.status, 200);
const reportHtml = await report.text();
assert.match(reportHtml, /Agent first-use report: watch an AI agent use your tool/);
assert.match(reportHtml, /href="https:\/\/samedaydesk\.com\/first-use-report"/);
assert.match(reportHtml, /49 USD/);
assert.equal(image.status, 200);
const body = [];
let length = 0;
for await (const part of image.body) {
  length += part.length;
  assert.ok(length <= MAX_PNG_BYTES, "Public OG response exceeds the PNG body limit");
  body.push(part);
}
const imageReadback = verifyPublicReportImage(imageContract, installed, Buffer.concat(body, length), {
  type: image.headers.get("content-type")?.split(";")[0],
  server: image.headers.get("server"),
  cache: image.headers.get("x-hcdn-cache-status"),
  cacheControl: image.headers.get("cache-control"),
  age: image.headers.get("age"),
  requestId: image.headers.get("x-hcdn-request-id"),
});

assert.equal(offer.status, 200);
assert.match(offer.headers.get("cache-control") || "", /\bno-store\b/);
const q49 = await offer.json();
assert.deepEqual(q49, {
  offer: "agent_first_use_report", cents: 4900, currency: "usd", status: "unavailable", methods: [],
});

assert.equal(buy.status, 200);
assert.match(buy.headers.get("x-robots-tag") || "", /\bnoindex\b/);
assert.match(buy.headers.get("cache-control") || "", /\bno-store\b/);
assert.equal(buy.headers.get("referrer-policy"), "no-referrer");
const buyHtml = await buy.text();
assert.match(buyHtml, /href="https:\/\/samedaydesk\.com\/care\/buy"/);
assert.match(buyHtml, /\b499\b/);
assert.equal(methods.status, 200);
const paymentMethods = (await methods.json()).methods;
assert.ok(Array.isArray(paymentMethods));
assert.deepEqual([...paymentMethods].sort(), ["base_usdc", "card"]);

assert.equal(guide.status, 200);
assert.equal(sha256(Buffer.from(await guide.arrayBuffer())), qualification.guideSha256);
assert.equal(home.status, 200);
const scriptPath = (await home.text()).match(/\bsrc="(\/assets\/index-[\w-]+\.js)"/)?.[1];
assert.ok(scriptPath);
const script = await request(scriptPath);
assert.equal(script.status, 200);
const entrySha256 = sha256(Buffer.from(await script.arrayBuffer()));
if (installed.publicEntry) assert.deepEqual({ path: scriptPath, sha256: entrySha256 }, installed.publicEntry);

let directory;
if (control.directory.jsonMountIncluded) {
  const endpoint = "/api/directory/checks.json";
  const [json, markdown] = await Promise.all([
    request(endpoint, { headers: { accept: "application/json" } }),
    request(endpoint, { headers: { accept: "text/markdown" } }),
  ]);
  assert.equal(markdown.status, control.directory.markdownStatus ?? 406);
  assert.match(json.headers.get("cache-control") || "", /\bno-store\b/);
  assert.match(json.headers.get("vary") || "", /\bAccept\b/i);
  assert.ok([200, 503].includes(json.status));
  const snapshot = await json.json();
  if (json.status === 200) {
    assert.equal(snapshot.schemaVersion, "samedaydesk.directory.checks.v1");
    assert.equal(snapshot.evidence, "public-read");
  } else {
    assert.equal(snapshot.error, "Directory checks unavailable");
  }
  directory = { jsonStatus: json.status, markdownStatus: markdown.status };
}

console.log(JSON.stringify({
  receivedAt: new Date().toISOString(),
  target: transport,
  source: qualification.source,
  tree: qualification.tree,
  operation: installed.operation,
  controllerEvidenceSha256: installed.controllerEvidenceSha256 ?? null,
  outcome: transport === base ? "installed-consumers-passed" : "loopback-consumers-passed",
  report: { status: report.status, offer: q49, image: imageReadback },
  existingCheckout: { status: buy.status, priceCents: 49900, methods: ["card", "base_usdc"], noindex: true, noStore: true, noReferrer: true },
  guideSha256: qualification.guideSha256,
  publicEntry: { path: scriptPath, sha256: entrySha256 },
  ...(directory ? { directory } : {}),
}));
