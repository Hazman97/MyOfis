ALTER TABLE `booth_photos` ADD `full_upload_id` text;--> statement-breakpoint
ALTER TABLE `booth_photos` ADD `share_code` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `booth_photos_share_code_idx` ON `booth_photos` (`share_code`);
