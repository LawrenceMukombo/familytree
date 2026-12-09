-- Additive migration v1.4: user-owned contact details & address with granular visibility controls
CREATE TABLE IF NOT EXISTS user_contact_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL DEFAULT '',
  secondary_phone TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  street_address TEXT NOT NULL DEFAULT '',
  place_summary TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'specific_members', 'tree_members', 'public')),
  shared_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
