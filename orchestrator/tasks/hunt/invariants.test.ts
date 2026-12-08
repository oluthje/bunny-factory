import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { invariantOf, parseInvariants } from "./invariants.ts";

const list = `# Invariants

The list. **Format.** Not an invariant.

## quote-first-invoice

**Relationship:** An accepted quote equals its first invoice.
**Surfaces:** quote API (\`amountDue\`); invoice API; invoice PDF
**Classes:** time, arithmetic, state-order
**Source:** api:components/quoting/operations/quotes/accept.rb; docs:guide/tour/quoting/applying-a-quote.md; consistency

Prose for the run.

## invoice-tax

**Relationship:** An invoice's tax is its lines' tax.
**Surfaces:** invoice API
**Classes:** arithmetic
**Source:** arithmetic

# Open questions

## not-an-invariant

- Which day does proration count from?
`;

describe("parseInvariants", () => {
  it("reads each invariant's id, relationship, surfaces, classes and sources, and nothing after the open questions", () => {
    expect(parseInvariants(list)).toEqual({
      ok: true,
      invariants: [
        {
          id: "quote-first-invoice",
          relationship: "An accepted quote equals its first invoice.",
          surfaces: ["quote API (`amountDue`)", "invoice API", "invoice PDF"],
          classes: ["time", "arithmetic", "state-order"],
          sources: ["api:components/quoting/operations/quotes/accept.rb", "docs:guide/tour/quoting/applying-a-quote.md", "consistency"],
        },
        { id: "invoice-tax", relationship: "An invoice's tax is its lines' tax.", surfaces: ["invoice API"], classes: ["arithmetic"], sources: ["arithmetic"] },
      ],
    });
  });

  it("refuses an invariant missing a field, a class the skill doesn't have, a bad id or a repeated one", () => {
    const missing = parseInvariants("# Invariants\n\n## a\n\n**Relationship:** x.\n**Surfaces:** y\n**Classes:** time\n");
    expect(!missing.ok && missing.error).toContain("`a`: no `**Source:**` line");
    const badClass = parseInvariants("## a\n\n**Relationship:** x.\n**Surfaces:** y\n**Classes:** time, weather\n**Source:** arithmetic\n");
    expect(!badClass.ok && badClass.error).toContain("`a`: `weather` isn't a class");
    const badId = parseInvariants("## Quote_First\n\n**Relationship:** x.\n**Surfaces:** y\n**Classes:** time\n**Source:** arithmetic\n");
    expect(!badId.ok && badId.error).toContain("`Quote_First` isn't a kebab-case id");
    const one = "**Relationship:** x.\n**Surfaces:** y\n**Classes:** time\n**Source:** arithmetic\n";
    const twice = parseInvariants(`## a\n\n${one}\n## a\n\n${one}`);
    expect(!twice.ok && twice.error).toContain("`a` is listed twice");
  });

  it("parses the checked-in list, which has the first hunt's invariant", () => {
    const parsed = parseInvariants(fs.readFileSync(path.join(import.meta.dirname, "invariants.md"), "utf8"));
    expect(parsed.ok && parsed.invariants.length).toBeGreaterThan(20);
    expect(parsed.ok && parsed.invariants.map((i) => i.id)).toContain("quote-first-invoice");
  });
});

describe("invariantOf", () => {
  const parsed = parseInvariants(list);
  const invariants = parsed.ok ? parsed.invariants : [];

  it("looks up the invariant a ticket's **Invariant:** line names", () => {
    expect(invariantOf("Try it with a coupon.\n\n**Invariant:** `quote-first-invoice`\n", invariants)).toEqual({ ok: true, invariant: invariants[0] });
    expect(invariantOf("**Invariant:** invoice-tax", invariants)).toEqual({ ok: true, invariant: invariants[1] });
  });

  it("stops on a ticket with no **Invariant:** line, listing the ids", () => {
    expect(invariantOf("Hunt the quotes.", invariants)).toEqual({
      ok: false,
      error: "The ticket has no `**Invariant:** <id>` line. The invariants: `quote-first-invoice`, `invoice-tax`.",
    });
  });

  it("stops on an id the list doesn't have, listing the ids", () => {
    expect(invariantOf("**Invariant:** quote-first-invoce", invariants)).toEqual({
      ok: false,
      error: "`quote-first-invoce` isn't in the invariant list. The invariants: `quote-first-invoice`, `invoice-tax`.",
    });
  });
});
