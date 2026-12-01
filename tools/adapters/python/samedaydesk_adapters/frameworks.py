"""Register SameDayDesk reads and quotes with a caller's agent framework."""

import asyncio
from functools import wraps

from .transport import SameDayDesk


def _actions(client: SameDayDesk):
    return (
        client.check_ai_readiness,
        client.check_agent_readiness,
        client.quote_extract,
        client.bazaar_list,
    )


def langgraph_tools(client: SameDayDesk):
    from langchain_core.tools import StructuredTool

    return [StructuredTool.from_function(coroutine=action) for action in _actions(client)]


def crewai_tools(client: SameDayDesk):
    from crewai.tools import tool

    def wrap(action):
        # CrewAI adapts BaseTool._run as a synchronous callable, including in its async executor.
        @wraps(action)
        def run(*args, **kwargs):
            return asyncio.run(action(*args, **kwargs))

        item = tool(run)
        item.cache_function = lambda *_: False
        return item

    return [wrap(action) for action in _actions(client)]


def pydantic_ai_tools(client: SameDayDesk):
    from pydantic_ai import Tool

    return [Tool(action) for action in _actions(client)]
