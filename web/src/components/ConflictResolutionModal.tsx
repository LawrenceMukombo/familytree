import React, { useState } from 'react';
import type { SyncConflict } from '@shared/types';

export function ConflictResolutionModal({
  conflict,
  onResolve,
  onClose,
}: {
  conflict: SyncConflict;
  onResolve: (merged: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, 'local' | 'server' | 'both'>>(() => {
    const init: Record<string, 'local' | 'server' | 'both'> = {};
    for (const d of conflict.fieldDiffs) init[d.field] = 'local';
    return init;
  });
  const [saving, setSaving] = useState(false);

  const handleApply = async () => {
    setSaving(true);
    try {
      const merged: Record<string, unknown> = { ...conflict.serverRecord };
      for (const d of conflict.fieldDiffs) {
        const pick = choices[d.field] || 'server';
        if (pick === 'local') {
          merged[d.field] = d.localValue;
        } else if (pick === 'both') {
          merged[d.field] = `${String(d.serverValue || '')}\n---\n${String(d.localValue || '')}`.trim();
        }
      }
      await onResolve(merged);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
      <div className="modal-panel">
        <h2 id="conflict-title" style={{ marginTop: 0 }}>Resolve Synchronization Conflict</h2>
        <div className="banner banner-error">
          <strong>{conflict.serverUpdatedBy}</strong> edited this record on{' '}
          {new Date(conflict.serverUpdatedAt).toLocaleString()} while you were offline. Choose what to keep for each field so nothing is silently overwritten.
        </div>

        {conflict.fieldDiffs.map((diff) => (
          <div key={diff.field} className="card" style={{ marginBottom: 10 }}>
            <strong style={{ textTransform: 'capitalize' }}>{diff.field}</strong>
            <div className="grid-2" style={{ marginTop: 8 }}>
              <div style={{ padding: 8, background: 'var(--primary-soft)', borderRadius: 6 }}>
                <div className="help-text">Your offline edit</div>
                <div>{String(diff.localValue ?? '(empty)')}</div>
              </div>
              <div style={{ padding: 8, background: 'var(--surface-alt)', borderRadius: 6 }}>
                <div className="help-text">Server version ({conflict.serverUpdatedBy})</div>
                <div>{String(diff.serverValue ?? '(empty)')}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
              <label>
                <input
                  type="radio"
                  name={`c-${diff.field}`}
                  checked={choices[diff.field] === 'local'}
                  onChange={() => setChoices((c) => ({ ...c, [diff.field]: 'local' }))}
                />{' '}
                Keep mine
              </label>
              <label>
                <input
                  type="radio"
                  name={`c-${diff.field}`}
                  checked={choices[diff.field] === 'server'}
                  onChange={() => setChoices((c) => ({ ...c, [diff.field]: 'server' }))}
                />{' '}
                Keep theirs
              </label>
              {diff.field === 'notes' && (
                <label>
                  <input
                    type="radio"
                    name={`c-${diff.field}`}
                    checked={choices[diff.field] === 'both'}
                    onChange={() => setChoices((c) => ({ ...c, [diff.field]: 'both' }))}
                  />{' '}
                  Retain both notes
                </label>
              )}
            </div>
          </div>
        ))}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Review Later</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleApply()}>
            {saving ? 'Saving…' : 'Save Resolution'}
          </button>
        </div>
      </div>
    </div>
  );
}
