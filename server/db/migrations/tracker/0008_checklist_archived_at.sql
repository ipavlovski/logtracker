ALTER TABLE `checklists` ADD `archived_at` integer;--> statement-breakpoint
-- Lists archived before this: as of their last change, so the days before it show them again.
UPDATE `checklists` SET `archived_at` = `updated_at` WHERE `archived` = 1;
