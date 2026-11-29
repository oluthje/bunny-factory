import { describe, expect, it } from "vitest";
import { doneSince, knownDefectsOf, MAX_DESCRIPTION_CHARS, PRIORITY_OF, renderKnownCount, renderKnownDefectsFile, renderKnownIndex, SEVERITIES, severityOf } from "./defects.ts";
import { bug } from "./fixtures.ts";

describe("severity and priority", () => {
  it("files a Blocker as Urgent and the rest by name, and reads each back", () => {
    expect(PRIORITY_OF).toEqual({ Blocker: 1, High: 2, Medium: 3, Low: 4 });
    for (const s of SEVERITIES) expect(severityOf(PRIORITY_OF[s])).toBe(s);
  });

  it("counts a ticket with no priority as Low", () => {
    expect(severityOf(0)).toBe("Low");
  });
});

describe("knownDefectsOf", () => {
  it("keeps open and done Bug tickets, marking the done ones, and drops the cancelled", () => {
    const known = knownDefectsOf([bug(), bug({ identifier: "REC-78", state: "done" }), bug({ identifier: "REC-79", state: "cancelled" }), bug({ identifier: "REC-80", description: " " })]);
    expect(known.map((k) => [k.ref, k.done])).toEqual([["REC-77", false], ["REC-78", true], ["REC-80", false]]);
    expect(known[2]!.text).toBe("(no description)");
  });
});

describe("doneSince", () => {
  it("is 60 days back", () => {
    expect(doneSince(new Date("2026-11-28T00:00:00.000Z"))).toBe("2026-09-29T00:00:00.000Z");
  });
});

describe("the known defects for the runner", () => {
  const known = knownDefectsOf([bug({ identifier: "REC-78", title: 'Says "done"', state: "done" }), bug({ description: "x".repeat(MAX_DESCRIPTION_CHARS + 10) })]);

  it("counts them for qa's prompt, which carries no index", () => {
    expect(renderKnownCount(known)).toBe("1 open, 1 done in the last 60 days.");
    expect(renderKnownCount([])).toBe("None.");
  });

  it("indexes them in qa-plan's prompt, open ones first", () => {
    expect(renderKnownIndex(known)).toBe(
      ["1 open, 1 done in the last 60 days.", "", "**Open**", "- REC-77 · open · Refund button double-submits", "", "**Done**", '- REC-78 · done · Says "done"'].join("\n"),
    );
    expect(renderKnownIndex([])).toBe("None.");
  });

  it("puts each one's description in the file, under its reference and state, cutting a long one", () => {
    const file = renderKnownDefectsFile(known);
    expect(file.indexOf('ref="REC-77"')).toBeLessThan(file.indexOf('ref="REC-78"'));
    expect(file).toContain(`<known-defect ref="REC-78" state="done" title="Says 'done'">`);
    expect(file).toContain("… (cut: the rest is on https://linear.app/bunnyinc/issue/REC-77)");
  });
});
