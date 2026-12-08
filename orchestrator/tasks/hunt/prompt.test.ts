import { describe, expect, it } from "vitest";
import { renderPrompt } from "../../test/fixtures.ts";
import { promptTemplate, skillSection } from "../../src/prompt.ts";
import { RUN_DIR } from "../../src/runner-paths.ts";
import { KNOWN_DEFECTS } from "../qa/defects.ts";
import type { Invariant } from "./invariants.ts";
import { FINDINGS, promptVars, renderInvariant } from "./prompt.ts";

const invariant: Invariant = {
  id: "quote-first-invoice",
  relationship: "An accepted quote equals its first invoice.",
  surfaces: ["quote API", "invoice PDF"],
  classes: ["time", "arithmetic"],
  sources: ["api:components/quoting/operations/quotes/accept.rb", "consistency"],
};

describe("hunt's prompt", () => {
  const runnerGaps = skillSection("factory-stack", "Runner gaps");
  const prompt = renderPrompt("hunt", promptVars({ invariant, knownCount: "KNOWN", labelRules: "LABELS", runnerGaps }));

  it("fills every placeholder: the invariant, known defects' count and their file, label rules, runner gaps and findings path", () => {
    expect(prompt).toContain(renderInvariant(invariant));
    expect(prompt).toContain("read `quote-first-invoice`'s section there");
    expect(prompt).toContain("KNOWN");
    expect(prompt).toContain("LABELS");
    expect(prompt).toContain(runnerGaps);
    expect(prompt).toContain(KNOWN_DEFECTS);
    expect(prompt).toContain(`${RUN_DIR}/invariants.md`);
    expect(prompt).toContain(`Findings path: \`${FINDINGS}\``);
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });

  it("names every skill the task ships, in order", () => {
    const template = promptTemplate("hunt");
    const at = ["factory-rules", "factory-stack", "factory-qa-risk", "factory-capture"].map((s) => template.indexOf(`\`${s}\``));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("moves time only by account fast forward, then runs the revenue movements job, and reads formattedQuote last", () => {
    expect(prompt).toContain("`accountFastForward(id, forwardTo)`");
    expect(prompt).toContain("Jobs::RevenueMovements::CronJob");
    expect(prompt).not.toContain("RecordMrrJob");
    expect(prompt).toContain("**Read `formattedQuote` last**");
  });

  it("shows the invariant's id, relationship, surfaces, classes and sources", () => {
    expect(renderInvariant(invariant)).toBe(
      "**quote-first-invoice**: An accepted quote equals its first invoice.\n\n- **Surfaces:** quote API; invoice PDF\n- **Classes:** time, arithmetic\n- **Source:** api:components/quoting/operations/quotes/accept.rb; consistency",
    );
  });
});
