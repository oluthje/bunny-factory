// `qa` walks the flows of one QA scope (its ticket) on the branch its `**Branch:**` line names, with
// the stack and the browser, and hunts for suspects: in the release changes when its `**Mode:**`
// line says verify fixes, in the area's own code when it says find bugs. Nothing is pushed. The
// factory files each new defect as a Bug ticket related to the QA scope (a regression of a done one
// too), comments on each open known defect the run checked again, and posts the coverage summary on
// the ticket. Before filing, a follow-up pass asks whether a defect is one another run filed
// meanwhile. Nothing then waits on Oscar: the tickets are the result. The tree of its prompt is in
// tasks/README.md; the design is docs/qa-design.md.
import { config } from "../../src/config.ts";
import { uploadEvidence } from "../../src/evidence.ts";
import { commitsBetween } from "../../src/git.ts";
import { type BugTicket, createTicket, postComment, relateTickets, teamLabels, ticketsWithLabelCreatedSince, ticketsWithLabelOpenOrDoneSince } from "../../src/linear.ts";
import { linearComment } from "../../src/logic.ts";
import { skillSection } from "../../src/prompt.ts";
import { finish, passResult, type Outcome, type Prepared, type RunContext, type Task } from "../../src/task.ts";
import { labelRules, renderLabelRules } from "./bug-labels.ts";
import { BUG_LABEL, doneSince, KNOWN_DEFECTS, knownDefectsOf, PRIORITY_OF, renderKnownCount, renderKnownDefectsFile } from "./defects.ts";
import { type Asked, matchesOf, parseSameAs, sameAsJsonSchema, sameAsPrompt, sameAsRetryPrompt } from "./parallel.ts";
import { FINDINGS, LABEL_RULES, promptVars, renderMode } from "./prompt.ts";
import { MAX_COMMITS, RELEASED, renderReleaseChanges, type RepoChanges } from "./release.ts";
import { bugTitle, COVERAGE_TAG, type DefectLinks, noLongerReproduces, renderBugTicket, renderCoverage, reproducedComment, testedOn } from "./report.ts";
import { isFiled, type KnownRefs, parseQaResult, type QaResult, qaResultJsonSchema, qaRetryPrompt } from "./result.ts";
import { branchOf, interfaceOf, modeOf, QA_TIME_LIMIT_MINUTES } from "./scope.ts";

export const qa: Task = {
  skills: ["factory-rules", "factory-stack", "factory-capture"],
  docs: ["walk.md"], // read by each walker, at step 4
  browser: true,
  stack: true,
  branch: "none", // tests origin/<base>; nothing it commits is pushed
  base: (ticket) => branchOf(ticket.description), // none: main
  timeLimitMinutes: QA_TIME_LIMIT_MINUTES,
  clock: null,
  onBulkParent: false,
  reviewsBatch: false,
  prepare,
  watch: null,
};

async function prepare({ step, runId, ticket, base, localDir, timeLimitMinutes, baseShas }: RunContext): Promise<Prepared> {
  // Verify fixes hunts what the branch adds to production, per repo; find bugs never reads the release.
  const mode = modeOf(ticket.description);
  const releaseChanges: RepoChanges[] = await step.run("gather-release-changes", async (): Promise<RepoChanges[]> =>
    mode !== "verify" || base === RELEASED
      ? []
      : Promise.all(config.repos.map(async (repo) => ({ repo, changes: await commitsBetween(repo, RELEASED, base, MAX_COMMITS) }))),
  );

  // The Bug tickets to match against, and when this run started: a Bug ticket created after it
  // was filed by a run in parallel, which this one couldn't see.
  const { known, startedAt } = await step.run("gather-known-bugs", async () => {
    const now = new Date();
    return { known: knownDefectsOf(await ticketsWithLabelOpenOrDoneSince(BUG_LABEL, doneSince(now))), startedAt: now.toISOString() };
  });
  const knownRefs: KnownRefs = new Map(known.map((k) => [k.ref, { done: k.done }]));
  const knownByRef = new Map(known.map((k) => [k.ref, k]));
  const rules = labelRules(await step.run("gather-labels", () => teamLabels()));
  // Read in a step: a replay after a deploy that edits the skill keeps the prompt the run started with.
  const runnerGaps = await step.run("read-runner-gaps", () => skillSection("factory-stack", "Runner gaps"));

  // What the follow-up asked, for conclude: the Bug tickets filed meanwhile, and the defects asked
  // about. The engine calls `ask` before `conclude` on every replay, from memoized steps, so both
  // are set again before conclude reads them.
  let filedMeanwhile: BugTicket[] = [];
  let asked: Asked[] = [];
  const parse = (text: string) => parseQaResult(text, knownRefs, rules);
  const toFile = (r: QaResult): Asked[] => r.defects.flatMap((d, i) => (isFiled(d, knownRefs) ? [{ number: i + 1, defect: d }] : []));

  return {
    vars: promptVars({
      mode: renderMode(mode, renderReleaseChanges(base, releaseChanges)),
      knownCount: renderKnownCount(known),
      labelRules: renderLabelRules(rules),
      runnerGaps,
    }),
    outputs: { findings: FINDINGS },
    inputs: { [KNOWN_DEFECTS]: renderKnownDefectsFile(known), [LABEL_RULES]: renderLabelRules(rules) },
    // Both passes answer from the findings alone, in a fresh session: resuming would load the run's
    // whole context, hundreds of thousands of tokens, and write it to the cache again.
    pass: {
      schema: qaResultJsonSchema(),
      parse: (text, stderr) => parseQaResult(text, knownRefs, rules, stderr),
      retryPrompt: qaRetryPrompt,
      needs: FINDINGS,
      fresh: [FINDINGS, LABEL_RULES],
    },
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
      // A run that ran out of time still files what it found: its unreached flows say how far it got.
      const status = timedOut ? "timed_out" : result ? "succeeded" : "failed";
      const tested = testedOn(base, baseShas);
      const scope = { identifier: ticket.identifier, url: ticket.url };

      // A failed duplicate check files every defect anyway: a duplicate is cheaper than a lost defect.
      const sameAs = followUp && !followUp.passError ? parseSameAs(followUp.structured, asked, filedMeanwhile) : null;
      const matches = matchesOf(sameAs?.ok ? sameAs.sameAs : null);
      const meanwhile = new Map(filedMeanwhile.map((t) => [t.identifier, t]));

      let coverage: string | null = null;
      let filedCount = 0;
      if (result) {
        const evidence = [...result.flows, ...result.defects, ...result.suspects].flatMap((x) => x.evidence.map((e) => e.file));
        const uploads = await step.run("upload-evidence", () => uploadEvidence(localDir, evidence));

        // A new defect, or a regression of a done one, gets a ticket; one that matched an open known
        // defect, or a ticket another run filed meanwhile, a comment on that ticket. Each is related
        // to the QA scope, which is how the QA verdict's watch hears of its priority changing.
        const defectLinks: DefectLinks = [];
        for (const [i, d] of result.defects.entries()) {
          const known = d.knownAs ? knownByRef.get(d.knownAs)! : null;
          const other = meanwhile.get(matches.get(i + 1) ?? "");
          const existing = known && !known.done ? { id: known.ticketId, identifier: known.ref, url: known.url } : (other ?? null);
          if (existing) {
            await step.run(`comment-reproduced-${i}`, () => postComment(existing.id, linearComment(reproducedComment(d, tested, scope, uploads), runId)));
            await step.run(`relate-reproduced-${i}`, () => relateTickets(existing.id, ticket.id));
            defectLinks.push({ identifier: existing.identifier, url: existing.url, known: true });
            continue;
          }
          const regressionOf = known?.done ? known : null;
          const filed = await step.run(`file-defect-${i}`, () =>
            createTicket({
              title: bugTitle(d, regressionOf),
              description: renderBugTicket({ defect: d, branch: base, scope, uploads, regressionOf }),
              labels: [BUG_LABEL, ...d.labels],
              priority: PRIORITY_OF[d.severity],
              unassigned: true,
            }),
          );
          filedCount++;
          await step.run(`relate-defect-${i}`, () => relateTickets(filed.id, ticket.id));
          if (regressionOf) await step.run(`relate-regression-${i}`, () => relateTickets(filed.id, regressionOf.ticketId));
          defectLinks.push({ identifier: filed.identifier, url: filed.url, known: false });
        }
        // An open known defect whose steps passed: fixed, or it didn't reproduce. Nothing is closed;
        // a done one needs no word.
        for (const [i, f] of result.flows.entries()) {
          const known = f.knownAs ? knownByRef.get(f.knownAs)! : null;
          if (!known || known.done) continue;
          await step.run(`comment-no-longer-${i}`, () => postComment(known.ticketId, linearComment(noLongerReproduces(f, tested, scope, uploads), runId)));
          await step.run(`relate-no-longer-${i}`, () => relateTickets(known.ticketId, ticket.id));
        }
        coverage = renderCoverage({ result, defectLinks, uploads, branch: base, shas: baseShas, scope: interfaceOf(ticket.description) });
      }

      await step.run("report", async () => {
        const head = !findings
          ? timedOut
            ? `Timed out after ${timeLimitMinutes} minutes without writing findings.`
            : "Finished without writing findings."
          : !result
            ? `QA'd, **without a readable coverage** (${extracted && !extracted.ok ? extracted.error : "no coverage"}). Nothing was filed from it; the findings are below.`
            : timedOut
              ? `Timed out after ${timeLimitMinutes} minutes: the flows not reached say how far it got.`
              : null;
        const checkFailed = sameAs && !sameAs.ok ? sameAs.error : followUp?.passError;
        const note = result && checkFailed && filedCount
          ? `The check against Bug tickets filed meanwhile failed (${checkFailed}): its new tickets may duplicate another QA scope's.`
          : null;
        const body = coverage ?? (findings ? `+++ Findings\n\n${findings}\n\n+++` : "");
        const text = [head, note, body].filter(Boolean).join("\n\n");
        const error = !findings ? "The agent wrote no findings." : !result ? `No coverage: ${extracted && !extracted.ok ? extracted.error : "none"}` : null;
        await finish({
          runId,
          ticketId: ticket.id,
          // The tickets it filed and commented on are the result: a finished run waits on no one.
          end: { status, next: status === "succeeded" ? "done" : "human" },
          text,
          record: error ? { error } : {},
          // Only a real coverage summary is tagged: a failure note must not hide the last one.
          tag: coverage ? COVERAGE_TAG : undefined,
        });
      });
      return { status, prUrls: [] };
    },
  };
}
