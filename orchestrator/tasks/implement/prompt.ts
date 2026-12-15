// implement's placeholders in prompt.md: create or update mode, an update's feedback, a create's
// thread (Oscar's ticket comments and any explore findings), and where to write the PR body.
// Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { dated, type TicketComment } from "../../src/comments.ts";
import { artifact } from "../../src/runner-paths.ts";
import { findingsBlock, isOscars, latestFindings } from "../explore/findings.ts";

/** Where the agent writes the PR body. */
export const PR_BODY = artifact("pr-body.md");

/**
 * For a run that creates: the ticket's thread so far, or "" when it has none. That is Oscar's
 * comments, which refine the ticket, and the latest explore findings if it was explored. Comments
 * before the findings are ones the explore run saw; those after them answer its open questions.
 * Oscar's comments outrank the description where they contradict it (they're newer, as explore
 * reads them too), and outrank the findings.
 */
export function renderThread(comments: readonly TicketComment[]): string {
  const latest = latestFindings(comments);
  const mine = comments.filter(isOscars);
  const sections: string[] = [];
  if (latest) {
    sections.push(
      `## Explore findings\n\nContext, not the spec: what an explore run found when it checked this ticket against the code. Start from its evidence and blast radius instead of rediscovering them.\n\n${findingsBlock(latest.findings)}`,
    );
  }
  if (mine.length) {
    const since = latest ? ` Those dated after the findings (${latest.findings.createdAt.slice(0, 10)}) answer their open questions; where one contradicts the findings, follow the comment.` : "";
    sections.push(
      `## Oscar's comments\n\nOldest first. They refine the ticket: where one contradicts the description, follow the comment, which is newer, and record it as a decision.${since}\n\n${mine.map((c) => dated(c)).join("\n\n")}`,
    );
  }
  return sections.join("\n\n");
}

/**
 * What reviews the PR after this run, for step 5. `skipReview` is where `oscar-factory:skip-review`
 * applies from (tasks/fix-ci/gates.ts `skipReviewFrom`), or null when a review run follows.
 */
export function reviewNext(skipReview: "ticket" | "parent" | null): string {
  if (!skipReview) return "After this run, the factory starts a separate `review` run, which fixes what it's sure of and comments on the rest.";
  const where = skipReview === "ticket" ? "the ticket" : "its parent";
  return `No \`review\` run follows: \`oscar-factory:skip-review\` is on ${where}, so once CI is green the PR merges. This step is the only review it gets, so finish it before the time limit; if the run times out, the factory sends the PR to review instead. Record every finding you leave under Gaps, not only in Run notes: Oscar reads Gaps.`;
}

/**
 * `feedback` is null when the run creates (no branch on GitHub yet), or the rendered feedback
 * section when it builds on the ticket's existing branch. `thread` is `renderThread`'s output, for a
 * create. `skipReview` is as `reviewNext` takes it.
 */
export function promptVars(args: { feedback: string | null; thread: string; base: string; skipReview: "ticket" | "parent" | null }): Record<string, string> {
  const { feedback, thread, base, skipReview } = args;
  return {
    reviewNext: reviewNext(skipReview),
    prBodyPath: PR_BODY,
    thread,
    mode: feedback !== null ? "update" : "create",
    start:
      feedback !== null
        ? `checked out at the PR's current head in every repo that has it, and from an up-to-date \`${base}\` in the rest`
        : `checked out from an up-to-date \`${base}\` in every repo`,
    feedback:
      feedback !== null
        ? `## Feedback for this round\n\n${feedback}`
        : "",
  };
}
