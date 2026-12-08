// Every 5 minutes, on a timer in the orchestrator (sweeps/index.ts) rather than an Inngest cron,
// which would cost executions: each bulk branch's PR into main (src/bulk.ts). It opens a draft once
// a sub-ticket has merged into the branch, marks it ready and hands the parent to Oscar, in Linear's
// In Review, once every sub-ticket is closed (with a "refactor ready" notification for the digest,
// src/digest.ts), and when Oscar merges it, deletes the branch and closes the parent. A PR closed
// without merging abandons the batch: the branch goes, and the parent waits on Oscar. A branch
// nothing merged into goes once every sub-ticket is closed.
// Its neighbours: functions/run-ticket.ts places sub-tickets' runs on the branch, and the merge
// task merges into it. Only the machine that starts runs, while the factory is running, sweeps.
// Every GitHub action is safe to repeat: a sweep cut off halfway is finished by the next.
import { batchStep, bulkParentOf, BULK_PREFIX } from "../bulk.ts";
import { config } from "../config.ts";
import { getFactoryState, recordNotification } from "../db/index.ts";
import { aheadBy, branchesWithPrefix, branchSha, deleteBranch, latestPr, markReady, openOrFindPr } from "../github.ts";
import { HUMAN_NEEDED_LABEL } from "../labels.ts";
import { applyLabels, closeTicket, comment, moveToReview, openSubTickets, ticketByIdentifier } from "../linear.ts";
import { linearComment, markForGithub, mayStartRuns, prRef } from "../logic.ts";

type BulkRepo = { repo: string; branch: string; sha: string; pr: Awaited<ReturnType<typeof latestPr>>; ahead: number };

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
      });
    }
  }
  return byParent;
}

/** Takes one batch's next step on GitHub, then tells its parent ticket. Returns a line for the log. */
async function sweepBatch(identifier: string, repos: BulkRepo[]): Promise<string> {
  const parent = await ticketByIdentifier(identifier);
  if (!parent) return `${identifier}: no such ticket; left alone.`;
  const open = await openSubTickets(parent.id);
  const steps = repos.map((r) => ({ ...r, next: batchStep({ pr: r.pr, branchSha: r.sha, aheadOfMain: r.ahead, subTicketsOpen: open }) }));
  const notes: string[] = [];
  for (const r of steps) {
    if (r.next === "open-draft") {
      const body = markForGithub(
        `The bulk batch of [${parent.identifier}](${parent.url}): its sub-tickets' PRs, each squashed into \`${r.branch}\` with no per-PR review. Review it as one PR.`,
      );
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
