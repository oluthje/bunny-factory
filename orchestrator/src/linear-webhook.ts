// The endpoint Linear's webhook calls, at /webhooks/linear on the orchestrator's HTTP server
// (server.ts). It checks Linear's signature and turns each change to a ticket or comment into a
// LINEAR_CHANGED event; pick-up-tickets (functions/pick-up-tickets.ts) does the rest. The payload
// says nothing the pickup relies on: each pass fetches what changed since its cursor, so a webhook
// only says when to look.
// A change to a sub-ticket also goes to any task watching its parent (`Task.watch`), and so does a
// change to a ticket related to a sub-ticket (its priority, its state): the handler asks Linear for
// the parents' labels itself, so a change no task watches sends no event beyond LINEAR_CHANGED.
// A change to a ticket labelled `oscar-factory:grill`, or to one with an open grill, also syncs the
// grill queue (grill-queue.ts): that's how a ticket closed or unlabelled outside Slack ends its grill.
import type http from "node:http";
import { LinearWebhookClient } from "@linear/sdk/webhooks";
import { config } from "./config.ts";
import { onLinearChange } from "./grill-queue.ts";
import { inngest, LINEAR_CHANGED, SUB_TICKET_CHANGED } from "./inngest.ts";
import { familyParents, ticketParent } from "./linear.ts";
import { TASKS, type TaskName } from "./tasks.ts";

/**
 * Changes to these can make a ticket runnable (its labels or assignee, or a comment, such as the
 * one the merge task posts when it frees a blocked ticket), or change a watched family.
 */
const WATCHED = ["Issue", "Comment"] as const;

/**
 * The Node handler for /webhooks/linear, or null when LINEAR_WEBHOOK_SECRET is unset. The SDK
 * rejects a bad signature, and a body more than a minute old, with 400. Linear retries a delivery
 * that fails, so a failed send of LINEAR_CHANGED answers 500.
 */
export function linearWebhookHandler(): ((req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>) | null {
  if (!config.linearWebhookSecret) return null;
  const handler = new LinearWebhookClient(config.linearWebhookSecret).createHandler();
  for (const type of WATCHED) {
    handler.on(type, async (payload) => {
      await inngest.send({ name: LINEAR_CHANGED, data: { source: "webhook", type: payload.type, action: payload.action } });
      // A ticket that gained or lost `oscar-factory:grill`, or was closed under its grill.
      onLinearChange(payload);
      // A watcher that can't be told never fails the delivery: LINEAR_CHANGED went out, and a retry
      // would only send it again. The family's next change tells it.
      await tellWatchers(changedTicket(payload)).catch((err) => console.warn(`Couldn't tell the watchers of a ${payload.type} change: ${(err as Error).message}`));
    });
  }
  return handler;
}

/**
 * The ticket a change may matter to a watched family through: a changed issue (a sub-ticket, or a
 * ticket related to one), or the ticket a comment is on (the payload doesn't say whether that one has
 * a parent). Null for anything else.
 */
/** A changed ticket, and whether the change was to the ticket itself or a comment on it. */
export type ChangedTicket = { ticketId: string; kind: "issue" | "comment" };

export function changedTicket(payload: { type: string; data: unknown; updatedFrom?: unknown }): ChangedTicket | null {
  const data = (payload.data ?? {}) as { id?: string; parentId?: string | null; issueId?: string | null };
  if (payload.type === "Issue") {
    // A top-level ticket matters only as a related one, through its priority or state: asking
    // Linear about every other change to every ticket in the team would be one request each.
    const from = (payload.updatedFrom ?? {}) as Record<string, unknown>;
    const rated = "priority" in from || "stateId" in from;
    return data.id && (data.parentId || rated) ? { ticketId: data.id, kind: "issue" } : null;
  }
  if (payload.type === "Comment") return data.issueId ? { ticketId: data.issueId, kind: "comment" } : null;
  return null;
}

/** Each task that watches, with the flag it watches. */
const WATCHERS = (Object.keys(TASKS) as TaskName[]).flatMap((task) => {
  const flag = TASKS[task].watch?.flag;
  return flag ? [{ task, flag }] : [];
});

/** The tasks that watch tickets with any of these labels. */
export function watchersOf(labels: readonly string[]): TaskName[] {
  return WATCHERS.filter((w) => labels.includes(w.flag)).map((w) => w.task);
}

/**
 * Sends SUB_TICKET_CHANGED to each task watching a family the ticket belongs to: its parent's, and,
 * for a change to the ticket itself, the family of each ticket it's related to. A comment counts
 * only on a sub-ticket: what's said on a related ticket doesn't change the family.
 */
async function tellWatchers(changed: ChangedTicket | null): Promise<void> {
  if (!changed || !WATCHERS.length) return;
  const parents = changed.kind === "issue" ? await familyParents(changed.ticketId) : [await ticketParent(changed.ticketId)].filter((p) => p !== null);
  for (const parent of parents) {
    for (const task of watchersOf(parent.labels)) {
      await inngest.send({ name: SUB_TICKET_CHANGED, data: { task, parent: { id: parent.id, identifier: parent.identifier } } });
    }
  }
}
