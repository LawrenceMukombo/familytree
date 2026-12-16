import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Person, Relationship } from '@shared/types';
import { computeAgeLabel, formatUncertainDate, PARENT_LIKE_TYPES, relationshipLabel } from '@shared/validation';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeGenealogyLayout,
  GENERATION_PALETTE,
  getGenerationStyle,
  type TreeLayoutMode,
} from '@shared/treeLayout';
import { getPersonalLayout, savePersonalLayout } from '../offline/db.ts';
import { resolveMediaUrl } from '../api/client.ts';

interface Point {
  x: number;
  y: number;
}

export function TreeCanvas({
  treeId,
  people,
  relationships,
  sharedLayout,
  canEdit,
  searchQuery,
  focusPersonId,
  maxGenerations,
  hiddenGenerations,
  onToggleGeneration,
  onShowAllGenerations,
  onCollapsedChange,
  onSelectPerson,
  onOpenProfile,
  onProposeRelationship,
  onClickConnector,
  onArrangeChildren,
  onAddRelative,
  onSaveSharedLayout,
}: {
  treeId: string;
  people: Person[];
  relationships: Relationship[];
  sharedLayout?: Record<string, Point>;
  canEdit: boolean;
  searchQuery: string;
  focusPersonId: string | null;
  maxGenerations: number;
  hiddenGenerations?: Set<number>;
  onToggleGeneration?: (genIndex: number) => void;
  onShowAllGenerations?: () => void;
  onCollapsedChange?: (ids: Set<string>) => void;
  onSelectPerson: (person: Person) => void;
  onOpenProfile: (person: Person) => void;
  onProposeRelationship: (source: Person, target: Person) => void;
  onClickConnector?: (rel: Relationship) => void;
  onArrangeChildren?: (parent: Person) => void;
  onAddRelative: (person: Person) => void;
  onSaveSharedLayout?: (positions: Record<string, Point>) => Promise<void>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pan, setPan] = useState<Point>({ x: 60, y: 40 });
  const [zoom, setZoom] = useState(0.95);
  const [selectedId, setSelectedId] = useState<string | null>(focusPersonId);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [personalPositions, setPersonalPositions] = useState<Record<string, Point>>({});
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [connectTargetPickId, setConnectTargetPickId] = useState<string>('');
  const [colorByGeneration, setColorByGeneration] = useState<boolean>(
    () => localStorage.getItem('kw_gen_colors') !== 'false'
  );
  const [controlsCollapsed, setControlsCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem('kw_canvas_controls_collapsed');
    if (saved !== null) return saved === 'true';
    return typeof window !== 'undefined' && window.innerWidth <= 860;
  });
  const toggleControls = () => {
    setControlsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('kw_canvas_controls_collapsed', next ? 'true' : 'false');
      return next;
    });
  };
  const [layoutMode, setLayoutMode] = useState<TreeLayoutMode>(() => {
    const saved = localStorage.getItem('kw_layout_mode');
    if (saved === 'living_tree' || saved === 'left_to_right' || saved === 'radial' || saved === 'top_down') {
      return saved;
    }
    return 'top_down';
  });

  // Drag state
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [draggingCard, setDraggingCard] = useState<{
    personId: string;
    startClientX: number;
    startClientY: number;
    origPos: Point;
    currentPos: Point;
  } | null>(null);
  const [hoverTargetId, setHoverTargetId] = useState<string | null>(null);
  const [pinchDist, setPinchDist] = useState<number | null>(null);

  useEffect(() => {
    void getPersonalLayout(treeId).then((saved) => setPersonalPositions(saved));
    setConnectSourceId(null);
    setConnectTargetPickId('');
  }, [treeId]);

  useEffect(() => {
    localStorage.setItem('kw_gen_colors', colorByGeneration ? 'true' : 'false');
  }, [colorByGeneration]);

  useEffect(() => {
    localStorage.setItem('kw_layout_mode', layoutMode);
  }, [layoutMode]);

  // Compute hierarchical birth-order & partner-paired genealogy layout
  const layout = useMemo(
    () =>
      computeGenealogyLayout({
        people,
        relationships,
        collapsedIds,
        hiddenGenerations,
        layoutMode,
        focusPersonId,
        maxGenerations,
        personalPositions,
        sharedLayout,
      }),
    [people, relationships, collapsedIds, hiddenGenerations, layoutMode, focusPersonId, maxGenerations, personalPositions, sharedLayout]
  );

  const visiblePeople = useMemo(
    () => people.filter((p) => layout.visibleIds.has(p.id)),
    [people, layout.visibleIds]
  );

  // Precompute sibling, children, and partner counts for each person card
  const personCounts = useMemo(() => {
    const parentsMap = new Map<string, Set<string>>();
    const childrenMap = new Map<string, Set<string>>();
    const explicitSiblingsMap = new Map<string, Set<string>>();
    const twinsMap = new Map<string, Set<string>>();
    const partnersMap = new Map<string, Set<string>>();

    for (const p of people) {
      parentsMap.set(p.id, new Set());
      childrenMap.set(p.id, new Set());
      explicitSiblingsMap.set(p.id, new Set());
      twinsMap.set(p.id, new Set());
      partnersMap.set(p.id, new Set());
    }

    for (const r of relationships) {
      if (PARENT_LIKE_TYPES.includes(r.type)) {
        childrenMap.get(r.personAId)?.add(r.personBId);
        parentsMap.get(r.personBId)?.add(r.personAId);
      } else if (r.type === 'sibling') {
        explicitSiblingsMap.get(r.personAId)?.add(r.personBId);
        explicitSiblingsMap.get(r.personBId)?.add(r.personAId);
      } else if (r.type === 'twin') {
        explicitSiblingsMap.get(r.personAId)?.add(r.personBId);
        explicitSiblingsMap.get(r.personBId)?.add(r.personAId);
        twinsMap.get(r.personAId)?.add(r.personBId);
        twinsMap.get(r.personBId)?.add(r.personAId);
      } else if (r.type === 'partner' || r.type === 'spouse') {
        partnersMap.get(r.personAId)?.add(r.personBId);
        partnersMap.get(r.personBId)?.add(r.personAId);
      }
    }

    const result = new Map<string, { siblings: number; children: number; partners: number; twins: number }>();
    for (const p of people) {
      const sibSet = new Set<string>(explicitSiblingsMap.get(p.id) || []);
      for (const parentId of parentsMap.get(p.id) || []) {
        for (const otherChildId of childrenMap.get(parentId) || []) {
          if (otherChildId !== p.id) sibSet.add(otherChildId);
        }
      }
      result.set(p.id, {
        siblings: sibSet.size,
        children: childrenMap.get(p.id)?.size || 0,
        partners: partnersMap.get(p.id)?.size || 0,
        twins: twinsMap.get(p.id)?.size || 0,
      });
    }
    return result;
  }, [people, relationships]);

  // Merge active card drag into live positions
  const livePositions = useMemo(() => {
    const map: Record<string, Point> = {};
    for (const [id, node] of Object.entries(layout.nodes)) {
      map[id] = { x: node.x, y: node.y };
    }
    if (draggingCard) {
      map[draggingCard.personId] = draggingCard.currentPos;
    }
    return map;
  }, [layout.nodes, draggingCard]);

  // Wheel zoom around pointer
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = Math.min(2.4, Math.max(0.15, zoom * factor));
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;
    const scaleRatio = nextZoom / zoom;
    setPan({
      x: cursorX - (cursorX - pan.x) * scaleRatio,
      y: cursorY - (cursorY - pan.y) * scaleRatio,
    });
    setZoom(nextZoom);
  };

  const handleBgPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.person-node') || (e.target as HTMLElement).closest('.tree-canvas-hud')) return;
    setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (panning) {
      setPan({
        x: panning.origX + (e.clientX - panning.startX),
        y: panning.origY + (e.clientY - panning.startY),
      });
      return;
    }
    if (draggingCard) {
      const dx = (e.clientX - draggingCard.startClientX) / zoom;
      const dy = (e.clientY - draggingCard.startClientY) / zoom;
      const nextPos = { x: draggingCard.origPos.x + dx, y: draggingCard.origPos.y + dy };
      setDraggingCard({ ...draggingCard, currentPos: nextPos });

      let foundTarget: string | null = null;
      for (const p of visiblePeople) {
        if (p.id === draggingCard.personId) continue;
        const pos = livePositions[p.id];
        if (!pos) continue;
        if (Math.abs(nextPos.x - pos.x) < 175 && Math.abs(nextPos.y - pos.y) < 95) {
          foundTarget = p.id;
          break;
        }
      }
      setHoverTargetId(foundTarget);
    }
  };

  const handlePointerUp = () => {
    if (panning) {
      setPanning(null);
      return;
    }
    if (draggingCard) {
      const movedDist = Math.hypot(
        draggingCard.currentPos.x - draggingCard.origPos.x,
        draggingCard.currentPos.y - draggingCard.origPos.y
      );
      if (hoverTargetId && canEdit) {
        const src = people.find((p) => p.id === draggingCard.personId);
        const tgt = people.find((p) => p.id === hoverTargetId);
        if (src && tgt) onProposeRelationship(src, tgt);
      } else if (movedDist > 8) {
        const nextPersonal = { ...personalPositions, [draggingCard.personId]: draggingCard.currentPos };
        setPersonalPositions(nextPersonal);
        void savePersonalLayout(treeId, nextPersonal);
      }
      setDraggingCard(null);
      setHoverTargetId(null);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      if (panning) setPanning(null);
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const d = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      if (pinchDist !== null && pinchDist > 0 && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
        const nextZoom = Math.min(2.4, Math.max(0.15, zoom * (d / pinchDist)));
        const scaleRatio = nextZoom / zoom;
        setPan((prev) => ({
          x: midX - (midX - prev.x) * scaleRatio,
          y: midY - (midY - prev.y) * scaleRatio,
        }));
        setZoom(nextZoom);
      }
      setPinchDist(d);
    }
  };

  const fitToTree = () => {
    const pts = Object.values(livePositions);
    if (pts.length === 0 || !containerRef.current) return;
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x + CARD_WIDTH));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y + CARD_HEIGHT + 40));
    const rect = containerRef.current.getBoundingClientRect();
    const padX = rect.width < 500 ? 24 : 60;
    const padY = rect.height < 500 ? 24 : 60;
    const treeW = Math.max(1, maxX - minX);
    const treeH = Math.max(1, maxY - minY);
    const scaleX = (rect.width - padX * 2) / treeW;
    const scaleY = (rect.height - padY * 2) / treeH;
    const nextZoom = Math.min(1.1, Math.max(0.15, Math.min(scaleX, scaleY)));
    const centeredX = (rect.width - treeW * nextZoom) / 2 - minX * nextZoom;
    const centeredY = (rect.height - treeH * nextZoom) / 2 - minY * nextZoom;
    setZoom(nextZoom);
    setPan({ x: centeredX, y: Math.max(padY - minY * nextZoom, centeredY) });
  };

  // Auto-fit nicely whenever the user switches layout mode OR loads a tree (especially helpful on mobile!)
  useEffect(() => {
    const t = setTimeout(() => fitToTree(), 50);
    return () => clearTimeout(t);
  }, [layoutMode, treeId, visiblePeople.length]);

  const centerOnPerson = (personId: string) => {
    const pos = livePositions[personId];
    const rect = containerRef.current?.getBoundingClientRect();
    if (!pos || !rect) return;
    setPan({
      x: rect.width / 2 - (pos.x + CARD_WIDTH / 2) * zoom,
      y: rect.height / 2 - (pos.y + CARD_HEIGHT / 2) * zoom,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setConnectSourceId(null);
      setConnectTargetPickId('');
      setDraggingCard(null);
      setHoverTargetId(null);
      return;
    }
    if (visiblePeople.length === 0) return;
    const idx = visiblePeople.findIndex((p) => p.id === selectedId);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = visiblePeople[(idx + 1) % visiblePeople.length];
      setSelectedId(next.id);
      onSelectPerson(next);
      centerOnPerson(next.id);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = visiblePeople[(idx - 1 + visiblePeople.length) % visiblePeople.length];
      setSelectedId(prev.id);
      onSelectPerson(prev);
      centerOnPerson(prev.id);
    } else if (e.key === 'Enter' && selectedId) {
      const p = visiblePeople.find((x) => x.id === selectedId);
      if (p) onOpenProfile(p);
    }
  };

  useEffect(() => {
    onCollapsedChange?.(collapsedIds);
  }, [collapsedIds, onCollapsedChange]);

  const toggleCollapse = (personId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  };

  const collapseAll = () => {
    const parents = Object.values(layout.nodes)
      .filter((n) => n.hasChildren && n.generation >= 0)
      .map((n) => n.personId);
    setCollapsedIds(new Set(parents));
  };

  const expandAll = () => setCollapsedIds(new Set());

  const normalizedQuery = searchQuery.trim().toLowerCase();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: 8, minHeight: 0 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={!controlsCollapsed}
          title={controlsCollapsed ? 'Show zoom, layout, and legend controls' : 'Hide zoom, layout, and legend controls for more canvas space'}
          onClick={toggleControls}
        >
          {controlsCollapsed ? '▸ Show Canvas Controls' : '▾ Hide Controls'}
        </button>
        {!controlsCollapsed && (
          <>
            <select
              className="select"
              style={{ width: 'auto', minHeight: 32, padding: '4px 10px', fontSize: '0.88rem', fontWeight: 600 }}
              aria-label="Choose tree layout style"
              value={layoutMode}
              onChange={(e) => setLayoutMode(e.target.value as TreeLayoutMode)}
            >
              <option value="top_down">Layout: Top-Down Hierarchy</option>
              <option value="living_tree">Layout: Living Tree (Botanical)</option>
              <option value="left_to_right">Layout: Left-to-Right Pedigree</option>
              <option value="radial">Layout: Radial Canopy</option>
            </select>
            <button type="button" className="btn btn-sm" onClick={() => setZoom((z) => Math.min(2.2, z + 0.15))} aria-label="Zoom in">
              + Zoom
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setZoom((z) => Math.max(0.3, z - 0.15))} aria-label="Zoom out">
              − Zoom
            </button>
            <button type="button" className="btn btn-sm" onClick={fitToTree}>
              Fit Tree
            </button>
            {selectedId && (
              <button type="button" className="btn btn-sm" onClick={() => centerOnPerson(selectedId)}>
                Center Selected
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={collapseAll}>
              Collapse Branches
            </button>
            <button type="button" className="btn btn-sm" onClick={expandAll} disabled={collapsedIds.size === 0}>
              Expand All
            </button>
            <label
              className="btn btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
            >
              <input
                type="checkbox"
                checked={colorByGeneration}
                onChange={(e) => setColorByGeneration(e.target.checked)}
              />
              Color by Generation
            </label>
            {Object.keys(personalPositions).length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPersonalPositions({});
                  void savePersonalLayout(treeId, {});
                }}
              >
                Auto-Arrange Hierarchy
              </button>
            )}
            {onSaveSharedLayout && Object.keys(personalPositions).length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void onSaveSharedLayout(livePositions)}
              >
                Save Shared Layout
              </button>
            )}
          </>
        )}
        {connectSourceId && (() => {
          const srcPerson = people.find((x) => x.id === connectSourceId);
          const candidateTargets = people
            .filter((x) => x.id !== connectSourceId)
            .sort((a, b) => a.displayName.localeCompare(b.displayName));
          return (
            <div
              className="banner"
              role="status"
              style={{
                width: '100%',
                marginTop: 6,
                marginBottom: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                background: 'var(--primary-soft)',
                borderColor: 'var(--primary)',
              }}
            >
              <span>
                Connecting <strong>{srcPerson?.displayName || 'person'}</strong> — click any second card on the tree, or pick them here:
              </span>
              <select
                className="select"
                style={{ flex: '1 1 160px', maxWidth: '100%', minHeight: 38 }}
                aria-label="Choose second person to connect"
                value={connectTargetPickId}
                onChange={(e) => setConnectTargetPickId(e.target.value)}
              >
                <option value="">— Select person to relate —</option>
                {candidateTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!connectTargetPickId}
                onClick={() => {
                  const tgt = people.find((x) => x.id === connectTargetPickId);
                  if (srcPerson && tgt) {
                    setConnectSourceId(null);
                    setConnectTargetPickId('');
                    onProposeRelationship(srcPerson, tgt);
                  }
                }}
              >
                Relate Now
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setConnectSourceId(null);
                  setConnectTargetPickId('');
                }}
              >
                Cancel
              </button>
            </div>
          );
        })()}
      </div>

      {/* Interactive Generation Show/Hide Bar + Legend */}
      {!controlsCollapsed && layout.maxGeneration >= 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: '0.8rem' }}>
          <span className="help-text">Generations (click to hide/show):</span>
          {Array.from({ length: layout.maxGeneration + 1 }).map((_, idx) => {
            const st = getGenerationStyle(idx);
            const isHidden = Boolean(hiddenGenerations?.has(idx));
            const count = layout.generationCounts[idx] || 0;
            return (
              <button
                key={idx}
                type="button"
                aria-pressed={!isHidden}
                title={isHidden ? `Click to show Generation ${idx + 1}` : `Click to hide Generation ${idx + 1}`}
                onClick={() => onToggleGeneration?.(idx)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 9px',
                  borderRadius: 999,
                  background: isHidden ? 'var(--surface-alt)' : colorByGeneration ? st.soft : 'var(--primary-soft)',
                  border: `1.5px solid ${isHidden ? 'var(--border)' : colorByGeneration ? st.border : 'var(--primary)'}`,
                  color: isHidden ? 'var(--text-muted)' : colorByGeneration ? st.border : 'var(--primary)',
                  fontWeight: 700,
                  cursor: 'pointer',
                  opacity: isHidden ? 0.6 : 1,
                  textDecoration: isHidden ? 'line-through' : 'none',
                }}
              >
                {isHidden ? '○' : '✓'} Gen {idx + 1} ({count})
              </button>
            );
          })}
          {hiddenGenerations && hiddenGenerations.size > 0 && onShowAllGenerations && (
            <button type="button" className="btn btn-sm" style={{ minHeight: 24, padding: '1px 8px', fontSize: '0.76rem' }} onClick={onShowAllGenerations}>
              Show All
            </button>
          )}
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '2px 8px',
              borderRadius: 999,
              background: '#fee2e2',
              border: '1.5px solid #dc2626',
              color: '#991b1b',
              fontWeight: 700,
            }}
          >
            Deceased
          </span>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '2px 8px',
              borderRadius: 999,
              background: '#f3e8ff',
              border: '1.5px solid #7c3aed',
              color: '#6d28d9',
              fontWeight: 700,
            }}
          >
            Twins
          </span>
        </div>
      )}

      <div
        ref={containerRef}
        className="tree-canvas-wrap"
        tabIndex={0}
        role="region"
        aria-label="Interactive hierarchical family tree canvas. Siblings are ordered by birth date left to right; partners sit side by side."
        onWheel={handleWheel}
        onPointerDown={handleBgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onTouchMove={handleTouchMove}
        onTouchEnd={() => setPinchDist(null)}
        onKeyDown={handleKeyDown}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            position: 'absolute',
            inset: 0,
          }}
        >
          {/* Layout-Specific Artistic Backdrop + Clickable Genealogy Connectors SVG Layer */}
          <svg
            width="6000"
            height="4000"
            style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', overflow: 'visible' }}
          >
            {/* Living Tree Botanical Backdrop: Leafy Canopy + Textured Trunk + Spreading Roots */}
            {layoutMode === 'living_tree' && visiblePeople.length > 0 && (() => {
              const b = layout.bounds;
              const canopyW = Math.max(540, b.maxX - b.minX + 280);
              const canopyH = Math.max(360, b.maxY - b.minY + 180);
              const trunkX = b.centerX;
              const trunkTopY = b.maxY - 30;
              const trunkBotY = b.maxY + 230;
              return (
                <g aria-hidden="true">
                  {/* Soft layered leafy canopy clouds */}
                  <ellipse
                    cx={b.centerX}
                    cy={b.centerY - 25}
                    rx={canopyW * 0.54}
                    ry={canopyH * 0.56}
                    fill="#D8F3DC"
                    opacity="0.58"
                  />
                  <ellipse
                    cx={b.centerX - canopyW * 0.24}
                    cy={b.centerY + 10}
                    rx={canopyW * 0.32}
                    ry={canopyH * 0.42}
                    fill="#B7E4C7"
                    opacity="0.45"
                  />
                  <ellipse
                    cx={b.centerX + canopyW * 0.24}
                    cy={b.centerY + 10}
                    rx={canopyW * 0.32}
                    ry={canopyH * 0.42}
                    fill="#B7E4C7"
                    opacity="0.45"
                  />
                  <ellipse
                    cx={b.centerX}
                    cy={b.minY + 30}
                    rx={canopyW * 0.36}
                    ry={canopyH * 0.28}
                    fill="#95D5B2"
                    opacity="0.32"
                  />
                  {/* Tree Trunk & Spreading Roots */}
                  <path
                    d={`M ${trunkX - 46} ${trunkTopY}
                        C ${trunkX - 42} ${trunkTopY + 95}, ${trunkX - 58} ${trunkBotY - 50}, ${trunkX - 145} ${trunkBotY}
                        L ${trunkX - 75} ${trunkBotY}
                        C ${trunkX - 38} ${trunkBotY - 22}, ${trunkX - 18} ${trunkBotY - 12}, ${trunkX} ${trunkBotY + 10}
                        C ${trunkX + 18} ${trunkBotY - 12}, ${trunkX + 38} ${trunkBotY - 22}, ${trunkX + 75} ${trunkBotY}
                        L ${trunkX + 145} ${trunkBotY}
                        C ${trunkX + 58} ${trunkBotY - 50}, ${trunkX + 42} ${trunkTopY + 95}, ${trunkX + 46} ${trunkTopY}
                        Z`}
                    fill="#6B4423"
                    opacity="0.82"
                  />
                  {/* Subtle bark highlight */}
                  <path
                    d={`M ${trunkX - 12} ${trunkTopY + 10} Q ${trunkX - 4} ${trunkTopY + 110}, ${trunkX - 24} ${trunkBotY - 25}`}
                    stroke="#8D6340"
                    strokeWidth="6"
                    fill="none"
                    strokeLinecap="round"
                    opacity="0.55"
                  />
                  {/* Ground meadow arc */}
                  <ellipse cx={trunkX} cy={trunkBotY + 14} rx={210} ry={22} fill="#74C69D" opacity="0.4" />
                </g>
              );
            })()}

            {/* Radial Concentric Generation Rings (matched to dynamic zero-overlap radii) */}
            {layoutMode === 'radial' && visiblePeople.length > 0 && (() => {
              const rcx = layout.radialCenter?.x ?? 1100;
              const rcy = layout.radialCenter?.y ?? 900;
              return (
                <g aria-hidden="true">
                  {Array.from({ length: Math.max(1, layout.maxGeneration) }).map((_, idx) => {
                    const genIdx = idx + 1;
                    const r = layout.radialRingRadii?.[genIdx] || genIdx * 390 + 80;
                    const st = getGenerationStyle(genIdx);
                    return (
                      <circle
                        key={genIdx}
                        cx={rcx}
                        cy={rcy}
                        r={r}
                        fill="none"
                        stroke={colorByGeneration ? st.border : '#c4bdb0'}
                        strokeWidth="1.5"
                        strokeDasharray="6 8"
                        opacity="0.38"
                      />
                    );
                  })}
                </g>
              );
            })()}

            {layout.connectors.map((c) => {
              const r = c.relationship;
              const isUncertain =
                r.status === 'uncertain' || r.status === 'disputed' || r.type === 'disputed' || r.type === 'unknown';
              const isNonBio = [
                'adoptive_parent',
                'step_parent',
                'foster_parent',
                'guardian',
                'donor',
                'chosen_family',
              ].includes(r.type);

              const strokeDasharray = isUncertain ? '3 5' : isNonBio ? '8 4' : undefined;
              const parentGen = layout.nodes[r.personAId]?.generation ?? 0;
              const genColor = colorByGeneration ? getGenerationStyle(parentGen).border : '#1b4332';
              const stroke =
                c.kind === 'partner'
                  ? '#a64b2a'
                  : layoutMode === 'living_tree' && !isUncertain && !isNonBio
                    ? '#6B4423'
                    : isUncertain
                      ? '#a64b2a'
                      : isNonBio
                        ? '#2b5b84'
                        : genColor;

              const handleConnectorClick = (e: React.MouseEvent) => {
                e.stopPropagation();
                if (onClickConnector) onClickConnector(r);
              };

              if (c.kind === 'partner') {
                const mx = (c.x1 + c.x2) / 2;
                const my = (c.y1 + c.y2) / 2;
                const partnerWidth = Number(Math.max(2.2, 5.6 - parentGen * 0.9).toFixed(1));
                return (
                  <g
                    key={c.id}
                    style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                    onClick={handleConnectorClick}
                  >
                    <title>Click to edit or disconnect {relationshipLabel(r.type)} relationship</title>
                    <line x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} stroke="transparent" strokeWidth={18} />
                    <line
                      x1={c.x1}
                      y1={c.y1}
                      x2={c.x2}
                      y2={c.y2}
                      stroke={stroke}
                      strokeWidth={partnerWidth}
                      strokeLinecap="round"
                      strokeDasharray={r.status === 'ended' ? '6 4' : strokeDasharray}
                    />
                    <circle cx={mx} cy={my} r={11} fill="#ffffff" stroke={stroke} strokeWidth={1.8} />
                    <text x={mx} y={my + 3.5} textAnchor="middle" fontSize="10" fontWeight="700" fill={stroke}>
                      {r.type === 'spouse' ? '♥' : '∞'}
                    </text>
                  </g>
                );
              }

              if (c.kind === 'parent_child') {
                let d = '';
                let labelX = (c.x1 + c.x2) / 2;
                let labelY = (c.y1 + c.y2) / 2;
                // Progressive generation-based thickness: thickest at Generation 1 (7px) tapering smoothly to youngest generation (2px)
                const maxParentGen = Math.max(1, layout.maxGeneration - 1);
                const genRatio = Math.min(1, Math.max(0, parentGen / maxParentGen));
                const branchWidth = Number((7.0 - genRatio * 5.0).toFixed(1));

                if (layoutMode === 'living_tree') {
                  // Organic curved wooden branch tapering upward with generation
                  const midY = c.midY ?? (c.y1 + c.y2) / 2;
                  d = `M ${c.x1} ${c.y1} C ${c.x1} ${midY}, ${c.x2} ${midY}, ${c.x2} ${c.y2}`;
                  labelY = midY;
                } else if (layoutMode === 'left_to_right') {
                  const midX = c.midX ?? (c.x1 + c.x2) / 2;
                  d = `M ${c.x1} ${c.y1} L ${midX} ${c.y1} L ${midX} ${c.y2} L ${c.x2} ${c.y2}`;
                  labelX = midX;
                } else if (layoutMode === 'radial') {
                  const rcx = layout.radialCenter?.x ?? 1100;
                  const rcy = layout.radialCenter?.y ?? 900;
                  const r1 = Math.hypot(c.x1 - rcx, c.y1 - rcy);
                  const r2 = Math.hypot(c.x2 - rcx, c.y2 - rcy);
                  if (r1 < 30 || Math.abs(r2 - r1) < 20) {
                    d = `M ${c.x1} ${c.y1} L ${c.x2} ${c.y2}`;
                  } else {
                    const a1 = Math.atan2(c.y1 - rcy, c.x1 - rcx);
                    const a2 = Math.atan2(c.y2 - rcy, c.x2 - rcx);
                    const midR = (r1 + r2) / 2;
                    const mx1 = rcx + Math.cos(a1) * midR;
                    const my1 = rcy + Math.sin(a1) * midR;
                    const mx2 = rcx + Math.cos(a2) * midR;
                    const my2 = rcy + Math.sin(a2) * midR;
                    let delta = a2 - a1;
                    while (delta > Math.PI) delta -= Math.PI * 2;
                    while (delta < -Math.PI) delta += Math.PI * 2;
                    const sweep = delta >= 0 ? 1 : 0;
                    d = `M ${c.x1} ${c.y1} L ${mx1.toFixed(1)} ${my1.toFixed(1)} A ${midR.toFixed(1)} ${midR.toFixed(1)} 0 0 ${sweep} ${mx2.toFixed(1)} ${my2.toFixed(1)} L ${c.x2} ${c.y2}`;
                  }
                } else {
                  const midY = c.midY ?? (c.y1 + c.y2) / 2;
                  d = `M ${c.x1} ${c.y1} L ${c.x1} ${midY} L ${c.x2} ${midY} L ${c.x2} ${c.y2}`;
                  labelY = midY;
                }

                return (
                  <g
                    key={c.id}
                    style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                    onClick={handleConnectorClick}
                  >
                    <title>Click to edit or disconnect {relationshipLabel(r.type)} relationship</title>
                    <path d={d} fill="none" stroke="transparent" strokeWidth={16} strokeLinejoin="round" />
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={branchWidth}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={strokeDasharray}
                    />
                    {c.label && (
                      <>
                        <rect
                          x={labelX - 46}
                          y={labelY - 10}
                          width="92"
                          height="18"
                          rx="9"
                          fill="#ffffff"
                          stroke={stroke}
                          strokeWidth="1"
                        />
                        <text
                          x={labelX}
                          y={labelY + 2.5}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight="600"
                          fill="#1a2421"
                        >
                          {relationshipLabel(r.type).slice(0, 15)}
                        </text>
                      </>
                    )}
                  </g>
                );
              }

              if (c.kind === 'twin') {
                const mx = (c.x1 + c.x2) / 2;
                const archY = Math.min(c.y1, c.y2) - 28;
                const twinPath = `M ${c.x1} ${c.y1} Q ${mx} ${archY - 12}, ${c.x2} ${c.y2}`;
                return (
                  <g
                    key={c.id}
                    style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                    onClick={handleConnectorClick}
                  >
                    <title>Click to edit or disconnect Twin pairing</title>
                    <path d={twinPath} fill="none" stroke="transparent" strokeWidth={18} />
                    <path d={twinPath} fill="none" stroke="#7c3aed" strokeWidth={3} strokeLinecap="round" />
                    <rect x={mx - 30} y={archY - 11} width="60" height="19" rx="9.5" fill="#f3e8ff" stroke="#7c3aed" strokeWidth="1.5" />
                    <text x={mx} y={archY + 2} textAnchor="middle" fontSize="10" fontWeight="700" fill="#6d28d9">
                      Twins
                    </text>
                  </g>
                );
              }

              const mx = (c.x1 + c.x2) / 2;
              const my = (c.y1 + c.y2) / 2;
              return (
                <g
                  key={c.id}
                  style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                  onClick={handleConnectorClick}
                >
                  <title>Click to edit or disconnect {relationshipLabel(r.type)} relationship</title>
                  <line x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} stroke="transparent" strokeWidth={16} />
                  <line
                    x1={c.x1}
                    y1={c.y1}
                    x2={c.x2}
                    y2={c.y2}
                    stroke={stroke}
                    strokeWidth={2}
                    strokeDasharray="6 4"
                  />
                  <rect x={mx - 36} y={my - 9} width="72" height="17" rx="8" fill="#ffffff" stroke={stroke} strokeWidth="1" />
                  <text x={mx} y={my + 3} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#1a2421">
                    {c.label.slice(0, 12)}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Person cards */}
          {visiblePeople.map((person) => {
            const node = layout.nodes[person.id];
            if (!node) return null;
            const pos = livePositions[person.id] || { x: node.x, y: node.y };
            const isSelected = selectedId === person.id;
            const isDropTarget = hoverTargetId === person.id;
            const isMatch =
              normalizedQuery.length > 0 &&
              (person.displayName.toLowerCase().includes(normalizedQuery) ||
                person.aliases.some((a) => a.toLowerCase().includes(normalizedQuery)));
            const isCollapsed = collapsedIds.has(person.id);
            const genStyle = getGenerationStyle(node.generation);
            const isDeceased = person.lifeStatus === 'deceased';

            return (
              <div
                key={person.id}
                className={`person-node ${isSelected ? 'selected' : ''} ${isDropTarget ? 'drop-target' : ''} ${isMatch ? 'search-match' : ''}`}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: CARD_WIDTH,
                  borderWidth: isDeceased ? 2 : 1,
                  borderColor: isDeceased ? '#dc2626' : undefined,
                  borderTopWidth: 5,
                  borderTopColor: isDeceased
                    ? '#dc2626'
                    : colorByGeneration
                      ? genStyle.border
                      : 'var(--primary)',
                  background: isDropTarget
                    ? 'var(--accent-soft)'
                    : isDeceased
                      ? '#fff1f2'
                      : colorByGeneration && isSelected
                        ? genStyle.soft
                        : 'var(--surface)',
                }}
                role="button"
                tabIndex={0}
                aria-label={`${person.displayName}, Generation ${node.generation + 1}, ${person.lifeStatus}, born ${formatUncertainDate(person.birthDate)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (connectSourceId && connectSourceId !== person.id) {
                    const src = people.find((x) => x.id === connectSourceId);
                    setConnectSourceId(null);
                    setConnectTargetPickId('');
                    if (src) onProposeRelationship(src, person);
                    return;
                  }
                  setSelectedId(person.id);
                  onSelectPerson(person);
                }}
                onDoubleClick={() => onOpenProfile(person)}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  e.stopPropagation();
                  setDraggingCard({
                    personId: person.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origPos: pos,
                    currentPos: pos,
                  });
                }}
              >
                {person.profilePhotoId && (
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
                    <img
                      src={resolveMediaUrl(`/api/trees/${treeId}/media/${person.profilePhotoId}/content`)}
                      alt={person.displayName}
                      style={{
                        width: 112,
                        height: 112,
                        borderRadius: 12,
                        objectFit: 'cover',
                        border: `3px solid ${isDeceased ? '#dc2626' : colorByGeneration ? genStyle.border : 'var(--border)'}`,
                        boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
                      }}
                    />
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <div className="person-node-name">{person.displayName}</div>
                  </div>
                  <span
                    className="badge"
                    style={{
                      fontSize: '0.68rem',
                      background: colorByGeneration ? genStyle.soft : 'var(--surface-alt)',
                      color: colorByGeneration ? genStyle.border : 'var(--text-muted)',
                      borderColor: colorByGeneration ? genStyle.border : 'var(--border)',
                    }}
                  >
                    Gen {node.generation + 1}
                  </span>
                </div>

                <div className="person-node-meta" style={{ marginTop: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                    <strong>{person.sexGender || 'Gender N/A'}</strong> ·{' '}
                    {isDeceased ? (
                      <span
                        className="badge"
                        style={{
                          fontSize: '0.68rem',
                          background: '#fee2e2',
                          color: '#991b1b',
                          borderColor: '#dc2626',
                          fontWeight: 700,
                        }}
                      >
                        Deceased
                      </span>
                    ) : person.lifeStatus === 'living' ? (
                      'Living'
                    ) : (
                      'Status unknown'
                    )}
                    {(() => {
                      const ageTxt = computeAgeLabel(person.birthDate, person.deathDate, person.lifeStatus);
                      return ageTxt ? ` · ${ageTxt}` : '';
                    })()}
                  </div>
                  <div>
                    DOB: {formatUncertainDate(person.birthDate)}
                    {person.lifeStatus === 'deceased' && person.deathDate?.date
                      ? ` · Died: ${formatUncertainDate(person.deathDate)}`
                      : ''}
                  </div>
                  {person.birthPlace && (
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={person.birthPlace}>
                      Place: {person.birthPlace}
                    </div>
                  )}
                </div>

                {(() => {
                  const counts = personCounts.get(person.id) || { siblings: 0, children: 0, partners: 0, twins: 0 };
                  return (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                      {counts.twins > 0 && (
                        <span
                          className="badge"
                          style={{
                            fontSize: '0.7rem',
                            background: '#f3e8ff',
                            color: '#6d28d9',
                            borderColor: '#7c3aed',
                            fontWeight: 700,
                          }}
                        >
                          Twin
                        </span>
                      )}
                      <span className="badge" style={{ fontSize: '0.7rem' }}>
                        {counts.siblings} {counts.siblings === 1 ? 'sibling' : 'siblings'}
                      </span>
                      <span className="badge" style={{ fontSize: '0.7rem' }}>
                        {counts.children} {counts.children === 1 ? 'child' : 'children'}
                      </span>
                      {counts.partners > 0 && (
                        <span className="badge" style={{ fontSize: '0.7rem' }}>
                          {counts.partners} {counts.partners === 1 ? 'partner' : 'partners'}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {isDropTarget && (
                  <div className="badge badge-accent" style={{ marginTop: 6 }}>
                    Drop to propose relationship
                  </div>
                )}

                <div className="person-node-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenProfile(person);
                    }}
                  >
                    Profile
                  </button>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddRelative(person);
                        }}
                      >
                        + Relative
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          connectSourceId === person.id
                            ? 'btn-danger'
                            : connectSourceId
                              ? 'btn-primary'
                              : ''
                        }`}
                        title="Connect two people with a relationship"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (connectSourceId === person.id) {
                            setConnectSourceId(null);
                            setConnectTargetPickId('');
                          } else if (connectSourceId) {
                            const src = people.find((x) => x.id === connectSourceId);
                            setConnectSourceId(null);
                            setConnectTargetPickId('');
                            if (src) onProposeRelationship(src, person);
                          } else {
                            setConnectSourceId(person.id);
                            setConnectTargetPickId('');
                          }
                        }}
                      >
                        {connectSourceId === person.id
                          ? 'Cancel'
                          : connectSourceId
                            ? '✓ Connect Here'
                            : 'Connect'}
                      </button>
                    </>
                  )}
                  {node.hasChildren && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-expanded={!isCollapsed}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapse(person.id);
                      }}
                    >
                      {isCollapsed ? `▸ Expand (${node.descendantCount})` : `▾ Collapse (${node.descendantCount})`}
                    </button>
                  )}
                  {canEdit && node.hasChildren && onArrangeChildren && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Drag and drop to arrange children in order of birth"
                      onClick={(e) => {
                        e.stopPropagation();
                        onArrangeChildren(person);
                      }}
                    >
                      ↕ Order Children
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Thumb-friendly floating zoom & fit HUD (always reachable on small screens) */}
        <div
          className="tree-canvas-hud"
          aria-label="Tree zoom controls"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.15, +(z - 0.15).toFixed(2)))}
          >
            −
          </button>
          <button type="button" aria-label="Fit entire tree on screen" onClick={fitToTree}>
            Fit ({Math.round(zoom * 100)}%)
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.15).toFixed(2)))}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
