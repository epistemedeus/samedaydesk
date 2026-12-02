import { Router } from "express";
import { recordFreeToolTerminal } from "../lib/pulse.js";
import { fetchPublicBounded, createRequestBudget } from "../lib/agent-readiness/bounded-fetch.js";

// One total budget per /llms-txt request: DNS (4s bound each) + redirects + bodies.
export const LLMS_TOTAL_BUDGET_MS = 25_000;
const isHtml = (ct) => !ct || /text\/html|application\/xhtml\+xml/i.test(ct);
import { discoverSiteUrls, publicRequestHeaders, DISCOVERY_LIMITS, PROVENANCE } from "../lib/agent-readiness/sitemap-discovery.js";

import { freeCheckHttp } from "../lib/free-check-v2/http.js";

const UA = "SameDayDeskBot/1.0 (+https://samedaydesk.com/tools/ai-readiness; free AI-readiness checker)";
const FETCH_TIMEOUT_MS = 10000;
const MAX_BYTES = 2_500_000;
function httpErr(status, message) { return Object.assign(new Error(message), { status }); }

// Normalize the generator input before the bounded fetch admits each destination.
function normalizeUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) throw httpErr(400, "Enter a website URL");
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch { throw httpErr(400, "That doesn't look like a valid URL"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw httpErr(400, "Only http(s) URLs are supported");
  if (!u.hostname.includes(".")) throw httpErr(400, "Enter a full domain, e.g. example.com");
  return u;
}

const router = Router();

// Public, read-only tool APIs: allow cross-origin calls (our github.io study page,
// third-party embeds). No credentials; they only read public sites.
router.use((req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'\x60=<>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3]).trim() : null;
}

export function analyzeHtml(html) {
  const out = { title: null, description: null, canonical: null, lang: null, h1: null, og: 0, jsonldTypes: [], words: 0 };
  if (!html) return out;
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleM) out.title = titleM[1].replace(/\s+/g, " ").trim();
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0];
  if (htmlTag) out.lang = attr(htmlTag, "lang") || null;
  const h1M = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1M) out.h1 = h1M[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
  for (const tag of html.match(/<meta[^>]+>/gi) || []) {
    const name = (attr(tag, "name") || "").toLowerCase();
    const prop = (attr(tag, "property") || "").toLowerCase();
    if (name === "description") out.description = attr(tag, "content");
    if (prop.startsWith("og:")) out.og++;
  }
  for (const tag of html.match(/<link[^>]+>/gi) || []) {
    if ((attr(tag, "rel") || "").toLowerCase() === "canonical") out.canonical = attr(tag, "href");
  }
  for (const block of html.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) || []) {
    const json = block.replace(/<script[^>]*>/i, "").replace(/<\/script>/i, "").trim();
    try {
      const data = JSON.parse(json);
      const arr = Array.isArray(data) ? data : data["@graph"] && Array.isArray(data["@graph"]) ? data["@graph"] : [data];
      for (const node of arr) { if (node && node["@type"]) out.jsonldTypes.push([].concat(node["@type"]).join("/")); }
    } catch { out.jsonldTypes.push("(unparseable)"); }
  }
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
  out.words = (text.match(/\b[\p{L}\p{N}]{2,}\b/gu) || []).length;
  return out;
}

// Keep the v1 JSON envelope and check IDs for MCP, /scan and explicit v1.
export async function runCheck(rawUrl) {
  const [{ collectObservation }, { evaluateReport }] = await Promise.all([
    import("../lib/free-check-v2/probe.js"),
    import("../lib/free-check-v2/rules.js"),
  ]);
  if (!String(rawUrl || "").trim()) throw httpErr(400, "Enter a website URL");
  let observation;
  try { observation = await collectObservation(rawUrl, { scope: "legacy", renderer: null, cruxKey: null }); }
  catch (error) {
    if (error.code === "ssrf") throw httpErr(400, "That address isn't reachable for a public check");
    throw error;
  }
  if (!observation.document) {
    const { failure, status } = observation.page;
    if (failure === "unresolved-host") throw httpErr(400, "Could not resolve that domain");
    if (failure === "public-address-refused") throw httpErr(400, "That host isn't a public website");
    if (failure === "deadline") throw httpErr(502, "The site took too long to respond");
    throw httpErr(502, status ? "The site did not return a readable public HTML page" : "Could not reach that site");
  }
  // v1 reads the guide file but does not verify its linked pages.
  const { llms, ...probes } = observation.probes;
  const hasGuide = llms.ok && !llms.challenge && Boolean(llms.body.trim());
  const report = evaluateReport({ ...observation, probes });
  const { og } = analyzeHtml(observation.page.body);
  const byId = new Map(report.checks.map(check => [check.id, check]));
  const project = (id, label, ...sources) => {
    const evidence = sources.map(source => byId.get(source));
    const issues = evidence.filter(check => check.status === "problem");
    const status = evidence.every(check => check.status === "pass") ? "pass"
      : issues.length === evidence.length ? "fail" : "warn";
    return { id, label, status, detail: evidence.map(check => check.detail).join(" "),
      fix: evidence.map(check => check.fix).filter(Boolean).join(" ") || null };
  };
  const checks = [
    project("crawlers", "AI crawler access", "robots"),
    project("schema", "Structured data (JSON-LD)", "jsonld"),
    project("meta", "Title & meta description", "title", "description"),
    { id: "og", label: "Open Graph tags", status: og >= 3 ? "pass" : og ? "warn" : "fail",
      detail: og ? `${og} Open Graph tags found.` : "No Open Graph tags found.",
      fix: og >= 3 ? null : "Add Open Graph tags for accurate link previews." },
    project("sitemap", "XML sitemap", "sitemap"),
    { id: "llms", label: "llms.txt", status: hasGuide ? "pass" : "warn",
      detail: hasGuide ? "Found a nonempty llms.txt. Its links were not checked." : "This check did not receive a readable llms.txt.",
      fix: null },
  ];
  const { wordsOnHomepage, lang, canonical, h1 } = report.summary;
  return { version: 1, url: report.url, name: report.name, score: report.score, grade: report.grade,
    scoreRuleVersion: report.ruleVersion, scoring: report.scoring, summary: { wordsOnHomepage, lang, canonical, h1 }, checks, checkedAt: report.checkedAt };
}

const FREE_TOOL_INVALID_HOST = new Set([
  "Could not resolve that domain",
  "That host isn't a public website",
  "That address isn't reachable for a public check",
]);

function classifyFreeToolFailure(status, message) {
  if (status === 400 && FREE_TOOL_INVALID_HOST.has(message)) return "invalid_host";
  if (status === 502 && message === "The site took too long to respond") return "timeout";
  if (status === 502 && message === "Could not reach that site") return "unreachable";
  return "other_failure";
}

function replyJson(res, status, body) {
  if (res.writableEnded) return;
  try { res.status(status).json(body); }
  catch { /* caller already gone */ }
}

// This GET only. runCheck is shared with /scan and MCP, which keep their own counters.
router.get("/ai-readiness", async (req, res) => {
  let recorded = false;
  const record = (outcome) => {
    if (recorded) return;
    recorded = true;
    try { recordFreeToolTerminal(req, outcome); }
    catch { /* observation failure stays off the tool response */ }
  };
  res.once("close", () => {
    if (!res.writableFinished) record("abandoned");
  });
  if (req.query.version !== "1" || req.query.report) return freeCheckHttp(req, res, record);
  try {
    const result = await runCheck(req.query.url);
    record("completed");
    replyJson(res, 200, result);
  } catch (e) {
    const status = Number(e.status) || 502;
    const message = e.message || "Could not check that site";
    record(classifyFreeToolFailure(status, message));
    replyJson(res, status, { error: message });
  }
});

// ---- llms.txt generator helpers (pure; exported for tests) ----
const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™" };
export function decodeEntities(str) {
  if (!str) return str;
  return String(str).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    const v = NAMED_ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// Same-origin links inside <nav> elements, in document order, with their visible label.
// The site root and in-page/asset links are skipped.
export function extractNavLinks(html, origin) {
  const out = [];
  const seen = new Set();
  for (const nav of String(html || "").match(/<nav\b[\s\S]*?<\/nav>/gi) || []) {
    for (const m of nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = (m[1].match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
      if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
      let abs;
      try { abs = new URL(href, origin); } catch { continue; }
      if (abs.origin !== origin) continue;
      const url = abs.toString().replace(/[#?].*$/, "");
      const key = url.replace(/\/+$/, "");
      if (key === origin || seen.has(key)) continue;
      if (/\.(png|jpe?g|gif|svg|webp|ico|css|js|pdf|zip)$/i.test(abs.pathname)) continue;
      const label = decodeEntities(m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
      seen.add(key);
      out.push({ url, label: label || null });
    }
  }
  return out;
}

// Navigation first (site order), then remaining sitemap/link URLs; trailing-slash-insensitive
// dedupe; explicit truncation accounting instead of a silent cap.
export function orderLlmsUrls({ navLinks = [], urls = [], cap = 50 }) {
  const seen = new Set();
  const all = [];
  for (const n of navLinks) { const k = n.url.replace(/\/+$/, ""); if (!seen.has(k)) { seen.add(k); all.push({ url: n.url, label: n.label, nav: true }); } }
  for (const x of urls) { const k = x.replace(/\/+$/, ""); if (!seen.has(k)) { seen.add(k); all.push({ url: x, label: null, nav: false }); } }
  const kept = all.slice(0, cap);
  return { items: kept, totalFound: all.length, truncated: all.length > kept.length, omitted: all.length - kept.length };
}

// Free llms.txt generator: build a spec-shaped llms.txt from a site's sitemap (or homepage
// links), with page titles/descriptions. Genuinely useful dev-doc hygiene; honestly NOT a
// citation-ranking lever (we say so on the tool page). Funnels to the paid audit.
router.get("/llms-txt", async (req, res) => {
  const budget = createRequestBudget(LLMS_TOTAL_BUDGET_MS);
  try {
    const u = normalizeUrl(req.query.url);
    const headers = { "User-Agent": UA, Accept: "text/html,*/*" };

    let page;
    try { page = await fetchPublicBounded(u.toString(), { allowHostVariants: true, maxRedirects: 3, maxBytes: MAX_BYTES, timeoutMs: FETCH_TIMEOUT_MS, headers, budget }); }
    catch (e) {
      if (e.code === "ssrf") throw e;
      const err = httpErr(e.code === "off_origin_redirect" ? 400 : 502, e.code === "off_origin_redirect" ? "That site redirects to a different host" : "Could not reach that site");
      err.code = e.code; throw err;
    }
    // A reached homepage needs a 2xx HTML response; a 404 page's <title> is not success.
    if (!page.ok) { const err = httpErr(502, `That site's homepage answered HTTP ${page.status}`); err.code = "homepage_not_ok"; err.httpStatus = page.status; throw err; }
    if (!isHtml(page.contentType)) { const err = httpErr(502, "That site's homepage is not an HTML page"); err.code = "homepage_not_html"; throw err; }
    const origin = new URL(page.finalUrl).origin;
    const h = analyzeHtml(page.body);

    const pathLabel = (link) => {
      try {
        const p = new URL(link).pathname.replace(/\/+$/, "");
        if (p === "") return "Home";
        return (p.split("/").pop() || p).replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim() || p;
      } catch { return link; }
    };

    // Supplied list (?paths=/a,/b) or robots.txt Sitemap: lines + /sitemap.xml, one index level.
    const rawPaths = req.query.paths;
    const suppliedPaths = rawPaths == null ? null
      : (Array.isArray(rawPaths) ? rawPaths : String(rawPaths).split(",")).map((x) => String(x).trim()).filter(Boolean);
    const found = await discoverSiteUrls({ origin, suppliedPaths, budget, headers: { "User-Agent": UA, Accept: "application/xml,text/plain,*/*" } });
    let urls = found.urls;
    const discovery = {
      mode: found.mode,
      source: urls.length ? (found.mode === "supplied" ? "supplied" : "sitemap") : "homepage-links",
      sitemaps: found.sitemaps, missing: found.missing, redirected: found.redirected,
      rejected: found.rejected, limited: found.limited, skipped: found.skipped,
      provenance: found.provenance,
    };

    if (!urls.length && found.mode !== "supplied") {
      const set = new Set();
      for (const m of page.body.matchAll(/<a[^>]+href\s*=\s*["']([^"']+)["']/gi)) {
        try {
          const abs = new URL(m[1], origin);
          if (abs.origin === origin) set.add(abs.toString().replace(/[#?].*$/, ""));
        } catch { /* ignore bad href */ }
      }
      urls = [...set];
    }

    // navigation sections first, then the rest; explicit truncation (no silent cap)
    const navLinks = found.mode === "supplied" ? [] : extractNavLinks(page.body, origin);
    const ordered = orderLlmsUrls({ navLinks, urls, cap: 50 });

    // fetch title/description for the first N pages in parallel; label the rest from the path
    const TITLE_N = 14;
    // Each item is read in its own origin scope: a supplied external reference is
    // fetched anonymously and its redirects must stay on that reference's origin.
    const provOf = (x) => found.provenance?.[x] || (found.mode === "supplied" ? PROVENANCE.SUPPLIED_SAME_ORIGIN : discovery.source);
    for (const it of ordered.items) it.external = provOf(it.url) === PROVENANCE.SUPPLIED_EXTERNAL;
    const head = await Promise.all(ordered.items.slice(0, TITLE_N).map(async (it) => {
      try {
        if (budget.exhausted) throw new Error("budget");
        const itOrigin = it.external ? new URL(it.url).origin : origin;
        const r = await fetchPublicBounded(it.url, { allowedOrigin: itOrigin, maxRedirects: 3, maxBytes: MAX_BYTES, timeoutMs: FETCH_TIMEOUT_MS, headers: it.external ? publicRequestHeaders(headers) : headers, budget });
        if (!r.ok || !isHtml(r.contentType)) throw new Error("not a page");
        const a = analyzeHtml(r.body);
        // Only the parsed <title> and meta description are used (bounded again at emit time:
        // title 80, description 130 chars); no page body is ever passed through.
        return { ...it, title: it.label || a.title || pathLabel(it.url), desc: a.description || "" };
      } catch { return { ...it, title: it.label || pathLabel(it.url), desc: "" }; }
    }));
    const tail = ordered.items.slice(TITLE_N).map((it) => ({ ...it, title: it.label || pathLabel(it.url), desc: "" }));
    const pages = [...head, ...tail];

    const hostname = new URL(origin).hostname;
    const siteName = decodeEntities((h.title || hostname).split(/[|–—:·]|\s-\s/)[0].trim()).slice(0, 60) || hostname;
    const clean = (x, n) => decodeEntities(String(x)).replace(/\s+/g, " ").trim().slice(0, n);
    const line = (p) => `- [${clean(p.title || p.url, 80)}](${p.url})${p.desc ? ": " + clean(p.desc, 130) : ""}\n`;
    let out = `# ${siteName}\n\n`;
    if (h.description) out += `> ${clean(h.description, 500)}\n\n`;
    const navPages = pages.filter((p) => p.nav);
    const restPages = pages.filter((p) => !p.nav && !p.external);
    const externalPages = pages.filter((p) => !p.nav && p.external);
    if (navPages.length) { out += `## Sections\n\n`; for (const p of navPages) out += line(p); out += `\n`; }
    if (restPages.length) { out += `## Pages\n\n`; for (const p of restPages) out += line(p); }
    if (externalPages.length) { out += `${restPages.length ? "\n" : ""}## External references\n\n`; for (const p of externalPages) out += line(p); }
    if (ordered.truncated) out += `\n> This bounded output omits ${ordered.omitted} additional discovered pages.\n`;

    // Honest coverage labels: automatic mode is bounded by the 50 cap; supplied mode
    // qualifies only the requester's list, never automatic full coverage.
    const emittedKeys = new Set(ordered.items.map((it) => it.url.replace(/\/+$/, "")));
    const omittedUrls = urls.filter((x) => !emittedKeys.has(x.replace(/\/+$/, ""))).slice(0, 200);
    const extN = pages.filter((p) => p.external).length;
    discovery.coverage = found.mode === "supplied"
      ? { mode: "requester-supplied", emitted: pages.length, supplied: suppliedPaths.length,
          suppliedSameOrigin: pages.length - extN, suppliedExternal: extN,
          references: (found.references || []).map((x) => {
            const fin = String(x.finalUrl || "").replace(/\/+$/, "");
            return { ...x, emitted: x.status === "admitted" && pages.some((p) => p.url.replace(/\/+$/, "") === fin) };
          }),
          externalLimit: DISCOVERY_LIMITS.maxExternalReferences,
          externalSkipped: (found.references || []).filter((x) => x.reason === "external_limit").length,
          label: `requester-supplied: ${pages.length} of ${suppliedPaths.length} supplied references emitted (${pages.length - extN} supplied-same-origin, ${extN} supplied-external); qualifies the supplied list only, not automatic full coverage` }
      : { mode: "automatic", emitted: pages.length, discovered: ordered.totalFound, cap: 50, omittedUrls,
          label: `automatic: ${pages.length} of ${ordered.totalFound} discovered pages emitted (cap 50); ${ordered.omitted} omitted` };
    if (budget.exhausted) discovery.coverage.partial = "budget_exhausted";
    res.json({ origin, siteName, count: pages.length, llmsTxt: out, totalFound: ordered.totalFound, truncated: ordered.truncated, omitted: ordered.omitted, navSections: navPages.length, discovery });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message || "Could not generate llms.txt", ...(e.code ? { code: e.code } : {}), ...(e.httpStatus ? { httpStatus: e.httpStatus } : {}) });
  } finally {
    budget.dispose();
  }
});

export default router;
