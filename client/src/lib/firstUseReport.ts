// Browser twin of server/lib/first-use-intake.js: the same public-address rule, checked
// before checkout starts so the buyer sees the reason at the field. The server decides.
export type ReportIntake = { targetUrl: string; details: string };

export const REPORT_DETAILS_MAX_BYTES = 4000;

export function publicToolUrl(value: string): string | null {
  const text = value.trim();
  if (!text || text.length > 1024 || /[\s\u0000-\u001f\u007f]/u.test(text)) return null;
  try {
    const url = new URL(text);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.search ||
        /^[0-9.]+$/.test(host) || host.includes(":") || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) ||
        /\.(?:local|localhost|internal|test|invalid|example|onion)$/i.test(host)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function reportIntakeProblem(intake: ReportIntake): string | null {
  if (!publicToolUrl(intake.targetUrl)) {
    return "Use the public https:// address of your tool, without a password, port, ? or #.";
  }
  const details = intake.details.trim();
  if (!details) return "Name the task the agent should try.";
  if (new TextEncoder().encode(details).length > REPORT_DETAILS_MAX_BYTES) return "Keep the task under 4,000 characters.";
  return null;
}

// The task is frozen with the payment, so a return visit resumes the same one.
export const reportStorageKey = (uid: string | undefined) => `sdd:first-use-report:${uid ?? "anonymous"}`;

export function readRememberedReport(uid: string | undefined): { attemptId: string; intake: ReportIntake } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(reportStorageKey(uid)) ?? "null");
    if (typeof saved?.attemptId === "string" && typeof saved?.intake?.targetUrl === "string" &&
        typeof saved.intake.details === "string") {
      return { attemptId: saved.attemptId, intake: { targetUrl: saved.intake.targetUrl, details: saved.intake.details } };
    }
  } catch {
    /* private mode or a damaged entry: start fresh */
  }
  return null;
}

export function rememberReport(uid: string | undefined, attemptId: string, intake: ReportIntake) {
  try {
    localStorage.setItem(reportStorageKey(uid), JSON.stringify({ attemptId, intake }));
  } catch {
    /* ignore quota / private mode */
  }
}

export function forgetReport(uid: string | undefined) {
  try {
    localStorage.removeItem(reportStorageKey(uid));
  } catch {
    /* ignore */
  }
}
