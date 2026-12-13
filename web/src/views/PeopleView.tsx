import React, { useMemo, useState } from 'react';
import type { Person } from '@shared/types';
import { compareByBirthOrder, computeGenealogyLayout } from '@shared/treeLayout';
import { findPotentialDuplicates, formatUncertainDate } from '@shared/validation';
import { apiRequest } from '../api/client.ts';
import { useTree } from '../context/TreeContext.tsx';
import { PersonProfileDrawer } from '../components/PersonProfileDrawer.tsx';
import { AddPersonModal } from '../components/AddPersonModal.tsx';

export function PeopleView() {
  const { activeTree, people, relationships, refreshTreeData } = useTree();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'living' | 'deceased' | 'incomplete' | 'duplicates'>('all');
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const duplicateCandidates = useMemo(() => findPotentialDuplicates(people), [people]);
  const duplicatePersonIds = useMemo(
    () => new Set(duplicateCandidates.flatMap((d) => [d.personAId, d.personBId])),
    [duplicateCandidates]
  );

  // Compute generation index so the People Directory always orders eldest generation -> youngest,
  // and within every generation / sibling group strictly by arranged birth order (firstborn at the top ALWAYS)
  const generationByPersonId = useMemo(() => {
    const layout = computeGenealogyLayout({
      people,
      relationships,
      collapsedIds: new Set(),
      layoutMode: 'top_down',
    });
    const map = new Map<string, number>();
    for (const [pid, node] of Object.entries(layout.nodes)) {
      map.set(pid, node.generation);
    }
    return map;
  }, [people, relationships]);

  if (!activeTree) return <div className="card">Select or create a family tree first.</div>;

  const role = activeTree.role || 'viewer';
  const canEdit = role === 'owner' || role === 'admin' || role === 'editor';

  const filtered = people
    .filter((p) => {
      const q = query.trim().toLowerCase();
      const matchesQ =
        !q ||
        p.displayName.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q)) ||
        p.birthPlace.toLowerCase().includes(q) ||
        (p.nrcNumber || '').toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (filter === 'living') return p.lifeStatus === 'living';
      if (filter === 'deceased') return p.lifeStatus === 'deceased';
      if (filter === 'duplicates') return duplicatePersonIds.has(p.id);
      if (filter === 'incomplete') {
        return p.birthDate?.precision === 'not_researched' || !p.birthPlace || !p.notes;
      }
      return true;
    })
    .sort((a, b) => {
      const ga = generationByPersonId.get(a.id) ?? 999;
      const gb = generationByPersonId.get(b.id) ?? 999;
      if (ga !== gb) return ga - gb;
      return compareByBirthOrder(a, b);
    });

  return (
    <div>
      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.3rem' }}>People Directory ({filtered.length})</h1>
            <p className="help-text" style={{ margin: '4px 0 0 0' }}>
              Search by name, alias, or place. Missing dates are clearly marked &ldquo;Not yet researched&rdquo;.
            </p>
          </div>
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
              + Add Person
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ maxWidth: 280 }}
            type="search"
            placeholder="Search names, aliases, places, NRC…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {(['all', 'living', 'deceased', 'incomplete', 'duplicates'] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`btn btn-sm ${filter === f ? 'btn-primary' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f === 'incomplete'
                ? 'Needs Research'
                : f === 'duplicates'
                  ? `Potential Duplicates (${duplicateCandidates.length})`
                  : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {duplicateCandidates.length > 0 && (filter === 'duplicates' || filter === 'all') && (
        <section className="card" style={{ marginBottom: 14, borderColor: 'var(--accent)' }}>
          <h2 style={{ margin: '0 0 8px 0', fontSize: '1.1rem' }}>
            Potential Duplicate Records Detected ({duplicateCandidates.length})
          </h2>
          <p className="help-text" style={{ marginTop: 0 }}>
            Flagged using fuzzy name/alias similarity, birth year proximity, and birthplace matching. Review before archiving any duplicate.
          </p>
          {duplicateCandidates.map((cand) => {
            const pA = people.find((p) => p.id === cand.personAId);
            const pB = people.find((p) => p.id === cand.personBId);
            if (!pA || !pB) return null;
            return (
              <div
                key={`${cand.personAId}-${cand.personBId}`}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 0',
                  borderBottom: '1px solid var(--surface-alt)',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <strong>{pA.displayName}</strong> ↔ <strong>{pB.displayName}</strong>{' '}
                  <span className="badge badge-accent">{cand.score}% match</span>
                  <div className="help-text">{cand.reasons.join(' · ')}</div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" onClick={() => setSelectedPerson(pA)}>
                    Inspect {pA.displayName.split(' ')[0]}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setSelectedPerson(pB)}>
                    Inspect {pB.displayName.split(' ')[0]}
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={async () => {
                        if (!window.confirm(`Archive duplicate record "${pB.displayName}"?`)) return;
                        await apiRequest(`/api/trees/${activeTree.id}/people/${pB.id}`, { method: 'DELETE' });
                        await refreshTreeData();
                      }}
                    >
                      Archive {pB.displayName.split(' ')[0]}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name &amp; Aliases</th>
              <th>Status</th>
              <th>Birth</th>
              <th>Connections</th>
              <th>Privacy</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => {
              const relCount = relationships.filter((r) => r.personAId === p.id || r.personBId === p.id).length;
              return (
                <tr key={p.id}>
                  <td>
                    <strong>{p.displayName}</strong>
                    {p.aliases.length > 0 && <div className="help-text">Also: {p.aliases.join(', ')}</div>}
                  </td>
                  <td><span className="badge">{p.lifeStatus}</span></td>
                  <td>
                    {formatUncertainDate(p.birthDate)}
                    {p.birthPlace && <div className="help-text">{p.birthPlace}</div>}
                  </td>
                  <td>{relCount}</td>
                  <td><span className="badge">{p.visibility.replace(/_/g, ' ')}</span></td>
                  <td>
                    <button type="button" className="btn btn-sm" onClick={() => setSelectedPerson(p)}>
                      Open Profile
                    </button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="help-text">No people match your current filter.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {selectedPerson && (
        <PersonProfileDrawer
          person={people.find((p) => p.id === selectedPerson.id) || selectedPerson}
          role={role}
          onClose={() => setSelectedPerson(null)}
        />
      )}

      {addOpen && (
        <AddPersonModal
          treeId={activeTree.id}
          existingPeople={people}
          onCreated={async () => {
            setAddOpen(false);
            await refreshTreeData();
          }}
          onClose={() => setAddOpen(false)}
        />
      )}
    </div>
  );
}
