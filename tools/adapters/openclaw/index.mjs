import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { z } from "zod";
import { readTools } from "../src/read-tools.mjs";
import { createSameDayDesk } from "../src/samedaydesk.mjs";

export default definePluginEntry({
  id: "samedaydesk-tools",
  name: "SameDayDesk Tools",
  description: "Get website readiness reviews, extraction quotes, and catalog listings.",
  register(api) {
    for (const [name, definition] of Object.entries(readTools(createSameDayDesk()))) {
      api.registerTool({
        name,
        description: definition.description,
        parameters: z.toJSONSchema(definition.inputSchema, { io: "input" }),
        async execute(_id, params) {
          const data = await definition.execute(definition.inputSchema.parse(params));
          return {
            content: [{ type: "text", text: JSON.stringify(data) }],
            details: data,
          };
        },
      });
    }
  },
});
