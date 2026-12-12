import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/client.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { requireTreeRole } from '../middleware/rbac.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { recordAuditEvent } from '../services/auditService.ts';
import type { TreeRole } from '../../shared/types.ts';
import { PARENT_LIKE_TYPES } from '../../shared/validation.ts';

const router = Router();
const inviteLimiter = createRateLimiter(30, 15 * 60 * 1000);

function generateJoinCode(): string {
  const chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const pick = (n: number) => {
    const bytes = crypto.randomBytes(n);
    let out = '';
    for (let i = 0; i < n; i++) out += chars[bytes[i] % chars.length];
    return out;
  };
  return `KW-${pick(4)}-${pick(4)}`;
}

function normalizeInviteLookup(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = trimmed.match(/[?&]invite=([a-zA-Z0-9_-]+)/);
  if (urlMatch) return urlMatch[1];
  return trimmed;
}

// List trees the signed-in user belongs to
router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      id: string;
      name: string;
      description: string;
      owner_id: string;
      privacy_mode: string;
      locale: string;
      settings: Record<string, unknown>;
      created_at: string;
      updated_at: string;
      role: TreeRole;
    }>(
      `SELECT t.*, m.role
       FROM family_trees t
       JOIN tree_memberships m ON m.tree_id = t.id
       WHERE m.user_id = $1 AND m.status = 'active' AND t.deleted_at IS NULL
       ORDER BY t.updated_at DESC`,
      [req.user!.id]
    );

    const trees = await Promise.all(
      result.rows.map(async (t) => {
        const pc = await db.query<{ cnt: string }>(
          'SELECT COUNT(*)::text AS cnt FROM people WHERE tree_id = $1 AND deleted_at IS NULL',
          [t.id]
        );
        const mc = await db.query<{ cnt: string }>(
          "SELECT COUNT(*)::text AS cnt FROM tree_memberships WHERE tree_id = $1 AND status = 'active'",
          [t.id]
        );
        return {
          id: t.id,
          name: t.name,
          description: t.description,
          ownerId: t.owner_id,
          privacyMode: t.privacy_mode,
          locale: t.locale,
          settings: t.settings || {},
          createdAt: new Date(t.created_at).toISOString(),
          updatedAt: new Date(t.updated_at).toISOString(),
          role: t.role,
          personCount: Number(pc.rows[0]?.cnt || 0),
          memberCount: Number(mc.rows[0]?.cnt || 0),
        };
      })
    );

    res.json({ success: true, message: 'Family trees loaded.', data: { trees } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load family trees.', code: 'TREES_LIST_ERROR' });
  }
});

// Import a full KinWeave JSON export as a new private family tree (lossless migration across servers)
router.post('/import/json', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const payload = req.body?.exportData || req.body;
    if (!payload || !Array.isArray(payload.people)) {
      res.status(400).json({
        success: false,
        message: 'Invalid KinWeave JSON export file. Expected a file exported via "Export Full JSON".',
        code: 'INVALID_IMPORT_JSON',
      });
      return;
    }

    const db = await getDb();
    const rawTree = (payload.tree || {}) as Record<string, unknown>;
    const treeName = String(req.body?.overrideName || rawTree.name || 'Imported Family Tree').trim().slice(0, 140);
    const treeDesc = String(rawTree.description || 'Imported from KinWeave JSON export').slice(0, 1000);
    const treeLocale = String(rawTree.locale || req.user!.locale || 'en').slice(0, 16);

    const newTreeId = `tree_${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO family_trees (id, name, description, owner_id, privacy_mode, locale, settings)
       VALUES ($1, $2, $3, $4, 'private', $5, $6::jsonb)`,
      [
        newTreeId,
        treeName,
        treeDesc,
        req.user!.id,
        treeLocale,
        JSON.stringify({ defaultLivingVisibility: 'tree_members', allowYouthStories: true, gamificationEnabled: true }),
      ]
    );
    await db.query(
      `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
       VALUES ($1, $2, $3, 'owner', 'active')`,
      [`mem_${crypto.randomUUID()}`, newTreeId, req.user!.id]
    );

    const personIdMap = new Map<string, string>();
    const sourceIdMap = new Map<string, string>();

    // 1. Custom field definitions
    const customFields = Array.isArray(payload.customFields) ? (payload.customFields as Record<string, unknown>[]) : [];
    for (const cf of customFields) {
      await db.query(
        `INSERT INTO custom_field_definitions
           (id, tree_id, field_key, label, help_text, target_scope, field_type, options, display_order, visibility, retired, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)
         ON CONFLICT (tree_id, field_key) DO NOTHING`,
        [
          `cf_${crypto.randomUUID()}`,
          newTreeId,
          String(cf.field_key || cf.fieldKey || `field_${Date.now()}`),
          String(cf.label || 'Custom Field').slice(0, 100),
          String(cf.help_text || cf.helpText || ''),
          String(cf.target_scope || cf.targetScope || 'person'),
          String(cf.field_type || cf.fieldType || 'short_text'),
          JSON.stringify(Array.isArray(cf.options) ? cf.options : []),
          Number(cf.display_order || cf.displayOrder || 0),
          String(cf.visibility || 'tree_members'),
          Boolean(cf.retired),
          req.user!.id,
        ]
      );
    }

    // 2. Sources
    const sources = Array.isArray(payload.sources) ? (payload.sources as Record<string, unknown>[]) : [];
    for (const s of sources) {
      const oldId = String(s.id || '');
      const newSid = `src_${crypto.randomUUID()}`;
      if (oldId) sourceIdMap.set(oldId, newSid);
      await db.query(
        `INSERT INTO sources (id, tree_id, source_type, title, citation, url, reliability_notes, date_accessed, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          newSid,
          newTreeId,
          String(s.source_type || s.sourceType || 'family_document'),
          String(s.title || 'Source').slice(0, 200),
          String(s.citation || ''),
          s.url ? String(s.url) : null,
          String(s.reliability_notes || s.reliabilityNotes || ''),
          s.date_accessed || s.dateAccessed ? String(s.date_accessed || s.dateAccessed) : null,
          req.user!.id,
        ]
      );
    }

    // 3. People (preserving split names, aliases, birth order, uncertain dates, places, notes, custom values)
    const people = payload.people as Record<string, unknown>[];
    for (const p of people) {
      const oldId = String(p.id || '');
      const newPid = `per_${crypto.randomUUID()}`;
      if (oldId) personIdMap.set(oldId, newPid);
      await db.query(
        `INSERT INTO people (
           id, tree_id, display_name, given_name, middle_name, other_names, family_name, aliases, sex_gender,
           life_status, birth_date, birth_place, death_date, death_place, notes, nrc_number, birth_order,
           visibility, custom_values, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18,$19::jsonb,$20,$20)`,
        [
          newPid,
          newTreeId,
          String(p.display_name || p.displayName || 'Unnamed').slice(0, 160),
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
          String(p.nrc_number || p.nrcNumber || '').trim().slice(0, 40),
          p.birth_order !== undefined && p.birth_order !== null
            ? Number(p.birth_order)
            : p.birthOrder !== undefined && p.birthOrder !== null
              ? Number(p.birthOrder)
              : null,
          String(p.visibility || 'tree_members'),
          JSON.stringify(p.custom_values || p.customValues || {}),
          req.user!.id,
        ]
      );
    }

    // 4. Relationships
    const relationships = Array.isArray(payload.relationships) ? (payload.relationships as Record<string, unknown>[]) : [];
    let relCount = 0;
    for (const r of relationships) {
      const na = personIdMap.get(String(r.person_a_id || r.personAId || ''));
      const nb = personIdMap.get(String(r.person_b_id || r.personBId || ''));
      if (!na || !nb) continue;
      const mappedSrcs = (Array.isArray(r.source_ids || r.sourceIds) ? ((r.source_ids || r.sourceIds) as string[]) : [])
        .map((sid) => sourceIdMap.get(String(sid)))
        .filter(Boolean);
      await db.query(
        `INSERT INTO relationships (
           id, tree_id, person_a_id, person_b_id, type, status, start_date, end_date,
           confidence, notes, source_ids, custom_values, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11::jsonb,$12::jsonb,$13)`,
        [
          `rel_${crypto.randomUUID()}`,
          newTreeId,
          na,
          nb,
          String(r.type || 'biological_parent'),
          String(r.status || 'active'),
          r.start_date || r.startDate ? JSON.stringify(r.start_date || r.startDate) : null,
          r.end_date || r.endDate ? JSON.stringify(r.end_date || r.endDate) : null,
          String(r.confidence || 'unsourced'),
          String(r.notes || ''),
          JSON.stringify(mappedSrcs),
          JSON.stringify(r.custom_values || r.customValues || {}),
          req.user!.id,
        ]
      );
      relCount += 1;
    }

    // 5. Stories
    const stories = Array.isArray(payload.stories) ? (payload.stories as Record<string, unknown>[]) : [];
    let storyCount = 0;
    for (const s of stories) {
      if (s.deleted_at) continue;
      const mappedPids = (Array.isArray(s.person_ids || s.personIds) ? ((s.person_ids || s.personIds) as string[]) : [])
        .map((pid) => personIdMap.get(String(pid)))
        .filter(Boolean);
      await db.query(
        `INSERT INTO stories (id, tree_id, title, body, story_type, person_ids, source_ids, media_ids, visibility, consented, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,'[]'::jsonb,'[]'::jsonb,$7,$8,$9)`,
        [
          `sty_${crypto.randomUUID()}`,
          newTreeId,
          String(s.title || 'Family Story').slice(0, 200),
          String(s.body || ''),
          String(s.story_type || s.storyType || 'memory'),
          JSON.stringify(mappedPids),
          String(s.visibility || 'tree_members'),
          s.consented !== false,
          req.user!.id,
        ]
      );
      storyCount += 1;
    }

    // 6. Life Events
    const events = Array.isArray(payload.events) ? (payload.events as Record<string, unknown>[]) : [];
    for (const ev of events) {
      const mappedPid = ev.person_id || ev.personId ? personIdMap.get(String(ev.person_id || ev.personId)) || null : null;
      await db.query(
        `INSERT INTO life_events (id, tree_id, person_id, title, event_type, event_date, place, description, source_ids, media_ids, custom_values, visibility, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'[]'::jsonb,'[]'::jsonb,$9::jsonb,$10,$11)`,
        [
          `evt_${crypto.randomUUID()}`,
          newTreeId,
          mappedPid,
          String(ev.title || 'Event').slice(0, 160),
          String(ev.event_type || ev.eventType || 'milestone'),
          JSON.stringify(ev.event_date || ev.eventDate || { precision: 'not_researched' }),
          String(ev.place || ''),
          String(ev.description || ''),
          JSON.stringify(ev.custom_values || ev.customValues || {}),
          String(ev.visibility || 'tree_members'),
          req.user!.id,
        ]
      );
    }

    await recordAuditEvent({
      treeId: newTreeId,
      actorId: req.user!.id,
      action: 'tree.imported_json',
      entityType: 'family_tree',
      entityId: newTreeId,
      afterState: { treeName, personCount: personIdMap.size, relCount, storyCount },
    });

    res.status(201).json({
      success: true,
      message: `Imported "${treeName}" with ${personIdMap.size} people, ${relCount} relationship(s), and ${storyCount} story(ies).`,
      data: {
        treeId: newTreeId,
        personCount: personIdMap.size,
        relationshipCount: relCount,
        storyCount,
        personIdMap: Object.fromEntries(personIdMap),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to import KinWeave JSON file.', code: 'IMPORT_JSON_ERROR' });
  }
});

// Create a new private family tree (optionally with a starting person)
router.post('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim().slice(0, 1000);
    const locale = String(req.body?.locale || req.user!.locale || 'en').slice(0, 16);
    const startingPersonName = String(req.body?.startingPersonName || '').trim();

    if (!name || name.length > 140) {
      res.status(400).json({ success: false, message: 'Please provide a tree name (1–140 characters).', code: 'INVALID_TREE_NAME' });
      return;
    }

    const db = await getDb();
    const treeId = `tree_${crypto.randomUUID()}`;
    const membershipId = `mem_${crypto.randomUUID()}`;

    await db.query(
      `INSERT INTO family_trees (id, name, description, owner_id, privacy_mode, locale, settings)
       VALUES ($1, $2, $3, $4, 'private', $5, $6::jsonb)`,
      [
        treeId,
        name,
        description,
        req.user!.id,
        locale,
        JSON.stringify({ defaultLivingVisibility: 'tree_members', allowYouthStories: true, gamificationEnabled: true }),
      ]
    );

    await db.query(
      `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
       VALUES ($1, $2, $3, 'owner', 'active')`,
      [membershipId, treeId, req.user!.id]
    );

    let startingPersonId: string | null = null;
    if (startingPersonName) {
      startingPersonId = `per_${crypto.randomUUID()}`;
      await db.query(
        `INSERT INTO people (id, tree_id, display_name, given_name, life_status, visibility, created_by, updated_by)
         VALUES ($1, $2, $3, $4, 'living', 'tree_members', $5, $5)`,
        [startingPersonId, treeId, startingPersonName, startingPersonName.split(' ')[0] || '', req.user!.id]
      );
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.created',
      entityType: 'family_tree',
      entityId: treeId,
      afterState: { name, privacyMode: 'private' },
    });

    res.status(201).json({
      success: true,
      message: 'Private family tree created.',
      data: {
        tree: {
          id: treeId,
          name,
          description,
          ownerId: req.user!.id,
          privacyMode: 'private',
          locale,
          settings: { defaultLivingVisibility: 'tree_members', allowYouthStories: true, gamificationEnabled: true },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          role: 'owner',
          personCount: startingPersonId ? 1 : 0,
          memberCount: 1,
        },
        startingPersonId,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create family tree.', code: 'TREE_CREATE_ERROR' });
  }
});

// Update tree details or explicitly save shared layout
router.patch('/:treeId', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const existing = await db.query<{ name: string; description: string; locale: string; settings: Record<string, unknown> }>(
      'SELECT name, description, locale, settings FROM family_trees WHERE id = $1 AND deleted_at IS NULL',
      [req.params.treeId]
    );
    const cur = existing.rows[0];
    if (!cur) {
      res.status(404).json({ success: false, message: 'Tree not found.', code: 'NOT_FOUND' });
      return;
    }

    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 140) : cur.name;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1000) : cur.description;
    const locale = typeof req.body?.locale === 'string' ? req.body.locale.slice(0, 16) : cur.locale;
    const mergedSettings = { ...(cur.settings || {}), ...(req.body?.settings || {}) };

    await db.query(
      'UPDATE family_trees SET name = $1, description = $2, locale = $3, settings = $4::jsonb, updated_at = NOW() WHERE id = $5',
      [name, description, locale, JSON.stringify(mergedSettings), req.params.treeId]
    );

    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'tree.updated',
      entityType: 'family_tree',
      entityId: String(req.params.treeId),
      beforeState: { name: cur.name, description: cur.description },
      afterState: { name, description },
    });

    res.json({ success: true, message: 'Tree settings updated.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update tree.', code: 'TREE_UPDATE_ERROR' });
  }
});

// Generate a new private family tree from a chosen person/branch or generation level (non-destructive)
router.post('/:treeId/branch-tree', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const sourceTreeId = String(req.params.treeId);
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim().slice(0, 1000);
    const rootPersonId = req.body?.rootPersonId ? String(req.body.rootPersonId) : null;
    const startGeneration = Number(req.body?.startGeneration || 0); // 1-based generation when rootPersonId is omitted
    const includePartners = req.body?.includePartners !== false;
    const maxGenerationsDown = Math.max(0, Number(req.body?.maxGenerationsDown || 0));

    if (!name || name.length > 140) {
      res.status(400).json({ success: false, message: 'Please provide a name for the generated family tree.', code: 'INVALID_TREE_NAME' });
      return;
    }

    const db = await getDb();
    const [peopleRes, relsRes, cfRes] = await Promise.all([
      db.query('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [sourceTreeId]),
      db.query('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [sourceTreeId]),
      db.query('SELECT * FROM custom_field_definitions WHERE tree_id = $1', [sourceTreeId]),
    ]);

    const allPeople = peopleRes.rows;
    const allRels = relsRes.rows;

    const childrenOf = new Map<string, Set<string>>();
    const parentsOf = new Map<string, Set<string>>();
    const partnersOf = new Map<string, Set<string>>();
    for (const p of allPeople) {
      const pid = String(p.id);
      childrenOf.set(pid, new Set());
      parentsOf.set(pid, new Set());
      partnersOf.set(pid, new Set());
    }
    for (const r of allRels) {
      const a = String(r.person_a_id);
      const b = String(r.person_b_id);
      const type = String(r.type);
      if (PARENT_LIKE_TYPES.includes(type as (typeof PARENT_LIKE_TYPES)[number])) {
        childrenOf.get(a)?.add(b);
        parentsOf.get(b)?.add(a);
      } else if (type === 'partner' || type === 'spouse') {
        partnersOf.get(a)?.add(b);
        partnersOf.get(b)?.add(a);
      }
    }

    // Determine seed person IDs
    let seedIds: string[] = [];
    if (rootPersonId) {
      if (!childrenOf.has(rootPersonId)) {
        res.status(404).json({ success: false, message: 'Selected starting person not found in this tree.', code: 'PERSON_NOT_FOUND' });
        return;
      }
      seedIds = [rootPersonId];
    } else if (startGeneration >= 1) {
      // Compute generation depth (1-based) for each person
      const genMap = new Map<string, number>();
      const roots = allPeople
        .map((p) => String(p.id))
        .filter((pid) => (parentsOf.get(pid)?.size || 0) === 0)
        .filter((pid) => {
          // Exclude marrying-in partners of people who have parents
          return !Array.from(partnersOf.get(pid) || []).some((pr) => (parentsOf.get(pr)?.size || 0) > 0);
        });

      const queue: Array<{ id: string; gen: number }> = roots.map((id) => ({ id, gen: 1 }));
      while (queue.length > 0) {
        const { id, gen } = queue.shift()!;
        if ((genMap.get(id) ?? 0) >= gen) continue;
        genMap.set(id, gen);
        for (const pr of partnersOf.get(id) || []) {
          if ((genMap.get(pr) ?? 0) < gen) queue.push({ id: pr, gen });
        }
        for (const ch of childrenOf.get(id) || []) {
          queue.push({ id: ch, gen: gen + 1 });
        }
      }

      seedIds = Array.from(genMap.entries())
        .filter(([, g]) => g === startGeneration)
        .map(([id]) => id);
    } else {
      res.status(400).json({
        success: false,
        message: 'Select either a starting person or a starting generation level.',
        code: 'START_REQUIRED',
      });
      return;
    }

    if (seedIds.length === 0) {
      res.status(400).json({
        success: false,
        message: 'No people found at the selected generation level.',
        code: 'EMPTY_GENERATION',
      });
      return;
    }

    // Collect descendants (and optionally partners) from seedIds
    const selectedIds = new Set<string>();
    const bfs: Array<{ id: string; depth: number }> = seedIds.map((id) => ({ id, depth: 0 }));
    while (bfs.length > 0) {
      const { id, depth } = bfs.shift()!;
      if (selectedIds.has(id)) continue;
      selectedIds.add(id);

      if (includePartners) {
        for (const pr of partnersOf.get(id) || []) {
          if (!selectedIds.has(pr)) {
            selectedIds.add(pr);
            if (maxGenerationsDown === 0 || depth < maxGenerationsDown) {
              for (const ch of childrenOf.get(pr) || []) {
                bfs.push({ id: ch, depth: depth + 1 });
              }
            }
          }
        }
      }

      if (maxGenerationsDown === 0 || depth < maxGenerationsDown) {
        for (const ch of childrenOf.get(id) || []) {
          bfs.push({ id: ch, depth: depth + 1 });
        }
      }
    }

    // Create the new private tree
    const newTreeId = `tree_${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO family_trees (id, name, description, owner_id, privacy_mode, locale, settings)
       VALUES ($1, $2, $3, $4, 'private', 'en', $5::jsonb)`,
      [
        newTreeId,
        name,
        description || `Generated from ${rootPersonId ? 'selected branch' : `Generation ${startGeneration}`}`,
        req.user!.id,
        JSON.stringify({ defaultLivingVisibility: 'tree_members', allowYouthStories: true, gamificationEnabled: true }),
      ]
    );
    await db.query(
      `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
       VALUES ($1, $2, $3, 'owner', 'active')`,
      [`mem_${crypto.randomUUID()}`, newTreeId, req.user!.id]
    );

    // Copy selected people with fresh stable IDs
    const oldToNewPerson = new Map<string, string>();
    for (const p of allPeople) {
      const oldId = String(p.id);
      if (!selectedIds.has(oldId)) continue;
      const newPid = `per_${crypto.randomUUID()}`;
      oldToNewPerson.set(oldId, newPid);
      await db.query(
        `INSERT INTO people (
           id, tree_id, display_name, given_name, middle_name, other_names, family_name, aliases, sex_gender,
           life_status, birth_date, birth_place, death_date, death_place, notes, visibility, custom_values, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17::jsonb,$18,$18)`,
        [
          newPid,
          newTreeId,
          p.display_name,
          p.given_name || '',
          p.middle_name || '',
          p.other_names || '',
          p.family_name || '',
          JSON.stringify(p.aliases || []),
          p.sex_gender || '',
          p.life_status || 'living',
          JSON.stringify(p.birth_date || { precision: 'not_researched' }),
          p.birth_place || '',
          JSON.stringify(p.death_date || { precision: 'not_applicable' }),
          p.death_place || '',
          p.notes || '',
          p.visibility || 'tree_members',
          JSON.stringify(p.custom_values || {}),
          req.user!.id,
        ]
      );
    }

    // Copy relationships where both endpoints are inside the new tree
    let relCount = 0;
    for (const r of allRels) {
      const na = oldToNewPerson.get(String(r.person_a_id));
      const nb = oldToNewPerson.get(String(r.person_b_id));
      if (!na || !nb) continue;
      await db.query(
        `INSERT INTO relationships (
           id, tree_id, person_a_id, person_b_id, type, status, start_date, end_date,
           confidence, notes, source_ids, custom_values, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11::jsonb,$12::jsonb,$13)`,
        [
          `rel_${crypto.randomUUID()}`,
          newTreeId,
          na,
          nb,
          r.type,
          r.status || 'active',
          r.start_date ? JSON.stringify(r.start_date) : null,
          r.end_date ? JSON.stringify(r.end_date) : null,
          r.confidence || 'unsourced',
          r.notes || '',
          JSON.stringify([]),
          JSON.stringify(r.custom_values || {}),
          req.user!.id,
        ]
      );
      relCount += 1;
    }

    // Copy custom field definitions so existing custom values stay labeled
    for (const cf of cfRes.rows) {
      await db.query(
        `INSERT INTO custom_field_definitions
           (id, tree_id, field_key, label, help_text, target_scope, field_type, options, display_order, visibility, retired, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)`,
        [
          `cf_${crypto.randomUUID()}`,
          newTreeId,
          cf.field_key,
          cf.label,
          cf.help_text || '',
          cf.target_scope,
          cf.field_type,
          JSON.stringify(cf.options || []),
          cf.display_order || 0,
          cf.visibility || 'tree_members',
          Boolean(cf.retired),
          req.user!.id,
        ]
      );
    }

    await recordAuditEvent({
      treeId: newTreeId,
      actorId: req.user!.id,
      action: 'tree.generated_from_generation',
      entityType: 'family_tree',
      entityId: newTreeId,
      afterState: { sourceTreeId, rootPersonId, startGeneration, personCount: oldToNewPerson.size, relCount },
    });

    res.status(201).json({
      success: true,
      message: `Generated "${name}" with ${oldToNewPerson.size} people and ${relCount} relationship(s).`,
      data: { treeId: newTreeId, personCount: oldToNewPerson.size, relationshipCount: relCount },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to generate branch family tree.', code: 'BRANCH_TREE_ERROR' });
  }
});

// Admin / Owner 1-click Clear All Data for a single family tree (with automatic pre-clear safety backup & audit)
router.post('/:treeId/clear-data', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body?.confirm !== 'CLEAR_TREE_DATA') {
      res.status(400).json({
        success: false,
        message: 'Confirm clearing all tree data by sending confirm: "CLEAR_TREE_DATA".',
        code: 'CONFIRMATION_REQUIRED',
      });
      return;
    }

    const db = await getDb();
    const treeId = String(req.params.treeId);

    // 1. Automatically capture a safety backup snapshot before clearing
    const [people, relationships, events, stories, sources, customFields] = await Promise.all([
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
        `Auto-backup before clear (${new Date().toISOString().slice(0, 16)})`,
        JSON.stringify({
          people: people.rows,
          relationships: relationships.rows,
          events: events.rows,
          stories: stories.rows,
          sources: sources.rows,
          customFields: customFields.rows,
        }),
      ]
    );

    // 2. Scoped strictly to this treeId: soft-delete people/relationships/stories/media & clear tree-scoped child tables
    await db.query('UPDATE relationships SET deleted_at = NOW(), updated_at = NOW() WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]);
    await db.query('UPDATE people SET deleted_at = NOW(), updated_by = $2, updated_at = NOW() WHERE tree_id = $1 AND deleted_at IS NULL', [treeId, req.user!.id]);
    await db.query('UPDATE stories SET deleted_at = NOW(), updated_at = NOW() WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]);
    await db.query('UPDATE media_assets SET deleted_at = NOW(), updated_at = NOW() WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]);
    await db.query('DELETE FROM life_events WHERE tree_id = $1', [treeId]);
    await db.query('DELETE FROM sources WHERE tree_id = $1', [treeId]);
    await db.query('DELETE FROM contributions WHERE tree_id = $1', [treeId]);
    await db.query('DELETE FROM quest_progress WHERE tree_id = $1', [treeId]);
    await db.query('DELETE FROM custom_field_definitions WHERE tree_id = $1', [treeId]);

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.data_cleared',
      entityType: 'family_tree',
      entityId: treeId,
      metadata: {
        safetyBackupId: backupId,
        clearedPeople: people.rows.length,
        clearedRelationships: relationships.rows.length,
        clearedStories: stories.rows.length,
      },
    });

    res.json({
      success: true,
      message: 'All data for this family tree has been cleared (an automatic safety backup snapshot was saved first).',
      data: { safetyBackupId: backupId },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to clear family tree data.', code: 'CLEAR_TREE_ERROR' });
  }
});

// Soft-delete tree (Owner only, explicit confirmation)
router.delete('/:treeId', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body?.confirm !== 'DELETE_TREE') {
      res.status(400).json({
        success: false,
        message: 'Confirm tree deletion by sending confirm: "DELETE_TREE".',
        code: 'CONFIRMATION_REQUIRED',
      });
      return;
    }
    const db = await getDb();
    await db.query('UPDATE family_trees SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1', [req.params.treeId]);
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'tree.deleted',
      entityType: 'family_tree',
      entityId: String(req.params.treeId),
    });
    res.json({ success: true, message: 'Family tree deleted.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to delete tree.', code: 'TREE_DELETE_ERROR' });
  }
});

// Transfer ownership (Owner only)
router.post('/:treeId/transfer-ownership', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    const newOwnerId = String(req.body?.newOwnerId || '');
    if (!newOwnerId || newOwnerId === req.user!.id) {
      res.status(400).json({ success: false, message: 'Select another active tree member to transfer ownership to.', code: 'INVALID_TARGET' });
      return;
    }
    const db = await getDb();
    const member = await db.query(
      "SELECT id FROM tree_memberships WHERE tree_id = $1 AND user_id = $2 AND status = 'active'",
      [req.params.treeId, newOwnerId]
    );
    if (member.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Target user must already be an active member of this tree.', code: 'MEMBER_NOT_FOUND' });
      return;
    }

    await db.query('UPDATE family_trees SET owner_id = $1, updated_at = NOW() WHERE id = $2', [newOwnerId, req.params.treeId]);
    await db.query("UPDATE tree_memberships SET role = 'owner' WHERE tree_id = $1 AND user_id = $2", [req.params.treeId, newOwnerId]);
    await db.query("UPDATE tree_memberships SET role = 'editor' WHERE tree_id = $1 AND user_id = $2", [req.params.treeId, req.user!.id]);

    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'tree.ownership_transferred',
      entityType: 'family_tree',
      entityId: String(req.params.treeId),
      beforeState: { ownerId: req.user!.id },
      afterState: { ownerId: newOwnerId },
    });

    res.json({ success: true, message: 'Tree ownership transferred successfully. Your role is now Editor.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to transfer ownership.', code: 'TRANSFER_ERROR' });
  }
});

// Authorized Family Contact Directory: returns only member contacts the current user is permitted to see
router.get('/:treeId/contacts', requireAuth, requireTreeRole('viewer'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const callerId = req.user!.id;
    const rows = await db.query<{
      user_id: string;
      display_name: string;
      phone: string;
      secondary_phone: string;
      contact_email: string;
      street_address: string;
      place_summary: string;
      postal_code: string;
      visibility: string;
      shared_user_ids: string[];
      updated_at: string;
    }>(
      `SELECT c.*, u.display_name
       FROM tree_memberships m
       JOIN users u ON u.id = m.user_id
       JOIN user_contact_profiles c ON c.user_id = m.user_id
       WHERE m.tree_id = $1 AND m.status = 'active' AND u.deleted_at IS NULL
       ORDER BY u.display_name ASC`,
      [req.params.treeId]
    );

    const visibleContacts = rows.rows
      .filter((r) => {
        if (r.user_id === callerId) return true;
        if (r.visibility === 'public' || r.visibility === 'tree_members') return true;
        if (r.visibility === 'specific_members') {
          const allowed = Array.isArray(r.shared_user_ids) ? r.shared_user_ids : [];
          return allowed.includes(callerId);
        }
        return false;
      })
      .map((r) => ({
        userId: r.user_id,
        displayName: r.display_name,
        phone: r.phone,
        secondaryPhone: r.secondary_phone,
        contactEmail: r.contact_email,
        streetAddress: r.street_address,
        placeSummary: r.place_summary,
        postalCode: r.postal_code,
        visibility: r.visibility,
        sharedUserIds: r.user_id === callerId && Array.isArray(r.shared_user_ids) ? r.shared_user_ids : [],
        updatedAt: new Date(r.updated_at).toISOString(),
      }));

    res.json({
      success: true,
      message: 'Permitted family contacts loaded.',
      data: { contacts: visibleContacts },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load family contacts.', code: 'CONTACTS_ERROR' });
  }
});

// Members management
router.get('/:treeId/members', requireAuth, requireTreeRole('viewer'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      id: string;
      tree_id: string;
      user_id: string;
      role: TreeRole;
      status: string;
      joined_at: string;
      revoked_at: string | null;
      email: string;
      display_name: string;
    }>(
      `SELECT m.*, u.email, u.display_name
       FROM tree_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.tree_id = $1 AND m.status = 'active'
       ORDER BY m.joined_at ASC`,
      [req.params.treeId]
    );
    res.json({
      success: true,
      message: 'Members loaded.',
      data: {
        members: result.rows.map((r) => ({
          id: r.id,
          treeId: r.tree_id,
          userId: r.user_id,
          email: r.email,
          displayName: r.display_name,
          role: r.role,
          status: r.status,
          joinedAt: new Date(r.joined_at).toISOString(),
        })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load members.', code: 'MEMBERS_ERROR' });
  }
});

// Direct Add Member by Email (Owner or Co-Admin):
// - If the email already has a KinWeave account -> immediately grants permanent membership!
// - If not registered yet -> creates an expiring invitation with a Join Code for WhatsApp / Email sharing.
router.post('/:treeId/members/direct', requireAuth, requireTreeRole('admin'), inviteLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const treeId = String(req.params.treeId);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = String(req.body?.role || 'editor') as TreeRole;
    const expiresInHours = Math.min(Math.max(Number(req.body?.expiresInHours || 168), 1), 720);

    if (!email || !email.includes('@')) {
      res.status(400).json({ success: false, message: 'Enter a valid email address.', code: 'INVALID_EMAIL' });
      return;
    }
    if (!['admin', 'editor', 'contributor', 'viewer', 'youth'].includes(role)) {
      res.status(400).json({ success: false, message: 'Choose a valid member role.', code: 'INVALID_ROLE' });
      return;
    }

    const db = await getDb();
    const existingUser = await db.query<{ id: string; display_name: string; email: string }>(
      'SELECT id, display_name, email FROM users WHERE email = $1 AND deleted_at IS NULL',
      [email]
    );

    const found = existingUser.rows[0];
    if (found) {
      // Prevent demoting the tree owner
      const treeRow = await db.query<{ owner_id: string }>('SELECT owner_id FROM family_trees WHERE id = $1', [treeId]);
      if (treeRow.rows[0]?.owner_id === found.id) {
        res.status(400).json({ success: false, message: 'This user is already the Owner of this family tree.', code: 'ALREADY_OWNER' });
        return;
      }

      const memId = `mem_${crypto.randomUUID()}`;
      await db.query(
        `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
         VALUES ($1, $2, $3, $4, 'active')
         ON CONFLICT (tree_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active', revoked_at = NULL`,
        [memId, treeId, found.id, role]
      );

      await recordAuditEvent({
        treeId,
        actorId: req.user!.id,
        action: 'member.added_directly',
        entityType: 'membership',
        entityId: found.id,
        afterState: { role },
      });

      res.status(201).json({
        success: true,
        message: `${found.display_name} now has permanent "${role}" access to this family tree!`,
        data: {
          mode: 'added_directly',
          member: {
            id: memId,
            treeId,
            userId: found.id,
            email: found.email,
            displayName: found.display_name,
            role,
            status: 'active',
            joinedAt: new Date().toISOString(),
          },
        },
      });
      return;
    }

    // User does not have an account yet -> create invitation with short Join Code ready for WhatsApp / Email
    const id = `inv_${crypto.randomUUID()}`;
    const token = crypto.randomBytes(20).toString('hex');
    const joinCode = generateJoinCode();
    const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString();

    await db.query(
      `INSERT INTO tree_invitations (id, tree_id, invited_email, role, token, join_code, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, treeId, email, role, token, joinCode, expiresAt, req.user!.id]
    );

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'invitation.created',
      entityType: 'invitation',
      entityId: id,
      afterState: { role, expiresAt },
    });

    res.status(201).json({
      success: true,
      message: `No KinWeave account exists for ${email} yet — created a shareable invite link and Join Code (${joinCode}). Once they join, their "${role}" access is permanent.`,
      data: {
        mode: 'invitation_created',
        invitation: {
          id,
          treeId,
          invitedEmail: email,
          role,
          token,
          joinCode,
          expiresAt,
          createdBy: req.user!.id,
          createdAt: new Date().toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to add member right now.', code: 'DIRECT_ADD_ERROR' });
  }
});

router.patch('/:treeId/members/:userId', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const role = String(req.body?.role || '') as TreeRole;
    if (!['admin', 'editor', 'contributor', 'viewer', 'youth'].includes(role)) {
      res.status(400).json({ success: false, message: 'Invalid role selected.', code: 'INVALID_ROLE' });
      return;
    }
    const db = await getDb();
    const treeRow = await db.query<{ owner_id: string }>('SELECT owner_id FROM family_trees WHERE id = $1', [req.params.treeId]);
    if (treeRow.rows[0]?.owner_id === req.params.userId) {
      res.status(400).json({ success: false, message: 'Use ownership transfer to change the Owner role.', code: 'CANNOT_DEMOTE_OWNER' });
      return;
    }
    await db.query('UPDATE tree_memberships SET role = $1 WHERE tree_id = $2 AND user_id = $3', [
      role,
      req.params.treeId,
      req.params.userId,
    ]);
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'member.role_changed',
      entityType: 'membership',
      entityId: String(req.params.userId),
      afterState: { role },
    });
    res.json({ success: true, message: 'Member role updated.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update member role.', code: 'MEMBER_UPDATE_ERROR' });
  }
});

router.delete('/:treeId/members/:userId', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeRow = await db.query<{ owner_id: string }>('SELECT owner_id FROM family_trees WHERE id = $1', [req.params.treeId]);
    if (treeRow.rows[0]?.owner_id === req.params.userId) {
      res.status(400).json({ success: false, message: 'The tree Owner cannot be removed.', code: 'CANNOT_REMOVE_OWNER' });
      return;
    }
    await db.query(
      "UPDATE tree_memberships SET status = 'revoked', revoked_at = NOW() WHERE tree_id = $1 AND user_id = $2",
      [req.params.treeId, req.params.userId]
    );
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'member.revoked',
      entityType: 'membership',
      entityId: String(req.params.userId),
    });
    res.json({ success: true, message: 'Member access revoked.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to revoke member.', code: 'MEMBER_REVOKE_ERROR' });
  }
});

// Expiring, revocable invitations (Owner or Co-Admin)
router.get('/:treeId/invitations', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      id: string;
      tree_id: string;
      invited_email: string | null;
      role: TreeRole;
      token: string;
      join_code: string | null;
      expires_at: string;
      revoked_at: string | null;
      accepted_by: string | null;
      accepted_at: string | null;
      created_by: string;
      created_at: string;
    }>('SELECT * FROM tree_invitations WHERE tree_id = $1 ORDER BY created_at DESC', [req.params.treeId]);

    res.json({
      success: true,
      message: 'Invitations loaded.',
      data: {
        invitations: result.rows.map((r) => ({
          id: r.id,
          treeId: r.tree_id,
          invitedEmail: r.invited_email,
          role: r.role,
          token: r.token,
          joinCode: r.join_code || null,
          expiresAt: new Date(r.expires_at).toISOString(),
          revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
          acceptedBy: r.accepted_by,
          acceptedAt: r.accepted_at ? new Date(r.accepted_at).toISOString() : null,
          createdBy: r.created_by,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load invitations.', code: 'INVITES_ERROR' });
  }
});

router.post('/:treeId/invitations', requireAuth, requireTreeRole('admin'), inviteLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const role = String(req.body?.role || 'contributor') as TreeRole;
    if (!['admin', 'editor', 'contributor', 'viewer', 'youth'].includes(role)) {
      res.status(400).json({ success: false, message: 'Choose a valid invitee role.', code: 'INVALID_ROLE' });
      return;
    }
    const invitedEmail = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;
    const expiresInHours = Math.min(Math.max(Number(req.body?.expiresInHours || 168), 1), 720);
    const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString();
    const id = `inv_${crypto.randomUUID()}`;
    const token = crypto.randomBytes(20).toString('hex');
    const joinCode = generateJoinCode();

    const db = await getDb();
    await db.query(
      `INSERT INTO tree_invitations (id, tree_id, invited_email, role, token, join_code, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, req.params.treeId, invitedEmail, role, token, joinCode, expiresAt, req.user!.id]
    );

    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'invitation.created',
      entityType: 'invitation',
      entityId: id,
      afterState: { role, expiresAt },
    });

    res.status(201).json({
      success: true,
      message: 'Expiring invitation link & Join Code created.',
      data: {
        invitation: {
          id,
          treeId: req.params.treeId,
          invitedEmail,
          role,
          token,
          joinCode,
          expiresAt,
          createdBy: req.user!.id,
          createdAt: new Date().toISOString(),
        },
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create invitation.', code: 'INVITE_CREATE_ERROR' });
  }
});

router.delete('/:treeId/invitations/:inviteId', requireAuth, requireTreeRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    await db.query('UPDATE tree_invitations SET revoked_at = NOW() WHERE id = $1 AND tree_id = $2', [
      req.params.inviteId,
      req.params.treeId,
    ]);
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'invitation.revoked',
      entityType: 'invitation',
      entityId: String(req.params.inviteId),
    });
    res.json({ success: true, message: 'Invitation revoked.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to revoke invitation.', code: 'INVITE_REVOKE_ERROR' });
  }
});

// Preview an invitation by token OR short Join Code (exposes ONLY tree name & requested role, never tree data)
router.get('/invitations/preview/:token', async (req, res) => {
  try {
    const lookup = normalizeInviteLookup(String(req.params.token || ''));
    const db = await getDb();
    const result = await db.query<{
      id: string;
      tree_id: string;
      tree_name: string;
      role: TreeRole;
      expires_at: string;
      revoked_at: string | null;
      accepted_at: string | null;
    }>(
      `SELECT i.id, i.tree_id, t.name AS tree_name, i.role, i.expires_at, i.revoked_at, i.accepted_at
       FROM tree_invitations i
       JOIN family_trees t ON t.id = i.tree_id
       WHERE (i.token = $1 OR UPPER(COALESCE(i.join_code, '')) = UPPER($1)) AND t.deleted_at IS NULL`,
      [lookup]
    );
    const inv = result.rows[0];
    if (!inv || inv.revoked_at || inv.accepted_at || new Date(inv.expires_at).getTime() <= Date.now()) {
      res.status(404).json({
        success: false,
        message: 'This invitation link or Join Code is invalid, expired, or has been revoked.',
        code: 'INVITE_INVALID',
      });
      return;
    }
    res.json({
      success: true,
      message: 'Invitation preview ready.',
      data: {
        treeName: inv.tree_name,
        role: inv.role,
        expiresAt: new Date(inv.expires_at).toISOString(),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to preview invitation.', code: 'INVITE_PREVIEW_ERROR' });
  }
});

// Accept an invitation by token OR short Join Code (grants permanent membership!)
router.post('/invitations/accept/:token', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const lookup = normalizeInviteLookup(String(req.params.token || ''));
    const db = await getDb();
    const result = await db.query<{
      id: string;
      tree_id: string;
      invited_email: string | null;
      role: TreeRole;
      expires_at: string;
      revoked_at: string | null;
      accepted_at: string | null;
    }>("SELECT * FROM tree_invitations WHERE token = $1 OR UPPER(COALESCE(join_code, '')) = UPPER($1)", [lookup]);

    const inv = result.rows[0];
    if (!inv || inv.revoked_at || inv.accepted_at || new Date(inv.expires_at).getTime() <= Date.now()) {
      res.status(400).json({
        success: false,
        message: 'This invitation is no longer valid.',
        code: 'INVITE_INVALID',
      });
      return;
    }
    if (inv.invited_email && inv.invited_email !== req.user!.email) {
      res.status(403).json({
        success: false,
        message: 'This invitation was issued for a different email address.',
        code: 'INVITE_EMAIL_MISMATCH',
      });
      return;
    }

    const memId = `mem_${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO tree_memberships (id, tree_id, user_id, role, status)
       VALUES ($1, $2, $3, $4, 'active')
       ON CONFLICT (tree_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active', revoked_at = NULL`,
      [memId, inv.tree_id, req.user!.id, inv.role]
    );
    await db.query('UPDATE tree_invitations SET accepted_by = $1, accepted_at = NOW() WHERE id = $2', [
      req.user!.id,
      inv.id,
    ]);

    await recordAuditEvent({
      treeId: inv.tree_id,
      actorId: req.user!.id,
      action: 'invitation.accepted',
      entityType: 'membership',
      entityId: req.user!.id,
      afterState: { role: inv.role },
    });

    res.json({ success: true, message: 'You have joined the family tree.', data: { treeId: inv.tree_id, role: inv.role } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to accept invitation.', code: 'INVITE_ACCEPT_ERROR' });
  }
});

// Audit history & authorized revert
router.get('/:treeId/audit', requireAuth, requireTreeRole('viewer'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const result = await db.query<{
      id: string;
      tree_id: string;
      actor_id: string;
      actor_name: string | null;
      action: string;
      entity_type: string;
      entity_id: string;
      before_state: Record<string, unknown> | null;
      after_state: Record<string, unknown> | null;
      metadata: Record<string, unknown> | null;
      created_at: string;
    }>(
      `SELECT a.*, u.display_name AS actor_name
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.tree_id = $1
       ORDER BY a.created_at DESC
       LIMIT 100`,
      [req.params.treeId]
    );
    res.json({
      success: true,
      message: 'Audit history loaded.',
      data: {
        events: result.rows.map((r) => ({
          id: r.id,
          treeId: r.tree_id,
          actorId: r.actor_id,
          actorName: r.actor_name || 'Member',
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          beforeState: r.before_state,
          afterState: r.after_state,
          metadata: r.metadata,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load audit log.', code: 'AUDIT_ERROR' });
  }
});

// Revert an audited person update (Owner only)
router.post('/:treeId/audit/:auditId/revert', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const aud = await db.query<{
      entity_type: string;
      entity_id: string;
      before_state: Record<string, unknown> | null;
    }>('SELECT entity_type, entity_id, before_state FROM audit_events WHERE id = $1 AND tree_id = $2', [
      req.params.auditId,
      req.params.treeId,
    ]);
    const row = aud.rows[0];
    if (!row || !row.before_state || row.entity_type !== 'person') {
      res.status(400).json({
        success: false,
        message: 'Only person record edits with a saved prior state can be automatically reverted.',
        code: 'NOT_REVERTIBLE',
      });
      return;
    }

    const b = row.before_state;
    await db.query(
      `UPDATE people
       SET display_name = COALESCE($1, display_name),
           notes = COALESCE($2, notes),
           birth_place = COALESCE($3, birth_place),
           death_place = COALESCE($4, death_place),
           version = version + 1,
           updated_by = $5,
           updated_at = NOW()
       WHERE id = $6 AND tree_id = $7`,
      [
        b.displayName ?? null,
        b.notes ?? null,
        b.birthPlace ?? null,
        b.deathPlace ?? null,
        req.user!.id,
        row.entity_id,
        req.params.treeId,
      ]
    );

    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'audit.reverted',
      entityType: row.entity_type,
      entityId: row.entity_id,
      afterState: b,
      metadata: { revertedAuditId: req.params.auditId },
    });

    res.json({ success: true, message: 'Prior record state restored with an audit entry.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to revert change.', code: 'REVERT_ERROR' });
  }
});

// Backup snapshot & restore (Owner only)
router.post('/:treeId/backups', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const label = String(req.body?.label || `Backup ${new Date().toISOString().slice(0, 16)}`).slice(0, 120);

    const [people, relationships, events, stories, sources, customFields] = await Promise.all([
      db.query('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM life_events WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM stories WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM sources WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM custom_field_definitions WHERE tree_id = $1', [treeId]),
    ]);

    const backupId = `bkp_${crypto.randomUUID()}`;
    const snapshot = {
      people: people.rows,
      relationships: relationships.rows,
      events: events.rows,
      stories: stories.rows,
      sources: sources.rows,
      customFields: customFields.rows,
    };

    await db.query(
      'INSERT INTO tree_backups (id, tree_id, created_by, label, snapshot) VALUES ($1, $2, $3, $4, $5::jsonb)',
      [backupId, treeId, req.user!.id, label, JSON.stringify(snapshot)]
    );

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.backup_created',
      entityType: 'backup',
      entityId: backupId,
      metadata: { label },
    });

    res.status(201).json({
      success: true,
      message: 'Backup snapshot created.',
      data: { id: backupId, label, createdAt: new Date().toISOString() },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to create backup.', code: 'BACKUP_ERROR' });
  }
});

router.get('/:treeId/backups', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const rows = await db.query<{ id: string; label: string; created_at: string }>(
      'SELECT id, label, created_at FROM tree_backups WHERE tree_id = $1 ORDER BY created_at DESC LIMIT 20',
      [req.params.treeId]
    );
    res.json({
      success: true,
      message: 'Backups loaded.',
      data: {
        backups: rows.rows.map((r) => ({ id: r.id, label: r.label, createdAt: new Date(r.created_at).toISOString() })),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load backups.', code: 'BACKUP_LIST_ERROR' });
  }
});

// Restore a prior backup snapshot safely (Owner only; takes an automatic pre-restore safety snapshot first)
router.post('/:treeId/backups/:backupId/restore', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body?.confirm !== 'RESTORE_BACKUP') {
      res.status(400).json({
        success: false,
        message: 'Confirm snapshot restore by sending confirm: "RESTORE_BACKUP".',
        code: 'CONFIRMATION_REQUIRED',
      });
      return;
    }

    const db = await getDb();
    const treeId = String(req.params.treeId);
    const bkpRes = await db.query<{ id: string; label: string; snapshot: Record<string, unknown[]> }>(
      'SELECT id, label, snapshot FROM tree_backups WHERE id = $1 AND tree_id = $2',
      [req.params.backupId, treeId]
    );
    const bkp = bkpRes.rows[0];
    if (!bkp || !bkp.snapshot) {
      res.status(404).json({ success: false, message: 'Backup snapshot not found.', code: 'NOT_FOUND' });
      return;
    }

    // 1. Automatic pre-restore safety snapshot
    const [curPeople, curRels, curEvents, curStories, curSources, curCf] = await Promise.all([
      db.query('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM life_events WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM stories WHERE tree_id = $1 AND deleted_at IS NULL', [treeId]),
      db.query('SELECT * FROM sources WHERE tree_id = $1', [treeId]),
      db.query('SELECT * FROM custom_field_definitions WHERE tree_id = $1', [treeId]),
    ]);
    const preRestoreId = `bkp_${crypto.randomUUID()}`;
    await db.query(
      'INSERT INTO tree_backups (id, tree_id, created_by, label, snapshot) VALUES ($1, $2, $3, $4, $5::jsonb)',
      [
        preRestoreId,
        treeId,
        req.user!.id,
        `Auto-backup before restore (${new Date().toISOString().slice(0, 16)})`,
        JSON.stringify({
          people: curPeople.rows,
          relationships: curRels.rows,
          events: curEvents.rows,
          stories: curStories.rows,
          sources: curSources.rows,
          customFields: curCf.rows,
        }),
      ]
    );

    // 2. Restore snapshot records via safe upsert (preserving IDs and restoring soft-deleted rows)
    const snap = bkp.snapshot;
    const snapPeople = Array.isArray(snap.people) ? (snap.people as Record<string, unknown>[]) : [];
    const snapRels = Array.isArray(snap.relationships) ? (snap.relationships as Record<string, unknown>[]) : [];
    const snapStories = Array.isArray(snap.stories) ? (snap.stories as Record<string, unknown>[]) : [];
    const snapSources = Array.isArray(snap.sources) ? (snap.sources as Record<string, unknown>[]) : [];

    for (const p of snapPeople) {
      await db.query(
        `INSERT INTO people (
           id, tree_id, display_name, given_name, middle_name, other_names, family_name, aliases, sex_gender,
           life_status, birth_date, birth_place, death_date, death_place, notes, birth_order, visibility, custom_values,
           created_by, updated_by, deleted_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18::jsonb,$19,$20,NULL)
         ON CONFLICT (id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           given_name = EXCLUDED.given_name,
           middle_name = EXCLUDED.middle_name,
           other_names = EXCLUDED.other_names,
           family_name = EXCLUDED.family_name,
           aliases = EXCLUDED.aliases,
           sex_gender = EXCLUDED.sex_gender,
           life_status = EXCLUDED.life_status,
           birth_date = EXCLUDED.birth_date,
           birth_place = EXCLUDED.birth_place,
           death_date = EXCLUDED.death_date,
           death_place = EXCLUDED.death_place,
           notes = EXCLUDED.notes,
           birth_order = EXCLUDED.birth_order,
           visibility = EXCLUDED.visibility,
           custom_values = EXCLUDED.custom_values,
           deleted_at = NULL,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
        [
          p.id,
          treeId,
          p.display_name || 'Unnamed',
          p.given_name || '',
          p.middle_name || '',
          p.other_names || '',
          p.family_name || '',
          JSON.stringify(p.aliases || []),
          p.sex_gender || '',
          p.life_status || 'living',
          JSON.stringify(p.birth_date || { precision: 'not_researched' }),
          p.birth_place || '',
          JSON.stringify(p.death_date || { precision: 'not_applicable' }),
          p.death_place || '',
          p.notes || '',
          p.birth_order ?? null,
          p.visibility || 'tree_members',
          JSON.stringify(p.custom_values || {}),
          p.created_by || req.user!.id,
          req.user!.id,
        ]
      );
    }

    for (const r of snapRels) {
      await db.query(
        `INSERT INTO relationships (
           id, tree_id, person_a_id, person_b_id, type, status, start_date, end_date,
           confidence, notes, source_ids, custom_values, created_by, deleted_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11::jsonb,$12::jsonb,$13,NULL)
         ON CONFLICT (id) DO UPDATE SET
           type = EXCLUDED.type,
           status = EXCLUDED.status,
           confidence = EXCLUDED.confidence,
           notes = EXCLUDED.notes,
           deleted_at = NULL,
           updated_at = NOW()`,
        [
          r.id,
          treeId,
          r.person_a_id,
          r.person_b_id,
          r.type,
          r.status || 'active',
          r.start_date ? JSON.stringify(r.start_date) : null,
          r.end_date ? JSON.stringify(r.end_date) : null,
          r.confidence || 'unsourced',
          r.notes || '',
          JSON.stringify(r.source_ids || []),
          JSON.stringify(r.custom_values || {}),
          r.created_by || req.user!.id,
        ]
      );
    }

    for (const s of snapStories) {
      await db.query(
        `INSERT INTO stories (id, tree_id, title, body, story_type, person_ids, source_ids, media_ids, visibility, consented, created_by, deleted_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,NULL)
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, deleted_at = NULL, updated_at = NOW()`,
        [
          s.id,
          treeId,
          s.title || 'Story',
          s.body || '',
          s.story_type || 'story',
          JSON.stringify(s.person_ids || []),
          JSON.stringify(s.source_ids || []),
          JSON.stringify(s.media_ids || []),
          s.visibility || 'tree_members',
          s.consented !== false,
          s.created_by || req.user!.id,
        ]
      );
    }

    for (const src of snapSources) {
      await db.query(
        `INSERT INTO sources (id, tree_id, source_type, title, citation, url, reliability_notes, date_accessed, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          src.id,
          treeId,
          src.source_type || 'family_document',
          src.title || 'Source',
          src.citation || '',
          src.url || null,
          src.reliability_notes || '',
          src.date_accessed || null,
          src.created_by || req.user!.id,
        ]
      );
    }

    await recordAuditEvent({
      treeId,
      actorId: req.user!.id,
      action: 'tree.backup_restored',
      entityType: 'backup',
      entityId: bkp.id,
      metadata: {
        restoredLabel: bkp.label,
        preRestoreBackupId: preRestoreId,
        restoredPeople: snapPeople.length,
        restoredRelationships: snapRels.length,
      },
    });

    res.json({
      success: true,
      message: `Restored "${bkp.label}" (${snapPeople.length} people, ${snapRels.length} relationships). A pre-restore safety backup was saved automatically.`,
      data: { preRestoreBackupId: preRestoreId, restoredPeople: snapPeople.length },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to restore backup snapshot.', code: 'RESTORE_ERROR' });
  }
});

export default router;
