ALTER TABLE bot_settings ADD COLUMN keyword_reply_on INTEGER NOT NULL DEFAULT 1 CHECK (keyword_reply_on IN (0, 1));
ALTER TABLE bot_settings ADD COLUMN manual_block_reply_on INTEGER NOT NULL DEFAULT 1 CHECK (manual_block_reply_on IN (0, 1));
