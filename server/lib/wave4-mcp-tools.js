import { batchMcpTool, diagnoseMcpTool } from "./endpoint-diagnostic.js";
import {
  GPT_AUTH_TYPES,
  GPT_TARGET_RUNTIMES,
  WIRE_AND_MIGRATION_CODES,
  estimateWireRepair,
  previewGptMigrationPlan,
} from "./wire-repair-catalog.js";

const WAVE4_TOOLS = [
  {
    name: "estimate_wire_repair",
    title: "Estimate Wire Repair",
    annotations: { readOnlyHint: true, destructiveHint: false },
    description:
      "Read wire failure codes and return the published SameDayDesk repair, the checklist, and the checkout link. " +
      "Prices are 149, 249, 349, 499, or 999 USD, or 100 USD a month.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["failureCodes"],
      properties: {
        failureCodes: {
          type: "array",
          minItems: 1,
          maxItems: WIRE_AND_MIGRATION_CODES.length,
          items: { type: "string", enum: [...WIRE_AND_MIGRATION_CODES] },
          description: "Known wire failure codes or Custom GPT migration warnings.",
        },
        hostCount: { type: "integer", minimum: 0, maximum: 100000, description: "How many hosts the repair covers." },
        recurringWatch: { type: "boolean", description: "Include the 100 USD monthly watch." },
      },
    },
  },
  {
    name: "preview_gpt_migration_plan",
    title: "Preview GPT Migration Plan",
    annotations: { readOnlyHint: true, destructiveHint: false },
    description:
      "Read a Custom GPT action and return the migration checklist, the command npx gpt-action-to-mcp, " +
      "and the 349 USD done-for-you server.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        authTypes: {
          type: "array",
          maxItems: GPT_AUTH_TYPES.length,
          items: { type: "string", enum: [...GPT_AUTH_TYPES] },
          description: "custom-header-auth, query-api-key-auth, or both.",
        },
        operationCount: { type: "integer", minimum: 0, maximum: 10000 },
        hasSchemaComposition: { type: "boolean" },
        targetRuntime: { type: "string", enum: [...GPT_TARGET_RUNTIMES] },
      },
    },
  },
  diagnoseMcpTool,
  batchMcpTool,
].map((tool) => ({
  ...tool,
  annotations: { ...tool.annotations, title: tool.title },
}));

export function wave4McpTools() {
  return WAVE4_TOOLS;
}

export function dispatchWave4Tool(name, args) {
  if (name === "estimate_wire_repair") return estimateWireRepair(args);
  if (name === "preview_gpt_migration_plan") return previewGptMigrationPlan(args);
  return null;
}
