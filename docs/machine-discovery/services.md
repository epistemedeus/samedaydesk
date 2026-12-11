# SameDayDesk repairs

SameDayDesk publishes six repairs. Each row is the job, the price, and the checkout.

| Repair | Price | Checkout |
| --- | --- | --- |
| Wire discovery repair. Hand one job to AI. | 149 USD | https://samedaydesk.com/checkout?offer=agent_workflow |
| Custom GPT action to MCP migration. One line for your customers' AI. | 249 USD | https://samedaydesk.com/care/buy?offer=agent_front_door |
| Full agent rail setup. Put your app inside ChatGPT and Claude. | 349 USD | https://samedaydesk.com/checkout?offer=agent_mcp_server |
| x402 and MPP paid rail. Get paid by AI agents. | 499 USD | https://samedaydesk.com/care/buy?offer=machine_payment_route |
| Enterprise multi-rail integration. A shop AI agents can buy from. | 999 USD | https://samedaydesk.com/care/buy?offer=agent_storefront |
| Continuous monitoring. Keep it working. | 100 USD a month | https://samedaydesk.com/care/buy?offer=keep_it_working |

## Where to read the live list

- Service and price list: https://samedaydesk.com/discovery/services.jsonld
- Guide: https://samedaydesk.com/llms.txt
- MCP server card: https://samedaydesk.com/mcp/server-card
- AI catalog: https://samedaydesk.com/.well-known/ai-catalog.json
- Wire repair route: https://samedaydesk.com/api/wire-repair/route

Send a known wire failure code to the wire repair route. The answer includes the repair, the price, and the checkout link.

## Endpoint diagnostic

Paste one public https URL into https://samedaydesk.com/api/wire-repair/diagnose or call the MCP tool diagnose_endpoint_for_repair on https://samedaydesk.com/mcp.

The answer is a wire score, a letter, a checkout link, and a badge you can paste into a README. The markdown link is the checkout for that repair.

```
[![SameDayDesk Wire](https://samedaydesk.com/api/wire-repair/badge.svg?url=https%3A%2F%2Fexample.com%2F)](https://samedaydesk.com/checkout?offer=agent_workflow)
```

The badge image is GET https://samedaydesk.com/api/wire-repair/badge.svg?url=https://example.com/. Add score and grade together when you already have them, for example score=88 and grade=B.

Send one to five unique public https URLs to POST https://samedaydesk.com/api/wire-repair/batch-diagnose with a JSON body of urls, or call the MCP tool diagnose_endpoints_batch. The answer includes each score, the total of the distinct prices, and one checkout link.

A browser read is compared with GPTBot, ClaudeBot, and PerplexityBot.

| Check | Repair | Price |
| --- | --- | --- |
| HTTP 403 to GPTBot, ClaudeBot, or PerplexityBot, including a Cloudflare 403 challenge | Hand one job to AI | 149 USD |
| HTTP 401, including OAuth, an API key, or Cloudflare Access | Put your app inside ChatGPT and Claude | 349 USD |
| HTTP 404 or 5xx | One line for your customers' AI | 249 USD |

When several checks need a repair, the checkout is the highest published price among them. A URL that passes every check uses Keep it working, 100 USD a month.

## Calls you can make today

The machine list is https://samedaydesk.com/discovery/live-surfaces.json. The same links are on https://samedaydesk.com/llms.txt and https://samedaydesk.com/llms-full.txt.

- Read one public page before you pay: GET https://agents.samedaydesk.com/try/read?url=https://example.com
- Extract one public page before you pay: GET https://agents.samedaydesk.com/try/extract?url=https://example.com
- Paid read, 0.05 USD: GET https://agents.samedaydesk.com/read?url=https://example.com
- Paid extract, 0.05 USD: GET https://agents.samedaydesk.com/extract?url=https://example.com
- Paid enrich, 0.25 USD: GET https://agents.samedaydesk.com/enrich?domain=example.com
- 100 calls for 5 USD: https://agents.samedaydesk.com/credits/pack-100
- Payment routes: https://samedaydesk.com/.well-known/x402
- GitHub Action epistemedeus/x402-data-gateway-skills/actions/wire-check: https://github.com/epistemedeus/x402-data-gateway-skills/tree/main/actions/wire-check
- Host index: https://api.neomorphic.io/api/lab/v1/broken-hosts
- Wire score page: https://neomorphic.io/lab/wire-check
- Saved page on Apify, 0.0015 USD per saved page: https://apify.com/epistemedeus/ai-web-markdown-lead-extractor
- Glama connector, badge A: https://glama.ai/mcp/connectors/io.github.epistemedeus/x402-data-gateway
