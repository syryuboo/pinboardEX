const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4.0;
export const BASE_GRID_SIZE = 30;
export const SNAP_SIZE = BASE_GRID_SIZE / 5;

export function snapToGrid(value, step = SNAP_SIZE) {
  return Math.round(value / step) * step;
}

export class CanvasController {
  /**
   * Handles infinite canvas pan, cursor-centered zoom, and coordinate transforms.
   * @param {HTMLElement} viewportEl
   * @param {HTMLElement} worldEl
   * @param {{ initialCamera?: { panX: number, panY: number, zoom: number }, onCameraChange?: (cam: any, immediate?: boolean) => void }} [options]
   */
  constructor(viewportEl, worldEl, options = {}) {
    this.viewportEl = viewportEl;
    this.worldEl = worldEl;
    this.onCameraChange = options.onCameraChange || (() => {});
    this.camera = {
      panX: options.initialCamera?.panX ?? 0,
      panY: options.initialCamera?.panY ?? 0,
      zoom: options.initialCamera?.zoom ?? 1,
    };

    this.spacePressed = false;
    this._panning = null;
    this._wheelSaveTimer = null;

    this._bindEvents();
    this.applyCamera();
  }

  getCamera() {
    return { ...this.camera };
  }

  setCamera(camera, immediate = false, notify = true) {
    this.camera = {
      panX: Number.isFinite(camera.panX) ? camera.panX : 0,
      panY: Number.isFinite(camera.panY) ? camera.panY : 0,
      zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(camera.zoom) || 1)),
    };
    this.applyCamera();
    if (notify) {
      this.onCameraChange(this.getCamera(), immediate);
    }
  }

  screenToWorld(sx, sy) {
    const rect = this.viewportEl.getBoundingClientRect();
    const localX = sx - rect.left;
    const localY = sy - rect.top;
    return {
      x: (localX - this.camera.panX) / this.camera.zoom,
      y: (localY - this.camera.panY) / this.camera.zoom,
    };
  }

  worldToScreen(wx, wy) {
    const rect = this.viewportEl.getBoundingClientRect();
    return {
      x: wx * this.camera.zoom + this.camera.panX + rect.left,
      y: wy * this.camera.zoom + this.camera.panY + rect.top,
    };
  }

  getViewportCenterWorld() {
    const rect = this.viewportEl.getBoundingClientRect();
    return this.screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  applyCamera() {
    const { panX, panY, zoom } = this.camera;
    this.worldEl.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`;

    // Keep dot grid visually comfortable across extreme zoom levels.
    let visualGrid = BASE_GRID_SIZE * zoom;
    while (visualGrid < 16) visualGrid *= 2;
    while (visualGrid > 72) visualGrid /= 2;

    this.viewportEl.style.setProperty('--pan-x', `${panX}px`);
    this.viewportEl.style.setProperty('--pan-y', `${panY}px`);
    this.viewportEl.style.setProperty('--grid-size', `${visualGrid}px`);
  }

  zoomTo(newZoom, anchorScreenX, anchorScreenY, immediate = true) {
    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, newZoom));
    const rect = this.viewportEl.getBoundingClientRect();
    const anchorX = (anchorScreenX ?? rect.left + rect.width / 2) - rect.left;
    const anchorY = (anchorScreenY ?? rect.top + rect.height / 2) - rect.top;

    const worldX = (anchorX - this.camera.panX) / this.camera.zoom;
    const worldY = (anchorY - this.camera.panY) / this.camera.zoom;

    const nextPanX = anchorX - worldX * clampedZoom;
    const nextPanY = anchorY - worldY * clampedZoom;

    this.setCamera({ panX: nextPanX, panY: nextPanY, zoom: clampedZoom }, immediate);
  }

  resetZoom() {
    const rect = this.viewportEl.getBoundingClientRect();
    this.zoomTo(1, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  }

  fitAll(items) {
    if (!items || items.length === 0) {
      this.setCamera({ panX: 0, panY: 0, zoom: 1 }, true);
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const item of items) {
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + item.width);
      maxY = Math.max(maxY, item.y + item.height);
    }

    const rect = this.viewportEl.getBoundingClientRect();
    const padding = 80;
    const availW = Math.max(120, rect.width - padding * 2);
    const availH = Math.max(120, rect.height - padding * 2);
    const boundsW = Math.max(1, maxX - minX);
    const boundsH = Math.max(1, maxY - minY);

    const zoom = Math.min(1.5, Math.max(MIN_ZOOM, Math.min(availW / boundsW, availH / boundsH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const panX = rect.width / 2 - centerX * zoom;
    const panY = rect.height / 2 - centerY * zoom;

    this.setCamera({ panX, panY, zoom }, true);
  }

  _scheduleWheelSave() {
    if (this._wheelSaveTimer !== null) clearTimeout(this._wheelSaveTimer);
    this._wheelSaveTimer = setTimeout(() => {
      this._wheelSaveTimer = null;
      this.onCameraChange(this.getCamera(), true);
    }, 250);
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !isEditableTarget(e.target)) {
        this.spacePressed = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spacePressed = false;
      }
    });

    this.viewportEl.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey) {
          const textBody = e.target?.closest?.('.board-text-body');
          if (textBody && textBody.scrollHeight > textBody.clientHeight + 1) {
            const canScrollDown =
              e.deltaY > 0 && textBody.scrollTop + textBody.clientHeight < textBody.scrollHeight - 1;
            const canScrollUp = e.deltaY < 0 && textBody.scrollTop > 1;
            if (canScrollDown || canScrollUp) {
              return;
            }
          }
        }
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const zoomFactor = Math.exp(-e.deltaY * 0.004);
          this.zoomTo(this.camera.zoom * zoomFactor, e.clientX, e.clientY, false);
          this._scheduleWheelSave();
        } else {
          this.setCamera(
            {
              panX: this.camera.panX - e.deltaX,
              panY: this.camera.panY - e.deltaY,
              zoom: this.camera.zoom,
            },
            false
          );
          this._scheduleWheelSave();
        }
      },
      { passive: false }
    );

    this.viewportEl.addEventListener('pointerdown', (e) => {
      const isMiddle = e.button === 1;
      const isBackgroundLeft =
        e.button === 0 && (e.target === this.viewportEl || e.target === this.worldEl);
      const isSpaceDrag = e.button === 0 && this.spacePressed;

      if (!isMiddle && !isBackgroundLeft && !isSpaceDrag) return;
      if (e.target.closest?.('#hud') || e.target.closest?.('#url-popover')) return;

      e.preventDefault();
      if (isSpaceDrag) {
        e.stopPropagation();
      }

      this._panning = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originPanX: this.camera.panX,
        originPanY: this.camera.panY,
      };

      document.body.classList.add('is-interacting');
      this.viewportEl.classList.add('is-panning');
      try {
        this.viewportEl.setPointerCapture(e.pointerId);
      } catch (_) {}
    });

    this.viewportEl.addEventListener('pointermove', (e) => {
      if (!this._panning || e.pointerId !== this._panning.pointerId) return;
      const dx = e.clientX - this._panning.startX;
      const dy = e.clientY - this._panning.startY;
      this.setCamera(
        {
          panX: this._panning.originPanX + dx,
          panY: this._panning.originPanY + dy,
          zoom: this.camera.zoom,
        },
        false
      );
    });

    const endPan = (e) => {
      if (!this._panning || e.pointerId !== this._panning.pointerId) return;
      this._panning = null;
      document.body.classList.remove('is-interacting');
      this.viewportEl.classList.remove('is-panning');
      try {
        this.viewportEl.releasePointerCapture(e.pointerId);
      } catch (_) {}
      this.onCameraChange(this.getCamera(), true);
    };

    this.viewportEl.addEventListener('pointerup', endPan);
    this.viewportEl.addEventListener('pointercancel', endPan);
  }
}

function isEditableTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}
