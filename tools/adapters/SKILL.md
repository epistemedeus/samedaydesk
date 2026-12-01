---
name: samedaydesk
description: Get free website readiness reports, check the current price to extract page content, and browse SameDayDesk services.
---

# SameDayDesk

Get a free website review with fixes for AI search, or see how software assistants can find and use the site. Start with the website address. For page text and structured metadata, get the current extraction price before asking for approval. Browse the indexed catalog for free.

## Choose a framework

| Framework | Add SameDayDesk |
| --- | --- |
| Vercel AI SDK | Import `sameDayDeskTools` from [src/vercel.mjs](src/vercel.mjs) and spread its tools into your agent. |
| LangGraph | Add `langgraph_tools(client)` to your `ToolNode`. |
| CrewAI | Pass `crewai_tools(client)` to your agent as `tools`. |
| Pydantic AI | Pass `pydantic_ai_tools(client)` to your agent as `tools`. |
| OpenClaw | Link the [OpenClaw plugin](openclaw) and enable `samedaydesk-tools`. |
| n8n | Import [samedaydesk.json](n8n/samedaydesk.json), edit Inputs, and run the workflow. |

Use the [setup and examples](README.md) for version pins and exact calls.

## Choose an action

- For AI search fixes, send `url` to `check_ai_readiness` at `https://samedaydesk.com/mcp`.
- For assistant discovery fixes, send `host` to `check_agent_readiness` at the same endpoint.
- For an extraction price, make an unsigned `GET` to `https://agents.samedaydesk.com/extract` with `url` and, optionally, `textExcerptLimitChars`. Show the amount, asset, network and recipient from the HTTP `402` challenge to the person approving the purchase.
- For indexed services, read the [Coinbase merchant catalog](https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant?payTo=0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee&limit=20). Get the current price from the service for the exact request you intend to make.

## Buy an extraction

Ask the person to approve the exact request, amount, asset, network and recipient before passing the request to their payment client. For a batch, keep the original body bytes and the caller's idempotency key together. If the payment outcome is unknown, stop and reconcile it before another attempt. Keep passwords, card numbers and identity documents out of chat.
