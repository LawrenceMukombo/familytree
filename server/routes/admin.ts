import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/client.ts';
import { requireAuth, requireSystemAdmin, type AuthenticatedRequest } from '../middleware/auth.ts';
import { hashPassword } from './auth.ts';
import { recordAuditEvent } from '../services/auditService.ts';
import type { AdminTreeOption, AdminUserRecord, TreeRole } from '../../shared/types.ts';

const router = Router();
const VALID_ROLES: TreeRole[] = ['owner', 'admin', 'editor', 'contributor', 'viewer', 'youth'];

// All routes in this router require an authenticated System Administrator
router.use(requireAuth, requireSystemAdmin);

// List all non-deleted users with their tree memberships, session counts, and available family trees
router.get('/users', async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const search = String(req.query.q || '').trim().toLowerCase();

    const [usersRes, membershipsRes, sessionsRes, treesRes, peopleCountRes, memberCountRes] = await Promise.all([
      db.query<{
        id: string;
        email: string;
        display_name: string;
        is_youth_account: boolean;
        is_system_admin: boolean;
        status: string | null;
        created_at: string;
      }>(
        `SELECT id, email, display_name, is_youth_account, is_system_admin, status, created_at
         FROM users
         WHERE deleted_at IS NULL
         ORDER BY created_at ASC`
      ),
      db.query<{
        user_id: string;
        tree_id: string;
        tree_name: string;
        role: TreeRole;
        status: string;
      }>(
        `SELECT m.user_id, m.tree_id, t.name AS tree_name, m.role, m.status
         FROM tree_memberships m
         JOIN family_trees t ON t.id = m.tree_id
         WHERE m.status = 'active' AND t.deleted_at IS NULL
         ORDER BY t.name ASC`
      ),
      db.query<{ user_id: string; expires_at: string; revoked_at: string | null }>(
        `SELECT user_id, expires_at, revoked_at FROM sessions WHERE revoked_at IS NULL`
      ),
      db.query<{ id: string; name: string; owner_id: string }>(
        `SELECT id, name, owner_id FROM family_trees WHERE deleted_at IS NULL ORDER BY name ASC`
      ),
      db.query<{ tree_id: string }>(`SELECT tree_id FROM people WHERE deleted_at IS NULL`),
      db.query<{ tree_id: string }>(`SELECT tree_id FROM tree_memberships WHERE status = 'active'`),
    ]);

    const nowMs = Date.now();
    const sessionCountByUser = new Map<string, number>();
    for (const s of sessionsRes.rows) {
      if (!s.revoked_at && new Date(s.expires_at).getTime() > nowMs) {
        sessionCountByUser.set(s.user_id, (sessionCountByUser.get(s.user_id) || 0) + 1);
      }
    }

    const membershipsByUser = new Map<string, AdminUserRecord['memberships']>();
    for (const m of membershipsRes.rows) {
      const list = membershipsByUser.get(m.user_id) || [];
      list.push({
        treeId: m.tree_id,
        treeName: m.tree_name,
        role: m.role,
        status: m.status,
      });
      membershipsByUser.set(m.user_id, list);
    }

    const peopleCountByTree = new Map<string, number>();
    for (const p of peopleCountRes.rows) {
      peopleCountByTree.set(p.tree_id, (peopleCountByTree.get(p.tree_id) || 0) + 1);
    }
    const memberCountByTree = new Map<string, number>();
    for (const m of memberCountRes.rows) {
      memberCountByTree.set(m.tree_id, (memberCountByTree.get(m.tree_id) || 0) + 1);
    }

    let users: AdminUserRecord[] = usersRes.rows.map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.display_name,
      isYouthAccount: Boolean(u.is_youth_account),
      isSystemAdmin: Boolean(u.is_system_admin),
      status: u.status === 'disabled' ? 'disabled' : 'active',
      activeSessions: sessionCountByUser.get(u.id) || 0,
      createdAt: new Date(u.created_at).toISOString(),
      memberships: membershipsByUser.get(u.id) || [],
    }));

    if (search) {
      users = users.filter(
        (u) =>
          u.displayName.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search) ||
          u.memberships.some((m) => m.treeName.toLowerCase().includes(search))
      );
    }

    const trees: AdminTreeOption[] = treesRes.rows.map((t) => ({
      id: t.id,
      name: t.name,
      ownerId: t.owner_id,
      memberCount: memberCountByTree.get(t.id) || 0,
      personCount: peopleCountByTree.get(t.id) || 0,
    }));

    res.json({
      success: true,
      message: 'Users loaded.',
      data: { users, trees },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load user directory.', code: 'ADMIN_USERS_ERROR' });
  }
});

// Create a new user account directly (with optional immediate family tree assignment)
router.post('/users', async (req: AuthenticatedRequest, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const displayName = String(req.body?.displayName || '').trim();
    const password = String(req.body?.password || '');
    const isYouthAccount = Boolean(req.body?.isYouthAccount);
    const isSystemAdmin = Boolean(req.body?.isSystemAdmin);
    const treeId = req.body?.treeId ? String(req.body.treeId).trim() : '';
    const treeRole = (String(req.body?.treeRole || 'editor') as TreeRole);

    if (!email || !email.includes('@') || email.length > 200) {
      res.status(400).json({ success: false, message: 'Please provide a valid email address.', code: 'INVALID_EMAIL' });
      return;
    }
    if (!displayName || displayName.length > 120) {
      res.status(400).json({ success: false, message: 'Please enter the user display name.', code: 'INVALID_NAME' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ success: false, message: 'Temporary password must be at least 8 characters.', code: 'WEAK_PASSWORD' });
      return;
    }
    if (treeId && !VALID_ROLES.includes(treeRole)) {
      res.status(400).json({ success: false, message: 'Invalid tree role selected.', code: 'INVALID_ROLE' });
      return;
    }

    const db = await getDb();
    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      res.status(409).json({ success: false, message: 'An account with this email already exists.', code: 'EMAIL_EXISTS' });
      return;
    }

    const userId = `usr_${crypto.randomUUID()}`;
    const passwordHash = hashPassword(password);
    await db.query(
      `INSERT INTO users (id, email, password_hash, display_name, is_youth_account, is_system_admin, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
      [userId, email, passwordHash, displayName, isYouthAccount, isSystemAdmin]
    );

    if (treeId) {
      const treeCheck = await db.query('SELECT id FROM family_trees WHERE id = $1 AND deleted_at IS NULL', [treeId]);
      if (treeCheck.rows.length > 0) {
        const memId = `mem_${crypto.randomUUID()}`;
        await db.query(
          `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
           VALUES ($1, $2, $3, $4, 'active')
           ON CONFLICT (tree_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active', revoked_at = NULL`,
          [memId, treeId, userId, treeRole]
        );
      }
    }

    await recordAuditEvent({
      treeId: treeId || null,
      actorId: req.user!.id,
      action: 'admin.user_created',
      entityType: 'user',
      entityId: userId,
      afterState: { email, displayName, isYouthAccount, isSystemAdmin, treeId: treeId || null, treeRole: treeId ? treeRole : null },
    });

    res.status(201).json({
      success: true,
      message: `Account created for ${displayName} (${email}).`,
      data: { userId },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create user account.', code: 'ADMIN_CREATE_USER_ERROR' });
  }
});

// Update user profile, System Admin privilege, or active/disabled status
router.patch('/users/:userId', async (req: AuthenticatedRequest, res) => {
  try {
    const targetId = String(req.params.userId);
    const db = await getDb();
    const existingRes = await db.query<{
      id: string;
      email: string;
      display_name: string;
      is_youth_account: boolean;
      is_system_admin: boolean;
      status: string | null;
    }>('SELECT id, email, display_name, is_youth_account, is_system_admin, status FROM users WHERE id = $1 AND deleted_at IS NULL', [
      targetId,
    ]);
    const target = existingRes.rows[0];
    if (!target) {
      res.status(404).json({ success: false, message: 'User account not found.', code: 'NOT_FOUND' });
      return;
    }

    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 120)
        : target.display_name;
    const email =
      typeof req.body?.email === 'string' && req.body.email.trim().includes('@')
        ? req.body.email.trim().toLowerCase().slice(0, 200)
        : target.email;
    const isYouthAccount =
      typeof req.body?.isYouthAccount === 'boolean' ? req.body.isYouthAccount : target.is_youth_account;
    const isSystemAdmin =
      typeof req.body?.isSystemAdmin === 'boolean' ? req.body.isSystemAdmin : target.is_system_admin;
    const status =
      req.body?.status === 'disabled' || req.body?.status === 'active'
        ? req.body.status
        : target.status === 'disabled'
          ? 'disabled'
          : 'active';

    // Safety guard: cannot disable your own account
    if (targetId === req.user!.id && status === 'disabled') {
      res.status(400).json({
        success: false,
        message: 'You cannot disable your own active administrator account.',
        code: 'CANNOT_DISABLE_SELF',
      });
      return;
    }

    // Safety guard: cannot demote or disable the last remaining System Admin
    if (target.is_system_admin && (!isSystemAdmin || status === 'disabled')) {
      const otherAdmins = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM users
         WHERE is_system_admin = TRUE AND status = 'active' AND deleted_at IS NULL AND id <> $1`,
        [targetId]
      );
      if (Number(otherAdmins.rows[0]?.cnt || 0) === 0) {
        res.status(400).json({
          success: false,
          message: 'At least one active System Administrator must remain on the server.',
          code: 'LAST_ADMIN_PROTECTED',
        });
        return;
      }
    }

    // Ensure email uniqueness if changed
    if (email !== target.email) {
      const dup = await db.query('SELECT id FROM users WHERE email = $1 AND id <> $2', [email, targetId]);
      if (dup.rows.length > 0) {
        res.status(409).json({ success: false, message: 'Another account already uses that email.', code: 'EMAIL_EXISTS' });
        return;
      }
    }

    await db.query(
      `UPDATE users
       SET display_name = $1, email = $2, is_youth_account = $3, is_system_admin = $4, status = $5, updated_at = NOW()
       WHERE id = $6`,
      [displayName, email, isYouthAccount, isSystemAdmin, status, targetId]
    );

    // If disabled, immediately revoke all active sessions
    if (status === 'disabled') {
      await db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [targetId]);
    }

    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'admin.user_updated',
      entityType: 'user',
      entityId: targetId,
      beforeState: {
        displayName: target.display_name,
        email: target.email,
        isSystemAdmin: target.is_system_admin,
        status: target.status || 'active',
      },
      afterState: { displayName, email, isSystemAdmin, status },
    });

    res.json({ success: true, message: `Updated account for ${displayName}.` });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update user account.', code: 'ADMIN_UPDATE_USER_ERROR' });
  }
});

// Reset a user's password (revokes their existing sessions so they sign in fresh)
router.post('/users/:userId/reset-password', async (req: AuthenticatedRequest, res) => {
  try {
    const targetId = String(req.params.userId);
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters long.',
        code: 'WEAK_PASSWORD',
      });
      return;
    }

    const db = await getDb();
    const existing = await db.query<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1 AND deleted_at IS NULL', [
      targetId,
    ]);
    if (existing.rows.length === 0) {
      res.status(404).json({ success: false, message: 'User account not found.', code: 'NOT_FOUND' });
      return;
    }

    await db.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
      hashPassword(newPassword),
      targetId,
    ]);
    if (targetId !== req.user!.id) {
      await db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [targetId]);
    }

    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'admin.password_reset',
      entityType: 'user',
      entityId: targetId,
    });

    res.json({
      success: true,
      message: `Password reset for ${existing.rows[0].display_name}. They can sign in immediately with the new password.`,
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to reset password.', code: 'ADMIN_RESET_PASSWORD_ERROR' });
  }
});

// Force sign-out all active sessions for a user
router.post('/users/:userId/revoke-sessions', async (req: AuthenticatedRequest, res) => {
  try {
    const targetId = String(req.params.userId);
    const db = await getDb();
    await db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [targetId]);
    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'admin.sessions_revoked',
      entityType: 'user',
      entityId: targetId,
    });
    res.json({ success: true, message: 'All active sessions for this user have been signed out.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to revoke sessions.', code: 'ADMIN_REVOKE_SESSIONS_ERROR' });
  }
});

// Assign or update a user's permanent role on any family tree
router.post('/users/:userId/assign-tree', async (req: AuthenticatedRequest, res) => {
  try {
    const targetId = String(req.params.userId);
    const treeId = String(req.body?.treeId || '').trim();
    const role = String(req.body?.role || 'editor') as TreeRole;

    if (!treeId || !['admin', 'editor', 'contributor', 'viewer', 'youth'].includes(role)) {
      res.status(400).json({
        success: false,
        message: 'Select a valid family tree and role (Co-Admin, Editor, Contributor, Viewer, or Youth). Use Transfer Ownership for primary Owner.',
        code: 'INVALID_ASSIGNMENT',
      });
      return;
    }

    const db = await getDb();
    const [uRes, tRes] = await Promise.all([
      db.query<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1 AND deleted_at IS NULL', [targetId]),
      db.query<{ name: string }>('SELECT name FROM family_trees WHERE id = $1 AND deleted_at IS NULL', [treeId]),
    ]);
    if (uRes.rows.length === 0 || tRes.rows.length === 0) {
      res.status(404).json({ success: false, message: 'User or family tree not found.', code: 'NOT_FOUND' });
      return;
    }

    const memId = `mem_${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
       VALUES ($1, $2, $3, $4, 'active')
       ON CONFLICT (tree_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active', revoked_at = NULL`,
      [memId, treeId, targetId, role]
    );

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'admin.tree_role_assigned',
      entityType: 'membership',
      entityId: targetId,
      afterState: { treeId, role },
    });

    res.json({
      success: true,
      message: `${uRes.rows[0].display_name} now has permanent ${role === 'admin' ? 'Co-Admin (Manager)' : role} access to "${tRes.rows[0].name}".`,
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to assign family tree role.', code: 'ADMIN_ASSIGN_TREE_ERROR' });
  }
});

// Remove a user from a specific family tree (protects primary Owner)
router.delete('/users/:userId/trees/:treeId', async (req: AuthenticatedRequest, res) => {
  try {
    const targetId = String(req.params.userId);
    const treeId = String(req.params.treeId);
    const db = await getDb();

    const treeRes = await db.query<{ owner_id: string }>('SELECT owner_id FROM family_trees WHERE id = $1', [treeId]);
    if (treeRes.rows[0]?.owner_id === targetId) {
      res.status(400).json({
        success: false,
        message: 'Cannot remove the primary Owner of a tree. Transfer ownership first.',
        code: 'OWNER_PROTECTED',
      });
      return;
    }

    await db.query(
      `UPDATE tree_memberships SET status = 'revoked', revoked_at = NOW() WHERE tree_id = $1 AND user_id = $2`,
      [treeId, targetId]
    );

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'admin.tree_membership_revoked',
      entityType: 'membership',
      entityId: targetId,
    });

    res.json({ success: true, message: 'Removed user from family tree.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to remove tree membership.', code: 'ADMIN_REVOKE_TREE_ERROR' });
  }
});

// ==================== GLOBAL AUDIT LOG / TRAIL (ALL USERS & ACTIONS) ====================

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function queryGlobalAudit(filters: {
  userId?: string;
  treeId?: string;
  action?: string;
  q?: string;
  limit?: number;
}) {
  const db = await getDb();
  const limit = Math.min(Math.max(Number(filters.limit || 250), 1), 1000);
  const res = await db.query<{
    id: string;
    tree_id: string | null;
    tree_name: string | null;
    actor_id: string;
    actor_name: string | null;
    actor_email: string | null;
    action: string;
    entity_type: string;
    entity_id: string;
    before_state: Record<string, unknown> | null;
    after_state: Record<string, unknown> | null;
    metadata: Record<string, unknown> | null;
    created_at: string;
  }>(
    `SELECT a.id, a.tree_id, t.name AS tree_name, a.actor_id,
            u.display_name AS actor_name, u.email AS actor_email,
            a.action, a.entity_type, a.entity_id,
            a.before_state, a.after_state, a.metadata, a.created_at
     FROM audit_events a
     LEFT JOIN users u ON u.id = a.actor_id
     LEFT JOIN family_trees t ON t.id = a.tree_id
     ORDER BY a.created_at DESC
     LIMIT $1`,
    [limit]
  );

  let rows = res.rows.map((r) => ({
    id: r.id,
    treeId: r.tree_id,
    treeName: r.tree_name || null,
    actorId: r.actor_id,
    actorName: r.actor_name || 'User',
    actorEmail: r.actor_email || '',
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    beforeState: r.before_state,
    afterState: r.after_state,
    metadata: r.metadata,
    createdAt: new Date(r.created_at).toISOString(),
  }));

  if (filters.userId) {
    rows = rows.filter((r) => r.actorId === filters.userId || r.entityId === filters.userId);
  }
  if (filters.treeId) {
    rows = rows.filter((r) => r.treeId === filters.treeId);
  }
  if (filters.action) {
    const act = filters.action.toLowerCase();
    rows = rows.filter((r) => r.action.toLowerCase().includes(act));
  }
  if (filters.q) {
    const q = filters.q.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.actorName.toLowerCase().includes(q) ||
        r.actorEmail.toLowerCase().includes(q) ||
        r.action.toLowerCase().includes(q) ||
        r.entityType.toLowerCase().includes(q) ||
        (r.treeName || '').toLowerCase().includes(q) ||
        JSON.stringify(r.afterState || {}).toLowerCase().includes(q) ||
        JSON.stringify(r.metadata || {}).toLowerCase().includes(q)
    );
  }

  return rows;
}

router.get('/audit', async (req: AuthenticatedRequest, res) => {
  try {
    const events = await queryGlobalAudit({
      userId: req.query.userId ? String(req.query.userId) : undefined,
      treeId: req.query.treeId ? String(req.query.treeId) : undefined,
      action: req.query.action ? String(req.query.action) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 250,
    });
    res.json({
      success: true,
      message: `Loaded ${events.length} audit event(s).`,
      data: { events },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load global audit trail.', code: 'ADMIN_AUDIT_ERROR' });
  }
});

router.get('/audit/export/csv', async (req: AuthenticatedRequest, res) => {
  try {
    const events = await queryGlobalAudit({
      userId: req.query.userId ? String(req.query.userId) : undefined,
      treeId: req.query.treeId ? String(req.query.treeId) : undefined,
      action: req.query.action ? String(req.query.action) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      limit: 1000,
    });
    const header = ['Timestamp', 'User', 'Email', 'Action', 'Entity Type', 'Entity ID', 'Family Tree', 'Before State', 'After State', 'Metadata'];
    const lines = [header.map(csvEscape).join(',')];
    for (const ev of events) {
      lines.push(
        [
          ev.createdAt,
          ev.actorName,
          ev.actorEmail,
          ev.action,
          ev.entityType,
          ev.entityId,
          ev.treeName || 'System / Account',
          ev.beforeState ? JSON.stringify(ev.beforeState) : '',
          ev.afterState ? JSON.stringify(ev.afterState) : '',
          ev.metadata ? JSON.stringify(ev.metadata) : '',
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="kinweave-audit-trail.csv"');
    res.send(lines.join('\n'));
  } catch {
    res.status(500).json({ success: false, message: 'Unable to export audit trail CSV.', code: 'ADMIN_AUDIT_EXPORT_ERROR' });
  }
});

export default router;
