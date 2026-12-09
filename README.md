# KinWeave — Family Tree App

A private-by-default, offline-first, collaborative family tree application built as a **first-class Web App & PWA** with installable **Windows 10/11 (Electron)** and **Android 10+ (Capacitor)** packaging.

## Key Capabilities

- **First-Class Web & PWA:** Complete in-browser experience on desktop and mobile; installable PWA (`manifest.webmanifest`, service worker `sw.js`, PNG icons, offline app shell, IndexedDB local cache & sync queue).
- **Interactive Tree Canvas:** Mouse pan/wheel zoom, touch 1-finger pan/pinch zoom, keyboard arrow navigation (`Enter` opens profile, `Escape` cancels), branch collapse/expand, focus-person & generation depth filtering, search & highlight.
- **Safe Drag-and-Drop Relationship Editing:** Dragging a person card onto another highlights valid targets, previews the proposed relationship, and requires explicit confirmation before saving (with Undo and keyboard/button `"Connect"` alternatives). Repositioning a card into open space updates only your personal view layout and never alters kinship facts.
- **Flexible Family Structures:** Supports biological, adoptive, step, foster, guardian, donor, chosen-family, partner, spouse, sibling, unknown, and disputed relationships, plus approximate, year-only, estimated, unknown, and `"not yet researched"` dates.
- **Family-Specific Custom Fields:** Owners can define, rename, reorder, and retire optional fields (`short_text`, `long_text`, `number`, `date`, `single_select`, `multi_select`, `boolean`) scoped to people, events, or relationships. Retired fields remain readable and exportable.
- **Photos, Albums & Privacy:** Multi-photo selection and optional camera capture, resumable chunked uploads with pause/resume/cancel, JPEG EXIF/GPS metadata stripping, captions, relative tagging, albums, profile photos, and strict visibility clamping (media never exceeds its linked record's visibility). No facial recognition.
- **Collaboration, Provenance & Roles:** Server-enforced RBAC (`owner`, `editor`, `contributor`, `viewer`, `youth`), expiring revocable invite links with pre-join preview, contributor suggestions with rationale & review (`accept`, `reject`, `clarification_requested`), sources, audit history, and owner revert.
- **Offline-First & Conflict Resolution:** Previously viewed trees remain readable offline; permitted edits queue in IndexedDB across restarts and sync automatically on reconnect. Conflicting edits are never silently overwritten — a field-level comparison modal lets you keep mine, keep theirs, or retain both notes.
- **Optional Private Gamification:** Private-by-default quests and badges rewarding sources, consented stories, reviews, and transparent conflict resolution — never raw profile counts, media volume, or sensitive disclosures. Can be hidden with one click.
- **Portability & Controls:** Full JSON export, GEDCOM 5.5.1 export & duplicate-checked import preview, backup snapshots, session/device management, ownership transfer, and audited deletion.

## Tech Stack

- **Frontend:** React 19 + TypeScript + esbuild (no Vite) + CSS custom-property design system (WCAG 2.2 AA, high-contrast, large text, reduced motion).
- **Backend:** Node.js + Express 5 + TypeScript + PostgreSQL (`pg`) with versioned additive SQL migrations.
- **Desktop (Windows 10/11):** Electron shell (`desktop-windows/`) reusing `dist/web` with accessible menus and `electron-builder` NSIS installer configuration.
- **Mobile (Android 10+):** Capacitor wrapper (`mobile-android/`) reusing `dist/web`.

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set `DATABASE_URL` (PostgreSQL 14+) and a strong `SESSION_SECRET`.
   *(If `DATABASE_URL` is omitted during quick local evaluation, the server automatically starts an in-memory PostgreSQL engine via `pg-mem` so you can test immediately without configuring a database.)*
3. **Generate icons & build:**
   ```bash
   npm run icons:generate
   npm run check
   npm run build
   ```
4. **Run database migrations (when using PostgreSQL):**
   ```bash
   npm run db:migrate
   ```
5. **Start the application:**
   ```bash
   npm start
   ```
   Open `http://localhost:3000` in any modern desktop or mobile browser.

## Validation & Tests

```bash
npm run check
npm run build
npm test
```

## Further Documentation

- [Architecture & Technical Spike](docs/ARCHITECTURE.md)
- [Windows & Android Packaging Guide](docs/PACKAGING.md)
- [Deployment, Migrations & Backup/Recovery](docs/DEPLOYMENT_AND_BACKUP.md)
