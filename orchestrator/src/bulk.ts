// Bulk branches: a parent ticket with `oscar-factory:bulk` gets `factory/bulk/<parent>`, its
// sub-tickets' PRs merge into it with no per-PR human review, and Oscar reviews the batch as one PR
// into main. Here: the branch's name, where a run works (its base and branch), what the
// bulk-batches sweep does next with each bulk branch, and the body of the batch's PR. Pure: no I/O,
// so it is unit-tested in test/bulk.test.ts. The I/O is in functions/run-ticket.ts (placing a run)
// and sweeps/bulk-batches.ts (the final PR); the merge task merges into the branch.
import { config } from "./config.ts";
import { BULK_LABEL } from "./labels.ts";
import type { Ticket } from "./logic.ts";

export const BULK_PREFIX = "factory/bulk/";

/** The parent ticket's bulk branch. */
export function bulkBranch(parentIdentifier: string): string {
  return `${BULK_PREFIX}${parentIdentifier}`;
}

/** The parent ticket a bulk branch belongs to, or null when the branch isn't one. */
export function bulkParentOf(branch: string): string | null {
  return branch.startsWith(BULK_PREFIX) && branch.length > BULK_PREFIX.length ? branch.slice(BULK_PREFIX.length) : null;
}

export function isBulkBranch(branch: string): boolean {
  return bulkParentOf(branch) !== null;
}

/**
 * Where a run works: the branch its repos build from (`base`), the branch it checks out and pushes,
 * and whether the ticket is a bulk parent, which only a task with `onBulkParent` may run on.
 */
export type Placement = { base: string; branch: string; bulkParent: boolean };

/**
 * A parent is in bulk mode while it has the label, or once its bulk branch exists in any repo: then
 * taking the label off changes nothing, and Oscar ends the batch by closing its PR into main.
 * - The parent itself, once its bulk branch exists, works on that branch, into main: only to fix
 *   the final PR. Before, it is a ticket like any other.
 * - Its direct sub-tickets build from the bulk branch, and their PRs target it. A grandchild looks
 *   only at its own parent.
 * - A ticket whose task chose its base from the ticket (`Task.base`) builds from that, whatever
 *   its parent: a bulk parent is still one, so only a task with `onBulkParent` runs on it.
 * - Everything else is on its own branch, from main.
 */
export function placeRun(args: {
  ticket: Ticket;
  parent: { identifier: string; labels: readonly string[] } | null;
  bulkBranchExists: (branch: string) => boolean;
  chosenBase: string | null;
}): Placement {
  const { ticket, parent, bulkBranchExists, chosenBase } = args;
  const inBulk = (t: { identifier: string; labels: readonly string[] }) => t.labels.includes(BULK_LABEL) || bulkBranchExists(bulkBranch(t.identifier));
  if (bulkBranchExists(bulkBranch(ticket.identifier))) return { base: config.baseBranch, branch: bulkBranch(ticket.identifier), bulkParent: true };
  if (chosenBase) return { base: chosenBase, branch: ticket.branchName, bulkParent: false };
  if (parent && inBulk(parent)) return { base: bulkBranch(parent.identifier), branch: ticket.branchName, bulkParent: false };
  return { base: config.baseBranch, branch: ticket.branchName, bulkParent: false };
}

/** What the sweep does next with one repo's bulk branch. */
export type BatchStep = "wait" | "open-draft" | "review" | "mark-ready" | "close-out" | "abandon" | "delete-empty";

/**
 * Where the batch's review stands, for the sweep: `queued` while its task's label is on the parent
 * or a run is in flight there, `done` once a run of it started after the latest sub-PR merged into
 * the branch (or the parent reached the loop cap), and `due` otherwise.
 */
export type BatchReview = "due" | "queued" | "done";

/**
 * - No PR into main yet: open a draft once anything has merged into the branch.
 * - Open, with no sub-ticket open: queue a review of the whole batch whenever one is due. A
 *   sub-ticket added later and merged makes it due again, though the PR is already ready.
 * - Reviewed, and still a draft: mark it ready, and hand the parent to Oscar. The review marks the
 *   PR ready itself when it posts, so this is for a review that couldn't.
 * - Merged: delete the branch, and close the parent once every repo's PR has merged.
 * - Closed without merging: delete the branch and hand the parent to Oscar.
 * - Nothing merged into it, and no sub-ticket open: delete it, so it can't hold the batch open.
 * `pr` is the newest PR from the branch into main, in any state. A finished PR whose head isn't the
 * branch's is from an earlier batch under the same name, and doesn't count.
 */
export function batchStep(args: {
  pr: { state: "open" | "merged" | "closed"; draft: boolean; headSha: string } | null;
  branchSha: string;
  aheadOfMain: number;
  subTicketsOpen: number;
  review: BatchReview;
}): BatchStep {
  const { branchSha, aheadOfMain, subTicketsOpen, review } = args;
  const pr = args.pr && (args.pr.state === "open" || args.pr.headSha === branchSha) ? args.pr : null;
  if (!pr) return aheadOfMain > 0 ? "open-draft" : subTicketsOpen === 0 ? "delete-empty" : "wait";
  if (pr.state === "merged") return "close-out";
  if (pr.state === "closed") return "abandon";
  if (subTicketsOpen > 0) return "wait";
  if (review === "due") return "review";
  return review === "done" && pr.draft ? "mark-ready" : "wait";
}

/**
 * A sub-ticket's PR merged into the bulk branch, as the batch's PR body reads it. `review` is the
 * body of the latest factory review posted on it, or null (or left out) when it had none.
 */
export type SubPr = { url: string; title: string; body: string; review?: string | null };

/**
 * What a sub-PR's factory review left open: under each of its verdict headings (`## Standards:` and
 * `## Spec:`, the shape tasks/review/prompt.md asks for), the findings after the one line of
 * reasoning, with the verdicts. Its `### <repo>` headings become bold lines, to sit under the
 * sub-PR's own heading. Empty when it left nothing, or there's no such review.
 */
export function leftByReview(review: string | null | undefined): string {
  if (!review) return "";
  const lines = review.split("\n");
  const axes: { name: string; verdict: string; rest: string }[] = [];
  for (const name of ["Standards", "Spec"]) {
    const at = lines.findIndex((l) => l.startsWith(`## ${name}:`));
    if (at === -1) continue;
    const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
    const section = lines.slice(at + 1, end === -1 ? undefined : end);
    const reasoning = section.findIndex((l) => l.trim());
    const rest = section
      .slice(reasoning + 1)
      .map((l) => l.replace(/^###\s+(.+?)\s*$/, "**$1**"))
      .join("\n")
      .trim();
    axes.push({ name, verdict: lines[at]!.slice(`## ${name}:`.length).trim(), rest: reasoning === -1 ? "" : rest });
  }
  const left = axes.filter((a) => a.rest && a.rest !== "None.");
  if (!left.length) return "";
  const verdicts = axes.map((a) => `${a.name}: ${a.verdict}`).join(" · ");
  return [`**Left by the last factory review** (${verdicts})`, ...left.map((a) => `_${a.name}_\n\n${a.rest}`)].join("\n\n");
}

/**
 * The lists a sub-PR's body ends its Summary with (tasks/implement/pr-guide.md): `Decisions` and
 * `Gaps`, each a label line (`**Decisions**`, `### Gaps`, `Decisions:`) and the list under it, kept
 * verbatim. A list ends at a heading, another label, or a blank line not followed by more of it.
 */
export function openItems(body: string): { decisions: string; gaps: string } {
  const lines = body.split("\n");
  const labelOf = (line: string) => {
    const bare = line.replace(/^#+\s*/, "").replace(/[*_:]/g, "").trim().toLowerCase();
    return bare === "decisions" || bare === "gaps" ? bare : null;
  };
  const found = { decisions: "", gaps: "" };
  for (let i = 0; i < lines.length; i++) {
    const label = labelOf(lines[i]!);
    if (!label || found[label]) continue;
    const kept: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j]!;
      if (/^#/.test(line) || labelOf(line)) break;
      if (!line.trim()) {
        const next = lines.slice(j + 1).find((l) => l.trim());
        if (kept.length && !(next && /^(\s+|[-*+] |\d+\. )/.test(next))) break;
        if (kept.length) kept.push(line);
        continue;
      }
      kept.push(line);
    }
    found[label] = kept.join("\n").trim();
  }
  return found;
}

/** GitHub refuses a PR body over 65,536 characters; this leaves room for the rest of the body. */
const SECTION_LIMIT = 50_000;
const OPEN_START = "<!-- open-from-sub-tickets -->";
const OPEN_END = "<!-- /open-from-sub-tickets -->";

/**
 * Each merged sub-PR's Decisions and Gaps, copied verbatim under its title, and what its last
 * factory review left open (`leftByReview`), between markers so the sweep can replace it later:
 * nothing else reads them between the sub-PR's merge and the batch's review. Empty with no sub-PR.
 */
export function openItemsSection(subPrs: readonly SubPr[]): string {
  if (!subPrs.length) return "";
  const sections = subPrs.map((pr) => {
    const { decisions, gaps } = openItems(pr.body);
    const left = leftByReview(pr.review);
    const parts = [decisions ? `**Decisions**\n${decisions}` : null, gaps ? `**Gaps**\n${gaps}` : null, left || null].filter((p) => p !== null);
    return `### [${pr.title}](${pr.url})\n\n${parts.length ? parts.join("\n\n") : "No decisions or gaps recorded."}`;
  });
  const intro =
    "## Open from sub-tickets\n\nWhat each sub-ticket's run decided with no one to ask, and what it couldn't do, copied from its PR, with any findings its last factory review left open. Nothing confirmed these were settled when the sub-PRs merged.";
  let inner = [intro, ...sections].join("\n\n");
  if (inner.length > SECTION_LIMIT) inner = `${inner.slice(0, SECTION_LIMIT)}\n\n_Cut off at GitHub's size limit: read the rest on the sub-PRs._`;
  return `${OPEN_START}\n${inner}\n${OPEN_END}`;
}

/** The batch's PR body when the sweep opens it: what it is, then `openItemsSection`. */
export function batchPrBody(args: { parent: { identifier: string; url: string }; branch: string; subPrs: readonly SubPr[] }): string {
  const { parent, branch, subPrs } = args;
  const head = `The bulk batch of [${parent.identifier}](${parent.url}): its sub-tickets' PRs, each squashed into \`${branch}\` with no per-PR review. Review it as one PR.`;
  return [head, openItemsSection(subPrs)].filter(Boolean).join("\n\n");
}

/**
 * The batch's PR body with `openItemsSection` brought up to date, keeping the rest: an implement run
 * on the parent writes its own body over the sweep's. Replaces the section between its markers, or
 * adds it before the factory's marker, or at the end.
 */
export function withOpenItems(body: string, subPrs: readonly SubPr[], marker: string): string {
  const section = openItemsSection(subPrs);
  const start = body.indexOf(OPEN_START);
  const end = body.indexOf(OPEN_END);
  if (start !== -1 && end > start) return `${body.slice(0, start)}${section}${body.slice(end + OPEN_END.length)}`.trimEnd();
  if (!section) return body;
  const at = body.lastIndexOf(marker);
  if (at === -1) return `${body.trimEnd()}\n\n${section}`;
  return `${body.slice(0, at).trimEnd()}\n\n${section}\n\n${body.slice(at)}`;
}
