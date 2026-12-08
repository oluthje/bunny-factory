// The hunt run's structured pass: every flow it built for its invariant with its class and result,
// every defect it reproduced (graded Critical or Core by the `factory-qa-risk` skill, its Expected
// sourced, each new one with the labels its ticket gets), the nitpicks, the open questions, and what
// it couldn't reach. The zod schema is the one place the shape lives; the orchestrator posts from it
// (report.ts), never the agent. Known defects and label rules are qa's (tasks/qa/defects.ts,
// bug-labels.ts). Pure: no I/O, so it is unit-tested in result.test.ts.
import { z } from "zod/v4";
import { parseStructuredOutput, structuredRetryPrompt, toCliJsonSchema } from "../../src/structured.ts";
import { labelProblems, type LabelRules } from "../qa/bug-labels.ts";
import type { KnownRefs } from "../qa/result.ts";
import { CLASSES } from "./invariants.ts";

/** The tiers that make a defect. Contained and Cosmetic are nitpicks, never in `defects`. */
export const TIERS = ["Critical", "Core"] as const;
export type Tier = (typeof TIERS)[number];

/**
 * Where an Expected comes from. There is no kind for a judgment about intended behaviour: that is an
 * open question, so the shape keeps an opinion from becoming a defect.
 */
export const SOURCE_KINDS = ["docs", "schema", "invariants", "spec", "ticket", "arithmetic", "consistency"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const evidenceItem = z.strictObject({
  file: z.string().min(1).describe("The file's name in the evidence directory, such as `invoice.pdf`, `quote-builder.png` or `first_invoice_spec.rb`."),
  note: z.string().describe("What it shows, when the name doesn't say, such as `total $1,200.00`. Empty otherwise. A video always has one: its timeline."),
});
const evidenceSchema = z.array(evidenceItem).describe("The evidence files, as saved in the evidence directory.");

const sourceSchema = z
  .strictObject({
    kind: z.enum(SOURCE_KINDS),
    ref: z
      .string()
      .min(1)
      .describe(
        "`docs`: the path in ~/bunny/docs or ~/bunny/docs-developer. `schema`: the type or field in api/schema.graphql. `invariants`: the invariant's id. `spec`: `repo/path:line`. `ticket`: its id. `arithmetic` or `consistency`: the one-line reason, such as `the lines sum to $1,204.50` or `the PDF and the API disagree`.",
      ),
  })
  .describe("Where the Expected comes from. A judgment about how the product should behave has no kind: it is an open question.");

const defectSchema = z.strictObject({
  title: z
    .string()
    .min(1)
    .describe("The wrong numbers, under 80 characters, in the screen's words: `Quote total $1,204.50, first invoice $1,200.00 after mid-period upgrade`. For a Core defect, what is blocked."),
  summary: z.string().min(1).describe("One to three plain sentences: what goes wrong, and what it costs the customer."),
  tier: z.enum(TIERS).describe("Critical: wrong money, a wrong number a customer reads, two surfaces disagreeing, lost or corrupted data, another account's data. Core: established functionality that doesn't work and blocks the user."),
  area: z.string().min(1).describe("Where it is, as `Area › Part`, such as `Quotes › Applying`."),
  steps: z
    .array(z.string().min(1))
    .min(1)
    .describe("The steps that reproduce it, from a fresh start, one per item, through the UI or the public API. Seeded data is one first step, `Given: …`. Account fast forward is a step, with its date."),
  expected: z.string().min(1).describe("A sentence or two: the right result."),
  source: sourceSchema,
  actual: z.string().min(1).describe("A sentence or two: the wrong result."),
  numbers: z
    .array(z.strictObject({ surface: z.string().min(1).describe("The surface, or `run's arithmetic` for the figure you computed."), value: z.string().min(1) }))
    .describe("The numbers that disagree, each with where it was read. Empty for a Core defect with no number in it."),
  evidence: evidenceSchema.min(1).describe("The evidence files, as saved in the evidence directory: a failing spec where one is possible, the PDF for a document. At least one."),
  where: z.array(z.string()).describe("The code it points at, as `repo/path:line`. Empty when you didn't find it."),
  reproduced: z.string().regex(/^\d+\/\d+$/).describe("How many of your tries reproduced it, as `3/3`."),
  fastForward: z.boolean().describe("Whether it was reached under account fast forward."),
  agentNotes: z.string().describe("Spec output, console errors, the cause: what helps whoever fixes it. Empty if none."),
  knownAs: z
    .string()
    .nullable()
    .describe("The known defect this is, by its ticket's id (`REC-201`), matched by the same steps and the same wrong result. One that is done is a regression. Null for a new defect."),
  labels: z
    .array(z.string())
    .describe("For a new defect or a regression: the labels its ticket gets, by name, from the label rules. Not Bug: the factory adds it. Empty for a match to an open known defect."),
});

const flowSchema = z.strictObject({
  name: z.string().min(1).describe("The flow, in a few words: the variation it tried."),
  class: z.enum(["baseline", ...CLASSES]).describe("The class it varies, from the `factory-qa-risk` skill; `baseline` for the plain path the variations start from."),
  result: z.enum(["passed", "defect", "blocked", "not-reached"]),
  defect: z.number().int().min(1).nullable().describe("For `defect`: which defect it hit, by its position in `defects`, from 1. Null otherwise."),
  blockedBy: z.string().nullable().describe("For `blocked`: the runner gap or what else stopped it, in a few words. Null otherwise."),
  evidence: evidenceSchema,
  knownAs: z.string().nullable().describe("For `passed`: the id of an open known defect whose steps this flow walked and that didn't reproduce. Null otherwise."),
  knownNote: z.string().describe("With `knownAs`: one sentence on what happened instead. Empty otherwise."),
});

export const huntResultSchema = z
  .strictObject({
    flows: z.array(flowSchema).min(1).describe("Every flow, in the order of the findings' table."),
    defects: z.array(defectSchema).describe("Every defect you reproduced, known ones included, each once."),
    nitpicks: z
      .array(
        z.strictObject({
          what: z.string().min(1).describe("One line: what is off."),
          where: z.string().min(1).describe("The screen or API call."),
          area: z.string().min(1),
          evidence: evidenceSchema.describe("Its screenshot."),
        }),
      )
      .describe("Contained and Cosmetic failures: a line each."),
    openQuestions: z
      .array(z.strictObject({ question: z.string().min(1), saw: z.string().min(1).describe("What the run saw that raised it.") }))
      .describe("Expected behaviour you could neither source nor settle by arithmetic: for Oscar."),
    needsHuman: z.array(z.string().min(1)).describe("What the run couldn't reach, one line each: a runner gap, or a flow it ran out of time for."),
  })
  .describe("The hunt's flows, defects, nitpicks, open questions and gaps, as written in its findings.");

export type HuntResult = z.infer<typeof huntResultSchema>;
export type Defect = HuntResult["defects"][number];
export type Flow = HuntResult["flows"][number];
export type Nitpick = HuntResult["nitpicks"][number];

/** The JSON Schema handed to `claude --json-schema`. */
export const huntResultJsonSchema = (): string => toCliJsonSchema(huntResultSchema);

/** Whether a defect gets a ticket of its own: a new one, or a regression of a done one. */
export const isFiled = (d: Defect, known: KnownRefs): boolean => d.knownAs === null || known.get(d.knownAs)?.done === true;

/** What the schema can't say: each result's fields agree, every known reference is one the run was given, and each filed defect's labels fit. */
function problems(r: HuntResult, known: KnownRefs, rules: LabelRules): string[] {
  const out: string[] = [];
  r.flows.forEach((f, i) => {
    const at = `flows[${i}] (${f.name})`;
    if (f.result === "defect" && (f.defect === null || f.defect > r.defects.length)) out.push(`${at}: a \`defect\` result needs \`defect\`, a position in \`defects\`.`);
    if (f.result !== "defect" && f.defect !== null) out.push(`${at}: only a \`defect\` result names a defect.`);
    if (f.result === "blocked" && !f.blockedBy) out.push(`${at}: a \`blocked\` result needs \`blockedBy\`.`);
    if (f.knownAs !== null && f.result !== "passed") out.push(`${at}: only a passed flow carries \`knownAs\`; a known defect that still reproduces goes in \`defects\` with \`knownAs\`.`);
    if (f.knownAs !== null && !known.has(f.knownAs)) out.push(`${at}: \`${f.knownAs}\` isn't one of the known defects.`);
  });
  // One verdict per known defect: two would contradict each other.
  const checked = [...r.defects, ...r.flows].flatMap((x) => (x.knownAs === null ? [] : [x.knownAs]));
  for (const ref of new Set(checked.filter((k, i) => checked.indexOf(k) !== i))) out.push(`\`${ref}\` is checked more than once: give each known defect one result in one place.`);
  r.defects.forEach((d, i) => {
    const at = `defects[${i}] (${d.title})`;
    if (d.knownAs !== null && !known.has(d.knownAs)) out.push(`${at}: \`${d.knownAs}\` isn't one of the known defects.`);
    if (!r.flows.some((f) => f.defect === i + 1)) out.push(`${at}: no flow hit it; add the flow that did.`);
    if (isFiled(d, known)) for (const p of labelProblems(d.labels, rules)) out.push(`${at}: ${p}`);
  });
  return out;
}

/** The result from the pass's `claude --output-format json` output, validated again here. */
export function parseHuntResult(resultJson: string, known: KnownRefs, rules: LabelRules, stderr = ""): { ok: true; result: HuntResult } | { ok: false; error: string } {
  const parsed = parseStructuredOutput(resultJson, huntResultSchema, { pass: "The hunt pass", noun: "results" }, stderr);
  if (!parsed.ok) return parsed;
  const found = problems(parsed.value, known, rules);
  return found.length ? { ok: false, error: `The results don't add up:\n${found.map((p) => `- ${p}`).join("\n")}` } : { ok: true, result: parsed.value };
}

export function huntRetryPrompt(error: string): string {
  return structuredRetryPrompt(error, "Answer again with the flows, defects, nitpicks, open questions and gaps your findings give, in the same structure.");
}
