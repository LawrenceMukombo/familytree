import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/client.ts';
import type { TreeRole, User } from '../../shared/types.ts';

export interface AuthenticatedRequest extends Request {
  user?: User;
  sessionId?: string;
  treeRole?: TreeRole;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function extractSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.kw_session;
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  // EventSource (SSE) and authorized <img> media streams pass session token via query when cookies are unavailable (e.g. native clients)
  const allowQueryToken =
    req.path.endsWith('/sync/stream') ||
    (req.method === 'GET' && req.path.includes('/media/') && req.path.endsWith('/content'));
  if (allowQueryToken && typeof req.query.token === 'string' && req.query.token.length > 0) {
    return req.query.token;
  }
  return null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = extractSessionToken(req);
    if (!rawToken) {
      res.status(401).json({
        success: false,
        message: 'Authentication required. Please sign in.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const db = await getDb();
    const result = await db.query<{
      session_id: string;
      expires_at: string;
      revoked_at: string | null;
      id: string;
      email: string;
      display_name: string;
      locale: string;
      gamification_enabled: boolean;
      is_youth_account: boolean;
      is_system_admin?: boolean;
      status?: string | null;
      notification_prefs?: Record<string, boolean> | null;
      created_at: string;
      deleted_at: string | null;
    }>(
      `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
              u.id, u.email, u.display_name, u.locale, u.gamification_enabled,
              u.is_youth_account, u.is_system_admin, u.status, u.notification_prefs, u.created_at, u.deleted_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1`,
      [tokenHash]
    );

    const row = result.rows[0];
    if (!row || row.revoked_at || row.deleted_at || new Date(row.expires_at).getTime() <= Date.now()) {
      res.status(401).json({
        success: false,
        message: 'Your session has expired. Please sign in again.',
        code: 'SESSION_EXPIRED',
      });
      return;
    }

    if (row.status === 'disabled') {
      res.status(403).json({
        success: false,
        message: 'This account has been disabled by the administrator.',
        code: 'ACCOUNT_DISABLED',
      });
      return;
    }

    await db.query('UPDATE sessions SET last_active_at = NOW() WHERE id = $1', [row.session_id]);

    req.sessionId = row.session_id;
    req.user = {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      locale: row.locale,
      gamificationEnabled: row.gamification_enabled,
      isYouthAccount: row.is_youth_account,
      isSystemAdmin: Boolean(row.is_system_admin),
      status: row.status === 'disabled' ? 'disabled' : 'active',
      notificationPrefs: {
        invitations: row.notification_prefs?.invitations ?? true,
        approvals: row.notification_prefs?.approvals ?? true,
        mentions: row.notification_prefs?.mentions ?? true,
        questReminders: row.notification_prefs?.questReminders ?? false,
        hideSensitiveOnLockScreen: row.notification_prefs?.hideSensitiveOnLockScreen ?? true,
      },
      createdAt: new Date(row.created_at).toISOString(),
    };
    next();
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to verify authentication session.',
      code: 'AUTH_ERROR',
    });
  }
}

export function requireSystemAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user?.isSystemAdmin) {
    res.status(403).json({
      success: false,
      message: 'System Administrator privileges are required for this action.',
      code: 'ADMIN_REQUIRED',
    });
    return;
  }
  next();
}
