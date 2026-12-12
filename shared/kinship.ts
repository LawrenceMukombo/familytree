import type { Person, Relationship } from './types.ts';
import { PARENT_LIKE_TYPES, relationshipLabel } from './validation.ts';

export interface KinshipStep {
  fromId: string;
  toId: string;
  direction: 'up' | 'down' | 'partner' | 'sibling' | 'other';
  label: string;
}

export interface KinshipResult {
  steps: KinshipStep[];
  finalLabel: string; // e.g. "Grandfather", "First Cousin", "Sister-in-law"
  summarySentence: string; // e.g. "Kapula is the Grandfather of Mercy."
}

function genderPick(person: Person | undefined, male: string, female: string, neutral: string): string {
  const g = (person?.sexGender || '').trim().toLowerCase();
  if (g === 'male' || g === 'm') return male;
  if (g === 'female' || g === 'f') return female;
  return neutral;
}

function ordinal(n: number): string {
  const names = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];
  return names[n] || `${n}th`;
}

function removedText(r: number): string {
  if (r === 0) return '';
  if (r === 1) return ' once removed';
  if (r === 2) return ' twice removed';
  return ` ${r} times removed`;
}

function classifyBloodline(up: number, down: number, personA?: Person): string {
  if (up === 0 && down === 1) return genderPick(personA, 'Father', 'Mother', 'Parent');
  if (up === 1 && down === 0) return genderPick(personA, 'Son', 'Daughter', 'Child');

  if (up === 0 && down === 2) return genderPick(personA, 'Grandfather', 'Grandmother', 'Grandparent');
  if (up === 2 && down === 0) return genderPick(personA, 'Grandson', 'Granddaughter', 'Grandchild');

  if (up === 0 && down >= 3) {
    const greats = 'Great-'.repeat(down - 2);
    return `${greats}${genderPick(personA, 'Grandfather', 'Grandmother', 'Grandparent')}`;
  }
  if (up >= 3 && down === 0) {
    const greats = 'Great-'.repeat(up - 2);
    return `${greats}${genderPick(personA, 'Grandson', 'Granddaughter', 'Grandchild')}`;
  }

  if (up === 1 && down === 1) return genderPick(personA, 'Brother', 'Sister', 'Sibling');

  if (up === 1 && down === 2) return genderPick(personA, 'Uncle', 'Aunt', 'Aunt / Uncle');
  if (up === 2 && down === 1) return genderPick(personA, 'Nephew', 'Niece', 'Niece / Nephew');

  if (up === 1 && down >= 3) {
    const greats = 'Great-'.repeat(down - 2);
    return `${greats}${genderPick(personA, 'Uncle', 'Aunt', 'Aunt / Uncle')}`;
  }
  if (up >= 3 && down === 1) {
    const greats = 'Great-'.repeat(up - 2);
    return `${greats}${genderPick(personA, 'Nephew', 'Niece', 'Niece / Nephew')}`;
  }

  if (up >= 2 && down >= 2) {
    const degree = Math.min(up, down) - 1;
    const removed = Math.abs(up - down);
    return `${ordinal(degree)} Cousin${removedText(removed)}`;
  }

  return 'Relative';
}

export function computeKinship(
  personAId: string,
  personBId: string,
  people: Person[],
  relationships: Relationship[]
): KinshipResult | null {
  if (!personAId || !personBId || personAId === personBId) return null;

  const personMap = new Map(people.map((p) => [p.id, p]));
  const personA = personMap.get(personAId);
  const personB = personMap.get(personBId);
  if (!personA || !personB) return null;

  const adj = new Map<string, Array<{ to: string; direction: KinshipStep['direction']; label: string }>>();
  for (const p of people) adj.set(p.id, []);

  for (const r of relationships) {
    const lbl = relationshipLabel(r.type);
    if (PARENT_LIKE_TYPES.includes(r.type)) {
      // A is parent of B: going A -> B goes DOWN a generation; going B -> A goes UP a generation
      adj.get(r.personAId)?.push({ to: r.personBId, direction: 'down', label: `${lbl} of` });
      adj.get(r.personBId)?.push({ to: r.personAId, direction: 'up', label: `Child of (${lbl})` });
    } else if (r.type === 'partner' || r.type === 'spouse') {
      adj.get(r.personAId)?.push({ to: r.personBId, direction: 'partner', label: lbl });
      adj.get(r.personBId)?.push({ to: r.personAId, direction: 'partner', label: lbl });
    } else if (r.type === 'sibling' || r.type === 'twin') {
      const sLbl = r.type === 'twin' ? 'Twin of' : 'Sibling of';
      adj.get(r.personAId)?.push({ to: r.personBId, direction: 'sibling', label: sLbl });
      adj.get(r.personBId)?.push({ to: r.personAId, direction: 'sibling', label: sLbl });
    } else {
      adj.get(r.personAId)?.push({ to: r.personBId, direction: 'other', label: lbl });
      adj.get(r.personBId)?.push({ to: r.personAId, direction: 'other', label: lbl });
    }
  }

  // BFS for shortest path from A to B
  const visited = new Set<string>([personAId]);
  const queue: Array<{ id: string; steps: KinshipStep[] }> = [{ id: personAId, steps: [] }];
  let foundSteps: KinshipStep[] | null = null;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.id === personBId) {
      foundSteps = cur.steps;
      break;
    }
    for (const edge of adj.get(cur.id) || []) {
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        queue.push({
          id: edge.to,
          steps: [...cur.steps, { fromId: cur.id, toId: edge.to, direction: edge.direction, label: edge.label }],
        });
      }
    }
  }

  if (!foundSteps || foundSteps.length === 0) return null;

  // Interpret final relationship of Person A to Person B
  const dirs = foundSteps.map((s) => s.direction);
  let finalLabel = 'Relative';

  if (dirs.length === 1 && dirs[0] === 'partner') {
    const isSpouse = foundSteps[0].label.toLowerCase().includes('spouse');
    finalLabel = isSpouse ? genderPick(personA, 'Husband', 'Wife', 'Spouse') : 'Partner';
  } else if (dirs.length === 1 && dirs[0] === 'sibling') {
    const isTwin = foundSteps[0].label.toLowerCase().includes('twin');
    finalLabel = isTwin
      ? genderPick(personA, 'Twin Brother', 'Twin Sister', 'Twin')
      : genderPick(personA, 'Brother', 'Sister', 'Sibling');
  } else if (dirs.every((d) => d === 'up' || d === 'down' || d === 'sibling')) {
    // Pure bloodline / adoptive lineage path:
    // Verify it is a clean ascent (up*) then optional sibling then descent (down*)
    let up = 0;
    let down = 0;
    let phase: 'up' | 'down' = 'up';
    let clean = true;

    for (const d of dirs) {
      if (d === 'sibling') {
        up += 1;
        down += 1;
        phase = 'down';
      } else if (d === 'up') {
        if (phase === 'down') {
          clean = false;
          break;
        }
        up += 1;
      } else if (d === 'down') {
        phase = 'down';
        down += 1;
      }
    }
    finalLabel = clean ? classifyBloodline(up, down, personA) : `Extended Relative (${dirs.length} steps)`;
  } else if (dirs.filter((d) => d === 'partner').length === 1 && !dirs.includes('other')) {
    // Exactly one marriage/partner link along the path (in-laws & by-marriage relatives)
    const pIdx = dirs.indexOf('partner');
    const before = dirs.slice(0, pIdx);
    const after = dirs.slice(pIdx + 1);

    if (before.length === 0 && after.length === 1 && after[0] === 'up') {
      // A is partner of B's child -> A is Child-in-law of B
      finalLabel = genderPick(personA, 'Son-in-law', 'Daughter-in-law', 'Child-in-law');
    } else if (before.length === 1 && before[0] === 'down' && after.length === 0) {
      // A is parent of B's partner -> A is Parent-in-law of B
      finalLabel = genderPick(personA, 'Father-in-law', 'Mother-in-law', 'Parent-in-law');
    } else if (
      (before.length === 0 && ((after.length === 2 && after[0] === 'up' && after[1] === 'down') || (after.length === 1 && after[0] === 'sibling'))) ||
      (after.length === 0 && ((before.length === 2 && before[0] === 'up' && before[1] === 'down') || (before.length === 1 && before[0] === 'sibling')))
    ) {
      finalLabel = genderPick(personA, 'Brother-in-law', 'Sister-in-law', 'Sibling-in-law');
    } else if (before.length === 0 && after.length === 3 && after[0] === 'up' && after[1] === 'down' && after[2] === 'down') {
      // A is partner of B's aunt/uncle -> Aunt/Uncle by marriage
      finalLabel = `${genderPick(personA, 'Uncle', 'Aunt', 'Aunt / Uncle')} (by marriage)`;
    } else if (before.length === 2 && before[0] === 'up' && before[1] === 'up' && after.length === 0) {
      finalLabel = `${genderPick(personA, 'Grandson-in-law', 'Granddaughter-in-law', 'Grandchild-in-law')}`;
    } else if (before.length === 0 && after.length === 2 && after[0] === 'down' && after[1] === 'down') {
      finalLabel = `${genderPick(personA, 'Grandfather-in-law', 'Grandmother-in-law', 'Grandparent-in-law')}`;
    } else {
      finalLabel = `Relative by marriage (${dirs.length} steps)`;
    }
  } else {
    finalLabel = `Connected Relative (${dirs.length} steps)`;
  }

  return {
    steps: foundSteps,
    finalLabel,
    summarySentence: `${personA.displayName} is the ${finalLabel} of ${personB.displayName}.`,
  };
}
