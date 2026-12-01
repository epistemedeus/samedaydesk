import { isIP } from "node:net";
import { assertPublicHostname } from "../lib/agent-readiness/ssrf.js";

const MCP_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const MCP_ID_MAX = 100;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function isMcpId(value) {
  return typeof value === "string" && value.length <= MCP_ID_MAX && !value.includes("..") && MCP_ID.test(value);
}

export function isMcpSubject(org, repo) {
  return isMcpId(org) && isMcpId(repo);
}

function canonicalHostname(host) {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isX402Host(host) {
  if (typeof host !== "string") return false;
  const value = host.toLowerCase();
  if (!value || value.includes("/") || value.includes("\\") || value.includes("@") || value.includes(":") || value.includes(" ") || value.endsWith(".")) {
    return false;
  }
  if (!HOST.test(value)) return false;
  const canonical = canonicalHostname(value);
  if (!canonical) return false;
  if (isIP(value) || isIP(canonical)) return false;
  try {
    assertPublicHostname(value);
    if (canonical !== value) assertPublicHostname(canonical);
  } catch {
    return false;
  }
  return HOST.test(canonical);
}

export function githubRepoFromUrl(url) {
  if (typeof url !== "string" || !url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (host !== "github.com" && host !== "www.github.com") return null;
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  const org = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!isMcpSubject(org, repo)) return null;
  return { org, repo };
}
