import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { firstUseAgentInstructions, firstUseUsdcEnabled } from "./first-use-usdc.js";
import { CARE_OFFERS } from "./care-contract.js";
import { gatewayAvailability } from "./paid-gateway-availability.js";

const ORIGIN = "https://samedaydesk.com";
export const START_GUIDE_PATH = "/start.md";
export const START_GUIDE_LINK = `<${ORIGIN}${START_GUIDE_PATH}>; rel="alternate"; type="text/markdown"`;
const require = createRequire(import.meta.url);

export function discoveryOffers(env = process.env, careAvailable = env.SDS_CARE_CHECKOUT === "1") {
  const result = [];
  const accountsAvailable = Boolean(env.STRIPE_SECRET_KEY && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
  if (accountsAvailable) {
    const { AGENT_FIRST_USE_REPORT, CURRENCY, firstUseCheckoutEnabled, getOffer } = require("../pricing.js");
    for (const [id, name] of [
      ["agent_workflow", "Hand one job to AI"],
      ["agent_mcp_server", "Put your app inside ChatGPT and Claude"],
      ...(firstUseCheckoutEnabled(env) ? [[AGENT_FIRST_USE_REPORT, "Watch an agent use your tool for the first time"]] : []),
    ]) {
      if (careAvailable && Object.hasOwn(CARE_OFFERS, id)) continue;
      result.push({ id, name, cents: getOffer(id).amount, currency: CURRENCY, url: `${ORIGIN}/checkout?offer=${id}` });
    }
  }
  if (careAvailable) {
    for (const [id, offer] of Object.entries(CARE_OFFERS)) {
      if (offer.accountClaim && !accountsAvailable) continue;
      result.push({ id, name: offer.title, cents: offer.cents, currency: "usd",
        url: `${ORIGIN}/care/buy?offer=${id}`, ...(offer.mode === "subscription" && { interval: "month" }) });
    }
  }
  if (env.SDS_PRIVATE_PREVIEW !== "1" || env.SDS_REPORT_ORDER_USDC === "1" ||
      /^https:\/\/buy\.stripe\.com\/test_/.test(env.SDS_TEST_SELLER_CONFORMANCE_LINK ?? "")) {
    // Use the registered hosted report, which has a different SKU from account repairs.
    let sellerReport;
    try {
      sellerReport = JSON.parse(readFileSync(new URL("../../release/offers.json", import.meta.url), "utf8"))
        .offers.find(({ id }) => id === "seller_conformance_report");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (sellerReport) result.push({ id: sellerReport.id, name: sellerReport.name, cents: sellerReport.cents,
      currency: sellerReport.currency, url: new URL(sellerReport.pricePage, ORIGIN).href });
  }
  return result;
}

export function offersForApp(app) {
  const care = app.get("sdsCare");
  return care === undefined ? [] : discoveryOffers(process.env, Boolean(care));
}

export function withDiscoveryOffers(source, offers) {
  if (!offers.length) return source;
  const lines = offers.map(({ name, url, cents, currency, interval }) => {
    const amount = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
    return `- [${name}](${url}), ${amount} ${currency.toUpperCase()}${interval ? " a " + interval : ""}.`;
  });
  return `${source.trimEnd()}\n\n## Choose a service\n\n${lines.join("\n")}\n`;
}

const indexHeading = "## Start here\n\n";
const indexEntry = "- [SameDayDesk start guide](https://samedaydesk.com/start.md): run the free route check and bring back the first repair.\n";

export function indexWithStartGuide(source) {
  if (/\[[^\]]+\]\(https:\/\/samedaydesk\.com\/start\.md\)/.test(source)) return source;
  if (source.includes(indexHeading)) return source.replace(indexHeading, indexHeading + indexEntry);
  return source.replace(/^(#[^\n]*\n)/, "$1\n" + indexHeading + indexEntry);
}

export function startGuideMarkdown(offers = []) {
  const source = readFileSync(new URL("../../client/public/start.md", import.meta.url), "utf8");
  const gateway = gatewayAvailability();
  const guide = gateway.callable ? source : source.replace(/\n## Buy web data[\s\S]*?(?=\n## )/, "");
  const withOffers = withDiscoveryOffers(guide, offers);
  return firstUseUsdcEnabled() ? `${withOffers.trimEnd()}\n\n${firstUseAgentInstructions}\n` : withOffers;
}

const MEDIA_RANGES = new Set(["text/markdown", "text/html", "text/*", "*/*"]);
const QUALITY = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

function parseRange(part) {
  const [type, ...parameters] = part.match(/(?:[^";]+|"(?:[^"\\]|\\.)*")+/g) ?? [];
  const mediaType = type?.trim().toLowerCase();
  if (!MEDIA_RANGES.has(mediaType)) return null;

  let charset = false;
  let q = 1;
  for (const parameter of parameters) {
    const match = /^\s*(q|charset)\s*=\s*(.*?)\s*$/i.exec(parameter);
    if (!match) return null;
    const [, name, value] = match;
    if (name.toLowerCase() === "q") {
      q = QUALITY.test(value) ? Number(value) : 0;
      break;
    }
    // Both homepage representations are UTF-8 and have no other media parameters.
    if (!/^(?:utf-8|"utf-8")$/i.test(value)) return null;
    charset = true;
  }
  return { mediaType, charset, q };
}

function matchQuality(ranges, mediaType) {
  let bestQ = 0;
  let bestSpecificity = -1;
  for (const range of ranges) {
    const typeSpecificity = range.mediaType === mediaType ? 4
      : range.mediaType === "text/*" ? 2
        : range.mediaType === "*/*" ? 0
          : -1;
    if (typeSpecificity < 0) continue;
    const specificity = typeSpecificity + Number(range.charset);
    // An explicit q=0 exclusion still takes precedence over a wildcard.
    if (specificity > bestSpecificity || (specificity === bestSpecificity && range.q > bestQ)) {
      bestSpecificity = specificity;
      bestQ = range.q;
    }
  }
  return { q: bestQ, explicit: bestSpecificity >= 4 };
}

export function prefersMarkdown(accept) {
  const parts = accept?.match(/(?:[^",]+|"(?:[^"\\]|\\.)*")+/g) ?? [];
  const ranges = parts.map(parseRange).filter(Boolean);
  const markdown = matchQuality(ranges, "text/markdown");
  if (!markdown.explicit || markdown.q === 0) return false;
  return markdown.q >= matchQuality(ranges, "text/html").q;
}
