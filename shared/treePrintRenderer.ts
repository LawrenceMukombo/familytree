import type { Person, Relationship } from './types.ts';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeGenealogyLayout,
  GENERATION_PALETTE,
  getGenerationStyle,
  type TreeLayoutMode,
} from './treeLayout.ts';
import { computeAgeLabel, formatUncertainDate, PARENT_LIKE_TYPES } from './validation.ts';

export type PaperSizeKey = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
export type PaperOrientation = 'landscape' | 'portrait';

export const PAPER_SIZES_MM: Record<PaperSizeKey, { w: number; h: number; label: string }> = {
  A4: { w: 297, h: 210, label: 'A4 (297 × 210 mm — Standard Home/Office)' },
  A3: { w: 420, h: 297, label: 'A3 (420 × 297 mm — Large Desk Poster)' },
  A2: { w: 594, h: 420, label: 'A2 (594 × 420 mm — Medium Wall Poster)' },
  A1: { w: 841, h: 594, label: 'A1 (841 × 594 mm — Large Wall Poster)' },
  A0: { w: 1189, h: 841, label: 'A0 (1189 × 841 mm — Full Architectural Poster)' },
};

export interface TreePrintOptions {
  treeName: string;
  subtitle?: string;
  footerNote?: string;
  preparedBy?: string;
  paperSize: PaperSizeKey;
  orientation: PaperOrientation;
  layoutMode: TreeLayoutMode;
  colorByGeneration: boolean;
  collapsedIds?: Set<string>;
  hiddenGenerations?: Set<number>;
  photoDataUrls?: Record<string, string>;
  people: Person[];
  relationships: Relationship[];
}

function esc(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Returns the complete, unabbreviated full name of a person (never shortened or truncated).
 */
function getFullUnabbreviatedName(person: Person): string {
  const parts = [person.givenName, person.middleName, person.otherNames, person.familyName]
    .map((s) => (s || '').trim())
    .filter(Boolean);
  const composed = parts.join(' ').trim();
  const display = (person.displayName || '').trim();
  if (composed.length > display.length) return composed;
  return display || composed || 'Unnamed Relative';
}

/**
 * Wraps text cleanly across multiple lines without EVER truncating or dropping characters.
 */
function wrapTextFull(text: string, maxCharsPerLine: number): string[] {
  const cleaned = String(text || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return [];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      if (word.length <= maxCharsPerLine) {
        current = word;
      } else {
        // Hard-wrap an exceptionally long single token without losing a single character
        for (let i = 0; i < word.length; i += maxCharsPerLine) {
          const chunk = word.slice(i, i + maxCharsPerLine);
          if (i + maxCharsPerLine < word.length) lines.push(chunk);
          else current = chunk;
        }
      }
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (word.length <= maxCharsPerLine) {
        current = word;
      } else {
        current = '';
        for (let i = 0; i < word.length; i += maxCharsPerLine) {
          const chunk = word.slice(i, i + maxCharsPerLine);
          if (i + maxCharsPerLine < word.length) lines.push(chunk);
          else current = chunk;
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a true resolution-independent Vector SVG Poster sized accurately
 * to ISO 216 paper dimensions (A4 through A0) with:
 * - Full, unabbreviated names and complete person details (zero truncation)
 * - Arranged birth order (firstborn first/top ALWAYS)
 * - Prominent child-count badges on parents whenever a generation/branch is collapsed
 * - Large, high-contrast typography and crisp 164×164 portraits
 */
export function renderTreePosterSvg(options: TreePrintOptions): {
  svg: string;
  widthMm: number;
  heightMm: number;
  viewWidth: number;
  viewHeight: number;
} {
  const basePaper = PAPER_SIZES_MM[options.paperSize];
  const widthMm = options.orientation === 'landscape' ? basePaper.w : basePaper.h;
  const heightMm = options.orientation === 'landscape' ? basePaper.h : basePaper.w;

  // High-precision vector coordinate space proportional to paper aspect ratio (4 px per mm -> A0 = 4756 × 3364 viewBox units)
  const pxPerMm = 4;
  const viewWidth = Math.round(widthMm * pxPerMm);
  const viewHeight = Math.round(heightMm * pxPerMm);

  const layout = computeGenealogyLayout({
    people: options.people,
    relationships: options.relationships,
    collapsedIds: options.collapsedIds ?? new Set(),
    hiddenGenerations: options.hiddenGenerations,
    layoutMode: options.layoutMode,
  });

  // Precompute exact direct children, siblings, and twin flags for every person
  const personIds = new Set(options.people.map((p) => p.id));
  const childrenOf = new Map<string, Set<string>>();
  const parentsOf = new Map<string, Set<string>>();
  const explicitSiblingsOf = new Map<string, Set<string>>();
  const twinIds = new Set<string>();

  for (const p of options.people) {
    childrenOf.set(p.id, new Set());
    parentsOf.set(p.id, new Set());
    explicitSiblingsOf.set(p.id, new Set());
  }

  for (const r of options.relationships) {
    if (!personIds.has(r.personAId) || !personIds.has(r.personBId)) continue;
    if (PARENT_LIKE_TYPES.includes(r.type)) {
      childrenOf.get(r.personAId)!.add(r.personBId);
      parentsOf.get(r.personBId)!.add(r.personAId);
    } else if (r.type === 'twin') {
      twinIds.add(r.personAId);
      twinIds.add(r.personBId);
      explicitSiblingsOf.get(r.personAId)!.add(r.personBId);
      explicitSiblingsOf.get(r.personBId)!.add(r.personAId);
    } else if (r.type === 'sibling') {
      explicitSiblingsOf.get(r.personAId)!.add(r.personBId);
      explicitSiblingsOf.get(r.personBId)!.add(r.personAId);
    }
  }

  const getSiblingCount = (pid: string): number => {
    const sibs = new Set<string>(explicitSiblingsOf.get(pid) || []);
    for (const parentId of parentsOf.get(pid) || []) {
      for (const cid of childrenOf.get(parentId) || []) {
        if (cid !== pid) sibs.add(cid);
      }
    }
    return sibs.size;
  };

  // Pre-build full wrapped text content for every visible person to determine exact non-overflowing card height
  const PRINT_CARD_W = 320;
  const PHOTO_SIZE = 164;

  interface CardRenderPlan {
    person: Person;
    fullNameLines: string[];
    aliasLines: string[];
    detailLines: Array<{ label?: string; text: string; bold?: boolean; color?: string }>;
    hiddenChildrenCount: number;
    totalChildrenCount: number;
    siblingCount: number;
    cardHeight: number;
  }

  const cardPlans = new Map<string, CardRenderPlan>();
  let maxCardHeight = 360;
  let anyCollapsedChildrenBadge = false;

  for (const person of options.people) {
    const node = layout.nodes[person.id];
    if (!node) continue;

    const isDeceased = person.lifeStatus === 'deceased';
    const fullName = getFullUnabbreviatedName(person);
    const fullNameLines = wrapTextFull(fullName, 26);

    const aliasText = person.aliases.length > 0 ? `Also known as: ${person.aliases.join(', ')}` : '';
    const aliasLines = aliasText ? wrapTextFull(aliasText, 36) : [];

    const dobText = formatUncertainDate(person.birthDate);
    const dodText = isDeceased && person.deathDate?.date ? formatUncertainDate(person.deathDate) : '';
    const ageText = computeAgeLabel(person.birthDate, person.deathDate, person.lifeStatus);
    const genderText = person.sexGender || 'Not specified';
    const lifeText = isDeceased ? 'Deceased' : person.lifeStatus === 'living' ? 'Living' : 'Status unknown';

    const directChildren = Array.from(childrenOf.get(person.id) || []);
    const totalChildrenCount = directChildren.length;
    const hiddenChildrenCount = directChildren.filter((cid) => !layout.visibleIds.has(cid)).length;
    const siblingCount = getSiblingCount(person.id);
    if (hiddenChildrenCount > 0) anyCollapsedChildrenBadge = true;

    const detailLines: Array<{ label?: string; text: string; bold?: boolean; color?: string }> = [];

    // Gender, Life Status, and Age (in full)
    for (const ln of wrapTextFull(`${genderText} · ${lifeText}${ageText ? ` · ${ageText}` : ''}`, 36)) {
      detailLines.push({ text: ln, bold: true, color: isDeceased ? '#991B1B' : '#1E293B' });
    }

    // Birth Date (in full)
    for (const ln of wrapTextFull(`Born: ${dobText}`, 38)) {
      detailLines.push({ text: ln, color: '#1F2937' });
    }

    // Birth Place (in full)
    if (person.birthPlace && person.birthPlace.trim()) {
      for (const ln of wrapTextFull(`Birthplace: ${person.birthPlace.trim()}`, 38)) {
        detailLines.push({ text: ln, color: '#334155' });
      }
    }

    // Death Date & Death Place (in full, if deceased)
    if (dodText) {
      for (const ln of wrapTextFull(`Died: ${dodText}`, 38)) {
        detailLines.push({ text: ln, bold: true, color: '#991B1B' });
      }
    }
    if (isDeceased && person.deathPlace && person.deathPlace.trim()) {
      for (const ln of wrapTextFull(`Death Place: ${person.deathPlace.trim()}`, 38)) {
        detailLines.push({ text: ln, color: '#7F1D1D' });
      }
    }

    // NRC Number (in full, if present)
    if (person.nrcNumber && person.nrcNumber.trim()) {
      for (const ln of wrapTextFull(`NRC: ${person.nrcNumber.trim()}`, 38)) {
        detailLines.push({ text: ln, color: '#334155' });
      }
    }

    // Siblings & Children counts (always clear)
    detailLines.push({
      text: `Siblings: ${siblingCount} · Children: ${totalChildrenCount}`,
      bold: true,
      color: '#1B4332',
    });

    // Calculate exact card height: top bar (16) + photo (164 + 14 padding) + full name lines + alias lines + pills (30) + detail lines + bottom padding
    const nameBlockH = Math.max(1, fullNameLines.length) * 23;
    const aliasBlockH = aliasLines.length > 0 ? aliasLines.length * 16 + 4 : 0;
    const detailBlockH = detailLines.length * 18;
    const cardHeight = 204 + nameBlockH + aliasBlockH + 34 + detailBlockH + 18;

    maxCardHeight = Math.max(maxCardHeight, cardHeight);
    cardPlans.set(person.id, {
      person,
      fullNameLines,
      aliasLines,
      detailLines,
      hiddenChildrenCount,
      totalChildrenCount,
      siblingCount,
      cardHeight,
    });
  }

  // Uniform generous spacing so wider & taller full-detail print cards NEVER overlap in any layout mode
  const PRINT_CARD_H = Math.ceil(maxCardHeight);
  const X_SCALE = (PRINT_CARD_W + 46) / (CARD_WIDTH + 46);
  const Y_SCALE = (PRINT_CARD_H + (anyCollapsedChildrenBadge ? 132 : 96)) / (CARD_HEIGHT + 76);

  const mapNodeX = (origX: number) => origX * X_SCALE;
  const mapNodeY = (origY: number) => origY * Y_SCALE;

  const mapPointX = (origX: number, nodeOrigX?: number): number => {
    if (nodeOrigX === undefined) return origX * X_SCALE;
    const rel = origX - nodeOrigX;
    if (rel <= 4) return mapNodeX(nodeOrigX) + rel;
    if (rel >= CARD_WIDTH - 4) return mapNodeX(nodeOrigX) + PRINT_CARD_W + (rel - CARD_WIDTH);
    return mapNodeX(nodeOrigX) + (rel / CARD_WIDTH) * PRINT_CARD_W;
  };

  const mapPointY = (origY: number, nodeOrigY?: number): number => {
    if (nodeOrigY === undefined) return origY * Y_SCALE;
    const rel = origY - nodeOrigY;
    if (rel <= 4) return mapNodeY(nodeOrigY) + rel;
    if (rel >= CARD_HEIGHT - 4) return mapNodeY(nodeOrigY) + PRINT_CARD_H + (rel - CARD_HEIGHT);
    return mapNodeY(nodeOrigY) + (rel / CARD_HEIGHT) * PRINT_CARD_H;
  };

  // Tight, clean archival margins so the family tree fills the sheet as large and visible as possible
  const margin = Math.round(Math.min(viewWidth, viewHeight) * 0.016);
  const headerH = Math.round(Math.max(146, viewHeight * 0.072));
  const legendH = Math.round(Math.max(54, viewHeight * 0.028));
  const footerH = Math.round(Math.max(66, viewHeight * 0.034));

  const diagramX = margin + 18;
  const diagramY = margin + headerH + 18;
  const diagramW = viewWidth - (margin + 18) * 2;
  const diagramH = viewHeight - diagramY - legendH - footerH - margin - 18;

  // Exact content bounds (including collapsed-children badges below bottom-row parents)
  const pad = 48;
  const extraBottomBadgeSpace = anyCollapsedChildrenBadge ? 54 : 0;
  const contentMinX = mapNodeX(layout.bounds.minX) - pad;
  const contentMaxX = mapNodeX(layout.bounds.maxX - CARD_WIDTH) + PRINT_CARD_W + pad;
  const contentMinY = mapNodeY(layout.bounds.minY) - pad;
  const contentMaxY = mapNodeY(layout.bounds.maxY - CARD_HEIGHT) + PRINT_CARD_H + extraBottomBadgeSpace + pad;
  const contentW = Math.max(PRINT_CARD_W + pad * 2, contentMaxX - contentMinX);
  const contentH = Math.max(PRINT_CARD_H + pad * 2, contentMaxY - contentMinY);

  // Allow large scaling (up to 4.5x) so small/medium/collapsed trees print huge, crisp, and crystal clear
  const scale = Math.min(diagramW / contentW, diagramH / contentH, 4.5);
  const offsetX = diagramX + (diagramW - contentW * scale) / 2 - contentMinX * scale;
  const offsetY = diagramY + (diagramH - contentH * scale) / 2 - contentMinY * scale;

  const printedPeople = options.people.filter((p) => layout.visibleIds.has(p.id));
  const totalPeople = printedPeople.length;
  const totalGenerations = Math.max(1, layout.maxGeneration + 1);
  const shownGenNumbers = Array.from({ length: totalGenerations }, (_, i) => i).filter(
    (g) => !options.hiddenGenerations?.has(g)
  );
  const genSummaryText =
    shownGenNumbers.length === totalGenerations
      ? `${totalGenerations} Generation${totalGenerations === 1 ? '' : 's'}`
      : shownGenNumbers.length === 0
        ? 'No Generations Selected'
        : `Gen ${shownGenNumbers.map((g) => g + 1).join(', ')}`;
  const deceasedCount = printedPeople.filter((p) => p.lifeStatus === 'deceased').length;
  const printedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  // Render connectors (mapped cleanly to the spacious full-detail print cards)
  const connectorSvgs: string[] = [];
  for (const c of layout.connectors) {
    const r = c.relationship;
    const isUncertain =
      r.status === 'uncertain' || r.status === 'disputed' || r.type === 'disputed' || r.type === 'unknown';
    const isNonBio = ['adoptive_parent', 'step_parent', 'foster_parent', 'guardian', 'donor', 'chosen_family'].includes(r.type);
    const dash = isUncertain ? 'stroke-dasharray="4 6"' : isNonBio ? 'stroke-dasharray="10 6"' : '';
    const nodeA = layout.nodes[r.personAId];
    const nodeB = layout.nodes[r.personBId];
    const parentGen = nodeA?.generation ?? 0;
    const genColor = options.colorByGeneration ? getGenerationStyle(parentGen).border : '#1B4332';

    const x1 = mapPointX(c.x1, nodeA?.x);
    const y1 = mapPointY(c.y1, nodeA?.y);
    const x2 = mapPointX(c.x2, nodeB?.x);
    const y2 = mapPointY(c.y2, nodeB?.y);

    if (c.kind === 'partner') {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const stroke = '#A64B2A';
      const partnerWidth = Math.max(2.8, 6.8 - parentGen * 1.0).toFixed(1);
      connectorSvgs.push(`
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${partnerWidth}" stroke-linecap="round" ${r.status === 'ended' ? 'stroke-dasharray="8 5"' : dash} />
        <circle cx="${mx}" cy="${my}" r="15" fill="#FFFFFF" stroke="${stroke}" stroke-width="2.4" />
        <text x="${mx}" y="${my + 5}" text-anchor="middle" font-size="15" font-weight="800" fill="${stroke}">${r.type === 'spouse' ? '♥' : '∞'}</text>
      `);
    } else if (c.kind === 'twin') {
      const mx = (x1 + x2) / 2;
      const archY = Math.min(y1, y2) - 34;
      connectorSvgs.push(`
        <path d="M ${x1} ${y1} Q ${mx} ${archY - 16}, ${x2} ${y2}" fill="none" stroke="#7C3AED" stroke-width="3.8" stroke-linecap="round" />
        <rect x="${mx - 38}" y="${archY - 13}" width="76" height="24" rx="12" fill="#F3E8FF" stroke="#7C3AED" stroke-width="2" />
        <text x="${mx}" y="${archY + 3.5}" text-anchor="middle" font-size="13" font-weight="800" fill="#6D28D9">Twins</text>
      `);
    } else if (c.kind === 'parent_child') {
      const stroke = options.layoutMode === 'living_tree' && !isUncertain && !isNonBio ? '#6B4423' : isNonBio ? '#2B5B84' : genColor;
      let d = '';
      if (options.layoutMode === 'living_tree') {
        const midY = (y1 + y2) / 2;
        d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
      } else if (options.layoutMode === 'left_to_right') {
        const midX = c.midX !== undefined ? mapNodeX(c.midX) : (x1 + x2) / 2;
        d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
      } else if (options.layoutMode === 'radial') {
        const rcx = (layout.radialCenter?.x ?? 1100) * X_SCALE;
        const rcy = (layout.radialCenter?.y ?? 900) * Y_SCALE;
        const r1 = Math.hypot(x1 - rcx, y1 - rcy);
        const r2 = Math.hypot(x2 - rcx, y2 - rcy);
        if (r1 < 30 || Math.abs(r2 - r1) < 20) {
          d = `M ${x1} ${y1} L ${x2} ${y2}`;
        } else {
          const a1 = Math.atan2(y1 - rcy, x1 - rcx);
          const a2 = Math.atan2(y2 - rcy, x2 - rcx);
          const midR = (r1 + r2) / 2;
          const mx1 = rcx + Math.cos(a1) * midR;
          const my1 = rcy + Math.sin(a1) * midR;
          const mx2 = rcx + Math.cos(a2) * midR;
          const my2 = rcy + Math.sin(a2) * midR;
          let delta = a2 - a1;
          while (delta > Math.PI) delta -= Math.PI * 2;
          while (delta < -Math.PI) delta += Math.PI * 2;
          const sweep = delta >= 0 ? 1 : 0;
          d = `M ${x1} ${y1} L ${mx1.toFixed(1)} ${my1.toFixed(1)} A ${midR.toFixed(1)} ${midR.toFixed(1)} 0 0 ${sweep} ${mx2.toFixed(1)} ${my2.toFixed(1)} L ${x2} ${y2}`;
        }
      } else {
        const midY = (y1 + y2) / 2;
        d = `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`;
      }
      const maxParentGen = Math.max(1, layout.maxGeneration - 1);
      const genRatio = Math.min(1, Math.max(0, parentGen / maxParentGen));
      const branchWidth = (8.6 - genRatio * 5.8).toFixed(1);
      connectorSvgs.push(
        `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${branchWidth}" stroke-linecap="round" stroke-linejoin="round" ${dash} />`
      );
    } else {
      connectorSvgs.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748B" stroke-width="2.6" stroke-dasharray="6 4" />`
      );
    }
  }

  // Render crisp, large, full-detail vector person cards
  const cardSvgs: string[] = [];
  const clipDefs: string[] = [];
  for (const person of options.people) {
    const node = layout.nodes[person.id];
    const plan = cardPlans.get(person.id);
    if (!node || !plan) continue;

    const px = mapNodeX(node.x);
    const py = mapNodeY(node.y);
    const isDeceased = person.lifeStatus === 'deceased';
    const isTwin = twinIds.has(person.id);
    const genStyle = getGenerationStyle(node.generation);
    const cardBg = isDeceased ? '#FFF1F2' : '#FFFFFF';
    const borderCol = isDeceased ? '#DC2626' : options.colorByGeneration ? genStyle.border : '#1B4332';
    const topBarCol = isDeceased ? '#DC2626' : options.colorByGeneration ? genStyle.border : '#1B4332';
    const badgeBg = isDeceased ? '#FEE2E2' : options.colorByGeneration ? genStyle.soft : '#E6F2EC';
    const badgeCol = isDeceased ? '#991B1B' : options.colorByGeneration ? genStyle.border : '#1B4332';

    const photoUri = options.photoDataUrls?.[person.id];
    const clipId = `clip_${person.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const initials = getFullUnabbreviatedName(person)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');

    const photoX = Math.round((PRINT_CARD_W - PHOTO_SIZE) / 2);
    const photoY = 22;
    const cx = PRINT_CARD_W / 2;

    if (photoUri) {
      clipDefs.push(
        `<clipPath id="${clipId}"><rect x="${photoX}" y="${photoY}" width="${PHOTO_SIZE}" height="${PHOTO_SIZE}" rx="18" /></clipPath>`
      );
    }

    // Full unabbreviated name (multi-line wrapped, NEVER truncated)
    let cursorY = photoY + PHOTO_SIZE + 28;
    const nameSvg = plan.fullNameLines
      .map((line) => {
        const y = cursorY;
        cursorY += 23;
        return `<text x="${cx}" y="${y}" text-anchor="middle" font-size="18.5" font-weight="800" fill="${isDeceased ? '#7F1D1D' : '#0F172A'}">${esc(line)}</text>`;
      })
      .join('');

    // Aliases (full, if present)
    const aliasSvg = plan.aliasLines
      .map((line) => {
        const y = cursorY - 2;
        cursorY += 16;
        return `<text x="${cx}" y="${y}" text-anchor="middle" font-size="12" font-style="italic" font-weight="600" fill="#475569">${esc(line)}</text>`;
      })
      .join('');

    // Badges row (Generation + optional Birth Order #1 + optional Deceased + optional Twin)
    const pillsY = cursorY - 8;
    const pillWidths: Array<{ w: number; bg: string; border: string; col: string; text: string }> = [
      { w: 62, bg: badgeBg, border: borderCol, col: badgeCol, text: `Gen ${node.generation + 1}` },
    ];
    if (typeof person.birthOrder === 'number' && Number.isFinite(person.birthOrder) && person.birthOrder > 0) {
      pillWidths.push({
        w: person.birthOrder === 1 ? 82 : 42,
        bg: '#FEF3C7',
        border: '#B45309',
        col: '#92400E',
        text: person.birthOrder === 1 ? '#1 Firstborn' : `#${person.birthOrder}`,
      });
    }
    if (isDeceased) {
      pillWidths.push({ w: 80, bg: '#FEE2E2', border: '#DC2626', col: '#991B1B', text: 'DECEASED' });
    }
    if (isTwin) {
      pillWidths.push({ w: 56, bg: '#F3E8FF', border: '#7C3AED', col: '#6D28D9', text: 'TWIN' });
    }
    const totalPillW = pillWidths.reduce((s, p) => s + p.w, 0) + (pillWidths.length - 1) * 6;
    let pillCursor = Math.round((PRINT_CARD_W - totalPillW) / 2);
    const pillsSvg = pillWidths
      .map((p) => {
        const pillX = pillCursor;
        pillCursor += p.w + 6;
        return `
          <rect x="${pillX}" y="${pillsY}" width="${p.w}" height="22" rx="11" fill="${p.bg}" stroke="${p.border}" stroke-width="1.4" />
          <text x="${pillX + p.w / 2}" y="${pillsY + 14.5}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${p.col}">${p.text}</text>
        `;
      })
      .join('');

    // Full details lines (high-contrast, legible, zero truncation)
    let detailY = pillsY + 40;
    const detailsSvg = plan.detailLines
      .map((item) => {
        const y = detailY;
        detailY += 18;
        return `<text x="${cx}" y="${y}" text-anchor="middle" font-size="13" font-weight="${item.bold ? '700' : '500'}" fill="${item.color || '#1F2937'}">${esc(item.text)}</text>`;
      })
      .join('');

    // Prominent collapsed-generation child count badge anchored cleanly beneath the parent card
    let collapsedBadgeSvg = '';
    if (plan.hiddenChildrenCount > 0) {
      const childLabel =
        plan.hiddenChildrenCount === 1 ? '1 Child' : `${plan.hiddenChildrenCount} Children`;
      const pillW = 166;
      const pillH = 34;
      const badgeX = Math.round((PRINT_CARD_W - pillW) / 2);
      const badgeY = PRINT_CARD_H + 14;
      const pillFill = isDeceased ? '#B91C1C' : borderCol;
      collapsedBadgeSvg = `
        <line x1="${cx}" y1="${PRINT_CARD_H}" x2="${cx}" y2="${badgeY}" stroke="${pillFill}" stroke-width="4" />
        <rect x="${badgeX}" y="${badgeY}" width="${pillW}" height="${pillH}" rx="17" fill="${pillFill}" stroke="#FFFFFF" stroke-width="2.5" />
        <text x="${cx}" y="${badgeY + 22}" text-anchor="middle" font-size="14.5" font-weight="800" fill="#FFFFFF">▼ ${esc(childLabel)}</text>
      `;
    }

    cardSvgs.push(`
      <g transform="translate(${px}, ${py})">
        <rect x="5" y="7" width="${PRINT_CARD_W}" height="${PRINT_CARD_H}" rx="16" fill="#0F172A" opacity="0.12" />
        <rect x="0" y="0" width="${PRINT_CARD_W}" height="${PRINT_CARD_H}" rx="16" fill="${cardBg}" stroke="${borderCol}" stroke-width="${isDeceased ? 3.5 : 2.4}" />
        <path d="M 16 0 L ${PRINT_CARD_W - 16} 0 Q ${PRINT_CARD_W} 0, ${PRINT_CARD_W} 16 L ${PRINT_CARD_W} 16 L 0 16 L 0 16 Q 0 0, 16 0 Z" fill="${topBarCol}" />

        <!-- Large 164×164 Portrait Frame -->
        <rect x="${photoX - 4}" y="${photoY - 4}" width="${PHOTO_SIZE + 8}" height="${PHOTO_SIZE + 8}" rx="21" fill="#FFFFFF" stroke="${borderCol}" stroke-width="3.5" />
        ${
          photoUri
            ? `<image href="${photoUri}" x="${photoX}" y="${photoY}" width="${PHOTO_SIZE}" height="${PHOTO_SIZE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />`
            : `<rect x="${photoX}" y="${photoY}" width="${PHOTO_SIZE}" height="${PHOTO_SIZE}" rx="18" fill="${badgeBg}" />
               <text x="${cx}" y="${photoY + PHOTO_SIZE / 2 + 18}" text-anchor="middle" font-size="48" font-weight="800" fill="${badgeCol}">${esc(initials || '?')}</text>`
        }

        ${nameSvg}
        ${aliasSvg}
        ${pillsSvg}
        ${detailsSvg}
        ${collapsedBadgeSvg}
      </g>
    `);
  }

  // Legend pills (only show visible generations + collapsed-children indicator when active)
  const legendY = viewHeight - margin - footerH - legendH;
  const legendItems: string[] = [];
  let lx = margin + 24;
  const maxGenLegend = Math.min(totalGenerations, GENERATION_PALETTE.length);
  for (let i = 0; i < maxGenLegend; i += 1) {
    if (options.hiddenGenerations?.has(i)) continue;
    const st = getGenerationStyle(i);
    legendItems.push(`
      <rect x="${lx}" y="${legendY + 12}" width="84" height="30" rx="15" fill="${st.soft}" stroke="${st.border}" stroke-width="2" />
      <text x="${lx + 42}" y="${legendY + 32}" text-anchor="middle" font-size="14" font-weight="700" fill="${st.border}">Gen ${i + 1}</text>
    `);
    lx += 96;
  }
  legendItems.push(`
    <rect x="${lx}" y="${legendY + 12}" width="136" height="30" rx="15" fill="#FEE2E2" stroke="#DC2626" stroke-width="2" />
    <text x="${lx + 68}" y="${legendY + 32}" text-anchor="middle" font-size="14" font-weight="700" fill="#991B1B">Deceased (Red)</text>
  `);
  lx += 148;
  legendItems.push(`
    <rect x="${lx}" y="${legendY + 12}" width="118" height="30" rx="15" fill="#F3E8FF" stroke="#7C3AED" stroke-width="2" />
    <text x="${lx + 59}" y="${legendY + 32}" text-anchor="middle" font-size="14" font-weight="700" fill="#6D28D9">Twins Bridge</text>
  `);
  lx += 130;
  legendItems.push(`
    <rect x="${lx}" y="${legendY + 12}" width="142" height="30" rx="15" fill="#FFF7ED" stroke="#A64B2A" stroke-width="2" />
    <text x="${lx + 71}" y="${legendY + 32}" text-anchor="middle" font-size="14" font-weight="700" fill="#A64B2A">♥ Spouse / Partner</text>
  `);
  if (anyCollapsedChildrenBadge) {
    lx += 154;
    legendItems.push(`
      <rect x="${lx}" y="${legendY + 12}" width="218" height="30" rx="15" fill="#1B4332" stroke="#1B4332" stroke-width="2" />
      <text x="${lx + 109}" y="${legendY + 32}" text-anchor="middle" font-size="13.5" font-weight="700" fill="#FFFFFF">▼ N Children (Collapsed Gen)</text>
    `);
  }

  const footerY = viewHeight - margin - footerH;
  const titleFontSize = Math.round(Math.max(36, headerH * 0.36));
  const subFontSize = Math.round(Math.max(17, headerH * 0.15));

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${viewWidth} ${viewHeight}" font-family="'Segoe UI', system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif">
  <defs>
    <linearGradient id="kwHeaderGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#123524" />
      <stop offset="55%" stop-color="#1B4332" />
      <stop offset="100%" stop-color="#2D6A4F" />
    </linearGradient>
    <linearGradient id="kwBgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#FCFBF7" />
      <stop offset="100%" stop-color="#F4F1E8" />
    </linearGradient>
    ${clipDefs.join('\n    ')}
  </defs>

  <!-- Archival Cream Background & Double Ornamental Frame -->
  <rect x="0" y="0" width="${viewWidth}" height="${viewHeight}" fill="url(#kwBgGrad)" />
  <rect x="${margin}" y="${margin}" width="${viewWidth - margin * 2}" height="${viewHeight - margin * 2}" rx="18" fill="none" stroke="#1B4332" stroke-width="4" />
  <rect x="${margin + 10}" y="${margin + 10}" width="${viewWidth - (margin + 10) * 2}" height="${viewHeight - (margin + 10) * 2}" rx="14" fill="none" stroke="#C9A227" stroke-width="1.8" />

  <!-- High-Contrast Heritage Header Banner -->
  <rect x="${margin + 16}" y="${margin + 16}" width="${viewWidth - (margin + 16) * 2}" height="${headerH - 16}" rx="12" fill="url(#kwHeaderGrad)" />
  <line x1="${margin + 16}" y1="${margin + headerH - 4}" x2="${viewWidth - margin - 16}" y2="${margin + headerH - 4}" stroke="#C9A227" stroke-width="4" />

  <text x="${margin + 48}" y="${margin + Math.round(headerH * 0.49)}" font-size="${titleFontSize}" font-weight="800" fill="#FFFFFF" letter-spacing="0.5">${esc(options.treeName)}</text>
  <text x="${margin + 48}" y="${margin + Math.round(headerH * 0.78)}" font-size="${subFontSize}" fill="#D8F3DC" font-weight="500">${esc(options.subtitle || 'Private Family Lineage, Heritage & Generations')}</text>

  <!-- Right-side Header Stats Pill -->
  <rect x="${viewWidth - margin - 430}" y="${margin + Math.round(headerH * 0.24)}" width="380" height="${Math.round(headerH * 0.54)}" rx="12" fill="#0D261A" fill-opacity="0.55" stroke="#C9A227" stroke-width="1.5" />
  <text x="${viewWidth - margin - 240}" y="${margin + Math.round(headerH * 0.48)}" text-anchor="middle" font-size="${Math.round(subFontSize * 1.02)}" font-weight="700" fill="#FFFFFF">${totalPeople} Relatives · ${esc(genSummaryText)}</text>
  <text x="${viewWidth - margin - 240}" y="${margin + Math.round(headerH * 0.7)}" text-anchor="middle" font-size="${Math.round(subFontSize * 0.86)}" fill="#FDE68A">${deceasedCount} Deceased · ${options.paperSize} ${options.orientation === 'landscape' ? 'Landscape' : 'Portrait'}</text>

  <!-- Main Scaled Family Tree Vector Canvas -->
  <g transform="translate(${offsetX.toFixed(2)}, ${offsetY.toFixed(2)}) scale(${scale.toFixed(4)})">
    ${connectorSvgs.join('\n')}
    ${cardSvgs.join('\n')}
  </g>

  <!-- Legend Strip -->
  <line x1="${margin + 20}" y1="${legendY}" x2="${viewWidth - margin - 20}" y2="${legendY}" stroke="#D6D3C9" stroke-width="2" />
  ${legendItems.join('\n')}

  <!-- Crisp Archival Footer -->
  <rect x="${margin + 16}" y="${footerY}" width="${viewWidth - (margin + 16) * 2}" height="${footerH - 16}" rx="10" fill="#1B4332" fill-opacity="0.08" />
  <text x="${margin + 36}" y="${footerY + Math.round((footerH - 16) * 0.46)}" font-size="16" font-weight="700" fill="#1B4332">${esc(options.treeName)} — Private Family Heritage Record</text>
  <text x="${margin + 36}" y="${footerY + Math.round((footerH - 16) * 0.78)}" font-size="13.5" fill="#374151">${esc(options.footerNote || 'Preserved with care for current and future generations. Not for public indexing.')}</text>

  <text x="${viewWidth - margin - 36}" y="${footerY + Math.round((footerH - 16) * 0.46)}" text-anchor="end" font-size="15" font-weight="600" fill="#1B4332">Printed ${esc(printedDate)}${options.preparedBy ? ` · Prepared by ${esc(options.preparedBy)}` : ''}</text>
  <text x="${viewWidth - margin - 36}" y="${footerY + Math.round((footerH - 16) * 0.78)}" text-anchor="end" font-size="13" fill="#374151">KinWeave Family Tree · ${options.paperSize} (${widthMm}×${heightMm} mm) Vector High-Resolution</text>
</svg>`;

  return { svg, widthMm, heightMm, viewWidth, viewHeight };
}
