import { describe, expect, it } from "vitest";
import { ticket } from "../../test/fixtures.ts";
import { allBodies, bodyFor, prBody, prTitle } from "./pr.ts";

describe("the PR", () => {
  it("titles the PR with the ticket", () => {
    expect(prTitle(ticket())).toBe("REC-123: Show the refund date on invoices");
  });

  it("links the ticket and includes the agent's body in the PR body", () => {
    const body = prBody(ticket(), "Added the date.", "run-1");
    expect(body).toContain("https://linear.app/bunnyinc/issue/REC-123");
    expect(body).toContain("Added the date.");
    expect(body).toContain("run-1");
    expect(body).not.toContain("other PR");
  });

  it("links the ticket's PRs in other repos", () => {
    const app = "https://github.com/bunnyapp/app/pull/2";
    const portal = "https://github.com/bunnyapp/portal/pull/3";
    expect(prBody(ticket(), "Added the date.", "run-1", [app])).toContain(`The ticket's other PR: [bunnyapp/app#2](${app}).`);
    expect(prBody(ticket(), "Added the date.", "run-1", [app, portal])).toContain(`The ticket's other PRs: [bunnyapp/app#2](${app}), [bunnyapp/portal#3](${portal}).`);
  });
});

describe("the agent's bodies", () => {
  const bodies = { api: "Api part.\n", app: "App part.\n", portal: "", prBody: "" };

  it("gives each PR its own repo's body, and none to a repo the agent wrote none for", () => {
    expect(bodyFor(bodies, "api")).toBe("Api part.");
    expect(bodyFor(bodies, "app")).toBe("App part.");
    expect(bodyFor({ ...bodies, prBody: "A note." }, "portal")).toBe("");
    expect(bodyFor(bodies, "kong")).toBe("");
  });

  it("falls back to the one shared body only when no repo has its own", () => {
    expect(bodyFor({ prBody: "Both parts." }, "api")).toBe("Both parts.");
    expect(bodyFor({ api: "", app: "", prBody: "Both parts." }, "app")).toBe("Both parts.");
  });

  it("joins everything written, for the ticket", () => {
    expect(allBodies(bodies)).toBe("Api part.\n\nApp part.");
    expect(allBodies({ api: "", prBody: "Nothing to do." })).toBe("Nothing to do.");
    expect(allBodies({ api: "", prBody: "" })).toBe("");
  });
});
