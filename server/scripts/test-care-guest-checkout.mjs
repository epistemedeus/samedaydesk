import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import express from "express";
import pg from "pg";
import Stripe from "stripe";
import { careToken } from "../lib/care-contract.js";
import { createCareGuestAccounts, verifiedCareGuest } from "../lib/care-guest.js";
import { createCareService } from "../lib/care-service.js";
import { createCareStore } from "../lib/care-store.js";
import { firstUseWorkQueue } from "../lib/first-use-delivery.js";
import { createCareRouter } from "../routes/care.js";
import { createStripeWebhookRouter } from "../routes/stripe-webhook.js";
import { careEnrollment, careGuestUpgrade, careRailUpgrade } from "./care-enrollment.mjs";
import { startDisposablePg } from "./fixtures/disposable-pg.mjs";

const secret = "synthetic Care access fixture secret";
const signingSecret = "whsec_local_synthetic_guest";
const sdk = new Stripe("sk_test_local_synthetic_guest", { apiVersion: "2026-11-18.endive" });
const checkoutEmail = "guest@example.test";
const confirmed = "2026-12-03T20:00:00Z";
const report = "agent_first_use_report";
const job = "agent_workflow";
const offer = "agent_mcp_server";
const before = [
  ["agent_front_door", 24900], ["machine_payment_route", 49900],
  ["agent_storefront", 99900], ["keep_it_working", 10000],
];
const guest = [[job, 14900], [offer, 34900], [report, 4900]];
const taskBrief = { surface: "Existing workflow", outcome: "Record a completed synthetic order.", releaseChannel: "" };
const reportBrief = { targetUrl: "https://example.com/mcp", details: "Try a single read-only tool request." };

function fakeStripe() {
  const sessions = new Map(), attempts = new Map(), intents = new Map(), charges = new Map();
  const argsByOrder = new Map();
  let loseResponse = false;
  const stripe = {
    webhooks: sdk.webhooks,
    checkout: { sessions: {
      async create(args, options) {
        const order = args.client_reference_id;
        const key = options.idempotencyKey;
        assert.equal(key, "sameday-care/" + order);
        const found = attempts.get(key);
        if (found) {
          assert.deepEqual(argsByOrder.get(order), args);
          return structuredClone(found);
        }
        argsByOrder.set(order, structuredClone(args));
        const session = {
          id: "cs_test_" + (attempts.size + 1), object: "checkout.session", livemode: false,
          client_reference_id: order, metadata: args.metadata, currency: "usd", mode: args.mode,
          amount_total: args.line_items[0].price_data.unit_amount, status: "open", payment_status: "unpaid",
          customer: null, payment_intent: null, url: "https://checkout.stripe.com/c/pay/synthetic",
        };
        sessions.set(session.id, session);
        attempts.set(key, session);
        if (loseResponse) {
          loseResponse = false;
          throw new Error("Synthetic network loss after Checkout creation");
        }
        return structuredClone(session);
      },
      async retrieve(id) {
        assert.ok(sessions.has(id));
        return structuredClone(sessions.get(id));
      },
    } },
    paymentIntents: { async retrieve(id) {
      assert.ok(intents.has(id));
      return structuredClone(intents.get(id));
    } },
    charges: { async retrieve(id) {
      assert.ok(charges.has(id));
      return structuredClone(charges.get(id));
    } },
  };
  function pay(order) {
    const session = attempts.get("sameday-care/" + order);
    const serial = session.id;
    Object.assign(session, {
      status: "complete", payment_status: "paid", payment_intent: "pi_" + serial, customer: "cus_" + serial,
      customer_details: { email: "Guest@EXAMPLE.TEST" },
    });
    const intent = {
      id: session.payment_intent, object: "payment_intent", latest_charge: "ch_" + serial, status: "succeeded",
      livemode: false, customer: session.customer, amount: session.amount_total, amount_received: session.amount_total,
      currency: "usd", metadata: argsByOrder.get(order).payment_intent_data.metadata,
    };
    intents.set(intent.id, intent);
    const charge = {
      id: intent.latest_charge, livemode: false, paid: true, payment_intent: intent.id, customer: intent.customer,
      amount: intent.amount, currency: intent.currency, metadata: intent.metadata,
      amount_refunded: 0, refunded: false, disputed: false,
    };
    charges.set(charge.id, charge);
    return { session, intent, charge };
  }
  return { stripe, argsByOrder, attempts, pay, loseOnce: () => { loseResponse = true; } };
}

// Exercise the existing account tables and unique payment constraint with
// a small local stand-in for PostgREST's service-role query interface.
function fixtureAccounts(db, users) {
  let lostWrite = false;
  let authReads = 0;
  const client = {
    auth: { async getUser(token) {
      authReads++;
      const user = users.get(token);
      return user ? { data: { user } } : { error: { status: 401 } };
    } },
    from(table) {
      assert.equal(table, "orders");
      const fields = new Map();
      let patch = null;
      let columns = "*";
      const query = {
        eq(field, value) { fields.set(field, value); return query; },
        is(field, value) { return query.eq(field, value); },
        select(value) { columns = value; return query; },
        order() { return query; },
        limit() { return query; },
        update(value) { patch = value; return query; },
        async upsert(row, settings) {
          assert.deepEqual(settings, { onConflict: "stripe_payment_intent", ignoreDuplicates: true });
          await db.query(`insert into public.orders
            (id,user_id,offer,label,amount,currency,status,stripe_payment_intent,meta)
            values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(stripe_payment_intent) do nothing`,
          [row.id, row.user_id, row.offer, row.label, row.amount, row.currency, row.status, row.stripe_payment_intent, row.meta]);
          return { error: null };
        },
        async rows() {
          const args = patch ? [patch.status, patch.meta] : [];
          const predicates = [];
          for (const [field, value] of fields) {
            assert.ok(["id", "user_id", "stripe_payment_intent", "offer", "status", "meta", "amount", "currency"].includes(field));
            if (value === null) predicates.push(field + " is null");
            else predicates.push(field + "=$" + args.push(value));
          }
          assert.match(columns, /^[a-z_*,]+$/);
          const where = predicates.length ? " where " + predicates.join(" and ") : "";
          if (patch && lostWrite) {
            lostWrite = false;
            throw new Error("Synthetic delivery projection interrupted");
          }
          return (await db.query(patch
            ? "update public.orders set status=$1, meta=$2" + where + " returning " + columns
            : "select " + columns + " from public.orders" + where, args)).rows;
        },
        async maybeSingle() { return { data: (await query.rows())[0] ?? null }; },
        then(resolve, reject) { return query.rows().then(data => ({ data })).then(resolve, reject); },
      };
      return query;
    },
  };
  return { client, authReads: () => authReads, loseWriteOnce: () => { lostWrite = true; } };
}

test("guest Checkout on mounted Care and Stripe routes", { timeout: 60_000 }, async (t) => {
  assert.equal(process.env.STRIPE_WEBHOOK_SECRET, signingSecret);
  const cluster = await startDisposablePg();
  const schema = "sds_guest_fixture", role = "sds_guest_app";
  const db = new pg.Pool({ connectionString: cluster.url });
  const roleUrl = new URL(cluster.url);
  roleUrl.username = role;
  const store = createCareStore(new pg.Pool({ connectionString: roleUrl.href }), schema);
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await store.close();
    await db.end();
    await cluster.stop();
  });

  await db.query(`create role authenticated; create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;`);
  const initial = await readFile(new URL("../../supabase/migrations/0001_init.sql", import.meta.url), "utf8");
  await db.query(initial.slice(0, initial.indexOf("insert into storage.buckets")));
  await db.query(await readFile(new URL("../../supabase/migrations/0004_repeat_purchase_attempts.sql", import.meta.url), "utf8"));
  await db.query(careEnrollment(schema, role));
  // Model the already-enrolled old price constraint, then apply just the upgrade.
  await db.query(careRailUpgrade(schema));
  await assert.rejects(db.query(`insert into "${schema}".care_orders
    (id,offer,amount_cents,live_mode,checkout_expires_at,checkout_origin,integration_id)
    values ($1,$2,4900,false,now(),'https://samedaydesk.com','fixture')`, [randomUUID(), report]), { code: "23514" });
  await db.query(careGuestUpgrade(schema));
  await db.query(careGuestUpgrade(schema));

  const buyer = randomUUID(), other = randomUUID(), secondUid = randomUUID();
  for (const [uid, email] of [[buyer, checkoutEmail], [other, "other@example.test"], [secondUid, checkoutEmail]]) {
    await db.query("insert into auth.users(id,email) values ($1,$2)", [uid, email]);
  }
  const auth = fixtureAccounts(db, new Map([
    ["buyer", { id: buyer, email: checkoutEmail, email_confirmed_at: confirmed }],
    ["other", { id: other, email: "other@example.test", email_confirmed_at: confirmed }],
    ["different-uid", { id: secondUid, email: checkoutEmail, email_confirmed_at: confirmed }],
    ["unconfirmed", { id: buyer, email: checkoutEmail, user_metadata: { email_verified: true } }],
  ]));
  const processor = fakeStripe();
  const authUnavailable = createCareService({ store, stripe: processor.stripe, live: false, secret,
    origin: "https://samedaydesk.com", guestClaimAvailable: false });
  const blockedOrder = randomUUID();
  await assert.rejects(authUnavailable.start(job, blockedOrder), { status: 503 });
  assert.equal(await store.order(blockedOrder), null);
  assert.equal(processor.attempts.size, 0);
  const care = createCareService({
    store, stripe: processor.stripe, live: false, secret, origin: "https://samedaydesk.com", orderPayments: true,
    guestAccounts: createCareGuestAccounts(() => auth.client),
  });
  let fallbackCalls = 0;
  const fallback = async () => { fallbackCalls++; };
  let requestClock = Date.now();
  const app = express();
  app.use(["/api/stripe/webhook", "/no-care/webhook"], express.raw({ type: "application/json" }), (req, _res, next) => {
    req.rawBody = req.body;
    next();
  });
  app.use(express.json());
  app.use("/api/care", createCareRouter(care, () => requestClock, { verifyGuest: req => verifiedCareGuest(req, () => auth.client) }));
  const webhook = { stripeClient: processor.stripe, stripeConfigured: () => true, fulfill: fallback, holdAccountOrder: fallback };
  app.use("/api/stripe", createStripeWebhookRouter({ ...webhook, care }));
  app.use("/no-care", createStripeWebhookRouter(webhook));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  async function post(action, body, token) {
    const res = await fetch(origin + "/api/care/" + action, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...(token && { authorization: "Bearer " + token }) },
    });
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    return { status: res.status, body: await res.json() };
  }
  async function send(type, object, { eventId = randomUUID(), overrides, badSignature = false, noCare = false } = {}) {
    const payload = JSON.stringify({ id: "evt_" + eventId, type, livemode: false, data: { object }, ...overrides });
    const header = sdk.webhooks.generateTestHeaderString({ payload, secret: signingSecret });
    const res = await fetch(origin + (noCare ? "/no-care/webhook" : "/api/stripe/webhook"), {
      method: "POST", body: badSignature ? payload + " " : payload,
      headers: { "Content-Type": "application/json", "Stripe-Signature": header },
    });
    await res.json();
    return res.status;
  }
  const receipt = order => post("receipt", { order, key: careToken(secret, order, "intake") });
  const claim = (order, token) => post("claim", { order }, token);
  const brief = (order, intake, token) => post("guest-intake", { order, intake }, token);
  const open = (slug, id = randomUUID()) => post("checkout", { offer: slug, order: id });
  const careMail = async order => (await db.query(`select kind from "${schema}".care_mail where order_id=$1 order by kind`, [order])).rows.map(row => row.kind);
  const accountRow = async payment => (await db.query("select * from public.orders where stripe_payment_intent=$1", [payment])).rows[0];
  const paidOrderIds = new Map();
  const checkouts = new Map();

  await t.test("three exact guest prices, no pre-payment login or brief, and the four existing prices", async () => {
    for (const [slug, cents] of [...guest, ...before]) {
      const order = randomUUID();
      const result = await open(slug, order);
      const args = processor.argsByOrder.get(order);
      assert.deepEqual(result, { status: 200, body: { url: "https://checkout.stripe.com/c/pay/synthetic" } });
      assert.equal(args.line_items[0].price_data.unit_amount, cents);
      assert.equal(args.line_items[0].price_data.currency, "usd");
      assert.equal(args.mode, slug === "keep_it_working" ? "subscription" : "payment");
      assert.equal(args.customer_creation, guest.some(([id]) => slug === id) ? "always" : undefined);
      assert.equal(args.customer ?? args.customer_email, undefined);
      assert.equal(args.metadata.uid ?? args.metadata.email ?? args.metadata.intake, undefined);
      assert.equal((await store.order(order)).intake, null);
      assert.equal((await receipt(order)).body.state, "created");
      checkouts.set(slug, order);
    }
    assert.equal(auth.authReads(), 0);
    for (const [slug] of guest) assert.deepEqual((await post("methods", { offer: slug })).body.methods, ["card"]);
    for (const [slug] of before) assert.deepEqual((await post("methods", { offer: slug })).body.methods, ["card", "base_usdc"]);
    assert.equal((await post("checkout", { offer: job, order: randomUUID(), method: "base_usdc", email: checkoutEmail })).status, 400);
  });

  await t.test("lost Checkout response recovers a single original Stripe session and refuses changed offers", async () => {
    const order = randomUUID();
    processor.loseOnce();
    assert.equal((await open(job, order)).status, 503);
    const provider = processor.attempts.get("sameday-care/" + order);
    assert.ok(provider.id);
    assert.equal((await store.order(order)).session_id, null);
    assert.equal((await open(job, order)).status, 200);
    assert.equal((await open(job, order)).status, 200);
    assert.equal((await open(offer, order)).status, 409);
    assert.equal((await store.order(order)).session_id, provider.id);
    assert.equal(processor.attempts.size, guest.length + before.length + 1);
  });

  await t.test("signed but invalid authority cannot advance an order and an out-of-order valid replay recovers", async () => {
    const order = checkouts.get(job);
    const beforePayment = structuredClone(processor.attempts.get("sameday-care/" + order));
    const { session, intent } = processor.pay(order);
    assert.equal((await claim(order, "buyer")).status, 404);
    assert.equal(await send("checkout.session.completed", session, { badSignature: true }), 400);
    assert.equal(await send("checkout.session.completed", session, { noCare: true }), 503);
    assert.equal(await send("payment_intent.succeeded", intent), 200);
    assert.equal((await store.order(order)).state, "created");
    assert.deepEqual(await careMail(order), []);
    const mismatches = [
      [{ ...session, amount_total: 14901 }, {}],
      [{ ...session, currency: "eur" }, {}],
      [{ ...session, customer: "cus_other" }, {}],
      [{ ...session, payment_intent: "pi_other" }, {}],
      [{ ...session, id: "cs_test_another" }, {}],
      [{ ...session, livemode: true }, {}],
      [session, { livemode: true }],
      [session, { account: "acct_unrelated" }],
      [session, { context: "ctx_unrelated" }],
    ];
    for (const [value, overrides] of mismatches) {
      assert.equal(await send("checkout.session.completed", value, { overrides }), 500);
      assert.equal((await store.order(order)).state, "created");
    }
    for (const [key, value] of [["amount_received", 14899], ["currency", "eur"], ["customer", "cus_unrelated"], ["livemode", true]]) {
      const original = intent[key];
      intent[key] = value;
      assert.equal(await send("checkout.session.completed", session), 500);
      intent[key] = original;
      assert.equal((await store.order(order)).state, "created");
    }
    assert.equal(await send("checkout.session.async_payment_failed", beforePayment), 200);
    const eventId = randomUUID();
    assert.deepEqual(await Promise.all([
      send("checkout.session.completed", session, { eventId }),
      send("checkout.session.completed", session, { eventId }),
      send("checkout.session.completed", beforePayment),
    ]), [200, 200, 200]);
    assert.equal(await send("checkout.session.async_payment_failed", beforePayment), 200);
    const read = await receipt(order);
    assert.deepEqual(read.body, {
      offer: job, title: "Hand one job to AI", amountCents: 14900, currency: "USD",
      state: "paid", receivedIntake: false, refundedCents: 0,
    });
    const stored = await store.order(order);
    assert.equal(stored.payment_intent_id, intent.id);
    assert.equal(stored.customer_id, session.customer);
    assert.equal(stored.stripe_email, checkoutEmail);
    assert.deepEqual(await careMail(order), ["receipt"]);
    assert.equal(await accountRow(intent.id), undefined);
    paidOrderIds.set(job, intent.id);
  });

  await t.test("a provider-confirmed buyer claims exactly once and only a verified buyer can submit a brief", async () => {
    const order = checkouts.get(job), payment = paidOrderIds.get(job);
    assert.equal((await post("intake", { order, key: careToken(secret, order, "intake"), intake: taskBrief })).status, 403);
    assert.equal((await claim(order)).status, 401);
    assert.equal((await claim(order, "forged")).status, 401);
    assert.equal((await claim(order, "unconfirmed")).status, 403);
    assert.equal((await claim(order, "other")).status, 404);
    assert.equal((await brief(order, taskBrief, "buyer")).status, 409);
    const results = await Promise.all([claim(order, "buyer"), claim(order, "buyer")]);
    assert.deepEqual(results.map(r => r.status), [200, 200]);
    assert.equal(results[0].body.orderId, "order_" + payment);
    assert.equal(results[1].body.orderId, results[0].body.orderId);
    assert.equal((await accountRow(payment)).status, "intake_required");
    assert.equal((await claim(order, "different-uid")).status, 409);
    assert.equal((await accountRow(payment)).user_id, buyer);
    assert.equal((await brief(order, taskBrief, "other")).status, 404);
    assert.equal((await brief(order, taskBrief, "buyer")).status, 200);
    assert.equal((await brief(order, taskBrief, "buyer")).status, 200);
    assert.equal((await brief(order, { ...taskBrief, outcome: "Send a conflicting description." }, "buyer")).status, 409);
    assert.equal((await accountRow(payment)).status, "received");
    assert.deepEqual(await careMail(order), ["intake", "receipt"]);
    const conn = await db.connect();
    try {
      await conn.query("begin; set local role authenticated");
      await conn.query("select set_config('request.jwt.claim.sub',$1,true)", [other]);
      assert.equal((await conn.query("select id from public.orders")).rowCount, 0);
      await conn.query("select set_config('request.jwt.claim.sub',$1,true)", [buyer]);
      assert.equal((await conn.query("select id from public.orders")).rows[0].id, "order_" + payment);
      await assert.rejects(conn.query("update public.orders set user_id=$1", [other]), { code: "42501" });
    } finally {
      await conn.query("rollback");
      conn.release();
    }
  });

  await t.test("the 349 USD offer and 49 USD report settle and their existing delivery continuation recovers", async () => {
    for (const slug of [offer, report]) {
      const order = checkouts.get(slug);
      const { session, intent } = processor.pay(order);
      assert.equal(await send("checkout.session.completed", session), 200);
      assert.equal((await claim(order, "buyer")).status, 200);
      const input = slug === report ? reportBrief : taskBrief;
      if (slug === report) {
        assert.deepEqual(await firstUseWorkQueue({ sb: auth.client }), []);
        assert.equal((await brief(order, { ...input, targetUrl: "https://127.0.0.1/secret" }, "buyer")).status, 400);
      }
      auth.loseWriteOnce();
      assert.equal((await brief(order, input, "buyer")).status, 503);
      assert.ok((await store.order(order)).intake);
      assert.equal((await accountRow(intent.id)).status, "intake_required");
      assert.equal((await claim(order, "buyer")).body.receipt.receivedIntake, true);
      assert.equal((await accountRow(intent.id)).status, "received");
      assert.equal((await brief(order, input, "buyer")).status, 200);
      assert.deepEqual(await careMail(order), ["intake", "receipt"]);
      if (slug === report) {
        const next = await firstUseWorkQueue({ sb: auth.client });
        assert.equal(next.length, 1);
        assert.equal(next[0].id, "order_" + intent.id);
        assert.deepEqual((await accountRow(intent.id)).meta.intake, { ...reportBrief, uploadPath: "" });
      }
    }
  });

  await t.test("wrong customer cannot hold a guest order and authoritative refund holds stay closed", async () => {
    const order = checkouts.get(job);
    const { session, intent, charge } = processor.pay(order);
    const refund = { ...charge, amount_refunded: 14900, refunded: true };
    assert.equal(await send("charge.refunded", { ...refund, customer: "cus_wrong" }), 500);
    assert.equal(await send("charge.refunded", { ...refund, id: "ch_wrong" }), 500);
    assert.equal(await send("charge.refunded", refund, { overrides: { livemode: true } }), 500);
    assert.equal((await store.order(order)).state, "paid");
    Object.assign(charge, refund);
    assert.equal(await send("charge.refunded", refund), 200);
    assert.equal(await send("checkout.session.completed", session), 200);
    assert.equal((await receipt(order)).body.state, "refunded");
    assert.equal((await accountRow(intent.id)).status, "refunded");
    assert.equal((await brief(order, taskBrief, "buyer")).status, 404);
    assert.equal(fallbackCalls, 0);
  });

  await t.test("a refund received before payment confirmation produces no receipt or delivery task", async () => {
    requestClock += 60_000;
    const order = randomUUID();
    assert.equal((await open(report, order)).status, 200);
    const { session, intent, charge } = processor.pay(order);
    assert.equal(await send("charge.refunded", { ...charge, amount: 4901, refunded: true, amount_refunded: 4900 }), 500);
    assert.equal((await store.order(order)).state, "created");
    Object.assign(charge, { refunded: true, amount_refunded: 4900 });
    assert.equal(await send("charge.refunded", charge), 200);
    assert.equal(await send("checkout.session.completed", session), 200);
    assert.equal((await receipt(order)).body.state, "refunded");
    assert.deepEqual(await careMail(order), []);
    assert.equal(await accountRow(intent.id), undefined);
    assert.equal((await claim(order, "buyer")).status, 404);
    assert.equal(fallbackCalls, 0);
    assert.equal((await db.query("select count(*)::int as n from public.orders")).rows[0].n, 3);
  });
});
