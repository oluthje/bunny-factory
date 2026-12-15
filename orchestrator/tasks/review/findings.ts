// review's hand-back to implement: the findings a review left, posted on the ticket in a tagged
// comment, which the implement run it queues reads back (tasks/implement/index.ts and
// feedback.ts). This module is review's contract with implement, as tasks/explore/findings.ts is
// explore's. Pure: no I/O, so it is unit-tested in findings.test.ts.
import type { TicketComment } from "../../src/comments.ts";
import { hasCommentTag } from "../../src/logic.ts";
import { collapsed } from "../../src/questions.ts";
import type { Next } from "../../src/transitions.ts";
import type { Finding } from "./review.ts";

/** The tag on the comment that hands a review's findings to implement: how implement finds it. */
export const REVIEW_FINDINGS_TAG = "review findings";

const TITLE = "Findings for implement";

/**
 * Where a review hands the ticket. With no PR it posted on, nothing can merge, and it waits on
 * Oscar. With findings left, it hands them to implement, once a round: when review's own findings
 * queued the latest implement run, the ticket goes on to merge, which weighs what's left. With
 * none left, straight to merge.
 *
 * A bulk parent's review is of the whole batch, and merge never runs there: it ends waiting on
 * Oscar's review of the batch instead. A batch review the bulk-batches sweep queued (`queuedBy`
 * null: no run handed it off) starts a new round, since sub-PRs merged since the last one.
 */
export function reviewHandOff(args: {
  posted: boolean;
  findings: number;
  implementQueuedBy: string | null;
  bulkParent: boolean;
  queuedBy: string | null;
}): Next {
  if (!args.posted) return "human";
  const newRound = args.bulkParent && args.queuedBy === null;
  if (args.findings > 0 && (newRound || args.implementQueuedBy !== "review")) return "implement";
  return args.bulkParent ? "human-review" : "merge";
}

const axisName = (f: Finding) => (f.axis === "spec" ? "Spec" : "Standards");

/** One finding as a list item, its body indented under it. */
function item(f: Finding): string {
  const where = f.where ? ` \`${f.where}\`` : "";
  const body = f.body.trim().split("\n").join("\n  ");
  return `- **${axisName(f)}**, ${f.repo}${where}: ${body}`;
}

/** The findings for the hand-off comment, folded: the PR has the review in full. */
export function findingsFold(findings: readonly Finding[]): string {
  return collapsed(TITLE, findings.map(item).join("\n"));
}

/**
 * The findings from the latest hand-off comment, as `findingsFold` wrote them, or null when the
 * ticket has none. Implement reads them only when review queued its run (`handedOffBy`): an
 * older hand-off has had its round.
 */
export function latestReviewFindings(comments: readonly TicketComment[]): string | null {
  const c = comments.findLast((c) => hasCommentTag(c.body, REVIEW_FINDINGS_TAG));
  if (!c) return null;
  const open = `+++ ${TITLE}\n`;
  const at = c.body.indexOf(open);
  if (at === -1) return null;
  const rest = c.body.slice(at + open.length);
  const close = rest.search(/^\+\+\+$/m);
  return (close === -1 ? rest : rest.slice(0, close)).trim() || null;
}
