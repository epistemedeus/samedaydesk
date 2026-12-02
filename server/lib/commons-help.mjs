import source from "../../vendor/commons-contract/SOURCE.json" with { type: "json" };
import { linkHeader } from "../../vendor/commons-contract/problem.mjs";

export const commonsUnits = Object.freeze(source.records.selected);

export function missingMcpInitialize(payload) {
  return payload.checks.some(check => check.id === "mcp.initialize" && check.status === "fail");
}

export function appendCommonsHelp(response, unit) {
  const link = linkHeader(unit);
  // Include an allowance for the status line, framing and headers added on send.
  let bytes = 256 + Buffer.byteLength(`Link: ${link}\r\n`);
  for (const [name, values] of Object.entries(response.getHeaders())) {
    for (const value of [values].flat()) bytes += Buffer.byteLength(`${name}: ${value}\r\n`);
  }
  if (bytes < 4 * 1024) response.append("Link", link);
}
