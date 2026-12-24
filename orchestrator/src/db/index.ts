import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, max, ne, notInArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { config } from "../config.ts";
import type { Notification } from "../digest.ts";
import type { FactoryState } from "../logic.ts";
import type { PastRun } from "../transitions.ts";
import type { ColdStart } from "../grill.ts";
import type { GrillState } from "../grill-lifecycle.ts";
import { cursors, digestState, factoryState, grills, grillStarts, notifications, runs } from "./schema.ts";

fs.mkdirSync(config.dataDir, { recursive: true });
const sqlite = new Database(path.join(config.dataDir, "factory.db"));
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite);
migrate(db, { migrationsFolder: path.join(import.meta.dirname, "../../drizzle") });

export type RunRow = typeof runs.$inferSelect;
export { runs };

export function getCursor(key: string): string | null {
  return db.select().from(cursors).where(eq(cursors.key, key)).get()?.value ?? null;
}

export function setCursor(key: string, value: string): void {
  db.insert(cursors).values({ key, value }).onConflictDoUpdate({ target: cursors.key, set: { value } }).run();
}

/** A run on the ticket is queued or working. A ticket has one run at a time. */
export function ticketRunInFlight(ticketId: string): boolean {
  return (
    db.select({ id: runs.id }).from(runs)
      .where(and(eq(runs.ticketId, ticketId), inArray(runs.status, ["requested", "running"])))
      .get() !== undefined
  );
}

/** How many runs, on any ticket, are queued or working. pick-up-tickets keeps it at most `config.maxRuns`. */
export function runsInFlight(): number {
  return db.select({ n: count() }).from(runs).where(inArray(runs.status, ["requested", "running"])).get()?.n ?? 0;
}

/**
 * How many runs of the task the ticket has had, for the loop cap. A cancelled run doesn't count: it
 * was stopped before it could finish its try, by `fac stop` or by hand.
 */
export function countRuns(ticketId: string, task: string): number {
  return (
    db.select({ n: count() }).from(runs)
      .where(and(eq(runs.ticketId, ticketId), eq(runs.task, task), ne(runs.status, "cancelled")))
      .get()?.n ?? 0
  );
}

/**
 * How many runs of `task` the ticket has had since its latest run of `since` started (all of them,
 * when it has had none), for a cap that a task resets: three rounds of one task per round of another.
 * A cancelled run doesn't count, as in `countRuns`.
 */
export function countRunsSince(ticketId: string, task: string, since: string): number {
  const from = db.select({ at: max(runs.createdAt) }).from(runs).where(and(eq(runs.ticketId, ticketId), eq(runs.task, since))).get()?.at ?? "";
  return (
    db.select({ n: count() }).from(runs)
      .where(and(eq(runs.ticketId, ticketId), eq(runs.task, task), ne(runs.status, "cancelled"), gt(runs.createdAt, from)))
      .get()?.n ?? 0
  );
}

/**
 * The ticket's latest run of `task` that started after its latest run of `since` (any, when it has
 * had none of `since`), or null. A cancelled run doesn't count, as in `countRuns`.
 */
export function latestRunSince(ticketId: string, task: string, since: string): RunRow | null {
  const from = db.select({ at: max(runs.createdAt) }).from(runs).where(and(eq(runs.ticketId, ticketId), eq(runs.task, since))).get()?.at ?? "";
  return (
    db.select().from(runs)
      .where(and(eq(runs.ticketId, ticketId), eq(runs.task, task), ne(runs.status, "cancelled"), gt(runs.createdAt, from)))
      .orderBy(desc(runs.createdAt))
      .get() ?? null
  );
}

/** How many runs of `task` the ticket has had that started after `since` (an ISO time). A cancelled run doesn't count, as in `countRuns`. */
export function countRunsAfter(ticketId: string, task: string, since: string): number {
  return (
    db.select({ n: count() }).from(runs)
      .where(and(eq(runs.ticketId, ticketId), eq(runs.task, task), ne(runs.status, "cancelled"), gt(runs.createdAt, since)))
      .get()?.n ?? 0
  );
}

/**
 * Whether the ticket's latest run of `task` that handed it to `next` hit its time limit: Claude
 * never exited, so `claudeExitCode` stayed null. A run that handed off got as far as Claude, so a
 * null there is a timeout, not a run that stopped before any runner. False when there's no such run.
 */
export function handOffTimedOut(ticketId: string, task: string, next: string): boolean {
  const last = db.select({ exit: runs.claudeExitCode }).from(runs)
    .where(and(eq(runs.ticketId, ticketId), eq(runs.task, task), eq(runs.next, next)))
    .orderBy(desc(runs.createdAt))
    .get();
  return last !== undefined && last.exit === null;
}

/** The ticket's runs, oldest first, as `handedOffBy` (transitions.ts) reads them. */
export function ticketRuns(ticketId: string): PastRun[] {
  return db.select({ task: runs.task, status: runs.status, next: runs.next }).from(runs)
    .where(eq(runs.ticketId, ticketId))
    .orderBy(asc(runs.createdAt))
    .all();
}

/** When the ticket's latest finished run, other than this one, finished; null if none has. */
export function lastFinishedAt(ticketId: string, exceptRunId: string): string | null {
  return (
    db.select({ at: max(runs.finishedAt) }).from(runs)
      .where(and(eq(runs.ticketId, ticketId), ne(runs.id, exceptRunId), isNotNull(runs.finishedAt)))
      .get()?.at ?? null
  );
}

/** The task a run is of, as recorded when pick-up-tickets started it. */
export function runTask(id: string): string {
  const row = db.select({ task: runs.task }).from(runs).where(eq(runs.id, id)).get();
  if (!row) throw new Error(`No run ${id}`);
  return row.task;
}

/** A new run in `requested`, before its event is sent. Returns its id. */
export function recordRun(args: { ticketId: string; ticketIdentifier: string; task: string; trigger: string }): string {
  const id = randomUUID();
  db.insert(runs)
    .values({ id, ...args, status: "requested", createdAt: new Date().toISOString() })
    .run();
  return id;
}

/**
 * Marks a run finished unless it already is: a backstop for a run that died before recording its
 * end. Returns whether the run was still open.
 */
export function closeIfOpen(id: string, status: "failed" | "cancelled"): boolean {
  const res = db.update(runs)
    .set({ status, finishedAt: new Date().toISOString() })
    .where(and(eq(runs.id, id), inArray(runs.status, ["requested", "running"])))
    .run();
  return res.changes > 0;
}

/** The run's status now, or null for a run this orchestrator doesn't know. */
export function runStatus(id: string): RunRow["status"] | null {
  return db.select({ status: runs.status }).from(runs).where(eq(runs.id, id)).get()?.status ?? null;
}

/** Records that Inngest just called the run's function; only a run in flight. See `runs.lastSeenAt`. */
export function heartbeat(id: string): void {
  db.update(runs)
    .set({ lastSeenAt: new Date().toISOString() })
    .where(and(eq(runs.id, id), inArray(runs.status, ["requested", "running"])))
    .run();
}

/** Records the step a run in flight just started, for `fac status`. */
export function recordStep(id: string, step: string): void {
  db.update(runs)
    .set({ currentStep: step })
    .where(and(eq(runs.id, id), inArray(runs.status, ["requested", "running"])))
    .run();
}

/** The last `n` finished runs, newest first. */
export function runsFinished(n: number): RunRow[] {
  return db.select().from(runs).where(isNotNull(runs.finishedAt)).orderBy(desc(runs.finishedAt)).limit(n).all();
}

/** Whether the factory takes new runs, and when pick-up-tickets last fetched tickets. No row means running. */
export function getFactoryState(): { state: FactoryState; lastPolledAt: string | null } {
  const row = db.select().from(factoryState).where(eq(factoryState.id, 1)).get();
  return { state: row?.state ?? "running", lastPolledAt: row?.lastPolledAt ?? null };
}

export function setFactoryState(state: FactoryState): void {
  const changedAt = new Date().toISOString();
  db.insert(factoryState).values({ id: 1, state, changedAt })
    .onConflictDoUpdate({ target: factoryState.id, set: { state, changedAt } }).run();
}

export function recordPoll(): void {
  const lastPolledAt = new Date().toISOString();
  db.insert(factoryState).values({ id: 1, state: "running", changedAt: lastPolledAt, lastPolledAt })
    .onConflictDoUpdate({ target: factoryState.id, set: { lastPolledAt } }).run();
}

/** Whether candidates are built without asking Oscar first (`fac auto-refactor`). No row means on. */
export function getAutoRefactor(): boolean {
  return db.select().from(factoryState).where(eq(factoryState.id, 1)).get()?.autoRefactor ?? true;
}

export function setAutoRefactor(autoRefactor: boolean): void {
  db.insert(factoryState).values({ id: 1, state: "running", changedAt: new Date().toISOString(), autoRefactor })
    .onConflictDoUpdate({ target: factoryState.id, set: { autoRefactor } }).run();
}

/** Every run queued or working, for sweep-runs to judge. */
export function runsOpen(): RunRow[] {
  return db.select().from(runs).where(inArray(runs.status, ["requested", "running"])).all();
}

/** The runs with these ids that this orchestrator knows, with their status. */
export function runStatuses(ids: string[]): Record<string, RunRow["status"]> {
  if (ids.length === 0) return {};
  const rows = db.select({ id: runs.id, status: runs.status }).from(runs).where(inArray(runs.id, ids)).all();
  return Object.fromEntries(rows.map((r) => [r.id, r.status]));
}

export function updateRun(id: string, set: Partial<RunRow>): void {
  db.update(runs).set(set).where(eq(runs.id, id)).run();
}

/** Records something waiting on Oscar, for the next digest (src/digest.ts). */
export function recordNotification(args: Pick<Notification, "kind" | "ticket" | "task" | "prUrls" | "reason">): void {
  const { ticket, ...rest } = args;
  db.insert(notifications)
    .values({ id: randomUUID(), ticketIdentifier: ticket, ...rest, createdAt: new Date().toISOString() })
    .run();
}

/**
 * Records that a run ended waiting on Oscar, with the ticket's PR links: the run's own, or, when it
 * opened none, those of the ticket's latest run that did.
 */
export function recordRunNotification(runId: string, kind: Notification["kind"], reason: string): void {
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) throw new Error(`No run ${runId}`);
  const earlier = () =>
    db.select({ prUrls: runs.prUrls }).from(runs)
      .where(and(eq(runs.ticketId, run.ticketId), isNotNull(runs.prUrls)))
      .orderBy(desc(runs.createdAt))
      .all()
      .find((r) => r.prUrls?.length)?.prUrls;
  const prUrls = run.prUrls?.length ? run.prUrls : (earlier() ?? []);
  recordNotification({ kind, ticket: run.ticketIdentifier, task: run.task, prUrls, reason });
}

/** The notifications no digest has carried yet, oldest first. */
export function unsentNotifications(): Notification[] {
  return db.select().from(notifications).where(isNull(notifications.sentAt)).orderBy(asc(notifications.createdAt)).all()
    .map(({ ticketIdentifier, sentAt: _, ...n }) => ({ ...n, ticket: ticketIdentifier }));
}

/** Marks the notifications a digest carried as sent. */
export function markNotificationsSent(ids: string[]): void {
  if (ids.length === 0) return;
  db.update(notifications).set({ sentAt: new Date().toISOString() }).where(inArray(notifications.id, ids)).run();
}

/** The tickets of the grill queue the last digest showed, in queue order. None when no digest has shown one. */
export function grillQueueShown(): string[] {
  return db.select().from(digestState).where(eq(digestState.id, 1)).get()?.grillQueue ?? [];
}

/** Records the grill queue a digest showed, once it is posted. */
export function recordGrillQueueShown(tickets: string[]): void {
  const sentAt = new Date().toISOString();
  db.insert(digestState).values({ id: 1, grillQueue: tickets, sentAt })
    .onConflictDoUpdate({ target: digestState.id, set: { grillQueue: tickets, sentAt } }).run();
}

export type GrillRow = typeof grills.$inferSelect;
export type GrillStartRow = typeof grillStarts.$inferSelect;

/** The states of a grill that has ended. */
const ENDED: GrillState[] = ["done", "rejected"];
/** The states of the one grill that holds the place: active, or being approved. */
const HOLDING: GrillState[] = ["starting", "warm", "stopped", "approving"];

/**
 * When this process started: a grill `starting` or `approving` since before then was left by an
 * orchestrator that is gone (`leftBehind`, grill-lifecycle.ts). Read before any grill is moved.
 */
export const PROCESS_STARTED_AT = new Date().toISOString();

/** A new grill, queued: no thread and no runner yet. `queuedAt` is when its ticket was filed. Returns its row. */
export function recordGrill(args: { ticketId: string; ticketIdentifier: string; ticketTitle: string; queuedAt: string }): GrillRow {
  const now = new Date().toISOString();
  const row: GrillRow = { id: randomUUID(), ...args, state: "queued", stateAt: now, channel: null, threadTs: null, sandboxId: null, lastActiveAt: now, remindedAt: null, createdAt: now, endedAt: null };
  db.insert(grills).values(row).run();
  return row;
}

export function getGrill(id: string): GrillRow | null {
  return db.select().from(grills).where(eq(grills.id, id)).get() ?? null;
}

/** Every grill that hasn't ended, queued ones included, oldest first. */
export function openGrills(): GrillRow[] {
  return db.select().from(grills).where(notInArray(grills.state, ENDED)).orderBy(asc(grills.createdAt)).all();
}

/** The open grill held in this Slack thread, or null. A skipped grill, queued again, still holds its thread. */
export function openGrillInThread(channel: string, threadTs: string): GrillRow | null {
  return db.select().from(grills).where(and(eq(grills.channel, channel), eq(grills.threadTs, threadTs), notInArray(grills.state, ENDED))).get() ?? null;
}

/** The open grill about this ticket, by the ticket's identifier (`REC-12`), or null. */
export function openGrillForTicket(ticketIdentifier: string): GrillRow | null {
  return db.select().from(grills).where(and(eq(grills.ticketIdentifier, ticketIdentifier), notInArray(grills.state, ENDED))).get() ?? null;
}

/** Whether the ticket, by its Linear id, has an open grill. */
export function hasOpenGrill(ticketId: string): boolean {
  return db.select({ id: grills.id }).from(grills).where(and(eq(grills.ticketId, ticketId), notInArray(grills.state, ENDED))).get() !== undefined;
}

/**
 * How many grills have a runner up: warm, starting, or being approved. They count against the cap
 * on runs in flight (grill.ts, `runSlots`).
 */
export function warmGrills(): number {
  return db.select({ n: count() }).from(grills).where(inArray(grills.state, ["warm", "starting", "approving"])).get()?.n ?? 0;
}

/** Sets a grill's columns. Setting its state, even to the one it's in, dates it: whoever sets it is at that step now. */
export function updateGrill(id: string, set: Partial<Pick<GrillRow, "state" | "channel" | "threadTs" | "sandboxId" | "lastActiveAt" | "remindedAt">>): void {
  db.update(grills).set({ ...set, ...(set.state ? { stateAt: new Date().toISOString() } : {}) }).where(eq(grills.id, id)).run();
}

/**
 * Moves a grill from one state to another, and says whether it did: false when the grill wasn't in
 * `from`, because the other process (the server, or a `fac` command) moved it first. A grill moved
 * to `queued` goes to the back of the queue, one moved to an end is dated, and so is any change of state.
 */
export function moveGrill(id: string, from: GrillState, to: GrillState): boolean {
  const now = new Date().toISOString();
  const set = { state: to, ...(to === from ? {} : { stateAt: now }), ...(to === "queued" ? { queuedAt: now } : {}), ...(ENDED.includes(to) ? { endedAt: now } : {}) };
  return db.update(grills).set(set).where(and(eq(grills.id, id), eq(grills.state, from))).run().changes > 0;
}

/**
 * Promotes a queued grill to `starting`, unless another grill holds the place or this one is no
 * longer queued: one grill at a time, even when two processes promote at once. Its silence counts
 * from now. Says whether it did.
 */
export function promoteGrill(id: string): boolean {
  return db.transaction((tx) => {
    if (tx.select({ id: grills.id }).from(grills).where(inArray(grills.state, HOLDING)).get()) return false;
    const now = new Date().toISOString();
    return tx.update(grills).set({ state: "starting", stateAt: now, lastActiveAt: now }).where(and(eq(grills.id, id), eq(grills.state, "queued"))).run().changes > 0;
  }, { behavior: "immediate" });
}

/** The state of each grill this orchestrator knows among these ids. */
export function grillStates(ids: string[]): Record<string, GrillState> {
  if (ids.length === 0) return {};
  return Object.fromEntries(db.select({ id: grills.id, state: grills.state }).from(grills).where(inArray(grills.id, ids)).all().map((g) => [g.id, g.state]));
}

/** Records that Oscar wrote, or a reply ended: the grill's idle time counts from now. */
export function touchGrill(id: string): void {
  db.update(grills).set({ lastActiveAt: new Date().toISOString() }).where(eq(grills.id, id)).run();
}

/** Records one start of a grill's runner. Returns the row's id. */
export function recordGrillStart(args: { grillId: string; kind: GrillStartRow["kind"]; snapshot: string | null; startedAt: string; uptimeMs: number } & ColdStart): string {
  const id = randomUUID();
  db.insert(grillStarts).values({ id, ...args }).run();
  return id;
}

/** The grill's latest start, or null when its runner never started. */
export function lastGrillStart(grillId: string): GrillStartRow | null {
  return db.select().from(grillStarts).where(eq(grillStarts.grillId, grillId)).orderBy(desc(grillStarts.startedAt)).limit(1).get() ?? null;
}

export function recordStackSeconds(startId: string, stackSeconds: number): void {
  db.update(grillStarts).set({ stackSeconds }).where(eq(grillStarts.id, startId)).run();
}

/** The last `n` starts of any grill's runner, oldest first, each with its grill's ticket. */
export function grillStartsRecent(n: number): (GrillStartRow & { ticketIdentifier: string })[] {
  const rows = db.select().from(grillStarts).orderBy(desc(grillStarts.startedAt)).limit(n).all();
  const tickets = new Map(db.select({ id: grills.id, ticketIdentifier: grills.ticketIdentifier }).from(grills).all().map((g) => [g.id, g.ticketIdentifier]));
  return rows.reverse().map((r) => ({ ...r, ticketIdentifier: tickets.get(r.grillId) ?? "?" }));
}
