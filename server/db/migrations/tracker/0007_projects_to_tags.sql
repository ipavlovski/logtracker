DROP TABLE `activity_projects`;--> statement-breakpoint
DROP TABLE `projects`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_ai_chats` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`model` text,
	`title` text NOT NULL,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`turns` integer NOT NULL,
	`prompt_times` text NOT NULL,
	`prompts` text,
	`app_url` text,
	`source_stamp` text,
	`imported_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_ai_chats`("id", "source", "external_id", "model", "title", "started_at", "updated_at", "turns", "prompt_times", "prompts", "app_url", "source_stamp", "imported_at") SELECT "id", "source", "external_id", "model", "title", "started_at", "updated_at", "turns", "prompt_times", "prompts", "app_url", "source_stamp", "imported_at" FROM `ai_chats`;--> statement-breakpoint
DROP TABLE `ai_chats`;--> statement-breakpoint
ALTER TABLE `__new_ai_chats` RENAME TO `ai_chats`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `ai_chats_started_idx` ON `ai_chats` (`started_at`);--> statement-breakpoint
CREATE TABLE `__new_checklists` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`position` real NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text,
	`weekdays` integer DEFAULT 127 NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_checklists`("id", "title", "position", "start_date", "end_date", "weekdays", "archived", "created_at", "updated_at") SELECT "id", "title", "position", "start_date", "end_date", "weekdays", "archived", "created_at", "updated_at" FROM `checklists`;--> statement-breakpoint
DROP TABLE `checklists`;--> statement-breakpoint
ALTER TABLE `__new_checklists` RENAME TO `checklists`;--> statement-breakpoint
CREATE TABLE `__new_events` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`all_day` integer DEFAULT false NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`recurrence` text DEFAULT 'none' NOT NULL,
	`until` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_events`("id", "title", "start_at", "end_at", "all_day", "location", "notes", "recurrence", "until", "created_at", "updated_at") SELECT "id", "title", "start_at", "end_at", "all_day", "location", "notes", "recurrence", "until", "created_at", "updated_at" FROM `events`;--> statement-breakpoint
DROP TABLE `events`;--> statement-breakpoint
ALTER TABLE `__new_events` RENAME TO `events`;--> statement-breakpoint
CREATE INDEX `events_start_idx` ON `events` (`start_at`);--> statement-breakpoint
CREATE TABLE `__new_gps_trips` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`date`) REFERENCES `gps_days`(`date`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_gps_trips`("id", "date", "start_at", "end_at", "created_at") SELECT "id", "date", "start_at", "end_at", "created_at" FROM `gps_trips`;--> statement-breakpoint
DROP TABLE `gps_trips`;--> statement-breakpoint
ALTER TABLE `__new_gps_trips` RENAME TO `gps_trips`;--> statement-breakpoint
CREATE INDEX `gps_trips_date_idx` ON `gps_trips` (`date`);--> statement-breakpoint
CREATE TABLE `__new_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`channel` text NOT NULL,
	`direction` text NOT NULL,
	`counterpart` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`snippet` text DEFAULT '' NOT NULL,
	`at` integer NOT NULL,
	`duration_s` integer,
	`import_hash` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_messages`("id", "channel", "direction", "counterpart", "subject", "snippet", "at", "duration_s", "import_hash") SELECT "id", "channel", "direction", "counterpart", "subject", "snippet", "at", "duration_s", "import_hash" FROM `messages`;--> statement-breakpoint
DROP TABLE `messages`;--> statement-breakpoint
ALTER TABLE `__new_messages` RENAME TO `messages`;--> statement-breakpoint
CREATE INDEX `messages_at_idx` ON `messages` (`at`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_import_idx` ON `messages` (`import_hash`);--> statement-breakpoint
CREATE TABLE `__new_progress_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_progress_notes`("id", "date", "text", "created_at") SELECT "id", "date", "text", "created_at" FROM `progress_notes`;--> statement-breakpoint
DROP TABLE `progress_notes`;--> statement-breakpoint
ALTER TABLE `__new_progress_notes` RENAME TO `progress_notes`;--> statement-breakpoint
CREATE INDEX `progress_notes_date_idx` ON `progress_notes` (`date`);--> statement-breakpoint
CREATE TABLE `__new_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`done_at` integer,
	`position` real NOT NULL,
	`due` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_tasks`("id", "text", "done_at", "position", "due", "created_at", "updated_at") SELECT "id", "text", "done_at", "position", "due", "created_at", "updated_at" FROM `tasks`;--> statement-breakpoint
DROP TABLE `tasks`;--> statement-breakpoint
ALTER TABLE `__new_tasks` RENAME TO `tasks`;--> statement-breakpoint
CREATE INDEX `tasks_position_idx` ON `tasks` (`position`);--> statement-breakpoint
CREATE INDEX `tasks_done_idx` ON `tasks` (`done_at`);--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`payee` text DEFAULT '' NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`source` text NOT NULL,
	`import_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "account_id", "date", "amount", "payee", "category", "notes", "source", "import_hash", "created_at") SELECT "id", "account_id", "date", "amount", "payee", "category", "notes", "source", "import_hash", "created_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
CREATE INDEX `transactions_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_import_idx` ON `transactions` (`import_hash`);--> statement-breakpoint
CREATE TABLE `__new_web_visits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile` text NOT NULL,
	`chrome_visit_id` integer NOT NULL,
	`at` integer NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_web_visits`("id", "profile", "chrome_visit_id", "at", "title", "url") SELECT "id", "profile", "chrome_visit_id", "at", "title", "url" FROM `web_visits`;--> statement-breakpoint
DROP TABLE `web_visits`;--> statement-breakpoint
ALTER TABLE `__new_web_visits` RENAME TO `web_visits`;--> statement-breakpoint
CREATE UNIQUE INDEX `web_visits_source_idx` ON `web_visits` (`profile`,`chrome_visit_id`);--> statement-breakpoint
CREATE INDEX `web_visits_at_idx` ON `web_visits` (`at`);--> statement-breakpoint
CREATE TABLE `__new_yt_watches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`video_id` text NOT NULL,
	`title` text NOT NULL,
	`channel` text,
	`source` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_yt_watches`("id", "at", "video_id", "title", "channel", "source") SELECT "id", "at", "video_id", "title", "channel", "source" FROM `yt_watches`;--> statement-breakpoint
DROP TABLE `yt_watches`;--> statement-breakpoint
ALTER TABLE `__new_yt_watches` RENAME TO `yt_watches`;--> statement-breakpoint
CREATE UNIQUE INDEX `yt_watches_video_at_idx` ON `yt_watches` (`video_id`,`at`);--> statement-breakpoint
CREATE INDEX `yt_watches_at_idx` ON `yt_watches` (`at`);