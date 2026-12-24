// The contract between the engine (functions/run-ticket.ts) and each task (tasks/<task>/index.ts):
// what a task declares, what the engine hands it before the run, what it hands back, and how a
// run reports its end. Every task supplies every field here; none is one task's alone.
import type { GetStepTools } from "inngest";
import type { TaskName } from "../tasks/index.ts";
import { closeIfOpen, recordRunNotification, runStatus, runTask, updateRun } from "./db/index.ts";
import { notificationKind } from "./digest.ts";
import type { inngest } from "./inngest.ts";
import { taskLabel } from "./labels.ts";
import { applyLabels, comment, moveToReview } from "./linear.ts";
import { linearComment, type Ticket } from "./logic.ts";
import { finished, nextTask, requeued, type RunEnd } from "./transitions.ts";

/**
 * A task: what a run of it gets on the runner, and its part of the run.
 * - `skills`: what the run uploads from runner-files/skills/: the skills the prompt calls, and the
 *   ones those call in turn.
 * - `docs`: files in the task's folder that its prompt points at, uploaded beside the prompt to
 *   `{{runDir}}/<file>`. The agent reads one when its step comes up, so it stays out of the prompt.
 * - `browser`: the Playwright MCP server, for checking and capturing the UI.
 * - `stack`: the catch-up before Claude starts (gems, npm, migrations, the running Bunny stack).
 *   A task that only reads code goes without, and starts minutes sooner.
 * - `branch`: the run's branch, the ticket's own (or a bulk parent's bulk branch). `optional` builds
 *   on it where it's on GitHub and branches from the run's base where it isn't; `required` fails the
 *   run when no repo has it on GitHub; `read` is `required` that never pushes, so whatever the agent
 *   commits stays on the runner; `none` never fetches or checks it out: every repo is at
 *   `origin/<base>`, and nothing is pushed.
 * - `base`: reads the branch the run builds from off the ticket (a `**Branch:**` line, say); it, or
 *   what it returns, null takes the default: main, or a bulk parent's bulk branch (src/bulk.ts). A chosen base that no
 *   repo has on GitHub fails the run before any runner; a repo without it builds from main.
 * - `timeLimitMinutes`: how long Claude may run; null for no limit: it works until it's finished, and
 *   the engine stops only a Claude that hangs (run-ticket.ts, HUNG_AFTER_MINUTES).
 * - `clock`: the task's clock trigger, or null when only a label starts it.
 * - `onBulkParent`: whether it may run on a bulk parent (src/bulk.ts), whose runs work on the bulk
 *   branch itself. A parent is a container for its sub-tickets: only fixing its PR into main runs there.
 * - `reviewsBatch`: whether the bulk-batches sweep (sweeps/bulk-batches.ts) queues it on a bulk
 *   parent to review the whole batch, once every sub-ticket is closed and a sub-PR merged since its
 *   last run there. Exactly one task does, and it runs on bulk parents.
 * - `prepare`: before the runner exists, gathers the task's inputs; returns what the run needs, or
 *   a `Stop` to end the run there, with no runner.
 * - `watch`: what the task does when a sub-ticket of a ticket with its flag label changes, or null.
 */
export type Task = {
  skills: readonly string[];
  docs: readonly string[];
  browser: boolean;
  stack: boolean;
  branch: "optional" | "required" | "read" | "none";
  base: ((ticket: Ticket) => string | null) | null;
  timeLimitMinutes: number | null;
  clock: Clock | null;
  onBulkParent: boolean;
  reviewsBatch: boolean;
  prepare: (ctx: RunContext) => Promise<Prepared | Stop>;
  watch: Watch | null;
};

/**
 * A watch on a family of tickets. When a sub-ticket of a ticket labelled `flag` changes (its labels,
 * its state, a comment or a reply), or a ticket related to one does (its priority, its state),
 * Linear's webhook says so, and the engine
 * (functions/watch.ts) calls `changed` with the parent, once per burst of changes. It starts no
 * run: it reads the family and may post on the parent.
 */
export type Watch = {
  flag: string;
  changed: (ctx: { step: Step; parent: ParentTicket }) => Promise<unknown>;
};

/** The ticket a watch is called for. */
export type ParentTicket = { id: string; identifier: string };

/**
 * A clock trigger. On `cron` the engine (functions/clock.ts) asks the task for a ticket, files it
 * with the task's label, and pick-up-tickets starts the run like any other: a clock never starts a
 * run itself.
 * - `cron`: five fields, in `config.timeZone`; null turns the clock off.
 * - `ticket`: the ticket to file now, or `skip` with the reason this firing files none (a throttle).
 */
export type Clock = {
  cron: string | null;
  ticket: (now: Date) => Promise<{ title: string; description: string } | { skip: string }>;
};

/**
 * What `prepare` returns to end the run before the runner exists, when there is nothing for an
 * agent to do: the engine `finish`es the run with it and starts no runner.
 */
export type Stop = { stop: { end: RunEnd; text: string; record?: Parameters<typeof updateRun>[1] } };

export type Step = GetStepTools<typeof inngest>;

/** What a task's `prepare` gets from the engine, before the runner exists. */
export type RunContext = {
  step: Step;
  runId: string;
  ticket: Ticket;
  /** The branch the run checks out and pushes: the ticket's own, or a bulk parent's bulk branch. */
  branch: string;
  /** The branch the run builds from and its PRs target: main, the parent's bulk branch (src/bulk.ts), or the task's `base`. */
  base: string;
  /** The run's folder on the orchestrator: bundles, artifacts and the files the run wrote. */
  localDir: string;
  /** The task's time limit, or null when it has none. */
  timeLimitMinutes: number | null;
  /** Each repo's base commit: what a run that never touches the branch tests. */
  baseShas: Record<string, string>;
  /** Each repo that has the ticket's branch on GitHub, with its head there. */
  heads: Record<string, string>;
  /** Each repo's open PR on the branch. */
  openPrs: Record<string, string>;
};

/** A parse result, as a structured pass reports it. */
export type Parsed = { ok: true } | { ok: false; error: string };

/**
 * A structured-output pass: after the run, the factory resumes its session (or starts a fresh one,
 * see `fresh`) with the task's extract.md under `claude --json-schema`, checks the JSON with `parse`
 * and retries with `retryPrompt`. The orchestrator, not the agent, acts on the result.
 */
export type Pass = {
  schema: string;
  parse: (text: string, stderr: string) => Parsed;
  retryPrompt: (error: string) => string;
  /** The pass runs only when the agent wrote this file: with nothing to read, there is nothing to extract. */
  needs?: string;
  /**
   * Files on the runner the pass answers from alone. With them, it runs in a new session given its
   * prompt and these files, instead of resuming the run's: resuming writes the run's whole context
   * to the cache again, hundreds of thousands of tokens on a long run.
   */
  fresh?: readonly string[];
};

/**
 * A second structured pass, after the first passed and before the runner is gone: the task reads
 * the first pass's output and may ask the same session one more question, from what the orchestrator
 * has learned since (such as tickets other runs filed meanwhile).
 * - `ask`: gets the first pass's output; returns the question, its schema and checks, or null to ask
 *   nothing. Its I/O goes in steps of its own, as `prepare`'s does.
 */
export type FollowUp = {
  ask: (structured: string) => Promise<(Pass & { prompt: string }) | null>;
};

/** How the run went, for the task's `conclude`. */
export type Outcome = {
  /** Each file the task asked for in `outputs`, by the same key; empty when the agent wrote none. */
  files: Record<string, string>;
  /** The structured pass's output, empty without one. */
  structured: string;
  /** The last error of the structured pass, or null when it passed or didn't run. */
  passError: string | null;
  /** The follow-up pass's output and last error, or null when none was asked. */
  followUp: { structured: string; passError: string | null } | null;
  /** Claude was stopped before it exited: at the task's time limit, or as hung when it has none. */
  timedOut: boolean;
  /** The repos the run pushed new commits to, each repo's head after the push, and how many commits. */
  pushed: string[];
  newHeads: Record<string, string>;
  commits: number;
};

export type Concluded = { status: RunEnd["status"]; prUrls: string[] };

/** A task's part of a run: what it adds before the run, and what it does with the run's work. */
export type Prepared = {
  /** The task's own placeholders in its prompt.md; the engine fills the shared ones (see prompt.ts). */
  vars: Record<string, string>;
  /** Files the agent writes, by key → path on the runner, collected after the run for `conclude`. */
  outputs: Record<string, string>;
  /**
   * Files the run reads, by path on the runner → content, uploaded before it starts: inputs too big
   * for the prompt, which the prompt points at instead.
   */
  inputs: Record<string, string>;
  pass: Pass | null;
  followUp: FollowUp | null;
  /** After the push: posts the task's result, then `finish`es the run. */
  conclude: (outcome: Outcome) => Promise<Concluded>;
};

/**
 * The pass's result for `conclude`: when the pass failed, its last attempt's error says more than
 * a re-parse of its output would.
 */
export function passResult<R extends Parsed>(passError: string | null, reparse: () => R): R | { ok: false; error: string } {
  return passError ? { ok: false, error: passError } : reparse();
}

// Pure helpers, kept in logic.ts so pure modules can use them without the database.
export { plural, prRef } from "./logic.ts";

/** The end of the run's Linear report: what the ticket's labels now ask for. */
function handoffLine(end: RunEnd): string {
  const next = nextTask(end);
  return next === "human"
    ? "Waiting on Oscar."
    : next === "human-review"
      ? "Waiting on Oscar's review: moved to In Review."
      : next === "done" ? "Done: nothing waits on Oscar." : `Handing off: \`${taskLabel(next)}\` queued.`;
}

/**
 * Records the run's end, reports on the ticket, then moves its labels on. The record goes first:
 * pick-up-tickets only picks up a ticket with no run in flight. A run that ends waiting on Oscar
 * also gets a notification, for the digest (digest.ts).
 *
 * A run already cancelled is left as it is: `fac stop --now` (`requeue`) or run-cancelled has
 * closed it and moved its labels, and a step still in flight when it was cancelled mustn't undo
 * that. `finish` itself never records `cancelled`, so its own retry after a partial failure still
 * comments and moves the labels.
 */
export async function finish(args: {
  runId: string;
  ticketId: string;
  end: RunEnd;
  text: string;
  record: Parameters<typeof updateRun>[1];
  /** Tags the comment so the factory can find it again (see linearComment). */
  tag?: string;
}): Promise<void> {
  const { runId, ticketId, end, text, record, tag } = args;
  if (end.status !== "cancelled" && runStatus(runId) === "cancelled") return;
  const alreadyFinished = !["requested", "running"].includes(runStatus(runId) ?? "");
  updateRun(runId, { ...record, status: end.status, next: nextTask(end), finishedAt: new Date().toISOString() });
  // Once per run, not once per retry of `finish`: only the call that closes the run's record notifies.
  const kind = notificationKind(nextTask(end));
  if (kind && !alreadyFinished) recordRunNotification(runId, kind, text);
  await comment(ticketId, linearComment(`${text}\n\n${handoffLine(end)}`, runId, tag));
  await applyLabels(ticketId, finished(runTask(runId) as TaskName, end));
  if (nextTask(end) === "human-review") await moveToReview(ticketId);
}

/**
 * The factory stopped the run itself (`fac stop` before it had a runner, or `stop --now`):
 * records it cancelled, says so on the ticket, and queues its task again (`requeued`), so it starts
 * over when the factory starts. A cancelled run doesn't count toward the loop cap (`countRuns`).
 * Safe to repeat: the record closes once, and the labels change only what's still to change.
 */
export async function requeue(args: { runId: string; ticketId: string; text: string }): Promise<void> {
  const { runId, ticketId, text } = args;
  closeIfOpen(runId, "cancelled");
  await comment(ticketId, linearComment(`${text}\n\nThe ticket stays queued: the run starts again when the factory starts.`, runId));
  await applyLabels(ticketId, requeued(runTask(runId) as TaskName));
}
