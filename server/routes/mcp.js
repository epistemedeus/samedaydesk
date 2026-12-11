// Remote (Streamable HTTP) MCP server. Lets web/remote MCP clients (ChatGPT
// connectors, Claude.ai custom connectors, and any client that supports a remote
// MCP URL) use the AI-readiness checker over HTTPS at https://samedaydesk.com/mcp
// (no install). Reuses runCheck() from tools.js. Stateless + CORS-enabled.
//
// Also exposes a PAID tool (generate_complete_fix_pack) redeemed inline with a
// Stripe checkout-session license, so a developer can buy + receive the full Fix
// Pack from inside their AI client. The purchase happens at the Payment Link
// (standard Stripe); this just validates + delivers, with a graceful fallback.
// License authority is a bearer checkout-session id bound to the merchant Fix Pack
// Payment Link / product, not an amount-only threshold and not a customer login.
import { parseLegacyLicense } from "../lib/legacy-order.js";
import { Router } from "express";
import { recordMcpProduced } from "../lib/pulse.js";
import { clientKey } from "../lib/agent-readiness/rate-limit.js";
import {
  SUPPORTED_PROTOCOL_VERSIONS, mcpAdmissionForRequest,
  protocolHeaderValue, isInitializationRequest, unsupportedProtocolMessage,
} from "../lib/mcp-admission.js";
import { dispatchWave4Tool, mcpHeaders } from "../lib/mcp-http.js";
import {
  clientFromBatch,
  clientToken,
  decorateCheckoutLinks,
  emitMcpObservation,
  isAttributionRefusal,
  readCallBaggage,
} from "../lib/pilot-attribution.js";
import { BATCH_TOOL_NAME, DIAGNOSE_TOOL_NAME, diagnoseEndpoint, diagnoseEndpointsBatch } from "../lib/endpoint-diagnostic.js";
import { mcpServerCardRoute } from "../lib/mcp-server-card-route.js";
import { runCheck } from "./tools.js";
import {
  browseTaskMarketTasks,
  planTaskMarketDelegation,
  trackTaskMarketTask,
} from "../lib/taskmarket.js";
import { TOOLS } from "../lib/mcp-tool-inventory.js";
import { firstUseAgentInstructions, firstUsePaymentInstructions, firstUsePaymentTool, firstUseUsdcEnabled, mcpTools } from "../lib/first-use-usdc.js";
import { projectDeclaredEvidence, safeCode } from "../lib/funnel-evidence/project-evidence.mjs";
import { formatAgentReadiness, runAgentReadinessCheck } from "../lib/agent-readiness/service.js";
import { appendCommonsHelp, commonsUnits, missingMcpInitialize } from "../lib/commons-help.mjs";
import { recordCallerError } from "../lib/caller-errors/samedaydesk.mjs";
import { mcpErrorResult } from "../../vendor/commons-contract/problem.mjs";
import {
  FIXPACK_MCP_BUY_URL,
  validateFixPackLicense,
} from "../lib/fixpack-license.js";
import {
  generateCompleteFixPack,
  generateStarterFixPack,
} from "../lib/fixpack-artifact.js";

const router = Router();

// Newest first. initialize echoes a supported client version, otherwise the latest.
export { SUPPORTED_PROTOCOL_VERSIONS, protocolHeaderValue, isInitializationRequest, unsupportedProtocolMessage };
export const SERVER_INFO = { name: "samedaydesk-agent-tools", version: "1.2.0" };

export function negotiateProtocolVersion(offered) {
  if (typeof offered === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(offered)) return offered;
  return SUPPORTED_PROTOCOL_VERSIONS[0];
}
// String literal kept for MCP protocol gate tooling; must match FIXPACK_MCP_BUY_URL.
const FIXPACK_LINK = "https://buy.stripe.com/8x24gA0xA9DF9dd13YeZ20h"; // $39 instant Fix Pack
if (FIXPACK_LINK !== FIXPACK_MCP_BUY_URL) {
  throw new Error("FIXPACK_LINK must stay aligned with FIXPACK_MCP_BUY_URL");
}

export { TOOLS };
export const mcpReadinessDeps = { run: runAgentReadinessCheck };

const okMsg = (id, result) => ({ jsonrpc: "2.0", id, result });
const errMsg = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

const FUNNEL_NEXT = {
  request_schema: "Next: pass arguments.packet as one object, either a core observation or one consumer plane. This call does not fetch.",
  private_field: "Next: remove private fields and retry the same declared packet. This call does not fetch.",
  url_fetch_refused: "Next: remove fetch keys. This tool does not fetch URLs.",
  oversize: "Next: send a smaller packet. This call does not fetch.",
  mixed_packet: "Next: send either a core packet or one consumer plane, not both. This call does not fetch.",
  nested_bound: "Next: reduce nesting and retry. This call does not fetch.",
  count_bound: "Next: reduce sources, records, or nodes and retry. This call does not fetch.",
  invalid_body: "Next: send a JSON object packet. This call does not fetch.",
  projection_failed: "Next: match the declared packet schema and retry. This call does not fetch.",
};

function funnelErrorText(code) {
  const next = FUNNEL_NEXT[code] || "Next: correct the packet and retry. This call does not fetch.";
  return `${code}. ${next}`;
}

function formatReport(r) {
  const lines = [`AI Readiness for ${r.url}`, `Score: ${r.score}/100   Grade: ${r.grade}`, ""];
  for (const c of r.checks || []) {
    lines.push(`[${String(c.status).toUpperCase()}] ${c.label}: ${c.detail}`);
    if (c.fix) lines.push(`       fix: ${c.fix}`);
  }
  lines.push("", r.scoring.meaning,
    `Full report: https://samedaydesk.com/scan?url=${encodeURIComponent(r.url)}`);
  return lines.join("\n");
}

async function handle(msg, ctx = {}) {
  // Internal decision metadata only; never attach it to the JSON-RPC reply.
  // Each concurrently executed batch entry receives its own context.
  const refused = (reason, reply) => { ctx.refusalReason = reason; return reply; };
  const { id, method, params } = msg || {};
  switch (method) {
    case "initialize":
      return okMsg(id, {
        protocolVersion: negotiateProtocolVersion(params?.protocolVersion),
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return okMsg(id, {});
    case "tools/list":
      return okMsg(id, { tools: mcpTools() });
    case "tools/call": {
      const name = params?.name;
      const args = params?.arguments || {};

      if (name === "estimate_wire_repair" || name === "preview_gpt_migration_plan" || name === DIAGNOSE_TOOL_NAME || name === BATCH_TOOL_NAME) {
        let baggage = { hop: null, ref: null };
        try {
          baggage = readCallBaggage(params);
        } catch (error) {
          if (isAttributionRefusal(error)) {
            return refused("tool_input", errMsg(id, -32602, "Request refused."));
          }
          throw error;
        }
        const fromCall = params?.clientInfo ? clientToken(params.clientInfo) : "";
        const mcpClient = fromCall && fromCall !== "unknown" ? fromCall : ctx.mcpClient;
        const outcome = name === DIAGNOSE_TOOL_NAME
          ? await diagnoseEndpoint(params?.arguments, {
            clientKey: ctx.clientKey,
            exchange: ctx.diagnosticTransport?.exchange,
            lookup: ctx.diagnosticTransport?.lookup,
          })
          : name === BATCH_TOOL_NAME
            ? await diagnoseEndpointsBatch(params?.arguments, {
              clientKey: ctx.clientKey,
              exchange: ctx.diagnosticTransport?.exchange,
              lookup: ctx.diagnosticTransport?.lookup,
            })
            : dispatchWave4Tool(name, params?.arguments);
        const decorated = decorateCheckoutLinks(outcome, {
          tool: name,
          mcpClient,
          hop: baggage.hop,
          ref: baggage.ref,
        });
        ctx.hop = baggage.hop;
        ctx.ref = baggage.ref;
        ctx.tool = name;
        ctx.attrRef = decorated.attrRef;
        if (decorated.mcpClient) ctx.mcpClient = decorated.mcpClient;
        const message = okMsg(id, {
          content: [{ type: "text", text: decorated.outcome.text }],
          structuredContent: decorated.outcome.body,
          ...(decorated.outcome.ok ? {} : { isError: true }),
        });
        return decorated.outcome.ok ? message : refused(outcome.status === 429 ? "tool_error" : "tool_input", message);
      }

      if (name === firstUsePaymentTool.name && firstUseUsdcEnabled()) {
        if (Object.keys(args).length) return refused("tool_input", okMsg(id, {
          content: [{ type: "text", text: "Call this tool without arguments to get checkout instructions." }], isError: true,
        }));
        return okMsg(id, {
          content: [{ type: "text", text: firstUseAgentInstructions }], structuredContent: firstUsePaymentInstructions(),
        });
      }


      if (["plan_taskmarket_delegation", "browse_taskmarket_tasks", "track_taskmarket_task"].includes(name)) {
        try {
          let result;
          if (name === "plan_taskmarket_delegation") result = await planTaskMarketDelegation(args);
          else if (name === "browse_taskmarket_tasks") result = await browseTaskMarketTasks(args);
          else result = await trackTaskMarketTask(args);
          return okMsg(id, {
            content: [{ type: "text", text: `TaskMarket ${name.replaceAll("_", " ")} result:\n\n${JSON.stringify(result, null, 2)}` }],
            structuredContent: result,
          });
        } catch (e) {
          return refused("tool_error", okMsg(id, { content: [{ type: "text", text: `TaskMarket tool error: ${e.message}` }], isError: true }));
        }
      }

      if (name === "check_agent_readiness") {
        const host = String(args.host || args.url || "").trim();
        if (!host) return refused("tool_input", okMsg(id, { content: [{ type: "text", text: "Provide a host, e.g. example.com" }], isError: true }));
        try {
          const { payload } = await mcpReadinessDeps.run(host, { clientKey: ctx.clientKey });
          if (args.requireMcp === true && missingMcpInitialize(payload)) {
            return refused("tool_error", okMsg(id, mcpErrorResult({
              reason: "The checked MCP endpoint did not return an initialize result.", unit: commonsUnits.mcpMount,
              structured: payload,
            })));
          }
          return okMsg(id, {
            content: [{ type: "text", text: formatAgentReadiness(payload) }],
            structuredContent: payload,
          });
        } catch (e) {
          const safe = e.status === 400 || e.status === 429 ? e.message : `Could not check ${host}`;
          return refused("tool_error", okMsg(id, { content: [{ type: "text", text: safe }], isError: true }));
        }
      }

      if (name === "project_funnel_evidence") {
        try {
          const result = projectDeclaredEvidence(args.packet);
          const reasons = (result.projection?.decision?.reasons || []).join(", ");
          const text = [
            `decision: ${result.projection?.decision?.kind || "unknown"}`,
            `reasons: ${reasons || "none"}`,
            `next: ${result.nextAction?.action || ""}`,
            `changes: ${result.nextAction?.changes || ""}`,
            `authority: ${result.evidenceAuthority}`,
          ].join("\n");
          return okMsg(id, {
            content: [{ type: "text", text }],
            structuredContent: result,
          });
        } catch (error) {
          const code = safeCode(error);
          return refused("tool_error", okMsg(id, {
            content: [{ type: "text", text: funnelErrorText(code) }],
            structuredContent: { error: { code } },
            isError: true,
          }));
        }
      }

      const url = String(params?.arguments?.url || "").trim();
      if (name !== "check_ai_readiness" && name !== "generate_complete_fix_pack")
        return refused("unknown_tool", errMsg(id, -32602, `Unknown tool: ${name}. Next: call tools/list and use one returned name. Do not send a payment header.`));
      if (!url) return refused("tool_input", okMsg(id, { content: [{ type: "text", text: "Provide a url, e.g. example.com" }], isError: true }));

      if (name === "generate_complete_fix_pack") {
        const license = params?.arguments?.license;
        const cap = parseLegacyLicense(license);
        const legacy = cap && await ctx.care?.legacyEntitlement(cap.id,cap.proof);
        const paid = cap ? legacy?.kind === "fixpack" : await validateFixPackLicense(license);
        if (!paid) {
          let starter = "";
          try {
            starter =
              "\n\nMeanwhile, here's a free starter with Organization markup and a robots.txt review. The paid Fix Pack adds an FAQ draft, a sitemap and page metadata guidance:\n\n"
              + (await generateStarterFixPack(url));
          } catch { /* ignore */ }
          const why = license
            ? "That license code couldn't be verified as a paid Fix Pack (if you just paid, wait ~30s and retry, or contact contact@samedaydesk.com)."
            : "No license provided.";
          return refused("license_unverified", okMsg(id, {
            content: [{ type: "text", text: `${why}\n\nTo get the complete Fix Pack: buy at ${FIXPACK_LINK} (39 USD). After paying you'll see your license code; call this tool again with url + that license.${starter}` }],
            isError: true,
          }));
        }
        try {
          const pack = await generateCompleteFixPack(url);
          return okMsg(id, { content: [{ type: "text", text: `✅ Verified. Your complete AI-Readiness Fix Pack:\n\n${pack}` }] });
        } catch (e) {
          // Payment is valid but generation failed. Never lose a paid order.
          return refused("tool_error", okMsg(id, { content: [{ type: "text", text: `Your payment is verified, but auto-generation hit an error (${e.message}). Email contact@samedaydesk.com with your url (${url}) and license and we'll deliver your Fix Pack right away.` }], isError: true }));
        }
      }

      try {
        const r = await runCheck(url);
        return okMsg(id, { content: [{ type: "text", text: formatReport(r) }], structuredContent: r });
      } catch (e) {
        return refused("tool_error", okMsg(id, { content: [{ type: "text", text: `Could not check ${url}: ${e.message}` }], isError: true }));
      }
    }
    default:
      return id !== undefined ? refused("unknown_method", errMsg(id, -32601, `Method not found: ${method}. Next: use initialize, tools/list, or tools/call.`)) : null;
  }
}

router.use(mcpHeaders);
router.options("/server-card", mcpServerCardRoute);
router.head("/server-card", mcpServerCardRoute);
router.get("/server-card", mcpServerCardRoute);

// GET /mcp?cs=<session> is where Stripe redirects after a Fix Pack purchase.
// Show the buyer their license code and how to redeem it.
router.get("/", (req, res) => {
  const cs = String(req.query.cs || "").trim();
  if (cs) {
    return res.type("text/plain").send(
      `Thanks for your purchase! Your AI-Readiness Fix Pack license code:\n\n${cs}\n\n` +
        `Redeem it in your AI client: call the MCP tool generate_complete_fix_pack with your site url and license="${cs}".\n` +
        `Trouble? Email help@samedaydesk.com with this code.\n`,
    );
  }
  const tools = mcpTools();
  res.type("text/plain").send(
    "samedaydesk agent tools MCP server (Streamable HTTP).\n" +
      'Add to a remote-MCP-capable client: { "mcpServers": { "samedaydesk": { "url": "https://samedaydesk.com/mcp" } } }\n' +
      `Tools (${tools.length}): ${tools.map(tool => tool.name).join(", ")}.\n` +
      "Next: POST JSON-RPC initialize, then tools/list, then one tools/call. tools/list is the inventory. Do not send a payment header. generate_complete_fix_pack needs a license bought separately.\n" +
      "TaskMarket integration: https://github.com/epistemedeus/samedaydesk/blob/main/TASKMARKET-INTEGRATION.md\n",
  );
});

// Streamable HTTP and the TypeScript SDK: a present MCP-Protocol-Version that
// this server does not implement is HTTP 400 on requests after initialize.
// Initialize negotiates the version in the JSON-RPC body. A missing header
// stays accepted for clients that predate the header, including this probe.
router.post("/", async (req, res) => {
  const admission = mcpAdmissionForRequest(req);
  if (admission.error) {
    void recordCallerError(req, "mcp");
    return res.status(admission.status).json(admission.error);
  }
  const ctx = { clientKey: clientKey(req), care: req.app.get("sdsCare"), headers: req.headers, diagnosticTransport: req.app.get("diagnosticTransport") || null, ...clientFromBatch(admission.entries) };
  const refused = new WeakMap();
  // Validate and bound the entire producer body before choosing any async tool.
  // Per-entry failures must not discard valid work from a legacy mixed batch.
  const out = (await Promise.all(admission.entries.map(async (message) => {
    if (message.kind === "response") return null;
    if (message.error) {
      recordMcpProduced(req, message, message.error, message.refusalReason);
      return message.kind === "notification" ? null : message.error;
    }
    try {
      const entryContext = { ...ctx };
      const result = await handle(message.entry, entryContext);
      emitMcpObservation(message.entry, result, entryContext);
      recordMcpProduced(req, message, result, entryContext.refusalReason);
      if (result && entryContext.refusalReason) refused.set(result, entryContext.refusalReason);
      return message.kind === "notification" ? null : result;
    } catch {
      const error = errMsg(message.entry.id, -32603, "Internal error");
      emitMcpObservation(message.entry, error, { ...ctx, failed: true });
      recordMcpProduced(req, message, error, "handler_error");
      return message.kind === "notification" ? null : error;
    }
  }))).filter(Boolean);
  if (!out.length) return res.status(202).end();
  let mountHelp = false;
  for (const reply of out) {
    if (!reply.error && reply.result?.isError !== true) continue;
    const mountFailed = reply.result?.structuredContent?.help?.unit === commonsUnits.mcpMount.id;
    if (mountFailed) {
      mountHelp = true;
      void recordCallerError(req, "mcp", "mcp_initialize_failed", "mcp_initialize_result_missing");
    } else if (refused.get(reply) === "unknown_tool") {
      void recordCallerError(req, "mcp", "tool_not_found", "commons_list_tools");
    } else if (refused.get(reply) === "tool_input") {
      void recordCallerError(req, "mcp", "invalid_input", "commons_tool_arguments");
    } else {
      void recordCallerError(req, "mcp");
    }
  }
  if (mountHelp) {
    appendCommonsHelp(res, commonsUnits.mcpMount);
  }
  return res.status(admission.status).json(admission.batch ? out : out[0]);
});

export default router;
