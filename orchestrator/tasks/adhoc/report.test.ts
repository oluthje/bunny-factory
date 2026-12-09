import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import { factory, findingsComment, oscar } from "../../test/fixtures.ts";
import { latestReport, REPORT_TAG, reportBlock, reportText } from "./report.ts";

const report = (text: string, createdAt: string) => ({ body: linearComment(`${text}\n\nWaiting on Oscar.`, "run-1", REPORT_TAG), createdAt, isMe: true });

describe("latestReport", () => {
  it("is null with no report, ignoring other tagged comments", () => {
    expect(latestReport([oscar("Try the new quote builder.", "2026-12-01T09:00:00Z"), findingsComment("## Verdict: easy-call", "2026-12-01T10:00:00Z")])).toBeNull();
  });

  it("picks the last report", () => {
    const comments = [report("## Summary\n\nFirst.", "2026-12-01T10:00:00Z"), factory("Picked up.", "2026-12-02T09:00:00Z"), report("## Summary\n\nSecond.", "2026-12-02T10:00:00Z")];
    expect(latestReport(comments)?.createdAt).toBe("2026-12-02T10:00:00Z");
  });
});

describe("reportText", () => {
  it("keeps the report from its Summary on, without the head line or the hand-off line", () => {
    const c = report("Timed out after 45 minutes. This report may be unfinished.\n\n## Summary\n\nTwo issues.\n\n## Findings", "2026-12-01T10:00:00Z");
    expect(reportText(c.body)).toBe("## Summary\n\nTwo issues.\n\n## Findings");
  });

  it("returns a comment without the heading whole, without its marker line", () => {
    expect(reportText(linearComment("Finished without writing a report.", "run-1"))).toBe("Finished without writing a report.");
  });

  it("dates the block", () => {
    expect(reportBlock(report("## Summary\n\nOne.", "2026-12-01T10:00:00Z"))).toBe('<report date="2026-12-01">\n## Summary\n\nOne.\n</report>');
  });
});
