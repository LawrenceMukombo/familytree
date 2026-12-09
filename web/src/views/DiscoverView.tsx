import React, { useMemo, useState } from 'react';
import type { Person } from '@shared/types';
import { computeGenealogyLayout, getGenerationStyle } from '@shared/treeLayout';
import { computeKinship } from '@shared/kinship';
import { formatUncertainDate, relationshipLabel } from '@shared/validation';
import { apiRequest } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTree } from '../context/TreeContext.tsx';
import { PersonProfileDrawer } from '../components/PersonProfileDrawer.tsx';
import type { NavTab } from '../components/Layout.tsx';

export function DiscoverView({ onNavigate }: { onNavigate?: (tab: NavTab) => void }) {
  const { user, refreshUser } = useAuth();
  const { activeTree, people, relationships, sources, stories, quests, auditEvents, refreshTreeData } = useTree();

  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [activeModal, setActiveModal] = useState<'source' | 'story' | null>(null);
  const [checklistFilter, setChecklistFilter] = useState<'dates' | 'places' | 'unsourced_rels'>('dates');

  // Quick Add Source form state
  const [srcTitle, setSrcTitle] = useState('');
  const [srcType, setSrcType] = useState('oral_history');
  const [srcCitation, setSrcCitation] = useState('');
  const [srcRelId, setSrcRelId] = useState('');

  // Quick Add Story form state
  const [storyTitle, setStoryTitle] = useState('');
  const [storyBody, setStoryBody] = useState('');
  const [storyPersonId, setStoryPersonId] = useState('');
  const [storyConsented, setStoryConsented] = useState(true);

  // Relationship Finder state
  const [relPersonA, setRelPersonA] = useState('');
  const [relPersonB, setRelPersonB] = useState('');

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const layout = useMemo(
    () => computeGenealogyLayout({ people, relationships, collapsedIds: new Set() }),
    [people, relationships]
  );

  // Group people by generation for the Progress Map
  const generations = useMemo(() => {
    const byGen = new Map<number, Person[]>();
    for (const p of people) {
      const gen = layout.nodes[p.id]?.generation ?? 0;
      const arr = byGen.get(gen) || [];
      arr.push(p);
      byGen.set(gen, arr);
    }
    return Array.from(byGen.entries()).sort((a, b) => a[0] - b[0]);
  }, [people, layout.nodes]);

  // Shortest kinship path & final relationship between any two people
  const kinship = useMemo(
    () => computeKinship(relPersonA, relPersonB, people, relationships),
    [relPersonA, relPersonB, people, relationships]
  );

  if (!activeTree) return <div className="card">Select or create a family tree first.</div>;

  const role = activeTree.role || 'viewer';
  const canContribute = role === 'owner' || role === 'editor' || role === 'contributor';

  const toggleGamification = async () => {
    if (!user) return;
    await apiRequest('/api/auth/me', {
      method: 'PATCH',
      body: { gamificationEnabled: !user.gamificationEnabled },
    });
    await refreshUser();
  };

  const peopleNeedingDates = people.filter(
    (p) => !p.birthDate?.date || p.birthDate.precision === 'not_researched' || p.birthDate.precision === 'unknown'
  );
  const peopleNeedingPlaces = people.filter((p) => !p.birthPlace);
  const unsourcedRels = relationships.filter((r) => r.confidence === 'unsourced' || r.sourceIds.length === 0);

  // Gentle weekly activity count (no streaks or shame)
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const actionsThisWeek = auditEvents.filter((a) => new Date(a.createdAt).getTime() >= weekAgo).length;

  const handleSaveSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcTitle.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ id: string }>(`/api/trees/${activeTree.id}/sources`, {
        method: 'POST',
        body: { title: srcTitle, sourceType: srcType, citation: srcCitation },
      });
      if (!res.success) {
        setError(res.message);
        return;
      }
      if (srcRelId && (role === 'owner' || role === 'editor')) {
        await apiRequest(`/api/trees/${activeTree.id}/relationships/${srcRelId}`, {
          method: 'PATCH',
          body: { confidence: 'verified', notes: `Source: ${srcTitle}` },
        });
      }
      setSrcTitle('');
      setSrcCitation('');
      setSrcRelId('');
      setActiveModal(null);
      setBanner('Source recorded and quest progress updated!');
      await refreshTreeData();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storyTitle.trim() || !storyBody.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest(`/api/trees/${activeTree.id}/stories`, {
        method: 'POST',
        body: {
          title: storyTitle,
          body: storyBody,
          storyType: 'memory',
          personIds: storyPersonId ? [storyPersonId] : [],
          consented: storyConsented,
        },
      });
      if (!res.success) {
        setError(res.message);
        return;
      }
      setStoryTitle('');
      setStoryBody('');
      setStoryPersonId('');
      setActiveModal(null);
      setBanner('Consented family story saved and quest progress updated!');
      await refreshTreeData();
    } finally {
      setSaving(false);
    }
  };

  const getQuestAction = (questId: string) => {
    if (!canContribute) return null;
    if (questId === 'quest_first_source' || questId === 'quest_three_sources') {
      return { label: '+ Attach a Source', onClick: () => setActiveModal('source') };
    }
    if (questId === 'quest_consented_story') {
      return { label: '+ Share a Memory', onClick: () => setActiveModal('story') };
    }
    if (questId === 'quest_collaborative_review') {
      return { label: 'Open Suggestions & Reviews', onClick: () => onNavigate?.('activity') };
    }
    if (questId === 'quest_resolve_conflict') {
      return { label: 'View Sync & Conflicts', onClick: () => onNavigate?.('activity') };
    }
    return null;
  };

  const nameOf = (id: string) => people.find((p) => p.id === id)?.displayName || 'Unknown';

  return (
    <div>
      {banner && <div className="banner banner-success" role="status">{banner}</div>}
      {error && <div className="banner banner-error" role="alert">{error}</div>}

      <div className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Discover &amp; Research Checklist</h1>
            <p className="help-text" style={{ margin: '4px 0 0 0' }}>
              Optional, private-by-default quests celebrate careful sources, stories, and collaboration — never raw profile counts, public leaderboards, or streak penalties.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {user?.gamificationEnabled && (
              <span className="badge badge-primary">
                This week: {actionsThisWeek} careful update{actionsThisWeek === 1 ? '' : 's'}
              </span>
            )}
            <button type="button" className="btn btn-sm" onClick={() => void toggleGamification()}>
              {user?.gamificationEnabled ? 'Hide Optional Quests & Badges' : 'Enable Optional Quests & Badges'}
            </button>
          </div>
        </div>
      </div>

      {/* Actionable Summary Cards */}
      <div className="grid-3" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="help-text">People Preserved</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--primary)' }}>{people.length}</div>
          <div className="help-text" style={{ marginBottom: 10 }}>
            {peopleNeedingDates.length} birth date(s) marked &ldquo;Not yet researched&rdquo;
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setChecklistFilter('dates')}
          >
            Research Missing Dates
          </button>
        </div>

        <div className="card">
          <div className="help-text">Grounded Sources</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--primary)' }}>{sources.length}</div>
          <div className="help-text" style={{ marginBottom: 10 }}>
            {unsourcedRels.length} relationship(s) ready for a source attachment
          </div>
          {canContribute && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setActiveModal('source')}
            >
              + Add a Source
            </button>
          )}
        </div>

        <div className="card">
          <div className="help-text">Consented Stories</div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--primary)' }}>{stories.length}</div>
          <div className="help-text" style={{ marginBottom: 10 }}>
            Shared privately across your family tree
          </div>
          {canContribute && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setActiveModal('story')}
            >
              + Add Family Story
            </button>
          )}
        </div>
      </div>

      {/* Optional Private Quests */}
      {user?.gamificationEnabled ? (
        <section style={{ marginBottom: 18 }}>
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Your Private Quests &amp; Contribution Badges</h2>
          <div className="grid-3">
            {quests.map((q) => {
              const action = getQuestAction(q.questId);
              return (
                <div key={q.questId} className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong>{q.title}</strong>
                      <span className={`badge ${q.completed ? 'badge-primary' : ''}`}>
                        {q.completed ? `Earned: ${q.badgeName}` : `${q.currentCount} / ${q.targetCount}`}
                      </span>
                    </div>
                    <p style={{ margin: '8px 0', fontSize: '0.92rem' }}>{q.description}</p>
                    <progress value={q.currentCount} max={q.targetCount} style={{ width: '100%' }} />
                    <div className="help-text" style={{ marginTop: 4 }}>
                      Private to you · Category: {q.category}
                    </div>
                  </div>
                  {action && (
                    <div style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${q.completed ? '' : 'btn-primary'}`}
                        onClick={action.onClick}
                      >
                        {q.completed ? 'Do Again' : action.label}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="card help-text" style={{ marginBottom: 18 }}>
          Quests and badges are currently hidden. All core research, progress map, and relationship discovery tools remain available below.
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: 18 }}>
        {/* Actionable Research Checklist */}
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Guided Research Checklist</h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            <button
              type="button"
              className={`btn btn-sm ${checklistFilter === 'dates' ? 'btn-primary' : ''}`}
              onClick={() => setChecklistFilter('dates')}
            >
              Birth Dates ({peopleNeedingDates.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${checklistFilter === 'places' ? 'btn-primary' : ''}`}
              onClick={() => setChecklistFilter('places')}
            >
              Birthplaces ({peopleNeedingPlaces.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${checklistFilter === 'unsourced_rels' ? 'btn-primary' : ''}`}
              onClick={() => setChecklistFilter('unsourced_rels')}
            >
              Unsourced Links ({unsourcedRels.length})
            </button>
          </div>

          {checklistFilter === 'dates' && (
            <div style={{ maxHeight: 280, overflowY: 'auto' }}>
              {peopleNeedingDates.length === 0 ? (
                <p className="help-text">Every person in this tree has a recorded birth date!</p>
              ) : (
                peopleNeedingDates.map((p) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8 }}>
                    <div>
                      <strong>{p.displayName}</strong>
                      <div className="help-text">Birth date: {formatUncertainDate(p.birthDate)}</div>
                    </div>
                    <button type="button" className="btn btn-sm" onClick={() => setSelectedPerson(p)}>
                      Research / Edit
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {checklistFilter === 'places' && (
            <div style={{ maxHeight: 280, overflowY: 'auto' }}>
              {peopleNeedingPlaces.length === 0 ? (
                <p className="help-text">Every person in this tree has a birthplace recorded!</p>
              ) : (
                peopleNeedingPlaces.map((p) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8 }}>
                    <div>
                      <strong>{p.displayName}</strong>
                      <div className="help-text">Birthplace: Not yet researched</div>
                    </div>
                    <button type="button" className="btn btn-sm" onClick={() => setSelectedPerson(p)}>
                      Add Place
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {checklistFilter === 'unsourced_rels' && (
            <div style={{ maxHeight: 280, overflowY: 'auto' }}>
              {unsourcedRels.length === 0 ? (
                <p className="help-text">All relationships have sources or verification recorded!</p>
              ) : (
                unsourcedRels.map((r) => (
                  <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8 }}>
                    <div>
                      <strong>{nameOf(r.personAId)}</strong> → {relationshipLabel(r.type)} → <strong>{nameOf(r.personBId)}</strong>
                      <div className="help-text">Confidence: {r.confidence}</div>
                    </div>
                    {canContribute && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setSrcRelId(r.id);
                          setSrcTitle(`Source for ${nameOf(r.personAId)} & ${nameOf(r.personBId)}`);
                          setActiveModal('source');
                        }}
                      >
                        Attach Source
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* Relationship Facts Explorer */}
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Relationship Finder</h2>
          <p className="help-text">Discover how any two relatives in {activeTree.name} are connected across generations.</p>
          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="rf-a">First relative</label>
              <select id="rf-a" className="select" value={relPersonA} onChange={(e) => setRelPersonA(e.target.value)}>
                <option value="">— Choose person —</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{p.displayName}</option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="rf-b">Second relative</label>
              <select id="rf-b" className="select" value={relPersonB} onChange={(e) => setRelPersonB(e.target.value)}>
                <option value="">— Choose person —</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{p.displayName}</option>
                ))}
              </select>
            </div>
          </div>

          {relPersonA && relPersonB && relPersonA !== relPersonB && (
            <div className="banner banner-success" style={{ marginTop: 8 }}>
              {kinship ? (
                <div>
                  <div style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: 4 }}>
                    Final Relationship: <span className="badge badge-primary" style={{ fontSize: '0.92rem' }}>{kinship.finalLabel}</span>
                  </div>
                  <div style={{ marginBottom: 8 }}>{kinship.summarySentence}</div>
                  <div className="help-text" style={{ marginBottom: 4 }}>
                    Path ({kinship.steps.length} step{kinship.steps.length === 1 ? '' : 's'}):
                  </div>
                  <ol style={{ margin: '0 0 0 18px', padding: 0 }}>
                    {kinship.steps.map((s, idx) => (
                      <li key={idx}>
                        <strong>{nameOf(s.fromId)}</strong> — {s.label} — <strong>{nameOf(s.toId)}</strong>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <span>No direct connection path recorded yet between these two people.</span>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Generation Progress Map */}
      <section className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Generation Progress Map</h2>
        <p className="help-text">
          Explore your family across generations. Click any person to open their profile and add dates, places, stories, or photos.
        </p>
        {generations.map(([gen, members]) => {
          const st = getGenerationStyle(gen);
          const withDate = members.filter((m) => m.birthDate?.date).length;
          return (
            <div
              key={gen}
              style={{
                padding: '10px 12px',
                marginBottom: 10,
                borderRadius: 8,
                borderLeft: `5px solid ${st.border}`,
                background: 'var(--surface-alt)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ color: st.border }}>Generation {gen + 1} ({members.length} people)</strong>
                <span className="help-text">{withDate} of {members.length} have birth dates recorded</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSelectedPerson(m)}
                  >
                    {m.displayName}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      {/* Quick Add Source Modal */}
      {activeModal === 'source' && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="q-src-title">
          <div className="modal-panel">
            <h2 id="q-src-title" style={{ marginTop: 0 }}>Attach a Family Source</h2>
            <form onSubmit={handleSaveSource}>
              <div className="field-group">
                <label htmlFor="qs-title">Source title *</label>
                <input
                  id="qs-title"
                  className="input"
                  required
                  value={srcTitle}
                  onChange={(e) => setSrcTitle(e.target.value)}
                  placeholder="e.g. Oral account from Elder, Birth certificate, Family Bible"
                />
              </div>
              <div className="field-group">
                <label htmlFor="qs-type">Source type</label>
                <select id="qs-type" className="select" value={srcType} onChange={(e) => setSrcType(e.target.value)}>
                  <option value="oral_history">Oral history</option>
                  <option value="family_document">Family document</option>
                  <option value="photograph">Photograph</option>
                  <option value="archive">Archive reference</option>
                  <option value="url">URL</option>
                </select>
              </div>
              {unsourcedRels.length > 0 && (role === 'owner' || role === 'editor') && (
                <div className="field-group">
                  <label htmlFor="qs-rel">Verify a relationship with this source (optional)</label>
                  <select id="qs-rel" className="select" value={srcRelId} onChange={(e) => setSrcRelId(e.target.value)}>
                    <option value="">— General tree source —</option>
                    {unsourcedRels.map((r) => (
                      <option key={r.id} value={r.id}>
                        {nameOf(r.personAId)} → {relationshipLabel(r.type)} → {nameOf(r.personBId)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="field-group">
                <label htmlFor="qs-cit">Citation / Details</label>
                <textarea
                  id="qs-cit"
                  className="textarea"
                  value={srcCitation}
                  onChange={(e) => setSrcCitation(e.target.value)}
                  placeholder="Who shared this fact, where the document is kept, or date recorded…"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setActiveModal(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Source'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add Consented Story Modal */}
      {activeModal === 'story' && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="q-sty-title">
          <div className="modal-panel">
            <h2 id="q-sty-title" style={{ marginTop: 0 }}>Preserve a Consented Family Memory</h2>
            <form onSubmit={handleSaveStory}>
              <div className="field-group">
                <label htmlFor="qst-title">Story title *</label>
                <input
                  id="qst-title"
                  className="input"
                  required
                  value={storyTitle}
                  onChange={(e) => setStoryTitle(e.target.value)}
                  placeholder="e.g. Childhood stories from Moxico"
                />
              </div>
              <div className="field-group">
                <label htmlFor="qst-person">About relative (optional)</label>
                <select id="qst-person" className="select" value={storyPersonId} onChange={(e) => setStoryPersonId(e.target.value)}>
                  <option value="">— Whole family —</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>{p.displayName}</option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="qst-body">Memory / Story *</label>
                <textarea
                  id="qst-body"
                  className="textarea"
                  required
                  value={storyBody}
                  onChange={(e) => setStoryBody(e.target.value)}
                  placeholder="Write the memory or oral history here…"
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontSize: '0.9rem' }}>
                <input type="checkbox" checked={storyConsented} onChange={(e) => setStoryConsented(e.target.checked)} />
                I have consent to preserve and share this memory privately with our family tree
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setActiveModal(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Story'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedPerson && (
        <PersonProfileDrawer
          person={people.find((p) => p.id === selectedPerson.id) || selectedPerson}
          role={role}
          onClose={() => setSelectedPerson(null)}
        />
      )}
    </div>
  );
}
