CREATE TABLE `item_categories` (
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`category` text NOT NULL,
	PRIMARY KEY(`kind`, `item_id`),
	FOREIGN KEY (`category`) REFERENCES `categories`(`name`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `item_categories_category_idx` ON `item_categories` (`category`);--> statement-breakpoint
CREATE TABLE `item_tags` (
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`tag_id` integer NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`kind`, `item_id`, `tag_id`),
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `item_tags_tag_idx` ON `item_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `tag_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`field` text NOT NULL,
	`pattern` text NOT NULL,
	`tag_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `categories` ADD `color` text;--> statement-breakpoint
ALTER TABLE `tags` ADD `color` text;--> statement-breakpoint
ALTER TABLE `tags` ADD `archived` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `tags` ADD `pinned` integer DEFAULT false NOT NULL;