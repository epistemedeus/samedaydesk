import source from "../../vendor/commons-contract/SOURCE.json" with { type: "json" };
import { linkHeader } from "../../vendor/commons-contract/problem.mjs";

export const commonsUnits = Object.freeze(source.records.selected);

// Published API record matches the canonical mcp/mcp/protocol-version-header-unsupported unit.
const protocolVersionLink = '<https://api.neomorphic.io/api/v1/knowledge/ku_cb768857c9c21381520e866b80f1aa60>; rel="help"';

export function missingMcpInitialize(payload) {
  return payload.checks.some(check => check.id === "mcp.initialize" && check.status === "fail");
}

export function appendCommonsHelp(response, unit) {
  if (unit) appendCommonsHelpLink(response, linkHeader(unit));
}

export function appendMcpProtocolHelp(response, admission) {
  if (admission.refusalReason === "unsupported_protocol") appendCommonsHelpLink(response, protocolVersionLink);
}

function appendCommonsHelpLink(response, link) {
  if (String(response.getHeader("Link") ?? "").includes(link)) return;
  const added = Buffer.byteLength(`Link: ${link}\r\n`);
  if (added >= 200) return;
  // Include an allowance for the status line, framing and headers added on send.
  let bytes = 256 + added;
  for (const [name, values] of Object.entries(response.getHeaders())) {
    for (const value of [values].flat()) bytes += Buffer.byteLength(`${name}: ${value}\r\n`);
  }
  if (bytes < 4 * 1024) response.append("Link", link);
}
