ALTER TABLE `booth_photos` ADD `share_key_hash` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `booth_photos_share_key_idx` ON `booth_photos` (`share_key_hash`);
