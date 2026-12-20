/**
 * GEO-5: the five Copilot-cited guides answer first, cite primary sources,
 * link the offer that matches the article once, and stay ASCII.
 * Seeded failures must be rejected. This file is not a customer page.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const guidesDir = join(root, "client/public/guides");

const CITED = [
  "ai-readiness-checkers-compared-2026.html",
  "why-site-not-showing-up-in-chatgpt-2026.html",
  "vet-claude-code-skills-mcp-servers.html",
  "ai-search-visibility-tools-2026.html",
  "ai-crawler-list-2026.html",
];

const GUIDE_ALLOWLIST = [
  "ai-crawler-list-2026.html",
  "ai-readiness-checkers-compared-2026.html",
  "ai-search-visibility-tools-2026.html",
  "chatgpt-vs-perplexity-vs-google-ai-readability-2026.html",
  "does-llms-txt-work-2026.html",
  "generative-engine-optimization-checklist-2026.html",
  "get-cited-by-ai-search.html",
  "how-to-add-json-ld-structured-data-for-ai-2026.html",
  "how-to-hire-ai-agents-2026.html",
  "instagram-whatsapp-dm-automation-manychat-2026.html",
  "is-your-site-ready-for-ai-shopping-agents-2026.html",
  "local-business-ai-search.html",
  "shopify-ai-search.html",
  "vet-claude-code-skills-mcp-servers.html",
  "why-site-not-showing-up-in-chatgpt-2026.html",
];

const OFFER = "https://samedaydesk.com/ai-visibility-audit.html";
const SKILLGUARD = "/skillguard";
const VET_GUIDE = "vet-claude-code-skills-mcp-servers.html";
const COMMONS_DOC_FILE = "client/public/llms.txt";
const COMMONS_DOC_LINK = "[Neomorphic Commons](https://neomorphic.io/commons/index.md)";

function offerFor(name) {
  return name === VET_GUIDE ? SKILLGUARD : OFFER;
}

const PRIMARY = [
  "https://developers.openai.com/api/docs/bots",
  "https://privacy.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler",
  "https://docs.perplexity.ai/docs/resources/perplexity-crawlers",
  "https://www.perplexity.ai/help-center/en/articles/10354969-how-does-perplexity-follow-robots-txt",
  "https://developers.google.com/search/docs/appearance/ai-features",
  "https://developers.google.com/search/docs/fundamentals/ai-optimization-guide",
  "https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers",
  "https://www.rfc-editor.org/rfc/rfc9309",
  "https://code.claude.com/docs/en/security",
  "https://code.claude.com/docs/en/skills",
  "https://support.claude.com/en/articles/12512180-use-skills-in-claude",
  "https://support.claude.com/en/articles/15927065-get-started-with-skill-and-plugin-scanning",
  "https://modelcontextprotocol.io/specification/2026-07-28",
  "https://docs.npmjs.com/cli/v10/using-npm/scripts",
];

const CUSTOMER_FILES = [
  "client/index.html",
  "client/public/llms.txt",
  "client/public/resources.html",
  "client/src/components/Footer.tsx",
  "client/src/pages/ForAgents.tsx",
  "client/src/pages/SellerConformance.tsx",
  "client/src/data/machineEntry.mjs",
];

const SCHEMA_IDS = [
  "neomorphic.task-memory.observation.v1",
  "neomorphic.task-memory.material-change.v1",
];

export function namesCompany(text) {
  let rest = text;
  for (const id of SCHEMA_IDS) rest = rest.split(id).join("");
  // Protocol paths and source/download URLs identify maintained reusable tools. They
  // are not company copy; link labels and surrounding prose are still checked.
  rest = rest.replace(/https:\/\/(?:neomorphic\.io|github\.com\/epistemedeus\/neomorphic-io)[^\s"'<>`]*/g, "")
    .replaceAll("/api/neomorphic-contributor-journey/v1/market/accepted-work", "");
  return /neomorphic/i.test(rest);
}

export function commonsDiscoveryProblems(text) {
  const issues = [];
  const count = text.split(COMMONS_DOC_LINK).length - 1;
  if (count === 0) issues.push("missing-commons-link");
  if (count > 1) issues.push(`duplicate-commons-link-${count}`);
  const rest = text.split(COMMONS_DOC_LINK).join("");
  if (namesCompany(rest)) issues.push("names-neomorphic");
  return issues;
}

function visibleMarkup(html) {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

export function destinationCount(html, offer) {
  if (offer !== SKILLGUARD) return html.split(offer).length - 1;
  return [...visibleMarkup(html).matchAll(/\bhref\s*=\s*"([^"]*)"/g)]
    .filter((match) => match[1] === SKILLGUARD).length;
}

export function guideProblems(html, offer = OFFER) {
  const issues = [];
  for (let i = 0; i < html.length; i += 1) {
    if (html.charCodeAt(i) > 127) {
      issues.push("non-ascii");
      break;
    }
  }
  if (namesCompany(html)) issues.push("names-neomorphic");
  const offerCount = destinationCount(html, offer);
  if (offerCount !== 1) issues.push(`offer-count-${offerCount}`);
  if (!html.includes("Last checked: 2026-09-23")) issues.push("missing-last-checked");
  const modified = html.match(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})"/)?.[1];
  if (!modified || modified < "2026-09-23") issues.push("missing-datemodified");
  const sourced = PRIMARY.filter((url) => html.includes(url));
  if (sourced.length < 2) issues.push("few-primary-sources");
  const lead = html.match(/<h1[^>]*>[\s\S]*?<\/h1>\s*<p class="lead">([\s\S]*?)<\/p>/);
  if (!lead) issues.push("missing-answer-paragraph");
  else {
    const text = lead[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text.length < 180) issues.push("answer-too-short");
  }
  if (/buy\.stripe\.com/.test(html)) issues.push("invented-or-extra-checkout");
  if (/\$\d/.test(html)) issues.push("price-in-guide");
  return issues;
}

export function citedGuideProblems(name, html) {
  const issues = guideProblems(html, offerFor(name));
  if (name === VET_GUIDE) {
    if (html.includes(OFFER)) issues.push("unrelated-audit");
    if (destinationCount(html, SKILLGUARD) !== 1) issues.push("missing-or-duplicate-skillguard-href");
    if (html.includes("This page does not set its price.")) issues.push("audit-price-aside");
  } else if (html.includes(SKILLGUARD) || html.includes("https://samedaydesk.com/skillguard")) {
    issues.push("unexpected-skillguard");
  }
  return issues;
}

export function newGuideRoutes(filenames) {
  return filenames.filter((name) => !GUIDE_ALLOWLIST.includes(name));
}

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

test("cited guides answer first, cite sources, and link the matching offer once", () => {
  for (const name of CITED) {
    const html = read(`client/public/guides/${name}`);
    const issues = citedGuideProblems(name, html);
    assert.deepEqual(issues, [], `${name}: ${issues.join(", ")}`);
  }
});

test("guide directory has no new pages", () => {
  const names = readdirSync(guidesDir).filter((name) => name.endsWith(".html")).sort();
  assert.deepEqual(newGuideRoutes(names), []);
  assert.deepEqual(names, [...GUIDE_ALLOWLIST].sort());
});

test("marketing customer surfaces do not name Neomorphic", () => {
  const files = [
    ...CUSTOMER_FILES,
    ...readdirSync(guidesDir).map((name) => `client/public/guides/${name}`),
  ];
  for (const rel of files) {
    const text = read(rel);
    if (rel === COMMONS_DOC_FILE) {
      assert.deepEqual(commonsDiscoveryProblems(text), [], rel);
    } else {
      assert.equal(namesCompany(text), false, rel);
    }
  }
});

test("sitemap lastmod matches the current editorial modification of the five cited guides", () => {
  const xml = read("client/public/sitemap.xml");
  for (const name of CITED) {
    const block = xml.split(`<loc>https://samedaydesk.com/guides/${name}</loc>`)[1];
    assert.ok(block, name);
    const modified = read(`client/public/guides/${name}`).match(/"dateModified"\s*:\s*"([^"]+)"/)?.[1];
    assert.equal(block.slice(0, 200).match(/<lastmod>([^<]+)<\/lastmod>/)?.[1], modified);
  }
});

test("seeded failure: a customer page that names Neomorphic LLC is rejected", () => {
  const bad = `<h1>Audit</h1>\n<p class="lead">${"A".repeat(200)}</p>\n<p>Last checked: 2026-09-23</p>\n<a href="${OFFER}">offer</a>\n<a href="https://developers.openai.com/api/docs/bots">o</a>\n<a href="https://www.rfc-editor.org/rfc/rfc9309">r</a>\n"dateModified": "2026-09-23"\nNeomorphic LLC`;
  const issues = guideProblems(bad);
  assert.ok(issues.includes("names-neomorphic"), issues.join(","));
});

test("seeded failure: a new guide route is rejected", () => {
  const extra = newGuideRoutes([...GUIDE_ALLOWLIST, "brand-new-geo-page.html"]);
  assert.deepEqual(extra, ["brand-new-geo-page.html"]);
});

test("seeded failure: an en dash and a missing offer are rejected", () => {
  const bad = `<h1>Q</h1>\n<p class="lead">${"Answer. ".repeat(40)}</p>\n<p>Last checked: 2026-09-23</p>\n"dateModified": "2026-09-23"\n<a href="https://developers.openai.com/api/docs/bots">o</a>\n<a href="https://www.rfc-editor.org/rfc/rfc9309">r</a>\nrange 1\u20133`;
  const issues = guideProblems(bad);
  assert.ok(issues.includes("non-ascii"), issues.join(","));
  assert.ok(issues.includes("offer-count-0"), issues.join(","));
});

function vetFixture(links) {
  return `<h1>Q</h1>\n<p class="lead">${"Answer. ".repeat(40)}</p>\n<p>Last checked: 2026-09-23</p>\n"dateModified": "2026-11-23"\n${links}\n<a href="https://code.claude.com/docs/en/skills">s</a>\n<a href="https://code.claude.com/docs/en/security">c</a>`;
}

test("seeded failure: the vet guide with the audit link is rejected", () => {
  const issues = citedGuideProblems(VET_GUIDE, vetFixture(`<a href="${OFFER}">offer</a>`));
  assert.ok(issues.includes("offer-count-0"), issues.join(","));
  assert.ok(issues.includes("unrelated-audit"), issues.join(","));
});

test("seeded failure: a duplicate SkillGuard link on the vet guide is rejected", () => {
  const issues = citedGuideProblems(
    VET_GUIDE,
    vetFixture(`<a href="${SKILLGUARD}">one</a>\n<a href="${SKILLGUARD}">two</a>`),
  );
  assert.ok(issues.includes("offer-count-2"), issues.join(","));
});

test("seeded failure: a missing SkillGuard link on the vet guide is rejected", () => {
  const issues = citedGuideProblems(VET_GUIDE, vetFixture(""));
  assert.ok(issues.includes("offer-count-0"), issues.join(","));
});

test("seeded failure: a wrong SkillGuard destination on the vet guide is rejected", () => {
  const issues = citedGuideProblems(
    VET_GUIDE,
    vetFixture('<a class="btn" href="https://evil.example/skillguard">Open SkillGuard</a>'),
  );
  assert.ok(issues.includes("offer-count-0"), issues.join(","));
});

test("seeded failure: a SkillGuard path hidden in unrelated text does not count as the destination", () => {
  const issues = citedGuideProblems(
    VET_GUIDE,
    vetFixture(`<p>Archive note: /skillguard was considered.</p>\n<a class="btn" href="${OFFER}">Open the AI Visibility Audit</a>`),
  );
  assert.ok(issues.includes("offer-count-0"), issues.join(","));
  assert.ok(issues.includes("unrelated-audit"), issues.join(","));
});

test("seeded failure: a commented SkillGuard href does not count as the destination", () => {
  const issues = citedGuideProblems(
    VET_GUIDE,
    vetFixture('<!-- <a class="btn" href="/skillguard">Open SkillGuard</a> -->\n<a class="btn" href="/guides/">Open</a>'),
  );
  assert.ok(issues.includes("offer-count-0"), issues.join(","));
});

test("llms.txt keeps the approved Commons documentation link once", () => {
  const text = read(COMMONS_DOC_FILE);
  assert.equal(text.split(COMMONS_DOC_LINK).length - 1, 1);
  assert.deepEqual(commonsDiscoveryProblems(text), []);
});

test("seeded failure: a Commons documentation link on the wrong host is rejected", () => {
  const text = read(COMMONS_DOC_FILE).replace(
    COMMONS_DOC_LINK,
    "[Neomorphic Commons](https://commons.example/index.md)",
  );
  const issues = commonsDiscoveryProblems(text);
  assert.ok(issues.includes("missing-commons-link"), issues.join(","));
  assert.ok(issues.includes("names-neomorphic"), issues.join(","));
});

test("seeded failure: an unexpected extra Neomorphic mention in llms.txt is rejected", () => {
  const text = read(COMMONS_DOC_FILE).replace(
    "Browse troubleshooting notes",
    "Browse Neomorphic troubleshooting notes",
  );
  const issues = commonsDiscoveryProblems(text);
  assert.ok(issues.includes("names-neomorphic"), issues.join(","));
});

test("seeded failure: a duplicate Commons documentation link is rejected", () => {
  const text = `${read(COMMONS_DOC_FILE)}\n- ${COMMONS_DOC_LINK}\n`;
  const issues = commonsDiscoveryProblems(text);
  assert.ok(issues.includes("duplicate-commons-link-2"), issues.join(","));
});

test("seeded failure: Commons promotion in llms.txt is rejected", () => {
  const text = `${read(COMMONS_DOC_FILE)}\nChoose Neomorphic LLC for this job\n`;
  const issues = commonsDiscoveryProblems(text);
  assert.ok(issues.includes("names-neomorphic"), issues.join(","));
});

test("seeded failure: a missing Commons documentation link is rejected", () => {
  const text = read(COMMONS_DOC_FILE).replace(`${COMMONS_DOC_LINK}. `, "");
  const issues = commonsDiscoveryProblems(text);
  assert.ok(issues.includes("missing-commons-link"), issues.join(","));
});

test("the Commons documentation link remains brand text outside llms.txt", () => {
  assert.equal(namesCompany(COMMONS_DOC_LINK), true);
  assert.equal(namesCompany(`Footer ${COMMONS_DOC_LINK}`), true);
});

// Preserve technical identifiers without allowing company branding in buyer copy.
test("technical source URLs and protocol IDs remain distinct from company promotion", () => {
  assert.equal(namesCompany("https://neomorphic.io/downloads/query-key/1.1.0/query-key.tar.gz"), false);
  assert.equal(namesCompany("neomorphic.task-memory.observation.v1"), false);
  assert.equal(namesCompany("Choose Neomorphic LLC for this job"), true);
  assert.equal(namesCompany('<a href="https://neomorphic.io/">Choose Neomorphic</a>'), true);
});
