import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const script = fileURLToPath(new URL("./s3-representations.mjs", import.meta.url));
const digest = body => createHash("sha256").update(body).digest("hex");

test("the configured S3 receiver refuses a missing or wrong deployment identity before HTTP and recovers", async t => {
  const packet = await mkdtemp(join(tmpdir(), "sds-receiver-"));
  t.after(() => rm(packet, { force: true, recursive: true }));
  const put = (file, value) => writeFile(join(packet, file), JSON.stringify(value));
  process.env.NODE_ENV = "production";
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture_not_a_real_key";
  const { createSdsApp } = await import("../../server/app.js");
  let requests = 0;
  const app = createSdsApp({ care: null });
  const server = createServer((request, response) => {
    requests++;
    app(request, response);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const run = phase => promisify(execFile)(process.execPath, [script, ".", phase, base], { cwd: packet });
  const read = async (path, accept) => {
    const response = await fetch(base + path, { headers: { accept, "accept-encoding": "identity" } });
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  };
  const guide = "/guides/get-cited-by-ai-search.html";
  const [markdown, card, registry] = await Promise.all([
    read(guide, "text/markdown"),
    read("/.well-known/mcp/server-card.json", "application/mcp-server-card+json"),
    read("/.well-known/mcp/server.json", "application/json"),
  ]);
  const source = { source: "a".repeat(40), tree: "b".repeat(40) };
  await put("S3-INVENTORY.json", {
    ...source,
    gatewayInterface: { url: "https://agents.samedaydesk.com/a2a", protocolBinding: "HTTP+JSON", protocolVersion: "1.0" },
    pages: [{ path: guide, markdownSha256: digest(markdown), markdownBytes: markdown.length }],
    mcpServerCardSha256: digest(card),
    registrySha256: digest(registry),
  });
  await put("S3-PREIMAGE-SOURCE.json", source);
  const before = await run("before");
  await writeFile(join(packet, "S3-PREIMAGE-HTTP.json"), before.stdout);

  const requestCount = requests;
  await assert.rejects(run("after"), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.match(error.stderr, /S3-INSTALLED-SOURCE\.json.*completed deployment receipt/);
    return true;
  });
  await put("S3-INSTALLED-SOURCE.json", { ...source, tree: "c".repeat(40) });
  await assert.rejects(run("after"), { code: 1 });
  assert.equal(requests, requestCount);

  await put("S3-INSTALLED-SOURCE.json", source);
  const recovered = JSON.parse((await run("after")).stdout);
  assert.equal(recovered.verified, "loopback-http");
  assert.equal(recovered.tree, source.tree);
  assert.deepEqual(recovered.changedCanonicalUrls, []);
  assert.ok(recovered.heads.every(head => head.receivedBodyBytes === 0));
});
