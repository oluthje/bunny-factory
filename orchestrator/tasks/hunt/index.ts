// `hunt` takes the one invariant its ticket's `**Invariant:** <id>` line names and tries to break it
// on `main`, across the whole product, with the stack and the browser. Nothing is pushed. No line,
// or an id the invariant list doesn't have, stops the run before any runner, with the ids listed.
// The factory uploads the evidence and posts one summary comment on the hunt ticket; the run ends
// done, or waits on Oscar with any open question. Known defects and label rules are gathered as qa
// gathers them, from qa's pure modules. The tree of its prompt is in tasks/README.md; the design
// is docs/hunt-design.md.
import fs from "node:fs";
import path from "node:path";
import { uploadEvidence } from "../../src/evidence.ts";
import { teamLabels, ticketsWithLabelOpenOrDoneSince } from "../../src/linear.ts";
import { skillSection } from "../../src/prompt.ts";
import { finish, passResult, type Outcome, type Prepared, type RunContext, type Stop, type Task } from "../../src/task.ts";
import { labelRules, renderLabelRules } from "../qa/bug-labels.ts";
import { BUG_LABEL, doneSince, KNOWN_DEFECTS, knownDefectsOf, renderKnownCount, renderKnownDefectsFile } from "../qa/defects.ts";
import type { KnownRefs } from "../qa/result.ts";
import { invariantOf, parseInvariants } from "./invariants.ts";
import { FINDINGS, LABEL_RULES, promptVars } from "./prompt.ts";
import { renderSummary } from "./report.ts";
import { huntResultJsonSchema, huntRetryPrompt, parseHuntResult } from "./result.ts";

/** The invariant list: uploaded to the runner as one of the task's docs, and read here to look the ticket's invariant up. */
const INVARIANTS = "invariants.md";

export const hunt: Task = {
  skills: ["factory-rules", "factory-stack", "factory-qa-risk", "factory-capture"],
  docs: [INVARIANTS],
  browser: true,
  stack: true,
  branch: "none", // tests origin/main; nothing it commits is pushed
  base: null,
  timeLimitMinutes: 60,
  clock: null,
  onBulkParent: false,
  prepare,
  watch: null,
};

async function prepare({ step, runId, ticket, base, localDir, timeLimitMinutes, baseShas }: RunContext): Promise<Prepared | Stop> {
  // Read in a step: a replay after a deploy that edits the list keeps the invariant the run started with.
  const list = await step.run("read-invariants", () => fs.readFileSync(path.join(import.meta.dirname, INVARIANTS), "utf8"));
  const parsed = parseInvariants(list);
  if (!parsed.ok) return { stop: { end: { status: "failed", next: "human" }, text: `Not hunting: ${parsed.error}`, record: { error: parsed.error } } };
  const named = invariantOf(ticket.description, parsed.invariants);
  if (!named.ok) return { stop: { end: { status: "succeeded", next: "human" }, text: `Not hunting: ${named.error}` } };
  const { invariant } = named;

  // The Bug tickets to match against, and when this run started: filing (next) asks whether a
  // defect is one another run filed after it.
  const { known } = await step.run("gather-known-bugs", async () => {
    const now = new Date();
    return { known: knownDefectsOf(await ticketsWithLabelOpenOrDoneSince(BUG_LABEL, doneSince(now))), startedAt: now.toISOString() };
  });
  const knownRefs: KnownRefs = new Map(known.map((k) => [k.ref, { done: k.done }]));
  const knownByRef = new Map(known.map((k) => [k.ref, k]));
  const rules = labelRules(await step.run("gather-labels", () => teamLabels()));
  const runnerGaps = await step.run("read-runner-gaps", () => skillSection("factory-stack", "Runner gaps"));
  const parse = (text: string, stderr = "") => parseHuntResult(text, knownRefs, rules, stderr);

  return {
    vars: promptVars({ invariant, knownCount: renderKnownCount(known), labelRules: renderLabelRules(rules), runnerGaps }),
    outputs: { findings: FINDINGS },
    inputs: { [KNOWN_DEFECTS]: renderKnownDefectsFile(known), [LABEL_RULES]: renderLabelRules(rules) },
    // The pass answers from the findings alone, in a fresh session: resuming would load the run's whole context again.
    pass: { schema: huntResultJsonSchema(), parse, retryPrompt: huntRetryPrompt, needs: FINDINGS, fresh: [FINDINGS, LABEL_RULES] },
    followUp: null,

    conclude: async ({ files, structured, passError, timedOut }: Outcome) => {
      const findings = files.findings!.trim();
      const extracted = !findings ? null : passResult(passError, () => parse(structured));
      const result = extracted?.ok ? extracted.result : null;
      const status = timedOut ? "timed_out" : result ? "succeeded" : "failed";

      let summary: string | null = null;
      if (result) {
        const evidence = [...result.flows, ...result.defects, ...result.nitpicks].flatMap((x) => x.evidence.map((e) => e.file));
        const uploads = await step.run("upload-evidence", () => uploadEvidence(localDir, evidence));
        summary = renderSummary({ invariant: invariant.id, result, uploads, known: knownByRef, branch: base, shas: baseShas });
      }

      await step.run("report", async () => {
        const why = extracted && !extracted.ok ? extracted.error : "none";
        const head = !findings
          ? timedOut
            ? `Timed out after ${timeLimitMinutes} minutes without writing findings.`
            : "Finished without writing findings."
          : !result
            ? `Hunted, **without readable results** (${why}). The findings are below.`
            : timedOut
              ? `Timed out after ${timeLimitMinutes} minutes: the flows not reached say how far it got.`
              : null;
        const body = summary ?? (findings ? `+++ Findings\n\n${findings}\n\n+++` : "");
        const error = !findings ? "The agent wrote no findings." : !result ? `No results: ${why}` : null;
        await finish({
          runId,
          ticketId: ticket.id,
          // The summary is the result; an open question is Oscar's to answer.
          end: { status, next: result?.openQuestions.length ? "human" : "done" },
          text: [head, body].filter(Boolean).join("\n\n"),
          record: error ? { error } : {},
        });
      });
      return { status, prUrls: [] };
    },
  };
}
