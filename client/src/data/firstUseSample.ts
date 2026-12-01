// The sample on /first-use-report: one real run on a public tool, published in the open.
// Every line is taken from the public issue and the maintainer's own commits. Nothing here is a
// recording or a quote we wrote for them.
const REPO = "https://github.com/VishAlgoDev/praman-desk";
const ADOPTED_SHA = "69bbdc8842623b4e21ba30801f626f77cd9c3d67";

export const FIRST_USE_SAMPLE = {
  tool: "Praman Desk",
  toolKind: "an invoice reconciliation API and MCP server",
  toolUrl: "https://praman-desk.vercel.app/",
  task: "Reconcile an invoice against a ledger and report the difference.",
  ranOn: "November 9, 2026",
  fixedOn: "November 26, 2026",
  checkedOn: "December 1, 2026",
  stuck: {
    summary:
      "Adding the same reference number to the invoice and the ledger turned a 102,660 INR difference into a clean match. The agent was told the books balanced when they did not.",
    command: `curl -sS https://praman-desk.vercel.app/api/miner/invoice-reconcile \\
  -H 'Content-Type: application/json' \\
  --data '{"params":{"invoice":"Document reference 48291","ledger":"Receipt reference 48291"}}'`,
    before: `HTTP 200
"reconciled": true
"discrepancy": "0.00"`,
    after: `HTTP 200
"reconciled": null
"status": "insufficient_evidence"`,
  },
  findings: [
    "The reference number 48291 was read as the amount, because the tool took the last number in the text when no total was labeled.",
    "A result with no yes-or-no answer, or with the wrong amount (1.00 against a known 102,660.00), was still marked confirmed.",
    "The tolerance meant to be one cent let a 1,000 INR difference through.",
  ],
  fix: [
    "Three release checks, written for the maintainer: a reference number never changes the difference; text without amounts stays inconclusive; a missing answer or a wrong amount never confirms.",
    "The maintainer reproduced the cases, shipped the fix to the live API and added our exact cases to the project's own test suite.",
    "We ran the same calls again on the live API: both now give the right answer.",
  ],
  links: [
    { label: "The report, in public", href: `${REPO}/issues/1` },
    { label: "Our cases in their test suite", href: `${REPO}/blob/${ADOPTED_SHA}/scripts/test-endpoints-local.mjs#L371-L430` },
    { label: "The one-cent fix", href: `${REPO}/commit/be36645dcef20316d64c48f6e0bb0eef0f5e827f` },
  ],
} as const;
