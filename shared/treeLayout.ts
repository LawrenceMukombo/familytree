import type { Person, Relationship } from './types.ts';
import { extractYear, PARENT_LIKE_TYPES } from './validation.ts';

export type TreeLayoutMode = 'top_down' | 'living_tree' | 'left_to_right' | 'radial';

export interface LayoutNode {
  personId: string;
  x: number;
  y: number;
  generation: number; // 0-based (Gen 1 = 0, Gen 2 = 1, ...)
  descendantCount: number;
  hasChildren: boolean;
}

export interface FamilyConnector {
  id: string;
  kind: 'partner' | 'parent_child' | 'sibling' | 'twin' | 'other';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  midY?: number;
  midX?: number;
  label: string;
  relationship: Relationship;
}

export interface GenealogyLayout {
  nodes: Record<string, LayoutNode>;
  connectors: FamilyConnector[];
  visibleIds: Set<string>;
  maxGeneration: number;
  generationCounts: Record<number, number>;
  radialRingRadii?: Record<number, number>;
  radialCenter?: { x: number; y: number };
  mode: TreeLayoutMode;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; centerX: number; centerY: number };
}

export const CARD_WIDTH = 248;
export const CARD_HEIGHT = 176;
const PARTNER_GAP = 46;
const SIBLING_GAP = 54;
const GENERATION_HEIGHT = 252;

export const GENERATION_PALETTE = [
  { border: '#1B4332', soft: '#E6F2EC', badge: '#1B4332', label: 'Gen 1' }, // Deep Forest Emerald
  { border: '#1E4E79', soft: '#E6F0FA', badge: '#1E4E79', label: 'Gen 2' }, // Heritage Slate Blue
  { border: '#A64B2A', soft: '#FAEAE4', badge: '#A64B2A', label: 'Gen 3' }, // Warm Terracotta
  { border: '#6A3B7A', soft: '#F3EAF7', badge: '#6A3B7A', label: 'Gen 4' }, // Royal Plum
  { border: '#8C6200', soft: '#FBF3DC', badge: '#8C6200', label: 'Gen 5' }, // Ochre Gold
  { border: '#0E6B6B', soft: '#E3F4F4', badge: '#0E6B6B', label: 'Gen 6' }, // Deep Teal
] as const;

export function getGenerationStyle(gen: number) {
  return GENERATION_PALETTE[Math.abs(gen) % GENERATION_PALETTE.length];
}

function birthSortKey(p: Person): [number, number, string, string] {
  const explicitOrder = typeof p.birthOrder === 'number' && Number.isFinite(p.birthOrder) ? p.birthOrder : 999999;
  const dateStr = p.birthDate?.date || '';
  const year = extractYear(p.birthDate);
  // Explicit birthOrder takes priority; then dated siblings oldest -> youngest; then name
  if (year !== null) {
    return [explicitOrder, year, dateStr, p.displayName.toLowerCase()];
  }
  return [explicitOrder, 999999, '9999-99-99', p.displayName.toLowerCase()];
}

export function compareByBirthOrder(a: Person, b: Person): number {
  const ka = birthSortKey(a);
  const kb = birthSortKey(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  if (ka[2] !== kb[2]) return ka[2].localeCompare(kb[2]);
  return ka[3].localeCompare(kb[3]);
}

/**
 * Computes a clean, non-overlapping hierarchical genealogy layout:
 * - Partners sit side-by-side on the same generation row.
 * - Siblings are ordered chronologically by birth date (oldest left -> youngest right).
 * - Each sibling's subtree (partners + descendants) cascades cleanly underneath without overlap.
 * - Collapsing a person hides their descendant branches while preserving counts.
 */
export function computeGenealogyLayout(params: {
  people: Person[];
  relationships: Relationship[];
  collapsedIds: Set<string>;
  hiddenGenerations?: Set<number>;
  layoutMode?: TreeLayoutMode;
  focusPersonId?: string | null;
  maxGenerations?: number;
  personalPositions?: Record<string, { x: number; y: number }>;
  sharedLayout?: Record<string, { x: number; y: number }>;
}): GenealogyLayout {
  const {
    people,
    relationships,
    collapsedIds,
    hiddenGenerations,
    layoutMode = 'top_down',
    focusPersonId,
    maxGenerations = 0,
    personalPositions,
    sharedLayout,
  } = params;
  const personMap = new Map(people.map((p) => [p.id, p]));

  // Build adjacency maps
  const parentsOf = new Map<string, Set<string>>();
  const childrenOf = new Map<string, Set<string>>();
  const partnersOf = new Map<string, Set<string>>();
  const twinsOf = new Map<string, Set<string>>();
  const partnerRelMap = new Map<string, Relationship>();

  for (const p of people) {
    parentsOf.set(p.id, new Set());
    childrenOf.set(p.id, new Set());
    partnersOf.set(p.id, new Set());
    twinsOf.set(p.id, new Set());
  }

  for (const r of relationships) {
    if (!personMap.has(r.personAId) || !personMap.has(r.personBId)) continue;
    if (PARENT_LIKE_TYPES.includes(r.type)) {
      childrenOf.get(r.personAId)!.add(r.personBId);
      parentsOf.get(r.personBId)!.add(r.personAId);
    } else if (r.type === 'partner' || r.type === 'spouse') {
      partnersOf.get(r.personAId)!.add(r.personBId);
      partnersOf.get(r.personBId)!.add(r.personAId);
      const pairKey = [r.personAId, r.personBId].sort().join('|');
      partnerRelMap.set(pairKey, r);
    } else if (r.type === 'twin') {
      twinsOf.get(r.personAId)!.add(r.personBId);
      twinsOf.get(r.personBId)!.add(r.personAId);
    }
  }

  // Compute total descendant count for every person (used in Collapse/Expand badges)
  const descendantCountMap = new Map<string, number>();
  const countDescendants = (pid: string, visited: Set<string>): number => {
    let count = 0;
    for (const cid of childrenOf.get(pid) || []) {
      if (visited.has(cid)) continue;
      visited.add(cid);
      count += 1 + countDescendants(cid, visited);
    }
    return count;
  };
  for (const p of people) {
    descendantCountMap.set(p.id, countDescendants(p.id, new Set([p.id])));
  }

  // Determine hidden descendants from collapsed nodes
  const hiddenIds = new Set<string>();
  const hideQueue = Array.from(collapsedIds);
  while (hideQueue.length > 0) {
    const pid = hideQueue.shift()!;
    for (const cid of childrenOf.get(pid) || []) {
      if (!hiddenIds.has(cid)) {
        hiddenIds.add(cid);
        hideQueue.push(cid);
        // Also hide sole partners of hidden descendants if they have no other visible parents
        for (const partnerId of partnersOf.get(cid) || []) {
          if (!hiddenIds.has(partnerId) && (parentsOf.get(partnerId)?.size || 0) === 0) {
            hiddenIds.add(partnerId);
            hideQueue.push(partnerId);
          }
        }
      }
    }
  }

  // Focus-person generation window filter
  let allowedIds = new Set(people.map((p) => p.id).filter((id) => !hiddenIds.has(id)));
  if (focusPersonId && maxGenerations > 0 && allowedIds.has(focusPersonId)) {
    const within = new Set<string>([focusPersonId]);
    let frontier = [focusPersonId];
    for (let step = 0; step < maxGenerations; step++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const r of relationships) {
          if (r.personAId === id && allowedIds.has(r.personBId) && !within.has(r.personBId)) {
            within.add(r.personBId);
            next.push(r.personBId);
          } else if (r.personBId === id && allowedIds.has(r.personAId) && !within.has(r.personAId)) {
            within.add(r.personAId);
            next.push(r.personAId);
          }
        }
      }
      frontier = next;
    }
    allowedIds = within;
  }

  // Cap for very large trees without focus filter
  const visiblePeople = people.filter((p) => allowedIds.has(p.id)).slice(0, 300);
  const visibleIds = new Set(visiblePeople.map((p) => p.id));

  // Identify true roots (people with no visible parents AND not merely a marrying-in partner of someone who has visible parents)
  const hasVisibleParents = (pid: string) =>
    Array.from(parentsOf.get(pid) || []).some((parentId) => visibleIds.has(parentId));

  const roots = visiblePeople
    .filter((p) => {
      if (hasVisibleParents(p.id)) return false;
      // If this person has no parents, check if any of their visible partners DO have visible parents.
      // If so, they are a marrying-in partner and will be placed beside their partner at the partner's generation!
      const partnerHasParents = Array.from(partnersOf.get(p.id) || []).some(
        (partnerId) => visibleIds.has(partnerId) && hasVisibleParents(partnerId)
      );
      return !partnerHasParents;
    })
    .sort(compareByBirthOrder);

  // Deduplicate root couples: if a root's partner is ALSO a root (or has parents), handle together
  const placed = new Set<string>();
  const autoCoords = new Map<string, { x: number; y: number; gen: number }>();

  // Helper: get visible partners of a person not yet placed
  const getUnplacedPartners = (pid: string): Person[] => {
    return Array.from(partnersOf.get(pid) || [])
      .filter((id) => visibleIds.has(id) && !placed.has(id))
      .map((id) => personMap.get(id)!)
      .sort(compareByBirthOrder);
  };

  // Helper: get combined visible children of a unit (person + partners), sorted by birth order with twins kept adjacent
  const getUnitChildren = (unitIds: string[], exclude: Set<string>): Person[] => {
    const childSet = new Set<string>();
    for (const uid of unitIds) {
      for (const cid of childrenOf.get(uid) || []) {
        if (visibleIds.has(cid) && !exclude.has(cid)) {
          childSet.add(cid);
        }
      }
    }
    const sorted = Array.from(childSet)
      .map((id) => personMap.get(id)!)
      .sort(compareByBirthOrder);

    // Keep twin pairs immediately adjacent in sibling order
    const grouped: Person[] = [];
    const seen = new Set<string>();
    for (const child of sorted) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      grouped.push(child);
      for (const twinId of twinsOf.get(child.id) || []) {
        if (childSet.has(twinId) && !seen.has(twinId)) {
          const twinPerson = personMap.get(twinId);
          if (twinPerson) {
            seen.add(twinId);
            grouped.push(twinPerson);
          }
        }
      }
    }
    return grouped;
  };

  // Recursive subtree layout returning width consumed
  const layoutSubtree = (rootId: string, startX: number, gen: number): number => {
    if (placed.has(rootId)) return 0;
    placed.add(rootId);

    const partners = getUnplacedPartners(rootId);
    for (const pr of partners) placed.add(pr.id);

    const unitIds = [rootId, ...partners.map((p) => p.id)];
    const unitWidth = unitIds.length * CARD_WIDTH + (unitIds.length - 1) * PARTNER_GAP;

    const children = getUnitChildren(unitIds, placed);
    let childrenTotalWidth = 0;

    if (children.length > 0) {
      let cursorX = startX;
      children.forEach((child, idx) => {
        const w = layoutSubtree(child.id, cursorX, gen + 1);
        if (w > 0) {
          cursorX += w + (idx < children.length - 1 ? SIBLING_GAP : 0);
        }
      });
      childrenTotalWidth = Math.max(0, cursorX - startX);
    }

    const subtreeWidth = Math.max(unitWidth, childrenTotalWidth);
    // Center the parent/partner unit over its children
    const unitStartX = startX + (subtreeWidth - unitWidth) / 2;

    // If children are narrower than the parent unit, shift children to center under the unit
    if (children.length > 0 && childrenTotalWidth < unitWidth) {
      const shiftX = (unitWidth - childrenTotalWidth) / 2;
      const shiftSubtree = (cid: string, seen: Set<string>) => {
        if (seen.has(cid)) return;
        seen.add(cid);
        const cur = autoCoords.get(cid);
        if (cur) autoCoords.set(cid, { ...cur, x: cur.x + shiftX });
        for (const pr of partnersOf.get(cid) || []) {
          if (autoCoords.has(pr) && !unitIds.includes(pr)) shiftSubtree(pr, seen);
        }
        for (const gc of childrenOf.get(cid) || []) {
          if (autoCoords.has(gc)) shiftSubtree(gc, seen);
        }
      };
      const seen = new Set<string>(unitIds);
      for (const ch of children) shiftSubtree(ch.id, seen);
    }

    unitIds.forEach((uid, idx) => {
      autoCoords.set(uid, {
        x: unitStartX + idx * (CARD_WIDTH + PARTNER_GAP),
        y: gen * GENERATION_HEIGHT + 40,
        gen,
      });
    });

    return subtreeWidth;
  };

  let nextRootX = 40;
  for (const r of roots) {
    if (placed.has(r.id)) continue;
    const w = layoutSubtree(r.id, nextRootX, 0);
    if (w > 0) nextRootX += w + SIBLING_GAP * 1.5;
  }

  // Place any remaining cycle/disconnected visible people cleanly
  for (const p of visiblePeople) {
    if (!placed.has(p.id)) {
      const w = layoutSubtree(p.id, nextRootX, 0);
      if (w > 0) nextRootX += w + SIBLING_GAP;
    }
  }

  // Build final nodes (transforming canonical coordinates per layoutMode; personalPositions/sharedLayout override x,y)
  let maxGeneration = 0;
  for (const p of visiblePeople) {
    const auto = autoCoords.get(p.id);
    if (auto) maxGeneration = Math.max(maxGeneration, auto.gen);
  }

  // Precompute generation groups for radial layout with guaranteed zero-overlap ring radii
  const byGen = new Map<number, Person[]>();
  for (const p of visiblePeople) {
    const g = autoCoords.get(p.id)?.gen ?? 0;
    if (hiddenGenerations && hiddenGenerations.has(g)) continue;
    const arr = byGen.get(g) || [];
    arr.push(p);
    byGen.set(g, arr);
  }
  for (const arr of byGen.values()) {
    arr.sort((a, b) => (autoCoords.get(a.id)?.x ?? 0) - (autoCoords.get(b.id)?.x ?? 0));
  }

  // Card bounding footprint (accounts for 112px portrait + text + buttons so cards NEVER touch or overlap)
  const EFFECTIVE_CARD_H = 260;
  const CARD_BOUNDING_DIAG = Math.hypot(CARD_WIDTH, EFFECTIVE_CARD_H);
  const MIN_RING_STEP = CARD_BOUNDING_DIAG + 52; // guaranteed radial separation between consecutive rings
  const MIN_CHORD_GAP = CARD_BOUNDING_DIAG + 40; // guaranteed chord separation between adjacent cards on same ring

  const radialRingRadii: Record<number, number> = {};
  const gen0Count = byGen.get(0)?.length || 0;
  // Gen 0 sits centered horizontally; compute its outer footprint radius so Gen 1 starts safely outside
  const gen0HalfSpan =
    gen0Count <= 1 ? CARD_WIDTH / 2 : ((gen0Count - 1) * (CARD_WIDTH + 48)) / 2 + CARD_WIDTH / 2;
  let prevRadius = gen0Count > 0 ? Math.hypot(gen0HalfSpan, EFFECTIVE_CARD_H / 2) : 0;
  radialRingRadii[0] = 0;

  for (let g = 1; g <= maxGeneration; g += 1) {
    const ring = byGen.get(g) || [];
    const n = ring.length;
    let r = prevRadius + MIN_RING_STEP;
    if (n >= 2) {
      // Exact chord-length formula: 2 * R * sin(pi / n) >= MIN_CHORD_GAP => R >= MIN_CHORD_GAP / (2 * sin(pi / n))
      const minRadiusForChord = MIN_CHORD_GAP / (2 * Math.sin(Math.PI / n));
      r = Math.max(r, minRadiusForChord);
    }
    radialRingRadii[g] = Math.ceil(r);
    if (n > 0) prevRadius = radialRingRadii[g];
  }

  const maxRadialR = Math.max(400, ...Object.values(radialRingRadii));
  const radialCenterX = Math.max(1100, Math.ceil(maxRadialR + CARD_WIDTH + 120));
  const radialCenterY = Math.max(900, Math.ceil(maxRadialR + EFFECTIVE_CARD_H + 120));

  // Family-sector angular alignment: map each person's hierarchical auto.x onto a dedicated radial wedge
  // so every parent sits centered directly inside their own children's angular sector, then enforce
  // strict minimum chord separation so cards NEVER overlap!
  const allAutoXs = visiblePeople
    .filter((p) => !(hiddenGenerations && hiddenGenerations.has(autoCoords.get(p.id)?.gen ?? 0)))
    .map((p) => (autoCoords.get(p.id)?.x ?? 0) + CARD_WIDTH / 2);
  const minAutoX = allAutoXs.length > 0 ? Math.min(...allAutoXs) : 0;
  const maxAutoX = allAutoXs.length > 0 ? Math.max(...allAutoXs) : CARD_WIDTH;
  const totalAutoSpan = Math.max(CARD_WIDTH + SIBLING_GAP, maxAutoX - minAutoX + CARD_WIDTH + SIBLING_GAP);

  const radialAngles = new Map<string, number>();
  for (let g = 1; g <= maxGeneration; g += 1) {
    const ring = byGen.get(g) || [];
    const n = ring.length;
    if (n === 0) continue;
    const r = radialRingRadii[g] || g * MIN_RING_STEP;
    const minAngleGap = n >= 2 ? 2 * Math.asin(Math.min(0.99, MIN_CHORD_GAP / (2 * r))) : 0;

    // Ideal angles directly aligned to each family's hierarchical wedge
    const angles = ring.map((p) => {
      const cx = (autoCoords.get(p.id)?.x ?? 0) + CARD_WIDTH / 2;
      const norm = (cx - minAutoX + (CARD_WIDTH + SIBLING_GAP) / 2) / totalAutoSpan;
      return norm * Math.PI * 2 - Math.PI / 2;
    });

    if (n >= 2) {
      // Iterative circular relaxation: preserve family order & parent alignment while guaranteeing >= minAngleGap
      const TWO_PI = Math.PI * 2;
      for (let iter = 0; iter < 12; iter += 1) {
        let moved = false;
        for (let i = 0; i < n; i += 1) {
          const next = (i + 1) % n;
          let diff = angles[next] - angles[i];
          if (next === 0) diff += TWO_PI;
          if (diff < minAngleGap) {
            const push = (minAngleGap - diff) / 2 + 0.0005;
            angles[i] -= push;
            angles[next] += push;
            moved = true;
          }
        }
        if (!moved) break;
      }
    }

    ring.forEach((p, idx) => {
      radialAngles.set(p.id, angles[idx]);
    });
  }

  const nodes: Record<string, LayoutNode> = {};
  const generationCounts: Record<number, number> = {};
  const filteredVisibleIds = new Set<string>();
  for (const p of visiblePeople) {
    const auto = autoCoords.get(p.id) || { x: 40, y: 40, gen: 0 };
    generationCounts[auto.gen] = (generationCounts[auto.gen] || 0) + 1;
    if (hiddenGenerations && hiddenGenerations.has(auto.gen)) {
      continue;
    }
    filteredVisibleIds.add(p.id);
    let tx = auto.x;
    let ty = auto.y;

    if (layoutMode === 'living_tree') {
      // Gen 1 sits at the trunk base; descendants grow upward into the canopy
      tx = auto.x;
      ty = (maxGeneration - auto.gen) * GENERATION_HEIGHT + 130;
    } else if (layoutMode === 'left_to_right') {
      // Generations flow horizontally left -> right; siblings ordered top -> bottom
      tx = auto.gen * (CARD_WIDTH + 96) + 40;
      ty = Math.round((auto.x / (CARD_WIDTH + SIBLING_GAP)) * (CARD_HEIGHT + 34)) + 40;
    } else if (layoutMode === 'radial') {
      const ring = byGen.get(auto.gen) || [p];
      const idx = ring.findIndex((item) => item.id === p.id);
      if (auto.gen === 0) {
        const offset = (idx - (ring.length - 1) / 2) * (CARD_WIDTH + 48);
        tx = radialCenterX + offset - CARD_WIDTH / 2;
        ty = radialCenterY - CARD_HEIGHT / 2;
      } else {
        const radius = radialRingRadii[auto.gen] || auto.gen * MIN_RING_STEP;
        const angle = radialAngles.get(p.id) ?? (idx / Math.max(1, ring.length)) * Math.PI * 2 - Math.PI / 2;
        tx = radialCenterX + Math.cos(angle) * radius - CARD_WIDTH / 2;
        ty = radialCenterY + Math.sin(angle) * radius - CARD_HEIGHT / 2;
      }
    }

    const override = layoutMode === 'top_down' ? personalPositions?.[p.id] || sharedLayout?.[p.id] : undefined;
    nodes[p.id] = {
      personId: p.id,
      x: override ? override.x : tx,
      y: override ? override.y : ty,
      generation: auto.gen,
      descendantCount: descendantCountMap.get(p.id) || 0,
      hasChildren: (childrenOf.get(p.id)?.size || 0) > 0,
    };
  }

  // Compute overall bounds (used by botanical tree trunk/canopy backdrop & radial rings)
  const allNodes = Object.values(nodes);
  const minX = allNodes.length > 0 ? Math.min(...allNodes.map((n) => n.x)) : 0;
  const maxX = allNodes.length > 0 ? Math.max(...allNodes.map((n) => n.x + CARD_WIDTH)) : CARD_WIDTH;
  const minY = allNodes.length > 0 ? Math.min(...allNodes.map((n) => n.y)) : 0;
  const maxY = allNodes.length > 0 ? Math.max(...allNodes.map((n) => n.y + CARD_HEIGHT)) : CARD_HEIGHT;
  const bounds = {
    minX,
    maxX,
    minY,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };

  // Build connectors tailored to the active layoutMode
  const connectors: FamilyConnector[] = [];
  const visibleRels = relationships.filter((r) => filteredVisibleIds.has(r.personAId) && filteredVisibleIds.has(r.personBId));

  for (const r of visibleRels) {
    const na = nodes[r.personAId];
    const nb = nodes[r.personBId];
    if (!na || !nb) continue;

    if (r.type === 'partner' || r.type === 'spouse') {
      const left = na.x <= nb.x ? na : nb;
      const right = na.x <= nb.x ? nb : na;
      if (layoutMode === 'left_to_right') {
        const top = na.y <= nb.y ? na : nb;
        const bot = na.y <= nb.y ? nb : na;
        connectors.push({
          id: r.id,
          kind: 'partner',
          x1: top.x + CARD_WIDTH / 2,
          y1: top.y + CARD_HEIGHT,
          x2: bot.x + CARD_WIDTH / 2,
          y2: bot.y,
          label: r.type === 'spouse' ? 'Spouse' : 'Partner',
          relationship: r,
        });
      } else {
        connectors.push({
          id: r.id,
          kind: 'partner',
          x1: left.x + CARD_WIDTH,
          y1: left.y + CARD_HEIGHT / 2,
          x2: right.x,
          y2: right.y + CARD_HEIGHT / 2,
          label: r.type === 'spouse' ? 'Spouse' : 'Partner',
          relationship: r,
        });
      }
    } else if (PARENT_LIKE_TYPES.includes(r.type)) {
      const childParents = Array.from(parentsOf.get(r.personBId) || []).filter((pid) => visibleIds.has(pid));
      const coParentId = childParents.find((pid) => pid !== r.personAId && partnersOf.get(r.personAId)?.has(pid));

      if (layoutMode === 'left_to_right') {
        let startX = na.x + CARD_WIDTH;
        let startY = na.y + CARD_HEIGHT / 2;
        if (coParentId && nodes[coParentId]) {
          const co = nodes[coParentId];
          if (na.y > co.y) continue;
          startX = Math.max(na.x, co.x) + CARD_WIDTH;
          startY = (na.y + co.y) / 2 + CARD_HEIGHT / 2;
        }
        const endX = nb.x;
        const endY = nb.y + CARD_HEIGHT / 2;
        connectors.push({
          id: r.id,
          kind: 'parent_child',
          x1: startX,
          y1: startY,
          x2: endX,
          y2: endY,
          midX: startX + Math.max(30, (endX - startX) * 0.5),
          label: r.type === 'biological_parent' ? '' : r.type.replace(/_/g, ' '),
          relationship: r,
        });
      } else if (layoutMode === 'living_tree') {
        // Parent is below child -> branch grows UP from top of parent to bottom of child
        let startX = na.x + CARD_WIDTH / 2;
        let startY = na.y;
        if (coParentId && nodes[coParentId]) {
          const co = nodes[coParentId];
          if (na.x > co.x) continue;
          startX = (na.x + CARD_WIDTH + co.x) / 2;
          startY = (na.y + co.y) / 2 + CARD_HEIGHT / 2;
        }
        const endX = nb.x + CARD_WIDTH / 2;
        const endY = nb.y + CARD_HEIGHT;
        connectors.push({
          id: r.id,
          kind: 'parent_child',
          x1: startX,
          y1: startY,
          x2: endX,
          y2: endY,
          midY: (startY + endY) / 2,
          label: r.type === 'biological_parent' ? '' : r.type.replace(/_/g, ' '),
          relationship: r,
        });
      } else if (layoutMode === 'radial') {
        let startX = na.x + CARD_WIDTH / 2;
        let startY = na.y + CARD_HEIGHT / 2;
        if (coParentId && nodes[coParentId]) {
          const co = nodes[coParentId];
          // Draw a single clean shared branch from the midpoint between co-parents
          if (r.personAId > coParentId) continue;
          startX = (na.x + co.x) / 2 + CARD_WIDTH / 2;
          startY = (na.y + co.y) / 2 + CARD_HEIGHT / 2;
        }
        connectors.push({
          id: r.id,
          kind: 'parent_child',
          x1: startX,
          y1: startY,
          x2: nb.x + CARD_WIDTH / 2,
          y2: nb.y + CARD_HEIGHT / 2,
          label: r.type === 'biological_parent' ? '' : r.type.replace(/_/g, ' '),
          relationship: r,
        });
      } else {
        // Classic top-down orthogonal bracket
        let startX = na.x + CARD_WIDTH / 2;
        let startY = na.y + CARD_HEIGHT;
        if (coParentId && nodes[coParentId]) {
          const co = nodes[coParentId];
          if (na.x > co.x) continue;
          startX = (na.x + CARD_WIDTH + co.x) / 2;
          startY = (na.y + co.y) / 2 + CARD_HEIGHT / 2;
        }
        const endX = nb.x + CARD_WIDTH / 2;
        const endY = nb.y;
        const midY = startY + Math.max(26, (endY - startY) * 0.5);
        connectors.push({
          id: r.id,
          kind: 'parent_child',
          x1: startX,
          y1: startY,
          x2: endX,
          y2: endY,
          midY,
          label: r.type === 'biological_parent' ? '' : r.type.replace(/_/g, ' '),
          relationship: r,
        });
      }
    } else if (r.type === 'twin') {
      const left = na.x <= nb.x ? na : nb;
      const right = na.x <= nb.x ? nb : na;
      connectors.push({
        id: r.id,
        kind: 'twin',
        x1: left.x + CARD_WIDTH / 2,
        y1: left.y,
        x2: right.x + CARD_WIDTH / 2,
        y2: right.y,
        midY: Math.min(left.y, right.y) - 24,
        label: 'Twins',
        relationship: r,
      });
    } else if (r.type === 'sibling') {
      // If both siblings already share a visible parent on the canvas, the clean parent-child bracket already links them visually.
      // Only draw an extra dashed sibling line when their shared parent is not currently visible!
      const parentsA = parentsOf.get(r.personAId) || new Set<string>();
      const parentsB = parentsOf.get(r.personBId) || new Set<string>();
      const shareVisibleParent = Array.from(parentsA).some((pid) => filteredVisibleIds.has(pid) && parentsB.has(pid));
      if (shareVisibleParent) continue;

      const left = na.x <= nb.x ? na : nb;
      const right = na.x <= nb.x ? nb : na;
      connectors.push({
        id: r.id,
        kind: 'sibling',
        x1: left.x + CARD_WIDTH,
        y1: left.y + 28,
        x2: right.x,
        y2: right.y + 28,
        label: 'Sibling',
        relationship: r,
      });
    } else {
      connectors.push({
        id: r.id,
        kind: 'other',
        x1: na.x + CARD_WIDTH / 2,
        y1: na.y + CARD_HEIGHT,
        x2: nb.x + CARD_WIDTH / 2,
        y2: nb.y,
        midY: (na.y + CARD_HEIGHT + nb.y) / 2,
        label: r.type.replace(/_/g, ' '),
        relationship: r,
      });
    }
  }

  return {
    nodes,
    connectors,
    visibleIds: filteredVisibleIds,
    maxGeneration,
    generationCounts,
    radialRingRadii,
    radialCenter: { x: radialCenterX, y: radialCenterY },
    mode: layoutMode,
    bounds,
  };
}
