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

function rectsOverlap(a: RectBox, b: RectBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: RectBox,
  margin = 12,
): boolean {
  const minX = rect.x - margin;
  const minY = rect.y - margin;
  const maxX = rect.x + rect.width + margin;
  const maxY = rect.y + rect.height + margin;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Computes a calm cubic Bezier SVG path between opposing bounding-box edges of two artboards,
 * separating parallel or bidirectional edges perpendicular to the chord and detouring around
 * blocking obstacle rects when provided.
 */
export function computeFlowArrowGeometry(
  fromRect: RectBox,
  toRect: RectBox,
  parallelIndex = 0,
  parallelCount = 1,
  obstacleRects: readonly RectBox[] = [],
): FlowArrowGeometry {
  const fromCx = fromRect.x + fromRect.width / 2;
  const fromCy = fromRect.y + fromRect.height / 2;
  const toCx = toRect.x + toRect.width / 2;
  const toCy = toRect.y + toRect.height / 2;

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;
  const isHorizDominant = Math.abs(dx) * 1.15 >= Math.abs(dy);

  let startX: number;
  let startY: number;
  let endX: number;
  let endY: number;
  let c1dx = 0;
  let c1dy = 0;
  let c2dx = 0;
  let c2dy = 0;

  // Choose opposing edges based on dominant axis
  if (isHorizDominant) {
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

  const blocking =
    obstacleRects.length > 0 && !rectsOverlap(fromRect, toRect)
      ? obstacleRects.filter((r) => segmentIntersectsRect(startX, startY, endX, endY, r))
      : [];

  if (blocking.length > 0) {
    const channelOffset = parallelCount > 1 ? (parallelIndex - (parallelCount - 1) / 2) * 28 : 0;
    let dStartX: number;
    let dStartY: number;
    let dEndX: number;
    let dEndY: number;
    let cp1x: number;
    let cp1y: number;
    let cp2x: number;
    let cp2y: number;

    if (isHorizDominant) {
      const minTop = Math.min(fromRect.y, toRect.y, ...blocking.map((r) => r.y));
      const maxBottom = Math.max(
        fromRect.y + fromRect.height,
        toRect.y + toRect.height,
        ...blocking.map((r) => r.y + r.height),
      );
      const midCy = (fromCy + toCy) / 2;
      const useTop = Math.abs(midCy - minTop) <= Math.abs(maxBottom - midCy);
      dStartX = fromCx + channelOffset * 0.45;
      dEndX = toCx + channelOffset * 0.45;
      const hShift = Math.max(24, Math.abs(dEndX - dStartX) * 0.12) * (dEndX >= dStartX ? 1 : -1);
      cp1x = dStartX + hShift;
      cp2x = dEndX - hShift;
      if (useTop) {
        dStartY = fromRect.y;
        dEndY = toRect.y;
        const channelY = minTop - 64 - parallelIndex * 32;
        cp1y = channelY - 0.17 * Math.max(0, dStartY - minTop);
        cp2y = channelY - 0.17 * Math.max(0, dEndY - minTop);
      } else {
        dStartY = fromRect.y + fromRect.height;
        dEndY = toRect.y + toRect.height;
        const channelY = maxBottom + 64 + parallelIndex * 32;
        cp1y = channelY + 0.17 * Math.max(0, maxBottom - dStartY);
        cp2y = channelY + 0.17 * Math.max(0, maxBottom - dEndY);
      }
    } else {
      const minLeft = Math.min(fromRect.x, toRect.x, ...blocking.map((r) => r.x));
      const maxRight = Math.max(
        fromRect.x + fromRect.width,
        toRect.x + toRect.width,
        ...blocking.map((r) => r.x + r.width),
      );
      const midCx = (fromCx + toCx) / 2;
      const useLeft = Math.abs(midCx - minLeft) <= Math.abs(maxRight - midCx);
      dStartY = fromCy + channelOffset * 0.45;
      dEndY = toCy + channelOffset * 0.45;
      const vShift = Math.max(24, Math.abs(dEndY - dStartY) * 0.12) * (dEndY >= dStartY ? 1 : -1);
      cp1y = dStartY + vShift;
      cp2y = dEndY - vShift;
      if (useLeft) {
        dStartX = fromRect.x;
        dEndX = toRect.x;
        const channelX = minLeft - 64 - parallelIndex * 32;
        cp1x = channelX - 0.17 * Math.max(0, dStartX - minLeft);
        cp2x = channelX - 0.17 * Math.max(0, dEndX - minLeft);
      } else {
        dStartX = fromRect.x + fromRect.width;
        dEndX = toRect.x + toRect.width;
        const channelX = maxRight + 64 + parallelIndex * 32;
        cp1x = channelX + 0.17 * Math.max(0, maxRight - dStartX);
        cp2x = channelX + 0.17 * Math.max(0, maxRight - dEndX);
      }
    }

    const midX = 0.125 * dStartX + 0.375 * cp1x + 0.375 * cp2x + 0.125 * dEndX;
    const midY = 0.125 * dStartY + 0.375 * cp1y + 0.375 * cp2y + 0.125 * dEndY;
    const arrowAngleDeg = (Math.atan2(dEndY - cp2y, dEndX - cp2x) * 180) / Math.PI;
    const pathD = `M ${dStartX.toFixed(1)} ${dStartY.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${dEndX.toFixed(1)} ${dEndY.toFixed(1)}`;
    return {
      pathD,
      startX: dStartX,
      startY: dStartY,
      endX: dEndX,
      endY: dEndY,
      midX,
      midY,
      arrowAngleDeg,
    };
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
