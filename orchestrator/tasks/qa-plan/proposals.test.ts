import { describe, expect, it } from "vitest";
import { linearComment } from "../../src/logic.ts";
import { oscar } from "../../test/fixtures.ts";
import { anyProposed, filedByArea, latestProposals, needsHumanOf, oscarReplied, parseProposals, PROPOSALS_TAG, renderProposals, scopeDescription, toFile, type Filed, type Proposals, type Scope } from "./proposals.ts";

const scope = (over: Partial<Scope> = {}): Scope => ({
  number: 1,
  area: "Portal checkout",
  interface: "UI and API",
  flows: ["Guest checkout with card, single plan (UI)", "Create a checkout session (API)"],
  releaseChanges: [],
  ownedElsewhere: [],
  accepted: false,
  ...over,
});
const proposals = (scopes: Scope[], needsHuman: string[] = []): Proposals => ({ scopes, needsHuman });
const output = (p: unknown) => JSON.stringify({ subtype: "success", structured_output: p });

describe("parseProposals", () => {
  const two = proposals([scope({ ownedElsewhere: [{ what: "Refunds", owner: 2 }] }), scope({ number: 2, area: "Billing", interface: "UI", flows: ["Refund a paid invoice (UI)"] })]);

  it("wants every flow of a QA scope still proposed marked, and the marks to match its interface", () => {
    const bad = parseProposals(output(proposals([scope({ interface: "API", flows: ["Guest checkout (UI)", "Export invoices"] })])), false);
    expect(!bad.ok && bad.error).toContain("end every flow in `(UI)` or `(API)`; `Export invoices` has neither.");
    expect(!bad.ok && bad.error).toContain("its interface is `API`, but its flows are marked `UI`.");
  });

  it("refuses a QA scope still proposed that won't fit one qa run, and leaves an accepted one as Oscar accepted it", () => {
    const flows = Array.from({ length: 9 }, (_, i) => `Card input ${i + 1} (UI)`);
    const big = parseProposals(output(proposals([scope({ interface: "UI", flows })])), false);
    expect(!big.ok && big.error).toContain("QA scope 1 (Portal checkout) is 72 minutes of flows, over the 64 a QA scope may have: split it in two.");
    expect(parseProposals(output(proposals([scope({ interface: "UI", flows: flows.slice(1) })])), false).ok).toBe(true);
    expect(parseProposals(output(proposals([scope({ accepted: true, flows: ["Unmarked, from before marks"] })])), true).ok).toBe(true);
  });

  it("accepts proposals whose numbers, areas and owners add up", () => {
    expect(parseProposals(output(two), false)).toEqual({ ok: true, proposals: two });
  });

  it("wants numbers and areas unique, and every owner another QA scope", () => {
    const bad = parseProposals(output(proposals([scope({ ownedElsewhere: [{ what: "Refunds", owner: 3 }] }), scope({ area: "portal checkout" })])), false);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toContain("Number 1 is used twice.");
      expect(bad.error).toContain("Area `portal checkout` is used twice");
      expect(bad.error).toContain("owned by 3, which isn't another QA scope");
    }
  });

  it("wants each flow in exactly one QA scope", () => {
    const bad = parseProposals(output(proposals([scope(), scope({ number: 2, area: "Billing", flows: ["guest checkout with card, single plan (ui)"] })])), false);
    expect(!bad.ok && bad.error).toContain("is in QA scopes 1 and 2");
  });

  it("accepts nothing before Oscar has replied", () => {
    const accepted = output(proposals([scope({ accepted: true })]));
    expect(parseProposals(accepted, false).ok).toBe(false);
    expect(parseProposals(accepted, true).ok).toBe(true);
  });
});

describe("filing", () => {
  const p = proposals([
    scope({ accepted: true, ownedElsewhere: [{ what: "Invoice PDFs, refunds", owner: 2 }] }),
    scope({ number: 2, area: "Billing", accepted: true, flows: ["Refund a paid invoice"] }),
    scope({ number: 3, area: "Settings", interface: "UI", flows: ["Rename the company (UI)"] }),
  ]);

  it("files what Oscar accepted and isn't filed yet", () => {
    expect(toFile(p, { billing: { id: "b", identifier: "REC-201", url: "u", cancelled: false } }).map((s) => s.area)).toEqual(["Portal checkout"]);
  });

  it("never files one again, even cancelled, matching its title whatever the case", () => {
    const filed = filedByArea(p, [{ id: "b", identifier: "REC-201", url: "u", title: "qa: billing", state: "cancelled" }]);
    expect(filed).toEqual({ billing: { id: "b", identifier: "REC-201", url: "u", cancelled: true } });
    expect(toFile(p, filed).map((s) => s.area)).toEqual(["Portal checkout"]);
  });

  it("names each owner by its title and, once filed, its ticket", () => {
    expect(scopeDescription(p.scopes[0]!, p, "main", "find", {})).toMatch(/- Invoice PDFs, refunds → QA: Billing$/);
    expect(scopeDescription(p.scopes[0]!, p, "main", "find", { billing: { id: "b", identifier: "REC-201", url: "u", cancelled: false } })).toContain(
      "- Invoice PDFs, refunds → QA: Billing (REC-201)",
    );
  });

  it("posts the filed QA scopes first, linked, then each one still proposed folded, then what needs a human", () => {
    const text = renderProposals(
      { ...p, needsHuman: ["Invoice emails: third-party APIs unreachable"] },
      "release/2026-11-25",
      "verify",
      { billing: { id: "b", identifier: "REC-201", url: "https://linear/REC-201", cancelled: false } },
      "## Decisions\n\nSplit billing from checkout.",
    );
    expect(text).toMatch(/^\*\*QA scopes\*\* for `release\/2026-11-25`: 1 filed, 2 still proposed\.\n\n\*\*Filed\*\*\n\n- 2\. QA: Billing: \[REC-201\]\(https:\/\/linear\/REC-201\)\n\n\*\*Still proposed\*\*: 1, 3\n\n/);
    expect(text).toContain("+++ 1. QA: Portal checkout\n\n**Branch:** release/2026-11-25");
    expect(text).not.toContain("+++ 2. QA: Billing");
    expect(text).toContain("Reply with what to accept, change or drop");
    expect(text).toContain("+++ Run notes: the proposals as written\n\n## Decisions\n\nSplit billing from checkout.\n\n+++");
    expect(text).toContain("**Needs a human**\n\n- Invoice emails: third-party APIs unreachable");
  });

  it("on a first run lists the proposals alone", () => {
    const text = renderProposals(p, "main", "find", {}, "notes");
    expect(text).toMatch(/^\*\*QA scopes\*\* for `main`: 3 proposed\.\n\n\+\+\+ 1\. QA: Portal checkout/);
    expect(text).not.toContain("**Filed**");
    expect(text).not.toContain("**Still proposed**");
  });

  it("asks nothing once every QA scope is filed, cancelled ones too", () => {
    const all: Filed = {
      "portal checkout": { id: "a", identifier: "REC-200", url: "u0", cancelled: false },
      billing: { id: "b", identifier: "REC-201", url: "u1", cancelled: false },
      settings: { id: "c", identifier: "REC-202", url: "u2", cancelled: true },
    };
    expect(anyProposed(p, all)).toBe(false);
    expect(anyProposed(p, { billing: all.billing! })).toBe(true);
    const text = renderProposals(p, "main", "find", all, "notes");
    expect(text).toMatch(/^\*\*QA scopes\*\* for `main`: 3 filed\. Nothing is left to accept\./);
    expect(text).toContain("- 3. QA: Settings: [REC-202](u2) (cancelled)");
    expect(text).not.toContain("Reply with");
    expect(text).not.toContain("**Still proposed**");
  });
});

describe("the thread", () => {
  const posted = (at: string) => ({ body: linearComment("**QA scopes** …", "run-1", PROPOSALS_TAG), createdAt: at, isMe: true });

  it("finds the latest proposals and every reply of Oscar's since the first, not the factory's", () => {
    const comments = [oscar("Plan it.", "2026-11-25T00:00:00Z"), posted("2026-11-25T01:00:00Z"), oscar("Accept 1.", "2026-11-25T02:00:00Z"), posted("2026-11-25T03:00:00Z"), oscar("Drop 3.", "2026-11-25T04:00:00Z")];
    expect(latestProposals(comments)?.proposals.createdAt).toBe("2026-11-25T03:00:00Z");
    expect(latestProposals(comments)?.replies.map((c) => c.body)).toEqual(["Accept 1.", "Drop 3."]);
    expect(latestProposals([])).toBeNull();
  });

  it("counts Oscar as having replied once he answered any proposals", () => {
    expect(oscarReplied([posted("2026-11-25T01:00:00Z")])).toBe(false);
    expect(oscarReplied([posted("2026-11-25T01:00:00Z"), oscar("Accept 1.", "2026-11-25T02:00:00Z"), posted("2026-11-25T03:00:00Z")])).toBe(true);
    expect(oscarReplied([oscar("Please plan this.", "2026-11-25T00:00:00Z")])).toBe(false);
  });
});

describe("needsHumanOf", () => {
  it("reads back the list renderProposals writes, for the QA verdict", () => {
    const text = renderProposals(proposals([scope()], ["Invoice emails: third-party APIs unreachable", "SSO: login route 502"]), "main", "find", {}, "notes");
    expect(needsHumanOf(text)).toEqual(["Invoice emails: third-party APIs unreachable", "SSO: login route 502"]);
    expect(needsHumanOf(renderProposals(proposals([scope()]), "main", "find", {}, "notes"))).toEqual([]);
  });
});
