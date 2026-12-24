import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, cp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test, { before, after } from "node:test";
import { createSdsApp } from "../app.js";
import { acceptedCallerPin, verifyCallerClosure } from "../foundry/activation/remote-private-journey.mjs";
import { digest } from "../foundry/private-pass-core.mjs";
import { clientKey, TRUSTED_PROXIES_ENV } from "../lib/agent-readiness/rate-limit.js";
import { inspectCorrespondenceEnv } from "../lib/correspondence-mount.js";
import { createApp, loadConfig, MemoryStore } from "@neomorphic/correspondence";

const root = fileURLToPath(new URL("../../", import.meta.url));
const MIN_PATCH = [2, 0, 8];
const contributorSource = JSON.parse(await readFile(new URL('../../vendor/neomorphic-contributor-journey/SOURCE.json', import.meta.url), 'utf8'));
let coldDir;
let coldProxyaddr;
let coldExpress;

function acceptResolved(meta) {
  const version = String(meta?.version || "");
  const parts = version.split(".").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
    throw new Error(`unreadable proxy-addr version ${version}`);
  }
  const vulnerable = parts[0] < MIN_PATCH[0]
    || (parts[0] === MIN_PATCH[0] && parts[1] < MIN_PATCH[1])
    || (parts[0] === MIN_PATCH[0] && parts[1] === MIN_PATCH[1] && parts[2] < MIN_PATCH[2]);
  if (vulnerable) throw new Error(`vulnerable proxy-addr ${version}`);
  const resolved = String(meta.resolved || meta._resolved || "");
  if (resolved && !resolved.includes(`proxy-addr-${version}.tgz`)) {
    throw new Error(`resolved tarball does not match proxy-addr ${version}`);
  }
  return true;
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 120000);
    child.stdout.on("data", (chunk) => { stdout = (stdout + chunk).slice(-12000); });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-12000); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

function forwarded(addr, xff) {
  return { socket: { remoteAddress: addr }, headers: xff == null ? {} : { "x-forwarded-for": xff } };
}

function listen(app, host) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, host);
    server.once("listening", () => resolve(server));
    server.once("error", reject);
  });
}

function who(server, headers) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const request = http.get({
      hostname: address.address,
      port: address.port,
      family: address.family === "IPv6" ? 6 : 4,
      path: "/who",
      headers,
      agent: false,
    }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body)); }
        catch (error) { reject(error); }
      });
    });
    request.setTimeout(5000, () => request.destroy(new Error("who timed out")));
    request.on("error", reject);
  });
}

async function withServer(app, host, fn) {
  const server = await listen(app, host);
  try { return await fn(server); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

async function installedCopies(dir) {
  const found = [];
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(current, entry.name);
      if (entry.name === "proxy-addr") found.push(path.join(full, "package.json"));
      else await walk(full);
    }
  }
  await walk(dir);
  return found;
}

before(async () => {
  coldDir = await mkdtemp(path.join(tmpdir(), "sds-proxy-addr-"));
  for (const relative of [
    "package.json",
    "package-lock.json",
    "vendor/agent-payment-integrity",
    "vendor/visitor-foundry-receiver/services/correspondence",
    "vendor/neomorphic-opportunity/services/earned-work",
    "vendor/neomorphic-opportunity/experiments/arena/workability-dimensions",
    "vendor/neomorphic-opportunity/packs/funded-task-terms",
    "server/vendor/machine-gateway",
  ]) {
    await cp(path.join(root, relative), path.join(coldDir, relative), {
      recursive: true,
      filter: (source) => !source.split(path.sep).includes("node_modules"),
    });
  }
  // Exercise the received caller in the same cold production installation,
  // including immutable artifact metadata and every newly received member.
  const control = "server/foundry/activation/private-control-pin.json";
  const pin = JSON.parse(await readFile(path.join(root, control), "utf8"));
  for (const relative of [...Object.keys(pin.files), control]) {
    await cp(path.join(root, relative), path.join(coldDir, relative), { recursive: true });
  }
  // Same root lock the managed layout installs with `npm ci`. This command is the
  // hosted production install: dev dependencies are omitted and scripts do not run.
  const installed = await run("npm", ["ci", "--omit=dev", "--ignore-scripts"], coldDir);
  assert.equal(installed.code, 0, installed.stderr || installed.stdout);
  const requireCold = createRequire(path.join(coldDir, "package.json"));
  coldProxyaddr = requireCold("proxy-addr");
  coldExpress = requireCold("express");
});

after(async () => {
  if (coldDir) await rm(coldDir, { recursive: true, force: true });
});

test("production dependencies retain a valid private caller control closure", () => {
  const received = verifyCallerClosure();
  assert.match(received.closureDigest, /^sha256:[a-f0-9]{64}$/);
});

test("composed caller closure receives the machine host and continuation without dropping prior callers", async () => {
  const pin = JSON.parse(await readFile(path.join(root, "server/foundry/activation/private-control-pin.json"), "utf8"));
  const prior = JSON.parse(await readFile(path.join(root, "server/lib/machine-services/test/fixtures/caller-predecessor.json"), "utf8"));
  for (const member of Object.keys(prior.files)) assert.ok(Object.hasOwn(pin.files, member), member);
  for (const received of prior.receivedCallerClosures) assert.ok(acceptedCallerPin(received), received.closureDigest);
  assert.ok(acceptedCallerPin({ base: prior.base, sourcePinSha256: prior.files["vendor/visitor-foundry-receiver/SOURCE-PIN.json"], closureDigest: digest(prior) }));
  for (const member of [
    "server/lib/machine-services/mount.mjs", "server/lib/machine-services/postgres.mjs",
    "server/lib/machine-services/private-config.mjs", "server/lib/machine-services/install.mjs",
    "server/lib/machine-services/deploy/gateway-001.sql", "server/lib/machine-services/deploy/monitor-001.sql",
    "server/vendor/machine-gateway/src/store-pg.mjs", "server/vendor/machine-gateway/src/providers.mjs",
    "server/vendor/machine-gateway/src/worker.mjs", "server/vendor/machine-gateway/src/facilitator-worker.mjs",
    "server/vendor/machine-gateway/vendor/extractor/public-fetch.mjs",
    "server/vendor/machine-gateway/releases/neomorphic-machine-gateway-0.1.1.tgz",
    "server/vendor/continuous-monitoring/src/store-pg.mjs", "server/vendor/continuous-monitoring/src/worker.mjs",
    "server/vendor/continuous-monitoring/src/http.mjs", "server/vendor/continuous-monitoring/migrations/001.sql",
    "server/vendor/continuous-monitoring/vendor/change-monitor/src/transition.mjs",
    "vendor/neomorphic-opportunity/CONTINUATION-SOURCE.json",
    "vendor/neomorphic-opportunity/services/earned-work/src/opportunity/continuation.ts",
    "vendor/neomorphic-opportunity/services/earned-work/dist/opportunity/continuation.js",
    "server/lib/contributor-artifact.js", "server/lib/contributor-https-qualification.js",
    "vendor/neomorphic-contributor-journey/SOURCE.json",
  ]) assert.ok(Object.hasOwn(pin.files, member), member);
  assert.equal(acceptedCallerPin({ ...verifyCallerClosure(), closureDigest: `sha256:${"b".repeat(64)}` }), false);
});

test("cold production caller receives exact contributor bytes and both Postgres ports", async () => {
  const result = await run(process.execPath, ["--input-type=module", "-e", `
    import {verifyCallerClosure} from './server/foundry/activation/remote-private-journey.mjs';
    import {verifyContributorRuntime} from './server/lib/contributor-artifact.js';
    import {PostgresGatewayStore} from './server/vendor/machine-gateway/src/store-pg.mjs';
    import {PostgresMonitorStore} from './server/vendor/continuous-monitoring/src/store-pg.mjs';
    const caller=verifyCallerClosure();
    const artifact=await verifyContributorRuntime('vendor/neomorphic-contributor-journey');
    console.log(JSON.stringify({caller,product:artifact.sourceCommit,gateway:typeof PostgresGatewayStore,monitor:typeof PostgresMonitorStore}));
  `], coldDir);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  const received = JSON.parse(result.stdout);
  assert.deepEqual(received.caller, verifyCallerClosure());
  assert.equal(received.product, contributorSource.sourceCommit);
  assert.equal(received.gateway, "function"); assert.equal(received.monitor, "function");
});

test("altered host lock or required dependency is refused", async () => {
  const artifact = "vendor/neomorphic-contributor-journey";
  const check = `
    import {verifyContributorRuntime} from './server/lib/contributor-artifact.js';
    const manifest = await verifyContributorRuntime(${JSON.stringify(artifact)});
    if (manifest.sourceCommit !== ${JSON.stringify(contributorSource.sourceCommit)}) throw new Error('product');
    const required = manifest.requiredDependencies;
    if (required.express !== '5.2.1' || required.pg !== '8.23.0' || required.zod !== '4.6.7') throw new Error('deps');
  `;
  const accepted = await run(process.execPath, ["--input-type=module", "-e", check], coldDir);
  assert.equal(accepted.code, 0, accepted.stderr || accepted.stdout);

  async function refuse(message) {
    const refused = await run(process.execPath, ["--input-type=module", "-e", `
      import {verifyContributorRuntime} from './server/lib/contributor-artifact.js';
      try { await verifyContributorRuntime(${JSON.stringify(artifact)}); process.exitCode = 1; }
      catch (error) { if (error.message !== ${JSON.stringify(message)}) throw error; }
    `], coldDir);
    assert.equal(refused.code, 0, refused.stderr || refused.stdout);
  }

  const lockPath = path.join(coldDir, "package-lock.json");
  const lock = await readFile(lockPath);
  try {
    const altered = JSON.parse(lock);
    altered.packages["node_modules/express"].version = "0.0.0";
    await writeFile(lockPath, JSON.stringify(altered));
    await refuse("host lock differs");
  } finally {
    await writeFile(lockPath, lock);
  }

  const expressPath = path.join(coldDir, "node_modules/express/package.json");
  const expressPackage = await readFile(expressPath);
  try {
    const altered = JSON.parse(expressPackage);
    altered.version = "5.2.0";
    await writeFile(expressPath, JSON.stringify(altered));
    await refuse("host dependency differs");
  } finally {
    await writeFile(expressPath, expressPackage);
  }

  const restored = await run(process.execPath, ["--input-type=module", "-e", check], coldDir);
  assert.equal(restored.code, 0, restored.stderr || restored.stdout);
});

test("predecessor caller manifest cannot authorize the composed source", async () => {
  const target = path.join(coldDir, "server/foundry/activation/private-control-pin.json");
  const current = await readFile(target);
  try {
    await cp(path.join(root, "server/lib/machine-services/test/fixtures/caller-predecessor.json"), target);
    const refused = await run(process.execPath, ["--input-type=module", "-e", `
      import {verifyCallerClosure} from './server/foundry/activation/remote-private-journey.mjs';
      try { verifyCallerClosure(); process.exitCode=1; }
      catch(error) { if(error.code!=='caller_source_changed') throw error; }
    `], coldDir);
    assert.equal(refused.code, 0, refused.stderr);
  } finally { await writeFile(target, current); }
});

test("cold caller refuses changed machine/PG/continuation/artifact/authority members before execution", async () => {
  for (const member of [
    "server/lib/machine-services/mount.mjs", "server/lib/machine-services/postgres.mjs",
    "server/vendor/machine-gateway/src/store-pg.mjs", "server/vendor/continuous-monitoring/src/worker.mjs",
    "vendor/neomorphic-opportunity/services/earned-work/dist/opportunity/continuation.js",
    "vendor/neomorphic-contributor-journey/SOURCE.json", "server/lib/contributor-https-qualification.js",
    "server/lib/watch-official-pages.js", "server/lib/agent-readiness/retrieval.js",
  ]) {
    const target = path.join(coldDir, member);
    const original = await readFile(target);
    try {
      await writeFile(target, Buffer.concat([original, Buffer.from("\nchanged-by-receiving-control\n")]));
      const refused = await run(process.execPath, ["--input-type=module", "-e", `
        import {verifyCallerClosure} from './server/foundry/activation/remote-private-journey.mjs';
        try { verifyCallerClosure(); process.exitCode=1; }
        catch(error) { if(error.code!=='caller_source_changed') throw error; }
      `], coldDir);
      assert.equal(refused.code, 0, member + ": " + refused.stderr);
    } finally { await writeFile(target, original); }
  }
  const restored = await run(process.execPath, ["--input-type=module", "-e",
    "import {verifyCallerClosure} from './server/foundry/activation/remote-private-journey.mjs'; verifyCallerClosure();"], coldDir);
  assert.equal(restored.code, 0, restored.stderr);
});

test("caller closure binds original-task runtime and retains received callers", async () => {
  const pin = JSON.parse(await readFile(path.join(root, "server/foundry/activation/private-control-pin.json"), "utf8"));
  for (const name of ["cli", "client", "collect", "descriptor", "envelope", "event-guard", "operator-http"]) {
    assert.ok(pin.files[`server/lib/original-task/${name}.mjs`], name);
  }
  assert.ok(pin.files["client/public/discovery/original-task-correspondence.json"]);
  const current = verifyCallerClosure();
  assert.equal(acceptedCallerPin(current, current), true);
  for (const prior of pin.receivedCallerClosures) {
    assert.equal(acceptedCallerPin(prior, current), true);
  }
  const predecessor = JSON.parse(execFileSync("git", ["show", `${pin.base}:server/foundry/activation/private-control-pin.json`], { cwd: root, encoding: "utf8" }));
  // The candidate's old current contract remains usable in addition to its saved history.
  assert.ok(acceptedCallerPin({ base: predecessor.base, closureDigest: digest(predecessor),
    sourcePinSha256: predecessor.files["vendor/visitor-foundry-receiver/SOURCE-PIN.json"] }, current));
  for (const prior of predecessor.receivedCallerClosures) assert.ok(acceptedCallerPin(prior, current));
  assert.ok(pin.files["server/foundry/startup-diagnostic.js"]);
  for (const name of ["server/lib/original-task/event-guard.mjs", "server/foundry/startup-diagnostic.js",
    "server/lib/care-database.js", "server/lib/care-service.js", "server/routes/stripe-webhook.js", "server/lib/spa-client.js",
    "server/lib/spa-route-shells.js", "server/lib/start-guide.js", "server/lib/apex-agent-card.js",
    "server/lib/apex-declarations.js", "client/src/data/machineEntry.mjs",
    "client/src/data/receipts.json", "client/public/kit/ai-readiness-kit.html",
    "server/lib/hosted-rail.js", "server/routes/checkout.js", "server/lib/payment-attempt.js",
    "server/lib/payment-attempt-store.js", "server/lib/first-use-usdc.js",
    "supabase/migrations/0026_first_use_account_usdc.sql"]) {
    assert.ok(pin.files[name], name);
    const member = path.join(root, name);
    const original = await readFile(member);
    try {
      await writeFile(member, Buffer.concat([original, Buffer.from("\n// changed runtime member\n")]));
      assert.throws(() => verifyCallerClosure(), (error) => error.code === "caller_source_changed");
    } finally {
      await writeFile(member, original);
    }
    assert.deepEqual(verifyCallerClosure(), current);
  }
});

test("seeded proxy-addr 2.0.7 resolution is refused", () => {
  assert.throws(
    () => acceptResolved({
      version: "2.0.7",
      resolved: "https://registry.npmjs.org/proxy-addr/-/proxy-addr-2.0.7.tgz",
    }),
    /vulnerable proxy-addr 2\.0\.7/,
  );
  assert.throws(() => acceptResolved({ version: "1.1.0" }), /vulnerable proxy-addr 1\.1\.0/);
  assert.equal(acceptResolved({ version: "2.0.8", resolved: "https://registry.npmjs.org/proxy-addr/-/proxy-addr-2.0.8.tgz" }), true);
});

test("cold production install resolves patched proxy-addr from the managed-layout lock", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const lock = JSON.parse(await readFile(path.join(coldDir, "package-lock.json"), "utf8"));
  const locked = lock.packages["node_modules/proxy-addr"];
  assert.notEqual(manifest.dependencies["proxy-addr"], "2.0.7");
  assert.equal(acceptResolved({ version: manifest.dependencies["proxy-addr"] }), true);
  assert.equal(acceptResolved(locked), true);
  assert.equal(lock.packages[""].dependencies["proxy-addr"], manifest.dependencies["proxy-addr"]);

  const copies = [];
  for (const file of await installedCopies(path.join(coldDir, "node_modules"))) {
    copies.push(JSON.parse(await readFile(file, "utf8")));
  }
  assert.ok(copies.length >= 1);
  for (const copy of copies) {
    assert.equal(acceptResolved(copy), true);
    assert.equal(copy.version, "2.0.8");
  }
  const repoCopy = JSON.parse(await readFile(path.join(root, "node_modules/proxy-addr/package.json"), "utf8"));
  assert.equal(repoCopy.version, copies[0].version);

  // The hosted layout uses the root lock; no nested correspondence install may
  // supply its runtime. Do not preserve an obsolete vendored version as a requirement.
  const nestedInstalled = (await installedCopies(path.join(
    coldDir,
    "vendor/visitor-foundry-receiver/services/correspondence",
  ))).length;
  assert.equal(nestedInstalled, 0);

  const listed = await run("npm", ["ls", "proxy-addr", "--all", "--json"], coldDir);
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /"version": "2\.0\.8"/);
  assert.doesNotMatch(listed.stdout, /2\.0\.7/);
});

test("ordinary trusted IPv4 and IPv6 hops resolve on the cold-installed module", async () => {
  assert.equal(coldProxyaddr(forwarded("10.1.2.3", "203.0.113.10"), "10.0.0.0/8"), "203.0.113.10");
  assert.equal(
    coldProxyaddr(forwarded("10.0.0.1", "9.9.9.9, 203.0.113.10, 10.1.2.3"), ["10.0.0.0/8"]),
    "203.0.113.10",
  );
  assert.equal(coldProxyaddr(forwarded("fd00::1", "2001:db8::5"), "fd00::/8"), "2001:db8::5");
  assert.equal(coldProxyaddr.compile(["::ffff:10.0.0.0/104"])("10.0.0.1"), true);
  assert.equal(coldProxyaddr.compile(["::ffff:10.0.0.0/104"])("::ffff:10.0.0.1"), true);
  assert.equal(coldProxyaddr.compile(["::ffff:10.0.0.0/104"])("8.8.8.8"), false);
  assert.equal(coldProxyaddr(forwarded("10.0.0.1", "203.0.113.10"), ["::ffff:10.0.0.0/104"]), "203.0.113.10");

  const app = coldExpress();
  app.set("trust proxy", "loopback");
  app.get("/who", (req, res) => res.json({ ip: req.ip, ips: req.ips }));
  await withServer(app, "127.0.0.1", async (server) => {
    const ipv4 = await who(server, { "x-forwarded-for": "203.0.113.10" });
    assert.equal(ipv4.ip, "203.0.113.10");
    const stopped = await who(server, { "x-forwarded-for": "9.9.9.9, 203.0.113.10" });
    assert.equal(stopped.ip, "203.0.113.10");
  });
  const v6 = coldExpress();
  v6.set("trust proxy", "loopback");
  v6.get("/who", (req, res) => res.json({ ip: req.ip, ips: req.ips }));
  await withServer(v6, "::1", async (server) => {
    const ipv6 = await who(server, { "x-forwarded-for": "2001:db8::5" });
    assert.equal(ipv6.ip, "2001:db8::5");
  });
});

test("spoofed IPv4-mapped prefixes are refused by the cold-installed module", async () => {
  const short = coldProxyaddr.compile(["::ffff:10.0.0.0/8"]);
  assert.equal(short("8.8.8.8"), false);
  assert.equal(short("10.0.0.1"), false);
  assert.equal(short("::ffff:8.8.8.8"), false);
  assert.equal(short("127.0.0.1"), false);
  const zero = coldProxyaddr.compile(["::/1"]);
  assert.equal(zero("8.8.8.8"), false);
  assert.equal(zero("::ffff:8.8.8.8"), false);
  assert.equal(coldProxyaddr(forwarded("8.8.8.8", "9.9.9.9"), ["::ffff:10.0.0.0/8"]), "8.8.8.8");
  assert.equal(coldProxyaddr(forwarded("::ffff:8.8.8.8", "9.9.9.9"), ["::ffff:10.0.0.0/8"]), "::ffff:8.8.8.8");
  assert.equal(coldProxyaddr(forwarded("8.8.8.8", "9.9.9.9"), ["::/1"]), "8.8.8.8");

  const app = coldExpress();
  app.set("trust proxy", "::ffff:10.0.0.0/8");
  app.get("/who", (req, res) => res.json({ ip: req.ip, ips: req.ips }));
  await withServer(app, "127.0.0.1", async (server) => {
    const spoofed = await who(server, { "x-forwarded-for": "9.9.9.9" });
    assert.equal(spoofed.ip, "127.0.0.1");
    assert.deepEqual(spoofed.ips, []);
  });
});

test("host trust proxy stays closed and request identity keeps ordinary hops", async (t) => {
  const saved = process.env[TRUSTED_PROXIES_ENV];
  t.after(() => {
    if (saved === undefined) delete process.env[TRUSTED_PROXIES_ENV];
    else process.env[TRUSTED_PROXIES_ENV] = saved;
  });

  const host = createSdsApp({ correspondence: { env: { NODE_ENV: "test" } } });
  assert.equal(host.get("trust proxy"), false);
  const closed = coldExpress();
  closed.get("/who", (req, res) => res.json({ ip: req.ip, ips: req.ips }));
  assert.equal(closed.get("trust proxy"), false);
  await withServer(closed, "127.0.0.1", async (server) => {
    const direct = await who(server, { "x-forwarded-for": "9.9.9.9" });
    assert.equal(direct.ip, "127.0.0.1");
    assert.deepEqual(direct.ips, []);
  });

  const token = "fixture-admin-token-not-a-secret-24";
  const memory = loadConfig({
    NODE_ENV: "test",
    CORRESPONDENCE_STORE: "memory",
    CORRESPONDENCE_ADMIN_TOKEN: token,
  });
  assert.equal(memory.trustProxyHops, 0);
  const correspondence = createApp(new MemoryStore(), memory);
  assert.equal(correspondence.get("trust proxy"), 0);
  correspondence.get("/who", (req, res) => res.json({ ip: req.ip, ips: req.ips }));
  await withServer(correspondence, "127.0.0.1", async (server) => {
    const direct = await who(server, { "x-forwarded-for": "9.9.9.9" });
    assert.equal(direct.ip, "127.0.0.1");
  });
  assert.throws(() => loadConfig({
    NODE_ENV: "test",
    CORRESPONDENCE_STORE: "memory",
    CORRESPONDENCE_ADMIN_TOKEN: token,
    CORRESPONDENCE_TRUST_PROXY: "true",
  }), /not boolean true/);
  const inspected = inspectCorrespondenceEnv({
    NODE_ENV: "test",
    CORRESPONDENCE_DATABASE_URL: "postgres://127.0.0.1:1/fixture",
    CORRESPONDENCE_ADMIN_TOKEN: token,
    CORRESPONDENCE_TRUST_PROXY: "true",
  });
  assert.equal(inspected.kind, "invalid_config");
  assert.equal(inspected.detail, "invalid trust proxy");

  const req = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: { "x-forwarded-for": xff } });
  process.env[TRUSTED_PROXIES_ENV] = "10.0.0.0/8";
  assert.equal(clientKey(req("10.0.0.1", "9.9.9.9, 203.0.113.10, 10.1.2.3")), "xff:203.0.113.10");
  process.env[TRUSTED_PROXIES_ENV] = "fd00::/8";
  assert.equal(clientKey(req("fd00::1", "2001:db8::5")), "xff:2001:db8::5");
  process.env[TRUSTED_PROXIES_ENV] = "::ffff:10.0.0.0/104";
  assert.equal(clientKey(req("10.0.0.1", "203.0.113.10")), "xff:203.0.113.10");
  assert.equal(clientKey(req("8.8.8.8", "9.9.9.9")), "peer:8.8.8.8");
  for (const policy of ["::ffff:10.0.0.0/8", "::/1"]) {
    process.env[TRUSTED_PROXIES_ENV] = policy;
    assert.equal(clientKey(req("8.8.8.8", "9.9.9.9")), "peer:8.8.8.8", policy);
    assert.equal(clientKey(req("::ffff:8.8.8.8", "9.9.9.9")), "peer:8.8.8.8", policy);
  }
});

// The installed source is an immutable received predecessor, not a copied member
// of the current pin's own accepted list. CI fetches history for this contract.
test("installed predecessor callers survive the source export", () => {
  const predecessors = [
    ["946ccd2fafe934a0a58e7a92a441103ed25bddeb", "sha256:c064d697b343cdd02d29ae50bb60aaf198ca5a111edea390f1f60714c81507f0"],
    ["c60641e8ff2b94dd704307e57f5b6fe789ba0df7", "sha256:964ccc9d7603964b45acb45a90327c8bedd91ff4e6dde2be9940f089e4d3242b"],
    ["baf93f0b54245ae7328268bcc1fda910aa75ef63", "sha256:b6fd5506c092eb15647735cbf1a2890c5a647112bf21cbabf6d99ee09e654230"],
    ["de597fe4a9f0cafe03b44824750369a801697356", "sha256:c5fb4a46976957cd2253d97ec3a2c3ccb7b4e0c495e87c00243809cd5a65cec8"],
    ["fba21d6996d360f53762b72350e1c4bee2116e05", "sha256:701bf8b61589b0612dfb346d53c5760879154d6958a2e242e8737fac3d16a746"],
    ["f3b303827f74682ebfffb53c0d9b834ae9973ee6", "sha256:d40733c882746bfd5d7f88b656e44293b622bb374656f9db90e753c176b8abfb"],
    ["0caf2a0e1ae9077ff886a15554ded0ce04a22d1e", "sha256:dd777d6158e67fbf4609fa6681623f587fed094a143e6203cb83e85c5738e9d0"],
  ];
  for (const [commit, expectedDigest] of predecessors) {
    const prior = JSON.parse(execFileSync("git", ["show", `${commit}:server/foundry/activation/private-control-pin.json`], {cwd:root, encoding:"utf8", maxBuffer:4*1024*1024}));
    const descriptor = {base: prior.base, sourcePinSha256: prior.files["vendor/visitor-foundry-receiver/SOURCE-PIN.json"], closureDigest: digest(prior)};
    assert.equal(descriptor.closureDigest, expectedDigest);
    assert.ok(acceptedCallerPin(descriptor));
    assert.equal(acceptedCallerPin({...descriptor, sourcePinSha256: "0".repeat(64)}), false);
    assert.equal(acceptedCallerPin({...descriptor, base: "0".repeat(40)}), false);
    assert.equal(acceptedCallerPin({...descriptor, closureDigest: `sha256:${"0".repeat(64)}`}), false);
  }
});
