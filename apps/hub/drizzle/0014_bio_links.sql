CREATE TABLE `bio_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text DEFAULT 'owner' NOT NULL,
	`project_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`intro` text DEFAULT '' NOT NULL,
	`avatar_upload_id` text,
	`theme` text DEFAULT '{}' NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`show_latest_posts` integer DEFAULT true NOT NULL,
	`shorten_links` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bio_pages_project_unique` ON `bio_pages` (`project_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `bio_pages_slug_unique` ON `bio_pages` (`slug`);
--> statement-breakpoint
CREATE TABLE `bio_links` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`short_id` text NOT NULL,
	`label` text NOT NULL,
	`url` text NOT NULL,
	`icon` text DEFAULT 'star' NOT NULL,
	`kind` text DEFAULT 'link' NOT NULL,
	`price_text` text,
	`image_upload_id` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `bio_pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `bio_links_page_idx` ON `bio_links` (`page_id`, `sort`);
--> statement-breakpoint
CREATE TABLE `short_links` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text DEFAULT 'owner' NOT NULL,
	`project_id` text,
	`draft_id` text,
	`target_url` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `short_links_ws_proj_idx` ON `short_links` (`workspace_id`, `project_id`);
--> statement-breakpoint
CREATE INDEX `short_links_draft_idx` ON `short_links` (`draft_id`);
--> statement-breakpoint
CREATE TABLE `link_clicks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`short_id` text NOT NULL,
	`at_minute` text NOT NULL,
	`country` text DEFAULT '' NOT NULL,
	`referrer_host` text DEFAULT '' NOT NULL,
	`visitor_hash` text NOT NULL,
	`is_bot` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`short_id`) REFERENCES `short_links`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `link_clicks_short_time_idx` ON `link_clicks` (`short_id`, `at_minute`);
