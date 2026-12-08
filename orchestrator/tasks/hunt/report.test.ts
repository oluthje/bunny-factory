import { describe, expect, it } from "vitest";
import type { KnownDefect } from "../qa/defects.ts";
import { defect, flow, result, uploaded } from "./fixtures.ts";
import { type DefectTicket, renderSummary } from "./report.ts";

const knownDefect = (ref: string, done: boolean): KnownDefect => ({ ref, ticketId: `id-${ref}`, url: `https://linear.app/bunnyinc/issue/${ref}`, title: "t", done, text: "" });
const known = new Map([
  ["REC-77", knownDefect("REC-77", false)],
  ["REC-60", knownDefect("REC-60", true)],
  ["REC-50", knownDefect("REC-50", false)],
]);
const uploads = uploaded("coupon-invoice.png", "quote.png", "invoice.pdf", "tooltip.png", "renewal.png");
const shas = { api: "abc1234def", app: "def5678abc" };
const invariant = "quote-first-invoice";

describe("renderSummary", () => {
  const r = result({
    flows: [
      flow(),
      flow({ name: "Upgrade mid-period", class: "time", result: "defect", defect: 1, evidence: [] }),
      flow({ name: "Renewal after accept", class: "state-order", knownAs: "REC-50", knownNote: "One invoice, as quoted.", evidence: [{ file: "renewal.png", note: "" }] }),
      flow({ name: "Accept twice", class: "repetition", result: "defect", defect: 2, evidence: [] }),
      flow({ name: "Pay in EUR", class: "arithmetic", result: "blocked", blockedBy: "Looked-up currency rates", evidence: [] }),
      flow({ name: "Backdated quote", class: "time", result: "not-reached", evidence: [] }),
      flow({ name: "Accept after downgrade", class: "state-order", result: "defect", defect: 3, evidence: [] }),
      flow({ name: "Accept in two tabs", class: "repetition", result: "defect", defect: 4, evidence: [] }),
    ],
    defects: [
      defect(),
      defect({ title: "Accepting twice raises two invoices", tier: "Core", knownAs: "REC-77", labels: [], numbers: [], fastForward: true }),
      defect({ title: "Downgrade credit $10.00, invoice credit $0.00", knownAs: "REC-60" }),
      defect({ title: "Two tabs accept the quote twice", tier: "Core" }),
    ],
    nitpicks: [{ what: "The PDF button has no tooltip", where: "Quote page", area: "Quotes", evidence: [{ file: "tooltip.png", note: "" }] }],
    openQuestions: [{ question: "Does proration count the change day?", saw: "The invoice prorates 15 of 31 days." }],
    needsHuman: ["Declined card on accept: DemoPay always succeeds."],
  });
  const tickets: DefectTicket[] = [
    { identifier: "REC-9601", url: "https://linear.app/bunnyinc/issue/REC-9601", filed: true },
    { identifier: "REC-77", url: "https://linear.app/bunnyinc/issue/REC-77", filed: false },
    { identifier: "REC-9602", url: "https://linear.app/bunnyinc/issue/REC-9602", filed: true },
    { identifier: "REC-9590", url: "https://linear.app/bunnyinc/issue/REC-9590", filed: false },
  ];
  const text = renderSummary({ invariant, result: r, uploads, known, tickets, branch: "main", shas });

  it("opens with the invariant and the counts", () => {
    expect(text.split("\n")[0]).toBe("**Hunt** of `quote-first-invoice` on `main`: 8 flows · 2 passed · 4 hit a defect · 1 blocked · 1 not reached · 2 tickets filed · 2 known still reproduce · 1 nitpick · 1 open question");
  });

  it("has a row per flow with its class, result and evidence", () => {
    expect(text).toContain("| Flow | Class | Result | Evidence |");
    expect(text).toContain("| Quote with a 10% coupon, accepted and applied | arithmetic | ✅ Passed | [coupon-invoice.png](https://uploads.linear.app/coupon-invoice.png) |");
    expect(text).toContain("| Upgrade mid-period | time | ❌ New: [REC-9601](https://linear.app/bunnyinc/issue/REC-9601) (Critical) |  |");
    expect(text).toContain("| Accept twice | repetition | ❌ Known: [REC-77](https://linear.app/bunnyinc/issue/REC-77), still reproduces (Core) |  |");
    expect(text).toContain("| Accept after downgrade | state-order | ❌ Regression: [REC-9602](https://linear.app/bunnyinc/issue/REC-9602) (Critical) |  |");
    expect(text).toContain("| Accept in two tabs | repetition | ❌ Filed meanwhile: [REC-9590](https://linear.app/bunnyinc/issue/REC-9590), still reproduces (Core) |  |");
    expect(text).toContain("| Renewal after accept | state-order | ✅ Passed · REC-50 no longer reproduces |");
    expect(text).toContain("| Pay in EUR | arithmetic | ⛔ Blocked: Looked-up currency rates |  |");
    expect(text).toContain("| Backdated quote | time | ⏭ Not reached (time) |  |");
  });

  it("links each defect to its ticket, and no longer carries it in full", () => {
    expect(text).toContain(
      [
        "### Defects",
        "",
        "1. [REC-9601](https://linear.app/bunnyinc/issue/REC-9601): Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade · Critical · filed",
        "2. [REC-77](https://linear.app/bunnyinc/issue/REC-77): Accepting twice raises two invoices · Core · known, commented",
        "3. [REC-9602](https://linear.app/bunnyinc/issue/REC-9602): Downgrade credit $10.00, invoice credit $0.00 · Critical · filed, a regression of [REC-60](https://linear.app/bunnyinc/issue/REC-60)",
        "4. [REC-9590](https://linear.app/bunnyinc/issue/REC-9590): Two tabs accept the quote twice · Core · filed meanwhile by another run, commented",
      ].join("\n"),
    );
    expect(text).not.toContain("**Steps**");
  });

  it("says which known defects reproduced and which no longer do", () => {
    expect(text).toContain("### Known defects");
    expect(text).toContain("- [REC-77](https://linear.app/bunnyinc/issue/REC-77): still reproduces, defect 2");
    expect(text).toContain("- [REC-60](https://linear.app/bunnyinc/issue/REC-60): regression, defect 3");
    expect(text).toContain("- [REC-50](https://linear.app/bunnyinc/issue/REC-50): no longer reproduces (Renewal after accept). One invoice, as quoted. · [renewal.png](https://uploads.linear.app/renewal.png)");
  });

  it("lists the nitpicks, the open questions and what needs a human", () => {
    expect(text).toContain("### Nitpicks\n\n- The PDF button has no tooltip · Quote page · Quotes · [tooltip.png](https://uploads.linear.app/tooltip.png)");
    expect(text).toContain("### Open questions\n\n1. **Does proration count the change day?** The run saw: The invoice prorates 15 of 31 days.");
    expect(text).toContain("### Needs a human\n\n- Declined card on accept: DemoPay always succeeds.");
  });

  it("ends with the commits tested", () => {
    expect(text.trimEnd().split("\n").at(-1)).toBe("**Commits tested:** `main` (api `abc1234`, app `def5678`)");
  });

  it("says none for an empty section, so a reader knows it was looked at", () => {
    const quiet = renderSummary({ invariant, result: result(), uploads, known, tickets: [], branch: "main", shas: {} });
    expect(quiet).toContain("### Defects\n\nNone.");
    expect(quiet).toContain("### Nitpicks\n\nNone.");
    expect(quiet).toContain("### Open questions\n\nNone.");
    expect(quiet).toContain("### Needs a human\n\nNone.");
    expect(quiet).not.toContain("### Known defects");
    expect(quiet).toContain("**Commits tested:** `main`");
  });
});
