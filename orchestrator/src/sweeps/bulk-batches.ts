// Every 5 minutes, on a timer in the orchestrator (sweeps/index.ts) rather than an Inngest cron,
// which would cost executions: each bulk branch's PR into main (src/bulk.ts). It opens a draft once
// a sub-ticket has merged into the branch. Once every sub-ticket is closed, it queues a review of
// the whole batch on the parent (the task with `reviewsBatch`), and again whenever a sub-PR merged
// since that task's last run there: a sub-ticket added later gets its batch reviewed too. That
// review posts on the PR, marks it ready, and hands the parent to Oscar in Linear's In Review. A
// draft still left after the review is marked ready here, with a "refactor ready" notification
// for the digest (src/digest.ts). When Oscar merges the PR, it deletes the branch and closes the
// parent. A PR closed without merging abandons the batch: the branch goes, and the parent waits on
// Oscar. A branch nothing merged into goes once every sub-ticket is closed. On the open PR, it
// keeps each merged sub-PR's Decisions and Gaps in the body, with what its last factory review left open.
// Its neighbours: functions/run-ticket.ts places sub-tickets' runs on the branch, and the merge
// task merges into it. Only the machine that starts runs, while the factory is running, sweeps.
// Every GitHub action is safe to repeat: a sweep cut off halfway is finished by the next.
import { batchPrBody, batchStep, bulkParentOf, BULK_PREFIX, withOpenItems, type BatchReview, type SubPr } from "../bulk.ts";
import { config } from "../config.ts";
import { countRuns, countRunsAfter, getFactoryState, recordNotification, ticketRunInFlight } from "../db/index.ts";
import { aheadBy, branchesWithPrefix, branchSha, deleteBranch, getPrBody, latestPr, markReady, mergedPrsInto, openOrFindPr, prReviews, setPrBody } from "../github.ts";
import { HUMAN_NEEDED_LABEL, taskLabel } from "../labels.ts";
import { applyLabels, closeTicket, comment, moveToReview, openSubTickets, ticketByIdentifier, ticketLabels } from "../linear.ts";
import { GITHUB_MARKER, isFactoryGithubBody, linearComment, markForGithub, mayStartRuns, prRef } from "../logic.ts";
import { TASKS, type TaskName } from "../tasks.ts";
import { LOOP_CAP } from "../transitions.ts";

type BulkRepo = {
  repo: string;
  branch: string;
  sha: string;
  pr: Awaited<ReturnType<typeof latestPr>>;
  ahead: number;
  subPrs: Awaited<ReturnType<typeof mergedPrsInto>>;
};

/** The task that reviews a whole batch: exactly one has `reviewsBatch` (test/tasks.test.ts). */
const BATCH_REVIEW = (Object.keys(TASKS) as TaskName[]).find((t) => TASKS[t].reviewsBatch)!;

export async function bulkBatches(): Promise<{ swept: boolean; batches?: string[] }> {
  if (!mayStartRuns(config.poll, getFactoryState().state)) return { swept: false };
  const swept: string[] = [];
  for (const [identifier, repos] of Object.entries(await readBatches())) {
    swept.push(await sweepBatch(identifier, repos));
  }
  return { swept: true, batches: swept };
}

/** Every bulk branch, by parent, with its head and its PR into main. Read-only. */
async function readBatches(): Promise<Record<string, BulkRepo[]>> {
  const byParent: Record<string, BulkRepo[]> = {};
  for (const repo of config.repos) {
    for (const branch of await branchesWithPrefix(repo, BULK_PREFIX)) {
      const parent = bulkParentOf(branch);
      const sha = await branchSha(repo, branch);
      if (!parent || !sha) continue;
      (byParent[parent] ??= []).push({
        repo,
        branch,
        sha,
        pr: await latestPr(repo, branch, config.baseBranch),
        ahead: await aheadBy(repo, config.baseBranch, branch),
        subPrs: await mergedPrsInto(repo, branch),
      });
    }
  }
  return byParent;
}

/** The sub-PRs, each with the body of its latest factory review, for `openItemsSection`. Read-only. */
async function withReviews(subPrs: BulkRepo["subPrs"]): Promise<SubPr[]> {
  return Promise.all(
    subPrs.map(async (pr) => {
      const reviews = (await prReviews(pr.url)).filter((r) => isFactoryGithubBody(r.body));
      const latest = reviews.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
      return { ...pr, review: latest?.body ?? null };
    }),
  );
}

/** Takes one batch's next step on GitHub, then tells its parent ticket. Returns a line for the log. */
async function sweepBatch(identifier: string, repos: BulkRepo[]): Promise<string> {
  const parent = await ticketByIdentifier(identifier);
  if (!parent) return `${identifier}: no such ticket; left alone.`;
  const open = await openSubTickets(parent.id);
  const review = await batchReview(parent.id, repos);
  const steps = repos.map((r) => ({ ...r, next: batchStep({ pr: r.pr, branchSha: r.sha, aheadOfMain: r.ahead, subTicketsOpen: open, review }) }));
  const notes: string[] = [];
  for (const r of steps) {
    // The sub-PRs' open items, kept up to date on an open PR: a sub-PR merged since, or an implement
    // run on the parent wrote its own body over them.
    if (r.pr?.state === "open" && (r.next === "wait" || r.next === "review" || r.next === "mark-ready")) {
      const body = await getPrBody(r.pr.url);
      const next = withOpenItems(body, await withReviews(r.subPrs), GITHUB_MARKER);
      if (next !== body) await setPrBody(r.pr.url, next);
    }
    if (r.next === "open-draft") {
      const body = markForGithub(batchPrBody({ parent, branch: r.branch, subPrs: await withReviews(r.subPrs) }));
      const url = await openOrFindPr(r.repo, r.branch, `${parent.identifier}: ${parent.title} (bulk)`, body, config.baseBranch, true);
      notes.push(`Opened ${prRef(url)}, a draft of the batch so far into \`${config.baseBranch}\`.`);
    } else if (r.next === "mark-ready") {
      await markReady(r.pr!.url);
      recordNotification({ kind: "refactor-ready", ticket: parent.identifier, task: null, prUrls: [r.pr!.url], reason: parent.title });
      notes.push(`Every sub-ticket is closed: ${prRef(r.pr!.url)} is ready for review.`);
    } else if (r.next === "close-out" || r.next === "abandon" || r.next === "delete-empty") {
      await deleteBranch(r.repo, r.branch);
    }
  }
  // One review covers every repo's PR: the run works on the parent's bulk branch in each.
  const reviewing = steps.filter((r) => r.next === "review").map((r) => prRef(r.pr!.url));
  if (reviewing.length) {
    await applyLabels(parent.id, { add: [taskLabel(BATCH_REVIEW)], remove: [HUMAN_NEEDED_LABEL] });
    notes.push(`Every sub-ticket is closed: queued \`${taskLabel(BATCH_REVIEW)}\` on the whole batch, ${reviewing.join(", ")}, before it goes to Oscar.`);
  }
  const abandoned = steps.filter((r) => r.next === "abandon").map((r) => prRef(r.pr!.url));
  if (abandoned.length) notes.push(`${abandoned.join(", ")} closed without merging: the batch is abandoned there, and its bulk branch deleted.`);
  const summary = `${identifier}: ${steps.map((r) => `${r.repo} ${r.next}`).join(", ")}.`;

  // Done when every branch left merged; a branch deleted empty doesn't hold the batch open.
  const live = steps.filter((r) => r.next !== "delete-empty");
  if (live.length > 0 && live.every((r) => r.next === "close-out")) {
    const merged = live.map((r) => prRef(r.pr!.url));
    await comment(parent.id, linearComment(`The batch merged into \`${config.baseBranch}\`: ${merged.join(", ")}. Done.`, null));
    await closeTicket(parent.id);
    return summary;
  }
  if (!notes.length) return summary;
  const waits = abandoned.length > 0 || steps.some((r) => r.next === "mark-ready");
  // The batch's PR waits only on Oscar's review.
  const readyForReview = abandoned.length === 0 && steps.some((r) => r.next === "mark-ready");
  const tail = readyForReview ? "\n\nWaiting on Oscar's review: moved to In Review." : waits ? "\n\nWaiting on Oscar." : "";
  await comment(parent.id, linearComment(`${notes.join("\n\n")}${tail}`, null));
  if (waits) await applyLabels(parent.id, { add: [HUMAN_NEEDED_LABEL], remove: [] });
  if (readyForReview) await moveToReview(parent.id);
  return summary;
}

/**
 * Where the batch's review stands (src/bulk.ts `BatchReview`). Due again whenever a sub-PR merged
 * after the review task's latest run on the parent started. A parent at the loop cap counts as
 * reviewed, so the sweep doesn't queue a run pick-up-tickets would refuse.
 */
async function batchReview(parentId: string, repos: readonly BulkRepo[]): Promise<BatchReview> {
  if (ticketRunInFlight(parentId) || (await ticketLabels(parentId)).includes(taskLabel(BATCH_REVIEW))) return "queued";
  // Runs record milliseconds and GitHub doesn't: compare in one format.
  const lastMerge = repos.flatMap((r) => r.subPrs.map((p) => new Date(p.mergedAt).toISOString())).sort().at(-1);
  if (!lastMerge || countRunsAfter(parentId, BATCH_REVIEW, lastMerge) > 0 || countRuns(parentId, BATCH_REVIEW) >= LOOP_CAP) return "done";
  return "due";
}
