import { useEffect, useState } from "react";
import Nav from "../components/Nav";
import Footer from "../components/Footer";
import TaskForm from "../components/TaskForm";
import { FIRST_USE_SAMPLE as sample } from "../data/firstUseSample";
import {
  canOrderFirstUse,
  FIRST_USE_SHELL,
  REQUEST_ANCHOR,
} from "../data/firstUsePage.mjs";
import { FIRST_USE_REPORT, PAYMENT_LINKS } from "../lib/services";
import { track } from "../lib/posthog";
import base from "./SellerConformance.module.css";
import styles from "./FirstUseReport.module.css";

const BUY = PAYMENT_LINKS[FIRST_USE_REPORT.slug];
const PRICE = `${FIRST_USE_REPORT.price} USD`;

function useReportCheckout() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let request: AbortController | undefined;
    async function check() {
      request = new AbortController();
      const { signal } = request;
      try {
        const response = await fetch(`/api/checkout/offers/${FIRST_USE_REPORT.slug}`, {
          cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal,
        });
        const data = response.status === 200 ? await response.json() : null;
        if (!signal.aborted) setAvailable(canOrderFirstUse(response.status, data, FIRST_USE_REPORT));
      } catch {
        if (!signal.aborted) setAvailable(false);
      }
    }
    function hide() {
      request?.abort();
      setAvailable(false);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void check();
    }
    void check();
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      request?.abort();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  return available;
}

function ReportActions({ available, place }: { available: boolean; place: "hero" | "order" }) {
  return (
    <div className={base.actions}>
      {available ? (
        <a className={`${base.primary} ${styles.action}`} href={BUY} onClick={() => track("first_use_report_clicked", { place })}>
          Order the report · {PRICE}
        </a>
      ) : (
        <a className={`${base.primary} ${styles.action}`} href={`#${REQUEST_ANCHOR}`}>
          Request the 49 USD report
        </a>
      )}
      <a className={base.secondary} href="#sample">Read the free sample</a>
    </div>
  );
}

export default function FirstUseReport() {
  const available = useReportCheckout();
  useEffect(() => {
    const previous = document.title;
    // eslint-disable-next-line react-hooks/immutability -- the page sets its own document title and restores it on unmount
    document.title = FIRST_USE_SHELL.title;
    return () => { document.title = previous; };
  }, []);

  return (
    <>
      <Nav />
      <main id="main" className={base.wrap}>
        <header className={base.hero}>
          <p className="eyebrow">Agent first-use report · {PRICE}</p>
          <h1 className={base.h1}>
            Watch an AI agent use your tool <span className="lime">for the first time</span>
          </h1>
          <p className={base.lead}>
            An agent that has never seen your tool, API or MCP server tries one real task you
            choose. You get the recording, the exact step where it stuck, the fix and a short
            report. {PRICE}.
          </p>
          <ReportActions available={available} place="hero" />
        </header>

        <section id={REQUEST_ANCHOR} className={`${base.section} ${styles.request}`} aria-labelledby="request-title">
          <div className={base.sectionHead}>
            <p className="eyebrow">Request the report</p>
            <h2 id="request-title">One URL, one task, {PRICE}</h2>
          </div>
          <p className={styles.requestLead}>
            Send the public address, the task and the result you expect. The sample below is the
            written report from one real run.
          </p>
          <TaskForm report />
        </section>

        <section className={base.section} aria-labelledby="get-title">
          <div className={base.sectionHead}>
            <p className="eyebrow">What you get</p>
            <h2 id="get-title">Everything the agent saw, and what to change</h2>
          </div>
          <ul className={styles.receive}>
            {FIRST_USE_REPORT.receive.map((item, index) => (
              <li key={item}>
                <span className={styles.receiveNo} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>

        <section id="sample" className={`${base.section} ${styles.sample}`} aria-labelledby="sample-title">
          <div className={base.sectionHead}>
            <p className="eyebrow">A sample report</p>
            <h2 id="sample-title">{sample.tool}: the books balanced when they did not</h2>
          </div>

          <article className={styles.sheet}>
            <dl className={styles.sheetMeta}>
              <div><dt>Tool</dt><dd><a href={sample.toolUrl} target="_blank" rel="noopener noreferrer">{sample.tool}</a>: {sample.toolKind}</dd></div>
              <div><dt>Task</dt><dd>{sample.task}</dd></div>
              <div><dt>Run</dt><dd>{sample.ranOn}</dd></div>
              <div><dt>Fixed</dt><dd>{sample.fixedOn}, by the maintainer</dd></div>
            </dl>

            <h3 className={styles.sheetHead}>Where it stuck</h3>
            <p className={styles.sheetText}>{sample.stuck.summary}</p>
            <div className={styles.callBox}>
              <span className={styles.callLabel}>The call</span>
              <pre><code>{sample.stuck.command}</code></pre>
            </div>
            <div className={styles.pair}>
              <div className={styles.before}>
                <span className={styles.callLabel}>The reply, {sample.ranOn}</span>
                <pre><code>{sample.stuck.before}</code></pre>
              </div>
              <div className={styles.after}>
                <span className={styles.callHead}>
                  <span className={styles.callLabel}>The reply, {sample.checkedOn}</span>
                  <span className={styles.pass}>Fixed</span>
                </span>
                <pre><code>{sample.stuck.after}</code></pre>
              </div>
            </div>

            <div className={styles.columns}>
              <div>
                <h3 className={styles.sheetHead}>What we found</h3>
                <ol className={styles.list}>
                  {sample.findings.map((item) => <li key={item}>{item}</li>)}
                </ol>
              </div>
              <div>
                <h3 className={styles.sheetHead}>The fix</h3>
                <ol className={styles.list}>
                  {sample.fix.map((item) => <li key={item}>{item}</li>)}
                </ol>
              </div>
            </div>

            <p className={styles.sheetLinks}>
              {sample.links.map((link) => (
                <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>
              ))}
            </p>
          </article>
          <p className={styles.sampleNote}>
            This sample shows the written part. Your report also carries the recording of the run.
          </p>
        </section>

        <section className={base.section} aria-labelledby="how-title">
          <div className={base.sectionHead}>
            <p className="eyebrow">How it works</p>
            <h2 id="how-title">Four steps, three of them ours</h2>
          </div>
          <ol className={styles.steps}>
            <li><strong>You send the address and the task.</strong> The public address of your tool and one thing an agent should get done with it.</li>
            <li><strong>An outside agent starts cold.</strong> No setup, no hints: it finds its way the way your next user&apos;s agent will, and the run is recorded.</li>
            <li><strong>We find where it stuck, and why.</strong> Each problem with the exact request and reply, and the change that fixes it.</li>
            <li><strong>It arrives in your desk.</strong> The report, the recording and, when the run finds a bug in public code, the fix as a pull request.</li>
          </ol>
        </section>

        <section className={base.sellerOffer} aria-labelledby="order-title">
          <div>
            <p className="eyebrow">{available ? "Pay by card" : "First-use report"}</p>
            <h2 id="order-title">One run, one report, {PRICE}</h2>
            <p>
              {available
                ? "Your report, recording and any fix are delivered to your account only."
                : "Send the public URL, the task and the expected result. Nothing is charged on this page."}
            </p>
            <ReportActions available={available} place="order" />
          </div>
          <div className={base.offerCard}>
            <span>Technical details</span>
            <ul>
              <li>Works with an MCP server, a REST or OpenAPI API, or a web app at a public HTTPS address</li>
              <li>The agent starts from your public address alone, with no setup or hints</li>
              <li>Each problem comes with the exact request and reply, so it can be reproduced</li>
              <li>The PDF report is private to your account; its link is signed and short-lived</li>
            </ul>
            <p>
              Selling to AI agents with x402? The{" "}
              <a href="/x402/seller-conformance">one-route seller report</a> checks the payment terms
              your endpoint returns.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
