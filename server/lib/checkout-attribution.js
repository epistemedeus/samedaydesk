// Zero-PII attribution on Checkout session creation and paid settlement.
// Receipt email stays on the care order. It is not copied into Stripe metadata.
import { CareError } from "./care-contract.js";
import {
  AttributionError,
  acceptStripeSettlement,
  STRIPE_METADATA_KEYS,
  applyStripeCheckoutAttribution,
  assertAllowlistedMetadata,
  assertNoForbiddenPii,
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
  const fields = {
    brand: "samedaydesk",
    stage: "checkout_start",
    channel,
    attr_landing: `/${channel}`,
  };
  if (baggage.hop != null) fields.hop = String(baggage.hop);
  if (baggage.ref != null) fields.ref = baggage.ref;
  assertNoForbiddenPii(fields);
  return fields;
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
    assertNoForbiddenPii(sealed.metadata);
    if (sealed.payment_intent_data) assertNoForbiddenPii(sealed.payment_intent_data.metadata);
    if (sealed.subscription_data) assertNoForbiddenPii(sealed.subscription_data.metadata);
    for (const metadata of [
      sealed.metadata,
      sealed.payment_intent_data && sealed.payment_intent_data.metadata,
      sealed.subscription_data && sealed.subscription_data.metadata,
      sealed.invoice_creation && sealed.invoice_creation.invoice_data && sealed.invoice_creation.invoice_data.metadata,
    ]) {
      if (!metadata || typeof metadata !== "object") continue;
      for (const key of STRIPE_METADATA_KEYS) {
        if (metadata[key] == null) continue;
        const visible = String(metadata[key]).normalize("NFKC");
        if (visible.includes("@") || /(?:\d{1,3}\.){3}\d{1,3}/.test(visible) || /0x[0-9a-fA-F]{40}/.test(visible)) {
          throw new AttributionError("stripe_metadata");
        }
      }
    }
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
