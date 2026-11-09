CREATE TABLE `tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_path_unique` ON `tags` (`path`);--> statement-breakpoint
CREATE TABLE `video_tags` (
	`video_id` text NOT NULL,
	`tag_id` integer NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`video_id`, `tag_id`),
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_tags_tag_idx` ON `video_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `images` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`section` text DEFAULT 'notes' NOT NULL,
	`file` text NOT NULL,
	`mime` text NOT NULL,
	`position` real NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `images_video_idx` ON `images` (`video_id`,`position`);--> statement-breakpoint
CREATE TABLE `playlists` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`channel` text,
	`created_at` integer NOT NULL,
	`last_import_at` integer,
	`last_import_count` integer,
	`last_error` text
);
--> statement-breakpoint
CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`channel` text DEFAULT '' NOT NULL,
	`channel_url` text,
	`channel_avatar` text,
	`channel_id` text,
	`duration` text,
	`views` text,
	`published` text,
	`published_at` integer,
	`added_at` integer NOT NULL,
	`added_date` text NOT NULL,
	`imported_at` integer DEFAULT 0 NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`active_image_id` text,
	`comments` text DEFAULT '' NOT NULL,
	`comments_active_image_id` text,
	`thumb` text,
	`thumb_small` text,
	`thumb_size` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `videos_added_idx` ON `videos` (`added_date`,`added_at`);