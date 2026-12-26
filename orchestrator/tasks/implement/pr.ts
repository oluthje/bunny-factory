// The PRs the factory opens or updates for an implement run, one per changed repo: their title, which
// of the agent's files is each one's body, and that body framed with the ticket link, the ticket's
// other PRs and the run id. Pure: no I/O, so it is unit-tested in pr.test.ts.
import { markForGithub, prRef, type Ticket } from "../../src/logic.ts";

export function prTitle(t: Ticket): string {
  return `${t.identifier}: ${t.title}`;
}

/**
 * What the agent wrote, by `outputs` key: each repo's PR body under the repo's name, and under
 * `prBody` the note a run writes when it leaves no repo changed. Empty where it wrote none.
 */
export type AgentBodies = Record<string, string>;

/**
 * The agent's body for a repo's PR, or "" when it wrote none. With no repo's own body at all, the
 * `prBody` note stands in for every repo: a run started before bodies were per repo wrote only that.
 */
export function bodyFor(bodies: AgentBodies, repo: string): string {
  const { prBody: note = "", ...own } = bodies;
  if (Object.values(own).some((b) => b.trim())) return (own[repo] ?? "").trim();
  return note.trim();
}

/** Everything the agent wrote, for the ticket: the evidence of every repo, or the whole account when there's no PR. */
export function allBodies(bodies: AgentBodies): string {
  return Object.values(bodies).map((b) => b.trim()).filter(Boolean).join("\n\n");
}

/**
 * The agent's PR body (from the `pr` skill), framed with the ticket link, the ticket's PRs in other
 * repos (`others`, by URL) and the run id. The agent can't link those: they may not be open yet.
 */
export function prBody(t: Ticket, agentBody: string, runId: string, others: readonly string[] = []): string {
  const siblings = others.length ? ` The ticket's other PR${others.length === 1 ? "" : "s"}: ${others.map(prRef).join(", ")}.` : "";
  return markForGithub([
    `Implements [${t.identifier}](${t.url}).${siblings}`,
    "",
    agentBody.trim() || "_The agent wrote no PR body._",
    "",
    "---",
    `Opened by Oscar's factory (run \`${runId}\`). Needs a human review before merging.`,
  ].join("\n"));
}
