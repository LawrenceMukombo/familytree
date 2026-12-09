import type { Response } from 'express';

// Lightweight in-memory Server-Sent Events (SSE) broadcaster for real-time cross-device sync.
// Broadcasts ONLY { treeId, updatedAt } — never personal data or genealogy content.
const subscribers = new Map<string, Set<Response>>();

export function subscribeTreeSync(treeId: string, res: Response): () => void {
  let set = subscribers.get(treeId);
  if (!set) {
    set = new Set();
    subscribers.set(treeId, set);
  }
  set.add(res);

  return () => {
    const cur = subscribers.get(treeId);
    if (!cur) return;
    cur.delete(res);
    if (cur.size === 0) subscribers.delete(treeId);
  };
}

export function broadcastTreeChange(treeId: string, reason = 'updated'): void {
  const set = subscribers.get(treeId);
  if (!set || set.size === 0) return;
  const payload = JSON.stringify({ treeId, reason, updatedAt: new Date().toISOString() });
  for (const res of set) {
    try {
      res.write(`event: tree_updated\ndata: ${payload}\n\n`);
    } catch {
      set.delete(res);
    }
  }
}

export function broadcastAppUpdate(info: { version: string; buildId: string; notes: string }): number {
  let notified = 0;
  const payload = JSON.stringify({ ...info, pushedAt: new Date().toISOString() });
  for (const set of subscribers.values()) {
    for (const res of set) {
      try {
        res.write(`event: app_update\ndata: ${payload}\n\n`);
        notified += 1;
      } catch {
        set.delete(res);
      }
    }
  }
  return notified;
}
