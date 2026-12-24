CREATE TABLE `booths` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`workspace_id` text DEFAULT 'owner' NOT NULL,
	`settings` text,
	`rev` integer DEFAULT 0 NOT NULL,
	`settings_changed_ms` integer DEFAULT 0 NOT NULL,
	`status` text,
	`catalog` text,
	`catalog_hash` text,
	`last_seen_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `booth_pairing_codes` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`workspace_id` text DEFAULT 'owner' NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`booth_id` text
);
--> statement-breakpoint
CREATE TABLE `booth_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`booth_id` text NOT NULL,
	`type` text NOT NULL,
	`args` text,
	`state` text DEFAULT 'queued' NOT NULL,
	`result` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`sent_at` text,
	`done_at` text
);
--> statement-breakpoint
CREATE INDEX `booth_actions_booth_state_idx` ON `booth_actions` (`booth_id`,`state`);
--> statement-breakpoint
CREATE TABLE `booth_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`booth_id` text NOT NULL,
	`event_id` text DEFAULT '' NOT NULL,
	`session_id` text DEFAULT '' NOT NULL,
	`upload_id` text NOT NULL,
	`taken_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `booth_photos_booth_taken_idx` ON `booth_photos` (`booth_id`,`taken_at`);
