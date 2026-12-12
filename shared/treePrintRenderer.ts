import type { Person, Relationship } from './types.ts';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeGenealogyLayout,
  GENERATION_PALETTE,
  getGenerationStyle,
  type TreeLayoutMode,
} from './treeLayout.ts';
import { computeAgeLabel, formatUncertainDate, relationshipLabel } from './validation.ts';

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

function truncate(str: string, max: number): string {
  const s = String(str || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Generates a true resolution-independent Vector SVG Poster sized accurately
 * to ISO 216 paper dimensions (A4 through A0) with crisp headers, legend,
 * color-coded generation cards, red deceased cards, twin bridges, and footers.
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
    collapsedIds: new Set(),
    hiddenGenerations: options.hiddenGenerations,
    layoutMode: options.layoutMode,
  });

  const twinIds = new Set<string>();
  for (const r of options.relationships) {
    if (r.type === 'twin') {
      twinIds.add(r.personAId);
      twinIds.add(r.personBId);
    }
  }

  const margin = Math.round(Math.min(viewWidth, viewHeight) * 0.025);
  const headerH = Math.round(Math.max(170, viewHeight * 0.085));
  const legendH = Math.round(Math.max(58, viewHeight * 0.032));
  const footerH = Math.round(Math.max(76, viewHeight * 0.04));

  const diagramX = margin + 24;
  const diagramY = margin + headerH + 26;
  const diagramW = viewWidth - (margin + 24) * 2;
  const diagramH = viewHeight - diagramY - legendH - footerH - margin - 26;

  // Expand vertical spacing cleanly for spacious portrait-first print cards (huge 148×148 portraits!)
  const PRINT_CARD_H = 286;
  const Y_SCALE = 1.56;
  const mapNodeY = (origY: number) => origY * Y_SCALE;
  const mapPointY = (origY: number, nodeOrigY?: number): number => {
    if (nodeOrigY === undefined) return origY * Y_SCALE;
    const rel = origY - nodeOrigY;
    if (rel <= 4) return mapNodeY(nodeOrigY) + rel; // top edge
    if (rel >= CARD_HEIGHT - 4) return mapNodeY(nodeOrigY) + PRINT_CARD_H + (rel - CARD_HEIGHT); // bottom edge
    return mapNodeY(nodeOrigY) + (rel / CARD_HEIGHT) * PRINT_CARD_H; // middle (e.g. partner line)
  };

  // Fit tree diagram cleanly inside the diagram box with generous padding
  const pad = 80;
  const contentMinX = layout.bounds.minX - pad;
  const contentMinY = mapNodeY(layout.bounds.minY) - pad;
  const contentMaxY = mapNodeY(layout.bounds.maxY - CARD_HEIGHT) + PRINT_CARD_H + pad;
  const contentW = Math.max(CARD_WIDTH + pad * 2, layout.bounds.maxX - layout.bounds.minX + pad * 2);
  const contentH = Math.max(PRINT_CARD_H + pad * 2, contentMaxY - contentMinY);

  const scale = Math.min(diagramW / contentW, diagramH / contentH, 2.2);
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

  // Render connectors (mapped cleanly to the spacious portrait-first print cards)
  const connectorSvgs: string[] = [];
  for (const c of layout.connectors) {
    const r = c.relationship;
    const isUncertain =
      r.status === 'uncertain' || r.status === 'disputed' || r.type === 'disputed' || r.type === 'unknown';
    const isNonBio = ['adoptive_parent', 'step_parent', 'foster_parent', 'guardian', 'donor', 'chosen_family'].includes(r.type);
    const dash = isUncertain ? 'stroke-dasharray="4 6"' : isNonBio ? 'stroke-dasharray="9 5"' : '';
    const nodeA = layout.nodes[r.personAId];
    const nodeB = layout.nodes[r.personBId];
    const parentGen = nodeA?.generation ?? 0;
    const genColor = options.colorByGeneration ? getGenerationStyle(parentGen).border : '#1B4332';

    const y1 = mapPointY(c.y1, nodeA?.y);
    const y2 = mapPointY(c.y2, nodeB?.y);

    if (c.kind === 'partner') {
      const mx = (c.x1 + c.x2) / 2;
      const my = (y1 + y2) / 2;
      const stroke = '#A64B2A';
      const partnerWidth = Math.max(2.4, 6.2 - parentGen * 1.0).toFixed(1);
      connectorSvgs.push(`
        <line x1="${c.x1}" y1="${y1}" x2="${c.x2}" y2="${y2}" stroke="${stroke}" stroke-width="${partnerWidth}" stroke-linecap="round" ${r.status === 'ended' ? 'stroke-dasharray="7 5"' : dash} />
        <circle cx="${mx}" cy="${my}" r="13" fill="#FFFFFF" stroke="${stroke}" stroke-width="2" />
        <text x="${mx}" y="${my + 4.5}" text-anchor="middle" font-size="13" font-weight="700" fill="${stroke}">${r.type === 'spouse' ? '♥' : '∞'}</text>
      `);
    } else if (c.kind === 'twin') {
      const mx = (c.x1 + c.x2) / 2;
      const archY = Math.min(y1, y2) - 30;
      connectorSvgs.push(`
        <path d="M ${c.x1} ${y1} Q ${mx} ${archY - 14}, ${c.x2} ${y2}" fill="none" stroke="#7C3AED" stroke-width="3.4" stroke-linecap="round" />
        <rect x="${mx - 34}" y="${archY - 12}" width="68" height="22" rx="11" fill="#F3E8FF" stroke="#7C3AED" stroke-width="1.8" />
        <text x="${mx}" y="${archY + 3}" text-anchor="middle" font-size="12" font-weight="700" fill="#6D28D9">Twins</text>
      `);
    } else if (c.kind === 'parent_child') {
      const stroke = options.layoutMode === 'living_tree' && !isUncertain && !isNonBio ? '#6B4423' : isNonBio ? '#2B5B84' : genColor;
      let d = '';
      if (options.layoutMode === 'living_tree') {
        const midY = (y1 + y2) / 2;
        d = `M ${c.x1} ${y1} C ${c.x1} ${midY}, ${c.x2} ${midY}, ${c.x2} ${y2}`;
      } else if (options.layoutMode === 'left_to_right') {
        const midX = c.midX ?? (c.x1 + c.x2) / 2;
        d = `M ${c.x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${c.x2} ${y2}`;
      } else if (options.layoutMode === 'radial') {
        const rcx = layout.radialCenter?.x ?? 1100;
        const rcy = (layout.radialCenter?.y ?? 900) * Y_SCALE;
        const r1 = Math.hypot(c.x1 - rcx, y1 - rcy);
        const r2 = Math.hypot(c.x2 - rcx, y2 - rcy);
        if (r1 < 30 || Math.abs(r2 - r1) < 20) {
          d = `M ${c.x1} ${y1} L ${c.x2} ${y2}`;
        } else {
          const a1 = Math.atan2(y1 - rcy, c.x1 - rcx);
          const a2 = Math.atan2(y2 - rcy, c.x2 - rcx);
          const midR = (r1 + r2) / 2;
          const mx1 = rcx + Math.cos(a1) * midR;
          const my1 = rcy + Math.sin(a1) * midR;
          const mx2 = rcx + Math.cos(a2) * midR;
          const my2 = rcy + Math.sin(a2) * midR;
          let delta = a2 - a1;
          while (delta > Math.PI) delta -= Math.PI * 2;
          while (delta < -Math.PI) delta += Math.PI * 2;
          const sweep = delta >= 0 ? 1 : 0;
          d = `M ${c.x1} ${y1} L ${mx1.toFixed(1)} ${my1.toFixed(1)} A ${midR.toFixed(1)} ${midR.toFixed(1)} 0 0 ${sweep} ${mx2.toFixed(1)} ${my2.toFixed(1)} L ${c.x2} ${y2}`;
        }
      } else {
        const midY = (y1 + y2) / 2;
        d = `M ${c.x1} ${y1} L ${c.x1} ${midY} L ${c.x2} ${midY} L ${c.x2} ${y2}`;
      }
      const maxParentGen = Math.max(1, layout.maxGeneration - 1);
      const genRatio = Math.min(1, Math.max(0, parentGen / maxParentGen));
      const branchWidth = (7.8 - genRatio * 5.6).toFixed(1);
      connectorSvgs.push(
        `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${branchWidth}" stroke-linecap="round" stroke-linejoin="round" ${dash} />`
      );
    } else {
      connectorSvgs.push(
        `<line x1="${c.x1}" y1="${y1}" x2="${c.x2}" y2="${y2}" stroke="#64748B" stroke-width="2.2" stroke-dasharray="6 4" />`
      );
    }
  }

  // Render crisp vector person cards with HUGE, crystal-clear 148×148 portraits!
  const cardSvgs: string[] = [];
  const clipDefs: string[] = [];
  for (const person of options.people) {
    const node = layout.nodes[person.id];
    if (!node) continue;
    const py = mapNodeY(node.y);
    const isDeceased = person.lifeStatus === 'deceased';
    const isTwin = twinIds.has(person.id);
    const genStyle = getGenerationStyle(node.generation);
    const cardBg = isDeceased ? '#FFF1F2' : '#FFFFFF';
    const borderCol = isDeceased ? '#DC2626' : options.colorByGeneration ? genStyle.border : '#1B4332';
    const topBarCol = isDeceased ? '#DC2626' : options.colorByGeneration ? genStyle.border : '#1B4332';
    const badgeBg = isDeceased ? '#FEE2E2' : options.colorByGeneration ? genStyle.soft : '#E6F2EC';
    const badgeCol = isDeceased ? '#991B1B' : options.colorByGeneration ? genStyle.border : '#1B4332';

    const dobText = formatUncertainDate(person.birthDate);
    const dodText = isDeceased && person.deathDate?.date ? formatUncertainDate(person.deathDate) : '';
    const ageText = computeAgeLabel(person.birthDate, person.deathDate, person.lifeStatus);
    const statusLine = `${person.sexGender || '—'} · ${isDeceased ? 'Deceased' : person.lifeStatus === 'living' ? 'Living' : 'Unknown'}${ageText ? ` · ${ageText}` : ''}`;

    const photoUri = options.photoDataUrls?.[person.id];
    const clipId = `clip_${person.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const initials = person.displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');

    // HUGE 148×148 rounded-square portrait centered prominently at the top of every card!
    const photoSize = 148;
    const photoX = Math.round((CARD_WIDTH - photoSize) / 2);
    const photoY = 20;
    const cx = CARD_WIDTH / 2;

    if (photoUri) {
      clipDefs.push(
        `<clipPath id="${clipId}"><rect x="${photoX}" y="${photoY}" width="${photoSize}" height="${photoSize}" rx="16" /></clipPath>`
      );
    }

    // Build centered badges row (Gen + optional Deceased + optional Twin)
    const pillWidths: Array<{ w: number; bg: string; border: string; col: string; text: string }> = [
      { w: 50, bg: badgeBg, border: borderCol, col: badgeCol, text: `Gen ${node.generation + 1}` },
    ];
    if (isDeceased) {
      pillWidths.push({ w: 72, bg: '#FEE2E2', border: '#DC2626', col: '#991B1B', text: 'DECEASED' });
    }
    if (isTwin) {
      pillWidths.push({ w: 52, bg: '#F3E8FF', border: '#7C3AED', col: '#6D28D9', text: 'TWIN' });
    }
    const totalPillW = pillWidths.reduce((s, p) => s + p.w, 0) + (pillWidths.length - 1) * 6;
    let pillCursor = Math.round((CARD_WIDTH - totalPillW) / 2);
    const pillsSvg = pillWidths
      .map((p) => {
        const px = pillCursor;
        pillCursor += p.w + 6;
        return `
          <rect x="${px}" y="198" width="${p.w}" height="19" rx="9.5" fill="${p.bg}" stroke="${p.border}" stroke-width="1.2" />
          <text x="${px + p.w / 2}" y="211" text-anchor="middle" font-size="9.5" font-weight="800" fill="${p.col}">${p.text}</text>
        `;
      })
      .join('');

    cardSvgs.push(`
      <g transform="translate(${node.x}, ${py})">
        <rect x="4" y="6" width="${CARD_WIDTH}" height="${PRINT_CARD_H}" rx="14" fill="#0F172A" opacity="0.1" />
        <rect x="0" y="0" width="${CARD_WIDTH}" height="${PRINT_CARD_H}" rx="14" fill="${cardBg}" stroke="${borderCol}" stroke-width="${isDeceased ? 3 : 1.8}" />
        <path d="M 14 0 L ${CARD_WIDTH - 14} 0 Q ${CARD_WIDTH} 0, ${CARD_WIDTH} 14 L ${CARD_WIDTH} 14 L 0 14 L 0 14 Q 0 0, 14 0 Z" fill="${topBarCol}" />

        <!-- HUGE 148×148 Portrait Frame -->
        <rect x="${photoX - 4}" y="${photoY - 4}" width="${photoSize + 8}" height="${photoSize + 8}" rx="19" fill="#FFFFFF" stroke="${borderCol}" stroke-width="3" />
        ${
          photoUri
            ? `<image href="${photoUri}" x="${photoX}" y="${photoY}" width="${photoSize}" height="${photoSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />`
            : `<rect x="${photoX}" y="${photoY}" width="${photoSize}" height="${photoSize}" rx="16" fill="${badgeBg}" />
               <text x="${cx}" y="${photoY + photoSize / 2 + 16}" text-anchor="middle" font-size="44" font-weight="800" fill="${badgeCol}">${esc(initials || '?')}</text>`
        }

        <text x="${cx}" y="190" text-anchor="middle" font-size="16" font-weight="800" fill="${isDeceased ? '#7F1D1D' : '#111827'}">${esc(truncate(person.displayName, 24))}</text>
        ${pillsSvg}

        <text x="${cx}" y="233" text-anchor="middle" font-size="11.5" font-weight="600" fill="${isDeceased ? '#991B1B' : '#374151'}">${esc(truncate(statusLine, 34))}</text>
        <text x="${cx}" y="250" text-anchor="middle" font-size="11" fill="#4B5563">Born: ${esc(truncate(dobText, 24))}${dodText ? ` · Died: ${esc(truncate(dodText, 16))}` : ''}</text>
        ${person.birthPlace ? `<text x="${cx}" y="268" text-anchor="middle" font-size="10.5" fill="#6B7280">${esc(truncate(person.birthPlace, 34))}</text>` : ''}
      </g>
    `);
  }

  // Legend pills (only show visible generations)
  const legendY = viewHeight - margin - footerH - legendH;
  const legendItems: string[] = [];
  let lx = margin + 28;
  const maxGenLegend = Math.min(totalGenerations, GENERATION_PALETTE.length);
  for (let i = 0; i < maxGenLegend; i += 1) {
    if (options.hiddenGenerations?.has(i)) continue;
    const st = getGenerationStyle(i);
    legendItems.push(`
      <rect x="${lx}" y="${legendY + 14}" width="84" height="30" rx="15" fill="${st.soft}" stroke="${st.border}" stroke-width="2" />
      <text x="${lx + 42}" y="${legendY + 34}" text-anchor="middle" font-size="14" font-weight="700" fill="${st.border}">Gen ${i + 1}</text>
    `);
    lx += 98;
  }
  legendItems.push(`
    <rect x="${lx}" y="${legendY + 14}" width="136" height="30" rx="15" fill="#FEE2E2" stroke="#DC2626" stroke-width="2" />
    <text x="${lx + 68}" y="${legendY + 34}" text-anchor="middle" font-size="14" font-weight="700" fill="#991B1B">Deceased (Red)</text>
  `);
  lx += 150;
  legendItems.push(`
    <rect x="${lx}" y="${legendY + 14}" width="118" height="30" rx="15" fill="#F3E8FF" stroke="#7C3AED" stroke-width="2" />
    <text x="${lx + 59}" y="${legendY + 34}" text-anchor="middle" font-size="14" font-weight="700" fill="#6D28D9">Twins Bridge</text>
  `);
  lx += 132;
  legendItems.push(`
    <rect x="${lx}" y="${legendY + 14}" width="136" height="30" rx="15" fill="#FFF7ED" stroke="#A64B2A" stroke-width="2" />
    <text x="${lx + 68}" y="${legendY + 34}" text-anchor="middle" font-size="14" font-weight="700" fill="#A64B2A">♥ Spouse / Partner</text>
  `);

  const footerY = viewHeight - margin - footerH;
  const titleFontSize = Math.round(Math.max(38, headerH * 0.34));
  const subFontSize = Math.round(Math.max(18, headerH * 0.14));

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

  <text x="${margin + 52}" y="${margin + Math.round(headerH * 0.48)}" font-size="${titleFontSize}" font-weight="800" fill="#FFFFFF" letter-spacing="0.5">${esc(options.treeName)}</text>
  <text x="${margin + 52}" y="${margin + Math.round(headerH * 0.77)}" font-size="${subFontSize}" fill="#D8F3DC" font-weight="500">${esc(options.subtitle || 'Private Family Lineage, Heritage & Generations')}</text>

  <!-- Right-side Header Stats Pill -->
  <rect x="${viewWidth - margin - 430}" y="${margin + Math.round(headerH * 0.25)}" width="380" height="${Math.round(headerH * 0.52)}" rx="12" fill="#0D261A" fill-opacity="0.55" stroke="#C9A227" stroke-width="1.5" />
  <text x="${viewWidth - margin - 240}" y="${margin + Math.round(headerH * 0.49)}" text-anchor="middle" font-size="${Math.round(subFontSize * 1.02)}" font-weight="700" fill="#FFFFFF">${totalPeople} Relatives · ${esc(genSummaryText)}</text>
  <text x="${viewWidth - margin - 240}" y="${margin + Math.round(headerH * 0.69)}" text-anchor="middle" font-size="${Math.round(subFontSize * 0.85)}" fill="#FDE68A">${deceasedCount} Deceased · ${options.paperSize} ${options.orientation === 'landscape' ? 'Landscape' : 'Portrait'}</text>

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
  <text x="${margin + 40}" y="${footerY + Math.round((footerH - 16) * 0.46)}" font-size="16" font-weight="700" fill="#1B4332">${esc(options.treeName)} — Private Family Heritage Record</text>
  <text x="${margin + 40}" y="${footerY + Math.round((footerH - 16) * 0.78)}" font-size="13.5" fill="#4B5563">${esc(options.footerNote || 'Preserved with care for current and future generations. Not for public indexing.')}</text>

  <text x="${viewWidth - margin - 40}" y="${footerY + Math.round((footerH - 16) * 0.46)}" text-anchor="end" font-size="15" font-weight="600" fill="#1B4332">Printed ${esc(printedDate)}${options.preparedBy ? ` · Prepared by ${esc(options.preparedBy)}` : ''}</text>
  <text x="${viewWidth - margin - 40}" y="${footerY + Math.round((footerH - 16) * 0.78)}" text-anchor="end" font-size="13" fill="#4B5563">KinWeave Family Tree · ${options.paperSize} (${widthMm}×${heightMm} mm) Vector High-Resolution</text>
</svg>`;

  return { svg, widthMm, heightMm, viewWidth, viewHeight };
}
