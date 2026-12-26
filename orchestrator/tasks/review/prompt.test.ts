import { describe, expect, it } from "vitest";
import { renderPrompt } from "../../test/fixtures.ts";
import { promptVars, type RepoPrBody } from "./prompt.ts";

const render = (prBodies: RepoPrBody[] = []) => renderPrompt("review", promptVars(prBodies));

describe("review's prompt", () => {
  it("renders with no placeholder left, on the ticket's branch", () => {
    expect(render()).not.toMatch(/\{\{/);
    expect(render()).toContain("`oscar/rec-123-show-the-refund-date-on-invoices`");
  });

  it("has review fix what it's sure of, commit, and leave pushing to the factory", () => {
    const prompt = render();
    expect(prompt).toMatch(/^4\. Fix the findings you're sure of/m);
    expect(prompt).toContain("## Fixed");
    expect(prompt).toContain("Commit prefix: `REC-123: `");
    expect(prompt).toContain("no push");
  });

  it("gives review every repo's PR body as context, without the factory's marker, and the ticket as the spec", () => {
    const prompt = render([
      { repo: "api", body: "## Decisions\n\n- Kept the old endpoint: Oscar asked.\n\n<!-- oscar-factory -->" },
      { repo: "app", body: "## Decisions\n\n- Hid the button.\n\n<!-- oscar-factory -->" },
    ]);
    expect(prompt).toContain("## The PR bodies\n\nContext, not the spec");
    expect(prompt).toContain('<pr-body repo="api">\n## Decisions\n\n- Kept the old endpoint: Oscar asked.\n</pr-body>');
    expect(prompt).toContain('<pr-body repo="app">\n## Decisions\n\n- Hid the button.\n</pr-body>');
    expect(prompt).not.toContain("<!-- oscar-factory -->");
    expect(prompt).toContain("the spec is the ticket above, read with the PR bodies' Decisions");
    expect(render()).not.toContain("## The PR bodies");
    expect(render([{ repo: "api", body: "<!-- oscar-factory -->" }])).not.toContain("## The PR bodies");
  });

  it("asks the review for factory-code-review, the review path and the missing-rules section", () => {
    const prompt = render();
    expect(prompt).toContain("`factory-code-review`");
    expect(prompt).toContain("`/home/daytona/artifacts/review.md`");
    expect(prompt).toContain("## Rules this review wanted and could not find");
    expect(prompt).toContain("The retro reads this list.");
  });

  it("keeps the review, its fixes and its verdicts to what the branch introduced", () => {
    expect(render()).toContain("Only what the branch introduced is in scope");
  });

  it("asks the review for the verdict headings the factory parses", () => {
    const prompt = render();
    expect(prompt).toContain("## Standards: PASS | CHANGES REQUESTED");
    expect(prompt).toContain("## Spec: PASS | CHANGES REQUESTED");
  });
});

describe("review's prompt on a bulk parent", () => {
  const batch = [
    { identifier: "REC-41", title: "Count drafts", url: "https://linear.app/x/REC-41", description: "Drafts count toward the total.", state: "done" as const },
    { identifier: "REC-42", title: "Dropped", url: "https://linear.app/x/REC-42", description: "Never mind.", state: "cancelled" as const },
  ];

  it("adds the batch: the parent as the spec, the sub-tickets checked against it and each other", () => {
    const prompt = renderPrompt("review", promptVars([], batch));
    expect(prompt).toContain("## The batch");
    expect(prompt).toContain("The parent ticket above is the spec");
    expect(prompt).toContain("the sub-tickets against each other");
    expect(prompt).toContain("### [REC-41](https://linear.app/x/REC-41): Count drafts");
    expect(prompt).toContain("Drafts count toward the total.");
    expect(prompt).not.toContain("REC-42");
  });

  it("adds nothing for a ticket that isn't a bulk parent", () => {
    expect(render()).not.toContain("## The batch");
  });
});
