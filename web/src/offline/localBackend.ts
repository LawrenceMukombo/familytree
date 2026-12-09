import type { ApiResponse, FamilyTree, Person, Relationship, SourceRecord, Story, User } from '@shared/types';
import { composeDisplayName } from '@shared/places';
import { idbGet, idbSet } from './db.ts';

interface LocalUserRecord extends User {
  passwordHash: string;
}

interface LocalDbState {
  users: LocalUserRecord[];
  activeUserId: string | null;
  trees: FamilyTree[];
  people: Person[];
  relationships: Relationship[];
  stories: Story[];
  sources: SourceRecord[];
  events: Array<Record<string, unknown>>;
  customFields: Array<Record<string, unknown>>;
  contacts: Record<string, Record<string, unknown>>;
}

const LOCAL_DB_KEY = 'kinweave_standalone_db_v1';

async function loadState(): Promise<LocalDbState> {
  const saved = await idbGet<LocalDbState>(LOCAL_DB_KEY);
  if (saved) return saved;
  return {
    users: [],
    activeUserId: null,
    trees: [],
    people: [],
    relationships: [],
    stories: [],
    sources: [],
    events: [],
    customFields: [],
    contacts: {},
  };
}

async function saveState(state: LocalDbState): Promise<void> {
  await idbSet(LOCAL_DB_KEY, state);
}

async function hashLocalPassword(email: string, password: string): Promise<string> {
  const input = `${email.toLowerCase()}::${password}::kinweave-local`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return btoa(input);
}

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function stripPassword(u: LocalUserRecord): User {
  const { passwordHash: _pw, ...user } = u;
  return user;
}

/**
 * Standalone on-device backend used automatically when the Android APK (or offline client)
 * has no reachable remote KinWeave server. Ensures account creation, sign-in, and full
 * family tree creation/editing work immediately out of the box on any phone!
 */
export async function handleLocalApiRequest<T>(
  path: string,
  method = 'GET',
  body?: Record<string, unknown>
): Promise<ApiResponse<T>> {
  const state = await loadState();
  const cleanPath = path.split('?')[0];
  const activeUser = state.users.find((u) => u.id === state.activeUserId) || null;

  // ---- AUTH ----
  if (cleanPath === '/api/auth/register' && method === 'POST') {
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    const displayName = String(body?.displayName || '').trim();
    const isYouthAccount = Boolean(body?.isYouthAccount);

    if (!email || !email.includes('@')) {
      return { success: false, message: 'Please enter a valid email address.', code: 'INVALID_EMAIL' };
    }
    if (password.length < 8) {
      return { success: false, message: 'Password must be at least 8 characters long.', code: 'WEAK_PASSWORD' };
    }
    if (!displayName) {
      return { success: false, message: 'Please enter your display name.', code: 'INVALID_NAME' };
    }
    if (state.users.some((u) => u.email === email)) {
      return { success: false, message: 'An account with this email already exists on this device.', code: 'EMAIL_EXISTS' };
    }

    const userId = uid('usr');
    const now = new Date().toISOString();
    const newUser: LocalUserRecord = {
      id: userId,
      email,
      displayName,
      locale: 'en',
      gamificationEnabled: true,
      isYouthAccount,
      notificationPrefs: {
        invitations: true,
        approvals: true,
        mentions: true,
        questReminders: false,
        hideSensitiveOnLockScreen: true,
      },
      createdAt: now,
      passwordHash: await hashLocalPassword(email, password),
    };

    // Automatically create a starter private family tree with the user as starting person
    // so new APK users immediately enter an accessible family tree!
    const treeId = uid('tree');
    const starterPersonId = uid('per');
    const nameTokens = displayName.split(/\s+/);
    const starterTree: FamilyTree = {
      id: treeId,
      name: `${displayName}'s Family Tree`,
      description: 'Private family tree stored locally on this device (link a Sync Server anytime in Settings).',
      ownerId: userId,
      privacyMode: 'private',
      locale: 'en',
      settings: { defaultLivingVisibility: 'tree_members', allowYouthStories: true, gamificationEnabled: true },
      createdAt: now,
      updatedAt: now,
      role: 'owner',
      personCount: 1,
      memberCount: 1,
    };
    const starterPerson: Person = {
      id: starterPersonId,
      treeId,
      displayName,
      givenName: nameTokens[0] || displayName,
      middleName: nameTokens.length > 2 ? nameTokens.slice(1, -1).join(' ') : '',
      otherNames: '',
      familyName: nameTokens.length > 1 ? nameTokens[nameTokens.length - 1] : '',
      aliases: [],
      sexGender: '',
      lifeStatus: 'living',
      birthDate: { precision: 'not_researched' },
      birthPlace: '',
      deathDate: { precision: 'not_applicable' },
      deathPlace: '',
      notes: '',
      visibility: 'tree_members',
      customValues: {},
      version: 1,
      createdBy: userId,
      updatedBy: userId,
      createdAt: now,
      updatedAt: now,
    };

    state.users.push(newUser);
    state.trees.push(starterTree);
    state.people.push(starterPerson);
    state.activeUserId = userId;
    await saveState(state);

    return {
      success: true,
      message: 'Account and private family tree created on this device.',
      data: { user: stripPassword(newUser), token: `local_${userId}` } as T,
    };
  }

  if (cleanPath === '/api/auth/login' && method === 'POST') {
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    const found = state.users.find((u) => u.email === email);
    if (!found) {
      return {
        success: false,
        message:
          state.users.length === 0
            ? 'No local account found on this device yet. Tap "New here? Create an account" below to get started, or link your Sync Server URL.'
            : 'Invalid email or password.',
        code: 'INVALID_CREDENTIALS',
      };
    }
    const pwHash = await hashLocalPassword(email, password);
    if (pwHash !== found.passwordHash) {
      return { success: false, message: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' };
    }
    state.activeUserId = found.id;
    await saveState(state);
    return {
      success: true,
      message: 'Signed in locally.',
      data: { user: stripPassword(found), token: `local_${found.id}` } as T,
    };
  }

  if (cleanPath === '/api/auth/logout' && method === 'POST') {
    state.activeUserId = null;
    await saveState(state);
    return { success: true, message: 'Signed out.' };
  }

  if (cleanPath === '/api/auth/me' && method === 'GET') {
    if (!activeUser) return { success: false, message: 'Not signed in.', code: 'AUTH_REQUIRED' };
    return { success: true, message: 'Session active.', data: { user: stripPassword(activeUser) } as T };
  }

  if (cleanPath === '/api/auth/me' && method === 'PATCH' && activeUser) {
    if (typeof body?.displayName === 'string' && body.displayName.trim()) activeUser.displayName = body.displayName.trim();
    if (typeof body?.gamificationEnabled === 'boolean') activeUser.gamificationEnabled = body.gamificationEnabled;
    if (body?.notificationPrefs && typeof body.notificationPrefs === 'object') {
      activeUser.notificationPrefs = { ...(activeUser.notificationPrefs || {}), ...(body.notificationPrefs as Record<string, boolean>) } as User['notificationPrefs'];
    }
    await saveState(state);
    return { success: true, message: 'Preferences updated.', data: { user: stripPassword(activeUser) } as T };
  }

  if (cleanPath === '/api/auth/sessions' && method === 'GET' && activeUser) {
    return {
      success: true,
      message: 'Local session active.',
      data: {
        sessions: [
          {
            id: 'local_session',
            deviceLabel: 'This Device (Offline / Standalone)',
            createdAt: activeUser.createdAt,
            lastActiveAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
            isCurrent: true,
          },
        ],
      } as T,
    };
  }

  if (cleanPath === '/api/auth/contact' && activeUser) {
    if (method === 'GET') {
      return {
        success: true,
        message: 'Contact loaded.',
        data: {
          contact: state.contacts[activeUser.id] || {
            userId: activeUser.id,
            phone: '',
            secondaryPhone: '',
            contactEmail: '',
            streetAddress: '',
            placeSummary: '',
            postalCode: '',
            visibility: 'private',
            sharedUserIds: [],
            updatedAt: new Date().toISOString(),
          },
        } as T,
      };
    }
    if (method === 'PUT') {
      state.contacts[activeUser.id] = {
        userId: activeUser.id,
        displayName: activeUser.displayName,
        ...(body || {}),
        updatedAt: new Date().toISOString(),
      };
      await saveState(state);
      return { success: true, message: 'Contact details saved locally.', data: { contact: state.contacts[activeUser.id] } as T };
    }
  }

  if (!activeUser) {
    return { success: false, message: 'Please sign in first.', code: 'AUTH_REQUIRED' };
  }

  // ---- TREES ----
  if (cleanPath === '/api/trees' && method === 'GET') {
    const myTrees = state.trees.filter((t) => t.ownerId === activeUser.id);
    return { success: true, message: 'Trees loaded.', data: { trees: myTrees } as T };
  }

  if (cleanPath === '/api/trees' && method === 'POST') {
    const name = String(body?.name || '').trim() || 'My Family Tree';
    const now = new Date().toISOString();
    const treeId = uid('tree');
    const newTree: FamilyTree = {
      id: treeId,
      name,
      description: String(body?.description || ''),
      ownerId: activeUser.id,
      privacyMode: 'private',
      locale: 'en',
      settings: {},
      createdAt: now,
      updatedAt: now,
      role: 'owner',
      personCount: 0,
      memberCount: 1,
    };
    state.trees.push(newTree);
    const startName = String(body?.startingPersonName || '').trim();
    if (startName) {
      state.people.push({
        id: uid('per'),
        treeId,
        displayName: startName,
        givenName: startName.split(' ')[0] || startName,
        middleName: '',
        otherNames: '',
        familyName: startName.split(' ').slice(1).join(' '),
        aliases: [],
        sexGender: '',
        lifeStatus: 'living',
        birthDate: { precision: 'not_researched' },
        birthPlace: '',
        deathDate: { precision: 'not_applicable' },
        deathPlace: '',
        notes: '',
        visibility: 'tree_members',
        customValues: {},
        version: 1,
        createdBy: activeUser.id,
        updatedBy: activeUser.id,
        createdAt: now,
        updatedAt: now,
      });
      newTree.personCount = 1;
    }
    await saveState(state);
    return { success: true, message: 'Private family tree created.', data: { tree: newTree } as T };
  }

  const treeMatch = cleanPath.match(/^\/api\/trees\/([^/]+)(?:\/(.*))?$/);
  if (treeMatch) {
    const treeId = treeMatch[1];
    const sub = treeMatch[2] || '';
    const tree = state.trees.find((t) => t.id === treeId);

    if (!sub && method === 'PATCH' && tree) {
      if (typeof body?.name === 'string' && body.name.trim()) tree.name = body.name.trim();
      if (typeof body?.description === 'string') tree.description = body.description;
      tree.updatedAt = new Date().toISOString();
      await saveState(state);
      return { success: true, message: 'Tree updated.' };
    }
    if (!sub && method === 'DELETE') {
      state.trees = state.trees.filter((t) => t.id !== treeId);
      await saveState(state);
      return { success: true, message: 'Tree deleted.' };
    }

    if (sub === 'people' && method === 'GET') {
      return { success: true, message: 'People loaded.', data: { people: state.people.filter((p) => p.treeId === treeId) } as T };
    }
    if (sub === 'people' && method === 'POST') {
      const now = new Date().toISOString();
      const displayName = composeDisplayName({
        givenName: String(body?.givenName || ''),
        middleName: String(body?.middleName || ''),
        otherNames: String(body?.otherNames || ''),
        familyName: String(body?.familyName || ''),
        fallbackDisplayName: String(body?.displayName || ''),
      });
      const person: Person = {
        id: uid('per'),
        treeId,
        displayName: displayName || 'Unnamed',
        givenName: String(body?.givenName || ''),
        middleName: String(body?.middleName || ''),
        otherNames: String(body?.otherNames || ''),
        familyName: String(body?.familyName || ''),
        aliases: Array.isArray(body?.aliases) ? (body.aliases as string[]) : [],
        sexGender: String(body?.sexGender || ''),
        lifeStatus: (body?.lifeStatus as Person['lifeStatus']) || 'living',
        birthDate: (body?.birthDate as Person['birthDate']) || { precision: 'not_researched' },
        birthPlace: String(body?.birthPlace || ''),
        deathDate: (body?.deathDate as Person['deathDate']) || { precision: 'not_applicable' },
        deathPlace: String(body?.deathPlace || ''),
        notes: String(body?.notes || ''),
        visibility: (body?.visibility as Person['visibility']) || 'tree_members',
        customValues: (body?.customValues as Record<string, unknown>) || {},
        version: 1,
        createdBy: activeUser.id,
        updatedBy: activeUser.id,
        createdAt: now,
        updatedAt: now,
      };
      state.people.push(person);
      await saveState(state);
      return { success: true, message: 'Person added.', data: { person } as T };
    }

    if (sub === 'people/reorder' && method === 'POST') {
      const ids = Array.isArray(body?.orderedPersonIds) ? (body.orderedPersonIds as string[]) : [];
      ids.forEach((id, idx) => {
        const p = state.people.find((x) => x.id === id && x.treeId === treeId);
        if (p) p.birthOrder = idx + 1;
      });
      await saveState(state);
      return { success: true, message: 'Children arranged in order of birth.' };
    }

    const personSub = sub.match(/^people\/([^/]+)$/);
    if (personSub) {
      const pid = personSub[1];
      if (method === 'PATCH') {
        const p = state.people.find((x) => x.id === pid && x.treeId === treeId);
        if (p && body) {
          Object.assign(p, body, { updatedAt: new Date().toISOString(), version: p.version + 1 });
          await saveState(state);
          return { success: true, message: 'Person updated.', data: { person: p } as T };
        }
      }
      if (method === 'DELETE') {
        state.people = state.people.filter((x) => !(x.id === pid && x.treeId === treeId));
        state.relationships = state.relationships.filter((r) => r.personAId !== pid && r.personBId !== pid);
        await saveState(state);
        return { success: true, message: 'Person removed.' };
      }
    }

    if (sub === 'relationships' && method === 'GET') {
      return { success: true, message: 'Relationships loaded.', data: { relationships: state.relationships.filter((r) => r.treeId === treeId) } as T };
    }
    if (sub === 'relationships' && method === 'POST') {
      const now = new Date().toISOString();
      const rel: Relationship = {
        id: uid('rel'),
        treeId,
        personAId: String(body?.personAId || ''),
        personBId: String(body?.personBId || ''),
        type: (body?.type as Relationship['type']) || 'biological_parent',
        status: (body?.status as Relationship['status']) || 'active',
        confidence: (body?.confidence as Relationship['confidence']) || 'unsourced',
        notes: String(body?.notes || ''),
        sourceIds: [],
        customValues: {},
        version: 1,
        createdBy: activeUser.id,
        createdAt: now,
        updatedAt: now,
      };
      state.relationships.push(rel);
      await saveState(state);
      return { success: true, message: 'Relationship saved.', data: { relationship: rel } as T };
    }

    const relSub = sub.match(/^relationships\/([^/]+)$/);
    if (relSub) {
      const rid = relSub[1];
      if (method === 'PATCH') {
        const r = state.relationships.find((x) => x.id === rid && x.treeId === treeId);
        if (r && body) {
          Object.assign(r, body, { updatedAt: new Date().toISOString() });
          await saveState(state);
        }
        return { success: true, message: 'Relationship updated.' };
      }
      if (method === 'DELETE') {
        state.relationships = state.relationships.filter((x) => !(x.id === rid && x.treeId === treeId));
        await saveState(state);
        return { success: true, message: 'Relationship removed.' };
      }
    }

    if (sub === 'stories' && method === 'GET') {
      return { success: true, message: 'Stories loaded.', data: { stories: state.stories.filter((s) => s.treeId === treeId) } as T };
    }
    if (sub === 'stories' && method === 'POST') {
      const now = new Date().toISOString();
      const id = uid('sty');
      state.stories.push({
        id,
        treeId,
        title: String(body?.title || ''),
        body: String(body?.body || ''),
        storyType: (body?.storyType as Story['storyType']) || 'memory',
        personIds: Array.isArray(body?.personIds) ? (body.personIds as string[]) : [],
        sourceIds: [],
        mediaIds: [],
        visibility: (body?.visibility as Story['visibility']) || 'tree_members',
        consented: body?.consented !== false,
        createdBy: activeUser.id,
        createdByName: activeUser.displayName,
        createdAt: now,
        updatedAt: now,
      });
      await saveState(state);
      return { success: true, message: 'Story saved locally.', data: { id } as T };
    }

    const storySub = sub.match(/^stories\/([^/]+)$/);
    if (storySub) {
      const sid = storySub[1];
      if (method === 'PATCH') {
        const s = state.stories.find((x) => x.id === sid && x.treeId === treeId);
        if (s && body) {
          Object.assign(s, body, { updatedAt: new Date().toISOString() });
          await saveState(state);
        }
        return { success: true, message: 'Story updated.' };
      }
      if (method === 'DELETE') {
        state.stories = state.stories.filter((x) => !(x.id === sid && x.treeId === treeId));
        await saveState(state);
        return { success: true, message: 'Story deleted.' };
      }
    }

    if (sub === 'sources' && method === 'GET') {
      return { success: true, message: 'Sources loaded.', data: { sources: state.sources.filter((s) => s.treeId === treeId) } as T };
    }
    if (sub === 'sources' && method === 'POST') {
      const id = uid('src');
      state.sources.push({
        id,
        treeId,
        sourceType: (body?.sourceType as SourceRecord['sourceType']) || 'family_document',
        title: String(body?.title || ''),
        citation: String(body?.citation || ''),
        reliabilityNotes: '',
        createdBy: activeUser.id,
        createdByName: activeUser.displayName,
        createdAt: new Date().toISOString(),
      });
      await saveState(state);
      return { success: true, message: 'Source saved locally.', data: { id } as T };
    }

    if (sub === 'clear-data' && method === 'POST') {
      state.people = state.people.filter((p) => p.treeId !== treeId);
      state.relationships = state.relationships.filter((r) => r.treeId !== treeId);
      state.stories = state.stories.filter((s) => s.treeId !== treeId);
      state.sources = state.sources.filter((s) => s.treeId !== treeId);
      await saveState(state);
      return { success: true, message: 'Local tree data cleared.' };
    }

    if (sub === 'members') {
      return {
        success: true,
        message: 'Members loaded.',
        data: {
          members: [
            {
              id: 'local_mem',
              treeId,
              userId: activeUser.id,
              email: activeUser.email,
              displayName: activeUser.displayName,
              role: 'owner',
              status: 'active',
              joinedAt: activeUser.createdAt,
            },
          ],
        } as T,
      };
    }

    // Safe empty defaults for other collections in standalone mode
    if (sub === 'events') return { success: true, message: 'OK', data: { events: [] } as T };
    if (sub === 'custom-fields') return { success: true, message: 'OK', data: { customFields: [] } as T };
    if (sub === 'media') return { success: true, message: 'OK', data: { assets: [] } as T };
    if (sub === 'contributions') return { success: true, message: 'OK', data: { contributions: [] } as T };
    if (sub === 'audit') return { success: true, message: 'OK', data: { events: [] } as T };
    if (sub === 'quests') return { success: true, message: 'OK', data: { enabled: activeUser.gamificationEnabled, quests: [] } as T };
    if (sub === 'invitations') return { success: true, message: 'OK', data: { invitations: [] } as T };
    if (sub === 'backups') return { success: true, message: 'OK', data: { backups: [] } as T };
    if (sub === 'contacts') {
      const c = state.contacts[activeUser.id];
      return { success: true, message: 'OK', data: { contacts: c ? [c] : [] } as T };
    }
  }

  return { success: false, message: 'Connect to a KinWeave Sync Server in Settings for this operation.', code: 'SERVER_REQUIRED' };
}
