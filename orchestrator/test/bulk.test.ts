// src/bulk.ts: bulk branch names, where a run works, and the sweep's next step for a batch.
import { describe, expect, it } from "vitest";
import { batchPrBody, batchStep, bulkBranch, bulkParentOf, isBulkBranch, leftByReview, openItems, placeRun, withOpenItems } from "../src/bulk.ts";
import { BULK_LABEL } from "../src/labels.ts";
import { ticket } from "./fixtures.ts";

describe("bulk branch names", () => {
  it("names the branch after the parent ticket", () => {
    expect(bulkBranch("REC-40")).toBe("factory/bulk/REC-40");
  });

  it("tells a bulk branch from any other, and reads its parent back", () => {
    expect(isBulkBranch("factory/bulk/REC-40")).toBe(true);
    expect(isBulkBranch("main")).toBe(false);
    expect(isBulkBranch("factory/bulk/")).toBe(false);
    expect(bulkParentOf("factory/bulk/REC-40")).toBe("REC-40");
    expect(bulkParentOf("oscar/rec-40-thing")).toBeNull();
  });
});

describe("placeRun", () => {
  const parent = (over: { labels?: string[] } = {}) => ({ identifier: "REC-40", labels: over.labels ?? [BULK_LABEL] });

  it("runs a ticket with no parent on its own branch, from main", () => {
    expect(placeRun({ ticket: ticket(), parent: null, bulkBranchExists: () => false, chosenBase: null })).toEqual({
      base: "main",
      branch: ticket().branchName,
      bulkParent: false,
    });
  });

  it("runs a sub-ticket of an opted-in parent from the parent's bulk branch", () => {
    expect(placeRun({ ticket: ticket(), parent: parent(), bulkBranchExists: () => false, chosenBase: null })).toEqual({
      base: "factory/bulk/REC-40",
      branch: ticket().branchName,
      bulkParent: false,
    });
  });

  it("keeps a batch's base once its bulk branch exists, though the parent lost the label", () => {
    const exists = (name: string) => name === "factory/bulk/REC-40";
    expect(placeRun({ ticket: ticket(), parent: parent({ labels: [] }), bulkBranchExists: exists, chosenBase: null }).base).toBe("factory/bulk/REC-40");
  });

  it("runs a sub-ticket of a parent that never opted in from main", () => {
    expect(placeRun({ ticket: ticket(), parent: parent({ labels: ["Bug"] }), bulkBranchExists: () => false, chosenBase: null }).base).toBe("main");
  });

  it("runs the parent itself on its bulk branch, into main, once the branch exists", () => {
    const exists = (name: string) => name === "factory/bulk/REC-40";
    expect(placeRun({ ticket: ticket({ identifier: "REC-40", labels: [BULK_LABEL] }), parent: null, bulkBranchExists: exists, chosenBase: null })).toEqual({
      base: "main",
      branch: "factory/bulk/REC-40",
      bulkParent: true,
    });
  });

  it("runs an opted-in parent as any ticket while it has no bulk branch yet", () => {
    expect(placeRun({ ticket: ticket({ identifier: "REC-40", labels: [BULK_LABEL] }), parent: null, bulkBranchExists: () => false, chosenBase: null })).toEqual({
      base: "main",
      branch: ticket().branchName,
      bulkParent: false,
    });
  });

  it("still treats a parent whose bulk branch exists as one, without the label", () => {
    const exists = (name: string) => name === "factory/bulk/REC-123";
    expect(placeRun({ ticket: ticket(), parent: null, bulkBranchExists: exists, chosenBase: null }).bulkParent).toBe(true);
  });

  it("gives a grandchild no bulk base from its grandparent: only the direct parent counts", () => {
    // The direct parent didn't opt in; whatever its own parent did doesn't reach here.
    expect(placeRun({ ticket: ticket(), parent: parent({ labels: [] }), bulkBranchExists: () => false, chosenBase: null }).base).toBe("main");
  });

  it("builds from the base the task chose from the ticket, over main", () => {
    expect(placeRun({ ticket: ticket(), parent: null, bulkBranchExists: () => false, chosenBase: "production" })).toEqual({
      base: "production",
      branch: ticket().branchName,
      bulkParent: false,
    });
  });

  it("builds from the chosen base over a bulk parent's bulk branch", () => {
    expect(placeRun({ ticket: ticket(), parent: parent(), bulkBranchExists: () => false, chosenBase: "release/2026-11-25" }).base).toBe(
      "release/2026-11-25",
    );
  });

  it("still treats a bulk parent as one when its task chose a base, so the guard stops the run", () => {
    const exists = (name: string) => name === "factory/bulk/REC-123";
    expect(placeRun({ ticket: ticket(), parent: null, bulkBranchExists: exists, chosenBase: "production" }).bulkParent).toBe(true);
  });
});

describe("batchStep", () => {
  const step = (over: Partial<Parameters<typeof batchStep>[0]> = {}) =>
    batchStep({ pr: null, branchSha: "tip", aheadOfMain: 0, subTicketsOpen: 1, review: "done", ...over });
  const pr = (state: "open" | "merged" | "closed", draft = false, headSha = "tip") => ({ state, draft, headSha });

  it("waits while nothing has merged into the bulk branch yet", () => {
    expect(step()).toBe("wait");
  });

  it("opens the draft PR into main once a sub-ticket has merged", () => {
    expect(step({ aheadOfMain: 2 })).toBe("open-draft");
  });

  it("queues a review of the whole batch once every sub-ticket is closed", () => {
    expect(step({ pr: pr("open", true), aheadOfMain: 3, subTicketsOpen: 0, review: "due" })).toBe("review");
  });

  it("reviews the batch again when a sub-ticket added later merged into a ready PR", () => {
    expect(step({ pr: pr("open"), aheadOfMain: 4, subTicketsOpen: 0, review: "due" })).toBe("review");
  });

  it("waits while the batch's review is queued or running", () => {
    expect(step({ pr: pr("open", true), aheadOfMain: 3, subTicketsOpen: 0, review: "queued" })).toBe("wait");
  });

  it("doesn't review while sub-tickets are still open", () => {
    expect(step({ pr: pr("open"), aheadOfMain: 3, subTicketsOpen: 1, review: "due" })).toBe("wait");
  });

  it("marks the draft ready once reviewed, when the review couldn't", () => {
    expect(step({ pr: pr("open", true), aheadOfMain: 3, subTicketsOpen: 0 })).toBe("mark-ready");
  });

  it("leaves a draft alone while sub-tickets are still open", () => {
    expect(step({ pr: pr("open", true), aheadOfMain: 3, subTicketsOpen: 2 })).toBe("wait");
  });

  it("leaves a ready PR to Oscar", () => {
    expect(step({ pr: pr("open"), subTicketsOpen: 0 })).toBe("wait");
  });

  it("closes the batch out when the PR into main merged", () => {
    expect(step({ pr: pr("merged") })).toBe("close-out");
  });

  it("abandons the batch when the PR into main was closed without merging", () => {
    expect(step({ pr: pr("closed", true) })).toBe("abandon");
  });

  it("ignores a finished PR from an earlier batch: the branch was made again since", () => {
    expect(step({ pr: pr("merged", false, "old"), aheadOfMain: 0 })).toBe("wait");
    expect(step({ pr: pr("closed", false, "old"), aheadOfMain: 1 })).toBe("open-draft");
  });

  it("deletes a branch nothing merged into once every sub-ticket is closed", () => {
    expect(step({ aheadOfMain: 0, subTicketsOpen: 0 })).toBe("delete-empty");
  });
});

describe("openItems", () => {
  const body = [
    "## Summary",
    "",
    "Text.",
    "",
    "**Decisions**",
    "- Drafts count.",
    "- Rows never merge.",
    "  Continued.",
    "",
    "**Gaps**",
    "- No screenshots.",
    "",
    "- code-review didn't run.",
    "",
    "## Evidence",
    "",
    "- Not a gap.",
  ].join("\n");

  it("copies each list verbatim, up to the next label or heading", () => {
    expect(openItems(body)).toEqual({
      decisions: "- Drafts count.\n- Rows never merge.\n  Continued.",
      gaps: "- No screenshots.\n\n- code-review didn't run.",
    });
  });

  it("reads heading and colon labels too", () => {
    expect(openItems("### Decisions\n- A.\n\nGaps:\n- B.\n\nProse after.")).toEqual({ decisions: "- A.", gaps: "- B." });
  });

  it("finds nothing in a body without the lists", () => {
    expect(openItems("## Summary\n\nJust prose.")).toEqual({ decisions: "", gaps: "" });
  });
});

describe("leftByReview", () => {
  const review = [
    "Factory review of [REC-41](u).",
    "",
    "## Fixed",
    "",
    "- Renamed a method, abc123.",
    "",
    "## Standards: PASS",
    "",
    "Follows the standards.",
    "",
    "## Spec: CHANGES REQUESTED",
    "",
    "One ticket line is missed.",
    "",
    "### api",
    "",
    "- `app/lib/avalara.rb:40`: `take_largest_first` reads `line[:amount]`, but the lines carry `:chg`: adjustments silently do nothing.",
    "",
    "## Decisions",
    "",
    "None.",
  ].join("\n");

  it("keeps the findings under each verdict heading, past its reasoning line, with the verdicts", () => {
    expect(leftByReview(review)).toBe(
      [
        "**Left by the last factory review** (Standards: PASS · Spec: CHANGES REQUESTED)",
        "",
        "_Spec_",
        "",
        "**api**",
        "",
        "- `app/lib/avalara.rb:40`: `take_largest_first` reads `line[:amount]`, but the lines carry `:chg`: adjustments silently do nothing.",
      ].join("\n"),
    );
  });

  it("is empty when the review left nothing, or there is no review", () => {
    expect(leftByReview("## Standards: PASS\n\nFine.\n\n## Spec: PASS\n\nFine.\n\n## Decisions\n\nNone.")).toBe("");
    expect(leftByReview(null)).toBe("");
    expect(leftByReview("Not a factory review.")).toBe("");
  });
});

describe("batchPrBody", () => {
  const parent = { identifier: "REC-40", url: "https://linear.app/x/REC-40" };

  it("is only the head line before any sub-PR merged", () => {
    expect(batchPrBody({ parent, branch: "factory/bulk/REC-40", subPrs: [] })).toBe(
      "The bulk batch of [REC-40](https://linear.app/x/REC-40): its sub-tickets' PRs, each squashed into `factory/bulk/REC-40` with no per-PR review. Review it as one PR.",
    );
  });

  it("lists each sub-PR's decisions and gaps under its title", () => {
    const body = batchPrBody({
      parent,
      branch: "factory/bulk/REC-40",
      subPrs: [
        { url: "https://github.com/o/api/pull/1", title: "REC-41: Count drafts", body: "**Decisions**\n- Drafts count.\n\n**Gaps**\n- No spec for cancels." },
        { url: "https://github.com/o/api/pull/2", title: "REC-42: Rows", body: "Nothing to note." },
      ],
    });
    expect(body).toContain("## Open from sub-tickets");
    expect(body).toContain("### [REC-41: Count drafts](https://github.com/o/api/pull/1)\n\n**Decisions**\n- Drafts count.\n\n**Gaps**\n- No spec for cancels.");
    expect(body).toContain("### [REC-42: Rows](https://github.com/o/api/pull/2)\n\nNo decisions or gaps recorded.");
  });

  it("adds what each sub-PR's last factory review left open, for the batch review to check", () => {
    const review = "## Standards: CHANGES REQUESTED\n\nOne slip.\n\n### api\n\n- `a.rb:1`: rounds to 0.1, not 0.2.\n\n## Spec: PASS\n\nMeets it.";
    const body = batchPrBody({ parent, branch: "b", subPrs: [{ url: "u", title: "REC-43: MGA", body: "Nothing to note.", review }] });
    expect(body).toContain("### [REC-43: MGA](u)\n\n**Left by the last factory review** (Standards: CHANGES REQUESTED · Spec: PASS)");
    expect(body).not.toContain("No decisions or gaps recorded.");
  });

  it("stays under GitHub's size limit", () => {
    const big = { url: "u", title: "t", body: `**Decisions**\n${"- x\n".repeat(30_000)}` };
    expect(batchPrBody({ parent, branch: "b", subPrs: [big] }).length).toBeLessThan(65_000);
  });
});

describe("withOpenItems", () => {
  const MARKER = "<!-- oscar-factory -->";
  const one = [{ url: "u1", title: "REC-41: A", body: "**Gaps**\n- First." }];
  const two = [...one, { url: "u2", title: "REC-42: B", body: "**Decisions**\n- Second." }];

  it("replaces its own section, keeping the rest of the body", () => {
    const before = `Head.\n\n${batchPrBody({ parent: { identifier: "P", url: "p" }, branch: "b", subPrs: one }).split("\n\n").slice(1).join("\n\n")}\n\nTail.\n\n${MARKER}`;
    const after = withOpenItems(before, two, MARKER);
    expect(after.startsWith("Head.")).toBe(true);
    expect(after).toContain("REC-42: B");
    expect(after.match(/Open from sub-tickets/g)).toHaveLength(1);
    expect(after.endsWith(`Tail.\n\n${MARKER}`)).toBe(true);
  });

  it("adds the section before the factory's marker to a body an implement run wrote", () => {
    const after = withOpenItems(`Implements the fix.\n\n${MARKER}`, one, MARKER);
    expect(after).toMatch(/^Implements the fix\.\n\n<!-- open-from-sub-tickets -->[\s\S]*REC-41: A[\s\S]*\n\n<!-- oscar-factory -->$/);
  });

  it("leaves a body alone with no sub-PR to add", () => {
    expect(withOpenItems(`Body.\n\n${MARKER}`, [], MARKER)).toBe(`Body.\n\n${MARKER}`);
  });
});
