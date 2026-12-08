PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_grills` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`ticket_identifier` text NOT NULL,
	`ticket_title` text DEFAULT '' NOT NULL,
	`state` text NOT NULL,
	`queued_at` text NOT NULL,
	`channel` text,
	`thread_ts` text,
	`sandbox_id` text,
	`last_active_at` text NOT NULL,
	`reminded_at` text,
	`created_at` text NOT NULL,
	`ended_at` text
);
--> statement-breakpoint
INSERT INTO `__new_grills`("id", "ticket_id", "ticket_identifier", "ticket_title", "state", "queued_at", "channel", "thread_ts", "sandbox_id", "last_active_at", "reminded_at", "created_at", "ended_at") SELECT "id", "ticket_id", "ticket_identifier", '', "state", "created_at", "channel", "thread_ts", "sandbox_id", "last_active_at", NULL, "created_at", "ended_at" FROM `grills`;--> statement-breakpoint
DROP TABLE `grills`;--> statement-breakpoint
ALTER TABLE `__new_grills` RENAME TO `grills`;--> statement-breakpoint
PRAGMA foreign_keys=ON;