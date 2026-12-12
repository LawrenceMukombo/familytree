import React, { useRef, useState } from 'react';
import type { RecordVisibility } from '@shared/types';
import { en } from '@shared/i18n/en';
import { apiRequest, resolveMediaUrl, uploadMediaResumable } from '../api/client.ts';
import { useTree } from '../context/TreeContext.tsx';
import { useA11y } from '../context/A11yContext.tsx';

export function StoriesMediaView() {
  const { activeTree, people, stories, media, refreshTreeData } = useTree();
  const { lowBandwidthMode } = useA11y();

  // Story form
  const [storyTitle, setStoryTitle] = useState('');
  const [storyBody, setStoryBody] = useState('');
  const [storyType, setStoryType] = useState<'story' | 'memory' | 'oral_history'>('memory');
  const [storyPersonId, setStoryPersonId] = useState('');
  const [storyVisibility, setStoryVisibility] = useState<RecordVisibility>('tree_members');
  const [storyConsented, setStoryConsented] = useState(true);

  // Story inline edit state
  const [editingStoryId, setEditingStoryId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editType, setEditType] = useState<'story' | 'memory' | 'oral_history'>('memory');
  const [editPersonId, setEditPersonId] = useState('');
  const [editVisibility, setEditVisibility] = useState<RecordVisibility>('tree_members');
  const [editConsented, setEditConsented] = useState(true);

  // Media upload state
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [albumName, setAlbumName] = useState('Family Album');
  const [caption, setCaption] = useState('');
  const [capturedPlace, setCapturedPlace] = useState('');
  const [linkedPersonId, setLinkedPersonId] = useState('');
  const [visibility, setVisibility] = useState<RecordVisibility>('tree_members');
  const [stripExif, setStripExif] = useState(true);
  const [isProfilePhoto, setIsProfilePhoto] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!activeTree) return <div className="card">Select or create a family tree first.</div>;
  const role = activeTree.role || 'viewer';
  const canContribute = role === 'owner' || role === 'admin' || role === 'editor' || role === 'contributor';

  const handleStorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const res = await apiRequest(`/api/trees/${activeTree.id}/stories`, {
      method: 'POST',
      body: {
        title: storyTitle,
        body: storyBody,
        storyType,
        personIds: storyPersonId ? [storyPersonId] : [],
        visibility: storyVisibility,
        consented: storyConsented,
      },
    });
    if (res.success) {
      setStoryTitle('');
      setStoryBody('');
      setMsg('Family story preserved.');
      await refreshTreeData();
    } else {
      setErr(res.message);
    }
  };

  const handleUpload = async () => {
    if (selectedFiles.length === 0) return;
    if (lowBandwidthMode) {
      setMsg('Low-bandwidth mode is enabled: photo uploads are deferred until you disable low-bandwidth mode or click Upload Now.');
    }
    setErr(null);
    setMsg(null);
    pausedRef.current = false;
    cancelledRef.current = false;
    setPaused(false);

    for (const file of selectedFiles) {
      setUploadPct(1);
      const res = await uploadMediaResumable({
        treeId: activeTree.id,
        file,
        metadata: {
          albumName,
          caption,
          capturedPlace,
          linkedPersonId: linkedPersonId || null,
          taggedPersonIds: linkedPersonId ? [linkedPersonId] : [],
          isProfilePhoto,
          visibility,
          stripExif,
          consentConfirmed: true,
        },
        onProgress: (pct) => setUploadPct(pct),
        isPaused: () => pausedRef.current,
        isCancelled: () => cancelledRef.current,
      });
      if (!res.success) {
        setErr(res.message);
        setUploadPct(null);
        return;
      }
    }

    setSelectedFiles([]);
    setCaption('');
    setUploadPct(null);
    setMsg('Photo(s) uploaded safely with privacy controls applied.');
    await refreshTreeData();
  };

  const albums = Array.from(new Set(media.map((m) => m.albumName || 'Family Album')));

  return (
    <div className="grid-2">
      {/* Stories & Memories Column */}
      <section>
        <div className="card" style={{ marginBottom: 14 }}>
          <h1 style={{ marginTop: 0, fontSize: '1.25rem' }}>Family Stories &amp; Oral History</h1>
          {msg && <div className="banner banner-success" role="status">{msg}</div>}
          {err && <div className="banner banner-error" role="alert">{err}</div>}

          {canContribute && (
            <form onSubmit={handleStorySubmit}>
              <div className="field-group">
                <label htmlFor="st-title">Story title</label>
                <input
                  id="st-title"
                  className="input"
                  required
                  value={storyTitle}
                  onChange={(e) => setStoryTitle(e.target.value)}
                  placeholder="e.g. Grandfather’s journey in 1968"
                />
              </div>
              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="st-type">Category</label>
                  <select id="st-type" className="select" value={storyType} onChange={(e) => setStoryType(e.target.value as 'story' | 'memory' | 'oral_history')}>
                    <option value="memory">Memory note</option>
                    <option value="story">Family story</option>
                    <option value="oral_history">Oral history transcript / metadata</option>
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="st-person">About person (optional)</label>
                  <select id="st-person" className="select" value={storyPersonId} onChange={(e) => setStoryPersonId(e.target.value)}>
                    <option value="">— Whole family —</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>{p.displayName}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field-group">
                <label htmlFor="st-vis">Who can see this story?</label>
                <select id="st-vis" className="select" value={storyVisibility} onChange={(e) => setStoryVisibility(e.target.value as RecordVisibility)}>
                  <option value="tree_members">Private to Tree Members</option>
                  <option value="tree_excluding_youth">Adult Tree Members only</option>
                  <option value="private_owner">Only Tree Owner</option>
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="st-body">Story text</label>
                <textarea id="st-body" className="textarea" required value={storyBody} onChange={(e) => setStoryBody(e.target.value)} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: '0.9rem' }}>
                <input type="checkbox" checked={storyConsented} onChange={(e) => setStoryConsented(e.target.checked)} />
                I have permission to share this memory with my family tree
              </label>
              <button type="submit" className="btn btn-primary">Save Story</button>
            </form>
          )}
        </div>

        {stories.map((st) => {
          const isEditing = editingStoryId === st.id;
          const linkedNames = st.personIds
            .map((pid) => people.find((p) => p.id === pid)?.displayName)
            .filter(Boolean);

          return (
            <article key={st.id} className="card" style={{ marginBottom: 10 }}>
              {isEditing ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setErr(null);
                    setMsg(null);
                    const res = await apiRequest(`/api/trees/${activeTree.id}/stories/${st.id}`, {
                      method: 'PATCH',
                      body: {
                        title: editTitle,
                        body: editBody,
                        storyType: editType,
                        personIds: editPersonId ? [editPersonId] : [],
                        visibility: editVisibility,
                        consented: editConsented,
                      },
                    });
                    if (res.success) {
                      setEditingStoryId(null);
                      setMsg('Story updated.');
                      await refreshTreeData();
                    } else {
                      setErr(res.message);
                    }
                  }}
                >
                  <div className="field-group">
                    <label htmlFor={`est-title-${st.id}`}>Story title</label>
                    <input
                      id={`est-title-${st.id}`}
                      className="input"
                      required
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                  </div>
                  <div className="grid-2">
                    <div className="field-group">
                      <label htmlFor={`est-type-${st.id}`}>Category</label>
                      <select
                        id={`est-type-${st.id}`}
                        className="select"
                        value={editType}
                        onChange={(e) => setEditType(e.target.value as 'story' | 'memory' | 'oral_history')}
                      >
                        <option value="memory">Memory note</option>
                        <option value="story">Family story</option>
                        <option value="oral_history">Oral history transcript / metadata</option>
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor={`est-person-${st.id}`}>About person</label>
                      <select
                        id={`est-person-${st.id}`}
                        className="select"
                        value={editPersonId}
                        onChange={(e) => setEditPersonId(e.target.value)}
                      >
                        <option value="">— Whole family —</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>{p.displayName}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="field-group">
                    <label htmlFor={`est-vis-${st.id}`}>Visibility</label>
                    <select
                      id={`est-vis-${st.id}`}
                      className="select"
                      value={editVisibility}
                      onChange={(e) => setEditVisibility(e.target.value as RecordVisibility)}
                    >
                      <option value="tree_members">Private to Tree Members</option>
                      <option value="tree_excluding_youth">Adult Tree Members only</option>
                      <option value="private_owner">Only Tree Owner</option>
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor={`est-body-${st.id}`}>Story text</label>
                    <textarea
                      id={`est-body-${st.id}`}
                      className="textarea"
                      required
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                    />
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: '0.88rem' }}>
                    <input type="checkbox" checked={editConsented} onChange={(e) => setEditConsented(e.target.checked)} />
                    Consented for private family sharing
                  </label>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button type="button" className="btn btn-sm" onClick={() => setEditingStoryId(null)}>Cancel</button>
                    <button type="submit" className="btn btn-sm btn-primary">Save Changes</button>
                  </div>
                </form>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0 }}>{st.title}</h3>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span className="badge">{st.storyType.replace('_', ' ')}</span>
                      {linkedNames.length > 0 && <span className="badge badge-primary">About: {linkedNames.join(', ')}</span>}
                    </div>
                  </div>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{st.body}</p>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div className="help-text">
                      Shared by {st.createdByName} · {new Date(st.createdAt).toLocaleDateString()} · {en.privacy[st.visibility]}
                    </div>
                    {canContribute && (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setEditingStoryId(st.id);
                            setEditTitle(st.title);
                            setEditBody(st.body);
                            setEditType(st.storyType);
                            setEditPersonId(st.personIds[0] || '');
                            setEditVisibility(st.visibility);
                            setEditConsented(st.consented);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={async () => {
                            if (!window.confirm(`Delete story "${st.title}"?`)) return;
                            setErr(null);
                            setMsg(null);
                            const res = await apiRequest(`/api/trees/${activeTree.id}/stories/${st.id}`, {
                              method: 'DELETE',
                            });
                            if (res.success) {
                              setMsg('Story deleted.');
                              await refreshTreeData();
                            } else {
                              setErr(res.message);
                            }
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </article>
          );
        })}
        {stories.length === 0 && <div className="card help-text">No stories recorded yet. Share your first memory above!</div>}
      </section>

      {/* Photo Albums & Media Upload Column */}
      <section>
        <div className="card" style={{ marginBottom: 14 }}>
          <h2 style={{ marginTop: 0, fontSize: '1.25rem' }}>Photo Albums &amp; Family Media</h2>
          <p className="help-text">{en.privacy.exifNotice} Facial recognition is never used.</p>

          {canContribute && (
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <label className="btn btn-sm">
                  Select Photos / Documents
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => setSelectedFiles(Array.from(e.target.files || []))}
                  />
                </label>
                <label className="btn btn-sm">
                  Use Camera (Optional)
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: 'none' }}
                    onChange={(e) => setSelectedFiles(Array.from(e.target.files || []))}
                  />
                </label>
              </div>

              {selectedFiles.length > 0 && (
                <div className="banner">
                  Selected {selectedFiles.length} file(s): {selectedFiles.map((f) => f.name).join(', ')}
                </div>
              )}

              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="med-album">Album</label>
                  <input id="med-album" className="input" value={albumName} onChange={(e) => setAlbumName(e.target.value)} />
                </div>
                <div className="field-group">
                  <label htmlFor="med-person">Link &amp; tag relative</label>
                  <select id="med-person" className="select" value={linkedPersonId} onChange={(e) => setLinkedPersonId(e.target.value)}>
                    <option value="">— General family album —</option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>{p.displayName}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="med-caption">Caption</label>
                  <input id="med-caption" className="input" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Who or what is in this photo?" />
                </div>
                <div className="field-group">
                  <label htmlFor="med-place">Place captured</label>
                  <input id="med-place" className="input" value={capturedPlace} onChange={(e) => setCapturedPlace(e.target.value)} />
                </div>
              </div>

              <div className="field-group">
                <label htmlFor="med-vis">Photo visibility (cannot exceed linked person’s visibility)</label>
                <select id="med-vis" className="select" value={visibility} onChange={(e) => setVisibility(e.target.value as RecordVisibility)}>
                  <option value="tree_members">Private to Tree Members</option>
                  <option value="tree_excluding_youth">Adult Tree Members only</option>
                  <option value="private_owner">Only Tree Owner</option>
                </select>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: '0.9rem' }}>
                <input type="checkbox" checked={stripExif} onChange={(e) => setStripExif(e.target.checked)} />
                Strip camera &amp; GPS location metadata (EXIF) on upload
              </label>
              {linkedPersonId && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: '0.9rem' }}>
                  <input type="checkbox" checked={isProfilePhoto} onChange={(e) => setIsProfilePhoto(e.target.checked)} />
                  Set as profile photo for linked relative
                </label>
              )}

              {uploadPct !== null && (
                <div style={{ marginBottom: 10 }}>
                  <div className="help-text">Uploading: {uploadPct}% {paused ? '(Paused)' : ''}</div>
                  <progress value={uploadPct} max={100} style={{ width: '100%' }} />
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        pausedRef.current = !pausedRef.current;
                        setPaused(pausedRef.current);
                      }}
                    >
                      {paused ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        cancelledRef.current = true;
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                className="btn btn-primary"
                disabled={selectedFiles.length === 0 || uploadPct !== null}
                onClick={() => void handleUpload()}
              >
                Upload Media
              </button>
            </div>
          )}
        </div>

        {albums.map((alb) => (
          <div key={alb} className="card" style={{ marginBottom: 12 }}>
            <h3 style={{ marginTop: 0 }}>{alb}</h3>
            <div className="grid-3">
              {media
                .filter((m) => (m.albumName || 'Family Album') === alb)
                .map((m) => (
                  <figure key={m.id} style={{ margin: 0, border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                    {m.mimeType.startsWith('image/') ? (
                      <img
                        src={resolveMediaUrl(`/api/trees/${activeTree.id}/media/${m.id}/content`)}
                        alt={m.caption || m.fileName}
                        style={{ width: '100%', height: 140, objectFit: 'cover', display: 'block', transform: `rotate(${m.rotationDeg}deg)` }}
                      />
                    ) : (
                      <div style={{ height: 140, display: 'grid', placeItems: 'center', background: 'var(--surface-alt)' }}>
                        Document: {m.fileName}
                      </div>
                    )}
                    <figcaption style={{ padding: 8, fontSize: '0.84rem' }}>
                      <strong>{m.caption || m.fileName}</strong>
                      <div className="help-text">
                        {m.exifStripped ? 'EXIF stripped · ' : ''}
                        {m.visibility.replace(/_/g, ' ')}
                      </div>
                    </figcaption>
                  </figure>
                ))}
            </div>
          </div>
        ))}
        {media.length === 0 && <div className="card help-text">No photos uploaded yet.</div>}
      </section>
    </div>
  );
}
