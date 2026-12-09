import React, { useState } from 'react';
import type { SyncConflict } from '@shared/types';
import { apiRequest } from '../api/client.ts';
import { useTree } from '../context/TreeContext.tsx';
import { ConflictResolutionModal } from '../components/ConflictResolutionModal.tsx';

export function ActivityView() {
  const {
    activeTree,
    contributions,
    auditEvents,
    pendingOps,
    conflicts,
    isOnline,
    syncNow,
    resolveConflict,
    refreshTreeData,
  } = useTree();

  const [activeConflict, setActiveConflict] = useState<SyncConflict | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  if (!activeTree) return <div className="card">Select or create a family tree first.</div>;
  const role = activeTree.role || 'viewer';
  const canReview = role === 'owner' || role === 'admin' || role === 'editor';

  const handleReview = async (id: string, decision: 'accepted' | 'rejected' | 'clarification_requested') => {
    const res = await apiRequest(`/api/trees/${activeTree.id}/contributions/${id}/review`, {
      method: 'POST',
      body: { decision, reviewNote: reviewNotes[id] || '' },
    });
    setMsg(res.message);
    await refreshTreeData();
  };

  return (
    <div>
      {msg && <div className="banner banner-success" role="status">{msg}</div>}

      {/* Offline Sync Queue & Conflicts */}
      <section className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.25rem' }}>Synchronization &amp; Conflicts</h1>
            <p className="help-text" style={{ margin: '4px 0 0 0' }}>
              Connection: <strong>{isOnline ? 'Online' : 'Offline'}</strong> · Queued local edits: <strong>{pendingOps.length}</strong> · Conflicts: <strong>{conflicts.length}</strong>
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" disabled={!isOnline || pendingOps.length === 0} onClick={() => void syncNow()}>
            Sync Queued Edits Now
          </button>
        </div>

        {conflicts.length > 0 && (
          <div style={{ marginTop: 12 }}>
            {conflicts.map((c) => (
              <div key={c.opId} className="banner banner-error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>
                  Conflict on <strong>{c.entityType}</strong> edited by {c.serverUpdatedBy} ({c.fieldDiffs.length} differing field(s)).
                </span>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setActiveConflict(c)}>
                  Compare &amp; Resolve
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid-2">
        {/* Suggestions / Contributions */}
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Family Suggestions ({contributions.length})</h2>
          {contributions.length === 0 ? (
            <p className="help-text">No suggestions submitted yet. Contributors can propose edits from any person’s profile.</p>
          ) : (
            contributions.map((c) => (
              <div key={c.id} className="card" style={{ marginBottom: 10, background: 'var(--surface-alt)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong>{c.authorName}</strong>
                  <span className="badge">{c.status.replace(/_/g, ' ')}</span>
                </div>
                <p style={{ margin: '6px 0' }}><strong>Rationale:</strong> {c.rationale}</p>
                <pre style={{ fontSize: '0.8rem', overflowX: 'auto', background: 'var(--surface)', padding: 8, borderRadius: 6 }}>
                  {JSON.stringify(c.proposedChange, null, 2)}
                </pre>
                {c.reviewerName && (
                  <div className="help-text">
                    Reviewed by {c.reviewerName} {c.reviewNote ? `— "${c.reviewNote}"` : ''}
                  </div>
                )}
                {canReview && c.status === 'pending' && (
                  <div style={{ marginTop: 8 }}>
                    <input
                      className="input"
                      style={{ marginBottom: 6 }}
                      placeholder="Optional reviewer note…"
                      value={reviewNotes[c.id] || ''}
                      onChange={(e) => setReviewNotes((rn) => ({ ...rn, [c.id]: e.target.value }))}
                    />
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleReview(c.id, 'accepted')}>
                        Accept &amp; Apply
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => void handleReview(c.id, 'clarification_requested')}>
                        Request Clarification
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => void handleReview(c.id, 'rejected')}>
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </section>

        {/* Audit History */}
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Audit &amp; Change History</h2>
          {auditEvents.length === 0 ? (
            <p className="help-text">No recorded events yet.</p>
          ) : (
            auditEvents.slice(0, 30).map((ev) => (
              <div key={ev.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <div>
                  <strong>{ev.action}</strong> <span className="help-text">by {ev.actorName}</span>
                  <div className="help-text">{ev.entityType} · {new Date(ev.createdAt).toLocaleString()}</div>
                </div>
                {role === 'owner' && ev.entityType === 'person' && ev.beforeState && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const res = await apiRequest(`/api/trees/${activeTree.id}/audit/${ev.id}/revert`, { method: 'POST' });
                      setMsg(res.message);
                      await refreshTreeData();
                    }}
                  >
                    Revert
                  </button>
                )}
              </div>
            ))
          )}
        </section>
      </div>

      {activeConflict && (
        <ConflictResolutionModal
          conflict={activeConflict}
          onResolve={async (merged) => {
            await resolveConflict(activeConflict, merged);
            setActiveConflict(null);
            setMsg('Conflict resolved transparently.');
          }}
          onClose={() => setActiveConflict(null)}
        />
      )}
    </div>
  );
}
