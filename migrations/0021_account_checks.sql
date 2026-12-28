-- When each user's Telegram account was last looked up. 0 means due, so everyone is checked right after the upgrade.
ALTER TABLE users ADD COLUMN account_checked_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_users_account_checked ON users(account_checked_at);
