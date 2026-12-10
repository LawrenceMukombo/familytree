-- Additive migration: Platform System Administrator flag & account status (active / disabled)

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_system_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

-- Bootstrap the earliest active user as System Admin if no System Admin exists yet
UPDATE users
SET is_system_admin = TRUE
WHERE id = (
  SELECT id FROM users WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1
)
AND NOT EXISTS (
  SELECT 1 FROM users WHERE is_system_admin = TRUE AND deleted_at IS NULL
);
