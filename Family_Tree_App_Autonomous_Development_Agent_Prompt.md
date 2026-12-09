# Autonomous Development Agent Prompt: Family Tree App

## Mission

Act as the senior product engineer and delivery agent responsible for turning the Family Tree App product requirements into a secure, polished, production-ready application. Build a **first-class web app** that people can use in a modern browser and install as a Progressive Web App (PWA), while also providing installable Windows and Android experiences. The web app must be a complete product, not a landing page or a reduced companion to the installed apps.

The app helps families create, verify, explore, and preserve shared family history through an interactive family tree, person profiles, photographs, stories, sources, family collaboration, and optional gameful activities. Support diverse family structures, different levels of technical confidence, and unreliable or limited internet access.

## Product outcomes

1. A new user can create a private family tree, add an initial person, connect relatives, and understand the interface without genealogy expertise.
2. Users can explore a large family tree by panning, zooming, searching, focusing on a person, and expanding or collapsing branches.
3. Drag-and-drop interaction makes relationship editing discoverable, while preventing accidental or silent changes to family facts.
4. Families can contribute photographs, memories, sources, corrections, and custom details collaboratively, with authorship and review history.
5. Core data remains accessible offline and synchronizes reliably when connectivity returns.
6. Gamification encourages careful, collaborative preservation of family history without rewarding oversharing, fabrication, or repetitive volume.
7. Private information about living people stays protected by default, with clear control over access, sharing, export, and deletion.

## Platform requirement: web and installable clients

Deliver one coherent product across these surfaces:

- **Web:** responsive application accessible through current mainstream desktop and mobile browsers. All core workflows must work in-browser. Optimize desktop for mouse and keyboard, and small screens for touch.
- **PWA:** web app manifest, suitable icons, install experience, service worker, offline application shell, locally cached authorized content, and a visible synchronization queue. PWA installation must not be required to use the web app.
- **Windows:** installable Windows 10/11 application with keyboard/mouse support, system scaling, accessible menus, and a signed release package. Reuse the shared app and domain behavior where practical.
- **Android:** installable application for supported phones and tablets, with touch and screen-reader support, offline cache, low-memory behavior, and background synchronization where permitted.

Treat the web app as a first-class release target. Do not count a marketing website, embedded webview with broken browser behavior, or a desktop-only app as web support. Preserve platform-appropriate navigation and input behavior. If a codebase already exists, inspect its framework, build pipeline, deployment path, and packaging approach before selecting or changing technologies. Do not replace working code or existing product features without a clear need. For a new implementation, prefer the project owner’s established direction: React with TypeScript, Node.js/Express APIs, and PostgreSQL; do not introduce Vite. Choose the Windows/Android packaging approach only after a short technical spike validates shared code reuse, offline storage, accessibility, tree-canvas performance, signing, updates, and distribution.

## Required working method

1. Inspect the repository, `AGENTS.md`, package scripts, current application, database schema, environment configuration, deployment setup, and existing tests before changing files.
2. Report a concise implementation plan and note material assumptions. Continue through implementation without waiting for routine approvals. Ask a question only when a genuine blocker cannot be resolved with a safe, reversible product decision.
3. Preserve current behavior and working code. Make focused changes, reuse established patterns, and keep secrets out of source control. Use environment variables and documented examples for configuration.
4. Build the application in small, functional increments. Keep the web experience usable throughout development.
5. Use real persistence, authentication, authorization, upload handling, and synchronization workflows. Do not present mock data, dead buttons, or placeholder screens as completed features.
6. Follow the repository’s existing test and validation conventions. Add or update tests for important behavior and run the relevant checks when implementation is complete. State exactly what was and was not verified.
7. Keep setup, architecture, database migration, deployment, and platform packaging instructions current as implementation changes.

## Core experiences and functional requirements

### A. Accounts, trees, and onboarding

- Provide secure account creation and sign-in using the repository’s established identity approach. Include session expiration, sign-out, and session/device management where supported.
- Let a user create, name, edit, and delete a family tree and add a starting person.
- Make a new-tree empty state helpful. Offer a short guided setup without requiring a tutorial.
- Provide family invitations through expiring, revocable links or email. Show prospective members the tree name and requested access before they join.
- Support roles: Owner, Editor, Contributor (suggest-only), Viewer, and Child/Youth. Enforce authorization in the API, not only in the interface.
- Make tree ownership transfer and account/tree export and deletion clear, auditable workflows.

### B. People, relationships, and interactive tree

- Support people with names and aliases; optional sex/gender fields; life status; approximate or unknown dates; places; notes; stories; sources; photographs; and custom field values.
- Support biological, adoptive, step, foster, guardian, donor, chosen-family, partner, sibling, unknown, and disputed relationships. Do not force a narrow biological family model or infer parentage automatically.
- Render ancestry, descendants, partners, and siblings consistently. Let users choose a focus person and display mode. Label uncertain or disputed relationships clearly.
- Implement responsive pan, zoom, selection, search, centering, fit-to-tree, branch collapse/expand, and focus-person/generation browsing. Keep the canvas usable for large trees through progressive rendering, virtualization, or an equivalent measured approach.
- Windows/browser desktop: mouse drag pans; wheel zooms around the pointer; keyboard navigation moves focus; Enter opens a profile; Escape cancels; context actions expose common tasks.
- Android/mobile browser: one-finger drag pans; pinch zooms; tap selects; long press opens actions. Provide visible buttons for every gesture-based action.
- Dragging a person to a relationship target must show valid targets, preview the proposed relationship, and require explicit confirmation. Invalid drops do nothing. Support undo and keyboard/tap alternatives.
- Dragging a card merely to change layout must never change kinship data. Treat personal layout separately from relationship facts, and make shared layout changes explicit.

### C. Person profiles, events, and custom details

- Provide a clear profile view with essential information first and expandable life events, places, descriptions, stories, sources, media, and edit history.
- Accept approximate, year-only, estimated, unknown, and not-yet-researched dates. Do not fabricate missing facts.
- Let authorized tree roles define optional, family-specific fields for people, events, and relationships. Support short/long text, number, date with uncertainty, single-select, multi-select, and yes/no types.
- Let owners set field labels, help text, options, ordering, target scope, and visibility. Validate field definitions and values; provide migration-safe behavior when a custom field is renamed, changed, or retired. Existing values must remain readable and exportable when a field is retired.
- Examples include clan, village/home area, traditional name, language, occupation, family role, community, title, or any other detail a family chooses. These are examples, not a fixed list or mandatory fields.
- Apply the same authorization, privacy, provenance, export, and deletion rules to custom fields as standard fields. Do not expose custom field values through analytics or notifications.

### D. Photographs and family media

- Let users select multiple photographs from a device or use a camera when the platform grants permission. Camera access must be optional and requested only when needed.
- Attach images and documents to people, events, and stories. Support a profile photo, albums, captions, approximate/captured dates and places, and tagging of known relatives. Let users review and correct tags.
- Provide clear per-item visibility controls. By default, media inherits the linked record’s audience; an item may be more private but must not become more widely visible than the linked record.
- Support thumbnail/preview, rotation or orientation correction, upload progress, retry, pause/resume, and defer-on-low-bandwidth behavior. Apply reasonable file type and size validation with human-readable errors.
- Strip or offer stripping of EXIF/location metadata on upload, with a clear explanation. Do not silently expose device or location details.
- Record uploader, timestamps, linked records, consent/visibility state, and relevant changes. Support media export and deletion consistently with tree export/deletion rules.
- Never use uploaded photos for facial recognition or automatic identification in the first release.

### E. Stories, sources, and collaboration

- Support text stories, memory notes, oral-history metadata or recordings where in scope, events, sources, and corrections.
- Allow facts and relationships to reference one or more sources such as an oral account, family document, photograph, URL, or archive reference. Store creator and date added, confidence/uncertainty where relevant, and provenance through edits and imports.
- Let Contributors suggest edits with rationale and evidence. Editors/Owners can accept, reject, or request clarification; store the author, reviewer, decision, and timestamps.
- Provide visible activity history and undo for recent changes. Resolve synchronization conflicts through a field-level comparison with author and timestamp; never silently overwrite another member’s edits.
- Provide simple explanations of who can see each person, story, custom field, or media item.

### F. Offline use and synchronization

- Make the web app and installed clients resilient to temporary disconnection. Cache the application shell and let users view previously opened/downloaded tree branches and profiles offline.
- Queue permitted data edits locally and display whether each item is saved locally, pending, syncing, synchronized, or in conflict.
- Preserve offline edits after app restart and device reboot. Synchronize non-conflicting changes automatically on reconnect.
- Use stable identifiers, idempotent change operations, recoverable retries, conflict detection, and an auditable conflict-resolution flow.
- Make download scope and photo/media caching configurable to control storage and data use. Sync tree records and text before large media; allow media downloads/uploads to be paused or deferred.
- If an action cannot safely be performed offline, explain why and preserve any entered work.

### G. Gamification and engagement

- Provide optional quests, milestones, progress map, contribution badges, family challenges, and a gentle participation indicator.
- Reward useful actions such as adding a consented story, attaching a source, correcting a record with evidence, resolving a conflict transparently, or reviewing a suggestion.
- Do not reward raw profile count, sensitive disclosure, uploading large volumes of media, inviting contacts, speed, or unsupported claims. Use diminishing returns and anti-spam limits.
- Keep progress private by default, allow it to be disabled, and avoid public leaderboards, shame language, streak-loss penalties, or pressure to log in daily.
- Provide age-appropriate youth experiences and guardian/owner controls for visibility, invitations, and media access. No direct messages from youth to unknown users.

## Data and backend expectations

Inspect and extend the current schema rather than duplicating existing entities. At minimum, the product domain must represent:

- FamilyTree and membership/roles
- Person and names/aliases
- Relationship with type, status, uncertainty, evidence, and author
- Event and place/date precision
- Source and provenance
- MediaAsset, album or grouping, captions, people tags, access policy, consent, retention, and metadata state
- CustomFieldDefinition and typed custom field values linked to people, events, or relationships
- Contribution/suggestion and review decision
- AuditEvent/change history
- QuestProgress or equivalent private engagement state

Use migrations with rollback/recovery guidance. Validate all incoming data server-side. Design API operations around authorized reads/writes, safe relationship changes, media transfer, typed custom values, export/deletion, and offline synchronization. Use object storage for media where appropriate; do not put large media blobs in relational rows without a sound existing architecture reason.

## Security, privacy, accessibility, and localization

- Private trees are the default. Search engines and non-members cannot discover family data.
- Living-person records and their linked stories, custom fields, and media are private to the tree unless the owner deliberately changes access with a clear warning.
- Use least-privilege authorization, secure sessions, rate limits, encrypted transport and protected storage. Enforce permissions on every API and media request.
- Expire and revoke invitations. Log sensitive membership, export, deletion, ownership, and access-control actions.
- Do not use family data, stories, custom fields, or media for ads, personalization, or model training by default. Any future use requires separate informed opt-in.
- Minimize analytics. Do not log names, birth/death dates, story text, custom field values, source content, photo content, or precise personal locations.
- Meet WCAG 2.2 AA for applicable patterns. Support keyboard-only use, screen readers, high contrast, scalable text, reduced motion, clear focus, accessible errors, and alternatives to drag gestures.
- Externalize interface strings. Do not assume one calendar, date format, name order, language, or family naming tradition.
- Prepare jurisdiction-specific review for children’s accounts/consent, retention, deletion, data residency, and privacy obligations before real-data launch.

## Suggested implementation sequence

**Phase 1 — Repository discovery and technical spike**

- Map current architecture, core workflows, existing integrations, gaps, build/deploy processes, and data model.
- Prototype the tree canvas and relationship-drop confirmation on web, Windows-sized desktop, and Android-sized viewports.
- Validate one shared frontend approach for responsive browser use, PWA install/offline behavior, and Windows/Android packaging. Record the decision and trade-offs.
- Confirm media upload/storage, offline persistence, synchronization, access-control, and custom-field data patterns before broad implementation.

**Phase 2 — First usable web product**

- Build secure account/tree setup, core people/relationships, tree exploration, profile editing, photos/media, custom fields, provenance, invitations/roles, suggestions, offline queue, conflict resolution, and basic optional quests.
- Deploy the web app to the existing project’s development/staging environment if configured. Provide local setup and environment variable examples.
- Do not label a feature complete until its principal workflow works end to end and has meaningful empty, loading, error, and success states.

**Phase 3 — Installable experiences and release readiness**

- Complete PWA manifest, service worker, installation UX, cache/update behavior, offline indicators, and browser-specific fallbacks.
- Build and document signed Windows and Android packaging using the approach validated in Phase 1. Keep product behavior aligned across web and installed clients.
- Complete accessibility, security, privacy, performance, backup, export/deletion, and release/rollback checks.

## Acceptance criteria

The implementation is ready for a pilot only when all applicable items below work end to end:

1. A user can create an account and a private tree from a web browser, add relatives, and find a person through search.
2. The app remains fully usable in a browser on desktop and mobile layouts; the web product is more than a marketing site.
3. A user can install the PWA and reopen it with its offline shell; queued permitted changes synchronize after reconnection.
4. The same account and tree can be opened on web, Windows, and Android, with authorized changes synchronized across devices.
5. Drag-and-drop proposes a relationship, previews it, requires confirmation, supports undo, and has keyboard/touch alternatives. Repositioning a card alone never alters the relationship model.
6. Users can attach multiple photos to a person/event/story, create albums, add captions and dates/places, tag relatives, select a profile photo, and set visibility. Low-bandwidth uploads can pause and resume.
7. Owners can create and manage custom fields with different supported types and scopes; values respect roles and visibility; retired fields remain readable.
8. Contributors can submit suggested changes with evidence; authorized reviewers can accept/reject/request clarification; history identifies the author and decision.
9. Offline edits survive a restart. Conflicts are displayed with enough context to resolve them without silent data loss.
10. Private trees, living-person data, photos, stories, and custom fields cannot be accessed without permission. Export and deletion respect the documented policy.
11. Quests and badges are optional, private by default, and do not reward sensitive disclosure, unsupported facts, or media volume.
12. Supported Windows and Android install packages launch and provide the same core account/tree workflows as the web product.
13. Core workflows pass accessibility checks, including keyboard navigation and screen-reader labels; relationship meaning is not conveyed by color alone.
14. Setup, deployment, migrations, backup/recovery, PWA behavior, Windows packaging, Android packaging, and known limitations are documented.

## Delivery report

At completion, provide a concise report containing:

- What was implemented and which platforms are working.
- The chosen architecture and why it fits the existing project.
- Database migrations, configuration variables, media-storage setup, and deployment/packaging steps.
- Validation performed and its results; distinguish completed, partial, and unverified items.
- Known limitations, risks, and the next highest-priority backlog items.

Do not claim that a website, installer, offline workflow, security control, or acceptance criterion is complete unless it has been implemented and verified in the actual project.
