import { describe, expect, it } from "vitest";
import { branchOf, flowsOf, focusOf, interfaceOf, modeOf, renderScope, type ScopeDescription, scopeTitle } from "./scope.ts";

describe("branchOf", () => {
  it("reads the branch from the **Branch:** line", () => {
    expect(branchOf("**Branch:** release/2026-11-25\n**Area:** Portal checkout")).toBe("release/2026-11-25");
  });

  it("takes the branch in backticks too", () => {
    expect(branchOf("Focus: billing.\n\n**Branch:** `production`")).toBe("production");
  });

  it("is null without the line, so the run takes main", () => {
    expect(branchOf("Billing, portal checkout and the subscriptions API.")).toBeNull();
  });

  it("ignores the word inside a sentence", () => {
    expect(branchOf("The **Branch:** line is optional.")).toBeNull();
  });
});

describe("interfaceOf", () => {
  it("reads whether the QA scope covers the UI, the API or both", () => {
    expect(interfaceOf("**Branch:** production\n**Area:** Quotes\n**Interface:** UI and API\n")).toBe("UI and API");
    expect(interfaceOf("**Interface:** UI")).toBe("UI");
    expect(interfaceOf("**Interface:** API")).toBe("API");
  });

  it("is null when a hand-filed QA scope doesn't say", () => {
    expect(interfaceOf("**Branch:** main\nCheck the portal.")).toBeNull();
  });
});

describe("renderScope", () => {
  const scope: ScopeDescription = {
    branch: "release/2026-11-25",
    mode: "verify",
    area: "Portal checkout",
    interface: "UI and API",
    flows: ["Guest checkout with card, single plan", "Checkout with coupon, then plan change"],
    releaseChanges: ['api#1234 "Prorate on plan change" (REC-88)'],
    ownedElsewhere: [{ what: "Invoice PDFs, refunds", owner: "QA: Billing (REC-201)" }],
  };

  it("writes the description docs/qa-design.md shows, which qa reads its branch from", () => {
    const text = renderScope(scope);
    expect(text).toBe(
      [
        "**Branch:** release/2026-11-25",
        "**Mode:** verify fixes",
        "**Area:** Portal checkout",
        "**Interface:** UI and API",
        "",
        "**Flows**",
        "1. Guest checkout with card, single plan",
        "2. Checkout with coupon, then plan change",
        "",
        "**Release changes in this area**",
        '- api#1234 "Prorate on plan change" (REC-88)',
        "",
        "**Owned by another QA scope**",
        "- Invoice PDFs, refunds → QA: Billing (REC-201)",
      ].join("\n"),
    );
    expect(branchOf(text)).toBe("release/2026-11-25");
    expect(modeOf(text)).toBe("verify");
  });

  it("leaves out what no other QA scope owns", () => {
    expect(renderScope({ ...scope, ownedElsewhere: [], releaseChanges: [] })).toMatch(/\*\*Release changes in this area\*\*\nNone\.$/);
  });

  it("titles a filed QA scope by its area", () => {
    expect(scopeTitle("Billing")).toBe("QA: Billing");
  });
});

describe("flowsOf", () => {
  it("reads the numbered flows under **Flows**, as renderScope writes them", () => {
    const text = renderScope({ branch: "main", mode: "find", area: "Quotes", interface: "UI", flows: ["Add a product (UI)", "Edit a charge (UI)"], releaseChanges: [], ownedElsewhere: [] });
    expect(flowsOf(text)).toEqual(["Add a product (UI)", "Edit a charge (UI)"]);
  });

  it("is empty without the heading", () => {
    expect(flowsOf("Check the portal.\n1. Not a flow")).toEqual([]);
  });
});

describe("modeOf", () => {
  it("reads the **Mode:** line", () => {
    expect(modeOf("**Branch:** release/1\n**Mode:** verify fixes")).toBe("verify");
    expect(modeOf("**Branch:** main\n**Mode:** find bugs")).toBe("find");
  });

  it("finds bugs when the ticket doesn't say", () => {
    expect(modeOf("**Branch:** main\nCheck the portal.")).toBe("find");
  });
});

describe("focusOf", () => {
  it("reads the focus line, and none when it's missing or says none", () => {
    expect(focusOf("**Branch:** main\n\nFocus: billing, portal checkout")).toBe("billing, portal checkout");
    expect(focusOf("**Branch:** main\n\nFocus: none")).toBeNull();
    expect(focusOf("**Branch:** main")).toBeNull();
  });
});
