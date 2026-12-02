CREATE TABLE `task_media` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`file` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_media_task_idx` ON `task_media` (`task_id`);