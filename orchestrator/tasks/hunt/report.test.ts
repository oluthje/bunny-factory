import { describe, expect, it } from "vitest";
import type { KnownDefect } from "../qa/defects.ts";
import { defect, flow, result, uploaded } from "./fixtures.ts";
import { renderDefect, renderSummary, sourceWords } from "./report.ts";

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
    ],
    defects: [defect(), defect({ title: "Accepting twice raises two invoices", tier: "Core", knownAs: "REC-77", labels: [], numbers: [], fastForward: true })],
    nitpicks: [{ what: "The PDF button has no tooltip", where: "Quote page", area: "Quotes", evidence: [{ file: "tooltip.png", note: "" }] }],
    openQuestions: [{ question: "Does proration count the change day?", saw: "The invoice prorates 15 of 31 days." }],
    needsHuman: ["Declined card on accept: DemoPay always succeeds."],
  });
  const text = renderSummary({ invariant, result: r, uploads, known, branch: "main", shas });

  it("opens with the invariant and the counts", () => {
    expect(text.split("\n")[0]).toBe("**Hunt** of `quote-first-invoice` on `main`: 6 flows · 2 passed · 2 hit a defect · 1 blocked · 1 not reached · 1 nitpick · 1 open question");
  });

  it("has a row per flow with its class, result and evidence", () => {
    expect(text).toContain("| Flow | Class | Result | Evidence |");
    expect(text).toContain("| Quote with a 10% coupon, accepted and applied | arithmetic | ✅ Passed | [coupon-invoice.png](https://uploads.linear.app/coupon-invoice.png) |");
    expect(text).toContain("| Upgrade mid-period | time | ❌ Defect 1 (Critical) |  |");
    expect(text).toContain("| Renewal after accept | state-order | ✅ Passed · REC-50 no longer reproduces |");
    expect(text).toContain("| Pay in EUR | arithmetic | ⛔ Blocked: Looked-up currency rates |  |");
    expect(text).toContain("| Backdated quote | time | ⏭ Not reached (time) |  |");
  });

  it("lists each defect in full, numbered as the rows name them", () => {
    expect(text).toContain("### Defects");
    expect(text).toContain("#### 1. Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade");
    expect(text).toContain("#### 2. Accepting twice raises two invoices");
    expect(text.indexOf("#### 1.")).toBeLessThan(text.indexOf("#### 2."));
  });

  it("says which known defects reproduced and which no longer do", () => {
    expect(text).toContain("### Known defects");
    expect(text).toContain("- [REC-77](https://linear.app/bunnyinc/issue/REC-77): still reproduces, defect 2");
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
    const quiet = renderSummary({ invariant, result: result(), uploads, known, branch: "main", shas: {} });
    expect(quiet).toContain("### Defects\n\nNone.");
    expect(quiet).toContain("### Nitpicks\n\nNone.");
    expect(quiet).toContain("### Open questions\n\nNone.");
    expect(quiet).toContain("### Needs a human\n\nNone.");
    expect(quiet).not.toContain("### Known defects");
    expect(quiet).toContain("**Commits tested:** `main`");
  });
});

describe("renderDefect", () => {
  it("gives the tier, steps, expected with its source, actual, numbers, evidence, where and reproduced", () => {
    const text = renderDefect(defect(), uploads, known).join("\n");
    expect(text).toContain("Accepting a quote that upgrades a plan mid-period");
    expect(text).toContain("**Tier:** Critical · **Area:** Quotes › Applying");
    expect(text).toContain("1. Given: account Acme on Pro monthly since 2026-12-01\n2. Create a quote");
    expect(text).toContain("**Expected:** The first invoice's total is the quote's amount due, $1,204.50. (Source: the invariant list, `quote-first-invoice`)");
    expect(text).toContain("**Actual:** The first invoice's total is $1,200.00.");
    expect(text).toContain("| quote API amountDue | $1,204.50 |\n| invoice PDF total | $1,200.00 |");
    expect(text).toContain("![quote.png](https://uploads.linear.app/quote.png)");
    expect(text).toContain("- [invoice.pdf](https://uploads.linear.app/invoice.pdf) (total $1,200.00)");
    expect(text).toContain("**Where:** `api/components/quoting/operations/quotes/apply_changes.rb:88`");
    expect(text).toContain("**Reproduced:** 3/3");
    expect(text).toContain("**Labels:** Quoting, API");
    expect(text).not.toContain("account fast forward");
  });

  it("says when it was reached under account fast forward", () => {
    expect(renderDefect(defect({ fastForward: true }), uploads, known)).toContain("Reproduced under account fast forward.");
  });

  it("names the known defect it matched, or the done one it regresses", () => {
    expect(renderDefect(defect({ knownAs: "REC-77" }), uploads, known)).toContain("Known: [REC-77](https://linear.app/bunnyinc/issue/REC-77), still reproduces.");
    expect(renderDefect(defect({ knownAs: "REC-60" }), uploads, known)).toContain("Regression of [REC-60](https://linear.app/bunnyinc/issue/REC-60).");
  });
});

describe("sourceWords", () => {
  it("names each kind of source, and gives arithmetic and consistency their reason", () => {
    expect(sourceWords({ kind: "docs", ref: "guide/tour/quoting/applying-a-quote.md" })).toBe("the docs, `guide/tour/quoting/applying-a-quote.md`");
    expect(sourceWords({ kind: "schema", ref: "Quote.amountDue" })).toBe("api/schema.graphql, `Quote.amountDue`");
    expect(sourceWords({ kind: "spec", ref: "api/spec/quotes/accept_spec.rb:40" })).toBe("a spec, `api/spec/quotes/accept_spec.rb:40`");
    expect(sourceWords({ kind: "ticket", ref: "REC-12" })).toBe("ticket REC-12");
    expect(sourceWords({ kind: "arithmetic", ref: "the lines sum to $1,204.50" })).toBe("arithmetic: the lines sum to $1,204.50");
    expect(sourceWords({ kind: "consistency", ref: "the PDF and the API disagree" })).toBe("consistency: the PDF and the API disagree");
  });
});
