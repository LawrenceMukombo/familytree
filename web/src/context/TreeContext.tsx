import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  AuditEvent,
  Contribution,
  CustomFieldDefinition,
  FamilyTree,
  LifeEvent,
  MediaAsset,
  Person,
  QuestProgress,
  Relationship,
  SourceRecord,
  Story,
  SyncConflict,
  SyncOperation,
  SyncState,
} from '@shared/types';
import { apiRequest, getMemoryAuthToken, isStandaloneNativeClient, resolveApiUrl } from '../api/client.ts';

declare const __KINWEAVE_BUILD_ID__: string;
const CURRENT_BUILD_ID = typeof __KINWEAVE_BUILD_ID__ !== 'undefined' ? __KINWEAVE_BUILD_ID__ : 'dev';
import {
  getPendingOps,
  getStoredConflicts,
  idbGet,
  idbSet,
  savePendingOps,
  saveStoredConflicts,
} from '../offline/db.ts';
import { useAuth } from './AuthContext.tsx';

export interface UndoItem {
  label: string;
  undo: () => Promise<void>;
}

interface TreeContextValue {
  trees: FamilyTree[];
  activeTree: FamilyTree | null;
  selectTree: (treeId: string) => void;
  refreshTrees: () => Promise<void>;
  refreshTreeData: (treeId?: string) => Promise<void>;
  people: Person[];
  relationships: Relationship[];
  events: LifeEvent[];
  stories: Story[];
  sources: SourceRecord[];
  customFields: CustomFieldDefinition[];
  media: MediaAsset[];
  contributions: Contribution[];
  auditEvents: AuditEvent[];
  quests: QuestProgress[];
  loading: boolean;
  isOnline: boolean;
  liveSyncConnected: boolean;
  lastSyncedAt: string | null;
  availableUpdate: { version: string; buildId: string; notes: string } | null;
  checkForAppUpdate: () => Promise<boolean>;
  applyAppUpdate: () => Promise<void>;
  syncState: SyncState;
  pendingOps: SyncOperation[];
  conflicts: SyncConflict[];
  queueOfflinePersonUpdate: (person: Person, updates: Partial<Person>) => Promise<void>;
  syncNow: () => Promise<void>;
  downloadAllForOffline: () => Promise<{ cachedMediaCount: number }>;
  resolveConflict: (conflict: SyncConflict, mergedPayload: Record<string, unknown>) => Promise<void>;
  lastUndo: UndoItem | null;
  pushUndo: (item: UndoItem) => void;
  runUndo: () => Promise<void>;
}

const TreeContext = createContext<TreeContextValue | null>(null);

export function TreeProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [trees, setTrees] = useState<FamilyTree[]>([]);
  const [activeTreeId, setActiveTreeId] = useState<string | null>(() => localStorage.getItem('kw_active_tree'));
  const [people, setPeople] = useState<Person[]>([]);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [events, setEvents] = useState<LifeEvent[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [quests, setQuests] = useState<QuestProgress[]>([]);
  const [loading, setLoading] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [liveSyncConnected, setLiveSyncConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<{ version: string; buildId: string; notes: string } | null>(null);
  const [pendingOps, setPendingOps] = useState<SyncOperation[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [syncState, setSyncState] = useState<SyncState>('synchronized');
  const [lastUndo, setLastUndo] = useState<UndoItem | null>(null);

  const activeTree = trees.find((t) => t.id === activeTreeId) || trees[0] || null;

  const selectTree = (treeId: string) => {
    setActiveTreeId(treeId);
    localStorage.setItem('kw_active_tree', treeId);
  };

  const refreshTrees = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<{ trees: FamilyTree[] }>('/api/trees');
      if (res.success && res.data) {
        setTrees(res.data.trees);
        await idbSet('cachedTrees', res.data.trees);
        if (!activeTreeId && res.data.trees[0]) {
          selectTree(res.data.trees[0].id);
        }
      }
    } catch {
      const cached = await idbGet<FamilyTree[]>('cachedTrees');
      if (cached) setTrees(cached);
    }
  }, [user, activeTreeId]);

  const refreshTreeData = useCallback(
    async (explicitTreeId?: string) => {
      const tid = explicitTreeId || activeTree?.id;
      if (!tid || !user) return;
      setLoading(true);
      try {
        const [pRes, rRes, eRes, stRes, srcRes, cfRes, mRes, cRes, aRes, qRes] = await Promise.all([
          apiRequest<{ people: Person[] }>(`/api/trees/${tid}/people`),
          apiRequest<{ relationships: Relationship[] }>(`/api/trees/${tid}/relationships`),
          apiRequest<{ events: LifeEvent[] }>(`/api/trees/${tid}/events`),
          apiRequest<{ stories: Story[] }>(`/api/trees/${tid}/stories`),
          apiRequest<{ sources: SourceRecord[] }>(`/api/trees/${tid}/sources`),
          apiRequest<{ customFields: CustomFieldDefinition[] }>(`/api/trees/${tid}/custom-fields`),
          apiRequest<{ assets: MediaAsset[] }>(`/api/trees/${tid}/media`),
          apiRequest<{ contributions: Contribution[] }>(`/api/trees/${tid}/contributions`),
          apiRequest<{ events: AuditEvent[] }>(`/api/trees/${tid}/audit`),
          apiRequest<{ quests: QuestProgress[] }>(`/api/trees/${tid}/quests`),
        ]);

        const snapshot = {
          people: pRes.data?.people || [],
          relationships: rRes.data?.relationships || [],
          events: eRes.data?.events || [],
          stories: stRes.data?.stories || [],
          sources: srcRes.data?.sources || [],
          customFields: cfRes.data?.customFields || [],
          media: mRes.data?.assets || [],
          contributions: cRes.data?.contributions || [],
          auditEvents: aRes.data?.events || [],
          quests: qRes.data?.quests || [],
        };

        setPeople(snapshot.people);
        setRelationships(snapshot.relationships);
        setEvents(snapshot.events);
        setStories(snapshot.stories);
        setSources(snapshot.sources);
        setCustomFields(snapshot.customFields);
        setMedia(snapshot.media);
        setContributions(snapshot.contributions);
        setAuditEvents(snapshot.auditEvents);
        setQuests(snapshot.quests);
        setLastSyncedAt(new Date().toISOString());

        await idbSet(`treeSnapshot:${tid}`, snapshot);
      } catch {
        // Offline cache fallback
        const cached = await idbGet<Record<string, unknown>>(`treeSnapshot:${tid}`);
        if (cached) {
          setPeople((cached.people as Person[]) || []);
          setRelationships((cached.relationships as Relationship[]) || []);
          setEvents((cached.events as LifeEvent[]) || []);
          setStories((cached.stories as Story[]) || []);
          setSources((cached.sources as SourceRecord[]) || []);
          setCustomFields((cached.customFields as CustomFieldDefinition[]) || []);
          setMedia((cached.media as MediaAsset[]) || []);
          setContributions((cached.contributions as Contribution[]) || []);
          setAuditEvents((cached.auditEvents as AuditEvent[]) || []);
          setQuests((cached.quests as QuestProgress[]) || []);
        }
      } finally {
        const ops = await getPendingOps(tid);
        const confs = await getStoredConflicts(tid);
        setPendingOps(ops);
        setConflicts(confs);
        if (confs.length > 0) setSyncState('conflict');
        else if (ops.length > 0) setSyncState(navigator.onLine ? 'pending' : 'saved_locally');
        else setSyncState('synchronized');
        setLoading(false);
      }
    },
    [activeTree?.id, user]
  );

  const syncNow = useCallback(async () => {
    const tid = activeTree?.id;
    if (!tid || !navigator.onLine) return;
    const ops = await getPendingOps(tid);
    if (ops.length === 0) {
      setSyncState(conflicts.length > 0 ? 'conflict' : 'synchronized');
      return;
    }

    setSyncState('syncing');
    try {
      const res = await apiRequest<{ applied: string[]; conflicts: SyncConflict[] }>(`/api/trees/${tid}/sync`, {
        method: 'POST',
        body: { operations: ops },
      });

      if (res.success && res.data) {
        const appliedSet = new Set(res.data.applied);
        const conflictSet = new Set(res.data.conflicts.map((c) => c.opId));
        const remaining = ops.filter((o) => !appliedSet.has(o.opId) && !conflictSet.has(o.opId));
        const mergedConflicts = [...conflicts, ...res.data.conflicts];

        await savePendingOps(tid, remaining);
        await saveStoredConflicts(tid, mergedConflicts);
        setPendingOps(remaining);
        setConflicts(mergedConflicts);
        setSyncState(mergedConflicts.length > 0 ? 'conflict' : remaining.length > 0 ? 'pending' : 'synchronized');
        await refreshTreeData(tid);
      } else {
        setSyncState('pending');
      }
    } catch {
      setSyncState('saved_locally');
    }
  }, [activeTree?.id, conflicts, refreshTreeData]);

  const queueOfflinePersonUpdate = async (person: Person, updates: Partial<Person>) => {
    const tid = person.treeId;
    const op: SyncOperation = {
      opId: `op_${crypto.randomUUID()}`,
      treeId: tid,
      entityType: 'person',
      action: 'upsert',
      entityId: person.id,
      baseVersion: person.version,
      payload: updates as Record<string, unknown>,
      clientTimestamp: new Date().toISOString(),
    };

    const nextPeople = people.map((p) => (p.id === person.id ? { ...p, ...updates } : p));
    setPeople(nextPeople);

    const existing = await getPendingOps(tid);
    const nextOps = [...existing, op];
    await savePendingOps(tid, nextOps);
    setPendingOps(nextOps);
    setSyncState(navigator.onLine ? 'pending' : 'saved_locally');

    if (navigator.onLine) {
      await syncNow();
    }
  };

  const resolveConflict = async (conflict: SyncConflict, mergedPayload: Record<string, unknown>) => {
    const tid = activeTree?.id;
    if (!tid) return;
    const op: SyncOperation = {
      opId: `op_res_${crypto.randomUUID()}`,
      treeId: tid,
      entityType: 'person',
      action: 'upsert',
      entityId: conflict.entityId,
      baseVersion: conflict.serverVersion,
      payload: { ...mergedPayload, _forceResolve: true },
      clientTimestamp: new Date().toISOString(),
    };

    const res = await apiRequest(`/api/trees/${tid}/sync`, {
      method: 'POST',
      body: { operations: [op] },
    });
    if (res.success) {
      const remaining = conflicts.filter((c) => c.opId !== conflict.opId);
      await saveStoredConflicts(tid, remaining);
      setConflicts(remaining);
      setSyncState(remaining.length > 0 ? 'conflict' : pendingOps.length > 0 ? 'pending' : 'synchronized');
      await refreshTreeData(tid);
    }
  };

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncNow]);

  useEffect(() => {
    if (user) {
      void refreshTrees();
    } else {
      setTrees([]);
      setPeople([]);
      setRelationships([]);
    }
  }, [user, refreshTrees]);

  useEffect(() => {
    if (activeTree?.id) {
      void refreshTreeData(activeTree.id);
    }
  }, [activeTree?.id, refreshTreeData]);

  const checkForAppUpdate = useCallback(async (): Promise<boolean> => {
    if (!navigator.onLine || isStandaloneNativeClient()) return false;
    try {
      const win = window as unknown as {
        kinweaveDesktop?: { checkOtaUpdate?: () => Promise<{ ok?: boolean; updated?: boolean; buildId?: string; version?: string; notes?: string }> };
        KinWeaveAndroidOTA?: { checkForUpdate?: () => void };
      };
      if (win.KinWeaveAndroidOTA?.checkForUpdate) {
        win.KinWeaveAndroidOTA.checkForUpdate();
      }
      if (win.kinweaveDesktop?.checkOtaUpdate) {
        void win.kinweaveDesktop.checkOtaUpdate();
      }
      const res = await apiRequest<{ version: string; buildId: string; notes: string }>('/api/app-version');
      if (res.success && res.data && res.data.buildId && res.data.buildId !== CURRENT_BUILD_ID && CURRENT_BUILD_ID !== 'dev') {
        setAvailableUpdate(res.data);
        return true;
      }
    } catch {
      // offline or unreachable
    }
    return false;
  }, []);

  const applyAppUpdate = useCallback(async (): Promise<void> => {
    const win = window as unknown as {
      kinweaveDesktop?: { applyOtaUpdate?: () => Promise<unknown> };
      KinWeaveAndroidOTA?: { applyUpdateNow?: () => void };
    };
    if (win.KinWeaveAndroidOTA?.applyUpdateNow) {
      win.KinWeaveAndroidOTA.applyUpdateNow();
      return;
    }
    if (win.kinweaveDesktop?.applyOtaUpdate) {
      await win.kinweaveDesktop.applyOtaUpdate();
      return;
    }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('kinweave-shell')).map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update()));
      }
    } finally {
      window.location.reload();
    }
  }, []);

  // Listen for native Android OTA status events
  useEffect(() => {
    const onOtaStatus = (ev: Event) => {
      const detail = (ev as CustomEvent<{ status?: string; buildId?: string; message?: string }>).detail;
      if (detail?.status === 'ready' && detail.buildId && detail.buildId !== CURRENT_BUILD_ID) {
        setAvailableUpdate({
          version: '1.1.0',
          buildId: detail.buildId,
          notes: detail.message || 'New KinWeave OTA update verified and ready — tap Update Now.',
        });
      }
    };
    window.addEventListener('kinweave-ota-status', onOtaStatus);
    return () => window.removeEventListener('kinweave-ota-status', onOtaStatus);
  }, []);

  // Live cross-platform sync stream (SSE) + app focus/visibility auto-refresh
  useEffect(() => {
    void checkForAppUpdate();
    const tid = activeTree?.id;
    if (!tid || !user || !isOnline || isStandaloneNativeClient()) {
      setLiveSyncConnected(false);
      return;
    }

    const token = getMemoryAuthToken();
    const streamPath = token
      ? `/api/trees/${tid}/sync/stream?token=${encodeURIComponent(token)}`
      : `/api/trees/${tid}/sync/stream`;

    let es: EventSource | null = null;
    try {
      es = new EventSource(resolveApiUrl(streamPath), { withCredentials: true });
      es.addEventListener('connected', () => setLiveSyncConnected(true));
      es.addEventListener('tree_updated', () => {
        void refreshTreeData(tid);
      });
      es.addEventListener('app_update', (evt) => {
        try {
          const data = JSON.parse((evt as MessageEvent).data) as { version: string; buildId: string; notes: string };
          setAvailableUpdate(data);
        } catch {
          void checkForAppUpdate();
        }
      });
      es.onerror = () => setLiveSyncConnected(false);
    } catch {
      setLiveSyncConnected(false);
    }

    const handleResume = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void syncNow();
        void refreshTreeData(tid);
        void checkForAppUpdate();
      }
    };
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      es?.close();
      setLiveSyncConnected(false);
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [activeTree?.id, user, isOnline, refreshTreeData, syncNow, checkForAppUpdate]);

  const downloadAllForOffline = async (): Promise<{ cachedMediaCount: number }> => {
    const tid = activeTree?.id;
    if (!tid) return { cachedMediaCount: 0 };
    await refreshTreeData(tid);
    let cachedMediaCount = 0;
    if ('caches' in window) {
      const cache = await caches.open('kinweave-media-v1');
      const token = getMemoryAuthToken();
      for (const m of media) {
        try {
          const url = resolveApiUrl(`/api/trees/${tid}/media/${m.id}/content`);
          const resp = await fetch(url, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (resp.ok) {
            await cache.put(url, resp.clone());
            cachedMediaCount += 1;
          }
        } catch {
          // skip individual media error when offline
        }
      }
    }
    return { cachedMediaCount };
  };

  const pushUndo = (item: UndoItem) => setLastUndo(item);
  const runUndo = async () => {
    if (!lastUndo) return;
    const fn = lastUndo.undo;
    setLastUndo(null);
    await fn();
    await refreshTreeData();
  };

  return (
    <TreeContext.Provider
      value={{
        trees,
        activeTree,
        selectTree,
        refreshTrees,
        refreshTreeData,
        people,
        relationships,
        events,
        stories,
        sources,
        customFields,
        media,
        contributions,
        auditEvents,
        quests,
        loading,
        isOnline,
        liveSyncConnected,
        lastSyncedAt,
        availableUpdate,
        checkForAppUpdate,
        applyAppUpdate,
        syncState,
        pendingOps,
        conflicts,
        queueOfflinePersonUpdate,
        syncNow,
        downloadAllForOffline,
        resolveConflict,
        lastUndo,
        pushUndo,
        runUndo,
      }}
    >
      {children}
    </TreeContext.Provider>
  );
}

export function useTree() {
  const ctx = useContext(TreeContext);
  if (!ctx) throw new Error('useTree must be used inside TreeProvider');
  return ctx;
}
