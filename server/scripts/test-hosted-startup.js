import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { get } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const preload = fileURLToPath(new URL("./fixtures/hosted-startup-preload.mjs", import.meta.url));

// Connect directly to the owned loopback listener, independent of fetch proxies.
function localJson(url) {
  return new Promise((resolve, reject) => {
    const request = get(url, { agent: false }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => {
        body += chunk;
        if (body.length > 16384) request.destroy(new Error("Startup response exceeds 16KiB"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try { resolve({ status: response.statusCode, body: JSON.parse(body) }); }
        catch (error) { reject(error); }
      });
    });
    request.setTimeout(5000, () => request.destroy(new Error("Startup HTTP probe timed out")));
    request.on("error", reject);
  });
}

async function childMessage(t, args) {
  const child = spawn(process.execPath, ["--import", preload, ...args], {
    cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: "0" },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", b => { output = (output + b).slice(-2000); });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 1000);
    try { await exited; } finally { clearTimeout(timer); }
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("No startup receipt: " + output)), 5000);
    child.once("message", message => { clearTimeout(timer); resolve({ child, message }); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => { clearTimeout(timer); reject(new Error("Exited before startup receipt: " + code + " " + output)); });
  });
}

for (const [name, args] of [
  ["direct Node entry", ["server/index.js"]],
  ["managed-host ESM loader", ["--input-type=module", "--eval", 'await import("./server/index.js")']],
  ["managed-host CommonJS loader", ["--eval", 'require("./server/index.js")']],
]) {
  test(name + " actually listens and serves health", async t => {
    const { message } = await childMessage(t, args);
    assert.ok(Number.isInteger(message.port) && message.port > 0);
    const origin = "http://127.0.0.1:" + message.port;
    const health = await localJson(origin + "/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.service, "samedaydesk");
    const disabled = await localJson(origin + "/api/correspondence/healthz");
    assert.equal(disabled.status, 200);
    assert.deepEqual(disabled.body, { ok: false, enabled: false, reason: "unconfigured" });
    const readiness = await localJson(origin + "/api/public-readiness/healthz");
    assert.equal(readiness.status, 200);
    assert.equal(readiness.body.compiledRepair.scope, "this-process");
    assert.equal(readiness.body.publicDeployment.activated, false);
    assert.equal(readiness.body.privateGitRequired, false);
  });
}

test("factory import remains unbound", async t => {
  const { child, message } = await childMessage(t, [
    "--input-type=module", "--eval",
    'const m = await import("./server/app.js"); process.send({ factory: typeof m.createSdsApp }); process.disconnect();',
  ]);
  assert.deepEqual(message, { factory: "function" });
  if (child.exitCode === null) {
    const [code] = await once(child, "exit");
    assert.equal(code, 0);
  } else assert.equal(child.exitCode, 0);
});

test("composed production app keeps contributor refusals clear of commerce visits", async t => {
  const env = {
    NODE_ENV: "production",
    SDS_CARE_DATABASE_URL: "postgresql://127.0.0.1:1/synthetic",
    SDS_CARE_DATABASE_CA_BASE64: Buffer.from("synthetic").toString("base64"),
    SDS_CARE_SCHEMA: "synthetic",
  };
  const previous = Object.fromEntries([...Object.keys(env), "SDS_PRIVATE_PREVIEW"].map(name => [name, process.env[name]]));
  Object.assign(process.env, env);
  delete process.env.SDS_PRIVATE_PREVIEW;
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const { default: pg } = await import("pg");
  const visits = [];
  let storeAvailable = true;
  t.mock.method(pg.Pool.prototype, "query", async (_statement, values) => {
    if (!storeAvailable) throw new Error("synthetic store unavailable");
    const [, , event, session, own, , , , , traffic] = values;
    visits.push({ event, session, own, path: traffic?.path });
    return { rows: [] };
  });
  const { closeSharedCarePool } = await import("../lib/care-database.js");
  const { createSdsApp } = await import("../app.js");
  const app = createSdsApp({
    care: null,
    neomorphicContributorJourney: { env: {
      CONTRIBUTOR_JOURNEY_MODE: "disabled",
      CONTRIBUTOR_DESK_MANAGED_ENABLED: "0",
      CONTRIBUTOR_DESK_ASSETS_ENABLED: "0",
      CONTRIBUTOR_JOURNEY_PUBLIC_READS: "0",
    } },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await app.get("neoContributorJourney").close();
    await closeSharedCarePool();
  });
  const request = async (path, cookie, options = {}) => {
    const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
      ...options,
      redirect: "manual", signal: AbortSignal.timeout(5000),
      headers: { ...options.headers, "X-Pilot-QA": "1", ...(cookie ? { cookie } : {}) },
    });
    let body;
    if (response.headers.get("content-type")?.startsWith("application/json")) body = await response.json();
    else await response.arrayBuffer();
    return { status: response.status, cookies: response.headers.getSetCookie(), body };
  };
  const browserVisit = (path, cookie) => request("/api/pulse/journey", cookie, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event: "page_viewed", props: { path }, traffic: { path, scriptRan: true, interacted: false } }),
  });

  const home = await request("/");
  assert.equal(home.status, 200);
  assert.ok(home.cookies.length === 1 && home.cookies[0].startsWith("sds_session="));
  assert.ok(home.cookies[0].includes("; Secure"));
  const cookie = home.cookies[0].split(";")[0];
  const session = cookie.slice("sds_session=".length);
  assert.deepEqual(visits, [{ event: "visit", session, own: false, path: "/" }]);

  for (const path of ["/contribute/", "/contribute", "/contribute/desk", "/contribute/index.html"]) {
    const result = await request(path);
    assert.equal(result.status, 404, path);
    assert.ok(result.cookies.length === 0, path + " issued a cookie");
  }
  const existingVisitor = await request("/contribute/?from=public", cookie);
  assert.equal(existingVisitor.status, 404);
  assert.ok(existingVisitor.cookies.length === 0);

  const api = "/api/neomorphic-contributor-journey";
  const health = await request(api + "/healthz");
  assert.equal(health.status, 200);
  assert.equal(health.body.ready, false);
  assert.equal(health.body.publicEnabled, false);
  assert.ok(health.cookies.length === 0);
  for (const path of [api, api + "/v1/account/session"]) {
    const result = await request(path);
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, "disabled");
    assert.equal(result.body.publicEnabled, false);
    assert.ok(result.cookies.length === 0);
  }
  // The existing 404 shell runs the generic browser observation after load.
  for (const [path, sessionCookie] of [["/contribute/", undefined], ["/contribute/desk", cookie], [api, undefined]]) {
    const observation = await browserVisit(path, sessionCookie);
    assert.equal(observation.status, 403, path);
    assert.ok(observation.cookies.length === 0, path + " browser observation issued a cookie");
  }
  assert.equal(visits.length, 1, "contributor requests must create no commerce visit");

  const nearPage = await request("/contributex");
  assert.equal(nearPage.status, 404);
  assert.ok(nearPage.cookies.length === 1 && nearPage.cookies[0].startsWith("sds_session="));
  assert.equal(visits.at(-1).path, "/contributex");
  const nearApi = await request(api + "x");
  assert.equal(nearApi.status, 404);
  assert.ok(nearApi.cookies.length === 0);
  assert.equal(visits.length, 2);

  storeAvailable = false;
  const outage = await request("/x402", cookie);
  assert.equal(outage.status, 200);
  assert.ok(outage.cookies.length === 0);
  assert.equal(visits.length, 2);
  storeAvailable = true;
  const checkout = await request("/checkout", cookie);
  assert.equal(checkout.status, 200);
  assert.ok(checkout.cookies.length === 0);
  assert.deepEqual(visits.at(-1), { event: "visit", session, own: false, path: "/checkout" });
  assert.equal(visits.length, 3);
  const checkoutObservation = await browserVisit("/checkout", cookie);
  assert.equal(checkoutObservation.status, 204);
  assert.ok(checkoutObservation.cookies.length === 0);
  assert.deepEqual(visits.at(-1), { event: "visit", session, own: false, path: "/checkout" });
  assert.equal(visits.length, 4);

  process.env.SDS_PRIVATE_PREVIEW = "1";
  const preview = await request("/", cookie);
  assert.equal(preview.status, 200);
  assert.deepEqual(visits.at(-1), { event: "visit", session, own: true, path: "/" });
});
