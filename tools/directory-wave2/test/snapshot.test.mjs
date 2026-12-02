import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import { directoryEvidenceHash, receiveDirectoryRepresentations } from "../../installed-receiving/directory-representations.mjs";
import {
  createChecksHandler,
  createChecksSnapshot,
  readChecksSnapshot,
  renderCheckBadge,
  renderChecksMarkdown,
  writeChecksSnapshot,
} from "../index.mjs";
import { MCP, X402, NOW, PRIVATE_TEXT } from "./fixtures.mjs";

const published = new URL("../published/2026-12-02.json", import.meta.url);
const checkedAt = new Date(NOW).toISOString();
const rows = [
  { ...MCP, status: "checked", httpStatus: 200, protocolVersion: "2025-11-25", checkedAt },
  { ...X402, status: "checked", httpStatus: 402, x402Version: 2, route: "/extract", checkedAt },
];

function snapshot(evidence = "fixture", observations = rows) {
  return createChecksSnapshot(observations, { evidence, now: NOW });
}

async function localFile(t) {
  const dir = await mkdtemp(join(tmpdir(), "directory-checks-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, "checks.json") };
}

async function listen(t, app) {
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  return `http://127.0.0.1:${server.address().port}/api/directory/checks.json`;
}

function configuredFile(t, file) {
  const previous = process.env.SDS_DIRECTORY_CHECKS_FILE;
  if (file === undefined) delete process.env.SDS_DIRECTORY_CHECKS_FILE;
  else process.env.SDS_DIRECTORY_CHECKS_FILE = file;
  t.after(() => {
    if (previous === undefined) delete process.env.SDS_DIRECTORY_CHECKS_FILE;
    else process.env.SDS_DIRECTORY_CHECKS_FILE = previous;
  });
}

test("snapshot shares the directory subject and scoped observations without copying payload fields", async (t) => {
  const { file } = await localFile(t);
  const captured = snapshot();
  Object.assign(captured.mcp[0], { customer: PRIVATE_TEXT, certification: true, scope: ["unsafe"] });
  Object.assign(captured.x402[0].observations[0], { rawHeader: PRIVATE_TEXT, route: "/secret", network: PRIVATE_TEXT });
  await writeFile(file, JSON.stringify(captured));
  const shown = await readChecksSnapshot(file, { allowFixtures: true, now: NOW });
  assert.deepEqual(shown.mcp[0].subject, { org: "example", repo: "tools", host: "directory.example.com" });
  assert.deepEqual(shown.mcp[0].scope, ["mcp.tools.list"]);
  assert.equal(shown.mcp[0].certification, false);
  assert.equal(shown.mcp[0].livePayment, false);
  assert.equal(shown.x402[0].observations[0].route, undefined);
  assert.doesNotMatch(JSON.stringify(shown), /buyer@example|unsafe|\/secret/);
  await assert.rejects(readChecksSnapshot(file, { now: NOW }), /Invalid directory checks/);
});

test("missing, malformed, oversize and symlink snapshots are refused and the next write recovers", async (t) => {
  const { file, dir } = await localFile(t);
  await assert.rejects(readChecksSnapshot(file, { now: NOW }), { code: "ENOENT" });
  for (const invalid of [
    '{"broken":',
    " ".repeat(128 * 1024 + 1),
    JSON.stringify({ ...snapshot(), generatedAt: "2026-12-02T00:00:00Z" }),
    JSON.stringify({ ...snapshot(), x402: [snapshot().x402[0], snapshot().x402[0]] }),
  ]) {
    await writeFile(file, invalid);
    await assert.rejects(readChecksSnapshot(file, { allowFixtures: true, now: NOW }));
  }
  await writeChecksSnapshot(file, snapshot());
  const previous = await readFile(file, "utf8");
  const invalidRecord = snapshot();
  invalidRecord.x402[0].observations[0].httpStatus = 200;
  await assert.rejects(writeChecksSnapshot(file, invalidRecord));
  assert.equal(await readFile(file, "utf8"), previous);
  await symlink(file, join(dir, "alias.json"));
  await assert.rejects(readChecksSnapshot(join(dir, "alias.json"), { allowFixtures: true }), { code: "ELOOP" });
  assert.deepEqual((await readdir(dir)).sort(), ["alias.json", "checks.json"]);
});

test("the real Express handler negotiates Markdown and recovers from missing or rejected files", async (t) => {
  const { file } = await localFile(t);
  const app = express();
  app.get("/api/directory/checks.json", createChecksHandler({ file, now: () => NOW }));
  const url = await listen(t, app);
  const absent = await fetch(url);
  assert.equal(absent.status, 503);
  assert.equal(absent.headers.get("cache-control"), "no-store");
  await writeChecksSnapshot(file, snapshot());
  assert.equal((await fetch(url)).status, 503, "fixture evidence cannot be mounted");

  // Synthetic contract control. This file models the shape an operator would mount.
  const syntheticPublicRead = snapshot("public-read");
  await writeChecksSnapshot(file, syntheticPublicRead);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("vary"), "Accept");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), syntheticPublicRead);

  const md = await fetch(url, { headers: { accept: "application/json;q=0.3, text/markdown;q=0.8" } });
  assert.equal(md.status, 200);
  assert.match(md.headers.get("content-type"), /^text\/markdown; charset=utf-8$/i);
  const markdown = await md.text();
  assert.match(markdown, /Dated checks of public agent tools and payment endpoints\. Free to browse\./);
  assert.match(markdown, /First page of the tool list \(MCP\) · List received · 2026-12-01 · MCP 2025-11-25/);
  assert.match(markdown, /Unsigned GET challenge \(x402\) at `\/extract` · Challenge received · 2026-12-01/);
  assert.doesNotMatch(markdown, /certified|buyer@example|[–—]/);
  assert.equal((await fetch(url, { headers: { accept: "image/svg+xml" } })).status, 406);
  assert.equal((await fetch(url, { method: "HEAD" })).status, 200);
  await writeFile(file, "bad");
  assert.equal((await fetch(url)).status, 503);
  await writeChecksSnapshot(file, syntheticPublicRead);
  assert.equal((await fetch(url)).status, 200);
});

test("the unconfigured production mount serves the retained public read in both Accept orders", async (t) => {
  const { createSdsApp } = await import("../../../server/app.js");
  configuredFile(t);
  const now = Date.now();
  const expected = await readChecksSnapshot(published, { now });
  const url = await listen(t, createSdsApp({ care: null }));
  const receiving = await receiveDirectoryRepresentations((path, options) => fetch(new URL(path, url), options),
    { evidenceSha256: directoryEvidenceHash(expected) });
  assert.deepEqual(receiving.ordered.map(result => result.status), [200, 200, 200, 200]);
  for (const accept of ["text/markdown", "application/json", "application/json", "text/markdown"]) {
    const response = await fetch(url, { headers: { accept } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("vary"), /\bAccept\b/i);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-type"), accept + "; charset=utf-8");
    if (accept === "application/json") assert.deepEqual(await response.json(), expected);
    else assert.equal(await response.text(), renderChecksMarkdown(expected));
  }
  assert.equal((await fetch(url, { headers: { accept: "image/svg+xml" } })).status, 406);
});

test("the configured production mount refuses missing, fixture and malformed files until restored", async (t) => {
  const { createSdsApp } = await import("../../../server/app.js");
  const { file } = await localFile(t);
  configuredFile(t, file);
  const url = await listen(t, createSdsApp({ care: null, directoryChecks: { now: () => NOW } }));
  const markdown = () => fetch(url, { headers: { accept: "text/markdown" } });
  assert.equal((await markdown()).status, 503);
  const absent = await fetch(url);
  assert.equal(absent.status, 503);
  assert.equal(absent.headers.get("cache-control"), "no-store");
  await assert.rejects(receiveDirectoryRepresentations((path, options) => fetch(new URL(path, url), options)),
    /api\/directory\/checks\.json text\/markdown/);

  await writeChecksSnapshot(file, snapshot());
  assert.equal((await fetch(url)).status, 503);
  assert.equal((await markdown()).status, 503);

  const readback = snapshot("public-read");
  await writeChecksSnapshot(file, readback);
  for (const accept of ["application/json", "text/markdown", "text/markdown", "application/json"]) {
    const response = await fetch(url, { headers: { accept } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("vary"), "Accept");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-type"), accept + "; charset=utf-8");
    if (accept === "application/json") assert.deepEqual(await response.json(), readback);
    else assert.equal(await response.text(), renderChecksMarkdown(readback));
  }
  assert.equal((await fetch(url, { headers: { accept: "image/svg+xml" } })).status, 406);

  await writeFile(file, "broken");
  assert.equal((await fetch(url)).status, 503);
  assert.equal((await markdown()).status, 503);
  await writeChecksSnapshot(file, readback);
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await markdown()).status, 200);
});

test("the production static mount serves the dated read and both generated badges", async (t) => {
  const { mountProductionClient } = await import("../../../server/lib/spa-client.js");
  const raw = JSON.parse(await readFile(published, "utf8"));
  const readback = await readChecksSnapshot(published, { now: Date.parse(raw.generatedAt) });
  assert.equal(readback.evidence, "public-read");
  assert.equal(readback.mcp.length, 1);
  assert.equal(readback.x402.length, 1);
  const [mcp] = readback.mcp;
  const [x402] = readback.x402;
  const app = express();
  mountProductionClient(app, fileURLToPath(new URL("../../../client/dist", import.meta.url)));
  const url = await listen(t, app);

  for (const [path, mime, expected] of [
    ["checks.md", "text/markdown", renderChecksMarkdown(readback)],
    [`mcp/${mcp.subjectKey}.svg`, "image/svg+xml", renderCheckBadge(mcp)],
    [`x402/${x402.subjectKey}.svg`, "image/svg+xml", renderCheckBadge(x402)],
  ]) {
    const response = await fetch(new URL(`/directory-checks/${path}`, url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type").split(";")[0], mime);
    assert.equal(await response.text(), expected);
  }
  assert.equal((await fetch(new URL("/directory-checks/missing.svg", url))).status, 404);
});

test("dates remain visible across successful, refused and historical badges", () => {
  const old = "2026-10-01T00:00:00.000Z";
  const data = snapshot("fixture", [
    rows[0],
    { ...rows[1], status: "protocol-refused", httpStatus: 402, reason: "challenge", checkedAt: old },
  ]);
  const checked = renderCheckBadge(data.mcp[0]);
  const historical = renderCheckBadge(data.x402[0]);
  assert.match(checked, /List received · 2026-12-01/);
  assert.match(checked, /First page of the tool list/);
  assert.match(historical, /Protocol response needs review · 2026-10-01 · Historical/);
  assert.match(historical, /Unsigned GET challenge/);
  assert.doesNotMatch(checked + historical + renderChecksMarkdown(data), /certified|certificate|[–—]|<script/);
});
