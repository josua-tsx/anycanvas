import { useMemo, useState } from 'react';
import type { Artboard, Flow } from '../../shared/types.js';
import { computeFlowArrowGeometry } from '../lib/flow-geometry.js';
import type { ToolMode } from '../lib/iframe-bridge.js';

export interface FlowArrowsLayerProps {
  artboards: Artboard[];
  flows: Flow[];
  selectedArtboardIds: string[];
  selectedFlowId: string | null;
  flowSelectorStatusById: Record<string, boolean>;
  toolMode: ToolMode;
  visible: boolean;
  layer?: 'back' | 'front';
  hoveredFlowId?: string | null;
  onHoverFlowChange?: (flowId: string | null) => void;
  onSelectFlow: (flowId: string) => void;
}

export function FlowArrowsLayer({
  artboards,
  flows,
  selectedArtboardIds,
  selectedFlowId,
  flowSelectorStatusById,
  toolMode,
  visible,
  layer = 'front',
  hoveredFlowId: controlledHoveredFlowId,
  onHoverFlowChange,
  onSelectFlow,
}: FlowArrowsLayerProps) {
  const [internalHoveredFlowId, setInternalHoveredFlowId] = useState<string | null>(null);
  const hoveredFlowId =
    controlledHoveredFlowId !== undefined ? controlledHoveredFlowId : internalHoveredFlowId;
  const setHoveredFlowId = (next: string | null | ((curr: string | null) => string | null)) => {
    const resolved = typeof next === 'function' ? next(hoveredFlowId) : next;
    if (onHoverFlowChange) {
      onHoverFlowChange(resolved);
    } else {
      setInternalHoveredFlowId(resolved);
    }
  };

  const renderedArrows = useMemo(() => {
    if (!visible || flows.length === 0) {
      return [];
    }
    const artboardMap = new Map(artboards.map((a) => [a.id, a]));
    const selectedSet = new Set(selectedArtboardIds);

    // Group parallel & bidirectional edges by unordered pair key so curves separate cleanly
    const pairGroups = new Map<string, Flow[]>();
    for (const flow of flows) {
      const fromArt = artboardMap.get(flow.fromArtboardId);
      const toArt = artboardMap.get(flow.toArtboardId);
      if (!fromArt || !toArt) {
        continue;
      }
      if (fromArt.pageId && toArt.pageId && fromArt.pageId !== toArt.pageId) {
        continue;
      }
      const key =
        flow.fromArtboardId < flow.toArtboardId
          ? `${flow.fromArtboardId}::${flow.toArtboardId}`
          : `${flow.toArtboardId}::${flow.fromArtboardId}`;
      const list = pairGroups.get(key) ?? [];
      list.push(flow);
      pairGroups.set(key, list);
    }

    const items: Array<{
      flow: Flow;
      geometry: ReturnType<typeof computeFlowArrowGeometry>;
      emphasized: boolean;
      isSelected: boolean;
      isStale: boolean;
      displayLabel: string;
    }> = [];

    for (const group of pairGroups.values()) {
      for (let i = 0; i < group.length; i += 1) {
        const flow = group[i]!;
        const fromArt = artboardMap.get(flow.fromArtboardId)!;
        const toArt = artboardMap.get(flow.toArtboardId)!;
        const isSelected = selectedFlowId === flow.id;
        const isHovered = hoveredFlowId === flow.id;
        const connectedSelected =
          selectedSet.has(flow.fromArtboardId) || selectedSet.has(flow.toArtboardId);
        const isStale = flowSelectorStatusById[flow.id] === false;
        const isPromoted = isSelected || isHovered || isStale || connectedSelected;
        if ((layer === 'front' && !isPromoted) || (layer === 'back' && isPromoted)) {
          continue;
        }
        const obstacleRects = artboards.filter(
          (a) => a.id !== flow.fromArtboardId && a.id !== flow.toArtboardId,
        );
        const geometry = computeFlowArrowGeometry(fromArt, toArt, i, group.length, obstacleRects);
        const emphasized = isPromoted || toolMode === 'flow';
        const displayLabel =
          flow.label || (flow.triggerSelector ? toArt.title : `→ ${toArt.title}`);
        items.push({
          flow,
          geometry,
          emphasized,
          isSelected,
          isStale,
          displayLabel,
        });
      }
    }

    return items;
  }, [
    artboards,
    flows,
    flowSelectorStatusById,
    hoveredFlowId,
    layer,
    selectedArtboardIds,
    selectedFlowId,
    toolMode,
    visible,
  ]);

  if (!visible || flows.length === 0) {
    return null;
  }
  if (layer === 'back' && renderedArrows.length === 0) {
    return null;
  }

  const calmMarkerId = `oc-flow-arrow-${layer}-calm`;
  const activeMarkerId = `oc-flow-arrow-${layer}-active`;
  const staleMarkerId = `oc-flow-arrow-${layer}-stale`;

  return (
    <svg
      data-testid={layer === 'front' ? 'flow-arrows-layer' : 'flow-arrows-back-layer'}
      aria-label="Flow connectors"
      className="absolute top-0 left-0 overflow-visible pointer-events-none"
      style={{ width: 1, height: 1, zIndex: layer === 'front' ? 25 : 5 }}
    >
      <defs>
        <marker
          id={calmMarkerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--oc-text-muted)" />
        </marker>
        <marker
          id={activeMarkerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--oc-accent)" />
        </marker>
        <marker
          id={staleMarkerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--oc-warning)" />
        </marker>
      </defs>

      {renderedArrows.map(({ flow, geometry, emphasized, isSelected, isStale, displayLabel }) => {
        const strokeColor = isStale
          ? 'var(--oc-warning)'
          : emphasized
            ? 'var(--oc-accent)'
            : 'var(--oc-text-muted)';
        const markerEnd = isStale
          ? `url(#${staleMarkerId})`
          : emphasized
            ? `url(#${activeMarkerId})`
            : `url(#${calmMarkerId})`;
        const opacity = isSelected ? 1 : emphasized ? 0.92 : 0.34;
        const strokeWidth = isSelected ? 2.6 : emphasized ? 2.1 : 1.5;

        return (
          <g
            key={flow.id}
            data-testid={`flow-arrow-${flow.id}`}
            data-emphasized={emphasized ? 'true' : 'false'}
            style={{ opacity, transition: 'opacity 140ms ease' }}
          >
            {/* Wide invisible hit target + guaranteed non-zero bbox for horizontal/vertical chords */}
            <path
              d={geometry.pathD}
              fill="none"
              stroke="transparent"
              strokeWidth={18}
              className="pointer-events-auto cursor-pointer"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseEnter={() => setHoveredFlowId(flow.id)}
              onMouseLeave={() => setHoveredFlowId((curr) => (curr === flow.id ? null : curr))}
              onClick={(e) => {
                e.stopPropagation();
                onSelectFlow(flow.id);
              }}
            />
            <circle
              cx={geometry.midX}
              cy={geometry.midY}
              r={12}
              fill="transparent"
              className="pointer-events-auto cursor-pointer"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseEnter={() => setHoveredFlowId(flow.id)}
              onMouseLeave={() => setHoveredFlowId((curr) => (curr === flow.id ? null : curr))}
              onClick={(e) => {
                e.stopPropagation();
                onSelectFlow(flow.id);
              }}
            />

            {/* Visible Bezier connector */}
            <path
              d={geometry.pathD}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              strokeDasharray={flow.triggerSelector === null ? '6 4' : undefined}
              markerEnd={markerEnd}
              className="pointer-events-none"
            />

            {/* Readable label pill when emphasized or stale */}
            {(emphasized || isStale) && (
              <g
                transform={`translate(${geometry.midX}, ${geometry.midY})`}
                className="pointer-events-auto cursor-pointer"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={() => setHoveredFlowId(flow.id)}
                onMouseLeave={() => setHoveredFlowId((curr) => (curr === flow.id ? null : curr))}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectFlow(flow.id);
                }}
              >
                <foreignObject
                  x={-90}
                  y={-14}
                  width={180}
                  height={28}
                  className="pointer-events-none"
                >
                  <div className="w-full h-full flex items-center justify-center pointer-events-none">
                    <span
                      data-testid={`flow-arrow-pill-${flow.id}`}
                      className="px-2 py-0.5 rounded-full text-[11px] font-medium truncate max-w-[172px] border shadow-sm pointer-events-auto cursor-pointer"
                      style={{
                        background: isSelected ? 'var(--oc-accent)' : 'var(--oc-surface)',
                        color: isSelected ? '#ffffff' : 'var(--oc-text)',
                        borderColor: isStale
                          ? 'var(--oc-warning)'
                          : isSelected
                            ? 'var(--oc-accent)'
                            : 'var(--oc-border-strong)',
                      }}
                    >
                      {isStale ? `⚠ ${displayLabel}` : displayLabel}
                    </span>
                  </div>
                </foreignObject>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
