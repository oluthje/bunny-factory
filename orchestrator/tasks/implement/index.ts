// `implement` creates or updates: with no branch on GitHub it branches from the run's base (main, or
// a bulk branch) and opens draft PRs into it;
// with one, it builds on the branch with Oscar's feedback and replies on Oscar's review threads,
// and with the findings a review handed back when that review queued the run (tasks/review/findings.ts).
// It reviews and fixes its own work with `factory-code-review`, and ends with commits and a PR body per
// changed repo.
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
import { allBodies, bodyFor, prBody, prTitle } from "./pr.ts";
import { NO_PR_NOTE, prBodyPath, promptVars, renderSpec, renderThread } from "./prompt.ts";
import { parseThreadReplies, replyBody, replyRetryPrompt, threadRepliesJsonSchema } from "./replies.ts";

export const implement: Task = {
  skills: [
    "factory-rules",
    "factory-stack",
    "factory-capture", // how factory-evidence captures
    "factory-evidence",
    "implement",
    "tdd", // called by implement
    "codebase-design", // called by tdd
    "factory-code-review",
    "pr",
  ],
  docs: ["pr-guide.md"], // read at step 7, with the pr skill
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

async function prepare({ step, runId, ticket, branch, base, localDir, timeLimitMinutes, heads, openPrs }: RunContext): Promise<Prepared> {
  const openUrls = Object.values(openPrs);

  // An update's feedback, acted on with the ticket still the spec: Oscar's review threads waiting
  // on the factory, PR comments and ticket comments, and review's findings when review queued the
  // run. "New" means since the ticket's previous run finished. The step's return keeps its shape.
  const updating = Object.keys(heads).length > 0;
  const feedback = updating
    ? await step.run("gather-feedback", async () => {
        const comments = await ticketComments(ticket.id);
        return renderFeedback({
          threads: (await Promise.all(openUrls.map(reviewThreads))).flat(),
          prComments: (await Promise.all(openUrls.map(prComments))).flat(),
          ticketComments: comments,
          since: lastFinishedAt(ticket.id, runId),
          viewer: await viewerLogin(),
          reviewFindings: handedOffBy(ticketRuns(ticket.id), "implement") === "review" ? latestReviewFindings(comments) : null,
        });
      })
    : null;
  const handles = Object.keys(feedback?.handles ?? {}) as [string, ...string[]];

  // If the ticket was explored, the spec to build; a create gets Oscar's ticket comments with it. An
  // update's feedback already has those, and skips the factory's own, so it gets the spec alone.
  // The create's step keeps its old id: its return is still a string. The update's is new, and
  // leaves `gather-feedback` as it was (coding standards, rule 9).
  const thread = updating
    ? await step.run("gather-spec", async () => renderSpec(await ticketComments(ticket.id)))
    : await step.run("gather-findings", async () => renderThread(await ticketComments(ticket.id)));

  // Whether a review run follows, for step 5: fix-ci decides the same from the same labels (its
  // gates.ts), and reviews anyway after a run that timed out, which this run can't know yet.
  const skipReview = await step.run("read-skip-review", async () =>
    skipReviewFrom({ bulkParent: isBulkBranch(branch), labels: ticket.labels, parentLabels: (await ticketParent(ticket.id))?.labels ?? [], implementTimedOut: false }),
  );

  return {
    vars: promptVars({ feedback: feedback?.markdown ?? null, thread, base, skipReview }),
    // A PR body per repo, by repo, and the note for a run that leaves none changed (pr.ts `AgentBodies`).
    outputs: { ...Object.fromEntries(config.repos.map((repo) => [repo, prBodyPath(repo)])), prBody: NO_PR_NOTE },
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
      // Evidence to Linear: every repo's inline on the ticket, and each PR's own linked from it (GitHub
      // can't show it inline).
      const evidence = await step.run("publish-evidence", () => publishEvidence(localDir, allBodies(files)));

      // PRs: a draft for each repo the run pushed to that has none, and the body replaced on the open
      // ones the agent wrote one for. Then, with every PR's URL known, each links the others. A pushed
      // branch with no diff from the base gets no PR: an update that reverted an earlier attempt leaves
      // one. The step has a new id: its return gained `empty` (coding standards, rule 9).
      const prs = await step.run("open-or-update-prs-with-diff", async () => {
        const opened: string[] = [];
        const updated: string[] = [];
        const empty: string[] = [];
        const urls: Record<string, string> = {};
        const body = (repo: string, others: string[]) => prBody(ticket, linkEvidence(bodyFor(files, repo), evidence.urls), runId, others);
        for (const repo of config.repos) {
          const open = openPrs[repo];
          if (open) {
            urls[repo] = open;
            updated.push(open);
          } else if (pushed.includes(repo)) {
            // The host's mirror, which the push updated.
            if (!(await branchDiff(repo, branch, base)).trim()) empty.push(repo);
            else {
              urls[repo] = await openOrFindPr(repo, branch, prTitle(ticket), body(repo, []), base);
              opened.push(urls[repo]);
            }
          }
        }
        for (const [repo, url] of Object.entries(urls)) {
          const others = Object.values(urls).filter((u) => u !== url);
          // An open PR keeps its body when the agent wrote none; a new one already has its own.
          if (openPrs[repo] ? bodyFor(files, repo) : others.length) await setPrBody(url, body(repo, others));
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
        const lines = [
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
              ? `Timed out after ${timeLimitMinutes} minutes with no commits.`
              : "Finished without committing any changes."
            : null,
          // With PRs, the bodies live there; without, what the agent wrote explains what happened.
          prUrls.length > 0 ? null : linkEvidence(allBodies(files), evidence.urls),
          evidence.linearMarkdown,
        ].filter((l): l is string => Boolean(l));
        // New commits always get a review, whether they opened the PR or updated it, once CI is green:
        // fix-ci waits for it, and fixes it when it's red.
        await finish({ runId, ticketId: ticket.id, end: { status, next: changed.length > 0 ? "fix-ci" : "human" }, text: lines.join("\n\n"), record: { prUrls } });
      });
      return { status, prUrls };
    },
  };
}
