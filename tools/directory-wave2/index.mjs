import { constants } from "node:fs";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { evidenceDateLabel, escapeMarkup } from "../../server/conformance/badge.js";
import { publicRoute, publicTime } from "../../server/conformance/privacy.js";
import { mcpSubjectKey, x402SubjectKey } from "../../server/conformance/records.js";
import { STALE_AFTER_MS } from "../../server/conformance/scorecard.js";
import { MCP_CURRENT, MCP_VERSIONS } from "./protocol.mjs";

export const SCHEMA_VERSION = "samedaydesk.directory.checks.v1";
export const MAX_CHECKS = 12;
const MAX_SNAPSHOT_BYTES = 128 * 1024;
const PUBLISHED_SNAPSHOT = new URL("./published/2026-12-02.json", import.meta.url);
const EVIDENCE = new Set(["public-read", "fixture"]);
const REASONS = {
  unavailable: new Set(["connection", "http-unavailable"]),
  "auth-required": new Set(["http-auth"]),
  "protocol-refused": new Set(["public-address", "redirect", "response", "challenge", "initialize", "tools-list"]),
};
const CHECK = {
  mcp: { id: "mcp-tools-list", method: "tools/list", scope: "mcp.tools.list", label: "Tool list" },
  x402: { id: "x402-unsigned-challenge", method: "GET", scope: "x402.unpaid-get", label: "Payment request" },
};

function malformed() {
  return new Error("Invalid directory checks snapshot");
}

export function createChecksSnapshot(items, { evidence, now = Date.now(), generatedAt = new Date(now).toISOString() } = {}) {
  if (!EVIDENCE.has(evidence) || !publicTime(generatedAt) || Date.parse(generatedAt) > now ||
      !Array.isArray(items) || items.length < 1 || items.length > MAX_CHECKS) throw malformed();
  const snapshot = { schemaVersion: SCHEMA_VERSION, generatedAt, evidence, evidenceOwner: "SameDayDesk", mcp: [], x402: [] };
  const subjects = new Set();
  for (const item of items) {
    const { kind, subject, checkedAt, status, reason, httpStatus, protocolVersion, requestedProtocolVersion, x402Version } = item ?? {};
    if (kind !== "mcp" && kind !== "x402") throw malformed();
    const subjectKey = kind === "mcp" ? mcpSubjectKey(subject) : x402SubjectKey(subject);
    if (!subjectKey || subjects.has(`${kind}:${subjectKey}`) || !publicTime(checkedAt) ||
        Date.parse(checkedAt) > Date.parse(generatedAt) ||
        (httpStatus !== undefined && !(Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599))) {
      throw malformed();
    }
    subjects.add(`${kind}:${subjectKey}`);
    const checked = status === "checked";
    const legacyVersion = MCP_VERSIONS.includes(protocolVersion) && protocolVersion !== MCP_CURRENT;
    const modernVersion = requestedProtocolVersion === MCP_CURRENT;
    if (checked
      ? reason !== undefined || (kind === "mcp" ? httpStatus !== 200 || legacyVersion === modernVersion
        : httpStatus !== 402 || x402Version !== 2)
      : !Object.hasOwn(REASONS, status) || !REASONS[status].has(reason)) throw malformed();

    const host = x402SubjectKey(subject);
    if (!host) throw malformed();
    const [org, repo] = kind === "mcp" ? subjectKey.split("/") : [];
    const check = CHECK[kind];
    const route = kind === "x402" ? publicRoute(item.route) : null;
    const observation = {
      id: check.id, method: check.method, status, checkedAt,
      ...(reason ? { reason } : {}),
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(route ? { route } : {}),
      ...(checked && kind === "mcp" ? { jsonrpc: "2.0" } : {}),
      ...(checked && kind === "mcp" && legacyVersion ? { protocolVersion } : {}),
      ...(checked && kind === "mcp" && modernVersion ? { requestedProtocolVersion } : {}),
      ...(checked && kind === "x402" ? { x402Version } : {}),
      ...(checked && kind === "x402" && evidence === "public-read" ? { unpaid402: { source: "live_unpaid_402" } } : {}),
    };
    snapshot[kind].push({
      kind, subject: kind === "mcp" ? { org, repo, host } : { host }, subjectKey, status,
      freshness: now - Date.parse(checkedAt) > STALE_AFTER_MS ? "stale" : "current",
      checkedAt, evidenceFrom: checkedAt, methods: [check.method],
      scope: checked ? [check.scope] : [],
      observedProtocolVersion: observation.protocolVersion ?? null,
      requestedProtocolVersion: observation.requestedProtocolVersion ?? null,
      observedX402Version: observation.x402Version ?? null,
      observations: [observation],
      certification: false, livePayment: false, authorityClaim: false,
    });
  }
  return snapshot;
}

function project(input, now) {
  if (input?.schemaVersion !== SCHEMA_VERSION || !publicTime(input.generatedAt) ||
      !Array.isArray(input.mcp) || !Array.isArray(input.x402) ||
      input.mcp.length + input.x402.length > MAX_CHECKS) throw malformed();
  const items = ["mcp", "x402"].flatMap((kind) => input[kind].map((card) => {
    const observation = card?.observations?.[0];
    if (card?.kind !== kind || !Array.isArray(card.observations) || card.observations.length !== 1 ||
        observation?.id !== CHECK[kind].id || observation.method !== CHECK[kind].method ||
        observation.status !== card.status || observation.checkedAt !== card.checkedAt) throw malformed();
    return { ...observation, kind, subject: card.subject };
  }));
  return createChecksSnapshot(items, { evidence: input.evidence, now, generatedAt: input.generatedAt });
}

export async function readBoundedJson(file, maxBytes) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw malformed();
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxBytes) throw malformed();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
  } finally {
    await handle.close();
  }
}

export async function readChecksSnapshot(file, { now = Date.now(), allowFixtures = false } = {}) {
  const snapshot = project(await readBoundedJson(file, MAX_SNAPSHOT_BYTES), now);
  if (snapshot.evidence === "fixture" && !allowFixtures) throw malformed();
  return snapshot;
}

export async function writeChecksSnapshot(file, snapshot) {
  const data = project(snapshot, Date.now());
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o640 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

function outcome(card) {
  if (card.status === "checked") return card.kind === "mcp" ? "List received" : "Challenge received";
  if (card.status === "auth-required") return "Sign-in required";
  if (card.status === "unavailable") return "Response unavailable";
  return "Protocol response needs review";
}

function datedOutcome(card) {
  const date = evidenceDateLabel(card);
  return `${outcome(card)} · ${date}${card.freshness === "stale" ? " · Historical" : ""}`;
}

export function renderCheckBadge(card) {
  const label = CHECK[card.kind].label;
  const message = datedOutcome(card);
  const labelWidth = card.kind === "mcp" ? 67 : 112;
  const width = labelWidth + Math.max(152, 7 * message.length + 16);
  const scope = card.kind === "mcp" ? "First page of the tool list" : "Unsigned GET challenge";
  const title = escapeMarkup(`${card.subjectKey} · ${scope} · ${message}`);
  const color = card.status === "checked" && card.freshness === "current" ? "#285578" : "#535a66";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" viewBox="0 0 ${width} 24" role="img" aria-label="${title}">
  <title>${title}</title>
  <rect width="${width}" height="24" rx="3" fill="${color}"/>
  <path d="M3 0H${labelWidth}V24H3A3 3 0 0 1 0 21V3A3 3 0 0 1 3 0Z" fill="#242629"/>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="16">${escapeMarkup(label)}</text>
    <text x="${(width + labelWidth) / 2}" y="16">${escapeMarkup(message)}</text>
  </g>
</svg>
`;
}

export function renderChecksMarkdown(snapshot) {
  const lines = [
    "# Tool connections and payment requests",
    "",
    "Dated checks of public agent tools and payment endpoints. Free to browse.",
    "",
  ];
  for (const [kind, heading, purpose] of [
    ["mcp", "Tool connections", "First page of the tool list (MCP)"],
    ["x402", "Payment requests", "Unsigned GET challenge (x402)"],
  ]) {
    if (!snapshot[kind].length) continue;
    lines.push(`## ${heading}`, "");
    for (const card of snapshot[kind]) {
      const check = card.observations[0];
      const path = check.route ? ` at \`${check.route}\`` : "";
      const version = check.protocolVersion ? ` · MCP ${check.protocolVersion}`
        : check.requestedProtocolVersion ? ` · Request ${check.requestedProtocolVersion}`
        : check.x402Version ? ` · v${check.x402Version}` : "";
      lines.push(`- \`${card.subjectKey}\` · ${purpose}${path} · ${datedOutcome(card)}${version}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function createChecksHandler({ file = process.env.SDS_DIRECTORY_CHECKS_FILE ?? PUBLISHED_SNAPSHOT, now = Date.now } = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'");
    res.vary("Accept");
    const type = req.accepts(["application/json", "text/markdown"]);
    if (!type) return res.status(406).json({ error: "Choose application/json or text/markdown." });
    let snapshot;
    try {
      snapshot = await readChecksSnapshot(file, { now: now() });
    } catch {
      return res.status(503).json({ error: "Directory checks unavailable" });
    }
    if (type === "text/markdown") return res.type("text/markdown; charset=utf-8").send(renderChecksMarkdown(snapshot));
    return res.json(snapshot);
  };
}
