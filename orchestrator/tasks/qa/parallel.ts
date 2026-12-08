// qa's follow-up pass (`Prepared.followUp`), which hunt uses too: parallel runs can't see each other's defects, so
// before filing, the factory lists the Bug tickets created since this run started and, when there are
// any, asks the same session once whether each defect it would file is one of them. A match becomes a
// comment on that ticket instead of a ticket of its own. The zod schema is the one place the answer's
// shape lives. Pure: no I/O, so it is unit-tested in parallel.test.ts.
import { z } from "zod/v4";
import type { BugTicket } from "../../src/linear.ts";
import { parseStructuredOutput, structuredRetryPrompt, toCliJsonSchema } from "../../src/structured.ts";
import type { Defect } from "./result.ts";

export const sameAsSchema = z
  .strictObject({
    sameAs: z
      .array(
        z.strictObject({
          defect: z.number().int().min(1).describe("The defect, by its position in `defects`, from 1."),
          ticket: z.string().nullable().describe("The id of the ticket listed above that is the same behaviour, or null when none is."),
        }),
      )
      .describe("One answer for each defect asked about."),
  })
  .describe("Which defects tickets filed meanwhile already cover.");

export type SameAs = z.infer<typeof sameAsSchema>;

export const sameAsJsonSchema = (): string => toCliJsonSchema(sameAsSchema);

/** A defect asked about: its position in `defects`, from 1, and what the question shows of it, which a hunt's defect has too. */
export type Asked = { number: number; defect: Pick<Defect, "title" | "steps" | "expected" | "actual"> };

/** The question: the tickets filed meanwhile, then each defect the run would file. A fresh session gets the findings after it. */
export function sameAsPrompt(asked: readonly Asked[], filed: readonly BugTicket[]): string {
  const tickets = filed.map((t) => `<ticket id="${t.identifier}" title="${t.title.replaceAll('"', "'")}">\n${t.description.trim() || "(no description)"}\n</ticket>`);
  const defects = asked.map(({ number, defect: d }) =>
    [`### ${number}. ${d.title}`, "", ...d.steps.map((s, i) => `${i + 1}. ${s}`), "", `**Expected:** ${d.expected}`, `**Actual:** ${d.actual}`].join("\n"),
  );
  return [
    "While this run went on, other runs filed these Bug tickets:",
    "",
    tickets.join("\n\n"),
    "",
    "For each defect below, which the factory would file as a new ticket, say whether it is the same behaviour as one of those tickets: the same steps and the same wrong result. The same area or the same code is not enough. A match gets your evidence as a comment on that ticket instead of a ticket of its own.",
    "",
    defects.join("\n\n"),
    "",
    "The run's findings come after them. Answer from the tickets, the defects and the findings alone, with no tool calls.",
  ].join("\n");
}

/** The answer, checked: every defect asked about answered once, each ticket one of those listed. */
export function parseSameAs(resultJson: string, asked: readonly Asked[], filed: readonly BugTicket[], stderr = ""): { ok: true; sameAs: SameAs } | { ok: false; error: string } {
  const parsed = parseStructuredOutput(resultJson, sameAsSchema, { pass: "The duplicate check", noun: "answers" }, stderr);
  if (!parsed.ok) return parsed;
  const ids = new Set(filed.map((t) => t.identifier));
  const out: string[] = [];
  for (const { number } of asked) {
    const n = parsed.value.sameAs.filter((a) => a.defect === number).length;
    if (n !== 1) out.push(`Defect ${number} has ${n} answers; give it one.`);
  }
  for (const a of parsed.value.sameAs) {
    if (!asked.some((x) => x.number === a.defect)) out.push(`Defect ${a.defect} wasn't asked about.`);
    if (a.ticket !== null && !ids.has(a.ticket)) out.push(`Defect ${a.defect}: \`${a.ticket}\` isn't one of the tickets listed.`);
  }
  return out.length ? { ok: false, error: `The answers don't add up:\n${out.map((p) => `- ${p}`).join("\n")}` } : { ok: true, sameAs: parsed.value };
}

export function sameAsRetryPrompt(error: string): string {
  return structuredRetryPrompt(error, "Answer again, one answer for each defect asked about.");
}

/** Each defect's match, by its position from 1: only the ones that matched. */
export function matchesOf(sameAs: SameAs | null): Map<number, string> {
  return new Map((sameAs?.sameAs ?? []).flatMap((a) => (a.ticket ? [[a.defect, a.ticket] as const] : [])));
}
