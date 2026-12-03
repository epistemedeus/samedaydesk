import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { ACCOUNT_OFFERS, FIRST_USE_REPORT_SLUG, PAYMENT_LINKS, isClaimedCareOffer } from "../lib/services";
import { useAuth } from "../lib/auth";
import { getSupabase } from "../lib/supabase";
import styles from "./Care.module.css";
import { journey } from "../lib/journey";
import Nav from "../components/Nav";
import Footer from "../components/Footer";

type Receipt = {
  offer: string; title: string; state: string; receivedIntake: boolean; amountCents: number; currency?: "USD" | "USDC"; refundedCents?: number; invoiceUrl?: string; paymentUrl?: string; wallet?: string; paymentState?: string;
  subscription?: { cancelAtPeriodEnd: boolean; status: string };
};
const money = (cents: number, currency: "USD" | "USDC" = "USD") => `${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
const send = async (action: string, data: object, token?: string) => {
  const response = await fetch(`/api/care/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(data), signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error || "Please try the same request again."), { code: payload.code });
  return payload;
};
const redirect = (value: string, host: string) => {
  const url = new URL(value);
  if (url.origin !== `https://${host}`) throw new Error("We could not open that payment page.");
  window.location.assign(url.href);
};

// Reuse the pending purchase across tabs and retain older session-only checkout attempts.
async function pendingOrder(key: string) {
  const reserve = () => {
    const id = localStorage.getItem(key) || sessionStorage.getItem(key) || crypto.randomUUID();
    localStorage.setItem(key, id);
    sessionStorage.setItem(key, id);
    return id;
  };
  return navigator.locks ? navigator.locks.request(key, reserve) : reserve();
}
function clearOrder(key: string) {
  if (localStorage.getItem(key) === sessionStorage.getItem(key)) localStorage.removeItem(key);
  sessionStorage.removeItem(key);
}

// The buy page sits inside the site (header and footer); receipts keep the bare ticket.
function CareFrame({ title, children, site = false }: { title: string; children: React.ReactNode; site?: boolean }) {
  useEffect(() => {
    const stored = document.title;
    document.title = `${title} | SameDayDesk`;
    return () => { document.title = stored; };
  }, [title]);
  const ticket = <section className={styles.ticket} aria-labelledby="care-title">
    <h1 id="care-title">{title}</h1>
    {children}
  </section>;
  if (site) return <>
    <Nav />
    <main id="main" className={`${styles.shell} ${styles.inSite}`}>{ticket}</main>
    <Footer />
  </>;
  return <main className={styles.shell}>
    <Link className={styles.home} to="/">SameDayDesk</Link>
    {ticket}
  </main>;
}

export function BuyCare() {
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  const offer = ACCOUNT_OFFERS.find((item) => item.slug === query.get("offer") &&
    PAYMENT_LINKS[item.slug]?.startsWith("/care/buy?"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Invoice methods appear only when the server offers them for this monthly offer.
  const [methods, setMethods] = useState<string[]>(["card"]);
  const [invoiceEmail, setInvoiceEmail] = useState("");
  useEffect(() => {
    if (!offer) return;
    send("methods", { offer: offer.slug }).then((data) => Array.isArray(data.methods) && setMethods(data.methods)).catch(() => {});
  }, [offer]);
  const payByInvoice = async (method: string) => {
    if (!offer || busy) return;
    setBusy(true); setError("");
    journey("checkout_started", { offer: offer.slug });
    const storeKey = method === "base_usdc" ? `sds-care-order:${offer.slug}` : `sds-care-order:${offer.slug}:${method}`;
    try {
      const order = await pendingOrder(storeKey);
      const result = await send("checkout", { offer: offer.slug, order, method, email: invoiceEmail });
      const receipt = new URL(result.receipt);
      if (receipt.origin !== window.location.origin) throw new Error("We could not open your receipt.");
      window.location.assign(receipt.href);
    } catch (e) {
      journey("checkout_failed", { offer: offer.slug });
      setError(e instanceof Error ? e.message : "The invoice could not open.");
      setBusy(false);
    }
  };
  const buy = async () => {
    if (!offer || busy) return;
    setBusy(true); setError("");
    journey("checkout_started", { offer: offer.slug });
    const storeKey = `sds-care-order:${offer.slug}`;
    try {
      const order = await pendingOrder(storeKey);
      const result = await send("checkout", { offer: offer.slug, order });
      redirect(result.url, "checkout.stripe.com");
    } catch (e) {
      journey("checkout_failed", { offer: offer.slug });
      if (e instanceof Error && "code" in e && e.code === "checkout_expired") clearOrder(storeKey);
      setError(e instanceof Error ? e.message : "Checkout could not open.");
      setBusy(false);
    }
  };
  return <CareFrame site title={offer?.plain || "Choose a service"}>
    {offer ? <>
      <p>{offer.outcome}</p>
      <p><strong>{offer.price} USD</strong>{offer.per ? " each month" : " once"}</p>
      {offer.per && <p>Billed monthly. Cancel future renewals from your receipt.</p>}
      <dl className={styles.terms}>
        <dt>What you get</dt><dd>{offer.receive.join(". ")}.</dd>
        <dt>When</dt><dd>After payment, tell us what to build or check. Before we start, we write down what must work.</dd>
        <dt>The guarantee</dt><dd>If what we deliver does not do it, we fix it at no extra charge. If we cannot make it work, you get your money back.</dd>
      </dl>
      {query.get("left") === "1" && <p role="status">You left checkout. Continue there to finish.</p>}
      {error && <p role="alert">{error}</p>}
      <button type="button" className={styles.pay} disabled={busy} onClick={() => void buy()}>
        {busy ? "Opening checkout" : `Continue to pay ${offer.price} USD`}
      </button>
      {methods.includes("base_usdc") && <div className={`${styles.form} ${styles.alternate}`}>
        <label>Receipt email<input type="email" maxLength={254} value={invoiceEmail} onChange={event => setInvoiceEmail(event.target.value)} /></label>
        <button type="button" disabled={busy || !invoiceEmail} onClick={() => void payByInvoice("base_usdc")}>Pay with USDC</button>
      </div>}
      {methods.includes("bank_transfer") && <form className={`${styles.form} ${styles.alternate}`} onSubmit={(event) => event.preventDefault()}>
        <p>Or pay each month by invoice, by bank transfer (international wires accepted){methods.includes("stablecoin") ? " or in USDC" : ""}.</p>
        <label>Email for your invoice<input type="email" required maxLength={254} value={invoiceEmail}
          onChange={(event) => setInvoiceEmail(event.target.value)} /></label>
        {methods.includes("bank_transfer") && <button type="button" disabled={busy || !invoiceEmail}
          onClick={() => void payByInvoice("bank_transfer")}>Pay by bank transfer</button>}
        {methods.includes("stablecoin") && <button type="button" disabled={busy || !invoiceEmail}
          onClick={() => void payByInvoice("stablecoin")}>Pay in USDC</button>}
      </form>}
    </> : <Link to="/#services">See services</Link>}
  </CareFrame>;
}

export function CareReceipt({ mode }: { mode: "intake" | "cancel" }) {
  const { search } = useLocation();
  const { session, loading } = useAuth();
  const claimParam = mode === "intake" ? new URLSearchParams(search).get("claim") : null;
  const callbackOrder = claimParam && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(claimParam) ? claimParam : null;
  const [access] = useState(() => {
    const values = new URLSearchParams(window.location.hash.slice(1));
    const order = values.get("order"), key = values.get("key");
    const storeKey = `sds-care-receipt:${mode}`;
    if (order && key) {
      try { sessionStorage.setItem(storeKey, JSON.stringify({ order, key })); } catch { /* the initial visit still works */ }
      return { order, key };
    }
    try {
      const stored = JSON.parse(sessionStorage.getItem(storeKey) || "null");
      return (stored && (!callbackOrder || callbackOrder === stored.order) ? stored : null) || { order: null, key: null };
    }
    catch { return { order: null, key: null }; }
  });
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [claimEmail, setClaimEmail] = useState("");
  const [claimedBy, setClaimedBy] = useState<string | null>(null);
  const hasLink = Boolean(access.order && access.key);
  const order = callbackOrder || access.order;
  const guest = isClaimedCareOffer(receipt?.offer);
  const maySubmit = !guest || Boolean(session && claimedBy === session.user.id);
  async function run(action: string, extra = {}) {
    setBusy(true); setError("");
    try {
      const data = await send(action, { ...access, ...extra });
      if (action === "receipt") {
        journey("receipt_opened", { offer: data.offer, state: data.state });
        setReceipt(data);
        if (data.state === "paid") clearOrder(`sds-care-order:${data.offer}`);
      } else if (action === "intake") {
        journey("form_sent", { state: "intake" });
        setMessage("We received your workflow. Keep this receipt for your records.");
      } else if (data.canceled) setMessage("Your subscription will not renew.");
      else redirect(data.url, "billing.stripe.com");
    } catch (e) {
      if (action === "intake") journey("form_failed", { state: "intake" });
      setError(e instanceof Error ? e.message : "Please try again.");
    }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (new URLSearchParams(window.location.hash.slice(1)).has("key")) {
      window.history.replaceState(history.state, "", location.pathname + location.search);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the receipt once per mount from the capability link
    if (hasLink && mode === "intake") void run("receipt");
    // The capability is fixed for this mount. Never read it from query parameters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLink, mode]);

  async function claimOrder() {
    if (!session || !order) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const { receipt } = await send("claim", { order }, session.access_token);
      setClaimedBy(session.user.id);
      setReceipt(receipt);
      clearOrder(`sds-care-order:${receipt.offer}`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not link the order. Open your receipt to try again.");
    } finally { setBusy(false); }
  }

  useEffect(() => {
    // The customer requested this return through Supabase's PKCE email flow.
    // The return carries only the order ID. The server verifies the account.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- confirms the claimed receipt after the provider returns
    if (callbackOrder && !loading && session) void claimOrder();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- act once for this return and signed-in identity
  }, [callbackOrder, loading, session?.user.id]);

  async function sendClaimLink(event: FormEvent) {
    event.preventDefault();
    if (!order || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const sb = await getSupabase();
      if (!sb) throw new Error("Sign-in is unavailable");
      const returnUrl = new URL("/care/intake", window.location.origin);
      returnUrl.searchParams.set("claim", order);
      const { error } = await sb.auth.signInWithOtp({ email: claimEmail.trim(),
        options: { emailRedirectTo: returnUrl.href } });
      if (error) throw error;
      setMessage("Open the sign-in link we sent to your checkout email.");
    } catch {
      setError("Could not send the sign-in link. Please try again.");
    } finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const intake = Object.fromEntries(values);
    if (!guest) { void run("intake", { intake }); return; }
    if (!session || !maySubmit || busy) return;
    setBusy(true); setError("");
    try {
      await send("guest-intake", { order, intake }, session.access_token);
      journey("form_sent", { state: "intake" });
      setMessage("We received your brief. Keep this receipt for your records.");
    } catch (error) {
      journey("form_failed", { state: "intake" });
      setError(error instanceof Error ? error.message : "Please try again.");
    } finally { setBusy(false); }
  }
  return <CareFrame title={mode === "cancel" ? "Manage your subscription" : receipt?.title || "Your receipt"}>
    {!hasLink && (!callbackOrder || (!loading && !session)) && <p>Open the link from your receipt to continue.</p>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {mode === "cancel" && hasLink && !message && <button disabled={busy} onClick={() => void run("subscription")}>
      {busy ? "Opening Stripe" : "Manage renewal on Stripe"}
    </button>}
    {mode === "intake" && (hasLink || (callbackOrder && (loading || session))) && !receipt && !error && <p role="status">Opening your receipt</p>}
    {mode === "intake" && hasLink && (error || receipt?.state === "created") && <>
      {receipt?.state === "created" && <p role="status">Waiting for payment confirmation.</p>}
      {receipt?.state === "created" && receipt.paymentUrl && <p><a href={receipt.wallet || receipt.paymentUrl + "/wallet"} target="_blank" rel="noopener noreferrer">Open wallet payment on Base</a></p>}
      {receipt?.state === "created" && receipt.invoiceUrl && <p><a href={receipt.invoiceUrl}>Pay your invoice on Stripe</a></p>}
      <button disabled={busy} onClick={() => void run("receipt")}>Check payment status</button>
    </>}
    {receipt?.state === "expired" && <p>This checkout expired. No payment was confirmed.</p>}
    {receipt?.state === "refunded" && <p>Payment refunded.</p>}
    {receipt?.state === "review" && <p>We are reviewing this order. Reply to your receipt if you need help.</p>}
    {receipt?.state === "paid" && <>
      <p>Paid: {money(receipt.amountCents, receipt.currency)}{receipt.subscription ? " for the first month" : ""}.</p>
      {/* A refunded month keeps the subscription; the refund still shows here. */}
      {Boolean(receipt.refundedCents) && <p>Refunded: {money(receipt.refundedCents!, receipt.currency)}.</p>}
      {receipt.subscription?.cancelAtPeriodEnd && <p>Your subscription will not renew.</p>}
      {receipt.receivedIntake && <p role="status">{guest ? "We received your brief." : "We received your workflow."}</p>}
      {guest && !maySubmit && <>
        {session && <button type="button" disabled={busy} onClick={() => void claimOrder()}>Link this order to your account</button>}
        <form className={styles.form} onSubmit={sendClaimLink}>
          <label>Checkout email<input type="email" autoComplete="email" required maxLength={254}
            value={claimEmail} onChange={event => setClaimEmail(event.target.value)} /></label>
          <button disabled={busy} type="submit">Send a sign-in link</button>
        </form>
      </>}
      {maySubmit && !receipt.receivedIntake && !message && <form className={styles.form} onSubmit={submit}>
        {receipt.offer === FIRST_USE_REPORT_SLUG ? <>
          <label>Public HTTPS tool URL<input name="targetUrl" type="url" maxLength={1024} required /></label>
          <label>What task should the agent try?<textarea name="details" maxLength={4000} required /></label>
        </> : <>
          <label>Website, tool or workflow<input name="surface" maxLength={400} required /></label>
          <label>What should work?<textarea name="outcome" minLength={12} maxLength={1200} required /></label>
          <label>Release page, if you have one<input name="releaseChannel" maxLength={400} /></label>
        </>}
        <button disabled={busy} type="submit">{guest ? "Send your brief" : "Send your workflow"}</button>
      </form>}
    </>}
  </CareFrame>;
}
