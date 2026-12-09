// The adhoc task's report comment: the factory posts the run's report on the ticket, tagged, and a
// later adhoc run on the same ticket reads the latest one back (prompt.ts) to build on it.
// Pure: no I/O, so it is unit-tested in report.test.ts.
import type { TicketComment } from "../../src/comments.ts";
import { commentText, hasCommentTag } from "../../src/logic.ts";

/** The tag on the report comment's marker line: how a later adhoc run finds it again. */
export const REPORT_TAG = "adhoc report";

/** The latest report comment on the ticket, or null when no adhoc run has reported yet. */
export function latestReport(comments: readonly TicketComment[]): TicketComment | null {
  return comments.findLast((c) => hasCommentTag(c.body, REPORT_TAG)) ?? null;
}

/**
 * The report in a report comment, from its `## Summary` heading on: no head line above it, and no
 * hand-off line below. A comment without the heading is returned whole, without its marker line.
 */
export function reportText(body: string): string {
  const text = commentText(body);
  const at = text.search(/^## Summary/m);
  if (at === -1) return text;
  const report = text.slice(at);
  // finish() appends the hand-off line after a blank line; it is the last paragraph.
  return report.replace(/\n\n(Waiting on Oscar\.|Done: .*|Handing off: .*)$/, "").trim();
}

/** A report comment for a prompt: its report, dated. */
export const reportBlock = (c: TicketComment) => `<report date="${c.createdAt.slice(0, 10)}">\n${reportText(c.body)}\n</report>`;
