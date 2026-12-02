import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const path = "/api/directory/checks.json";
const jsonType = "application/json";
const markdownType = "text/markdown";
const sha256 = value => createHash("sha256").update(value).digest("hex");

export function directoryEvidenceHash(snapshot) {
  const { mcp, x402, ...metadata } = snapshot;
  const evidence = cards => cards.map(({ freshness, ...card }) => {
    assert.ok(["current", "stale"].includes(freshness), "Directory freshness");
    return card;
  });
  // Freshness advances with time. The observations and their dates stay sealed.
  return sha256(JSON.stringify({ ...metadata, mcp: evidence(mcp), x402: evidence(x402) }));
}

export async function receiveDirectoryRepresentations(request, { evidenceSha256, resources = [] } = {}) {
  const outputs = [];
  for (const resource of resources) {
    const response = await request(resource.path, { headers: { accept: resource.type } });
    assert.equal(response.status, 200, resource.path);
    assert.equal(response.headers.get("content-type")?.split(";")[0], resource.type, resource.path);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, resource.bytes, resource.path);
    assert.equal(sha256(body), resource.sha, resource.path);
    outputs.push(resource);
  }

  const ordered = [];
  const hashes = new Map();
  let snapshot;
  for (const accept of [markdownType, jsonType, jsonType, markdownType]) {
    const response = await request(path, { headers: { accept } });
    assert.equal(response.status, 200, `${path} ${accept}`);
    assert.equal(response.headers.get("content-type")?.split(";")[0], accept);
    assert.match(response.headers.get("cache-control") || "", /\bno-store\b/);
    assert.match(response.headers.get("vary") || "", /\bAccept\b/i);
    const body = await response.text();
    const digest = sha256(body);
    if (hashes.has(accept)) assert.equal(digest, hashes.get(accept), `${accept} across both orders`);
    else hashes.set(accept, digest);
    if (accept === jsonType) {
      const parsed = JSON.parse(body);
      assert.equal(parsed.schemaVersion, "samedaydesk.directory.checks.v1");
      assert.equal(parsed.evidence, "public-read");
      const observedSha256 = directoryEvidenceHash(parsed);
      if (evidenceSha256) assert.equal(observedSha256, evidenceSha256, "Dated directory evidence");
      snapshot = { generatedAt: parsed.generatedAt, evidenceSha256: observedSha256 };
    } else {
      assert.ok(body.includes("Dated checks of public agent tools and payment endpoints. Free to browse."));
    }
    ordered.push({ accept, status: response.status, sha256: digest });
  }
  const refused = await request(path, { headers: { accept: "image/svg+xml" } });
  assert.equal(refused.status, 406);
  await refused.body?.cancel();
  return { snapshot, ordered, unsupportedStatus: refused.status, outputs };
}
