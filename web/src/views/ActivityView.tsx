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
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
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
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Audit &amp; Change History ({auditEvents.length})</h2>
          {auditEvents.length > 0 && (() => {
            const actors = Array.from(new Set(auditEvents.map((e) => e.actorName).filter(Boolean))).sort();
            const filteredAudit = auditEvents.filter((ev) => {
              if (auditActorFilter && ev.actorName !== auditActorFilter) return false;
              if (auditActionFilter && !ev.action.toLowerCase().includes(auditActionFilter)) return false;
              if (auditSearch.trim()) {
                const q = auditSearch.trim().toLowerCase();
                const hay = `${ev.actorName} ${ev.action} ${ev.entityType} ${JSON.stringify(ev.afterState || {})} ${JSON.stringify(ev.metadata || {})}`.toLowerCase();
                if (!hay.includes(q)) return false;
              }
              return true;
            });
            return (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                  <select
                    className="select"
                    style={{ width: 'auto', minHeight: 32 }}
                    aria-label="Filter audit log by member"
                    value={auditActorFilter}
                    onChange={(e) => setAuditActorFilter(e.target.value)}
                  >
                    <option value="">All Members</option>
                    {actors.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                  <select
                    className="select"
                    style={{ width: 'auto', minHeight: 32 }}
                    aria-label="Filter audit log by action"
                    value={auditActionFilter}
                    onChange={(e) => setAuditActionFilter(e.target.value)}
                  >
                    <option value="">All Actions</option>
                    <option value="person.">People</option>
                    <option value="relationship.">Relationships</option>
                    <option value="story.">Stories</option>
                    <option value="media.">Photos / Media</option>
                    <option value="member">Members &amp; Invites</option>
                    <option value="tree.">Tree &amp; Backups</option>
                  </select>
                  <input
                    className="input"
                    style={{ flex: '1 1 150px', minHeight: 32 }}
                    placeholder="Search audit details…"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                  />
                </div>
                {filteredAudit.length === 0 ? (
                  <p className="help-text">No matching audit entries.</p>
                ) : (
                  filteredAudit.slice(0, 60).map((ev) => (
                    <div key={ev.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                        <div>
                          <span className="badge badge-primary" style={{ marginRight: 6 }}>{ev.action}</span>
                          <strong>{ev.actorName}</strong>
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
                      {(ev.beforeState || ev.afterState || (ev.metadata && Object.keys(ev.metadata).length > 0)) && (
                        <details style={{ marginTop: 4, fontSize: '0.78rem' }}>
                          <summary style={{ cursor: 'pointer', color: 'var(--text-muted)' }}>View recorded change details</summary>
                          <pre style={{ overflowX: 'auto', background: 'var(--surface-alt)', padding: 6, borderRadius: 6, margin: '4px 0 0 0' }}>
                            {JSON.stringify({ before: ev.beforeState, after: ev.afterState, metadata: ev.metadata }, null, 2)}
                          </pre>
                        </details>
                      )}
                    </div>
                  ))
                )}
              </>
            );
          })()}
          {auditEvents.length === 0 && <p className="help-text">No recorded events yet.</p>}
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
