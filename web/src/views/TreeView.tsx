import React, { useEffect, useState } from 'react';
import type { Person, Relationship, RelationshipStatus, RelationshipType } from '@shared/types';
import { PARENT_LIKE_TYPES, relationshipLabel, VALID_RELATIONSHIP_TYPES } from '@shared/validation';
import { apiRequest } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTree } from '../context/TreeContext.tsx';
import { listCachedTreeSnapshots } from '../offline/db.ts';
import { TreeCanvas } from '../components/TreeCanvas.tsx';
import { AddPersonModal } from '../components/AddPersonModal.tsx';
import { RelationshipConfirmModal } from '../components/RelationshipConfirmModal.tsx';
import { PersonProfileDrawer } from '../components/PersonProfileDrawer.tsx';
import { ArrangeChildrenModal } from '../components/ArrangeChildrenModal.tsx';
import { PrintTreeModal } from '../components/PrintTreeModal.tsx';
import { SmartDeleteModal } from '../components/SmartDeleteModal.tsx';
import type { TreeLayoutMode } from '@shared/treeLayout';

export function TreeView({ onOpenNewTree }: { onOpenNewTree: () => void }) {
  const { user } = useAuth();
  const { activeTree, people, relationships, refreshTrees, selectTree, refreshTreeData, pushUndo } = useTree();
  const [searchQuery, setSearchQuery] = useState('');
  const [focusPersonId, setFocusPersonId] = useState<string | null>(null);
  const [maxGenerations, setMaxGenerations] = useState<number>(0);
  const [profilePerson, setProfilePerson] = useState<Person | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addRelativeTarget, setAddRelativeTarget] = useState<Person | null>(null);
  const [proposedRel, setProposedRel] = useState<{ source: Person; target: Person } | null>(null);
  const [editingRel, setEditingRel] = useState<Relationship | null>(null);
  const [editRelType, setEditRelType] = useState<RelationshipType>('biological_parent');
  const [editRelStatus, setEditRelStatus] = useState<RelationshipStatus>('active');
  const [editTreeOpen, setEditTreeOpen] = useState(false);
  const [editTreeName, setEditTreeName] = useState('');
  const [editTreeDesc, setEditTreeDesc] = useState('');
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [branchMode, setBranchMode] = useState<'person' | 'generation'>('person');
  const [branchRootPersonId, setBranchRootPersonId] = useState('');
  const [branchStartGen, setBranchStartGen] = useState(2);
  const [branchName, setBranchName] = useState('');
  const [branchIncludePartners, setBranchIncludePartners] = useState(true);
  const [branchMaxDown, setBranchMaxDown] = useState(0);
  const [branchSaving, setBranchSaving] = useState(false);
  const [arrangeParent, setArrangeParent] = useState<Person | null>(null);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [smartDeleteOpen, setSmartDeleteOpen] = useState(false);
  const [hiddenGenerations, setHiddenGenerations] = useState<Set<number>>(new Set());
  const [collapsedBranchIds, setCollapsedBranchIds] = useState<Set<string>>(new Set());
  const toggleGeneration = (genIdx: number) => {
    setHiddenGenerations((prev) => {
      const next = new Set(prev);
      if (next.has(genIdx)) next.delete(genIdx);
      else next.add(genIdx);
      return next;
    });
  };
  useEffect(() => {
    setHiddenGenerations(new Set());
  }, [activeTree?.id]);
  const [toolsCollapsed, setToolsCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem('kw_tree_tools_collapsed');
    if (saved !== null) return saved === 'true';
    return typeof window !== 'undefined' && window.innerWidth <= 860;
  });
  const toggleTools = () => {
    setToolsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('kw_tree_tools_collapsed', next ? 'true' : 'false');
      return next;
    });
  };
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinPreview, setJoinPreview] = useState<{ treeName: string; role: string } | null>(null);
  const [joinStatus, setJoinStatus] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [cachedSnapshots, setCachedSnapshots] = useState<
    Array<{ treeId: string; people: Person[]; relationships: Relationship[] }>
  >([]);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    if (!activeTree) {
      void listCachedTreeSnapshots().then((snaps) => {
        setCachedSnapshots(
          snaps.map((s) => ({
            treeId: s.treeId,
            people: s.people as Person[],
            relationships: s.relationships as Relationship[],
          }))
        );
      });
    }
  }, [activeTree]);

  const recoverSnapshot = async (snap: { treeId: string; people: Person[]; relationships: Relationship[] }) => {
    setRecovering(true);
    try {
      const createRes = await apiRequest<{ tree: { id: string } }>('/api/trees', {
        method: 'POST',
        body: { name: 'Recovered Family Tree (Kapula)', description: 'Restored from local browser offline cache' },
      });
      if (!createRes.success || !createRes.data?.tree?.id) return;
      const newTreeId = createRes.data.tree.id;

      const idMap = new Map<string, string>();
      for (const p of snap.people) {
        const res = await apiRequest<{ person: Person }>(`/api/trees/${newTreeId}/people`, {
          method: 'POST',
          body: {
            displayName: p.displayName,
            givenName: p.givenName,
            middleName: p.middleName || '',
            otherNames: p.otherNames || '',
            familyName: p.familyName || '',
            aliases: p.aliases || [],
            sexGender: p.sexGender || '',
            lifeStatus: p.lifeStatus || 'living',
            birthDate: p.birthDate || { precision: 'not_researched' },
            birthPlace: p.birthPlace || '',
            deathDate: p.deathDate || { precision: 'not_applicable' },
            deathPlace: p.deathPlace || '',
            notes: p.notes || '',
            visibility: p.visibility || 'tree_members',
          },
        });
        if (res.success && res.data?.person?.id) {
          idMap.set(p.id, res.data.person.id);
        }
      }

      for (const r of snap.relationships) {
        const a = idMap.get(r.personAId);
        const b = idMap.get(r.personBId);
        if (a && b) {
          await apiRequest(`/api/trees/${newTreeId}/relationships`, {
            method: 'POST',
            body: {
              personAId: a,
              personBId: b,
              type: r.type,
              status: r.status,
              confidence: r.confidence,
              notes: r.notes || '',
            },
          });
        }
      }

      await refreshTrees();
      selectTree(newTreeId);
      await refreshTreeData(newTreeId);
    } finally {
      setRecovering(false);
    }
  };

  if (!activeTree) {
    return (
      <section className="card" style={{ maxWidth: 620, margin: '40px auto' }}>
        <h1 style={{ marginTop: 0 }}>Start your private family tree</h1>
        <p>
          Create a private tree in under a minute, add a starting person, and invite relatives when you are ready.
          Everything you add stays private to your tree members by default.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-primary" onClick={onOpenNewTree}>
            + Create My First Family Tree
          </button>
          <label className="btn" style={{ cursor: 'pointer' }}>
            Import KinWeave JSON File
            <input
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setRecovering(true);
                try {
                  const text = await file.text();
                  const parsed = JSON.parse(text);
                  const res = await apiRequest<{ treeId: string }>('/api/trees/import/json', {
                    method: 'POST',
                    body: { exportData: parsed },
                  });
                  if (res.success && res.data?.treeId) {
                    setBanner(res.message);
                    await refreshTrees();
                    selectTree(res.data.treeId);
                    await refreshTreeData(res.data.treeId);
                  } else {
                    setBanner(res.message || 'Import failed.');
                  }
                } catch {
                  setBanner('Invalid JSON file selected.');
                } finally {
                  setRecovering(false);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>

        {/* Join an Existing Family Tree via Invite Code or Link (great for WhatsApp & Android APK!) */}
        <div className="card" style={{ marginTop: 18, background: 'var(--surface-alt)' }}>
          <strong style={{ display: 'block', marginBottom: 4 }}>Have an Invite Code or Link from a Relative?</strong>
          <p className="help-text" style={{ margin: '0 0 10px 0' }}>
            Paste your 8-character Join Code (e.g. <code>KW-7H4M-9P2X</code>) or invite link from WhatsApp/email to join their private family tree immediately.
          </p>
          {joinStatus && <div className="banner" role="status">{joinStatus}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: '1 1 220px' }}
              value={joinCodeInput}
              onChange={(e) => {
                setJoinCodeInput(e.target.value);
                setJoinPreview(null);
              }}
              placeholder="Paste Join Code (KW-XXXX-XXXX) or invite link…"
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const raw = joinCodeInput.trim();
                if (!raw) return;
                setJoinStatus(null);
                const res = await apiRequest<{ treeName: string; role: string }>(
                  `/api/trees/invitations/preview/${encodeURIComponent(raw)}`
                );
                if (res.success && res.data) {
                  setJoinPreview(res.data);
                } else {
                  setJoinStatus(res.message);
                }
              }}
            >
              Preview
            </button>
          </div>
          {joinPreview && (
            <div className="banner banner-success" style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>
                Join <strong>{joinPreview.treeName}</strong> with permanent <strong>{joinPreview.role}</strong> access?
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  const res = await apiRequest<{ treeId: string }>(
                    `/api/trees/invitations/accept/${encodeURIComponent(joinCodeInput.trim())}`,
                    { method: 'POST' }
                  );
                  if (res.success && res.data?.treeId) {
                    setJoinCodeInput('');
                    setJoinPreview(null);
                    await refreshTrees();
                    selectTree(res.data.treeId);
                    await refreshTreeData(res.data.treeId);
                  } else {
                    setJoinStatus(res.message);
                  }
                }}
              >
                Accept &amp; Join Tree
              </button>
            </div>
          )}
        </div>

        {cachedSnapshots.length > 0 && (
          <div className="card" style={{ marginTop: 18, background: 'var(--primary-soft)' }}>
            <strong>Offline Browser Cache Found</strong>
            <p className="help-text" style={{ margin: '6px 0 10px 0' }}>
              We found previously cached family tree data stored on this browser. Click below to restore those people and relationships into your account:
            </p>
            {cachedSnapshots.map((snap) => (
              <div key={snap.treeId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <span>
                  <strong>{snap.people.length} people</strong>, {snap.relationships.length} relationship(s) (
                  {snap.people.slice(0, 3).map((p) => p.displayName).join(', ')}
                  {snap.people.length > 3 ? '…' : ''})
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={recovering}
                  onClick={() => void recoverSnapshot(snap)}
                >
                  {recovering ? 'Restoring…' : 'Restore to My Account'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  const role = activeTree.role || 'viewer';
  const canEdit = role === 'owner' || role === 'admin' || role === 'editor';

  if (people.length === 0) {
    return (
      <section className="card" style={{ maxWidth: 640, margin: '32px auto' }}>
        <h1 style={{ marginTop: 0 }}>Welcome to {activeTree.name}</h1>
        <p>
          Your tree is private and ready. Start by adding yourself or an elder relative — you can enter approximate
          years or leave unknown dates as &ldquo;Not yet researched&rdquo;.
        </p>
        {canEdit && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setAddRelativeTarget(null);
              setAddModalOpen(true);
            }}
          >
            + Add Starting Person
          </button>
        )}
        {addModalOpen && (
          <AddPersonModal
            treeId={activeTree.id}
            existingPeople={people}
            onCreated={async () => {
              setAddModalOpen(false);
              await refreshTreeData();
            }}
            onClose={() => setAddModalOpen(false)}
          />
        )}
      </section>
    );
  }

  return (
    <div className="tree-workspace">
      {banner && (
        <div className="banner banner-success" role="status">
          {banner}
        </div>
      )}

      <div className="tree-toolbar" style={toolsCollapsed ? { padding: '6px 10px' } : undefined}>
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={!toolsCollapsed}
          title={toolsCollapsed ? 'Expand tree tools bar' : 'Collapse tree tools bar to view more of the tree'}
          onClick={toggleTools}
        >
          {toolsCollapsed ? '▸ Show Tree Tools' : '▾ Hide Tools'}
        </button>

        {!toolsCollapsed && (
          <>
            <input
              className="input"
              style={{ maxWidth: 240 }}
              type="search"
              aria-label="Search people in tree"
              placeholder="Search name or alias…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

        <select
          className="select"
          style={{ maxWidth: 210 }}
          aria-label="Focus person"
          value={focusPersonId || ''}
          onChange={(e) => setFocusPersonId(e.target.value || null)}
        >
          <option value="">All branches ({people.length})</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              Focus: {p.displayName}
            </option>
          ))}
        </select>

        {focusPersonId && (
          <select
            className="select"
            style={{ maxWidth: 165 }}
            aria-label="Generation depth"
            value={maxGenerations}
            onChange={(e) => setMaxGenerations(Number(e.target.value))}
          >
            <option value={0}>All generations</option>
            <option value={1}>± 1 generation</option>
            <option value={2}>± 2 generations</option>
            <option value={3}>± 3 generations</option>
          </select>
        )}

        {canEdit && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setAddRelativeTarget(null);
                setAddModalOpen(true);
              }}
            >
              + Add Person
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setBranchRootPersonId(focusPersonId || people[0]?.id || '');
                setBranchName(`${activeTree.name} — Branch`);
                setBranchModalOpen(true);
              }}
            >
              Generate Tree from Generation
            </button>
          </>
        )}

        {role === 'owner' && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setEditTreeName(activeTree.name);
              setEditTreeDesc(activeTree.description || '');
              setEditTreeOpen(true);
            }}
          >
            Rename / Edit Tree
          </button>
        )}

        <button
          type="button"
          className="btn"
          title="Print or export high-resolution vector poster up to A0 paper size"
          onClick={() => setPrintModalOpen(true)}
        >
          Print / A0 Poster
        </button>

        {(role === 'owner' || role === 'admin') && people.length > 0 && (
          <button
            type="button"
            className="btn btn-danger"
            title="Safely remove a person, family branch, or entire generation (auto-backup saved first)"
            onClick={() => setSmartDeleteOpen(true)}
          >
            Smart Remove
          </button>
        )}

            <span className="help-text" style={{ marginLeft: 'auto' }}>
              Tip: Drag a card onto another to propose a relationship, or use &ldquo;Connect&rdquo; for keyboard/touch.
            </span>
          </>
        )}
      </div>

      <TreeCanvas
        treeId={activeTree.id}
        people={people}
        relationships={relationships}
        sharedLayout={activeTree.settings?.sharedLayoutPositions}
        canEdit={canEdit}
        searchQuery={searchQuery}
        focusPersonId={focusPersonId}
        maxGenerations={maxGenerations}
        hiddenGenerations={hiddenGenerations}
        onToggleGeneration={toggleGeneration}
        onShowAllGenerations={() => setHiddenGenerations(new Set())}
        onCollapsedChange={setCollapsedBranchIds}
        onSelectPerson={() => {}}
        onOpenProfile={(p) => setProfilePerson(p)}
        onProposeRelationship={(source, target) => {
          setProposedRel({ source, target });
        }}
        onClickConnector={(rel) => {
          setEditingRel(rel);
          setEditRelType(rel.type);
          setEditRelStatus(rel.status);
        }}
        onArrangeChildren={(parent) => setArrangeParent(parent)}
        onAddRelative={(p) => {
          setAddRelativeTarget(p);
          setAddModalOpen(true);
        }}
        onSaveSharedLayout={
          role === 'owner'
            ? async (positions) => {
                const res = await apiRequest(`/api/trees/${activeTree.id}`, {
                  method: 'PATCH',
                  body: { settings: { sharedLayoutPositions: positions } },
                });
                if (res.success) setBanner('Shared tree layout saved for all members (relationship facts unchanged).');
              }
            : undefined
        }
      />

      {addModalOpen && (
        <AddPersonModal
          treeId={activeTree.id}
          existingPeople={people}
          defaultConnectTo={addRelativeTarget}
          onCreated={async (p) => {
            setAddModalOpen(false);
            setBanner(`Added ${p.displayName} to ${activeTree.name}.`);
            await refreshTreeData();
          }}
          onClose={() => setAddModalOpen(false)}
        />
      )}

      {proposedRel && (
        <RelationshipConfirmModal
          sourcePerson={proposedRel.source}
          targetPerson={proposedRel.target}
          existingRelationships={relationships}
          onConfirm={async (data) => {
            const res = await apiRequest<{ relationship?: { id: string } }>(
              `/api/trees/${activeTree.id}/relationships`,
              { method: 'POST', body: data }
            );
            setProposedRel(null);
            if (res.success && res.data?.relationship?.id) {
              const relId = res.data.relationship.id;
              setBanner(res.message);
              pushUndo({
                label: 'New relationship',
                undo: async () => {
                  await apiRequest(`/api/trees/${activeTree.id}/relationships/${relId}`, { method: 'DELETE' });
                },
              });
              await refreshTreeData();
            } else {
              setBanner(res.message || 'Could not save relationship.');
            }
          }}
          onCancel={() => setProposedRel(null)}
        />
      )}

      {editingRel && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="conn-edit-title">
          <div className="modal-panel">
            <h2 id="conn-edit-title" style={{ marginTop: 0 }}>Relationship Connector</h2>
            {(() => {
              const pA = people.find((p) => p.id === editingRel.personAId);
              const pB = people.find((p) => p.id === editingRel.personBId);
              return (
                <>
                  <div className="banner">
                    <strong>{pA?.displayName || 'Person A'}</strong> →{' '}
                    <strong>{relationshipLabel(editingRel.type)}</strong> →{' '}
                    <strong>{pB?.displayName || 'Person B'}</strong>
                  </div>

                  {canEdit ? (
                    <>
                      <div className="grid-2">
                        <div className="field-group">
                          <label htmlFor="edit-rel-type">Relationship type</label>
                          <select
                            id="edit-rel-type"
                            className="select"
                            value={editRelType}
                            onChange={(e) => setEditRelType(e.target.value as RelationshipType)}
                          >
                            {VALID_RELATIONSHIP_TYPES.map((t) => (
                              <option key={t} value={t}>{relationshipLabel(t)}</option>
                            ))}
                          </select>
                        </div>
                        <div className="field-group">
                          <label htmlFor="edit-rel-status">Status</label>
                          <select
                            id="edit-rel-status"
                            className="select"
                            value={editRelStatus}
                            onChange={(e) => setEditRelStatus(e.target.value as RelationshipStatus)}
                          >
                            <option value="active">Active / Confirmed</option>
                            <option value="ended">Ended / Former</option>
                            <option value="uncertain">Uncertain</option>
                            <option value="disputed">Disputed</option>
                          </select>
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={async () => {
                            const removed = editingRel;
                            const res = await apiRequest(`/api/trees/${activeTree.id}/relationships/${removed.id}`, {
                              method: 'DELETE',
                            });
                            setEditingRel(null);
                            if (res.success) {
                              setBanner(`Disconnected ${pA?.displayName} and ${pB?.displayName}.`);
                              pushUndo({
                                label: 'Disconnect relationship',
                                undo: async () => {
                                  await apiRequest(`/api/trees/${activeTree.id}/relationships`, {
                                    method: 'POST',
                                    body: {
                                      personAId: removed.personAId,
                                      personBId: removed.personBId,
                                      type: removed.type,
                                      status: removed.status,
                                      confidence: removed.confidence,
                                      notes: removed.notes,
                                    },
                                  });
                                },
                              });
                              await refreshTreeData();
                            }
                          }}
                        >
                          Disconnect Relationship
                        </button>

                        <div style={{ display: 'flex', gap: 8 }}>
                          <button type="button" className="btn" onClick={() => setEditingRel(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={async () => {
                              const res = await apiRequest(`/api/trees/${activeTree.id}/relationships/${editingRel.id}`, {
                                method: 'PATCH',
                                body: { type: editRelType, status: editRelStatus },
                              });
                              setEditingRel(null);
                              if (res.success) {
                                setBanner('Relationship updated.');
                                await refreshTreeData();
                              }
                            }}
                          >
                            Save Changes
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button type="button" className="btn" onClick={() => setEditingRel(null)}>Close</button>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {editTreeOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-tree-title">
          <div className="modal-panel">
            <h2 id="edit-tree-title" style={{ marginTop: 0 }}>Rename, Edit, or Delete Family Tree</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await apiRequest(`/api/trees/${activeTree.id}`, {
                  method: 'PATCH',
                  body: { name: editTreeName, description: editTreeDesc },
                });
                if (res.success) {
                  setEditTreeOpen(false);
                  setBanner('Family tree renamed and updated.');
                  await refreshTrees();
                } else {
                  setBanner(res.message);
                }
              }}
            >
              <div className="field-group">
                <label htmlFor="et-name">Family tree name *</label>
                <input
                  id="et-name"
                  className="input"
                  required
                  value={editTreeName}
                  onChange={(e) => setEditTreeName(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label htmlFor="et-desc">Description</label>
                <textarea
                  id="et-desc"
                  className="textarea"
                  value={editTreeDesc}
                  onChange={(e) => setEditTreeDesc(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={async () => {
                    if (!window.confirm(`Delete "${activeTree.name}"? This removes the tree from your active list.`)) return;
                    const res = await apiRequest(`/api/trees/${activeTree.id}`, {
                      method: 'DELETE',
                      body: { confirm: 'DELETE_TREE' },
                    });
                    setEditTreeOpen(false);
                    setBanner(res.message);
                    await refreshTrees();
                  }}
                >
                  Delete Tree
                </button>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setEditTreeOpen(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary">Save Changes</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {branchModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="branch-tree-title">
          <div className="modal-panel">
            <h2 id="branch-tree-title" style={{ marginTop: 0 }}>Generate New Family Tree from Generation</h2>
            <p className="help-text">
              Creates a separate private family tree starting from a chosen person or generation level and their descendants. Your original tree stays completely untouched.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBranchSaving(true);
                try {
                  const res = await apiRequest<{ treeId: string }>(`/api/trees/${activeTree.id}/branch-tree`, {
                    method: 'POST',
                    body: {
                      name: branchName,
                      rootPersonId: branchMode === 'person' ? branchRootPersonId : null,
                      startGeneration: branchMode === 'generation' ? branchStartGen : 0,
                      includePartners: branchIncludePartners,
                      maxGenerationsDown: branchMaxDown,
                    },
                  });
                  setBranchModalOpen(false);
                  if (res.success && res.data?.treeId) {
                    setBanner(res.message);
                    await refreshTrees();
                    selectTree(res.data.treeId);
                    await refreshTreeData(res.data.treeId);
                  } else {
                    setBanner(res.message || 'Could not generate branch tree.');
                  }
                } finally {
                  setBranchSaving(false);
                }
              }}
            >
              <div className="field-group">
                <label htmlFor="br-name">New family tree name *</label>
                <input
                  id="br-name"
                  className="input"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="e.g. Kaa Kapula & Alfred Descendants"
                />
              </div>

              <div className="field-group">
                <label>Start from</label>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                    <input
                      type="radio"
                      name="br-mode"
                      checked={branchMode === 'person'}
                      onChange={() => setBranchMode('person')}
                    />
                    Specific person &amp; their descendants
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 400 }}>
                    <input
                      type="radio"
                      name="br-mode"
                      checked={branchMode === 'generation'}
                      onChange={() => setBranchMode('generation')}
                    />
                    Entire generation level &amp; below
                  </label>
                </div>
              </div>

              {branchMode === 'person' ? (
                <div className="field-group">
                  <label htmlFor="br-person">Starting person</label>
                  <select
                    id="br-person"
                    className="select"
                    value={branchRootPersonId}
                    onChange={(e) => setBranchRootPersonId(e.target.value)}
                  >
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>{p.displayName}</option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="field-group">
                  <label htmlFor="br-gen">Starting generation level</label>
                  <select
                    id="br-gen"
                    className="select"
                    value={branchStartGen}
                    onChange={(e) => setBranchStartGen(Number(e.target.value))}
                  >
                    <option value={1}>Generation 1 (Top ancestors &amp; all descendants)</option>
                    <option value={2}>Generation 2 &amp; below</option>
                    <option value={3}>Generation 3 &amp; below</option>
                    <option value={4}>Generation 4 &amp; below</option>
                    <option value={5}>Generation 5 &amp; below</option>
                  </select>
                </div>
              )}

              <div className="field-group">
                <label htmlFor="br-depth">How many generations down to include</label>
                <select
                  id="br-depth"
                  className="select"
                  value={branchMaxDown}
                  onChange={(e) => setBranchMaxDown(Number(e.target.value))}
                >
                  <option value={0}>All descendants</option>
                  <option value={1}>1 generation down (children only)</option>
                  <option value={2}>2 generations down (children &amp; grandchildren)</option>
                  <option value={3}>3 generations down</option>
                </select>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontSize: '0.9rem' }}>
                <input
                  type="checkbox"
                  checked={branchIncludePartners}
                  onChange={(e) => setBranchIncludePartners(e.target.checked)}
                />
                Include spouses / partners of selected people
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setBranchModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={branchSaving}>
                  {branchSaving ? 'Generating…' : 'Generate Family Tree'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {arrangeParent && (
        <ArrangeChildrenModal
          treeId={activeTree.id}
          parentPerson={arrangeParent}
          childrenList={people.filter((p) =>
            relationships.some(
              (r) => PARENT_LIKE_TYPES.includes(r.type) && r.personAId === arrangeParent.id && r.personBId === p.id
            )
          )}
          onSaved={async () => {
            setArrangeParent(null);
            setBanner(`Updated birth order for children of ${arrangeParent.displayName}.`);
            await refreshTreeData();
          }}
          onClose={() => setArrangeParent(null)}
        />
      )}

      {profilePerson && (
        <PersonProfileDrawer
          person={people.find((p) => p.id === profilePerson.id) || profilePerson}
          role={role}
          onClose={() => setProfilePerson(null)}
        />
      )}

      {printModalOpen && (
        <PrintTreeModal
          treeId={activeTree.id}
          treeName={activeTree.name}
          preparedBy={user?.displayName}
          people={people}
          relationships={relationships}
          initialHiddenGenerations={hiddenGenerations}
          initialCollapsedIds={collapsedBranchIds}
          initialLayoutMode={
            ((localStorage.getItem('kw_layout_mode') as TreeLayoutMode) || 'top_down')
          }
          onClose={() => setPrintModalOpen(false)}
        />
      )}

      {smartDeleteOpen && (
        <SmartDeleteModal
          treeId={activeTree.id}
          treeName={activeTree.name}
          people={people}
          relationships={relationships}
          initialPersonId={focusPersonId || people[0]?.id || null}
          onCompleted={async (message) => {
            setSmartDeleteOpen(false);
            setProfilePerson(null);
            setBanner(message);
            await refreshTreeData();
          }}
          onClose={() => setSmartDeleteOpen(false)}
        />
      )}
    </div>
  );
}
