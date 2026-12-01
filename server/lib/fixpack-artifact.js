// Free starter vs paid complete Fix Pack artifacts.
// Starter is intentionally narrower: Organization JSON-LD + AI-crawler robots.txt only.
// Complete adds FAQPage JSON-LD, sitemap.xml, and title/meta/Open Graph guidance.
const attr = (tag, n) => {
  const m = tag.match(new RegExp(n + '\\s*=\\s*["\']([^"\']*)["\']', "i"));
  return m ? m[1].trim() : null;
};

function analyze(html) {
  const o = { title: null, description: null, og: 0, h1: null, links: [] };
  if (!html) return o;
  const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (tm) o.title = tm[1].replace(/\s+/g, " ").trim();
  const hm = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (hm) o.h1 = hm[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  for (const tag of html.match(/<meta[^>]+>/gi) || []) {
    if ((attr(tag, "name") || "").toLowerCase() === "description") o.description = attr(tag, "content");
    if ((attr(tag, "property") || "").toLowerCase().startsWith("og:")) o.og++;
  }
  for (const a of html.match(/href\s*=\s*["']([^"'#?]+)["']/gi) || []) {
    const m = a.match(/["']([^"']+)["']/);
    if (m && /^\/[a-z]/i.test(m[1])) o.links.push(m[1]);
  }
  return o;
}

async function inspectSite(rawUrl) {
  const [{ collectObservation }, { evaluateReport }] = await Promise.all([
    import("./free-check-v2/probe.js"),
    import("./free-check-v2/rules.js"),
  ]);
  const observed = await collectObservation(rawUrl, { scope: "policy", renderer: null, cruxKey: null });
  if (!observed.document) throw new Error("The site did not return a readable public HTML page.");
  const origin = new URL(observed.url).origin;
  const host = new URL(origin).hostname.replace(/^www\./, "");
  const a = analyze(observed.page.body);
  const name = (observed.document.siteName || observed.document.entities.find(entity => entity.name)?.name
    || a.title?.split(/\s[|:\-]\s/)[0].trim() || host).slice(0, 60);
  const desc = (a.description || a.h1 || "").slice(0, 300);
  return { origin, host, a, name, desc, policies: observed.policies,
    robotsFinding: evaluateReport(observed).checks.find(check => check.id === "robots") };
}

function organizationJsonLd(site) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: site.name,
    url: site.origin,
    ...(site.desc && { description: site.desc }),
  };
}

function faqJsonLd(site) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: `What does ${site.name} do?`,
        acceptedAnswer: { "@type": "Answer", text: site.desc || "REPLACE with a visible answer describing your services." },
      },
      {
        "@type": "Question",
        name: `Where is ${site.name} located / what area does it serve?`,
        acceptedAnswer: { "@type": "Answer", text: "REPLACE with your address or service area." },
      },
      {
        "@type": "Question",
        name: `How do I contact ${site.name}?`,
        acceptedAnswer: { "@type": "Answer", text: "REPLACE with phone, email, or contact page." },
      },
    ],
  };
}

function robotsGuidance(site) {
  const search = site.policies.filter(policy => policy.purpose === "search");
  const status = { true: "allowed", false: "disallowed", null: "unverified" };
  return [
    "Review the rules already in your robots.txt. Keep your existing path and training preferences.",
    site.robotsFinding.detail,
    ...search.map(policy => `- ${policy.agent}: ${status[policy.allowed]} on the checked page.`),
    "Allow only the public paths you want each search crawler to reach. User-request fetches and training controls serve separate purposes.",
  ].join("\n");
}

function sitemapXml(site) {
  const urls = [...new Set([site.origin + "/", ...site.a.links.slice(0, 30).map((l) => site.origin + l)])].slice(0, 25);
  const escape = value => value.replace(/[<>&'"]/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[char]);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
    + urls.map((x) => `  <url><loc>${escape(x)}</loc></url>`).join("\n")
    + `\n</urlset>\n`;
}

function titleMetaOgLines(site) {
  const titleRec = site.a.title && site.a.title.length >= 15 && site.a.title.length <= 65
    ? `Title OK (${site.a.title.length} chars).`
    : `Use a 15-65 char title, e.g. "${site.name}: ${(site.a.h1 || "what you do, where").slice(0, 40)}".`;
  const descRec = site.a.description && site.a.description.length >= 70 && site.a.description.length <= 165
    ? `Meta description OK (${site.a.description.length} chars).`
    : `Add a 70-165 char meta description, e.g. "${site.desc.slice(0, 150)}".`;
  const ogRec = site.a.og >= 3
    ? `Open Graph present (${site.a.og} tags).`
    : `Add og:title/og:description/og:url/og:image/og:type.`;
  return [titleRec, descRec, ogRec];
}

/** Free starter: Organization JSON-LD + AI-crawler robots.txt only. */
export async function generateStarterFixPack(rawUrl) {
  const site = await inspectSite(rawUrl);
  const orgLd = organizationJsonLd(site);
  const robots = robotsGuidance(site);
  return [
    `# AI Readiness Free Starter for ${site.host}`,
    "Check the Organization JSON-LD against your homepage and review its robots.txt rules. The paid Fix Pack adds FAQ structured data, a sitemap file, and title/meta/Open Graph fixes tailored to this site.",
    "",
    "## 1. Organization JSON-LD",
    '<script type="application/ld+json">',
    JSON.stringify(orgLd, null, 2),
    "</script>",
    "## 2. robots.txt",
    robots,
    "",
    `Verify after deploying: https://samedaydesk.com/scan?url=${site.host}`,
  ].join("\n");
}

/** Paid complete Fix Pack: all five sections. */
export async function generateCompleteFixPack(rawUrl) {
  const site = await inspectSite(rawUrl);
  const orgLd = organizationJsonLd(site);
  const faqLd = faqJsonLd(site);
  const robots = robotsGuidance(site);
  const sitemap = sitemapXml(site);
  const [titleRec, descRec, ogRec] = titleMetaOgLines(site);

  return [
    `# AI Readiness Fix Pack for ${site.host}`,
    "Check the Organization markup against your homepage. Review robots.txt and publish canonical public pages in the sitemap. Use each search service’s webmaster tools to check indexing.",
    "",
    "## 1. Organization JSON-LD",
    '<script type="application/ld+json">',
    JSON.stringify(orgLd, null, 2),
    "</script>",
    "## 2. FAQPage JSON-LD",
    "Draft: use only questions and answers visible on the page and fill in each placeholder before publishing.",
    '<script type="application/ld+json">',
    JSON.stringify(faqLd, null, 2),
    "</script>",
    "## 3. robots.txt",
    robots,
    "## 4. sitemap.xml",
    sitemap,
    "## 5. Title / meta / Open Graph",
    `- ${titleRec}`,
    `- ${descRec}`,
    `- ${ogRec}`,
    "",
    `Verify after deploying: https://samedaydesk.com/scan?url=${site.host}`,
  ].join("\n");
}

export function starterContainsOnlyAdvertisedSections(text) {
  const body = String(text || "");
  return body.includes("Organization JSON-LD")
    && body.includes("robots.txt")
    && !body.includes('"@type": "FAQPage"')
    && !body.includes("## 4. sitemap.xml")
    && !body.includes("## 5. Title / meta / Open Graph");
}

export function completeContainsFullSections(text) {
  const body = String(text || "");
  return body.includes("Organization JSON-LD")
    && body.includes("FAQPage")
    && body.includes("robots.txt")
    && body.includes("## 4. sitemap.xml")
    && body.includes("## 5. Title / meta / Open Graph");
}
