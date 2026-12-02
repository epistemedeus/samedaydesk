import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractionTarget, fixtureFetch, merchantPage, paymentRequiredHeader } from "../test/fixture.mjs";

const version = "2026.11.13";
const id = "samedaydesk-tools";
const pluginPath = fileURLToPath(new URL(".", import.meta.url));
const names = [
  "sds_check_ai_readiness", "sds_check_agent_readiness", "sds_quote_extract", "sds_bazaar_list",
];

test("OpenClaw loads the declared plugin and executes its registered tools", async t => {
  const installed = process.env.SDS_OPENCLAW_PACKAGE;
  assert.ok(installed, "Set SDS_OPENCLAW_PACKAGE to the installed OpenClaw package directory");
  const pkg = JSON.parse(await readFile(join(installed, "package.json"), "utf8"));
  assert.equal(pkg.name, "openclaw");
  assert.equal(pkg.version, version, `Use OpenClaw ${version} for this fixture`);

  // The published host's registry inspection entry point for this exact build.
  const runtime = pathToFileURL(resolve(installed, "dist/loader-runtime-load-DIGRCJ3n.mjs"));
  const { acquirePluginRegistryForInspection } = await import(runtime.href);
  const sandbox = await mkdtemp(join(tmpdir(), "samedaydesk-openclaw-"));
  t.after(() => rm(sandbox, { recursive: true, force: true }));
  const { fetch, requests } = fixtureFetch();
  t.mock.method(globalThis, "fetch", fetch);

  const config = {
    plugins: {
      enabled: true,
      allow: [id],
      load: { paths: [pluginPath] },
      entries: { [id]: { enabled: true } },
    },
  };
  const inspection = await acquirePluginRegistryForInspection({
    config,
    env: {
      ...process.env,
      OPENCLAW_STATE_DIR: sandbox,
      OPENCLAW_CONFIG_PATH: join(sandbox, "openclaw.json"),
      OPENCLAW_DISABLE_BUNDLED_SOURCE_OVERLAYS: "1",
    },
    workspaceDir: sandbox,
    onlyPluginIds: [id],
  });
  try {
    assert.deepEqual(inspection.registry.diagnostics, []);
    assert.equal(inspection.registry.plugins.find(plugin => plugin.id === id)?.status, "loaded");
    assert.deepEqual(inspection.registry.tools.flatMap(registration => registration.names).sort(), [...names].sort());
    const tools = new Map();
    for (const registration of inspection.registry.tools) {
      const tool = registration.factory({ config, workspaceDir: sandbox, sandboxed: false });
      assert.ok(tool);
      assert.equal(tool.parameters.additionalProperties, false);
      tools.set(tool.name, tool);
    }
    const ai = await tools.get("sds_check_ai_readiness").execute("ai", { url: "https://example.com" });
    const agent = await tools.get("sds_check_agent_readiness").execute("agent", { host: "example.com" });
    const quote = await tools.get("sds_quote_extract").execute("quote", {
      url: extractionTarget, textExcerptLimitChars: 217,
    });
    const catalog = await tools.get("sds_bazaar_list").execute("catalog", { limit: 17, offset: 24 });
    assert.equal(ai.details.content[0].text, "Fixture readiness review");
    assert.equal(agent.details.content[0].text, "Fixture readiness review");
    assert.equal(quote.details.paymentRequiredHeader, paymentRequiredHeader);
    assert.deepEqual(catalog.details, merchantPage);
    const extract = requests.find(row => row.url.pathname === "/extract");
    assert.deepEqual(Object.fromEntries(extract.url.searchParams), {
      url: extractionTarget, textExcerptLimitChars: "217",
    });
    const bazaar = requests.find(row => row.url.pathname.endsWith("/merchant"));
    assert.equal(bazaar.url.searchParams.get("limit"), "17");
    assert.equal(bazaar.url.searchParams.get("offset"), "24");
    const methods = requests.filter(row => row.rpc).map(row => row.rpc.method);
    assert.deepEqual(methods, ["initialize", "notifications/initialized", "tools/call",
      "initialize", "notifications/initialized", "tools/call"]);

    const expectedRequests = requests.length;
    assert.equal(requests.filter(row => row.url.pathname === "/mcp" && row.method === "GET").length, 2);
    await assert.rejects(tools.get("sds_quote_extract").execute("bad", {
      url: extractionTarget, paymentSignature: "fixture",
    }));
    assert.equal(requests.length, expectedRequests);
  } finally {
    await inspection.release();
  }
});
