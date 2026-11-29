// Test data for the qa task's tests: a result as the structured pass returns it, Bug tickets, the
// team's labels, and Linear comments.
import type { BugTicket, TeamLabel, ThreadedComment } from "../../src/linear.ts";
import { linearComment } from "../../src/logic.ts";
import type { Defect, Flow, QaResult } from "./result.ts";

export const flow = (over: Partial<Flow> = {}): Flow => ({
  name: "Guest checkout, card",
  interface: "UI",
  result: "passed",
  defect: null,
  blockedBy: null,
  evidence: [{ file: "checkout.png", note: "" }],
  knownAs: null,
  knownItem: "",
  knownOutcome: null,
  knownNote: "",
  ...over,
});

export const defect = (over: Partial<Defect> = {}): Defect => ({
  title: "Refunding a paid invoice twice creates two credit notes",
  summary: "A double click on Refund refunds the invoice twice, so the customer gets back double what they paid.",
  severity: "High",
  area: "Invoices › Refunds",
  steps: ["Log in as the seeded admin, open invoice INV-0012 (paid)", "Click Refund, confirm; click Refund again before the modal closes"],
  expected: "one credit note, second click ignored",
  actual: "two credit notes for the full amount",
  evidence: [{ file: "double-refund.webm", note: "" }, { file: "refund_twice_spec.rb", note: "fails: expected 1, got 2" }],
  where: ["api/app/services/refund_invoice.rb:41"],
  reproduced: "3/3",
  agentNotes: "",
  knownAs: null,
  knownItem: "",
  labels: ["Payments", "UI"],
  ...over,
});

export const result = (over: Partial<QaResult> = {}): QaResult => ({ flows: [flow()], defects: [], suspects: [], ...over });

/** The pass's `claude --output-format json` output around a result. */
export const passOutput = (structured: unknown) => JSON.stringify({ subtype: "success", structured_output: structured });

let n = 0;
export const threaded = (body: string, over: Partial<ThreadedComment> = {}): ThreadedComment => {
  n++;
  return { id: `c${n}`, parentId: null, url: `https://linear.app/c${n}`, body, createdAt: `2026-11-2${n % 10}T10:00:00.000Z`, isMe: true, ...over };
};

export const factory = (text: string, tag?: string) => linearComment(text, "run-1", tag);

export const bug = (over: Partial<BugTicket> = {}): BugTicket => ({
  id: "id-77",
  identifier: "REC-77",
  title: "Refund button double-submits",
  url: "https://linear.app/bunnyinc/issue/REC-77",
  description: "**Steps**\n1. Refund twice",
  state: "open",
  completedAt: null,
  createdAt: "2026-11-20T10:00:00.000Z",
  ...over,
});

/** The team's labels as Linear gives them: groups with their rules, labels with what they mean. */
export const teamLabels: TeamLabel[] = [
  { name: "Area", description: "Which part of the product the change lands in. Every ticket gets exactly one.", group: null, isGroup: true, groupType: "singleSelect" },
  { name: "Payments", description: "Collecting money: payments, refunds.", group: "Area", isGroup: false, groupType: null },
  { name: "Quoting", description: "Quotes end to end.", group: "Area", isGroup: false, groupType: null },
  { name: "Migrations", description: null, group: "Area", isGroup: false, groupType: null },
  { name: "Surface", description: "Where the change shows up. Pick all that apply.", group: null, isGroup: true, groupType: "multiSelect" },
  { name: "UI", description: "Visible in the main Bunny web app.", group: "Surface", isGroup: false, groupType: null },
  { name: "API", description: "Visible to API consumers.", group: "Surface", isGroup: false, groupType: null },
  { name: "Type", description: "Bug or Feature.", group: null, isGroup: true, groupType: "singleSelect" },
  { name: "Bug", description: "Existing behavior is wrong.", group: "Type", isGroup: false, groupType: null },
  { name: "Security", description: "Could expose data or allow unauthorized actions.", group: null, isGroup: false, groupType: null },
  { name: "oscar-factory:qa", description: "Oscar's personal factory.", group: null, isGroup: false, groupType: null },
  { name: "ready-for-agent", description: null, group: null, isGroup: false, groupType: null },
];
