// `hunt` takes the one invariant its ticket's `**Invariant:** <id>` line names and tries to break it
// on `main`, across the whole product, with the stack and the browser. Nothing is pushed. No line,
// or an id the invariant list doesn't have, stops the run before any runner, with the ids listed.
// The factory files each new defect, and each regression of a done Bug ticket, as a Bug ticket related
// to the hunt ticket, comments on each open known defect that reproduced or no longer does, and posts
// one summary comment linking them on the hunt ticket. Before filing, qa's follow-up pass asks whether
// a defect is one another run filed meanwhile. The run ends done, or waits on Oscar with any open
// question. Known defects, label rules and the follow-up are qa's pure modules. The tree of its
// prompt is in tasks/README.md; the design is docs/hunt-design.md.
import fs from "node:fs";
import path from "node:path";
import { uploadEvidence } from "../../src/evidence.ts";
import { type BugTicket, createTicket, postComment, relateTickets, teamLabels, ticketsWithLabelCreatedSince, ticketsWithLabelOpenOrDoneSince } from "../../src/linear.ts";
import { linearComment } from "../../src/logic.ts";
import { skillSection } from "../../src/prompt.ts";
import { finish, passResult, type Outcome, type Prepared, type RunContext, type Stop, type Task } from "../../src/task.ts";
import { labelRules, renderLabelRules } from "../qa/bug-labels.ts";
import { BUG_LABEL, doneSince, KNOWN_DEFECTS, knownDefectsOf, renderKnownCount, renderKnownDefectsFile } from "../qa/defects.ts";
import { type Asked, matchesOf, parseSameAs, sameAsJsonSchema, sameAsPrompt, sameAsRetryPrompt } from "../qa/parallel.ts";
import { testedOn } from "../qa/report.ts";
import type { KnownRefs } from "../qa/result.ts";
import { invariantOf, parseInvariants } from "./invariants.ts";
import { FINDINGS, LABEL_RULES, promptVars } from "./prompt.ts";
import { type DefectTicket, renderSummary } from "./report.ts";
import { type HuntResult, huntResultJsonSchema, huntRetryPrompt, isFiled, parseHuntResult } from "./result.ts";
import { type HuntRef, noLongerReproducesComment, PRIORITY_OF, renderTicket, reproducedComment, ticketTitle } from "./ticket.ts";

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
  reviewsBatch: false,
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

  // The Bug tickets to match against, and when this run started: a Bug ticket created after it
  // was filed by a run in parallel, which this one couldn't see.
  const { known, startedAt } = await step.run("gather-known-bugs", async () => {
    const now = new Date();
    return { known: knownDefectsOf(await ticketsWithLabelOpenOrDoneSince(BUG_LABEL, doneSince(now))), startedAt: now.toISOString() };
  });
  const knownRefs: KnownRefs = new Map(known.map((k) => [k.ref, { done: k.done }]));
  const knownByRef = new Map(known.map((k) => [k.ref, k]));
  const rules = labelRules(await step.run("gather-labels", () => teamLabels()));
  const runnerGaps = await step.run("read-runner-gaps", () => skillSection("factory-stack", "Runner gaps"));
  const parse = (text: string, stderr = "") => parseHuntResult(text, knownRefs, rules, stderr);

  // What the follow-up asked, for conclude: the Bug tickets filed meanwhile, and the defects asked
  // about. The engine calls `ask` before `conclude` on every replay, from memoized steps, so both
  // are set again before conclude reads them.
  let filedMeanwhile: BugTicket[] = [];
  let asked: Asked[] = [];
  const toFile = (r: HuntResult): Asked[] => r.defects.flatMap((d, i) => (isFiled(d, knownRefs) ? [{ number: i + 1, defect: d }] : []));

  return {
    vars: promptVars({ invariant, knownCount: renderKnownCount(known), labelRules: renderLabelRules(rules), runnerGaps }),
    outputs: { findings: FINDINGS },
    inputs: { [KNOWN_DEFECTS]: renderKnownDefectsFile(known), [LABEL_RULES]: renderLabelRules(rules) },
    // The pass answers from the findings alone, in a fresh session: resuming would load the run's whole context again.
    pass: { schema: huntResultJsonSchema(), parse, retryPrompt: huntRetryPrompt, needs: FINDINGS, fresh: [FINDINGS, LABEL_RULES] },
    followUp: {
      ask: async (structured) => {
        const parsed = parse(structured);
        asked = parsed.ok ? toFile(parsed.result) : [];
        if (!asked.length) return null;
        filedMeanwhile = await step.run("gather-bugs-filed-meanwhile", () => ticketsWithLabelCreatedSince(BUG_LABEL, startedAt));
        if (!filedMeanwhile.length) return null;
        const filed = filedMeanwhile;
        const question = asked;
        return {
          prompt: sameAsPrompt(question, filed),
          schema: sameAsJsonSchema(),
          parse: (text, stderr) => parseSameAs(text, question, filed, stderr),
          retryPrompt: sameAsRetryPrompt,
          fresh: [FINDINGS],
        };
      },
    },

    conclude: async ({ files, structured, passError, followUp, timedOut }: Outcome) => {
      const findings = files.findings!.trim();
      const extracted = !findings ? null : passResult(passError, () => parse(structured));
      const result = extracted?.ok ? extracted.result : null;
      const status = timedOut ? "timed_out" : result ? "succeeded" : "failed";

      const hunt: HuntRef = { identifier: ticket.identifier, url: ticket.url, invariant: invariant.id, tested: testedOn(base, baseShas) };

      // A failed duplicate check files every defect anyway: a duplicate is cheaper than a lost defect.
      const sameAs = followUp && !followUp.passError ? parseSameAs(followUp.structured, asked, filedMeanwhile) : null;
      const matches = matchesOf(sameAs?.ok ? sameAs.sameAs : null);
      const meanwhile = new Map(filedMeanwhile.map((t) => [t.identifier, t]));

      let summary: string | null = null;
      let filedCount = 0;
      if (result) {
        const evidence = [...result.flows, ...result.defects, ...result.nitpicks].flatMap((x) => x.evidence.map((e) => e.file));
        const uploads = await step.run("upload-evidence", () => uploadEvidence(localDir, evidence));

        // A new defect, or a regression of a done one, gets a ticket; one that matched an open known
        // defect, or a ticket another run filed meanwhile, a comment on that ticket. Each is related
        // to the hunt ticket, and a regression to the done one too. Each call is a step of its own,
        // so a replay files and comments nothing twice.
        const tickets: DefectTicket[] = [];
        for (const [i, d] of result.defects.entries()) {
          const match = d.knownAs ? knownByRef.get(d.knownAs)! : null;
          const other = meanwhile.get(matches.get(i + 1) ?? "");
          const existing = match && !match.done ? { id: match.ticketId, identifier: match.ref, url: match.url } : (other ?? null);
          if (existing) {
            await step.run(`comment-reproduced-${i}`, () => postComment(existing.id, linearComment(reproducedComment(d, hunt, uploads), runId)));
            await step.run(`relate-reproduced-${i}`, () => relateTickets(existing.id, ticket.id));
            tickets.push({ identifier: existing.identifier, url: existing.url, filed: false });
            continue;
          }
          const regressionOf = match?.done ? match : null;
          const filed = await step.run(`file-defect-${i}`, () =>
            createTicket({
              title: ticketTitle(d, regressionOf),
              description: renderTicket({ defect: d, hunt, uploads, regressionOf }),
              labels: [BUG_LABEL, ...d.labels],
              priority: PRIORITY_OF[d.tier],
              unassigned: true,
            }),
          );
          filedCount++;
          await step.run(`relate-defect-${i}`, () => relateTickets(filed.id, ticket.id));
          if (regressionOf) await step.run(`relate-regression-${i}`, () => relateTickets(filed.id, regressionOf.ticketId));
          tickets.push({ identifier: filed.identifier, url: filed.url, filed: true });
        }
        // An open known defect whose steps a flow walked and passed: fixed, or it didn't reproduce.
        // Nothing is closed; a done one needs no word.
        for (const [i, f] of result.flows.entries()) {
          const k = f.knownAs ? knownByRef.get(f.knownAs)! : null;
          if (!k || k.done) continue;
          await step.run(`comment-no-longer-${i}`, () => postComment(k.ticketId, linearComment(noLongerReproducesComment(f, hunt, uploads), runId)));
          await step.run(`relate-no-longer-${i}`, () => relateTickets(k.ticketId, ticket.id));
        }
        summary = renderSummary({ invariant: invariant.id, result, uploads, known: knownByRef, tickets, branch: base, shas: baseShas });
      }

      await step.run("report", async () => {
        const why = extracted && !extracted.ok ? extracted.error : "none";
        const head = !findings
          ? timedOut
            ? `Timed out after ${timeLimitMinutes} minutes without writing findings.`
            : "Finished without writing findings."
          : !result
            ? `Hunted, **without readable results** (${why}). Nothing was filed from it; the findings are below.`
            : timedOut
              ? `Timed out after ${timeLimitMinutes} minutes: the flows not reached say how far it got.`
              : null;
        const checkFailed = sameAs && !sameAs.ok ? sameAs.error : followUp?.passError;
        const note = result && checkFailed && filedCount
          ? `The check against Bug tickets filed meanwhile failed (${checkFailed}): its new tickets may duplicate another run's.`
          : null;
        const body = summary ?? (findings ? `+++ Findings\n\n${findings}\n\n+++` : "");
        const error = !findings ? "The agent wrote no findings." : !result ? `No results: ${why}` : null;
        await finish({
          runId,
          ticketId: ticket.id,
          // The summary is the result; an open question is Oscar's to answer.
          end: { status, next: result?.openQuestions.length ? "human" : "done" },
          text: [head, note, body].filter(Boolean).join("\n\n"),
          record: error ? { error } : {},
        });
      });
      return { status, prUrls: [] };
    },
  };
}
