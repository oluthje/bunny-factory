// qa's placeholders in prompt.md: where to write the findings and where the known defects are, and
// what prepare gathered: the release changes, the known defects' index, the label rules for the
// tickets it files, and the runner gaps. Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { artifact } from "../../src/runner-paths.ts";
import { KNOWN_DEFECTS } from "./defects.ts";

/** Where the agent writes its findings: the run's own record, and what the structured pass reads. */
export const FINDINGS = artifact("qa-findings.md");

export function promptVars(args: { releaseChanges: string; knownDefects: string; labelRules: string; runnerGaps: string }): Record<string, string> {
  return { findingsPath: FINDINGS, knownDefectsPath: KNOWN_DEFECTS, ...args };
}
