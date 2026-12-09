import type { Response, NextFunction } from 'express';
import { getDb } from '../db/client.ts';
import type { TreeRole } from '../../shared/types.ts';
import { ROLE_RANK } from '../../shared/validation.ts';
import type { AuthenticatedRequest } from './auth.ts';

export async function getUserTreeRole(treeId: string, userId: string): Promise<TreeRole | null> {
  const db = await getDb();
  const res = await db.query<{ role: TreeRole }>(
    `SELECT m.role
     FROM tree_memberships m
     JOIN family_trees t ON t.id = m.tree_id
     WHERE m.tree_id = $1 AND m.user_id = $2 AND m.status = 'active' AND t.deleted_at IS NULL`,
    [treeId, userId]
  );
  return res.rows[0]?.role ?? null;
}

export function requireTreeRole(minRole: TreeRole) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const treeId = req.params.treeId || req.body?.treeId || (req.query.treeId as string);
      if (!treeId || !req.user) {
        res.status(400).json({
          success: false,
          message: 'Family tree identifier is required.',
          code: 'TREE_ID_REQUIRED',
        });
        return;
      }

      const role = await getUserTreeRole(String(treeId), req.user.id);
      if (!role) {
        res.status(403).json({
          success: false,
          message: 'You do not have permission to access this family tree.',
          code: 'FORBIDDEN_TREE_ACCESS',
        });
        return;
      }

      if (ROLE_RANK[role] < ROLE_RANK[minRole]) {
        res.status(403).json({
          success: false,
          message: `This action requires at least "${minRole}" access. Your role is "${role}".`,
          code: 'INSUFFICIENT_ROLE',
        });
        return;
      }

      req.treeRole = role;
      next();
    } catch {
      res.status(500).json({
        success: false,
        message: 'Unable to verify family tree permissions.',
        code: 'RBAC_ERROR',
      });
    }
  };
}
