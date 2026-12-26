// implement's placeholders in prompt.md: create or update mode, an update's feedback, the ticket's
// thread (any explore spec, and on a create Oscar's comments), and where to write the PR bodies.
// Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { dated, type TicketComment } from "../../src/comments.ts";
import { artifact } from "../../src/runner-paths.ts";
import { findingsBlock, findingsText, hasSpec, isOscars, latestFindings } from "../explore/findings.ts";

/** Where the agent writes a repo's PR body. */
export const prBodyPath = (repo: string) => artifact(`pr-body-${repo}.md`);
/** Where the agent says what happened when the run leaves no repo changed, so there is no PR. */
export const NO_PR_NOTE = artifact("pr-body.md");

const SPEC_INTRO =
  "Written by an explore run that checked the ticket against the code. The ticket is built when the spec's Behaviour holds and every Done when item passes. An open question Oscar hasn't answered takes its recommended option, which the spec already assumes. The Approach predates the code: where the code proves it wrong, keep the Behaviour, change the Approach, and record a decision. Carry each decision marked **Beyond the ticket:** into the PR body of the repo it changes, as asked for by the explore spec: the review run sees only the ticket and the PR bodies.";

const FINDINGS_INTRO =
  "Context, not the spec: what an explore run found when it checked this ticket against the code. Start from its evidence and blast radius instead of rediscovering them.";

/** The findings section: the spec to follow when they hold one, context when they don't. */
function findingsSection(findings: TicketComment): string {
  return hasSpec(findingsText(findings.body))
    ? `## Explore spec\n\n${SPEC_INTRO}\n\n${findingsBlock(findings)}`
    : `## Explore findings\n\n${FINDINGS_INTRO}\n\n${findingsBlock(findings)}`;
}

/**
 * For a run that creates: the ticket's thread so far, or "" when it has none, as on a ticket that
 * went straight to implement. That is the latest explore findings if it was explored, whose spec is
 * what gets built, and Oscar's comments. Comments before the findings are ones the explore run saw
 * and worked in; those after them answer its open questions. prompt.md says which wins.
 */
export function renderThread(comments: readonly TicketComment[]): string {
  const latest = latestFindings(comments);
  const sections: string[] = [];
  if (latest) sections.push(findingsSection(latest.findings));

  const answers = latest ? latest.answers : [];
  const refinements = comments.filter((c) => isOscars(c) && !answers.includes(c));
  const list = (cs: readonly TicketComment[]) => cs.map((c) => dated(c)).join("\n\n");
  if (refinements.length) {
    const seen = latest ? " The explore run read these before it wrote the findings above." : "";
    sections.push(
      `## Oscar's comments\n\nOldest first.${seen}\n\n${list(refinements)}`,
    );
  }
  if (answers.length) {
    sections.push(
      `## Oscar's answers\n\nOldest first. Oscar's comments since the explore run.\n\n${list(answers)}`,
    );
  }
  return sections.join("\n\n");
}

/**
 * For a run that updates: the explore spec, or "" when the ticket has none. Oscar's comments are
 * in the feedback section.
 */
export function renderSpec(comments: readonly TicketComment[]): string {
  const latest = latestFindings(comments);
  if (!latest || !hasSpec(findingsText(latest.findings.body))) return "";
  return `${findingsSection(latest.findings)}\n\nWhere an earlier ticket comment under the feedback chose differently from this spec, the branch already has Oscar's choice: keep it.`;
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
 * section when it builds on the ticket's existing branch. `thread` is `renderThread`'s output for a
 * create, or `renderSpec`'s for an update. `skipReview` is as `reviewNext` takes it.
 */
export function promptVars(args: { feedback: string | null; thread: string; base: string; skipReview: "ticket" | "parent" | null }): Record<string, string> {
  const { feedback, thread, base, skipReview } = args;
  return {
    reviewNext: reviewNext(skipReview),
    prBodyPath: prBodyPath("<repo>"),
    noPrNote: NO_PR_NOTE,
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
