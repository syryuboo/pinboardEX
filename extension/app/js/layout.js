import { SNAP_SIZE, snapToGrid } from './canvas.js';

export const GAP_SCALE = 0.7;

/**
 * Return true when both viewport snapshots are positive and width or height
 * changed by at least `threshold` CSS pixels.
 */
export function hasMeaningfulViewportResize(prevSize, nextSize, threshold = 2) {
  if (!nextSize || !(nextSize.width > 0) || !(nextSize.height > 0)) {
    return false;
  }
  if (!prevSize || !(prevSize.width > 0) || !(prevSize.height > 0)) {
    return false;
  }
  return (
    Math.abs(nextSize.width - prevSize.width) >= threshold ||
    Math.abs(nextSize.height - prevSize.height) >= threshold
  );
}

/**
 * Compute proportional column metrics (outerPadding, gap, colWidth, startX, startY)
 * scaled to the current Pinboard viewport width and snapped to the 1/5 grid.
 */
export function computeColumnMetrics(viewportWidth, cols) {
  const safeCols = Math.min(10, Math.max(1, Math.round(cols)));
  const W = Math.max(360, Number(viewportWidth) || 1280);

  const gapRatio =
    safeCols === 1
      ? 0.025
      : safeCols <= 3
        ? 0.022 - (safeCols - 2) * 0.004
        : Math.max(0.008, 0.018 - (safeCols - 3) * 0.0014);
  const paddingRatio =
    safeCols === 1
      ? 0.12
      : safeCols === 2
        ? 0.045
        : Math.max(0.015, 0.03 - (safeCols - 3) * 0.0022);

  const baseGap = Math.max(12, Math.min(48, W * gapRatio));
  const gap = Math.max(SNAP_SIZE, snapToGrid(baseGap * GAP_SCALE, SNAP_SIZE));
  const outerPadding = Math.max(18, snapToGrid(W * paddingRatio, SNAP_SIZE));

  const rawColWidth = Math.floor((W - outerPadding * 2 - gap * (safeCols - 1)) / safeCols);
  const colWidth = Math.max(72, snapToGrid(rawColWidth, SNAP_SIZE));

  const actualGridW = colWidth * safeCols + gap * (safeCols - 1);
  const startX = snapToGrid(Math.max(0, (W - actualGridW) / 2), SNAP_SIZE);
  const startY = snapToGrid(Math.max(18, gap), SNAP_SIZE);

  return {
    cols: safeCols,
    outerPadding,
    gap,
    colWidth,
    startX,
    startY,
  };
}

function measureTextHeightAtWidth(renderer, item, targetWidth) {
  const el = renderer?.elements?.get(item.id);
  const bodyEl = el?.querySelector('.board-text-body');
  if (el && bodyEl && el.isConnected) {
    const prevElWidth = el.style.width;
    const prevBodyHeight = bodyEl.style.height;
    el.style.width = `${targetWidth}px`;
    bodyEl.style.height = 'auto';
    const measured = Math.ceil(bodyEl.scrollHeight + 4);
    el.style.width = prevElWidth;
    bodyEl.style.height = prevBodyHeight;
    if (Number.isFinite(measured) && measured > 0) {
      return Math.max(48, Math.min(640, snapToGrid(measured, SNAP_SIZE)));
    }
  }
  const prevHeight = item.height || 120;
  const ratio = item.width > 0 ? targetWidth / item.width : 1;
  return Math.max(48, Math.min(640, snapToGrid(prevHeight / Math.max(0.4, ratio), SNAP_SIZE)));
}

function computeTargetHeight(renderer, item, colWidth) {
  if (item.type === 'text') {
    return measureTextHeightAtWidth(renderer, item, colWidth);
  }
  let aspect = 16 / 9;
  if (item.naturalWidth > 0 && item.naturalHeight > 0) {
    aspect = item.naturalWidth / item.naturalHeight;
  } else if (item.width > 0 && item.height > 0) {
    aspect = item.width / item.height;
  }
  return Math.max(60, snapToGrid(colWidth / aspect, SNAP_SIZE));
}

/**
 * Pure placement calculation for a given item order across 1..10 columns.
 * Supports horizontal (shortest-column masonry) and vertical (viewport-height column wrapping capped at cols).
 */
export function computeLayoutPlacements({
  orderedItems,
  cols,
  viewportWidth,
  viewportHeight = 720,
  direction = 'horizontal',
  renderer,
}) {
  const metrics = computeColumnMetrics(viewportWidth, cols);
  const placements = [];

  if (direction === 'vertical') {
    const safeViewportHeight = Math.max(320, Number(viewportHeight) || 720);
    const maxColumnBottom = Math.max(metrics.startY + 240, safeViewportHeight - 72);
    const itemHeights = orderedItems.map((item) =>
      computeTargetHeight(renderer, item, metrics.colWidth)
    );
    const suffixHeightSum = new Array(orderedItems.length + 1).fill(0);
    for (let i = orderedItems.length - 1; i >= 0; i -= 1) {
      suffixHeightSum[i] = suffixHeightSum[i + 1] + itemHeights[i];
    }

    let currentCol = 0;
    let currentY = metrics.startY;
    let colItemCount = 0;

    for (let i = 0; i < orderedItems.length; i += 1) {
      const item = orderedItems[i];
      const width = metrics.colWidth;
      const height = itemHeights[i];

      const remainingCols = Math.max(1, metrics.cols - currentCol);
      const remainingItems = orderedItems.length - i;
      const usedInCurrentCol = colItemCount > 0 ? currentY - metrics.startY : 0;
      const remainingContentHeight =
        usedInCurrentCol +
        suffixHeightSum[i] +
        Math.max(0, remainingItems - remainingCols) * metrics.gap;
      const balancedColumnBottom =
        metrics.startY + Math.ceil(remainingContentHeight / remainingCols);
      const effectiveColumnBottom = Math.max(maxColumnBottom, balancedColumnBottom);

      if (
        colItemCount > 0 &&
        currentY + height > effectiveColumnBottom &&
        currentCol < metrics.cols - 1
      ) {
        currentCol += 1;
        currentY = metrics.startY;
        colItemCount = 0;
      }

      const x = metrics.startX + currentCol * (metrics.colWidth + metrics.gap);
      const y = currentY;

      placements.push({
        item,
        x,
        y,
        width,
        height,
        col: currentCol,
      });

      currentY = y + height + metrics.gap;
      colItemCount += 1;
    }

    return { metrics, placements };
  }

  const colYs = Array.from({ length: metrics.cols }, () => metrics.startY);

  for (const item of orderedItems) {
    let targetCol = 0;
    for (let c = 1; c < metrics.cols; c += 1) {
      if (colYs[c] < colYs[targetCol]) {
        targetCol = c;
      }
    }

    const x = metrics.startX + targetCol * (metrics.colWidth + metrics.gap);
    const y = colYs[targetCol];
    const width = metrics.colWidth;
    const height = computeTargetHeight(renderer, item, width);

    placements.push({
      item,
      x,
      y,
      width,
      height,
      col: targetCol,
    });

    colYs[targetCol] = y + height + metrics.gap;
  }

  return { metrics, placements };
}

/**
 * Rearrange unlocked Pinboard items into 1..10 proportional columns
 * using either horizontal masonry or vertical viewport-height flow,
 * then optionally reset camera to 100%.
 */
export function arrangeColumnsLayout({
  cols,
  viewportWidth,
  viewportHeight = 720,
  direction = 'horizontal',
  store,
  renderer,
  canvas,
  preserveOrder = false,
  resetCamera = true,
}) {
  const allItems = store.getItems();
  const unlocked = allItems.filter((item) => !item.locked);
  const skippedLockedCount = allItems.length - unlocked.length;
  const metrics = computeColumnMetrics(viewportWidth, cols);

  if (unlocked.length === 0) {
    return {
      movedCount: 0,
      skippedLockedCount,
      ...metrics,
    };
  }

  const ordered = preserveOrder
    ? unlocked
    : [...unlocked].sort((a, b) => {
        const rowA = Math.round(a.y / 80);
        const rowB = Math.round(b.y / 80);
        if (rowA !== rowB) return rowA - rowB;
        if (a.x !== b.x) return a.x - b.x;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

  if (!preserveOrder) {
    store.reorderUnlockedItems(ordered.map((it) => it.id));
  }

  const { placements } = computeLayoutPlacements({
    orderedItems: ordered,
    cols,
    viewportWidth,
    viewportHeight,
    direction,
    renderer,
  });

  const updates = placements.map((p) => {
    renderer.markExplicitSize(p.item.id);
    return {
      id: p.item.id,
      patch: { x: p.x, y: p.y, width: p.width, height: p.height },
    };
  });

  const updatedItems = store.batchUpdateItems(updates);
  for (const updated of updatedItems) {
    renderer.updateElementGeometry(updated);
  }

  if (resetCamera && canvas) {
    canvas.setCamera({ panX: 0, panY: 0, zoom: 1 }, true);
  }

  return {
    movedCount: updatedItems.length,
    skippedLockedCount,
    ...metrics,
  };
}
