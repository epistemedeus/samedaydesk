import { createHash } from "node:crypto";
import { badgeLabel, badgeMessage, badgeScopeText, evidenceDateLabel, escapeMarkup as esc } from "./badge.js";
import { CHECK_SCOPE } from "./scorecard.js";

const STYLES = `
:root{color-scheme:light dark;--paper:#f4f1ea;--ink:#252627;--line:#c9c2b7;--accent:#9e3b2e}
@media(prefers-color-scheme:dark){:root{--paper:#0a0b0d;--ink:#efefe9;--line:#46484c;--accent:#ccff00}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.55 system-ui,sans-serif}
main{width:min(50rem,calc(100% - 2rem));margin:clamp(1rem,6vw,4rem) auto;padding:clamp(1rem,5vw,3rem);border:1px solid var(--line);overflow-wrap:anywhere}
a{color:var(--accent);text-underline-offset:.22em}a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:.22em}
h1{font-size:clamp(1.8rem,6vw,3rem);line-height:1.1;letter-spacing:-.035em;margin:.6em 0 .4em}h2{font-size:1.3rem;margin:1.4em 0 .35em}
a,summary{touch-action:manipulation}summary{cursor:pointer;font-weight:650}details{border-top:1px solid var(--line);margin:1.35rem 0;padding-top:1rem}
ul{padding-inline-start:1.25em}li+li{margin-top:.45em}p{margin:.65em 0}img{display:block;max-width:100%;height:auto}code{font-size:.88em}
`;
export const DIRECTORY_STYLE_HASH = createHash("sha256").update(STYLES).digest("base64");

function page(title, description, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · SameDayDesk</title><meta name="description" content="${esc(description)}">
<style>${STYLES}</style></head><body><main>${body}</main></body></html>`;
}

function catalogLinks(catalog) {
  if (!catalog.length) return "";
  const items = catalog.map((item) => {
    const price = `${item.cents / 100} USD${item.interval === "month" ? " per month" : ""}`;
    return `<li><a href="${esc(item.href)}">${esc(item.title)} · ${esc(price)}</a></li>`;
  }).join("");
  return `<h2>Get help with your setup</h2><ul>${items}</ul>`;
}

function detailPath(card) {
  return `/directory/${card.kind}/${card.subjectKey}`;
}

const SUMMARIES = {
  checked: "Dated check",
  stale: "Historical check",
  partial: "Partial check",
  failed: "Check found a failure",
  unknown: "Check details to review",
  unassessed: "Check could not be assessed",
};

function summary(card) {
  if (card.status === "stale" && card.completeness === "incomplete") return "Historical, partial check";
  return SUMMARIES[card.status];
}

function listing(cards, heading) {
  if (!cards.length) return "";
  const rows = cards.map((card) => `<li><a href="${esc(detailPath(card))}">${esc(card.subjectKey)}</a> · ${esc(summary(card))} · ${esc(evidenceDateLabel(card))}</li>`).join("");
  return `<h2>${heading}</h2><ul>${rows}</ul>`;
}

function observationList(observations) {
  if (!observations.length) return "";
  const lines = observations.map((item) => {
    const version = item.protocolVersion || item.x402Version || item.registryVersion;
    const parts = [item.method, item.registryStatus, item.status, item.checkedAt?.slice(0, 10), version ? `version ${version}` : null];
    if (item.unpaid402OutputSchemaPresent === false) parts.push("response schema unchecked");
    return `<li><code>${esc(item.route || item.id)}</code> · ${esc(parts.filter(Boolean).join(" · "))}</li>`;
  }).join("");
  return `<h2>Recorded observations</h2><ul>${lines}</ul>`;
}

export function renderIndexHtml(directory) {
  const intro = "Read dated checks of tool connections and payment requests. Open a listing to see the recorded responses and copy its badge. Free to browse.";
  return page("Agent tools and payment checks", intro, `
<a href="/">SameDayDesk</a>
<h1>Agent tools and payment checks</h1>
<p>${esc(intro)}</p>
${listing(directory.mcp, "Tool connections")}
${listing(directory.x402, "Payment requests")}
${catalogLinks(directory.catalog)}`);
}

function followUpHtml(followUp) {
  if (!followUp) return "";
  const action = followUp.nextAction
    ? `<p><a href="${esc(followUp.nextAction.href)}">${esc(followUp.nextAction.label)}</a></p>`
    : "";
  const references = followUp.references.map(({ href, label }) =>
    `<li><a href="${esc(href)}">${esc(label)}</a></li>`).join("");
  return `<h2>Next checks</h2>${action}<ul>${references}</ul>`;
}

export function renderScorecardHtml(card) {
  const badge = `${detailPath(card)}/badge.svg`;
  const badgeAlt = `${badgeLabel(card)} · ${badgeMessage(card)}`;
  const copyBadge = `![${badgeLabel(card)}](https://samedaydesk.com${badge})`;
  const scope = badgeScopeText(card);
  const intro = `${summary(card)} · ${evidenceDateLabel(card)}. ${CHECK_SCOPE} covers ${scope}.`;
  const notes = card.limitations.map((note) => `<li>${esc(note)}</li>`).join("");
  const versions = card.kind === "mcp"
    ? [card.observedProtocolVersion && `MCP protocolVersion ${card.observedProtocolVersion}`, card.registrySchema && `Registry document schema ${card.registrySchema}`]
    : [card.observedX402Version && `x402Version ${card.observedX402Version}`, ...card.wellKnownPaths];
  return page(card.subjectKey, intro, `
<a href="/directory">All checks</a>
<h1>${esc(card.subjectKey)}</h1>
<p>${esc(intro)}</p>
<p><img alt="${esc(badgeAlt)}" src="${esc(badge)}"></p>
<p><a href="${esc(detailPath(card))}?format=json">Read the JSON record</a></p>
${followUpHtml(card.followUp)}
<details><summary>Copy README badge</summary><p><code>${esc(copyBadge)}</code></p></details>
<details><summary>Technical details</summary>
<p>${esc(versions.filter(Boolean).join(" · "))}</p>
${observationList(card.observations)}
${notes ? `<h2>Scope and follow-up</h2><ul>${notes}</ul>` : ""}
</details>
${catalogLinks(card.catalog)}`);
}
