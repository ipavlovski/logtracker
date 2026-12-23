ALTER TABLE `entries` ADD `project` text;--> statement-breakpoint
CREATE INDEX `entries_project_idx` ON `entries` (`project`);