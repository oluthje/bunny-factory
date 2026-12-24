// What an implement run found when it used its own change (the `factory-verify` skill): the verdict
// in the result file it writes, where the ticket goes from there, and the comment that hands a broken
// change to the next implement run (feedback.ts renders it). Pure: no I/O, so it is unit-tested in
// verify.test.ts.
import type { TicketComment } from "../../src/comments.ts";
import { hasCommentTag } from "../../src/logic.ts";
import { collapsed, uncollapsed } from "../../src/questions.ts";
import { artifact } from "../../src/runner-paths.ts";
import type { Next, PastRun } from "../../src/transitions.ts";

/** Where the agent writes the verify result. */
export const VERIFY_RESULT = artifact("verify.md");

/** The tag on the comment of a run that left its change broken: how the next implement run finds it. */
export const VERIFY_FAILURE_TAG = "verify failure";

const TITLE = "What's still broken";

const VERDICTS = ["works", "broken"] as const;
export type VerifyVerdict = (typeof VERDICTS)[number];

/** The verdict from the result's one `## Verdict:` heading. Null when it's missing, repeated or unknown. */
export function parseVerifyVerdict(result: string): VerifyVerdict | null {
  const found = [...result.matchAll(/^## Verdict:[ \t]*(.*?)[ \t]*$/gm)];
  if (found.length !== 1) return null;
  const value = found[0]![1]!;
  return (VERDICTS as readonly string[]).includes(value) ? (value as VerifyVerdict) : null;
}

/**
 * Where an implement run hands the ticket. Only a change the run saw working goes on towards merge:
 * a broken one, or one with no verdict to read, waits on Oscar, as a run that changed nothing does.
 */
export function implementHandOff(changed: boolean, verdict: VerifyVerdict | null): Next {
  return changed && verdict === "works" ? "fix-ci" : "human";
}

/** Why the ticket is held, for the top of the run's report, or null when the change works. */
export function heldReason(verdict: VerifyVerdict | null): string | null {
  if (verdict === "works") return null;
  const why =
    verdict === "broken"
      ? "the change is still broken when used, and the run couldn't fix it"
      : "the run didn't record whether the change works when used";
  return `⚠️ Held: ${why}. Add \`oscar-factory:implement\` to have another run take it from here.`;
}

/** The result, folded, for the comment tagged `VERIFY_FAILURE_TAG`. */
export function verifyFailureFold(result: string): string {
  return collapsed(TITLE, result);
}

/**
 * The verify failure the ticket's latest implement run starts from, or null. Only when the run right
 * before it was an implement run that ended waiting on Oscar: once a run has handed on, an older
 * failure is settled. `runs` are the ticket's runs, oldest first, the latest implement run included;
 * cancelled ones are skipped, as `handedOffBy` skips them.
 */
export function verifyFailureToFix(runs: readonly PastRun[], comments: readonly TicketComment[]): string | null {
  const counted = runs.filter((r) => r.status !== "cancelled");
  const before = counted[counted.findLastIndex((r) => r.task === "implement") - 1];
  if (before?.task !== "implement" || before.next !== "human") return null;
  const c = comments.findLast((c) => hasCommentTag(c.body, VERIFY_FAILURE_TAG));
  return c ? uncollapsed(TITLE, c.body) : null;
}
