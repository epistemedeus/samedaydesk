const COLORS = {
  checked: "#285578",
  partial: "#805700",
  stale: "#535a66",
  failed: "#a32219",
  unknown: "#535a66",
  unassessed: "#535a66",
};

export function escapeMarkup(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function evidenceDateLabel(scorecard) {
  const last = scorecard.checkedAt?.slice(0, 10);
  const first = scorecard.evidenceFrom?.slice(0, 10);
  if (first && last && first !== last) return `${first} to ${last}`;
  return last ?? "date unverified";
}

export function badgeStatusLabel(scorecard) {
  const parts = new Set([scorecard.status]);
  if (scorecard.freshness === "stale") parts.add("stale");
  if (scorecard.completeness === "incomplete") parts.add("partial");
  return [...parts].join("/");
}

export function badgeScopeText(scorecard) {
  const checks = [];
  if (scorecard.scope.includes("mcp.registry.listing")) checks.push("registry listing");
  if (scorecard.scope.includes("mcp.initialize")) checks.push(`initialize ${scorecard.observedProtocolVersion}`);
  if (scorecard.scope.includes("x402.catalog-capture")) checks.push(scorecard.observedX402Version ? `catalog v${scorecard.observedX402Version}` : "catalog");
  if (scorecard.scope.includes("x402.unpaid-get")) checks.push("unpaid GET");
  return checks.join(" + ") || "scope unverified";
}

export function badgeMessage(scorecard) {
  return `${badgeStatusLabel(scorecard)} · ${badgeScopeText(scorecard)} · ${evidenceDateLabel(scorecard)}`;
}

export function badgeLabel(scorecard) {
  return `SameDayDesk ${scorecard.kind === "mcp" ? "MCP" : "x402"} self-check`;
}

export function renderBadgeSvg(scorecard) {
  const label = badgeLabel(scorecard);
  const message = badgeMessage(scorecard);
  const color = COLORS[scorecard.status] || COLORS.unknown;
  const labelWidth = 181;
  const messageWidth = Math.max(210, 7 * message.length);
  const width = labelWidth + messageWidth;
  const title = `${label} for ${scorecard.subjectKey} · ${message} · ${scorecard.methods.join("; ")}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" viewBox="0 0 ${width} 24" role="img" aria-label="${escapeMarkup(title)}">
  <title>${escapeMarkup(title)}</title>
  <clipPath id="r"><rect width="${width}" height="24" rx="3"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="24" fill="#242629"/>
    <rect x="${labelWidth}" width="${messageWidth}" height="24" fill="${color}"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="16">${escapeMarkup(label)}</text>
    <text x="${labelWidth + messageWidth / 2}" y="16">${escapeMarkup(message)}</text>
  </g>
</svg>
`;
}
