ALTER TABLE `events` ADD `every` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `remind_min` integer;--> statement-breakpoint
ALTER TABLE `events` ADD `uid` text;--> statement-breakpoint
CREATE UNIQUE INDEX `events_uid_idx` ON `events` (`uid`);