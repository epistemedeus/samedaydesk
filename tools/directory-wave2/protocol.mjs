export const MCP_CURRENT = "2026-07-28";
export const MCP_VERSIONS = Object.freeze([MCP_CURRENT, "2025-11-25", "2025-06-18", "2025-03-26"]);
export const CLIENT_INFO = Object.freeze({ name: "samedaydesk-directory", version: "1.0.0" });

export function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function json(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function events(body) {
  const normalized = body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  // SSE dispatches a frame at the blank line, including the final frame.
  return normalized.split("\n\n").slice(0, -1).flatMap((frame) => {
    const data = frame.split("\n").filter((line) => line.startsWith("data:") || line === "data");
    return data.length ? [json(data.map((line) => line.slice(5).replace(/^ /, "")).join("\n"))] : [];
  });
}

export function rpcResult(response, id) {
  if (response.status !== 200 || response.truncated) return null;
  const media = response.headers?.["content-type"]?.split(";")[0].trim().toLowerCase();
  const messages = media === "text/event-stream" ? events(response.body)
    : media === "application/json" ? [json(response.body)] : [];
  const replies = messages.filter((message) => object(message) && message.id === id);
  const reply = replies[0];
  if (replies.length !== 1 || reply.jsonrpc !== "2.0" || Object.hasOwn(reply, "error") ||
      Object.hasOwn(reply, "method") || !object(reply.result)) return null;
  return reply.result;
}

export function toolsListSeen(result) {
  return Array.isArray(result?.tools) && result.tools.every((tool) =>
    object(tool) && typeof tool.name === "string" && tool.name.trim().length > 0 &&
    object(tool.inputSchema) && tool.inputSchema.type === "object") &&
    (!Object.hasOwn(result, "nextCursor") || typeof result.nextCursor === "string" && result.nextCursor.length > 0);
}
