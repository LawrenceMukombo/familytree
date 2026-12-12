import type {
  CustomFieldDefinition,
  DatePrecision,
  RecordVisibility,
  RelationshipType,
  TreeRole,
  UncertainDate,
} from './types.ts';

export const VISIBILITY_RANK: Record<RecordVisibility, number> = {
  private_owner: 1,
  tree_excluding_youth: 2,
  tree_members: 3,
  shared_explicit: 4,
};

export const ROLE_RANK: Record<TreeRole, number> = {
  youth: 1,
  viewer: 2,
  contributor: 3,
  editor: 4,
  admin: 5,
  owner: 6,
};

export const VALID_RELATIONSHIP_TYPES: readonly RelationshipType[] = [
  'biological_parent',
  'adoptive_parent',
  'step_parent',
  'foster_parent',
  'guardian',
  'donor',
  'chosen_family',
  'partner',
  'spouse',
  'sibling',
  'twin',
  'unknown',
  'disputed',
] as const;

export const PARENT_LIKE_TYPES: readonly RelationshipType[] = [
  'biological_parent',
  'adoptive_parent',
  'step_parent',
  'foster_parent',
  'guardian',
  'donor',
] as const;

export const VALID_DATE_PRECISIONS: readonly DatePrecision[] = [
  'exact',
  'year_only',
  'month_year',
  'approximate',
  'estimated',
  'before',
  'after',
  'range',
  'unknown',
  'not_researched',
  'not_applicable',
] as const;

/**
 * Ensures media visibility never exceeds the linked record's visibility.
 */
export function clampMediaVisibility(
  requested: RecordVisibility,
  linkedRecordVisibility: RecordVisibility
): RecordVisibility {
  if (VISIBILITY_RANK[requested] > VISIBILITY_RANK[linkedRecordVisibility]) {
    return linkedRecordVisibility;
  }
  return requested;
}

export function isVisibilityAllowedForRole(
  visibility: RecordVisibility,
  role: TreeRole
): boolean {
  if (role === 'owner') return true;
  if (visibility === 'private_owner') return false;
  if (visibility === 'tree_excluding_youth' && role === 'youth') return false;
  return true;
}

export function extractYear(d?: UncertainDate | null): number | null {
  if (!d || !d.date) return null;
  if (d.precision === 'unknown' || d.precision === 'not_researched' || d.precision === 'not_applicable') {
    return null;
  }
  const match = String(d.date).match(/(\d{3,4})/);
  return match ? Number(match[1]) : null;
}

export function formatUncertainDate(d?: UncertainDate | null): string {
  if (!d) return 'Not yet researched';
  switch (d.precision) {
    case 'unknown':
      return 'Unknown';
    case 'not_researched':
      return 'Not yet researched';
    case 'not_applicable':
      return 'Not applicable';
    case 'approximate':
      return d.date ? `About ${d.date}` : 'Approximate';
    case 'estimated':
      return d.date ? `Est. ${d.date}` : 'Estimated';
    case 'before':
      return d.date ? `Before ${d.date}` : 'Before (date unknown)';
    case 'after':
      return d.date ? `After ${d.date}` : 'After (date unknown)';
    case 'range':
      return d.date && d.endDate ? `${d.date} – ${d.endDate}` : d.date || 'Date range';
    default:
      return d.displayText || d.date || 'Not yet researched';
  }
}

export function validatePersonDates(
  birthDate?: UncertainDate | null,
  deathDate?: UncertainDate | null
): string | null {
  const bYear = extractYear(birthDate);
  const dYear = extractYear(deathDate);
  if (bYear !== null && dYear !== null && dYear < bYear) {
    return `Death year (${dYear}) cannot be earlier than birth year (${bYear}).`;
  }
  if (bYear !== null && bYear > new Date().getFullYear() + 1) {
    return `Birth year (${bYear}) cannot be in the future.`;
  }
  return null;
}

export function validateRelationship(
  personAId: string,
  personBId: string,
  type: RelationshipType,
  personABirth?: UncertainDate | null,
  personBBirth?: UncertainDate | null
): { valid: boolean; error?: string; warning?: string } {
  if (!personAId || !personBId) {
    return { valid: false, error: 'Both people must be selected.' };
  }
  if (personAId === personBId) {
    return { valid: false, error: 'A person cannot be linked to themselves.' };
  }
  if (!VALID_RELATIONSHIP_TYPES.includes(type)) {
    return { valid: false, error: `Unsupported relationship type: ${type}` };
  }
  // Check obvious date paradox without blocking legitimate complex families (warn if unusual, block impossible)
  if (type === 'biological_parent') {
    const parentYear = extractYear(personABirth);
    const childYear = extractYear(personBBirth);
    if (parentYear !== null && childYear !== null) {
      if (childYear < parentYear) {
        return {
          valid: false,
          error: `A biological parent (born ${parentYear}) cannot be born after their child (born ${childYear}).`,
        };
      }
      if (childYear - parentYear < 10) {
        return {
          valid: true,
          warning: `Unusual age gap between parent (${parentYear}) and child (${childYear}). Please double-check dates.`,
        };
      }
    }
  }
  return { valid: true };
}

export function validateCustomFieldValues(
  values: Record<string, unknown>,
  definitions: CustomFieldDefinition[]
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const defMap = new Map(definitions.map((d) => [d.fieldKey, d]));

  for (const [key, val] of Object.entries(values)) {
    const def = defMap.get(key);
    if (!def) continue; // preserve retired or unknown legacy keys safely
    if (val === null || val === undefined || val === '') continue;

    switch (def.fieldType) {
      case 'short_text':
        if (typeof val !== 'string' || val.length > 200) {
          errors.push(`"${def.label}" must be short text (up to 200 characters).`);
        }
        break;
      case 'long_text':
        if (typeof val !== 'string' || val.length > 5000) {
          errors.push(`"${def.label}" must be text up to 5000 characters.`);
        }
        break;
      case 'number':
        if (typeof val !== 'number' && Number.isNaN(Number(val))) {
          errors.push(`"${def.label}" must be a valid number.`);
        }
        break;
      case 'boolean':
        if (typeof val !== 'boolean') {
          errors.push(`"${def.label}" must be yes or no.`);
        }
        break;
      case 'single_select':
        if (typeof val !== 'string' || (def.options.length > 0 && !def.options.includes(val) && !def.retired)) {
          errors.push(`"${def.label}" must be one of the configured options.`);
        }
        break;
      case 'multi_select':
        if (!Array.isArray(val)) {
          errors.push(`"${def.label}" must be a list of selected options.`);
        }
        break;
      case 'date':
        if (typeof val !== 'object' && typeof val !== 'string') {
          errors.push(`"${def.label}" must be a valid date value.`);
        }
        break;
    }
  }
  return { valid: errors.length === 0, errors };
}

export function computeFieldDiffs(
  localPayload: Record<string, unknown>,
  serverRecord: Record<string, unknown>,
  fields: string[]
): Array<{ field: string; localValue: unknown; serverValue: unknown }> {
  const diffs: Array<{ field: string; localValue: unknown; serverValue: unknown }> = [];
  for (const field of fields) {
    if (!(field in localPayload)) continue;
    const lv = localPayload[field];
    const sv = serverRecord[field];
    if (JSON.stringify(lv) !== JSON.stringify(sv)) {
      diffs.push({ field, localValue: lv, serverValue: sv });
    }
  }
  return diffs;
}

export function computeAgeLabel(
  birthDate?: UncertainDate | null,
  deathDate?: UncertainDate | null,
  lifeStatus?: string
): string | null {
  const bYear = extractYear(birthDate);
  if (bYear === null) return null;

  const calcYears = (startStr: string | null | undefined, endDate: Date, fallbackStartYear: number) => {
    const m = String(startStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      const by = Number(m[1]);
      const bm = Number(m[2]) - 1;
      const bd = Number(m[3]);
      let age = endDate.getFullYear() - by;
      if (endDate.getMonth() < bm || (endDate.getMonth() === bm && endDate.getDate() < bd)) {
        age -= 1;
      }
      return Math.max(0, age);
    }
    return Math.max(0, endDate.getFullYear() - fallbackStartYear);
  };

  if (lifeStatus === 'deceased') {
    const dYear = extractYear(deathDate);
    if (dYear === null) return null;
    const dm = String(deathDate?.date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    const end = dm ? new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3])) : new Date(dYear, 11, 31);
    const lived = calcYears(birthDate?.date, end, bYear);
    return `Lived ${lived} yr${lived === 1 ? '' : 's'}`;
  }

  const now = new Date();
  const age = calcYears(birthDate?.date, now, bYear);
  return `Age ${age}`;
}

export interface DuplicateCandidate {
  personAId: string;
  personBId: string;
  score: number; // 0..100
  reasons: string[];
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function nameSimilarity(a: string, b: string): number {
  const na = a.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  const nb = b.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const dist = levenshtein(na, nb);
  const maxLen = Math.max(na.length, nb.length);
  return Math.max(0, 1 - dist / maxLen);
}

/**
 * Detects potential duplicate people using exact/fuzzy name matching, alias cross-checks,
 * birth year alignment, and birthplace matching.
 */
export function findPotentialDuplicates(
  people: Array<{
    id: string;
    displayName: string;
    aliases?: string[];
    birthDate?: UncertainDate | null;
    birthPlace?: string;
  }>
): DuplicateCandidate[] {
  const results: DuplicateCandidate[] = [];

  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i];
      const b = people[j];
      const reasons: string[] = [];
      let score = 0;

      const namesA = [a.displayName, ...(a.aliases || [])].filter(Boolean);
      const namesB = [b.displayName, ...(b.aliases || [])].filter(Boolean);
      let bestSim = 0;
      for (const na of namesA) {
        for (const nb of namesB) {
          bestSim = Math.max(bestSim, nameSimilarity(na, nb));
        }
      }

      if (bestSim >= 0.99) {
        score += 75;
        reasons.push('Exact name or alias match');
      } else if (bestSim >= 0.8) {
        score += Math.round(bestSim * 70);
        reasons.push(`Very similar name (${Math.round(bestSim * 100)}% match)`);
      } else {
        // Check shared multi-token overlap (e.g. "Kaa Kapula" vs "Kaa Nyayavwa Kapula")
        const tokA = new Set(a.displayName.toLowerCase().split(/\s+/).filter((t) => t.length >= 2));
        const tokB = new Set(b.displayName.toLowerCase().split(/\s+/).filter((t) => t.length >= 2));
        const shared = Array.from(tokA).filter((t) => tokB.has(t));
        if (shared.length >= 2) {
          score += 55;
          reasons.push(`Shares multiple name parts (${shared.join(', ')})`);
        }
      }

      if (score === 0) continue;

      const yearA = extractYear(a.birthDate);
      const yearB = extractYear(b.birthDate);
      if (yearA !== null && yearB !== null) {
        if (yearA === yearB) {
          score += 18;
          reasons.push(`Same birth year (${yearA})`);
        } else if (Math.abs(yearA - yearB) <= 2) {
          score += 10;
          reasons.push(`Close birth years (${yearA} vs ${yearB})`);
        } else if (Math.abs(yearA - yearB) >= 15) {
          score -= 25; // Likely parent/child sharing a name
        }
      }

      const placeA = (a.birthPlace || '').trim().toLowerCase();
      const placeB = (b.birthPlace || '').trim().toLowerCase();
      if (placeA && placeB && (placeA.includes(placeB) || placeB.includes(placeA))) {
        score += 10;
        reasons.push('Matching birthplace');
      }

      const clamped = Math.min(100, Math.max(0, score));
      if (clamped >= 55) {
        results.push({ personAId: a.id, personBId: b.id, score: clamped, reasons });
      }
    }
  }

  return results.sort((x, y) => y.score - x.score);
}

export function relationshipLabel(type: RelationshipType): string {
  const map: Record<RelationshipType, string> = {
    biological_parent: 'Biological Parent',
    adoptive_parent: 'Adoptive Parent',
    step_parent: 'Step-Parent',
    foster_parent: 'Foster Parent',
    guardian: 'Guardian',
    donor: 'Donor',
    chosen_family: 'Chosen Family',
    partner: 'Partner',
    spouse: 'Spouse',
    sibling: 'Sibling',
    twin: 'Twin',
    unknown: 'Unknown Relationship',
    disputed: 'Disputed Relationship',
  };
  return map[type] || type;
}
