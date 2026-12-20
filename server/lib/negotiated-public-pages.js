import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { AGENT_FIRST_USE_REPORT } from "../pricing.js";
import { publicPageMarkdown } from "./public-page-markdown.js";
import { SITE_ORIGIN, publicFirstRenderPath } from "./spa-route-shells.js";
import { offersForApp, prefersMarkdown } from "./start-guide.js";
import { commerceUtm } from "./commerce-journey.js";

const GUIDE_FILE = /^[a-z0-9-]+\.html$/;
const OFFER_PAGES = ["/first-use-report", "/for-agents", "/tools/ai-readiness", "/x402", "/x402/seller-conformance"];

export function publicMarkdownFiles(clientDist) {
  const pages = new Map();
  const guideDirectory = path.join(clientDist, "guides");
  for (const entry of existsSync(guideDirectory) ? readdirSync(guideDirectory, { withFileTypes: true }) : []) {
    if (entry.isFile() && GUIDE_FILE.test(entry.name)) {
      pages.set(`/guides/${entry.name}`, { file: path.join(guideDirectory, entry.name), staticGuide: true });
    }
  }
  for (const url of OFFER_PAGES) {
    const file = publicFirstRenderPath(clientDist, url);
    if (existsSync(file)) pages.set(url, { file, staticGuide: false });
  }
  return pages;
}

export function createPublicMarkdown(clientDist) {
  const pages = publicMarkdownFiles(clientDist);
  return function publicMarkdown(req, res, next) {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const selected = pages.get(req.path);
    if (!selected) return next();
    if (!selected.staticGuide && Object.keys(req.query).length !== Object.keys(commerceUtm(req.query)).length) return next();
    res.vary("Accept");
    res.set("Cache-Control", "private, no-store");
    if (!prefersMarkdown(req.get("Accept"))) return next();

    const canonical = new URL(req.path, SITE_ORIGIN);
    const offers = offersForApp(req.app);
    const firstUseAvailable = offers.some(offer => offer.id === AGENT_FIRST_USE_REPORT);
    const linkAvailable = href => {
      const url = new URL(href);
      // Old guide checkout links can still describe earlier terms on the HTML page.
      // Require the current offer authority before projecting them as buying links.
      if (selected.staticGuide && url.hostname === "buy.stripe.com") return offers.some(offer => offer.url === href);
      return firstUseAvailable || url.origin !== SITE_ORIGIN || url.pathname !== "/checkout" ||
        url.searchParams.get("offer") !== AGENT_FIRST_USE_REPORT;
    };
    let html;
    try { html = readFileSync(selected.file, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return next();
      return next(error);
    }
    const markdown = publicPageMarkdown(html, canonical, { linkAvailable, omitUnavailableOfferBlocks: selected.staticGuide });
    if (!markdown) return next();
    const requestLine = `Request the 49 USD report at ${SITE_ORIGIN}/first-use-report#request. Include one public HTTPS URL, the task and the expected result. The homepage form at ${SITE_ORIGIN}/#task also accepts the request.`;
    const body = req.path === "/first-use-report" && !firstUseAvailable
      ? (markdown.includes("/first-use-report#request") ? markdown : `${requestLine}\n\n${markdown}`)
      : markdown;
    const bytes = Buffer.from(body);
    res.status(200).set({
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Length": String(bytes.length),
      "Link": `<${canonical.href}>; rel="canonical"`,
    });
    return req.method === "HEAD" ? res.end() : res.end(bytes);
  };
}
