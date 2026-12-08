import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { NotificationKind } from "../digest.ts";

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
 * One row (id 1): whether the factory takes new runs, set by `fac start` and `fac stop`
 * (scripts/factory.ts). It survives deploys and restarts. No row means running.
 */
export const factoryState = sqliteTable("factory_state", {
  id: integer("id").primaryKey(),
  state: text("state", { enum: ["running", "stopped"] }).notNull(),
  changedAt: text("changed_at").notNull(),
  /** When pick-up-tickets last fetched tickets, for `fac status`. The column keeps its old name. */
  lastPolledAt: text("last_polled_at"),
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
