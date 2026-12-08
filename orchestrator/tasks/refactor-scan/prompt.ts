// refactor-scan's placeholders in prompt.md: where to write the findings and the report, the
// candidates earlier scans proposed, and the selection's bar and cap. Pure: no I/O, so it is
// unit-tested in prompt.test.ts.
import { artifact } from "../../src/runner-paths.ts";
import { BAR, CANDIDATE_CAP } from "./candidates.ts";

/** Where the agent writes its findings, and its HTML report of them. */
export const FINDINGS = artifact("refactor-findings.md");
export const REPORT = artifact("refactor-report.html");

/** `earlier` is `renderEarlier`'s output. */
export function promptVars(earlier: string): Record<string, string> {
  return { findingsPath: FINDINGS, reportPath: REPORT, earlier, candidateCap: String(CANDIDATE_CAP), bar: String(BAR) };
}
