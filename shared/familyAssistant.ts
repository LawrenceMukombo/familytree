import type { LifeEvent, Person, Relationship, SourceRecord, Story } from './types.ts';
import { computeAgeLabel, formatUncertainDate, PARENT_LIKE_TYPES, relationshipLabel } from './validation.ts';
import { computeKinship } from './kinship.ts';
import { compareByBirthOrder, computeGenealogyLayout } from './treeLayout.ts';

export interface AssistantContext {
  treeName: string;
  people: Person[];
  relationships: Relationship[];
  events: LifeEvent[];
  stories: Story[];
  sources: SourceRecord[];
}

export interface AssistantReply {
  answer: string;
  relatedPersonIds?: string[];
  followUpSuggestions?: string[];
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Finds all people mentioned in a user's natural-language question, matching full names,
 * first/surname parts, and aliases — ordered by position in the question so "A related to B"
 * preserves A then B!
 */
export function findMentionedPeople(question: string, people: Person[]): Person[] {
  const qNorm = ` ${normalize(question)} `;
  const hits: Array<{ person: Person; index: number; matchLen: number; priority: number }> = [];

  for (const p of people) {
    const weightedCandidates: Array<{ term: string; priority: number }> = [
      { term: normalize(p.displayName || ''), priority: 3 },
      ...p.aliases.map((a) => ({ term: normalize(a || ''), priority: 2 })),
      { term: normalize(p.givenName || ''), priority: 2 },
      { term: normalize(p.familyName || ''), priority: 1 },
    ].filter((c) => c.term.length >= 2);

    // Keep highest priority per unique term, longest first
    const byTerm = new Map<string, number>();
    for (const c of weightedCandidates) {
      byTerm.set(c.term, Math.max(byTerm.get(c.term) || 0, c.priority));
    }

    let bestHit: { index: number; matchLen: number; priority: number } | null = null;
    for (const [term, priority] of byTerm.entries()) {
      const idx = qNorm.indexOf(` ${term} `);
      if (idx !== -1) {
        if (
          !bestHit ||
          priority > bestHit.priority ||
          (priority === bestHit.priority && term.length > bestHit.matchLen)
        ) {
          bestHit = { index: idx, matchLen: term.length, priority };
        }
      }
    }

    if (bestHit) {
      hits.push({ person: p, index: bestHit.index, matchLen: bestHit.matchLen, priority: bestHit.priority });
    }
  }

  // Prefer highest-priority & longest matches first when resolving overlapping spans, then restore question order
  hits.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (b.matchLen !== a.matchLen) return b.matchLen - a.matchLen;
    return a.index - b.index;
  });

  const selected: Array<{ person: Person; start: number; end: number }> = [];
  for (const h of hits) {
    const start = h.index;
    const end = h.index + h.matchLen;
    const overlaps = selected.some((s) => !(end <= s.start || start >= s.end));
    if (!overlaps && !selected.some((s) => s.person.id === h.person.id)) {
      selected.push({ person: h.person, start, end });
    }
  }

  selected.sort((a, b) => a.start - b.start);
  return selected.map((s) => s.person);
}

function getChildren(personId: string, people: Person[], relationships: Relationship[]): Person[] {
  const childIds = new Set(
    relationships
      .filter((r) => PARENT_LIKE_TYPES.includes(r.type) && r.personAId === personId)
      .map((r) => r.personBId)
  );
  return people.filter((p) => childIds.has(p.id)).sort(compareByBirthOrder);
}

function getParents(personId: string, people: Person[], relationships: Relationship[]): Person[] {
  const parentIds = new Set(
    relationships
      .filter((r) => PARENT_LIKE_TYPES.includes(r.type) && r.personBId === personId)
      .map((r) => r.personAId)
  );
  return people.filter((p) => parentIds.has(p.id));
}

function getPartners(personId: string, people: Person[], relationships: Relationship[]): Person[] {
  const partnerIds = new Set<string>();
  for (const r of relationships) {
    if (r.type === 'partner' || r.type === 'spouse') {
      if (r.personAId === personId) partnerIds.add(r.personBId);
      else if (r.personBId === personId) partnerIds.add(r.personAId);
    }
  }
  return people.filter((p) => partnerIds.has(p.id));
}

function getSiblings(personId: string, people: Person[], relationships: Relationship[]): Person[] {
  const sibIds = new Set<string>();
  for (const r of relationships) {
    if (r.type === 'sibling') {
      if (r.personAId === personId) sibIds.add(r.personBId);
      else if (r.personBId === personId) sibIds.add(r.personAId);
    }
  }
  const parents = getParents(personId, people, relationships);
  for (const parent of parents) {
    for (const child of getChildren(parent.id, people, relationships)) {
      if (child.id !== personId) sibIds.add(child.id);
    }
  }
  return people.filter((p) => sibIds.has(p.id)).sort(compareByBirthOrder);
}

/**
 * 100% offline, privacy-preserving on-device Family Tree Assistant.
 * Never fabricates missing facts and never sends personal data to external servers.
 */
export function answerFamilyQuestion(question: string, ctx: AssistantContext): AssistantReply {
  const q = normalize(question);
  const { people, relationships, stories, sources, treeName } = ctx;

  if (!q) {
    return {
      answer: `Ask me anything about ${treeName} — how two relatives are related, when or where someone was born, their children, siblings, parents, or stories. I work completely offline!`,
    };
  }

  if (people.length === 0) {
    return {
      answer: `Your "${treeName}" tree does not have any people yet. Add a starting person first, and then I can answer questions about your family!`,
    };
  }

  const mentioned = findMentionedPeople(question, people);

  // 1. Relationship between TWO people
  if (
    mentioned.length >= 2 &&
    (q.includes('relat') || q.includes('connect') || q.includes('who is') || q.includes('what is') || q.includes('between'))
  ) {
    const [a, b] = mentioned;
    const kinship = computeKinship(a.id, b.id, people, relationships);
    if (!kinship) {
      return {
        answer: `No direct connection path is recorded yet between **${a.displayName}** and **${b.displayName}** in ${treeName}.`,
        relatedPersonIds: [a.id, b.id],
      };
    }
    const nameOf = (id: string) => people.find((p) => p.id === id)?.displayName || 'Relative';
    const pathLines = kinship.steps
      .map((s, i) => `${i + 1}. ${nameOf(s.fromId)} — ${s.label} — ${nameOf(s.toId)}`)
      .join('\n');
    return {
      answer: `**${kinship.summarySentence}**\n\nPath (${kinship.steps.length} step${kinship.steps.length === 1 ? '' : 's'}):\n${pathLines}`,
      relatedPersonIds: [a.id, b.id],
      followUpSuggestions: [`Tell me about ${a.displayName}`, `Who are ${b.displayName}'s parents?`],
    };
  }

  // 2. Single-person targeted questions
  if (mentioned.length >= 1) {
    const p = mentioned[0];

    // Birth date / Age / Death date / Birthplace
    if (
      q.includes('born') ||
      q.includes('birth') ||
      q.includes('dob') ||
      q.includes('age') ||
      q.includes('how old') ||
      q.includes('die') ||
      q.includes('death') ||
      q.includes('where')
    ) {
      const dob = formatUncertainDate(p.birthDate);
      const age = computeAgeLabel(p.birthDate, p.deathDate, p.lifeStatus);
      const parts: string[] = [];
      parts.push(`**${p.displayName}** (${p.sexGender || 'Gender not specified'}, ${p.lifeStatus}):`);
      parts.push(`• Birth date: ${dob}${age ? ` (${age})` : ''}`);
      parts.push(`• Birthplace: ${p.birthPlace || 'Not yet researched'}`);
      if (p.lifeStatus === 'deceased') {
        parts.push(`• Death date: ${formatUncertainDate(p.deathDate)}`);
        if (p.deathPlace) parts.push(`• Death place: ${p.deathPlace}`);
      }
      return {
        answer: parts.join('\n'),
        relatedPersonIds: [p.id],
        followUpSuggestions: [`Who are ${p.displayName}'s children?`, `Who are ${p.displayName}'s siblings?`],
      };
    }

    // Children / Kids / Sons / Daughters
    if (q.includes('child') || q.includes('kid') || q.includes('son') || q.includes('daughter') || q.includes('offspring')) {
      const kids = getChildren(p.id, people, relationships);
      if (kids.length === 0) {
        return {
          answer: `No children are currently recorded for **${p.displayName}**.`,
          relatedPersonIds: [p.id],
        };
      }
      const list = kids
        .map((k, i) => `${i + 1}. **${k.displayName}** (b. ${formatUncertainDate(k.birthDate)})`)
        .join('\n');
      return {
        answer: `**${p.displayName}** has **${kids.length}** recorded ${kids.length === 1 ? 'child' : 'children'} (in birth order):\n${list}`,
        relatedPersonIds: [p.id, ...kids.map((k) => k.id)],
      };
    }

    // Grandchildren
    if (q.includes('grandchild') || q.includes('grandson') || q.includes('granddaughter')) {
      const kids = getChildren(p.id, people, relationships);
      const grandkids = new Map<string, Person>();
      for (const k of kids) {
        for (const gk of getChildren(k.id, people, relationships)) {
          grandkids.set(gk.id, gk);
        }
      }
      const list = Array.from(grandkids.values()).sort(compareByBirthOrder);
      if (list.length === 0) {
        return { answer: `No grandchildren are recorded yet for **${p.displayName}**.`, relatedPersonIds: [p.id] };
      }
      return {
        answer: `**${p.displayName}** has **${list.length}** recorded grandchild${list.length === 1 ? '' : 'ren'}:\n${list.map((g, i) => `${i + 1}. ${g.displayName}`).join('\n')}`,
        relatedPersonIds: [p.id, ...list.map((g) => g.id)],
      };
    }

    // Parents / Father / Mother
    if (q.includes('parent') || q.includes('father') || q.includes('mother') || q.includes('dad') || q.includes('mom')) {
      const parents = getParents(p.id, people, relationships);
      if (parents.length === 0) {
        return {
          answer: `No parents are recorded yet for **${p.displayName}**.`,
          relatedPersonIds: [p.id],
        };
      }
      return {
        answer: `Recorded parent(s) of **${p.displayName}**: ${parents.map((x) => `**${x.displayName}**`).join(' and ')}.`,
        relatedPersonIds: [p.id, ...parents.map((x) => x.id)],
      };
    }

    // Siblings / Brothers / Sisters
    if (q.includes('sibling') || q.includes('brother') || q.includes('sister')) {
      const sibs = getSiblings(p.id, people, relationships);
      if (sibs.length === 0) {
        return {
          answer: `No siblings are currently recorded for **${p.displayName}**.`,
          relatedPersonIds: [p.id],
        };
      }
      return {
        answer: `**${p.displayName}** has **${sibs.length}** recorded sibling${sibs.length === 1 ? '' : 's'}:\n${sibs.map((s, i) => `${i + 1}. ${s.displayName}`).join('\n')}`,
        relatedPersonIds: [p.id, ...sibs.map((s) => s.id)],
      };
    }

    // Spouse / Partner / Married
    if (q.includes('spouse') || q.includes('partner') || q.includes('married') || q.includes('wife') || q.includes('husband')) {
      const partners = getPartners(p.id, people, relationships);
      if (partners.length === 0) {
        return {
          answer: `No spouse or partner is currently recorded for **${p.displayName}**.`,
          relatedPersonIds: [p.id],
        };
      }
      return {
        answer: `Recorded partner(s) / spouse(s) of **${p.displayName}**: ${partners.map((x) => `**${x.displayName}**`).join(', ')}.`,
        relatedPersonIds: [p.id, ...partners.map((x) => x.id)],
      };
    }

    // Stories about this person
    if (q.includes('stor') || q.includes('memor')) {
      const pStories = stories.filter((s) => s.personIds.includes(p.id));
      if (pStories.length === 0) {
        return { answer: `No stories are linked to **${p.displayName}** yet.`, relatedPersonIds: [p.id] };
      }
      return {
        answer: `Stories linked to **${p.displayName}** (${pStories.length}):\n${pStories.map((s) => `• **${s.title}**: ${s.body.slice(0, 140)}${s.body.length > 140 ? '…' : ''}`).join('\n')}`,
        relatedPersonIds: [p.id],
      };
    }

    // Default full person profile summary ("Tell me about X")
    const parents = getParents(p.id, people, relationships);
    const partners = getPartners(p.id, people, relationships);
    const kids = getChildren(p.id, people, relationships);
    const sibs = getSiblings(p.id, people, relationships);
    const age = computeAgeLabel(p.birthDate, p.deathDate, p.lifeStatus);

    const lines = [
      `**${p.displayName}**${p.aliases.length > 0 ? ` (also known as ${p.aliases.join(', ')})` : ''}`,
      `• Status: ${p.sexGender || 'Gender N/A'} · ${p.lifeStatus}${age ? ` · ${age}` : ''}`,
      `• Birth: ${formatUncertainDate(p.birthDate)}${p.birthPlace ? ` in ${p.birthPlace}` : ''}`,
    ];
    if (parents.length > 0) lines.push(`• Parents: ${parents.map((x) => x.displayName).join(', ')}`);
    if (partners.length > 0) lines.push(`• Partner(s): ${partners.map((x) => x.displayName).join(', ')}`);
    if (sibs.length > 0) lines.push(`• Siblings (${sibs.length}): ${sibs.map((x) => x.displayName).join(', ')}`);
    if (kids.length > 0) lines.push(`• Children (${kids.length}): ${kids.map((x) => x.displayName).join(', ')}`);
    if (p.notes) lines.push(`• Notes: ${p.notes.slice(0, 180)}${p.notes.length > 180 ? '…' : ''}`);

    return {
      answer: lines.join('\n'),
      relatedPersonIds: [p.id],
    };
  }

  // 3. Tree-wide statistics & generation queries
  const layout = computeGenealogyLayout({ people, relationships, collapsedIds: new Set() });

  const genMatch = q.match(/generation\s*(\d+)|gen\s*(\d+)/);
  if (genMatch) {
    const genNum = Number(genMatch[1] || genMatch[2]);
    const inGen = people.filter((p) => (layout.nodes[p.id]?.generation ?? 0) === genNum - 1);
    if (inGen.length === 0) {
      return { answer: `There are currently no people in Generation ${genNum} (this tree has ${layout.maxGeneration + 1} generations).` };
    }
    return {
      answer: `**Generation ${genNum}** has **${inGen.length}** people:\n${inGen.map((p) => `• ${p.displayName}`).join('\n')}`,
      relatedPersonIds: inGen.map((p) => p.id),
    };
  }

  if (q.includes('how many') || q.includes('summary') || q.includes('overview') || q.includes('stats') || q.includes('generation')) {
    const living = people.filter((p) => p.lifeStatus === 'living').length;
    const deceased = people.filter((p) => p.lifeStatus === 'deceased').length;
    return {
      answer: `**${treeName} Overview:**\n• Total people: **${people.length}** (${living} living, ${deceased} deceased)\n• Generations: **${layout.maxGeneration + 1}**\n• Relationships: **${relationships.length}**\n• Stories: **${stories.length}** · Sources: **${sources.length}**`,
    };
  }

  if (q.includes('missing') || q.includes('unknown') || q.includes('research')) {
    const missingDob = people.filter((p) => !p.birthDate?.date);
    return {
      answer: `**${missingDob.length}** people currently have a birth date marked as unknown or not yet researched: ${missingDob.slice(0, 8).map((p) => p.displayName).join(', ')}${missingDob.length > 8 ? ` (and ${missingDob.length - 8} more)` : ''}.`,
    };
  }

  if (q.includes('born in') || q.includes('from ')) {
    const placeToken = q.split(/born in|from /).pop()?.trim() || '';
    if (placeToken.length >= 2) {
      const matches = people.filter(
        (p) => p.birthPlace.toLowerCase().includes(placeToken) || p.deathPlace.toLowerCase().includes(placeToken)
      );
      if (matches.length > 0) {
        return {
          answer: `People with **"${placeToken}"** recorded in their birthplace/death place (${matches.length}):\n${matches.map((p) => `• ${p.displayName} (${p.birthPlace || p.deathPlace})`).join('\n')}`,
          relatedPersonIds: matches.map((p) => p.id),
        };
      }
    }
  }

  if (q.includes('stor')) {
    if (stories.length === 0) return { answer: 'No family stories have been added to this tree yet.' };
    return {
      answer: `There are **${stories.length}** family stories in ${treeName}:\n${stories.slice(0, 6).map((s) => `• **${s.title}** (by ${s.createdByName})`).join('\n')}`,
    };
  }

  // Helpful fallback with real names from the tree
  const sampleA = people[0]?.displayName || 'Kapula';
  const sampleB = people[1]?.displayName;
  return {
    answer: `I couldn't match a specific person or question in "${question}". Try asking:\n• "How is ${sampleA} related to ${sampleB || 'another relative'}?"\n• "When was ${sampleA} born?"\n• "Who are ${sampleA}'s children?"\n• "Who is in Generation 2?"\n• "How many people are in the tree?"`,
  };
}

export function getSuggestedQuestions(people: Person[]): string[] {
  if (people.length === 0) return ['How many people are in the tree?'];
  const first = people[0].displayName;
  const second = people[1]?.displayName;
  const suggestions = [
    second ? `How is ${first} related to ${second}?` : `Tell me about ${first}`,
    `When was ${first} born?`,
    `Who are ${first}'s children?`,
    'How many generations and people are in the tree?',
  ];
  return suggestions;
}
