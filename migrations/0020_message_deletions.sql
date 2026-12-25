-- Admin menus and the commands that opened them, deleted from the chat once delete_at has passed.
CREATE TABLE message_deletions (
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  delete_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
) WITHOUT ROWID;

-- Hand over the menus 0019 tracked; its column is no longer used.
INSERT INTO message_deletions(chat_id, message_id, delete_at)
SELECT DISTINCT substr(menu.key, 1, instr(menu.key, ':') - 1), menu.value, unixepoch() + 600
FROM bot_settings, json_each(bot_settings.menu_messages) AS menu;
