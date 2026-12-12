import React, { useMemo, useState } from 'react';
import type { DatePrecision, LifeStatus, Person, RelationshipType } from '@shared/types';
import { relationshipLabel, VALID_RELATIONSHIP_TYPES } from '@shared/validation';
import { composeDisplayName, GENDER_OPTIONS } from '@shared/places';
import { apiRequest, uploadMediaResumable } from '../api/client.ts';
import { PlaceSelect } from './PlaceSelect.tsx';

function toCalendarDateValue(val?: string | null): string {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  if (/^\d{4}-\d{2}$/.test(val)) return `${val}-01`;
  if (/^\d{4}$/.test(val)) return `${val}-01-01`;
  return '';
}

export function AddPersonModal({
  treeId,
  existingPeople,
  defaultConnectTo,
  onCreated,
  onClose,
}: {
  treeId: string;
  existingPeople: Person[];
  defaultConnectTo?: Person | null;
  onCreated: (person: Person) => Promise<void>;
  onClose: () => void;
}) {
  const [givenName, setGivenName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [otherNames, setOtherNames] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [aliases, setAliases] = useState('');
  const [genderChoice, setGenderChoice] = useState('');
  const [customGender, setCustomGender] = useState('');
  const [lifeStatus, setLifeStatus] = useState<LifeStatus>('living');
  const [birthPrecision, setBirthPrecision] = useState<DatePrecision>('exact');
  const [birthDateText, setBirthDateText] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [deathPrecision, setDeathPrecision] = useState<DatePrecision>('not_applicable');
  const [deathDateText, setDeathDateText] = useState('');
  const [deathPlace, setDeathPlace] = useState('');
  const [nrcNumber, setNrcNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [stripExif, setStripExif] = useState(true);
  const [connectToId, setConnectToId] = useState(defaultConnectTo?.id || '');
  const [connectType, setConnectType] = useState<RelationshipType>('biological_parent');
  const [connectRole, setConnectRole] = useState<'new_is_parent' | 'new_is_child' | 'peer'>('new_is_child');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const existingPlaces = useMemo(
    () =>
      Array.from(
        new Set(existingPeople.flatMap((p) => [p.birthPlace, p.deathPlace]).filter(Boolean))
      ),
    [existingPeople]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const composed = composeDisplayName({ givenName, middleName, otherNames, familyName });
    if (!composed) {
      setError('Please enter at least a first name or surname.');
      return;
    }

    setSaving(true);
    try {
      const sexGender = genderChoice === '__other__' ? customGender.trim() : genderChoice;
      const effectiveBirthPrec: DatePrecision = birthDateText
        ? birthPrecision === 'unknown' || birthPrecision === 'not_researched'
          ? 'exact'
          : birthPrecision
        : birthPrecision === 'exact'
          ? 'not_researched'
          : birthPrecision;

      const effectiveDeathPrec: DatePrecision =
        lifeStatus !== 'deceased'
          ? 'not_applicable'
          : deathDateText
            ? deathPrecision === 'unknown' || deathPrecision === 'not_researched' || deathPrecision === 'not_applicable'
              ? 'exact'
              : deathPrecision
            : deathPrecision === 'not_applicable'
              ? 'not_researched'
              : deathPrecision;

      const res = await apiRequest<{ person: Person }>(`/api/trees/${treeId}/people`, {
        method: 'POST',
        body: {
          displayName: composed,
          givenName,
          middleName,
          otherNames,
          familyName,
          aliases: aliases.split(',').map((s) => s.trim()).filter(Boolean),
          sexGender,
          lifeStatus,
          birthDate: { precision: effectiveBirthPrec, date: birthDateText || null },
          birthPlace,
          deathDate: { precision: effectiveDeathPrec, date: deathDateText || null },
          deathPlace: lifeStatus === 'deceased' ? deathPlace : '',
          nrcNumber: nrcNumber.trim(),
          notes,
          visibility: 'tree_members',
        },
      });
      if (!res.success || !res.data?.person) {
        setError(res.message || 'Could not add person.');
        return;
      }

      const newPerson = res.data.person;

      if (connectToId) {
        const isPeer = ['partner', 'spouse', 'sibling', 'twin', 'chosen_family', 'unknown', 'disputed'].includes(connectType);
        const personAId = isPeer || connectRole === 'new_is_parent' ? newPerson.id : connectToId;
        const personBId = isPeer || connectRole === 'new_is_parent' ? connectToId : newPerson.id;
        await apiRequest(`/api/trees/${treeId}/relationships`, {
          method: 'POST',
          body: { personAId, personBId, type: connectType },
        });
      }

      // Upload attached photos immediately after creating person
      for (let i = 0; i < photoFiles.length; i++) {
        await uploadMediaResumable({
          treeId,
          file: photoFiles[i],
          metadata: {
            albumName: 'People Photos',
            caption: `${newPerson.displayName}`,
            linkedPersonId: newPerson.id,
            taggedPersonIds: [newPerson.id],
            isProfilePhoto: i === 0,
            visibility: 'tree_members',
            stripExif,
            consentConfirmed: true,
          },
          onProgress: () => {},
          isPaused: () => false,
          isCancelled: () => false,
        });
      }

      await onCreated(newPerson);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-person-title">
      <div className="modal-panel">
        <h2 id="add-person-title" style={{ marginTop: 0 }}>Add Person to Family Tree</h2>
        {error && <div className="banner banner-error" role="alert">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="ap-first">First name *</label>
              <input
                id="ap-first"
                className="input"
                required
                value={givenName}
                onChange={(e) => setGivenName(e.target.value)}
                placeholder="e.g. Kaa"
              />
            </div>
            <div className="field-group">
              <label htmlFor="ap-middle">Middle name</label>
              <input
                id="ap-middle"
                className="input"
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
                placeholder="Optional"
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="ap-other">Other name(s)</label>
              <input
                id="ap-other"
                className="input"
                value={otherNames}
                onChange={(e) => setOtherNames(e.target.value)}
                placeholder="Traditional / maiden / baptismal"
              />
            </div>
            <div className="field-group">
              <label htmlFor="ap-surname">Surname</label>
              <input
                id="ap-surname"
                className="input"
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                placeholder="e.g. Kapula"
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="ap-aliases">Aliases / Nicknames</label>
              <input
                id="ap-aliases"
                className="input"
                value={aliases}
                onChange={(e) => setAliases(e.target.value)}
                placeholder="Comma-separated"
              />
            </div>
            <div className="field-group">
              <label htmlFor="ap-gender">Gender</label>
              <select
                id="ap-gender"
                className="select"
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
                  value={customGender}
                  onChange={(e) => setCustomGender(e.target.value)}
                  placeholder="Enter gender"
                />
              )}
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="ap-status">Life status</label>
              <select
                id="ap-status"
                className="select"
                value={lifeStatus}
                onChange={(e) => {
                  const next = e.target.value as LifeStatus;
                  setLifeStatus(next);
                  if (next === 'deceased' && deathPrecision === 'not_applicable') {
                    setDeathPrecision('exact');
                  }
                }}
              >
                <option value="living">Living (private to tree by default)</option>
                <option value="deceased">Deceased</option>
                <option value="unknown">Unknown</option>
              </select>
            </div>
            <PlaceSelect
              id="ap-bplace"
              label="Birth place"
              value={birthPlace}
              existingTreePlaces={existingPlaces}
              onChange={setBirthPlace}
            />
          </div>

          <div className="field-group">
            <label htmlFor="ap-nrc">NRC Number (optional)</label>
            <input
              id="ap-nrc"
              className="input"
              maxLength={40}
              value={nrcNumber}
              onChange={(e) => setNrcNumber(e.target.value)}
              placeholder="e.g. 123456/78/1"
            />
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="ap-bprec">Birth date precision</label>
              <select
                id="ap-bprec"
                className="select"
                value={birthPrecision}
                onChange={(e) => setBirthPrecision(e.target.value as DatePrecision)}
              >
                <option value="exact">Exact date</option>
                <option value="approximate">Approximate (About)</option>
                <option value="estimated">Estimated</option>
                <option value="year_only">Year only</option>
                <option value="before">Before</option>
                <option value="after">After</option>
                <option value="unknown">Unknown</option>
                <option value="not_researched">Not yet researched</option>
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="ap-bdate">Birth date (calendar)</label>
              <input
                id="ap-bdate"
                className="input"
                type="date"
                value={toCalendarDateValue(birthDateText)}
                onChange={(e) => {
                  setBirthDateText(e.target.value);
                  if (e.target.value && (birthPrecision === 'unknown' || birthPrecision === 'not_researched')) {
                    setBirthPrecision('exact');
                  }
                }}
              />
            </div>
          </div>

          {lifeStatus === 'deceased' && (
            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="ap-ddate">Death date (calendar)</label>
                <input
                  id="ap-ddate"
                  className="input"
                  type="date"
                  value={toCalendarDateValue(deathDateText)}
                  onChange={(e) => {
                    setDeathDateText(e.target.value);
                    if (e.target.value && (deathPrecision === 'unknown' || deathPrecision === 'not_researched' || deathPrecision === 'not_applicable')) {
                      setDeathPrecision('exact');
                    }
                  }}
                />
              </div>
              <PlaceSelect
                id="ap-dplace"
                label="Death place"
                value={deathPlace}
                existingTreePlaces={existingPlaces}
                onChange={setDeathPlace}
              />
            </div>
          )}

          {/* Optional Photo Upload */}
          <div className="card" style={{ background: 'var(--surface-alt)', marginBottom: 12 }}>
            <strong style={{ display: 'block', marginBottom: 6 }}>Add Photo(s) (optional)</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <label className="btn btn-sm">
                Select Photo(s)
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  style={{ display: 'none' }}
                  onChange={(e) => setPhotoFiles(Array.from(e.target.files || []))}
                />
              </label>
              <label className="btn btn-sm">
                Use Camera
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'none' }}
                  onChange={(e) => setPhotoFiles(Array.from(e.target.files || []))}
                />
              </label>
              {photoFiles.length > 0 && (
                <span className="help-text">{photoFiles.length} photo(s) selected</span>
              )}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: '0.85rem' }}>
              <input type="checkbox" checked={stripExif} onChange={(e) => setStripExif(e.target.checked)} />
              Strip camera &amp; GPS metadata (EXIF) on upload
            </label>
          </div>

          {existingPeople.length > 0 && (
            <div className="card" style={{ background: 'var(--surface-alt)', marginBottom: 12 }}>
              <strong style={{ display: 'block', marginBottom: 8 }}>Connect to an existing relative (optional)</strong>
              <div className="field-group">
                <label htmlFor="ap-rel-person">Relative</label>
                <select
                  id="ap-rel-person"
                  className="select"
                  value={connectToId}
                  onChange={(e) => setConnectToId(e.target.value)}
                >
                  <option value="">— Add without connecting yet —</option>
                  {existingPeople.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </div>
              {connectToId && (
                <div className="grid-2">
                  <div className="field-group">
                    <label htmlFor="ap-rel-type">Relationship type</label>
                    <select
                      id="ap-rel-type"
                      className="select"
                      value={connectType}
                      onChange={(e) => setConnectType(e.target.value as RelationshipType)}
                    >
                      {VALID_RELATIONSHIP_TYPES.map((t) => (
                        <option key={t} value={t}>{relationshipLabel(t)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="ap-rel-dir">New person is…</label>
                    <select
                      id="ap-rel-dir"
                      className="select"
                      value={connectRole}
                      onChange={(e) => setConnectRole(e.target.value as 'new_is_parent' | 'new_is_child' | 'peer')}
                    >
                      <option value="new_is_child">Child / Dependent of selected</option>
                      <option value="new_is_parent">Parent / Guardian of selected</option>
                      <option value="peer">Partner / Sibling / Peer</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="field-group">
            <label htmlFor="ap-notes">Notes (optional)</label>
            <textarea id="ap-notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Person'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
