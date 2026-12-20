// One source for the /first-use-report title, description and crawler HTML, read by the
// React page and the route-shell catalog so the two cannot drift.
export const REQUEST_ANCHOR = "request";
export const REQUEST_PATH = "/first-use-report#request";
export const REQUEST_URL = "https://samedaydesk.com/first-use-report#request";
export const FALLBACK_PATH = "/#task";
export const FALLBACK_URL = "https://samedaydesk.com/#task";
export const FIRST_USE_TASK_LABEL = "Agent first-use report, 49 USD.";
export const FIRST_USE_URL_MAX = 300;
export const FIRST_USE_FIELD_MAX = 1700;
export const FIRST_USE_TASK_LIMIT = 4000;
export const TASK_GUIDE =
  "Send one public HTTPS URL, the task and the expected result.";

// Account checkout starts with card. USDC can be a second choice.
export function canOrderFirstUse(status, data, offer) {
  if (status !== 200 || data?.offer !== offer.slug || data.status !== "available" ||
      data.cents !== offer.price * 100 || data.currency !== "usd") return false;
  const { methods } = data;
  return Array.isArray(methods) && methods.includes("card") &&
    (methods.length === 1 || (methods.length === 2 && methods.includes("base_usdc")));
}

export function composeFirstUseRequest({ url = "", task = "", expected = "" } = {}) {
  return [
    FIRST_USE_TASK_LABEL,
    url.trim() ? `Public HTTPS URL: ${url.trim()}` : "",
    task.trim() ? `Task: ${task.trim()}` : "",
    expected.trim() ? `Expected result: ${expected.trim()}` : "",
  ].filter(Boolean).join("\n");
}

export function publicHttpsUrl(value) {
  const text = String(value ?? "").trim();
  if (!text || text.length > FIRST_USE_URL_MAX || /\s/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (!url.hostname.includes(".")) return null;
    return text;
  } catch {
    return null;
  }
}

export function firstUseRequestProblem({ url = "", task = "", expected = "" } = {}) {
  if (!publicHttpsUrl(url)) return "website";
  const taskText = String(task ?? "").trim();
  const expectedText = String(expected ?? "").trim();
  if (taskText.length < 10 || expectedText.length < 4) return "task";
  if (taskText.length > FIRST_USE_FIELD_MAX || expectedText.length > FIRST_USE_FIELD_MAX) return "long";
  if (composeFirstUseRequest({ url, task, expected }).length > FIRST_USE_TASK_LIMIT) return "long";
  return null;
}

export const FIRST_USE_SHELL = Object.freeze({
  path: "/first-use-report",
  title: "Agent first-use report: watch an AI agent use your tool | SameDayDesk",
  description:
    "An AI agent that has never seen your tool tries one real task. You get the recording, the step where it stuck, the fix and a short report. 49 USD.",
  crawlerHtml: `
      <h1>Watch an AI agent use your tool for the first time</h1>
      <p>
        An agent that has never seen your tool, API or MCP server tries one real task you choose.
        You get the recording, the exact step where it stuck, the fix and a short report. 49 USD.
      </p>
      <p>
        Sample: Praman Desk, an invoice reconciliation API. Adding the same reference number to an
        invoice and a ledger turned a 102,660 INR difference into a clean match. The maintainer
        fixed it and added our cases to the project's own tests.
      </p>
      <ul>
        <li><a href="${REQUEST_URL}">Request the 49 USD report</a>. ${TASK_GUIDE}</li>
        <li><a href="${FALLBACK_URL}">Send the same request from the homepage task form</a></li>
        <li><a href="https://github.com/VishAlgoDev/praman-desk/issues/1">Read the free Praman Desk sample</a></li>
        <li><a href="https://samedaydesk.com/x402/seller-conformance">One-route seller report</a></li>
      </ul>
    `,
  ogImage: "/og/first-use-report.png",
});
