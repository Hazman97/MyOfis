CREATE TABLE `collections` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text DEFAULT 'owner' NOT NULL,
	`name` text NOT NULL,
	`group_jid` text DEFAULT '' NOT NULL,
	`amount_sen` integer NOT NULL,
	`currency` text DEFAULT 'MYR' NOT NULL,
	`due_day` integer DEFAULT 5 NOT NULL,
	`cycle` text DEFAULT 'monthly' NOT NULL,
	`payee_names` text DEFAULT '[]' NOT NULL,
	`payee_line` text DEFAULT '' NOT NULL,
	`admins` text DEFAULT '[]' NOT NULL,
	`template` text DEFAULT '' NOT NULL,
	`batch_minutes` integer DEFAULT 10 NOT NULL,
	`status_msg_id` text,
	`last_list_msg_id` text,
	`last_list_at` text,
	`options` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `collections_ws_idx` ON `collections` (`workspace_id`,`group_jid`);
--> statement-breakpoint
CREATE TABLE `collection_members` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`lid` text,
	`active` integer DEFAULT true NOT NULL,
	`paid_until` text,
	`paused_period` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `collection_members_col_idx` ON `collection_members` (`collection_id`);
--> statement-breakpoint
CREATE TABLE `collection_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_id` text NOT NULL,
	`period` text NOT NULL,
	`due_date` text NOT NULL,
	`summary_sent_at` text,
	`nudge_sent_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `collection_periods_unique` ON `collection_periods` (`collection_id`,`period`);
--> statement-breakpoint
CREATE TABLE `collection_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`period_id` text NOT NULL,
	`member_id` text NOT NULL,
	`paid_by_member_id` text,
	`status` text DEFAULT 'pending_review' NOT NULL,
	`amount_sen` integer DEFAULT 0 NOT NULL,
	`paid_at` text,
	`ref_no` text,
	`receipt_upload_id` text,
	`receipt_hash` text,
	`extracted` text,
	`confidence` real,
	`decided_by` text DEFAULT 'ai' NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`period_id`) REFERENCES `collection_periods`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `collection_members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `collection_payments_period_idx` ON `collection_payments` (`period_id`,`member_id`);
--> statement-breakpoint
CREATE INDEX `collection_payments_hash_idx` ON `collection_payments` (`receipt_hash`);
