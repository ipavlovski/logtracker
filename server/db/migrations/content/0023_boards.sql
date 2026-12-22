CREATE TABLE `board_images` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`file` text NOT NULL,
	`mime` text NOT NULL,
	`width` integer,
	`height` integer,
	`thumb` text,
	`source_image_id` text,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`w` real NOT NULL,
	`rotation` real DEFAULT 0 NOT NULL,
	`z` integer DEFAULT 0 NOT NULL,
	`flip_x` integer DEFAULT false NOT NULL,
	`flip_y` integer DEFAULT false NOT NULL,
	`locked` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `board_images_board_idx` ON `board_images` (`board_id`);--> statement-breakpoint
CREATE TABLE `boards` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`position` real NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
