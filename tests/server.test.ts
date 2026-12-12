import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.USE_INMEMORY_PG = 'true';
process.env.NODE_ENV = 'test';

import { runMigrations } from '../server/db/migrate.ts';
import { createApp } from '../server/index.ts';

let server: http.Server;
let baseUrl = '';

async function req(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response (e.g. GEDCOM)
  }
  return { status: res.status, json, text };
}

before(async () => {
  await runMigrations();
  const app = createApp();
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('end-to-end family tree workflow: auth, RBAC, relationships, custom fields, media, suggestions, sync conflicts, quests, export', async () => {
  // 1. Register Owner
  const regOwner = await req('/api/auth/register', {
    method: 'POST',
    body: { email: 'owner@family.test', password: 'Password123!', displayName: 'Amara Owner' },
  });
  assert.equal(regOwner.status, 201);
  const ownerToken = (regOwner.json.data as { token: string }).token;

  // 2. Register Contributor (separate user)
  const regContrib = await req('/api/auth/register', {
    method: 'POST',
    body: { email: 'cousin@family.test', password: 'Password123!', displayName: 'Kofi Cousin' },
  });
  assert.equal(regContrib.status, 201);
  const contribToken = (regContrib.json.data as { token: string }).token;

  // 3. Create private tree with starting person
  const createTree = await req('/api/trees', {
    method: 'POST',
    token: ownerToken,
    body: { name: 'Okafor Heritage', startingPersonName: 'Amara Okafor' },
  });
  assert.equal(createTree.status, 201);
  const treeId = ((createTree.json.data as { tree: { id: string } }).tree).id;
  const startingPersonId = (createTree.json.data as { startingPersonId: string }).startingPersonId;

  // 4. Unauthorized non-member cannot access private tree
  const unauthRead = await req(`/api/trees/${treeId}/people`, { token: contribToken });
  assert.equal(unauthRead.status, 403);

  // 5. Create expiring invitation for Contributor, preview it, and accept
  const invRes = await req(`/api/trees/${treeId}/invitations`, {
    method: 'POST',
    token: ownerToken,
    body: { role: 'contributor', expiresInHours: 24 },
  });
  assert.equal(invRes.status, 201);
  const inviteToken = ((invRes.json.data as { invitation: { token: string } }).invitation).token;

  const previewRes = await req(`/api/trees/invitations/preview/${inviteToken}`);
  assert.equal(previewRes.status, 200);
  assert.equal((previewRes.json.data as { treeName: string }).treeName, 'Okafor Heritage');

  const acceptRes = await req(`/api/trees/invitations/accept/${inviteToken}`, {
    method: 'POST',
    token: contribToken,
  });
  assert.equal(acceptRes.status, 200);

  // 6. Contributor CANNOT directly edit a person (RBAC enforced server-side)
  const forbiddenDirectEdit = await req(`/api/trees/${treeId}/people/${startingPersonId}`, {
    method: 'PATCH',
    token: contribToken,
    body: { birthPlace: 'Accra' },
  });
  assert.equal(forbiddenDirectEdit.status, 403);

  // 7. Contributor submits suggestion with rationale -> Owner accepts -> Person updated
  const suggestRes = await req(`/api/trees/${treeId}/contributions`, {
    method: 'POST',
    token: contribToken,
    body: {
      targetType: 'person',
      targetId: startingPersonId,
      actionType: 'update',
      proposedChange: { birthPlace: 'Enugu' },
      rationale: 'Confirmed from family birth certificate.',
    },
  });
  assert.equal(suggestRes.status, 201);
  const contribId = (suggestRes.json.data as { id: string }).id;

  const reviewRes = await req(`/api/trees/${treeId}/contributions/${contribId}/review`, {
    method: 'POST',
    token: ownerToken,
    body: { decision: 'accepted', reviewNote: 'Thank you!' },
  });
  assert.equal(reviewRes.status, 200);

  // 8. Owner adds second person & adoptive_parent relationship
  const addParent = await req(`/api/trees/${treeId}/people`, {
    method: 'POST',
    token: ownerToken,
    body: { displayName: 'Ngozi Okafor', lifeStatus: 'deceased', birthDate: { precision: 'year_only', date: '1950' } },
  });
  assert.equal(addParent.status, 201);
  const parentId = ((addParent.json.data as { person: { id: string } }).person).id;

  const addRel = await req(`/api/trees/${treeId}/relationships`, {
    method: 'POST',
    token: ownerToken,
    body: { personAId: parentId, personBId: startingPersonId, type: 'adoptive_parent', confidence: 'verified' },
  });
  assert.equal(addRel.status, 201);

  // 9. Owner creates custom field, sets value, then retires field — value remains readable & exportable
  const cfRes = await req(`/api/trees/${treeId}/custom-fields`, {
    method: 'POST',
    token: ownerToken,
    body: { label: 'Home Village', targetScope: 'person', fieldType: 'short_text' },
  });
  assert.equal(cfRes.status, 201);
  const cfId = ((cfRes.json.data as { customField: { id: string } }).customField).id;

  const setCfVal = await req(`/api/trees/${treeId}/people/${startingPersonId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { customValues: { home_village: 'Nsukka' } },
  });
  assert.equal(setCfVal.status, 200);

  const retireCf = await req(`/api/trees/${treeId}/custom-fields/${cfId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { retired: true },
  });
  assert.equal(retireCf.status, 200);

  // 10. Resumable media upload with EXIF strip & visibility clamping
  const initUpload = await req(`/api/trees/${treeId}/media/init`, {
    method: 'POST',
    token: ownerToken,
    body: {
      fileName: 'reunion.jpg',
      mimeType: 'image/jpeg',
      totalBytes: 16,
      linkedPersonId: startingPersonId,
      visibility: 'shared_explicit', // must be clamped down to tree_members!
      stripExif: true,
    },
  });
  assert.equal(initUpload.status, 201);
  const uploadId = (initUpload.json.data as { uploadId: string }).uploadId;

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66, 0xff, 0xda, 0x01, 0x02, 0xff, 0xd9]);
  const chunkRes = await req(`/api/trees/${treeId}/media/chunk/${uploadId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { chunkBase64: jpegBytes.toString('base64') },
  });
  assert.equal(chunkRes.status, 200);

  const completeRes = await req(`/api/trees/${treeId}/media/complete/${uploadId}`, {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(completeRes.status, 201);
  const asset = (completeRes.json.data as { asset: { visibility: string; exifStripped: boolean } }).asset;
  assert.equal(asset.visibility, 'tree_members'); // clamped!
  assert.equal(asset.exifStripped, true);

  // 11. Offline sync conflict detection (stale baseVersion triggers field-level conflict, never silent overwrite)
  const syncConflictRes = await req(`/api/trees/${treeId}/sync`, {
    method: 'POST',
    token: ownerToken,
    body: {
      operations: [
        {
          opId: 'op_stale_1',
          treeId,
          entityType: 'person',
          action: 'upsert',
          entityId: startingPersonId,
          baseVersion: 1, // stale: server is already at version >= 3
          payload: { birthPlace: 'Lagos' },
          clientTimestamp: new Date().toISOString(),
        },
      ],
    },
  });
  assert.equal(syncConflictRes.status, 200);
  const conflicts = (syncConflictRes.json.data as { conflicts: Array<{ fieldDiffs: unknown[] }> }).conflicts;
  assert.equal(conflicts.length, 1);
  assert.ok(conflicts[0].fieldDiffs.length >= 1);

  // 12. Quests & GEDCOM / JSON export
  const questsRes = await req(`/api/trees/${treeId}/quests`, { token: ownerToken });
  assert.equal(questsRes.status, 200);

  const gedcomRes = await req(`/api/trees/${treeId}/export/gedcom`, { token: ownerToken });
  assert.equal(gedcomRes.status, 200);
  assert.ok(gedcomRes.text.includes('0 HEAD'));
  assert.ok(gedcomRes.text.includes('Amara'));

  const jsonExport = await req(`/api/trees/${treeId}/export/json`, { token: ownerToken });
  assert.equal(jsonExport.status, 200);

  // 12b. Lossless KinWeave JSON Import round-trip
  const importJsonRes = await req('/api/trees/import/json', {
    method: 'POST',
    token: ownerToken,
    body: { exportData: jsonExport.json.data, overrideName: 'Imported Okafor Tree' },
  });
  assert.equal(importJsonRes.status, 201);
  assert.equal((importJsonRes.json.data as { personCount: number }).personCount, 2);
  assert.equal((importJsonRes.json.data as { relationshipCount: number }).relationshipCount, 1);

  // 13. Rename tree & generate a branch tree from a specific person/generation
  const renameRes = await req(`/api/trees/${treeId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { name: 'Okafor Family Heritage (Renamed)', description: 'Updated description' },
  });
  assert.equal(renameRes.status, 200);

  const branchRes = await req(`/api/trees/${treeId}/branch-tree`, {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Ngozi Branch Tree',
      rootPersonId: parentId,
      includePartners: true,
      maxGenerationsDown: 0,
    },
  });
  assert.equal(branchRes.status, 201);
  const branchData = branchRes.json.data as { treeId: string; personCount: number; relationshipCount: number };
  assert.equal(branchData.personCount, 2);
  assert.equal(branchData.relationshipCount, 1);

  // 14. Reorder children in order of birth
  const reorderRes = await req(`/api/trees/${treeId}/people/reorder`, {
    method: 'POST',
    token: ownerToken,
    body: { orderedPersonIds: [startingPersonId, parentId] },
  });
  assert.equal(reorderRes.status, 200);

  // 15. Full CRUD for stories by authors and collaborators
  const createStory = await req(`/api/trees/${treeId}/stories`, {
    method: 'POST',
    token: contribToken,
    body: { title: 'Grandfather Story', body: 'Original text', storyType: 'oral_history' },
  });
  assert.equal(createStory.status, 201);
  const storyId = (createStory.json.data as { id: string }).id;

  const updateStory = await req(`/api/trees/${treeId}/stories/${storyId}`, {
    method: 'PATCH',
    token: contribToken,
    body: { title: 'Grandfather Story (Updated)', body: 'Refined oral history text' },
  });
  assert.equal(updateStory.status, 200);

  const listAfterUpdate = await req(`/api/trees/${treeId}/stories`, { token: ownerToken });
  const storiesAfterUpdate = (listAfterUpdate.json.data as { stories: Array<{ id: string; title: string }> }).stories;
  assert.equal(storiesAfterUpdate.find((s) => s.id === storyId)?.title, 'Grandfather Story (Updated)');

  const deleteStory = await req(`/api/trees/${treeId}/stories/${storyId}`, {
    method: 'DELETE',
    token: ownerToken,
  });
  assert.equal(deleteStory.status, 200);

  const listAfterDelete = await req(`/api/trees/${treeId}/stories`, { token: ownerToken });
  const storiesAfterDelete = (listAfterDelete.json.data as { stories: Array<{ id: string }> }).stories;
  assert.equal(storiesAfterDelete.some((s) => s.id === storyId), false);

  // 16. OTA App Version & Update Broadcast
  const verRes = await req('/api/app-version');
  assert.equal(verRes.status, 200);
  const pushUpd = await req('/api/app-update/notify', {
    method: 'POST',
    token: ownerToken,
    body: { notes: 'New release ready' },
  });
  assert.equal(pushUpd.status, 200);

  // 17. Admin / Owner 1-click Clear All Tree Data (RBAC + confirmation + automatic safety backup)
  const forbiddenClear = await req(`/api/trees/${treeId}/clear-data`, {
    method: 'POST',
    token: contribToken,
    body: { confirm: 'CLEAR_TREE_DATA' },
  });
  assert.equal(forbiddenClear.status, 403);

  const missingConfirmClear = await req(`/api/trees/${treeId}/clear-data`, {
    method: 'POST',
    token: ownerToken,
    body: {},
  });
  assert.equal(missingConfirmClear.status, 400);

  const clearOk = await req(`/api/trees/${treeId}/clear-data`, {
    method: 'POST',
    token: ownerToken,
    body: { confirm: 'CLEAR_TREE_DATA' },
  });
  assert.equal(clearOk.status, 200);
  assert.ok((clearOk.json.data as { safetyBackupId: string }).safetyBackupId);

  const peopleAfterClear = await req(`/api/trees/${treeId}/people`, { token: ownerToken });
  assert.equal((peopleAfterClear.json.data as { people: unknown[] }).people.length, 0);

  // 18. User contact details & address with private / specific_members / tree_members / public visibility
  const ownerId = (regOwner.json.data as { user: { id: string } }).user.id;
  const contribIdUser = (regContrib.json.data as { user: { id: string } }).user.id;

  // Save as private first -> contributor cannot see it, public endpoint returns 404
  const savePrivate = await req('/api/auth/contact', {
    method: 'PUT',
    token: ownerToken,
    body: {
      phone: '+260971234567',
      streetAddress: 'Plot 10',
      placeSummary: 'Lusaka, Lusaka, Zambia',
      visibility: 'private',
    },
  });
  assert.equal(savePrivate.status, 200);

  const dirWhilePrivate = await req(`/api/trees/${treeId}/contacts`, { token: contribToken });
  assert.equal((dirWhilePrivate.json.data as { contacts: unknown[] }).contacts.length, 0);

  const pubWhilePrivate = await req(`/api/auth/public-contact/${ownerId}`);
  assert.equal(pubWhilePrivate.status, 404);

  // Share with specific member (contribIdUser) -> contributor CAN see it, public still 404
  const saveSpecific = await req('/api/auth/contact', {
    method: 'PUT',
    token: ownerToken,
    body: {
      phone: '+260971234567',
      streetAddress: 'Plot 10',
      placeSummary: 'Lusaka, Lusaka, Zambia',
      visibility: 'specific_members',
      sharedUserIds: [contribIdUser],
    },
  });
  assert.equal(saveSpecific.status, 200);

  const dirWhileSpecific = await req(`/api/trees/${treeId}/contacts`, { token: contribToken });
  assert.equal((dirWhileSpecific.json.data as { contacts: Array<{ phone: string }> }).contacts[0]?.phone, '+260971234567');

  const pubWhileSpecific = await req(`/api/auth/public-contact/${ownerId}`);
  assert.equal(pubWhileSpecific.status, 404);

  // Switch to public -> public endpoint returns 200
  const savePublic = await req('/api/auth/contact', {
    method: 'PUT',
    token: ownerToken,
    body: {
      phone: '+260971234567',
      placeSummary: 'Lusaka, Lusaka, Zambia',
      visibility: 'public',
    },
  });
  assert.equal(savePublic.status, 200);

  const pubAfterOptIn = await req(`/api/auth/public-contact/${ownerId}`);
  assert.equal(pubAfterOptIn.status, 200);

  // 19. Restore from the automatic pre-clear safety backup snapshot (BACKUP-01)
  const safetyBackupId = (clearOk.json.data as { safetyBackupId: string }).safetyBackupId;
  const restoreRes = await req(`/api/trees/${treeId}/backups/${safetyBackupId}/restore`, {
    method: 'POST',
    token: ownerToken,
    body: { confirm: 'RESTORE_BACKUP' },
  });
  assert.equal(restoreRes.status, 200);
  const peopleAfterRestore = await req(`/api/trees/${treeId}/people`, { token: ownerToken });
  assert.ok((peopleAfterRestore.json.data as { people: unknown[] }).people.length >= 2);

  // 20. Notification preferences (NOTIF-01) & extended offline sync (story + source)
  const notifRes = await req('/api/auth/me', {
    method: 'PATCH',
    token: ownerToken,
    body: { notificationPrefs: { invitations: true, approvals: true, mentions: false, questReminders: true, hideSensitiveOnLockScreen: true } },
  });
  assert.equal(notifRes.status, 200);

  const extSync = await req(`/api/trees/${treeId}/sync`, {
    method: 'POST',
    token: ownerToken,
    body: {
      operations: [
        {
          opId: 'op_story_1',
          treeId,
          entityType: 'story',
          action: 'upsert',
          entityId: 'sty_offline_1',
          payload: { title: 'Offline Oral Memory', body: 'Recorded offline', storyType: 'oral_history' },
          clientTimestamp: new Date().toISOString(),
        },
        {
          opId: 'op_src_1',
          treeId,
          entityType: 'source',
          action: 'upsert',
          entityId: 'src_offline_1',
          payload: { title: 'Offline Family Register', sourceType: 'family_document', citation: 'Page 4' },
          clientTimestamp: new Date().toISOString(),
        },
      ],
    },
  });
  assert.equal(extSync.status, 200);
  assert.equal((extSync.json.data as { applied: string[] }).applied.length, 2);

  // 21. Co-Admin (permanent management), Direct Add by Email, and short Join Code invite
  const promoteCoAdmin = await req(`/api/trees/${treeId}/members/direct`, {
    method: 'POST',
    token: ownerToken,
    body: { email: 'cousin@family.test', role: 'admin' },
  });
  assert.equal(promoteCoAdmin.status, 201);
  assert.equal((promoteCoAdmin.json.data as { mode: string }).mode, 'added_directly');

  // Co-Admin can create an invitation with a short Join Code for a new relative
  const coAdminInvite = await req(`/api/trees/${treeId}/invitations`, {
    method: 'POST',
    token: contribToken,
    body: { role: 'editor', expiresInHours: 168 },
  });
  assert.equal(coAdminInvite.status, 201);
  const joinCode = ((coAdminInvite.json.data as { invitation: { joinCode: string } }).invitation).joinCode;
  assert.ok(joinCode && joinCode.startsWith('KW-'));

  // Preview invitation using the short Join Code (case-insensitive)
  const previewByCode = await req(`/api/trees/invitations/preview/${joinCode.toLowerCase()}`);
  assert.equal(previewByCode.status, 200);

  // Co-Admin CANNOT delete the tree (Owner-only safeguard preserved)
  const coAdminDeleteBlocked = await req(`/api/trees/${treeId}`, {
    method: 'DELETE',
    token: contribToken,
    body: { confirm: 'DELETE_TREE' },
  });
  assert.equal(coAdminDeleteBlocked.status, 403);

  // 22. System Admin User Management (RBAC, list all users, create user, reset password, disable/re-enable)
  const nonAdminList = await req('/api/admin/users', { token: contribToken });
  assert.equal(nonAdminList.status, 403);

  const adminList = await req('/api/admin/users', { token: ownerToken });
  assert.equal(adminList.status, 200);
  const listedUsers = (adminList.json.data as { users: Array<{ email: string; isSystemAdmin: boolean }> }).users;
  assert.ok(listedUsers.length >= 2);
  assert.equal(listedUsers.find((u) => u.email === 'owner@family.test')?.isSystemAdmin, true);

  const adminCreateUser = await req('/api/admin/users', {
    method: 'POST',
    token: ownerToken,
    body: {
      displayName: 'Elder Uncle',
      email: 'uncle@family.test',
      password: 'TempPassword123!',
      treeId,
      treeRole: 'editor',
    },
  });
  assert.equal(adminCreateUser.status, 201);
  const uncleId = (adminCreateUser.json.data as { userId: string }).userId;

  const resetPw = await req(`/api/admin/users/${uncleId}/reset-password`, {
    method: 'POST',
    token: ownerToken,
    body: { newPassword: 'NewSecurePassword456!' },
  });
  assert.equal(resetPw.status, 200);

  const uncleLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'uncle@family.test', password: 'NewSecurePassword456!' },
  });
  assert.equal(uncleLogin.status, 200);

  const disableUncle = await req(`/api/admin/users/${uncleId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { status: 'disabled' },
  });
  assert.equal(disableUncle.status, 200);

  const blockedLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'uncle@family.test', password: 'NewSecurePassword456!' },
  });
  assert.equal(blockedLogin.status, 403);

  const reenableUncle = await req(`/api/admin/users/${uncleId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { status: 'active' },
  });
  assert.equal(reenableUncle.status, 200);

  // 23. CSV Export, CSV Import (preview + commit), and JSON Merge into active tree
  const csvImportPrev = await req(`/api/trees/${treeId}/import/csv`, {
    method: 'POST',
    token: ownerToken,
    body: {
      csvText: 'Display Name,Gender,Life Status,Birth Date,Birth Place\nChanda Kapula,Female,living,1992-04-15,Lusaka',
      commit: false,
    },
  });
  assert.equal(csvImportPrev.status, 200);
  assert.equal((csvImportPrev.json.data as { preview: unknown[] }).preview.length, 1);

  const csvImportCommit = await req(`/api/trees/${treeId}/import/csv`, {
    method: 'POST',
    token: ownerToken,
    body: {
      csvText: 'Display Name,Gender,Life Status,Birth Date,Birth Place\nChanda Kapula,Female,living,1992-04-15,Lusaka',
      commit: true,
    },
  });
  assert.equal(csvImportCommit.status, 200);
  assert.equal((csvImportCommit.json.data as { imported: number }).imported, 1);

  const csvExport = await fetch(`${baseUrl}/api/trees/${treeId}/export/csv`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(csvExport.status, 200);
  const csvTextOut = await csvExport.text();
  assert.ok(csvTextOut.includes('Chanda Kapula'));

  const jsonMerge = await req(`/api/trees/${treeId}/import/json-merge`, {
    method: 'POST',
    token: ownerToken,
    body: {
      exportData: {
        people: [
          { id: 'old_1', display_name: 'Chanda Kapula', life_status: 'living' },
          { id: 'old_2', display_name: 'Mwansa Kapula', life_status: 'living' },
        ],
        relationships: [{ person_a_id: 'old_1', person_b_id: 'old_2', type: 'biological_parent' }],
      },
    },
  });
  assert.equal(jsonMerge.status, 200);
  assert.equal((jsonMerge.json.data as { addedPeople: number }).addedPeople, 1);
  assert.equal((jsonMerge.json.data as { skippedPeople: number }).skippedPeople, 1);
  assert.equal((jsonMerge.json.data as { addedRels: number }).addedRels, 1);

  // 24. Twin pairing + Smart Bulk-Delete with automatic pre-delete safety backup
  const twinA = await req(`/api/trees/${treeId}/people`, {
    method: 'POST',
    token: ownerToken,
    body: { displayName: 'Twin One', lifeStatus: 'living' },
  });
  const twinB = await req(`/api/trees/${treeId}/people`, {
    method: 'POST',
    token: ownerToken,
    body: { displayName: 'Twin Two', lifeStatus: 'deceased' },
  });
  assert.equal(twinA.status, 201);
  assert.equal(twinB.status, 201);
  const twinAId = (twinA.json.data as { person: { id: string } }).person.id;
  const twinBId = (twinB.json.data as { person: { id: string } }).person.id;

  const twinPair = await req(`/api/trees/${treeId}/relationships`, {
    method: 'POST',
    token: ownerToken,
    body: { personAId: twinAId, personBId: twinBId, type: 'twin', status: 'active', confidence: 'verified' },
  });
  assert.equal(twinPair.status, 201);

  const bulkDel = await req(`/api/trees/${treeId}/people/bulk-delete`, {
    method: 'POST',
    token: ownerToken,
    body: { personIds: [twinAId, twinBId], scopeLabel: 'Twin Pair Test' },
  });
  assert.equal(bulkDel.status, 200);
  const bulkData = bulkDel.json.data as { deletedPeopleCount: number; safetyBackupId: string };
  assert.equal(bulkData.deletedPeopleCount, 2);
  assert.ok(bulkData.safetyBackupId);

  // 25. Auto-connect all children born to the same parent as siblings
  const parRes = await req(`/api/trees/${treeId}/people`, {
    method: 'POST',
    token: ownerToken,
    body: { displayName: 'Parent AutoSib', lifeStatus: 'living', birthDate: { precision: 'year_only', date: '1960' } },
  });
  const ch1Res = await req(`/api/trees/${treeId}/people`, {
    method: 'POST',
    token: ownerToken,
    body: { displayName: 'Child One AutoSib', lifeStatus: 'living', birthDate: { precision: 'year_only', date: '1985' } },
  });
  const ch2Res = await req(`/api/trees/${treeId}/people`, {
    method: 'POST',
    token: ownerToken,
    body: { displayName: 'Child Two AutoSib', lifeStatus: 'living', birthDate: { precision: 'year_only', date: '1988' } },
  });
  const parId = (parRes.json.data as { person: { id: string } }).person.id;
  const ch1Id = (ch1Res.json.data as { person: { id: string } }).person.id;
  const ch2Id = (ch2Res.json.data as { person: { id: string } }).person.id;

  const link1 = await req(`/api/trees/${treeId}/relationships`, {
    method: 'POST',
    token: ownerToken,
    body: { personAId: parId, personBId: ch1Id, type: 'biological_parent' },
  });
  assert.equal(link1.status, 201);

  const link2 = await req(`/api/trees/${treeId}/relationships`, {
    method: 'POST',
    token: ownerToken,
    body: { personAId: parId, personBId: ch2Id, type: 'biological_parent' },
  });
  assert.equal(link2.status, 201);
  assert.equal((link2.json.data as { autoLinkedSiblings: number }).autoLinkedSiblings, 1);

  const relsAfterAutoSib = await req(`/api/trees/${treeId}/relationships`, { token: ownerToken });
  const allRels = (relsAfterAutoSib.json.data as { relationships: Array<{ personAId: string; personBId: string; type: string }> }).relationships;
  assert.ok(
    allRels.some(
      (r) =>
        r.type === 'sibling' &&
        ((r.personAId === ch1Id && r.personBId === ch2Id) || (r.personAId === ch2Id && r.personBId === ch1Id))
    )
  );

  // 26. Global System Admin Audit Trail (RBAC, per-user filter, and CSV export)
  const nonAdminAudit = await req('/api/admin/audit', { token: contribToken });
  assert.equal(nonAdminAudit.status, 403);

  const adminAudit = await req('/api/admin/audit?action=account.', { token: ownerToken });
  assert.equal(adminAudit.status, 200);
  const auditRows = (adminAudit.json.data as { events: Array<{ action: string }> }).events;
  assert.ok(auditRows.some((e) => e.action === 'account.login' || e.action === 'account.register'));

  const auditCsv = await fetch(`${baseUrl}/api/admin/audit/export/csv`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(auditCsv.status, 200);
  const auditCsvText = await auditCsv.text();
  assert.ok(auditCsvText.includes('Timestamp,User,Email,Action'));
});
