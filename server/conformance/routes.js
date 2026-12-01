import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderBadgeSvg } from "./badge.js";
import { loadExistingProbeRecords, mcpSubjectKey, x402SubjectKey } from "./records.js";
import { DIRECTORY_STYLE_HASH, renderIndexHtml, renderScorecardHtml } from "./render.js";
import { buildScorecard, listDirectory } from "./scorecard.js";
import { isMcpSubject, isX402Host } from "./subjects.js";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function setDirectoryHeaders(res, kind) {
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", kind === "html"
    ? `default-src 'none'; img-src 'self'; style-src 'sha256-${DIRECTORY_STYLE_HASH}'`
    : "default-src 'none'");
}

function refusal(res, status, reason) {
  setDirectoryHeaders(res, "json");
  return res.status(status).json({ error: status === 503 ? "Records unavailable" : "Not found", reason });
}

function readRecords(load) {
  try {
    const records = load();
    return Array.isArray(records) ? records : null;
  } catch {
    return null;
  }
}

function sendPage(req, res, data, render) {
  res.vary("Accept");
  if (req.query.format === "json" || req.accepts(["html", "json"]) === "json") {
    setDirectoryHeaders(res, "json");
    return res.json(data);
  }
  setDirectoryHeaders(res, "html");
  return res.type("html").send(render(data));
}

export function createConformanceRouter(options = {}) {
  const load = options.loadRecords || (() => loadExistingProbeRecords(options.repoRoot || DEFAULT_ROOT));
  const now = options.now || Date.now;
  const env = options.env || process.env;
  const router = express.Router();
  const scoreOptions = () => ({ now: now(), env, staleAfterMs: options.staleAfterMs });

  router.get("/", (req, res) => {
    const records = readRecords(load);
    if (!records) return refusal(res, 503, "inaccessible_records");
    return sendPage(req, res, listDirectory(records, scoreOptions()), renderIndexHtml);
  });

  function subjectPage(kind, badge) {
    return (req, res) => {
      const { org, repo, host } = req.params;
      const key = kind === "mcp" ? mcpSubjectKey({ org, repo }) : x402SubjectKey({ host });
      if (!key) return refusal(res, 404, "invalid_subject");
      const records = readRecords(load);
      if (!records) return refusal(res, 503, "inaccessible_records");
      const keyOf = kind === "mcp" ? mcpSubjectKey : x402SubjectKey;
      const matches = records.filter((record) => record?.kind === kind && keyOf(record.subject) === key);
      if (!matches.length) return refusal(res, 404, "no_public_check");
      const scorecard = buildScorecard(kind, matches[0].subject, matches, scoreOptions());
      if (!badge) return sendPage(req, res, scorecard, renderScorecardHtml);
      setDirectoryHeaders(res, "svg");
      return res.type("image/svg+xml").send(renderBadgeSvg(scorecard));
    };
  }

  router.get(["/mcp/:org/:repo/badge.svg", "/mcp/:org/:repo.svg"], subjectPage("mcp", true));
  router.get(["/x402/:host/badge.svg", "/x402/:host.svg"], subjectPage("x402", true));
  router.get("/mcp/:org/:repo", subjectPage("mcp", false));
  router.get("/x402/:host", subjectPage("x402", false));
  router.use((_req, res) => refusal(res, 404, "invalid_subject"));
  router.use((error, _req, res, next) => error instanceof URIError ? refusal(res, 404, "invalid_subject") : next(error));
  return router;
}

export { isMcpSubject, isX402Host };
