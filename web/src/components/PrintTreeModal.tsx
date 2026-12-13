import React, { useEffect, useMemo, useState } from 'react';
import type { Person, Relationship } from '@shared/types';
import { computeGenealogyLayout, getGenerationStyle, type TreeLayoutMode } from '@shared/treeLayout';
import {
  PAPER_SIZES_MM,
  renderTreePosterSvg,
  type PaperOrientation,
  type PaperSizeKey,
} from '@shared/treePrintRenderer';
import { resolveApiUrl } from '../api/client.ts';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode photo'));
    reader.readAsDataURL(blob);
  });
}

export function PrintTreeModal({
  treeId,
  treeName,
  preparedBy,
  people,
  relationships,
  initialLayoutMode,
  initialHiddenGenerations,
  initialCollapsedIds,
  onClose,
}: {
  treeId: string;
  treeName: string;
  preparedBy?: string;
  people: Person[];
  relationships: Relationship[];
  initialLayoutMode: TreeLayoutMode;
  initialHiddenGenerations?: Set<number>;
  initialCollapsedIds?: Set<string>;
  onClose: () => void;
}) {
  const [paperSize, setPaperSize] = useState<PaperSizeKey>('A0');
  const [orientation, setOrientation] = useState<PaperOrientation>('landscape');
  const [layoutMode, setLayoutMode] = useState<TreeLayoutMode>(initialLayoutMode);
  const [colorByGeneration, setColorByGeneration] = useState(true);
  const [subtitle, setSubtitle] = useState('Private Family Lineage, Heritage & Generations');
  const [footerNote, setFooterNote] = useState('Preserved with care for current and future generations.');
  const [hiddenGenerations, setHiddenGenerations] = useState<Set<number>>(
    () => new Set(initialHiddenGenerations ? Array.from(initialHiddenGenerations) : [])
  );
  const [respectCollapsedBranches, setRespectCollapsedBranches] = useState<boolean>(
    () => Boolean(initialCollapsedIds && initialCollapsedIds.size > 0)
  );
  const activeCollapsedIds = useMemo(
    () => (respectCollapsedBranches && initialCollapsedIds ? initialCollapsedIds : new Set<string>()),
    [respectCollapsedBranches, initialCollapsedIds]
  );
  const [photoDataUrls, setPhotoDataUrls] = useState<Record<string, string>>({});
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);

  // Embed all profile portraits as self-contained Data URLs so Vector SVG, Print PDF, and Ultra-HD PNG all display crystal-clear photos
  useEffect(() => {
    let cancelled = false;
    const withPhotos = people.filter((p) => Boolean(p.profilePhotoId));
    if (withPhotos.length === 0) {
      setPhotoDataUrls({});
      return;
    }
    setLoadingPhotos(true);
    const token = localStorage.getItem('kw_auth_token');
    Promise.all(
      withPhotos.map(async (p) => {
        try {
          const url = resolveApiUrl(`/api/trees/${treeId}/media/${p.profilePhotoId}/content`);
          const res = await fetch(url, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
          if (!res.ok) return null;
          const dataUrl = await blobToDataUrl(await res.blob());
          return [p.id, dataUrl] as const;
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const e of entries) {
        if (e && e[1]) map[e[0]] = e[1];
      }
      setPhotoDataUrls(map);
      setLoadingPhotos(false);
    });
    return () => {
      cancelled = true;
    };
  }, [treeId, people]);

  // Discover all generations & counts for the generation selector strip
  const fullLayoutInfo = useMemo(
    () =>
      computeGenealogyLayout({
        people,
        relationships,
        collapsedIds: new Set(),
        layoutMode: 'top_down',
      }),
    [people, relationships]
  );

  const totalGenerations = Math.max(1, fullLayoutInfo.maxGeneration + 1);
  const togglePrintGen = (genIdx: number) => {
    setHiddenGenerations((prev) => {
      const next = new Set(prev);
      if (next.has(genIdx)) next.delete(genIdx);
      else next.add(genIdx);
      return next;
    });
  };

  const poster = useMemo(
    () =>
      renderTreePosterSvg({
        treeName,
        subtitle,
        footerNote,
        preparedBy,
        paperSize,
        orientation,
        layoutMode,
        colorByGeneration,
        collapsedIds: activeCollapsedIds,
        hiddenGenerations,
        photoDataUrls,
        people,
        relationships,
      }),
    [
      treeName,
      subtitle,
      footerNote,
      preparedBy,
      paperSize,
      orientation,
      layoutMode,
      colorByGeneration,
      activeCollapsedIds,
      hiddenGenerations,
      photoDataUrls,
      people,
      relationships,
    ]
  );

  const handlePrintVectorPdf = () => {
    const win = window.open('', '_blank', 'noopener,noreferrer,width=1200,height=860');
    if (!win) {
      window.alert('Please allow pop-ups for this site to open the high-resolution print view.');
      return;
    }
    win.document.open();
    win.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${treeName} — ${paperSize} High-Resolution Poster</title>
  <style>
    @page { size: ${poster.widthMm}mm ${poster.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #1e293b; width: 100%; height: 100%; }
    .toolbar {
      position: fixed; top: 12px; right: 12px; z-index: 10; display: flex; gap: 8px;
      background: rgba(15, 23, 42, 0.9); padding: 10px 14px; border-radius: 10px; color: #fff;
      font-family: system-ui, sans-serif; align-items: center;
    }
    .toolbar button {
      background: #10b981; color: #fff; border: none; border-radius: 6px; padding: 8px 14px;
      font-weight: 700; cursor: pointer; font-size: 14px;
    }
    .page-wrap {
      width: 100%; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px;
    }
    svg { width: 100%; height: auto; max-width: ${poster.widthMm}mm; background: #fff; box-shadow: 0 20px 60px rgba(0,0,0,0.45); }
    @media print {
      html, body { background: #fff; }
      .toolbar { display: none !important; }
      .page-wrap { padding: 0; display: block; }
      svg { width: ${poster.widthMm}mm; height: ${poster.heightMm}mm; max-width: none; box-shadow: none; display: block; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span><strong>${paperSize} ${orientation}</strong> (${poster.widthMm}×${poster.heightMm} mm Vector)</span>
    <button onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="page-wrap">${poster.svg}</div>
</body>
</html>`);
    win.document.close();
  };

  const handleDownloadSvg = () => {
    const blob = new Blob([poster.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${treeName.replace(/[^a-z0-9-_]+/gi, '_')}_${paperSize}_${orientation}_vector.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadUltraHdPng = () => {
    setExportingPng(true);
    try {
      const svgBlob = new Blob([poster.svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        // Ultra-HD target (up to 6400px on the longest edge for razor-sharp A0/A1 wall posters)
        const maxEdge = paperSize === 'A0' || paperSize === 'A1' ? 6400 : 4800;
        const aspect = poster.viewWidth / poster.viewHeight;
        const cw = aspect >= 1 ? maxEdge : Math.round(maxEdge * aspect);
        const ch = aspect >= 1 ? Math.round(maxEdge / aspect) : maxEdge;
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FCFBF7';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          canvas.toBlob((pngBlob) => {
            if (pngBlob) {
              const pngUrl = URL.createObjectURL(pngBlob);
              const a = document.createElement('a');
              a.href = pngUrl;
              a.download = `${treeName.replace(/[^a-z0-9-_]+/gi, '_')}_${paperSize}_${orientation}_UltraHD.png`;
              a.click();
              URL.revokeObjectURL(pngUrl);
            }
            URL.revokeObjectURL(url);
            setExportingPng(false);
          }, 'image/png');
        } else {
          URL.revokeObjectURL(url);
          setExportingPng(false);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setExportingPng(false);
      };
      img.src = url;
    } catch {
      setExportingPng(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="print-studio-title">
      <div className="modal-panel" style={{ maxWidth: 960, width: '96%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <h2 id="print-studio-title" style={{ margin: 0 }}>High-Resolution Poster &amp; Print Studio (A4 – A0)</h2>
            <p className="help-text" style={{ margin: '4px 0 0 0' }}>
              Generates infinite-sharpness Vector SVG &amp; PDF posters with archival headers, color-coded generations, red deceased cards, twin bridges, and footers — razor-sharp even on full A0 wall posters.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
        </div>

        <div className="grid-2" style={{ marginTop: 12 }}>
          <div className="field-group">
            <label htmlFor="pr-size">Paper Size</label>
            <select
              id="pr-size"
              className="select"
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as PaperSizeKey)}
            >
              {(Object.keys(PAPER_SIZES_MM) as PaperSizeKey[]).map((k) => (
                <option key={k} value={k}>
                  {PAPER_SIZES_MM[k].label}
                </option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label htmlFor="pr-orient">Orientation</label>
            <select
              id="pr-orient"
              className="select"
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as PaperOrientation)}
            >
              <option value="landscape">Landscape (Wide — Best for Family Trees)</option>
              <option value="portrait">Portrait (Tall)</option>
            </select>
          </div>
          <div className="field-group">
            <label htmlFor="pr-layout">Tree Layout</label>
            <select
              id="pr-layout"
              className="select"
              value={layoutMode}
              onChange={(e) => setLayoutMode(e.target.value as TreeLayoutMode)}
            >
              <option value="top_down">Top-Down Hierarchy</option>
              <option value="living_tree">Living Tree (Botanical)</option>
              <option value="left_to_right">Left-to-Right Pedigree</option>
              <option value="radial">Radial Canopy</option>
            </select>
          </div>
          <div className="field-group" style={{ display: 'flex', alignItems: 'center', paddingTop: 22 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={colorByGeneration}
                onChange={(e) => setColorByGeneration(e.target.checked)}
              />
              Color-code cards by generation (Deceased always Red)
            </label>
            {initialCollapsedIds && initialCollapsedIds.size > 0 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 600, marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={respectCollapsedBranches}
                  onChange={(e) => setRespectCollapsedBranches(e.target.checked)}
                />
                Keep collapsed branches ({initialCollapsedIds.size}) &amp; show child counts
              </label>
            )}
          </div>
          <div className="field-group">
            <label htmlFor="pr-sub">Header Subtitle</label>
            <input id="pr-sub" className="input" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor="pr-foot">Footer Note</label>
            <input id="pr-foot" className="input" value={footerNote} onChange={(e) => setFooterNote(e.target.value)} />
          </div>
        </div>

        {/* Interactive Generation Selector for Printing */}
        <div
          className="card"
          style={{
            background: 'var(--surface-alt)',
            padding: '10px 12px',
            marginBottom: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <strong style={{ fontSize: '0.88rem' }}>Generations to Print:</strong>
          {Array.from({ length: totalGenerations }).map((_, idx) => {
            const st = getGenerationStyle(idx);
            const isHidden = hiddenGenerations.has(idx);
            const count = fullLayoutInfo.generationCounts[idx] || 0;
            return (
              <button
                key={idx}
                type="button"
                aria-pressed={!isHidden}
                onClick={() => togglePrintGen(idx)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: isHidden ? 'var(--surface)' : st.soft,
                  border: `1.5px solid ${isHidden ? 'var(--border)' : st.border}`,
                  color: isHidden ? 'var(--text-muted)' : st.border,
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  opacity: isHidden ? 0.55 : 1,
                  textDecoration: isHidden ? 'line-through' : 'none',
                }}
              >
                {isHidden ? '○' : '✓'} Gen {idx + 1} ({count})
              </button>
            );
          })}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={() => setHiddenGenerations(new Set())}
          >
            Select All
          </button>
        </div>

        {/* Live Vector Preview */}
        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 10,
            background: '#1e293b',
            padding: 12,
            marginBottom: 14,
            maxHeight: 360,
            overflow: 'auto',
            textAlign: 'center',
          }}
        >
          <div
            style={{ width: '100%', maxWidth: 860, margin: '0 auto' }}
            dangerouslySetInnerHTML={{
              __html: poster.svg.replace(
                /<svg([^>]*)>/,
                '<svg$1 style="width:100%;height:auto;display:block;border-radius:6px;">'
              ),
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="help-text">
            {loadingPhotos
              ? 'Loading high-resolution family portraits for print…'
              : Object.keys(photoDataUrls).length > 0
                ? `✓ ${Object.keys(photoDataUrls).length} high-resolution family portrait(s) embedded for crisp printing`
                : 'Add profile photos to relatives to display large portraits on the poster.'}
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" disabled={loadingPhotos} onClick={handlePrintVectorPdf}>
              Print / Save as Vector PDF ({paperSize})
            </button>
            <button type="button" className="btn" disabled={loadingPhotos} onClick={handleDownloadSvg}>
              Download Print-Shop Vector SVG (.svg)
            </button>
            <button type="button" className="btn" disabled={exportingPng || loadingPhotos} onClick={handleDownloadUltraHdPng}>
              {exportingPng ? 'Rendering Ultra-HD PNG…' : `Download Ultra-HD PNG (${paperSize})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
