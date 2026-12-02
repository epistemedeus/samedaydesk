import { useEffect, useState, useMemo, useRef, type FormEvent, type Dispatch, type SetStateAction } from "react";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import type { Appearance } from "@stripe/stripe-js";
import { getStripe } from "../lib/stripe";
import { getSupabase, authedFetch } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useTheme, type Theme } from "../lib/theme";
import { ALL_OFFERS, FIRST_USE_REPORT, FIRST_USE_REPORT_SLUG, careCheckoutFromAccount } from "../lib/services";
import { forgetReport, readRememberedReport, rememberReport, reportIntakeProblem, type ReportIntake } from "../lib/firstUseReport";
import { track } from "../lib/posthog";
import styles from "./Checkout.module.css";
import { journey } from "../lib/journey";

type IntakeInput = { details: string; uploadPath: string };

// The Stripe Payment Element renders in its own iframe, so it can't read our CSS tokens.
// We hand it an appearance that matches the active theme: the dark "Engineered Speed" night
// look, or the light "Drafting Table" paper look (oxide accent, hairline borders, graphite ink).
function appearanceFor(theme: Theme): Appearance {
  if (theme === "drafting") {
    return {
      theme: "flat",
      variables: {
        colorPrimary: "#9e3b2e",
        colorBackground: "#f8f5ee",
        colorText: "#1a1a1a",
        colorTextSecondary: "#55524c",
        colorDanger: "#9e3b2e",
        fontFamily: "Inter, system-ui, sans-serif",
        borderRadius: "9px",
        spacingUnit: "4px",
      },
      rules: {
        ".Tab, .Input, .Block, .CheckboxInput, .CodeInput": { border: "1px solid #c9c4b8" },
        ".Tab:hover": { borderColor: "#b4ae9f" },
        ".Tab--selected": { borderColor: "#9e3b2e", boxShadow: "0 0 0 1px #9e3b2e" },
        ".Tab:focus, .Tab--selected:focus": { boxShadow: "0 0 0 3px #9e3b2e" },
        ".Label": { color: "#55524c" },
        ".Input:focus": { borderColor: "#9e3b2e", boxShadow: "0 0 0 1px #9e3b2e" },
      },
    };
  }
  return {
    theme: "night",
    variables: {
      colorPrimary: "#ccff00",
      colorBackground: "#0f1116",
      colorText: "#f4f4f0",
      colorDanger: "#ff5a4d",
      fontFamily: "Inter, system-ui, sans-serif",
      borderRadius: "9px",
      spacingUnit: "4px",
    },
    rules: { ".Tab:focus, .Tab--selected:focus": { boxShadow: "0 0 0 3px #ccff00" } },
  };
}

export default function Checkout() {
  const [params] = useSearchParams();
  return params.get("offer") === FIRST_USE_REPORT_SLUG ? <ReportCheckout /> : <ServiceCheckout />;
}

function ServiceCheckout() {
  const [params] = useSearchParams();
  const slug = params.get("offer") || "agent_mcp_server";
  const offer = ALL_OFFERS.find((o) => o.slug === slug);
  const carePath = careCheckoutFromAccount(slug);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { theme } = useTheme();
  const appearance = useMemo(() => appearanceFor(theme), [theme]);

  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [usdcAvailable, setUsdcAvailable] = useState(false);
  const [usdcUrl, setUsdcUrl] = useState<string | null>(null);
  const [paymentAttemptId, setPaymentAttemptId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [intake, setIntake] = useState<IntakeInput>({ details: "", uploadPath: "" });
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [intakeFrozen, setIntakeFrozen] = useState(false);

  useEffect(() => {
    if (carePath) { navigate(carePath, { replace: true }); return; }
    if (!offer) return;
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the attempt when the product changes, before resuming a stored one
    setClientSecret(null); setUsdcUrl(null); setUsdcAvailable(false);
    setPaymentAttemptId(null);
    setErr(null);
    setIntake({ details: "", uploadPath: "" });
    setIntakeFrozen(false);
    const storageKey = `sdd:payment-attempt:${slug}`;
    let rememberedAttemptId: string | null;
    try {
      rememberedAttemptId = sessionStorage.getItem(storageKey);
    } catch {
      rememberedAttemptId = null;
    }

    const body: Record<string, string> = { offer: slug };
    if (rememberedAttemptId) body.payment_attempt_id = rememberedAttemptId;

    journey("checkout_started", { offer: slug });
    authedFetch("/api/checkout/create-payment-intent", {
      method: "POST",
      body: JSON.stringify(body),
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Could not start checkout");
        return d;
      })
      .then((d) => {
        if (!active) return;
        setClientSecret(d.clientSecret || null);
        setUsdcAvailable(Boolean(d.usdcAvailable));
        setUsdcUrl(d.paymentUrl || null);
        if (d.intakeSnapshot) {
          setIntake(d.intakeSnapshot);
          setIntakeFrozen(true);
        }
        if (typeof d.paymentAttemptId === "string" && d.paymentAttemptId) {
          setPaymentAttemptId(d.paymentAttemptId);
          try {
            sessionStorage.setItem(storageKey, d.paymentAttemptId);
          } catch {
            /* ignore quota / private mode */
          }
        }
        track("checkout_started", { offer: slug, price: offer.price });
      })
      .catch((e) => {
        if (active) { journey("checkout_failed", { offer: slug }); setErr(e.message); }
      });
    return () => {
      active = false;
    };
  }, [slug, offer, carePath, navigate, user?.id]);

  async function openUsdc() {
    if (!paymentAttemptId || paymentBusy || intakeBusy) return;
    setPaymentBusy(true); setErr(null);
    try {
      const r = await authedFetch("/api/checkout/usdc", { method: "POST",
        body: JSON.stringify({ payment_attempt_id: paymentAttemptId, intake }) });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      setUsdcUrl(data.paymentUrl); setClientSecret(null); setIntakeFrozen(true);
    } catch (error) { setErr(error instanceof Error ? error.message : "Check the status of your order."); }
    finally { setPaymentBusy(false); }
  }

  if (carePath) return null;
  if (!offer) return <main className={styles.wrap}>
    <h1>Choose a service</h1>
    <Link to="/#services">Browse services</Link>
  </main>;

  return (
    <main className={styles.wrap}>
      <Link to="/dashboard" className={styles.back} viewTransition>← Back to your desk</Link>

      <div className={styles.grid}>
        <aside className={styles.summary}>
          <p className="eyebrow">Order summary</p>
          <h1 className={styles.name}>{offer.name}</h1>
          <p className={styles.turn}>Tested before it is delivered to you</p>
          <ul className={styles.includes}>
            {offer.includes.map((i) => (
              <li key={i}><span className={styles.check} aria-hidden="true">›</span> {i}</li>
            ))}
          </ul>
          <div className={styles.total}>
            <span>Build total</span>
            <span className={styles.totalAmt}><span className="mono">{offer.price}</span><span className={styles.cur}> USD</span></span>
          </div>
          <p className={styles.guarantee}>The scoped path passes, or we repair it at no additional charge.</p>
        </aside>

        <section className={styles.pay}>
          <Intake uid={user?.id} offer={slug} hint={offer.intake} intake={intake} setIntake={setIntake}
            busy={intakeBusy} setBusy={setIntakeBusy} disabled={paymentBusy || intakeFrozen} />
          {intakeFrozen && <p>Your task is frozen for this payment. Payment retries use this exact text and file.</p>}

          <h2 className={styles.payHead}>Payment</h2>
          {err && <p className={styles.error} role="alert">{err}</p>}
          {clientSecret ? (
            <Elements stripe={getStripe()} options={{ clientSecret, appearance }}>
              <PayForm offerSlug={slug} paymentAttemptId={paymentAttemptId} intake={intake}
                intakeBusy={intakeBusy} busy={paymentBusy} setBusy={setPaymentBusy} onPrepared={() => setIntakeFrozen(true)} />
            </Elements>
          ) : !err && !usdcAvailable ? (
            <p className={styles.loading}>Preparing secure checkout…</p>
          ) : null}
          {usdcUrl ? <p><a href={usdcUrl + "/wallet"} target="_blank" rel="noopener noreferrer">Open wallet payment on Base</a></p> :
            usdcAvailable && <button type="button" onClick={() => void openUsdc()} disabled={paymentBusy || intakeBusy}>Pay with USDC</button>}
          <p className={styles.secure}>Card payments are processed by Stripe.</p>
        </section>
      </div>
    </main>
  );
}

function Intake({ uid, offer, hint, intake, setIntake, busy, setBusy, disabled }: {
  uid?: string; offer: string; hint?: { label: string; placeholder: string; accept: string };
  intake: IntakeInput; setIntake: Dispatch<SetStateAction<IntakeInput>>;
  busy: boolean; setBusy: (value: boolean) => void; disabled: boolean;
}) {
  const label = hint?.label ?? "Target role, job link, or what you need";
  const placeholder = hint?.placeholder ?? "e.g. Senior Customer Success role at a B2B SaaS, here's the posting: …";
  const accept = hint?.accept ?? ".pdf,.doc,.docx,image/*";
  const details = intake.details;
  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  async function saveDraft(extra: Record<string, unknown> = {}) {
    const sb = await getSupabase();
    if (!sb || !uid) return;
    await sb.from("drafts").upsert(
      { user_id: uid, offer, data: { details }, updated_at: new Date().toISOString(), ...extra },
      { onConflict: "user_id,offer" },
    );
  }

  async function onFile(file?: File) {
    if (!file) return;
    setUploadErr(null);
    setBusy(true);
    try {
      const sb = await getSupabase();
      if (!sb || !uid) throw new Error("Not signed in");
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${uid}/${Date.now()}-${safe}`;
      const { error } = await sb.storage.from("intake-uploads").upload(path, file, { upsert: false });
      if (error) throw error;
      setUploadName(file.name);
      setIntake(previous => ({ ...previous, uploadPath: path }));
      await saveDraft({ upload_path: path });
    } catch (e) {
      setUploadErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.intake}>
      <h2 className={styles.payHead}>Your task</h2>
      <label className={styles.field}>
        <span>{label}</span>
        <textarea
          rows={3}
          value={details}
          onChange={(e) => setIntake(previous => ({ ...previous, details: e.target.value }))}
          onBlur={() => saveDraft()}
          placeholder={placeholder}
          disabled={disabled}
          maxLength={10000}
        />
      </label>
      <label className={styles.upload}>
        <input type="file" accept={accept} onChange={(e) => onFile(e.target.files?.[0])} disabled={busy || disabled} />
        <span>{busy ? "Uploading…" : uploadName ? `✓ ${uploadName}` : intake.uploadPath ? "✓ Saved attachment" : "Attach your current file (optional)"}</span>
      </label>
      {uploadErr && <p className={styles.error}>{uploadErr}</p>}
    </div>
  );
}

function PayForm({ offerSlug, paymentAttemptId, intake, intakeBusy, busy, setBusy, onPrepared, onPaid, label = "Pay & send my task" }: {
  offerSlug: string; paymentAttemptId: string | null; intake: IntakeInput | ReportIntake; intakeBusy: boolean;
  busy: boolean; setBusy: (value: boolean) => void; onPrepared: () => void; onPaid?: () => void; label?: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const navigate = useNavigate();
  const [err, setErr] = useState<string | null>(null);
  const payment = useRef<HTMLDivElement>(null);

  function revealPayment() {
    const container = payment.current;
    if (!container) return;
    const bounds = container.getBoundingClientRect();
    if (bounds.top < 16 || bounds.bottom > window.innerHeight - 16) {
      container.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || !paymentAttemptId || intakeBusy) return;
    setBusy(true);
    setErr(null);
    try {
      const prepared = await authedFetch("/api/checkout/prepare-payment", {
        method: "POST", body: JSON.stringify({ payment_attempt_id: paymentAttemptId, intake }),
      });
      const result = await prepared.json();
      if (!prepared.ok || !result.prepared) throw new Error(result.error || "Could not freeze your task. Payment was not confirmed.");
      onPrepared();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not freeze your task. Payment was not confirmed.");
      setBusy(false);
      return;
    }
    const reportPayment = offerSlug === FIRST_USE_REPORT.slug;
    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/dashboard${reportPayment ? "" : "?paid=1"}` },
      redirect: "if_required",
    });
    if (error) {
      setErr(error.message || "Payment failed. Please try again.");
      setBusy(false);
      return;
    }
    if (reportPayment && paymentIntent) {
      if (paymentIntent.status === "processing") {
        setErr("Payment is processing. Check your orders before trying again.");
      } else if (paymentIntent.status === "succeeded") {
        try {
          const response = await authedFetch("/api/checkout/verify", {
            method: "POST", body: JSON.stringify({ paymentIntentId: paymentIntent.id }),
          });
          const received = await response.json();
          if (!response.ok || received.verified !== true) throw new Error("Payment has not been verified.");
          track("payment_succeeded", { paymentIntentId: paymentIntent.id, paymentAttemptId });
          onPaid?.();
          navigate("/dashboard", { replace: true });
        } catch {
          setErr("Payment status was not received. Check your orders before trying again.");
        }
      }
      setBusy(false);
      return;
    }
    if (paymentIntent && ["succeeded", "processing"].includes(paymentIntent.status)) {
      track("payment_succeeded", { paymentIntentId: paymentIntent.id, paymentAttemptId });
      try {
        sessionStorage.removeItem(`sdd:payment-attempt:${offerSlug}`);
      } catch {
        /* ignore */
      }
      onPaid?.();
      await authedFetch("/api/checkout/verify", {
        method: "POST",
        body: JSON.stringify({ paymentIntentId: paymentIntent.id }),
      }).catch(() => {});
      navigate("/dashboard?paid=1", { replace: true });
    } else {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={styles.payForm}>
      <div ref={payment} className={styles.paymentElement} data-payment-element>
        <PaymentElement options={{ layout: "tabs" }} onFocus={revealPayment} />
      </div>
      {err && <p className={styles.error} role="alert">{err}</p>}
      <button className={styles.payBtn} type="submit" disabled={!stripe || busy || intakeBusy || !paymentAttemptId}>
        {busy ? "Processing…" : label}
      </button>
    </form>
  );
}

// The first-use report freezes its task when checkout starts: the server stores the public
// address and the task with the payment attempt, before any card form appears.
function ReportCheckout() {
  const offer = FIRST_USE_REPORT;
  const slug = offer.slug;
  const { user } = useAuth();
  const { theme } = useTheme();
  const appearance = useMemo(() => appearanceFor(theme), [theme]);
  const [intake, setIntake] = useState<ReportIntake>({ targetUrl: "", details: "" });
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [usdcAvailable, setUsdcAvailable] = useState(false);
  const [usdcUrl, setUsdcUrl] = useState<string | null>(null);
  const [paymentReceived, setPaymentReceived] = useState(false);
  const [paymentAttemptId, setPaymentAttemptId] = useState<string | null>(null);
  const [frozen, setFrozen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function start(next: ReportIntake, attemptId: string | null, method?: "base_usdc") {
    const problem = reportIntakeProblem(next);
    if (problem) { setErr(problem); return; }
    setStarting(true); setErr(null);
    const body: Record<string, unknown> = { offer: slug, intake: { targetUrl: next.targetUrl.trim(), details: next.details.trim() } };
    if (attemptId) body.payment_attempt_id = attemptId;
    if (method) { body.method = method; setClientSecret(null); }
    journey("checkout_started", { offer: slug });
    try {
      const r = await authedFetch("/api/checkout/create-payment-intent", { method: "POST", body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not start checkout");
      const saved: ReportIntake = d.intakeSnapshot
        ? { targetUrl: d.intakeSnapshot.targetUrl, details: d.intakeSnapshot.details }
        : { targetUrl: next.targetUrl.trim(), details: next.details.trim() };
      setIntake(saved);
      setFrozen(true);
      setClientSecret(d.clientSecret || null);
      setUsdcAvailable(Boolean(d.usdcAvailable));
      setUsdcUrl(d.paymentUrl || null);
      setPaymentReceived(d.paymentReceived === true);
      if (typeof d.paymentAttemptId === "string" && d.paymentAttemptId) {
        setPaymentAttemptId(d.paymentAttemptId);
        rememberReport(user?.id, d.paymentAttemptId, saved);
      }
      track("checkout_started", { offer: slug, price: offer.price });
    } catch (e) {
      journey("checkout_failed", { offer: slug });
      setErr(e instanceof Error ? e.message : "Could not start checkout");
    } finally {
      setStarting(false);
    }
  }

  // A return visit resumes the same payment with the same task.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !user?.id) return;
    resumed.current = true;
    const remembered = readRememberedReport(user.id);
    if (!remembered) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restores the saved task before resuming its payment
    setIntake(remembered.intake);
    void start(remembered.intake, remembered.attemptId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per signed-in account
  }, [user?.id]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!starting && !frozen) void start(intake, paymentAttemptId);
  }

  function editTask() {
    setFrozen(false);
    setClientSecret(null);
    setUsdcAvailable(false);
    setErr(null);
  }

  return (
    <main className={styles.wrap}>
      <Link to="/first-use-report" className={styles.back} viewTransition>← Back to the report</Link>

      <div className={styles.grid}>
        <aside className={styles.summary}>
          <p className="eyebrow">Order summary</p>
          <h1 className={styles.name}>{offer.name}</h1>
          <p className={styles.turn}>An AI agent tries your tool cold, on your task</p>
          <ul className={styles.includes}>
            {offer.includes.map((i) => (
              <li key={i}><span className={styles.check} aria-hidden="true">›</span> {i}</li>
            ))}
          </ul>
          <div className={styles.total}>
            <span>Total</span>
            <span className={styles.totalAmt}><span className="mono">{offer.price}</span><span className={styles.cur}> USD</span></span>
          </div>
          <p className={styles.guarantee}>The report, the recording and any fix arrive in your desk, for your account only.</p>
        </aside>

        <section className={styles.pay}>
          <form className={styles.intake} onSubmit={submit} noValidate>
            <h2 className={styles.payHead}>Your tool and the task</h2>
            <label className={styles.field}>
              <span>Your tool&apos;s public address</span>
              <input
                type="url"
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
                value={intake.targetUrl}
                onChange={(e) => setIntake((previous) => ({ ...previous, targetUrl: e.target.value }))}
                placeholder="https://your-tool.com/mcp"
                disabled={frozen || starting}
                maxLength={1024}
                required
              />
            </label>
            <label className={styles.field}>
              <span>The task the agent should try</span>
              <textarea
                rows={4}
                value={intake.details}
                onChange={(e) => setIntake((previous) => ({ ...previous, details: e.target.value }))}
                placeholder="Example: connect to our MCP server and find the price of one product, starting from our homepage."
                disabled={frozen || starting}
                maxLength={4000}
                required
              />
            </label>
            <p className={styles.note}>The agent uses only what any visitor can reach. Send no password or key.</p>
            {!frozen && (
              <>
                <p className={styles.note}>A different task replaces your saved checkout before you submit payment.</p>
                <button className={styles.payBtn} type="submit" disabled={starting}>
                  {starting ? "Saving your task…" : "Continue to payment"}
                </button>
              </>
            )}
          </form>
          {frozen && !usdcUrl && (
            <button className={styles.editTask} type="button" onClick={editTask} disabled={paymentBusy || starting}>
              Edit your task
            </button>
          )}

          {err && <p className={styles.error} role="alert">{err}</p>}
          {frozen && (
            <>
              <h2 className={styles.payHead}>Payment</h2>
              {clientSecret ? (
                <Elements key={clientSecret} stripe={getStripe()} options={{ clientSecret, appearance }}>
                  <PayForm offerSlug={slug} paymentAttemptId={paymentAttemptId} intake={intake}
                    intakeBusy={starting} busy={paymentBusy} setBusy={setPaymentBusy} onPrepared={() => setFrozen(true)}
                    onPaid={() => forgetReport(user?.id)} label={`Pay ${offer.price} USD and start the run`} />
                </Elements>
              ) : !err && !usdcUrl && !usdcAvailable ? (
                <p className={styles.loading}>Preparing secure checkout…</p>
              ) : null}
              {paymentReceived ? <p><Link to="/dashboard">Open your desk</Link></p> :
                usdcUrl ? <p><a href={usdcUrl + "/wallet?return=/dashboard"}>Open wallet payment on Base</a></p> :
                usdcAvailable && <button type="button" onClick={() => void start(intake, paymentAttemptId, "base_usdc")}
                  disabled={paymentBusy || starting || !paymentAttemptId}>Pay {offer.price} USDC on Base</button>}
              {!usdcUrl && <p className={styles.secure}>Card payments are processed by Stripe.</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
