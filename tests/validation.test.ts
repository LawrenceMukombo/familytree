import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampMediaVisibility,
  computeFieldDiffs,
  findPotentialDuplicates,
  formatUncertainDate,
  isVisibilityAllowedForRole,
  validateCustomFieldValues,
  validatePersonDates,
  validateRelationship,
} from '../shared/validation.ts';
import { stripJpegExif } from '../server/routes/media.ts';
import { computeGenealogyLayout } from '../shared/treeLayout.ts';
import { renderTreePosterSvg } from '../shared/treePrintRenderer.ts';
import { computeKinship } from '../shared/kinship.ts';
import { answerFamilyQuestion } from '../shared/familyAssistant.ts';
import { formatPlaceHierarchy, parsePlaceHierarchy } from '../shared/places.ts';
import type { CustomFieldDefinition, Person, Relationship } from '../shared/types.ts';

test('media visibility is clamped so it never exceeds linked record visibility', () => {
  assert.equal(clampMediaVisibility('shared_explicit', 'tree_members'), 'tree_members');
  assert.equal(clampMediaVisibility('tree_members', 'private_owner'), 'private_owner');
  assert.equal(clampMediaVisibility('private_owner', 'tree_members'), 'private_owner');
});

test('role-based visibility enforcement protects private and adult-only records', () => {
  assert.equal(isVisibilityAllowedForRole('private_owner', 'owner'), true);
  assert.equal(isVisibilityAllowedForRole('private_owner', 'editor'), false);
  assert.equal(isVisibilityAllowedForRole('tree_excluding_youth', 'youth'), false);
  assert.equal(isVisibilityAllowedForRole('tree_excluding_youth', 'viewer'), true);
});

test('uncertain dates format cleanly and catch impossible birth/death order', () => {
  assert.equal(formatUncertainDate({ precision: 'not_researched' }), 'Not yet researched');
  assert.equal(formatUncertainDate({ precision: 'approximate', date: '1942' }), 'About 1942');
  assert.ok(
    validatePersonDates(
      { precision: 'year_only', date: '1980' },
      { precision: 'year_only', date: '1970' }
    )
  );
  assert.equal(
    validatePersonDates(
      { precision: 'year_only', date: '1950' },
      { precision: 'unknown' }
    ),
    null
  );
});

test('relationship validator supports flexible families and blocks impossible biological paradoxes', () => {
  const selfLink = validateRelationship('p1', 'p1', 'sibling');
  assert.equal(selfLink.valid, false);

  const bioParadox = validateRelationship(
    'p1',
    'p2',
    'biological_parent',
    { precision: 'year_only', date: '2000' },
    { precision: 'year_only', date: '1990' }
  );
  assert.equal(bioParadox.valid, false);

  const chosen = validateRelationship('p1', 'p2', 'chosen_family');
  assert.equal(chosen.valid, true);

  // Generation cycle & parent-after-death & twin year mismatch & spouse death-before-birth
  const cycle = validateRelationship('child1', 'grandparent1', 'biological_parent', null, null, {
    existingRelationships: [
      { personAId: 'grandparent1', personBId: 'parent1', type: 'biological_parent' },
      { personAId: 'parent1', personBId: 'child1', type: 'biological_parent' },
    ],
  });
  assert.equal(cycle.valid, false);

  const afterDeath = validateRelationship(
    'parent1',
    'child1',
    'biological_parent',
    { precision: 'year_only', date: '1940' },
    { precision: 'year_only', date: '1995' },
    { personADeath: { precision: 'year_only', date: '1990' } }
  );
  assert.equal(afterDeath.valid, false);

  const twinMismatch = validateRelationship(
    't1',
    't2',
    'twin',
    { precision: 'year_only', date: '1990' },
    { precision: 'year_only', date: '1995' }
  );
  assert.equal(twinMismatch.valid, false);

  const spouseImpossible = validateRelationship(
    's1',
    's2',
    'spouse',
    { precision: 'year_only', date: '1920' },
    { precision: 'year_only', date: '1980' },
    { personADeath: { precision: 'year_only', date: '1970' } }
  );
  assert.equal(spouseImpossible.valid, false);
});

test('custom field validation validates active types and preserves retired fields', () => {
  const defs: CustomFieldDefinition[] = [
    {
      id: 'cf1',
      treeId: 't1',
      fieldKey: 'clan',
      label: 'Clan',
      helpText: '',
      targetScope: 'person',
      fieldType: 'single_select',
      options: ['Akan', 'Ashanti'],
      displayOrder: 0,
      visibility: 'tree_members',
      retired: false,
      createdBy: 'u1',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'cf2',
      treeId: 't1',
      fieldKey: 'old_village',
      label: 'Old Village',
      helpText: '',
      targetScope: 'person',
      fieldType: 'single_select',
      options: ['Kumasi'],
      displayOrder: 1,
      visibility: 'tree_members',
      retired: true,
      createdBy: 'u1',
      createdAt: '',
      updatedAt: '',
    },
  ];

  assert.equal(validateCustomFieldValues({ clan: 'Akan', old_village: 'LegacyValue' }, defs).valid, true);
  assert.equal(validateCustomFieldValues({ clan: 'InvalidOption' }, defs).valid, false);
});

test('field diff computation detects exact differing fields for sync conflict resolution', () => {
  const diffs = computeFieldDiffs(
    { displayName: 'Amara Okafor', notes: 'Local note' },
    { displayName: 'Amara Okafor', notes: 'Server note' },
    ['displayName', 'notes']
  );
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].field, 'notes');
});

test('JPEG EXIF stripper removes APP1 metadata segment cleanly', () => {
  // Synthetic JPEG: SOI (FFD8) + APP1 (FFE1, length 6, 'Exif') + SOS (FFDA) + payload + EOI (FFD9)
  const jpegWithExif = Buffer.from([
    0xff, 0xd8,
    0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66,
    0xff, 0xda, 0x01, 0x02, 0xff, 0xd9,
  ]);
  const res = stripJpegExif(jpegWithExif);
  assert.equal(res.stripped, true);
  assert.equal(res.cleaned.includes(Buffer.from('Exif')), false);
  assert.equal(res.cleaned[0], 0xff);
  assert.equal(res.cleaned[1], 0xd8);
});

test('genealogy layout places partners side-by-side, orders siblings by birth date, and collapses branches', () => {
  const mkPerson = (id: string, name: string, birthYear?: string): Person => ({
    id,
    treeId: 't1',
    displayName: name,
    givenName: name,
    middleName: '',
    otherNames: '',
    familyName: 'Kapula',
    aliases: [],
    sexGender: '',
    lifeStatus: 'living',
    birthDate: birthYear ? { precision: 'year_only', date: birthYear } : { precision: 'not_researched' },
    birthPlace: '',
    deathDate: { precision: 'not_applicable' },
    deathPlace: '',
    notes: '',
    visibility: 'tree_members',
    customValues: {},
    version: 1,
    createdBy: 'u1',
    createdAt: '',
    updatedAt: '',
    updatedBy: 'u1',
  });

  const people = [
    mkPerson('p_dad', 'Father Kapula', '1940'),
    mkPerson('p_mom', 'Mother Kapula', '1944'),
    mkPerson('p_young', 'Youngest Child', '1975'),
    mkPerson('p_old', 'Oldest Child', '1965'),
    mkPerson('p_mid', 'Middle Child', '1970'),
    mkPerson('p_grand', 'Grandchild', '1995'),
  ];

  const mkRel = (id: string, a: string, b: string, type: Relationship['type']): Relationship => ({
    id,
    treeId: 't1',
    personAId: a,
    personBId: b,
    type,
    status: 'active',
    confidence: 'verified',
    notes: '',
    sourceIds: [],
    customValues: {},
    version: 1,
    createdBy: 'u1',
    createdAt: '',
    updatedAt: '',
  });

  const relationships = [
    mkRel('r1', 'p_dad', 'p_mom', 'spouse'),
    mkRel('r2', 'p_dad', 'p_young', 'biological_parent'),
    mkRel('r3', 'p_dad', 'p_old', 'biological_parent'),
    mkRel('r4', 'p_dad', 'p_mid', 'biological_parent'),
    mkRel('r5', 'p_old', 'p_grand', 'biological_parent'),
  ];

  const layout = computeGenealogyLayout({
    people,
    relationships,
    collapsedIds: new Set(),
  });

  // Partners on same generation row side-by-side
  assert.equal(layout.nodes.p_dad.generation, 0);
  assert.equal(layout.nodes.p_mom.generation, 0);
  assert.equal(layout.nodes.p_dad.y, layout.nodes.p_mom.y);

  // Siblings ordered chronologically oldest -> middle -> youngest left to right
  assert.ok(layout.nodes.p_old.x < layout.nodes.p_mid.x);
  assert.ok(layout.nodes.p_mid.x < layout.nodes.p_young.x);

  // Grandchild on generation 2 beneath oldest child
  assert.equal(layout.nodes.p_grand.generation, 2);
  assert.equal(layout.nodes.p_dad.descendantCount, 4);

  // Collapsing oldest child hides grandchild
  const collapsed = computeGenealogyLayout({
    people,
    relationships,
    collapsedIds: new Set(['p_old']),
  });
  assert.equal(collapsed.visibleIds.has('p_grand'), false);
  assert.equal(collapsed.visibleIds.has('p_old'), true);

  // Marrying-in partner of a Gen 2 child (no parents of their own) stays on Gen 2, NOT Gen 1
  const peopleWithSpouse = [...people, mkPerson('p_spouse_of_old', 'Alfred', '1963')];
  const relsWithSpouse = [...relationships, mkRel('r6', 'p_spouse_of_old', 'p_old', 'spouse')];
  const withSpouseLayout = computeGenealogyLayout({
    people: peopleWithSpouse,
    relationships: relsWithSpouse,
    collapsedIds: new Set(),
  });
  assert.equal(withSpouseLayout.nodes.p_dad.generation, 0);
  assert.equal(withSpouseLayout.nodes.p_old.generation, 1);
  assert.equal(withSpouseLayout.nodes.p_spouse_of_old.generation, 1);
  assert.equal(withSpouseLayout.nodes.p_old.y, withSpouseLayout.nodes.p_spouse_of_old.y);

  // Explicit birthOrder overrides missing or equal birth dates
  const explicitOrdered = people.map((p) => {
    if (p.id === 'p_young') return { ...p, birthOrder: 1 };
    if (p.id === 'p_mid') return { ...p, birthOrder: 2 };
    if (p.id === 'p_old') return { ...p, birthOrder: 3 };
    return p;
  });
  const explicitLayout = computeGenealogyLayout({
    people: explicitOrdered,
    relationships,
    collapsedIds: new Set(),
  });
  assert.ok(explicitLayout.nodes.p_young.x < explicitLayout.nodes.p_mid.x);
  assert.ok(explicitLayout.nodes.p_mid.x < explicitLayout.nodes.p_old.x);

  // Living Tree grows upward (Gen 1 at base > Gen 2 > Gen 3 in Y coordinates)
  const livingTree = computeGenealogyLayout({ people, relationships, collapsedIds: new Set(), layoutMode: 'living_tree' });
  assert.ok(livingTree.nodes.p_dad.y > livingTree.nodes.p_old.y);
  assert.ok(livingTree.nodes.p_old.y > livingTree.nodes.p_grand.y);

  // Left-to-Right Pedigree grows horizontally (Gen 1 X < Gen 2 X < Gen 3 X)
  const ltr = computeGenealogyLayout({ people, relationships, collapsedIds: new Set(), layoutMode: 'left_to_right' });
  assert.ok(ltr.nodes.p_dad.x < ltr.nodes.p_old.x);
  assert.ok(ltr.nodes.p_old.x < ltr.nodes.p_grand.x);

  // Radial Canopy places all visible nodes and connectors cleanly
  const radial = computeGenealogyLayout({ people, relationships, collapsedIds: new Set(), layoutMode: 'radial' });
  assert.equal(radial.visibleIds.size, people.length);
  assert.ok(radial.connectors.length > 0);
});

test('cascading place formatter and parser round-trip country, province/county/state, and city', () => {
  const zambia = formatPlaceHierarchy({ country: 'Zambia', admin1: 'North-Western', admin2: 'Solwezi', locality: 'Chiefdom' });
  assert.equal(zambia, 'Chiefdom, Solwezi, North-Western, Zambia');
  const parsedZm = parsePlaceHierarchy(zambia);
  assert.equal(parsedZm.country, 'Zambia');
  assert.equal(parsedZm.admin1, 'North-Western');
  assert.equal(parsedZm.admin2, 'Solwezi');
  assert.equal(parsedZm.locality, 'Chiefdom');

  const angola = parsePlaceHierarchy('Luena, Moxico, Angola');
  assert.equal(angola.country, 'Angola');
  assert.equal(angola.admin1, 'Moxico');
  assert.equal(angola.admin2, 'Luena');
});

test('kinship calculator determines final relationships across generations, cousins, and in-laws', () => {
  const mkP = (id: string, name: string, sexGender: string): Person => ({
    id,
    treeId: 't1',
    displayName: name,
    givenName: name,
    middleName: '',
    otherNames: '',
    familyName: 'Kapula',
    aliases: [],
    sexGender,
    lifeStatus: 'living',
    birthDate: { precision: 'not_researched' },
    birthPlace: '',
    deathDate: { precision: 'not_applicable' },
    deathPlace: '',
    notes: '',
    visibility: 'tree_members',
    customValues: {},
    version: 1,
    createdBy: 'u1',
    createdAt: '',
    updatedAt: '',
    updatedBy: 'u1',
  });
  const mkR = (id: string, a: string, b: string, type: Relationship['type']): Relationship => ({
    id,
    treeId: 't1',
    personAId: a,
    personBId: b,
    type,
    status: 'active',
    confidence: 'verified',
    notes: '',
    sourceIds: [],
    customValues: {},
    version: 1,
    createdBy: 'u1',
    createdAt: '',
    updatedAt: '',
  });

  const people = [
    mkP('kapula', 'Kapula', 'Male'),
    mkP('kaa', 'Kaa', 'Female'),
    mkP('nyam', 'Nyamusongo', 'Female'),
    mkP('alfred', 'Alfred', 'Male'),
    mkP('mercy', 'Mercy', 'Female'),
    mkP('cousin', 'Chipo', 'Male'),
  ];
  const rels = [
    mkR('r1', 'kapula', 'kaa', 'biological_parent'),
    mkR('r2', 'kapula', 'nyam', 'biological_parent'),
    mkR('r3', 'alfred', 'kaa', 'spouse'),
    mkR('r4', 'kaa', 'mercy', 'biological_parent'),
    mkR('r5', 'nyam', 'cousin', 'biological_parent'),
  ];

  assert.equal(computeKinship('kapula', 'mercy', people, rels)?.finalLabel, 'Grandfather');
  assert.equal(computeKinship('mercy', 'kapula', people, rels)?.finalLabel, 'Granddaughter');
  assert.equal(computeKinship('kaa', 'nyam', people, rels)?.finalLabel, 'Sister');
  assert.equal(computeKinship('nyam', 'mercy', people, rels)?.finalLabel, 'Aunt');
  assert.equal(computeKinship('mercy', 'cousin', people, rels)?.finalLabel, 'First Cousin');
  assert.equal(computeKinship('alfred', 'kapula', people, rels)?.finalLabel, 'Son-in-law');
  assert.equal(computeKinship('kapula', 'alfred', people, rels)?.finalLabel, 'Father-in-law');

  // Offline AI Family Assistant instant answers
  const ctx = { treeName: 'Kapula Family', people, relationships: rels, events: [], stories: [], sources: [] };
  const relAnswer = answerFamilyQuestion('How is Kapula related to Mercy?', ctx);
  assert.ok(relAnswer.answer.includes('Grandfather'));

  const kidsAnswer = answerFamilyQuestion('Who are Kapula children?', ctx);
  assert.ok(kidsAnswer.answer.includes('Kaa'));
  assert.ok(kidsAnswer.answer.includes('Nyamusongo'));

  const bornAnswer = answerFamilyQuestion('When was Kaa born?', ctx);
  assert.ok(bornAnswer.answer.includes('Not yet researched'));

  const statsAnswer = answerFamilyQuestion('How many people are in the tree?', ctx);
  assert.ok(statsAnswer.answer.includes('6'));

  // Fuzzy duplicate detection catches typos & aliases while penalizing parent/child age gaps
  const dupes = findPotentialDuplicates([
    { id: '1', displayName: 'Nyamusongo Kapula', birthDate: { precision: 'year_only', date: '1970' }, birthPlace: 'Angola' },
    { id: '2', displayName: 'Nyamusonga Kapula', birthDate: { precision: 'year_only', date: '1970' }, birthPlace: 'Angola' },
    { id: '3', displayName: 'Kaa Kapula', aliases: ['Nyayavwa'], birthDate: { precision: 'year_only', date: '1965' } },
    { id: '4', displayName: 'Nyayavwa', birthDate: { precision: 'unknown' } },
  ]);
  assert.ok(dupes.some((d) => d.personAId === '1' && d.personBId === '2' && d.score >= 80));
  assert.ok(dupes.some((d) => d.personAId === '3' && d.personBId === '4' && d.score >= 70));

  // Radial Canopy layout guarantees zero overlapping cards even with 16+ people in a single generation
  const radialPeople = [mkP('root', 'Root Ancestor', 'Male')];
  const radialRels: Relationship[] = [];
  for (let i = 1; i <= 16; i += 1) {
    radialPeople.push(mkP(`c_${i}`, `Child ${i}`, i % 2 === 0 ? 'Female' : 'Male'));
    radialRels.push(mkR(`rc_${i}`, 'root', `c_${i}`, 'biological_parent'));
  }
  const radialLayout = computeGenealogyLayout({
    people: radialPeople,
    relationships: radialRels,
    collapsedIds: new Set(),
    layoutMode: 'radial',
  });
  const radialNodes = Object.values(radialLayout.nodes);
  for (let i = 0; i < radialNodes.length; i += 1) {
    for (let j = i + 1; j < radialNodes.length; j += 1) {
      const a = radialNodes[i];
      const b = radialNodes[j];
      const overlapX = Math.abs(a.x - b.x) < 248;
      const overlapY = Math.abs(a.y - b.y) < 250;
      assert.equal(overlapX && overlapY, false, `Radial cards ${a.personId} and ${b.personId} overlapped`);
    }
  }
});

test('print poster shows full unabbreviated names and displays child counts when a generation is collapsed', () => {
  const mkPrintPerson = (id: string, displayName: string, birthOrder?: number): Person => ({
    id,
    treeId: 't1',
    displayName,
    givenName: '',
    middleName: '',
    otherNames: '',
    familyName: '',
    aliases: [],
    sexGender: 'Male',
    lifeStatus: 'living',
    birthDate: { precision: 'exact', date: '1970-05-12' },
    birthPlace: 'Solwezi, North-Western Province, Zambia',
    deathDate: { precision: 'not_applicable', date: null },
    deathPlace: '',
    nrcNumber: '123456/10/1',
    birthOrder: birthOrder ?? null,
    notes: '',
    visibility: 'tree_members',
    customValues: {},
    version: 1,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  });

  const people: Person[] = [
    mkPrintPerson('p_root', 'Lawrence Mwansa Chanda Mukombo Kapula Senior'),
    mkPrintPerson('p_c1', 'Firstborn Daughter Kapula', 1),
    mkPrintPerson('p_c2', 'Secondborn Son Kapula', 2),
    mkPrintPerson('p_c3', 'Thirdborn Daughter Kapula', 3),
  ];
  const mkPrintRel = (id: string, personAId: string, personBId: string): Relationship => ({
    id,
    treeId: 't1',
    personAId,
    personBId,
    type: 'biological_parent',
    status: 'active',
    confidence: 'verified',
    notes: '',
    sourceIds: [],
    customValues: {},
    version: 1,
    createdBy: 'u1',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  });
  const rels: Relationship[] = [
    mkPrintRel('r1', 'p_root', 'p_c1'),
    mkPrintRel('r2', 'p_root', 'p_c2'),
    mkPrintRel('r3', 'p_root', 'p_c3'),
  ];

  // Collapse Gen 2 (index 1) -> root should show full unabbreviated name AND "▼ 3 Children"
  const poster = renderTreePosterSvg({
    treeName: 'Kapula Family',
    paperSize: 'A0',
    orientation: 'landscape',
    layoutMode: 'top_down',
    colorByGeneration: true,
    hiddenGenerations: new Set([1]),
    people,
    relationships: rels,
  });

  // Full name wrapped cleanly without ellipsis truncation
  assert.ok(poster.svg.includes('Lawrence Mwansa Chanda'));
  assert.ok(poster.svg.includes('Mukombo Kapula Senior'));
  assert.equal(poster.svg.includes('…'), false, 'Print SVG should never truncate names or details with ellipsis');
  // Full details present
  assert.ok(poster.svg.includes('Solwezi, North-Western'));
  assert.ok(poster.svg.includes('NRC: 123456/10/1'));
  // Collapsed generation child count badge on parent
  assert.ok(poster.svg.includes('▼ 3 Children'));
  // Hidden generation children themselves are not rendered
  assert.equal(poster.svg.includes('Firstborn Daughter Kapula'), false);
});
