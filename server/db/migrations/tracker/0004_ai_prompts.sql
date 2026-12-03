ALTER TABLE `ai_chats` ADD `prompts` text;--> statement-breakpoint
ALTER TABLE `ai_chats` ADD `app_url` text;--> statement-breakpoint
-- Read every chat again on the next scan, for its prompts and app link.
UPDATE `ai_chats` SET `source_stamp` = NULL;
