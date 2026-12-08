// What a hunt run posts on its own ticket, rendered from its structured result (result.ts): the
// summary comment, a row per flow with its class, result and evidence or ticket, each defect linked to
// the ticket filed for it or commented on, the known defects that reproduced or no longer do, the
// nitpicks, the open questions, what needs a human, and the commits tested. What is filed and
// commented elsewhere is ticket.ts. Evidence links are qa's (tasks/qa/report.ts). Pure: no I/O, so
// it is unit-tested in report.test.ts.
import type { KnownDefect } from "../qa/defects.ts";
import { cell, links, testedOn, type Uploads } from "../qa/report.ts";
import type { Defect, Flow, HuntResult } from "./result.ts";

/** The known defects the run was given, by reference. */
export type Known = ReadonlyMap<string, KnownDefect>;

const knownLink = (k: KnownDefect) => `[${k.ref}](${k.url})`;

/**
 * Where each defect the run hit is on Linear, by its position in `defects`: the ticket filed for it
 * (`filed`, a regression too), or the ticket it was commented on, an open known defect or one another
 * run filed meanwhile.
 */
export type DefectTicket = { identifier: string; url: string; filed: boolean };

const ticketLink = (t: DefectTicket) => `[${t.identifier}](${t.url})`;

/** How a defect reached Linear, in a few words: filed, a regression, or a comment on an existing ticket. */
function defectWords(d: Defect, t: DefectTicket, known: Known): { lead: string; how: string } {
  const match = d.knownAs ? known.get(d.knownAs) : undefined;
  if (t.filed) return match ? { lead: "Regression", how: `filed, a regression of ${knownLink(match)}` } : { lead: "New", how: "filed" };
  return match ? { lead: "Known", how: "known, commented" } : { lead: "Filed meanwhile", how: "filed meanwhile by another run, commented" };
}

function resultCell(f: Flow, defects: readonly Defect[], tickets: readonly DefectTicket[], known: Known): string {
  switch (f.result) {
    case "passed":
      return f.knownAs ? `✅ Passed · ${f.knownAs} no longer reproduces` : "✅ Passed";
    case "defect": {
      const d = defects[f.defect! - 1]!;
      const t = tickets[f.defect! - 1]!;
      const { lead } = defectWords(d, t, known);
      return `❌ ${lead}: ${ticketLink(t)}${t.filed ? "" : ", still reproduces"} (${d.tier})`;
    }
    case "blocked":
      return `⛔ Blocked: ${f.blockedBy}`;
    case "not-reached":
      return "⏭ Not reached (time)";
  }
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The table: a row per flow with its class, result and evidence. */
export function renderFlows(result: HuntResult, tickets: readonly DefectTicket[], uploads: Uploads, known: Known): string {
  return [
    "| Flow | Class | Result | Evidence |",
    "|---|---|---|---|",
    ...result.flows.map((f) => `| ${cell(f.name)} | ${f.class} | ${cell(resultCell(f, result.defects, tickets, known))} | ${cell(links(f.evidence, uploads))} |`),
  ].join("\n");
}

/** Every defect, numbered as the rows name them, linked to its ticket. */
export function renderDefects(result: HuntResult, tickets: readonly DefectTicket[], known: Known): string {
  const lines = result.defects.map((d, i) => {
    const t = tickets[i]!;
    return `${i + 1}. ${ticketLink(t)}: ${d.title} · ${d.tier} · ${defectWords(d, t, known).how}`;
  });
  return section("Defects", lines.join("\n"));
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
export function renderSummary(args: {
  invariant: string;
  result: HuntResult;
  uploads: Uploads;
  known: Known;
  /** Each defect's ticket, by its position in `defects`. */
  tickets: readonly DefectTicket[];
  branch: string;
  shas: Record<string, string>;
}): string {
  const { invariant, result, uploads, known, tickets, branch, shas } = args;
  // Each ticket once: two defects can match the same known one.
  const distinct = (filed: boolean) => new Set(tickets.filter((t) => t.filed === filed).map((t) => t.identifier)).size;
  const flows = (r: Flow["result"]) => result.flows.filter((f) => f.result === r).length;
  const head = [
    `**Hunt** of \`${invariant}\` on \`${branch}\`: ${count(result.flows.length, "flow")}`,
    `${flows("passed")} passed`,
    `${flows("defect")} hit a defect`,
    `${flows("blocked")} blocked`,
    `${flows("not-reached")} not reached`,
    count(distinct(true), "ticket filed", "tickets filed"),
    `${distinct(false)} known still ${distinct(false) === 1 ? "reproduces" : "reproduce"}`,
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
    renderFlows(result, tickets, uploads, known),
    renderDefects(result, tickets, known),
    renderKnown(result, uploads, known),
    section("Nitpicks", nitpicks.join("\n")),
    section("Open questions", questions.join("\n")),
    section("Needs a human", result.needsHuman.map((n) => `- ${n}`).join("\n")),
    `**Commits tested:** ${testedOn(branch, shas)}`,
  ]
    .filter((s): s is string => s !== null)
    .join("\n\n");
}
