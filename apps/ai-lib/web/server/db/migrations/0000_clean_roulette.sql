CREATE TABLE `chats` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`title` text NOT NULL,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`turns` integer NOT NULL,
	`messages` text NOT NULL,
	`meta` text NOT NULL,
	`source_stamp` text,
	`imported_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chats_started_idx` ON `chats` (`started_at`);--> statement-breakpoint
CREATE INDEX `chats_source_idx` ON `chats` (`source`,`started_at`);