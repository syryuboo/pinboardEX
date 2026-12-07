import { SNAP_SIZE, snapToGrid } from './canvas.js';
import { computeLayoutPlacements } from './layout.js';

const MIN_ITEM_SIZE = 60;
const MIN_TEXT_WIDTH = 96;
const MIN_TEXT_HEIGHT = 48;
const REORDER_SWAP_COOLDOWN_MS = 120;

export class InteractController {
  /**
   * Handles selection, z-index ordering, drag moving, and corner resizing.
   * @param {HTMLElement} viewportEl
   * @param {HTMLElement} worldEl
   * @param {import('./state.js').BoardStore} store
   * @param {import('./canvas.js').CanvasController} canvas
   * @param {import('./renderer.js').Renderer} renderer
   */
  constructor(viewportEl, worldEl, store, canvas, renderer) {
    this.viewportEl = viewportEl;
    this.worldEl = worldEl;
    this.store = store;
    this.canvas = canvas;
    this.renderer = renderer;

    this.activeAction = null;
    this._bindEvents();
  }

  _bindEvents() {
    this.viewportEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.canvas.spacePressed) return;
      if (e.target === this.viewportEl || e.target === this.worldEl) {
        this.renderer.setSelected(null);
        this.renderer.clearInteractiveModes();
      }
    });

    this.worldEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.canvas.spacePressed) return;
      if (
        e.target.closest?.('.item-toolbar') ||
        e.target.closest?.('.text-style-bar') ||
        e.target.closest?.('.item-fallback-actions')
      ) {
        return;
      }

      const itemEl = e.target.closest?.('.board-item');
      if (!itemEl) return;

      const id = itemEl.dataset.id;
      const item = this.store.getItem(id);
      if (!item) return;

      this.renderer.setSelected(id);
      const frontItem = this.store.bringToFront(id) || item;
      this.renderer.updateElementGeometry(frontItem);

      if (frontItem.locked) return;

      const handleEl = e.target.closest?.('.resize-handle');
      if (handleEl) {
        e.preventDefault();
        e.stopPropagation();
        this._startResize(e, itemEl, frontItem, handleEl.dataset.dir);
        return;
      }

      if (itemEl.classList.contains('interactive') || itemEl.classList.contains('editing')) {
        return;
      }

      const textBody = e.target.closest?.('.board-text-body');
      if (textBody && textBody.scrollHeight > textBody.clientHeight + 1) {
        const rect = textBody.getBoundingClientRect();
        const hitBand = Math.max(
          12,
          (textBody.offsetWidth - textBody.clientWidth) * this.canvas.camera.zoom
        );
        if (e.clientX >= rect.right - hitBand) {
          return;
        }
      }

      e.preventDefault();
      e.stopPropagation();
      this._startDrag(e, itemEl, frontItem);
    });

    this.worldEl.addEventListener('dblclick', (e) => {
      if (e.target.closest?.('.item-toolbar') || e.target.closest?.('.text-style-bar')) return;
      const shield = e.target.closest?.('.item-shield');
      if (shield) {
        const itemEl = shield.closest('.board-item');
        if (!itemEl) return;
        e.preventDefault();
        e.stopPropagation();
        this.renderer.togglePlayPause(itemEl.dataset.id);
        return;
      }
      const textItemEl = e.target.closest?.('.board-item[data-type="text"]');
      if (textItemEl) {
        e.preventDefault();
        e.stopPropagation();
        this.renderer.enterTextEditMode(textItemEl.dataset.id);
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.activeAction || e.pointerId !== this.activeAction.pointerId) return;
      if (this.activeAction.mode === 'drag') {
        this._onDragMove(e);
      } else if (this.activeAction.mode === 'reorder') {
        this._onReorderMove(e);
      } else if (this.activeAction.mode === 'resize') {
        this._onResizeMove(e);
      }
    });

    const endAction = (e) => {
      if (!this.activeAction || e.pointerId !== this.activeAction.pointerId) return;
      const action = this.activeAction;
      this.activeAction = null;
      document.body.classList.remove('is-interacting');
      try {
        action.targetEl.releasePointerCapture(action.pointerId);
      } catch (_) {}

      if (action.mode === 'reorder') {
        this._finishReorder(action);
        return;
      }

      const current = this.store.getItem(action.id);
      if (current) {
        this.store.updateItem(
          action.id,
          { x: current.x, y: current.y, width: current.width, height: current.height },
          true
        );
      }
    };

    window.addEventListener('pointerup', endAction);
    window.addEventListener('pointercancel', endAction);
  }

  _startDrag(e, itemEl, item) {
    const layoutCols = this.store.getLayoutCols();
    const unlockedItems = this.store.getItems().filter((it) => !it.locked);
    if (layoutCols && unlockedItems.length > 1) {
      this._startReorder(e, itemEl, item, layoutCols, unlockedItems);
      return;
    }

    this.activeAction = {
      mode: 'drag',
      id: item.id,
      pointerId: e.pointerId,
      targetEl: itemEl,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: item.x,
      originY: item.y,
    };
    document.body.classList.add('is-interacting');
    try {
      itemEl.setPointerCapture(e.pointerId);
    } catch (_) {}
  }

  _startReorder(e, itemEl, item, cols, unlockedItems) {
    const orderedIds = unlockedItems.map((it) => it.id);
    const targetIndex = Math.max(0, orderedIds.indexOf(item.id));
    const rect = this.viewportEl.getBoundingClientRect();
    const viewportWidth = rect.width;
    const viewportHeight = rect.height;
    const direction = this.store.getLayoutDirection();

    const placeholderEl = document.createElement('div');
    placeholderEl.className = 'reorder-placeholder';
    this.worldEl.appendChild(placeholderEl);
    this.worldEl.classList.add('is-reflowing');
    itemEl.classList.add('is-reordering');

    this.activeAction = {
      mode: 'reorder',
      id: item.id,
      cols,
      viewportWidth,
      viewportHeight,
      direction,
      pointerId: e.pointerId,
      targetEl: itemEl,
      placeholderEl,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: item.x,
      originY: item.y,
      orderedIds,
      targetIndex,
      lastSwapAt: 0,
      placements: [],
      placeholderRect: null,
    };

    document.body.classList.add('is-interacting');
    try {
      itemEl.setPointerCapture(e.pointerId);
    } catch (_) {}

    this._applyReorderPreview();
  }

  _applyReorderPreview() {
    const act = this.activeAction;
    if (!act || act.mode !== 'reorder') return;

    const orderedItems = act.orderedIds
      .map((id) => this.store.getItem(id))
      .filter(Boolean);

    const { placements } = computeLayoutPlacements({
      orderedItems,
      cols: act.cols,
      viewportWidth: act.viewportWidth,
      viewportHeight: act.viewportHeight,
      direction: act.direction,
      renderer: this.renderer,
    });
    act.placements = placements;

    for (const p of placements) {
      if (p.item.id === act.id) {
        act.placeholderRect = { x: p.x, y: p.y, width: p.width, height: p.height };
        act.placeholderEl.style.left = `${p.x}px`;
        act.placeholderEl.style.top = `${p.y}px`;
        act.placeholderEl.style.width = `${p.width}px`;
        act.placeholderEl.style.height = `${p.height}px`;
      } else {
        const el = this.renderer.elements.get(p.item.id);
        if (el) {
          el.style.left = `${p.x}px`;
          el.style.top = `${p.y}px`;
        }
      }
    }
  }

  _onReorderMove(e) {
    const act = this.activeAction;
    const zoom = this.canvas.getCamera().zoom;
    const dx = (e.clientX - act.startClientX) / zoom;
    const dy = (e.clientY - act.startClientY) / zoom;

    act.targetEl.style.left = `${Math.round(act.originX + dx)}px`;
    act.targetEl.style.top = `${Math.round(act.originY + dy)}px`;

    const pointerWorld = this.canvas.screenToWorld(e.clientX, e.clientY);
    const pr = act.placeholderRect;
    if (
      pr &&
      pointerWorld.x >= pr.x &&
      pointerWorld.x <= pr.x + pr.width &&
      pointerWorld.y >= pr.y &&
      pointerWorld.y <= pr.y + pr.height
    ) {
      return;
    }

    const now = performance.now();
    if (now - act.lastSwapAt < REORDER_SWAP_COOLDOWN_MS) {
      return;
    }

    let candidateIndex = -1;
    for (let i = 0; i < act.placements.length; i += 1) {
      const p = act.placements[i];
      if (p.item.id === act.id) continue;
      if (
        pointerWorld.x >= p.x &&
        pointerWorld.x <= p.x + p.width &&
        pointerWorld.y >= p.y &&
        pointerWorld.y <= p.y + p.height
      ) {
        candidateIndex = i;
        break;
      }
    }

    if (candidateIndex === -1 && act.placements.length > 0) {
      let bestDist = Infinity;
      for (let i = 0; i < act.placements.length; i += 1) {
        const p = act.placements[i];
        const cx = p.x + p.width / 2;
        const cy = p.y + p.height / 2;
        const dist = Math.hypot(pointerWorld.x - cx, pointerWorld.y - cy);
        if (dist < bestDist) {
          bestDist = dist;
          candidateIndex = i;
        }
      }
    }

    if (candidateIndex !== -1 && candidateIndex !== act.targetIndex) {
      const nextIds = [...act.orderedIds];
      const [movedId] = nextIds.splice(act.targetIndex, 1);
      nextIds.splice(candidateIndex, 0, movedId);
      act.orderedIds = nextIds;
      act.targetIndex = candidateIndex;
      act.lastSwapAt = now;
      this._applyReorderPreview();
    }
  }

  _finishReorder(act) {
    act.targetEl.classList.remove('is-reordering');
    this.worldEl.classList.remove('is-reflowing');
    act.placeholderEl?.remove();

    this.store.reorderUnlockedItems(act.orderedIds);
    const updates = act.placements.map((p) => {
      this.renderer.markExplicitSize(p.item.id);
      return {
        id: p.item.id,
        patch: { x: p.x, y: p.y, width: p.width, height: p.height },
      };
    });
    const updatedItems = this.store.batchUpdateItems(updates);
    for (const updated of updatedItems) {
      this.renderer.updateElementGeometry(updated);
    }
  }

  _onDragMove(e) {
    const act = this.activeAction;
    const zoom = this.canvas.getCamera().zoom;
    const dx = (e.clientX - act.startClientX) / zoom;
    const dy = (e.clientY - act.startClientY) / zoom;
    const useSnap = this.store.isSnapEnabled() && !e.altKey;

    const rawX = act.originX + dx;
    const rawY = act.originY + dy;

    const updated = this.store.updateItem(
      act.id,
      {
        x: useSnap ? snapToGrid(rawX, SNAP_SIZE) : Math.round(rawX),
        y: useSnap ? snapToGrid(rawY, SNAP_SIZE) : Math.round(rawY),
      },
      false
    );
    if (updated) {
      this.renderer.updateElementGeometry(updated);
    }
  }

  _startResize(e, itemEl, item, dir) {
    const aspect = item.width > 0 && item.height > 0 ? item.width / item.height : 1;
    this.activeAction = {
      mode: 'resize',
      id: item.id,
      itemType: item.type,
      dir,
      pointerId: e.pointerId,
      targetEl: itemEl,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: item.x,
      originY: item.y,
      originW: item.width,
      originH: item.height,
      aspect,
    };
    document.body.classList.add('is-interacting');
    try {
      itemEl.setPointerCapture(e.pointerId);
    } catch (_) {}
  }

  _onResizeMove(e) {
    const act = this.activeAction;
    const zoom = this.canvas.getCamera().zoom;
    const dx = (e.clientX - act.startClientX) / zoom;
    const dy = (e.clientY - act.startClientY) / zoom;
    const useSnap = this.store.isSnapEnabled() && !e.altKey;

    const isHorizontalOnly = act.dir === 'e' || act.dir === 'w';
    const isVerticalOnly = act.dir === 'n' || act.dir === 's';
    const fromLeft = act.dir.includes('w');
    const fromTop = act.dir.includes('n');
    const anchorRight = act.originX + act.originW;
    const anchorBottom = act.originY + act.originH;

    let newX = act.originX;
    let newY = act.originY;
    let newW = act.originW;
    let newH = act.originH;

    if (isHorizontalOnly) {
      const minW = act.itemType === 'text' ? MIN_TEXT_WIDTH : MIN_ITEM_SIZE;
      if (fromLeft) {
        const rawLeft = act.originX + dx;
        const snappedLeft = useSnap ? snapToGrid(rawLeft, SNAP_SIZE) : Math.round(rawLeft);
        newX = Math.min(snappedLeft, anchorRight - minW);
        newW = anchorRight - newX;
      } else {
        const rawRight = anchorRight + dx;
        const snappedRight = useSnap ? snapToGrid(rawRight, SNAP_SIZE) : Math.round(rawRight);
        const clampedRight = Math.max(snappedRight, act.originX + minW);
        newX = act.originX;
        newW = clampedRight - act.originX;
      }
    } else if (isVerticalOnly) {
      const minH = act.itemType === 'text' ? MIN_TEXT_HEIGHT : MIN_ITEM_SIZE;
      if (fromTop) {
        const rawTop = act.originY + dy;
        const snappedTop = useSnap ? snapToGrid(rawTop, SNAP_SIZE) : Math.round(rawTop);
        newY = Math.min(snappedTop, anchorBottom - minH);
        newH = anchorBottom - newY;
      } else {
        const rawBottom = anchorBottom + dy;
        const snappedBottom = useSnap ? snapToGrid(rawBottom, SNAP_SIZE) : Math.round(rawBottom);
        const clampedBottom = Math.max(snappedBottom, act.originY + minH);
        newY = act.originY;
        newH = clampedBottom - act.originY;
      }
    } else if (act.itemType === 'text' || e.shiftKey) {
      const minW = act.itemType === 'text' ? MIN_TEXT_WIDTH : MIN_ITEM_SIZE;
      const minH = act.itemType === 'text' ? MIN_TEXT_HEIGHT : MIN_ITEM_SIZE;

      if (fromLeft) {
        const rawLeft = act.originX + dx;
        const snappedLeft = useSnap ? snapToGrid(rawLeft, SNAP_SIZE) : Math.round(rawLeft);
        newX = Math.min(snappedLeft, anchorRight - minW);
        newW = anchorRight - newX;
      } else {
        const rawRight = anchorRight + dx;
        const snappedRight = useSnap ? snapToGrid(rawRight, SNAP_SIZE) : Math.round(rawRight);
        const clampedRight = Math.max(snappedRight, act.originX + minW);
        newX = act.originX;
        newW = clampedRight - act.originX;
      }

      if (fromTop) {
        const rawTop = act.originY + dy;
        const snappedTop = useSnap ? snapToGrid(rawTop, SNAP_SIZE) : Math.round(rawTop);
        newY = Math.min(snappedTop, anchorBottom - minH);
        newH = anchorBottom - newY;
      } else {
        const rawBottom = anchorBottom + dy;
        const snappedBottom = useSnap ? snapToGrid(rawBottom, SNAP_SIZE) : Math.round(rawBottom);
        const clampedBottom = Math.max(snappedBottom, act.originY + minH);
        newY = act.originY;
        newH = clampedBottom - act.originY;
      }
    } else {
      newW = fromLeft ? act.originW - dx : act.originW + dx;
      newH = fromTop ? act.originH - dy : act.originH + dy;

      const widthRatio = Math.abs(dx) / Math.max(1, act.originW);
      const heightRatio = Math.abs(dy) / Math.max(1, act.originH);
      if (widthRatio >= heightRatio) {
        newW = Math.max(MIN_ITEM_SIZE, useSnap ? snapToGrid(newW, SNAP_SIZE) : Math.round(newW));
        newH = newW / act.aspect;
        if (newH < MIN_ITEM_SIZE) {
          newH = MIN_ITEM_SIZE;
          newW = newH * act.aspect;
          if (useSnap) newW = Math.max(MIN_ITEM_SIZE, snapToGrid(newW, SNAP_SIZE));
        }
      } else {
        newH = Math.max(MIN_ITEM_SIZE, useSnap ? snapToGrid(newH, SNAP_SIZE) : Math.round(newH));
        newW = newH * act.aspect;
        if (newW < MIN_ITEM_SIZE) {
          newW = MIN_ITEM_SIZE;
          newH = newW / act.aspect;
          if (useSnap) newH = Math.max(MIN_ITEM_SIZE, snapToGrid(newH, SNAP_SIZE));
        }
      }

      newX = fromLeft ? anchorRight - newW : act.originX;
      newY = fromTop ? anchorBottom - newH : act.originY;
    }

    const updated = this.store.updateItem(
      act.id,
      {
        x: Math.round(newX),
        y: Math.round(newY),
        width: Math.round(newW),
        height: Math.round(newH),
      },
      false
    );
    if (updated) {
      this.renderer.updateElementGeometry(updated);
    }
  }
}
