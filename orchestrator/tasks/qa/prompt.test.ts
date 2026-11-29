import { describe, expect, it } from "vitest";
import { renderPrompt } from "../../test/fixtures.ts";
import { skillSection } from "../../src/prompt.ts";
import { KNOWN_DEFECTS } from "./defects.ts";
import { FINDINGS, promptVars, renderMode } from "./prompt.ts";

describe("qa's prompt", () => {
  const runnerGaps = skillSection("factory-stack", "Runner gaps");
  const prompt = renderPrompt("qa", promptVars({ mode: "RELEASE", knownCount: "KNOWN", labelRules: "LABELS", runnerGaps }));

  it("fills every placeholder: the mode section, known defects' count and their file, label rules, runner gaps and findings path", () => {
    expect(prompt).toContain("RELEASE");
    expect(prompt).toContain("KNOWN");
    expect(prompt).toContain("LABELS");
    expect(prompt).toContain(KNOWN_DEFECTS);
    expect(prompt).toContain(`Findings path: \`${FINDINGS}\``);
    expect(prompt).not.toMatch(/\{\{\w+\}\}/);
  });

  it("carries factory-stack's runner gaps, so the list lives in one place", () => {
    expect(runnerGaps).toMatch(/^What production does that the runner can't/);
    expect(runnerGaps).toContain("Gateway rate limits");
    expect(prompt).toContain(runnerGaps);
  });

  it("hunts the release changes only to verify fixes, and the area's own code to find bugs", () => {
    const verify = renderMode("verify", "CHANGES");
    expect(verify).toMatch(/^## Mode: verify fixes/);
    expect(verify).toContain("### Release changes\n\nCHANGES");
    const find = renderMode("find", "CHANGES");
    expect(find).toMatch(/^## Mode: find bugs/);
    expect(find).not.toContain("CHANGES");
    expect(find).toContain("this area's own code");
  });
});
