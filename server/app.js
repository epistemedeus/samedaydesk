// SameDayDesk. Single Express process.
// Serves /api/* and (in production) the built Vite SPA from client/dist.
// Load-bearing order: RAW body for webhooks BEFORE express.json(); exact SPA route
// shells before static; history fallback last.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

import healthRouter from "./routes/health.js";
import authRouter from "./routes/auth.js";
import teaserRouter from "./routes/teaser.js";
import toolsRouter from "./routes/tools.js";
import scanRouter from "./routes/scan.js";
import requestsRouter, { createRequestsRouter } from "./routes/requests.js";
import checkoutRouter, { accountOrderRail } from "./routes/checkout.js";
import uploadsRouter from "./routes/uploads.js";
import { createStripeWebhookRouter } from "./routes/stripe-webhook.js";
import { orderPaymentsRouter } from "./routes/order-payments.js";
import { createCareRouter } from "./routes/care.js";
import { configuredCareService } from "./lib/care-service.js";
import resendWebhookRouter from "./routes/resend-webhook.js";
import pulseRouter from "./routes/pulse.js";
import mcpRouter from "./routes/mcp.js";
import funnelEvidenceRouter, { funnelEvidenceParser, funnelEvidenceBodyError } from "./routes/funnel-evidence.js";
import { mcpHeaders, mcpJsonParser, mcpBodyError } from "./lib/mcp-http.js";
import { attributionMiddleware } from "./lib/checkout-attribution.js";
import { observeCallerErrorResponse, recordMalformedHttpBody } from "./lib/caller-errors/samedaydesk.mjs";
import agentReadinessRouter from "./routes/agent-readiness.js";
import { apexAgentCard } from "./lib/apex-agent-card.js";
import { mountApexDeclarations } from "./lib/apex-declarations.js";
import marketObservationsRouter from "./routes/market-observations.js";
import observatoryRouter from "./routes/observatory.js";
import { createX402QuoteRouter } from "./routes/x402-quote.js";
import { createConformanceRouter } from "./conformance/routes.js";
import { createChecksHandler } from "../tools/directory-wave2/index.mjs";
import { pulseMiddleware } from "./lib/pulse.js";
import { commerceVisit } from "./lib/commerce-journey.js";
import { pilotAttributionMiddleware, preservedRedirectQuery } from "./lib/pilot-attribution.js";
import { mountServiceDiscovery } from "./lib/service-discovery.js";
import { discoveryLogMiddleware, fileSink } from "./lib/discovery-log/log.js";
import { mountDiscoveryLogExport } from "./lib/discovery-log/http.mjs";
import { mountProductionClient } from "./lib/spa-client.js";
import { mountCorrespondence } from "./lib/correspondence-mount.js";
import { mountNeomorphicOpportunity } from "./lib/neomorphic-opportunity-mount.js";
import { mountContributorManagedDesk } from "./lib/contributor-managed-mount.js";
import { installedLateAcceptanceReader, mountHostedWalletMarketAdapter } from "./lib/hosted-wallet-market-mount.js";
import { mountManagedWatch } from "./lib/managed-watch/http.mjs";
import { mountMachineServices } from "./lib/machine-services/mount.mjs";
import { mountPublicReadiness } from "./lib/public-readiness-mount.js";
import { mountHostedUsefulJourney } from "../tools/hosted-useful-journey-100346/lib/router.mjs";
import {
  ORIGINAL_TASK_CLIENT_ARCHIVE_PATH,
  ORIGINAL_TASK_DESCRIPTOR_PATH,
  originalTaskClientArchiveFile,
  originalTaskDescriptor,
} from "./lib/original-task/descriptor.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";
const CLIENT_DIST = process.env.SAMEDAYDESK_CLIENT_DIST
  ? path.resolve(process.env.SAMEDAYDESK_CLIENT_DIST)
  : path.resolve(__dirname, "../client/dist");

export function createSdsApp(options = {}) {
const app = express();
const care = Object.hasOwn(options, "care") ? options.care : configuredCareService();
app.set("sdsCare", care);
app.disable("x-powered-by");
app.use(pilotAttributionMiddleware);
app.use(observeCallerErrorResponse);

// Exact contributor assets/API own their edge checks and failures before host
// redirects, parsers and SPA fallback. No global proxy or CORS policy changes.
// The packaged wallet market owns the packed-client routes on this prefix and
// falls through for every path it does not serve. Unset mode registers nothing.
// The entry is vendor/hosted-wallet-market inside this tree when unset.
let contributor;
const contributorEnv = options.neomorphicContributorJourney?.env ?? process.env;
const market = mountHostedWalletMarketAdapter(app, {...options.hostedWalletMarket,
  env: options.hostedWalletMarket?.env ?? {...process.env,...options.neomorphicContributorJourney?.env},
  ownerToken: options.neomorphicContributorJourney?.env?.CONTRIBUTOR_JOURNEY_OWNER_TOKEN ?? options.hostedWalletMarket?.ownerToken,
  readAcceptedSource: async target => {
    await contributor?.ensure();
    const installed = contributor?.state.runtime?.installed;
    if (!installed) throw Object.assign(new Error('discharge_consumer_unbound'), {http:409, codeName:'discharge_consumer_unbound'});
    return installed.adapters.review.read(target);
  },
  readLateAcceptedSource: installedLateAcceptanceReader(() => contributor, contributorEnv),
  ingress: (req,res,next) => contributor.guardRequest(req,res,next),
});
app.set("hostedWalletMarket", market);
contributor = mountContributorManagedDesk(app, {...options.neomorphicContributorJourney,
  // A configured consumer is a required runtime dependency. Its failed schema
  // admission must reach the existing journey qualification/health producer.
  nativeDebtReceiving: async () => market.opened ? (await market.opened).canonicalReceiving : undefined,
});
app.set("neoContributorJourney", contributor);

// Include bearer-return redirects in the same cache/referrer protection as the
// endpoint. This does not change the canonical host or redirect destination.
app.use("/mcp", mcpHeaders);

// 0) Canonical host: 301 any `www.` request to the bare apex, preserving path + query.
//    Runs first so a www hit short-circuits before anything else. GET/HEAD only, so
//    API/webhook POSTs are never redirected (a 301 on POST can drop the body). The
//    apex is already what <link rel="canonical"> and the sitemap point at; this makes
//    www a redirect instead of a 200 duplicate.
app.use((req, res, next) => {
  const host = req.headers.host || "";
  if ((req.method === "GET" || req.method === "HEAD") && host.startsWith("www.")) {
    return res.redirect(301, `https://${host.slice(4)}${req.originalUrl}`);
  }
  next();
});

// 0b) Retired/consolidated URLs → 301 to their canonical replacement. Runs before
//     express.static so the old file (if still present) never serves a 200. Add a
//     row here whenever a near-duplicate page is folded into another.
const RETIRED_301 = new Map([
  // Near-duplicate of the AI-citation checklist; folded into the well-linked hub page.
  ["/guides/how-to-get-cited-by-ai-search-2026.html", "/guides/get-cited-by-ai-search.html"],
]);
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") {
    const dest = RETIRED_301.get(req.path);
    if (dest) {
      const attribution = preservedRedirectQuery(req.query);
      return res.redirect(301, attribution ? dest + "?" + attribution : dest);
    }
  }
  next();
});

// 1) Webhooks need the RAW, unparsed body for signature verification. Mount these
//    BEFORE express.json(), and stash the raw bytes for the handler.
function captureRaw(req, _res, next) {
  req.rawBody = req.body; // Buffer (express.raw)
  next();
}
app.use("/api/stripe/webhook", express.raw({ type: "application/json" }), captureRaw);
app.use("/api/webhooks/resend", express.raw({ type: "application/json" }), captureRaw);

// 1b) Optional correspondence mount. Own JSON/CORS/trust-proxy; must not
//     inherit the 1mb SDS parser or host-global CORS. Unconfigured = no-op
//     besides a truthful disabled healthz under the prefix.
const correspondence = mountCorrespondence(app, options.correspondence || {});
app.set("s51Correspondence", correspondence);

// Opt-in retained watch. Unset MANAGED_WATCH_OPT_IN mounts nothing, so existing
// routes and the foundry CJS/runtime materialization path stay as they are.
app.set("l12ManagedWatch", mountManagedWatch(app, options.managedWatch || {}));

// Machine APIs consume bounded raw bodies before the ordinary JSON parser.
// Persistence and scheduler opt-ins are isolated from existing app settings.
app.set("machineServices", mountMachineServices(app, options.machineServices || {}));

// Bounded raw intake before the global parser. Admission needs enrolled PG;
// anonymous snapshot evaluation and current publication facts remain separate.
app.set("s346HostedUsefulJourney", mountHostedUsefulJourney(app, options.hostedUsefulJourney || {}));

// Optional received opportunity surface. Own 32KiB JSON parser and trust proxy.
// Missing dedicated configuration leaves only this prefix unavailable.
app.set("neoOpportunity", mountNeomorphicOpportunity(app, options.neomorphicOpportunity || {}));

// 2) MCP owns its machine parser errors; unrelated APIs and raw webhooks retain
// their existing parsers and error behavior.
app.use("/mcp", mcpJsonParser, mcpBodyError);
// Declared funnel evidence owns a smaller parser so an oversized packet never
// reaches the global 1mb parser or a log line.
app.use("/api/funnel-evidence", funnelEvidenceParser, funnelEvidenceBodyError);
// Everything else parses JSON normally. Already-read MCP/raw bodies are skipped.
app.use(express.json({ limit: "1mb" }));
app.use(attributionMiddleware);
app.use(recordMalformedHttpBody);

// 2b) In-memory, no-PII traffic analytics (records page/content GETs). Must run
//     before the routers so it sees every request, including /scan and the SPA.
// 2a) AE21 J9-LOG: append-only, privacy-limited stage-1 discovery log for apex MCP/llms routes. Off unless DISCOVERY_LOG_DIR is set.
if (process.env.DISCOVERY_LOG_DIR) app.use(discoveryLogMiddleware({ sink: fileSink(process.env.DISCOVERY_LOG_DIR) }));
app.use(pulseMiddleware);
app.use(commerceVisit);

// 3) API routes.
app.use("/api", healthRouter);
app.use("/api/funnel-evidence", funnelEvidenceRouter);
app.use("/api/pulse", pulseRouter);
app.use("/api/auth", authRouter);
app.use("/api/teaser", teaserRouter);
app.use("/api/tools", toolsRouter);
app.use("/api/checkout", checkoutRouter);
const orderCallbacks = { async change(id, action, body) {
  for (const store of [care?.usdc, care?.quoteRail, care?.hostedRail].filter(Boolean)) {
    try { return await store.change(id, action, body); }
    catch (error) { if (error.status !== 404) throw error; }
  }
  return accountOrderRail().change(id, action, body);
} };
app.use("/api/order-payments/refunds", orderPaymentsRouter(orderCallbacks, process.env.ORDER_PAYMENTS_SDS_REFUND_ADMIN, true));
app.use("/api/order-payments/internal", orderPaymentsRouter(orderCallbacks, process.env.ORDER_PAYMENTS_SDS_TOKEN));
app.use("/api/care", createCareRouter(care));
app.use("/api/requests", care?.taskRequests ? createRequestsRouter({ store: care.taskRequests }) : requestsRouter);
app.use("/api/uploads", uploadsRouter);
app.use("/api/stripe", createStripeWebhookRouter({ care }));
app.use("/api/webhooks/resend", resendWebhookRouter);
app.use("/api/market-observations", marketObservationsRouter);
app.use("/api/observatory", observatoryRouter);
app.use("/api/x402-quote", createX402QuoteRouter());
// Optional public-readiness adapter. Vendored MIT checker, no private Git.
// A disabled checker answers healthz and leaves every other route up.
mountPublicReadiness(app, options.publicReadiness || {});

// Private discovery-log read. The writer above is unchanged. This route does not
// list days, take a directory, or start another process.
mountDiscoveryLogExport(app, options.discoveryLog || {});

app.get("/api/directory/checks.json", createChecksHandler(options.directoryChecks));

// Machine discovery for repairs, prices, and the sitemap links agents follow.
mountServiceDiscovery(app);

// Unknown /api route → JSON 404 (never fall through to the SPA shell).
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// Server-rendered shareable proof page (must be before the SPA fallback).
app.use("/scan", scanRouter);

// Remote (Streamable HTTP) MCP server at /mcp (before the SPA fallback).
app.use("/mcp", mcpRouter);

// Free agent-readiness page. HTML for people, JSON with ?format=json.
app.use("/agent-readiness", agentReadinessRouter);

// Public MCP/x402 check directory and dynamic SVG badges. Server-rendered,
// before the SPA fallback. Consumes existing probe records only.
app.use("/directory", createConformanceRouter());

// Domain-ownership proof for the MCP registry (lets us list the remote MCP
// server under the com.samedaydesk namespace).
app.get("/.well-known/mcp-registry-auth", (_req, res) =>
  res.type("text/plain").send("v=MCPv1; k=ed25519; p=j1v9MjBVY0nqrVTwoNqXomOhEAisPObP5Fnq+J7Zc88="),
);

// Discover the existing gateway A2A binding and the separate apex MCP tools.
app.get("/.well-known/agent-card.json", (_req, res) => {
  const card = apexAgentCard(contributorEnv);
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "no-cache");
  res.status(card.supportedInterfaces.length ? 200 : 503).type("application/json").send(card);
});

// Machine declarations derived from the mounted tools. Mounted before the SPA
// so a missing static file cannot turn them into an HTML document.
mountApexDeclarations(app, { env: contributorEnv });

// Existing discovery directory. This descriptor does not call a network endpoint.
app.get(ORIGINAL_TASK_DESCRIPTOR_PATH, (_req, res) => {
  res.set("Cache-Control", "no-cache");
  res.json(originalTaskDescriptor());
});

// Public original-task client. Bytes are the tested source closure, not a second kernel.
app.get(ORIGINAL_TASK_CLIENT_ARCHIVE_PATH, (_req, res) => {
  res.set("Cache-Control", "no-cache");
  res.type("application/gzip");
  res.sendFile(originalTaskClientArchiveFile());
});

// The agent start file: the short path for an agent told one sentence. Same
// bytes for every client, open CORS, linked from the page head and llms.txt.
app.get("/start.md", (_req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "public, max-age=300");
  res.type("text/markdown; charset=utf-8");
  res.sendFile("start.md", { root: CLIENT_DIST }, (err) => { if (err) next(); });
});

app.use((req, res, next) => {
  if ((req.method === "GET" || req.method === "HEAD") && req.path === "/") {
    res.append("Link", '</start.md>; rel="alternate"; type="text/markdown"; title="Start here"');
  }
  next();
});

// 4) Exact SPA route shells, then static files, then history fallback.
//    Route shells run first so /x402 is not a directory redirect to /x402/.
if (isProd) {
  app.use(["/care", "/checkout", "/dashboard", "/login", "/signup"], (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
    next();
  });
  mountProductionClient(app, CLIENT_DIST);
}

return app;
}
