CREATE TABLE `gps_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`kind` text NOT NULL,
	`place_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`date`) REFERENCES `gps_days`(`date`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `gps_overrides_date_idx` ON `gps_overrides` (`date`);--> statement-breakpoint
ALTER TABLE `gps_places` ADD `merged_into` text;--> statement-breakpoint
ALTER TABLE `gps_trips` ADD `note` text DEFAULT '' NOT NULL;