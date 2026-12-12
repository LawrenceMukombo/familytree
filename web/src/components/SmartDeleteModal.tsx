import React, { useMemo, useState } from 'react';
import type { Person, Relationship } from '@shared/types';
import { computeGenealogyLayout } from '@shared/treeLayout';
import { PARENT_LIKE_TYPES } from '@shared/validation';
import { apiRequest } from '../api/client.ts';

type DeleteMode = 'person' | 'family' | 'generation';

export function SmartDeleteModal({
  treeId,
  treeName,
  people,
  relationships,
  initialPersonId,
  onCompleted,
  onClose,
}: {
  treeId: string;
  treeName: string;
  people: Person[];
  relationships: Relationship[];
  initialPersonId?: string | null;
  onCompleted: (message: string) => Promise<void>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<DeleteMode>('person');
  const [selectedPersonId, setSelectedPersonId] = useState<string>(initialPersonId || people[0]?.id || '');
  const [includePartners, setIncludePartners] = useState(true);
  const [selectedGen, setSelectedGen] = useState<number>(1);
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const sortedPeople = useMemo(
    () => [...people].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [people]
  );

  const layout = useMemo(
    () =>
      computeGenealogyLayout({
        people,
        relationships,
        collapsedIds: new Set(),
        layoutMode: 'top_down',
      }),
    [people, relationships]
  );

  // Map 1-based generations to people
  const generationGroups = useMemo(() => {
    const groups = new Map<number, Person[]>();
    for (const p of people) {
      const node = layout.nodes[p.id];
      const gen = (node?.generation ?? 0) + 1;
      const list = groups.get(gen) || [];
      list.push(p);
      groups.set(gen, list);
    }
    return Array.from(groups.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([gen, list]) => ({ gen, people: list.sort((a, b) => a.displayName.localeCompare(b.displayName)) }));
  }, [people, layout.nodes]);

  // Compute target people to remove based on active mode
  const targetInfo = useMemo(() => {
    if (mode === 'person') {
      const p = people.find((x) => x.id === selectedPersonId);
      if (!p) return { targets: [] as Person[], scopeLabel: 'Selected Person', relCount: 0, descendantCount: 0 };
      const relCount = relationships.filter((r) => r.personAId === p.id || r.personBId === p.id).length;
      const descendantCount = layout.nodes[p.id]?.descendantCount || 0;
      return { targets: [p], scopeLabel: p.displayName, relCount, descendantCount };
    }

    if (mode === 'family') {
      const root = people.find((x) => x.id === selectedPersonId);
      if (!root) return { targets: [] as Person[], scopeLabel: 'Family Branch', relCount: 0, descendantCount: 0 };

      const childrenOf = new Map<string, string[]>();
      const partnersOf = new Map<string, string[]>();
      for (const r of relationships) {
        if (PARENT_LIKE_TYPES.includes(r.type)) {
          childrenOf.set(r.personAId, [...(childrenOf.get(r.personAId) || []), r.personBId]);
        } else if (r.type === 'partner' || r.type === 'spouse') {
          partnersOf.set(r.personAId, [...(partnersOf.get(r.personAId) || []), r.personBId]);
          partnersOf.set(r.personBId, [...(partnersOf.get(r.personBId) || []), r.personAId]);
        }
      }

      const collected = new Set<string>([root.id]);
      const queue = [root.id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (includePartners) {
          for (const pr of partnersOf.get(cur) || []) {
            if (!collected.has(pr)) {
              collected.add(pr);
            }
          }
        }
        for (const ch of childrenOf.get(cur) || []) {
          if (!collected.has(ch)) {
            collected.add(ch);
            queue.push(ch);
          }
        }
      }

      const targets = people.filter((p) => collected.has(p.id));
      const relCount = relationships.filter((r) => collected.has(r.personAId) || collected.has(r.personBId)).length;
      return {
        targets,
        scopeLabel: `${root.displayName}'s Family Branch`,
        relCount,
        descendantCount: Math.max(0, targets.length - 1),
      };
    }

    // Generation mode
    const group = generationGroups.find((g) => g.gen === selectedGen) || generationGroups[0];
    const targets = group ? group.people : [];
    const targetSet = new Set(targets.map((t) => t.id));
    const relCount = relationships.filter((r) => targetSet.has(r.personAId) || targetSet.has(r.personBId)).length;
    return {
      targets,
      scopeLabel: `Generation ${group?.gen ?? selectedGen}`,
      relCount,
      descendantCount: 0,
    };
  }, [mode, selectedPersonId, includePartners, selectedGen, people, relationships, layout.nodes, generationGroups]);

  const handleConfirmDelete = async () => {
    if (targetInfo.targets.length === 0) return;
    const confirmed = window.confirm(
      `Remove ${targetInfo.targets.length} ${targetInfo.targets.length === 1 ? 'person' : 'people'} (${targetInfo.scopeLabel}) from "${treeName}"?\n\nAn automatic safety backup will be saved first so you can restore anytime from Settings & Access.`
    );
    if (!confirmed) return;

    setDeleting(true);
    setErr(null);
    try {
      const res = await apiRequest(`/api/trees/${treeId}/people/bulk-delete`, {
        method: 'POST',
        body: {
          personIds: targetInfo.targets.map((t) => t.id),
          scopeLabel: targetInfo.scopeLabel,
        },
      });
      if (res.success) {
        await onCompleted(res.message);
      } else {
        setErr(res.message || 'Unable to remove selected people.');
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="smart-delete-title">
      <div className="modal-panel" style={{ maxWidth: 640 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h2 id="smart-delete-title" style={{ margin: 0, color: 'var(--danger)' }}>
            Smart Remove: Person, Family Branch, or Generation
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
        <p className="help-text" style={{ marginTop: 6 }}>
          Safe soft-delete: An <strong>automatic backup snapshot</strong> is saved before any removal so you can 1-click restore from <strong>Settings &amp; Access</strong> anytime.
        </p>

        {err && <div className="banner banner-error" role="alert">{err}</div>}

        {/* Mode selector tabs */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'person' ? 'btn-primary' : ''}`}
            onClick={() => setMode('person')}
          >
            1. Single Person
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'family' ? 'btn-primary' : ''}`}
            onClick={() => setMode('family')}
          >
            2. Family / Branch
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'generation' ? 'btn-primary' : ''}`}
            onClick={() => setMode('generation')}
          >
            3. Entire Generation
          </button>
        </div>

        {(mode === 'person' || mode === 'family') && (
          <div className="field-group">
            <label htmlFor="sd-person">
              {mode === 'person' ? 'Choose person to remove' : 'Choose head of family / branch root'}
            </label>
            <select
              id="sd-person"
              className="select"
              value={selectedPersonId}
              onChange={(e) => setSelectedPersonId(e.target.value)}
            >
              {sortedPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName} (Gen {(layout.nodes[p.id]?.generation ?? 0) + 1})
                </option>
              ))}
            </select>
          </div>
        )}

        {mode === 'family' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <input
              type="checkbox"
              checked={includePartners}
              onChange={(e) => setIncludePartners(e.target.checked)}
            />
            Also include spouses / partners within this family branch
          </label>
        )}

        {mode === 'generation' && (
          <div className="field-group">
            <label htmlFor="sd-gen">Choose generation level to remove</label>
            <select
              id="sd-gen"
              className="select"
              value={selectedGen}
              onChange={(e) => setSelectedGen(Number(e.target.value))}
            >
              {generationGroups.map((g) => (
                <option key={g.gen} value={g.gen}>
                  Generation {g.gen} ({g.people.length} {g.people.length === 1 ? 'person' : 'people'})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Live Impact Preview */}
        <div className="card" style={{ background: '#fff1f2', borderColor: '#dc2626', marginBottom: 14 }}>
          <strong style={{ color: '#991b1b', display: 'block', marginBottom: 4 }}>
            Impact Preview: {targetInfo.targets.length} {targetInfo.targets.length === 1 ? 'person' : 'people'} &amp; {targetInfo.relCount} relationship(s)
          </strong>
          {mode === 'person' && targetInfo.descendantCount > 0 && (
            <p className="help-text" style={{ color: '#991b1b', margin: '4px 0 8px 0' }}>
              Note: This person has <strong>{targetInfo.descendantCount} descendant(s)</strong>. Removing only this person keeps their descendants in the tree — or switch to <strong>&ldquo;2. Family / Branch&rdquo;</strong> above to remove their entire family line.
            </p>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', maxHeight: 140, overflowY: 'auto' }}>
            {targetInfo.targets.map((t) => (
              <span
                key={t.id}
                className="badge"
                style={{ background: '#fee2e2', color: '#991b1b', borderColor: '#dc2626' }}
              >
                {t.displayName}
              </span>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={deleting || targetInfo.targets.length === 0}
            onClick={() => void handleConfirmDelete()}
          >
            {deleting
              ? 'Saving Backup & Removing…'
              : `Remove ${targetInfo.targets.length} ${targetInfo.targets.length === 1 ? 'Person' : 'People'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
