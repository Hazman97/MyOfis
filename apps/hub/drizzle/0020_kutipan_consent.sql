ALTER TABLE `collection_members` ADD COLUMN `dm_opt_out` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `collection_members` ADD COLUMN `dm_seen_at` text;
