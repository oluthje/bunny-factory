// `implement` creates or updates: with no branch on GitHub it branches from the run's base (main, or
// a bulk branch) and opens draft PRs into it;
// with one, it builds on the branch with Oscar's feedback and replies on Oscar's review threads,
// and with the findings a review handed back when that review queued the run (tasks/review/findings.ts).
// It uses its own change with `factory-verify` and reviews it with `factory-code-review`, fixing what
// either finds, and ends with commits, a PR body and a verify result; a change it left broken waits on
// Oscar instead of going on to CI (verify.ts). It has no time limit: it works until it's finished.
// The tree of its prompt is in tasks/README.md.
import { isBulkBranch } from "../../src/bulk.ts";
import { config } from "../../src/config.ts";
import { branchDiff } from "../../src/git.ts";
import { lastFinishedAt, ticketRuns } from "../../src/db/index.ts";
import { publishEvidence } from "../../src/evidence.ts";
import { openOrFindPr, prComments, replyToThread, reviewThreads, setPrBody, viewerLogin } from "../../src/github.ts";
import { ticketComments, ticketParent } from "../../src/linear.ts";
import { linkEvidence } from "../../src/logic.ts";
import { finish, plural, prRef, type Outcome, type Prepared, type RunContext, type Task } from "../../src/task.ts";
import { handedOffBy } from "../../src/transitions.ts";
import { skipReviewFrom } from "../fix-ci/gates.ts";
import { latestReviewFindings } from "../review/findings.ts";
import { renderFeedback } from "./feedback.ts";
import { prBody, prTitle } from "./pr.ts";
import { PR_BODY, promptVars, renderThread } from "./prompt.ts";
import { parseThreadReplies, replyBody, replyRetryPrompt, threadRepliesJsonSchema } from "./replies.ts";
import { heldReason, implementHandOff, parseVerifyVerdict, VERIFY_FAILURE_TAG, VERIFY_RESULT, verifyFailureFold, verifyFailureToFix } from "./verify.ts";

export const implement: Task = {
  skills: [
    "factory-rules",
    "factory-stack",
    "factory-capture", // how factory-evidence captures
    "factory-evidence",
    "implement",
    "tdd", // called by implement
    "codebase-design", // called by tdd
    "factory-verify",
    "factory-code-review",
    "pr",
  ],
  docs: ["pr-guide.md"], // read at step 8, with the pr skill
  browser: true,
  stack: true,
  branch: "optional",
  base: null,
  timeLimitMinutes: null,
  clock: null,
  onBulkParent: true, // fixes the PR from a bulk parent's branch into main
  reviewsBatch: false,
  prepare,
  watch: null,
};

async function prepare({ step, runId, ticket, branch, base, localDir, heads, openPrs }: RunContext): Promise<Prepared> {
  const openUrls = Object.values(openPrs);

  // An update's feedback, acted on with the ticket still the spec: Oscar's review threads waiting
  // on the factory, PR comments and ticket comments, review's findings when review queued the run,
  // and what the run before it left broken. "New" means since the ticket's previous run finished. The step's return keeps its shape.
  const updating = Object.keys(heads).length > 0;
  const feedback = updating
    ? await step.run("gather-feedback", async () => {
        const comments = await ticketComments(ticket.id);
        const runs = ticketRuns(ticket.id);
        return renderFeedback({
          threads: (await Promise.all(openUrls.map(reviewThreads))).flat(),
          prComments: (await Promise.all(openUrls.map(prComments))).flat(),
          ticketComments: comments,
          since: lastFinishedAt(ticket.id, runId),
          viewer: await viewerLogin(),
          reviewFindings: handedOffBy(runs, "implement") === "review" ? latestReviewFindings(comments) : null,
          verifyFailure: verifyFailureToFix(runs, comments),
        });
      })
    : null;
  const handles = Object.keys(feedback?.handles ?? {}) as [string, ...string[]];

  // A create's context: Oscar's ticket comments, and the latest explore findings if the ticket was
  // explored. An update's feedback already has the ticket comments, and skips the factory's own.
  // The step keeps its old id: its return is still a string (coding standards, rule 9).
  const thread = updating ? "" : await step.run("gather-findings", async () => renderThread(await ticketComments(ticket.id)));

  // Whether a review run follows, for step 6: fix-ci decides the same from the same labels (its
  // gates.ts), and reviews anyway after a run that timed out, which this run can't know yet.
  const skipReview = await step.run("read-skip-review", async () =>
    skipReviewFrom({ bulkParent: isBulkBranch(branch), labels: ticket.labels, parentLabels: (await ticketParent(ticket.id))?.labels ?? [], implementTimedOut: false }),
  );

  return {
    vars: promptVars({ feedback: feedback?.markdown ?? null, thread, base, skipReview }),
    outputs: { prBody: PR_BODY, verify: VERIFY_RESULT },
    inputs: {},
    followUp: null,
    // One reply per review thread the update was given.
    pass:
      handles.length > 0
        ? {
            schema: threadRepliesJsonSchema(handles),
            parse: (text: string, stderr: string) => parseThreadReplies(text, handles, stderr),
            retryPrompt: replyRetryPrompt,
          }
        : null,

    conclude: async ({ files, structured, passError, timedOut, pushed, commits }: Outcome) => {
      // Evidence to Linear: inline on the ticket, linked from the PR (GitHub can't show it inline).
      const evidence = await step.run("publish-evidence", () => publishEvidence(localDir, files.prBody!));
      const agentBody = linkEvidence(files.prBody!, evidence.urls);

      // PRs: a draft for each repo the run pushed to that has none, and the body replaced on the open
      // ones. A pushed branch with no diff from the base gets no PR: an update that reverted an earlier
      // attempt leaves one. The step has a new id: its return gained `empty` (coding standards, rule 9).
      const prs = await step.run("open-or-update-prs-with-diff", async () => {
        const opened: string[] = [];
        const updated: string[] = [];
        const empty: string[] = [];
        const body = prBody(ticket, agentBody, runId);
        for (const repo of config.repos) {
          const open = openPrs[repo];
          if (open) {
            if (files.prBody!.trim()) await setPrBody(open, body);
            updated.push(open);
          } else if (pushed.includes(repo)) {
            // The host's mirror, which the push updated.
            if (!(await branchDiff(repo, branch, base)).trim()) empty.push(repo);
            else opened.push(await openOrFindPr(repo, branch, prTitle(ticket), body, base));
          }
        }
        return { opened, updated, empty };
      });
      const prUrls = [...prs.opened, ...prs.updated];
      // What the run changed: a push that left its branch with no diff, and no PR, doesn't count.
      const changed = pushed.filter((repo) => !prs.empty.includes(repo));

      // Replies on the review threads the update was given, as the factory.
      const replied = await step.run("post-replies", async () => {
        if (!feedback || handles.length === 0 || passError) return 0;
        const parsed = parseThreadReplies(structured, handles);
        if (!parsed.ok) return 0;
        for (const r of parsed.replies) await replyToThread(feedback.handles[r.thread]!, replyBody(r, runId));
        return parsed.replies.length;
      });

      // Report back on the ticket, with the evidence inline, and hand off.
      const status = changed.length > 0 ? "succeeded" : timedOut ? "timed_out" : "no_changes";
      await step.run("report", async () => {
        // A change to hold or hand on: a run that changed nothing waits on Oscar for that instead.
        const verdict = parseVerifyVerdict(files.verify ?? "");
        const broken = changed.length > 0 && verdict === "broken";
        const lines = [
          changed.length > 0 ? heldReason(verdict) : null,
          broken ? verifyFailureFold(files.verify!) : null,
          prs.opened.length ? `Opened ${prs.opened.map(prRef).join(", ")} as ${config.draftPrs ? "drafts" : "PRs"}.` : null,
          prs.updated.length ? `Updated ${prs.updated.map(prRef).join(", ")}.` : null,
          commits ? `Pushed ${plural(commits, "commit")}.` : null,
          prs.empty.length
            ? `No PR in ${prs.empty.join(", ")}: the branch has no changes from \`${base}\` there.`
            : null,
          handles.length ? `Replied on ${replied} of ${plural(handles.length, "review thread")}.` : null,
          passError ? `⚠️ No thread replies: ${passError}` : null,
          pushed.length === 0
            ? timedOut
              ? "Stopped with no commits: Claude hung and never finished."
              : "Finished without committing any changes."
            : null,
          // With PRs, the body lives there; without, it explains what happened.
          prUrls.length > 0 ? null : agentBody.trim(),
          evidence.linearMarkdown,
        ].filter((l): l is string => Boolean(l));
        // New commits that work always get a review, whether they opened the PR or updated it, once CI
        // is green: fix-ci waits for it, and fixes it when it's red.
        await finish({
          runId,
          ticketId: ticket.id,
          end: { status, next: implementHandOff(changed.length > 0, verdict) },
          text: lines.join("\n\n"),
          record: { prUrls },
          tag: broken ? VERIFY_FAILURE_TAG : undefined,
        });
      });
      return { status, prUrls };
    },
  };
}
