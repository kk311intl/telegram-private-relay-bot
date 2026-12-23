ALTER TABLE bot_settings ADD COLUMN ai_keywords TEXT NOT NULL DEFAULT '[]';
ALTER TABLE bot_settings ADD COLUMN ai_keywords_message_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_settings ADD COLUMN ai_learn INTEGER NOT NULL DEFAULT 1 CHECK (ai_learn IN (0, 1));
