import { AGENT_FIRST_USE_REPORT, CURRENCY, firstUseCheckoutEnabled, getOffer } from "../pricing.js";
import { CareError } from "./care-contract.js";
import { TOOLS } from "./mcp-tool-inventory.js";
import { wave4McpTools } from "./wave4-mcp-tools.js";
import { firstUseIntake, firstUseIntentMatches, intakeDigest, storedFirstUseIntake } from "./first-use-intake.js";
import { orderIdForPaymentIntent } from "./fulfill.js";
import { createOfferPaymentIntent } from "./payment-attempt.js";
import { paymentAttemptStoreDeps } from "./payment-attempt-store.js";

const offer = getOffer(AGENT_FIRST_USE_REPORT);
const origin = "https://samedaydesk.com";
const checkout = origin + "/api/checkout/create-payment-intent";
const paymentMethod = "base_usdc";
const conflict = () => new CareError(409, "Check this payment in your account before continuing.");

export function firstUseUsdcEnabled(env = process.env) {
  return firstUseCheckoutEnabled(env) && env.SDS_AGENT_FIRST_USE_REPORT_USDC === "1" &&
    env.SDS_ORDER_USDC === "1" && (env.ORDER_PAYMENTS_SDS_TOKEN?.length ?? 0) >= 32 &&
    Boolean(env.STRIPE_SECRET_KEY && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

export function firstUseUsdcOrderId(row) {
  if (row.offer !== AGENT_FIRST_USE_REPORT || row.amount !== offer.amount || row.currency !== CURRENCY ||
      !/^pi_[A-Za-z0-9_]{1,128}$/.test(row.stripe_payment_intent ?? "") ||
      row.upload_path || !storedFirstUseIntake(row)) throw conflict();
  return orderIdForPaymentIntent({ id: row.stripe_payment_intent });
}

function checkedIntake(input) {
  const intake = firstUseIntake(input);
  if (!intake) throw new CareError(400, "Provide a public HTTPS tool URL and a task.");
  return intake;
}

export function assertFirstUseUsdcScope(row, input) {
  const orderId = firstUseUsdcOrderId(row);
  if (row.intake_hash !== intakeDigest(checkedIntake(input))) throw conflict();
  return orderId;
}

// Stripe arbitrates card confirmation versus cancellation. Leave the row on
// card until cancellation is confirmed so an in-flight card can still fulfill.
export async function cancelFirstUseCard({ row, stripe, live }) {
  const id = row.stripe_payment_intent;
  const retrieve = () => stripe.paymentIntents.retrieve(id);
  const matches = intent => intent?.id === id && firstUseIntentMatches(intent, row, live);
  const unused = intent => intent.amount_received === 0 && intent.amount_capturable === 0;
  let intent = await retrieve();
  if (!matches(intent) || !unused(intent)) throw conflict();
  if (intent.status === "requires_payment_method" || intent.status === "requires_confirmation") {
    try {
      intent = await stripe.paymentIntents.cancel(id, {}, { idempotencyKey: "sds-method-switch/" + row.id });
    } catch {
      intent = await retrieve();
    }
  }
  if (!matches(intent) || !unused(intent) || intent.status !== "canceled") throw conflict();
}

export async function selectFirstUseUsdc({ row, intake, stripe, live, enabled, select }) {
  assertFirstUseUsdcScope(row, intake);
  if (row.checkout_rail === "usdc") return row;
  if (!enabled || row.checkout_rail !== "stripe" || row.status !== "open") throw conflict();
  await cancelFirstUseCard({ row, stripe, live });
  const selected = await select(row, { quotedAt: Date.now(), ...(!live && { test: true }) });
  if (selected?.checkout_rail !== "usdc") throw conflict();
  assertFirstUseUsdcScope(selected, intake);
  return selected;
}

// Reuse the verified account checkout. An explicit attempt ID only resolves itself.
export async function openFirstUseUsdc({
  stripe, rail, uid, email, input, paymentAttemptId,
  store = paymentAttemptStoreDeps.getStore(), createPayment = createOfferPaymentIntent,
}) {
  const intake = checkedIntake(input);
  let row = paymentAttemptId ? await store.getById(paymentAttemptId) :
    await store.findOpenByOffer({ userId: uid, offer: AGENT_FIRST_USE_REPORT });
  if (paymentAttemptId && (!row || row.user_id !== uid || row.offer !== AGENT_FIRST_USE_REPORT)) {
    throw new CareError(404, "Payment attempt not found.");
  }
  if (!row?.stripe_payment_intent) {
    const created = await createPayment({ stripeClient: stripe, uid, email, offerSlug: AGENT_FIRST_USE_REPORT,
      intake, paymentAttemptId, store });
    if (!created.ok) throw new CareError(created.status, created.error);
    row = await store.getById(created.attemptId);
  }
  if (!row) throw new CareError(503, "Check this payment in your account before continuing.");
  return paymentSelection({ row, rail, uid, intake });
}

export async function readFirstUseUsdc({
  rail, uid, input, paymentAttemptId, store = paymentAttemptStoreDeps.getStore(),
}) {
  const row = paymentAttemptId ? await store.getById(paymentAttemptId) :
    await store.findOpenByOffer({ userId: uid, offer: AGENT_FIRST_USE_REPORT });
  if (row?.checkout_rail !== "usdc" || row.user_id !== uid || row.offer !== AGENT_FIRST_USE_REPORT) return null;
  return paymentSelection({ row, rail, uid, intake: checkedIntake(input) });
}

async function paymentSelection({ row, rail, uid, intake }) {
  const orderId = assertFirstUseUsdcScope(row, intake);
  const { paymentUrl } = await rail.start({ uid, paymentAttemptId: row.id, intake, offer: AGENT_FIRST_USE_REPORT });
  return { rail: "usdc", paymentAttemptId: row.id, intakeSnapshot: intake,
    amount: offer.amount, label: offer.label, usdcAvailable: true, paymentUrl, orderId,
    paymentReceived: row.status === "succeeded" };
}

export const firstUsePaymentTool = {
  name: "get_first_use_report_checkout",
  description: "Get a report and recording of an AI agent trying your public tool on your task for the first time. Pay 49 USDC on Base. Get the checkout call to use from your verified SameDayDesk account.",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

export const firstUseAgentInstructions =
  "POST to " + checkout + " with your verified account access token and JSON containing offer " +
  JSON.stringify(AGENT_FIRST_USE_REPORT) + ", method " + JSON.stringify(paymentMethod) +
  ', and intake { "targetUrl": "<public HTTPS tool URL>", "details": "<task to try>" }. ' +
  "Save paymentAttemptId and paymentUrl. Get the x402 payment terms from paymentUrl. Pay 49 USDC on Base with the buyer's approval and read the same URL to recover an uncertain payment. Open your report and recording in your SameDayDesk account.";

export function firstUsePaymentInstructions() {
  return {
    page: origin + "/first-use-report",
    checkout: { url: checkout, method: "POST", auth: "verified-account", offer: AGENT_FIRST_USE_REPORT,
      paymentMethod, intakeFields: ["targetUrl", "details"], retryField: "payment_attempt_id" },
    payment: { network: "eip155:8453", asset: "USDC", amount: String(offer.amount * 10000), amountUnit: "atomic",
      method: "GET", urlField: "paymentUrl" },
    delivery: { method: "GET", urlTemplate: origin + "/api/checkout/orders/{orderId}/delivery", auth: "order-account" },
  };
}

export function mcpTools(env = process.env) {
  const tools = firstUseUsdcEnabled(env) ? [...TOOLS, firstUsePaymentTool] : [...TOOLS];
  return [...tools, ...wave4McpTools()];
}
