import crypto from 'node:crypto';
import { getDb } from '../db/client.ts';
import type { QuestDefinition, QuestProgress } from '../../shared/types.ts';

export const QUEST_CATALOG: QuestDefinition[] = [
  {
    id: 'quest_first_source',
    title: 'Source Finder',
    description: 'Attach a documentary, oral-history, or photo source to ground a family fact.',
    category: 'sources',
    badgeName: 'Source Finder',
    targetCount: 1,
    youthFriendly: true,
  },
  {
    id: 'quest_consented_story',
    title: 'Story Keeper',
    description: 'Preserve a consented family memory or oral history story.',
    category: 'stories',
    badgeName: 'Story Keeper',
    targetCount: 1,
    youthFriendly: true,
  },
  {
    id: 'quest_collaborative_review',
    title: 'Careful Reviewer',
    description: 'Review a relative’s suggestion or submit an evidenced suggestion.',
    category: 'collaboration',
    badgeName: 'Careful Reviewer',
    targetCount: 1,
    youthFriendly: true,
  },
  {
    id: 'quest_resolve_conflict',
    title: 'Harmony Builder',
    description: 'Resolve a synchronization or record conflict transparently without losing context.',
    category: 'collaboration',
    badgeName: 'Harmony Builder',
    targetCount: 1,
    youthFriendly: false,
  },
  {
    id: 'quest_three_sources',
    title: 'Heritage Archivist',
    description: 'Link 3 separate sources across your family tree over time.',
    category: 'sources',
    badgeName: 'Heritage Archivist',
    targetCount: 3,
    youthFriendly: true,
  },
];

// Anti-spam cooldown (diminishing returns): prevents rapid repetitive farming
const CREDIT_COOLDOWN_MS = 1000;

export async function creditQuestAction(
  userId: string,
  treeId: string,
  action: 'source_added' | 'story_added' | 'suggestion_activity' | 'conflict_resolved'
): Promise<void> {
  const db = await getDb();
  const userRes = await db.query<{ gamification_enabled: boolean }>(
    'SELECT gamification_enabled FROM users WHERE id = $1',
    [userId]
  );
  if (!userRes.rows[0]?.gamification_enabled) return;

  const matchingQuestIds: string[] = [];
  if (action === 'source_added') matchingQuestIds.push('quest_first_source', 'quest_three_sources');
  if (action === 'story_added') matchingQuestIds.push('quest_consented_story');
  if (action === 'suggestion_activity') matchingQuestIds.push('quest_collaborative_review');
  if (action === 'conflict_resolved') matchingQuestIds.push('quest_resolve_conflict');

  for (const questId of matchingQuestIds) {
    const def = QUEST_CATALOG.find((q) => q.id === questId);
    if (!def) continue;

    const existing = await db.query<{
      id: string;
      current_count: number;
      completed: boolean;
      last_credited_at: string | null;
    }>(
      'SELECT id, current_count, completed, last_credited_at FROM quest_progress WHERE user_id = $1 AND tree_id = $2 AND quest_id = $3',
      [userId, treeId, questId]
    );

    const row = existing.rows[0];
    if (row) {
      if (row.completed) continue;
      if (row.last_credited_at && Date.now() - new Date(row.last_credited_at).getTime() < CREDIT_COOLDOWN_MS) {
        continue;
      }
      const nextCount = row.current_count + 1;
      const done = nextCount >= def.targetCount;
      await db.query(
        `UPDATE quest_progress
         SET current_count = $1, completed = $2, completed_at = CASE WHEN $2 THEN NOW() ELSE completed_at END, last_credited_at = NOW()
         WHERE id = $3`,
        [nextCount, done, row.id]
      );
    } else {
      const done = 1 >= def.targetCount;
      await db.query(
        `INSERT INTO quest_progress (id, user_id, tree_id, quest_id, current_count, completed, completed_at, private_only, last_credited_at)
         VALUES ($1, $2, $3, $4, 1, $5, $6, TRUE, NOW())`,
        [`qp_${crypto.randomUUID()}`, userId, treeId, questId, done, done ? new Date().toISOString() : null]
      );
    }
  }
}

export async function getUserQuestProgress(
  userId: string,
  treeId: string,
  isYouth: boolean
): Promise<QuestProgress[]> {
  const db = await getDb();
  const res = await db.query<{
    quest_id: string;
    current_count: number;
    completed: boolean;
    completed_at: string | null;
    private_only: boolean;
  }>(
    'SELECT quest_id, current_count, completed, completed_at, private_only FROM quest_progress WHERE user_id = $1 AND tree_id = $2',
    [userId, treeId]
  );

  const byId = new Map(res.rows.map((r) => [r.quest_id, r]));

  return QUEST_CATALOG.filter((q) => !isYouth || q.youthFriendly).map((def) => {
    const p = byId.get(def.id);
    return {
      questId: def.id,
      title: def.title,
      description: def.description,
      category: def.category,
      badgeName: def.badgeName,
      currentCount: p?.current_count ?? 0,
      targetCount: def.targetCount,
      completed: p?.completed ?? false,
      completedAt: p?.completed_at ? new Date(p.completed_at).toISOString() : null,
      privateOnly: p?.private_only ?? true,
    };
  });
}
