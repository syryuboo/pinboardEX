import { BoardStore } from './state.js';
import { CanvasController, SNAP_SIZE, snapToGrid } from './canvas.js';
import {
  isSmallImageDimensions,
  parseDataTransferItems,
  parsePlainInput,
  parsePlainInputs,
  shouldFilterBatchImage,
  SMALL_IMAGE_MIN_PX,
} from './parser.js';
import { Renderer } from './renderer.js';
import { InteractController } from './interact.js';
import { ExtensionBridge } from './bridge.js';
import { arrangeColumnsLayout } from './layout.js';
import { applyStaticTranslations, getLocale, refreshLocale, t } from './i18n.js';
import { exportBoardAsHtml, exportBoardAsPngBlob, formatLocalTimestamp } from './exporter.js';
import { hasMarkdownTable } from './markdown.js';

const viewportEl = document.getElementById('viewport');
const worldEl = document.getElementById('world');
const emptyGuideEl = document.getElementById('empty-guide');
const dropOverlayEl = document.getElementById('drop-overlay');
const extStatusEl = document.getElementById('ext-status');
const extLabelEl = extStatusEl.querySelector('.ext-label');
const zoomResetBtn = document.getElementById('btn-zoom-reset');
const fitBtn = document.getElementById('btn-fit');
const snapBtn = document.getElementById('btn-snap');
const layoutBtn = document.getElementById('btn-layout');
const layoutPopoverEl = document.getElementById('layout-popover');
const layoutDirBtn = document.getElementById('btn-layout-direction');
const layoutOptionBtns = Array.from(layoutPopoverEl.querySelectorAll('.layout-option'));
const addUrlBtn = document.getElementById('btn-add-url');
const urlPopoverEl = document.getElementById('url-popover');
const urlFormEl = document.getElementById('url-form');
const urlInputEl = document.getElementById('url-input');
const urlCancelBtn = document.getElementById('btn-url-cancel');
const exportBtn = document.getElementById('btn-export');
const exportPopoverEl = document.getElementById('export-popover');
const importBtn = document.getElementById('btn-import');
const importFileEl = document.getElementById('import-file');
const clearBtn = document.getElementById('btn-clear');
const toastContainerEl = document.getElementById('toast-container');

const MULTI_ITEM_GAP = 18;
let pasteOffsetStep = 0;
let activeAutoFlowBatchIds = [];

function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' error' : ''}`;
  toast.textContent = message;
  toastContainerEl.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-4px)';
    setTimeout(() => toast.remove(), 220);
  }, 2600);
}

applyStaticTranslations();

const store = new BoardStore({
  onStorageError: () => {
    showToast(t('toast.storageQuota'), true);
  },
});

const initialState = store.load();

const canvas = new CanvasController(viewportEl, worldEl, {
  initialCamera: initialState.camera,
  onCameraChange: (camera, immediate) => {
    store.setCamera(camera, immediate);
    updateZoomButton(camera.zoom);
  },
});

const renderer = new Renderer(worldEl, store, {
  onNotify: (msg, isError) => showToast(msg, isError),
  onItemAutoResize: (id, prevHeight, nextHeight) => {
    const idx = activeAutoFlowBatchIds.indexOf(id);
    if (idx === -1) return;
    const deltaY = Math.round(nextHeight - prevHeight);
    if (!deltaY) return;
    const patches = [];
    for (let i = idx + 1; i < activeAutoFlowBatchIds.length; i += 1) {
      const target = store.getItem(activeAutoFlowBatchIds[i]);
      if (target) {
        patches.push({ id: target.id, patch: { y: target.y + deltaY } });
      }
    }
    if (patches.length > 0) {
      const updatedList = store.batchUpdateItems(patches, false);
      for (const updated of updatedList) {
        renderer.updateElementGeometry(updated);
      }
    }
  },
});

worldEl.addEventListener(
  'pointerdown',
  () => {
    activeAutoFlowBatchIds = [];
  },
  true
);

new InteractController(viewportEl, worldEl, store, canvas, renderer);

function syncExtStatus(connected = extStatusEl.dataset.connected === 'true') {
  extStatusEl.dataset.connected = connected ? 'true' : 'false';
  if (extLabelEl) {
    extLabelEl.textContent = connected ? t('ext.connected') : t('ext.standalone');
  }
  extStatusEl.title = connected ? t('ext.connectedTitle') : t('ext.standaloneTitle');
}

const bridge = new ExtensionBridge({
  onStatusChange: (connected) => {
    syncExtStatus(connected);
  },
  onPushItem: (payload) => {
    addExternalMediaPayload(payload);
  },
});

function updateZoomButton(zoom) {
  zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
}

function syncEmptyGuide() {
  emptyGuideEl.hidden = store.getItems().length > 0;
}

function syncSnapButton() {
  const enabled = store.isSnapEnabled();
  snapBtn.classList.toggle('active', enabled);
  snapBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  snapBtn.title = enabled ? t('btn.snapOnTitle') : t('btn.snapOffTitle');
}

function formatColLabel(cols) {
  return cols === 1 ? t('layout.colSingle', { cols }) : t('layout.colPlural', { cols });
}

function closeLayoutPopover() {
  if (!layoutPopoverEl.hidden) {
    layoutPopoverEl.hidden = true;
    layoutBtn.setAttribute('aria-expanded', 'false');
  }
}

function closeExportPopover() {
  if (!exportPopoverEl.hidden) {
    exportPopoverEl.hidden = true;
    exportBtn.setAttribute('aria-expanded', 'false');
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadTextFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  downloadBlob(blob, filename);
}

let isCapturingPng = false;

async function captureBoardAsPng() {
  if (isCapturingPng) return;
  const state = store.getState();
  if (!Array.isArray(state?.items) || state.items.length === 0) {
    showToast(t('toast.captureEmpty'), true);
    return;
  }

  isCapturingPng = true;
  if (exportBtn) {
    exportBtn.disabled = true;
  }
  showToast(t('toast.capturingPng'));

  try {
    const blob = await exportBoardAsPngBlob(state, {
      lang: getLocale(),
      fetchImageDataUrl: (url) => bridge.fetchImageAsDataUrl(url),
      findVideoElement: (item) => {
        const card = Array.from(worldEl.children).find((node) => node.dataset?.id === item.id);
        return card ? card.querySelector('video') : null;
      },
    });
    const dateTag = formatLocalTimestamp();
    downloadBlob(blob, `pinboard-capture-${dateTag}.png`);
    showToast(t('toast.exportedPng'));
  } catch (err) {
    console.error('[Pinboard] PNG capture failed:', err);
    showToast(t('toast.captureError'), true);
  } finally {
    isCapturingPng = false;
    if (exportBtn) {
      exportBtn.disabled = false;
    }
  }
}

function syncLayoutControls() {
  const cols = store.getLayoutCols();
  const direction = store.getLayoutDirection();
  const activeLabel = cols ? formatColLabel(cols) : t('btn.layoutFree');
  const dirArrow = cols ? (direction === 'vertical' ? ' ↕' : ' ↔') : '';
  layoutBtn.textContent = `${t('btn.layout')} · ${activeLabel}${dirArrow}`;
  layoutBtn.classList.toggle('active', cols !== null);
  layoutBtn.setAttribute('aria-expanded', layoutPopoverEl.hidden ? 'false' : 'true');

  if (layoutDirBtn) {
    layoutDirBtn.dataset.layoutDirection = direction;
    layoutDirBtn.textContent =
      direction === 'vertical' ? t('btn.layoutDirVertical') : t('btn.layoutDirHorizontal');
    layoutDirBtn.title = t('btn.layoutDirTitle');
    layoutDirBtn.setAttribute('aria-pressed', direction === 'vertical' ? 'true' : 'false');
    layoutDirBtn.classList.toggle('is-vertical', direction === 'vertical');
  }

  for (const btn of layoutOptionBtns) {
    const rawVal = btn.dataset.layoutCols;
    if (rawVal === 'free') {
      const isActive = cols === null;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    } else {
      const num = Number(rawVal);
      btn.textContent = formatColLabel(num);
      const isActive = cols === num;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }
}

window.addEventListener('languagechange', () => {
  refreshLocale();
  applyStaticTranslations();
  syncExtStatus();
  syncSnapButton();
  syncLayoutControls();
  renderer.refreshTranslations();
});

store.subscribe((state, reason) => {
  syncEmptyGuide();
  if (reason === 'reset') {
    canvas.setCamera(state.camera, false, false);
    updateZoomButton(state.camera.zoom);
    syncSnapButton();
    syncLayoutControls();
    renderer.renderAll(state.items);
  } else if (reason === 'settings') {
    syncSnapButton();
    syncLayoutControls();
  }
});

// Initial restore
renderer.renderAll(initialState.items);
updateZoomButton(initialState.camera.zoom);
syncEmptyGuide();
syncSnapButton();
syncLayoutControls();

function resolveInitialDimensions(descriptor, { isMultiBatch = false } = {}) {
  if (descriptor.width > 0 && descriptor.height > 0) {
    if (isMultiBatch && descriptor.type === 'image' && descriptor.width > 480) {
      const ratio = 480 / descriptor.width;
      return {
        width: 480,
        height: Math.max(40, Math.round(descriptor.height * ratio)),
        hasExplicitSize: false,
      };
    }
    return {
      width: Math.round(descriptor.width),
      height: Math.round(descriptor.height),
      hasExplicitSize: true,
    };
  }
  if (descriptor.type === 'text') {
    const text = descriptor.text || '';
    const isTable = hasMarkdownTable(text);
    const fontSize = descriptor.textStyle?.fontSize || 16;
    const charW = Math.max(10, Math.round(fontSize * 0.72));
    const lineH = Math.round(fontSize * 1.65);
    const lines = text.split(/\r?\n/);
    const maxLineLen = lines.reduce((max, line) => Math.max(max, line.length), 0);
    const isLongText = isTable || isMultiBatch || text.length > 140 || lines.length >= 4;
    const maxW = isTable ? 680 : isLongText ? 480 : 380;
    const minW = isTable ? 420 : isMultiBatch ? 360 : 180;
    const width = Math.min(maxW, Math.max(minW, maxLineLen * charW + 48));
    const charsPerLine = Math.max(10, Math.floor((width - 36) / Math.max(9, Math.round(fontSize * 0.68))));
    const estLines = Math.max(lines.length, Math.ceil(text.length / charsPerLine));
    const maxH = isTable ? 480 : isLongText ? 380 : 240;
    const height = Math.min(maxH, Math.max(60, estLines * lineH + 30));
    return { width, height, hasExplicitSize: false };
  }
  if (descriptor.type === 'youtube') {
    return {
      width: descriptor.isShorts ? 270 : 480,
      height: descriptor.isShorts ? 480 : 270,
      hasExplicitSize: true,
    };
  }
  if (descriptor.type === 'video') {
    return { width: 480, height: 270, hasExplicitSize: false };
  }
  if (isMultiBatch && descriptor.type === 'image') {
    return { width: 480, height: 270, hasExplicitSize: false };
  }
  return { width: 320, height: 240, hasExplicitSize: false };
}

function spawnItemFromDescriptor(
  descriptor,
  worldPoint,
  { alignTopLeft = false, isMultiBatch = false, maxAutoWidth = 0 } = {}
) {
  if (!descriptor) {
    showToast(t('toast.unsupported'), true);
    return null;
  }
  if (descriptor.error === 'BLOB_URL_UNSUPPORTED') {
    showToast(t('toast.blobUnsupported'), true);
    return null;
  }

  const { width, height, hasExplicitSize } = resolveInitialDimensions(descriptor, { isMultiBatch });
  const rawX = alignTopLeft ? Math.round(worldPoint.x) : Math.round(worldPoint.x - width / 2);
  const rawY = alignTopLeft ? Math.round(worldPoint.y) : Math.round(worldPoint.y - height / 2);
  const useSnap = store.isSnapEnabled();
  const item = store.addItem({
    type: descriptor.type,
    url: descriptor.url || '',
    text: descriptor.text || '',
    ...(descriptor.textStyle ? { textStyle: descriptor.textStyle } : {}),
    embedId: descriptor.embedId || null,
    startSeconds: descriptor.startSeconds || 0,
    sourcePageUrl: descriptor.sourcePageUrl || '',
    x: useSnap ? snapToGrid(rawX, SNAP_SIZE) : rawX,
    y: useSnap ? snapToGrid(rawY, SNAP_SIZE) : rawY,
    width,
    height,
    naturalWidth: descriptor.naturalWidth || 0,
    naturalHeight: descriptor.naturalHeight || 0,
    muted: true,
    paused: false,
    locked: false,
  });

  if (!item) return null;
  renderer.createItemElement(item, hasExplicitSize, { maxAutoWidth });
  renderer.setSelected(item.id);
  return item;
}

function spawnMultipleDescriptors(descriptors, anchorPoint) {
  if (!Array.isArray(descriptors) || descriptors.length === 0) return [];
  if (descriptors.length === 1) {
    activeAutoFlowBatchIds = [];
    const item = spawnItemFromDescriptor(descriptors[0], anchorPoint);
    return item ? [item] : [];
  }

  const created = [];
  const firstDims = resolveInitialDimensions(descriptors[0], { isMultiBatch: true });
  const baseLeft = Math.round(anchorPoint.x - firstDims.width / 2);
  let cursorY = Math.round(anchorPoint.y - firstDims.height / 2);

  for (const descriptor of descriptors) {
    const item = spawnItemFromDescriptor(
      descriptor,
      { x: baseLeft, y: cursorY },
      { alignTopLeft: true, isMultiBatch: true, maxAutoWidth: 480 }
    );
    if (item) {
      created.push(item);
      cursorY = item.y + item.height + MULTI_ITEM_GAP;
    }
  }
  activeAutoFlowBatchIds = created.map((it) => it.id);
  return created;
}

function createNewTextBox(worldPoint) {
  const width = 288;
  const height = 108;
  const rawX = Math.round(worldPoint.x - width / 2);
  const rawY = Math.round(worldPoint.y - height / 2);
  const useSnap = store.isSnapEnabled();
  const item = store.addItem({
    type: 'text',
    url: '',
    text: '',
    x: useSnap ? snapToGrid(rawX, SNAP_SIZE) : rawX,
    y: useSnap ? snapToGrid(rawY, SNAP_SIZE) : rawY,
    width,
    height,
    muted: true,
    paused: false,
    locked: false,
  });
  if (!item) return null;
  renderer.createItemElement(item, true);
  renderer.setSelected(item.id);
  renderer.enterTextEditMode(item.id);
  return item;
}

function addExternalMediaPayload(payload) {
  if (!payload) return;
  const center = canvas.getViewportCenterWorld();
  const offset = (pasteOffsetStep++ % 6) * MULTI_ITEM_GAP;

  if (payload.kind === 'text' || (!payload.url && payload.text)) {
    const trimmed = String(payload.text || '').trim();
    if (!trimmed) return;
    spawnItemFromDescriptor(
      {
        type: 'text',
        text: trimmed,
        url: '',
        width: null,
        height: null,
        sourcePageUrl: payload.sourcePageUrl || '',
      },
      { x: center.x + offset, y: center.y + offset }
    );
    return;
  }

  if (!payload.url) return;
  const parsed = parsePlainInput(payload.url);
  if (!parsed || parsed.error) {
    if (parsed?.error === 'BLOB_URL_UNSUPPORTED') {
      showToast(t('toast.blobAddUnsupported'), true);
    }
    return;
  }

  const descriptor = {
    ...parsed,
    type: payload.kind === 'image' ? 'image' : parsed.type,
    width: payload.width > 0 ? payload.width : parsed.width,
    height: payload.height > 0 ? payload.height : parsed.height,
    naturalWidth: payload.naturalWidth || 0,
    naturalHeight: payload.naturalHeight || 0,
    sourcePageUrl: payload.sourcePageUrl || '',
  };
  spawnItemFromDescriptor(descriptor, { x: center.x + offset, y: center.y + offset });
}

// Drag & Drop from other browser tabs / OS files
let dragDepth = 0;

function hasExternalDragPayload(dataTransfer) {
  if (!dataTransfer) return false;
  const types = Array.from(dataTransfer.types || []);
  return (
    types.includes('text/html') ||
    types.includes('text/uri-list') ||
    types.includes('text/plain') ||
    types.includes('Files') ||
    types.includes('application/x-pinboard-meta')
  );
}

window.addEventListener('dragenter', (e) => {
  if (!hasExternalDragPayload(e.dataTransfer)) return;
  e.preventDefault();
  dragDepth += 1;
  dropOverlayEl.hidden = false;
});

window.addEventListener('dragover', (e) => {
  if (!hasExternalDragPayload(e.dataTransfer)) return;
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy';
  }
});

window.addEventListener('dragleave', (e) => {
  if (!hasExternalDragPayload(e.dataTransfer)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropOverlayEl.hidden = true;
  }
});

async function filterBatchSmallImages(
  descriptors,
  { minPx = SMALL_IMAGE_MIN_PX, timeoutMs = 1500 } = {}
) {
  if (!Array.isArray(descriptors) || descriptors.length < 2) {
    return descriptors || [];
  }

  const stage1Kept = descriptors.filter((d) => !shouldFilterBatchImage(d, minPx));
  if (stage1Kept.length === 0) return [];

  const results = await Promise.all(
    stage1Kept.map(async (descriptor) => {
      if (!descriptor || descriptor.error || descriptor.type !== 'image') {
        return descriptor;
      }
      const hasKnownSize =
        (descriptor.width > 0 && descriptor.height > 0) ||
        (descriptor.naturalWidth > 0 && descriptor.naturalHeight > 0);
      if (hasKnownSize) {
        return descriptor;
      }

      const probed = await probeImageDimensions(descriptor.url, timeoutMs);
      if (probed && probed.width > 0 && probed.height > 0) {
        descriptor.naturalWidth = probed.width;
        descriptor.naturalHeight = probed.height;
        if (isSmallImageDimensions(probed.width, probed.height, minPx)) {
          return null;
        }
      }
      return descriptor;
    })
  );

  return results.filter(Boolean);
}

function probeImageDimensions(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!url || typeof url !== 'string') {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (dims) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(dims);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      finish(
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : null
      );
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

window.addEventListener('drop', async (e) => {
  if (!hasExternalDragPayload(e.dataTransfer)) return;
  e.preventDefault();
  dragDepth = 0;
  dropOverlayEl.hidden = true;

  const worldPt = canvas.screenToWorld(e.clientX, e.clientY);
  const descriptors = await parseDataTransferItems(e.dataTransfer);
  if (descriptors.length === 0) {
    showToast(t('toast.dropNotFound'), true);
    return;
  }

  for (const descriptor of descriptors) {
    if (descriptor.error || descriptor.type === 'text') continue;
    if (!descriptor.width || !descriptor.height) {
      const meta = await bridge.lookupDragMeta(descriptor.candidateUrls || [descriptor.url]);
      if (meta && meta.width > 0 && meta.height > 0) {
        descriptor.width = meta.width;
        descriptor.height = meta.height;
        descriptor.naturalWidth = meta.naturalWidth || descriptor.naturalWidth || 0;
        descriptor.naturalHeight = meta.naturalHeight || descriptor.naturalHeight || 0;
        descriptor.sourcePageUrl = meta.sourcePageUrl || descriptor.sourcePageUrl || '';
      }
    }
  }

  const filtered = await filterBatchSmallImages(descriptors);
  if (filtered.length === 0) return;

  spawnMultipleDescriptors(filtered, worldPt);
});

// Clipboard paste
window.addEventListener('paste', async (e) => {
  if (isEditableTarget(e.target)) return;
  if (!e.clipboardData) return;

  const descriptors = await parseDataTransferItems(e.clipboardData);
  if (descriptors.length === 0) return;
  e.preventDefault();

  const filtered = await filterBatchSmallImages(descriptors);
  if (filtered.length === 0) return;

  const center = canvas.getViewportCenterWorld();
  const offset = (pasteOffsetStep++ % 6) * MULTI_ITEM_GAP;
  spawnMultipleDescriptors(filtered, { x: center.x + offset, y: center.y + offset });
});

// HUD controls
zoomResetBtn.addEventListener('click', () => canvas.resetZoom());
fitBtn.addEventListener('click', () => canvas.fitAll(store.getItems()));
snapBtn.addEventListener('click', () => {
  const next = store.setSnapEnabled(!store.isSnapEnabled());
  syncSnapButton();
  showToast(next ? t('toast.snapOn') : t('toast.snapOff'));
});

function runColumnLayout(cols) {
  activeAutoFlowBatchIds = [];
  if (store.getItems().length === 0) {
    showToast(t('toast.layoutEmpty'));
    return;
  }
  const preserveOrder = store.getLayoutCols() !== null;
  const rect = viewportEl.getBoundingClientRect();
  const result = arrangeColumnsLayout({
    cols,
    viewportWidth: rect.width,
    viewportHeight: rect.height,
    direction: store.getLayoutDirection(),
    store,
    renderer,
    canvas,
    preserveOrder,
  });
  if (result.movedCount === 0) {
    showToast(t('toast.layoutAllLocked'));
    return;
  }
  store.setLayoutCols(cols);
  syncLayoutControls();
  const suffix =
    result.skippedLockedCount > 0
      ? t('toast.layoutSkippedLocked', { count: result.skippedLockedCount })
      : '';
  showToast(t('toast.layoutDone', { cols, suffix }));
}

layoutBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  urlPopoverEl.hidden = true;
  closeExportPopover();
  layoutPopoverEl.hidden = !layoutPopoverEl.hidden;
  layoutBtn.setAttribute('aria-expanded', layoutPopoverEl.hidden ? 'false' : 'true');
});

layoutDirBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const nextDir = store.getLayoutDirection() === 'vertical' ? 'horizontal' : 'vertical';
  store.setLayoutDirection(nextDir);
  syncLayoutControls();
  const currentCols = store.getLayoutCols();
  if (currentCols !== null) {
    runColumnLayout(currentCols);
  } else {
    showToast(nextDir === 'vertical' ? t('toast.layoutDirVertical') : t('toast.layoutDirHorizontal'));
  }
});

layoutPopoverEl.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.layout-option');
  if (!btn) return;
  const raw = btn.dataset.layoutCols;
  if (raw === 'free') {
    store.setLayoutCols(null);
    syncLayoutControls();
    showToast(t('toast.layoutFreeMode'));
  } else {
    const cols = Number(raw);
    if (Number.isInteger(cols) && cols >= 1 && cols <= 10) {
      runColumnLayout(cols);
    }
  }
  closeLayoutPopover();
});

document.addEventListener('pointerdown', (e) => {
  if (
    !layoutPopoverEl.hidden &&
    !e.target.closest?.('#layout-popover') &&
    !e.target.closest?.('#btn-layout')
  ) {
    closeLayoutPopover();
  }
  if (
    !exportPopoverEl.hidden &&
    !e.target.closest?.('#export-popover') &&
    !e.target.closest?.('#btn-export')
  ) {
    closeExportPopover();
  }
});

addUrlBtn.addEventListener('click', () => {
  closeLayoutPopover();
  closeExportPopover();
  const nextHidden = !urlPopoverEl.hidden;
  urlPopoverEl.hidden = nextHidden;
  if (!nextHidden) {
    urlInputEl.value = '';
    urlInputEl.focus();
  }
});

viewportEl.addEventListener('dblclick', (e) => {
  if (e.target !== viewportEl && e.target !== worldEl) return;
  e.preventDefault();
  const worldPt = canvas.screenToWorld(e.clientX, e.clientY);
  createNewTextBox(worldPt);
});

urlCancelBtn.addEventListener('click', () => {
  urlPopoverEl.hidden = true;
});

urlFormEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = urlInputEl.value.trim();
  if (!raw) return;
  const descriptors = parsePlainInputs(raw);
  if (descriptors.length === 0) return;
  const center = canvas.getViewportCenterWorld();
  const offset = (pasteOffsetStep++ % 6) * MULTI_ITEM_GAP;
  const created = spawnMultipleDescriptors(descriptors, {
    x: center.x + offset,
    y: center.y + offset,
  });
  if (created.length > 0) {
    urlPopoverEl.hidden = true;
    urlInputEl.value = '';
  }
});

exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  renderer.clearInteractiveModes();
  urlPopoverEl.hidden = true;
  closeLayoutPopover();
  exportPopoverEl.hidden = !exportPopoverEl.hidden;
  exportBtn.setAttribute('aria-expanded', exportPopoverEl.hidden ? 'false' : 'true');
});

exportPopoverEl.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.export-option');
  if (!btn) return;
  renderer.clearInteractiveModes();
  const format = btn.dataset.exportFormat;
  const dateTag = formatLocalTimestamp();

  if (format === 'png') {
    closeExportPopover();
    captureBoardAsPng();
    return;
  } else if (format === 'json') {
    downloadTextFile(
      store.exportJSON(),
      `pinboard-backup-${dateTag}.json`,
      'application/json;charset=utf-8'
    );
    showToast(t('toast.exportedJson'));
  } else if (format === 'html') {
    const html = exportBoardAsHtml(store.getState(), { lang: getLocale() });
    downloadTextFile(html, `pinboard-export-${dateTag}.html`, 'text/html;charset=utf-8');
    showToast(t('toast.exportedHtml'));
  }
  closeExportPopover();
});

importBtn.addEventListener('click', () => importFileEl.click());
importFileEl.addEventListener('change', async () => {
  const file = importFileEl.files?.[0];
  importFileEl.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    store.importJSON(text);
    showToast(t('toast.imported'));
  } catch (err) {
    showToast(err?.message || t('toast.importError'), true);
  }
});

clearBtn.addEventListener('click', () => {
  if (store.getItems().length === 0) return;
  if (window.confirm(t('confirm.clearBoard'))) {
    store.clearAll();
    renderer.renderAll([]);
    showToast(t('toast.cleared'));
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    urlPopoverEl.hidden = true;
    closeLayoutPopover();
    closeExportPopover();
    renderer.setSelected(null);
    renderer.clearInteractiveModes();
    return;
  }

  if (isEditableTarget(e.target)) return;

  if (e.key === '0' && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    canvas.fitAll(store.getItems());
  } else if (e.key === '1' && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    canvas.resetZoom();
  } else if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    const center = canvas.getViewportCenterWorld();
    const offset = (pasteOffsetStep++ % 6) * MULTI_ITEM_GAP;
    createNewTextBox({ x: center.x + offset, y: center.y + offset });
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (renderer.selectedId) {
      e.preventDefault();
      const targetId = renderer.selectedId;
      store.removeItem(targetId);
      renderer.removeElement(targetId);
    }
  }
});

function isEditableTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
}
