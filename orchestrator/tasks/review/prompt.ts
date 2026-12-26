// review's placeholders in prompt.md: where to write the review, and the open PRs' bodies as context.
// Pure: no I/O, so it is unit-tested in prompt.test.ts.
import { GITHUB_MARKER } from "../../src/logic.ts";
import { artifact } from "../../src/runner-paths.ts";

/** Where the agent writes its review. */
export const REVIEW = artifact("review.md");

/** A sub-ticket of a bulk parent, for a review of the whole batch. */
export type BatchTicket = { identifier: string; title: string; url: string; description: string; state: "open" | "done" | "cancelled" };

/**
 * The batch section, for a review on a bulk parent: what the batch is, how to read the sub-tickets
 * against the parent, and each sub-ticket's spec. Empty for any other ticket (`batch` null).
 */
export function batchContext(batch: readonly BatchTicket[] | null): string {
  if (!batch) return "";
  const tickets = batch
    .filter((t) => t.state !== "cancelled")
    .map((t) => `### [${t.identifier}](${t.url}): ${t.title}\n\n<sub-ticket>\n${t.description.trim() || "_No description._"}\n</sub-ticket>`);
  return [
    "## The batch",
    "This ticket is a bulk parent: the branch is its batch, each sub-ticket below squashed into it with no review of its own. Review the whole batch. The parent ticket above is the spec; the sub-tickets are how it was split, written together before any was built. As well as the code, check:",
    "- each finding under **Left by the last factory review** in **Open from sub-tickets**: read the code, and if the batch still has it, it's one of your findings, to fix or leave with the rest. Never drop one without saying the batch no longer has it.",
    "- each sub-ticket, and each Decision and Gap under **Open from sub-tickets** in the PR bodies, against the parent. A sub-ticket that contradicts the parent is a Spec finding, even where its code meets the sub-ticket.",
    "- the sub-tickets against each other where they touch the same code: a shared rule one added that another's callers miss, or two copies of one rule.",
    "- each Decision that changes what a user sees today, such as which records now count. Leave it as a **Decision needed:** finding unless the parent settles it.",
    "Your findings go to an implement run on the batch, then a second review; after that, the batch waits on Oscar's review. It doesn't go to merge.",
    ...tickets,
  ].join("\n\n");
}

/** An open PR's body, and the repo it's in. */
export type RepoPrBody = { repo: string; body: string };

/** The open PRs' bodies, each under its repo, or "" when none has one. */
function prContext(prBodies: readonly RepoPrBody[]): string {
  const written = prBodies
    .map(({ repo, body }) => ({ repo, body: body.replaceAll(GITHUB_MARKER, "").trim() }))
    .filter(({ body }) => body);
  if (!written.length) return "";
  return [
    "## The PR bodies",
    "Context, not the spec: the implementer's account of each repo's PR, with its Decisions and Gaps. Each covers its own repo, so read them together: a Decision about another repo's side may be in that repo's PR. Check what they claim against the code. A Decision recording that Oscar asked for a change that departs from the ticket is not a spec failure: judge that part against the request.",
    ...written.map(({ repo, body }) => `<pr-body repo="${repo}">\n${body}\n</pr-body>`),
  ].join("\n\n");
}

/**
 * `prBodies` is each open PR's body, empty with none: context next to the ticket, which stays the
 * spec. `batch` is the sub-tickets when the ticket is a bulk parent, or null.
 */
export function promptVars(prBodies: readonly RepoPrBody[], batch: readonly BatchTicket[] | null = null): Record<string, string> {
  return {
    batch: batchContext(batch),
    reviewPath: REVIEW,
    prContext: prContext(prBodies),
  };
}
