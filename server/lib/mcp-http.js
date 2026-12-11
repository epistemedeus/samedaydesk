import express from "express";
import { MCP_BODY_LIMIT, mcpAdmissionForRequest, rejectedMcpAdmission } from "./mcp-admission.js";
import { appendMcpProtocolHelp } from "./commons-help.mjs";
import { pulseMiddleware } from "./pulse.js";
import { recordCallerError } from "./caller-errors/samedaydesk.mjs";
export { dispatchWave4Tool, wave4McpTools } from "./wave4-mcp-tools.js";

export function mcpHeaders(req, res, next) {
  // The canonical server card is a declaration, not an MCP JSON-RPC call.
  if (req.path === "/server-card") return next();
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, X-SameDayDesk-Agent-Source",
  });
  if (req.method === "POST" || Object.hasOwn(req.query || {}, "cs")) {
    res.set({ "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" });
  }
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}

// strict:false lets syntactically valid JSON primitives reach RPC validation;
// they are invalid requests, not malformed JSON. Other API parsers stay strict.
const parseMcpJson = express.json({ limit: MCP_BODY_LIMIT, strict: false });

export function mcpJsonParser(req, res, next) {
  parseMcpJson(req, res, error => {
    if (error) return next(error);
    if (req.method === "POST" && req.path === "/" && req.headers["mcp-protocol-version"] !== undefined) {
      // The observer and router consume this same cached transport admission.
      appendMcpProtocolHelp(res, mcpAdmissionForRequest(req));
    }
    next();
  });
}

export function mcpBodyError(error, req, res, next) {
  // Mounted directly after the MCP parser: also receive decompression/read
  // failures that lack body-parser's usual type property. Later route errors
  // cannot reach this earlier handler.
  const status = error.status >= 400 && error.status < 500 ? error.status : 400;
  const parseError = error.type === "entity.parse.failed";
  const message = parseError
    ? "Parse error. Next: send one JSON-RPC 2.0 object. Do not send a payment header."
    : status === 413
      ? `Request body exceeds ${MCP_BODY_LIMIT}. Next: send one JSON-RPC body at or below ${MCP_BODY_LIMIT}. Do not retry with a payment header.`
      : "Invalid request body. Next: send Content-Type application/json with one JSON-RPC 2.0 object. Do not send a payment header.";
  req.mcpAdmission = rejectedMcpAdmission(status, parseError ? -32700 : -32000, message,
    parseError ? "malformed_json" : status === 413 ? "body_limit" : "body_rejected");
  // This error occurs before the normal observer. Receive its safe decision
  // explicitly; never emit body-parser's raw body/message to console or HTML.
  pulseMiddleware(req, res, () => {});
  if (parseError) {
    void recordCallerError(req, "mcp", "bad_json", "commons_json_object");
  } else {
    void recordCallerError(req, "mcp");
  }
  return res.status(status).json(req.mcpAdmission.error);
}
