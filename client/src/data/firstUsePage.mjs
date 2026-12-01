// One source for the /first-use-report title, description and crawler HTML, read by the
// React page and the route-shell catalog so the two cannot drift.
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
        <li><a href="https://samedaydesk.com/checkout?offer=agent_first_use_report">Order the report, 49 USD</a></li>
        <li><a href="https://github.com/VishAlgoDev/praman-desk/issues/1">The sample report, in public</a></li>
        <li><a href="https://samedaydesk.com/x402/seller-conformance">One-route seller report</a></li>
      </ul>
    `,
  ogImage: "/og/first-use-report.png",
});
