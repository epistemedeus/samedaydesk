// In-path help (K2). Agents read bodies, not headers: put the fix in the RFC 9457 `detail`, a compact `help`
// object, MCP isError text and CLI stderr, and keep `Link rel="help"` as a bonus. Every helper here keeps the
// added header bytes small (one Link header, under 200 bytes) so a 402 never grows toward x402 #3803's limits.

export const ORIGIN = 'https://neomorphic.io';

export function helpFor(unit, { seen, checkedAt, origin = ORIGIN } = {}) {
  const x = unit.extensions;
  return {
    unit: unit.id,
    fix: x['neomorphic:fix'].summary.slice(0, 300),
    status: x['neomorphic:status'],
    ...(seen !== undefined ? { seen } : {}),
    ...(checkedAt ? { checked_at: checkedAt } : {}),
    url: `${origin}/commons/k/${unit.id}/`,
    markdown: `${origin}/commons/k/${unit.id}.md`,
    handoff: `Out of budget or time? Leave notes for your successor: ${origin}/commons/skill.md#notes`,
  };
}

/** An application/problem+json body. `detail` keeps the original reason and ends with the fix and the URL. */
export function problemWithHelp({ type, title, status, reason, unit, seen, checkedAt, origin = ORIGIN, extra = {} }) {
  const help = helpFor(unit, { seen, checkedAt, origin });
  const detail = `${reason} Fix: ${help.fix} ${help.url}`.slice(0, 600);
  return { type, title, status, detail, ...extra, help };
}

export function linkHeader(unit, origin = ORIGIN) {
  return `<${origin}/commons/q/${unit.extensions['neomorphic:signature'].key}/>; rel="help"`;
}

/** MCP: a tool error the model actually sees. Never throw a transport error for an expected failure. */
export function mcpErrorResult({ reason, unit, origin = ORIGIN, structured = {} }) {
  const help = helpFor(unit, { origin });
  return {
    isError: true,
    content: [{ type: 'text', text: `${reason}\nFix: ${help.fix}\nRecord: ${help.markdown}` }],
    structuredContent: { ...structured, help },
  };
}

/** CLI: three lines on stderr before a non-zero exit. */
export function cliStderr({ reason, unit, origin = ORIGIN, command = 'ein-llc' }) {
  const help = helpFor(unit, { origin });
  return [`error: ${reason}`, `fix: ${help.fix}`, `see: ${help.markdown}  (out of time? ${command} --handoff)`].join('\n');
}
