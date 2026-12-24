CREATE TABLE `booth_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`booth_id` text NOT NULL,
	`upload_id` text NOT NULL,
	`name` text NOT NULL,
	`ext` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `booth_assets_booth_idx` ON `booth_assets` (`booth_id`);
--> statement-breakpoint
CREATE TABLE `booth_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`booth_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`level` text NOT NULL,
	`area` text NOT NULL,
	`message` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`count` integer DEFAULT 1 NOT NULL,
	`app_version` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`first_at` text NOT NULL,
	`last_at` text NOT NULL,
	`resolved_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booth_logs_booth_entry_uq` ON `booth_logs` (`booth_id`,`entry_id`);
--> statement-breakpoint
CREATE INDEX `booth_logs_booth_last_idx` ON `booth_logs` (`booth_id`,`last_at`);
