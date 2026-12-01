# SameDayDesk Python adapters

Get a free readiness report, browse SameDayDesk listings, or ask for the current USDC price to extract fields from a public webpage.

Use Python 3.12. From this directory, install the pinned dependencies with `uv sync --locked` and run `uv run --no-sync python -m unittest discover -s tests -v` to check all three adapters against local HTTP fixtures.

## LangGraph

```python
from langgraph.prebuilt import ToolNode
from samedaydesk_adapters import SameDayDesk
from samedaydesk_adapters.frameworks import langgraph_tools

tools = langgraph_tools(SameDayDesk())
tool_node = ToolNode(tools)
# Add tool_node to your StateGraph and run the graph with ainvoke.
```

## CrewAI

```python
from samedaydesk_adapters import SameDayDesk
from samedaydesk_adapters.frameworks import crewai_tools

tools = crewai_tools(SameDayDesk())
# Pass tools to your CrewAI Agent. Try tools[0].run(url="example.com") from a sync caller.
```

## Pydantic AI

```python
from pydantic_ai import Agent
from samedaydesk_adapters import SameDayDesk
from samedaydesk_adapters.frameworks import pydantic_ai_tools

def with_samedaydesk(model):
    return Agent(model, tools=pydantic_ai_tools(SameDayDesk()))
```

## Quote and approval

`quote_extract` returns the offered price and the exact request. Ask the caller to approve the terms before handing the request to their payment client. Treat Bazaar listings as discovery data and use the origin quote for the current price.

For batch extraction, build the JSON bytes once and pass them with your stable idempotency key to `prepare_extract_batch(body, idempotency_key)`. Save the returned request before handing it to the caller's payment client. Use the gateway payment identifier for reconciliation, and reconcile an unknown outcome before taking another payment action.
