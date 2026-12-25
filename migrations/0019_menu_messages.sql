-- The latest admin menu of each chat and topic, as {"chat:topic": message_id}, so opening a new one removes it.
ALTER TABLE bot_settings ADD COLUMN menu_messages TEXT NOT NULL DEFAULT '{}';
