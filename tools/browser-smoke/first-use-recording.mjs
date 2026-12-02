import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import express from "express";
import { connectCdp, evaluate, navigate, setViewport } from "./chrome.mjs";
import { findChrome, unusedPort } from "./lib.mjs";

const dist = resolve(process.argv[2] || "client/dist");
const port = Number(process.argv[3]);
assert.ok(port, "Pass the loopback port used as VITE_SUPABASE_URL when building this fixture.");
const origin = `http://127.0.0.1:${port}`;
const id = "order_pi_recordingfixture";
const checkout = `/api/checkout/orders/${id}`;
const owner = "fixture-owner-session";
const offOwner = "fixture-other-session";
const artifact = Buffer.from("Existing private recording fixture\n");
const digest = value => createHash("sha256").update(value).digest("hex");
const recordingReads = [];
const app = express();
const authorize = req => req.get("authorization") === `Bearer ${owner}` ? 200 : req.get("authorization") ? 404 : 401;

app.get("/api/auth/me", (req, res) => {
  if (authorize(req) !== 200) return res.sendStatus(401);
  res.json({ uid: "fixture", email: "owner@example.test", emailVerified: true });
});
app.get("/rest/v1/orders", (req, res) => {
  assert.equal(authorize(req), 200);
  res.json([{ id, offer: "agent_first_use_report", label: "Agent first-use report", amount: 4900,
    status: "delivered", created_at: "2026-12-02T00:00:00.000Z" }]);
});
app.get(`${checkout}/delivery`, (req, res) => {
  const status = authorize(req);
  if (status !== 200) return res.sendStatus(status);
  res.json({ delivery: { reportUrl: `${origin}/fixture-report.pdf`, recordingUrl: `${origin}${checkout}/recording`, fixPrUrl: null } });
});
app.get("/fixture-report.pdf", (_req, res) => res.type("application/pdf").send("%PDF-fixture"));
app.get(`${checkout}/recording`, (req, res) => {
  assert.equal(req.originalUrl, `${checkout}/recording`);
  assert.equal(req.get("referer"), undefined);
  const status = authorize(req);
  recordingReads.push(status);
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  if (status !== 200) return res.sendStatus(status);
  return res.type("application/octet-stream").send(artifact);
});
app.get("/fixture-session", (_req, res) => res.type("html").send("<!doctype html><title>Recording test session</title>"));
app.use(express.static(dist));
app.get("/dashboard", (_req, res) => res.sendFile("index.html", { root: dist }));
const server = await new Promise((accept, reject) => {
  const listener = app.listen(port, "127.0.0.1", () => accept(listener));
  listener.on("error", reject);
});

async function until(check) {
  for (let index = 0; index < 80; index += 1) {
    const value = await check();
    if (value) return value;
    await delay(150);
  }
  throw new Error("Recording browser condition timed out");
}

const chromePort = await unusedPort();
const profile = await mkdtemp(join(tmpdir(), "sds-recording-browser-"));
const downloads = await mkdtemp(join(tmpdir(), "sds-recording-downloads-"));
const browser = spawn(findChrome(), ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  `--remote-debugging-port=${chromePort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
let cdp;
try {
  const page = await until(async () => {
    try { return (await (await fetch(`http://127.0.0.1:${chromePort}/json/list`)).json()).find(item => item.type === "page"); }
    catch { return null; }
  });
  cdp = await connectCdp(page.webSocketDebuggerUrl);
  await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await setViewport(cdp, { width: 375, height: 850, mobile: true });
  await navigate(cdp, origin + "/fixture-session");
  const setSession = token => evaluate(cdp, `(() => {
    const token = ${JSON.stringify(token)};
    const key = 'sb-127-auth-token';
    if (token) localStorage.setItem(key, JSON.stringify({ access_token: token, refresh_token: 'fixture-refresh',
      expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'fixture', email: 'owner@example.test' } }));
    else localStorage.removeItem(key);
    return true;
  })()`);
  await setSession(owner);
  await navigate(cdp, origin + "/dashboard");
  const button = text => `Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === ${JSON.stringify(text)})`;
  await until(() => evaluate(cdp, `Boolean(${button("Open your report")})`));
  await evaluate(cdp, `${button("Open your report")}.click()`);
  await until(() => evaluate(cdp, `Boolean(${button("Recording")})`));
  assert.equal(await evaluate(cdp, `document.querySelector('a[href$="/fixture-report.pdf"]')?.textContent`), "Report (PDF)");
  const click = () => evaluate(cdp, `${button("Recording")}.click()`);
  await click();
  const files = () => readdir(downloads).then(names => names.filter(name => !name.endsWith(".crdownload")));
  const [first] = await until(async () => { const names = await files(); return names.length === 1 && names; });
  const firstHash = digest(await readFile(join(downloads, first)));
  assert.equal(firstHash, digest(artifact));
  await rm(join(downloads, first));

  for (const [token, status] of [[offOwner, 404], [null, 401]]) {
    await setSession(token);
    await click();
    await until(() => evaluate(cdp, `Array.from(document.querySelectorAll('[role=alert]')).some(el => el.textContent.includes('Your recording could not open'))`));
    assert.equal(recordingReads.at(-1), status);
    assert.deepEqual(await files(), []);
  }

  await setSession(owner);
  await click();
  const [again] = await until(async () => { const names = await files(); return names.length === 1 && names; });
  assert.equal(digest(await readFile(join(downloads, again))), firstHash);
  assert.deepEqual(recordingReads, [200, 404, 401, 200]);
  console.log(JSON.stringify({ fixture: "mounted built dashboard with a local provider double", status: recordingReads,
    sameArtifact: true, artifactSha256: firstHash, pdfLinkPreserved: true }));
} finally {
  cdp?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  if (browser.exitCode === null && browser.signalCode === null) {
    browser.kill();
    await new Promise(resolve => browser.once("exit", resolve));
  }
  await Promise.all([rm(profile, { recursive: true, force: true }), rm(downloads, { recursive: true, force: true })]);
}
