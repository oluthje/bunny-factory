// The grill queue, done: the I/O around grill-lifecycle.ts's decisions. It applies each event to a
// grill (`onGrillEvent`: the next state saved, the actions taken), keeps the queue in step with
// Linear's tickets labelled `oscar-factory:grill` and promotes the next grill when none is active
// (`syncGrillQueue`, on a timer in sweeps/index.ts and after a change Linear's webhook reports),
// and records the digest's reminder of a silent grill. Its neighbours: grill-runtime.ts has the
// actions themselves (the thread, the runner, the session), slack-webhook.ts brings Oscar's
// messages, linear-webhook.ts the changes to tickets, and functions/digest.ts reads the queue.
//
// Only the orchestrator's server drives grills. `fac grill` (scripts/factory.ts) only labels the
// ticket in Linear, and the queue takes it from there.
import { config } from "./config.ts";
import { getGrill, hasOpenGrill, moveGrill, openGrills, promoteGrill, recordGrill, recordNotification, touchGrill, updateGrill, type GrillRow } from "./db/index.ts";
import { grillStep, nextUp, queueChanges, queueMayChange, REMINDER, reminderDue, type GrillAction, type GrillEvent } from "./grill-lifecycle.ts";
import { deleteRunner, forward, inTurn, openThread, post, startRunner, stopRunner } from "./grill-runtime.ts";
import { GRILL_LABEL } from "./labels.ts";
import { openTicketsWithLabel } from "./linear.ts";
import type { GrillMessage } from "./slack-inbound.ts";

/** The most labelled tickets one sync reads. A full page may hide tickets, so it ends no grill. */
const QUEUE_PAGE = 250;

/**
 * Applies an event to a grill: its next state is saved, the actions are taken in order, and the
 * next queued grill is promoted when the step says so. Gives the ticket of the grill it promoted,
 * or null. Never rejects: what goes wrong is logged, and said in the thread when the event was
 * Oscar's.
 */
export async function onGrillEvent(grillId: string, event: GrillEvent): Promise<string | null> {
  try {
    const promote = await inTurn(grillId, () => apply(grillId, event));
    return promote ? await promoteNext() : null;
  } catch (err) {
    console.warn(`grill ${grillId}: ${event.kind} failed: ${(err as Error).message}`);
    return null;
  }
}

/** Takes Oscar's message in a grill's thread to the grill: to its session, unless it's "skip". */
export async function onGrillMessage(message: GrillMessage): Promise<void> {
  await onGrillEvent(message.grill, { kind: "message", text: message.text });
}

/** One step of a grill, in its turn. Gives whether to promote the next grill afterwards. */
async function apply(grillId: string, event: GrillEvent, retried = false): Promise<boolean> {
  const grill = getGrill(grillId);
  if (!grill) return false;
  const step = grillStep(grill.state, event);
  if (event.kind === "message") touchGrill(grill.id);
  if (step.state !== grill.state) {
    // Only one grill is promoted at a time, whoever asks; any other move is won by one mover.
    const moved = event.kind === "promoted" ? promoteGrill(grill.id) : moveGrill(grill.id, grill.state, step.state);
    // Another process moved the grill first: the event meets the state it's in now.
    if (!moved) return event.kind === "promoted" || retried ? false : apply(grillId, event, true);
  }

  const fromOscar = event.kind === "message" || event.kind === "button";
  let promote = false;
  let runnerFailed = false;
  for (const action of step.actions) {
    if (action.do === "promote-next") {
      promote = true;
      continue;
    }
    // `forward` starts a runner that isn't up itself: after a start that just failed, that's a second failure.
    if (action.do === "forward" && runnerFailed) continue;
    try {
      await act(getGrill(grillId)!, action);
    } catch (err) {
      console.warn(`grill ${grill.ticketIdentifier}: ${action.do} failed: ${(err as Error).message}`);
      if (action.do === "open-thread") {
        // No thread, so no grill to hold: back in the queue where it was, for the next sync to try.
        updateGrill(grillId, { state: "queued" });
        return false;
      }
      if (action.do === "start-runner") runnerFailed = true;
      if (fromOscar) await post(getGrill(grillId)!, `:warning: That didn't work: ${(err as Error).message}`).catch(() => {});
    }
  }
  return promote;
}

/** Takes one action of a step. */
async function act(grill: GrillRow, action: GrillAction): Promise<void> {
  switch (action.do) {
    case "open-thread":
      return openThread(grill);
    case "start-runner":
      return startRunner(grill);
    case "stop-runner":
      return stopRunner(grill);
    case "delete-runner":
      return deleteRunner(grill);
    case "post":
      return post(grill, action.text);
    case "forward":
      return forward(grill.id, action.text);
    case "approve":
      // The sequence sends each step to the session with `forward`, then reports `approve finished`.
      throw new Error("the approve sequence isn't built yet");
    case "cancel-ticket":
      throw new Error("cancelling the ticket isn't built yet");
  }
}

/** Promotes the queued grill that is next, when no grill holds the place. Gives its ticket, or null. */
async function promoteNext(): Promise<string | null> {
  // With nobody to open a thread with, the queue waits.
  if (!config.slackOscarUserId || !config.slackBotToken) return null;
  const next = nextUp(openGrills());
  if (!next) return null;
  await inTurn(next.id, () => apply(next.id, { kind: "promoted" }));
  return getGrill(next.id)?.state === "queued" ? null : next.ticketIdentifier;
}

export type QueueSync = { queued: string[]; ended: string[]; promoted: string | null; reminded: string[] };

/** The end of the last sync: one runs at a time. */
let syncing: Promise<unknown> = Promise.resolve();

/**
 * Brings the queue in step with Linear: a grill is queued for each open ticket labelled
 * `oscar-factory:grill` that has none, the grill of a ticket closed or unlabelled outside Slack is
 * ended, the next grill is promoted when none is active, and a reminder is recorded for the digest
 * when the active grill has been silent for 2 days. Gives what it did, or null when that's nothing.
 * Only on the machine that picks tickets up (FACTORY_POLL is `on`), so a laptop never grills.
 */
export function syncGrillQueue(): Promise<QueueSync | null> {
  const next = syncing.then(sync, sync);
  syncing = next.catch(() => {});
  return next;
}

async function sync(): Promise<QueueSync | null> {
  if (config.poll !== "on") return null;
  const tickets = await openTicketsWithLabel(GRILL_LABEL, QUEUE_PAGE);
  const { enqueue, closed } = queueChanges({ tickets, grills: openGrills() });

  for (const ticket of enqueue) recordGrill({ ticketId: ticket.id, ticketIdentifier: ticket.identifier, ticketTitle: ticket.title, queuedAt: ticket.createdAt });

  const ended: string[] = [];
  let promoted: string | null = null;
  for (const grill of tickets.length < QUEUE_PAGE ? closed : []) {
    promoted = (await onGrillEvent(grill.id, { kind: "ticket closed" })) ?? promoted;
    if (getGrill(grill.id)?.state === "done") ended.push(grill.ticketIdentifier);
  }
  promoted = (await promoteNext()) ?? promoted;

  const now = new Date();
  const reminded = openGrills().filter((g) => reminderDue(g, now));
  for (const grill of reminded) {
    recordNotification({ kind: "grill-reminder", ticket: grill.ticketIdentifier, task: null, prUrls: [], reason: REMINDER });
    updateGrill(grill.id, { remindedAt: now.toISOString() });
  }

  const did = { queued: enqueue.map((t) => t.identifier), ended, promoted, reminded: reminded.map((g) => g.ticketIdentifier) };
  return did.queued.length || did.ended.length || did.promoted || did.reminded.length ? did : null;
}

/**
 * Syncs the queue when a change Linear's webhook reports may change it. Doesn't wait for the sync,
 * which may start a runner, and never throws: the timer's next sync is the backstop.
 */
export function onLinearChange(payload: { type: string; data: unknown }): void {
  if (!queueMayChange(payload, hasOpenGrill)) return;
  void syncGrillQueue()
    .then((did) => did && console.log(`grill-queue: ${JSON.stringify(did)}`))
    .catch((err) => console.warn(`Couldn't sync the grill queue: ${(err as Error).message}`));
}
