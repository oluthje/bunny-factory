import { describe, expect, it } from "vitest";
import { labelProblems, labelRules, renderLabelRules } from "./bug-labels.ts";
import { teamLabels } from "./fixtures.ts";

const rules = labelRules(teamLabels);

describe("labelRules", () => {
  it("takes each group's rule from its description, and leaves out Type, tooling labels and undescribed ones", () => {
    expect(rules.groups.map((g) => [g.name, g.single, g.required, g.labels.map((l) => l.name)])).toEqual([
      ["Area", true, true, ["Payments", "Quoting"]],
      ["Surface", false, false, ["UI", "API"]],
    ]);
    expect(rules.loose.map((l) => l.name)).toEqual(["Security"]);
  });

  it("shows the prompt each group's rule and each label's meaning", () => {
    const text = renderLabelRules(rules);
    expect(text).toContain("**Area** (exactly one): Which part of the product");
    expect(text).toContain("**Surface** (all that apply)");
    expect(text).toContain("- `Payments`: Collecting money");
    expect(text).toContain("**Other labels** (each one whose description fits)\n- `Security`");
  });
});

describe("labelProblems", () => {
  it("accepts one Area and any Surfaces", () => {
    expect(labelProblems(["Payments", "UI", "API", "Security"], rules)).toEqual([]);
  });

  it("wants exactly one Area, and only labels it may choose", () => {
    expect(labelProblems(["UI"], rules)).toEqual(["Area needs one label."]);
    expect(labelProblems(["Payments", "Quoting"], rules)).toEqual(["Area takes at most one label; it has `Payments`, `Quoting`."]);
    expect(labelProblems(["Payments", "Bug", "oscar-factory:qa"], rules)).toEqual(["`Bug` isn't a label you can choose.", "`oscar-factory:qa` isn't a label you can choose."]);
  });
});
