// The ticket's factory labels: `oscar-factory:<task>` queues a run of the task, two status labels
// say where the ticket stands, and flag labels change how a task behaves and queue nothing.
// Pure: no I/O. How labels move is in transitions.ts.
import type { TaskName } from "../tasks/index.ts";

export const LABEL_PREFIX = "oscar-factory:";

/** Set by the factory while a run works on the ticket. A status, not a task. */
export const IN_PROGRESS_LABEL = `${LABEL_PREFIX}in-progress`;
/** Set by the factory when a run stops, however it ended: the ticket waits on a human. A status, not a task. */
export const HUMAN_NEEDED_LABEL = `${LABEL_PREFIX}human-needed`;
export const STATUS_LABELS: readonly string[] = [IN_PROGRESS_LABEL, HUMAN_NEEDED_LABEL];

/** Set by Oscar: the factory never merges the ticket's PRs. A flag, not a task: it queues nothing. */
export const NO_AUTO_MERGE_LABEL = `${LABEL_PREFIX}no-auto-merge`;
/**
 * Set by the factory when it files a ticket for a candidate, and never taken off: how later runs
 * find every candidate proposed so far. A flag, not a task: it queues nothing.
 */
export const CANDIDATE_LABEL = `${LABEL_PREFIX}candidate`;
/**
 * Set by the factory on a candidate's ticket when a refactor-scan run files it: the candidate
 * waits for its grill with Oscar, and the label comes off when he approves it. A flag, not a task:
 * it queues no run.
 */
export const GRILL_LABEL = `${LABEL_PREFIX}grill`;
/**
 * Set by Oscar on a parent ticket: its sub-tickets' PRs merge into the parent's bulk branch, with no
 * per-PR human review, and Oscar reviews the batch as one PR into main (src/bulk.ts). A flag, not
 * a task: it queues nothing.
 */
export const BULK_LABEL = `${LABEL_PREFIX}bulk`;
/**
 * No longer set: QA runs used to put it on every ticket where they posted a defect comment, before
 * defects became Bug tickets. Kept so the tickets that still carry it aren't read as asking for a
 * task. A flag, not a task: it queues nothing.
 */
export const QA_DEFECTS_LABEL = `${LABEL_PREFIX}qa-defects`;
/**
 * Set by the factory on a `qa-plan` ticket once it files its first QA scope, and never taken off:
 * how the QA verdict finds the releases it may be owed on. A flag, not a task: it queues nothing.
 */
export const QA_RELEASE_LABEL = `${LABEL_PREFIX}qa-release`;
/**
 * Set by Oscar on a ticket, or on a parent for every one of its sub-tickets: once CI is green,
 * fix-ci hands the ticket to merge instead of review. A bulk parent's own PR into main is still
 * reviewed. A flag, not a task: it queues nothing.
 */
export const SKIP_REVIEW_LABEL = `${LABEL_PREFIX}skip-review`;
export const FLAG_LABELS: readonly string[] = [NO_AUTO_MERGE_LABEL, CANDIDATE_LABEL, GRILL_LABEL, BULK_LABEL, QA_DEFECTS_LABEL, QA_RELEASE_LABEL, SKIP_REVIEW_LABEL];

/** The label that queues a run of the task. */
export function taskLabel(task: TaskName): string {
  return `${LABEL_PREFIX}${task}`;
}
