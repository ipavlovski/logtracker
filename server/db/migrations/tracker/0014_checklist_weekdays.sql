CREATE TABLE `checklist_weekdays` (
	`checklist_id` text NOT NULL,
	`from_date` text NOT NULL,
	`weekdays` integer NOT NULL,
	PRIMARY KEY(`checklist_id`, `from_date`),
	FOREIGN KEY (`checklist_id`) REFERENCES `checklists`(`id`) ON UPDATE no action ON DELETE cascade
);
