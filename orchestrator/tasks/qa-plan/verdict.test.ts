import { describe, expect, it } from "vitest";
import type { RatedTicket } from "../../src/linear.ts";
import { linearComment } from "../../src/logic.ts";
import { flow, result, threaded } from "../qa/fixtures.ts";
import { COVERAGE_TAG, type Coverage, renderCoverage } from "../qa/report.ts";
import { type Counted, countDefects, defectTickets, fingerprintOf, lastRunCoverage, lastRunCoverageAt, missingTargets, renderVerdict, type ScopeState, verdictOf } from "./verdict.ts";

const counted = (over: Partial<Counted> = {}): Counted => ({ identifier: "REC-9001", url: "u1", title: "T", severity: "Medium", scopes: ["REC-201"], ...over });
const rated = (identifier: string, over: Partial<RatedTicket> = {}): RatedTicket => ({ identifier, title: `Title of ${identifier}`, url: `u/${identifier}`, priority: 3, state: "open", duplicateOf: null, ...over });
const coverage = (defects: Coverage["defects"]): Coverage => ({ branch: "production", flows: 3, passed: 1, blocked: 0, notReached: 0, defects, blockedFlows: [], walked: [], uiGap: null, commits: "api `abcdef1`" });
const scope = (identifier: string, defects: string[], known = false): ScopeState => ({
  identifier,
  title: `QA: ${identifier}`,
  url: `u/${identifier}`,
  finished: true,
  coverage: coverage(defects.map((d) => ({ identifier: d, url: `u/${d}`, known }))),
});

describe("the rule", () => {
  it("is no-go on any Blocker, go with caveats on any High, otherwise go", () => {
    expect(verdictOf([counted({ severity: "Blocker" }), counted({ severity: "Low" })])).toBe("no-go");
    expect(verdictOf([counted({ severity: "High" })])).toBe("go with caveats");
    expect(verdictOf([counted({ severity: "Medium" })])).toBe("go");
    expect(verdictOf([])).toBe("go");
  });
});

describe("countDefects", () => {
  it("counts each ticket at its priority now: Oscar regrades by changing it", () => {
    expect(countDefects([scope("REC-201", ["REC-9001", "REC-9002"])], [rated("REC-9001", { priority: 1 }), rated("REC-9002", { priority: 4 })])).toEqual([
      counted({ identifier: "REC-9001", url: "u/REC-9001", title: "Title of REC-9001", severity: "Blocker" }),
      counted({ identifier: "REC-9002", url: "u/REC-9002", title: "Title of REC-9002", severity: "Low" }),
    ]);
  });

  it("counts a ticket two QA scopes hit once, naming both", () => {
    expect(countDefects([scope("REC-201", ["REC-77"], true), scope("REC-202", ["REC-77"], true)], [rated("REC-77")])).toEqual([
      expect.objectContaining({ identifier: "REC-77", scopes: ["REC-201", "REC-202"] }),
    ]);
  });

  it("counts a duplicate with what it duplicates, once, at the graver severity: the coupon bug filed twice", () => {
    const tickets = [rated("REC-8981", { priority: 1, state: "cancelled", duplicateOf: "REC-8176" }), rated("REC-8969", { priority: 2, duplicateOf: "REC-8176" }), rated("REC-8176", { priority: 3 })];
    expect(countDefects([scope("REC-201", ["REC-8981"]), scope("REC-202", ["REC-8969"])], tickets)).toEqual([
      expect.objectContaining({ identifier: "REC-8176", severity: "Blocker", scopes: ["REC-201", "REC-202"] }),
    ]);
  });

  it("doesn't count a Canceled ticket that duplicates nothing, nor one Linear doesn't know", () => {
    expect(countDefects([scope("REC-201", ["REC-9001", "REC-404"])], [rated("REC-9001", { state: "cancelled" })])).toEqual([]);
  });

  it("survives a duplicate loop", () => {
    expect(countDefects([scope("REC-201", ["REC-1", "REC-2"])], [rated("REC-1", { duplicateOf: "REC-2" }), rated("REC-2", { duplicateOf: "REC-1" })])).toHaveLength(1);
  });

  it("asks Linear for every ticket once, then for what they duplicate", () => {
    expect(defectTickets([scope("REC-201", ["REC-1", "REC-2"]), scope("REC-202", ["REC-2"])])).toEqual(["REC-1", "REC-2"]);
    expect(missingTargets([rated("REC-1", { duplicateOf: "REC-9" }), rated("REC-2", { duplicateOf: "REC-1" })])).toEqual(["REC-9"]);
  });
});

describe("renderVerdict", () => {
  const coverageComment = (over = {}) =>
    threaded(
      linearComment(
        renderCoverage({
          result: result({ flows: [flow(), flow({ name: "Pay via gateway", interface: "API", result: "blocked", blockedBy: "third-party APIs unreachable", evidence: [] })], ...over }),
          defectLinks: [],
          uploads: {},
          branch: "release/2026-11-25",
          shas: { api: "abcdef1234" },
          scope: "UI and API",
        }),
        "run-1",
        COVERAGE_TAG,
      ),
    );

  it("counts a QA scope's coverage only while its last run's report is that coverage", () => {
    const failed = threaded(linearComment("The run failed: catch-up timed out.", "run-2"));
    expect(lastRunCoverage([coverageComment(), failed])).toBeNull();
    expect(lastRunCoverage([coverageComment(), threaded("Oscar: looks fine")])).not.toBeNull();
  });

  it("reads a QA scope's latest coverage back", () => {
    expect(lastRunCoverage([coverageComment()])).toMatchObject({ branch: "release/2026-11-25", flows: 2, passed: 1, blocked: 1, blockedFlows: [{ flow: "Pay via gateway", gap: "third-party APIs unreachable" }] });
    expect(lastRunCoverage([threaded("Oscar's note")])).toBeNull();
  });

  it("dates a QA scope's latest coverage by its comment", () => {
    const c = { ...coverageComment(), createdAt: "2026-11-20T10:00:00Z" };
    expect(lastRunCoverageAt([c])).toMatchObject({ at: "2026-11-20T10:00:00Z", coverage: { flows: 2, walked: [{ result: "passed" }, { flow: "Pay via gateway", result: "blocked" }] } });
    expect(lastRunCoverageAt([threaded("Oscar's note")])).toBeNull();
  });

  it("posts the verdict, a row per QA scope, the Blockers and Highs with their titles, the commits, and what needs a human", () => {
    const c = lastRunCoverage([coverageComment()]);
    const text = renderVerdict({
      scopes: [{ identifier: "REC-201", title: "QA: Billing", url: "https://linear/REC-201", finished: true, coverage: c }],
      defects: [counted({ severity: "High", title: "Refunding twice creates two credit notes" }), counted({ identifier: "REC-9002", severity: "Low" })],
      needsHuman: ["Invoice emails: third-party APIs unreachable"],
    });
    expect(text).toMatch(/^\*\*QA verdict: go with caveats\*\* · `release\/2026-11-25`\n\n0 Blocker, 1 High, 0 Medium, 1 Low: each defect ticket once, at its priority now\./);
    expect(text).toContain("| [REC-201](https://linear/REC-201) QA: Billing | 1/2 | 0 | 1 | 0 | 1 | 1 | 0 |");
    expect(text).toContain("**Blockers and Highs**\n\n- **High** [REC-9001](u1) Refunding twice creates two credit notes");
    expect(text).toContain("**Commits tested:** api `abcdef1`");
    expect(text).toContain("**Needs a human**\n\n- Invoice emails: third-party APIs unreachable\n- Pay via gateway (REC-201): blocked, third-party APIs unreachable");
  });

  it("puts a QA scope whose UI flows went unwalked under what needs a human", () => {
    const c = lastRunCoverage([coverageComment({ flows: [flow({ result: "not-reached", evidence: [] }), flow({ name: "Quote API", interface: "API" })] })]);
    expect(c?.uiGap).toBe("its one UI flow wasn't walked.");
    const text = renderVerdict({ scopes: [{ identifier: "REC-201", title: "QA: Billing", url: "https://linear/REC-201", finished: true, coverage: c }], defects: [], needsHuman: [] });
    expect(text).toContain("**Needs a human**\n\n- REC-201: UI not covered, its one UI flow wasn't walked.");
  });

  it("ends with a fingerprint that changes only when the verdict does", () => {
    const c = lastRunCoverage([coverageComment()]);
    const args = { scopes: [{ identifier: "REC-201", title: "QA: Billing", url: "u", finished: true, coverage: c }], defects: [counted()], needsHuman: [] };
    const a = fingerprintOf(renderVerdict(args));
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(fingerprintOf(renderVerdict(args))).toBe(a);
    expect(fingerprintOf(renderVerdict({ ...args, defects: [counted({ severity: "Blocker" })] }))).not.toBe(a);
  });
});
