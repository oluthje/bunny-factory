import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { NotificationKind } from "../digest.ts";
import type { GrillState } from "../grill-lifecycle.ts";

/** One row per run, kept forever. Artifacts live in `<dataDir>/runs/<id>/`. */
export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  ticketId: text("ticket_id").notNull(),
  ticketIdentifier: text("ticket_identifier").notNull(),
  trigger: text("trigger").notNull(),
  /** The task from the ticket's `oscar-factory:<task>` label. */
  task: text("task").notNull().default("implement"),
  status: text("status", {
    enum: ["requested", "running", "succeeded", "no_changes", "failed", "timed_out", "cancelled"],
  }).notNull(),
  snapshot: text("snapshot"),
  sandboxId: text("sandbox_id"),
  branch: text("branch"),
  catchUpSeconds: integer("catch_up_seconds"),
  claudeExitCode: integer("claude_exit_code"),
  prUrls: text("pr_urls", { mode: "json" }).$type<string[]>(),
  /** A review run's verdict, read from its fixed headings. Null for other tasks, or a review with none. */
  reviewVerdict: text("review_verdict", { mode: "json" }).$type<Record<string, string>>(),
  error: text("error"),
  /**
   * What the run handed the ticket to, as the labels saw it (`nextTask`): a task, `human`,
   * `human-review` or `done`. Null for a run still in flight, one sweep-runs closed, or one older than the column.
   */
  next: text("next"),
  createdAt: text("created_at").notNull(),
  /**
   * The last time Inngest called the run's function: every step and every wake from a sleep. A run
   * in flight whose heartbeat goes quiet has been lost by Inngest, and sweep-runs closes it.
   */
  lastSeenAt: text("last_seen_at"),
  /** The id of the last step the run started, for `fac status`. Sleeps don't change it. */
  currentStep: text("current_step"),
  finishedAt: text("finished_at"),
});

/** Poll cursors, e.g. `linear.updatedAt`. */
export const cursors = sqliteTable("cursors", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * One row (id 1): whether the factory takes new runs, set by `fac start` and `fac stop`, and whether
 * candidates are built without asking Oscar, set by `fac auto-refactor` (scripts/factory.ts). It
 * survives deploys and restarts. No row means running, with auto-refactor on.
 */
export const factoryState = sqliteTable("factory_state", {
  id: integer("id").primaryKey(),
  state: text("state", { enum: ["running", "stopped"] }).notNull(),
  changedAt: text("changed_at").notNull(),
  /** When pick-up-tickets last fetched tickets, for `fac status`. The column keeps its old name. */
  lastPolledAt: text("last_polled_at"),
  /** On, a refactor-scan run's candidates go straight to implement; off, to explore, which asks Oscar on the ticket. */
  autoRefactor: integer("auto_refactor", { mode: "boolean" }).notNull().default(true),
});

/**
 * One row per thing waiting on Oscar, for the digest (src/digest.ts): recorded when a run ends
 * waiting on him and when a bulk branch's PR into main is ready, and marked sent by the digest that
 * carried it. Kept forever.
 */
export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  kind: text("kind").$type<NotificationKind>().notNull(),
  ticketIdentifier: text("ticket_identifier").notNull(),
  /** The task of the run that recorded it; null when no run did. */
  task: text("task"),
  prUrls: text("pr_urls", { mode: "json" }).$type<string[]>().notNull(),
  /** Why it waits on Oscar, as the factory wrote it on the ticket. */
  reason: text("reason").notNull(),
  createdAt: text("created_at").notNull(),
  /** When a digest carried it; null until then. */
  sentAt: text("sent_at"),
});

/**
 * One row (id 1): what the last digest that was sent showed besides its notifications, so the next
 * can tell what is new (src/digest.ts). No row means no digest has been sent since the table came.
 */
export const digestState = sqliteTable("digest_state", {
  id: integer("id").primaryKey(),
  /** The tickets of the grill queue that digest showed, in queue order. Empty when it showed none. */
  grillQueue: text("grill_queue", { mode: "json" }).$type<string[]>().notNull(),
  sentAt: text("sent_at").notNull(),
});

/**
 * One row per grill: the ticket it's about, where it is in its lifecycle (src/grill-lifecycle.ts),
 * the Slack thread it's held in and its runner. Kept forever; an ended grill's runner is deleted.
 */
export const grills = sqliteTable("grills", {
  id: text("id").primaryKey(),
  ticketId: text("ticket_id").notNull(),
  ticketIdentifier: text("ticket_identifier").notNull(),
  /** The ticket's title when the grill was queued, for the digest. */
  ticketTitle: text("ticket_title").notNull().default(""),
  state: text("state").$type<GrillState>().notNull(),
  /**
   * When the grill entered its state, or when an orchestrator last took over the step it was left
   * in: a grill mid-step since before the orchestrator started was left by one that is gone
   * (`leftBehind`, src/grill-lifecycle.ts). Empty on a row older than this column.
   */
  stateAt: text("state_at").notNull().default(""),
  /** Its place in the queue, oldest first: when its ticket was filed, or when the grill was last skipped. */
  queuedAt: text("queued_at").notNull(),
  /** The DM channel and the thread's first message: together they name the thread. Null until the grill is first promoted. */
  channel: text("channel"),
  threadTs: text("thread_ts"),
  /** The runner's Daytona sandbox; null until the first start creates it. */
  sandboxId: text("sandbox_id"),
  /** Oscar's last message or the end of the last reply, whichever is later: idle time counts from it. */
  lastActiveAt: text("last_active_at").notNull(),
  /** When the digest last reminded Oscar of the grill's silence; null when it never has. */
  remindedAt: text("reminded_at"),
  createdAt: text("created_at").notNull(),
  endedAt: text("ended_at"),
});

/**
 * One row per start of a grill's runner, with what it took (`ColdStart`, src/grill.ts): the
 * cold-start numbers in docs/services.md come from here. Kept forever.
 */
export const grillStarts = sqliteTable("grill_starts", {
  id: text("id").primaryKey(),
  grillId: text("grill_id").notNull(),
  /** `create`: the runner's first start, from the snapshot. `start`: a stopped runner started again. */
  kind: text("kind", { enum: ["create", "start"] }).notNull(),
  snapshot: text("snapshot"),
  startedAt: text("started_at").notNull(),
  runnerSeconds: real("runner_seconds").notNull(),
  setUpSeconds: real("set_up_seconds").notNull(),
  serverSeconds: real("server_seconds").notNull(),
  /** Runner start to the agent server answering. */
  readySeconds: real("ready_seconds").notNull(),
  /** How long the server had been up when it first answered, for `stackSeconds`. */
  uptimeMs: integer("uptime_ms").notNull(),
  /** Runner start to the stack being ready; null until it is, or when the runner stopped first. */
  stackSeconds: real("stack_seconds"),
});
