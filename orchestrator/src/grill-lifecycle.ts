// A grill's lifecycle, decided: the state machine every grill moves through, and the queue that
// lets one grill at a time hold Oscar's attention. `grillStep` takes a grill's state and an event
// and gives its next state and the actions to take; `nextUp`, `queueChanges`, `idleGrills` and
// `reminderDue` say which grills an event is due for. Pure: no I/O, and the clock is passed in.
// Unit-tested in test/grill-lifecycle.test.ts.
//
//   oscar-factory:grill on an open ticket
//        │ queued, in the order the tickets were filed
//        ▼
//      queued ◀──────────────── "skip" in the thread: to the back of the queue
//        │ promoted: no other grill is active        ▲
//        ▼                                           │
//      active: starting ─▶ warm ◀─▶ stopped ─────────┘
//        │        (the runner: stopped when idle, started by the next message)
//        ├─ Approve ─▶ approving ─▶ done      the approve sequence ran (grill-decision.ts); the runner is deleted
//        ├─ Reject ──▶ rejected               once the ticket is cancelled; the runner is deleted
//        └─ the ticket is closed or unlabelled outside Slack ─▶ done
//
// Whatever ends the active grill promotes the next one. Two states have someone at work, who
// reports the end: `starting` (the runner's start) and `approving` (the approve sequence). When
// the orchestrator restarts under either, nobody reports, so the next one picks the grill up
// (`leftBehind`, `orchestrator restarted`). Its neighbours: grill-queue.ts applies a
// step (saves the state, does the actions) and keeps the queue in step with Linear;
// grill-runtime.ts is the runner and the session on it; grill.ts has what the session and Oscar
// are told.
import { escape, ticketLink, type GrillQueueLine } from "./digest.ts";
import { GRILL_LABEL } from "./labels.ts";
import { span } from "./logic.ts";

/**
 * Where a grill is.
 * - `queued`: waiting its turn, with no thread yet, or skipped and waiting again.
 * - `starting`, `warm`, `stopped`: active, and the state is its runner's. `starting`: being created
 *   or started. `warm`: started, its agent server answering. `stopped`: stopped for being idle.
 * - `approving`: Oscar approved, and the approve sequence runs in the grill's session.
 * - `done`: approved, or its ticket was closed or unlabelled outside Slack. `rejected`: Oscar
 *   rejected it. Both are ends: the runner is deleted.
 */
export type GrillState = "queued" | "starting" | "warm" | "stopped" | "approving" | "done" | "rejected";

/** The buttons under a settled grill. */
export type GrillButton = "approve" | "reject" | "keep-grilling";

export type GrillEvent =
  /** The queue picked this grill (`nextUp`). */
  | { kind: "promoted" }
  /** Oscar wrote in the grill's thread. `files` are the files he sent with the message, by name (null when Slack gave none). */
  | { kind: "message"; text: string; files?: readonly { name: string | null }[] }
  /** Oscar clicked a button in the grill's thread. */
  | { kind: "button"; action: GrillButton }
  /** The approve sequence ended: the spec and the sub-tickets are written, or it failed. */
  | { kind: "approve finished"; ok: boolean }
  /** The ticket of a grill Oscar rejected was cancelled, or couldn't be. */
  | { kind: "reject finished"; ok: boolean }
  /** No message for IDLE_MINUTES and no reply being written (`idleGrills`). */
  | { kind: "idle timeout" }
  /** The runner started and its agent server answers. */
  | { kind: "runner started" }
  /** The runner didn't start, or was found stopped. */
  | { kind: "runner exited" }
  /** The ticket was closed, or lost `oscar-factory:grill`, outside Slack (`queueChanges`). */
  | { kind: "ticket closed" }
  /**
   * The orchestrator that was starting the grill's runner or running its approve sequence is gone
   * (`leftBehind`): nobody will report the end of either. `thread` says whether the grill has its thread.
   */
  | { kind: "orchestrator restarted"; thread: boolean };

export type GrillAction =
  /** Open the grill's thread with the ticket's report card, or say the grill is back in the thread it has. */
  | { do: "open-thread" }
  | { do: "start-runner" }
  | { do: "stop-runner" }
  | { do: "delete-runner" }
  /** Post in the grill's thread. */
  | { do: "post"; text: string }
  /** Send the session a message and stream its reply into the thread, once the runner is up. */
  | { do: "forward"; text: string }
  /** Post the Approve, Reject and Keep grilling buttons in the grill's thread. */
  | { do: "offer" }
  /** Run the approve sequence in the session, and report `approve finished`. */
  | { do: "approve" }
  /** Take back what an approve sequence that didn't finish set in Linear: the ticket's labels, and its sub-tickets' (grill-decision.ts). */
  | { do: "unapprove" }
  /** Cancel the candidate's ticket, and report `reject finished`. */
  | { do: "cancel-ticket" }
  /** Promote the next queued grill, now that none is active. */
  | { do: "promote-next" };

export type GrillStep = { state: GrillState; actions: GrillAction[] };

/** A warm grill's runner is stopped after this long with no message from Oscar and no reply being written. */
export const IDLE_MINUTES = 10;
/** The digest reminds Oscar of the active grill after this long with no message, and again each time as long passes. */
export const REMINDER_DAYS = 2;

/** What Oscar is told at once when his message finds the runner stopped. */
export const WAKING = "_waking up…_";
export const SKIPPED = "_Skipped: this grill is at the back of the queue. I'll say so here when it's up again._";
export const QUEUED = "_This grill is waiting in the queue. I'll say so here when it's up again._";
export const APPROVING = "_I'm writing the spec and the tickets. I'll post the links here when they're done._";
export const APPROVE_FAILED = ":warning: The spec and the tickets weren't finished. The grill is still open: approve again, or tell me what to change.";
export const REJECT_FAILED = ":warning: The ticket couldn't be cancelled, so the grill is still open: reject again, or go on.";
export const REJECTED = "_Rejected: the ticket is cancelled and this grill has ended._";
export const TICKET_CLOSED = "_The ticket was closed, or lost its grill label: this grill has ended._";
/** What the session is told when Oscar clicks Keep grilling. It isn't Oscar's own words, and says so. */
export const KEEP_GRILLING = "<runner-note>Oscar clicked Keep grilling: he isn't ready to approve or reject. Go on with the grill.</runner-note>";

const isSkip = (text: string) => /^\s*skip[.!]?\s*$/i.test(text);

/**
 * Oscar's message as the session gets it. The session can't read a file he sent with it (the
 * runner can't reach Slack), so it's told how many there were, and their names, to say so to him.
 */
function forSession(text: string, files: readonly { name: string | null }[] = []): string {
  if (files.length === 0) return text;
  const named = files.flatMap((f) => (f.name === null ? [] : [f.name]));
  const unnamed = files.length - named.length;
  const names = named.length === 0 ? "" : `: ${[named.join(", "), ...(unnamed > 0 ? [`${unnamed} with no name`] : [])].join(" and ")}`;
  const [count, them] = files.length === 1 ? ["1 file", "it"] : [`${files.length} files`, "them"];
  const note = `[Oscar sent ${count} with this message${names}. You can't see ${them}: the runner can't reach Slack. Tell him so, and ask for what you need from ${them} as text.]`;
  return text.trim() === "" ? note : `${text}\n\n${note}`;
}

/** A grill that holds the one place: active, or being approved. */
export const holdsThePlace = (state: GrillState): boolean => state === "starting" || state === "warm" || state === "stopped" || state === "approving";
/** A grill that hasn't ended. */
export const isOpen = (state: GrillState): boolean => state !== "done" && state !== "rejected";

/** A message for the session of an active grill: straight to a warm one, after a start otherwise. */
function forwarded(state: "starting" | "warm" | "stopped", text: string): GrillStep {
  if (state === "warm") return { state, actions: [{ do: "forward", text }] };
  if (state === "starting") return { state, actions: [{ do: "post", text: WAKING }, { do: "forward", text }] };
  return { state: "starting", actions: [{ do: "post", text: WAKING }, { do: "start-runner" }, { do: "forward", text }] };
}

/**
 * A grill's next state and the actions to take, from its state and an event. An event that means
 * nothing in a state changes nothing. A grill that enters `queued` goes to the back of the queue.
 */
export function grillStep(state: GrillState, event: GrillEvent): GrillStep {
  const same: GrillStep = { state, actions: [] };
  if (state === "done" || state === "rejected") return same;

  if (state === "queued") {
    if (event.kind === "promoted") return { state: "starting", actions: [{ do: "open-thread" }, { do: "start-runner" }] };
    // A skipped grill keeps its thread, and may keep a stopped runner.
    if (event.kind === "message") return { state, actions: [{ do: "post", text: QUEUED }] };
    if (event.kind === "ticket closed") return { state: "done", actions: [{ do: "delete-runner" }] };
    return same;
  }

  if (state === "approving") {
    const failed: GrillStep = { state: "warm", actions: [{ do: "unapprove" }, { do: "post", text: APPROVE_FAILED }, { do: "offer" }] };
    if (event.kind === "approve finished") return event.ok ? { state: "done", actions: [{ do: "delete-runner" }, { do: "promote-next" }] } : failed;
    // Its sequence never ends, and it would hold the place for good.
    if (event.kind === "orchestrator restarted") return failed;
    if (event.kind === "message") return { state, actions: [{ do: "post", text: APPROVING }] };
    // Not `ticket closed` either: the approve sequence takes the grill label off itself.
    return same;
  }

  switch (event.kind) {
    case "message":
      if (!isSkip(event.text)) return forwarded(state, forSession(event.text, event.files));
      return { state: "queued", actions: [...(state === "stopped" ? [] : [{ do: "stop-runner" } as const]), { do: "post", text: SKIPPED }, { do: "promote-next" }] };
    case "button":
      if (event.action === "keep-grilling") return forwarded(state, KEEP_GRILLING);
      // The grill stays open until its ticket is cancelled: a sync that found the ticket open and
      // labelled with no open grill would queue a new grill for it.
      if (event.action === "reject") return { state, actions: [{ do: "cancel-ticket" }] };
      return { state: "approving", actions: [...(state === "stopped" ? [{ do: "start-runner" } as const] : []), { do: "approve" }] };
    case "reject finished":
      return event.ok ? { state: "rejected", actions: [{ do: "delete-runner" }, { do: "post", text: REJECTED }, { do: "promote-next" }] } : { state, actions: [{ do: "post", text: REJECT_FAILED }, { do: "offer" }] };
    case "idle timeout":
      return state === "warm" ? { state: "stopped", actions: [{ do: "stop-runner" }] } : same;
    case "runner started":
      return state === "starting" ? { state: "warm", actions: [] } : same;
    case "runner exited":
      return { state: "stopped", actions: [] };
    case "ticket closed":
      return { state: "done", actions: [{ do: "delete-runner" }, { do: "post", text: TICKET_CLOSED }, { do: "promote-next" }] };
    case "orchestrator restarted":
      // The start goes on where it was cut off: with no thread yet, from the promotion's first action.
      return state === "starting" ? { state, actions: [...(event.thread ? [] : [{ do: "open-thread" } as const]), { do: "start-runner" }] } : same;
    case "promoted":
    case "approve finished":
      return same;
  }
}

/**
 * Whether the grill was left mid-step by an orchestrator that is gone: it has been `starting` or
 * `approving` since before this one started (`startedAt`), and only the orchestrator's server moves
 * a grill there. It is due an `orchestrator restarted`. `stateAt` is when the grill entered its
 * state, and is empty on a row older than that record.
 */
export function leftBehind(grill: { state: GrillState; stateAt: string }, startedAt: string): boolean {
  if (grill.state !== "starting" && grill.state !== "approving") return false;
  return !(Date.parse(grill.stateAt) >= Date.parse(startedAt));
}

const byQueuedAt = (a: { queuedAt: string }, b: { queuedAt: string }) => (a.queuedAt < b.queuedAt ? -1 : a.queuedAt > b.queuedAt ? 1 : 0);

/**
 * The grill to promote: the one queued longest, or null while any grill is active or being
 * approved. `queuedAt` is when the grill's ticket was filed, or when the grill was last skipped.
 */
export function nextUp<G extends { state: GrillState; queuedAt: string }>(grills: readonly G[]): G | null {
  if (grills.some((g) => holdsThePlace(g.state))) return null;
  return grills.filter((g) => g.state === "queued").sort(byQueuedAt)[0] ?? null;
}

/**
 * What Linear's open tickets labelled `oscar-factory:grill` change in the queue: the tickets to
 * queue a grill for, oldest first, and the open grills whose ticket is no longer among them, each
 * due a `ticket closed`.
 */
export function queueChanges<T extends { id: string; createdAt: string }, G extends { ticketId: string; state: GrillState }>({ tickets, grills }: { tickets: readonly T[]; grills: readonly G[] }): { enqueue: T[]; closed: G[] } {
  const open = grills.filter((g) => isOpen(g.state));
  const grilled = new Set(open.map((g) => g.ticketId));
  const labelled = new Set(tickets.map((t) => t.id));
  return {
    enqueue: tickets.filter((t) => !grilled.has(t.id)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)),
    closed: open.filter((g) => !labelled.has(g.ticketId)),
  };
}

/**
 * Whether a change Linear's webhook reports may change the queue, so it's worth asking Linear for
 * the labelled tickets (`queueChanges`): a change to a ticket that carries `oscar-factory:grill`,
 * or to one with an open grill, which may have just lost the label or been closed.
 */
export function queueMayChange(payload: { type: string; data: unknown }, hasOpenGrill: (ticketId: string) => boolean): boolean {
  if (payload.type !== "Issue") return false;
  const data = (payload.data ?? {}) as { id?: string; labels?: { name?: string }[] };
  return (data.labels ?? []).some((l) => l.name === GRILL_LABEL) || (typeof data.id === "string" && hasOpenGrill(data.id));
}

/**
 * The grill sandboxes to delete: those whose grill this orchestrator knows and has ended. Ending a
 * grill deletes its runner; this is the backstop for a delete that failed, since a grill's sandbox
 * has no TTL. A sandbox of a grill it doesn't know may be another orchestrator's, and is left.
 */
export function leftoverGrillSandboxes(sandboxes: readonly { id: string; grillId: string | undefined }[], states: Record<string, GrillState>): string[] {
  return sandboxes.filter(({ grillId }) => grillId !== undefined && states[grillId] !== undefined && !isOpen(states[grillId]!)).map(({ id }) => id);
}

/** The grills due an `idle timeout` now: warm, idle for IDLE_MINUTES, and not `busy` writing a reply. */
export function idleGrills<G extends { id: string; state: GrillState; lastActiveAt: string }>(grills: readonly G[], now: Date, busy: ReadonlySet<string>): G[] {
  const before = now.getTime() - IDLE_MINUTES * 60_000;
  return grills.filter((g) => g.state === "warm" && !busy.has(g.id) && Date.parse(g.lastActiveAt) <= before);
}

/**
 * Whether the digest should remind Oscar of the grill now: it is active, and REMINDER_DAYS have
 * passed since his last message and since the last reminder of this silence. Nothing is cancelled.
 */
export function reminderDue(grill: { state: GrillState; lastActiveAt: string; remindedAt: string | null }, now: Date): boolean {
  if (!holdsThePlace(grill.state) || grill.state === "approving") return false;
  const since = Math.max(Date.parse(grill.lastActiveAt), grill.remindedAt === null ? 0 : Date.parse(grill.remindedAt));
  return now.getTime() - since >= REMINDER_DAYS * 24 * 60 * 60_000;
}

/** The reason on a grill reminder's line in the digest. */
export const REMINDER = `No message in this grill for ${REMINDER_DAYS} days. It waits for you in its thread; "skip" there sends it to the back of the queue.`;

/** The open grills in the order Oscar gets them: the one holding the place, then the queue. */
export function inQueueOrder<G extends { state: GrillState; queuedAt: string }>(grills: readonly G[]): G[] {
  const open = grills.filter((g) => isOpen(g.state));
  return [...open.filter((g) => holdsThePlace(g.state)), ...open.filter((g) => g.state === "queued").sort(byQueuedAt)];
}

/** The grill queue for the digest, one line per open grill in Slack's mrkdwn, with its ticket: the active one first, then the queue. */
export function grillQueueLines(grills: readonly { ticketIdentifier: string; ticketTitle: string; state: GrillState; queuedAt: string; lastActiveAt: string }[], now: Date): GrillQueueLine[] {
  return inQueueOrder(grills).map((g) => {
    const where =
      g.state === "queued" ? "queued" : g.state === "approving" ? "writing the spec and tickets" : `in its thread, last message ${span(now.getTime() - Date.parse(g.lastActiveAt))} ago`;
    return { ticket: g.ticketIdentifier, line: `${[ticketLink(g.ticketIdentifier), escape(g.ticketTitle)].filter(Boolean).join(" ")} — ${where}` };
  });
}
