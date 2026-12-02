"""Read SameDayDesk tools, extraction quotes, and Bazaar catalog pages."""

import base64
import json
import re
from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated, Any
from urllib.parse import urlsplit

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from pydantic import Field

MCP_URL = "https://samedaydesk.com/mcp"
EXTRACT_URL = "https://agents.samedaydesk.com/extract"
BAZAAR_URL = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant"
BAZAAR_PAY_TO = "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee"
PROTOCOL_VERSION = "2025-11-25"
REQUEST_TIMEOUT_SECONDS = 30
MAX_SAFE_INTEGER = 9_007_199_254_740_991
BATCH_FIELDS = frozenset({
    "title", "description", "canonical", "lang", "openGraph", "twitter",
    "jsonLd", "headings", "links", "text", "aiReadiness",
})

JsonObject = dict[str, Any]
PublicAddress = Annotated[str, Field(min_length=1, max_length=2048)]
ExcerptLimit = Annotated[int, Field(ge=1, le=40000, strict=True)]
PageLimit = Annotated[int, Field(ge=1, le=100, strict=True)]
PageOffset = Annotated[int, Field(ge=0, le=MAX_SAFE_INTEGER, strict=True)]


class SameDayDeskError(Exception):
    """The response could not supply the requested result."""


def _address(value: str, name: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > 2048:
        raise ValueError(f"Provide {name} as a nonempty string of at most 2048 characters.")
    return value


def _web_url(value: str, *, https_only: bool = False) -> str:
    target = _address(value, "url")
    parsed = urlsplit(target)
    schemes = ("https",) if https_only else ("http", "https")
    if (
        parsed.scheme not in schemes
        or not target.lower().startswith(f"{parsed.scheme}://")
        or not parsed.hostname
        or parsed.username is not None
    ):
        protocol = "HTTPS" if https_only else "HTTP or HTTPS"
        raise ValueError(f"Provide a public {protocol} URL without credentials.")
    return target


def _excerpt_limit(value: int) -> None:
    if type(value) is not int or not 1 <= value <= 40000:
        raise ValueError("Use an integer excerpt length from 1 to 40000.")


class SameDayDesk:
    def __init__(self, *, transport: httpx.AsyncBaseTransport | None = None):
        self._transport = transport

    def _http(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            transport=self._transport,
            timeout=REQUEST_TIMEOUT_SECONDS,
            follow_redirects=False,
            trust_env=False,
        )

    async def _mcp(self, name: str, arguments: dict[str, str]) -> JsonObject:
        result = None
        async with self._http() as http:
            async with streamable_http_client(MCP_URL, http_client=http) as (read, write, _):
                async with ClientSession(
                    read, write, read_timeout_seconds=timedelta(seconds=REQUEST_TIMEOUT_SECONDS)
                ) as session:
                    server = await session.initialize()
                    if server.protocolVersion == PROTOCOL_VERSION and server.capabilities.tools is not None:
                        result = await session.call_tool(name, arguments=arguments)
        if server.protocolVersion != PROTOCOL_VERSION:
            raise SameDayDeskError(
                f"SameDayDesk negotiated MCP {server.protocolVersion}. Use {PROTOCOL_VERSION}."
            )
        if result is None:
            raise SameDayDeskError("SameDayDesk did not advertise MCP tools.")
        if result.isError:
            detail = next((part.text for part in result.content if part.type == "text"), f"{name} failed.")
            raise SameDayDeskError(detail)
        return result.model_dump(mode="json", by_alias=True, exclude_none=True)

    async def check_ai_readiness(self, url: PublicAddress) -> JsonObject:
        """Get a free AI search readiness report and recommended fixes for a public website."""
        return await self._mcp("check_ai_readiness", {"url": _address(url, "url")})

    async def check_agent_readiness(self, host: PublicAddress) -> JsonObject:
        """Get a free report on whether AI agents can find and use a public website."""
        return await self._mcp("check_agent_readiness", {"host": _address(host, "host")})

    async def quote_extract(
        self, url: PublicAddress, text_excerpt_limit_chars: ExcerptLimit | None = None
    ) -> JsonObject:
        """Get the current price to extract fields from a public webpage. Show the quote for approval."""
        params = {"url": _web_url(url)}
        if text_excerpt_limit_chars is not None:
            _excerpt_limit(text_excerpt_limit_chars)
            params["textExcerptLimitChars"] = str(text_excerpt_limit_chars)
        async with self._http() as http:
            response = await http.get(EXTRACT_URL, params=params, headers={"accept": "application/json"})
        if response.status_code != 402:
            response.raise_for_status()
            raise SameDayDeskError("The extraction endpoint did not return a price quote.")
        headers = response.headers.get_list("payment-required")
        if len(headers) != 1 or "payment-response" in response.headers:
            raise SameDayDeskError("The extraction quote requires one PAYMENT-REQUIRED header.")
        raw = headers[0]
        try:
            challenge = json.loads(base64.b64decode(raw, validate=True))
        except ValueError as exc:
            raise SameDayDeskError("The extraction quote has an invalid PAYMENT-REQUIRED header.") from exc
        if (
            not isinstance(challenge, dict)
            or challenge.get("x402Version") != 2
            or not isinstance(challenge.get("resource"), dict)
            or not isinstance(challenge["resource"].get("url"), str)
            or not isinstance(challenge.get("accepts"), list)
            or not challenge["accepts"]
        ):
            raise SameDayDeskError("The extraction endpoint returned an unsupported x402 quote.")
        return {
            "request": {"method": "GET", "url": str(response.request.url)},
            "status": response.status_code,
            "paymentRequiredHeader": raw,
            "paymentRequired": challenge,
        }

    async def bazaar_list(self, limit: PageLimit = 20, offset: PageOffset = 0) -> JsonObject:
        """Browse a page of SameDayDesk's public x402 listings and advertised terms for free."""
        if (
            type(limit) is not int
            or not 1 <= limit <= 100
            or type(offset) is not int
            or not 0 <= offset <= MAX_SAFE_INTEGER
        ):
            raise ValueError("Use a limit from 1 to 100 and a nonnegative integer offset.")
        async with self._http() as http:
            response = await http.get(
                BAZAAR_URL,
                params={"payTo": BAZAAR_PAY_TO, "limit": limit, "offset": offset},
                headers={"accept": "application/json"},
            )
            response.raise_for_status()
            catalog = response.json()
        if (
            not isinstance(catalog, dict)
            or not isinstance(catalog.get("resources"), list)
            or not isinstance(catalog.get("pagination"), dict)
        ):
            raise SameDayDeskError("Bazaar did not return a merchant resources page.")
        return catalog


@dataclass(frozen=True, slots=True, repr=False)
class ExtractBatchRequest:
    method: str
    url: str
    headers: tuple[tuple[str, str], ...]
    body: bytes


def prepare_extract_batch(body: bytes, idempotency_key: str) -> ExtractBatchRequest:
    """Keep the exact caller-owned request for a separately approved payment client."""
    if type(body) is not bytes or not 1 <= len(body) <= 16384:
        raise ValueError("Provide 1 to 16384 original UTF-8 JSON bytes.")
    if not isinstance(idempotency_key, str) or not re.fullmatch(r"[!-~]{1,128}", idempotency_key):
        raise ValueError("Provide a caller-owned idempotency key with 1 to 128 visible ASCII characters.")

    payload = json.loads(body.decode("utf-8"))
    if (
        not isinstance(payload, dict)
        or payload.keys() - {"urls", "fields", "textExcerptLimitChars"}
        or not isinstance(payload.get("urls"), list)
        or not 1 <= len(payload["urls"]) <= 5
    ):
        raise ValueError("Supply a batch object with one to five URLs.")
    for url in payload["urls"]:
        _web_url(url, https_only=True)
    if "fields" in payload:
        fields = payload["fields"]
        if (
            not isinstance(fields, list)
            or not fields
            or any(not isinstance(field, str) or field not in BATCH_FIELDS for field in fields)
            or len(set(fields)) != len(fields)
        ):
            raise ValueError("Choose unique batch extraction fields from the gateway schema.")
    if "textExcerptLimitChars" in payload:
        _excerpt_limit(payload["textExcerptLimitChars"])

    return ExtractBatchRequest(
        method="POST",
        url=f"{EXTRACT_URL}/batch",
        headers=(
            ("accept", "application/json"),
            ("content-type", "application/json"),
            ("idempotency-key", idempotency_key),
        ),
        body=body,
    )
