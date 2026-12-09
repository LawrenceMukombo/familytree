-- Additive migration v1.5: user notification preferences with privacy-safe lock-screen defaults
ALTER TABLE users ADD COLUMN IF NOT EXISTS notification_prefs JSONB NOT NULL DEFAULT '{"invitations":true,"approvals":true,"mentions":true,"questReminders":false,"hideSensitiveOnLockScreen":true}'::jsonb;
