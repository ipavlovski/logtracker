DROP INDEX `tags_path_unique`;--> statement-breakpoint
ALTER TABLE `tags` ADD `kind` text DEFAULT 'category' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `tags_kind_path_unique` ON `tags` (`kind`,`path`);