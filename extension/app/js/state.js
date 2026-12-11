import { getLocale, t } from './i18n.js';

export const STORAGE_KEY = 'pinboard:v1:state';
export const EXPORT_CREDIT = {
  app: 'MoaShot : Instant Pinboard',
  appKo: '모아샷 : Instant Pinboard',
  description: 'Infinite Frameless Media Canvas',
  author: 'Studio 508',
  license: 'MIT',
  poweredBy: 'Antigravity',
};

export function getExportCredit(lang = getLocale()) {
  const isKorean = String(lang || '').toLowerCase().startsWith('ko');
  return {
    app: isKorean ? EXPORT_CREDIT.appKo : EXPORT_CREDIT.app,
    description: EXPORT_CREDIT.description,
    author: EXPORT_CREDIT.author,
    license: EXPORT_CREDIT.license,
    poweredBy: EXPORT_CREDIT.poweredBy,
  };
}

const DEFAULT_CAMERA = { panX: 0, panY: 0, zoom: 1 };
const DEFAULT_SETTINGS = { snapEnabled: true, layoutCols: null, layoutDirection: 'horizontal' };
export const DEFAULT_TEXT_STYLE = {
  fontSize: 16,
  fontWeight: 'normal',
  fontStyle: 'normal',
  textAlign: 'left',
  color: '#f3f4f6',
  background: 'rgba(255, 255, 255, 0.055)',
};
const VALID_TYPES = new Set(['image', 'youtube', 'video', 'text']);

function normalizeLayoutCols(value) {
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 && num <= 10 ? num : null;
}

function normalizeLayoutDirection(value) {
  return value === 'vertical' ? 'vertical' : 'horizontal';
}

function normalizeTextStyle(raw) {
  const style = raw && typeof raw === 'object' ? raw : {};
  return {
    fontSize: Math.min(64, Math.max(12, Math.round(toFiniteNumber(style.fontSize, DEFAULT_TEXT_STYLE.fontSize)))),
    fontWeight: style.fontWeight === 'bold' ? 'bold' : 'normal',
    fontStyle: style.fontStyle === 'italic' ? 'italic' : 'normal',
    textAlign:
      style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left',
    color:
      typeof style.color === 'string' && style.color.trim()
        ? style.color.trim()
        : DEFAULT_TEXT_STYLE.color,
    background:
      typeof style.background === 'string' && style.background.trim()
        ? style.background.trim()
        : DEFAULT_TEXT_STYLE.background,
  };
}

function normalizeSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  return {
    snapEnabled: settings.snapEnabled !== undefined ? Boolean(settings.snapEnabled) : true,
    layoutCols: normalizeLayoutCols(settings.layoutCols),
    layoutDirection: normalizeLayoutDirection(settings.layoutDirection),
  };
}

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `item_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function toFiniteNumber(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeCamera(raw) {
  const cam = raw && typeof raw === 'object' ? raw : {};
  const zoom = Math.min(4, Math.max(0.1, toFiniteNumber(cam.zoom, 1)));
  return {
    panX: toFiniteNumber(cam.panX, 0),
    panY: toFiniteNumber(cam.panY, 0),
    zoom,
  };
}

function normalizeItem(raw, fallbackZ = 1) {
  if (!raw || typeof raw !== 'object') return null;
  const type = VALID_TYPES.has(raw.type) ? raw.type : 'image';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  const text = typeof raw.text === 'string' ? raw.text : '';
  if (type !== 'text' && !url) {
    return null;
  }

  const defaultHeight = type === 'youtube' ? 270 : type === 'text' ? 120 : 240;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId(),
    type,
    url,
    text,
    textStyle: type === 'text' ? normalizeTextStyle(raw.textStyle) : null,
    embedId: typeof raw.embedId === 'string' && raw.embedId ? raw.embedId : null,
    startSeconds: Math.max(0, Math.floor(toFiniteNumber(raw.startSeconds, 0))),
    sourcePageUrl: typeof raw.sourcePageUrl === 'string' ? raw.sourcePageUrl : '',
    x: toFiniteNumber(raw.x, 0),
    y: toFiniteNumber(raw.y, 0),
    width: Math.max(20, toFiniteNumber(raw.width, type === 'youtube' ? 480 : 320)),
    height: Math.max(20, toFiniteNumber(raw.height, defaultHeight)),
    naturalWidth: Math.max(0, toFiniteNumber(raw.naturalWidth, 0)),
    naturalHeight: Math.max(0, toFiniteNumber(raw.naturalHeight, 0)),
    zIndex: Math.max(1, Math.floor(toFiniteNumber(raw.zIndex, fallbackZ))),
    muted: raw.muted !== undefined ? Boolean(raw.muted) : true,
    paused: Boolean(raw.paused),
    locked: Boolean(raw.locked),
    createdAt: toFiniteNumber(raw.createdAt, Date.now()),
  };
}

export class BoardStore {
  /**
   * Manages Pinboard camera & item state with debounced localStorage persistence.
   * @param {{ onStorageError?: (err: unknown) => void }} [options]
   */
  constructor(options = {}) {
    this.onStorageError = options.onStorageError || (() => {});
    this.state = {
      version: 1,
      camera: { ...DEFAULT_CAMERA },
      settings: { ...DEFAULT_SETTINGS },
      items: [],
    };
    this.listeners = new Set();
    this._saveTimer = null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify(reason = 'change') {
    for (const listener of this.listeners) {
      listener(this.state, reason);
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this.state = {
          version: 1,
          camera: { ...DEFAULT_CAMERA },
          settings: { ...DEFAULT_SETTINGS },
          items: [],
        };
        return this.state;
      }
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed?.items)
        ? parsed.items.map((item, idx) => normalizeItem(item, idx + 1)).filter(Boolean)
        : [];
      this.state = {
        version: 1,
        camera: normalizeCamera(parsed?.camera),
        settings: normalizeSettings(parsed?.settings),
        items,
      };
    } catch (_) {
      this.state = {
        version: 1,
        camera: { ...DEFAULT_CAMERA },
        settings: { ...DEFAULT_SETTINGS },
        items: [],
      };
    }
    return this.state;
  }

  save(immediate = false) {
    if (this._saveTimer !== null) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }

    const persist = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (err) {
        this.onStorageError(err);
      }
    };

    if (immediate) {
      persist();
    } else {
      this._saveTimer = setTimeout(() => {
        this._saveTimer = null;
        persist();
      }, 300);
    }
  }

  getState() {
    return this.state;
  }

  getItems() {
    return this.state.items;
  }

  getItem(id) {
    return this.state.items.find((item) => item.id === id) || null;
  }

  getCamera() {
    return this.state.camera;
  }

  isSnapEnabled() {
    return this.state.settings?.snapEnabled !== false;
  }

  setSnapEnabled(enabled) {
    this.state.settings = { ...normalizeSettings(this.state.settings), snapEnabled: Boolean(enabled) };
    this.save(true);
    this._notify('settings');
    return this.isSnapEnabled();
  }

  getLayoutCols() {
    return normalizeLayoutCols(this.state.settings?.layoutCols);
  }

  setLayoutCols(cols) {
    this.state.settings = {
      ...normalizeSettings(this.state.settings),
      layoutCols: normalizeLayoutCols(cols),
    };
    this.save(true);
    this._notify('settings');
    return this.getLayoutCols();
  }

  getLayoutDirection() {
    return normalizeLayoutDirection(this.state.settings?.layoutDirection);
  }

  setLayoutDirection(direction) {
    this.state.settings = {
      ...normalizeSettings(this.state.settings),
      layoutDirection: normalizeLayoutDirection(direction),
    };
    this.save(true);
    this._notify('settings');
    return this.getLayoutDirection();
  }

  reorderUnlockedItems(orderedUnlockedIds) {
    if (!Array.isArray(orderedUnlockedIds) || orderedUnlockedIds.length === 0) return;
    const unlockedById = new Map();
    for (const item of this.state.items) {
      if (!item.locked) {
        unlockedById.set(item.id, item);
      }
    }

    const reorderedUnlocked = [];
    const seen = new Set();
    for (const id of orderedUnlockedIds) {
      const found = unlockedById.get(id);
      if (found && !seen.has(id)) {
        seen.add(id);
        reorderedUnlocked.push(found);
      }
    }
    for (const item of this.state.items) {
      if (!item.locked && !seen.has(item.id)) {
        reorderedUnlocked.push(item);
      }
    }

    let cursor = 0;
    this.state.items = this.state.items.map((item) =>
      item.locked ? item : reorderedUnlocked[cursor++]
    );
    this.save(true);
  }

  getMaxZIndex() {
    let maxZ = 0;
    for (const item of this.state.items) {
      if (item.zIndex > maxZ) maxZ = item.zIndex;
    }
    return maxZ;
  }

  setCamera(camera, immediate = false) {
    this.state.camera = normalizeCamera(camera);
    this.save(immediate);
    this._notify('camera');
  }

  addItem(data) {
    const nextZ = this.getMaxZIndex() + 1;
    const item = normalizeItem(
      {
        ...data,
        id: data.id || generateId(),
        zIndex: data.zIndex || nextZ,
        createdAt: data.createdAt || Date.now(),
      },
      nextZ
    );
    if (!item) return null;

    this.state.items.push(item);
    this.save(true);
    this._notify('items');
    return item;
  }

  addItemsBatch(dataList, immediate = false) {
    if (!Array.isArray(dataList) || dataList.length === 0) return [];
    let nextZ = this.getMaxZIndex() + 1;
    const now = Date.now();
    const added = [];

    for (const data of dataList) {
      if (!data) continue;
      const zIndex = data.zIndex || nextZ;
      const item = normalizeItem(
        {
          ...data,
          id: data.id || generateId(),
          zIndex,
          createdAt: data.createdAt || now,
        },
        zIndex
      );
      if (!item) continue;
      this.state.items.push(item);
      added.push(item);
      nextZ = Math.max(nextZ + 1, item.zIndex + 1);
    }

    if (added.length > 0) {
      this.save(immediate);
      this._notify('items');
    }
    return added;
  }

  updateItem(id, patch, immediate = false) {
    const idx = this.state.items.findIndex((item) => item.id === id);
    if (idx === -1) return null;

    const current = this.state.items[idx];
    const next = normalizeItem({ ...current, ...patch, id: current.id }, current.zIndex);
    if (!next) return null;

    this.state.items[idx] = next;
    this.save(immediate);
    this._notify('item-updated');
    return next;
  }

  batchUpdateItems(updates, immediate = false) {
    if (!Array.isArray(updates) || updates.length === 0) return [];
    const patchById = new Map();
    for (const entry of updates) {
      if (entry && entry.id && entry.patch) {
        patchById.set(entry.id, entry.patch);
      }
    }

    const updatedItems = [];
    for (let i = 0; i < this.state.items.length; i += 1) {
      const current = this.state.items[i];
      const patch = patchById.get(current.id);
      if (!patch) continue;
      const next = normalizeItem({ ...current, ...patch, id: current.id }, current.zIndex);
      if (next) {
        this.state.items[i] = next;
        updatedItems.push(next);
      }
    }

    if (updatedItems.length > 0) {
      this.save(immediate);
      this._notify('items');
    }
    return updatedItems;
  }

  removeItem(id) {
    const prevLen = this.state.items.length;
    this.state.items = this.state.items.filter((item) => item.id !== id);
    if (this.state.items.length === prevLen) return false;
    this.save(true);
    this._notify('items');
    return true;
  }

  removeTextItems({ preserveLocked = true } = {}) {
    const removedIds = this.state.items
      .filter((item) => item.type === 'text' && (!preserveLocked || !item.locked))
      .map((item) => item.id);
    if (removedIds.length === 0) return [];
    const removedSet = new Set(removedIds);
    this.state.items = this.state.items.filter((item) => !removedSet.has(item.id));
    this.save(true);
    this._notify('items');
    return removedIds;
  }

  bringToFront(id) {
    const item = this.getItem(id);
    if (!item) return null;
    const maxZ = this.getMaxZIndex();
    if (item.zIndex >= maxZ && maxZ > 0) return item;
    return this.updateItem(id, { zIndex: maxZ + 1 }, true);
  }

  clearAll() {
    this.state.items = [];
    this.save(true);
    this._notify('items');
  }

  exportJSON() {
    return JSON.stringify(
      {
        credit: {
          ...getExportCredit(),
          exportedAt: new Date().toISOString(),
        },
        ...this.state,
      },
      null,
      2
    );
  }

  importJSON(rawText) {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
      throw new Error(t('error.invalidJson'));
    }

    const items = parsed.items.map((item, idx) => normalizeItem(item, idx + 1)).filter(Boolean);
    this.state = {
      version: 1,
      camera: normalizeCamera(parsed.camera),
      settings: normalizeSettings(parsed.settings),
      items,
    };
    this.save(true);
    this._notify('reset');
    return this.state;
  }
}
