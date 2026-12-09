export const en = {
  appName: 'KinWeave',
  appTagline: 'Living Family Tree & Shared Heritage',
  nav: {
    groupExplore: 'Explore',
    groupPreserve: 'Preserve',
    groupCollaborate: 'Collaborate',
    groupManage: 'Administration',
    tree: 'Family Tree',
    people: 'People',
    stories: 'Stories & Media',
    discover: 'Discover & Quests',
    activity: 'Activity & Sync',
    settings: 'Settings & Access',
  },
  sync: {
    online: 'Online',
    offline: 'Offline Mode',
    saved_locally: 'Saved locally',
    pending: 'Pending sync',
    syncing: 'Synchronizing…',
    synchronized: 'Synchronized',
    conflict: 'Needs conflict review',
  },
  privacy: {
    private_owner: 'Only Tree Owner can view',
    tree_excluding_youth: 'Adult Tree Members (hidden from Youth accounts)',
    tree_members: 'Private to Tree Members only',
    shared_explicit: 'Explicitly Shared (Owner Override)',
    livingDefaultNotice:
      'Living people, their stories, custom fields, and photos are private to your family tree by default.',
    exifNotice:
      'Photos may contain device and GPS location metadata (EXIF). Keep "Strip location & camera metadata" enabled to protect your family’s privacy.',
  },
  roles: {
    owner: 'Owner (Initial Admin) — Full tree control, ownership transfer & deletion',
    admin: 'Co-Admin (Manager) — Permanent management: add members, roles, custom fields & edits',
    editor: 'Editor — Permanent edit access: people, stories, sources & review suggestions',
    contributor: 'Contributor — Suggest edits with rationale & evidence for review',
    viewer: 'Viewer — Permanent read-only access to permitted tree records',
    youth: 'Child / Youth — Age-appropriate view with guardian-controlled visibility',
  },
} as const;

export type I18nStrings = typeof en;
