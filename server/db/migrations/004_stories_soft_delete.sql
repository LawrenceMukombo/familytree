-- Additive migration v1.3: soft-delete support for family stories
ALTER TABLE stories ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
