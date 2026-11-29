// qa's placeholders in prompt.md: where to write the findings and where the known defects are, and
// what prepare gathered: the release changes, how many known defects there are, the label rules for
// the tickets it files, and the runner gaps. Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { artifact, RUN_DIR } from "../../src/runner-paths.ts";
import { KNOWN_DEFECTS } from "./defects.ts";
import { MODE_WORDS, type QaMode } from "./scope.ts";

/** Where the agent writes its findings: the run's own record, and what the structured pass reads. */
export const FINDINGS = artifact("qa-findings.md");

/** The label rules as a file too: the structured pass runs in a fresh session, which reads only files. */
export const LABEL_RULES = `${RUN_DIR}/label-rules.md`;

export function promptVars(args: { mode: string; knownCount: string; labelRules: string; runnerGaps: string }): Record<string, string> {
  return { findingsPath: FINDINGS, knownDefectsPath: KNOWN_DEFECTS, ...args };
}

/** The mode section: what this QA scope is for, and what the code hunt reads. `releaseChanges` is used by verify fixes only. */
export function renderMode(mode: QaMode, releaseChanges: string): string {
  const head = `## Mode: ${MODE_WORDS[mode]}`;
  if (mode === "verify")
    return `${head}

This QA scope checks that the fixes the release ships hold. A flow citing a done known defect that fails again is a regression. The code hunt reads the release changes in this area for cases a fix missed: other inputs, dates, currencies, orders of steps. It doesn't hunt elsewhere: a find-bugs QA scope does that.

### Release changes

${releaseChanges}`;
  return `${head}

This QA scope hunts for bugs no ticket describes yet. What the last release changed doesn't matter here. The code hunt reads this area's own code (its models, services, jobs and screens), starting with any changes the QA scope lists, for rules the product must obey and the conditions that break them: period edges and calendar dates, rounding and currencies, retries and double submits, a job failing halfway, steps in an unusual order, another account's ids.`;
}
