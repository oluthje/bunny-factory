CREATE TABLE `grill_starts` (
	`id` text PRIMARY KEY NOT NULL,
	`grill_id` text NOT NULL,
	`kind` text NOT NULL,
	`snapshot` text,
	`started_at` text NOT NULL,
	`runner_seconds` real NOT NULL,
	`set_up_seconds` real NOT NULL,
	`server_seconds` real NOT NULL,
	`ready_seconds` real NOT NULL,
	`uptime_ms` integer NOT NULL,
	`stack_seconds` real
);
--> statement-breakpoint
CREATE TABLE `grills` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`ticket_identifier` text NOT NULL,
	`state` text NOT NULL,
	`channel` text NOT NULL,
	`thread_ts` text NOT NULL,
	`sandbox_id` text,
	`last_active_at` text NOT NULL,
	`created_at` text NOT NULL,
	`ended_at` text
);
