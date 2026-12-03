import { isDeepStrictEqual } from "node:util";
import { accountChargeHold, applyAccountOrderHold, mergeAccountChargeHolds } from "./account-charge-hold.js";
import { careOfferClaimsAccount, CareError, providerId } from "./care-contract.js";
import { firstUseIntake } from "./first-use-intake.js";
import { orderIdForPaymentIntent } from "./fulfill.js";
import { supabaseAdmin } from "./supabase-admin.js";
import { AGENT_FIRST_USE_REPORT, CURRENCY, getOffer } from "../pricing.js";

export function careClaimEmail(value) {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : null;
}

function paymentMismatch() {
  return new CareError(409, "Payment details could not be matched.");
}

export async function receiveCareGuestPayment(stripe, order, session, heldCharge) {
  const paymentId = providerId(session.payment_intent, "pi");
  const customerId = providerId(session.customer, "cus");
  const email = careClaimEmail(session.customer_details?.email);
  if (!paymentId || !customerId || !email) throw paymentMismatch();
  const intent = await stripe.paymentIntents.retrieve(paymentId);
  const chargeId = providerId(intent?.latest_charge, "ch");
  if (intent?.id !== paymentId || intent.status !== "succeeded" || intent.livemode !== order.live_mode ||
      intent.amount !== order.amount_cents || intent.amount_received !== order.amount_cents ||
      intent.currency !== CURRENCY || providerId(intent.customer, "cus") !== customerId ||
      intent.metadata?.sds_care_order !== order.id || intent.metadata?.sds_care_integration !== order.integration_id ||
      !chargeId || (heldCharge && heldCharge.id !== chargeId)) throw paymentMismatch();
  const charge = await stripe.charges.retrieve(chargeId);
  if (charge?.id !== chargeId || charge.livemode !== order.live_mode || charge.paid !== true ||
      charge.amount !== order.amount_cents || charge.currency !== CURRENCY ||
      providerId(charge.payment_intent, "pi") !== paymentId || providerId(charge.customer, "cus") !== customerId) {
    throw paymentMismatch();
  }
  return { paymentId, customerId, email, hold: mergeAccountChargeHolds(accountChargeHold(charge), heldCharge?.hold) };
}

export async function verifiedCareGuest(req, getClient = supabaseAdmin) {
  const token = /^Bearer (\S+)$/i.exec(req.get("Authorization") || "")?.[1];
  if (!token) throw new CareError(401, "Open your sign-in link first.");
  // The auth provider's user record owns email confirmation. Profile metadata
  // and the email supplied to Checkout do not attest to the signed-in identity.
  const { data, error } = await getClient().auth.getUser(token);
  if (error) {
    if (!error.status || error.status >= 500) throw error;
    throw new CareError(401, "Open your sign-in link first.");
  }
  const user = data?.user;
  const email = careClaimEmail(user?.email);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(user?.id || "") || !user.email_confirmed_at || !email) {
    throw new CareError(403, "Confirm your email to link this order.");
  }
  return { uid: user.id, email };
}

const deliveryConflict = () => new CareError(409, "This order is already linked to a different account.");

export function createCareGuestAccounts(getClient = supabaseAdmin) {
  async function accountOrder(order, uid, { create = false } = {}) {
    if (!careOfferClaimsAccount(order.offer) || order.state !== "paid" || !providerId(order.payment_intent_id, "pi")) {
      throw new CareError(409, "Payment has not been confirmed for this order.");
    }
    const sb = getClient();
    const payment = order.payment_intent_id;
    const orderId = orderIdForPaymentIntent({ id: payment });
    const meta = { care_order_id: order.id, ...(!order.live_mode && { test: true }) };
    if (create) {
      // This is the existing account delivery row, keyed by the original paid
      // intent. Care remains the payment/receipt authority.
      const { error } = await sb.from("orders").upsert({
        id: orderId, user_id: uid, offer: order.offer, label: getOffer(order.offer).label,
        amount: order.amount_cents, currency: CURRENCY, status: "intake_required",
        stripe_payment_intent: payment, meta,
      }, { onConflict: "stripe_payment_intent", ignoreDuplicates: true });
      if (error) throw error;
    }
    const { data: row, error } = await sb.from("orders").select("id,user_id,offer,amount,currency,status,meta")
      .eq("stripe_payment_intent", payment).maybeSingle();
    if (error) throw error;
    if (!row || row.id !== orderId || row.user_id !== uid || row.offer !== order.offer ||
        row.amount !== order.amount_cents || row.currency !== CURRENCY || row.meta?.care_order_id !== order.id) {
      throw deliveryConflict();
    }
    return row;
  }

  return {
    claim: (order, uid) => accountOrder(order, uid, { create: true }),
    requireClaim: accountOrder,
    async submit(order, uid) {
      const row = await accountOrder(order, uid);
      const input = order.offer === AGENT_FIRST_USE_REPORT
        ? firstUseIntake(order.intake)
        : { details: order.intake?.outcome, surface: order.intake?.surface, releaseChannel: order.intake?.releaseChannel };
      if (!input?.details) throw new CareError(409, "The order brief has not been received.");
      // Only release the existing delivery queue after the paid brief. A refund
      // or an already-delivered report wins over a retry of this transition.
      if (row.status === "intake_required") {
        const { data, error } = await getClient().from("orders")
          .update({ status: "received", meta: { ...row.meta, intake: input } })
          .eq("id", row.id).eq("user_id", uid).eq("status", row.status).select("id").maybeSingle();
        if (error) throw error;
        if (data?.id === row.id) return;
      }
      const current = await accountOrder(order, uid);
      if (!["received", "delivered"].includes(current.status) || !isDeepStrictEqual(current.meta?.intake, input)) {
        throw new CareError(409, "Check this order before sending the brief again.");
      }
    },
    hold: (paymentIntentId, hold) => applyAccountOrderHold(getClient(), { paymentIntentId, hold }),
  };
}
