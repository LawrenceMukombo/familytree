import crypto from 'node:crypto';
import { getDb } from '../db/client.ts';
import { broadcastTreeChange } from './syncBroadcaster.ts';

export async function recordAuditEvent(params: {
  treeId?: string | null;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}): Promise<string> {
  const db = await getDb();
  const id = `aud_${crypto.randomUUID()}`;
  await db.query(
    `INSERT INTO audit_events (id, tree_id, actor_id, action, entity_type, entity_id, before_state, after_state, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)`,
    [
      id,
      params.treeId ?? null,
      params.actorId,
      params.action,
      params.entityType,
      params.entityId,
      params.beforeState ? JSON.stringify(params.beforeState) : null,
      params.afterState ? JSON.stringify(params.afterState) : null,
      JSON.stringify(params.metadata ?? {}),
    ]
  );
  if (params.treeId) {
    broadcastTreeChange(params.treeId, params.action);
  }
  return id;
}
