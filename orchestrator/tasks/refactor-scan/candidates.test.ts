import { describe, expect, it } from "vitest";
import { BAR, CANDIDATE_CAP, candidateTask, candidateTicket, decide, parseScanResult, renderEarlier, scanReport, toFile, type Earlier, type Finding } from "./candidates.ts";

const finding = (over: Partial<Finding> = {}): Finding => ({
  title: "Invoice totals: move pricing onto LineItem",
  summary: "Pricing moves next to the data it reads.",
  friction: 4,
  blastRadius: 1,
  alreadyProposed: null,
  card: "**Friction removed:** 4\n\n### Files\n\napi/app/models/invoice.rb",
  ...over,
});
const earlier = (over: Partial<Earlier> = {}): Earlier => ({ identifier: "REC-1", title: "Refactor: Mailer layout", state: "open", rejection: null, ...over });
const result = (findings: Finding[]) => JSON.stringify({ structured_output: { findings } });
const titles = (findings: Finding[]) => findings.map((f) => f.title);

describe("parseScanResult", () => {
  it("reads the findings", () => {
    const weak = finding({ title: "Mailer layout", friction: 1, blastRadius: 4, card: "" });
    expect(parseScanResult(result([finding(), weak]), [])).toEqual({ ok: true, findings: [finding(), weak] });
  });

  it("accepts a scan that found nothing", () => {
    expect(parseScanResult(result([]), [])).toEqual({ ok: true, findings: [] });
  });

  it("refuses a finding that clears the bar with no card: its ticket would be empty", () => {
    const r = parseScanResult(result([finding({ card: " " })]), []);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toContain('"Invoice totals: move pricing onto LineItem"');
  });

  it("refuses a finding said to be proposed before in a ticket the run was never given", () => {
    const r = parseScanResult(result([finding({ alreadyProposed: "REC-999" })]), [earlier()]);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toContain("REC-999");
    expect(parseScanResult(result([finding({ alreadyProposed: "REC-1", card: "" })]), [earlier()])).toMatchObject({ ok: true });
  });

  it("refuses a score off the scale, and an empty result", () => {
    expect(parseScanResult(result([finding({ friction: 6 })]), [])).toMatchObject({ ok: false });
    expect(parseScanResult(result([finding({ blastRadius: 0 })]), [])).toMatchObject({ ok: false });
    expect(parseScanResult("", [], "boom")).toEqual({ ok: false, error: "The findings pass wrote no result: boom" });
  });
});

describe("toFile", () => {
  it("files the strongest findings, by friction removed less blast radius, up to the cap", () => {
    const all = [
      finding({ title: "A", friction: 3, blastRadius: 1 }), // 2
      finding({ title: "B", friction: 5, blastRadius: 1 }), // 4
      finding({ title: "C", friction: 4, blastRadius: 1 }), // 3
      finding({ title: "D", friction: 5, blastRadius: 2 }), // 3
      finding({ title: "E", friction: 4, blastRadius: 2 }), // 2
    ];
    expect(CANDIDATE_CAP).toBe(3);
    // C and D tie on the score: the one that removes more friction goes first.
    expect(titles(toFile(all, []))).toEqual(["B", "D", "C"]);
  });

  it("files nothing under the bar, however few clear it", () => {
    expect(BAR).toBe(2);
    const all = [finding({ title: "A", friction: 5, blastRadius: 4 }), finding({ title: "B", friction: 3, blastRadius: 1 }), finding({ title: "C", friction: 2, blastRadius: 2 })];
    expect(titles(toFile(all, []))).toEqual(["B"]);
    expect(toFile([all[0]!, all[2]!], [])).toEqual([]);
  });

  it("skips a finding the run says an earlier scan proposed, so the next strongest takes its place", () => {
    const all = [
      finding({ title: "A", friction: 5, alreadyProposed: "REC-1" }),
      finding({ title: "B" }),
      finding({ title: "C" }),
      finding({ title: "D", friction: 3 }),
    ];
    expect(titles(toFile(all, [earlier()]))).toEqual(["B", "C", "D"]);
  });

  it("skips a finding titled like an earlier candidate, whatever the ticket's state, even when the run missed it", () => {
    const before = [
      earlier({ identifier: "REC-1", title: "Refactor: Invoice totals: move pricing onto LineItem", state: "cancelled" }),
      earlier({ identifier: "REC-2", title: "Refactor: Mailer  layout" }),
    ];
    const all = [finding({ title: "invoice totals — move pricing onto LineItem" }), finding({ title: "Mailer layout" }), finding({ title: "Quote totals" })];
    expect(titles(toFile(all, before))).toEqual(["Quote totals"]);
  });

  it("files a finding once when the scan lists it twice", () => {
    expect(titles(toFile([finding(), finding()], []))).toEqual(["Invoice totals: move pricing onto LineItem"]);
  });
});

describe("decide", () => {
  it("gives every finding its fate, in the scan's order", () => {
    const all = [
      finding({ title: "A" }),
      finding({ title: "B", friction: 2, blastRadius: 3, card: "" }),
      finding({ title: "C", alreadyProposed: "REC-1", card: "" }),
      finding({ title: "Mailer layout" }),
      finding({ title: "E" }),
      finding({ title: "F" }),
      finding({ title: "G" }),
    ];
    expect(decide(all, [earlier()]).map((d) => [d.finding.title, d.score, d.fate])).toEqual([
      ["A", 3, { kind: "file" }],
      ["B", -1, { kind: "under-bar" }],
      ["C", 3, { kind: "proposed", by: "REC-1" }],
      ["Mailer layout", 3, { kind: "proposed", by: "REC-1" }],
      ["E", 3, { kind: "file" }],
      ["F", 3, { kind: "file" }],
      ["G", 3, { kind: "over-cap" }],
    ]);
  });
});

describe("candidateTask", () => {
  it("builds the candidate with auto-refactor on, and asks Oscar on the ticket with it off", () => {
    expect(candidateTask(true)).toBe("implement");
    expect(candidateTask(false)).toBe("explore");
  });
});

describe("candidateTicket", () => {
  const scan = { identifier: "REC-9", url: "https://linear.app/x/REC-9" };

  it("makes the report card the description, with its score, and links back to the scan", () => {
    const t = candidateTicket(finding(), scan, true);
    expect(t.title).toBe("Refactor: Invoice totals: move pricing onto LineItem");
    expect(t.description.startsWith("**Friction removed:** 4")).toBe(true);
    expect(t.description).toContain("[REC-9](https://linear.app/x/REC-9)");
    expect(t.description).toContain("friction removed 4, blast radius 1");
  });

  it("says what done means, since the card is the spec, and leaves the deepening out", () => {
    for (const auto of [true, false]) {
      const { description } = candidateTicket(finding(), scan, auto);
      expect(description).toContain("### Done when");
      expect(description).toContain("nothing behaves differently");
      expect(description).toContain("not part of this ticket");
    }
  });

  it("leaves the decision to Oscar only with auto-refactor off", () => {
    expect(candidateTicket(finding(), scan, true).description).not.toContain("Oscar's call");
    expect(candidateTicket(finding(), scan, false).description).toContain("Oscar's call");
  });
});

describe("renderEarlier", () => {
  it("says so when there are none", () => {
    expect(renderEarlier([])).toBe("None: this is the first scan.");
  });

  it("gives each candidate's ticket and fate, and Oscar's reason for turning one down", () => {
    const out = renderEarlier([
      earlier({ title: "Refactor: Invoice totals" }),
      earlier({ identifier: "REC-2", title: "Refactor: Mailer layout", state: "cancelled", rejection: "We're replacing the mailers.\nNot worth it." }),
    ]);
    expect(out).toContain("- **Invoice totals** (REC-1, open)");
    expect(out).toContain("- **Mailer layout** (REC-2, turned down by Oscar)\n  Oscar's reason:\n  > We're replacing the mailers.\n  > Not worth it.");
  });
});

describe("scanReport", () => {
  const filed = [{ identifier: "REC-10", url: "https://linear.app/x/REC-10" }];

  it("lists every finding with its score and fate, links the filed ones and the report, and folds the full text", () => {
    const out = scanReport({
      decisions: decide(
        [finding(), finding({ title: "Mailer layout" }), finding({ title: "Quote totals", friction: 2, blastRadius: 2, card: "" })],
        [earlier()],
      ),
      filed,
      auto: true,
      reportUrl: "https://uploads.linear.app/r.html",
      markdown: "## Invoice totals\n\n…",
    });
    expect(out).toContain("Scanned: 3 findings. Filed 1, each queued for `implement`.");
    expect(out).toContain("- **3** (4 − 1) · Invoice totals: move pricing onto LineItem → [REC-10](https://linear.app/x/REC-10): Pricing moves");
    expect(out).toContain("- **3** (4 − 1) · Mailer layout (proposed before in REC-1: no ticket): Pricing moves");
    expect(out).toContain("- **0** (2 − 2) · Quote totals (under the bar of 2: no ticket): Pricing moves");
    expect(out).toContain("(https://uploads.linear.app/r.html)");
    expect(out).toContain("+++ All findings\n\n## Invoice totals");
  });

  it("marks a finding past the cap as having no ticket", () => {
    const four = ["A", "B", "C", "D"].map((title) => finding({ title }));
    const out = scanReport({ decisions: decide(four, []), filed: [filed[0]!, filed[0]!, filed[0]!], auto: false, reportUrl: null, markdown: "x" });
    expect(out).toContain("Filed 3, each queued for `explore`, which asks Oscar on the ticket.");
    expect(out).toContain("· D (over the cap of 3: no ticket)");
    expect(out).not.toContain("📄");
  });

  it("says when nothing was filed", () => {
    const out = scanReport({ decisions: decide([finding({ friction: 1, card: "" })], []), filed: [], auto: true, reportUrl: null, markdown: "x" });
    expect(out).toContain("Scanned: 1 finding. No ticket filed.");
  });
});
