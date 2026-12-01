// Account Payment Element and first-use orders reuse care's charge-before-receipt
// facts: a refund, dispute, or early fraud warning holds delivery.
import { providerId } from "./care-contract.js";
import { releaseRunOf } from "./release-run.js";
import { supabaseAdmin } from "./supabase-admin.js";
import { stripe } from "./stripe.js";
import { AGENT_FIRST_USE_REPORT } from "../pricing.js";
import { isDeepStrictEqual } from "node:util";

const HOLD_EVENTS = new Set(["charge.refunded", "charge.dispute.created", "radar.early_fraud_warning.created"]);

export function isAccountChargeHoldEvent(type) {
  return HOLD_EVENTS.has(type);
}

export function accountChargeHold(charge, eventType) {
  if (!charge) return null;
  const refunded = charge.refunded === true;
  const disputed = charge.disputed === true || eventType === "charge.dispute.created";
  const earlyFraud = eventType === "radar.early_fraud_warning.created";
  const amountRefunded = Number.isInteger(charge.amount_refunded) ? charge.amount_refunded : 0;
  if (!refunded && !disputed && amountRefunded <= 0 && !earlyFraud) return null;
  return {
    status: refunded ? "refunded" : "review",
    amountRefunded,
    total: refunded,
    disputed,
    earlyFraud,
  };
}

export async function readAccountChargeHold(intent, { stripeClient = stripe, live } = {}) {
  const chargeId = providerId(intent?.latest_charge, "ch");
  if (!chargeId) return null;
  if (!stripeClient?.charges?.retrieve) throw new Error("The current charge could not be read");
  const charge = await stripeClient.charges.retrieve(chargeId);
  if (charge?.id !== chargeId || charge.livemode !== live || providerId(charge.payment_intent, "pi") !== intent.id) {
    throw new Error("The account charge does not match the payment");
  }
  return accountChargeHold(charge);
}

export function mergeAccountChargeHolds(previous, current) {
  if (!previous || !current) return current || previous;
  const total = previous.total === true || current.total === true;
  return {
    status: total ? "refunded" : "review",
    amountRefunded: Math.max(previous.amountRefunded, current.amountRefunded),
    total,
    disputed: previous.disputed === true || current.disputed === true,
    earlyFraud: previous.earlyFraud === true || current.earlyFraud === true,
  };
}

export async function applyAccountOrderHold(sb, { paymentIntentId, hold }) {
  if (!hold || !providerId(paymentIntentId, "pi")) return { found: false };
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: existing, error } = await sb.from("orders")
      .select("id,status,meta").eq("stripe_payment_intent", paymentIntentId).maybeSingle();
    if (error) throw error;
    if (!existing) return { found: false };
    const chargeHold = mergeAccountChargeHolds(existing.meta?.charge_hold, hold);
    const status = ["delivered", "refunded"].includes(existing.status) ? existing.status : chargeHold.status;
    const result = { found: true, orderId: existing.id, status, alreadyDelivered: existing.status === "delivered" };
    if (status === existing.status && isDeepStrictEqual(chargeHold, existing.meta?.charge_hold)) return result;

    // Preserve any delivery or stronger hold that committed after the read.
    const update = sb.from("orders").update({ status, meta: { ...existing.meta, charge_hold: chargeHold } })
      .eq("id", existing.id).eq("stripe_payment_intent", paymentIntentId).eq("status", existing.status);
    const guarded = existing.meta == null ? update.is("meta", null) : update.eq("meta", JSON.stringify(existing.meta));
    const { data, error: updateError } = await guarded.select("id").maybeSingle();
    if (updateError) throw updateError;
    if (data) return result;
  }
  throw new Error("The account hold needs another delivery attempt");
}

export async function holdAccountOrderFromCharge(event, {
  stripeClient = stripe,
  sb,
  live,
  fulfillMissingFirstUse,
} = {}) {
  if (!isAccountChargeHoldEvent(event?.type)) return { found: false };
  const object = event.data?.object;
  const chargeId = event.type === "charge.refunded" ? providerId(object, "ch") : providerId(object?.charge, "ch");
  if (!chargeId) return { found: false };
  const charge = event.type === "charge.refunded" ? object : await stripeClient.charges.retrieve(chargeId);
  const run = releaseRunOf();
  if (charge?.id !== chargeId || charge.livemode !== live ||
      (run && charge.metadata?.release_run && charge.metadata.release_run !== run)) return { found: false };
  const paymentIntentId = providerId(charge.payment_intent, "pi");
  if (!paymentIntentId) return { found: false };
  const hold = accountChargeHold(charge, event.type);
  if (!hold) return { found: false };
  const result = await applyAccountOrderHold(sb ?? supabaseAdmin(), { paymentIntentId, hold });
  if (result.found || charge.metadata?.offer !== AGENT_FIRST_USE_REPORT) return result;

  // A signed early hold can precede the success webhook. Use the same order
  // identity and fulfillment validation so a hold never depends on event order.
  const intent = await stripeClient.paymentIntents.retrieve(paymentIntentId);
  if (intent?.id !== paymentIntentId || providerId(intent.latest_charge, "ch") !== chargeId) {
    throw new Error("The held charge does not match the current report payment");
  }
  return fulfillMissingFirstUse(intent, hold);
}
