import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import { oscar, renderPrompt } from "../../test/fixtures.ts";
import { PROPOSALS_TAG } from "./proposals.ts";
import { KNOWN_DEFECTS } from "../qa/defects.ts";
import { PROPOSALS, promptVars, renderAlreadyCovered, renderMode, renderThread } from "./prompt.ts";

describe("qa-plan's prompt", () => {
  it("fills every placeholder", () => {
    const prompt = renderPrompt("qa-plan", promptVars({ thread: "THREAD", mode: "RELEASE", knownDefects: "KNOWN", alreadyCovered: "COVERED", runnerGaps: "GAPS" }));
    for (const s of ["THREAD", "RELEASE", "KNOWN", "COVERED", "GAPS", KNOWN_DEFECTS, `Proposals path: \`${PROPOSALS}\``]) expect(prompt).toContain(s);
    expect(prompt).toContain("A `qa` run has 90 minutes. Count 8 minutes for a `(UI)` flow and 4 for an `(API)` one: a QA scope's flows add up to at most 64, about 8 UI flows.");
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });

  it("lists the open QA scopes other plans of the branch filed, with their flows", () => {
    expect(renderAlreadyCovered([{ identifier: "REC-8913", title: "QA: Quote builder", plan: "REC-8910", flows: ["Add a product (UI)", "Edit a charge (UI)"] }])).toBe(
      "- REC-8913 QA: Quote builder (planned in REC-8910)\n  1. Add a product (UI)\n  2. Edit a charge (UI)",
    );
    expect(renderAlreadyCovered([])).toMatch(/^None/);
  });

  it("tells a first run to accept nothing", () => {
    expect(renderThread([], [])).toMatch(/first run\. Propose, and accept nothing/);
  });

  it("gives a later run the last proposals, Oscar's replies and what's filed", () => {
    const comments = [
      { body: linearComment("**QA scopes** for `main`: 2 proposed, 0 filed.", "run-1", PROPOSALS_TAG), createdAt: "2026-11-25T01:00:00Z", isMe: true },
      oscar("Accept 1, 2. For 2 also cover coupon stacking.", "2026-11-25T02:00:00Z"),
    ];
    const thread = renderThread(comments, [{ identifier: "REC-201", title: "QA: Billing", state: "open" }, { identifier: "REC-202", title: "QA: Settings", state: "cancelled" }]);
    expect(thread).toContain('<proposals date="2026-11-25">\n**QA scopes** for `main`: 2 proposed, 0 filed.\n</proposals>');
    expect(thread).toContain("> Accept 1, 2. For 2 also cover coupon stacking.");
    expect(thread).toContain("- REC-201: QA: Billing\n- REC-202: QA: Settings (cancelled)");
  });

  it("steers verify fixes by the release changes, and never builds a flow from an open defect", () => {
    const text = renderMode("verify", null, "CHANGES");
    expect(text).toMatch(/^## Mode: verify fixes/);
    expect(text).toContain("### Release changes\n\nWhat this branch adds to production.\n\nCHANGES");
    expect(text).toMatch(/\*\*Open\*\* known defects get no flow/);
  });

  it("steers find bugs by the focus, ignoring the release, or by churn when there's none", () => {
    const focused = renderMode("find", "billing", "");
    expect(focused).toMatch(/^## Mode: find bugs/);
    expect(focused).toContain("What the last release changed doesn't matter here");
    expect(focused).not.toContain("### Recent changes");
    const churn = renderMode("find", null, "CHURN");
    expect(churn).toContain("churn picks the areas");
    expect(churn).toContain("### Recent changes\n\nCHURN");
    expect(churn).toContain("Known defects are never a flow");
  });
});
