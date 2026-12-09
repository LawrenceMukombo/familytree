import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { getDb } from '../db/client.ts';
import { config } from '../config.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { requireTreeRole } from '../middleware/rbac.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { recordAuditEvent } from '../services/auditService.ts';
import { clampMediaVisibility, isVisibilityAllowedForRole } from '../../shared/validation.ts';
import type { RecordVisibility, TreeRole } from '../../shared/types.ts';

const router = Router({ mergeParams: true });
const uploadLimiter = createRateLimiter(60, 15 * 60 * 1000);

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

// Active resumable upload sessions in local staging
interface ResumableSession {
  uploadId: string;
  treeId: string;
  userId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  receivedBytes: number;
  tempPath: string;
  metadata: Record<string, unknown>;
}
const uploadSessions = new Map<string, ResumableSession>();

function ensureStorageDirs() {
  fs.mkdirSync(config.mediaStorageDir, { recursive: true });
  fs.mkdirSync(path.join(config.mediaStorageDir, 'tmp'), { recursive: true });
}

/**
 * Strips JPEG APP1 (EXIF / GPS / camera metadata) segments cleanly from raw JPEG buffers.
 * Never alters non-JPEG buffers.
 */
export function stripJpegExif(buf: Buffer): { cleaned: Buffer; stripped: boolean } {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { cleaned: buf, stripped: false };
  }
  const chunks: Buffer[] = [buf.subarray(0, 2)];
  let offset = 2;
  let stripped = false;

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      chunks.push(buf.subarray(offset));
      break;
    }
    const marker = buf[offset + 1];
    // Start of Scan (SOS) — remainder is compressed image data
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buf.subarray(offset));
      break;
    }
    const segLen = buf.readUInt16BE(offset + 2);
    const nextOffset = offset + 2 + segLen;
    if (nextOffset > buf.length) {
      chunks.push(buf.subarray(offset));
      break;
    }
    // 0xE1 = APP1 (EXIF/XMP), 0xED = APP13 (IPTC)
    if (marker === 0xe1 || marker === 0xed) {
      stripped = true;
    } else {
      chunks.push(buf.subarray(offset, nextOffset));
    }
    offset = nextOffset;
  }

  return { cleaned: stripped ? Buffer.concat(chunks) : buf, stripped };
}

async function resolveLinkedVisibility(
  treeId: string,
  linkedPersonId?: string | null,
  linkedEventId?: string | null,
  linkedStoryId?: string | null
): Promise<RecordVisibility> {
  const db = await getDb();
  if (linkedPersonId) {
    const r = await db.query<{ visibility: RecordVisibility }>('SELECT visibility FROM people WHERE id = $1 AND tree_id = $2', [
      linkedPersonId,
      treeId,
    ]);
    if (r.rows[0]) return r.rows[0].visibility;
  }
  if (linkedEventId) {
    const r = await db.query<{ visibility: RecordVisibility }>('SELECT visibility FROM life_events WHERE id = $1 AND tree_id = $2', [
      linkedEventId,
      treeId,
    ]);
    if (r.rows[0]) return r.rows[0].visibility;
  }
  if (linkedStoryId) {
    const r = await db.query<{ visibility: RecordVisibility }>('SELECT visibility FROM stories WHERE id = $1 AND tree_id = $2', [
      linkedStoryId,
      treeId,
    ]);
    if (r.rows[0]) return r.rows[0].visibility;
  }
  return 'tree_members';
}

function mapMediaRow(r: Record<string, unknown>) {
  return {
    id: r.id,
    treeId: r.tree_id,
    ownerId: r.owner_id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes || 0),
    checksum: r.checksum,
    caption: r.caption || '',
    capturedDate: r.captured_date || null,
    capturedPlace: r.captured_place || '',
    albumName: r.album_name || 'Family Album',
    taggedPersonIds: Array.isArray(r.tagged_person_ids) ? r.tagged_person_ids : [],
    linkedPersonId: r.linked_person_id || null,
    linkedEventId: r.linked_event_id || null,
    linkedStoryId: r.linked_story_id || null,
    isProfilePhoto: Boolean(r.is_profile_photo),
    visibility: r.visibility as RecordVisibility,
    consentConfirmed: Boolean(r.consent_confirmed),
    exifStripped: Boolean(r.exif_stripped),
    rotationDeg: Number(r.rotation_deg || 0),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

// List authorized media assets
router.get('/media', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const role = req.treeRole as TreeRole;
    const rows = await db.query(
      'SELECT * FROM media_assets WHERE tree_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC',
      [req.params.treeId]
    );
    const assets = rows.rows
      .map(mapMediaRow)
      .filter((a) => isVisibilityAllowedForRole(a.visibility, role));
    res.json({ success: true, message: 'Media assets loaded.', data: { assets } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load media.', code: 'MEDIA_LIST_ERROR' });
  }
});

// Resumable upload Step 1: Initialize upload session
router.post('/media/init', requireAuth, requireTreeRole('contributor'), uploadLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    ensureStorageDirs();
    const fileName = String(req.body?.fileName || 'photo.jpg').replace(/[^\w.\- ]/g, '_').slice(0, 120);
    const mimeType = String(req.body?.mimeType || '');
    const totalBytes = Number(req.body?.totalBytes || 0);

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({
        success: false,
        message: 'Unsupported file type. Allowed formats: JPEG, PNG, WebP, GIF, PDF.',
        code: 'UNSUPPORTED_MEDIA_TYPE',
      });
      return;
    }
    if (totalBytes <= 0 || totalBytes > config.maxUploadBytes) {
      res.status(400).json({
        success: false,
        message: `File size must be between 1 byte and ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB.`,
        code: 'FILE_TOO_LARGE',
      });
      return;
    }

    const uploadId = `upl_${crypto.randomUUID()}`;
    const tempPath = path.join(config.mediaStorageDir, 'tmp', `${uploadId}.part`);
    fs.writeFileSync(tempPath, Buffer.alloc(0));

    uploadSessions.set(uploadId, {
      uploadId,
      treeId: String(req.params.treeId),
      userId: req.user!.id,
      fileName,
      mimeType,
      totalBytes,
      receivedBytes: 0,
      tempPath,
      metadata: {
        caption: String(req.body?.caption || '').slice(0, 1000),
        capturedDate: req.body?.capturedDate || null,
        capturedPlace: String(req.body?.capturedPlace || '').slice(0, 200),
        albumName: String(req.body?.albumName || 'Family Album').slice(0, 120),
        taggedPersonIds: Array.isArray(req.body?.taggedPersonIds) ? req.body.taggedPersonIds : [],
        linkedPersonId: req.body?.linkedPersonId || null,
        linkedEventId: req.body?.linkedEventId || null,
        linkedStoryId: req.body?.linkedStoryId || null,
        isProfilePhoto: Boolean(req.body?.isProfilePhoto),
        visibility: req.body?.visibility || 'tree_members',
        consentConfirmed: req.body?.consentConfirmed !== false,
        stripExif: req.body?.stripExif !== false,
        rotationDeg: Number(req.body?.rotationDeg || 0),
      },
    });

    res.status(201).json({
      success: true,
      message: 'Resumable upload initialized.',
      data: { uploadId, receivedBytes: 0, totalBytes },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to start upload.', code: 'UPLOAD_INIT_ERROR' });
  }
});

// Resumable upload Step 2: Append a chunk (supports pause/resume via offset)
router.patch('/media/chunk/:uploadId', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const session = uploadSessions.get(String(req.params.uploadId));
    if (!session || session.treeId !== req.params.treeId || session.userId !== req.user!.id) {
      res.status(404).json({ success: false, message: 'Upload session not found.', code: 'UPLOAD_NOT_FOUND' });
      return;
    }

    const chunkBase64 = String(req.body?.chunkBase64 || '');
    const chunk = Buffer.from(chunkBase64, 'base64');
    if (session.receivedBytes + chunk.length > config.maxUploadBytes) {
      res.status(400).json({ success: false, message: 'Upload exceeds maximum file size.', code: 'FILE_TOO_LARGE' });
      return;
    }

    fs.appendFileSync(session.tempPath, chunk);
    session.receivedBytes += chunk.length;

    res.json({
      success: true,
      message: 'Chunk uploaded.',
      data: { uploadId: session.uploadId, receivedBytes: session.receivedBytes, totalBytes: session.totalBytes },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to save upload chunk.', code: 'CHUNK_ERROR' });
  }
});

// Resumable upload Step 3: Complete & finalize (with EXIF stripping and visibility clamping)
router.post('/media/complete/:uploadId', requireAuth, requireTreeRole('contributor'), async (req: AuthenticatedRequest, res) => {
  try {
    const session = uploadSessions.get(String(req.params.uploadId));
    if (!session || session.treeId !== req.params.treeId || session.userId !== req.user!.id) {
      res.status(404).json({ success: false, message: 'Upload session not found.', code: 'UPLOAD_NOT_FOUND' });
      return;
    }

    let rawBuffer: Buffer = fs.readFileSync(session.tempPath);
    let exifStripped = Boolean(session.metadata.stripExif);
    if (exifStripped && session.mimeType === 'image/jpeg') {
      const result = stripJpegExif(rawBuffer);
      rawBuffer = result.cleaned;
    }

    const checksum = crypto.createHash('sha256').update(rawBuffer).digest('hex');
    const assetId = `med_${crypto.randomUUID()}`;
    const ext = path.extname(session.fileName) || '.bin';
    const storageKey = `${session.treeId}/${assetId}${ext}`;
    const finalPath = path.join(config.mediaStorageDir, storageKey);
    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    fs.writeFileSync(finalPath, rawBuffer);
    fs.rmSync(session.tempPath, { force: true });
    uploadSessions.delete(session.uploadId);

    const linkedVisibility = await resolveLinkedVisibility(
      session.treeId,
      session.metadata.linkedPersonId as string | null,
      session.metadata.linkedEventId as string | null,
      session.metadata.linkedStoryId as string | null
    );
    const effectiveVisibility = clampMediaVisibility(
      (session.metadata.visibility as RecordVisibility) || 'tree_members',
      linkedVisibility
    );

    const db = await getDb();
    await db.query(
      `INSERT INTO media_assets (
         id, tree_id, owner_id, storage_key, file_name, mime_type, size_bytes, checksum,
         caption, captured_date, captured_place, album_name, tagged_person_ids,
         linked_person_id, linked_event_id, linked_story_id, is_profile_photo,
         visibility, consent_confirmed, exif_stripped, rotation_deg
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [
        assetId,
        session.treeId,
        req.user!.id,
        storageKey,
        session.fileName,
        session.mimeType,
        rawBuffer.length,
        checksum,
        session.metadata.caption,
        session.metadata.capturedDate ? JSON.stringify(session.metadata.capturedDate) : null,
        session.metadata.capturedPlace,
        session.metadata.albumName,
        JSON.stringify(session.metadata.taggedPersonIds || []),
        session.metadata.linkedPersonId,
        session.metadata.linkedEventId,
        session.metadata.linkedStoryId,
        session.metadata.isProfilePhoto,
        effectiveVisibility,
        session.metadata.consentConfirmed,
        exifStripped,
        session.metadata.rotationDeg,
      ]
    );

    if (session.metadata.isProfilePhoto && session.metadata.linkedPersonId) {
      await db.query('UPDATE people SET profile_photo_id = $1, updated_at = NOW() WHERE id = $2 AND tree_id = $3', [
        assetId,
        session.metadata.linkedPersonId,
        session.treeId,
      ]);
    }

    await recordAuditEvent({
      treeId: session.treeId,
      actorId: req.user!.id,
      action: 'media.uploaded',
      entityType: 'media_asset',
      entityId: assetId,
      afterState: { visibility: effectiveVisibility, exifStripped },
    });

    const saved = await db.query('SELECT * FROM media_assets WHERE id = $1', [assetId]);
    res.status(201).json({
      success: true,
      message: 'Media uploaded safely.',
      data: { asset: mapMediaRow(saved.rows[0]) },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to finalize upload.', code: 'UPLOAD_COMPLETE_ERROR' });
  }
});

// Authorized media download / preview stream
router.get('/media/:assetId/content', requireAuth, requireTreeRole('youth'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const role = req.treeRole as TreeRole;
    const result = await db.query<{
      storage_key: string;
      mime_type: string;
      file_name: string;
      visibility: RecordVisibility;
    }>('SELECT storage_key, mime_type, file_name, visibility FROM media_assets WHERE id = $1 AND tree_id = $2 AND deleted_at IS NULL', [
      req.params.assetId,
      req.params.treeId,
    ]);
    const row = result.rows[0];
    if (!row || !isVisibilityAllowedForRole(row.visibility, role)) {
      res.status(404).json({ success: false, message: 'Media item not found or not accessible.', code: 'MEDIA_FORBIDDEN' });
      return;
    }

    const filePath = path.join(config.mediaStorageDir, row.storage_key);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ success: false, message: 'Media file missing from storage.', code: 'MEDIA_MISSING' });
      return;
    }

    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', `inline; filename="${row.file_name.replace(/"/g, '')}"`);
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load media file.', code: 'MEDIA_READ_ERROR' });
  }
});

// Update media metadata (captions, tags, album, visibility, rotation, profile photo)
router.patch('/media/:assetId', requireAuth, requireTreeRole('editor'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    const treeId = String(req.params.treeId);
    const existing = await db.query('SELECT * FROM media_assets WHERE id = $1 AND tree_id = $2 AND deleted_at IS NULL', [
      req.params.assetId,
      treeId,
    ]);
    if (existing.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Media item not found.', code: 'NOT_FOUND' });
      return;
    }
    const cur = mapMediaRow(existing.rows[0]);

    const linkedVisibility = await resolveLinkedVisibility(
      treeId,
      cur.linkedPersonId as string | null,
      cur.linkedEventId as string | null,
      cur.linkedStoryId as string | null
    );
    const effectiveVisibility = clampMediaVisibility(
      (req.body?.visibility as RecordVisibility) || cur.visibility,
      linkedVisibility
    );

    await db.query(
      `UPDATE media_assets
       SET caption = $1, album_name = $2, captured_place = $3, tagged_person_ids = $4::jsonb,
           visibility = $5, rotation_deg = $6, is_profile_photo = $7, updated_at = NOW()
       WHERE id = $8 AND tree_id = $9`,
      [
        typeof req.body?.caption === 'string' ? req.body.caption.slice(0, 1000) : cur.caption,
        typeof req.body?.albumName === 'string' ? req.body.albumName.slice(0, 120) : cur.albumName,
        typeof req.body?.capturedPlace === 'string' ? req.body.capturedPlace.slice(0, 200) : cur.capturedPlace,
        JSON.stringify(Array.isArray(req.body?.taggedPersonIds) ? req.body.taggedPersonIds : cur.taggedPersonIds),
        effectiveVisibility,
        typeof req.body?.rotationDeg === 'number' ? req.body.rotationDeg % 360 : cur.rotationDeg,
        typeof req.body?.isProfilePhoto === 'boolean' ? req.body.isProfilePhoto : cur.isProfilePhoto,
        req.params.assetId,
        treeId,
      ]
    );

    if (req.body?.isProfilePhoto && cur.linkedPersonId) {
      await db.query('UPDATE people SET profile_photo_id = $1, updated_at = NOW() WHERE id = $2 AND tree_id = $3', [
        req.params.assetId,
        cur.linkedPersonId,
        treeId,
      ]);
    }

    res.json({ success: true, message: 'Media details updated.', data: { visibility: effectiveVisibility } });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to update media.', code: 'MEDIA_UPDATE_ERROR' });
  }
});

// Soft-delete media asset (preserving storage immutability unless owner purges)
router.delete('/media/:assetId', requireAuth, requireTreeRole('owner'), async (req: AuthenticatedRequest, res) => {
  try {
    const db = await getDb();
    await db.query('UPDATE media_assets SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND tree_id = $2', [
      req.params.assetId,
      req.params.treeId,
    ]);
    await recordAuditEvent({
      treeId: String(req.params.treeId),
      actorId: req.user!.id,
      action: 'media.deleted',
      entityType: 'media_asset',
      entityId: String(req.params.assetId),
    });
    res.json({ success: true, message: 'Media item removed from active view.' });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to remove media.', code: 'MEDIA_DELETE_ERROR' });
  }
});

export default router;
