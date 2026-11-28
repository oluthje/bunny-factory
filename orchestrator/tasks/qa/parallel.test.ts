import { describe, expect, it } from "vitest";
import { bug, defect, passOutput } from "./fixtures.ts";
import { matchesOf, parseSameAs, sameAsJsonSchema, sameAsPrompt } from "./parallel.ts";

const asked = [{ number: 1, defect: defect() }, { number: 3, defect: defect({ title: "Escape closes the quote builder" }) }];
const filed = [bug({ identifier: "REC-9010", title: "Escape discards the quote" })];

describe("sameAsPrompt", () => {
  it("lists the tickets filed meanwhile, then each defect by its number, and asks for behaviour, not area", () => {
    const text = sameAsPrompt(asked, filed);
    expect(text).toContain('<ticket id="REC-9010" title="Escape discards the quote">');
    expect(text).toContain("### 3. Escape closes the quote builder");
    expect(text).toContain("the same steps and the same wrong result");
  });
});

describe("parseSameAs", () => {
  it("accepts one answer per defect asked about, each a listed ticket or null", () => {
    const answer = { sameAs: [{ defect: 1, ticket: null }, { defect: 3, ticket: "REC-9010" }] };
    const parsed = parseSameAs(passOutput(answer), asked, filed);
    expect(parsed).toEqual({ ok: true, sameAs: answer });
    expect(matchesOf(parsed.ok ? parsed.sameAs : null)).toEqual(new Map([[3, "REC-9010"]]));
  });

  it("wants every defect answered once, and only tickets it was shown", () => {
    const bad = parseSameAs(passOutput({ sameAs: [{ defect: 3, ticket: "REC-1" }, { defect: 2, ticket: null }] }), asked, filed);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toContain("Defect 1 has 0 answers");
      expect(bad.error).toContain("Defect 2 wasn't asked about");
      expect(bad.error).toContain("`REC-1` isn't one of the tickets listed");
    }
  });

  it("matches nothing without an answer", () => {
    expect(matchesOf(null).size).toBe(0);
    expect(JSON.parse(sameAsJsonSchema()).$schema).toBeUndefined();
  });
});
