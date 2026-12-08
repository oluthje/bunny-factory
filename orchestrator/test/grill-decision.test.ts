// The end of a grill (src/grill-decision.ts): the buttons under a settled grill, what they become
// once Oscar clicked, what the approve sequence tells the session, whether each of its steps left
// what it should in Linear, and the links the thread gets.
import { describe, expect, it } from "vitest";
import { approvedMessage, APPROVED_LABELS, childrenToLabel, childrenToUnlabel, decided, decisionBlocks, IMPLEMENT_LABEL, SETTLING, specProblem, ticketsProblem, toSpecMessage, toTicketsMessage, UNAPPROVED_LABELS } from "../src/grill-decision.ts";
import { BUTTONS, DECISION_BLOCK } from "../src/slack-inbound.ts";

const ticket = { identifier: "REC-42", title: "Split the invoice builder", url: "https://linear.app/bunnyinc/issue/REC-42" };
const child = (n: number, over: Partial<{ labels: string[]; state: "open" | "done" | "cancelled" }> = {}) => ({
  id: `c${n}`,
  identifier: `REC-${n}`,
  title: `Slice ${n}`,
  url: `https://linear.app/bunnyinc/issue/REC-${n}`,
  labels: [IMPLEMENT_LABEL],
  state: "open" as const,
  ...over,
});

describe("decisionBlocks", () => {
  it("offers Approve, Reject and Keep grilling, each carrying the grill, in the block the inbound seam reads", () => {
    const actions = decisionBlocks("grill-1").find((b) => b.type === "actions") as unknown as { block_id: string; elements: { action_id: string; value: string; text: { text: string }; confirm?: object }[] };
    expect(actions.block_id).toBe(DECISION_BLOCK);
    expect(actions.elements.map((e) => e.action_id)).toEqual([...BUTTONS]);
    expect(actions.elements.map((e) => e.text.text)).toEqual(["Approve", "Reject", "Keep grilling"]);
    expect(actions.elements.map((e) => e.value)).toEqual(["grill-1", "grill-1", "grill-1"]);
  });

  it("asks Oscar to confirm Reject only: it cancels the ticket", () => {
    const actions = decisionBlocks("grill-1").find((b) => b.type === "actions") as unknown as { elements: { action_id: string; confirm?: object }[] };
    expect(actions.elements.filter((e) => e.confirm).map((e) => e.action_id)).toEqual(["reject"]);
  });
});

describe("decided", () => {
  it("says what Oscar chose, for a grill the click acts on", () => {
    for (const state of ["starting", "warm", "stopped"] as const) {
      expect(decided(state, "approve"), state).toMatch(/^:white_check_mark: \*Approved\*/);
      expect(decided(state, "reject"), state).toMatch(/Rejected/);
      expect(decided(state, "keep-grilling"), state).toMatch(/Keep grilling/);
    }
  });

  it("says the click did nothing, for a grill that is queued, being approved or ended", () => {
    expect(decided("queued", "approve")).toMatch(/queue/);
    expect(decided("approving", "reject")).toMatch(/already approved/i);
    for (const state of ["done", "rejected"] as const) expect(decided(state, "approve"), state).toMatch(/has ended/);
    expect(decided(null, "approve")).toMatch(/has ended/);
  });
});

describe("the session's prompts", () => {
  it("tells the session how to say the grill is settled, and names the skills the approve sequence uses", () => {
    expect(SETTLING).toContain("~/grill/settled");
    expect(SETTLING).toContain("`to-spec`");
    expect(SETTLING).toContain("`to-tickets`");
    expect(SETTLING).toMatch(/never .*on your own/i);
  });

  it("has to-spec read by path, write the spec into the grill's own ticket, and leave the labels to the factory", () => {
    const message = toSpecMessage(ticket);
    expect(message.startsWith("<runner-note>")).toBe(true);
    expect(message).toContain("~/.claude/skills/to-spec/SKILL.md");
    expect(message).toContain("the description of REC-42");
    expect(message).toMatch(/don't file a new ticket/i);
    expect(message).toMatch(/no label/i);
    expect(message).toMatch(/don't ask/i);
  });

  it("has to-tickets read by path, file sub-tickets under the ticket with no factory label, and skip the quiz", () => {
    const message = toTicketsMessage(ticket);
    expect(message.startsWith("<runner-note>")).toBe(true);
    expect(message).toContain("~/.claude/skills/to-tickets/SKILL.md");
    expect(message).toContain("sub-ticket of REC-42");
    // The factory labels them once the sequence has finished: a label now would start a run on a half-approved ticket.
    expect(message).toMatch(/give the sub-tickets no factory label/i);
    expect(message).toMatch(/the factory adds `oscar-factory:implement` itself/i);
    expect(message).not.toMatch(/apply .*ready-for-agent/i);
    expect(message).toMatch(/skip step 4/i);
    expect(message).toMatch(/already .* under REC-42/i);
  });
});

describe("specProblem", () => {
  const card = "## Smell\n\nThe builder does three jobs.";
  it("finds none when the description became the spec", () => {
    expect(specProblem({ before: card, after: "## Problem Statement\n\nThe builder does three jobs…" })).toBeNull();
  });

  it("finds none when a second approval meets the spec the first one wrote", () => {
    const spec = "## Problem Statement\n\nThe builder…\n\n## Solution\n\nSplit it.";
    expect(specProblem({ before: spec, after: spec })).toBeNull();
  });

  it("finds one when the description is still the report card, or empty", () => {
    expect(specProblem({ before: card, after: `${card}\n` })).toMatch(/hasn't changed/);
    expect(specProblem({ before: card, after: "  " })).toMatch(/empty/);
  });
});

describe("the sub-tickets", () => {
  it("finds a problem when to-tickets left no open sub-ticket", () => {
    expect(ticketsProblem([])).toMatch(/no sub-ticket/);
    expect(ticketsProblem([child(1, { state: "cancelled" })])).toMatch(/no sub-ticket/);
    expect(ticketsProblem([child(1)])).toBeNull();
  });

  it("gives the open sub-tickets the session left without the implement label, for the factory to label", () => {
    const children = [child(1), child(2, { labels: [] }), child(3, { labels: ["Platform"] }), child(4, { labels: [], state: "done" })];
    expect(childrenToLabel(children).map((c) => c.identifier)).toEqual(["REC-2", "REC-3"]);
  });
});

describe("taking an approval back", () => {
  it("undoes every label step 2 moved on the ticket, so a failed approval leaves it a candidate waiting for its grill", () => {
    expect(APPROVED_LABELS).toEqual({ add: ["oscar-factory:bulk", "oscar-factory:skip-review"], remove: ["oscar-factory:grill"] });
    expect(UNAPPROVED_LABELS).toEqual({ add: ["oscar-factory:grill"], remove: ["oscar-factory:bulk", "oscar-factory:skip-review"] });
  });

  it("gives the open sub-tickets that carry the implement label, for the factory to take it off", () => {
    const children = [child(1), child(2, { labels: [] }), child(3, { labels: ["Platform", IMPLEMENT_LABEL] }), child(4, { state: "done" }), child(5, { state: "cancelled" })];
    expect(childrenToUnlabel(children).map((c) => c.identifier)).toEqual(["REC-1", "REC-3"]);
  });
});

describe("approvedMessage", () => {
  it("links the spec and every open sub-ticket, in Slack's mrkdwn", () => {
    const message = approvedMessage({ ticket, children: [child(43), { ...child(44), title: "Move <totals> & tax" }, child(45, { state: "cancelled" })] });
    expect(message.split("\n")).toEqual([
      ":white_check_mark: *Approved.* The spec is in <https://linear.app/bunnyinc/issue/REC-42|REC-42>, which now carries `oscar-factory:bulk` and `oscar-factory:skip-review`.",
      "The factory implements its 2 tickets into one bulk branch:",
      "• <https://linear.app/bunnyinc/issue/REC-43|REC-43> Slice 43",
      "• <https://linear.app/bunnyinc/issue/REC-44|REC-44> Move &lt;totals&gt; &amp; tax",
      "_This grill has ended._",
    ]);
  });
});
