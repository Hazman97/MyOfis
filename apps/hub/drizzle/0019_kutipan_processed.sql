-- 057 review fix: processed WhatsApp message ids, so a redelivered receipt is handled once.
-- IF NOT EXISTS: the table was first created at start-up by db/client.ts (replaced by this migration).
CREATE TABLE IF NOT EXISTS `kutipan_processed_messages` (
	`message_id` text PRIMARY KEY NOT NULL,
	`processed_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
