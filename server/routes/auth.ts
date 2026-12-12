import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/client.ts';
import { config } from '../config.ts';
import { hashToken, requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { recordAuditEvent } from '../services/auditService.ts';

const router = Router();
const authLimiter = createRateLimiter(30, 15 * 60 * 1000);

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

async function createSession(userId: string, deviceLabel: string) {
  const db = await getDb();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const sessionId = `ses_${crypto.randomUUID()}`;
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000).toISOString();

  await db.query(
    `INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [sessionId, userId, tokenHash, deviceLabel.slice(0, 120), expiresAt]
  );
  return { sessionId, rawToken, expiresAt };
}

function setSessionCookie(res: import('express').Response, token: string, expiresAt: string) {
  res.cookie('kw_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production' && config.trustProxy,
    expires: new Date(expiresAt),
    path: '/',
  });
}

router.post('/register', authLimiter, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim();
    const isYouthAccount = Boolean(req.body?.isYouthAccount);
    const deviceLabel = String(req.body?.deviceLabel || req.headers['user-agent'] || 'Web Browser').slice(0, 100);

    if (!email || !email.includes('@') || email.length > 200) {
      res.status(400).json({ success: false, message: 'Please provide a valid email address.', code: 'INVALID_EMAIL' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long.',
        code: 'WEAK_PASSWORD',
      });
      return;
    }
    if (!displayName || displayName.length > 120) {
      res.status(400).json({ success: false, message: 'Please enter your display name.', code: 'INVALID_NAME' });
      return;
    }

    const db = await getDb();
    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
        code: 'EMAIL_EXISTS',
      });
      return;
    }

    const adminCountRes = await db.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM users WHERE is_system_admin = TRUE AND deleted_at IS NULL'
    );
    const isSystemAdmin = Number(adminCountRes.rows[0]?.cnt || 0) === 0;

    const userId = `usr_${crypto.randomUUID()}`;
    const passwordHash = hashPassword(password);
    await db.query(
      `INSERT INTO users (id, email, password_hash, display_name, is_youth_account, is_system_admin, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
      [userId, email, passwordHash, displayName, isYouthAccount, isSystemAdmin]
    );

    const session = await createSession(userId, deviceLabel);
    setSessionCookie(res, session.rawToken, session.expiresAt);

    await recordAuditEvent({
      actorId: userId,
      action: 'account.register',
      entityType: 'user',
      entityId: userId,
      metadata: { isYouthAccount, isSystemAdmin },
    });

    res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      data: {
        token: session.rawToken,
        user: {
          id: userId,
          email,
          displayName,
          locale: 'en',
          gamificationEnabled: true,
          isYouthAccount,
          isSystemAdmin,
          status: 'active',
          createdAt: new Date().toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create account right now.', code: 'REGISTER_ERROR' });
  }
});

router.post('/login', authLimiter, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const deviceLabel = String(req.body?.deviceLabel || req.headers['user-agent'] || 'Web Browser').slice(0, 100);

    const db = await getDb();
    const result = await db.query<{
      id: string;
      email: string;
      password_hash: string;
      display_name: string;
      locale: string;
      gamification_enabled: boolean;
      is_youth_account: boolean;
      is_system_admin?: boolean;
      status?: string | null;
      created_at: string;
      deleted_at: string | null;
    }>('SELECT * FROM users WHERE email = $1', [email]);

    const user = result.rows[0];
    if (!user || user.deleted_at || !verifyPassword(password, user.password_hash)) {
      const countRes = await db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users WHERE deleted_at IS NULL');
      const noUsersYet = Number(countRes.rows[0]?.cnt || 0) === 0;
      res.status(401).json({
        success: false,
        message: noUsersYet
          ? 'No account has been created on this server yet. Click "New here? Create an account" below to register.'
          : 'Invalid email or password.',
        code: 'INVALID_CREDENTIALS',
      });
      return;
    }

    if (user.status === 'disabled') {
      res.status(403).json({
        success: false,
        message: 'This account has been disabled by the administrator. Please contact your family admin.',
        code: 'ACCOUNT_DISABLED',
      });
      return;
    }

    const session = await createSession(user.id, deviceLabel);
    setSessionCookie(res, session.rawToken, session.expiresAt);

    await recordAuditEvent({
      actorId: user.id,
      action: 'account.login',
      entityType: 'user',
      entityId: user.id,
      metadata: { deviceLabel },
    });

    res.json({
      success: true,
      message: 'Signed in successfully.',
      data: {
        token: session.rawToken,
        user: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
          locale: user.locale,
          gamificationEnabled: user.gamification_enabled,
          isYouthAccount: user.is_youth_account,
          isSystemAdmin: Boolean(user.is_system_admin),
          status: user.status === 'disabled' ? 'disabled' : 'active',
          createdAt: new Date(user.created_at).toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to sign in right now.', code: 'LOGIN_ERROR' });
  }
});

router.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    if (req.sessionId) {
      await db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1', [req.sessionId]);
    }
    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'account.logout',
      entityType: 'user',
      entityId: req.user!.id,
    });
    res.clearCookie('kw_session', { path: '/' });
    res.json({ success: true, message: 'Signed out successfully.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to sign out.', code: 'LOGOUT_ERROR' });
  }
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ success: true, message: 'Session active.', data: { user: req.user } });
});

router.patch('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 120)
        : req.user!.displayName;
    const locale = typeof req.body?.locale === 'string' ? req.body.locale.slice(0, 16) : req.user!.locale;
    const gamificationEnabled =
      typeof req.body?.gamificationEnabled === 'boolean'
        ? req.body.gamificationEnabled
        : req.user!.gamificationEnabled;

    const currentNotif = req.user!.notificationPrefs || {
      invitations: true,
      approvals: true,
      mentions: true,
      questReminders: false,
      hideSensitiveOnLockScreen: true,
    };
    const incomingNotif = req.body?.notificationPrefs && typeof req.body.notificationPrefs === 'object'
      ? req.body.notificationPrefs
      : null;
    const notificationPrefs = incomingNotif
      ? {
          invitations: typeof incomingNotif.invitations === 'boolean' ? incomingNotif.invitations : currentNotif.invitations,
          approvals: typeof incomingNotif.approvals === 'boolean' ? incomingNotif.approvals : currentNotif.approvals,
          mentions: typeof incomingNotif.mentions === 'boolean' ? incomingNotif.mentions : currentNotif.mentions,
          questReminders: typeof incomingNotif.questReminders === 'boolean' ? incomingNotif.questReminders : currentNotif.questReminders,
          hideSensitiveOnLockScreen:
            typeof incomingNotif.hideSensitiveOnLockScreen === 'boolean'
              ? incomingNotif.hideSensitiveOnLockScreen
              : currentNotif.hideSensitiveOnLockScreen,
        }
      : currentNotif;

    await db.query(
      'UPDATE users SET display_name = $1, locale = $2, gamification_enabled = $3, notification_prefs = $4::jsonb, updated_at = NOW() WHERE id = $5',
      [displayName, locale, gamificationEnabled, JSON.stringify(notificationPrefs), req.user!.id]
    );

    res.json({
      success: true,
      message: 'Account preferences updated.',
      data: {
        user: { ...req.user!, displayName, locale, gamificationEnabled, notificationPrefs },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update preferences.', code: 'UPDATE_USER_ERROR' });
  }
});

router.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({ success: false, message: 'New password must be at least 8 characters.', code: 'WEAK_PASSWORD' });
      return;
    }
    const db = await getDb();
    const userRes = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
      req.user!.id,
    ]);
    if (!userRes.rows[0] || !verifyPassword(currentPassword, userRes.rows[0].password_hash)) {
      res.status(401).json({ success: false, message: 'Current password is incorrect.', code: 'INVALID_PASSWORD' });
      return;
    }
    await db.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
      hashPassword(newPassword),
      req.user!.id,
    ]);
    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'account.password_changed',
      entityType: 'user',
      entityId: req.user!.id,
    });
    res.json({ success: true, message: 'Password updated successfully.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to change password.', code: 'PASSWORD_ERROR' });
  }
});

router.get('/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      id: string;
      device_label: string;
      created_at: string;
      last_active_at: string;
      expires_at: string;
    }>(
      `SELECT id, device_label, created_at, last_active_at, expires_at
       FROM sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
       ORDER BY last_active_at DESC`,
      [req.user!.id]
    );
    res.json({
      success: true,
      message: 'Active sessions retrieved.',
      data: {
        sessions: result.rows.map((s) => ({
          id: s.id,
          deviceLabel: s.device_label,
          createdAt: new Date(s.created_at).toISOString(),
          lastActiveAt: new Date(s.last_active_at).toISOString(),
          expiresAt: new Date(s.expires_at).toISOString(),
          isCurrent: s.id === req.sessionId,
        })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load sessions.', code: 'SESSIONS_ERROR' });
  }
});

router.delete('/sessions/:sessionId', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    await db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2', [
      req.params.sessionId,
      req.user!.id,
    ]);
    res.json({ success: true, message: 'Session revoked.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to revoke session.', code: 'REVOKE_ERROR' });
  }
});

// User's own contact details & address (private by default; user controls visibility & specific members)
router.get('/contact', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      user_id: string;
      phone: string;
      secondary_phone: string;
      contact_email: string;
      street_address: string;
      place_summary: string;
      postal_code: string;
      visibility: string;
      shared_user_ids: string[];
      updated_at: string;
    }>('SELECT * FROM user_contact_profiles WHERE user_id = $1', [req.user!.id]);

    const row = result.rows[0];
    res.json({
      success: true,
      message: 'Contact details loaded.',
      data: {
        contact: row
          ? {
              userId: row.user_id,
              phone: row.phone,
              secondaryPhone: row.secondary_phone,
              contactEmail: row.contact_email,
              streetAddress: row.street_address,
              placeSummary: row.place_summary,
              postalCode: row.postal_code,
              visibility: row.visibility,
              sharedUserIds: Array.isArray(row.shared_user_ids) ? row.shared_user_ids : [],
              updatedAt: new Date(row.updated_at).toISOString(),
            }
          : {
              userId: req.user!.id,
              phone: '',
              secondaryPhone: '',
              contactEmail: '',
              streetAddress: '',
              placeSummary: '',
              postalCode: '',
              visibility: 'private',
              sharedUserIds: [],
              updatedAt: new Date().toISOString(),
            },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load contact details.', code: 'CONTACT_GET_ERROR' });
  }
});

router.put('/contact', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const visibility = String(req.body?.visibility || 'private');
    if (!['private', 'specific_members', 'tree_members', 'public'].includes(visibility)) {
      res.status(400).json({ success: false, message: 'Invalid visibility option.', code: 'INVALID_VISIBILITY' });
      return;
    }

    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    const secondaryPhone = String(req.body?.secondaryPhone || '').trim().slice(0, 40);
    const contactEmail = String(req.body?.contactEmail || '').trim().slice(0, 160);
    const streetAddress = String(req.body?.streetAddress || '').trim().slice(0, 240);
    const placeSummary = String(req.body?.placeSummary || '').trim().slice(0, 240);
    const postalCode = String(req.body?.postalCode || '').trim().slice(0, 32);
    const sharedUserIds = Array.isArray(req.body?.sharedUserIds)
      ? Array.from(new Set(req.body.sharedUserIds.map((id: unknown) => String(id).trim()).filter(Boolean)))
      : [];

    const db = await getDb();
    await db.query(
      `INSERT INTO user_contact_profiles (
         user_id, phone, secondary_phone, contact_email, street_address, place_summary, postal_code, visibility, shared_user_ids, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         phone = EXCLUDED.phone,
         secondary_phone = EXCLUDED.secondary_phone,
         contact_email = EXCLUDED.contact_email,
         street_address = EXCLUDED.street_address,
         place_summary = EXCLUDED.place_summary,
         postal_code = EXCLUDED.postal_code,
         visibility = EXCLUDED.visibility,
         shared_user_ids = EXCLUDED.shared_user_ids,
         updated_at = NOW()`,
      [
        req.user!.id,
        phone,
        secondaryPhone,
        contactEmail,
        streetAddress,
        placeSummary,
        postalCode,
        visibility,
        JSON.stringify(sharedUserIds),
      ]
    );

    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'account.contact_updated',
      entityType: 'user_contact',
      entityId: req.user!.id,
      afterState: { visibility, sharedMemberCount: sharedUserIds.length },
    });

    res.json({
      success: true,
      message: 'Your contact details and privacy settings have been saved.',
      data: {
        contact: {
          userId: req.user!.id,
          phone,
          secondaryPhone,
          contactEmail,
          streetAddress,
          placeSummary,
          postalCode,
          visibility,
          sharedUserIds,
          updatedAt: new Date().toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to save contact details.', code: 'CONTACT_SAVE_ERROR' });
  }
});

// Public contact card endpoint (ONLY returns data when the user explicitly opted into visibility = 'public')
router.get('/public-contact/:userId', async (req, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      user_id: string;
      display_name: string;
      phone: string;
      secondary_phone: string;
      contact_email: string;
      street_address: string;
      place_summary: string;
      postal_code: string;
      visibility: string;
      updated_at: string;
    }>(
      `SELECT c.*, u.display_name
       FROM user_contact_profiles c
       JOIN users u ON u.id = c.user_id
       WHERE c.user_id = $1 AND c.visibility = 'public' AND u.deleted_at IS NULL`,
      [req.params.userId]
    );
    const row = result.rows[0];
    if (!row) {
      res.status(404).json({
        success: false,
        message: 'Contact card is private or does not exist.',
        code: 'CONTACT_NOT_PUBLIC',
      });
      return;
    }
    res.json({
      success: true,
      message: 'Public contact card loaded.',
      data: {
        contact: {
          userId: row.user_id,
          displayName: row.display_name,
          phone: row.phone,
          secondaryPhone: row.secondary_phone,
          contactEmail: row.contact_email,
          streetAddress: row.street_address,
          placeSummary: row.place_summary,
          postalCode: row.postal_code,
          visibility: row.visibility,
          updatedAt: new Date(row.updated_at).toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load contact card.', code: 'PUBLIC_CONTACT_ERROR' });
  }
});

router.delete('/account', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body?.confirm !== 'DELETE_MY_ACCOUNT') {
      res.status(400).json({
        success: false,
        message: 'Please confirm account deletion by sending confirm: "DELETE_MY_ACCOUNT".',
        code: 'CONFIRMATION_REQUIRED',
      });
      return;
    }
    const db = await getDb();
    // Prevent orphaning owned trees with other members
    const owned = await db.query<{ id: string; name: string }>(
      'SELECT id, name FROM family_trees WHERE owner_id = $1 AND deleted_at IS NULL',
      [req.user!.id]
    );
    if (owned.rows.length > 0) {
      res.status(409).json({
        success: false,
        message: 'Transfer ownership or delete your owned family trees before deleting your account.',
        code: 'OWNED_TREES_EXIST',
      });
      return;
    }

    await db.query('UPDATE users SET deleted_at = NOW() WHERE id = $1', [req.user!.id]);
    await db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1', [req.user!.id]);
    await recordAuditEvent({
      actorId: req.user!.id,
      action: 'account.deleted',
      entityType: 'user',
      entityId: req.user!.id,
    });
    res.clearCookie('kw_session', { path: '/' });
    res.json({ success: true, message: 'Account scheduled for deletion and all sessions revoked.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to delete account.', code: 'DELETE_ACCOUNT_ERROR' });
  }
});

export default router;
