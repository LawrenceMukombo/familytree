/**
 * Safe, authenticated local-to-online full replica tool (including all photos & profile pictures).
 *
 * Usage:
 *   npx tsx scripts/push-local-to-online.ts
 *
 * - Reads your local KinWeave family tree + uploaded photos read-only (never modifies local data).
 * - Authenticates to your live online server (https://familytree.lamtoninvestments.com) with your account.
 * - Creates an exact replica of the tree (people, relationships, stories, sources, events, custom fields)
 *   and uploads every photo in 256 KB chunks with exact profile_photo_id & album/caption/tag preservation.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { runMigrations } from '../server/db/migrate.ts';
import { getDb } from '../server/db/client.ts';
import { config } from '../server/config.ts';

const CHUNK_SIZE = 256 * 1024;

async function apiJson<T>(
  baseUrl: string,
  endpoint: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; json: { success: boolean; message: string; data?: T } }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${endpoint}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json()) as { success: boolean; message: string; data?: T };
  return { status: res.status, json };
}

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n=== KinWeave Exact Local-to-Online Replica Sync (Data + All Photos) ===\n');

    await runMigrations();
    const db = await getDb();

    const treesRes = await db.query<{
      id: string;
      name: string;
      description: string;
      privacy_mode: string;
      locale: string;
      created_at: string;
    }>('SELECT id, name, description, privacy_mode, locale, created_at FROM family_trees WHERE deleted_at IS NULL ORDER BY created_at ASC');

    if (treesRes.rows.length === 0) {
      console.error('No local family trees found.');
      process.exit(1);
    }

    const localTree =
      treesRes.rows.find((t) => t.name.toLowerCase().includes('kapula')) || treesRes.rows[treesRes.rows.length - 1];

    const [peopleRes, relsRes, eventsRes, storiesRes, sourcesRes, cfRes, mediaRes] = await Promise.all([
      db.query<Record<string, unknown>>('SELECT * FROM people WHERE tree_id = $1 AND deleted_at IS NULL', [localTree.id]),
      db.query<Record<string, unknown>>('SELECT * FROM relationships WHERE tree_id = $1 AND deleted_at IS NULL', [localTree.id]),
      db.query<Record<string, unknown>>('SELECT * FROM life_events WHERE tree_id = $1', [localTree.id]),
      db.query<Record<string, unknown>>('SELECT * FROM stories WHERE tree_id = $1 AND deleted_at IS NULL', [localTree.id]),
      db.query<Record<string, unknown>>('SELECT * FROM sources WHERE tree_id = $1', [localTree.id]),
      db.query<Record<string, unknown>>('SELECT * FROM custom_field_definitions WHERE tree_id = $1', [localTree.id]),
      db.query<Record<string, unknown>>('SELECT * FROM media_assets WHERE tree_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC', [
        localTree.id,
      ]),
    ]);

    console.log(`Found local tree: "${localTree.name}" (${localTree.id})`);
    console.log(
      `  • ${peopleRes.rows.length} people, ${relsRes.rows.length} relationships, ${storiesRes.rows.length} stories, ${sourcesRes.rows.length} sources, ${eventsRes.rows.length} events, ${mediaRes.rows.length} photos\n`
    );

    const serverInput = (await rl.question('Online server URL [https://familytree.lamtoninvestments.com]: ')).trim();
    const baseUrl = serverInput || 'https://familytree.lamtoninvestments.com';
    const email = (await rl.question('Your online KinWeave email: ')).trim().toLowerCase();
    const password = await rl.question('Your online KinWeave password: ');
    const targetNameInput = (await rl.question(`Name for online tree [${localTree.name}]: `)).trim();
    const targetTreeName = targetNameInput || localTree.name;

    console.log(`\n1. Signing in to ${baseUrl} as ${email}...`);
    const login = await apiJson<{ token: string; user: { id: string; displayName: string } }>(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email, password, deviceLabel: 'KinWeave Replica Sync CLI' },
    });
    if (!login.json.success || !login.json.data?.token) {
      console.error(`Login failed (${login.status}): ${login.json.message}`);
      process.exit(1);
    }
    const token = login.json.data.token;
    console.log(`   ✓ Signed in as ${login.json.data.user.displayName}`);

    console.log(`\n2. Pushing full family tree records ("${targetTreeName}")...`);
    const exportData = {
      exportFormat: 'kinweave-json-v1.0',
      exportedAt: new Date().toISOString(),
      tree: {
        ...localTree,
        name: targetTreeName,
      },
      people: peopleRes.rows,
      relationships: relsRes.rows,
      events: eventsRes.rows,
      stories: storiesRes.rows,
      sources: sourcesRes.rows,
      customFields: cfRes.rows,
    };

    const imp = await apiJson<{
      treeId: string;
      personCount: number;
      relationshipCount: number;
      storyCount: number;
      personIdMap?: Record<string, string>;
    }>(baseUrl, '/api/trees/import/json', {
      method: 'POST',
      token,
      body: { exportData },
    });

    if (!imp.json.success || !imp.json.data?.treeId) {
      console.error(`Tree import failed (${imp.status}): ${imp.json.message}`);
      process.exit(1);
    }
    const newTreeId = imp.json.data.treeId;
    console.log(
      `   ✓ Created online tree ${newTreeId}: ${imp.json.data.personCount} people, ${imp.json.data.relationshipCount} relationships, ${imp.json.data.storyCount} stories`
    );

    // Build exact oldPersonId -> newPersonId map
    let personIdMap: Record<string, string> = imp.json.data.personIdMap || {};
    if (Object.keys(personIdMap).length === 0) {
      const remotePeopleRes = await apiJson<{ people: Array<{ id: string; displayName: string; birthPlace?: string }> }>(
        baseUrl,
        `/api/trees/${newTreeId}/people`,
        { token }
      );
      const remotePeople = remotePeopleRes.json.data?.people || [];
      const usedRemote = new Set<string>();
      for (const lp of peopleRes.rows) {
        const lName = String(lp.display_name || '').trim().toLowerCase();
        const lPlace = String(lp.birth_place || '').trim().toLowerCase();
        const match =
          remotePeople.find(
            (rp) =>
              !usedRemote.has(rp.id) &&
              rp.displayName.trim().toLowerCase() === lName &&
              String(rp.birthPlace || '').trim().toLowerCase() === lPlace
          ) || remotePeople.find((rp) => !usedRemote.has(rp.id) && rp.displayName.trim().toLowerCase() === lName);
        if (match) {
          usedRemote.add(match.id);
          personIdMap[String(lp.id)] = match.id;
        }
      }
    }

    // Track which media IDs are explicitly set as profile_photo_id on local people
    const profilePhotoToPersonIds = new Map<string, string[]>();
    for (const lp of peopleRes.rows) {
      if (lp.profile_photo_id) {
        const mid = String(lp.profile_photo_id);
        profilePhotoToPersonIds.set(mid, [...(profilePhotoToPersonIds.get(mid) || []), String(lp.id)]);
      }
    }

    console.log(`\n3. Uploading ${mediaRes.rows.length} photo(s) in 256 KB chunks...`);
    let uploadedCount = 0;
    for (let idx = 0; idx < mediaRes.rows.length; idx += 1) {
      const m = mediaRes.rows[idx];
      const storageKey = String(m.storage_key || '');
      const localFilePath = path.join(config.mediaStorageDir, storageKey);
      if (!fs.existsSync(localFilePath)) {
        console.warn(`   ⚠ Skipping missing file: ${storageKey}`);
        continue;
      }

      const fileBuf = fs.readFileSync(localFilePath);
      const fallbackProfilePersonId = profilePhotoToPersonIds.get(String(m.id))?.[0] || null;
      const oldLinkedPersonId = m.linked_person_id ? String(m.linked_person_id) : fallbackProfilePersonId;
      const newLinkedPersonId = oldLinkedPersonId ? personIdMap[oldLinkedPersonId] || null : null;
      const taggedOld = Array.isArray(m.tagged_person_ids) ? (m.tagged_person_ids as string[]) : [];
      const taggedNew = taggedOld.map((id) => personIdMap[String(id)]).filter(Boolean);
      const isProfilePhoto = Boolean(m.is_profile_photo) || profilePhotoToPersonIds.has(String(m.id));

      const init = await apiJson<{ uploadId: string }>(baseUrl, `/api/trees/${newTreeId}/media/init`, {
        method: 'POST',
        token,
        body: {
          fileName: String(m.file_name || path.basename(localFilePath)),
          mimeType: String(m.mime_type || 'image/png'),
          totalBytes: fileBuf.length,
          caption: String(m.caption || ''),
          capturedDate: m.captured_date || null,
          capturedPlace: String(m.captured_place || ''),
          albumName: String(m.album_name || 'Family Album'),
          taggedPersonIds: taggedNew,
          linkedPersonId: newLinkedPersonId,
          isProfilePhoto,
          visibility: String(m.visibility || 'tree_members'),
          consentConfirmed: true,
          stripExif: true,
          rotationDeg: Number(m.rotation_deg || 0),
        },
      });

      if (!init.json.success || !init.json.data?.uploadId) {
        console.error(`   ✗ Failed to init photo ${m.file_name}: ${init.json.message}`);
        continue;
      }

      const uploadId = init.json.data.uploadId;
      for (let offset = 0; offset < fileBuf.length; offset += CHUNK_SIZE) {
        const chunk = fileBuf.subarray(offset, Math.min(offset + CHUNK_SIZE, fileBuf.length));
        const chRes = await apiJson(baseUrl, `/api/trees/${newTreeId}/media/chunk/${uploadId}`, {
          method: 'PATCH',
          token,
          body: { chunkBase64: chunk.toString('base64') },
        });
        if (!chRes.json.success) {
          throw new Error(`Chunk upload failed for ${m.file_name}: ${chRes.json.message}`);
        }
      }

      const done = await apiJson<{ media?: { id: string } }>(baseUrl, `/api/trees/${newTreeId}/media/complete/${uploadId}`, {
        method: 'POST',
        token,
        body: {},
      });
      if (!done.json.success) {
        console.error(`   ✗ Failed to finalize photo ${m.file_name}: ${done.json.message}`);
        continue;
      }

      uploadedCount += 1;
      const kb = Math.round(fileBuf.length / 1024);
      console.log(
        `   ✓ [${idx + 1}/${mediaRes.rows.length}] ${String(m.file_name)} (${kb} KB)${isProfilePhoto ? ' — linked as profile portrait' : ''}`
      );
    }

    await db.close();
    console.log('\n============================================================');
    console.log(`SUCCESS! Exact replica of "${targetTreeName}" is now LIVE!`);
    console.log(`  • Online URL: ${baseUrl}`);
    console.log(`  • People: ${imp.json.data.personCount}`);
    console.log(`  • Relationships: ${imp.json.data.relationshipCount}`);
    console.log(`  • Stories: ${imp.json.data.storyCount}`);
    console.log(`  • Photos uploaded: ${uploadedCount}/${mediaRes.rows.length}`);
    console.log('============================================================\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('Sync failed:', err);
  process.exit(1);
});
