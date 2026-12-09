# Architecture & Phase 1 Technical Spike

## 1. Shared Frontend & Packaging Decision

We selected a **single shared React 19 + TypeScript web application bundled with esbuild (zero Vite)** as the canonical product across all four surfaces:

| Surface | Runtime / Wrapper | Shared Code | Trade-offs & Rationale |
|---|---|---|---|
| **Web** | Modern desktop & mobile browsers | 100% | First-class release target; works without installation. |
| **PWA** | `manifest.webmanifest` + `sw.js` + IndexedDB | 100% | Offline app shell, durable offline edit queue, install prompt. |
| **Windows 10/11** | Electron (`desktop-windows/`) | 100% UI + domain | Native accessible menus, system DPI scaling, NSIS installer, code-signing via `electron-builder`, Chromium engine matches web accessibility and canvas performance. |
| **Android 10+** | Capacitor (`mobile-android/`) | 100% UI + domain | Uses Android System WebView (Chrome 80+), touch & TalkBack accessibility, camera/gallery permissions, APK/AAB distribution via Gradle. |

**Why esbuild instead of Vite:** Follows the project owner's explicit constraint ("do not introduce Vite") while providing sub-second TypeScript/JSX/CSS bundling, source maps, and clean static output in `dist/web`.

## 2. Domain Model (`server/db/migrations/001_initial_schema.sql`)

All 11 required domain entities are modeled in PostgreSQL with JSONB for extensible uncertain dates, aliases, and custom field values:
- `users`, `sessions` (SHA-256 hashed tokens, expiry, device labels, revocation)
- `family_trees`, `tree_memberships`, `tree_invitations` (expiring, revocable tokens)
- `people` (optimistic concurrency `version`, living-person default `tree_members` visibility, `custom_values`)
- `relationships` (12 flexible types, status, confidence, provenance `source_ids`)
- `life_events`, `stories`, `sources`
- `media_assets` (file metadata in PostgreSQL, binary content in object/filesystem storage — never large blobs in SQL rows)
- `custom_field_definitions` (`retired` flag preserves historical values as readable and exportable)
- `contributions` (suggest-only workflow with rationale, evidence, reviewer decision)
- `audit_events` (before/after JSONB snapshots for authorized revert)
- `quest_progress`, `sync_operations` (idempotency table), `tree_backups`

## 3. Synchronization & Conflict Protocol

1. Clients cache previously opened tree snapshots in IndexedDB (`web/src/offline/db.ts`).
2. Offline edits append idempotent `SyncOperation` entries (`opId`, `entityId`, `baseVersion`, `payload`) to IndexedDB, surviving restarts and reboots.
3. On reconnect (`window.online` or manual sync), operations post to `POST /api/trees/:treeId/sync`.
4. The server checks `sync_operations` for idempotency. If the server record's `version` exceeds `baseVersion`, the server computes field-level diffs (`computeFieldDiffs`) and returns a `SyncConflict` containing the server author, timestamp, and differing fields — **never silently overwriting**.
5. The user resolves conflicts in `ConflictResolutionModal` (Keep mine, Keep theirs, or Retain both notes), which records an `audit_events` entry.

## 4. Security & Privacy Controls

- `X-Robots-Tag: noindex, nofollow` and Helmet CSP headers on all responses.
- Private trees by default; server-side `requireAuth` and `requireTreeRole` on every API and media content route.
- Living-person visibility defaults to `tree_members`; only `owner` can widen visibility.
- Media visibility is clamped server-side (`clampMediaVisibility`) so it can never exceed its linked record's visibility.
- JPEG APP1/EXIF metadata is stripped server-side when enabled (default on).
- Analytics and server logs never print personal names, dates, story text, custom field values, or secrets.
