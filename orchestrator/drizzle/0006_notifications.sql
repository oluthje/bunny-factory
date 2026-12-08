CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`ticket_identifier` text NOT NULL,
	`task` text,
	`pr_urls` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	`sent_at` text
);
