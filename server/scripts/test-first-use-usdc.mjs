import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import express from "express";
import { SignJWT } from "jose";
import pg from "pg";
import { startDisposablePg } from "./fixtures/disposable-pg.mjs";

const offer = "agent_first_use_report";
const intake = { targetUrl: "https://example.com/mcp", details: "Find the price of a public product." };
const buyer = randomUUID();
const other = randomUUID();
const storeKey = "local account store fixture";
const callbackToken = "local gateway callback fixture only";
const jwtKey = "local verified-account fixture key";
const name = value => {
  assert.match(value, /^[a-z_]+$/);
  return '"' + value + '"';
};
const keyOf = object => Object.keys(object).map(name).join(",");
const placeholders = (count, offset = 0) => Array.from({ length: count }, (_, at) => "$" + (at + offset + 1));
const migration = name => readFile(new URL("../../supabase/migrations/" + name, import.meta.url), "utf8");

async function listen(app, t) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

async function database(t) {
  const cluster = await startDisposablePg();
  const pool = new pg.Pool({ connectionString: cluster.url });
  t.after(async () => { await pool.end(); await cluster.stop(); });
  await pool.query("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key)");
  const initial = await migration("0001_init.sql");
  for (const table of ["profiles", "orders"]) {
    await pool.query(initial.match(new RegExp("create table if not exists public\\." + table + " \\([\\s\\S]*?\\n\\);"))[0]);
  }
  await pool.query("insert into auth.users(id) values($1),($2);", [buyer, other]);
  await pool.query("insert into public.profiles(id) values($1),($2);", [buyer, other]);
  for (const file of ["0004_repeat_purchase_attempts", "0011_task_requests", "0012_care_orders", "0013_task_quotes",
    "0014_commerce_journey", "0016_hosted_orders", "0019_care_order_rail", "0020_account_order_rail",
    "0021_task_quote_rail", "0022_hosted_order_rail", "0026_first_use_account_usdc"]) {
    await pool.query(await migration(file + ".sql"));
  }
  return pool;
}

async function supabaseFixture(pool, t) {
  const api = express();
  const artifacts = new Map();
  api.use(express.json(), express.raw({ type: "application/pdf" }));
  api.get("/auth/v1/.well-known/jwks.json", (_req, res) => res.json({ keys: [] }));
  api.use(["/rest/v1", "/storage/v1"], (req, res, next) =>
    req.get("apikey") === storeKey ? next() : res.sendStatus(403));
  api.post("/rest/v1/rpc/:method", async (req, res) => {
    const { method } = req.params;
    if (method === "record_journey_traffic") return res.json(null);
    if (!["account_usdc_transition", "account_usdc_delivery"].includes(method)) return res.sendStatus(404);
    const args = method === "account_usdc_transition" ? ["p_id", "p_revision", "p_next", "p_state"] : ["p_id", "p_key", "p_ack"];
    const { rows: [{ result }] } = await pool.query(
      "select public." + name(method) + "(" + placeholders(args.length) + ") as result", args.map(key => req.body[key]));
    res.json(result);
  });
  api.all("/rest/v1/:table", async (req, res) => {
    assert.ok(["payment_attempts", "orders", "profiles"].includes(req.params.table));
    const table = "public." + name(req.params.table);
    const query = Object.entries(req.query).filter(([, value]) => typeof value === "string" && value.startsWith("eq."));
    const filters = start => query.length ? " where " + query.map(([key], at) => name(key) + "=$" + (start + at + 1)).join(" and ") : "";
    const vals = query.map(([, value]) => value.slice(3));
    const body = req.body;
    let rows;
    try {
      if (req.method === "POST") {
        ({ rows } = await pool.query("insert into " + table + "(" + keyOf(body) + ") values (" + placeholders(Object.keys(body).length) + ") returning *", Object.values(body)));
      } else if (req.method === "PATCH") {
        const values = Object.values(body);
        const fields = Object.keys(body).map((key, at) => name(key) + "=$" + (at + 1));
        ({ rows } = await pool.query("update " + table + " set " + fields.join(",") + filters(values.length) + " returning *", [...values, ...vals]));
      } else {
        ({ rows } = await pool.query("select * from " + table + filters(0), vals));
      }
    } catch (error) {
      return res.status(error.code === "23505" ? 409 : 500).json({ code: error.code, message: "fixture database rejected request" });
    }
    res.json(req.get("accept")?.includes("vnd.pgrst.object") ? rows[0] ?? null : rows);
  });
  api.post(/^\/storage\/v1\/object\/sign\/intake-uploads\/(.+)$/, (req, res) => {
    assert.equal(req.body.expiresIn, 300);
    return artifacts.has(req.params[0]) ?
      res.json({ signedURL: "/object/sign/intake-uploads/" + req.params[0] + "?token=local-fixture" }) : res.sendStatus(404);
  });
  api.post(/^\/storage\/v1\/object\/intake-uploads\/(.+)$/, (req, res) => {
    if (artifacts.has(req.params[0])) return res.sendStatus(409);
    artifacts.set(req.params[0], req.body);
    return res.json({ Key: "intake-uploads/" + req.params[0] });
  });
  return listen(api, t);
}

async function merchantFixture(site, t) {
  const source = process.env.SDS_MERCHANT_TEST_SOURCE;
  assert.ok(source, "Set SDS_MERCHANT_TEST_SOURCE to the pinned checkout with npm ci completed.");
  const at = path => pathToFileURL(resolve(source, path)).href;
  const wireValue = "0x" + "00".repeat(65);
  const payer = "0x1111111111111111111111111111111111111111";
  // Keep the real credential binding and payment wire. Replace only cryptographic
  // wallet recovery because the fixture has no key and cannot authorize a debit.
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier !== "viem" || !context.parentURL?.endsWith("/mppx/dist/evm/server/Charge.js")) {
        return next(specifier, context);
      }
      const viem = next(specifier, context).url;
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(
        "export {getAddress} from " + JSON.stringify(viem) + "; export async function recoverTypedDataAddress({signature,message}) {" +
        "if(signature !== " + JSON.stringify(wireValue) + ") throw Error('unexpected fixture credential'); return message.from; }") };
    },
  });
  t.after(() => hooks.deregister());
  const [{ mountOrderPayments }, { payOrder }, { BASE_USDC }, viem, wire] = await Promise.all([
    import(at("order-payments/http.mjs")), import(at("order-payments/agent.mjs")),
    import(at("settlement-proof.mjs")), import(at("node_modules/viem/_esm/index.js")),
    import(at("node_modules/@x402/core/dist/esm/http/index.mjs")),
  ]);
  const merchant = "0x8904dF3DE6DFEe6a7C8cc38619d2f17806213Cee";
  const use = viem.parseAbiItem("event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)");
  const transfer = viem.parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
  let height = 100n;
  const blocks = new Map(), receipts = new Map();
  const block = number => {
    if (!blocks.has(number)) blocks.set(number, { number, hash: "0x" + number.toString(16).padStart(64, "0"), timestamp: BigInt(Math.floor(Date.now() / 1000)) });
    return blocks.get(number);
  };
  const client = {
    getChainId: async () => 8453,
    getBlock: async ({ blockNumber }) => block(blockNumber ?? height),
    getTransactionReceipt: async ({ hash }) => receipts.get(hash),
    getLogs: async ({ fromBlock, toBlock, args }) => [...receipts.values()]
      .filter(receipt => receipt.blockNumber >= fromBlock && receipt.blockNumber <= toBlock && receipt.nonce === args.nonce)
      .map(receipt => receipt.logs[0]),
  };
  let verifies = 0, settles = 0, lost;
  const mine = ({ from, nonce, value }) => {
    const mined = block(++height);
    const transactionHash = "0x" + (height + 1000n).toString(16).padStart(64, "0");
    const log = (event, args, data, logIndex) => ({
      address: BASE_USDC, topics: viem.encodeEventTopics({ abi: [event], args }), data, logIndex,
      transactionHash, blockNumber: height, blockHash: mined.hash, removed: false,
    });
    const logs = [
      log(use, { authorizer: from, nonce }, "0x", 0),
      log(transfer, { from, to: merchant }, viem.encodeAbiParameters([{ type: "uint256" }], [BigInt(value)]), 1),
    ];
    receipts.set(transactionHash, { nonce, logs, transactionHash, blockNumber: height, blockHash: mined.hash, status: "success" });
    return transactionHash;
  };
  const gateway = express();
  mountOrderPayments(gateway, {
    merchant, network: "eip155:8453", client,
    env: { ORDER_PAYMENTS_SDS_TOKEN: callbackToken, MPP_SECRET_KEY: "local merchant challenge key fixture" },
    fetchImpl: (url, init) => {
      assert.equal(url.origin, "https://samedaydesk.com");
      return fetch(site + url.pathname, init);
    },
    facilitator: {
      async verify() { verifies++; return { isValid: true }; },
      async settle({ payload: { authorization } }) {
        settles++;
        if (settles === 1) { lost = authorization; throw Error("fixture lost settlement response"); }
        return { success: true, network: "eip155:8453", transaction: mine(authorization) };
      },
    },
  });
  const endpoint = await listen(gateway, t);
  let retry, wireCalls = 0;
  const transport = async request => {
    const url = new URL(request.url);
    assert.equal(url.origin, "https://agents.samedaydesk.com");
    const header = request.headers.get("payment-signature");
    if (header) { retry = request.clone(); wireCalls++; }
    const result = await fetch(endpoint + url.pathname + url.search, { headers: request.headers, redirect: "error" });
    if (result.status === 402 && !header) {
      const terms = wire.decodePaymentRequiredHeader(result.headers.get("payment-required"));
      assert.equal(terms.resource.url, url.href);
      assert.equal(terms.accepts.length, 1);
      assert.equal(terms.accepts[0].asset.toLowerCase(), BASE_USDC.toLowerCase());
      assert.ok(terms.extensions.mppx);
      assert.ok(result.headers.get("www-authenticate"));
    }
    // The loopback transport maps the canonical origin to a test listener.
    return new Response(result.body, { status: result.status, headers: result.headers });
  };
  return {
    pay: (resource, amount) => payOrder({ resource, amount, account: { address: payer, signTypedData: async () => wireValue }, fetchImpl: transport }),
    read: resource => transport(new Request(resource)),
    replay: () => transport(retry.clone()),
    recover: () => { assert.ok(lost); return mine(lost); },
    counts: () => ({ verifies, settles, wireCalls }),
    receipt: response => wire.decodePaymentResponseHeader(response.headers.get("payment-response")),
  };
}

test("the configured SDS consumer settles the 49 USDC report and existing 490 USDC repair with one order each", async t => {
  const pool = await database(t);
  Object.assign(process.env, {
    SUPABASE_URL: await supabaseFixture(pool, t), SUPABASE_SERVICE_ROLE_KEY: storeKey, SUPABASE_JWT_SECRET: jwtKey,
    STRIPE_SECRET_KEY: "sk_test_fixture_no_provider", SDS_PRIVATE_PREVIEW: "1",
    SDS_AGENT_FIRST_USE_REPORT: "1", SDS_ORDER_USDC: "1", ORDER_PAYMENTS_SDS_TOKEN: callbackToken,
  });
  delete process.env.RESEND_API_KEY;
  delete process.env.SDS_AGENT_FIRST_USE_REPORT_USDC;
  const [{ createSdsApp }, { stripe }, { createCareService }, { createCareStore }, { sellerRepairFindingIds },
    { orderIdForPaymentIntent, fulfillFromIntent }, { deliverFirstUseReport, firstUseWorkQueue }] = await Promise.all([
    import("../app.js"), import("../lib/stripe.js"), import("../lib/care-service.js"), import("../lib/care-store.js"), import("../lib/pulse.js"),
    import("../lib/fulfill.js"), import("../lib/first-use-delivery.js"),
  ]);
  const intents = new Map();
  let cancels = 0;
  stripe.paymentIntents.create = async params => {
    const id = "pi_first_use_" + (intents.size + 1);
    const row = { ...params, id, livemode: false, client_secret: "fixture_only", status: "requires_payment_method", amount_received: 0, amount_capturable: 0 };
    intents.set(id, row);
    return { ...row };
  };
  stripe.paymentIntents.retrieve = async id => ({ ...intents.get(id) });
  stripe.paymentIntents.cancel = async (id, _parameters, { idempotencyKey }) => {
    const row = intents.get(id);
    assert.equal(idempotencyKey, "sds-method-switch/" + row.metadata.payment_attempt_id);
    cancels++;
    row.status = "canceled";
    throw Error("fixture lost Stripe cancel response");
  };

  const care = createCareService({ store: createCareStore(pool, "public"), stripe, orderPayments: true,
    secret: "local fixture repair access secret", origin: "https://samedaydesk.com", live: false });
  const site = await listen(createSdsApp({ care }), t);
  const gateway = await merchantFixture(site, t);
  const auth = (uid, verified) => new SignJWT({ email: "fixture@example.test", email_verified: verified })
    .setSubject(uid).setExpirationTime("5m").setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(jwtKey));
  const buyerToken = await auth(buyer, true), otherToken = await auth(other, true), unverified = await auth(buyer, false);
  const api = (path, { body, token = buyerToken } = {}) => fetch(site + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token && { authorization: "Bearer " + token }), ...(body && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const mcp = async (method, params) => (await (await api("/mcp", {
    token: null, body: { jsonrpc: "2.0", id: 1, method, params },
  })).json());
  const firstUseTool = "get_first_use_report_checkout";
  assert.equal((await mcp("tools/list")).result.tools.some(tool => tool.name === firstUseTool), false);
  const createPath = "/api/checkout/create-payment-intent";
  const walletPath = "/api/checkout/usdc";
  const card = await (await api(createPath, { body: { offer, intake } })).json();
  assert.equal(card.amount, 4900);
  assert.equal(card.usdcAvailable, false);
  assert.deepEqual((await (await api("/api/checkout/offers/" + offer)).json()).methods, ["card"]);
  assert.equal((await api(createPath, { body: { offer, intake, method: "base_usdc" } })).status, 409);
  assert.equal(intents.size, 1);
  const stage = { payment_attempt_id: card.paymentAttemptId, intake };
  assert.equal((await api(walletPath, { body: stage })).status, 409);
  process.env.SDS_AGENT_FIRST_USE_REPORT_USDC = "1";
  assert.deepEqual((await (await api("/api/checkout/offers/" + offer)).json()).methods, ["card", "base_usdc"]);
  assert.equal((await mcp("tools/list")).result.tools.some(tool => tool.name === firstUseTool), true);
  const tool = (await mcp("tools/call", { name: firstUseTool, arguments: {} })).result;
  assert.equal(tool.structuredContent.checkout.url, "https://samedaydesk.com" + createPath);
  assert.equal(tool.structuredContent.checkout.paymentMethod, "base_usdc");
  assert.equal(tool.structuredContent.payment.amount, "49000000");
  assert.equal(intents.size, 1);

  assert.equal((await api(walletPath, { body: stage, token: unverified })).status, 403);
  assert.equal((await api(walletPath, { body: stage, token: otherToken })).status, 409);
  assert.equal((await api(walletPath, { body: { ...stage, intake: { ...intake, details: "Changed task" } } })).status, 409);
  intents.get(card.paymentIntentId).status = "processing";
  assert.equal((await api(walletPath, { body: stage })).status, 409);
  assert.equal((await pool.query("select checkout_rail from payment_attempts where id=$1", [card.paymentAttemptId])).rows[0].checkout_rail, "stripe");
  assert.equal(cancels, 0);
  intents.get(card.paymentIntentId).status = "requires_payment_method";

  const selected = await api(createPath, { body: { ...stage, offer, method: "base_usdc" } });
  assert.equal(selected.status, 200);
  const opened = await selected.json();
  assert.equal(opened.paymentAttemptId, card.paymentAttemptId);
  assert.equal(opened.paymentReceived, false);
  assert.equal(intents.size, 1);
  assert.equal(cancels, 1);
  assert.equal(opened.orderId, orderIdForPaymentIntent({ id: card.paymentIntentId }));
  assert.equal(opened.clientSecret, undefined);
  delete process.env.SDS_AGENT_FIRST_USE_REPORT_USDC;
  assert.equal((await (await api(walletPath, { body: stage })).json()).paymentUrl, opened.paymentUrl);
  const resumed = await (await api(createPath, { body: { ...stage, offer } })).json();
  assert.equal(resumed.paymentUrl, opened.paymentUrl);
  assert.equal(resumed.clientSecret, undefined);
  assert.equal(resumed.paymentReceived, false);
  assert.equal(cancels, 1);
  assert.equal((await gateway.read(opened.paymentUrl + "/wallet?return=/dashboard")).status, 200);

  await assert.rejects(gateway.pay(opened.paymentUrl, "490000000"), /order terms differ/);
  assert.deepEqual(gateway.counts(), { verifies: 0, settles: 0, wireCalls: 0 });
  const pending = await gateway.pay(opened.paymentUrl, "49000000");
  assert.equal(pending.status, 202);
  assert.equal(pending.headers.get("payment-response"), null);
  assert.equal((await pending.json()).state, "seen");
  assert.equal((await gateway.replay()).status, 202);
  assert.equal((await pool.query("select id from orders")).rowCount, 0);

  const transaction = gateway.recover();
  const paid = await gateway.read(opened.paymentUrl);
  assert.equal(paid.status, 200);
  assert.equal(gateway.receipt(paid).transaction, transaction);
  assert.equal((await paid.json()).amount, "49000000");
  assert.equal(gateway.receipt(await gateway.replay()).transaction, transaction);
  assert.equal(gateway.counts().settles, 1);
  const { rows: [row] } = await pool.query("select * from orders where id=$1", [opened.orderId]);
  assert.deepEqual(row.meta.intake, intake);
  assert.equal(row.status, "received");
  assert.equal(row.stripe_payment_intent, null);
  assert.equal(row.meta.test, true);
  assert.equal(row.meta.payment_method, "base_usdc");
  assert.equal(row.meta.payment_receipt.transaction, transaction);
  assert.equal((await pool.query("select id from orders where offer=$1", [offer])).rowCount, 1);
  await assert.rejects(fulfillFromIntent({ ...intents.get(card.paymentIntentId), status: "succeeded", amount_received: 4900 }),
    /stored account attempt/);

  const path = "/api/checkout/orders/" + opened.orderId + "/delivery";
  assert.equal((await api(path, { token: otherToken })).status, 404);
  assert.equal((await api(path, { token: "" })).status, 401);
  assert.equal((await (await api(path)).json()).delivery, null);
  const [work] = await firstUseWorkQueue();
  assert.equal(work.id, opened.orderId);
  assert.deepEqual(work.intake, intake);
  await deliverFirstUseReport({ id: opened.orderId, pdf: Buffer.from("%PDF-1.4\nfixture"),
    recordingUrl: "https://example.com/recording", recordingAccessConfirmed: true });
  const delivery = await api(path);
  assert.equal(delivery.headers.get("cache-control"), "no-store");
  assert.equal((await delivery.json()).delivery.reportUrlExpiresIn, 300);
  assert.equal((await api(path, { token: otherToken })).status, 404);

  const repairStart = await api("/api/checkout/seller-repair-session", {
    token: "", body: { order: randomUUID(), finding_id: sellerRepairFindingIds[0], email: "fixture@example.test", method: "base_usdc" },
  });
  assert.equal(repairStart.status, 200);
  const repair = await repairStart.json();
  await assert.rejects(gateway.pay(repair.paymentUrl, "49000000"), /order terms differ/);
  const repairPaid = await gateway.pay(repair.paymentUrl, "490000000");
  assert.equal(repairPaid.status, 200);
  assert.equal((await repairPaid.json()).amount, "490000000");
  assert.equal(gateway.receipt(repairPaid).transaction, gateway.receipt(await gateway.replay()).transaction);
  assert.equal(gateway.counts().settles, 2);
  const hosted = (await pool.query("select offer,amount_cents,state from hosted_orders where id=$1", [repair.order])).rows[0];
  assert.deepEqual(hosted, { offer: "seller_contract_repair", amount_cents: 49000, state: "received" });
  assert.equal((await pool.query("select id from orders")).rowCount, 1);
});
