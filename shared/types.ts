export type TreeRole = 'owner' | 'admin' | 'editor' | 'contributor' | 'viewer' | 'youth';

export type PrivacyMode = 'private' | 'family_invite_only';

export type RecordVisibility = 'private_owner' | 'tree_members' | 'tree_excluding_youth' | 'shared_explicit';

export type LifeStatus = 'living' | 'deceased' | 'unknown';

export type DatePrecision =
  | 'exact'
  | 'year_only'
  | 'month_year'
  | 'approximate'
  | 'estimated'
  | 'before'
  | 'after'
  | 'range'
  | 'unknown'
  | 'not_researched'
  | 'not_applicable';

export interface UncertainDate {
  precision: DatePrecision;
  date?: string | null; // ISO YYYY-MM-DD or YYYY-MM or YYYY
  endDate?: string | null; // for range
  calendar?: string; // gregorian, hijri, hebrew, julian, custom
  displayText?: string | null;
}

export type RelationshipType =
  | 'biological_parent'
  | 'adoptive_parent'
  | 'step_parent'
  | 'foster_parent'
  | 'guardian'
  | 'donor'
  | 'chosen_family'
  | 'partner'
  | 'spouse'
  | 'sibling'
  | 'twin'
  | 'unknown'
  | 'disputed';

export type RelationshipStatus = 'active' | 'ended' | 'uncertain' | 'disputed';

export type ConfidenceLevel = 'verified' | 'likely' | 'uncertain' | 'disputed' | 'unsourced';

export type CustomFieldScope = 'person' | 'event' | 'relationship';

export type CustomFieldType =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'date'
  | 'single_select'
  | 'multi_select'
  | 'boolean';

export type SourceType = 'oral_history' | 'family_document' | 'photograph' | 'url' | 'archive' | 'other';

export type ContributionStatus = 'pending' | 'accepted' | 'rejected' | 'clarification_requested';

export type SyncState = 'saved_locally' | 'pending' | 'syncing' | 'synchronized' | 'conflict';

export interface NotificationPreferences {
  invitations: boolean;
  approvals: boolean;
  mentions: boolean;
  questReminders: boolean;
  hideSensitiveOnLockScreen: boolean;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  locale: string;
  gamificationEnabled: boolean;
  isYouthAccount: boolean;
  isSystemAdmin?: boolean;
  status?: 'active' | 'disabled';
  notificationPrefs?: NotificationPreferences;
  createdAt: string;
}

export interface AdminUserTreeMembership {
  treeId: string;
  treeName: string;
  role: TreeRole;
  status: string;
}

export interface AdminUserRecord {
  id: string;
  email: string;
  displayName: string;
  isYouthAccount: boolean;
  isSystemAdmin: boolean;
  status: 'active' | 'disabled';
  activeSessions: number;
  createdAt: string;
  memberships: AdminUserTreeMembership[];
}

export interface AdminTreeOption {
  id: string;
  name: string;
  ownerId: string;
  memberCount: number;
  personCount: number;
}

export interface AdminAuditEvent {
  id: string;
  treeId: string | null;
  treeName: string | null;
  actorId: string;
  actorName: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export type ContactVisibility = 'private' | 'specific_members' | 'tree_members' | 'public';

export interface UserContactProfile {
  userId: string;
  displayName?: string;
  phone: string;
  secondaryPhone: string;
  contactEmail: string;
  streetAddress: string;
  placeSummary: string;
  postalCode: string;
  visibility: ContactVisibility;
  sharedUserIds: string[];
  updatedAt: string;
}

export interface SessionInfo {
  id: string;
  deviceLabel: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent?: boolean;
}

export interface TreeSettings {
  allowYouthStories?: boolean;
  defaultLivingVisibility?: RecordVisibility;
  sharedLayoutPositions?: Record<string, { x: number; y: number }>;
  gamificationEnabled?: boolean;
}

export interface FamilyTree {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  privacyMode: PrivacyMode;
  locale: string;
  settings: TreeSettings;
  createdAt: string;
  updatedAt: string;
  role?: TreeRole;
  memberCount?: number;
  personCount?: number;
}

export interface TreeMembership {
  id: string;
  treeId: string;
  userId: string;
  email?: string;
  displayName?: string;
  role: TreeRole;
  status: 'active' | 'revoked';
  joinedAt: string;
  revokedAt?: string | null;
}

export interface TreeInvitation {
  id: string;
  treeId: string;
  treeName?: string;
  invitedEmail?: string | null;
  role: TreeRole;
  token: string;
  joinCode?: string | null;
  expiresAt: string;
  revokedAt?: string | null;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface Person {
  id: string;
  treeId: string;
  displayName: string;
  givenName: string;
  middleName: string;
  otherNames: string;
  familyName: string;
  aliases: string[];
  sexGender: string;
  lifeStatus: LifeStatus;
  birthDate: UncertainDate;
  birthPlace: string;
  deathDate: UncertainDate;
  deathPlace: string;
  notes: string;
  nrcNumber?: string;
  birthOrder?: number | null;
  profilePhotoId?: string | null;
  visibility: RecordVisibility;
  customValues: Record<string, unknown>;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface Relationship {
  id: string;
  treeId: string;
  personAId: string; // For parent-child, personA is parent/guardian; personB is child
  personBId: string;
  type: RelationshipType;
  status: RelationshipStatus;
  startDate?: UncertainDate | null;
  endDate?: UncertainDate | null;
  confidence: ConfidenceLevel;
  notes: string;
  sourceIds: string[];
  customValues: Record<string, unknown>;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LifeEvent {
  id: string;
  treeId: string;
  personId?: string | null;
  title: string;
  eventType: string;
  eventDate: UncertainDate;
  place: string;
  description: string;
  sourceIds: string[];
  mediaIds: string[];
  customValues: Record<string, unknown>;
  visibility: RecordVisibility;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Story {
  id: string;
  treeId: string;
  title: string;
  body: string;
  storyType: 'story' | 'memory' | 'oral_history';
  personIds: string[];
  sourceIds: string[];
  mediaIds: string[];
  visibility: RecordVisibility;
  consented: boolean;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SourceRecord {
  id: string;
  treeId: string;
  sourceType: SourceType;
  title: string;
  citation: string;
  url?: string | null;
  reliabilityNotes: string;
  dateAccessed?: string | null;
  mediaAssetId?: string | null;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface MediaAsset {
  id: string;
  treeId: string;
  ownerId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  caption: string;
  capturedDate?: UncertainDate | null;
  capturedPlace: string;
  albumName: string;
  taggedPersonIds: string[];
  linkedPersonId?: string | null;
  linkedEventId?: string | null;
  linkedStoryId?: string | null;
  isProfilePhoto: boolean;
  visibility: RecordVisibility;
  consentConfirmed: boolean;
  exifStripped: boolean;
  rotationDeg: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomFieldDefinition {
  id: string;
  treeId: string;
  fieldKey: string;
  label: string;
  helpText: string;
  targetScope: CustomFieldScope;
  fieldType: CustomFieldType;
  options: string[];
  displayOrder: number;
  visibility: RecordVisibility;
  retired: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Contribution {
  id: string;
  treeId: string;
  authorId: string;
  authorName?: string;
  targetType: 'person' | 'relationship' | 'event' | 'story';
  targetId?: string | null;
  actionType: 'create' | 'update';
  proposedChange: Record<string, unknown>;
  rationale: string;
  sourceIds: string[];
  status: ContributionStatus;
  reviewerId?: string | null;
  reviewerName?: string | null;
  reviewNote?: string | null;
  createdAt: string;
  reviewedAt?: string | null;
}

export interface AuditEvent {
  id: string;
  treeId?: string | null;
  actorId: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface QuestDefinition {
  id: string;
  title: string;
  description: string;
  category: 'stories' | 'sources' | 'collaboration' | 'exploration';
  badgeName: string;
  targetCount: number;
  youthFriendly: boolean;
}

export interface QuestProgress {
  questId: string;
  title: string;
  description: string;
  category: string;
  badgeName: string;
  currentCount: number;
  targetCount: number;
  completed: boolean;
  completedAt?: string | null;
  privateOnly: boolean;
}

export interface SyncOperation {
  opId: string;
  treeId: string;
  entityType: 'person' | 'relationship' | 'event' | 'story' | 'source';
  action: 'upsert' | 'delete';
  entityId: string;
  baseVersion?: number;
  payload: Record<string, unknown>;
  clientTimestamp: string;
}

export interface SyncConflict {
  opId: string;
  entityType: string;
  entityId: string;
  fieldDiffs: Array<{
    field: string;
    localValue: unknown;
    serverValue: unknown;
  }>;
  serverVersion: number;
  serverUpdatedBy: string;
  serverUpdatedAt: string;
  localPayload: Record<string, unknown>;
  serverRecord: Record<string, unknown>;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  code?: string;
}
