import React, { useMemo, useState } from 'react';
import type {
  CustomFieldDefinition,
  DatePrecision,
  LifeStatus,
  Person,
  RecordVisibility,
  TreeRole,
} from '@shared/types';
import { en } from '@shared/i18n/en';
import { compareByBirthOrder } from '@shared/treeLayout';
import { formatUncertainDate, relationshipLabel } from '@shared/validation';
import { composeDisplayName, GENDER_OPTIONS } from '@shared/places';
import { apiRequest, resolveMediaUrl, uploadMediaResumable } from '../api/client.ts';
import { useTree } from '../context/TreeContext.tsx';
import { PlaceSelect } from './PlaceSelect.tsx';

function toCalendarDateValue(val?: string | null): string {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  if (/^\d{4}-\d{2}$/.test(val)) return `${val}-01`;
  if (/^\d{4}$/.test(val)) return `${val}-01-01`;
  return '';
}

function splitFallbackNames(person: Person) {
  if (person.givenName || person.middleName || person.otherNames || person.familyName) {
    const tokens = person.displayName.trim().split(/\s+/);
    if (!person.familyName && tokens.length >= 2 && person.givenName === tokens[0]) {
      return {
        givenName: tokens[0],
        middleName: person.middleName || '',
        otherNames: person.otherNames || '',
        familyName: tokens.slice(1).join(' '),
      };
    }
    return {
      givenName: person.givenName || '',
      middleName: person.middleName || '',
      otherNames: person.otherNames || '',
      familyName: person.familyName || '',
    };
  }
  const tokens = person.displayName.trim().split(/\s+/);
  return {
    givenName: tokens[0] || '',
    middleName: tokens.length > 2 ? tokens.slice(1, -1).join(' ') : '',
    otherNames: '',
    familyName: tokens.length > 1 ? tokens[tokens.length - 1] : '',
  };
}

export function PersonProfileDrawer({
  person,
  role,
  onClose,
}: {
  person: Person;
  role: TreeRole;
  onClose: () => void;
}) {
  const {
    activeTree,
    people,
    relationships,
    events,
    sources,
    customFields,
    media,
    auditEvents,
    isOnline,
    queueOfflinePersonUpdate,
    refreshTreeData,
    pushUndo,
  } = useTree();

  const canEdit = role === 'owner' || role === 'admin' || role === 'editor';
  const canSuggest = role === 'contributor';

  const initialParts = splitFallbackNames(person);
  const isStandardGender =
    !person.sexGender || (GENDER_OPTIONS as readonly string[]).includes(person.sexGender);

  const [tab, setTab] = useState<'overview' | 'events' | 'sources' | 'history'>('overview');
  const [givenName, setGivenName] = useState(initialParts.givenName);
  const [middleName, setMiddleName] = useState(initialParts.middleName);
  const [otherNames, setOtherNames] = useState(initialParts.otherNames);
  const [familyName, setFamilyName] = useState(initialParts.familyName);
  const [aliases, setAliases] = useState(person.aliases.join(', '));
  const [genderChoice, setGenderChoice] = useState(isStandardGender ? person.sexGender : '__other__');
  const [customGender, setCustomGender] = useState(isStandardGender ? '' : person.sexGender);
  const [lifeStatus, setLifeStatus] = useState<LifeStatus>(person.lifeStatus);
  const [birthPrecision, setBirthPrecision] = useState<DatePrecision>(person.birthDate?.precision || 'not_researched');
  const [birthDateVal, setBirthDateVal] = useState(person.birthDate?.date || '');
  const [birthPlace, setBirthPlace] = useState(person.birthPlace);
  const [deathPrecision, setDeathPrecision] = useState<DatePrecision>(person.deathDate?.precision || 'not_applicable');
  const [deathDateVal, setDeathDateVal] = useState(person.deathDate?.date || '');
  const [deathPlace, setDeathPlace] = useState(person.deathPlace);
  const [nrcNumber, setNrcNumber] = useState(person.nrcNumber || '');
  const [notes, setNotes] = useState(person.notes);
  const [visibility, setVisibility] = useState<RecordVisibility>(person.visibility);
  const [customValues, setCustomValues] = useState<Record<string, unknown>>(person.customValues || {});
  const [suggestRationale, setSuggestRationale] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Direct Photo Upload inside Person Profile
  const [photoUploading, setPhotoUploading] = useState<number | null>(null);
  const [photoStripExif, setPhotoStripExif] = useState(true);
  const [photoAsProfile, setPhotoAsProfile] = useState(true);

  // Add life event state
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDate, setEvtDate] = useState('');
  const [evtPlace, setEvtPlace] = useState('');

  // Add source state
  const [srcTitle, setSrcTitle] = useState('');
  const [srcCitation, setSrcCitation] = useState('');
  const [srcType, setSrcType] = useState('family_document');

  const existingPlaces = useMemo(
    () => Array.from(new Set(people.flatMap((p) => [p.birthPlace, p.deathPlace]).filter(Boolean))),
    [people]
  );

  const personFields = customFields.filter((f) => f.targetScope === 'person');
  const personEvents = events.filter((e) => e.personId === person.id);
  const personMedia = media.filter((m) => m.linkedPersonId === person.id || m.taggedPersonIds.includes(person.id));
  const personAudit = auditEvents.filter((a) => a.entityId === person.id);
  const personRels = useMemo(() => {
    const personById = new Map(people.map((p) => [p.id, p]));
    return relationships
      .filter((r) => r.personAId === person.id || r.personBId === person.id)
      .sort((a, b) => {
        const otherA = personById.get(a.personAId === person.id ? a.personBId : a.personAId);
        const otherB = personById.get(b.personAId === person.id ? b.personBId : b.personAId);
        if (otherA && otherB) return compareByBirthOrder(otherA, otherB);
        return 0;
      });
  }, [relationships, people, person.id]);

  const handlePhotoSelect = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeTree) return;
    setErrorMsg(null);
    setStatusMsg(null);

    for (let i = 0; i < files.length; i++) {
      setPhotoUploading(1);
      const res = await uploadMediaResumable({
        treeId: activeTree.id,
        file: files[i],
        metadata: {
          albumName: 'People Photos',
          caption: person.displayName,
          linkedPersonId: person.id,
          taggedPersonIds: [person.id],
          isProfilePhoto: photoAsProfile && i === 0,
          visibility: person.visibility,
          stripExif: photoStripExif,
          consentConfirmed: true,
        },
        onProgress: (pct) => setPhotoUploading(pct),
        isPaused: () => false,
        isCancelled: () => false,
      });
      if (!res.success) {
        setErrorMsg(res.message);
        setPhotoUploading(null);
        return;
      }
    }

    setPhotoUploading(null);
    setStatusMsg(`Uploaded ${files.length} photo(s) for ${person.displayName}.`);
    await refreshTreeData();
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTree) return;
    setErrorMsg(null);
    setStatusMsg(null);

    const displayName = composeDisplayName({
      givenName,
      middleName,
      otherNames,
      familyName,
      fallbackDisplayName: person.displayName,
    });
    if (!displayName) {
      setErrorMsg('Please enter at least a first name or surname.');
      return;
    }

    setSaving(true);
    const sexGender = genderChoice === '__other__' ? customGender.trim() : genderChoice;

    const updates = {
      displayName,
      givenName,
      middleName,
      otherNames,
      familyName,
      aliases: aliases.split(',').map((s) => s.trim()).filter(Boolean),
      sexGender,
      lifeStatus,
      birthDate: { precision: birthPrecision, date: birthDateVal || null },
      birthPlace,
      deathDate: { precision: deathPrecision, date: deathDateVal || null },
      deathPlace,
      nrcNumber: nrcNumber.trim(),
      notes,
      visibility,
      customValues,
    };

    try {
      if (canSuggest && !canEdit) {
        if (!suggestRationale.trim()) {
          setErrorMsg('Please provide a rationale or source note for your suggested edit.');
          return;
        }
        const res = await apiRequest(`/api/trees/${activeTree.id}/contributions`, {
          method: 'POST',
          body: {
            targetType: 'person',
            targetId: person.id,
            actionType: 'update',
            proposedChange: updates,
            rationale: suggestRationale,
          },
        });
        if (res.success) {
          setStatusMsg('Suggestion submitted for Editor/Owner review.');
          setSuggestRationale('');
          await refreshTreeData();
        } else {
          setErrorMsg(res.message);
        }
        return;
      }

      if (!isOnline) {
        await queueOfflinePersonUpdate(person, updates);
        setStatusMsg('Saved locally offline. Will synchronize automatically when reconnected.');
        return;
      }

      const prevState = {
        displayName: person.displayName,
        givenName: person.givenName,
        middleName: person.middleName,
        otherNames: person.otherNames,
        familyName: person.familyName,
        birthPlace: person.birthPlace,
        notes: person.notes,
      };

      const res = await apiRequest(`/api/trees/${activeTree.id}/people/${person.id}`, {
        method: 'PATCH',
        body: updates,
      });

      if (res.success) {
        setStatusMsg('Profile saved.');
        pushUndo({
          label: `Edit ${person.displayName}`,
          undo: async () => {
            await apiRequest(`/api/trees/${activeTree.id}/people/${person.id}`, {
              method: 'PATCH',
              body: prevState,
            });
          },
        });
        await refreshTreeData();
      } else {
        setErrorMsg(res.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const renderCustomFieldInput = (def: CustomFieldDefinition) => {
    const val = customValues[def.fieldKey];
    const readOnly = def.retired || (!canEdit && !canSuggest);

    return (
      <div key={def.id} className="field-group">
        <label htmlFor={`cf-${def.id}`}>
          {def.label} {def.retired && <span className="badge">Retired — preserved</span>}
        </label>
        {def.helpText && <span className="help-text">{def.helpText}</span>}

        {def.fieldType === 'boolean' ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              id={`cf-${def.id}`}
              type="checkbox"
              disabled={readOnly}
              checked={Boolean(val)}
              onChange={(e) => setCustomValues((cv) => ({ ...cv, [def.fieldKey]: e.target.checked }))}
            />
            Yes
          </label>
        ) : def.fieldType === 'single_select' ? (
          <select
            id={`cf-${def.id}`}
            className="select"
            disabled={readOnly}
            value={String(val || '')}
            onChange={(e) => setCustomValues((cv) => ({ ...cv, [def.fieldKey]: e.target.value }))}
          >
            <option value="">— Select —</option>
            {def.options.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        ) : def.fieldType === 'date' ? (
          <input
            id={`cf-${def.id}`}
            className="input"
            type="date"
            disabled={readOnly}
            value={toCalendarDateValue(String(val || ''))}
            onChange={(e) => setCustomValues((cv) => ({ ...cv, [def.fieldKey]: e.target.value }))}
          />
        ) : def.fieldType === 'long_text' ? (
          <textarea
            id={`cf-${def.id}`}
            className="textarea"
            disabled={readOnly}
            value={String(val || '')}
            onChange={(e) => setCustomValues((cv) => ({ ...cv, [def.fieldKey]: e.target.value }))}
          />
        ) : (
          <input
            id={`cf-${def.id}`}
            className="input"
            type={def.fieldType === 'number' ? 'number' : 'text'}
            disabled={readOnly}
            value={String(val || '')}
            onChange={(e) =>
              setCustomValues((cv) => ({
                ...cv,
                [def.fieldKey]: def.fieldType === 'number' ? Number(e.target.value) : e.target.value,
              }))
            }
          />
        )}
      </div>
    );
  };

  return (
    <aside className="drawer-panel" role="dialog" aria-label={`Profile of ${person.displayName}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>{person.displayName}</h2>
          <div className="help-text">
            {en.privacy[person.visibility]} · {person.lifeStatus}
          </div>
        </div>
        <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap' }}>
        {(['overview', 'events', 'sources', 'history'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className={`btn btn-sm ${tab === t ? 'btn-primary' : ''}`}
            onClick={() => setTab(t)}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {statusMsg && <div className="banner banner-success" role="status">{statusMsg}</div>}
      {errorMsg && <div className="banner banner-error" role="alert">{errorMsg}</div>}

      {tab === 'overview' && (
        <form onSubmit={handleSave}>
          {/* Direct Photos Gallery & Upload */}
          <div className="card" style={{ marginBottom: 14, background: 'var(--surface-alt)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong>Photos ({personMedia.length})</strong>
              {(canEdit || canSuggest) && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <label className="btn btn-sm btn-primary">
                    + Add Photo(s)
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      style={{ display: 'none' }}
                      onChange={(e) => void handlePhotoSelect(e.target.files)}
                    />
                  </label>
                  <label className="btn btn-sm">
                    Camera
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={(e) => void handlePhotoSelect(e.target.files)}
                    />
                  </label>
                </div>
              )}
            </div>

            {(canEdit || canSuggest) && (
              <div style={{ display: 'flex', gap: 12, marginTop: 8, flexWrap: 'wrap', fontSize: '0.82rem' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input type="checkbox" checked={photoAsProfile} onChange={(e) => setPhotoAsProfile(e.target.checked)} />
                  Set as profile photo
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input type="checkbox" checked={photoStripExif} onChange={(e) => setPhotoStripExif(e.target.checked)} />
                  Strip EXIF/GPS metadata
                </label>
              </div>
            )}

            {photoUploading !== null && (
              <div style={{ marginTop: 8 }}>
                <div className="help-text">Uploading photo: {photoUploading}%</div>
                <progress value={photoUploading} max={100} style={{ width: '100%' }} />
              </div>
            )}

            {personMedia.length > 0 && activeTree ? (
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', marginTop: 10 }}>
                {personMedia.map((m) => (
                  <div key={m.id} style={{ position: 'relative', flexShrink: 0 }}>
                    <img
                      src={resolveMediaUrl(`/api/trees/${activeTree.id}/media/${m.id}/content`)}
                      alt={m.caption || m.fileName}
                      style={{
                        width: 88,
                        height: 88,
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: person.profilePhotoId === m.id ? '3px solid var(--primary)' : '1px solid var(--border)',
                        display: 'block',
                      }}
                    />
                    {person.profilePhotoId === m.id && (
                      <span className="badge badge-primary" style={{ fontSize: '0.68rem', marginTop: 3 }}>
                        Profile
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="help-text" style={{ marginTop: 8 }}>No photos attached yet.</div>
            )}
          </div>

          {/* Split Name Fields: First, Middle, Other, Surname */}
          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="prof-first">First name</label>
              <input id="prof-first" className="input" disabled={!canEdit && !canSuggest} value={givenName} onChange={(e) => setGivenName(e.target.value)} />
            </div>
            <div className="field-group">
              <label htmlFor="prof-middle">Middle name</label>
              <input id="prof-middle" className="input" disabled={!canEdit && !canSuggest} value={middleName} onChange={(e) => setMiddleName(e.target.value)} />
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="prof-other">Other name(s)</label>
              <input id="prof-other" className="input" disabled={!canEdit && !canSuggest} value={otherNames} onChange={(e) => setOtherNames(e.target.value)} />
            </div>
            <div className="field-group">
              <label htmlFor="prof-surname">Surname</label>
              <input id="prof-surname" className="input" disabled={!canEdit && !canSuggest} value={familyName} onChange={(e) => setFamilyName(e.target.value)} />
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="prof-aliases">Aliases / Nicknames</label>
              <input id="prof-aliases" className="input" disabled={!canEdit && !canSuggest} value={aliases} onChange={(e) => setAliases(e.target.value)} />
            </div>
            <div className="field-group">
              <label htmlFor="prof-gender">Gender</label>
              <select
                id="prof-gender"
                className="select"
                disabled={!canEdit && !canSuggest}
                value={genderChoice}
                onChange={(e) => setGenderChoice(e.target.value)}
              >
                <option value="">— Select gender —</option>
                {GENDER_OPTIONS.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
                <option value="__other__">Other (specify)</option>
              </select>
              {genderChoice === '__other__' && (
                <input
                  className="input"
                  style={{ marginTop: 6 }}
                  disabled={!canEdit && !canSuggest}
                  value={customGender}
                  onChange={(e) => setCustomGender(e.target.value)}
                  placeholder="Enter gender"
                />
              )}
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="prof-status">Life status</label>
              <select id="prof-status" className="select" disabled={!canEdit && !canSuggest} value={lifeStatus} onChange={(e) => setLifeStatus(e.target.value as LifeStatus)}>
                <option value="living">Living</option>
                <option value="deceased">Deceased</option>
                <option value="unknown">Unknown</option>
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="prof-vis">Who can see this person?</label>
              <select id="prof-vis" className="select" disabled={!canEdit} value={visibility} onChange={(e) => setVisibility(e.target.value as RecordVisibility)}>
                <option value="private_owner">Only Tree Owner</option>
                <option value="tree_excluding_youth">Adult Tree Members only</option>
                <option value="tree_members">All Tree Members (Private)</option>
                {role === 'owner' && <option value="shared_explicit">Explicitly Shared (Owner Override)</option>}
              </select>
            </div>
          </div>

          {role !== 'youth' && (
            <div className="field-group">
              <label htmlFor="prof-nrc">NRC Number (optional)</label>
              <input
                id="prof-nrc"
                className="input"
                maxLength={40}
                disabled={!canEdit && !canSuggest}
                value={nrcNumber}
                onChange={(e) => setNrcNumber(e.target.value)}
                placeholder="e.g. 123456/78/1"
              />
            </div>
          )}

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="prof-bprec">Birth precision</label>
              <select id="prof-bprec" className="select" disabled={!canEdit && !canSuggest} value={birthPrecision} onChange={(e) => setBirthPrecision(e.target.value as DatePrecision)}>
                <option value="exact">Exact date</option>
                <option value="approximate">Approximate</option>
                <option value="estimated">Estimated</option>
                <option value="year_only">Year only</option>
                <option value="before">Before</option>
                <option value="after">After</option>
                <option value="unknown">Unknown</option>
                <option value="not_researched">Not yet researched</option>
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="prof-bdate">Birth date (calendar)</label>
              <input
                id="prof-bdate"
                className="input"
                type="date"
                disabled={!canEdit && !canSuggest}
                value={toCalendarDateValue(birthDateVal)}
                onChange={(e) => {
                  setBirthDateVal(e.target.value);
                  if (e.target.value && (birthPrecision === 'unknown' || birthPrecision === 'not_researched')) {
                    setBirthPrecision('exact');
                  }
                }}
              />
            </div>
          </div>

          <PlaceSelect
            id="prof-bplace"
            label="Birth place"
            value={birthPlace}
            existingTreePlaces={existingPlaces}
            disabled={!canEdit && !canSuggest}
            onChange={setBirthPlace}
          />

          {lifeStatus === 'deceased' && (
            <>
              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="prof-dprec">Death precision</label>
                  <select id="prof-dprec" className="select" disabled={!canEdit && !canSuggest} value={deathPrecision} onChange={(e) => setDeathPrecision(e.target.value as DatePrecision)}>
                    <option value="exact">Exact date</option>
                    <option value="approximate">Approximate</option>
                    <option value="estimated">Estimated</option>
                    <option value="year_only">Year only</option>
                    <option value="unknown">Unknown</option>
                    <option value="not_researched">Not yet researched</option>
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="prof-ddate">Death date (calendar)</label>
                  <input
                    id="prof-ddate"
                    className="input"
                    type="date"
                    disabled={!canEdit && !canSuggest}
                    value={toCalendarDateValue(deathDateVal)}
                    onChange={(e) => {
                      setDeathDateVal(e.target.value);
                      if (e.target.value && (deathPrecision === 'unknown' || deathPrecision === 'not_researched' || deathPrecision === 'not_applicable')) {
                        setDeathPrecision('exact');
                      }
                    }}
                  />
                </div>
              </div>
              <PlaceSelect
                id="prof-dplace"
                label="Death place"
                value={deathPlace}
                existingTreePlaces={existingPlaces}
                disabled={!canEdit && !canSuggest}
                onChange={setDeathPlace}
              />
            </>
          )}

          <div className="field-group">
            <label htmlFor="prof-notes">Biography &amp; research notes</label>
            <textarea id="prof-notes" className="textarea" disabled={!canEdit && !canSuggest} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          {personFields.length > 0 && (
            <div className="card" style={{ marginBottom: 12, background: 'var(--surface-alt)' }}>
              <strong style={{ display: 'block', marginBottom: 8 }}>Family Custom Details</strong>
              {personFields.map(renderCustomFieldInput)}
            </div>
          )}

          {personRels.length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              <strong style={{ display: 'block', marginBottom: 6 }}>Connections ({personRels.length})</strong>
              {personRels.map((r) => {
                const otherId = r.personAId === person.id ? r.personBId : r.personAId;
                const other = people.find((p) => p.id === otherId);
                return (
                  <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--surface-alt)' }}>
                    <span>
                      <strong>{other?.displayName || 'Relative'}</strong> — {relationshipLabel(r.type)} ({r.confidence})
                    </span>
                    {canEdit && activeTree && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          await apiRequest(`/api/trees/${activeTree.id}/relationships/${r.id}`, { method: 'DELETE' });
                          await refreshTreeData();
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {canSuggest && !canEdit && (
            <div className="field-group">
              <label htmlFor="suggest-rationale">Why are you suggesting this change? (Required for review)</label>
              <textarea
                id="suggest-rationale"
                className="textarea"
                value={suggestRationale}
                onChange={(e) => setSuggestRationale(e.target.value)}
                placeholder="Include family knowledge or source reference…"
              />
            </div>
          )}

          {(canEdit || canSuggest) && (
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : canEdit ? (isOnline ? 'Save Profile' : 'Queue Offline Edit') : 'Submit Suggestion for Review'}
            </button>
          )}
        </form>
      )}

      {tab === 'events' && (
        <div>
          {personEvents.length === 0 ? (
            <p className="help-text">No life events recorded yet for {person.displayName}.</p>
          ) : (
            personEvents.map((ev) => (
              <div key={ev.id} className="card" style={{ marginBottom: 8 }}>
                <strong>{ev.title}</strong> <span className="badge">{ev.eventType}</span>
                <div className="help-text">{formatUncertainDate(ev.eventDate)} {ev.place ? `· ${ev.place}` : ''}</div>
              </div>
            ))
          )}
          {canEdit && activeTree && (
            <form
              className="card"
              style={{ marginTop: 12 }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!evtTitle.trim()) return;
                await apiRequest(`/api/trees/${activeTree.id}/events`, {
                  method: 'POST',
                  body: {
                    personId: person.id,
                    title: evtTitle,
                    eventDate: { precision: evtDate ? 'exact' : 'not_researched', date: evtDate || null },
                    place: evtPlace,
                  },
                });
                setEvtTitle('');
                setEvtDate('');
                setEvtPlace('');
                await refreshTreeData();
              }}
            >
              <strong>Add Life Event</strong>
              <div className="field-group" style={{ marginTop: 8 }}>
                <label htmlFor="ev-t">Title</label>
                <input id="ev-t" className="input" value={evtTitle} onChange={(e) => setEvtTitle(e.target.value)} placeholder="e.g. Graduation, Migration, Marriage" />
              </div>
              <div className="grid-2">
                <div className="field-group">
                  <label htmlFor="ev-d">Date (calendar)</label>
                  <input id="ev-d" className="input" type="date" value={evtDate} onChange={(e) => setEvtDate(e.target.value)} />
                </div>
                <PlaceSelect
                  id="ev-p"
                  label="Place"
                  value={evtPlace}
                  existingTreePlaces={existingPlaces}
                  onChange={setEvtPlace}
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm">Add Event</button>
            </form>
          )}
        </div>
      )}

      {tab === 'sources' && (
        <div>
          <p className="help-text">Attach documentary, oral-history, photo, or archive sources to ground family facts.</p>
          {sources.map((s) => (
            <div key={s.id} className="card" style={{ marginBottom: 8 }}>
              <strong>{s.title}</strong> <span className="badge">{s.sourceType}</span>
              <div className="help-text">{s.citation} · Added by {s.createdByName}</div>
            </div>
          ))}
          {(canEdit || canSuggest) && activeTree && (
            <form
              className="card"
              style={{ marginTop: 12 }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!srcTitle.trim()) return;
                await apiRequest(`/api/trees/${activeTree.id}/sources`, {
                  method: 'POST',
                  body: { title: srcTitle, citation: srcCitation, sourceType: srcType },
                });
                setSrcTitle('');
                setSrcCitation('');
                await refreshTreeData();
              }}
            >
              <strong>Add Source</strong>
              <div className="field-group" style={{ marginTop: 8 }}>
                <label htmlFor="src-title">Source title</label>
                <input id="src-title" className="input" value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} placeholder="e.g. Grandmother’s family Bible" />
              </div>
              <div className="field-group">
                <label htmlFor="src-type">Type</label>
                <select id="src-type" className="select" value={srcType} onChange={(e) => setSrcType(e.target.value)}>
                  <option value="oral_history">Oral history</option>
                  <option value="family_document">Family document</option>
                  <option value="photograph">Photograph</option>
                  <option value="archive">Archive reference</option>
                  <option value="url">URL</option>
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="src-cit">Citation / Notes</label>
                <textarea id="src-cit" className="textarea" value={srcCitation} onChange={(e) => setSrcCitation(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary btn-sm">Save Source</button>
            </form>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div>
          {personAudit.length === 0 ? (
            <p className="help-text">No edit history recorded for this person yet.</p>
          ) : (
            personAudit.map((a) => (
              <div key={a.id} className="card" style={{ marginBottom: 8 }}>
                <strong>{a.action}</strong> by {a.actorName}
                <div className="help-text">{new Date(a.createdAt).toLocaleString()}</div>
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
