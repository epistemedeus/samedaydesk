import { useEffect, useState } from "react";
import {
  composeFirstUseRequest,
  firstUseRequestProblem,
} from "../data/firstUsePage.mjs";
import { track } from "../lib/posthog";
import { journey } from "../lib/journey";
import styles from "./TaskForm.module.css";

// "A harder problem? Tell us the task": an on-page form. The request is stored, confirmed here
// with its reference and by email, and answered with a written scope and a fixed price.
type State = { kind: "idle" } | { kind: "sending" } | { kind: "sent"; reference: string } | { kind: "error"; field: string };

const MESSAGES: Record<string, string> = {
  email: "Check the email address; the scope and price go there.",
  task: "Tell us a little more about the task (at least a sentence).",
  website: "That website address is too long.",
  server: "We could not take it just now. Please try again in a minute.",
};

const REPORT_MESSAGES: Record<string, string> = {
  email: "Check the email address; the reply goes there.",
  task: "Name the task and the result you expect.",
  website: "Use the public https:// address of your tool.",
  long: "Shorten the task or the expected result so the full request still fits.",
  server: "We could not take it just now. Please try again in a minute.",
};

export default function TaskForm({ report = false }: { report?: boolean }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [ready, setReady] = useState(!report);

  useEffect(() => {
    setReady(true);
  }, []);

  if (state.kind === "sent") {
    return (
      <div className={styles.sent} role="status">
        <p className={styles.sentHead}>{report ? "We have your request." : "We have your task."}</p>
        <p>
          {report
            ? <>We will reply by email. Your reference is <span className="mono">{state.reference}</span>.</>
            : <>A written scope and a fixed price are on their way to your inbox, with a link to pay when you are happy with it. Your reference is <span className="mono">{state.reference}</span>.</>}
        </p>
      </div>
    );
  }

  return (
    <form
      className={styles.form}
      method={report ? "post" : undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || state.kind === "sending") return;
        const data = Object.fromEntries(new FormData(e.currentTarget));
        let payload = data;
        if (report) {
          const problem = firstUseRequestProblem({
            url: String(data.website ?? ""),
            task: String(data.task ?? ""),
            expected: String(data.expected ?? ""),
          });
          if (problem) {
            setState({ kind: "error", field: problem });
            return;
          }
          payload = {
            email: data.email,
            website: String(data.website ?? "").trim(),
            task: composeFirstUseRequest({
              url: String(data.website ?? ""),
              task: String(data.task ?? ""),
              expected: String(data.expected ?? ""),
            }),
            company_fax: data.company_fax,
          };
        }
        setState({ kind: "sending" });
        try {
          const res = await fetch("/api/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
          const body = await res.json().catch(() => ({}));
          if (res.ok && body.reference) {
            track("task_request_sent", {});
            journey("form_sent", { state: "task" });
            setState({ kind: "sent", reference: body.reference });
          } else {
            journey("form_failed", { state: "task" });
            setState({ kind: "error", field: body?.error?.field || "server" });
          }
        } catch {
          journey("form_failed", { state: "task" });
          setState({ kind: "error", field: "server" });
        }
      }}
    >
      {report ? (
        <>
          <label className={styles.field}>
            <span>Public HTTPS URL</span>
            <input name="website" type="text" inputMode="url" autoComplete="url" required
              placeholder="https://tool.example/app" />
          </label>
          <label className={styles.field}>
            <span>The task</span>
            <textarea name="task" required minLength={10} rows={3}
              placeholder="Reconcile this invoice against the ledger." />
          </label>
          <label className={styles.field}>
            <span>The expected result</span>
            <textarea name="expected" required minLength={4} rows={2}
              placeholder="The agent reports the true difference, or says the evidence is insufficient." />
          </label>
        </>
      ) : (
        <label className={styles.field}>
          <span>What must work?</span>
          <textarea name="task" required minLength={10} maxLength={4000} rows={3}
            placeholder="Our booking system should take reservations from ChatGPT, and agents should pay per lookup." />
        </label>
      )}
      <div className={styles.row}>
        <label className={styles.field}>
          <span>Your email</span>
          <input name="email" type="email" required autoComplete="email" />
        </label>
        {!report && (
          <label className={styles.field}>
            <span>Your website <em>(optional)</em></span>
            <input name="website" type="text" inputMode="url" autoComplete="url" />
          </label>
        )}
      </div>
      <input className={styles.trap} name="company_fax" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <div className={styles.actions}>
        <button type="submit" className={styles.send} disabled={!ready || state.kind === "sending"}>
          {state.kind === "sending" ? "Sending…" : report ? "Send the request" : "Send the task"} <span aria-hidden="true">→</span>
        </button>
        <p className={styles.note}>
          {report
            ? "You get a reply by email. Nothing is charged on this page."
            : "You get a written scope and a fixed price by email. Nothing is charged before you accept it."}
        </p>
      </div>
      {state.kind === "error" && (
        <p className={styles.error} role="alert">
          {(report ? REPORT_MESSAGES : MESSAGES)[state.field] || (report ? REPORT_MESSAGES.server : MESSAGES.server)}
        </p>
      )}
    </form>
  );
}
