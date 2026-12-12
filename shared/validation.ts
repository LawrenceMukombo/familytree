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

export interface RelationshipValidationContext {
  personADeath?: UncertainDate | null;
  personBDeath?: UncertainDate | null;
  personAName?: string;
  personBName?: string;
  existingRelationships?: Array<{ personAId: string; personBId: string; type: RelationshipType }>;
}

/**
 * Computes relative generation depth within connected parent-child components,
 * plus checks whether `possibleAncestor` is already an ancestor of `target`.
 */
function analyzeLineageGraph(
  personAId: string,
  personBId: string,
  existingRelationships: Array<{ personAId: string; personBId: string; type: RelationshipType }>
): {
  aIsAncestorOfB: boolean;
  bIsAncestorOfA: boolean;
  sameComponent: boolean;
  genA: number;
  genB: number;
} {
  const childrenOf = new Map<string, Set<string>>();
  const parentsOf = new Map<string, Set<string>>();
  const undirected = new Map<string, Set<string>>();

  const addEdge = (p: string, c: string) => {
    if (!childrenOf.has(p)) childrenOf.set(p, new Set());
    if (!parentsOf.has(c)) parentsOf.set(c, new Set());
    if (!undirected.has(p)) undirected.set(p, new Set());
    if (!undirected.has(c)) undirected.set(c, new Set());
    childrenOf.get(p)!.add(c);
    parentsOf.get(c)!.add(p);
    undirected.get(p)!.add(c);
    undirected.get(c)!.add(p);
  };

  for (const r of existingRelationships) {
    if (PARENT_LIKE_TYPES.includes(r.type)) {
      addEdge(r.personAId, r.personBId);
    }
  }

  const isAncestor = (start: string, goal: string): boolean => {
    const visited = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const ch of childrenOf.get(cur) || []) {
        if (ch === goal) return true;
        if (!visited.has(ch)) {
          visited.add(ch);
          queue.push(ch);
        }
      }
    }
    return false;
  };

  const aIsAncestorOfB = isAncestor(personAId, personBId);
  const bIsAncestorOfA = isAncestor(personBId, personAId);

  // BFS signed generation distance from personAId across parent-child edges
  const relGen = new Map<string, number>([[personAId, 0]]);
  const q = [personAId];
  while (q.length > 0) {
    const cur = q.shift()!;
    const g = relGen.get(cur)!;
    for (const ch of childrenOf.get(cur) || []) {
      if (!relGen.has(ch)) {
        relGen.set(ch, g + 1);
        q.push(ch);
      }
    }
    for (const pr of parentsOf.get(cur) || []) {
      if (!relGen.has(pr)) {
        relGen.set(pr, g - 1);
        q.push(pr);
      }
    }
  }

  const sameComponent = relGen.has(personBId);
  if (!sameComponent) {
    return { aIsAncestorOfB, bIsAncestorOfA, sameComponent: false, genA: 0, genB: 0 };
  }

  let minG = 0;
  for (const v of relGen.values()) {
    if (v < minG) minG = v;
  }
  return {
    aIsAncestorOfB,
    bIsAncestorOfA,
    sameComponent: true,
    genA: (relGen.get(personAId) || 0) - minG,
    genB: (relGen.get(personBId) || 0) - minG,
  };
}

export function validateRelationship(
  personAId: string,
  personBId: string,
  type: RelationshipType,
  personABirth?: UncertainDate | null,
  personBBirth?: UncertainDate | null,
  context?: RelationshipValidationContext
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

  const nameA = context?.personAName || 'Person A';
  const nameB = context?.personBName || 'Person B';
  const birthA = extractYear(personABirth);
  const birthB = extractYear(personBBirth);
  const deathA = extractYear(context?.personADeath);
  const deathB = extractYear(context?.personBDeath);
  const lineage =
    context?.existingRelationships && context.existingRelationships.length > 0
      ? analyzeLineageGraph(personAId, personBId, context.existingRelationships)
      : null;

  // 1. Parent-like relationships (biological, adoptive, step, foster, guardian, donor)
  if (PARENT_LIKE_TYPES.includes(type)) {
    if (lineage?.bIsAncestorOfA) {
      return {
        valid: false,
        error: `Generation cycle: ${nameB} is already an ancestor of ${nameA}, so ${nameA} cannot be their parent.`,
      };
    }
    if (lineage?.sameComponent && lineage.genA >= lineage.genB) {
      return {
        valid: false,
        error: `Generation conflict: ${nameA} (Gen ${lineage.genA + 1}) cannot be the parent of ${nameB} (Gen ${lineage.genB + 1}).`,
      };
    }
    if (birthA !== null && birthB !== null) {
      if (birthB <= birthA) {
        return {
          valid: false,
          error: `Date conflict: ${nameA} (born ${birthA}) cannot be the ${relationshipLabel(type).toLowerCase()} of ${nameB} (born ${birthB}).`,
        };
      }
      if (type === 'biological_parent' && birthB - birthA < 10) {
        return {
          valid: true,
          warning: `Unusual age gap between biological parent (${birthA}) and child (${birthB}). Please double-check birth dates.`,
        };
      }
      if (type === 'biological_parent' && birthB - birthA > 65) {
        return {
          valid: true,
          warning: `Large age gap (${birthB - birthA} years) between ${nameA} (${birthA}) and ${nameB} (${birthB}). Please double-check dates.`,
        };
      }
    }
    if (deathA !== null && birthB !== null) {
      const allowedPosthumous = type === 'biological_parent' ? 1 : 0;
      if (birthB > deathA + allowedPosthumous) {
        return {
          valid: false,
          error: `Date conflict: ${nameB} (born ${birthB}) was born after ${nameA} died (${deathA}).`,
        };
      }
    }
  }

  // 2. Twin relationships
  if (type === 'twin') {
    if (lineage?.aIsAncestorOfB || lineage?.bIsAncestorOfA) {
      return {
        valid: false,
        error: `Generation conflict: ${nameA} and ${nameB} are in an ancestor-descendant line and cannot be twins.`,
      };
    }
    if (lineage?.sameComponent && lineage.genA !== lineage.genB) {
      return {
        valid: false,
        error: `Generation conflict: Twins must belong to the same generation (${nameA} is Gen ${lineage.genA + 1}, ${nameB} is Gen ${lineage.genB + 1}).`,
      };
    }
    if (birthA !== null && birthB !== null && Math.abs(birthA - birthB) > 1) {
      return {
        valid: false,
        error: `Date conflict: Twins must share the same birth year (found ${nameA}: ${birthA} and ${nameB}: ${birthB}).`,
      };
    }
  }

  // 3. Sibling relationships
  if (type === 'sibling') {
    if (lineage?.aIsAncestorOfB || lineage?.bIsAncestorOfA) {
      return {
        valid: false,
        error: `Generation conflict: ${nameA} and ${nameB} are in an ancestor-descendant line and cannot be siblings.`,
      };
    }
    if (lineage?.sameComponent && lineage.genA !== lineage.genB) {
      return {
        valid: true,
        warning: `Generation notice: ${nameA} (Gen ${lineage.genA + 1}) and ${nameB} (Gen ${lineage.genB + 1}) are currently in different generations.`,
      };
    }
  }

  // 4. Spouse / Partner relationships
  if (type === 'spouse' || type === 'partner') {
    if (lineage?.aIsAncestorOfB || lineage?.bIsAncestorOfA) {
      return {
        valid: false,
        error: `Generation conflict: A direct ancestor and descendant (${nameA} & ${nameB}) cannot be linked as ${relationshipLabel(type).toLowerCase()}s.`,
      };
    }
    if (deathA !== null && birthB !== null && deathA < birthB) {
      return {
        valid: false,
        error: `Date conflict: ${nameA} died (${deathA}) before ${nameB} was born (${birthB}).`,
      };
    }
    if (deathB !== null && birthA !== null && deathB < birthA) {
      return {
        valid: false,
        error: `Date conflict: ${nameB} died (${deathB}) before ${nameA} was born (${birthA}).`,
      };
    }
    if (lineage?.sameComponent && Math.abs(lineage.genA - lineage.genB) >= 2) {
      return {
        valid: true,
        warning: `Generation notice: ${nameA} (Gen ${lineage.genA + 1}) and ${nameB} (Gen ${lineage.genB + 1}) are ${Math.abs(lineage.genA - lineage.genB)} generations apart.`,
      };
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
