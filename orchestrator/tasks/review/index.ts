// `review` checks out the ticket's branch, fixes what it's sure of and commits that, and ends with a
// review file; the factory pushes the fixes, posts the rest as a GitHub review and marks the PRs
// ready. It runs specs, so it gets `factory-stack`, but no browser or evidence. A review that
// reached a PR and left findings, smells included, hands them to implement (findings.ts): the
// first round whatever its verdict, and again while it still says CHANGES REQUESTED, up to
// REVIEW_ROUNDS. Otherwise it hands off to merge, whose agent weighs what's left; into a bulk
// branch, where no agent judges the merge, a review still asking for changes waits on Oscar. On
// a bulk parent it reviews the whole batch, with the sub-tickets as the rest of the spec, and ends
// on Oscar's review instead of merge; the
// bulk-batches sweep (src/sweeps/bulk-batches.ts) queues it there once every sub-ticket is closed. The tree of its prompt is in tasks/README.md.
import { isBulkBranch } from "../../src/bulk.ts";
import { ticketRuns } from "../../src/db/index.ts";
import { subTickets } from "../../src/linear.ts";
import { questionReport } from "../../src/questions.ts";
import { handedOffBy } from "../../src/transitions.ts";
import { branchDiff } from "../../src/git.ts";
import { getPrBody, isPrOpen, markReady, postReview } from "../../src/github.ts";
import { markForGithub } from "../../src/logic.ts";
import { finish, passResult, plural, prRef, type Outcome, type Prepared, type RunContext, type Task } from "../../src/task.ts";
import { findingsFold, REVIEW_FINDINGS_TAG, REVIEW_ROUNDS, reviewHandOff, reviewRounds } from "./findings.ts";
import { promptVars, REVIEW } from "./prompt.ts";
import {
  diffLines,
  extractionRetryPrompt,
  parseReviewExtraction,
  parseVerdict,
  placeComments,
  reviewComment,
  reviewExtractionJsonSchema,
  verdictLine,
} from "./review.ts";

export const review: Task = {
  skills: ["factory-rules", "factory-stack", "factory-code-review"],
  docs: [],
  browser: false,
  stack: true,
  branch: "required",
  base: null,
  timeLimitMinutes: null,
  clock: null,
  onBulkParent: true, // reviews the whole batch, on the PR from a bulk parent's branch into main
  reviewsBatch: true,
  prepare,
  watch: null,
};

async function prepare({ step, runId, ticket, branch, base, timeLimitMinutes, heads, openPrs }: RunContext): Promise<Prepared> {
  // The task's `branch: "required"` means at least one repo has it.
  const repos = Object.keys(heads) as [string, ...string[]];
  const openRepos = Object.entries(openPrs);

  // The review's context: every open PR's body, with the implementer's Decisions. Each covers only
  // its own repo. The step has a new id: it returned the first PR's body alone (coding standards, rule 9).
  const prBodies = openRepos.length > 0
    ? await step.run("fetch-pr-bodies", () => Promise.all(openRepos.map(async ([repo, url]) => ({ repo, body: await getPrBody(url) }))))
    : [];

  // On a bulk parent the branch is the whole batch: its sub-tickets are the rest of the spec.
  const bulkParent = isBulkBranch(branch);
  const batch = bulkParent
    ? await step.run("read-sub-tickets", async () =>
        (await subTickets(ticket.id)).map((t) => ({ identifier: t.identifier, title: t.title, url: t.url, description: t.description, state: t.state })),
      )
    : null;

  return {
    vars: promptVars(prBodies, batch),
    outputs: { review: REVIEW },
    inputs: {},
    followUp: null,
    // The findings it left that point at a line, for inline comments.
    pass: {
      schema: reviewExtractionJsonSchema(repos),
      parse: (text, stderr) => parseReviewExtraction(text, repos, stderr),
      retryPrompt: extractionRetryPrompt,
      needs: REVIEW,
    },

    // One GitHub review per open PR, with the review as its body and the findings it left on their
    // lines; the PRs marked ready; on the ticket, only a line pointing at the PRs, so nothing on
    // the ticket repeats the PR. With no PR to post on, the ticket gets the question cards and the
    // review instead. Code reads the verdict; a review without one is still posted for a human, but
    // the run fails.
    conclude: async ({ files, structured, passError, timedOut, newHeads, commits }: Outcome) => {
      const text = files.review!.trim();
      const verdict = text ? parseVerdict(text) : null;
      const extracted = !text ? ({ ok: true, comments: [], findings: [], questions: [] } as const) : passResult(passError, () => parseReviewExtraction(structured, repos));
      const posted = await step.run("post-review", async () => {
        const urls: string[] = [];
        let placed = 0;
        let dropped = 0;
        if (!text) return { urls, placed, dropped };
        const comments = extracted.ok ? extracted.comments : [];
        const body = reviewComment(ticket, text, runId);
        for (const [repo, url] of Object.entries(openPrs)) {
          // Open when the run started, but Oscar may have closed it since.
          if (!(await isPrOpen(url))) {
            console.warn(`[${runId}] skipping ${url}: closed during the run`);
            continue;
          }
          // The hunks GitHub shows on the PR, from the host's mirror, which the push updated.
          const split = placeComments(comments, repo, diffLines(await branchDiff(repo, branch, base)));
          for (const c of split.dropped) console.warn(`[${runId}] dropping comment on ${repo}/${c.path}:${c.line}: not in the diff`);
          const inline = split.placed.map((c) => ({ ...c, body: markForGithub(c.body) }));
          await postReview(url, newHeads[repo]!, body, inline);
          // Through automated review: a human can pick it up.
          await markReady(url);
          urls.push(url);
          placed += split.placed.length;
          dropped += split.dropped.length;
        }
        return { urls, placed, dropped };
      });
      const status = !text ? (timedOut ? "timed_out" : "failed") : verdict ? "succeeded" : "failed";
      await step.run("report", async () => {
        // Findings left go back to implement: the first round whatever the verdict, and more
        // while the review still asks for changes (findings.ts). Read here, inside the step, not
        // between steps.
        const findings = extracted.ok ? extracted.findings : [];
        const runs = ticketRuns(ticket.id);
        const rounds = reviewRounds(runs);
        const next = reviewHandOff({
          posted: posted.urls.length > 0,
          findings: findings.length,
          changesRequested: verdict !== null && (verdict.standards === "CHANGES REQUESTED" || verdict.spec === "CHANGES REQUESTED"),
          rounds,
          intoBulk: isBulkBranch(base),
          bulkParent,
          queuedBy: handedOffBy(runs, "review"),
        });
        // A run that failed waits on Oscar whatever it asked for, so its findings aren't handed back.
        const handBack = next === "implement" && status === "succeeded";
        const errors = [
          !text ? "The agent wrote no review." : null,
          text && !verdict ? "The review has no readable verdict: each of `## Standards:` and `## Spec:` once, with PASS or CHANGES REQUESTED." : null,
          text && !extracted.ok ? `No inline comments or questions: ${extracted.error}` : null,
        ].filter((e): e is string => e !== null);
        const where = posted.urls.length
          ? `Posted on ${posted.urls.map(prRef).join(", ")} with ${plural(posted.placed, "inline comment")}${posted.dropped ? ` (${posted.dropped} dropped: not on a line in the diff)` : ""}, and marked ready for review.`
          : "No open PR to post on.";
        const fixes = commits ? ` Pushed ${plural(commits, "fix commit")}.` : "";
        const head = verdict ? `Reviewed: ${verdictLine(verdict)}. ${where}${fixes}` : `Reviewed, **without a readable verdict**. ${where}${fixes}`;
        // The missing verdict is already in the head line.
        const notes = text && !extracted.ok ? [`⚠️ No inline comments or questions: ${extracted.error}`] : [];
        // Posted: the review and its decisions are on the PR, so the ticket only points there.
        // Not posted: the ticket is the only place left, so it gets the cards and the folded review.
        const back = handBack ? [`Handing ${plural(findings.length, "finding")} back to implement: round ${rounds + 1} of at most ${REVIEW_ROUNDS}.`, findingsFold(findings)] : [];
        // Into a bulk branch, a review still asking for changes stops the ticket before merge.
        const held = next === "human" && posted.urls.length > 0 ? ["Still **CHANGES REQUESTED**, and nothing judges a merge into the bulk branch: waiting on Oscar instead of merging. Queue `oscar-factory:implement` for another round, or merge the PR yourself."] : [];
        const report = text
          ? posted.urls.length
            ? [head, ...notes, ...back, ...held].join("\n\n")
            : questionReport({
                head: [head, ...notes].join("\n\n"),
                questions: extracted.ok ? extracted.questions : [],
                title: "Full review",
                body: text,
                fold: extracted.ok,
              })
          : timedOut
            ? `Timed out after ${timeLimitMinutes} minutes without writing a review.${fixes}`
            : `Finished without writing a review.${fixes}`;
        // A reviewed PR goes back to implement with its findings, or on to merge, which decides
        // whether it's an easy call; with no PR, there's nothing to merge, and the ticket waits on
        // Oscar. Only a hand-back is tagged: implement reads it back.
        await finish({
          runId,
          ticketId: ticket.id,
          end: { status, next },
          ...(handBack ? { tag: REVIEW_FINDINGS_TAG } : {}),
          text: report,
          record: { prUrls: posted.urls, reviewVerdict: verdict, ...(errors.length ? { error: errors.join(" ") } : {}) },
        });
      });
      return { status, prUrls: posted.urls };
    },
  };
}
