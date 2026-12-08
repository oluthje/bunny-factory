// What a qa run files and posts, rendered from its structured result (result.ts): a Bug ticket's
// description for each new defect, a comment on each known defect it walked, and the coverage
// summary, a row per flow with every result linked to its evidence or its ticket. The QA verdict
// reads the coverage back (`parseCoverage`). hunt's summary (tasks/hunt/report.ts) links
// its evidence with the same helpers. Pure: no I/O, so it is unit-tested in report.test.ts.
import { isImage, isVideo, type Uploaded } from "../../src/evidence.ts";
import type { KnownDefect } from "./defects.ts";
import type { Defect, Flow, QaResult } from "./result.ts";
import type { ScopeInterface } from "./scope.ts";

/** The tag on the coverage summary's marker line: the QA verdict sweep reads it. */
export const COVERAGE_TAG = "qa coverage";

type Evidence = Defect["evidence"];
/** Each evidence file's upload, by its name in the evidence directory. */
export type Uploads = Record<string, Uploaded>;

/** Each repo's commit, short: `api \`abc1234\`, app \`def5678\``. */
const commits = (shas: Record<string, string>) => Object.entries(shas).map(([repo, sha]) => `${repo} \`${sha.slice(0, 7)}\``).join(", ");

/** What was tested, for a recheck reply: the branch and each repo's commit. */
export function testedOn(branch: string, shas: Record<string, string>): string {
  return Object.keys(shas).length ? `\`${branch}\` (${commits(shas)})` : `\`${branch}\``;
}

export const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The evidence as links, each with its note: a file the run never wrote says so. */
export function links(evidence: Evidence, uploads: Uploads): string {
  return evidence
    .map(({ file, note }) => {
      const up = uploads[file];
      const link = up ? `[${isVideo(up.name) ? "▶ " : ""}${file}](${up.url})` : `\`${file}\` (missing)`;
      return note ? `${link} (${note})` : link;
    })
    .join(" · ");
}

/** The evidence as a list, a file per line: a ticket's readers scan it, where a comment keeps it to one line. */
const evidenceList = (evidence: Evidence, uploads: Uploads): string[] => evidence.map((e) => `- ${links([e], uploads)}`);

/** The evidence's images, shown inline. */
export function images(evidence: Evidence, uploads: Uploads): string[] {
  return evidence.flatMap(({ file }) => {
    const up = uploads[file];
    return up && isImage(up.name) ? [`![${file}](${up.url})`] : [];
  });
}

/** The QA scope a run tested: its ticket. */
export type ScopeRef = { identifier: string; url: string };

/** A new defect's ticket title: a regression says so first. */
export const bugTitle = (d: Defect, regressionOf: KnownDefect | null): string => (regressionOf ? `Regression: ${d.title}` : d.title);

/** The opening of a comment on a known defect that reproduced again. */
export const REPRODUCED = "Reproduced on";
/** The opening of a comment on a known defect whose steps passed. */
export const NO_LONGER_REPRODUCES = "No longer reproduces on";

/**
 * A new defect's ticket description, for a reader who comes to it cold: the summary, a regression's
 * done ticket, Steps, Expected and Actual, its pictures, the evidence one per line, then where it was
 * found. Where in the code and how often it reproduced are for whoever fixes it, so they go in the
 * folded agent notes.
 */
export function renderBugTicket(args: { defect: Defect; branch: string; scope: ScopeRef; uploads: Uploads; regressionOf: KnownDefect | null }): string {
  const { defect: d, branch, scope, uploads, regressionOf } = args;
  const lines = [
    d.summary.trim(),
    ...(regressionOf ? ["", `Regression of [${regressionOf.ref}](${regressionOf.url}).`] : []),
    "",
    "**Steps**",
    "",
    ...d.steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    `**Expected:** ${d.expected}`,
    "",
    `**Actual:** ${d.actual}`,
  ];
  const shown = images(d.evidence, uploads);
  if (shown.length) lines.push("", ...shown);
  lines.push("", "**Evidence**", "", ...(d.evidence.length ? evidenceList(d.evidence, uploads) : ["None"]));
  lines.push("", `Found by QA of \`${branch}\` in [${scope.identifier}](${scope.url}) · ${d.severity} · ${d.area}`);
  const notes = [
    `**Where:** ${d.where.length ? d.where.map((w) => `\`${w}\``).join(", ") : "Not found"}`,
    `**Reproduced:** ${d.reproduced}`,
    ...(d.agentNotes.trim() ? ["", d.agentNotes.trim()] : []),
  ];
  lines.push("", "+++ Agent notes", "", ...notes, "", "+++");
  return lines.join("\n");
}

/** The item of a known ticket a result is about, when the ticket lists several. */
const itemLine = (item: string) => (item.trim() ? [`**Item:** ${item.trim()}`] : []);

/** The comment on a known defect that reproduced again: where, which item, and the fresh evidence. */
export function reproducedComment(d: Defect, tested: string, scope: ScopeRef, uploads: Uploads): string {
  return [
    `${REPRODUCED} ${tested}, by QA in [${scope.identifier}](${scope.url}).`,
    "",
    ...itemLine(d.knownItem),
    `**Severity in this run:** ${d.severity}`,
    `**Actual:** ${d.actual}`,
    `**Evidence:** ${links(d.evidence, uploads) || "None"}`,
    ...images(d.evidence, uploads),
  ].join("\n");
}

/** Why a known defect no longer reproduces, in words. */
const knownOutcomeWords = (f: Flow) => (f.knownOutcome === "fixed" ? "fixed" : "couldn't reproduce");

/** The comment on a known defect whose steps the run walked and that didn't reproduce. Nothing is closed. */
export function noLongerReproduces(f: Flow, tested: string, scope: ScopeRef, uploads: Uploads): string {
  return [
    `${NO_LONGER_REPRODUCES} ${tested}, by QA in [${scope.identifier}](${scope.url}): ${knownOutcomeWords(f)}. ${f.knownNote}`.trim(),
    "",
    ...itemLine(f.knownItem),
    `**Evidence:** ${links(f.evidence, uploads) || "None"}`,
    ...images(f.evidence, uploads),
  ].join("\n");
}

/**
 * Where each defect the run hit is on Linear, by its position in `defects`: the ticket filed for it
 * (`known: false`, a regression too), or the known ticket it matched.
 */
export type DefectLinks = { identifier: string; url: string; known: boolean }[];

function resultCell(f: Flow, defects: readonly Defect[], defectLinks: DefectLinks, uploads: Uploads): string {
  const ev = links(f.evidence, uploads);
  const withEvidence = (s: string) => (ev ? `${s} · ${ev}` : s);
  switch (f.result) {
    case "passed": {
      const known = f.knownAs ? ` · ${f.knownAs} no longer reproduces (${knownOutcomeWords(f)})` : "";
      return withEvidence(`✅ Passed${known}`);
    }
    case "defect": {
      const d = defects[f.defect! - 1]!;
      const to = defectLinks[f.defect! - 1]!;
      return to.known ? `❌ Known: [${to.identifier}](${to.url}), still reproduces (${d.severity})` : `❌ New: [${to.identifier}](${to.url}) (${d.severity})`;
    }
    case "blocked":
      return withEvidence(`⛔ Blocked: ${f.blockedBy}`);
    case "not-reached":
      return "⏭ Not reached (time)";
  }
}

/** The label of the coverage summary's warning line when UI flows went unwalked: the QA verdict reads it. */
const UI_GAP = "⚠️ **UI not covered:** ";

/**
 * What a run left of the UI unwalked, in words, or null when it walked every UI flow. A QA scope that
 * covers the UI but came back with no UI flow at all says so too: the API is quicker, and a run that
 * spends its time there tests the wrong half.
 */
export function uiGap(flows: readonly Flow[], scope: ScopeInterface | null): string | null {
  if (scope === "API") return null;
  const ui = flows.filter((f) => f.interface === "UI");
  const walked = ui.filter((f) => f.result === "passed" || f.result === "defect").length;
  if (!ui.length) return scope ? "the QA scope covers the UI, but no flow was walked in it." : null;
  if (walked === ui.length) return null;
  if (walked === 0) return ui.length === 1 ? "its one UI flow wasn't walked." : `none of the ${ui.length} UI flows was walked.`;
  return `${ui.length - walked} of the ${ui.length} UI flows weren't walked.`;
}

/** The label of the coverage summary's line naming the UI flows walked without a screenshot or video. */
const NO_PICTURE = "⚠️ **No picture:** ";

/** The UI flows walked, passed or hit a defect, with no screenshot or video among their evidence or their defect's. */
export function unpictured(result: QaResult): string[] {
  const pictured = (ev: Evidence) => ev.some(({ file }) => isImage(file) || isVideo(file));
  return result.flows
    .filter((f) => f.interface === "UI" && (f.result === "passed" || f.result === "defect"))
    .filter((f) => !pictured(f.evidence) && !(f.defect !== null && pictured(result.defects[f.defect - 1]?.evidence ?? [])))
    .map((f) => f.name);
}

/** The coverage summary: a row per flow, the commits tested, then the passing evidence and the suspects, folded. */
export function renderCoverage(args: {
  result: QaResult;
  defectLinks: DefectLinks;
  uploads: Uploads;
  branch: string;
  shas: Record<string, string>;
  /** The QA scope's `**Interface:**` line, or null when it has none. */
  scope: ScopeInterface | null;
}): string {
  const { result, defectLinks, uploads, branch, shas, scope } = args;
  const count = (r: Flow["result"]) => result.flows.filter((f) => f.result === r).length;
  // Each ticket once: two defects can match the same known one.
  const tickets = (known: boolean) => new Set(defectLinks.filter((l) => l.known === known).map((l) => l.identifier)).size;
  const head = `**QA coverage** of \`${branch}\`: ${result.flows.length} flows · ${count("passed")} passed · ${tickets(false)} new · ${tickets(true)} known still reproduce · ${count("blocked")} blocked · ${count("not-reached")} not reached`;
  const table = [
    "| Flow | Result |",
    "|---|---|",
    ...result.flows.map((f) => `| ${cell(f.name)} | ${cell(resultCell(f, result.defects, defectLinks, uploads))} |`),
  ];
  const gap = uiGap(result.flows, scope);
  const bare = unpictured(result);
  const warnings = [...(gap ? [`${UI_GAP}${gap}`] : []), ...(bare.length ? [`${NO_PICTURE}${bare.join(", ")}: walked in the UI, captured in none.`] : [])];
  const sections = [[head, ...warnings].join("\n\n"), table.join("\n"), `**Commits tested:** ${commits(shas) || "unknown"}`];
  const passing = result.flows.filter((f) => f.result === "passed" && f.evidence.length);
  if (passing.length) {
    const shown = passing.map((f) => [`**${f.name}**`, ...(images(f.evidence, uploads).length ? images(f.evidence, uploads) : [links(f.evidence, uploads)])].join("\n\n"));
    sections.push(`+++ Passing evidence\n\n${shown.join("\n\n")}\n\n+++`);
  }
  if (result.suspects.length) {
    const suspect = (s: QaResult["suspects"][number]) => {
      const ev = links(s.evidence, uploads);
      return `- **${s.suspect}**: ${s.tried}${ev ? ` · ${ev}` : ""}`;
    };
    sections.push(`+++ Suspects, not reproduced\n\n${result.suspects.map(suspect).join("\n")}\n\n+++`);
  }
  return sections.join("\n\n");
}

/** A coverage summary read back, for the QA verdict. */
export type Coverage = {
  branch: string;
  flows: number;
  passed: number;
  blocked: number;
  notReached: number;
  /** The tickets of the defects the run hit, each once: new ones it filed, and known ones that reproduced. */
  defects: { identifier: string; url: string; known: boolean }[];
  blockedFlows: { flow: string; gap: string }[];
  /** Every flow in the summary's order, with how it came out and, for a defect, its ticket. */
  walked: WalkedFlow[];
  /** What the run left of the UI unwalked, in words, or null. */
  uiGap: string | null;
  /** The commits line, as written: `api \`abc1234\`, app \`def5678\``. */
  commits: string;
};

/** A flow as a coverage summary reports it. */
export type WalkedFlow = { flow: string; result: Flow["result"]; ticket: string | null };

/** A row's result cell's lead, back to the result it renders. */
const RESULT_LEADS: [string, Flow["result"]][] = [["✅ ", "passed"], ["❌ ", "defect"], ["⛔ ", "blocked"], ["⏭ ", "not-reached"]];

const HEAD_LINE = /^\*\*QA coverage\*\* of `([^`]+)`: (\d+) flows · (\d+) passed · \d+ new · \d+ known still reproduce · (\d+) blocked · (\d+) not reached$/m;
/** The head before defects became tickets: its runs' QA-n comments aren't tickets, so only its known ones count. */
const OLD_HEAD_LINE = /^\*\*QA coverage\*\* of `([^`]+)`: (\d+) flows · (\d+) passed · \d+ hit a defect · (\d+) blocked · (\d+) not reached$/m;
const ROW = /^\| ((?:[^|\\]|\\.)*) \| (.*) \|$/gm;
const DEFECT_CELL = /^❌ (New|Known): \[([A-Z][A-Z0-9]*-\d+)\]\(([^)]+)\)/;

/** The coverage summary in a comment's text, as `renderCoverage` wrote it, or null. */
export function parseCoverage(text: string): Coverage | null {
  const head = HEAD_LINE.exec(text) ?? OLD_HEAD_LINE.exec(text);
  if (!head) return null;
  const [, branch, flows, passed, blocked, notReached] = head;
  const defects: Coverage["defects"] = [];
  const blockedFlows: Coverage["blockedFlows"] = [];
  const walked: WalkedFlow[] = [];
  for (const [, name, result] of text.matchAll(ROW)) {
    const flow = name!.replaceAll("\\|", "|");
    const d = DEFECT_CELL.exec(result!);
    const lead = RESULT_LEADS.find(([l]) => result!.startsWith(l));
    if (lead) walked.push({ flow, result: lead[1], ticket: d?.[2] ?? null });
    if (d && !defects.some((x) => x.identifier === d[2])) defects.push({ identifier: d[2]!, url: d[3]!, known: d[1] === "Known" });
    if (result!.startsWith("⛔ Blocked: ")) blockedFlows.push({ flow, gap: result!.slice("⛔ Blocked: ".length).split(" · ")[0]! });
  }
  const commits = /^\*\*Commits tested:\*\* (.*)$/m.exec(text)?.[1] ?? "unknown";
  const gap = text.split("\n").find((l) => l.startsWith(UI_GAP))?.slice(UI_GAP.length) ?? null;
  return { branch: branch!, flows: +flows!, passed: +passed!, blocked: +blocked!, notReached: +notReached!, defects, blockedFlows, walked, uiGap: gap, commits };
}
