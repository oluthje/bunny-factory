// Test data for the hunt task's tests: a result as the structured pass returns it, and the evidence
// as uploaded. The team's labels are qa's (tasks/qa/fixtures.ts): hunt files under the same rules.
import type { Uploaded } from "../../src/evidence.ts";
import type { Defect, Flow, HuntResult } from "./result.ts";

export { passOutput, teamLabels } from "../qa/fixtures.ts";

export const flow = (over: Partial<Flow> = {}): Flow => ({
  name: "Quote with a 10% coupon, accepted and applied",
  class: "arithmetic",
  result: "passed",
  defect: null,
  blockedBy: null,
  evidence: [{ file: "coupon-invoice.png", note: "" }],
  knownAs: null,
  knownNote: "",
  ...over,
});

export const defect = (over: Partial<Defect> = {}): Defect => ({
  title: "Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade",
  summary: "Accepting a quote that upgrades a plan mid-period raises a first invoice $4.50 short of the quote's total, so the customer is undercharged.",
  tier: "Critical",
  area: "Quotes › Applying",
  steps: ["Given: account Acme on Pro monthly since 2026-12-01", "Create a quote upgrading Acme to Business from 2026-12-16", "Accept the quote in the portal"],
  expected: "The first invoice's total is the quote's amount due, $1,204.50.",
  source: { kind: "invariants", ref: "quote-first-invoice" },
  actual: "The first invoice's total is $1,200.00.",
  numbers: [
    { surface: "quote API amountDue", value: "$1,204.50" },
    { surface: "invoice PDF total", value: "$1,200.00" },
  ],
  evidence: [{ file: "quote.png", note: "" }, { file: "invoice.pdf", note: "total $1,200.00" }],
  where: ["api/components/quoting/operations/quotes/apply_changes.rb:88"],
  reproduced: "3/3",
  fastForward: false,
  agentNotes: "",
  knownAs: null,
  labels: ["Quoting", "API"],
  ...over,
});

export const result = (over: Partial<HuntResult> = {}): HuntResult => ({
  flows: [flow()],
  defects: [],
  nitpicks: [],
  openQuestions: [],
  needsHuman: [],
  ...over,
});

/** Every evidence file in a result, uploaded under its own name. */
export const uploaded = (...files: string[]): Record<string, Uploaded> => Object.fromEntries(files.map((f) => [f, { url: `https://uploads.linear.app/${f}`, name: f }]));
