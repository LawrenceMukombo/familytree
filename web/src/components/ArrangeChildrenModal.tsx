import React, { useState } from 'react';
import type { Person } from '@shared/types';
import { extractYear, formatUncertainDate } from '@shared/validation';
import { compareByBirthOrder } from '@shared/treeLayout';
import { apiRequest } from '../api/client.ts';
import { getPersonalLayout, savePersonalLayout } from '../offline/db.ts';

export function ArrangeChildrenModal({
  treeId,
  parentPerson,
  childrenList,
  onSaved,
  onClose,
}: {
  treeId: string;
  parentPerson: Person;
  childrenList: Person[];
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [ordered, setOrdered] = useState<Person[]>(() => [...childrenList].sort(compareByBirthOrder));
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const moveItem = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= ordered.length || to >= ordered.length) return;
    setOrdered((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const sortByDates = () => {
    setOrdered((prev) =>
      [...prev].sort((a, b) => {
        const ya = extractYear(a.birthDate) ?? 999999;
        const yb = extractYear(b.birthDate) ?? 999999;
        if (ya !== yb) return ya - yb;
        const da = a.birthDate?.date || '9999-99-99';
        const db = b.birthDate?.date || '9999-99-99';
        if (da !== db) return da.localeCompare(db);
        return a.displayName.localeCompare(b.displayName);
      })
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const orderedPersonIds = ordered.map((p) => p.id);
      const res = await apiRequest(`/api/trees/${treeId}/people/reorder`, {
        method: 'POST',
        body: { orderedPersonIds },
      });
      if (!res.success) {
        setError(res.message || 'Could not save birth order.');
        return;
      }
      // Clear manual personal layout positions for these siblings so the tree snaps into the saved birth order
      const personal = await getPersonalLayout(treeId);
      let changed = false;
      for (const id of orderedPersonIds) {
        if (id in personal) {
          delete personal[id];
          changed = true;
        }
      }
      if (changed) {
        await savePersonalLayout(treeId, personal);
      }
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="arrange-children-title">
      <div className="modal-panel">
        <h2 id="arrange-children-title" style={{ marginTop: 0 }}>
          Arrange Children of {parentPerson.displayName} in Birth Order
        </h2>
        <p className="help-text">
          Drag and drop rows to arrange from <strong>oldest (#1, left)</strong> to <strong>youngest (right)</strong>, or use the ↑ / ↓ buttons.
        </p>

        {error && <div className="banner banner-error" role="alert">{error}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
          <button type="button" className="btn btn-sm" onClick={sortByDates}>
            Auto-Sort by Birth Date
          </button>
        </div>

        <div role="list" aria-label="Children ordered by birth">
          {ordered.map((child, idx) => (
            <div
              key={child.id}
              role="listitem"
              draggable
              onDragStart={() => setDragIdx(idx)}
              onDragOver={(e) => {
                e.preventDefault();
                setOverIdx(idx);
              }}
              onDragLeave={() => {
                if (overIdx === idx) setOverIdx(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIdx !== null) moveItem(dragIdx, idx);
                setDragIdx(null);
                setOverIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setOverIdx(null);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px 12px',
                marginBottom: 8,
                borderRadius: 8,
                border: overIdx === idx ? '2px dashed var(--accent)' : '1px solid var(--border)',
                background: dragIdx === idx ? 'var(--primary-soft)' : 'var(--surface)',
                cursor: 'grab',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span aria-hidden="true" style={{ fontSize: '1.1rem', color: 'var(--text-muted)' }}>⋮⋮</span>
                <span className="badge badge-primary">#{idx + 1}{idx === 0 ? ' Firstborn' : ''}</span>
                <div>
                  <strong>{child.displayName}</strong>
                  <div className="help-text">b. {formatUncertainDate(child.birthDate)}</div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={idx === 0}
                  aria-label={`Move ${child.displayName} earlier in birth order`}
                  onClick={() => moveItem(idx, idx - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={idx === ordered.length - 1}
                  aria-label={`Move ${child.displayName} later in birth order`}
                  onClick={() => moveItem(idx, idx + 1)}
                >
                  ↓
                </button>
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleSave()}>
            {saving ? 'Saving…' : 'Save Birth Order'}
          </button>
        </div>
      </div>
    </div>
  );
}
