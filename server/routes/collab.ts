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

router.get('/export/json', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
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

router.get('/export/gedcom', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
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
router.post('/import/gedcom-preview', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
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

export default router;
