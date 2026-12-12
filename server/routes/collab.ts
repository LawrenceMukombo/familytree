import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/client.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { requireTreeRole } from '../middleware/rbac.ts';
import { recordAuditEvent } from '../services/auditService.ts';
import { creditQuestAction, getUserQuestProgress } from '../services/questService.ts';
import { computeFieldDiffs, nameSimilarity } from '../../shared/validation.ts';
import { subscribeTreeSync } from '../services/syncBroadcaster.ts';
import type { SyncConflict, SyncOperation } from '../../shared/types.ts';

const router = Router({ mergeParams: true });

// ==================== CONTRIBUTIONS / SUGGESTIONS ====================

router.get('/contributions', requireAuth, requireTreeRole('viewer'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const rows = await db.query(
      `SELECT c.*, ua.display_name AS author_name, ur.display_name AS reviewer_name
       FROM contributions c
       LEFT JOIN users ua ON ua.id = c.author_id
       LEFT JOIN users ur ON ur.id = c.reviewer_id
       WHERE c.tree_id = $1
       ORDER BY c.created_at DESC`,
      [req.params.treeId]
    );
    res.json({
      success: true,
      message: 'Suggestions loaded.',
      data: {
        contributions: rows.rows.map((r) => ({
          id: r.id,
          treeId: r.tree_id,
          authorId: r.author_id,
          authorName: r.author_name || 'Member',
          targetType: r.target_type,
          targetId: r.target_id,
          actionType: r.action_type,
          proposedChange: r.proposed_change,
          rationale: r.rationale,
          sourceIds: Array.isArray(r.source_ids) ? r.source_ids : [],
          status: r.status,
          reviewerId: r.reviewer_id,
          reviewerName: r.reviewer_name || null,
          reviewNote: r.review_note || null,
          createdAt: new Date(String(r.created_at)).toISOString(),
          reviewedAt: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
        })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load suggestions.', code: 'CONTRIB_LIST_ERROR' });
  }
});

router.post('/contributions', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const targetType = String(req.body?.targetType || 'person');
    const actionType = req.body?.actionType === 'create' ? 'create' : 'update';
    const proposedChange = req.body?.proposedChange;
    const rationale = String(req.body?.rationale || '').trim();

    if (!proposedChange || typeof proposedChange !== 'object') {
      res.status(400).json({ success: false, message: 'Proposed changes are required.', code: 'INVALID_CONTRIB' });
      return;
    }
    if (!rationale) {
      res.status(400).json({
        success: false,
        message: 'Please include a brief rationale or source note explaining your suggestion.',
        code: 'RATIONALE_REQUIRED',
      });
      return;
    }

    const id = `cnt_${crypto.randomUUID()}`;
    const db = await getDb();
    await db.query(
      `INSERT INTO contributions (id, tree_id, author_id, target_type, target_id, action_type, proposed_change, rationale, source_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9::jsonb)`,
      [
        id,
        req.params.treeId,
        req.user!.id,
        targetType,
        req.body?.targetId || null,
        actionType,
        JSON.stringify(proposedChange),
        rationale.slice(0, 2000),
        JSON.stringify(Array.isArray(req.body?.sourceIds) ? req.body.sourceIds : []),
      ]
    );

    await creditQuestAction(req.user!.id, String(req.params.treeId), 'suggestion_activity');
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'contribution.submitted',
      entityType: 'contribution',
      entityId: id,
      afterState: { targetType, actionType },
    });

    res.status(201).json({ success: true, message: 'Suggestion submitted for family review.', data: { id } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to submit suggestion.', code: 'CONTRIB_CREATE_ERROR' });
  }
});

router.post('/contributions/:contribId/review', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const decision = String(req.body?.decision || '');
    if (!['accepted', 'rejected', 'clarification_requested'].includes(decision)) {
      res.status(400).json({
        success: false,
        message: 'Decision must be accepted, rejected, or clarification_requested.',
        code: 'INVALID_DECISION',
      });
      return;
    }

    const db = await getDb();
    const treeId = String(req.params.treeId);
    const existing = await db.query<{
      id: string;
      author_id: string;
      target_type: string;
      target_id: string | null;
      action_type: string;
      proposed_change: Record<string, unknown>;
      status: string;
    }>('SELECT * FROM contributions WHERE id = $1 AND tree_id = $2', [req.params.contribId, treeId]);

    const contrib = existing.rows[0];
    if (!contrib) {
      res.status(404).json({ success: false, message: 'Suggestion not found.', code: 'NOT_FOUND' });
      return;
    }

    // Apply accepted person suggestion directly and safely
    if (decision === 'accepted' && contrib.target_type === 'person') {
      const ch = contrib.proposed_change;
      if (contrib.action_type === 'create' && typeof ch.displayName === 'string' && ch.displayName.trim()) {
        const personId = `per_${crypto.randomUUID()}`;
        await db.query(
          `INSERT INTO people (id, tree_id, display_name, given_name, family_name, birth_place, notes, life_status, visibility, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'tree_members',$9,$10)`,
          [
            personId,
            treeId,
            String(ch.displayName).trim(),
            String(ch.givenName || ''),
            String(ch.familyName || ''),
            String(ch.birthPlace || ''),
            String(ch.notes || ''),
            ['living', 'deceased', 'unknown'].includes(String(ch.lifeStatus)) ? String(ch.lifeStatus) : 'living',
            contrib.author_id,
            req.user!.id,
          ]
        );
      } else if (contrib.action_type === 'update' && contrib.target_id) {
        await db.query(
          `UPDATE people
           SET display_name = COALESCE($1, display_name),
               birth_place = COALESCE($2, birth_place),
               death_place = COALESCE($3, death_place),
               notes = COALESCE($4, notes),
               version = version + 1,
               updated_by = $5,
               updated_at = NOW()
           WHERE id = $6 AND tree_id = $7`,
          [
            ch.displayName ?? null,
            ch.birthPlace ?? null,
            ch.deathPlace ?? null,
            ch.notes ?? null,
            req.user!.id,
            contrib.target_id,
            treeId,
          ]
        );
      }
    }

    await db.query(
      `UPDATE contributions
       SET status = $1, reviewer_id = $2, review_note = $3, reviewed_at = NOW()
       WHERE id = $4 AND tree_id = $5`,
      [decision, req.user!.id, String(req.body?.reviewNote || '').slice(0, 1000), req.params.contribId, treeId]
    );

    await creditQuestAction(req.user!.id, treeId, 'suggestion_activity');
    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: `contribution.${decision}`,
      entityType: 'contribution',
      entityId: String(req.params.contribId),
      afterState: { decision, authorId: contrib.author_id, reviewNote: req.body?.reviewNote || '' },
    });

    res.json({ success: true, message: `Suggestion marked as ${decision.replace('_', ' ')}.` });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to review suggestion.', code: 'REVIEW_ERROR' });
  }
});

// ==================== LIVE CROSS-DEVICE SYNC STREAM (SSE) ====================

router.get('/sync/stream', requireAuth, requireTreeRole('youth'), (req: AuthenticatedRequest, res) => {
  const treeId = String(req.params.treeId);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ treeId, connectedAt: new Date().toISOString() })}\n\n`);
  const unsubscribe = subscribeTreeSync(treeId, res);
  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
      unsubscribe();
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

// ==================== OFFLINE SYNCHRONIZATION ====================

router.post('/sync', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const treeId = String(req.params.treeId);
    const operations = Array.isArray(req.body?.operations) ? (req.body.operations as SyncOperation[]) : [];
    const db = await getDb();

    const applied: string[] = [];
    const conflicts: SyncConflict[] = [];

    for (const op of operations) {
      if (!op?.opId || !op?.entityId) continue;

      // Idempotency check
      const prev = await db.query('SELECT op_id FROM sync_operations WHERE op_id = $1', [op.opId]);
      if (prev.rows.length > 0) {
        applied.push(op.opId);
        continue;
      }

      if (op.entityType === 'person' && op.action === 'upsert') {
        const existingRes = await db.query<{
          id: string;
          display_name: string;
          birth_place: string;
          death_place: string;
          notes: string;
          life_status: string;
          version: number;
          updated_by: string;
          updated_at: string;
        }>('SELECT * FROM people WHERE id = $1 AND tree_id = $2', [op.entityId, treeId]);

        const existing = existingRes.rows[0];
        const p = op.payload || {};

        if (existing) {
          // Conflict detection: server version advanced since client edited
          if (typeof op.baseVersion === 'number' && existing.version > op.baseVersion && !p._forceResolve) {
            const serverRecord = {
              displayName: existing.display_name,
              birthPlace: existing.birth_place,
              deathPlace: existing.death_place,
              notes: existing.notes,
              lifeStatus: existing.life_status,
            };
            const diffs = computeFieldDiffs(p, serverRecord, [
              'displayName',
              'birthPlace',
              'deathPlace',
              'notes',
              'lifeStatus',
            ]);
            if (diffs.length > 0) {
              const updater = await db.query<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1', [
                existing.updated_by,
              ]);
              conflicts.push({
                opId: op.opId,
                entityType: 'person',
                entityId: op.entityId,
                fieldDiffs: diffs,
                serverVersion: existing.version,
                serverUpdatedBy: updater.rows[0]?.display_name || 'Another member',
                serverUpdatedAt: new Date(existing.updated_at).toISOString(),
                localPayload: p,
                serverRecord,
              });
              continue;
            }
          }

          await db.query(
            `UPDATE people
             SET display_name = COALESCE($1, display_name),
                 birth_place = COALESCE($2, birth_place),
                 death_place = COALESCE($3, death_place),
                 notes = COALESCE($4, notes),
                 life_status = COALESCE($5, life_status),
                 version = version + 1,
                 updated_by = $6,
                 updated_at = NOW()
             WHERE id = $7 AND tree_id = $8`,
            [
              p.displayName ?? null,
              p.birthPlace ?? null,
              p.deathPlace ?? null,
              p.notes ?? null,
              p.lifeStatus ?? null,
              req.user!.id,
              op.entityId,
              treeId,
            ]
          );

          if (p._forceResolve) {
            await creditQuestAction(req.user!.id, treeId, 'conflict_resolved');
            await recordAuditEvent({
              treeId,
              actorId: req.user!.id,
              action: 'sync.conflict_resolved',
              entityType: 'person',
              entityId: op.entityId,
              afterState: p,
            });
          }
        } else {
          await db.query(
            `INSERT INTO people (id, tree_id, display_name, given_name, birth_place, notes, life_status, visibility, created_by, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'tree_members',$8,$8)`,
            [
              op.entityId,
              treeId,
              String(p.displayName || 'Unnamed Person'),
              String(p.givenName || ''),
              String(p.birthPlace || ''),
              String(p.notes || ''),
              ['living', 'deceased', 'unknown'].includes(String(p.lifeStatus)) ? String(p.lifeStatus) : 'living',
              req.user!.id,
            ]
          );
        }

        await db.query(
          `INSERT INTO sync_operations (op_id, tree_id, user_id, entity_type, entity_id, status)
           VALUES ($1,$2,$3,$4,$5,'applied') ON CONFLICT DO NOTHING`,
          [op.opId, treeId, req.user!.id, op.entityType, op.entityId]
        );
        applied.push(op.opId);
      } else if (op.entityType === 'relationship' && op.action === 'upsert') {
        const p = op.payload || {};
        if (p.personAId && p.personBId && p.type) {
          await db.query(
            `INSERT INTO relationships (id, tree_id, person_a_id, person_b_id, type, status, confidence, notes, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (id) DO UPDATE SET type = EXCLUDED.type, status = EXCLUDED.status, notes = EXCLUDED.notes, updated_at = NOW()`,
            [
              op.entityId,
              treeId,
              String(p.personAId),
              String(p.personBId),
              String(p.type),
              String(p.status || 'active'),
              String(p.confidence || 'unsourced'),
              String(p.notes || ''),
              req.user!.id,
            ]
          );
          await db.query(
            `INSERT INTO sync_operations (op_id, tree_id, user_id, entity_type, entity_id, status)
             VALUES ($1,$2,$3,$4,$5,'applied') ON CONFLICT DO NOTHING`,
            [op.opId, treeId, req.user!.id, op.entityType, op.entityId]
          );
          applied.push(op.opId);
        }
      } else if (op.entityType === 'story' && op.action === 'upsert') {
        const p = op.payload || {};
        if (p.title && p.body) {
          await db.query(
            `INSERT INTO stories (id, tree_id, title, body, story_type, person_ids, visibility, consented, created_by)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
             ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, updated_at = NOW()`,
            [
              op.entityId,
              treeId,
              String(p.title).slice(0, 200),
              String(p.body).slice(0, 20000),
              String(p.storyType || 'memory'),
              JSON.stringify(Array.isArray(p.personIds) ? p.personIds : []),
              String(p.visibility || 'tree_members'),
              p.consented !== false,
              req.user!.id,
            ]
          );
          await db.query(
            `INSERT INTO sync_operations (op_id, tree_id, user_id, entity_type, entity_id, status)
             VALUES ($1,$2,$3,$4,$5,'applied') ON CONFLICT DO NOTHING`,
            [op.opId, treeId, req.user!.id, op.entityType, op.entityId]
          );
          applied.push(op.opId);
        }
      } else if (op.entityType === 'source' && op.action === 'upsert') {
        const p = op.payload || {};
        if (p.title) {
          await db.query(
            `INSERT INTO sources (id, tree_id, source_type, title, citation, created_by)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (id) DO NOTHING`,
            [
              op.entityId,
              treeId,
              String(p.sourceType || 'family_document'),
              String(p.title).slice(0, 200),
              String(p.citation || '').slice(0, 2000),
              req.user!.id,
            ]
          );
          await db.query(
            `INSERT INTO sync_operations (op_id, tree_id, user_id, entity_type, entity_id, status)
             VALUES ($1,$2,$3,$4,$5,'applied') ON CONFLICT DO NOTHING`,
            [op.opId, treeId, req.user!.id, op.entityType, op.entityId]
          );
          applied.push(op.opId);
        }
      }
    }

    res.json({
      success: true,
      message: conflicts.length > 0 ? 'Sync completed with conflicts requiring review.' : 'All changes synchronized.',
      data: { applied, conflicts, serverTime: new Date().toISOString() },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Synchronization failed; your local edits remain safe.', code: 'SYNC_ERROR' });
  }
});

// ==================== QUESTS & PROGRESS ====================

router.get('/quests', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const quests = await getUserQuestProgress(req.user!.id, String(req.params.treeId), req.user!.isYouthAccount);
    res.json({
      success: true,
      message: 'Private quest progress loaded.',
      data: {
        enabled: req.user!.gamificationEnabled,
        quests,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load quests.', code: 'QUESTS_ERROR' });
  }
});

// ==================== EXPORT & GEDCOM 5.5.1 ====================

router.get('/export/json', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const [tree, people, relationships, events, stories, sources, customFields, media] = await Promise.all([
      db.query('SELECT id, name, description, privacy_mode, locale, created_at FROM family_trees WHERE id = $1', [treeId]),
      db.query('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM life_events WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM stories WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM sources WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM custom_field_definitions WHERE tree_id = $1', [treeId]),
      db.query('SELECT id, file_name, mime_type, caption, album_name, visibility, created_at FROM media_assets WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
    ]);

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.exported_json',
      entityType: 'family_tree',
      entityId: treeId,
    });

    res.json({
      success: true,
      message: 'Full tree export generated.',
      data: {
        exportFormat: 'kinweave-json-v1.0',
        exportedAt: new Date().toISOString(),
        tree: tree.rows[0],
        people: people.rows,
        relationships: relationships.rows,
        events: events.rows,
        stories: stories.rows,
        sources: sources.rows,
        customFields: customFields.rows,
        media: media.rows,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to export tree.', code: 'EXPORT_ERROR' });
  }
});

router.get('/export/gedcom', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const [peopleRes, relRes, srcRes] = await Promise.all([
      db.query('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM sources WHERE tree_id = $1', [treeId]),
    ]);

    const lines: string[] = [
      '0 HEAD',
      '1 SOUR KINWEAVE',
      '2 VERS 1.0',
      '1 GEDC',
      '2 VERS 5.5.1',
      '2 FORM LINEAGE-LINKED',
      '1 CHAR UTF-8',
    ];

    const idToGed = new Map<string, string>();
    peopleRes.rows.forEach((p, idx) => {
      const gid = `@I${idx + 1}@`;
      idToGed.set(String(p.id), gid);
      lines.push(`0 ${gid} INDI`);
      lines.push(`1 NAME ${p.given_name || p.display_name} /${p.family_name || ''}/`);
      const bDate = (p.birth_date as { date?: string })?.date;
      if (bDate || p.birth_place) {
        lines.push('1 BIRT');
        if (bDate) lines.push(`2 DATE ${bDate}`);
        if (p.birth_place) lines.push(`2 PLAC ${p.birth_place}`);
      }
      if (p.life_status === 'deceased') {
        lines.push('1 DEAT Y');
        const dDate = (p.death_date as { date?: string })?.date;
        if (dDate) lines.push(`2 DATE ${dDate}`);
        if (p.death_place) lines.push(`2 PLAC ${p.death_place}`);
      }
      if (p.notes) {
        lines.push(`1 NOTE ${String(p.notes).replace(/\r?\n/g, ' ')}`);
      }
    });

    relRes.rows.forEach((r, idx) => {
      const a = idToGed.get(String(r.person_a_id));
      const b = idToGed.get(String(r.person_b_id));
      if (!a || !b) return;
      lines.push(`0 @F${idx + 1}@ FAM`);
      if (r.type === 'partner' || r.type === 'spouse') {
        lines.push(`1 HUSB ${a}`);
        lines.push(`1 WIFE ${b}`);
      } else {
        lines.push(`1 HUSB ${a}`);
        lines.push(`1 CHIL ${b}`);
      }
      lines.push(`1 NOTE Relationship type: ${r.type} (${r.confidence})`);
    });

    srcRes.rows.forEach((s, idx) => {
      lines.push(`0 @S${idx + 1}@ SOUR`);
      lines.push(`1 TITL ${s.title}`);
      if (s.citation) lines.push(`1 TEXT ${String(s.citation).replace(/\r?\n/g, ' ')}`);
    });

    lines.push('0 TRLR');

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.exported_gedcom',
      entityType: 'family_tree',
      entityId: treeId,
    });

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="family-tree-${treeId}.ged"`);
    res.send(lines.join('\n'));
  } catch {
    res.status(500).json({ success: false, message: 'Unable to export GEDCOM.', code: 'GEDCOM_ERROR' });
  }
});

// GEDCOM 5.5.1 import preview (parses INDI records and checks for potential duplicates before committing)
router.post('/import/gedcom-preview', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const gedcomText = String(req.body?.gedcomText || '');
    if (!gedcomText.trim()) {
      res.status(400).json({ success: false, message: 'Paste or upload GEDCOM content to preview.', code: 'EMPTY_GEDCOM' });
      return;
    }

    const db = await getDb();
    const existing = await db.query<{ display_name: string; aliases: string[] }>(
      'SELECT display_name, aliases FROM people WHERE tree_id = $1 AND deleted_at IS NULL',
      [req.params.treeId]
    );
    const existingNamesList = existing.rows.flatMap((r) => [
      r.display_name,
      ...(Array.isArray(r.aliases) ? r.aliases : []),
    ]);

    const parsedPeople: Array<{ displayName: string; birthDate?: string; duplicateWarning: boolean; matchedName?: string }> = [];
    let current: { displayName: string; birthDate?: string; duplicateWarning: boolean; matchedName?: string } | null = null;
    let inBirt = false;

    for (const rawLine of gedcomText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith('0 ') && line.endsWith(' INDI')) {
        if (current) parsedPeople.push(current);
        current = { displayName: 'Unnamed', duplicateWarning: false };
        inBirt = false;
      } else if (current && line.startsWith('1 NAME ')) {
        const clean = line.slice(7).replace(/\//g, '').replace(/\s+/g, ' ').trim();
        current.displayName = clean || 'Unnamed';
        const match = existingNamesList.find((en) => nameSimilarity(en, current!.displayName) >= 0.82);
        current.duplicateWarning = Boolean(match);
        if (match) current.matchedName = match;
      } else if (current && line.startsWith('1 BIRT')) {
        inBirt = true;
      } else if (current && inBirt && line.startsWith('2 DATE ')) {
        current.birthDate = line.slice(7).trim();
        inBirt = false;
      } else if (line.startsWith('1 ')) {
        inBirt = false;
      }
    }
    if (current) parsedPeople.push(current);

    if (req.body?.commit === true) {
      let imported = 0;
      for (const p of parsedPeople) {
        if (p.duplicateWarning) continue;
        await db.query(
          `INSERT INTO people (id, tree_id, display_name, birth_date, life_status, visibility, created_by, updated_by)
           VALUES ($1,$2,$3,$4::jsonb,'unknown','tree_members',$5,$5)`,
          [
            `per_${crypto.randomUUID()}`,
            req.params.treeId,
            p.displayName,
            JSON.stringify(p.birthDate ? { precision: 'approximate', date: p.birthDate } : { precision: 'not_researched' }),
            req.user!.id,
          ]
        );
        imported += 1;
      }
      res.json({
        success: true,
        message: `Imported ${imported} new people from GEDCOM (skipped ${parsedPeople.length - imported} potential duplicates).`,
        data: { imported, preview: parsedPeople },
      });
      return;
    }

    res.json({
      success: true,
      message: `Parsed ${parsedPeople.length} people from GEDCOM.`,
      data: {
        preview: parsedPeople,
        duplicateCount: parsedPeople.filter((p) => p.duplicateWarning).length,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to parse GEDCOM file.', code: 'GEDCOM_PARSE_ERROR' });
  }
});

// ==================== CSV EXPORT & IMPORT ====================

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && csvText[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

router.get('/export/csv', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const peopleRes = await db.query(
      'SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL ORDER BY display_name ASC',
      [treeId]
    );

    const headers = [
      'Display Name',
      'Given Name',
      'Middle Name',
      'Other Names',
      'Surname',
      'Aliases',
      'Gender',
      'Life Status',
      'Birth Date',
      'Birth Place',
      'Death Date',
      'Death Place',
      'NRC Number',
      'Notes',
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const p of peopleRes.rows) {
      const bDate = (p.birth_date as { date?: string; displayText?: string } | null)?.date || (p.birth_date as { displayText?: string } | null)?.displayText || '';
      const dDate = (p.death_date as { date?: string; displayText?: string } | null)?.date || (p.death_date as { displayText?: string } | null)?.displayText || '';
      const aliases = Array.isArray(p.aliases) ? (p.aliases as string[]).join('; ') : '';
      lines.push(
        [
          p.display_name,
          p.given_name,
          p.middle_name,
          p.other_names,
          p.family_name,
          aliases,
          p.sex_gender,
          p.life_status,
          bDate,
          p.birth_place,
          dDate,
          p.death_place,
          p.nrc_number || '',
          p.notes,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.exported_csv',
      entityType: 'family_tree',
      entityId: treeId,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="family-tree-${treeId}.csv"`);
    res.send(lines.join('\n'));
  } catch {
    res.status(500).json({ success: false, message: 'Unable to export CSV.', code: 'CSV_EXPORT_ERROR' });
  }
});

router.post('/import/csv', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const csvText = String(req.body?.csvText || '');
    if (!csvText.trim()) {
      res.status(400).json({ success: false, message: 'Upload or paste a CSV file to import.', code: 'EMPTY_CSV' });
      return;
    }

    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      res.status(400).json({ success: false, message: 'CSV must include a header row and at least one person row.', code: 'INVALID_CSV' });
      return;
    }

    const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const col = (...names: string[]) => headers.findIndex((h) => names.includes(h));
    const idxDisplay = col('displayname', 'fullname', 'name');
    const idxGiven = col('givenname', 'firstname', 'given');
    const idxMiddle = col('middlename', 'middle');
    const idxOther = col('othernames', 'othername', 'other');
    const idxFamily = col('surname', 'familyname', 'lastname', 'family');
    const idxGender = col('gender', 'sex', 'sexgender');
    const idxStatus = col('lifestatus', 'status');
    const idxBDate = col('birthdate', 'dob', 'born');
    const idxBPlace = col('birthplace', 'placeofbirth');
    const idxDDate = col('deathdate', 'dod', 'died');
    const idxDPlace = col('deathplace', 'placeofdeath');
    const idxNrc = col('nrcnumber', 'nrc', 'nationalid', 'idnumber');
    const idxNotes = col('notes', 'bio', 'biography');

    if (idxDisplay < 0 && idxGiven < 0) {
      res.status(400).json({
        success: false,
        message: 'CSV header must include a "Display Name", "Name", or "Given Name" column.',
        code: 'MISSING_NAME_COLUMN',
      });
      return;
    }

    const db = await getDb();
    const existing = await db.query<{ display_name: string; aliases: string[] }>(
      'SELECT display_name, aliases FROM people WHERE tree_id = $1 AND deleted_at IS NULL',
      [req.params.treeId]
    );
    const existingNames = existing.rows.flatMap((r) => [
      r.display_name,
      ...(Array.isArray(r.aliases) ? r.aliases : []),
    ]);

    const parsed: Array<{
      displayName: string;
      givenName: string;
      middleName: string;
      otherNames: string;
      familyName: string;
      sexGender: string;
      lifeStatus: string;
      birthDate: string;
      birthPlace: string;
      deathDate: string;
      deathPlace: string;
      nrcNumber: string;
      notes: string;
      duplicateWarning: boolean;
      matchedName?: string;
    }> = [];

    for (let i = 1; i < rows.length; i += 1) {
      const r = rows[i];
      const givenName = idxGiven >= 0 ? r[idxGiven] || '' : '';
      const middleName = idxMiddle >= 0 ? r[idxMiddle] || '' : '';
      const otherNames = idxOther >= 0 ? r[idxOther] || '' : '';
      const familyName = idxFamily >= 0 ? r[idxFamily] || '' : '';
      const displayName =
        (idxDisplay >= 0 && r[idxDisplay]) ||
        [givenName, middleName, otherNames, familyName].filter(Boolean).join(' ').trim();
      if (!displayName) continue;

      const rawStatus = (idxStatus >= 0 ? r[idxStatus] || '' : '').toLowerCase();
      const lifeStatus = rawStatus === 'deceased' || rawStatus === 'living' || rawStatus === 'unknown' ? rawStatus : 'living';
      const match = existingNames.find((en) => nameSimilarity(en, displayName) >= 0.85);

      parsed.push({
        displayName: displayName.slice(0, 160),
        givenName: givenName.slice(0, 80),
        middleName: middleName.slice(0, 80),
        otherNames: otherNames.slice(0, 80),
        familyName: familyName.slice(0, 80),
        sexGender: idxGender >= 0 ? (r[idxGender] || '').slice(0, 40) : '',
        lifeStatus,
        birthDate: idxBDate >= 0 ? r[idxBDate] || '' : '',
        birthPlace: idxBPlace >= 0 ? (r[idxBPlace] || '').slice(0, 160) : '',
        deathDate: idxDDate >= 0 ? r[idxDDate] || '' : '',
        deathPlace: idxDPlace >= 0 ? (r[idxDPlace] || '').slice(0, 160) : '',
        nrcNumber: idxNrc >= 0 ? (r[idxNrc] || '').trim().slice(0, 40) : '',
        notes: idxNotes >= 0 ? (r[idxNotes] || '').slice(0, 4000) : '',
        duplicateWarning: Boolean(match),
        matchedName: match,
      });
    }

    if (req.body?.commit === true) {
      let imported = 0;
      for (const p of parsed) {
        if (p.duplicateWarning) continue;
        await db.query(
          `INSERT INTO people (
             id, tree_id, display_name, given_name, middle_name, other_names, family_name,
             sex_gender, life_status, birth_date, birth_place, death_date, death_place, nrc_number, notes,
             visibility, created_by, updated_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12::jsonb,$13,$14,$15,'tree_members',$16,$16)`,
          [
            `per_${crypto.randomUUID()}`,
            req.params.treeId,
            p.displayName,
            p.givenName,
            p.middleName,
            p.otherNames,
            p.familyName,
            p.sexGender,
            p.lifeStatus,
            JSON.stringify(p.birthDate ? { precision: /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) ? 'exact' : 'approximate', date: p.birthDate } : { precision: 'not_researched' }),
            p.birthPlace,
            JSON.stringify(p.deathDate ? { precision: /^\d{4}-\d{2}-\d{2}$/.test(p.deathDate) ? 'exact' : 'approximate', date: p.deathDate } : { precision: p.lifeStatus === 'deceased' ? 'not_researched' : 'not_applicable' }),
            p.deathPlace,
            p.nrcNumber,
            p.notes,
            req.user!.id,
          ]
        );
        imported += 1;
      }

      await recordAuditEvent({
        treeId: String(req.params.treeId),
        actorId: req.user!.id,
        action: 'tree.imported_csv',
        entityType: 'family_tree',
        entityId: String(req.params.treeId),
        afterState: { imported, skippedDuplicates: parsed.length - imported },
      });

      res.json({
        success: true,
        message: `Imported ${imported} new people from CSV (skipped ${parsed.length - imported} potential duplicates).`,
        data: { imported, preview: parsed },
      });
      return;
    }

    res.json({
      success: true,
      message: `Parsed ${parsed.length} people from CSV.`,
      data: {
        preview: parsed,
        duplicateCount: parsed.filter((p) => p.duplicateWarning).length,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to parse CSV file.', code: 'CSV_PARSE_ERROR' });
  }
});

// Safe non-destructive merge of a KinWeave JSON export into the current active tree
router.post('/import/json-merge', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const payload = (req.body?.exportData ?? req.body) as Record<string, unknown>;
    if (!payload || !Array.isArray(payload.people)) {
      res.status(400).json({
        success: false,
        message: 'Invalid KinWeave JSON file. Expected a valid exported tree JSON.',
        code: 'INVALID_EXPORT_JSON',
      });
      return;
    }

    const db = await getDb();
    const treeId = String(req.params.treeId);

    const [existingPeopleRes, existingRelsRes, existingStoriesRes] = await Promise.all([
      db.query<{ id: string; display_name: string }>('SELECT id, display_name FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query<{ person_a_id: string; person_b_id: string; type: string }>(
        'SELECT person_a_id, person_b_id, type FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL',
        [treeId]
      ),
      db.query<{ title: string; body: string }>('SELECT title, body FROM stories WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
    ]);

    const personIdMap = new Map<string, string>();
    const existingPeople = [...existingPeopleRes.rows];
    let addedPeople = 0;
    let skippedPeople = 0;

    for (const p of payload.people as Record<string, unknown>[]) {
      const oldId = String(p.id || '');
      const dName = String(p.display_name || p.displayName || 'Unnamed').slice(0, 160);
      const matched = existingPeople.find((ep) => nameSimilarity(ep.display_name, dName) >= 0.92);
      if (matched) {
        if (oldId) personIdMap.set(oldId, matched.id);
        skippedPeople += 1;
        continue;
      }
      const newPid = `per_${crypto.randomUUID()}`;
      if (oldId) personIdMap.set(oldId, newPid);
      existingPeople.push({ id: newPid, display_name: dName });
      await db.query(
        `INSERT INTO people (
           id, tree_id, display_name, given_name, middle_name, other_names, family_name, aliases, sex_gender,
           life_status, birth_date, birth_place, death_date, death_place, notes, birth_order,
           visibility, custom_values, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18::jsonb,$19,$19)`,
        [
          newPid,
          treeId,
          dName,
          String(p.given_name || p.givenName || ''),
          String(p.middle_name || p.middleName || ''),
          String(p.other_names || p.otherNames || ''),
          String(p.family_name || p.familyName || ''),
          JSON.stringify(Array.isArray(p.aliases) ? p.aliases : []),
          String(p.sex_gender || p.sexGender || ''),
          ['living', 'deceased', 'unknown'].includes(String(p.life_status || p.lifeStatus))
            ? String(p.life_status || p.lifeStatus)
            : 'living',
          JSON.stringify(p.birth_date || p.birthDate || { precision: 'not_researched' }),
          String(p.birth_place || p.birthPlace || ''),
          JSON.stringify(p.death_date || p.deathDate || { precision: 'not_applicable' }),
          String(p.death_place || p.deathPlace || ''),
          String(p.notes || ''),
          p.birth_order !== undefined && p.birth_order !== null ? Number(p.birth_order) : null,
          String(p.visibility || 'tree_members'),
          JSON.stringify(p.custom_values || p.customValues || {}),
          req.user!.id,
        ]
      );
      addedPeople += 1;
    }

    const existingRelKeys = new Set(existingRelsRes.rows.map((r) => `${r.person_a_id}:${r.person_b_id}:${r.type}`));
    let addedRels = 0;
    const relationships = Array.isArray(payload.relationships) ? (payload.relationships as Record<string, unknown>[]) : [];
    for (const r of relationships) {
      const na = personIdMap.get(String(r.person_a_id || r.personAId || ''));
      const nb = personIdMap.get(String(r.person_b_id || r.personBId || ''));
      const type = String(r.type || 'biological_parent');
      if (!na || !nb || na === nb) continue;
      const key = `${na}:${nb}:${type}`;
      if (existingRelKeys.has(key)) continue;
      existingRelKeys.add(key);
      await db.query(
        `INSERT INTO relationships (
           id, tree_id, person_a_id, person_b_id, type, status, start_date, end_date,
           confidence, notes, source_ids, custom_values, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,'[]'::jsonb,$11::jsonb,$12)`,
        [
          `rel_${crypto.randomUUID()}`,
          treeId,
          na,
          nb,
          type,
          String(r.status || 'active'),
          r.start_date || r.startDate ? JSON.stringify(r.start_date || r.startDate) : null,
          r.end_date || r.endDate ? JSON.stringify(r.end_date || r.endDate) : null,
          String(r.confidence || 'unsourced'),
          String(r.notes || ''),
          JSON.stringify(r.custom_values || r.customValues || {}),
          req.user!.id,
        ]
      );
      addedRels += 1;
    }

    const existingStoryKeys = new Set(
      existingStoriesRes.rows.map((s) => `${s.title.trim().toLowerCase()}::${s.body.trim().toLowerCase()}`)
    );
    let addedStories = 0;
    const stories = Array.isArray(payload.stories) ? (payload.stories as Record<string, unknown>[]) : [];
    for (const s of stories) {
      if (s.deleted_at) continue;
      const title = String(s.title || 'Family Story').slice(0, 200);
      const body = String(s.body || '');
      const storyKey = `${title.trim().toLowerCase()}::${body.trim().toLowerCase()}`;
      if (existingStoryKeys.has(storyKey)) continue;
      existingStoryKeys.add(storyKey);
      const mappedPids = (Array.isArray(s.person_ids || s.personIds) ? ((s.person_ids || s.personIds) as string[]) : [])
        .map((pid) => personIdMap.get(String(pid)))
        .filter(Boolean);
      await db.query(
        `INSERT INTO stories (id, tree_id, title, body, story_type, person_ids, source_ids, media_ids, visibility, consented, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,'[]'::jsonb,'[]'::jsonb,$7,$8,$9)`,
        [
          `sty_${crypto.randomUUID()}`,
          treeId,
          title,
          body,
          String(s.story_type || s.storyType || 'memory'),
          JSON.stringify(mappedPids),
          String(s.visibility || 'tree_members'),
          s.consented !== false,
          req.user!.id,
        ]
      );
      addedStories += 1;
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.merged_json',
      entityType: 'family_tree',
      entityId: treeId,
      afterState: { addedPeople, skippedPeople, addedRels, addedStories },
    });

    res.json({
      success: true,
      message: `Merged ${addedPeople} new people, ${addedRels} relationship(s), and ${addedStories} story(ies) into this tree (${skippedPeople} existing people matched & preserved).`,
      data: { addedPeople, skippedPeople, addedRels, addedStories },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to merge KinWeave JSON file.', code: 'MERGE_JSON_ERROR' });
  }
});

export default router;
