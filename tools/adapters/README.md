# SameDayDesk framework adapters

Get a free website review and specific fixes, get the current price to extract structured page content, or browse the free indexed catalog. Each integration exposes those actions to an agent or workflow. Use the [skill](SKILL.md) to choose a call.

## Versions and setup

| Framework | Version used in the fixture suite | Source |
| --- | --- | --- |
| Vercel AI SDK | `ai 7.0.187`, Node 22 | [Tool calling and test models](https://ai-sdk.dev/docs/ai-sdk-core/testing) |
| LangGraph | `langgraph 1.2.25`, Python 3.12 | [ToolNode](https://github.com/langchain-ai/langgraph/blob/main/libs/prebuilt/langgraph/prebuilt/tool_node.py) |
| CrewAI | `crewai 1.15.47`, Python 3.12 | [Custom tools](https://docs.crewai.com/en/learn/create-custom-tools) |
| Pydantic AI | `pydantic-ai-slim 2.77.0`, Python 3.12 | [TestModel and FunctionModel](https://ai.pydantic.dev/testing/) |
| OpenClaw | `2026.11.13`, Node 24.22.1 | [Plugin setup and tool registration](https://github.com/openclaw/openclaw/blob/v2026.11.13/docs/plugins/building-plugins.md) |
| n8n | Nodes `2.49.9`, workflow runtime `2.49.7`, Node 24.22.1 | [HTTP Request node](https://github.com/n8n-io/n8n/blob/n8n%402.49.9/packages/nodes-base/nodes/HttpRequest/HttpRequest.node.ts) |

Keep this folder together. For JavaScript, run `npm ci --ignore-scripts` from this folder. For Python, run `uv sync --locked` from [python](python), then use its `.venv` and see the [Python examples](python/README.md). CrewAI's dependency ranges require MCP SDK 1.x, Pydantic 2.12.x and HTTPX 0.28.x for this environment.

### Vercel AI SDK

Pass the tools to your existing model or agent.

```js
import { ToolLoopAgent } from "ai";
import { sameDayDeskTools } from "./src/vercel.mjs";

const agent = new ToolLoopAgent({ model: yourModel, tools: sameDayDeskTools() });
```

To get a quote directly from application code, call the unsigned client.

```js
import { createSameDayDesk } from "./src/samedaydesk.mjs";

const client = createSameDayDesk();
const review = await client.checkAiReadiness("https://example.com");
const quote = await client.quoteExtract("https://example.com", 1200);
const page = await client.bazaarList(20, 0);
```

### OpenClaw

From this folder, link the plugin into your OpenClaw installation and inspect its tool registrations.

```bash
openclaw plugins install ./openclaw --link
openclaw plugins inspect samedaydesk-tools --runtime --json
```

Review the local plugin source and approve the listed tool capabilities when OpenClaw prompts. If your installation uses a plugin allowlist, include `samedaydesk-tools` and allow its tools in the agent's tool policy. Enable the tools you want the agent to use.

### n8n

Import [the workflow](n8n/samedaydesk.json). Edit the Inputs node and run manually. The two reviews return MCP `tools/call` results. Open **Get unsigned extract quote** to read the response. Treat it as an x402 quote when `statusCode` is `402` and `headers["payment-required"]` contains a v2 challenge. Open **Browse SameDayDesk on Bazaar** for the merchant's `resources` and `pagination` fields.

## Quote and approval

Follow the [x402 HTTP transport](https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md) to read the original `PAYMENT-REQUIRED` header. The quote helpers return that header, the parsed offer and the exact request. The [Coinbase merchant endpoint](https://docs.cdp.coinbase.com/api-reference/v2/rest-api/x402-facilitator/list-merchant-discovery-info) returns indexed listings for the recipient. Use the exact resource's current quote for approval.

For a batch, use the [gateway schema](https://agents.samedaydesk.com/openapi.json) to construct one UTF-8 JSON body. Preserve it through approval, signing and submission.

```js
import { prepareExtractBatch } from "./src/samedaydesk.mjs";

const body = new TextEncoder().encode('{"urls":["https://example.com"],"fields":["title"]}');
const request = prepareExtractBatch(body, callerOwnedIdempotencyKey);
```

The prepared request retains the bytes and caller key. Use a clone for inspection so the original request body stays available to the approved caller. Keep the caller's idempotency key distinct from the x402 payment identifier the seller binds to the body. Confirm the merchant, asset, network, amount and exact operation before using a payment-capable transport. Keep that transport outside the model's tools. Reconcile an unknown payment outcome before another attempt.

## Run the fixtures

- JavaScript and Vercel AI SDK: `npm test` from this folder. The fixture sends all four tools through the SDK's `ToolLoopAgent` with its native mock model.
- Python: `cd python && .venv/bin/python -m unittest discover -s tests -v`. The tests use each framework's tool runner and an in-process HTTP fixture.
- n8n: `NODE_PATH=<host-node-modules> node --test n8n/smoke.mjs`. Point to the pinned n8n installation's `node_modules` with the nodes and workflow packages available. The tests instantiate the workflow, evaluate expressions and execute actual node implementations with an injected HTTP helper.
- OpenClaw: `SDS_OPENCLAW_PACKAGE=<path-to-openclaw-package> node --test openclaw/smoke.mjs`. Use the pinned host installation and its Node runtime. The fixture inspects registration and runs each registered tool with an injected HTTP transport.

With both host paths configured and the locked JavaScript and Python dependencies installed, use `npm run test:all` with Node 24.22.1 to run the full suite.
