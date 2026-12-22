CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`at` integer NOT NULL,
	`added` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `events` ADD `batch_id` text;--> statement-breakpoint
CREATE INDEX `events_batch_idx` ON `events` (`batch_id`);--> statement-breakpoint
ALTER TABLE `messages` ADD `batch_id` text;--> statement-breakpoint
CREATE INDEX `messages_batch_idx` ON `messages` (`batch_id`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `batch_id` text;--> statement-breakpoint
CREATE INDEX `transactions_batch_idx` ON `transactions` (`batch_id`);--> statement-breakpoint
ALTER TABLE `yt_watches` ADD `batch_id` text;--> statement-breakpoint
CREATE INDEX `yt_watches_batch_idx` ON `yt_watches` (`batch_id`);