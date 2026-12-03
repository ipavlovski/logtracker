-- Claude Code sessions open in Claude Desktop (its Code tab), not VS Code; Antigravity chats open Antigravity.
UPDATE `ai_chats` SET `app_url` = 'claude://resume?session=' || `external_id`
  WHERE `source` = 'claude-code' AND (`app_url` IS NULL OR `app_url` NOT LIKE 'claude://code/continue%');--> statement-breakpoint
UPDATE `ai_chats` SET `app_url` = 'antigravity://open' WHERE `source` = 'antigravity';
