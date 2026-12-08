import { describe, expect, it } from "vitest";
import { labelRules } from "../qa/bug-labels.ts";
import type { KnownRefs } from "../qa/result.ts";
import { defect, flow, passOutput, result, teamLabels } from "./fixtures.ts";
import { huntResultJsonSchema, huntResultSchema, isFiled, parseHuntResult, SOURCE_KINDS } from "./result.ts";

const known: KnownRefs = new Map([
  ["REC-77", { done: false }],
  ["REC-60", { done: true }],
]);
const rules = labelRules(teamLabels);
const parse = (r: unknown) => parseHuntResult(passOutput(r), known, rules);
const hit = (n = 1) => flow({ name: `Flow ${n}`, result: "defect", defect: n, evidence: [] });

describe("parseHuntResult", () => {
  it("accepts a result whose flows, defects, nitpicks, open questions and gaps agree", () => {
    const r = result({
      flows: [flow(), hit(), flow({ name: "Proration on the 31st", class: "time", result: "blocked", blockedBy: "Fast forward refused the date" })],
      defects: [defect()],
      nitpicks: [{ what: "The quote's PDF button has no tooltip", where: "Quote page", area: "Quotes", evidence: [{ file: "tooltip.png", note: "" }] }],
      openQuestions: [{ question: "Does proration count the change day?", saw: "The invoice prorates 15 of 31 days." }],
      needsHuman: ["Declined card on accept: DemoPay always succeeds."],
    });
    expect(parse(r)).toEqual({ ok: true, result: r });
  });

  it("rejects a defect with no evidence", () => {
    const bad = parse(result({ flows: [hit()], defects: [defect({ evidence: [] })] }));
    expect(!bad.ok && bad.error).toMatch(/evidence/);
  });

  it("rejects a defect with no expected", () => {
    const bad = parse(result({ flows: [hit()], defects: [defect({ expected: "" })] }));
    expect(!bad.ok && bad.error).toMatch(/expected/);
  });

  it("rejects a defect with no source, or a source with no reference", () => {
    const { source: _, ...unsourced } = defect();
    const none = parse({ ...result({ flows: [hit()] }), defects: [unsourced] });
    expect(!none.ok && none.error).toMatch(/source/);
    const bare = parse(result({ flows: [hit()], defects: [defect({ source: { kind: "arithmetic", ref: "" } })] }));
    expect(!bare.ok && bare.error).toMatch(/source/);
  });

  it("has no source kind for a judgment: that is an open question", () => {
    expect(SOURCE_KINDS).toEqual(["docs", "schema", "invariants", "spec", "ticket", "arithmetic", "consistency"]);
    const judged = parse(result({ flows: [hit()], defects: [defect({ source: { kind: "judgment" as never, ref: "feels wrong" } })] }));
    expect(judged.ok).toBe(false);
  });

  it("takes only Critical or Core: a Contained or Cosmetic failure is a nitpick", () => {
    expect(parse(result({ flows: [hit()], defects: [defect({ tier: "Contained" as never })] })).ok).toBe(false);
    expect(parse(result({ flows: [hit()], defects: [defect({ tier: "Core", numbers: [] })] })).ok).toBe(true);
  });

  it("rejects a knownAs the run wasn't given, on a defect or a passed flow", () => {
    const defectRef = parse(result({ flows: [hit()], defects: [defect({ knownAs: "REC-999" })] }));
    expect(!defectRef.ok && defectRef.error).toContain("`REC-999` isn't one of the known defects");
    const flowRef = parse(result({ flows: [flow({ knownAs: "REC-998", knownNote: "Applied twice, one invoice." })] }));
    expect(!flowRef.ok && flowRef.error).toContain("`REC-998` isn't one of the known defects");
  });

  it("wants a defect result to name a defect that exists, and every defect hit by a flow", () => {
    const bad = parse(result({ flows: [flow({ result: "defect", defect: 2 })], defects: [defect()] }));
    expect(!bad.ok && bad.error).toContain("a `defect` result needs `defect`");
    expect(!bad.ok && bad.error).toContain("no flow hit it");
  });

  it("wants a blocked flow to say what stopped it", () => {
    const bad = parse(result({ flows: [flow({ result: "blocked" })] }));
    expect(!bad.ok && bad.error).toContain("needs `blockedBy`");
  });

  it("lets only a passed flow say a known defect no longer reproduces, and only once per known defect", () => {
    const onDefect = parse(result({ flows: [{ ...hit(), knownAs: "REC-77" }], defects: [defect()] }));
    expect(!onDefect.ok && onDefect.error).toContain("only a passed flow carries `knownAs`");
    const twice = parse(result({ flows: [flow({ knownAs: "REC-77" }), hit()], defects: [defect({ knownAs: "REC-77", labels: [] })] }));
    expect(!twice.ok && twice.error).toContain("`REC-77` is checked more than once");
  });

  it("wants labels that fit the rules on every defect that gets a ticket, and on no other", () => {
    const noArea = parse(result({ flows: [hit()], defects: [defect({ labels: ["UI"] })] }));
    expect(!noArea.ok && noArea.error).toContain("Area needs one label");
    expect(parse(result({ flows: [hit()], defects: [defect({ knownAs: "REC-77", labels: [] })] })).ok).toBe(true);
    expect(parse(result({ flows: [hit()], defects: [defect({ knownAs: "REC-60", labels: [] })] })).ok).toBe(false);
  });

  it("says when the pass wrote nothing", () => {
    expect(parseHuntResult("", known, rules, "boom")).toEqual({ ok: false, error: "The hunt pass wrote no result: boom" });
  });

  it("hands Claude Code a schema without the draft URL", () => {
    expect(JSON.parse(huntResultJsonSchema()).$schema).toBeUndefined();
    expect(huntResultSchema).toBeDefined();
  });
});

describe("isFiled", () => {
  it("files a new defect and a regression of a done one, not a match to an open one", () => {
    expect(isFiled(defect(), known)).toBe(true);
    expect(isFiled(defect({ knownAs: "REC-60" }), known)).toBe(true);
    expect(isFiled(defect({ knownAs: "REC-77" }), known)).toBe(false);
  });
});
