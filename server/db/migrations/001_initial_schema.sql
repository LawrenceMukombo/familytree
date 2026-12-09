-- KinWeave Family Tree App — Initial PostgreSQL Schema (v1.0)
-- Additive, non-destructive migration. Safe to run repeatedly with IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  gamification_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_youth_account BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL DEFAULT 'Web Browser',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS family_trees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id),
  privacy_mode TEXT NOT NULL DEFAULT 'private',
  locale TEXT NOT NULL DEFAULT 'en',
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS tree_memberships (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'contributor', 'viewer', 'youth')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  UNIQUE(tree_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_tree ON tree_memberships(tree_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON tree_memberships(user_id);

CREATE TABLE IF NOT EXISTS tree_invitations (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  invited_email TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'contributor', 'viewer', 'youth')),
  token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  accepted_by TEXT REFERENCES users(id),
  accepted_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_invitations_tree ON tree_invitations(tree_id);

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  given_name TEXT NOT NULL DEFAULT '',
  family_name TEXT NOT NULL DEFAULT '',
  aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  sex_gender TEXT NOT NULL DEFAULT '',
  life_status TEXT NOT NULL DEFAULT 'living' CHECK (life_status IN ('living', 'deceased', 'unknown')),
  birth_date JSONB NOT NULL DEFAULT '{"precision":"not_researched"}'::jsonb,
  birth_place TEXT NOT NULL DEFAULT '',
  death_date JSONB NOT NULL DEFAULT '{"precision":"not_applicable"}'::jsonb,
  death_place TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  profile_photo_id TEXT,
  visibility TEXT NOT NULL DEFAULT 'tree_members',
  custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_people_tree ON people(tree_id);
CREATE INDEX IF NOT EXISTS idx_people_name ON people(tree_id, display_name);

CREATE TABLE IF NOT EXISTS relationships (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  person_a_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  person_b_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  start_date JSONB,
  end_date JSONB,
  confidence TEXT NOT NULL DEFAULT 'unsourced',
  notes TEXT NOT NULL DEFAULT '',
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_relationships_tree ON relationships(tree_id);
CREATE INDEX IF NOT EXISTS idx_relationships_people ON relationships(person_a_id, person_b_id);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  title TEXT NOT NULL,
  citation TEXT NOT NULL DEFAULT '',
  url TEXT,
  reliability_notes TEXT NOT NULL DEFAULT '',
  date_accessed TEXT,
  media_asset_id TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sources_tree ON sources(tree_id);

CREATE TABLE IF NOT EXISTS life_events (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  person_id TEXT REFERENCES people(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'custom',
  event_date JSONB NOT NULL DEFAULT '{"precision":"not_researched"}'::jsonb,
  place TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  media_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  visibility TEXT NOT NULL DEFAULT 'tree_members',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_events_tree ON life_events(tree_id);
CREATE INDEX IF NOT EXISTS idx_events_person ON life_events(person_id);

CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  story_type TEXT NOT NULL DEFAULT 'story',
  person_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  media_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  visibility TEXT NOT NULL DEFAULT 'tree_members',
  consented BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stories_tree ON stories(tree_id);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id),
  storage_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  checksum TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  captured_date JSONB,
  captured_place TEXT NOT NULL DEFAULT '',
  album_name TEXT NOT NULL DEFAULT 'Family Album',
  tagged_person_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  linked_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  linked_event_id TEXT REFERENCES life_events(id) ON DELETE SET NULL,
  linked_story_id TEXT REFERENCES stories(id) ON DELETE SET NULL,
  is_profile_photo BOOLEAN NOT NULL DEFAULT FALSE,
  visibility TEXT NOT NULL DEFAULT 'tree_members',
  consent_confirmed BOOLEAN NOT NULL DEFAULT TRUE,
  exif_stripped BOOLEAN NOT NULL DEFAULT TRUE,
  rotation_deg INTEGER NOT NULL DEFAULT 0,
  upload_status TEXT NOT NULL DEFAULT 'completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_media_tree ON media_assets(tree_id);

CREATE TABLE IF NOT EXISTS custom_field_definitions (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  help_text TEXT NOT NULL DEFAULT '',
  target_scope TEXT NOT NULL CHECK (target_scope IN ('person', 'event', 'relationship')),
  field_type TEXT NOT NULL CHECK (field_type IN ('short_text', 'long_text', 'number', 'date', 'single_select', 'multi_select', 'boolean')),
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  display_order INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'tree_members',
  retired BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tree_id, field_key)
);
CREATE INDEX IF NOT EXISTS idx_custom_fields_tree ON custom_field_definitions(tree_id);

CREATE TABLE IF NOT EXISTS contributions (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL,
  target_id TEXT,
  action_type TEXT NOT NULL DEFAULT 'update',
  proposed_change JSONB NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'clarification_requested')),
  reviewer_id TEXT REFERENCES users(id),
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_contributions_tree ON contributions(tree_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  tree_id TEXT REFERENCES family_trees(id) ON DELETE SET NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_state JSONB,
  after_state JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_tree ON audit_events(tree_id, created_at DESC);

CREATE TABLE IF NOT EXISTS quest_progress (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  quest_id TEXT NOT NULL,
  current_count INTEGER NOT NULL DEFAULT 0,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  private_only BOOLEAN NOT NULL DEFAULT TRUE,
  last_credited_at TIMESTAMPTZ,
  UNIQUE(user_id, tree_id, quest_id)
);

CREATE TABLE IF NOT EXISTS sync_operations (
  op_id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  status TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tree_backups (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES family_trees(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id),
  label TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
