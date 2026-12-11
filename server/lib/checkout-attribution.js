// Zero-PII attribution on Checkout session creation and paid settlement.
// Receipt email stays on the care order. It is not copied into Stripe metadata.
import { CareError } from "./care-contract.js";
import { attributionForStripe, stampStripeExtras } from "./pilot-attribution.js";
import {
  AttributionError,
  acceptStripeSettlement,
  applyStripeCheckoutAttribution,
  assertAllowlistedMetadata,
  assertNoForbiddenPii,
  STRIPE_METADATA_KEYS,
  classifyQuote,
  createAttributionMiddleware,
  createLedger,
  isPilotQa,
  readMcpBaggage,
} from "../vendor/agentic-attribution-kit/agentic-attribution.mjs";

const productionLedger = createLedger();

export function settlementLedger() {
  return productionLedger;
}

function requestBody(source) {
  const body = source && source.body;
  if (!body || typeof body !== "object" || Buffer.isBuffer(body) || Array.isArray(body)) return null;
  return body;
}

export function checkoutAttributionFields(source = {}) {
  const body = requestBody(source);
  if (body) {
    if (body.attribution) assertNoForbiddenPii(body.attribution);
    if (body.metadata) assertNoForbiddenPii(body.metadata);
    if (body._meta) readMcpBaggage(body);
    else if (body.params && body.params._meta) readMcpBaggage(body.params);
  }
  let baggage = { hop: null, ref: null };
  if (body && body._meta && body._meta.baggage) baggage = readMcpBaggage(body);
  else if (body && body.params && body.params._meta) baggage = readMcpBaggage(body.params);
  const channel = typeof source.channel === "string" && /^[a-z0-9_-]{1,64}$/.test(source.channel)
    ? source.channel
    : "checkout";
  const pilot = attributionForStripe(source.pilotAttribution);
  const fields = {
    brand: "samedaydesk",
    stage: "checkout_start",
    channel,
    attr_landing: pilot.fields.attr_landing || `/${channel}`,
  };
  for (const [key, value] of Object.entries(pilot.fields)) {
    if (key !== "attr_landing") fields[key] = value;
  }
  if (baggage.hop != null) fields.hop = String(baggage.hop);
  if (baggage.ref != null) fields.ref = baggage.ref;
  assertNoForbiddenPii(fields);
  return fields;
}

function stripeExtras(source, fields) {
  const extras = { ...attributionForStripe(source.pilotAttribution).extras };
  if (fields.hop) extras.attr_hop = fields.hop;
  else delete extras.attr_hop;
  if (!extras.attr_ref && fields.ref) extras.attr_ref = fields.ref;
  if (!extras.attr_ref) delete extras.attr_ref;
  if (!extras.attr_tool) delete extras.attr_tool;
  assertNoForbiddenPii(extras);
  return extras;
}

function foldedCarriesCommercialAt(value) {
  if (typeof value !== "string" && typeof value !== "boolean" && !Number.isFinite(value)) {
    throw new AttributionError("stripe_metadata");
  }
  return String(value).normalize("NFKC").includes("@");
}

function assertFoldedAllowlistedValues(metadata) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;
  for (const key of STRIPE_METADATA_KEYS) {
    if (!Object.hasOwn(metadata, key) || metadata[key] == null) continue;
    if (foldedCarriesCommercialAt(metadata[key])) throw new AttributionError("stripe_metadata");
  }
}

function assertFoldedSession(session) {
  if (!session || typeof session !== "object") return;
  const invoice = session.invoice_creation && session.invoice_creation.invoice_data;
  assertFoldedAllowlistedValues(session.metadata);
  assertFoldedAllowlistedValues(session.payment_intent_data && session.payment_intent_data.metadata);
  assertFoldedAllowlistedValues(session.subscription_data && session.subscription_data.metadata);
  assertFoldedAllowlistedValues(invoice && invoice.metadata);
}

function mergeChild(sealed, original, key) {
  if (!Object.prototype.hasOwnProperty.call(sealed, key) || sealed[key] == null) return;
  const base = original[key] && typeof original[key] === "object" ? original[key] : {};
  const next = typeof sealed[key] === "object" && sealed[key] ? sealed[key] : {};
  sealed[key] = {
    ...base,
    ...next,
    metadata: { ...(base.metadata || {}), ...(next.metadata || {}) },
  };
}

export function assertCheckoutRequest(source = {}) {
  try {
    return checkoutAttributionFields(source);
  } catch (error) {
    if (error instanceof CareError) throw error;
    if (error instanceof AttributionError) throw new CareError(400, "Checkout attribution refused.", error.code);
    throw error;
  }
}

export function sealCheckoutSession(params, source = {}) {
  try {
    const fields = checkoutAttributionFields(source);
    const original = params && typeof params === "object" ? params : {};
    assertFoldedSession(original);
    const sealed = applyStripeCheckoutAttribution(original, fields);
    mergeChild(sealed, original, "payment_intent_data");
    mergeChild(sealed, original, "subscription_data");
    if (sealed.invoice_creation && typeof sealed.invoice_creation === "object") {
      const base = original.invoice_creation && typeof original.invoice_creation === "object" ? original.invoice_creation : {};
      const next = sealed.invoice_creation;
      sealed.invoice_creation = {
        ...base,
        ...next,
        invoice_data: {
          ...(base.invoice_data || {}),
          ...(next.invoice_data || {}),
          metadata: {
            ...(base.invoice_data && base.invoice_data.metadata ? base.invoice_data.metadata : {}),
            ...(next.invoice_data && next.invoice_data.metadata ? next.invoice_data.metadata : {}),
          },
        },
      };
    }
    stampStripeExtras(sealed, stripeExtras(source, fields));
    assertNoForbiddenPii(sealed.metadata);
    if (sealed.payment_intent_data) assertNoForbiddenPii(sealed.payment_intent_data.metadata);
    if (sealed.subscription_data) assertNoForbiddenPii(sealed.subscription_data.metadata);
    const invoiceMeta = sealed.invoice_creation && sealed.invoice_creation.invoice_data
      && sealed.invoice_creation.invoice_data.metadata;
    if (invoiceMeta) assertNoForbiddenPii(invoiceMeta);
    assertFoldedSession(sealed);
    assertAllowlistedMetadata(sealed);
    return sealed;
  } catch (error) {
    if (error instanceof CareError) throw error;
    if (error instanceof AttributionError) throw new CareError(400, "Checkout attribution refused.", error.code);
    throw error;
  }
}

export function recordUnpaidQuote(input = {}) {
  const decision = classifyQuote({
    httpStatus: 402,
    isReceipt: input.isReceipt === true,
    attribution: input.attribution,
    metadata: input.metadata,
  });
  if (decision.isReceipt !== false) throw new AttributionError("false_edge_quote");
  return decision;
}

export function recordStripeSettlement(event, headers, options = {}) {
  const ledger = options.ledger || productionLedger;
  try {
    const decision = acceptStripeSettlement(event, headers, { webhookVerified: options.webhookVerified === true });
    const qa = isPilotQa(headers) || decision.partition === "qa" || decision.qaExcluded === true;
    if (decision.livemode === false && !qa) {
      return { admitted: false, decision, buyerMetrics: ledger.buyerMetrics() };
    }
    if (decision.isReceipt !== true || (decision.ledger !== "live" && decision.ledger !== "qa")) {
      return { admitted: false, decision, buyerMetrics: ledger.buyerMetrics() };
    }
    const row = ledger.commit(decision);
    return { admitted: true, decision, row, buyerMetrics: ledger.buyerMetrics() };
  } catch (error) {
    if (error instanceof AttributionError) {
      return { admitted: false, code: error.code, buyerMetrics: ledger.buyerMetrics() };
    }
    throw error;
  }
}

export function attributionMiddleware(req, res, next) {
  try {
    const body = requestBody(req);
    if (body) {
      if (body.attribution) assertNoForbiddenPii(body.attribution);
      if (body.metadata) assertNoForbiddenPii(body.metadata);
      if (body._meta) readMcpBaggage(body);
      else if (body.params && body.params._meta) readMcpBaggage(body.params);
    }
  } catch (error) {
    if (error instanceof AttributionError) {
      return res.status(400).json({ error: "Request refused.", code: error.code });
    }
    return next(error);
  }
  const run = createAttributionMiddleware({ brand: "samedaydesk" });
  return run(req, res, (error) => {
    if (!error) return next();
    if (error instanceof AttributionError) return res.status(400).json({ error: "Request refused.", code: error.code });
    return next(error);
  });
}
