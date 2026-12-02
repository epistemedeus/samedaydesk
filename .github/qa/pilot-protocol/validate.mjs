#!/usr/bin/env node
// Shared MCP Registry (server.json / server-card.json / tools), A2A v1.0 JWS, x402, and Mozilla cq v1
// Schema Conformance CLI (Plan 31/32 NF-2, consolidated with PR #791).
// Zero external dependencies; designed for direct CLI use and reusable GitHub Actions across all three sites.

import { appendFile, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_MAX_CARD_BYTES,
  MAX_402_HEADER_BYTES,
  normalizeSiteId,
  validateA2aAgentCard,
  validateCqKnowledgeUnits,
  validateCqNodeDiscovery,
  validateCrossArtifactConsistency,
  validateMcpServerCard,
  validateMcpServerJson,
  validateMcpTools,
  validateX402Descriptor,
} from "./validators.mjs";

const LIVE_TIMEOUT_MS = 15_000;
const MAX_COLLECTION_BYTES = 2 * 1024 * 1024;

export const LIVE_PROTOCOL_TARGETS = Object.freeze([
  Object.freeze({ id: "sdsA2a", kind: "a2a", site: "samedaydesk", url: "https://agents.samedaydesk.com/.well-known/agent-card.json", expectStatus: 200 }),
  Object.freeze({ id: "sdsX402", kind: "x402", site: "samedaydesk", url: "https://agents.samedaydesk.com/.well-known/x402", expectStatus: 200 }),
  Object.freeze({ id: "sds402Challenge", kind: "x402", site: "samedaydesk", url: "https://agents.samedaydesk.com/commerce/seller-integrity-audit", expectStatus: 402 }),
  Object.freeze({ id: "neoCommonsUnits", kind: "cq-units", site: "neomorphic", url: "https://neomorphic.io/commons/units.json", expectStatus: 200 }),
]);

function validateOrigin(raw, { allowLocal = false } = {}) {
  const parsed = new URL(raw);
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error(`Origin must be credential-free without fragment: ${raw}`);
  }
  const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
  if (parsed.protocol === "https:") return parsed.origin;
  if (allowLocal && parsed.protocol === "http:" && isLocal) return parsed.origin;
  throw new Error(`Origin must use https:// (pass --allow-local for localhost): ${raw}`);
}

async function fetchLiveJsonText(url, { fetchImpl = fetch, expectedStatus = 200, maxBytes = DEFAULT_MAX_CARD_BYTES + 65_536 } = {}) {
  const res = await fetchImpl(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
    headers: {
      accept: "application/json, application/mcp-server-card+json, */*;q=0.5",
      "user-agent": "Pilot-MCP-A2A-Validator/1.0 (+https://github.com/epistemedeus/pilot)",
    },
  });
  const body = await res.text();
  const bytes = Buffer.byteLength(body, "utf8");
  const rawPaymentHeader =
    res.headers?.get?.("payment-required") || res.headers?.["payment-required"] || null;
  if (bytes > maxBytes) {
    return { ok: false, status: res.status, rawPaymentHeader, error: `${url} exceeds ${maxBytes} bytes (${bytes} bytes)` };
  }
  if (res.status !== expectedStatus) {
    return { ok: false, status: res.status, rawPaymentHeader, error: `${url} returned HTTP ${res.status} (expected ${expectedStatus})` };
  }
  return { ok: true, status: res.status, text: body, rawPaymentHeader };
}

export async function runConformanceValidation({
  site = null,
  serverJsonPath = null,
  serverCardPath = null,
  agentCardPath = null,
  mcpToolsPath = null,
  x402Path = null,
  cqUnitsPath = null,
  cqNodePath = null,
  liveOrigin = null,
  liveProtocolSuite = false,
  liveTargets = null,
  allowLocal = false,
  jwksPath = null,
  publicKeyPath = null,
  allowEmbeddedJwk = false,
  requireSignature = false,
  strictBrandHygiene = true,
  strictSchemaVersion = false,
  maxBytes = DEFAULT_MAX_CARD_BYTES,
  maxHeaderBytes = MAX_402_HEADER_BYTES,
  fetchImpl = fetch,
} = {}) {
  const siteId = site ? normalizeSiteId(site) : null;
  if (
    !serverJsonPath &&
    !serverCardPath &&
    !agentCardPath &&
    !mcpToolsPath &&
    !x402Path &&
    !cqUnitsPath &&
    !cqNodePath &&
    !liveOrigin &&
    !liveProtocolSuite
  ) {
    throw new Error(
      "Provide at least one of --server-json, --server-card, --agent-card, --mcp-tools, --x402, --cq-units, --cq-node, --live-origin, or --live-protocol-suite"
    );
  }

  let jwks = null;
  if (jwksPath) {
    jwks = JSON.parse(await readFile(resolve(jwksPath), "utf8"));
  }
  let publicKeyPem = null;
  if (publicKeyPath) {
    publicKeyPem = await readFile(resolve(publicKeyPath), "utf8");
  }

  const artifacts = {};
  let serverJsonResult = null;
  let serverCardResult = null;
  let agentCardResult = null;

  const readFileSafe = async (filePath, kind, validateFn) => {
    try {
      const raw = await readFile(resolve(filePath), "utf8");
      return { source: filePath, ...validateFn(raw) };
    } catch (error) {
      return {
        ok: false,
        kind,
        source: filePath,
        bytes: 0,
        errors: [`Unable to read ${filePath}: ${error.message}`],
        warnings: [],
      };
    }
  };

  if (serverJsonPath) {
    serverJsonResult = await readFileSafe(serverJsonPath, "mcp-server-json", (raw) =>
      validateMcpServerJson(raw, { site: siteId, strictBrandHygiene, maxBytes })
    );
    artifacts.serverJson = serverJsonResult;
  }

  if (serverCardPath) {
    serverCardResult = await readFileSafe(serverCardPath, "mcp-server-card", (raw) =>
      validateMcpServerCard(raw, { site: siteId, strictBrandHygiene, maxBytes })
    );
    artifacts.serverCard = serverCardResult;
  }

  if (agentCardPath) {
    agentCardResult = await readFileSafe(agentCardPath, "a2a-agent-card", (raw) =>
      validateA2aAgentCard(raw, {
        site: siteId,
        strictBrandHygiene,
        maxBytes,
        jwks,
        publicKeyPem,
        allowEmbeddedJwk,
        requireSignature,
      })
    );
    artifacts.agentCard = agentCardResult;
  }

  if (mcpToolsPath) {
    artifacts.mcpTools = await readFileSafe(mcpToolsPath, "mcp-tools", (raw) =>
      validateMcpTools(raw, { strictSchemaVersion })
    );
  }

  if (x402Path) {
    artifacts.x402 = await readFileSafe(x402Path, "x402", (raw) =>
      validateX402Descriptor(raw, { maxHeaderBytes })
    );
  }

  if (cqUnitsPath) {
    artifacts.cqUnits = await readFileSafe(cqUnitsPath, "cq-units", (raw) => validateCqKnowledgeUnits(raw));
  }

  if (cqNodePath) {
    artifacts.cqNode = await readFileSafe(cqNodePath, "cq-node", (raw) => validateCqNodeDiscovery(raw, { maxBytes }));
  }

  if (liveOrigin) {
    const origin = validateOrigin(liveOrigin, { allowLocal });
    if (!serverCardResult) {
      const url = `${origin}/.well-known/mcp/server-card.json`;
      const fetched = await fetchLiveJsonText(url, { fetchImpl, maxBytes: maxBytes + 65_536 });
      serverCardResult = fetched.ok
        ? { source: url, ...validateMcpServerCard(fetched.text, { site: siteId, strictBrandHygiene, maxBytes }) }
        : { ok: false, kind: "mcp-server-card", source: url, bytes: 0, errors: [fetched.error], warnings: [] };
      artifacts.serverCard = serverCardResult;
    }
    if (!agentCardResult) {
      const url = `${origin}/.well-known/agent-card.json`;
      const fetched = await fetchLiveJsonText(url, { fetchImpl, maxBytes: maxBytes + 65_536 });
      agentCardResult = fetched.ok
        ? {
            source: url,
            ...validateA2aAgentCard(fetched.text, {
              site: siteId,
              strictBrandHygiene,
              maxBytes,
              jwks,
              publicKeyPem,
              allowEmbeddedJwk,
              requireSignature,
            }),
          }
        : { ok: false, kind: "a2a-agent-card", source: url, bytes: 0, errors: [fetched.error], warnings: [] };
      artifacts.agentCard = agentCardResult;
    }
  }

  if (liveProtocolSuite) {
    const targets = liveTargets || LIVE_PROTOCOL_TARGETS;
    for (const target of targets) {
      const fetched = await fetchLiveJsonText(target.url, {
        fetchImpl,
        expectedStatus: target.expectStatus ?? 200,
        maxBytes: MAX_COLLECTION_BYTES,
      });
      if (!fetched.ok) {
        artifacts[target.id] = {
          ok: false,
          kind: target.kind,
          source: target.url,
          bytes: 0,
          errors: [fetched.error],
          warnings: [],
        };
        continue;
      }
      if (target.kind === "a2a") {
        artifacts[target.id] = {
          source: target.url,
          ...validateA2aAgentCard(fetched.text, {
            site: target.site || siteId,
            strictBrandHygiene,
            maxBytes,
            jwks,
            publicKeyPem,
            allowEmbeddedJwk,
            requireSignature,
          }),
        };
      } else if (target.kind === "x402") {
        let payload = fetched.text;
        if (fetched.rawPaymentHeader && !String(fetched.text || "").trim()) {
          payload = Buffer.from(fetched.rawPaymentHeader, "base64").toString("utf8");
        }
        artifacts[target.id] = {
          source: target.url,
          ...validateX402Descriptor(payload, {
            rawHeaderValue: fetched.rawPaymentHeader,
            maxHeaderBytes,
          }),
        };
      } else if (target.kind === "cq-units") {
        artifacts[target.id] = {
          source: target.url,
          ...validateCqKnowledgeUnits(fetched.text),
        };
      } else if (target.kind === "cq-node") {
        artifacts[target.id] = {
          source: target.url,
          ...validateCqNodeDiscovery(fetched.text, { maxBytes }),
        };
      }
    }
  }

  const consistency = validateCrossArtifactConsistency({
    serverJsonResult,
    serverCardResult,
    agentCardResult,
  });

  const allErrors = [
    ...Object.values(artifacts).flatMap((item) => item.errors || []),
    ...consistency.errors,
  ];
  const allWarnings = [
    ...Object.values(artifacts).flatMap((item) => item.warnings || []),
    ...consistency.warnings,
  ];
  const schemaOk =
    Object.values(artifacts).every((item) => (item.schemaOk !== undefined ? item.schemaOk : item.ok)) &&
    consistency.errors.length === 0;
  const brandPolicyOk = Object.values(artifacts).every((item) =>
    item.brandPolicyOk !== undefined ? item.brandPolicyOk : true
  );

  return {
    schema: "pilot.schema-validation.v2",
    ok: allErrors.length === 0,
    schemaOk,
    brandPolicyOk,
    checkedAt: new Date().toISOString(),
    site: siteId,
    errorCount: allErrors.length,
    warningCount: allWarnings.length,
    errors: allErrors,
    warnings: allWarnings,
    artifacts,
    consistency,
  };
}

export function formatMarkdownSummary(report) {
  const lines = [];
  lines.push(`### MCP, A2A v1.0, x402 & cq Schema Conformance (${report.ok ? "PASS" : "FAIL"})`);
  lines.push("");
  lines.push(`- **Site:** ${report.site || "unspecified"} | **Protocol Schema:** ${report.schemaOk ? "PASS" : "FAIL"} | **Pilot Brand Policy:** ${report.brandPolicyOk ? "PASS" : "FAIL"}`);
  lines.push(`- **Errors:** ${report.errorCount} | **Warnings:** ${report.warningCount}`);
  lines.push("");
  lines.push("| Artifact | Source | Status | Bytes | Errors | Warnings |");
  lines.push("| --- | --- | --- | ---: | ---: | ---: |");
  for (const [key, item] of Object.entries(report.artifacts)) {
    lines.push(
      `| \`${key}\` | \`${item.source}\` | ${item.ok ? "PASS" : "FAIL"} | ${item.bytes ?? 0} | ${item.errors.length} | ${item.warnings.length} |`
    );
  }
  if (report.errors.length) {
    lines.push("");
    lines.push("#### Errors");
    for (const err of report.errors) lines.push(`- ${err}`);
  }
  if (report.warnings.length) {
    lines.push("");
    lines.push("#### Warnings");
    for (const warn of report.warnings) lines.push(`- ${warn}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function formatHumanOutput(report) {
  const lines = [];
  lines.push(`MCP, A2A v1.0, x402 & cq Conformance Validator (${report.checkedAt})`);
  lines.push(
    `Overall: ${report.ok ? "PASS" : "FAIL"} (schema=${report.schemaOk ? "PASS" : "FAIL"}, brandPolicy=${report.brandPolicyOk ? "PASS" : "FAIL"}, ${report.errorCount} errors, ${report.warningCount} warnings)`
  );
  for (const [key, item] of Object.entries(report.artifacts)) {
    lines.push(`  [${item.ok ? "PASS" : "FAIL"}] ${key} (${item.source}, ${item.bytes ?? 0} bytes)`);
    for (const err of item.errors) lines.push(`    ERROR: ${err}`);
    for (const warn of item.warnings) lines.push(`    WARN:  ${warn}`);
  }
  for (const err of report.consistency.errors) lines.push(`  ERROR (consistency): ${err}`);
  for (const warn of report.consistency.warnings) lines.push(`  WARN  (consistency): ${warn}`);
  return lines.join("\n");
}

function parseBoolFlag(value, name) {
  if (value === undefined) return true;
  const norm = String(value).trim().toLowerCase();
  if (norm === "true" || norm === "1" || norm === "yes") return true;
  if (norm === "false" || norm === "0" || norm === "no") return false;
  throw new Error(`${name} expects true/false (got "${value}")`);
}

function parseCliArgs(argv) {
  const opts = {
    site: null,
    serverJsonPath: null,
    serverCardPath: null,
    agentCardPath: null,
    mcpToolsPath: null,
    x402Path: null,
    cqUnitsPath: null,
    cqNodePath: null,
    liveOrigin: null,
    liveProtocolSuite: false,
    allowLocal: false,
    jwksPath: null,
    publicKeyPath: null,
    allowEmbeddedJwk: false,
    requireSignature: false,
    strictBrandHygiene: true,
    strictSchemaVersion: false,
    maxBytes: DEFAULT_MAX_CARD_BYTES,
    maxHeaderBytes: MAX_402_HEADER_BYTES,
    json: false,
    out: null,
    githubSummary: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--allow-local") opts.allowLocal = true;
    else if (arg === "--allow-embedded-jwk") opts.allowEmbeddedJwk = true;
    else if (arg === "--require-signature") opts.requireSignature = true;
    else if (arg === "--strict-schema-version") opts.strictSchemaVersion = true;
    else if (arg === "--live-protocol-suite") opts.liveProtocolSuite = true;
    else if (arg === "--github-summary") opts.githubSummary = true;
    else if (arg === "--no-strict-brand-hygiene") opts.strictBrandHygiene = false;
    else if (arg === "--strict-brand-hygiene") {
      if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
        opts.strictBrandHygiene = parseBoolFlag(argv[++i], "--strict-brand-hygiene");
      } else {
        opts.strictBrandHygiene = true;
      }
    } else if (arg === "--site") {
      if (!argv[i + 1]) throw new Error("--site requires a value");
      opts.site = argv[++i];
    } else if (arg === "--server-json") {
      if (!argv[i + 1]) throw new Error("--server-json requires a file path");
      opts.serverJsonPath = argv[++i];
    } else if (arg === "--server-card") {
      if (!argv[i + 1]) throw new Error("--server-card requires a file path");
      opts.serverCardPath = argv[++i];
    } else if (arg === "--agent-card") {
      if (!argv[i + 1]) throw new Error("--agent-card requires a file path");
      opts.agentCardPath = argv[++i];
    } else if (arg === "--mcp-tools") {
      if (!argv[i + 1]) throw new Error("--mcp-tools requires a file path");
      opts.mcpToolsPath = argv[++i];
    } else if (arg === "--x402") {
      if (!argv[i + 1]) throw new Error("--x402 requires a file path");
      opts.x402Path = argv[++i];
    } else if (arg === "--cq-units") {
      if (!argv[i + 1]) throw new Error("--cq-units requires a file path");
      opts.cqUnitsPath = argv[++i];
    } else if (arg === "--cq-node") {
      if (!argv[i + 1]) throw new Error("--cq-node requires a file path");
      opts.cqNodePath = argv[++i];
    } else if (arg === "--live-origin") {
      if (!argv[i + 1]) throw new Error("--live-origin requires a URL");
      opts.liveOrigin = argv[++i];
    } else if (arg === "--jwks") {
      if (!argv[i + 1]) throw new Error("--jwks requires a file path");
      opts.jwksPath = argv[++i];
    } else if (arg === "--public-key") {
      if (!argv[i + 1]) throw new Error("--public-key requires a PEM file path");
      opts.publicKeyPath = argv[++i];
    } else if (arg === "--max-bytes") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 512) throw new Error("--max-bytes must be >= 512");
      opts.maxBytes = value;
    } else if (arg === "--max-header-bytes") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 256) throw new Error("--max-header-bytes must be >= 256");
      opts.maxHeaderBytes = value;
    } else if (arg === "--out") {
      if (!argv[i + 1]) throw new Error("--out requires a file path");
      opts.out = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

const USAGE = `Usage: node tools/mcp-a2a-validator/validate.mjs [options]

Validates MCP Registry server.json, server-card.json, MCP tools/list, A2A v1.0 agent-card.json (+ JWS),
x402 descriptors / 402 header budget (<8KB), and Mozilla cq v1 units & node discovery.

Options:
  --site <ein|samedaydesk|neomorphic>  Enable site-specific cross-brand leak checks
  --server-json <path>                 Path to MCP Registry server.json
  --server-card <path>                 Path to MCP server-card.json
  --agent-card <path>                  Path to A2A v1.0 agent-card.json
  --mcp-tools <path>                   Path to MCP tools/list JSON manifest
  --x402 <path>                        Path to x402 descriptor JSON
  --cq-units <path>                    Path to Mozilla cq v1 units JSON (e.g. /commons/units.json)
  --cq-node <path>                     Path to Mozilla cq v1 cq-node.json discovery file
  --live-origin <https://...>          Read-only live fetch for server-card.json and agent-card.json
  --live-protocol-suite                Run read-only live validation across SDS A2A/x402/402 and Neo cq units
  --allow-local                        Allow http://127.0.0.1 / http://localhost with --live-origin
  --jwks <path>                        JWKS JSON file for A2A v1.0 JWS cryptographic verification
  --public-key <path>                  PEM public key file for A2A v1.0 JWS verification
  --allow-embedded-jwk                 Allow verifying against embedded protected.jwk (fixtures/testing)
  --require-signature                  Fail if agent-card.json lacks a cryptographically verified JWS signature
  --strict-schema-version              Fail on legacy MCP JSON Schema draft-07 emission (mcp ts#2677/#2721)
  --no-strict-brand-hygiene            Downgrade dash/cross-brand findings to warnings
  --max-bytes <n>                      Maximum card size in bytes (default: 153600)
  --max-header-bytes <n>               Maximum 402 PAYMENT-REQUIRED header budget in bytes (default: 8192)
  --json                               Print JSON report to stdout
  --out <path>                         Write JSON report to file
  --github-summary                     Append Markdown table to $GITHUB_STEP_SUMMARY if set
  -h, --help                           Show this help message
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }
  try {
    const report = await runConformanceValidation(opts);
    if (opts.out) {
      await writeFile(resolve(opts.out), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    }
    if (process.env.GITHUB_OUTPUT) {
      const ghLines = [
        `passed=${report.ok ? "true" : "false"}`,
        `error-count=${report.errorCount}`,
        `warning-count=${report.warningCount}`,
        `report-path=${opts.out ? resolve(opts.out) : ""}`,
      ];
      await appendFile(process.env.GITHUB_OUTPUT, `${ghLines.join("\n")}\n`, "utf8");
    }
    if (opts.githubSummary && process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${formatMarkdownSummary(report)}\n`, "utf8");
    }
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatHumanOutput(report));
    }
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: String(error?.message || error) }));
    process.exitCode = 2;
  }
}
