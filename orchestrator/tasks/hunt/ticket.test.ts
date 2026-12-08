import { describe, expect, it } from "vitest";
import type { KnownDefect } from "../qa/defects.ts";
import { defect, flow, uploaded } from "./fixtures.ts";
import { type HuntRef, noLongerReproducesComment, PRIORITY_OF, renderTicket, reproducedComment, sourceWords, ticketTitle } from "./ticket.ts";

const uploads = uploaded("quote.png", "invoice.pdf", "renewal.png");
const hunt: HuntRef = {
  identifier: "REC-9600",
  url: "https://linear.app/bunnyinc/issue/REC-9600",
  invariant: "quote-first-invoice",
  tested: "`main` (api `abc1234`, app `def5678`)",
};
const done: KnownDefect = { ref: "REC-60", ticketId: "id-60", url: "https://linear.app/bunnyinc/issue/REC-60", title: "Old", done: true, text: "" };

describe("ticketTitle", () => {
  it("is the defect's title, which states the wrong numbers; a regression says so first", () => {
    expect(ticketTitle(defect(), null)).toBe("Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade");
    expect(ticketTitle(defect(), done)).toBe("Regression: Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade");
  });
});

describe("PRIORITY_OF", () => {
  it("files a Critical defect as Urgent and a Core one as High", () => {
    expect(PRIORITY_OF.Critical).toBe(1);
    expect(PRIORITY_OF.Core).toBe(2);
  });
});

describe("renderTicket", () => {
  const text = renderTicket({ defect: defect(), hunt, uploads, regressionOf: null });

  it("opens with the summary, then a Found by line naming the hunt ticket, the invariant and the commits tested", () => {
    expect(text.split("\n").slice(0, 5)).toEqual([
      "Accepting a quote that upgrades a plan mid-period raises a first invoice $4.50 short of the quote's total, so the customer is undercharged.",
      "",
      "**Found by:** the hunt of `quote-first-invoice` in [REC-9600](https://linear.app/bunnyinc/issue/REC-9600), on `main` (api `abc1234`, app `def5678`)",
      "",
      "**Tier:** Critical · **Area:** Quotes › Applying",
    ]);
  });

  it("gives Steps, Expected with its source, Actual, the numbers, Evidence, Where and Reproduced, in that order", () => {
    const order = ["**Steps**", "**Expected:**", "**Actual:**", "| Where | Number |", "**Evidence**", "**Where:**", "**Reproduced:**"].map((s) => text.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain("1. Given: account Acme on Pro monthly since 2026-12-01\n2. Create a quote");
    expect(text).toContain("**Expected:** The first invoice's total is the quote's amount due, $1,204.50. (Source: the invariant list, `quote-first-invoice`)");
    expect(text).toContain("| quote API amountDue | $1,204.50 |\n| invoice PDF total | $1,200.00 |");
    expect(text).toContain("![quote.png](https://uploads.linear.app/quote.png)");
    expect(text).toContain("- [invoice.pdf](https://uploads.linear.app/invoice.pdf) (total $1,200.00)");
    expect(text).toContain("**Where:** `api/components/quoting/operations/quotes/apply_changes.rb:88`");
    expect(text).toContain("**Reproduced:** 3/3");
  });

  it("leaves the labels to the ticket, and says nothing of fast forward when it wasn't used", () => {
    expect(text).not.toContain("**Labels:**");
    expect(text).not.toContain("account fast forward");
  });

  it("says when it was reached under account fast forward", () => {
    expect(renderTicket({ defect: defect({ fastForward: true }), hunt, uploads, regressionOf: null })).toContain("\nReproduced under account fast forward.");
  });

  it("names the done ticket a regression brings back", () => {
    expect(renderTicket({ defect: defect({ knownAs: "REC-60" }), hunt, uploads, regressionOf: done })).toContain(
      "**Tier:** Critical · **Area:** Quotes › Applying\n\nRegression of [REC-60](https://linear.app/bunnyinc/issue/REC-60).",
    );
  });

  it("omits the numbers table for a Core defect with no number in it, and folds the agent notes", () => {
    const core = renderTicket({ defect: defect({ tier: "Core", numbers: [], agentNotes: "1 example, 1 failure" }), hunt, uploads, regressionOf: null });
    expect(core).not.toContain("| Where | Number |");
    expect(core).toContain("**Tier:** Core");
    expect(core.trimEnd().endsWith("+++ Agent notes\n\n1 example, 1 failure\n\n+++")).toBe(true);
  });
});

describe("comments on known defects", () => {
  it("says a known defect reproduced, by which hunt on which commits, with the fresh numbers and evidence", () => {
    const text = reproducedComment(defect({ knownAs: "REC-77", fastForward: true }), hunt, uploads);
    expect(text.split("\n")[0]).toBe(
      "Reproduced on `main` (api `abc1234`, app `def5678`), by the hunt of `quote-first-invoice` in [REC-9600](https://linear.app/bunnyinc/issue/REC-9600).",
    );
    expect(text).toContain("**Tier in this run:** Critical");
    expect(text).toContain("**Actual:** The first invoice's total is $1,200.00.");
    expect(text).toContain("| quote API amountDue | $1,204.50 |");
    expect(text).toContain("**Evidence:** [quote.png](https://uploads.linear.app/quote.png) · [invoice.pdf](https://uploads.linear.app/invoice.pdf) (total $1,200.00)");
    expect(text).toContain("![quote.png](https://uploads.linear.app/quote.png)");
    expect(text).toContain("Reproduced under account fast forward.");
  });

  it("says a known defect no longer reproduces, with what happened instead and the passing evidence", () => {
    const passed = flow({ name: "Renewal after accept", knownAs: "REC-50", knownNote: "One invoice, as quoted.", evidence: [{ file: "renewal.png", note: "" }] });
    const text = noLongerReproducesComment(passed, hunt, uploads);
    expect(text.split("\n")[0]).toBe(
      "No longer reproduces on `main` (api `abc1234`, app `def5678`), by the hunt of `quote-first-invoice` in [REC-9600](https://linear.app/bunnyinc/issue/REC-9600): Renewal after accept. One invoice, as quoted.",
    );
    expect(text).toContain("**Evidence:** [renewal.png](https://uploads.linear.app/renewal.png)");
    expect(text).toContain("![renewal.png](https://uploads.linear.app/renewal.png)");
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
