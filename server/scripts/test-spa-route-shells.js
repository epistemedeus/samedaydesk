import assert from "node:assert/strict";
import { gatewayAvailability, gatewayGuideBlock, readGatewayState } from "../lib/paid-gateway-availability.js";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import express from "express";
import { mountProductionClient } from "../lib/spa-client.js";
import { SPA_HISTORY_ROUTES } from "../lib/spa-fallback.js";
import {
  RECEIPT_ROUTE_SHELLS,
  HOME_CANONICAL,
  HOME_DESCRIPTION,
  HOME_TITLE,
  NOT_FOUND_SHELL,
  SPA_ROUTE_SHELLS,
  applyRouteShell,
  buyFirstRenderPath,
  generateRouteShellsFromIndex,
  inspectHtmlShell,
  publicFirstRenderPath,
  publicFirstRenderQueryAllowed,
  shellFilePath,
  writeRouteShells,
} from "../lib/spa-route-shells.js";
import {
  applyMachineMetadata,
  COMPARE_QUICKSTART,
  EXPLICIT_RECORD_SKILL,
  FOR_AGENTS_SHELL,
  MERCHANT_PIN,
  OBSERVE_QUICKSTART,
  RECORD_QUICKSTART,
  REUSE_QUICKSTART,
  RECURRING_QUICKSTART,
  X402_SHELL,
} from "../../client/src/data/machineEntry.mjs";

const DECLARED_REACT_ROUTES = Object.freeze([
  "/",
  "/tools/ai-readiness",
  "/x402",
  "/x402/seller-conformance",
  "/x402/verified",
  "/first-use-report",
  "/for-agents",
  "/for-agents/record-repeat",
  "/for-agents/distribution-repair",
  "/for-agents/consumer-repeat",
  "/for-agents/useful-jobs",
  "/receipts",
  "/login",
  "/signup",
  "/dashboard",
  "/checkout",
  "/care/buy",
  "/care/intake",
  "/care/subscription",
  "/terms",
  "/privacy",
]);

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE_INDEX = readFileSync(join(here, "../../client/index.html"), "utf8");
const LLMS_TXT = readFileSync(join(here, "../../client/public/llms.txt"), "utf8");
const BUNDLE_SRC = "/assets/index-8f3a1b2c.js";
const BUNDLE_CSS = "/assets/index-8f3a1b2c.css";
const HOME_H1 = "SameDayDesk: make your business usable by AI";

test("the AI search guide CTA links only to the free checker and the current catalog", () => {
  for (const directory of ["public", "dist"]) {
    const html = readFileSync(join(here, "../../client", directory, "guides/get-cited-by-ai-search.html"), "utf8");
    const cta = html.match(/<div class="cta">([\s\S]*?)<\/div>/)?.[1];
    assert.ok(cta, directory);
    assert.deepEqual([...cta.matchAll(/\bhref="([^"]+)"/g)].map(([, href]) => href),
      ["/tools/ai-readiness", "https://samedaydesk.com/"], directory);
    assert.doesNotMatch(cta, /Fix Pack|Visibility Audit|Readiness Kit|SchemaForge|\b\d+\s+USD\b/i, directory);
  }
});

test("sitemap lists canonical documentation introductions, not their duplicate directory indexes", () => {
  const publicDir = join(here, "../../client/public");
  const sitemap = readFileSync(join(publicDir, "sitemap.xml"), "utf8");
  const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  for (const directory of ["docs/x402-sdk", "docs-lab/gopherjs"]) {
    const alias = `https://samedaydesk.com/${directory}/`;
    const index = inspectHtmlShell(readFileSync(join(publicDir, directory, "index.html"), "utf8"));
    assert.notEqual(index.canonical, alias, directory);
    assert.equal(new URL(index.canonical).origin, "https://samedaydesk.com");
    assert.ok(locations.includes(index.canonical), `${directory}: canonical URL missing from sitemap`);
    assert.equal(locations.includes(alias), false, `${directory}: duplicate alias listed in sitemap`);
    const target = inspectHtmlShell(readFileSync(join(publicDir, new URL(index.canonical).pathname), "utf8"));
    assert.equal(target.canonical, index.canonical, `${directory}: canonical target must self-canonicalize`);
  }
});

function asBuiltIndex(source = SOURCE_INDEX) {
  assert.match(source, /<script type="module" src="\/src\/main\.tsx"><\/script>/);
  return source.replace(
    '<script type="module" src="/src/main.tsx"></script>',
    `<script type="module" crossorigin src="${BUNDLE_SRC}"></script>\n    <link rel="stylesheet" crossorigin href="${BUNDLE_CSS}">`,
  );
}

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function request(port, path, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          type: res.headers["content-type"] || "",
          location: res.headers.location || "",
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function waitForServer(child, expected) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${output}`)), 5_000);
    const collect = (chunk) => {
      output += chunk.toString("utf8");
      if (output.includes(expected)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}: ${output}`));
    });
  });
}

function assertRouteDocument(body, route) {
  const info = inspectHtmlShell(body);
  assert.equal(info.title, route.title);
  assert.equal(info.description, route.description);
  assert.equal(info.canonical, route.canonical);
  assert.equal(info.ogUrl, route.canonical);
  assert.equal(info.ogTitle, route.title);
  assert.equal(info.ogDescription, route.description);
  assert.equal(info.twitterTitle, route.title);
  assert.equal(info.twitterDescription, route.description);
  assert.notEqual(info.title, HOME_TITLE);
  assert.notEqual(info.canonical, HOME_CANONICAL);
  assert.notEqual(info.description, HOME_DESCRIPTION);
  assert.equal(info.ogUrl === HOME_CANONICAL, false);
  assert.match(info.noscript, /<h1>/);
  assert.equal(info.noscript.includes(HOME_H1), false);
  assert.equal(body.includes("hasOfferCatalog"), false);
  assert.equal(body.includes("Agent Workflow Integration"), false);
  assert.match(body, /<div id="root">/);
  assert.match(body, new RegExp(BUNDLE_SRC.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(info.scripts.includes(BUNDLE_SRC), true);
  const jsonLd = JSON.parse(info.jsonLdRaw[0]);
  const webpage = jsonLd["@graph"].find((node) => node["@type"] === "WebPage");
  assert.equal(webpage.url, route.canonical);
  assert.equal(webpage.name, route.title);
}

test("catalog is exact, unique, and sufficient to add another public SPA route", () => {
  assert.deepEqual(SPA_HISTORY_ROUTES, DECLARED_REACT_ROUTES);
  assert.deepEqual(
    SPA_ROUTE_SHELLS.map((route) => route.path),
    [
      "/x402", "/x402/seller-conformance", "/x402/verified", "/tools/ai-readiness", "/first-use-report", "/for-agents",
      "/receipts",
      "/for-agents/record-repeat",
      "/for-agents/distribution-repair",
      "/for-agents/consumer-repeat",
      "/for-agents/useful-jobs",
      "/terms", "/privacy", "/login", "/signup", "/dashboard", "/checkout",
      "/care/buy", "/care/intake", "/care/subscription",
    ],
  );
  for (const route of SPA_ROUTE_SHELLS) {
    assert.equal(SPA_HISTORY_ROUTES.includes(route.path), true, route.path);
  }
  const extra = {
    path: "/new-public-page",
    title: "New public page | SameDayDesk",
    description: "A truthful description of the new public page.",
    canonical: "https://samedaydesk.com/new-public-page",
    crawlerHtml: "<h1>New public page</h1><p>Concise crawler copy for the new route.</p>",
  };
  const html = applyRouteShell(asBuiltIndex(), extra);
  const info = inspectHtmlShell(html);
  assert.equal(info.title, extra.title);
  assert.equal(info.canonical, extra.canonical);
  assert.equal(info.description, extra.description);
  assert.equal(info.ogUrl, extra.canonical);
  assert.match(info.noscript, /New public page/);
  assert.equal(info.title.includes("agent commerce, built and shipped"), false);
  assert.equal(html.includes("<!doctype html>"), true);
});

test("apex machine documentation separates free and paid MCP and points to current offers", () => {
  assert.match(LLMS_TXT, /Free MCP server\]\(https:\/\/samedaydesk\.com\/mcp\)/);
  assert.match(LLMS_TXT, /^- \[Start file for agents\]\(https:\/\/samedaydesk\.com\/start\.md\)/m);
  assert.match(LLMS_TXT, /https:\/\/agents\.samedaydesk\.com\/mcp/);
  const gateway = readGatewayState();
  assert.ok(LLMS_TXT.includes(gatewayGuideBlock(gateway)), "guide must use the received dependency state");
  if (gateway.state !== "available") {
    assert.doesNotMatch(LLMS_TXT, /Practical paid job:/);
    assert.match(LLMS_TXT, /https:\/\/samedaydesk\.com\/discovery\/useful-jobs\.json/);
  }
  assert.match(LLMS_TXT, /https:\/\/samedaydesk\.com\/for-agents/);
  assert.match(LLMS_TXT, /local comparison/);
  assert.equal(LLMS_TXT.includes("Twenty-two canonical"), false);
  assert.doesNotMatch(LLMS_TXT, /buy\.stripe\.com/);
});

test("for-agents shell, React route, and machineEntry share one copy authority", () => {
  const route = SPA_ROUTE_SHELLS.find((item) => item.path === "/for-agents");
  assert.equal(route.title, FOR_AGENTS_SHELL.title);
  assert.equal(route.description, FOR_AGENTS_SHELL.description);
  assert.equal(route.canonical, FOR_AGENTS_SHELL.canonical);
  assert.equal(route.crawlerHtml, FOR_AGENTS_SHELL.crawlerHtml);
  assert.equal(SPA_ROUTE_SHELLS[0].title, X402_SHELL.title);
  assert.equal(SPA_ROUTE_SHELLS[0].description, X402_SHELL.description);
  assert.match(route.crawlerHtml, /POST \/extract\/batch/);
  assert.match(route.crawlerHtml, /0\.01 USDC/);
  assert.equal(route.crawlerHtml.includes(OBSERVE_QUICKSTART), true);
  assert.equal(route.crawlerHtml.includes(COMPARE_QUICKSTART), true);
  assert.equal(route.crawlerHtml.includes(RECORD_QUICKSTART), true);
  assert.equal(route.crawlerHtml.includes(REUSE_QUICKSTART), true);
  assert.equal(route.crawlerHtml.includes(RECURRING_QUICKSTART), true);
  assert.equal(route.crawlerHtml.includes(EXPLICIT_RECORD_SKILL), true);
  assert.match(route.crawlerHtml, /fixtures\/record\/required-sku\/mapping.json/);
  assert.equal(route.crawlerHtml.includes(MERCHANT_PIN), true);
  assert.match(route.crawlerHtml, /npm ci/);
  assert.match(route.crawlerHtml, /npm start/);
  assert.match(route.crawlerHtml, /page-change/);
  assert.match(route.crawlerHtml, /reconcile it rather than paying again/);
  assert.match(route.crawlerHtml, /https:\/\/agents\.samedaydesk\.com\/api\/actions/);
  assert.match(route.crawlerHtml, /https:\/\/agents\.samedaydesk\.com\/healthz/);
  assert.match(route.crawlerHtml, /Job 4\. Save a result so the next agent can reuse it/);
  assert.match(route.crawlerHtml, /Job 5\. Recurring page, issue, and buyer-setup recipes/);
  assert.match(route.crawlerHtml, /immutable prior/);
  assert.match(route.crawlerHtml, /copies only the fields you choose/);
  assert.match(route.crawlerHtml, /neomorphic\.task-memory\.observation\.v1/);
  assert.match(route.crawlerHtml, /--opt-in/);
  assert.equal(route.crawlerHtml.includes("Twenty-two"), false);
  assert.equal(route.crawlerHtml.includes("hasOfferCatalog"), false);
  const routes = readFileSync(join(here, "../../client/src/public-pages.ts"), "utf8");
  assert.match(routes, /\["\/for-agents", "src\/pages\/ForAgents\.tsx", \(\) => import\("\.\/pages\/ForAgents"\)\]/);
  const react = readFileSync(join(here, "../../client/src/pages/ForAgents.tsx"), "utf8");
  for (const copy of [route.crawlerHtml, react]) {
    assert.match(copy, /Node\.js 22/);
    assert.match(copy, /organization\/contact examples/);
    assert.match(copy, /missing .*sku.*email.*optional/s);
    assert.match(copy, /required-field\s+example/);
    assert.match(copy, /writes.*three artifacts.*exits 1/s);
    assert.match(copy, /show the price and terms first and sign nothing/);
    assert.match(copy, /fixtures\/authorization-batch.json/);
    assert.match(copy, /reconcile it rather than paying again/);
    assert.doesNotMatch(copy, /untrusted until you reconcile|No-key fixture quickstart/);
  }
  assert.match(route.crawlerHtml, /node --version # must report v22\.x/);
});

test("client metadata transitions match route shells and restore prior attributes", () => {
  const elements = new Map();
  const document = {
    title: HOME_TITLE,
    querySelector(selector) {
      if (!elements.has(selector)) {
        const attributes = new Map();
        elements.set(selector, {
          getAttribute: (name) => attributes.get(name) ?? null,
          setAttribute: (name, value) => attributes.set(name, value),
          removeAttribute: (name) => attributes.delete(name),
        });
      }
      return elements.get(selector);
    },
  };
  for (const shell of [FOR_AGENTS_SHELL, X402_SHELL, FOR_AGENTS_SHELL]) {
    const restore = applyMachineMetadata(document, shell);
    assert.equal(document.title, shell.title);
    for (const [selector, attribute, value] of [
      ['link[rel="canonical"]', 'href', shell.canonical],
      ['meta[property="og:url"]', 'content', shell.canonical],
      ['meta[property="og:title"]', 'content', shell.title],
      ['meta[name="twitter:title"]', 'content', shell.title],
      ['meta[name="description"]', 'content', shell.description],
      ['meta[property="og:description"]', 'content', shell.description],
      ['meta[name="twitter:description"]', 'content', shell.description],
    ]) assert.equal(document.querySelector(selector).getAttribute(attribute), value);
    restore();
    assert.equal(document.title, HOME_TITLE);
    assert.equal(document.querySelector('link[rel="canonical"]').getAttribute('href'), null);
  }
  for (const [page, shell] of [['ForAgents', 'FOR_AGENTS_SHELL'], ['Mcp', 'X402_SHELL']]) {
    const source = readFileSync(join(here, `../../client/src/pages/${page}.tsx`), 'utf8');
    assert.ok(source.includes(`applyMachineMetadata(document, ${shell})`));
  }
});

test("sitemap lists /for-agents once with the existing /x402 loc", () => {
  const sitemap = readFileSync(join(here, "../../client/public/sitemap.xml"), "utf8");
  const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.equal(locations.filter((loc) => loc === "https://samedaydesk.com/for-agents").length, 1);
  assert.equal(locations.includes("https://samedaydesk.com/x402"), true);
  assert.equal(locations.includes("https://samedaydesk.com/"), true);
});

test("generator derives route shells from the built index.html without rewriting the homepage", (t) => {
  const dist = mkdtempSync(join(tmpdir(), "route-shells-gen-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const built = asBuiltIndex();
  writeFileSync(join(dist, "index.html"), built);

  // The catalog, one shell per tape entry (/receipts/<id>), and the 404.
  const generated = generateRouteShellsFromIndex(built);
  assert.equal(generated.length, SPA_ROUTE_SHELLS.length + RECEIPT_ROUTE_SHELLS.length + 1);
  for (const item of generated) {
    assertRouteDocument(item.html, item.route);
  }

  const written = writeRouteShells(dist);
  assert.equal(written.length, SPA_ROUTE_SHELLS.length + RECEIPT_ROUTE_SHELLS.length + 1);
  assert.equal(readFileSync(join(dist, "index.html"), "utf8"), built);
  const home = inspectHtmlShell(readFileSync(join(dist, "index.html"), "utf8"));
  assert.equal(home.title, HOME_TITLE);
  assert.equal(home.canonical, HOME_CANONICAL);
  assert.equal(home.description, HOME_DESCRIPTION);
  assert.match(home.noscript, new RegExp(HOME_H1));

  const x402 = inspectHtmlShell(readFileSync(join(dist, written[0].relativeFile), "utf8"));
  assert.equal(x402.title, SPA_ROUTE_SHELLS[0].title);
  assert.match(x402.noscript, /No API key, subscription or account/);
  assert.match(x402.noscript, /for-agents/);
  const forAgents = written.find((entry) => entry.path === "/for-agents");
  const forAgentsHtml = inspectHtmlShell(readFileSync(join(dist, forAgents.relativeFile), "utf8"));
  assert.equal(forAgentsHtml.title, FOR_AGENTS_SHELL.title);
  assert.equal(forAgentsHtml.canonical, FOR_AGENTS_SHELL.canonical);
  assert.match(forAgentsHtml.noscript, /Job 1\. Fetch fields from up to five pages/);
  assert.match(forAgentsHtml.noscript, /Job 2\. Compare explicit fields from two already-held observations/);
  assert.match(forAgentsHtml.noscript, /Job 3\. Map already-held JSON into buyer records/);
  assert.match(forAgentsHtml.noscript, /Job 4\. Save a result so the next agent can reuse it/);
  assert.match(forAgentsHtml.noscript, /Job 5\. Recurring page, issue, and buyer-setup recipes/);
  assert.equal(forAgentsHtml.noscript.includes(REUSE_QUICKSTART), true);
  assert.equal(forAgentsHtml.noscript.includes(RECURRING_QUICKSTART), true);
  assert.equal(forAgentsHtml.noscript.includes(OBSERVE_QUICKSTART), true);
  assert.equal(forAgentsHtml.noscript.includes(COMPARE_QUICKSTART), true);
  assert.equal(forAgentsHtml.noscript.includes(RECORD_QUICKSTART), true);
  assert.equal(forAgentsHtml.jsonLdRaw.join("").includes("Offer"), false);
  assert.equal(forAgentsHtml.jsonLdRaw.join("").includes("FAQPage"), false);
  assert.equal(forAgentsHtml.jsonLdRaw.join("").includes("Review"), false);
  const seller = inspectHtmlShell(readFileSync(join(dist, written[1].relativeFile), "utf8"));
  assert.match(seller.noscript, /Find out why AI agents can't pay you, and what to change/);
  for (const copy of [seller.description, seller.noscript]) {
    assert.match(copy, /0\.01 USDC/);
    assert.match(copy, /written report on one\s+public GET with recommended fixes is 490 USD/);
    assert.doesNotMatch(copy, /fixed repair|keep fixing it/i);
  }
  const verified = inspectHtmlShell(readFileSync(join(dist, written[2].relativeFile), "utf8"));
  assert.equal(verified.title, "Historical x402 route prices | SameDayDesk");
  assert.match(verified.description, /what each route cost when it was checked/);
  assert.match(verified.noscript, /<h1>What each route cost when checked<\/h1>/);
  assert.ok(verified.noscript.includes('href="https://samedaydesk.com/x402">Current prices and quote</a>'));
  assert.doesNotMatch(verified.noscript + verified.description, /live 402 terms|last seven days/i);
  const tool = inspectHtmlShell(readFileSync(shellFilePath(dist, "/tools/ai-readiness"), "utf8"));
  assert.match(tool.noscript, /Free, with no signup or email/);
  const firstUse = inspectHtmlShell(readFileSync(shellFilePath(dist, "/first-use-report"), "utf8"));
  assert.doesNotMatch(firstUse.noscript, /checkout|Order the report/i);
  assert.match(firstUse.noscript, /https:\/\/samedaydesk\.com\/first-use-report#request/);
  assert.match(firstUse.noscript, /https:\/\/samedaydesk\.com\/#task/);
  assert.match(firstUse.noscript, /Request the 49 USD report/);
  assert.match(firstUse.noscript, /one public HTTPS URL, the task and the expected result/);
  assert.match(firstUse.noscript, /github\.com\/VishAlgoDev\/praman-desk\/issues\/1/);
  for (const routePath of ["/login", "/signup", "/dashboard", "/checkout"]) {
    const item = written.find((entry) => entry.path === routePath);
    assert.equal(inspectHtmlShell(readFileSync(join(dist, item.relativeFile), "utf8")).robots, "noindex,follow");
  }
});

test("production Express serves exact route shells, 200s every declared React route, and 404s unknown HTML with the SPA index", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "route-shells-http-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const built = asBuiltIndex();
  writeFileSync(join(dist, "index.html"), built);
  writeFileSync(join(dist, "robots.txt"), "User-agent: *\nAllow: /\n");
  writeFileSync(join(dist, "skillguard.html"), "<!doctype html><title>SkillGuard</title>");
  mkdirSync(join(dist, "docs", "x402-sdk"), { recursive: true });
  writeFileSync(join(dist, "docs", "x402-sdk", "llms.txt"), "# sdk\n");
  mkdirSync(join(dist, "x402"), { recursive: true });
  writeFileSync(join(dist, "x402", "index.html"), "<!doctype html><title>DECOY DIRECTORY INDEX</title>");
  mkdirSync(join(dist, "tools", "ai-readiness"), { recursive: true });
  writeFileSync(join(dist, "tools", "ai-readiness", "index.html"), "<!doctype html><title>DECOY TOOLS INDEX</title>");
  writeRouteShells(dist);

  const staticOnly = express();
  staticOnly.use(express.static(dist));
  const staticServer = await listen(staticOnly);
  t.after(() => new Promise((resolve) => staticServer.server.close(resolve)));
  const redirected = await request(staticServer.port, "/x402");
  assert.equal(redirected.status, 301);
  assert.equal(redirected.location, "/x402/");

  const app = express();
  mountProductionClient(app, dist);
  const { server, port } = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const home = await request(port, "/");
  assert.equal(home.status, 200);
  assert.match(home.type, /html/);
  assert.equal(home.body, built);
  const homeInfo = inspectHtmlShell(home.body);
  assert.equal(homeInfo.title, HOME_TITLE);
  assert.equal(homeInfo.canonical, HOME_CANONICAL);
  assert.equal(homeInfo.description, HOME_DESCRIPTION);
  assert.equal(homeInfo.ogUrl, HOME_CANONICAL);
  assert.match(homeInfo.noscript, new RegExp(HOME_H1));

  const shellByPath = new Map(SPA_ROUTE_SHELLS.map((route) => [route.path, route]));
  for (const routePath of DECLARED_REACT_ROUTES) {
    const res = await request(port, routePath);
    assert.equal(res.status, 200, routePath);
    assert.match(res.type, /html/, routePath);
    assert.equal(res.location, "", routePath);
    assert.match(res.body, /<div id="root">/, routePath);
    assert.match(res.body, new RegExp(BUNDLE_SRC.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), routePath);
    const shell = shellByPath.get(routePath);
    if (shell) {
      assert.notEqual(res.body, built, routePath);
      assert.equal(res.body.includes("DECOY"), false, routePath);
      assertRouteDocument(res.body, shell);
    } else {
      assert.equal(res.body, built, routePath);
    }
  }

  const unknownHuman = await request(port, "/this-path-does-not-exist-xyz");
  assert.equal(unknownHuman.status, 404);
  assert.notEqual(unknownHuman.status, 200);
  assert.match(unknownHuman.type, /html/);
  assert.notEqual(unknownHuman.body, built);
  assertRouteDocument(unknownHuman.body, NOT_FOUND_SHELL);
  assert.equal(inspectHtmlShell(unknownHuman.body).robots, "noindex,follow");
  assert.equal(unknownHuman.body.includes(HOME_H1), false);
  assert.match(unknownHuman.body, /<div id="root">/);
  assert.match(unknownHuman.body, new RegExp(BUNDLE_SRC.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  const wellKnown = await request(port, "/.well-known/ai-plugin.json");
  assert.equal(wellKnown.status, 404);
  assert.match(wellKnown.type, /text\/plain/);
  assert.equal(wellKnown.body, "Not found\n");
  assert.equal(wellKnown.body.includes("spa"), false);
  assert.equal(wellKnown.body.includes(HOME_TITLE), false);

  const missingJson = await request(port, "/this-path-does-not-exist.json");
  assert.equal(missingJson.status, 404);

  const nested = await request(port, "/docs/x402-sdk/llms.txt");
  assert.equal(nested.status, 200);
  assert.match(nested.body, /sdk/);

  const skillguard = await request(port, "/skillguard");
  assert.equal(skillguard.status, 200);
  assert.match(skillguard.body, /SkillGuard/);
});

test("canonical public HTML is selected without replacing query variants, private routes or 404s", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "route-first-render-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  writeFileSync(join(dist, "index.html"), asBuiltIndex());
  writeRouteShells(dist);
  for (const route of ["/", "/x402/seller-conformance", "/checkout"]) {
    const target = publicFirstRenderPath(dist, route);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `<html><head><meta name="sdd-public-first-render" content="${route}"></head></html>`);
  }
  const app = express();
  mountProductionClient(app, dist);
  const { server, port } = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  for (const route of ["/", "/x402/seller-conformance"]) {
    assert.match((await request(port, route)).body, /sdd-public-first-render/);
    assert.doesNotMatch((await request(port, `${route}?resolved=example`)).body, /sdd-public-first-render/);
  }
  assert.doesNotMatch((await request(port, "/checkout")).body, /sdd-public-first-render/);
  assert.equal((await request(port, "/route-shells/.public-first-render/home.html")).status, 404);
  const missing = await request(port, "/no-such-public-route");
  assert.equal(missing.status, 404);
  assert.doesNotMatch(missing.body, /sdd-public-first-render/);
});

test("public first render keeps harmless campaign tags and falls back for other queries", async (t) => {
  assert.equal(publicFirstRenderQueryAllowed({}), true);
  assert.equal(publicFirstRenderQueryAllowed({ utm_source: "github", utm_medium: "skill", utm_campaign: "pdf-proof-diff" }), true);
  assert.equal(publicFirstRenderQueryAllowed({ utm_source: "public-apis" }), true);
  assert.equal(publicFirstRenderQueryAllowed({ resolved: "example" }), false);
  assert.equal(publicFirstRenderQueryAllowed({ selected: "private" }), false);
  assert.equal(publicFirstRenderQueryAllowed({ lang: "en" }), false);
  assert.equal(publicFirstRenderQueryAllowed({ utm_source: "github", offer: "agent_workflow" }), false);
  assert.equal(publicFirstRenderQueryAllowed({ utm_source: ["github", "other"] }), false);
  assert.equal(publicFirstRenderQueryAllowed({ utm_source: "" }), false);
  assert.equal(publicFirstRenderQueryAllowed({ utm_source: "not accepted" }), false);
  assert.equal(publicFirstRenderQueryAllowed(null), false);

  const dist = mkdtempSync(join(tmpdir(), "route-first-render-utm-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  writeFileSync(join(dist, "index.html"), asBuiltIndex());
  writeRouteShells(dist);
  for (const route of ["/", "/x402/seller-conformance"]) {
    const target = publicFirstRenderPath(dist, route);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `<html><head><meta name="sdd-public-first-render" content="${route}"></head><body>${route}</body></html>`);
  }
  const app = express();
  mountProductionClient(app, dist);
  const { server, port } = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const tagged = "/?utm_source=github&utm_medium=skill&utm_campaign=pdf-proof-diff";
  for (const path of ["/", tagged, "/?utm_source=public-apis", "/x402/seller-conformance?utm_medium=skill"]) {
    const response = await request(port, path);
    assert.equal(response.status, 200, path);
    assert.match(response.body, /sdd-public-first-render/, path);
    assert.equal(response.body.includes("utm_"), false, path);
    assert.equal(response.body.includes("pdf-proof-diff"), false, path);
  }
  const head = await request(port, tagged, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, "");

  for (const path of [
    "/?resolved=example",
    "/?selected=private",
    "/?lang=en",
    "/?utm_source=github&utm_source=other",
    "/?utm_source=",
    "/?utm_source=github&offer=agent_workflow",
    "/x402/seller-conformance?resolved=example",
    "/checkout?offer=agent_workflow",
    "/checkout?offer=agent_workflow&utm_source=github",
  ]) {
    const response = await request(port, path);
    assert.equal(response.status, 200, path);
    assert.doesNotMatch(response.body, /sdd-public-first-render/, path);
  }

  const recovered = await request(port, tagged);
  assert.match(recovered.body, /sdd-public-first-render/);
  assert.equal((await request(port, "/no-such-public-route?utm_source=github")).status, 404);
});

test("a buy page first render is served only for its exact offer query", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "route-buy-render-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  writeFileSync(join(dist, "index.html"), asBuiltIndex());
  writeRouteShells(dist);
  const target = buyFirstRenderPath(dist, "agent_front_door");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, '<html><head><meta name="sdd-buy-first-render" content="agent_front_door"></head></html>');
  assert.throws(() => buyFirstRenderPath(dist, "../home"));
  const app = express();
  app.use("/care", (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
    next();
  });
  mountProductionClient(app, dist);
  const { server, port } = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  for (const method of ["GET", "HEAD"]) {
    const response = await request(port, "/care/buy?offer=agent_front_door", method);
    assert.equal(response.status, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    assert.equal(response.headers["x-robots-tag"], "noindex, nofollow");
    if (method === "GET") assert.match(response.body, /sdd-buy-first-render/);
  }
  assert.equal((await request(port, "/")).headers["cache-control"], "no-cache");
  for (const variant of ["/care/buy", "/care/buy?offer=agent_storefront", "/care/buy?offer=agent_front_door&left=1", "/care/buy?offer=..%2Fhome"]) {
    assert.doesNotMatch((await request(port, variant)).body, /sdd-buy-first-render/, variant);
  }
});

test("compiled homepage and payment setup use their own metadata and purchase entry", async (t) => {
  const dist = join(here, "../../client/dist");
  const app = express();
  mountProductionClient(app, dist);
  const { server, port } = await listen(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const home = await request(port, "/");
  assert.equal(home.status, 200);
  assert.match(home.body, /name="sdd-public-first-render" content="\/"/);
  const taggedHome = await request(port, "/?utm_source=github&utm_medium=skill&utm_campaign=pdf-proof-diff");
  assert.equal(taggedHome.status, 200);
  assert.equal(taggedHome.body, home.body);
  assert.match(taggedHome.body, /id="task"/);
  assert.match(taggedHome.body, /What must work\?/);
  assert.match(taggedHome.body, /\/checkout\?offer=agent_workflow/);
  assert.equal(taggedHome.body.includes("pdf-proof-diff"), false);
  const ordinaryCheckout = await request(port, "/checkout");
  const dynamicCheckout = await request(port, "/checkout?offer=agent_workflow");
  const taggedCheckout = await request(port, "/checkout?offer=agent_workflow&utm_source=github&utm_medium=skill&utm_campaign=pdf-proof-diff");
  assert.equal(ordinaryCheckout.status, 200);
  assert.equal(dynamicCheckout.status, 200);
  assert.equal(taggedCheckout.status, 200);
  assert.equal(dynamicCheckout.body, ordinaryCheckout.body);
  assert.equal(taggedCheckout.body, ordinaryCheckout.body);
  assert.doesNotMatch(dynamicCheckout.body, /sdd-public-first-render/);
  const homeMeta = inspectHtmlShell(home.body);
  assert.equal(homeMeta.canonical, HOME_CANONICAL);
  const offers = homeMeta.jsonLdRaw.map((raw) => JSON.parse(raw)).flatMap((doc) => doc["@graph"] ?? [])
    .find((item) => item.hasOfferCatalog).hasOfferCatalog.itemListElement;
  assert.deepEqual(offers.map(({ price }) => Number(price)), [149, 349, 499, 999, 249, 100]);
  const purchase = "/care/buy?offer=machine_payment_route";
  assert.equal(offers.find(({ price }) => price === "499").url, new URL(purchase, HOME_CANONICAL).href);
  assert.match(home.body, /<li>Get paid by AI agents: 499 USD<\/li>/);

  const buy = await request(port, purchase);
  assert.equal(buy.status, 200);
  assert.match(buy.body, /name="sdd-buy-first-render" content="machine_payment_route"/);
  assert.match(buy.body, /Continue to pay 499 USD/);
  const buyMeta = inspectHtmlShell(buy.body);
  assert.equal(buyMeta.title, "Get paid by AI agents | SameDayDesk");
  assert.equal(buyMeta.canonical, new URL("/care/buy", HOME_CANONICAL).href);
  assert.equal(buyMeta.ogUrl, buyMeta.canonical);
  assert.equal(buyMeta.robots, "noindex,nofollow");
  assert.doesNotMatch(buyMeta.jsonLdRaw.join(""), /hasOfferCatalog/);
  const returned = await request(port, purchase + "&left=1");
  assert.equal(inspectHtmlShell(returned.body).canonical, buyMeta.canonical);
  assert.equal(inspectHtmlShell(returned.body).robots, buyMeta.robots);
  assert.doesNotMatch(returned.body, /sdd-buy-first-render/);

  const sitemap = await request(port, "/sitemap.xml");
  assert.equal(sitemap.status, 200);
  const locations = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname);
  for (const route of SPA_ROUTE_SHELLS.filter(({ robots }) => robots?.includes("noindex"))) {
    const document = await request(port, route.path);
    assert.equal(inspectHtmlShell(document.body).robots, route.robots, route.path);
    assert.ok(!locations.includes(route.path), route.path);
  }
});

test("production entrypoint serves the apex A2A card and protects account checkout shells", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "route-shells-entrypoint-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  writeFileSync(join(dist, "index.html"), asBuiltIndex());
  writeRouteShells(dist);

  const port = await reservePort();
  const child = spawn(process.execPath, [join(here, "../index.js")], {
    cwd: join(here, "../.."),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      SAMEDAYDESK_CLIENT_DIST: dist,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGINT");
    await exited;
  });
  await waitForServer(child, `[samedaydesk] listening on :${port}`);

  for (const method of ["GET", "HEAD"]) {
    for (const route of ["/checkout?offer=agent_first_use_report", "/dashboard?paid=1", "/login", "/signup", "/care/buy"]) {
      const page = await request(port, route, method);
      assert.equal(page.status, 200, route);
      assert.equal(page.headers["cache-control"], "no-store", route);
      assert.equal(page.headers["referrer-policy"], "no-referrer", route);
      assert.equal(page.headers["x-robots-tag"], "noindex, nofollow", route);
    }
    assert.equal((await request(port, "/first-use-report", method)).headers["cache-control"], "no-cache");
  }

  const card = await request(port, "/.well-known/agent-card.json");
  assert.equal(card.status, 200);
  const body = JSON.parse(card.body);
  const { MCP_TOOL_NAMES } = await import("../lib/mcp-tool-inventory.js");
  assert.deepEqual(body["x-mcp-skills"].map((skill) => skill.id), [
    ...MCP_TOOL_NAMES,
    "estimate_wire_repair",
    "preview_gpt_migration_plan",
    "diagnose_endpoint_for_repair",
    "diagnose_endpoints_batch",
  ]);
  assert.deepEqual(body.skills.map((skill) => skill.id), ["discover-x402-paid-actions"]);
  assert.deepEqual(body.supportedInterfaces, [{
    url: "https://agents.samedaydesk.com/a2a", protocolBinding: "HTTP+JSON", protocolVersion: "1.0",
  }]);
  assert.equal(body["x-mcp-skills"].some((skill) => skill.id === "check_agent_readiness"), true);
  assert.equal(card.body.includes('"skills":[]'), false);
  const gateway = gatewayAvailability();
  assert.deepEqual(body["x-paid-gateway"], gateway);
  assert.match(body.description, /https:\/\/samedaydesk\.com\/start\.md/);
  assert.ok(body.description.includes(gateway.nextAction));
});


test("published Rust references reach an emitted page and symbol", () => {
  const dir = join(here, "../../client/dist/docs/rust-itertools");
  const pages = new Map(readdirSync(dir).filter(name => name.endsWith(".html")).map(name => {
    const html = readFileSync(join(dir, name), "utf8");
    return [name, { html, ids: new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])) }];
  }));
  for (const [name, { html }] of pages) for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
    const url = new URL(match[1].replaceAll("&amp;", "&"), `https://samedaydesk.com/docs/rust-itertools/${name}`);
    if (url.origin !== "https://samedaydesk.com" || !url.pathname.startsWith("/docs/rust-itertools/") || !url.pathname.endsWith(".html")) continue;
    const target = pages.get(url.pathname.split("/").at(-1));
    assert.ok(target, `${name}: missing page ${url.pathname}`);
    if (url.hash) assert.ok(target.ids.has(decodeURIComponent(url.hash.slice(1))), `${name}: missing symbol ${url.href}`);
  }
});

test("published seller-report slash URLs redirect once with their finding or result intact", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "route-report-redirect-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  writeFileSync(join(dist, "index.html"), asBuiltIndex()); writeRouteShells(dist);
  const app = express(); mountProductionClient(app, dist);
  const { server, port } = await listen(app); t.after(() => new Promise(resolve => server.close(resolve)));
  for (const query of ["?finding=hypernatt-liq-radar-20260830", "?resolved=public-result", "?finding=encoded%2Fvalue%3Fextra%3D1"]) {
    for (const method of ["GET", "HEAD"]) {
      const old = await request(port, "/x402/seller-conformance/" + query, method);
      assert.equal(old.status, 301); assert.equal(old.headers.location, "/x402/seller-conformance" + query);
      assert.equal((await request(port, old.headers.location, method)).status, 200);
    }
  }
  assert.notEqual((await request(port, "/x402/seller-conformance/?finding=public", "POST")).status, 301);
});
