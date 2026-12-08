// What a hunt run posts, rendered from its structured result (result.ts): the summary comment on the
// hunt ticket, a row per flow with its class, result and evidence, then each defect in full, the
// known defects that reproduced or no longer do, the nitpicks, the open questions, what needs a
// human, and the commits tested. Each part is its own function, so filing defects as tickets can
// swap the defects section for links and reuse `renderDefect` for a ticket's body. Evidence links
// are qa's (tasks/qa/report.ts). Pure: no I/O, so it is unit-tested in report.test.ts.
import type { KnownDefect } from "../qa/defects.ts";
import { cell, images, links, testedOn, type Uploads } from "../qa/report.ts";
import type { Defect, Flow, HuntResult } from "./result.ts";

/** The known defects the run was given, by reference. */
export type Known = ReadonlyMap<string, KnownDefect>;

const SOURCE_NAMES = {
  docs: "the docs",
  schema: "api/schema.graphql",
  invariants: "the invariant list",
  spec: "a spec",
} as const;

/** An Expected's source in words: a reference in code, or for arithmetic and consistency, the reason. */
export function sourceWords(source: Defect["source"]): string {
  switch (source.kind) {
    case "ticket":
      return `ticket ${source.ref}`;
    case "arithmetic":
    case "consistency":
      return `${source.kind}: ${source.ref}`;
    default:
      return `${SOURCE_NAMES[source.kind]}, \`${source.ref}\``;
  }
}

const knownLink = (k: KnownDefect) => `[${k.ref}](${k.url})`;

/**
 * A defect in full, for a reader who comes to it cold: the summary, its tier and area, a known
 * ticket it matched, Steps, Expected with its source, Actual, the numbers that disagree, its
 * pictures, the evidence a file per line, where in the code, how often it reproduced, and whether
 * account fast forward reached it. Lines, without a heading: the summary numbers them.
 */
export function renderDefect(d: Defect, uploads: Uploads, known: Known): string[] {
  const match = d.knownAs ? known.get(d.knownAs) : undefined;
  const lines = [d.summary.trim(), "", `**Tier:** ${d.tier} · **Area:** ${d.area}`];
  if (match) lines.push("", match.done ? `Regression of ${knownLink(match)}.` : `Known: ${knownLink(match)}, still reproduces.`);
  lines.push("", "**Steps**", "", ...d.steps.map((s, i) => `${i + 1}. ${s}`));
  lines.push("", `**Expected:** ${d.expected} (Source: ${sourceWords(d.source)})`, "", `**Actual:** ${d.actual}`);
  if (d.numbers.length) lines.push("", "| Where | Number |", "|---|---|", ...d.numbers.map((n) => `| ${cell(n.surface)} | ${cell(n.value)} |`));
  const shown = images(d.evidence, uploads);
  if (shown.length) lines.push("", ...shown);
  lines.push("", "**Evidence**", "", ...d.evidence.map((e) => `- ${links([e], uploads)}`));
  lines.push("", `**Where:** ${d.where.length ? d.where.map((w) => `\`${w}\``).join(", ") : "Not found"}`, `**Reproduced:** ${d.reproduced}`);
  if (d.fastForward) lines.push("Reproduced under account fast forward.");
  if (d.labels.length) lines.push(`**Labels:** ${d.labels.join(", ")}`);
  if (d.agentNotes.trim()) lines.push("", "+++ Agent notes", "", d.agentNotes.trim(), "", "+++");
  return lines;
}

function resultCell(f: Flow, defects: readonly Defect[]): string {
  switch (f.result) {
    case "passed":
      return f.knownAs ? `✅ Passed · ${f.knownAs} no longer reproduces` : "✅ Passed";
    case "defect":
      return `❌ Defect ${f.defect} (${defects[f.defect! - 1]!.tier})`;
    case "blocked":
      return `⛔ Blocked: ${f.blockedBy}`;
    case "not-reached":
      return "⏭ Not reached (time)";
  }
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The table: a row per flow with its class, result and evidence. */
export function renderFlows(result: HuntResult, uploads: Uploads): string {
  return [
    "| Flow | Class | Result | Evidence |",
    "|---|---|---|---|",
    ...result.flows.map((f) => `| ${cell(f.name)} | ${f.class} | ${cell(resultCell(f, result.defects))} | ${cell(links(f.evidence, uploads))} |`),
  ].join("\n");
}

/** Every defect in full, numbered as the rows name them. */
export function renderDefects(result: HuntResult, uploads: Uploads, known: Known): string {
  const defects = result.defects.map((d, i) => [`#### ${i + 1}. ${d.title}`, "", ...renderDefect(d, uploads, known)].join("\n"));
  return section("Defects", defects.join("\n\n"));
}

/** The known defects the run checked: the ones that reproduced, then the ones that no longer do. Null when it checked none. */
export function renderKnown(result: HuntResult, uploads: Uploads, known: Known): string | null {
  const lines: string[] = [];
  result.defects.forEach((d, i) => {
    const k = d.knownAs ? known.get(d.knownAs) : undefined;
    if (k) lines.push(`- ${knownLink(k)}: ${k.done ? "regression" : "still reproduces"}, defect ${i + 1}`);
  });
  for (const f of result.flows) {
    const k = f.knownAs ? known.get(f.knownAs) : undefined;
    if (!k) continue;
    const ev = links(f.evidence, uploads);
    lines.push(`- ${knownLink(k)}: no longer reproduces (${f.name}). ${f.knownNote}`.trim() + (ev ? ` · ${ev}` : ""));
  }
  return lines.length ? section("Known defects", lines.join("\n")) : null;
}

const section = (heading: string, body: string) => `### ${heading}\n\n${body || "None."}`;

/** The summary comment on the hunt ticket. */
export function renderSummary(args: { invariant: string; result: HuntResult; uploads: Uploads; known: Known; branch: string; shas: Record<string, string> }): string {
  const { invariant, result, uploads, known, branch, shas } = args;
  const flows = (r: Flow["result"]) => result.flows.filter((f) => f.result === r).length;
  const head = [
    `**Hunt** of \`${invariant}\` on \`${branch}\`: ${count(result.flows.length, "flow")}`,
    `${flows("passed")} passed`,
    `${flows("defect")} hit a defect`,
    `${flows("blocked")} blocked`,
    `${flows("not-reached")} not reached`,
    count(result.nitpicks.length, "nitpick"),
    count(result.openQuestions.length, "open question"),
  ].join(" · ");
  const nitpicks = result.nitpicks.map((n) => {
    const ev = links(n.evidence, uploads);
    return `- ${n.what} · ${n.where} · ${n.area}${ev ? ` · ${ev}` : ""}`;
  });
  const questions = result.openQuestions.map((q, i) => `${i + 1}. **${q.question}** The run saw: ${q.saw}`);
  return [
    head,
    renderFlows(result, uploads),
    renderDefects(result, uploads, known),
    renderKnown(result, uploads, known),
    section("Nitpicks", nitpicks.join("\n")),
    section("Open questions", questions.join("\n")),
    section("Needs a human", result.needsHuman.map((n) => `- ${n}`).join("\n")),
    `**Commits tested:** ${testedOn(branch, shas)}`,
  ]
    .filter((s): s is string => s !== null)
    .join("\n\n");
}
