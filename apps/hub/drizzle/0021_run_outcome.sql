ALTER TABLE `runs` ADD COLUMN `outcome` text;
--> statement-breakpoint
CREATE TABLE `canary_results` (
	`id` text PRIMARY KEY NOT NULL,
	`canary_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`run_id` text,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`tokens` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `canary_results_id_created_idx` ON `canary_results` (`canary_id`,`created_at`);
