import assert from "node:assert/strict";
import test from "node:test";

import { createOfferPaymentIntent } from "../lib/payment-attempt.js";
import { createMemoryPaymentAttemptStore } from "../lib/payment-attempt-store.js";

const offer = "agent_first_use_report";
const buyer = "q49-owner-qa";
const original = { targetUrl: "https://praman-desk.vercel.app/", details: "Check the document references." };
const revised = { ...original, details: "Check the invoice and ledger totals." };

function checkout(t) {
  const env = { SDS_PRIVATE_PREVIEW: "1", SDS_AGENT_FIRST_USE_REPORT: "1" };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
    process.env[name] = value;
  }

  const store = createMemoryPaymentAttemptStore();
  const intents = new Map();
  const creates = [];
  const cancels = [];
  const paymentIntents = {
    async create(params, { idempotencyKey }) {
      creates.push(idempotencyKey);
      for (const intent of intents.values()) {
        if (intent.key === idempotencyKey) return { ...intent };
      }
      const id = `pi_owner_qa_${intents.size + 1}`;
      const intent = {
        id, key: idempotencyKey, amount: params.amount, currency: params.currency,
        metadata: params.metadata, livemode: false, status: "requires_payment_method",
        amount_received: 0, amount_capturable: 0,
      };
      intents.set(id, intent);
      return { ...intent };
    },
    async retrieve(id) {
      assert.ok(intents.has(id));
      return { ...intents.get(id) };
    },
    async cancel(id) {
      cancels.push(id);
      const intent = intents.get(id);
      assert.equal(intent.status, "requires_payment_method");
      intent.status = "canceled";
      return { ...intent };
    },
  };
  const create = (intake, paymentAttemptId) => createOfferPaymentIntent({
    stripeClient: { paymentIntents }, store, uid: buyer, email: "buyer@example.test",
    offerSlug: offer, intake, paymentAttemptId,
  });
  return { create, store, intents, creates, cancels, provider: paymentIntents };
}

test("Q49 keeps the original attempt when provider readback is unavailable and replaces it after recovery", async t => {
  const { create, store, intents, creates, cancels, provider } = checkout(t);
  const first = await create(original);
  assert.equal(first.intent.amount, 4900);
  assert.equal(first.intent.currency, "usd");
  const saved = await store.getById(first.attemptId);
  const retrieve = provider.retrieve;
  provider.retrieve = async () => { throw new Error("owner QA unavailable readback"); };

  assert.equal((await create(revised, first.attemptId)).status, 503);
  assert.deepEqual(await store.getById(first.attemptId), saved);
  assert.equal(creates.length, 1);
  assert.deepEqual(cancels, []);

  provider.retrieve = retrieve;
  const same = await create(original, first.attemptId);
  assert.equal(same.attemptId, first.attemptId);
  assert.equal(same.intent.id, first.intent.id);
  // Model a lost buyer reply after the replacement committed, then retry the same edit.
  const unreceived = await create(revised, first.attemptId);
  const retry = await create(revised, first.attemptId);
  assert.equal(retry.attemptId, unreceived.attemptId);
  assert.equal(retry.intent.id, unreceived.intent.id);
  assert.notEqual(retry.attemptId, first.attemptId);
  assert.equal((await store.getById(first.attemptId)).status, "canceled");
  assert.deepEqual((await store.getById(first.attemptId)).intake_snapshot, saved.intake_snapshot);
  assert.equal(intents.get(first.intent.id).status, "canceled");
  assert.deepEqual(retry.intakeSnapshot, { ...revised, uploadPath: "" });
  assert.equal(creates.length, 2);
  assert.deepEqual(cancels, [first.intent.id]);
});

for (const payment of [
  { status: "processing" },
  { status: "requires_capture", amount_capturable: 4900 },
  { status: "succeeded", amount_received: 4900 },
]) {
  test(`Q49 preserves the original task for a ${payment.status} PaymentIntent`, async t => {
    const { create, store, intents, creates, cancels } = checkout(t);
    const first = await create(original);
    const saved = await store.getById(first.attemptId);
    Object.assign(intents.get(first.intent.id), payment);

    assert.equal((await create(revised)).status, 409);
    assert.equal((await create(revised, first.attemptId)).status, 409);
    assert.deepEqual(await store.getById(first.attemptId), saved);
    assert.equal(intents.get(first.intent.id).status, payment.status);
    assert.equal(creates.length, 1);
    assert.deepEqual(cancels, []);
  });
}
