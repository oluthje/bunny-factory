// What a hunt run files and comments, rendered from one defect or flow of its structured result
// (result.ts): a ticket's title, body and priority for each new defect or regression, a comment on an
// open known defect that reproduced, and one on a known defect whose flow now passes. The summary
// comment on the hunt ticket is report.ts. Evidence links and the commits tested are qa's
// (tasks/qa/report.ts). Pure: no I/O, so it is unit-tested in ticket.test.ts.
import type { Priority } from "../../src/linear.ts";
import type { KnownDefect } from "../qa/defects.ts";
import { cell, images, links, type Uploads } from "../qa/report.ts";
import type { Defect, Flow, Tier } from "./result.ts";

/** The hunt a ticket or comment comes from: its ticket, its invariant, and the commits it tested (`testedOn`). */
export type HuntRef = { identifier: string; url: string; invariant: string; tested: string };

/** A defect ticket's priority: Critical is Urgent, Core is High, so hunt tickets sort with qa's. */
export const PRIORITY_OF: Record<Tier, Priority> = { Critical: 1, Core: 2 };

/** The opening of a comment on a known defect that reproduced again. */
export const REPRODUCED = "Reproduced on";
/** The opening of a comment on a known defect whose flow passed. */
export const NO_LONGER_REPRODUCES = "No longer reproduces on";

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
const byHunt = (hunt: HuntRef) => `the hunt of \`${hunt.invariant}\` in [${hunt.identifier}](${hunt.url})`;
const numbersTable = (d: Defect) =>
  d.numbers.length ? ["", "| Where | Number |", "|---|---|", ...d.numbers.map((n) => `| ${cell(n.surface)} | ${cell(n.value)} |`)] : [];
const FAST_FORWARD = "Reproduced under account fast forward.";

/** A filed defect's ticket title: the wrong numbers, and a regression says so first. */
export const ticketTitle = (d: Defect, regressionOf: KnownDefect | null): string => (regressionOf ? `Regression: ${d.title}` : d.title);

/**
 * A new defect's ticket body, for a reader who comes to it cold: the summary, a `Found by:` line,
 * its tier and area, the done ticket a regression brings back, Steps, Expected with its source,
 * Actual, the numbers that disagree, its pictures, the evidence a file per line, where in the code,
 * how often it reproduced, and whether account fast forward reached it. Its labels are the ticket's.
 */
export function renderTicket(args: { defect: Defect; hunt: HuntRef; uploads: Uploads; regressionOf: KnownDefect | null }): string {
  const { defect: d, hunt, uploads, regressionOf } = args;
  const lines = [d.summary.trim(), "", `**Found by:** ${byHunt(hunt)}, on ${hunt.tested}`, "", `**Tier:** ${d.tier} · **Area:** ${d.area}`];
  if (regressionOf) lines.push("", `Regression of ${knownLink(regressionOf)}.`);
  lines.push("", "**Steps**", "", ...d.steps.map((s, i) => `${i + 1}. ${s}`));
  lines.push("", `**Expected:** ${d.expected} (Source: ${sourceWords(d.source)})`, "", `**Actual:** ${d.actual}`);
  lines.push(...numbersTable(d));
  const shown = images(d.evidence, uploads);
  if (shown.length) lines.push("", ...shown);
  lines.push("", "**Evidence**", "", ...d.evidence.map((e) => `- ${links([e], uploads)}`));
  lines.push("", `**Where:** ${d.where.length ? d.where.map((w) => `\`${w}\``).join(", ") : "Not found"}`, `**Reproduced:** ${d.reproduced}`);
  if (d.fastForward) lines.push(FAST_FORWARD);
  if (d.agentNotes.trim()) lines.push("", "+++ Agent notes", "", d.agentNotes.trim(), "", "+++");
  return lines.join("\n");
}

/** The comment on a known defect that reproduced again, or on a ticket another run filed meanwhile: the fresh numbers and evidence. */
export function reproducedComment(d: Defect, hunt: HuntRef, uploads: Uploads): string {
  return [
    `${REPRODUCED} ${hunt.tested}, by ${byHunt(hunt)}.`,
    "",
    `**Tier in this run:** ${d.tier}`,
    `**Actual:** ${d.actual}`,
    ...numbersTable(d),
    "",
    `**Evidence:** ${links(d.evidence, uploads) || "None"}`,
    ...images(d.evidence, uploads),
    ...(d.fastForward ? ["", FAST_FORWARD] : []),
  ].join("\n");
}

/** The comment on a known defect whose steps a flow walked and that didn't reproduce. Nothing is closed. */
export function noLongerReproducesComment(f: Flow, hunt: HuntRef, uploads: Uploads): string {
  return [
    `${NO_LONGER_REPRODUCES} ${hunt.tested}, by ${byHunt(hunt)}: ${f.name}. ${f.knownNote}`.trim(),
    "",
    `**Evidence:** ${links(f.evidence, uploads) || "None"}`,
    ...images(f.evidence, uploads),
  ].join("\n");
}
