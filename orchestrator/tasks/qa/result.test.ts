import { describe, expect, it } from "vitest";
import { labelRules } from "./bug-labels.ts";
import { defect, flow, passOutput, result, teamLabels } from "./fixtures.ts";
import { isFiled, type KnownRefs, parseQaResult, qaResultJsonSchema } from "./result.ts";

const known: KnownRefs = new Map([
  ["REC-77", { done: false }],
  ["REC-60", { done: true }],
]);
const rules = labelRules(teamLabels);
const parse = (r: unknown) => parseQaResult(passOutput(r), known, rules);
const hit = (n = 1) => flow({ name: `Flow ${n}`, result: "defect", defect: n });

describe("parseQaResult", () => {
  it("accepts a result whose flows and defects agree", () => {
    const r = result({ flows: [flow(), hit()], defects: [defect()] });
    expect(parse(r)).toEqual({ ok: true, result: r });
  });

  it("wants a defect result to name a defect that exists, and every defect hit by a flow", () => {
    const bad = parse(result({ flows: [flow({ result: "defect", defect: 2 })], defects: [defect()] }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toContain("a `defect` result needs `defect`");
      expect(bad.error).toContain("no flow hit it");
    }
  });

  it("wants a blocked flow to say which runner gap stopped it", () => {
    const bad = parse(result({ flows: [flow({ result: "blocked" })] }));
    expect(!bad.ok && bad.error).toContain("needs `blockedBy`");
  });

  it("takes only references the run was given", () => {
    const bad = parse(result({ flows: [hit()], defects: [defect({ knownAs: "REC-999" })] }));
    expect(!bad.ok && bad.error).toContain("`REC-999` isn't one of the known defects");
  });

  it("wants a passed flow's known defect to come with its outcome", () => {
    expect(parse(result({ flows: [flow({ knownAs: "REC-77" })] })).ok).toBe(false);
    expect(parse(result({ flows: [flow({ knownAs: "REC-77", knownOutcome: "fixed", knownNote: "api#1230 fixed it" })] })).ok).toBe(true);
  });

  it("gives each known defect, or each item of one, one result, so the comments can't contradict each other", () => {
    const twice = parse(result({ flows: [flow({ knownAs: "REC-77", knownOutcome: "fixed" }), hit(1)], defects: [defect({ knownAs: "REC-77", labels: [] })] }));
    expect(!twice.ok && twice.error).toContain("`REC-77` is checked more than once");
    const items = result({
      flows: [flow({ knownAs: "REC-77", knownItem: "Coupon apply", knownOutcome: "fixed" }), flow({ name: "Flow 1", result: "defect", defect: 1 })],
      defects: [defect({ knownAs: "REC-77", knownItem: "Escape closes the modal", labels: [] })],
    });
    expect(parse(items).ok).toBe(true);
  });

  it("wants an item only with a known defect", () => {
    const bad = parse(result({ flows: [flow({ knownItem: "Coupon apply" })] }));
    expect(!bad.ok && bad.error).toContain("`knownItem` goes with `knownAs` only");
  });

  it("wants labels that fit the rules on every defect that gets a ticket, regressions too, and on no other", () => {
    const noArea = parse(result({ flows: [hit()], defects: [defect({ labels: ["UI"] })] }));
    expect(!noArea.ok && noArea.error).toContain("defects[0] (Refunding a paid invoice twice creates two credit notes): Area needs one label.");
    const regression = parse(result({ flows: [hit()], defects: [defect({ knownAs: "REC-60", labels: [] })] }));
    expect(!regression.ok && regression.error).toContain("Area needs one label");
    expect(parse(result({ flows: [hit()], defects: [defect({ knownAs: "REC-77", labels: [] })] })).ok).toBe(true);
  });

  it("says when the pass wrote nothing", () => {
    expect(parseQaResult("", known, rules, "boom")).toEqual({ ok: false, error: "The coverage pass wrote no result: boom" });
  });

  it("hands Claude Code a schema without the draft URL", () => {
    expect(JSON.parse(qaResultJsonSchema()).$schema).toBeUndefined();
  });
});

describe("isFiled", () => {
  it("files a new defect and a regression of a done one, not a match to an open one", () => {
    expect(isFiled(defect(), known)).toBe(true);
    expect(isFiled(defect({ knownAs: "REC-60" }), known)).toBe(true);
    expect(isFiled(defect({ knownAs: "REC-77" }), known)).toBe(false);
  });
});
