# Directory checks

The command records dated responses for a public tool list or payment challenge. It uses the
production dependencies pinned in the SameDayDesk checkout and runs on Node.js 22.

```sh
node tools/directory-wave2/cli.mjs probe tools/directory-wave2/public-targets.json /absolute/path/checks.json
node tools/directory-wave2/cli.mjs render /absolute/path/checks.json /absolute/path/directory-preview
node --test --test-concurrency=1 tools/directory-wave2/test/*.test.mjs
```

The first command sends only MCP connection and inventory messages or unsigned x402 GETs.
The second writes Markdown and a dated SVG for each record to a new directory. To embed a
badge in a README, use the published SVG URL as the image source and link the image to the
dated record. Refresh the image when the underlying check changes.

## Targets and scope

The manifest contains operator-selected public endpoints. Each row uses the established
directory subject, with `{org, repo, host}` for MCP and `{host}` for x402. Include one exact
HTTPS endpoint per subject and protocol. The hostname must match the subject. Credentials,
fragments, nondefault ports and arbitrary queries are excluded. The included extraction
example uses the published, fixed `example.com` query.

- **MCP.** Reads the first `tools/list` page. The current revision goes in the request metadata
  and header. Set `protocolVersion` explicitly for an initialization-based endpoint.
  The snapshot distinguishes a revision sent in a current request from a revision returned
  by a legacy initialize response. JSON and complete server-sent event replies are supported.
- **x402.** Reads the `PAYMENT-REQUIRED` header on an unsigned HTTP 402. The existing x402
  challenge validator checks the v2 structure. The advertised resource must match the
  checked origin and path. Same-origin HTTPS GET redirects are limited to two hops. MCP
  requests and their session headers stay on the original endpoint.

Each connection resolves and admits public addresses before connecting to a pinned address.
A run has a 24-second budget, with at most six seconds per subject. The files carry a
timestamp, the result of the scoped read, and closed observation fields. Authentication
requirements, connection failures and protocol refusals have distinct outcomes. Tool
descriptions, credentials, challenge contents and payment terms stay out of the files.
The badge marks observations older than 30 days as historical. Each badge describes a
single observed response.

## Serving the snapshot

SameDayDesk serves JSON by default at `/api/directory/checks.json`. To read the
same snapshot as Markdown, send `Accept: text/markdown`. The normal mount reads
[the retained public read](published/2026-12-02.json). Its observation dates stay
fixed and the runtime marks older observations historical. An operator can select
an alternate snapshot with the existing absolute path in `SDS_DIRECTORY_CHECKS_FILE`.
The producer replaces that file atomically. A missing, malformed or fixture snapshot
at the selected path yields HTTP 503. The next request can serve a restored snapshot.

The dated public [listing](https://samedaydesk.com/directory-checks/checks.md),
[MCP badge](https://samedaydesk.com/directory-checks/mcp/epistemedeus/x402-url-extractor.svg)
and [x402 badge](https://samedaydesk.com/directory-checks/x402/agents.samedaydesk.com.svg)
were rendered from [the retained public read](published/2026-12-02.json). The
render command emits the three files together. The automated fixtures cover
the mount and formats without any external requests.

## Protocol references

- [Current MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
- [MCP initialization and legacy transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)
- [x402 v2 HTTP signaling](https://github.com/coinbase/x402/blob/0e6e8c55d86b4f14234fb6e49a4052074fb93e57/specs/transports-v2/http.md)
