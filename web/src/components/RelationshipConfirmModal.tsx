import React, { useMemo, useState } from 'react';
import type { ConfidenceLevel, Person, Relationship, RelationshipStatus, RelationshipType } from '@shared/types';
import { relationshipLabel, VALID_RELATIONSHIP_TYPES, validateRelationship } from '@shared/validation';

export function RelationshipConfirmModal({
  sourcePerson,
  targetPerson,
  existingRelationships,
  initialType,
  onConfirm,
  onCancel,
}: {
  sourcePerson: Person;
  targetPerson: Person;
  existingRelationships?: Relationship[];
  initialType?: RelationshipType;
  onConfirm: (data: {
    personAId: string;
    personBId: string;
    type: RelationshipType;
    status: RelationshipStatus;
    confidence: ConfidenceLevel;
    notes: string;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const [type, setType] = useState<RelationshipType>(initialType || 'biological_parent');
  const [direction, setDirection] = useState<'source_is_a' | 'target_is_a'>('source_is_a');
  const [status, setStatus] = useState<RelationshipStatus>('active');
  const [confidence, setConfidence] = useState<ConfidenceLevel>('likely');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const personA = direction === 'source_is_a' ? sourcePerson : targetPerson;
  const personB = direction === 'source_is_a' ? targetPerson : sourcePerson;

  const isParentLike = [
    'biological_parent',
    'adoptive_parent',
    'step_parent',
    'foster_parent',
    'guardian',
    'donor',
  ].includes(type);

  const previewSentence = isParentLike
    ? `${personA.displayName} is the ${relationshipLabel(type).toLowerCase()} of ${personB.displayName}.`
    : `${personA.displayName} and ${personB.displayName} are connected as: ${relationshipLabel(type)}.`;

  const validation = useMemo(
    () =>
      validateRelationship(personA.id, personB.id, type, personA.birthDate, personB.birthDate, {
        personADeath: personA.deathDate,
        personBDeath: personB.deathDate,
        personAName: personA.displayName,
        personBName: personB.displayName,
        existingRelationships,
      }),
    [personA, personB, type, existingRelationships]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) return;
    setSaving(true);
    try {
      await onConfirm({
        personAId: personA.id,
        personBId: personB.id,
        type,
        status,
        confidence,
        notes,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rel-confirm-title">
      <div className="modal-panel">
        <h2 id="rel-confirm-title" style={{ marginTop: 0 }}>Confirm Proposed Relationship</h2>
        <div className="banner banner-success" role="status">
          <strong>Preview:</strong> {previewSentence}
        </div>
        {!validation.valid && validation.error && (
          <div className="banner banner-error" role="alert">
            <strong>Validation Blocked:</strong> {validation.error}
          </div>
        )}
        {validation.valid && validation.warning && (
          <div className="banner" role="status" style={{ background: '#fff4e0', borderColor: '#d97706', color: '#92400e' }}>
            <strong>Please Verify:</strong> {validation.warning}
          </div>
        )}
        <p className="help-text">
          No family relationship is saved until you confirm below. You can undo this immediately after saving.
        </p>

        <form onSubmit={handleSubmit}>
          <div className="field-group">
            <label htmlFor="rel-type">Relationship type</label>
            <select
              id="rel-type"
              className="select"
              value={type}
              onChange={(e) => setType(e.target.value as RelationshipType)}
            >
              {VALID_RELATIONSHIP_TYPES.map((t) => (
                <option key={t} value={t}>
                  {relationshipLabel(t)}
                </option>
              ))}
            </select>
          </div>

          {isParentLike && (
            <div className="field-group">
              <label htmlFor="rel-direction">Direction</label>
              <select
                id="rel-direction"
                className="select"
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'source_is_a' | 'target_is_a')}
              >
                <option value="source_is_a">
                  {sourcePerson.displayName} → parent/guardian of → {targetPerson.displayName}
                </option>
                <option value="target_is_a">
                  {targetPerson.displayName} → parent/guardian of → {sourcePerson.displayName}
                </option>
              </select>
            </div>
          )}

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="rel-status">Status</label>
              <select
                id="rel-status"
                className="select"
                value={status}
                onChange={(e) => setStatus(e.target.value as RelationshipStatus)}
              >
                <option value="active">Active / Confirmed</option>
                <option value="ended">Ended / Former</option>
                <option value="uncertain">Uncertain</option>
                <option value="disputed">Disputed</option>
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="rel-confidence">Evidence confidence</label>
              <select
                id="rel-confidence"
                className="select"
                value={confidence}
                onChange={(e) => setConfidence(e.target.value as ConfidenceLevel)}
              >
                <option value="verified">Verified (documented)</option>
                <option value="likely">Likely (family knowledge)</option>
                <option value="uncertain">Uncertain</option>
                <option value="disputed">Disputed</option>
                <option value="unsourced">Unsourced</option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="rel-notes">Notes or source rationale (optional)</label>
            <textarea
              id="rel-notes"
              className="textarea"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Mentioned by Aunt Grace in 2024 family reunion"
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !validation.valid}>
              {saving ? 'Saving…' : 'Confirm & Save Relationship'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
