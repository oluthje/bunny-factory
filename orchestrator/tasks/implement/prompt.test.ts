import { describe, expect, it } from "vitest";
import { factory, findingsComment as findings, oscar, renderPrompt } from "../../test/fixtures.ts";
import { promptVars, renderSpec, renderThread, reviewNext } from "./prompt.ts";

const SPEC = "## Verdict: human-needed\n\n## Spec\n\n### Behaviour\n\nShows the date.\n\n### Done when\n\n- [ ] It shows.\n\n## Claims\n\nTrue.";

const render = (feedback: string | null = null, thread = "") => renderPrompt("implement", promptVars({ feedback, thread, base: "main", skipReview: null }));

describe("implement's prompt", () => {
  it("renders both modes with no placeholder left", () => {
    expect(render()).not.toMatch(/\{\{/);
    expect(render("F")).not.toMatch(/\{\{/);
    expect(render()).toContain("`oscar/rec-123-show-the-refund-date-on-invoices`");
  });

  it("says once, up front, what the spec is and which part wins", () => {
    expect(render()).toContain("Oscar's comments win, then the Explore spec, then the ticket");
  });

  it("has implement review and fix its own work as a numbered step", () => {
    expect(render()).toMatch(/^5\. `factory-code-review`/m);
  });

  it("asks for a PR body per changed repo, and a note when there's no PR", () => {
    const prompt = render();
    expect(prompt).toContain("`/home/daytona/artifacts/pr-body-<repo>.md`");
    expect(prompt).toContain("write one PR body for each repo where");
    expect(prompt).toContain("say what happened in `/home/daytona/artifacts/pr-body.md`");
  });

  it("renders create mode with no feedback section", () => {
    const prompt = render();
    expect(prompt).toContain("in **create** mode");
    expect(prompt).toContain("checked out from an up-to-date `main` in every repo");
    expect(prompt).not.toContain("## Feedback for this round");
  });

  it("gives implement the explore findings after the ticket", () => {
    const prompt = render(null, "## Explore findings\n\nContext, not the spec");
    expect(prompt.indexOf("## Explore findings")).toBeGreaterThan(prompt.indexOf("## Ticket REC-123"));
    expect(prompt.indexOf("## Explore findings")).toBeLessThan(prompt.indexOf("## Run values"));
  });

  it("renders update mode with the feedback on top of the spec, which still holds", () => {
    const prompt = render("#### T1: `api/a.rb:3`\n\n**Oscar:**\n\n> Rename this.");
    expect(prompt).toContain("in **update** mode");
    expect(prompt).toContain("checked out at the PR's current head");
    expect(prompt).toContain("## Feedback for this round");
    expect(prompt).toContain("The spec still holds; the feedback section below is what to change this round.");
    expect(prompt).toContain("> Rename this.");
    expect(prompt).toContain("No rebase, amend, reset or squash");
  });

  it("leaves {{ in feedback alone: values aren't templates", () => {
    expect(render("> uses {{ handlebars }}")).toContain("> uses {{ handlebars }}");
  });
});

describe("renderThread", () => {
  it("is empty when the ticket has no comments of Oscar's and was never explored", () => {
    expect(renderThread([])).toBe("");
    expect(renderThread([factory("Picked up `oscar-factory:implement`.", "2026-11-18T10:00:00Z")])).toBe("");
  });

  it("gives Oscar's comments when the ticket was never explored", () => {
    const out = renderThread([
      oscar("The toggle should be on.", "2026-11-18T10:00:00Z"),
      factory("Picked up `oscar-factory:implement`.", "2026-11-18T10:01:00Z"),
    ]);
    expect(out).toContain("## Oscar's comments");
    expect(out).toContain("2026-11-18:\n\n> The toggle should be on.");
    expect(out).not.toContain("## Explore findings");
    expect(out).not.toContain("Picked up");
    expect(out).not.toContain("## Oscar's answers");
    expect(out).not.toContain("explore run");
  });

  it("gives findings with no spec as context, without the marker line, then Oscar's comments from before and after them", () => {
    const out = renderThread([
      oscar("The toggle should be on.", "2026-11-17T09:00:00Z"),
      findings("## Verdict: human-needed\n\n## Open questions\n\n- Which date?", "2026-11-18T11:00:00Z"),
      oscar("Use the invoice date.", "2026-11-18T12:00:00Z"),
    ]);
    expect(out).toContain("## Explore findings\n\nContext, not the spec");
    expect(out).toContain('<findings date="2026-11-18">\n## Verdict: human-needed');
    expect(out).not.toContain("🏭");
    expect(out.indexOf("## Oscar's comments")).toBeGreaterThan(out.indexOf("## Explore findings"));
    expect(out).not.toContain("## Explore spec");
    expect(out.indexOf("> The toggle should be on.")).toBeLessThan(out.indexOf("## Oscar's answers"));
    expect(out.indexOf("## Oscar's answers")).toBeLessThan(out.indexOf("> Use the invoice date."));
  });

  it("gives findings with a spec as the explore spec, then Oscar's answers, even from the same day", () => {
    const out = renderThread([findings(SPEC, "2026-11-18T11:00:00Z"), oscar("Use the invoice date.", "2026-11-18T12:00:00Z")]);
    expect(out).toContain("## Explore spec\n\nWritten by an explore run");
    expect(out).not.toContain("Context, not the spec");
    expect(out).toContain("### Done when\n\n- [ ] It shows.");
    expect(out).toContain("## Oscar's answers");
    expect(out).not.toContain("## Oscar's comments");
  });

  it("has no comments section when Oscar hasn't commented", () => {
    expect(renderThread([findings("## Verdict: easy-call", "2026-11-18T11:00:00Z")])).not.toContain("## Oscar's comments");
  });
});

describe("renderSpec", () => {
  it("gives an update the spec, without Oscar's comments, which its feedback has", () => {
    const out = renderSpec([findings(SPEC, "2026-11-18T11:00:00Z"), oscar("Use the invoice date.", "2026-11-18T12:00:00Z")]);
    expect(out).toContain("## Explore spec");
    expect(out).toContain("the branch already has Oscar's choice: keep it");
    expect(out).not.toContain("Use the invoice date.");
  });

  it("is empty when the ticket was never explored, or its findings have no spec", () => {
    expect(renderSpec([oscar("Hi", "2026-11-18T11:00:00Z")])).toBe("");
    expect(renderSpec([findings("## Verdict: easy-call", "2026-11-18T11:00:00Z")])).toBe("");
  });
});

describe("reviewNext", () => {
  it("promises a review run when nothing skips it", () => {
    expect(reviewNext(null)).toContain("the factory starts a separate `review` run");
  });

  it("says no review run follows when skip-review is on, and where", () => {
    expect(reviewNext("parent")).toContain("No `review` run follows: `oscar-factory:skip-review` is on its parent");
    expect(reviewNext("ticket")).toContain("is on the ticket");
    expect(reviewNext("ticket")).not.toContain("starts a separate");
  });

  it("fills step 5 of the prompt", () => {
    const text = renderPrompt("implement", promptVars({ feedback: null, thread: "", base: "main", skipReview: "parent" }));
    expect(text).toContain("No `review` run follows");
    expect(text).not.toContain("{{reviewNext}}");
  });
});
