// The public A2A binding is the existing machine gateway. The apex MCP inventory
// stays independently discoverable and keeps its tool ids.
import { GATEWAY_ORIGIN, gatewayAvailability } from "./paid-gateway-availability.js";
import { mcpTools } from "./first-use-usdc.js";
import { QUERY_KEY_CONSUMER } from "./query-key-caller.mjs";
import { publicAcceptedWork, queryKeyDiscovery } from "./query-key-discovery.mjs";
import { gptMigrationDocument } from "./gpt-migration-catalog.js";
import { discoveryOffers } from "./start-guide.js";
import {
  APIFY_ACTOR_URL,
  CREDIT_PACK_URL,
  GITHUB_ACTION_URL,
  GLAMA_CONNECTOR_URL,
  LIVE_SURFACES_PATH,
  SAMPLE_EXTRACT_URL,
  SAMPLE_READ_URL,
  X402_PATH,
} from "./live-surfaces.js";

export const APEX_ORIGIN = "https://samedaydesk.com";

const SKILL_TEXT = {
  check_ai_readiness: "Free. Score whether AI search engines can crawl and understand a public site.",
  check_agent_readiness: "Free. Score whether agents can discover and call a public site. No license.",
  generate_complete_fix_pack: "Paid. Complete AI-readiness Fix Pack. Requires a Stripe license.",
  plan_taskmarket_delegation: "Free plan only. Prepares a TaskMarket delegation and does not create or fund a task.",
  browse_taskmarket_tasks: "Free. Read public TaskMarket tasks.",
  track_taskmarket_task: "Free. Read one public TaskMarket task.",
  project_funnel_evidence: "Free. Project one declared observation packet. No fetch, no customer query, no store, no spend.",
  estimate_wire_repair: "Free. Map wire failures to a published SameDayDesk repair and checkout link.",
  preview_gpt_migration_plan: "Free. Preview a Custom GPT migration plan, the command, and the 349 USD server.",
  diagnose_endpoint_for_repair: "Free. Read one public https URL and get the wire score, the repair, the checkout link, and a badge for a README. An llms.txt larger than 100000 bytes is the 149 USD repair. HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair.",
  diagnose_endpoints_batch: "Free. Read one to five public https URLs and get each wire score, the repairs, and one checkout link. An llms.txt larger than 100000 bytes is the 149 USD repair. HTTP 402 with no PAYMENT-REQUIRED header is the 499 USD repair.",
};

export function apexAgentCard(env = process.env) {
  const gateway = gatewayAvailability();
  return {
    name: "SameDayDesk",
    description: `Find SameDayDesk's machine-action catalog and exact prices at ${GATEWAY_ORIGIN}/openapi.json. Use the free website check or view services at ${APEX_ORIGIN}/start.md. ${gateway.summary} ${gateway.nextAction}`,
    version: "1.2.0",
    provider: { organization: "SameDayDesk", url: APEX_ORIGIN },
    documentationUrl: `${GATEWAY_ORIGIN}/openapi.json`,
    supportedInterfaces: gateway.callable ? [{
      url: `${GATEWAY_ORIGIN}/a2a`, protocolBinding: "HTTP+JSON", protocolVersion: "1.0",
    }] : [],
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["application/json"],
    skills: gateway.callable ? [{
      id: "discover-x402-paid-actions",
      name: "Discover x402 paid actions",
      description: "Returns the current machine-action catalog with exact USDC prices, input URLs, settlement network, and payment instructions.",
      tags: ["x402", "payments", "Base", "USDC"],
    }] : [],
    interfaces: [
      { transport: "MCP", url: `${APEX_ORIGIN}/mcp` },
      { transport: "HTTP", url: `${APEX_ORIGIN}/agent-readiness` },
      { transport: "HTTP", url: `${APEX_ORIGIN}/openapi.json` },
      { transport: "HTTP", url: `${APEX_ORIGIN}/skill.md` },
      {
        transport: "HTTP",
        url: `${APEX_ORIGIN}/discovery/original-task-correspondence.json`,
        description: "No-spend original-task correspondence descriptor. Not an MCP skill and not a payment tool.",
      },
      { transport: "HTTP", url: `${APEX_ORIGIN}${LIVE_SURFACES_PATH}`, description: "Live calls, prices, and the Glama connector." },
      { transport: "HTTP", url: `${APEX_ORIGIN}${X402_PATH}`, description: "Payment routes for the paid page calls, in USDC." },
      { transport: "HTTP", url: GLAMA_CONNECTOR_URL, description: "Glama connector for paid page reads, extracts, and enrich. Badge A." },
      { transport: "HTTP", url: GITHUB_ACTION_URL, description: "GitHub Action that scores one public URL." },
      { transport: "HTTP", url: APIFY_ACTOR_URL, description: "Saved page actor. 0.0015 USD per saved page." },
      ...(gateway.callable ? [
        { transport: "HTTP", url: SAMPLE_READ_URL, description: "Read one public page before you pay." },
        { transport: "HTTP", url: SAMPLE_EXTRACT_URL, description: "Extract one public page before you pay." },
        { transport: "HTTP", url: CREDIT_PACK_URL, description: "100 calls for 5 USD." },
      ] : []),
      ...(publicAcceptedWork(env) ? [{
        transport: "HTTP",
        url: QUERY_KEY_CONSUMER.acceptedWork,
        description: `Anonymous accepted work. Schema ${QUERY_KEY_CONSUMER.schema}. Runner ${QUERY_KEY_CONSUMER.runner.name} ${QUERY_KEY_CONSUMER.runner.version} archive ${QUERY_KEY_CONSUMER.runner.archive} sha256 ${QUERY_KEY_CONSUMER.runner.sha256} bytes ${QUERY_KEY_CONSUMER.runner.bytes}. Acquire: ${QUERY_KEY_CONSUMER.acquire}. Apply: ${QUERY_KEY_CONSUMER.apply}. Source ${QUERY_KEY_CONSUMER.source.repository} commit ${QUERY_KEY_CONSUMER.source.commit} path ${QUERY_KEY_CONSUMER.source.path}. Raw response paths: artifact ${QUERY_KEY_CONSUMER.extract.artifact}, schema ${QUERY_KEY_CONSUMER.extract.schema}, digest ${QUERY_KEY_CONSUMER.extract.digest}, list ${QUERY_KEY_CONSUMER.extract.list}.`,
      }] : []),
    ],
    "x-query-key-caller": queryKeyDiscovery(env),
    "x-paid-gateway": gateway,
    "x-offers": discoveryOffers(env),
    "x-gpt-migration": gptMigrationDocument(),
    "x-mcp-skills": mcpTools(env).map(({ name, description }) => ({
      id: name,
      name,
      description: SKILL_TEXT[name] || description,
      tags: name === "check_ai_readiness" || name === "check_agent_readiness" ? ["free", "read-only"] : [],
    })),
  };
}
