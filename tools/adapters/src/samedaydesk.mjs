import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { decodePaymentRequiredHeader } from "@x402/core/http";

const MCP = "https://samedaydesk.com/mcp";
const EXTRACT = "https://agents.samedaydesk.com/extract";
const BATCH = "https://agents.samedaydesk.com/extract/batch";
const MERCHANT = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/merchant";
const PAY_TO = "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee";
const TIMEOUT = 10_000;
const BATCH_FIELDS = new Set([
  "title", "description", "canonical", "lang", "openGraph", "twitter",
  "jsonLd", "headings", "links", "text", "aiReadiness",
]);

function textInput(value, name) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) {
    throw new TypeError(`${name} must be a nonempty string of at most 2048 characters`);
  }
}

function webUrl(value, httpsOnly = false) {
  textInput(value, "url");
  const parsed = URL.canParse(value) ? new URL(value) : null;
  if (!/^https?:\/\//i.test(value) || !parsed || parsed.username || parsed.password ||
      (httpsOnly && parsed.protocol !== "https:")) {
    throw new TypeError(httpsOnly ? "Use a public HTTPS URL" : "Use a public HTTP or HTTPS URL");
  }
}

function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  }
}

function get(url) {
  return new Request(url, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT),
  });
}

/**
 * Keep these caller-owned bytes and key together when handing off to a payment
 * client. The seller binds its payment identifier to the submitted bytes.
 */
export function prepareExtractBatch(body, idempotencyKey) {
  if (!(body instanceof Uint8Array) || body.byteLength < 1 || body.byteLength > 16_384) {
    throw new TypeError("Supply 1 to 16384 UTF-8 JSON bytes");
  }
  if (typeof idempotencyKey !== "string" || !/^[!-~]{1,128}$/.test(idempotencyKey)) {
    throw new TypeError("Supply a caller-owned idempotency key with 1 to 128 visible ASCII characters");
  }

  const bytes = new Uint8Array(body);
  const payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.keys(payload).some(key => !["urls", "fields", "textExcerptLimitChars"].includes(key)) ||
      !Array.isArray(payload.urls) || payload.urls.length < 1 || payload.urls.length > 5) {
    throw new TypeError("Supply a batch object with one to five URLs");
  }
  for (const url of payload.urls) webUrl(url, true);
  if (Object.hasOwn(payload, "fields")) {
    const { fields } = payload;
    if (!Array.isArray(fields) || fields.length < 1 || new Set(fields).size !== fields.length ||
        fields.some(field => !BATCH_FIELDS.has(field))) {
      throw new TypeError("Choose unique batch extraction fields from the gateway schema");
    }
  }
  if (Object.hasOwn(payload, "textExcerptLimitChars")) {
    integer(payload.textExcerptLimitChars, "textExcerptLimitChars", 1, 40_000);
  }

  return new Request(BATCH, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "idempotency-key": idempotencyKey,
    },
    body: bytes,
    redirect: "error",
  });
}

async function readChallenge(response, request) {
  if (response.status !== 402) {
    await response.body?.cancel();
    throw new Error(`Expected an unsigned extract quote (HTTP 402), received HTTP ${response.status}`);
  }
  const paymentRequiredHeader = response.headers.get("payment-required");
  let paymentRequired;
  try {
    if (!paymentRequiredHeader || response.headers.has("payment-response")) {
      throw new Error("Expected one unsigned PAYMENT-REQUIRED challenge");
    }
    paymentRequired = decodePaymentRequiredHeader(paymentRequiredHeader);
    if (paymentRequired.x402Version !== 2 || !Array.isArray(paymentRequired.accepts) ||
        !paymentRequired.accepts.length || typeof paymentRequired.resource?.url !== "string") {
      throw new Error("Missing v2 challenge fields");
    }
  } finally {
    await response.body?.cancel();
  }
  return {
    status: 402, request: { method: request.method, url: request.url },
    paymentRequiredHeader, paymentRequired,
  };
}

export function createSameDayDesk({ fetch: fetchImpl = globalThis.fetch } = {}) {
  // This must be an unsigned transport. A wallet-enabled fetch belongs in the
  // caller's separately approved purchase path.
  const unsignedFetch = (input, init) => fetchImpl(input, { ...init, redirect: "error" });

  async function check(name, args) {
    const session = new Client({ name: "samedaydesk-adapters", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(MCP), {
      fetch: unsignedFetch,
      // The apex serves a human-readable GET banner and stateless JSON-RPC POSTs.
      reconnectionOptions: {
        initialReconnectionDelay: 1_000,
        maxReconnectionDelay: 1_000,
        reconnectionDelayGrowFactor: 1,
        maxRetries: 0,
      },
    });
    try {
      await session.connect(transport, { timeout: TIMEOUT });
      const result = await session.callTool({ name, arguments: args }, undefined, { timeout: TIMEOUT });
      if (result.isError) {
        throw new Error(result.content.find(part => part.type === "text")?.text ?? `${name} failed`);
      }
      return result;
    } finally {
      await session.close();
    }
  }

  return {
    checkAiReadiness(url) {
      textInput(url, "url");
      return check("check_ai_readiness", { url });
    },

    checkAgentReadiness(host) {
      textInput(host, "host");
      return check("check_agent_readiness", { host });
    },

    async quoteExtract(url, textExcerptLimitChars) {
      webUrl(url);
      const requestUrl = new URL(EXTRACT);
      requestUrl.searchParams.set("url", url);
      if (textExcerptLimitChars !== undefined) {
        integer(textExcerptLimitChars, "textExcerptLimitChars", 1, 40_000);
        requestUrl.searchParams.set("textExcerptLimitChars", String(textExcerptLimitChars));
      }
      const request = get(requestUrl);
      return readChallenge(await unsignedFetch(request), request);
    },

    async bazaarList(limit = 20, offset = 0) {
      integer(limit, "limit", 1, 100);
      integer(offset, "offset", 0, Number.MAX_SAFE_INTEGER);
      const requestUrl = new URL(MERCHANT);
      requestUrl.search = new URLSearchParams({ payTo: PAY_TO, limit, offset }).toString();
      const response = await unsignedFetch(get(requestUrl));
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Bazaar merchant listing returned HTTP ${response.status}`);
      }
      const page = await response.json();
      if (!Array.isArray(page?.resources) || !page.pagination) {
        throw new Error("Bazaar merchant response must contain resources and pagination");
      }
      return page;
    },
  };
}
