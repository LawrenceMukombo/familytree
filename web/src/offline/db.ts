import type { SyncConflict, SyncOperation } from '@shared/types';

const DB_NAME = 'kinweave_offline_v1';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback when storage quota is unavailable
  }
}

export async function getPendingOps(treeId: string): Promise<SyncOperation[]> {
  return (await idbGet<SyncOperation[]>(`pendingOps:${treeId}`)) || [];
}

export async function savePendingOps(treeId: string, ops: SyncOperation[]): Promise<void> {
  await idbSet(`pendingOps:${treeId}`, ops);
}

export async function getStoredConflicts(treeId: string): Promise<SyncConflict[]> {
  return (await idbGet<SyncConflict[]>(`conflicts:${treeId}`)) || [];
}

export async function saveStoredConflicts(treeId: string, conflicts: SyncConflict[]): Promise<void> {
  await idbSet(`conflicts:${treeId}`, conflicts);
}

export async function getPersonalLayout(treeId: string): Promise<Record<string, { x: number; y: number }>> {
  return (await idbGet<Record<string, { x: number; y: number }>>(`layout:${treeId}`)) || {};
}

export async function savePersonalLayout(
  treeId: string,
  layout: Record<string, { x: number; y: number }>
): Promise<void> {
  await idbSet(`layout:${treeId}`, layout);
}

export async function listCachedTreeSnapshots(): Promise<
  Array<{ treeId: string; people: unknown[]; relationships: unknown[]; stories: unknown[]; sources: unknown[] }>
> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const store = tx.objectStore('kv');
      const req = store.openCursor();
      const found: Array<{
        treeId: string;
        people: unknown[];
        relationships: unknown[];
        stories: unknown[];
        sources: unknown[];
      }> = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(found);
          return;
        }
        const key = String(cursor.key);
        if (key.startsWith('treeSnapshot:') && cursor.value && typeof cursor.value === 'object') {
          const val = cursor.value as Record<string, unknown>;
          const people = Array.isArray(val.people) ? val.people : [];
          if (people.length > 0) {
            found.push({
              treeId: key.slice('treeSnapshot:'.length),
              people,
              relationships: Array.isArray(val.relationships) ? val.relationships : [],
              stories: Array.isArray(val.stories) ? val.stories : [],
              sources: Array.isArray(val.sources) ? val.sources : [],
            });
          }
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}
