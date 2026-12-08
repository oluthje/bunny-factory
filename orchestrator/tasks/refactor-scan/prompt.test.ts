import { describe, expect, it } from "vitest";
import { renderPrompt } from "../../test/fixtures.ts";
import { promptVars } from "./prompt.ts";

describe("refactor-scan's prompt", () => {
  it("renders read-only on origin/main, with both paths, the earlier candidates, the card's shape, the bar and the cap", () => {
    const prompt = renderPrompt("refactor-scan", promptVars("- **Invoice totals** (REC-1, open)"));
    expect(prompt).not.toMatch(/\{\{/);
    expect(prompt).toContain("at `origin/main`, detached");
    expect(prompt).toContain("Findings path: `/home/daytona/artifacts/refactor-findings.md`");
    expect(prompt).toContain("Report path: `/home/daytona/artifacts/refactor-report.html`");
    expect(prompt).toContain("- **Invoice totals** (REC-1, open)");
    expect(prompt).toContain("**Friction removed:** <1–5>");
    expect(prompt).toContain("**Blast radius:** <1–5>");
    expect(prompt).toContain("by at least 2");
    expect(prompt).toContain("at most 3");
  });

  it("reads the skill by path, since the Skill tool won't load it", () => {
    expect(renderPrompt("refactor-scan", promptVars(""))).toContain("~/.claude/skills/refactor-codebase/SKILL.md");
  });

  it("overrides the skill's local-only parts: the report goes to the report path, and nothing is opened", () => {
    const prompt = renderPrompt("refactor-scan", promptVars(""));
    expect(prompt).toContain("not under `$TMPDIR`");
    expect(prompt).toContain("Don't `open` it");
  });
});
