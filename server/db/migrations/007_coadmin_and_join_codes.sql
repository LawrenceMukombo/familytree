-- Additive migration v1.6: Co-Admin (admin) role + short human-friendly join codes for WhatsApp/APK invites
ALTER TABLE tree_invitations ADD COLUMN IF NOT EXISTS join_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_invitations_join_code ON tree_invitations(join_code);

ALTER TABLE tree_memberships DROP CONSTRAINT IF EXISTS tree_memberships_role_check;
ALTER TABLE tree_memberships ADD CONSTRAINT tree_memberships_role_check CHECK (role IN ('owner', 'admin', 'editor', 'contributor', 'viewer', 'youth'));

ALTER TABLE tree_invitations DROP CONSTRAINT IF EXISTS tree_invitations_role_check;
ALTER TABLE tree_invitations ADD CONSTRAINT tree_invitations_role_check CHECK (role IN ('admin', 'editor', 'contributor', 'viewer', 'youth'));
