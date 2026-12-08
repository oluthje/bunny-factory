// hunt's placeholders in prompt.md: the invariant the ticket names, where to write the findings and
// where the known defects are, and what prepare gathered: how many known defects there are, the
// label rules for the tickets defects become, and the runner gaps. Pure: no I/O, so it is
// unit-tested in prompt.test.ts.
import { artifact, RUN_DIR } from "../../src/runner-paths.ts";
import { KNOWN_DEFECTS } from "../qa/defects.ts";
import type { Invariant } from "./invariants.ts";

/** Where the agent writes its findings: the run's own record, and what the structured pass reads. */
export const FINDINGS = artifact("hunt-findings.md");

/** The label rules as a file too: the structured pass runs in a fresh session, which reads only files. */
export const LABEL_RULES = `${RUN_DIR}/label-rules.md`;

/** The invariant as the prompt shows it: its id, relationship, surfaces, classes and sources. */
export function renderInvariant(i: Invariant): string {
  return [
    `**${i.id}**: ${i.relationship}`,
    "",
    `- **Surfaces:** ${i.surfaces.join("; ")}`,
    `- **Classes:** ${i.classes.join(", ")}`,
    `- **Source:** ${i.sources.join("; ")}`,
  ].join("\n");
}

export function promptVars(args: { invariant: Invariant; knownCount: string; labelRules: string; runnerGaps: string }): Record<string, string> {
  const { invariant, ...rest } = args;
  return { invariantId: invariant.id, invariant: renderInvariant(invariant), findingsPath: FINDINGS, knownDefectsPath: KNOWN_DEFECTS, ...rest };
}
