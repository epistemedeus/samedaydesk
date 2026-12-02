import base64
import json
import os
import unittest

os.environ["CREWAI_DISABLE_TELEMETRY"] = "true"
os.environ["OTEL_SDK_DISABLED"] = "true"
os.environ["LANGSMITH_TRACING"] = "false"
os.environ["LANGCHAIN_TRACING_V2"] = "false"
os.environ["PYDANTIC_AI_NO_BANNER"] = "1"

import httpx

from samedaydesk_adapters import SameDayDesk, SameDayDeskError, prepare_extract_batch
from samedaydesk_adapters.frameworks import crewai_tools, langgraph_tools, pydantic_ai_tools

EXAMPLE_URL = "https://example.com/caf%C3%A9?a=x+y&search=one%20two"
PAY_TO = "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee"
CALLS = {
    "check_ai_readiness": {"url": EXAMPLE_URL},
    "check_agent_readiness": {"host": "example.com"},
    "quote_extract": {"url": EXAMPLE_URL, "text_excerpt_limit_chars": 1201},
    "bazaar_list": {"limit": 4, "offset": 2},
}


class ProviderFixture:
    def __init__(self, *, mcp_version="2025-11-25", mcp_tool_error=False):
        self.mcp_version = mcp_version
        self.mcp_tool_error = mcp_tool_error
        self.requests = []
        self.quote_url = None
        self.challenge = None
        self.raw_challenge = None

    def __call__(self, request):
        assert not {"authorization", "payment-signature", "x-payment", "payment-response"} & set(request.headers)
        url = request.url
        if url.host == "samedaydesk.com" and url.path == "/mcp":
            assert request.method == "POST" and not url.query
            return self.mcp_response(request)
        if url.host == "agents.samedaydesk.com" and url.path == "/extract":
            assert request.method == "GET"
            assert dict(url.params) == {"url": EXAMPLE_URL, "textExcerptLimitChars": "1201"}
            self.requests.append(("quote_extract", dict(url.params)))
            self.quote_url = str(url)
            self.challenge = {
                "x402Version": 2,
                "resource": {"url": self.quote_url},
                "accepts": [{
                    "amount": "5000",
                    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                    "network": "eip155:8453",
                    "scheme": "exact",
                    "payTo": PAY_TO,
                    "maxTimeoutSeconds": 300,
                }],
            }
            self.raw_challenge = base64.b64encode(json.dumps(self.challenge).encode()).decode()
            return httpx.Response(402, headers={"payment-required": self.raw_challenge}, json={})
        if url.host == "api.cdp.coinbase.com" and url.path == "/platform/v2/x402/discovery/merchant":
            assert request.method == "GET"
            assert dict(url.params) == {"payTo": PAY_TO, "limit": "4", "offset": "2"}
            self.requests.append(("bazaar_list", dict(url.params)))
            return httpx.Response(200, json={
                "x402Version": 2,
                "payTo": PAY_TO,
                "resources": [],
                "pagination": {"limit": 4, "offset": 2, "total": 0},
            })
        raise AssertionError(f"Unexpected fixture request {request.method} {url}")

    def mcp_response(self, request):
        assert "application/json" in request.headers["accept"]
        assert "text/event-stream" in request.headers["accept"]
        assert "mcp-method" not in request.headers
        body = json.loads(request.content)
        assert body["jsonrpc"] == "2.0"
        method = body["method"]
        params = body.get("params", {})
        if method == "initialize":
            self.requests.append((method, params["protocolVersion"]))
            result = {
                "protocolVersion": self.mcp_version,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "samedaydesk-agent-tools", "version": "1.2.0"},
            }
        else:
            assert request.headers["mcp-protocol-version"] == self.mcp_version
            if method == "notifications/initialized":
                assert "id" not in body
                self.requests.append((method, None))
                return httpx.Response(202)
            if method == "tools/list":
                self.requests.append((method, None))
                result = {"tools": [
                    {
                        "name": name,
                        "inputSchema": {
                            "type": "object",
                            "properties": {field: {"type": "string"}},
                            "required": [field],
                        },
                    }
                    for name, field in (("check_ai_readiness", "url"), ("check_agent_readiness", "host"))
                ]}
            elif method == "tools/call":
                name = params["name"]
                assert name in ("check_ai_readiness", "check_agent_readiness")
                assert params["arguments"] == CALLS[name]
                self.requests.append((name, params["arguments"]))
                result = {
                    "content": [{"type": "text", "text": "Fixture report"}],
                    "structuredContent": {"fixture": name},
                }
                if self.mcp_tool_error:
                    result = {"content": [{"type": "text", "text": "Fixture refusal"}], "isError": True}
            else:
                raise AssertionError(f"Unexpected MCP method {method}")
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": result})


class FrameworkSmoke(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.provider = ProviderFixture()
        self.client = SameDayDesk(transport=httpx.MockTransport(self.provider))

    def assert_results(self, outputs):
        self.assertEqual(set(outputs), set(CALLS))
        for name in ("check_ai_readiness", "check_agent_readiness"):
            self.assertEqual(outputs[name]["structuredContent"], {"fixture": name})
        self.assertEqual(outputs["quote_extract"], {
            "request": {"method": "GET", "url": self.provider.quote_url},
            "status": 402,
            "paymentRequiredHeader": self.provider.raw_challenge,
            "paymentRequired": self.provider.challenge,
        })
        self.assertEqual(outputs["bazaar_list"]["resources"], [])
        self.assertEqual(outputs["bazaar_list"]["pagination"], {"limit": 4, "offset": 2, "total": 0})
        requests = [name for name, _ in self.provider.requests]
        for name in CALLS:
            self.assertEqual(requests.count(name), 1)
        self.assertEqual(requests.count("initialize"), 2)
        self.assertEqual(requests.count("notifications/initialized"), 2)

    def assert_tool_fields(self, schemas):
        self.assertEqual(set(schemas), set(CALLS))
        for name, arguments in CALLS.items():
            self.assertEqual(set(schemas[name]["properties"]), set(arguments))
        self.assertEqual(schemas["check_ai_readiness"]["required"], ["url"])
        self.assertEqual(schemas["check_agent_readiness"]["required"], ["host"])
        self.assertEqual(schemas["quote_extract"]["required"], ["url"])
        self.assertEqual(schemas["bazaar_list"].get("required", []), [])

    async def test_langgraph_tool_node(self):
        from langchain_core.messages import AIMessage, ToolMessage
        from langgraph.graph import END, START, MessagesState, StateGraph
        from langgraph.prebuilt import ToolNode

        tools = langgraph_tools(self.client)
        self.assert_tool_fields({tool.name: tool.args_schema.model_json_schema() for tool in tools})
        graph = StateGraph(MessagesState)
        graph.add_node("tools", ToolNode(tools))
        graph.add_edge(START, "tools")
        graph.add_edge("tools", END)
        result = await graph.compile().ainvoke({"messages": [AIMessage(content="", tool_calls=[
            {"name": name, "args": arguments, "id": f"fixture-{name}"}
            for name, arguments in CALLS.items()
        ])]})
        self.assert_results({
            message.name: json.loads(message.content)
            for message in result["messages"] if isinstance(message, ToolMessage)
        })

    async def test_crewai_tools(self):
        tools = crewai_tools(self.client)
        self.assert_tool_fields({tool.name: tool.args_schema.model_json_schema() for tool in tools})
        results = {}
        for tool in tools:
            structured = tool.to_structured_tool()
            results[tool.name] = await structured.ainvoke(CALLS[tool.name])
        self.assert_results(results)

    async def test_pydantic_ai_agent(self):
        from pydantic_ai import Agent, ToolReturnPart, models
        from pydantic_ai.models.test import TestModel

        class FixtureModel(TestModel):
            def gen_tool_args(self, tool_def):
                return CALLS[tool_def.name]

        models.ALLOW_MODEL_REQUESTS = False
        model = FixtureModel()
        agent = Agent(model, tools=pydantic_ai_tools(self.client))
        result = await agent.run("Run the fixture tools.")
        self.assert_tool_fields({
            tool.name: tool.parameters_json_schema
            for tool in model.last_model_request_parameters.function_tools
        })
        self.assert_results({
            part.tool_name: part.content
            for message in result.all_messages()
            for part in message.parts if isinstance(part, ToolReturnPart)
        })


class TransportSmoke(unittest.IsolatedAsyncioTestCase):
    async def test_mcp_error_is_reported_to_caller(self):
        provider = ProviderFixture(mcp_tool_error=True)
        client = SameDayDesk(transport=httpx.MockTransport(provider))
        with self.assertRaisesRegex(SameDayDeskError, "Fixture refusal"):
            await client.check_agent_readiness("example.com")

    async def test_unsupported_mcp_version_stops_before_tool_call(self):
        provider = ProviderFixture(mcp_version="2025-06-18")
        client = SameDayDesk(transport=httpx.MockTransport(provider))
        with self.assertRaises(SameDayDeskError) as outcome:
            await client.check_ai_readiness(EXAMPLE_URL)
        self.assertIn("2025-06-18", str(outcome.exception))
        self.assertTrue(provider.requests)
        self.assertNotIn("check_ai_readiness", [name for name, _ in provider.requests])

    async def test_missing_or_malformed_quote_fails_without_retry(self):
        for challenge in ({}, {"payment-required": "not base64"}, {"payment-required": "e30="}):
            with self.subTest(challenge=challenge):
                requests = []

                def handler(request):
                    requests.append(request)
                    return httpx.Response(402, headers=challenge)

                client = SameDayDesk(transport=httpx.MockTransport(handler))
                with self.assertRaises(SameDayDeskError):
                    await client.quote_extract(EXAMPLE_URL)
                self.assertEqual(len(requests), 1)
                self.assertNotIn("payment-signature", requests[0].headers)

    async def test_extract_and_bazaar_validate_input_before_http(self):
        client = SameDayDesk(transport=httpx.MockTransport(ProviderFixture()))
        with self.assertRaises(ValueError):
            await client.quote_extract(EXAMPLE_URL, 40001)
        with self.assertRaises(ValueError):
            await client.quote_extract("https://secret@example.com")
        with self.assertRaises(ValueError):
            await client.bazaar_list(4, -1)

    def test_batch_handoff_keeps_exact_bytes_and_caller_key(self):
        body = b'{ "urls": ["https://example.com/caf\xc3\xa9"],\n "fields": ["title"] }\n'
        key = "request_123"
        prepared = prepare_extract_batch(body, key)
        wire = httpx.Request(prepared.method, prepared.url, headers=prepared.headers, content=prepared.body)
        self.assertEqual((wire.method, str(wire.url)), ("POST", "https://agents.samedaydesk.com/extract/batch"))
        self.assertEqual(wire.content, body)
        self.assertEqual(wire.headers["idempotency-key"], key)
        self.assertNotIn("payment-signature", wire.headers)
        with self.assertRaises(ValueError):
            prepare_extract_batch(body, " bad")
        with self.assertRaises(ValueError):
            prepare_extract_batch(b'{"urls":["http://example.com"]}', key)
        with self.assertRaises(ValueError):
            prepare_extract_batch(b'{"urls":["https://example.com"],"fields":["bad"]}', key)
