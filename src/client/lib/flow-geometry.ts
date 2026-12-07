import type { Artboard, Board, Flow } from '../../shared/types.js';

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowArrowGeometry {
  pathD: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  midX: number;
  midY: number;
  arrowAngleDeg: number;
}

/**
 * Computes a calm cubic Bezier SVG path between opposing bounding-box edges of two artboards,
 * separating parallel or bidirectional edges perpendicular to the chord.
 */
export function computeFlowArrowGeometry(
  fromRect: RectBox,
  toRect: RectBox,
  parallelIndex = 0,
  parallelCount = 1,
): FlowArrowGeometry {
  const fromCx = fromRect.x + fromRect.width / 2;
  const fromCy = fromRect.y + fromRect.height / 2;
  const toCx = toRect.x + toRect.width / 2;
  const toCy = toRect.y + toRect.height / 2;

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  let startX: number;
  let startY: number;
  let endX: number;
  let endY: number;
  let c1dx = 0;
  let c1dy = 0;
  let c2dx = 0;
  let c2dy = 0;

  // Choose opposing edges based on dominant axis
  if (Math.abs(dx) * 1.15 >= Math.abs(dy)) {
    if (dx >= 0) {
      startX = fromRect.x + fromRect.width;
      startY = fromCy;
      endX = toRect.x;
      endY = toCy;
      const handle = Math.max(48, Math.min(180, Math.abs(endX - startX) * 0.45));
      c1dx = handle;
      c2dx = -handle;
    } else {
      startX = fromRect.x;
      startY = fromCy;
      endX = toRect.x + toRect.width;
      endY = toCy;
      const handle = Math.max(48, Math.min(180, Math.abs(endX - startX) * 0.45));
      c1dx = -handle;
      c2dx = handle;
    }
  } else if (dy >= 0) {
    startX = fromCx;
    startY = fromRect.y + fromRect.height;
    endX = toCx;
    endY = toRect.y;
    const handle = Math.max(48, Math.min(180, Math.abs(endY - startY) * 0.45));
    c1dy = handle;
    c2dy = -handle;
  } else {
    startX = fromCx;
    startY = fromRect.y;
    endX = toCx;
    endY = toRect.y + toRect.height;
    const handle = Math.max(48, Math.min(180, Math.abs(endY - startY) * 0.45));
    c1dy = -handle;
    c2dy = handle;
  }

  // Offset parallel/bidirectional edges symmetrically along a canonical perpendicular normal
  const chordLen = Math.hypot(endX - startX, endY - startY) || 1;
  let perpX = -(endY - startY) / chordLen;
  let perpY = (endX - startX) / chordLen;
  if (endX < startX || (endX === startX && endY < startY)) {
    perpX = -perpX;
    perpY = -perpY;
  }
  const spread = parallelCount > 1 ? (parallelIndex - (parallelCount - 1) / 2) * 28 : 0;

  startX += perpX * spread * 0.45;
  startY += perpY * spread * 0.45;
  endX += perpX * spread * 0.45;
  endY += perpY * spread * 0.45;

  const cp1x = startX + c1dx + perpX * spread;
  const cp1y = startY + c1dy + perpY * spread;
  const cp2x = endX + c2dx + perpX * spread;
  const cp2y = endY + c2dy + perpY * spread;

  // Cubic Bezier midpoint at t = 0.5
  const midX = 0.125 * startX + 0.375 * cp1x + 0.375 * cp2x + 0.125 * endX;
  const midY = 0.125 * startY + 0.375 * cp1y + 0.375 * cp2y + 0.125 * endY;

  // Tangent at t = 1 is (end - cp2)
  const tanX = endX - cp2x;
  const tanY = endY - cp2y;
  const arrowAngleDeg = (Math.atan2(tanY, tanX) * 180) / Math.PI;

  const pathD = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;

  return {
    pathD,
    startX,
    startY,
    endX,
    endY,
    midX,
    midY,
    arrowAngleDeg,
  };
}

/**
 * Deterministic Start Screen resolution for Prototype Mode:
 * pinned board.prototypeStartArtboardId -> selectedArtboardIds[0] -> first natural entry (out > 0 && in === 0) -> artboards[0].
 */
export function resolvePrototypeStartArtboardId(input: {
  board: Board | null | undefined;
  artboards: Artboard[];
  selectedArtboardIds: string[];
  flows: Flow[];
}): string | null {
  const { board, artboards, selectedArtboardIds, flows } = input;
  if (artboards.length === 0) {
    return null;
  }
  const validIds = new Set(artboards.map((a) => a.id));

  if (board?.prototypeStartArtboardId && validIds.has(board.prototypeStartArtboardId)) {
    return board.prototypeStartArtboardId;
  }

  for (const selectedId of selectedArtboardIds) {
    if (validIds.has(selectedId)) {
      return selectedId;
    }
  }

  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  for (const f of flows) {
    if (validIds.has(f.fromArtboardId) && validIds.has(f.toArtboardId)) {
      outDegree.set(f.fromArtboardId, (outDegree.get(f.fromArtboardId) ?? 0) + 1);
      inDegree.set(f.toArtboardId, (inDegree.get(f.toArtboardId) ?? 0) + 1);
    }
  }

  for (const art of artboards) {
    if ((outDegree.get(art.id) ?? 0) > 0 && (inDegree.get(art.id) ?? 0) === 0) {
      return art.id;
    }
  }

  return artboards[0]?.id ?? null;
}

/**
 * Computes a smooth cubic Bezier SVG path for live rubber-band flow wiring.
 */
export function computeRubberBandPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): string {
  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy);
  const handle = Math.max(36, Math.min(160, dist * 0.42));

  let cp1x = startX;
  let cp1y = startY;
  let cp2x = endX;
  let cp2y = endY;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const sign = dx >= 0 ? 1 : -1;
    cp1x = startX + handle * sign;
    cp2x = endX - handle * sign;
  } else {
    const sign = dy >= 0 ? 1 : -1;
    cp1y = startY + handle * sign;
    cp2y = endY - handle * sign;
  }

  return `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
}

export interface GroupedSourceFlows {
  sourceArtboard: Artboard;
  flows: Flow[];
}

/**
 * Groups board flows by their source artboard in artboard display order for FlowsPanel.
 */
export function groupFlowsBySource(artboards: Artboard[], flows: Flow[]): GroupedSourceFlows[] {
  const flowsBySource = new Map<string, Flow[]>();
  for (const flow of flows) {
    const list = flowsBySource.get(flow.fromArtboardId);
    if (list) {
      list.push(flow);
    } else {
      flowsBySource.set(flow.fromArtboardId, [flow]);
    }
  }
  const groups: GroupedSourceFlows[] = [];
  for (const artboard of artboards) {
    const items = flowsBySource.get(artboard.id);
    if (items && items.length > 0) {
      groups.push({ sourceArtboard: artboard, flows: items });
    }
  }
  return groups;
}
