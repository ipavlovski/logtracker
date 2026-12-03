-- The AI sources take ai-lib's names (packages/ai-sources): claude → claude-chat, gemini → gemini-chat,
-- antigravity → gemini-code. A chat's id is `source:externalId`, so it changes with them.
UPDATE `ai_chats` SET `source` = 'claude-chat', `id` = 'claude-chat:' || `external_id` WHERE `source` = 'claude';
--> statement-breakpoint
UPDATE `ai_chats` SET `source` = 'gemini-chat', `id` = 'gemini-chat:' || `external_id` WHERE `source` = 'gemini';
--> statement-breakpoint
UPDATE `ai_chats` SET `source` = 'gemini-code', `id` = 'gemini-code:' || `external_id` WHERE `source` = 'antigravity';
