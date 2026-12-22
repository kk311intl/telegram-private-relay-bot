ALTER TABLE bot_settings ADD COLUMN spam_patterns TEXT NOT NULL DEFAULT '[]';
ALTER TABLE bot_settings ADD COLUMN spam_patterns_message_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_settings ADD COLUMN blocked_types TEXT NOT NULL DEFAULT '["poll","checklist","buttons","contact"]';
ALTER TABLE bot_settings ADD COLUMN blocked_types_message_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_settings ADD COLUMN ai_filter INTEGER NOT NULL DEFAULT 1 CHECK (ai_filter IN (0, 1));
ALTER TABLE bot_settings ADD COLUMN ai_threshold INTEGER NOT NULL DEFAULT 65 CHECK (ai_threshold BETWEEN 50 AND 99);
ALTER TABLE bot_settings ADD COLUMN ai_message_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_settings ADD COLUMN manual_block_reply TEXT;
ALTER TABLE bot_settings ADD COLUMN manual_block_reply_message_id INTEGER NOT NULL DEFAULT 0;
