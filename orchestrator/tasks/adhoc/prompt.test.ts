import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import { factory, oscar, renderPrompt } from "../../test/fixtures.ts";
import { KNOWN_DEFECTS } from "../qa/defects.ts";
import { promptVars, renderThread } from "./prompt.ts";
import { REPORT_TAG } from "./report.ts";

describe("adhoc's prompt", () => {
  it("renders read-only on origin/main, with the report path, the known defects, the shape and its thread", () => {
    const prompt = renderPrompt("adhoc", promptVars({ thread: "## Oscar's comments\n\n2026-12-01:\n\n> Dig into #2.", knownCount: "3 open, 1 done in the last 60 days." }));
    expect(prompt).not.toMatch(/\{\{/);
    expect(prompt).toContain("at `origin/main`, detached");
    expect(prompt).toContain("Report path: `/home/daytona/artifacts/adhoc-report.md`");
    expect(prompt).toContain(`\`${KNOWN_DEFECTS}\``);
    expect(prompt).toContain("3 open, 1 done in the last 60 days.");
    expect(prompt).toContain("## Summary");
    expect(prompt).toContain("> Dig into #2.");
    expect(prompt).not.toContain("oscar/rec-123");
  });
});

describe("renderThread", () => {
  it("is empty with no comments", () => {
    expect(renderThread([])).toBe("");
  });

  it("gives the earlier report and all of Oscar's comments, without the factory's other comments", () => {
    const out = renderThread([
      oscar("Try the new quote builder.", "2026-12-01T09:00:00Z"),
      { body: linearComment("## Summary\n\nTwo issues.\n\nWaiting on Oscar.", "run-1", REPORT_TAG), createdAt: "2026-12-01T10:00:00Z", isMe: true },
      factory("Picked up.", "2026-12-01T10:30:00Z"),
      oscar("Dig into #2.", "2026-12-01T11:00:00Z"),
    ]);
    expect(out).toContain("## Earlier report");
    expect(out).toContain('<report date="2026-12-01">\n## Summary\n\nTwo issues.\n</report>');
    expect(out).toContain("> Dig into #2.");
    expect(out).not.toContain("Picked up.");
  });
});
