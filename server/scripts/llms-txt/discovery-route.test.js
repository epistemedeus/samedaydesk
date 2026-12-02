// Focused /llms-txt discovery route tests. Network-free: fetch + DNS stubbed.
// Each failure test asserts a named signature in discovery.rejected[].reason or
// the error code, never a page/script count.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import express from "express";
import router from "../../routes/tools.js";
import { installFetchTransport, disposed } from "./fetch-transport.js";
import { discoverSiteUrls, publicRequestHeaders } from "../../lib/agent-readiness/sitemap-discovery.js";
import { setTransportForTests } from "../../lib/agent-readiness/bounded-fetch.js";

installFetchTransport();

const realFetch = globalThis.fetch;
const O = "https://krabka.example";
const calls = [];

// routes(u) -> string body | {status, location} | {body, status} | null (404)
function stubSite(routes, { addr = () => "93.184.216.34" } = {}) {
  calls.length = 0;
  mock.method(dns.Resolver.prototype, "resolve4", async (host) => [addr(host)]);
  mock.method(dns.Resolver.prototype, "resolve6", async () => []);
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return realFetch(url, opts);
    calls.push(u);
    const r = routes(u);
    if (r === null || r === undefined) return new Response("not found", { status: 404 });
    const html = { "content-type": "text/html; charset=utf-8" };
    if (typeof r === "string") return new Response(r, { status: 200, headers: html });
    if (r.location) return new Response(r.body ?? null, { status: r.status || 301, headers: { location: r.location } });
    return new Response(r.body, { status: r.status || 200, headers: r.headers || html });
  };
}

async function generate(site, extra = "") {
  const app = express();
  app.use(router);
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const res = await realFetch(`http://127.0.0.1:${srv.address().port}/llms-txt?url=${encodeURIComponent(site)}${extra}`);
    return { status: res.status, json: await res.json() };
  } finally {
    srv.close(); globalThis.fetch = realFetch; mock.restoreAll();
  }
}

const home = `<html><head><title>Krabka | Docs</title><meta name="description" content="d"></head><body><a href="/about">a</a></body></html>`;
const page = (t) => `<html><head><title>${t}</title></head></html>`;
const urlset = (...p) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${p.map((x) => `<url><loc>${x.startsWith("http") ? x : O + x}</loc></url>`).join("")}</urlset>`;
const index = (...p) => `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${p.map((x) => `<sitemap><loc>${x.startsWith("http") ? x : O + x}</loc></sitemap>`).join("")}</sitemapindex>`;
const reasons = (json) => (json.discovery?.rejected || []).map((r) => r.reason);
const contract = (json) => {
  for (const k of ["origin", "siteName", "llmsTxt"]) assert.equal(typeof json[k], "string", k);
  for (const k of ["count", "totalFound", "omitted", "navSections"]) assert.equal(typeof json[k], "number", k);
  assert.equal(typeof json.truncated, "boolean");
};

test("mounted llms.txt validates public input, refuses private fetches, and recovers", async () => {
  const { createSdsApp } = await import("../../app.js");
  let offline = false;
  stubSite((url) => {
    if (url === O + "/") return offline ? { status: 503, body: "Unavailable" } : home;
    if (url === O + "/about") return page("About");
    return null;
  }, { addr: (host) => host === "intranet.example" ? "10.1.2.3" : "93.184.216.34" });
  const server = createSdsApp({ care: null }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const run = async (query) => {
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/tools/llms-txt${query}`);
    return { status: response.status, json: await response.json() };
  };
  const request = url => run("?url=" + encodeURIComponent(url) + "&paths=/about");
  try {
    const initial = await request("krabka.example");
    assert.equal(initial.status, 200, initial.json.error);
    contract(initial.json);
    assert.match(initial.json.llmsTxt, /https:\/\/krabka\.example\/about/);
    const priorCalls = calls.length;
    const missing = await run("");
    assert.deepEqual(missing, { status: 400, json: { error: "Enter a website URL" } });
    assert.equal((await request("https://[invalid")).status, 400);
    for (const target of ["http://127.0.0.1/", "https://intranet.example/"]) {
      const refused = await request(target);
      assert.equal(refused.status, 400);
      assert.equal(refused.json.code, "ssrf");
    }
    assert.equal(calls.length, priorCalls, "invalid and private targets never reached the transport");
    offline = true;
    const unavailable = await request(O);
    assert.equal(unavailable.status, 502);
    assert.equal(unavailable.json.code, "homepage_not_ok");
    assert.equal(unavailable.json.httpStatus, 503);
    offline = false;
    const recovered = await request(O);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.json.llmsTxt, initial.json.llmsTxt);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    globalThis.fetch = realFetch;
    mock.restoreAll();
  }
});

test("POSITIVE krabka pattern: no /sitemap.xml, robots Sitemap: -> sitemap-index.xml -> child urlset finds /docs/quickstart", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/robots.txt") return `User-agent: *\nAllow: /\nSitemap: ${O}/sitemap-index.xml\n`;
    if (u === O + "/sitemap-index.xml") return index("/sitemap-0.xml");
    if (u === O + "/sitemap-0.xml") return urlset("/", "/docs", "/docs/quickstart", "/pricing");
    if (u === O + "/sitemap.xml") return null;
    if (u.startsWith(O + "/")) return page("P");
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  contract(json);
  assert.match(json.llmsTxt, /\(https:\/\/krabka\.example\/docs\/quickstart\)/, "SIG:KRABKA_QUICKSTART_MISSING");
  assert.equal(json.discovery.source, "sitemap");
  assert.ok(json.discovery.sitemaps.some((s) => s.url === O + "/sitemap-index.xml" && s.kind === "index" && s.source === "robots.txt"));
  assert.ok(json.discovery.missing.some((m) => m.url === O + "/sitemap.xml" && m.status === 404), "SIG:MISSING_SITEMAP_NOT_REPORTED");
});

test("POSITIVE supplied list: explicit paths, provenance=supplied-same-origin, missing + redirected reported", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/docs/quickstart") return page("Quickstart");
    if (u === O + "/old") return { status: 301, location: "/new" };
    if (u === O + "/new") return page("New");
    if (u.endsWith("sitemap.xml") || u.endsWith("robots.txt")) throw new Error("SIG:AUTO_DISCOVERY_RAN_IN_SUPPLIED_MODE");
    return null;
  });
  const { status, json } = await generate(O, "&paths=" + encodeURIComponent("/docs/quickstart,/old,/gone,http://169.254.169.254/latest"));
  assert.equal(status, 200);
  contract(json);
  assert.equal(json.discovery.mode, "supplied");
  assert.match(json.llmsTxt, /krabka\.example\/docs\/quickstart\)/);
  assert.match(json.llmsTxt, /krabka\.example\/new\)/);
  assert.ok(json.discovery.missing.some((m) => m.url === O + "/gone"), "SIG:SUPPLIED_MISSING_NOT_REPORTED");
  assert.ok(json.discovery.redirected.some((r) => r.from === O + "/old" && r.to === O + "/new"), "SIG:SUPPLIED_REDIRECT_NOT_REPORTED");
  // Redefined: an off-origin public reference is admitted (llmstxt.org allows external links);
  // the private-address one is still refused and never fetched.
  assert.ok(json.discovery.rejected.some((r) => r.url.includes("169.254") && r.reason === "not_public"), "SIG:SUPPLIED_URL_BYPASS");
  assert.ok(!calls.some((c) => c.includes("169.254")), "SIG:SUPPLIED_EXTERNAL_PRIVATE_FETCHED");
  assert.equal(json.discovery.provenance[O + "/docs/quickstart"], "supplied-same-origin", "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
});

test("POSITIVE supplied external: off-origin public reference admitted, labelled, fetched anonymously", async () => {
  const seenHeaders = [];
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/docs") return page("Docs");
    if (u === "https://github.com/krabka-io") return page("krabka-io · GitHub");
    if (u.endsWith("sitemap.xml") || u.endsWith("robots.txt") || u.includes("github.com/krabka-io/")) throw new Error("SIG:AUTO_OFFSITE_TRAVERSAL");
    return null;
  });
  const wrap = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { if (String(url).includes("github.com")) seenHeaders.push(opts?.headers || {}); return wrap(url, opts); };
  const { status, json } = await generate(O, "&paths=" + encodeURIComponent("/docs,https://github.com/krabka-io"));
  assert.equal(status, 200);
  contract(json);
  assert.ok(!reasons(json).includes("cross_origin_path"), "SIG:SUPPLIED_EXTERNAL_REFUSED");
  assert.match(json.llmsTxt, /\(https:\/\/github\.com\/krabka-io\)/, "SIG:SUPPLIED_EXTERNAL_REFUSED");
  assert.match(json.llmsTxt, /## External references\n\n- \[[^\]]*\]\(https:\/\/github\.com\/krabka-io\)/, "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
  assert.equal(json.discovery.provenance["https://github.com/krabka-io"], "supplied-external", "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
  assert.equal(json.discovery.provenance[O + "/docs"], "supplied-same-origin", "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
  assert.equal(json.discovery.coverage.suppliedExternal, 1, "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
  assert.equal(json.discovery.coverage.suppliedSameOrigin, 1, "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
  assert.match(json.discovery.coverage.label, /1 supplied-external/, "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
  for (const h of seenHeaders) {
    const names = Object.keys(h).map((k) => k.toLowerCase());
    assert.ok(!names.some((n) => ["cookie", "authorization", "proxy-authorization"].includes(n)), "SIG:SUPPLIED_EXTERNAL_NOT_ANONYMOUS");
  }
});

test("FAIL supplied external private / credentials / non-http are refused and never fetched", async () => {
  stubSite((u) => (u === O + "/" || u === O ? home : u.startsWith(O + "/") ? page("P") : null),
    { addr: (h) => (h === "internal.example" ? "10.0.0.7" : "93.184.216.34") });
  const refs = ["https://internal.example/x", "http://127.0.0.1:9/x", "https://user:pw@github.com/krabka-io", "ftp://files.example/x", "javascript:alert(1)", "file:///etc/passwd"];
  const { status, json } = await generate(O, "&paths=" + encodeURIComponent(refs.join(",")));
  assert.equal(status, 200);
  const by = (needle) => json.discovery.rejected.find((r) => r.url.includes(needle))?.reason;
  assert.equal(by("internal.example"), "not_public", "SIG:SUPPLIED_EXTERNAL_PRIVATE_FETCHED");
  assert.equal(by("127.0.0.1"), "not_public", "SIG:SUPPLIED_EXTERNAL_PRIVATE_FETCHED");
  assert.ok(!calls.some((c) => c.includes("internal.example") || c.includes("127.0.0.1:9")), "SIG:SUPPLIED_EXTERNAL_PRIVATE_FETCHED");
  assert.equal(by("user:pw@"), "credentials_in_url", "SIG:SUPPLIED_EXTERNAL_CREDENTIALS_ADMITTED");
  assert.ok(!calls.some((c) => c.includes("github.com")), "SIG:SUPPLIED_EXTERNAL_CREDENTIALS_ADMITTED");
  assert.equal(by("ftp://"), "non_http_scheme", "SIG:SUPPLIED_NON_HTTP_ADMITTED");
  assert.equal(by("javascript:"), "non_http_scheme", "SIG:SUPPLIED_NON_HTTP_ADMITTED");
  assert.equal(by("file://"), "non_http_scheme", "SIG:SUPPLIED_NON_HTTP_ADMITTED");
  assert.equal(json.count, 0);
});

test("FAIL supplied external redirect to another origin is not followed", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === "https://github.com/krabka-io") return { status: 301, location: "https://attacker.example/krabka" };
    if (u === "https://docs.thirdparty.example/a") return { status: 302, location: "/b" };
    if (u === "https://docs.thirdparty.example/b") return page("B");
    return null;
  });
  const { status, json } = await generate(O, "&paths=" + encodeURIComponent("https://github.com/krabka-io,https://docs.thirdparty.example/a"));
  assert.equal(status, 200);
  assert.ok(json.discovery.rejected.some((r) => r.url === "https://github.com/krabka-io" && r.reason === "off_origin_redirect"), "SIG:EXTERNAL_REDIRECT_CROSS_ORIGIN_FOLLOWED");
  assert.ok(!calls.some((c) => c.includes("attacker.example")), "SIG:EXTERNAL_REDIRECT_CROSS_ORIGIN_FOLLOWED");
  assert.ok(!json.llmsTxt.includes("attacker.example"), "SIG:EXTERNAL_REDIRECT_CROSS_ORIGIN_FOLLOWED");
  // same-origin redirect within the external reference's own origin is allowed
  assert.equal(json.discovery.provenance["https://docs.thirdparty.example/b"], "supplied-external", "SIG:SUPPLIED_EXTERNAL_UNLABELLED");
});

test("FAIL auto discovery stays same-origin even when the homepage links offsite", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return `<html><head><title>K</title></head><body><nav><a href="https://github.com/krabka-io">GitHub</a><a href="/docs">Docs</a></nav><a href="https://offsite.example/x">x</a></body></html>`;
    if (u === O + "/sitemap.xml") return urlset("/docs", "https://offsite.example/y");
    if (u.startsWith(O + "/")) return page("P");
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.equal(json.discovery.mode, "auto");
  assert.ok(!calls.some((c) => c.includes("github.com") || c.includes("offsite.example")), "SIG:AUTO_OFFSITE_TRAVERSAL");
  assert.ok(!json.llmsTxt.includes("offsite.example") && !json.llmsTxt.includes("github.com"), "SIG:AUTO_OFFSITE_TRAVERSAL");
  assert.ok(!Object.values(json.discovery.provenance).some((v) => String(v).startsWith("supplied")), "SIG:AUTO_OFFSITE_TRAVERSAL");
});

test("FAIL cross-origin sitemap: robots and index entries on other origins are refused, not fetched", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/robots.txt") return `Sitemap: https://cdn.other.example/sitemap.xml\nSitemap: ${O}/idx.xml\n`;
    if (u === O + "/idx.xml") return index("https://other.example/s.xml", "/s1.xml");
    if (u === O + "/s1.xml") return urlset("/a", "https://other.example/leak");
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.equal(reasons(json).filter((r) => r === "cross_origin_sitemap").length, 2, "SIG:CROSS_ORIGIN_SITEMAP");
  assert.ok(!calls.some((c) => c.includes("other.example")), "SIG:CROSS_ORIGIN_FETCHED");
  assert.ok(!json.llmsTxt.includes("other.example"), "SIG:CROSS_ORIGIN_LOC_EMITTED");
});

test("FAIL off-origin redirect: sitemap redirecting to another host is rejected", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/sitemap.xml") return { status: 302, location: "https://attacker.example/sitemap.xml" };
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.ok(reasons(json).includes("off_origin_redirect"), "SIG:OFF_ORIGIN_REDIRECT");
  assert.ok(!calls.some((c) => c.includes("attacker.example")), "SIG:OFF_ORIGIN_FOLLOWED");
});

test("FAIL off-origin redirect on the homepage is a 400 with code", async () => {
  stubSite((u) => (u.startsWith(O) ? { status: 301, location: "http://10.0.0.5/" } : null));
  const { status, json } = await generate(O);
  assert.equal(status, 400);
  assert.equal(json.code, "off_origin_redirect", "SIG:HOMEPAGE_OFF_ORIGIN_REDIRECT");
});

test("FAIL oversize XML: sitemap over the byte cap is rejected", async () => {
  const big = urlset(...Array.from({ length: 60000 }, (_, i) => `/p/${i}-${"x".repeat(20)}`));
  assert.ok(big.length > 2_000_000);
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/sitemap.xml") return big;
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.ok(reasons(json).includes("oversize_xml"), "SIG:OVERSIZE_XML");
  assert.equal(json.discovery.source, "homepage-links");
});

test("FAIL malformed index: unterminated sitemapindex is rejected", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/sitemap.xml") return `<sitemapindex><sitemap><loc>${O}/s1.xml</loc>`;
    if (u === O + "/s1.xml") throw new Error("SIG:MALFORMED_INDEX_FOLLOWED");
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.ok(reasons(json).includes("malformed_index"), "SIG:MALFORMED_INDEX");
});

test("FAIL cyclic index: self and parent references are refused, one level only", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/sitemap.xml") return index("/sitemap.xml", "/child.xml");
    if (u === O + "/child.xml") return index("/sitemap.xml");
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.ok(reasons(json).filter((r) => r === "cyclic_index").length >= 2, "SIG:CYCLIC_INDEX");
  assert.ok(calls.filter((c) => c === O + "/sitemap.xml").length === 1, "SIG:CYCLE_REFETCHED");
});

test("FAIL private IP: host resolving to a private address is refused before any fetch", async () => {
  stubSite(() => home, { addr: () => "10.1.2.3" });
  const { status, json } = await generate("https://intranet.example");
  assert.equal(status, 400);
  assert.equal(json.code, "ssrf", "SIG:PRIVATE_IP");
  assert.equal(calls.length, 0, "SIG:PRIVATE_IP_FETCHED");
});

test("cap stays 50 with sitemap discovery", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/sitemap.xml") return urlset(...Array.from({ length: 80 }, (_, i) => `/p${i}`));
    if (u.startsWith(O + "/p")) return page("P");
    return null;
  });
  const { json } = await generate(O);
  assert.equal(json.count, 50, "SIG:CAP_CHANGED");
  assert.equal(json.truncated, true);
});

test("FAIL homepage 404: an HTML error page with a title is not a reached homepage", async () => {
  stubSite((u) => (u === O + "/" || u === O ? { status: 404, body: "<html><head><title>Page not found | Krabka</title></head></html>" } : null));
  const { status, json } = await generate(O);
  assert.equal(status, 502);
  assert.equal(json.code, "homepage_not_ok", "SIG:HOMEPAGE_404_TREATED_AS_SUCCESS");
  assert.equal(json.httpStatus, 404);
  assert.equal(json.llmsTxt, undefined);
});

test("FAIL homepage non-HTML: a 200 JSON body is not a reached homepage", async () => {
  stubSite((u) => (u === O + "/" || u === O ? { status: 200, body: "{\"title\":\"x\"}", headers: { "content-type": "application/json" } } : null));
  const { status, json } = await generate(O);
  assert.equal(status, 502);
  assert.equal(json.code, "homepage_not_html", "SIG:HOMEPAGE_NON_HTML_ACCEPTED");
});

test("redirect bodies are disposed before Location is followed", async () => {
  disposed.length = 0;
  let cancelled = false;
  const stream = () => new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode("x".repeat(65536))); }, cancel() { cancelled = true; } });
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/sitemap.xml") return { status: 301, location: "/sitemap-real.xml", body: stream() };
    if (u === O + "/sitemap-real.xml") return urlset("/a");
    return null;
  });
  const { status, json } = await generate(O);
  assert.equal(status, 200);
  assert.ok(disposed.includes(O + "/sitemap.xml"), "SIG:REDIRECT_BODY_NOT_DISPOSED");
  assert.ok(cancelled, "SIG:REDIRECT_STREAM_NOT_CANCELLED");
  assert.ok(json.discovery.redirected.some((r) => r.from === O + "/sitemap.xml" && r.to === O + "/sitemap-real.xml"));
});

test("automatic coverage label: discovered-but-omitted pages are listed, cap stays 50", async () => {
  stubSite((u) => {
    if (u === O + "/" || u === O) return home;
    if (u === O + "/robots.txt") return `Sitemap: ${O}/sitemap-index.xml\n`;
    if (u === O + "/sitemap-index.xml") return index("/sitemap-0.xml");
    if (u === O + "/sitemap-0.xml") return urlset(...Array.from({ length: 95 }, (_, i) => `/p${i}`), "/docs/quickstart");
    if (u.startsWith(O + "/")) return page("P");
    return null;
  });
  const { json } = await generate(O);
  assert.equal(json.count, 50, "SIG:CAP_CHANGED");
  assert.equal(json.discovery.coverage.mode, "automatic");
  assert.ok(json.discovery.coverage.omittedUrls.includes(O + "/docs/quickstart"), "SIG:OMITTED_QUICKSTART_NOT_LABELLED");
  assert.ok(!json.llmsTxt.includes("/docs/quickstart"), "SIG:CAP_BYPASSED");
  assert.match(json.discovery.coverage.label, /^automatic: 50 of \d+ discovered pages emitted \(cap 50\)/);
});

test("supplied coverage label qualifies the requester list only", async () => {
  stubSite((u) => (u === O + "/" || u === O ? home : u.startsWith(O + "/") ? page("P") : null));
  const { json } = await generate(O, "&paths=" + encodeURIComponent("/a,/b"));
  assert.equal(json.discovery.coverage.mode, "requester-supplied");
  assert.match(json.discovery.coverage.label, /not automatic full coverage/, "SIG:SUPPLIED_CLAIMS_FULL_COVERAGE");
});

// ---- external-reference bounds (limit, header allowlist, no body passthrough) ----
const KRABKA = "https://krabka.io";
const P132 = ["/docs/", "/docs/quickstart/", "/docs/migration/", "/docs/kip-matrix/", "/verification/", "/benchmarks/", "/versions/", "/brand/"].map((p) => KRABKA + p).concat("https://github.com/krabka-io");

test("POSITIVE krabka #132 case: 8 same-origin + 1 external supplied are 9/9 emitted and labelled", async () => {
  stubSite((u) => {
    if (u === KRABKA + "/" || u === KRABKA) return home;
    if (u.startsWith(KRABKA + "/") && P132.includes(u)) return page("K " + u.slice(KRABKA.length));
    if (u === "https://github.com/krabka-io") return page("krabka-io · GitHub");
    return null;
  });
  const { status, json } = await generate(KRABKA, "&paths=" + encodeURIComponent(P132.join(",")));
  assert.equal(status, 200, "SIG:KRABKA_9_CASE_BROKEN");
  const refs = json.discovery.coverage.references;
  assert.equal(refs.length, 9, "SIG:KRABKA_9_CASE_BROKEN");
  assert.equal(refs.filter((r) => r.emitted).length, 9, "SIG:KRABKA_9_CASE_BROKEN " + JSON.stringify(refs.filter((r) => !r.emitted)));
  for (const u of P132) assert.ok(json.llmsTxt.includes(`(${u})`), "SIG:KRABKA_9_CASE_BROKEN " + u);
  assert.equal(json.discovery.coverage.suppliedExternal, 1, "SIG:KRABKA_9_CASE_BROKEN");
  assert.equal(json.discovery.coverage.suppliedSameOrigin, 8, "SIG:KRABKA_9_CASE_BROKEN");
  assert.equal(json.discovery.coverage.externalSkipped, 0, "SIG:KRABKA_9_CASE_BROKEN");
});

test("FAIL external limit: more than 10 supplied-external refs -> 10 fetched, excess skipped with declared reason", async () => {
  const ext = Array.from({ length: 13 }, (_, i) => `https://ext${i}.example/p`);
  stubSite((u) => (u === O + "/" || u === O ? home : u.startsWith(O + "/") || /^https:\/\/ext\d+\.example\/p$/.test(u) ? page("P") : null));
  const { status, json } = await generate(O, "&paths=" + encodeURIComponent(["/a", ...ext, "/b"].join(",")));
  assert.equal(status, 200);
  const fetchedExt = new Set(calls.filter((c) => /ext\d+\.example/.test(c)).map((c) => new URL(c).host));
  assert.equal(fetchedExt.size, 10, "SIG:EXTERNAL_LIMIT_NOT_ENFORCED " + fetchedExt.size);
  for (const i of [10, 11, 12]) assert.ok(!fetchedExt.has(`ext${i}.example`), "SIG:EXTERNAL_LIMIT_NOT_ENFORCED");
  const refs = json.discovery.coverage.references;
  const skipped = refs.filter((r) => r.status === "skipped" && r.reason === "external_limit").map((r) => r.input);
  assert.deepEqual(skipped, ext.slice(10), "SIG:EXTERNAL_SKIP_SILENT");
  assert.equal(json.discovery.coverage.externalSkipped, 3, "SIG:EXTERNAL_SKIP_SILENT");
  assert.ok(json.discovery.limited.includes("max_external_references"), "SIG:EXTERNAL_SKIP_SILENT");
  assert.equal(refs.length, 15, "SIG:EXTERNAL_SKIP_SILENT");
  // same-origin refs after the excess are still served (separate limit)
  assert.ok(json.llmsTxt.includes(`(${O}/b)`), "SIG:EXTERNAL_LIMIT_NOT_ENFORCED same-origin starved");
});

test("FAIL header allowlist: a custom secret / cookie / auth header never goes off-origin", async () => {
  assert.deepEqual(Object.keys(publicRequestHeaders({ "User-Agent": "u", Accept: "a", "Accept-Language": "en", "X-Custom-Secret": "s", Cookie: "c", Authorization: "b", "X-Api-Key": "k" })).sort(),
    ["Accept", "Accept-Language", "User-Agent"], "SIG:CUSTOM_HEADER_LEAKED_OFFSITE");
  const sent = [];
  setTransportForTests(async (url, o) => { sent.push({ url: url.toString(), headers: { ...(o.headers || {}) } }); return { status: 200, headers: { "content-type": "text/html" }, body: page("x") }; });
  try {
    await discoverSiteUrls({ origin: O, suppliedPaths: ["/in", "https://github.com/krabka-io"],
      headers: { "User-Agent": "u", Accept: "*/*", "X-Custom-Secret": "s3cret", Cookie: "sid=1", Authorization: "Bearer t" },
      lookup: async () => [{ address: "93.184.216.34", family: 4 }] });
  } finally { installFetchTransport(); }
  const off = sent.filter((x) => x.url.startsWith("https://github.com"));
  assert.equal(off.length, 1);
  const names = Object.keys(off[0].headers).map((k) => k.toLowerCase());
  for (const bad of ["x-custom-secret", "cookie", "authorization"]) assert.ok(!names.includes(bad), "SIG:CUSTOM_HEADER_LEAKED_OFFSITE " + bad);
  assert.ok(!JSON.stringify(off[0].headers).includes("s3cret"), "SIG:CUSTOM_HEADER_LEAKED_OFFSITE");
});

test("FAIL external body passthrough: only a bounded title/description is emitted for an external reference", async () => {
  const longDesc = "D".repeat(2000);
  const ext = `<html><head><title>${"T".repeat(300)}</title><meta name="description" content="${longDesc}"></head><body><p>BODY_SECRET_MARKER</p><script>BODY_SCRIPT_MARKER</script></body></html>`;
  stubSite((u) => (u === O + "/" || u === O ? home : u === "https://github.com/krabka-io" ? ext : null));
  const { status, json } = await generate(O, "&paths=" + encodeURIComponent("https://github.com/krabka-io"));
  assert.equal(status, 200);
  const all = JSON.stringify(json);
  assert.ok(!all.includes("BODY_SECRET_MARKER") && !all.includes("BODY_SCRIPT_MARKER"), "SIG:EXTERNAL_BODY_PASSTHROUGH");
  const line = json.llmsTxt.split("\n").find((l) => l.includes("(https://github.com/krabka-io)"));
  assert.ok(line, "SIG:SUPPLIED_EXTERNAL_REFUSED");
  assert.ok(line.length <= 80 + 130 + 64, "SIG:EXTERNAL_BODY_PASSTHROUGH line length " + line.length);
});
