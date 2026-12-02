import { z } from "zod";

const address = z.string().trim().min(1).max(2048);
const excerpt = z.number().int().min(1).max(40_000).optional();

export function readTools(client) {
  return {
    sds_check_ai_readiness: {
      description: "Get a free website review with fixes that help AI search find the page.",
      inputSchema: z.strictObject({ url: address }),
      execute: ({ url }) => client.checkAiReadiness(url),
    },

    sds_check_agent_readiness: {
      description: "Get a free review of how software assistants discover a public website.",
      inputSchema: z.strictObject({ host: address }),
      execute: ({ host }) => client.checkAgentReadiness(host),
    },

    sds_quote_extract: {
      description: "Get the current price for extracting structured text and metadata from a public web page.",
      inputSchema: z.strictObject({
        url: address,
        textExcerptLimitChars: excerpt,
      }),
      execute: ({ url, textExcerptLimitChars }) => client.quoteExtract(url, textExcerptLimitChars),
    },

    sds_bazaar_list: {
      description: "Browse the free catalog of SameDayDesk services indexed by Coinbase.",
      inputSchema: z.strictObject({
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      }),
      execute: ({ limit, offset }) => client.bazaarList(limit, offset),
    },
  };
}
