ALTER TABLE `scheduled_payments` ADD `anchor_day` integer;--> statement-breakpoint
UPDATE `scheduled_payments` SET `anchor_day` = CAST(substr(`next_due`, 9, 2) AS INTEGER) WHERE `cadence` <> 'weekly';
