import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { getSupabase, authedFetch } from "../lib/supabase";
import { CATEGORIES, FIRST_USE_REPORT_SLUG, PAYMENT_LINKS, careCheckoutFromAccount, isClaimedCareOffer } from "../lib/services";
import { authHandoff } from "../lib/authHandoff";
import styles from "./Dashboard.module.css";

type Me = { uid: string; email: string; emailVerified: boolean };
type Order = { id: string; offer?: string | null; label: string; amount: number; status: string; created_at: string };
type Delivery = { reportUrl: string; recordingUrl: string; fixPrUrl: string | null };

function recordingTarget(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.username || url.password || url.search || url.hash) return null;
    return url.origin === window.location.origin || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export default function Dashboard() {
  const { user, signOut } = useAuth();
  const [params] = useSearchParams();
  const justPaid = params.get("paid") === "1";
  const navigate = useNavigate();
  const resumeCheckout = authHandoff(params.toString()).next;
  useEffect(() => {
    if (resumeCheckout) navigate(resumeCheckout, { replace: true });
  }, [resumeCheckout, navigate]);
  const [me, setMe] = useState<Me | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [ordersError, setOrdersError] = useState(false);
  const loadOrders = useCallback(async () => {
    setOrders(null); setOrdersError(false);
    try {
      const sb = await getSupabase();
      if (!sb) throw new Error("Sign-in required");
      const { data, error } = await sb.from("orders").select("id,offer,label,amount,status,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      setOrders(data ?? []);
    } catch { setOrdersError(true); }
  }, []);

  useEffect(() => {
    authedFetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).then(setMe).catch(() => {});
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the account and orders once on mount
    void loadOrders();
  }, [loadOrders]);

  return (
    <main className={styles.wrap}>
      <header className={styles.top}>
        <Link to="/" className={styles.brand} viewTransition>
          <span className={styles.mark} aria-hidden="true">▸▸</span> SameDayDesk
        </Link>
        <button className={styles.signout} onClick={() => signOut()}>Sign out</button>
      </header>

      {justPaid && <div className={styles.banner}>Check payment and delivery in your orders below.</div>}

      <h1 className={styles.h1}>Your desk</h1>
      <p className={styles.sub}>
        Signed in as <span className="mono">{user?.email}</span>
        {me?.emailVerified && <span className={styles.ok}> · Email confirmed ✓</span>}
      </p>

      <section className={styles.card}>
        <h2 className={styles.cardHead}>Orders</h2>
        {ordersError ? <div role="alert"><p>Your orders could not open. Please try again.</p><button onClick={() => void loadOrders()}>Try again</button></div>
        : orders === null ? <p role="status">Opening your orders</p>
        : orders.length > 0 ? (
          <ul className={styles.orders}>
            {orders.map((o) => (
              <li key={o.id} className={styles.order}>
                <div>
                  <p className={styles.orderLabel}>{o.label}</p>
                  <p className={styles.orderMeta}>
                    <span className="mono">{(o.amount / 100).toFixed(0)} USD</span> · {new Date(o.created_at).toLocaleDateString()}
                  </p>
                </div>
                <span className={styles.status}>{o.status === "intake_required" ? "Paid · task intake needs review. Contact support before delivery." : o.status.replaceAll("_", " ")}</span>
                {o.offer === FIRST_USE_REPORT_SLUG && o.status === "delivered" && <ReportDelivery orderId={o.id} />}
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className={styles.empty}>No orders yet. Pick a service to send your first task.</p>
            <div className={styles.quick}>
              {CATEGORIES.flatMap((c) => c.offers).map((o) => (
                <Link key={o.slug} to={isClaimedCareOffer(o.slug) ? PAYMENT_LINKS[o.slug] : careCheckoutFromAccount(o.slug) || `/checkout?offer=${o.slug}`} className={styles.quickItem} viewTransition>
                  {o.name} <span className="mono lime">{o.price} USD</span>
                </Link>
              ))}
            </div>
          </>
        )}
      </section>
    </main>
  );
}

// The report link is signed for five minutes, so it is fetched when the buyer asks for it.
function ReportDelivery({ orderId }: { orderId: string }) {
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [recordingState, setRecordingState] = useState<"ready" | "opening" | "failed">("ready");
  const recording = recordingTarget(delivery?.recordingUrl);
  const protectedRecording = recording?.origin === window.location.origin;

  async function open() {
    setBusy(true); setFailed(false);
    try {
      const r = await authedFetch(`/api/checkout/orders/${encodeURIComponent(orderId)}/delivery`);
      const d = await r.json();
      if (!r.ok || !d.delivery?.reportUrl) throw new Error("not delivered");
      setDelivery({ reportUrl: d.delivery.reportUrl, recordingUrl: d.delivery.recordingUrl, fixPrUrl: d.delivery.fixPrUrl ?? null });
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  async function downloadRecording() {
    if (!recording || !protectedRecording) return;
    setRecordingState("opening");
    try {
      const response = await authedFetch(recording.pathname, { cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" });
      if (!response.ok) throw new Error("Recording unavailable");
      const localUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = localUrl;
      link.download = "recording";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(localUrl), 30_000);
      setRecordingState("ready");
    } catch {
      setRecordingState("failed");
    }
  }

  if (delivery) return (
    <p className={styles.delivery}>
      <a href={delivery.reportUrl} target="_blank" rel="noopener noreferrer">Report (PDF)</a>
      {protectedRecording ? (
        <button type="button" onClick={() => void downloadRecording()} disabled={recordingState === "opening"}>
          {recordingState === "opening" ? "Opening…" : "Recording"}
        </button>
      ) : recording && <a href={recording.href} target="_blank" rel="noopener noreferrer">Recording</a>}
      {recordingState === "failed" && <span role="alert">Your recording could not open. Please try again.</span>}
      {delivery.fixPrUrl && <a href={delivery.fixPrUrl} target="_blank" rel="noopener noreferrer">The fix</a>}
    </p>
  );
  return (
    <p className={styles.delivery}>
      <button type="button" onClick={() => void open()} disabled={busy}>{busy ? "Opening…" : "Open your report"}</button>
      {failed && <span role="alert">Your report could not open. Please try again.</span>}
    </p>
  );
}
