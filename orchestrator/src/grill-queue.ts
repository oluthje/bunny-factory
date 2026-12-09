// The grill queue, done: the I/O around grill-lifecycle.ts's decisions. It applies each event to a
// grill (`onGrillEvent`: the next state saved, the actions taken), keeps the queue in step with
// Linear's tickets labelled `oscar-factory:grill` and promotes the next grill when none is active
// (`syncGrillQueue`, on a timer in sweeps/index.ts and after a change Linear's webhook reports),
// picks up a grill an orchestrator that is gone left mid-step, records the digest's reminder of a silent grill, and runs the approve sequence when Oscar
// approves (`approveSequence`, as grill-decision.ts lays it out). Its neighbours: grill-runtime.ts
// has the actions themselves (the thread, the runner, the session), slack-webhook.ts brings Oscar's
// messages and clicks, linear-webhook.ts the changes to tickets, and functions/digest.ts reads the queue.
//
// Only the orchestrator's server drives grills. `fac grill` (scripts/factory.ts) only labels the
// ticket in Linear, and the queue takes it from there.
import { config } from "./config.ts";
import { getGrill, hasOpenGrill, moveGrill, openGrills, PROCESS_STARTED_AT, promoteGrill, recordGrill, recordNotification, touchGrill, updateGrill, type GrillRow } from "./db/index.ts";
import { APPROVED_LABELS, approvedMessage, childrenToLabel, childrenToUnlabel, decided, IMPLEMENT_LABEL, specProblem, ticketsProblem, toSpecMessage, toTicketsMessage, UNAPPROVED_LABELS } from "./grill-decision.ts";
import { grillStep, leftBehind, nextUp, queueChanges, queueMayChange, REMINDER, reminderDue, type GrillAction, type GrillEvent } from "./grill-lifecycle.ts";
import { deleteRunner, forward, inTurn, offer, openThread, post, startRunner, stopRunner } from "./grill-runtime.ts";
import { GRILL_LABEL } from "./labels.ts";
import { applyLabels, cancelTicket, describedTicket, openTicketsWithLabel, subTickets } from "./linear.ts";
import type { GrillButtonClick, GrillMessage } from "./slack-inbound.ts";
import { replaceMessage } from "./slack.ts";

/** The most labelled tickets one sync reads. A full page may hide tickets, so it ends no grill. */
const QUEUE_PAGE = 250;

/**
 * Applies an event to a grill: its next state is saved, the actions are taken in order, and the
 * next queued grill is promoted when the step says so. A step that approves the grill is followed
 * by the approve sequence, and one that cancels its ticket by `reject finished`: each end is the
 * grill's next event. Gives the ticket of the grill it
 * promoted, or null. Never rejects: what goes wrong is logged, and said in the thread when the
 * event was Oscar's.
 */
export async function onGrillEvent(grillId: string, event: GrillEvent): Promise<string | null> {
  try {
    const then = await inTurn(grillId, () => apply(grillId, event));
    // Outside the grill's turn: each step of the sequence takes a turn of its own, so a message
    // Oscar writes meanwhile is answered between them.
    if (then.approve) return await onGrillEvent(grillId, { kind: "approve finished", ok: await approveSequence(grillId) });
    return then.promote ? await promoteNext() : null;
  } catch (err) {
    console.warn(`grill ${grillId}: ${event.kind} failed: ${(err as Error).message}`);
    return null;
  }
}

/** Takes Oscar's message in a grill's thread to the grill: to its session, unless it's "skip". Its files stay in Slack: the session is told of them. */
export async function onGrillMessage(message: GrillMessage): Promise<void> {
  await onGrillEvent(message.grill, { kind: "message", text: message.text, files: message.files });
}

/**
 * Takes Oscar's click on a button under a settled grill to the grill. The buttons' message says
 * what he chose from then on, or that the click came too late, and has no buttons: a second click
 * can't follow the first.
 */
export async function onGrillButton(click: GrillButtonClick): Promise<void> {
  const state = getGrill(click.grill)?.state ?? null;
  await replaceMessage(click.channel, click.messageTs, decided(state, click.action)).catch((err) => console.warn(`Couldn't take a grill's buttons off: ${(err as Error).message}`));
  await onGrillEvent(click.grill, { kind: "button", action: click.action });
}

/** What follows a step: promoting the next grill, or running the approve sequence. */
type Then = { promote: boolean; approve: boolean };
const NOTHING: Then = { promote: false, approve: false };

/** One step of a grill, in its turn. Gives what to do afterwards. */
async function apply(grillId: string, event: GrillEvent, retried = false): Promise<Then> {
  const grill = getGrill(grillId);
  if (!grill) return NOTHING;
  const step = grillStep(grill.state, event);
  if (event.kind === "message") touchGrill(grill.id);
  if (event.kind === "orchestrator restarted") {
    // Again, now that it's this grill's turn: a message may have taken the step over first.
    if (!leftBehind(grill, PROCESS_STARTED_AT)) return NOTHING;
    // This orchestrator is at the step now, so the grill isn't left behind, and its silence counts from here.
    if (step.state === grill.state) updateGrill(grill.id, { state: grill.state, lastActiveAt: new Date().toISOString() });
  }
  if (step.state !== grill.state) {
    // Only one grill is promoted at a time, whoever asks; any other move is won by one mover.
    const moved = event.kind === "promoted" ? promoteGrill(grill.id) : moveGrill(grill.id, grill.state, step.state);
    // Another process moved the grill first: the event meets the state it's in now.
    if (!moved) return event.kind === "promoted" || retried ? NOTHING : apply(grillId, event, true);
  }

  const fromOscar = event.kind === "message" || event.kind === "button";
  let promote = false;
  let approve = false;
  let runnerFailed = false;
  /** Whether the ticket was cancelled, once a Reject has tried. */
  let cancelled: boolean | null = null;
  for (const action of step.actions) {
    if (action.do === "promote-next") {
      promote = true;
      continue;
    }
    // After this turn. A runner that didn't start is started by the sequence's first step, or fails it.
    if (action.do === "approve") {
      approve = true;
      continue;
    }
    // `forward` starts a runner that isn't up itself: after a start that just failed, that's a second failure.
    if (action.do === "forward" && runnerFailed) continue;
    try {
      await act(getGrill(grillId)!, action);
      if (action.do === "cancel-ticket") cancelled = true;
    } catch (err) {
      console.warn(`grill ${grill.ticketIdentifier}: ${action.do} failed: ${(err as Error).message}`);
      if (action.do === "open-thread") {
        // No thread, so no grill to hold: back in the queue where it was, for the next sync to try.
        updateGrill(grillId, { state: "queued" });
        return NOTHING;
      }
      if (action.do === "start-runner") runnerFailed = true;
      if (action.do === "cancel-ticket") cancelled = false;
      // A ticket left without its grill label is taken for one unlabelled outside Slack, which ends the grill.
      if (action.do === "unapprove") await post(getGrill(grillId)!, `:warning: The ticket's labels couldn't be put back, so check them in Linear (${GRILL_LABEL} keeps this grill open): ${(err as Error).message}`).catch(() => {});
      if (fromOscar) await post(getGrill(grillId)!, `:warning: That didn't work: ${(err as Error).message}`).catch(() => {});
    }
  }
  // In the same turn: nothing comes between the ticket's cancelling and the grill's end.
  if (cancelled !== null) return apply(grillId, { kind: "reject finished", ok: cancelled });
  return { promote, approve };
}

/** Takes one action of a step. `promote-next` and `approve` follow the step (`onGrillEvent`). */
async function act(grill: GrillRow, action: Exclude<GrillAction, { do: "promote-next" | "approve" }>): Promise<void> {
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
      return void (await forward(grill.id, action.text));
    case "offer":
      return offer(grill);
    case "unapprove":
      return unapprove(grill);
    case "cancel-ticket":
      return cancelTicket(grill.ticketId);
  }
}

/**
 * Takes back what an approve sequence that didn't finish set in Linear (grill-decision.ts): the
 * ticket's labels are as they were before step 2, and no open sub-ticket carries the implement
 * label. The ticket first: its grill label is what keeps the grill open.
 */
async function unapprove(grill: GrillRow): Promise<void> {
  await applyLabels(grill.ticketId, UNAPPROVED_LABELS);
  for (const child of childrenToUnlabel(await subTickets(grill.ticketId))) await applyLabels(child.id, { add: [], remove: [IMPLEMENT_LABEL] });
}

/**
 * Runs the approve sequence for a grill Oscar approved (grill-decision.ts has the steps): the
 * session writes the spec into the ticket, the factory moves the ticket's labels, the session files
 * the sub-tickets, the factory labels them for implement, and the thread gets the links. Each step
 * is checked in Linear before the next. Gives whether all of it was done; never rejects. What goes
 * wrong is said in the thread, and the lifecycle then takes back what was set (`unapprove`).
 */
async function approveSequence(grillId: string): Promise<boolean> {
  const grill = getGrill(grillId);
  if (!grill) return false;
  try {
    if (!config.grillLinearSecret) throw new Error("this grill's runner has no access to Linear (GRILL_LINEAR_SECRET is unset), so its session can't write the spec");
    const before = await describedTicket(grill.ticketIdentifier);
    if (!before) throw new Error(`there's no ticket ${grill.ticketIdentifier} any more`);

    // `forward` says in the thread why a turn didn't end as it should.
    if (!(await inTurn(grillId, () => forward(grillId, toSpecMessage(before))))) return false;
    const spec = specProblem({ before: before.description, after: (await describedTicket(grill.ticketIdentifier))?.description ?? "" });
    if (spec) throw new Error(spec);

    // Before any sub-ticket is labelled: a sub-ticket is picked up as one of a bulk parent's from its first run.
    await applyLabels(grill.ticketId, APPROVED_LABELS);

    if (!(await inTurn(grillId, () => forward(grillId, toTicketsMessage(before))))) return false;
    const children = await subTickets(grill.ticketId);
    const tickets = ticketsProblem(children);
    if (tickets) throw new Error(tickets);
    // Last: the label starts a run on the sub-ticket, and none should run under a grill still open.
    for (const child of childrenToLabel(children)) await applyLabels(child.id, { add: [IMPLEMENT_LABEL], remove: [] });

    await post(grill, approvedMessage({ ticket: before, children })).catch((err) => console.warn(`grill ${grill.ticketIdentifier}: couldn't post the links: ${(err as Error).message}`));
    return true;
  } catch (err) {
    console.warn(`grill ${grill.ticketIdentifier}: the approve sequence failed: ${(err as Error).message}`);
    await post(grill, `:warning: Approving didn't finish: ${(err as Error).message}`).catch(() => {});
    return false;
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
 * ended, a grill an orchestrator that is gone left mid-step is picked up, the next grill is promoted
 * when none is active, and a reminder is recorded for the digest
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
  // A grill left `starting` or `approving` by an orchestrator that is gone: nobody reports the
  // end of its start or its sequence, and it would hold the place for good. Told by the grill's
  // row, never by what this process remembers: a deploy forgets that, and a step this process is
  // at itself, however long it takes, is never taken for one left behind.
  for (const grill of openGrills().filter((g) => leftBehind(g, PROCESS_STARTED_AT))) {
    console.log(`grill-queue: ${grill.ticketIdentifier} was left ${grill.state} by an orchestrator that is gone`);
    await onGrillEvent(grill.id, { kind: "orchestrator restarted", thread: grill.threadTs !== null });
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
