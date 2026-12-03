const site = "https://samedaydesk.com";
const gateway = "https://agents.samedaydesk.com";
const readOnly = { readOnlyHint: true, consequentialHint: false };
const emptyInput = { type: "object", properties: {}, additionalProperties: false };

export function registerSameDayDeskWebMcp(page) {
  if (!("modelContext" in page)) return;
  const context = page.modelContext;
  if (typeof context?.registerTool !== "function") return;
  const controller = new AbortController();
  const tools = [
    {
      name: "samedaydesk_check_seller_audit_requirements",
      description: "Get the inputs for a seller audit and the published audit guide.",
      result: () => ({
        guide: `${site}/x402/seller-conformance`,
        openapi: `${gateway}/openapi.json`,
        required: { origin: "Public HTTPS seller origin", route: "Exact path of the paid endpoint" },
        optional: {
          method: "HTTP method of the paid endpoint",
          requireBazaar: "Require Bazaar discovery metadata",
          requiredPaths: "Comma-separated output field paths the buyer needs",
        },
      }),
    },
    {
      name: "samedaydesk_get_agent_discovery_routes",
      description: "Get the current entry points for SameDayDesk's public agent documentation.",
      result: () => ({
        guide: `${site}/for-agents`,
        actions: `${gateway}/api/actions`,
        openapi: `${gateway}/openapi.json`,
        x402: `${gateway}/.well-known/x402`,
        mcp: `${gateway}/mcp`,
        llms: `${gateway}/llms.txt`,
      }),
    },
  ];
  const ready = (async () => {
    try {
      for (const { result, ...tool } of tools) {
        if (controller.signal.aborted) break;
        await context.registerTool({
          ...tool,
          inputSchema: emptyInput,
          annotations: readOnly,
          async execute(input, options) {
            controller.signal.throwIfAborted();
            options?.signal?.throwIfAborted();
            if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) {
              throw new TypeError("This tool takes an empty input object.");
            }
            return result();
          },
        }, { signal: controller.signal });
      }
    } catch {
      controller.abort();
    }
  })();
  context.waitForToolsUntil?.(ready);
  return () => controller.abort();
}

if (typeof document !== "undefined" && "modelContext" in document) {
  let cleanup = registerSameDayDeskWebMcp(document);
  window.addEventListener("pagehide", () => cleanup?.());
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) cleanup = registerSameDayDeskWebMcp(document);
  });
}
