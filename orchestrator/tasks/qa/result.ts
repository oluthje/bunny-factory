// The qa run's structured pass: every flow with its result, every defect it reproduced (each new one
// with the labels its ticket gets), the known defects it checked again, and the suspects it couldn't
// reproduce. The zod schema is the one place the shape lives; the orchestrator files and posts from
// it (report.ts), never the agent. Pure: no I/O, so it is unit-tested in result.test.ts.
import { z } from "zod/v4";
import { parseStructuredOutput, structuredRetryPrompt, toCliJsonSchema } from "../../src/structured.ts";
import { labelProblems, type LabelRules } from "./bug-labels.ts";
import { SEVERITIES } from "./defects.ts";

const knownItem = z
  .string()
  .describe("With `knownAs`, when the known ticket lists several defects: which one this is, quoted or named as the ticket has it. Empty when the ticket is one defect, or without `knownAs`.");

const evidenceSchema = z
  .array(
    z.strictObject({
      file: z.string().min(1).describe("The file's name in the evidence directory, such as `double-refund.mp4` or `create-subscription.txt`."),
      note: z.string().describe("What it shows, when the name doesn't say, such as `fails: expected 1, got 2`. Empty otherwise. A video always has one: its timeline, such as `0:00 Platform fee $200 · 0:04 adjust by 10% · 0:08 Revert → $100`."),
    }),
  )
  .describe("The evidence files, as saved in the evidence directory.");

const defectSchema = z.strictObject({
  title: z
    .string()
    .min(1)
    .describe("`<Area>: <what's wrong>`, under 80 characters, in the screen's words, such as `Quote builder: a rejected coupon still says \"Coupon added successfully\"`. One wrong result. No mutation, function or class names unless the defect shows only in the API."),
  summary: z.string().min(1).describe("One to three plain sentences: what goes wrong, and what it costs the user. The ticket opens with it."),
  severity: z.enum(SEVERITIES).describe("Blocker: data loss, wrong money, a core flow broken, a security hole. High: ship only with a fix or a waiver. Medium: real, with a workaround. Low: cosmetic or rare."),
  area: z.string().min(1).describe("Where it is, as `Area › Part`, such as `Invoices › Refunds`."),
  steps: z
    .array(z.string().min(1))
    .min(1)
    .describe("The steps that reproduce it, from a fresh start, one per item, in the app's words: screens, buttons and fields as labelled. Seeded data is one first step, `Given: …`. API calls only in an API defect."),
  expected: z.string().min(1).describe("A sentence or two."),
  actual: z.string().min(1).describe("A sentence or two: the wrong result. Other tries, control cases and the cause go in `agentNotes`."),
  evidence: evidenceSchema,
  where: z.array(z.string()).describe("The code it points at, as `repo/path:line`. Empty when you didn't find it."),
  reproduced: z.string().regex(/^\d+\/\d+$/).describe("How many of your tries reproduced it, as `3/3`."),
  agentNotes: z.string().describe("Spec output, console errors, a network log excerpt: what helps whoever fixes it. Empty if none."),
  knownAs: z
    .string()
    .nullable()
    .describe("The known defect this is, by its ticket's id (`REC-201`), matched by the same steps and the same wrong result. One that is done is a regression. Null for a new defect."),
  knownItem,
  labels: z
    .array(z.string())
    .describe("For a new defect or a regression: the labels its ticket gets, by name, chosen from the label rules. Not Bug: the factory adds it. Empty for an open known defect."),
});

const flowSchema = z.strictObject({
  name: z.string().min(1).describe("The flow, in a few words, as the QA scope lists it."),
  interface: z
    .enum(["UI", "API"])
    .describe("Where the flow is walked: `UI` in the browser, as a user; `API` as an API client. A flow walked in the UI and checked through the API too is `UI`."),
  result: z.enum(["passed", "defect", "blocked", "not-reached"]),
  defect: z.number().int().min(1).nullable().describe("For `defect`: which defect it hit, by its position in `defects`, from 1. Null otherwise."),
  blockedBy: z.string().nullable().describe("For `blocked`: the runner gap that stopped it, in a few words. Null otherwise."),
  evidence: evidenceSchema,
  knownAs: z
    .string()
    .nullable()
    .describe("For `passed`: the id of an open known defect whose steps this flow walked and that didn't reproduce. Null otherwise."),
  knownItem,
  knownOutcome: z
    .enum(["fixed", "not-reproduced"])
    .nullable()
    .describe("With `knownAs`: `fixed` when a release change explains why it no longer happens, `not-reproduced` when nothing does. Null otherwise."),
  knownNote: z.string().describe("With `knownAs`: one sentence on why, naming the release change for `fixed`. Empty otherwise."),
});

export const qaResultSchema = z
  .strictObject({
    flows: z.array(flowSchema).min(1).describe("Every flow, in the order of the coverage table: the QA scope's flows first, then the ones you added."),
    defects: z.array(defectSchema).describe("Every defect you reproduced, known ones included, each once."),
    suspects: z
      .array(
        z.strictObject({
          suspect: z.string().min(1),
          tried: z.string().min(1).describe("What you tried, and what happened."),
          evidence: evidenceSchema.describe("What you saw, as saved in the evidence directory: a screenshot or video of it in the app when a user could see it. Empty when there was nothing to see."),
        }),
      )
      .describe("Suspects you tried and couldn't reproduce."),
  })
  .describe("The qa run's coverage, defects and suspects, as written in its findings.");

export type QaResult = z.infer<typeof qaResultSchema>;
export type Defect = QaResult["defects"][number];
export type Flow = QaResult["flows"][number];

/** The JSON Schema handed to `claude --json-schema`. */
export const qaResultJsonSchema = (): string => toCliJsonSchema(qaResultSchema);

/** The known defects the run was given: done or not, by reference. */
export type KnownRefs = ReadonlyMap<string, { done: boolean }>;

/** Whether a defect gets a ticket of its own: a new one, or a regression of a done one. */
export const isFiled = (d: Defect, known: KnownRefs): boolean => d.knownAs === null || known.get(d.knownAs)?.done === true;

/**
 * What the schema can't say: each result's fields agree with it, every known reference is one the
 * run was given, and each defect that gets a ticket has labels that fit the rules.
 */
function problems(r: QaResult, known: KnownRefs, rules: LabelRules): string[] {
  const out: string[] = [];
  r.flows.forEach((f, i) => {
    const at = `flows[${i}] (${f.name})`;
    if (f.result === "defect" && (f.defect === null || f.defect > r.defects.length)) out.push(`${at}: a \`defect\` result needs \`defect\`, a position in \`defects\`.`);
    if (f.result !== "defect" && f.defect !== null) out.push(`${at}: only a \`defect\` result names a defect.`);
    if (f.result === "blocked" && !f.blockedBy) out.push(`${at}: a \`blocked\` result needs \`blockedBy\`.`);
    if (f.knownAs !== null && f.result !== "passed") out.push(`${at}: only a passed flow carries \`knownAs\`; a known defect that still reproduces goes in \`defects\` with \`knownAs\`.`);
    if ((f.knownAs === null) !== (f.knownOutcome === null)) out.push(`${at}: \`knownAs\` and \`knownOutcome\` go together.`);
    if (f.knownAs !== null && !known.has(f.knownAs)) out.push(`${at}: \`${f.knownAs}\` isn't one of the known defects.`);
    if (f.knownAs === null && f.knownItem) out.push(`${at}: \`knownItem\` goes with \`knownAs\` only.`);
  });
  // One verdict per known defect, or per item of one: two would post comments that contradict each other.
  const checked = [...r.defects, ...r.flows].filter((x) => x.knownAs !== null).map((x) => `${x.knownAs}${x.knownItem ? ` (${x.knownItem})` : ""}`);
  for (const ref of new Set(checked.filter((k, i) => checked.indexOf(k) !== i))) out.push(`\`${ref}\` is checked more than once: give each known defect, or each item of one, one result in one place.`);
  r.defects.forEach((d, i) => {
    const at = `defects[${i}] (${d.title})`;
    if (d.knownAs !== null && !known.has(d.knownAs)) out.push(`${at}: \`${d.knownAs}\` isn't one of the known defects.`);
    if (d.knownAs === null && d.knownItem) out.push(`${at}: \`knownItem\` goes with \`knownAs\` only.`);
    if (!r.flows.some((f) => f.defect === i + 1)) out.push(`${at}: no flow hit it; add the flow that did.`);
    if (isFiled(d, known)) for (const p of labelProblems(d.labels, rules)) out.push(`${at}: ${p}`);
  });
  return out;
}

/** The result from the pass's `claude --output-format json` output, validated again here. */
export function parseQaResult(resultJson: string, known: KnownRefs, rules: LabelRules, stderr = ""): { ok: true; result: QaResult } | { ok: false; error: string } {
  const parsed = parseStructuredOutput(resultJson, qaResultSchema, { pass: "The coverage pass", noun: "coverage" }, stderr);
  if (!parsed.ok) return parsed;
  const found = problems(parsed.value, known, rules);
  return found.length ? { ok: false, error: `The coverage doesn't add up:\n${found.map((p) => `- ${p}`).join("\n")}` } : { ok: true, result: parsed.value };
}

export function qaRetryPrompt(error: string): string {
  return structuredRetryPrompt(error, "Answer again with the flows, defects and suspects your findings give, in the same structure.");
}
