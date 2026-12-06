import type { BoxRect } from "./mindmap";

export interface SmartGuideLine {
  orientation: "v" | "h";
  /** X coordinate for vertical guide, Y coordinate for horizontal guide (world px) */
  pos: number;
  /** Start along the perpendicular axis (world px) */
  start: number;
  /** End along the perpendicular axis (world px) */
  end: number;
  kind: "edge" | "center";
}

export interface SmartSnapResult {
  dx: number;
  dy: number;
  guides: SmartGuideLine[];
}

export type AlignDistributeOp =
  | "left"
  | "centerX"
  | "right"
  | "top"
  | "centerY"
  | "bottom"
  | "distributeH"
  | "distributeV";

/**
 * Computes Figma/Illustrator-style smart alignment guides & snap delta for a
 * moving bounding box against a list of candidate target rectangles.
 */
export function computeSmartGuides(
  moving: BoxRect,
  targets: BoxRect[],
  thresholdWorld: number
): SmartSnapResult {
  if (targets.length === 0 || thresholdWorld <= 0) {
    return { dx: 0, dy: 0, guides: [] };
  }

  const mLeft = moving.x;
  const mRight = moving.x + moving.width;
  const mCx = moving.x + moving.width / 2;
  const mTop = moving.y;
  const mBottom = moving.y + moving.height;
  const mCy = moving.y + moving.height / 2;

  const movingXs: { val: number; kind: "edge" | "center" }[] = [
    { val: mLeft, kind: "edge" },
    { val: mCx, kind: "center" },
    { val: mRight, kind: "edge" },
  ];
  const movingYs: { val: number; kind: "edge" | "center" }[] = [
    { val: mTop, kind: "edge" },
    { val: mCy, kind: "center" },
    { val: mBottom, kind: "edge" },
  ];

  let bestDx = 0;
  let bestDistX = thresholdWorld + 0.001;
  let bestSnapXPos = 0;
  let bestKindX: "edge" | "center" = "edge";

  let bestDy = 0;
  let bestDistY = thresholdWorld + 0.001;
  let bestSnapYPos = 0;
  let bestKindY: "edge" | "center" = "edge";

  for (const t of targets) {
    const tXs = [t.x, t.x + t.width / 2, t.x + t.width];
    const tYs = [t.y, t.y + t.height / 2, t.y + t.height];

    for (const mx of movingXs) {
      for (let ti = 0; ti < tXs.length; ti++) {
        const diff = tXs[ti] - mx.val;
        const abs = Math.abs(diff);
        if (abs < bestDistX) {
          bestDistX = abs;
          bestDx = diff;
          bestSnapXPos = tXs[ti];
          bestKindX = ti === 1 || mx.kind === "center" ? "center" : "edge";
        }
      }
    }

    for (const my of movingYs) {
      for (let ti = 0; ti < tYs.length; ti++) {
        const diff = tYs[ti] - my.val;
        const abs = Math.abs(diff);
        if (abs < bestDistY) {
          bestDistY = abs;
          bestDy = diff;
          bestSnapYPos = tYs[ti];
          bestKindY = ti === 1 || my.kind === "center" ? "center" : "edge";
        }
      }
    }
  }

  const snappedX = bestDistX <= thresholdWorld;
  const snappedY = bestDistY <= thresholdWorld;
  const finalDx = snappedX ? Math.round(bestDx) : 0;
  const finalDy = snappedY ? Math.round(bestDy) : 0;

  const guides: SmartGuideLine[] = [];
  const snappedTop = mTop + finalDy;
  const snappedBottom = mBottom + finalDy;
  const snappedLeft = mLeft + finalDx;
  const snappedRight = mRight + finalDx;

  const GUIDE_EPS = 1.2;

  if (snappedX) {
    let minY = snappedTop;
    let maxY = snappedBottom;
    for (const t of targets) {
      if (
        Math.abs(t.x - bestSnapXPos) <= GUIDE_EPS ||
        Math.abs(t.x + t.width / 2 - bestSnapXPos) <= GUIDE_EPS ||
        Math.abs(t.x + t.width - bestSnapXPos) <= GUIDE_EPS
      ) {
        minY = Math.min(minY, t.y);
        maxY = Math.max(maxY, t.y + t.height);
      }
    }
    guides.push({
      orientation: "v",
      pos: bestSnapXPos,
      start: minY - 12,
      end: maxY + 12,
      kind: bestKindX,
    });
  }

  if (snappedY) {
    let minX = snappedLeft;
    let maxX = snappedRight;
    for (const t of targets) {
      if (
        Math.abs(t.y - bestSnapYPos) <= GUIDE_EPS ||
        Math.abs(t.y + t.height / 2 - bestSnapYPos) <= GUIDE_EPS ||
        Math.abs(t.y + t.height - bestSnapYPos) <= GUIDE_EPS
      ) {
        minX = Math.min(minX, t.x);
        maxX = Math.max(maxX, t.x + t.width);
      }
    }
    guides.push({
      orientation: "h",
      pos: bestSnapYPos,
      start: minX - 12,
      end: maxX + 12,
      kind: bestKindY,
    });
  }

  return { dx: finalDx, dy: finalDy, guides };
}

export interface AlignableItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes per-item (dx, dy) deltas for the 6 standard alignments
 * (left, centerX, right, top, centerY, bottom) and 2 equal-gap distributions
 * (distributeH, distributeV).
 */
export function computeAlignDistributeDeltas(
  items: AlignableItem[],
  op: AlignDistributeOp
): Map<string, { dx: number; dy: number }> {
  const result = new Map<string, { dx: number; dy: number }>();
  if (items.length < 2) return result;

  const minX = Math.min(...items.map((i) => i.x));
  const maxX = Math.max(...items.map((i) => i.x + i.width));
  const minY = Math.min(...items.map((i) => i.y));
  const maxY = Math.max(...items.map((i) => i.y + i.height));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  if (op === "left") {
    for (const it of items) {
      result.set(it.id, { dx: Math.round(minX - it.x), dy: 0 });
    }
  } else if (op === "centerX") {
    for (const it of items) {
      result.set(it.id, {
        dx: Math.round(midX - (it.x + it.width / 2)),
        dy: 0,
      });
    }
  } else if (op === "right") {
    for (const it of items) {
      result.set(it.id, { dx: Math.round(maxX - (it.x + it.width)), dy: 0 });
    }
  } else if (op === "top") {
    for (const it of items) {
      result.set(it.id, { dx: 0, dy: Math.round(minY - it.y) });
    }
  } else if (op === "centerY") {
    for (const it of items) {
      result.set(it.id, {
        dx: 0,
        dy: Math.round(midY - (it.y + it.height / 2)),
      });
    }
  } else if (op === "bottom") {
    for (const it of items) {
      result.set(it.id, { dx: 0, dy: Math.round(maxY - (it.y + it.height)) });
    }
  } else if (op === "distributeH") {
    if (items.length < 3) return result;
    const sorted = [...items].sort((a, b) => a.x + a.width / 2 - (b.x + b.width / 2));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const span = last.x + last.width - first.x;
    const totalW = sorted.reduce((acc, it) => acc + it.width, 0);
    const gap = (span - totalW) / (sorted.length - 1);
    let cursorX = first.x;
    for (let i = 0; i < sorted.length; i++) {
      const it = sorted[i];
      if (i === 0 || i === sorted.length - 1) {
        result.set(it.id, { dx: 0, dy: 0 });
      } else {
        result.set(it.id, { dx: Math.round(cursorX - it.x), dy: 0 });
      }
      cursorX += it.width + gap;
    }
  } else if (op === "distributeV") {
    if (items.length < 3) return result;
    const sorted = [...items].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const span = last.y + last.height - first.y;
    const totalH = sorted.reduce((acc, it) => acc + it.height, 0);
    const gap = (span - totalH) / (sorted.length - 1);
    let cursorY = first.y;
    for (let i = 0; i < sorted.length; i++) {
      const it = sorted[i];
      if (i === 0 || i === sorted.length - 1) {
        result.set(it.id, { dx: 0, dy: 0 });
      } else {
        result.set(it.id, { dx: 0, dy: Math.round(cursorY - it.y) });
      }
      cursorY += it.height + gap;
    }
  }

  return result;
}
