export interface Rect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapGuide {
  axis: 'x' | 'y';
  pos: number;
  start: number;
  end: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

interface AxisSnapCandidate {
  delta: number;
  guidePos: number;
  targetStart: number;
  targetEnd: number;
}

/**
 * Computes magnetic alignment snapping for a moving bounding box against sibling rects
 * (aligning left/center/right edges, top/middle/bottom edges, and standard gaps).
 */
export function computeSnapPosition(
  movingBox: { x: number; y: number; width: number; height: number },
  others: Rect[],
  thresholdWorldPx: number,
  gapPx = 64,
): SnapResult {
  if (others.length === 0 || thresholdWorldPx <= 0) {
    return { x: movingBox.x, y: movingBox.y, guides: [] };
  }

  let bestX: AxisSnapCandidate | null = null;
  let bestY: AxisSnapCandidate | null = null;

  const movingXEdges = [
    movingBox.x,
    movingBox.x + movingBox.width / 2,
    movingBox.x + movingBox.width,
  ];
  const movingYEdges = [
    movingBox.y,
    movingBox.y + movingBox.height / 2,
    movingBox.y + movingBox.height,
  ];

  for (const other of others) {
    const otherXEdges = [other.x, other.x + other.width / 2, other.x + other.width];
    for (const mx of movingXEdges) {
      for (const ox of otherXEdges) {
        const delta = ox - mx;
        if (
          Math.abs(delta) <= thresholdWorldPx &&
          (!bestX || Math.abs(delta) < Math.abs(bestX.delta))
        ) {
          bestX = {
            delta,
            guidePos: ox,
            targetStart: other.y,
            targetEnd: other.y + other.height,
          };
        }
      }
    }

    // Gap spacing snap horizontally (64px right or left of sibling)
    const rightGapTarget = other.x + other.width + gapPx;
    const rightGapDelta = rightGapTarget - movingBox.x;
    if (
      Math.abs(rightGapDelta) <= thresholdWorldPx &&
      (!bestX || Math.abs(rightGapDelta) < Math.abs(bestX.delta))
    ) {
      bestX = {
        delta: rightGapDelta,
        guidePos: rightGapTarget,
        targetStart: other.y,
        targetEnd: other.y + other.height,
      };
    }

    const leftGapTarget = other.x - gapPx - movingBox.width;
    const leftGapDelta = leftGapTarget - movingBox.x;
    if (
      Math.abs(leftGapDelta) <= thresholdWorldPx &&
      (!bestX || Math.abs(leftGapDelta) < Math.abs(bestX.delta))
    ) {
      bestX = {
        delta: leftGapDelta,
        guidePos: other.x - gapPx,
        targetStart: other.y,
        targetEnd: other.y + other.height,
      };
    }

    const otherYEdges = [other.y, other.y + other.height / 2, other.y + other.height];
    for (const my of movingYEdges) {
      for (const oy of otherYEdges) {
        const delta = oy - my;
        if (
          Math.abs(delta) <= thresholdWorldPx &&
          (!bestY || Math.abs(delta) < Math.abs(bestY.delta))
        ) {
          bestY = {
            delta,
            guidePos: oy,
            targetStart: other.x,
            targetEnd: other.x + other.width,
          };
        }
      }
    }

    // Gap spacing snap vertically
    const bottomGapTarget = other.y + other.height + gapPx;
    const bottomGapDelta = bottomGapTarget - movingBox.y;
    if (
      Math.abs(bottomGapDelta) <= thresholdWorldPx &&
      (!bestY || Math.abs(bottomGapDelta) < Math.abs(bestY.delta))
    ) {
      bestY = {
        delta: bottomGapDelta,
        guidePos: bottomGapTarget,
        targetStart: other.x,
        targetEnd: other.x + other.width,
      };
    }

    const topGapTarget = other.y - gapPx - movingBox.height;
    const topGapDelta = topGapTarget - movingBox.y;
    if (
      Math.abs(topGapDelta) <= thresholdWorldPx &&
      (!bestY || Math.abs(topGapDelta) < Math.abs(bestY.delta))
    ) {
      bestY = {
        delta: topGapDelta,
        guidePos: other.y - gapPx,
        targetStart: other.x,
        targetEnd: other.x + other.width,
      };
    }
  }

  const snappedX = Math.round(movingBox.x + (bestX ? bestX.delta : 0));
  const snappedY = Math.round(movingBox.y + (bestY ? bestY.delta : 0));
  const guides: SnapGuide[] = [];

  if (bestX) {
    guides.push({
      axis: 'x',
      pos: Math.round(bestX.guidePos),
      start: Math.min(snappedY, bestX.targetStart) - 24,
      end: Math.max(snappedY + movingBox.height, bestX.targetEnd) + 24,
    });
  }

  if (bestY) {
    guides.push({
      axis: 'y',
      pos: Math.round(bestY.guidePos),
      start: Math.min(snappedX, bestY.targetStart) - 24,
      end: Math.max(snappedX + movingBox.width, bestY.targetEnd) + 24,
    });
  }

  return { x: snappedX, y: snappedY, guides };
}
