import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/client.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { requireTreeRole } from '../middleware/rbac.ts';
import { recordAuditEvent } from '../services/auditService.ts';
import { creditQuestAction } from '../services/questService.ts';
import {
  isVisibilityAllowedForRole,
  PARENT_LIKE_TYPES,
  validateCustomFieldValues,
  validatePersonDates,
  validateRelationship,
} from '../../shared/validation.ts';
import { composeDisplayName } from '../../shared/places.ts';
import type {
  CustomFieldDefinition,
  RecordVisibility,
  RelationshipType,
  TreeRole,
  UncertainDate,
} from '../../shared/types.ts';

const router = Router({ mergeParams: true });

function mapPersonRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    treeId: r.tree_id,
    displayName: r.display_name,
    givenName: r.given_name || '',
    middleName: r.middle_name || '',
    otherNames: r.other_names || '',
    familyName: r.family_name || '',
    aliases: Array.isArray(r.aliases) ? r.aliases : [],
    sexGender: r.sex_gender || '',
    lifeStatus: r.life_status,
    birthDate: r.birth_date || { precision: 'not_researched' },
    birthPlace: r.birth_place || '',
    deathDate: r.death_date || { precision: 'not_applicable' },
    deathPlace: r.death_place || '',
    notes: r.notes || '',
    nrcNumber: String(r.nrc_number || ''),
    birthOrder: r.birth_order !== null && r.birth_order !== undefined ? Number(r.birth_order) : null,
    profilePhotoId: r.profile_photo_id || null,
    visibility: r.visibility as RecordVisibility,
    customValues: (r.custom_values as Record<string, unknown>) || {},
    version: Number(r.version || 1),
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

function mapCustomFieldRow(r: Record<string, unknown>): CustomFieldDefinition {
  return {
    id: String(r.id),
    treeId: String(r.tree_id),
    fieldKey: String(r.field_key),
    label: String(r.label),
    helpText: String(r.help_text || ''),
    targetScope: r.target_scope as CustomFieldDefinition['targetScope'],
    fieldType: r.field_type as CustomFieldDefinition['fieldType'],
    options: Array.isArray(r.options) ? (r.options as string[]) : [],
    displayOrder: Number(r.display_order || 0),
    visibility: r.visibility as RecordVisibility,
    retired: Boolean(r.retired),
    createdBy: String(r.created_by),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

async function loadTreeCustomFields(treeId: string, scope?: string): Promise<CustomFieldDefinition[]> {
  const db = await getDb();
  const res = scope
    ? await db.query(
        'SELECT * FROM custom_field_definitions WHERE tree_id = $1 AND target_scope = $2 ORDER BY display_order ASC, created_at ASC',
        [treeId, scope]
      )
    : await db.query(
        'SELECT * FROM custom_field_definitions WHERE tree_id = $1 ORDER BY display_order ASC, created_at ASC',
        [treeId]
      );
  return res.rows.map(mapCustomFieldRow);
}

// ==================== PEOPLE ====================

router.get('/people', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const role = req.treeRole as TreeRole;
    const search = String(req.query.q || '').trim().toLowerCase();

    const result = await db.query(
      'SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL ORDER BY display_name ASC',
      [req.params.treeId]
    );

    const people = result.rows
      .map(mapPersonRow)
      .filter((p) => isVisibilityAllowedForRole(p.visibility, role))
      .filter((p) => {
        if (!search) return true;
        return (
          String(p.displayName).toLowerCase().includes(search) ||
          String(p.givenName).toLowerCase().includes(search) ||
          String(p.familyName).toLowerCase().includes(search) ||
          p.aliases.some((a) => String(a).toLowerCase().includes(search)) ||
          String(p.birthPlace).toLowerCase().includes(search)
        );
      });

    res.json({ success: true, message: 'People loaded.', data: { people } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load people.', code: 'PEOPLE_LIST_ERROR' });
  }
});

router.post('/people', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const treeId = String(req.params.treeId);
    const givenName = String(req.body?.givenName || '').trim().slice(0, 120);
    const middleName = String(req.body?.middleName || '').trim().slice(0, 120);
    const otherNames = String(req.body?.otherNames || '').trim().slice(0, 120);
    const familyName = String(req.body?.familyName || '').trim().slice(0, 120);
    const displayName = composeDisplayName({
      givenName,
      middleName,
      otherNames,
      familyName,
      fallbackDisplayName: String(req.body?.displayName || '').trim(),
    });
    if (!displayName || displayName.length > 160) {
      res.status(400).json({ success: false, message: 'Please enter at least a first name or surname (1–160 characters).', code: 'INVALID_NAME' });
      return;
    }

    const birthDate: UncertainDate = req.body?.birthDate || { precision: 'not_researched' };
    const deathDate: UncertainDate = req.body?.deathDate || {
      precision: req.body?.lifeStatus === 'deceased' ? 'not_researched' : 'not_applicable',
    };
    const dateErr = validatePersonDates(birthDate, deathDate);
    if (dateErr) {
      res.status(400).json({ success: false, message: dateErr, code: 'INVALID_DATES' });
      return;
    }

    const lifeStatus = ['living', 'deceased', 'unknown'].includes(req.body?.lifeStatus)
      ? req.body.lifeStatus
      : 'living';

    // Living-person privacy protection: default private to tree members; only owner can override to shared_explicit
    let visibility: RecordVisibility = (req.body?.visibility as RecordVisibility) || 'tree_members';
    if (lifeStatus === 'living' && visibility === 'shared_explicit' && req.treeRole !== 'owner') {
      visibility = 'tree_members';
    }

    const customValues = (req.body?.customValues && typeof req.body.customValues === 'object' ? req.body.customValues : {}) as Record<string, unknown>;
    const defs = await loadTreeCustomFields(treeId, 'person');
    const cfCheck = validateCustomFieldValues(customValues, defs);
    if (!cfCheck.valid) {
      res.status(400).json({ success: false, message: cfCheck.errors.join(' '), code: 'INVALID_CUSTOM_FIELD' });
      return;
    }

    const id = req.body?.id && String(req.body.id).startsWith('per_') ? String(req.body.id) : `per_${crypto.randomUUID()}`;
    const aliases = Array.isArray(req.body?.aliases)
      ? req.body.aliases.map((a: unknown) => String(a).trim()).filter(Boolean)
      : [];

    const birthOrder =
      req.body?.birthOrder !== undefined && req.body?.birthOrder !== null && req.body?.birthOrder !== ''
        ? Number(req.body.birthOrder)
        : null;

    const nrcNumber = typeof req.body?.nrcNumber === 'string' ? req.body.nrcNumber.trim().slice(0, 40) : '';

    const db = await getDb();
    await db.query(
      `INSERT INTO people (
         id, tree_id, display_name, given_name, middle_name, other_names, family_name, aliases, sex_gender,
         life_status, birth_date, birth_place, death_date, death_place, notes, nrc_number, birth_order,
         visibility, custom_values, created_by, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18,$19::jsonb,$20,$20)`,
      [
        id,
        treeId,
        displayName,
        givenName || displayName.split(' ')[0] || '',
        middleName,
        otherNames,
        familyName,
        JSON.stringify(aliases),
        String(req.body?.sexGender || '').slice(0, 60),
        lifeStatus,
        JSON.stringify(birthDate),
        String(req.body?.birthPlace || '').slice(0, 200),
        JSON.stringify(deathDate),
        String(req.body?.deathPlace || '').slice(0, 200),
        String(req.body?.notes || '').slice(0, 10000),
        nrcNumber,
        Number.isFinite(birthOrder) ? birthOrder : null,
        visibility,
        JSON.stringify(customValues),
        req.user!.id,
      ]
    );

    const created = await db.query('SELECT * FROM people WHERE id = $1', [id]);
    const person = mapPersonRow(created.rows[0]);

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'person.created',
      entityType: 'person',
      entityId: id,
      afterState: { displayName, lifeStatus, visibility },
    });

    res.status(201).json({ success: true, message: 'Person added to the family tree.', data: { person } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to add person.', code: 'PERSON_CREATE_ERROR' });
  }
});

router.patch('/people/:personId', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const existingRes = await db.query('SELECT * FROM people WHERE id = $1 AND tree_id = $2 AND deleted_at IS NULL', [
      req.params.personId,
      treeId,
    ]);
    if (existingRes.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Person not found.', code: 'NOT_FOUND' });
      return;
    }
    const cur = mapPersonRow(existingRes.rows[0]);

    const givenName = typeof req.body?.givenName === 'string' ? req.body.givenName.trim().slice(0, 120) : String(cur.givenName || '');
    const middleName = typeof req.body?.middleName === 'string' ? req.body.middleName.trim().slice(0, 120) : String(cur.middleName || '');
    const otherNames = typeof req.body?.otherNames === 'string' ? req.body.otherNames.trim().slice(0, 120) : String(cur.otherNames || '');
    const familyName = typeof req.body?.familyName === 'string' ? req.body.familyName.trim().slice(0, 120) : String(cur.familyName || '');

    const hasNamePartsUpdate =
      req.body?.givenName !== undefined ||
      req.body?.middleName !== undefined ||
      req.body?.otherNames !== undefined ||
      req.body?.familyName !== undefined;

    const displayName = hasNamePartsUpdate
      ? composeDisplayName({
          givenName,
          middleName,
          otherNames,
          familyName,
          fallbackDisplayName:
            typeof req.body?.displayName === 'string' && req.body.displayName.trim()
              ? req.body.displayName.trim().slice(0, 160)
              : String(cur.displayName),
        })
      : typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 160)
        : String(cur.displayName);
    const birthDate = (req.body?.birthDate || cur.birthDate) as UncertainDate;
    const deathDate = (req.body?.deathDate || cur.deathDate) as UncertainDate;
    const dateErr = validatePersonDates(birthDate, deathDate);
    if (dateErr) {
      res.status(400).json({ success: false, message: dateErr, code: 'INVALID_DATES' });
      return;
    }

    const lifeStatus = ['living', 'deceased', 'unknown'].includes(req.body?.lifeStatus)
      ? req.body.lifeStatus
      : cur.lifeStatus;

    let visibility: RecordVisibility = (req.body?.visibility as RecordVisibility) || cur.visibility;
    if (lifeStatus === 'living' && visibility === 'shared_explicit' && req.treeRole !== 'owner') {
      res.status(403).json({
        success: false,
        message: 'Only the tree owner can widen visibility of a living person.',
        code: 'LIVING_PRIVACY_GUARD',
      });
      return;
    }

    const mergedCustomValues = {
      ...cur.customValues,
      ...(req.body?.customValues && typeof req.body.customValues === 'object' ? req.body.customValues : {}),
    };
    const defs = await loadTreeCustomFields(treeId, 'person');
    const cfCheck = validateCustomFieldValues(mergedCustomValues, defs);
    if (!cfCheck.valid) {
      res.status(400).json({ success: false, message: cfCheck.errors.join(' '), code: 'INVALID_CUSTOM_FIELD' });
      return;
    }

    const aliases = Array.isArray(req.body?.aliases)
      ? req.body.aliases.map((a: unknown) => String(a).trim()).filter(Boolean)
      : cur.aliases;

    const nextBirthOrder =
      req.body?.birthOrder !== undefined
        ? req.body.birthOrder === null || req.body.birthOrder === ''
          ? null
          : Number(req.body.birthOrder)
        : cur.birthOrder;

    const nextNrcNumber =
      typeof req.body?.nrcNumber === 'string' ? req.body.nrcNumber.trim().slice(0, 40) : cur.nrcNumber;

    await db.query(
      `UPDATE people
       SET display_name = $1, given_name = $2, middle_name = $3, other_names = $4, family_name = $5, aliases = $6::jsonb,
           sex_gender = $7, life_status = $8, birth_date = $9::jsonb, birth_place = $10,
           death_date = $11::jsonb, death_place = $12, notes = $13, nrc_number = $14, birth_order = $15, visibility = $16,
           custom_values = $17::jsonb, profile_photo_id = $18, version = version + 1,
           updated_by = $19, updated_at = NOW()
       WHERE id = $20 AND tree_id = $21`,
      [
        displayName,
        givenName,
        middleName,
        otherNames,
        familyName,
        JSON.stringify(aliases),
        typeof req.body?.sexGender === 'string' ? req.body.sexGender.slice(0, 60) : cur.sexGender,
        lifeStatus,
        JSON.stringify(birthDate),
        typeof req.body?.birthPlace === 'string' ? req.body.birthPlace.slice(0, 200) : cur.birthPlace,
        JSON.stringify(deathDate),
        typeof req.body?.deathPlace === 'string' ? req.body.deathPlace.slice(0, 200) : cur.deathPlace,
        typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 10000) : cur.notes,
        nextNrcNumber,
        nextBirthOrder !== null && Number.isFinite(nextBirthOrder) ? nextBirthOrder : null,
        visibility,
        JSON.stringify(mergedCustomValues),
        req.body?.profilePhotoId !== undefined ? req.body.profilePhotoId : cur.profilePhotoId,
        req.user!.id,
        req.params.personId,
        treeId,
      ]
    );

    const updatedRes = await db.query('SELECT * FROM people WHERE id = $1', [req.params.personId]);
    const updated = mapPersonRow(updatedRes.rows[0]);

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'person.updated',
      entityType: 'person',
      entityId: String(req.params.personId),
      beforeState: {
        displayName: cur.displayName,
        notes: cur.notes,
        birthPlace: cur.birthPlace,
        deathPlace: cur.deathPlace,
      },
      afterState: {
        displayName: updated.displayName,
        notes: updated.notes,
        birthPlace: updated.birthPlace,
        deathPlace: updated.deathPlace,
      },
    });

    res.json({ success: true, message: 'Person profile updated.', data: { person: updated } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update person.', code: 'PERSON_UPDATE_ERROR' });
  }
});

// Batch reorder children in order of birth (1, 2, 3...)
router.post('/people/reorder', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const treeId = String(req.params.treeId);
    const orderedPersonIds = Array.isArray(req.body?.orderedPersonIds)
      ? req.body.orderedPersonIds.map((id: unknown) => String(id)).filter(Boolean)
      : [];
    if (orderedPersonIds.length === 0) {
      res.status(400).json({ success: false, message: 'Provide an ordered list of people.', code: 'EMPTY_LIST' });
      return;
    }

    const db = await getDb();
    for (let i = 0; i < orderedPersonIds.length; i++) {
      await db.query(
        'UPDATE people SET birth_order = $1, version = version + 1, updated_by = $2, updated_at = NOW() WHERE id = $3 AND tree_id = $4 AND deleted_at IS NULL',
        [i + 1, req.user!.id, orderedPersonIds[i], treeId]
      );
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'people.birth_order_updated',
      entityType: 'family_tree',
      entityId: treeId,
      afterState: { orderedPersonIds },
    });

    res.json({ success: true, message: 'Children arranged in order of birth.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to save birth order.', code: 'REORDER_ERROR' });
  }
});

// Smart bulk soft-delete for a person, family/branch, or entire generation (saves automatic safety backup first!)
router.post('/people/bulk-delete', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const treeId = String(req.params.treeId);
    const rawIds = Array.isArray(req.body?.personIds)
      ? Array.from(new Set(req.body.personIds.map((id: unknown) => String(id).trim()).filter(Boolean)))
      : [];
    const scopeLabel = String(req.body?.scopeLabel || `${rawIds.length} selected people`).slice(0, 100);

    if (rawIds.length === 0) {
      res.status(400).json({ success: false, message: 'Select at least one person to remove.', code: 'EMPTY_SELECTION' });
      return;
    }

    const db = await getDb();

    // 1. Automatic pre-delete safety backup snapshot (Owner can 1-click restore from Settings!)
    const [allPeople, allRels, allEvents, allStories, allSources, allCf] = await Promise.all([
      db.query('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM life_events WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM stories WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM sources WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM custom_field_definitions WHERE tree_id = $1', [treeId]),
    ]);

    const backupId = `bkp_${crypto.randomUUID()}`;
    await db.query(
      'INSERT INTO tree_backups (id, tree_id, created_by, label, snapshot) VALUES ($1, $2, $3, $4, $5::jsonb)',
      [
        backupId,
        treeId,
        req.user!.id,
        `Auto-backup before removing ${scopeLabel} (${new Date().toISOString().slice(0, 16)})`,
        JSON.stringify({
          people: allPeople.rows,
          relationships: allRels.rows,
          events: allEvents.rows,
          stories: allStories.rows,
          sources: allSources.rows,
          customFields: allCf.rows,
        }),
      ]
    );

    // 2. Soft-delete selected people and all relationships touching them (never hard-delete!)
    let deletedPeopleCount = 0;
    let deletedRelationshipsCount = 0;
    for (const pid of rawIds) {
      const pRes = await db.query(
        'UPDATE people SET deleted_at = NOW(), updated_by = $1, updated_at = NOW() WHERE id = $2 AND tree_id = $3 AND deleted_at IS NULL',
        [req.user!.id, pid, treeId]
      );
      if ((pRes.rowCount ?? 0) > 0) deletedPeopleCount += 1;

      const rRes = await db.query(
        'UPDATE relationships SET deleted_at = NOW(), updated_at = NOW() WHERE tree_id = $1 AND deleted_at IS NULL AND (person_a_id = $2 OR person_b_id = $2)',
        [treeId, pid]
      );
      deletedRelationshipsCount += rRes.rowCount ?? 0;
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'people.bulk_deleted',
      entityType: 'family_tree',
      entityId: treeId,
      metadata: {
        scopeLabel,
        safetyBackupId: backupId,
        deletedPeopleCount,
        deletedRelationshipsCount,
        personIds: rawIds,
      },
    });

    res.json({
      success: true,
      message: `Removed ${deletedPeopleCount} ${deletedPeopleCount === 1 ? 'person' : 'people'} (${scopeLabel}) and unlinked ${deletedRelationshipsCount} relationship(s). An automatic safety backup was saved so you can restore anytime.`,
      data: { deletedPeopleCount, deletedRelationshipsCount, safetyBackupId: backupId },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to remove selected people.', code: 'BULK_DELETE_ERROR' });
  }
});

router.delete('/people/:personId', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    await db.query('UPDATE people SET deleted_at = NOW(), updated_by = $1, updated_at = NOW() WHERE id = $2 AND tree_id = $3', [
      req.user!.id,
      req.params.personId,
      req.params.treeId,
    ]);
    await db.query(
      'UPDATE relationships SET deleted_at = NOW() WHERE tree_id = $1 AND (person_a_id = $2 OR person_b_id = $2)',
      [req.params.treeId, req.params.personId]
    );
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'person.deleted',
      entityType: 'person',
      entityId: String(req.params.personId),
    });
    res.json({ success: true, message: 'Person archived from active tree.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to remove person.', code: 'PERSON_DELETE_ERROR' });
  }
});

// ==================== RELATIONSHIPS ====================

router.get('/relationships', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query(
      'SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC',
      [req.params.treeId]
    );
    const relationships = result.rows.map((r) => ({
      id: r.id,
      treeId: r.tree_id,
      personAId: r.person_a_id,
      personBId: r.person_b_id,
      type: r.type,
      status: r.status,
      startDate: r.start_date || null,
      endDate: r.end_date || null,
      confidence: r.confidence,
      notes: r.notes || '',
      sourceIds: Array.isArray(r.source_ids) ? r.source_ids : [],
      customValues: r.custom_values || {},
      version: Number(r.version || 1),
      createdBy: r.created_by,
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    }));
    res.json({ success: true, message: 'Relationships loaded.', data: { relationships } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load relationships.', code: 'REL_LIST_ERROR' });
  }
});

router.post('/relationships', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const personAId = String(req.body?.personAId || '');
    const personBId = String(req.body?.personBId || '');
    const type = String(req.body?.type || '') as RelationshipType;

    const [peopleRes, existingRelsRes] = await Promise.all([
      db.query<{ id: string; display_name: string; birth_date: UncertainDate; death_date: UncertainDate }>(
        'SELECT id, display_name, birth_date, death_date FROM people WHERE tree_id = $1 AND id IN ($2, $3) AND deleted_at IS NULL',
        [treeId, personAId, personBId]
      ),
      db.query<{ person_a_id: string; person_b_id: string; type: RelationshipType }>(
        'SELECT person_a_id, person_b_id, type FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL',
        [treeId]
      ),
    ]);
    if (peopleRes.rows.length < 2) {
      res.status(404).json({ success: false, message: 'Both people must exist in this family tree.', code: 'PEOPLE_NOT_FOUND' });
      return;
    }

    const pA = peopleRes.rows.find((p) => p.id === personAId);
    const pB = peopleRes.rows.find((p) => p.id === personBId);
    const check = validateRelationship(personAId, personBId, type, pA?.birth_date, pB?.birth_date, {
      personADeath: pA?.death_date,
      personBDeath: pB?.death_date,
      personAName: pA?.display_name,
      personBName: pB?.display_name,
      existingRelationships: existingRelsRes.rows.map((r) => ({
        personAId: r.person_a_id,
        personBId: r.person_b_id,
        type: r.type,
      })),
    });
    if (!check.valid) {
      res.status(400).json({ success: false, message: check.error, code: 'INVALID_RELATIONSHIP' });
      return;
    }

    const id = req.body?.id && String(req.body.id).startsWith('rel_') ? String(req.body.id) : `rel_${crypto.randomUUID()}`;
    const status = ['active', 'ended', 'uncertain', 'disputed'].includes(req.body?.status) ? req.body.status : 'active';
    const sourceIds = Array.isArray(req.body?.sourceIds) ? req.body.sourceIds : [];
    const confidence =
      ['verified', 'likely', 'uncertain', 'disputed', 'unsourced'].includes(req.body?.confidence)
        ? req.body.confidence
        : sourceIds.length > 0
          ? 'likely'
          : 'unsourced';

    await db.query(
      `INSERT INTO relationships (
         id, tree_id, person_a_id, person_b_id, type, status, start_date, end_date,
         confidence, notes, source_ids, custom_values, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11::jsonb,$12::jsonb,$13)`,
      [
        id,
        treeId,
        personAId,
        personBId,
        type,
        status,
        req.body?.startDate ? JSON.stringify(req.body.startDate) : null,
        req.body?.endDate ? JSON.stringify(req.body.endDate) : null,
        confidence,
        String(req.body?.notes || '').slice(0, 2000),
        JSON.stringify(sourceIds),
        JSON.stringify(req.body?.customValues || {}),
        req.user!.id,
      ]
    );

    // Automatically connect all children of the same parent as siblings (idempotent, never duplicates existing sibling/twin links)
    let autoLinkedSiblings = 0;
    if (PARENT_LIKE_TYPES.includes(type)) {
      const siblingIds = new Set<string>([personBId]);
      for (const er of existingRelsRes.rows) {
        if (PARENT_LIKE_TYPES.includes(er.type) && er.person_a_id === personAId) {
          siblingIds.add(er.person_b_id);
        }
      }
      const existingSibPairs = new Set<string>();
      for (const er of existingRelsRes.rows) {
        if (er.type === 'sibling' || er.type === 'twin') {
          existingSibPairs.add([er.person_a_id, er.person_b_id].sort().join('|'));
        }
      }
      const sibArr = Array.from(siblingIds);
      for (let i = 0; i < sibArr.length; i += 1) {
        for (let j = i + 1; j < sibArr.length; j += 1) {
          const a = sibArr[i];
          const b = sibArr[j];
          const pairKey = [a, b].sort().join('|');
          if (existingSibPairs.has(pairKey)) continue;
          existingSibPairs.add(pairKey);
          await db.query(
            `INSERT INTO relationships (
               id, tree_id, person_a_id, person_b_id, type, status, confidence, notes, source_ids, custom_values, created_by
             ) VALUES ($1,$2,$3,$4,'sibling','active','likely','Auto-connected via shared parent','[]'::jsonb,'{}'::jsonb,$5)`,
            [`rel_${crypto.randomUUID()}`, treeId, a, b, req.user!.id]
          );
          autoLinkedSiblings += 1;
        }
      }
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'relationship.created',
      entityType: 'relationship',
      entityId: id,
      afterState: { personAId, personBId, type, status, confidence, autoLinkedSiblings },
    });

    const baseMsg =
      autoLinkedSiblings > 0
        ? `Relationship saved and automatically connected ${autoLinkedSiblings} sibling pair${autoLinkedSiblings === 1 ? '' : 's'} sharing this parent.`
        : 'Relationship saved.';

    res.status(201).json({
      success: true,
      message: check.warning ? `${baseMsg} Note: ${check.warning}` : baseMsg,
      data: {
        warning: check.warning,
        autoLinkedSiblings,
        relationship: {
          id,
          treeId,
          personAId,
          personBId,
          type,
          status,
          startDate: req.body?.startDate || null,
          endDate: req.body?.endDate || null,
          confidence,
          notes: String(req.body?.notes || ''),
          sourceIds,
          customValues: req.body?.customValues || {},
          version: 1,
          createdBy: req.user!.id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create relationship.', code: 'REL_CREATE_ERROR' });
  }
});

router.patch('/relationships/:relId', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const existing = await db.query<{
      id: string;
      person_a_id: string;
      person_b_id: string;
      type: RelationshipType;
      status: string;
      confidence: string;
      notes: string;
    }>('SELECT * FROM relationships WHERE id = $1 AND tree_id = $2 AND deleted_at IS NULL', [
      req.params.relId,
      treeId,
    ]);
    const cur = existing.rows[0];
    if (!cur) {
      res.status(404).json({ success: false, message: 'Relationship not found.', code: 'NOT_FOUND' });
      return;
    }

    const nextType = (req.body?.type || cur.type) as RelationshipType;
    const nextPersonA = String(req.body?.personAId || cur.person_a_id);
    const nextPersonB = String(req.body?.personBId || cur.person_b_id);
    const check = validateRelationship(nextPersonA, nextPersonB, nextType);
    if (!check.valid) {
      res.status(400).json({ success: false, message: check.error, code: 'INVALID_RELATIONSHIP' });
      return;
    }

    const nextStatus = ['active', 'ended', 'uncertain', 'disputed'].includes(req.body?.status)
      ? req.body.status
      : cur.status;
    const nextConfidence = ['verified', 'likely', 'uncertain', 'disputed', 'unsourced'].includes(req.body?.confidence)
      ? req.body.confidence
      : cur.confidence;
    const nextNotes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 2000) : cur.notes;

    await db.query(
      `UPDATE relationships
       SET person_a_id = $1, person_b_id = $2, type = $3, status = $4, confidence = $5, notes = $6, version = version + 1, updated_at = NOW()
       WHERE id = $7 AND tree_id = $8`,
      [nextPersonA, nextPersonB, nextType, nextStatus, nextConfidence, nextNotes, req.params.relId, treeId]
    );

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'relationship.updated',
      entityType: 'relationship',
      entityId: String(req.params.relId),
      beforeState: { type: cur.type, status: cur.status },
      afterState: { type: nextType, status: nextStatus },
    });

    res.json({ success: true, message: 'Relationship updated.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update relationship.', code: 'REL_UPDATE_ERROR' });
  }
});

router.delete('/relationships/:relId', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    await db.query('UPDATE relationships SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND tree_id = $2', [
      req.params.relId,
      req.params.treeId,
    ]);
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'relationship.deleted',
      entityType: 'relationship',
      entityId: String(req.params.relId),
    });
    res.json({ success: true, message: 'Relationship removed.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to remove relationship.', code: 'REL_DELETE_ERROR' });
  }
});

// ==================== LIFE EVENTS ====================

router.get('/events', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const role = req.treeRole as TreeRole;
    const resRows = await db.query('SELECT * FROM life_events WHERE tree_id = $1 ORDER BY created_at DESC', [
      req.params.treeId,
    ]);
    const events = resRows.rows
      .filter((r) => isVisibilityAllowedForRole(r.visibility as RecordVisibility, role))
      .map((r) => ({
        id: r.id,
        treeId: r.tree_id,
        personId: r.person_id,
        title: r.title,
        eventType: r.event_type,
        eventDate: r.event_date,
        place: r.place,
        description: r.description,
        sourceIds: Array.isArray(r.source_ids) ? r.source_ids : [],
        mediaIds: Array.isArray(r.media_ids) ? r.media_ids : [],
        customValues: r.custom_values || {},
        visibility: r.visibility,
        createdBy: r.created_by,
        createdAt: new Date(String(r.created_at)).toISOString(),
        updatedAt: new Date(String(r.updated_at)).toISOString(),
      }));
    res.json({ success: true, message: 'Events loaded.', data: { events } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load events.', code: 'EVENTS_ERROR' });
  }
});

router.post('/events', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    if (!title) {
      res.status(400).json({ success: false, message: 'Event title is required.', code: 'INVALID_EVENT' });
      return;
    }
    const id = `evt_${crypto.randomUUID()}`;
    const db = await getDb();
    await db.query(
      `INSERT INTO life_events (id, tree_id, person_id, title, event_type, event_date, place, description, source_ids, media_ids, custom_values, visibility, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13)`,
      [
        id,
        req.params.treeId,
        req.body?.personId || null,
        title.slice(0, 160),
        String(req.body?.eventType || 'milestone').slice(0, 60),
        JSON.stringify(req.body?.eventDate || { precision: 'not_researched' }),
        String(req.body?.place || '').slice(0, 200),
        String(req.body?.description || '').slice(0, 5000),
        JSON.stringify(Array.isArray(req.body?.sourceIds) ? req.body.sourceIds : []),
        JSON.stringify(Array.isArray(req.body?.mediaIds) ? req.body.mediaIds : []),
        JSON.stringify(req.body?.customValues || {}),
        req.body?.visibility || 'tree_members',
        req.user!.id,
      ]
    );
    res.status(201).json({ success: true, message: 'Life event added.', data: { id } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to add event.', code: 'EVENT_CREATE_ERROR' });
  }
});

// ==================== STORIES ====================

router.get('/stories', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const role = req.treeRole as TreeRole;
    const rows = await db.query(
      `SELECT s.*, u.display_name AS author_name
       FROM stories s
       LEFT JOIN users u ON u.id = s.created_by
       WHERE s.tree_id = $1 AND s.deleted_at IS NULL
       ORDER BY s.created_at DESC`,
      [req.params.treeId]
    );
    const stories = rows.rows
      .filter((r) => isVisibilityAllowedForRole(r.visibility as RecordVisibility, role))
      .map((r) => ({
        id: r.id,
        treeId: r.tree_id,
        title: r.title,
        body: r.body,
        storyType: r.story_type,
        personIds: Array.isArray(r.person_ids) ? r.person_ids : [],
        sourceIds: Array.isArray(r.source_ids) ? r.source_ids : [],
        mediaIds: Array.isArray(r.media_ids) ? r.media_ids : [],
        visibility: r.visibility,
        consented: Boolean(r.consented),
        createdBy: r.created_by,
        createdByName: r.author_name || 'Family Member',
        createdAt: new Date(String(r.created_at)).toISOString(),
        updatedAt: new Date(String(r.updated_at)).toISOString(),
      }));
    res.json({ success: true, message: 'Stories loaded.', data: { stories } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load stories.', code: 'STORIES_ERROR' });
  }
});

router.post('/stories', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    const body = String(req.body?.body || '').trim();
    const consented = req.body?.consented !== false;
    if (!title || !body) {
      res.status(400).json({ success: false, message: 'Story title and text are required.', code: 'INVALID_STORY' });
      return;
    }
    const id = `sty_${crypto.randomUUID()}`;
    const db = await getDb();
    await db.query(
      `INSERT INTO stories (id, tree_id, title, body, story_type, person_ids, source_ids, media_ids, visibility, consented, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11)`,
      [
        id,
        req.params.treeId,
        title.slice(0, 200),
        body.slice(0, 20000),
        ['story', 'memory', 'oral_history'].includes(req.body?.storyType) ? req.body.storyType : 'story',
        JSON.stringify(Array.isArray(req.body?.personIds) ? req.body.personIds : []),
        JSON.stringify(Array.isArray(req.body?.sourceIds) ? req.body.sourceIds : []),
        JSON.stringify(Array.isArray(req.body?.mediaIds) ? req.body.mediaIds : []),
        req.body?.visibility || 'tree_members',
        consented,
        req.user!.id,
      ]
    );
    if (consented) {
      await creditQuestAction(req.user!.id, String(req.params.treeId), 'story_added');
    }
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'story.created',
      entityType: 'story',
      entityId: id,
    });
    res.status(201).json({ success: true, message: 'Family story saved.', data: { id } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to save story.', code: 'STORY_CREATE_ERROR' });
  }
});

router.patch('/stories/:storyId', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const existing = await db.query<{
      id: string;
      title: string;
      body: string;
      story_type: string;
      person_ids: string[];
      visibility: string;
      consented: boolean;
      created_by: string;
    }>('SELECT * FROM stories WHERE id = $1 AND tree_id = $2 AND deleted_at IS NULL', [
      req.params.storyId,
      treeId,
    ]);
    const cur = existing.rows[0];
    if (!cur) {
      res.status(404).json({ success: false, message: 'Story not found.', code: 'NOT_FOUND' });
      return;
    }

    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 200) : cur.title;
    const body = typeof req.body?.body === 'string' && req.body.body.trim() ? req.body.body.trim().slice(0, 20000) : cur.body;
    const storyType = ['story', 'memory', 'oral_history'].includes(req.body?.storyType)
      ? req.body.storyType
      : cur.story_type;
    const personIds = Array.isArray(req.body?.personIds) ? req.body.personIds : cur.person_ids || [];
    const visibility = typeof req.body?.visibility === 'string' ? req.body.visibility : cur.visibility;
    const consented = typeof req.body?.consented === 'boolean' ? req.body.consented : cur.consented;

    await db.query(
      `UPDATE stories
       SET title = $1, body = $2, story_type = $3, person_ids = $4::jsonb, visibility = $5, consented = $6, updated_at = NOW()
       WHERE id = $7 AND tree_id = $8`,
      [title, body, storyType, JSON.stringify(personIds), visibility, consented, req.params.storyId, treeId]
    );

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'story.updated',
      entityType: 'story',
      entityId: String(req.params.storyId),
      beforeState: { title: cur.title, storyType: cur.story_type },
      afterState: { title, storyType },
    });

    res.json({ success: true, message: 'Story updated.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update story.', code: 'STORY_UPDATE_ERROR' });
  }
});

router.delete('/stories/:storyId', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const existing = await db.query<{ id: string; title: string; created_by: string }>(
      'SELECT id, title, created_by FROM stories WHERE id = $1 AND tree_id = $2 AND deleted_at IS NULL',
      [req.params.storyId, treeId]
    );
    const cur = existing.rows[0];
    if (!cur) {
      res.status(404).json({ success: false, message: 'Story not found.', code: 'NOT_FOUND' });
      return;
    }

    await db.query('UPDATE stories SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND tree_id = $2', [
      req.params.storyId,
      treeId,
    ]);

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'story.deleted',
      entityType: 'story',
      entityId: String(req.params.storyId),
      beforeState: { title: cur.title },
    });

    res.json({ success: true, message: 'Story deleted.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to delete story.', code: 'STORY_DELETE_ERROR' });
  }
});

// ==================== SOURCES ====================

router.get('/sources', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const rows = await db.query(
      `SELECT s.*, u.display_name AS contributor_name
       FROM sources s
       LEFT JOIN users u ON u.id = s.created_by
       WHERE s.tree_id = $1
       ORDER BY s.created_at DESC`,
      [req.params.treeId]
    );
    res.json({
      success: true,
      message: 'Sources loaded.',
      data: {
        sources: rows.rows.map((r) => ({
          id: r.id,
          treeId: r.tree_id,
          sourceType: r.source_type,
          title: r.title,
          citation: r.citation,
          url: r.url,
          reliabilityNotes: r.reliability_notes,
          dateAccessed: r.date_accessed,
          mediaAssetId: r.media_asset_id,
          createdBy: r.created_by,
          createdByName: r.contributor_name || 'Member',
          createdAt: new Date(String(r.created_at)).toISOString(),
        })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load sources.', code: 'SOURCES_ERROR' });
  }
});

router.post('/sources', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    if (!title) {
      res.status(400).json({ success: false, message: 'Source title is required.', code: 'INVALID_SOURCE' });
      return;
    }
    const id = `src_${crypto.randomUUID()}`;
    const db = await getDb();
    await db.query(
      `INSERT INTO sources (id, tree_id, source_type, title, citation, url, reliability_notes, date_accessed, media_asset_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        id,
        req.params.treeId,
        ['oral_history', 'family_document', 'photograph', 'url', 'archive', 'other'].includes(req.body?.sourceType)
          ? req.body.sourceType
          : 'family_document',
        title.slice(0, 200),
        String(req.body?.citation || '').slice(0, 2000),
        req.body?.url ? String(req.body.url).slice(0, 500) : null,
        String(req.body?.reliabilityNotes || '').slice(0, 1000),
        req.body?.dateAccessed ? String(req.body.dateAccessed).slice(0, 32) : new Date().toISOString().slice(0, 10),
        req.body?.mediaAssetId || null,
        req.user!.id,
      ]
    );
    await creditQuestAction(req.user!.id, String(req.params.treeId), 'source_added');
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'source.created',
      entityType: 'source',
      entityId: id,
    });
    res.status(201).json({ success: true, message: 'Source recorded.', data: { id } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to add source.', code: 'SOURCE_CREATE_ERROR' });
  }
});

// ==================== CUSTOM FIELD DEFINITIONS ====================

router.get('/custom-fields', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const role = req.treeRole as TreeRole;
    const defs = await loadTreeCustomFields(String(req.params.treeId));
    const visible = defs.filter((d) => isVisibilityAllowedForRole(d.visibility, role));
    res.json({ success: true, message: 'Custom fields loaded.', data: { customFields: visible } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load custom fields.', code: 'CF_LIST_ERROR' });
  }
});

router.post('/custom-fields', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const label = String(req.body?.label || '').trim();
    const targetScope = String(req.body?.targetScope || 'person');
    const fieldType = String(req.body?.fieldType || 'short_text');
    if (!label || label.length > 100) {
      res.status(400).json({ success: false, message: 'Custom field label is required (1–100 chars).', code: 'INVALID_LABEL' });
      return;
    }
    if (!['person', 'event', 'relationship'].includes(targetScope)) {
      res.status(400).json({ success: false, message: 'Invalid target scope.', code: 'INVALID_SCOPE' });
      return;
    }
    if (!['short_text', 'long_text', 'number', 'date', 'single_select', 'multi_select', 'boolean'].includes(fieldType)) {
      res.status(400).json({ success: false, message: 'Invalid field type.', code: 'INVALID_TYPE' });
      return;
    }

    const fieldKey =
      String(req.body?.fieldKey || label)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 48) || `field_${Date.now()}`;

    const id = `cf_${crypto.randomUUID()}`;
    const options = Array.isArray(req.body?.options)
      ? req.body.options.map((o: unknown) => String(o).trim()).filter(Boolean)
      : [];

    const db = await getDb();
    await db.query(
      `INSERT INTO custom_field_definitions
         (id, tree_id, field_key, label, help_text, target_scope, field_type, options, display_order, visibility, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)`,
      [
        id,
        req.params.treeId,
        fieldKey,
        label,
        String(req.body?.helpText || '').slice(0, 300),
        targetScope,
        fieldType,
        JSON.stringify(options),
        Number(req.body?.displayOrder || 0),
        req.body?.visibility || 'tree_members',
        req.user!.id,
      ]
    );

    const created = await db.query('SELECT * FROM custom_field_definitions WHERE id = $1', [id]);
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'custom_field.created',
      entityType: 'custom_field',
      entityId: id,
    });

    res.status(201).json({
      success: true,
      message: 'Custom field created.',
      data: { customField: mapCustomFieldRow(created.rows[0]) },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create custom field (check for duplicate key).', code: 'CF_CREATE_ERROR' });
  }
});

router.patch('/custom-fields/:fieldId', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const curRes = await db.query('SELECT * FROM custom_field_definitions WHERE id = $1 AND tree_id = $2', [
      req.params.fieldId,
      req.params.treeId,
    ]);
    if (curRes.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Custom field not found.', code: 'NOT_FOUND' });
      return;
    }
    const cur = mapCustomFieldRow(curRes.rows[0]);

    // Migration-safe update: fieldKey never changes, retiring keeps existing values readable & exportable
    await db.query(
      `UPDATE custom_field_definitions
       SET label = $1, help_text = $2, options = $3::jsonb, display_order = $4,
           visibility = $5, retired = $6, updated_at = NOW()
       WHERE id = $7 AND tree_id = $8`,
      [
        typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim().slice(0, 100) : cur.label,
        typeof req.body?.helpText === 'string' ? req.body.helpText.slice(0, 300) : cur.helpText,
        JSON.stringify(Array.isArray(req.body?.options) ? req.body.options : cur.options),
        typeof req.body?.displayOrder === 'number' ? req.body.displayOrder : cur.displayOrder,
        req.body?.visibility || cur.visibility,
        typeof req.body?.retired === 'boolean' ? req.body.retired : cur.retired,
        req.params.fieldId,
        req.params.treeId,
      ]
    );

    const updated = await db.query('SELECT * FROM custom_field_definitions WHERE id = $1', [req.params.fieldId]);
    res.json({
      success: true,
      message: 'Custom field updated (existing values preserved).',
      data: { customField: mapCustomFieldRow(updated.rows[0]) },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update custom field.', code: 'CF_UPDATE_ERROR' });
  }
});

export default router;
