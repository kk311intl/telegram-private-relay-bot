-- NULL keeps the Worker variable, or the built-in default. The unused captcha_enabled column of v1.3 may still be 1
-- in older databases, so the question check has its own switch, off by default.
ALTER TABLE bot_settings ADD COLUMN welcome_text TEXT;
ALTER TABLE bot_settings ADD COLUMN blocked_text TEXT;
ALTER TABLE bot_settings ADD COLUMN rate_limit_text TEXT;
ALTER TABLE bot_settings ADD COLUMN unsupported_text TEXT;
ALTER TABLE bot_settings ADD COLUMN message_interval INTEGER CHECK (message_interval BETWEEN 0 AND 60);
ALTER TABLE bot_settings ADD COLUMN quiz_enabled INTEGER NOT NULL DEFAULT 0 CHECK (quiz_enabled IN (0, 1));
ALTER TABLE bot_settings ADD COLUMN quiz_custom TEXT;
ALTER TABLE bot_settings ADD COLUMN custom_message_id INTEGER NOT NULL DEFAULT 0;
