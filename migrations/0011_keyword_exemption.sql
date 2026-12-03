ALTER TABLE users ADD COLUMN keyword_exempt INTEGER NOT NULL DEFAULT 0 CHECK (keyword_exempt IN (0, 1));
ALTER TABLE users ADD COLUMN blocked_keyword TEXT;
ALTER TABLE users ADD COLUMN appeal_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_settings ADD COLUMN keyword_reply TEXT;
ALTER TABLE bot_settings ADD COLUMN keyword_reply_message_id INTEGER NOT NULL DEFAULT 0;
-- Users the admin has already answered are trusted from the start.
UPDATE users SET keyword_exempt = 1 WHERE user_id IN (SELECT target_chat_id FROM message_map);
