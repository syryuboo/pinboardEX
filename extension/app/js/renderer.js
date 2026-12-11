import { t } from './i18n.js';
import { DEFAULT_TEXT_STYLE } from './state.js';
import { hasMarkdownTable, parseMarkdownBlocks } from './markdown.js';

const TEXT_COLOR_SWATCHES = ['#f3f4f6', '#fde047', '#93c5fd', '#86efac', '#fca5a5'];
const BG_COLOR_SWATCHES = [
  'rgba(255, 255, 255, 0.055)',
  'transparent',
  'rgba(59, 130, 246, 0.18)',
  'rgba(16, 185, 129, 0.18)',
  'rgba(245, 158, 11, 0.2)',
];

function buildYouTubeEmbedUrl(embedId, item) {
  const params = new URLSearchParams({
    autoplay: item.paused ? '0' : '1',
    mute: '1',
    controls: '0',
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
    loop: '1',
    playlist: embedId,
    enablejsapi: '1',
  });
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    params.set('origin', window.location.origin);
  }
  if (item.startSeconds > 0) {
    params.set('start', String(item.startSeconds));
  }
  return `https://www.youtube.com/embed/${embedId}?${params.toString()}`;
}

export function sendYouTubeCommand(iframe, func, args = []) {
  if (!iframe || !iframe.contentWindow) return;
  try {
    iframe.contentWindow.postMessage(
      JSON.stringify({
        event: 'command',
        func,
        args,
      }),
      '*'
    );
  } catch (_) {}
}

function fitWithinCap(naturalW, naturalH, maxWidth = 800) {
  if (!naturalW || !naturalH) return { width: 320, height: 240 };
  if (naturalW <= maxWidth) {
    return { width: Math.round(naturalW), height: Math.round(naturalH) };
  }
  const ratio = maxWidth / naturalW;
  return {
    width: maxWidth,
    height: Math.max(40, Math.round(naturalH * ratio)),
  };
}

const EDITABLE_BLOCK_TAGS = new Set([
  'DIV',
  'P',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FOOTER',
  'TR',
]);

function hasFollowingContent(siblings, idx) {
  for (let i = idx + 1; i < siblings.length; i += 1) {
    const sibling = siblings[i];
    if (sibling.nodeType === Node.ELEMENT_NODE) return true;
    if (sibling.nodeType === Node.TEXT_NODE && sibling.nodeValue) return true;
  }
  return false;
}

/**
 * Extract plain text from a contentEditable element while preserving Enter/div/p/br line breaks.
 * @param {HTMLElement | null} rootEl
 * @returns {string}
 */
export function extractEditableText(rootEl) {
  if (!rootEl) return '';

  const walkChildren = (container, isBlockContainer) => {
    const children = Array.from(container.childNodes || []);
    let out = '';
    let hasPriorContent = false;
    let prevEndedWithBreak = false;

    for (let i = 0; i < children.length; i += 1) {
      const node = children[i];
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.nodeValue || '').replace(/\r\n?/g, '\n');
        if (!text) continue;
        out += text;
        hasPriorContent = true;
        prevEndedWithBreak = text.endsWith('\n');
        continue;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = node.tagName ? node.tagName.toUpperCase() : '';

      if (tag === 'BR') {
        if (isBlockContainer && !hasFollowingContent(children, i)) {
          continue;
        }
        out += '\n';
        hasPriorContent = true;
        prevEndedWithBreak = true;
        continue;
      }

      if (EDITABLE_BLOCK_TAGS.has(tag)) {
        if (hasPriorContent && !prevEndedWithBreak) {
          out += '\n';
        }
        out += walkChildren(node, true);
        hasPriorContent = true;
        prevEndedWithBreak = false;
        continue;
      }

      const inner = walkChildren(node, false);
      if (!inner) continue;
      out += inner;
      hasPriorContent = true;
      prevEndedWithBreak = inner.endsWith('\n');
    }

    return out;
  };

  return walkChildren(rootEl, true).replace(/\r\n?/g, '\n');
}

export class Renderer {
  /**
   * Renders frameless board items in #world and synchronizes media controls.
   * @param {HTMLElement} worldEl
   * @param {import('./state.js').BoardStore} store
   * @param {{ onNotify?: (msg: string, isError?: boolean) => void }} [options]
   */
  constructor(worldEl, store, options = {}) {
    this.worldEl = worldEl;
    this.store = store;
    this.onNotify = options.onNotify || (() => {});
    this.onItemAutoResize = options.onItemAutoResize || (() => {});
    this.elements = new Map();
    this.explicitSizedIds = new Set();
    this.autoMaxWidths = new Map();
    this.selectedId = null;
    this._editCleanups = new Map();

    this._bindYouTubeMessageListener();
  }

  markExplicitSize(id) {
    this.explicitSizedIds.add(id);
  }

  setSelected(id) {
    if (this.selectedId && this.elements.has(this.selectedId)) {
      this.elements.get(this.selectedId).classList.remove('selected');
    }
    this.selectedId = id;
    if (id && this.elements.has(id)) {
      this.elements.get(id).classList.add('selected');
    }
  }

  clearInteractiveModes() {
    for (const el of this.elements.values()) {
      el.classList.remove('interactive');
      const btn = el.querySelector('[data-action="interactive"]');
      if (btn) btn.classList.remove('active');
      if (el.classList.contains('editing') && el.dataset.id) {
        this.exitTextEditMode(el.dataset.id);
      }
    }
  }

  renderAll(items) {
    const incomingIds = new Set(items.map((item) => item.id));
    for (const [id, el] of this.elements.entries()) {
      if (!incomingIds.has(id)) {
        el.remove();
        this.elements.delete(id);
      }
    }
    for (const item of items) {
      if (this.elements.has(item.id)) {
        this.updateElementGeometry(item);
      } else {
        this.createItemElement(item);
      }
    }
    if (this.selectedId && !incomingIds.has(this.selectedId)) {
      this.selectedId = null;
    }
  }

  createItemElement(item, hasExplicitSize = true, options = {}) {
    if (hasExplicitSize) {
      this.explicitSizedIds.add(item.id);
    }
    if (options.maxAutoWidth > 0) {
      this.autoMaxWidths.set(item.id, options.maxAutoWidth);
    }

    const root = document.createElement('div');
    root.className = 'board-item';
    root.dataset.id = item.id;
    root.dataset.type = item.type;
    if (item.locked) root.classList.add('locked');
    if (this.selectedId === item.id) root.classList.add('selected');

    this._applyBoxStyle(root, item);

    const content = document.createElement('div');
    content.className = 'board-item-content';
    root.appendChild(content);

    if (item.type === 'image') {
      this._buildImageContent(root, content, item);
    } else if (item.type === 'youtube') {
      this._buildYouTubeContent(root, content, item);
    } else if (item.type === 'video') {
      this._buildVideoContent(root, content, item);
    } else if (item.type === 'text') {
      this._buildTextContent(root, content, item);
    }

    root.appendChild(this._buildToolbar(item));
    if (item.type === 'text') {
      root.appendChild(this._buildTextStyleBar(item));
      this._applyTextStyle(root, item);
    }

    for (const dir of ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w']) {
      const handle = document.createElement('div');
      handle.className = `resize-handle ${dir}`;
      handle.dataset.dir = dir;
      root.appendChild(handle);
    }

    this.worldEl.appendChild(root);
    this.elements.set(item.id, root);
    return root;
  }

  removeElement(id) {
    const el = this.elements.get(id);
    if (el) {
      el.remove();
      this.elements.delete(id);
    }
    this.explicitSizedIds.delete(id);
    this.autoMaxWidths.delete(id);
    if (this.selectedId === id) {
      this.selectedId = null;
    }
  }

  updateElementGeometry(item) {
    const el = this.elements.get(item.id);
    if (!el) return;
    this._applyBoxStyle(el, item);
    el.classList.toggle('locked', Boolean(item.locked));
    if (item.type === 'text') {
      this._applyTextStyle(el, item);
      if (!el.classList.contains('editing')) {
        const bodyEl = el.querySelector('.board-text-body');
        if (bodyEl && bodyEl.dataset.rawText !== (item.text || '')) {
          this._renderTextBodyView(bodyEl, item.text || '');
        }
      }
    }
    const lockBtn = el.querySelector('[data-action="lock"]');
    if (lockBtn) {
      lockBtn.textContent = item.locked ? t('item.unlock') : t('item.lock');
      lockBtn.title = t('item.lockTitle');
      lockBtn.classList.toggle('active', Boolean(item.locked));
    }
  }

  refreshTranslations() {
    for (const [id, el] of this.elements.entries()) {
      const item = this.store.getItem(id);
      if (!item) continue;

      const setBtn = (action, labelKey, titleKey) => {
        const btn = el.querySelector(`[data-action="${action}"]`);
        if (!btn) return;
        btn.textContent = t(labelKey);
        if (titleKey) btn.title = t(titleKey);
      };

      setBtn('mute', item.muted ? 'item.muted' : 'item.unmuted', 'item.muteTitle');
      setBtn('play', item.paused ? 'item.play' : 'item.pause', 'item.playTitle');
      setBtn('interactive', 'item.interactive', 'item.interactiveTitle');
      setBtn('natural', 'item.natural', 'item.naturalTitle');
      setBtn('edit', 'item.edit', 'item.editTitle');
      setBtn('copy', 'item.copy', 'item.copyTitle');
      setBtn('lock', item.locked ? 'item.unlock' : 'item.lock', 'item.lockTitle');
      setBtn('open', 'item.open', 'item.openTitle');
      setBtn('delete', 'item.delete', 'item.deleteTitle');
      setBtn('delete-all-text', 'item.deleteAllText', 'item.deleteAllTextTitle');

      const fallbackLink = el.querySelector('.item-fallback-actions a');
      if (fallbackLink) fallbackLink.textContent = t('fallback.openOriginal');
      const fallbackRetry = el.querySelector('.item-fallback-actions button');
      if (fallbackRetry) fallbackRetry.textContent = t('fallback.retry');

      const textBody = el.querySelector('.board-text-body');
      if (textBody) textBody.dataset.placeholder = t('text.placeholder');

      const styleTitleMap = {
        'size-dec': 'style.decreaseSize',
        'size-inc': 'style.increaseSize',
        bold: 'style.bold',
        italic: 'style.italic',
        'align-left': 'style.alignLeft',
        'align-center': 'style.alignCenter',
        'align-right': 'style.alignRight',
        reset: 'style.resetTitle',
      };
      for (const [action, key] of Object.entries(styleTitleMap)) {
        const sBtn = el.querySelector(`[data-style-action="${action}"]`);
        if (sBtn) sBtn.title = t(key);
      }
      el.querySelectorAll('[data-style-kind="color"]').forEach((sw) => {
        sw.title = t('style.textColor');
      });
      el.querySelectorAll('[data-style-kind="background"]').forEach((sw) => {
        sw.title = t('style.bgColor');
      });
    }
  }

  _applyBoxStyle(el, item) {
    el.style.left = `${item.x}px`;
    el.style.top = `${item.y}px`;
    el.style.width = `${item.width}px`;
    el.style.height = `${item.height}px`;
    el.style.zIndex = String(item.zIndex);
  }

  _buildImageContent(root, content, item) {
    const img = document.createElement('img');
    img.decoding = 'async';
    img.loading = 'lazy';
    img.src = item.url;
    img.alt = '';
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';

    img.addEventListener('load', () => {
      const nw = img.naturalWidth || 0;
      const nh = img.naturalHeight || 0;
      if (!nw || !nh) return;

      const current = this.store.getItem(item.id);
      const prevHeight = current ? current.height : item.height;
      const patch = { naturalWidth: nw, naturalHeight: nh };
      if (!this.explicitSizedIds.has(item.id)) {
        const maxWidth = this.autoMaxWidths.get(item.id) || 800;
        const fitted = fitWithinCap(nw, nh, maxWidth);
        patch.width = fitted.width;
        patch.height = fitted.height;
        this.explicitSizedIds.add(item.id);
      }
      const updated = this.store.updateItem(item.id, patch, false);
      if (updated) {
        this.updateElementGeometry(updated);
        if (updated.height !== prevHeight) {
          this.onItemAutoResize(item.id, prevHeight, updated.height);
        }
      }
    });

    img.addEventListener('error', () => {
      this._showFallback(content, item, {
        message: t('fallback.imageError'),
        thumbUrl: null,
        allowRetry: true,
      });
    });

    content.appendChild(img);
  }

  _buildYouTubeContent(root, content, item) {
    if (!item.embedId) {
      this._showFallback(content, item, {
        message: t('fallback.invalidYoutube'),
        thumbUrl: null,
      });
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.src = buildYouTubeEmbedUrl(item.embedId, item);
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.setAttribute('allowfullscreen', '');
    iframe.dataset.itemId = item.id;

    iframe.addEventListener('load', () => {
      try {
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'listening', id: item.id, channel: 'widget' }),
          '*'
        );
      } catch (_) {}
    });

    const shield = document.createElement('div');
    shield.className = 'item-shield';

    content.appendChild(iframe);
    content.appendChild(shield);
  }

  _buildVideoContent(root, content, item) {
    const video = document.createElement('video');
    video.src = item.url;
    video.loop = true;
    video.muted = Boolean(item.muted);
    video.autoplay = !item.paused;
    video.playsInline = true;
    video.controls = false;
    video.preload = 'metadata';

    video.addEventListener('loadedmetadata', () => {
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      if (!vw || !vh) return;
      const patch = { naturalWidth: vw, naturalHeight: vh };
      if (!this.explicitSizedIds.has(item.id)) {
        const fitted = fitWithinCap(vw, vh, 720);
        patch.width = fitted.width;
        patch.height = fitted.height;
        this.explicitSizedIds.add(item.id);
      }
      const updated = this.store.updateItem(item.id, patch, true);
      if (updated) {
        this.updateElementGeometry(updated);
      }
      if (!item.paused) {
        video.play().catch(() => {});
      }
    });

    video.addEventListener('error', () => {
      this._showFallback(content, item, {
        message: t('fallback.videoError'),
        thumbUrl: null,
        allowRetry: true,
      });
    });

    const shield = document.createElement('div');
    shield.className = 'item-shield';

    content.appendChild(video);
    content.appendChild(shield);
  }

  _renderTextBodyView(bodyEl, rawText) {
    const text = String(rawText ?? '');
    bodyEl.dataset.rawText = text;
    if (!hasMarkdownTable(text)) {
      bodyEl.classList.remove('has-md-table');
      bodyEl.textContent = text;
      return;
    }

    bodyEl.classList.add('has-md-table');
    bodyEl.textContent = '';
    const blocks = parseMarkdownBlocks(text);
    for (const block of blocks) {
      if (block.type === 'text') {
        const textBlock = document.createElement('div');
        textBlock.className = 'md-text-block';
        textBlock.textContent = block.text;
        bodyEl.appendChild(textBlock);
        continue;
      }

      const wrap = document.createElement('div');
      wrap.className = 'md-table-wrap';
      const table = document.createElement('table');
      table.className = 'md-table';

      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      block.headers.forEach((cellText, colIdx) => {
        const th = document.createElement('th');
        th.textContent = cellText;
        const align = block.alignments?.[colIdx];
        if (align === 'center' || align === 'right') {
          th.style.textAlign = align;
        }
        headTr.appendChild(th);
      });
      thead.appendChild(headTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const row of block.rows) {
        const tr = document.createElement('tr');
        row.forEach((cellText, colIdx) => {
          const td = document.createElement('td');
          td.textContent = cellText;
          const align = block.alignments?.[colIdx];
          if (align === 'center' || align === 'right') {
            td.style.textAlign = align;
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      bodyEl.appendChild(wrap);
    }
  }

  _buildTextContent(root, content, item) {
    const bodyEl = document.createElement('div');
    bodyEl.className = 'board-text-body';
    bodyEl.dataset.placeholder = t('text.placeholder');
    this._renderTextBodyView(bodyEl, item.text || '');
    content.appendChild(bodyEl);

    if (!this.explicitSizedIds.has(item.id)) {
      requestAnimationFrame(() => {
        if (!root.isConnected) return;
        const current = this.store.getItem(item.id);
        const prevHeight = current ? current.height : item.height;
        const isTable = hasMarkdownTable(current?.text ?? item.text ?? '');
        const measuredHeight = Math.min(
          isTable ? 520 : 420,
          Math.max(56, Math.ceil(bodyEl.scrollHeight + 4))
        );
        const patch = { height: measuredHeight };
        if (isTable && current) {
          const measuredWidth = Math.min(
            720,
            Math.max(current.width, Math.ceil(bodyEl.scrollWidth + 8))
          );
          if (measuredWidth > current.width) {
            patch.width = measuredWidth;
          }
        }
        this.explicitSizedIds.add(item.id);
        const updated = this.store.updateItem(item.id, patch, false);
        if (updated) {
          this.updateElementGeometry(updated);
          if (updated.height !== prevHeight) {
            this.onItemAutoResize(item.id, prevHeight, updated.height);
          }
        }
      });
    }
  }

  enterTextEditMode(id) {
    const item = this.store.getItem(id);
    const root = this.elements.get(id);
    if (!item || !root || item.type !== 'text' || item.locked) return;

    this.clearInteractiveModes();
    const bodyEl = root.querySelector('.board-text-body');
    if (!bodyEl) return;

    root.classList.add('editing');
    bodyEl.classList.remove('has-md-table');
    bodyEl.textContent = item.text || '';
    bodyEl.dataset.rawText = item.text || '';
    bodyEl.contentEditable = 'true';
    bodyEl.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        bodyEl.blur();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'b') {
          e.preventDefault();
          e.stopPropagation();
          const current = this.store.getItem(id);
          const curWeight = current?.textStyle?.fontWeight || DEFAULT_TEXT_STYLE.fontWeight;
          this.updateTextStyle(id, { fontWeight: curWeight === 'bold' ? 'normal' : 'bold' });
          return;
        }
        if (lower === 'i') {
          e.preventDefault();
          e.stopPropagation();
          const current = this.store.getItem(id);
          const curStyle = current?.textStyle?.fontStyle || DEFAULT_TEXT_STYLE.fontStyle;
          this.updateTextStyle(id, { fontStyle: curStyle === 'italic' ? 'normal' : 'italic' });
          return;
        }
      }
      e.stopPropagation();
    };

    const syncText = () => {
      const rawText = extractEditableText(bodyEl);
      const normalized = rawText.trim() ? rawText : '';
      const current = this.store.getItem(id);
      if (current && normalized !== current.text) {
        this.store.updateItem(id, { text: normalized }, true);
      }
    };

    const onPaste = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plain = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
      if (!plain) return;
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        range.deleteContents();
        const textNode = document.createTextNode(plain);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      } else {
        bodyEl.textContent += plain;
      }
      syncText();
    };

    const onInput = () => {
      syncText();
    };

    const cleanup = () => {
      bodyEl.removeEventListener('keydown', onKeyDown);
      bodyEl.removeEventListener('paste', onPaste);
      bodyEl.removeEventListener('input', onInput);
      bodyEl.removeEventListener('blur', onBlur);
      this._editCleanups.delete(id);
    };

    const onBlur = () => {
      this.exitTextEditMode(id);
    };

    this._editCleanups.set(id, cleanup);
    bodyEl.addEventListener('keydown', onKeyDown);
    bodyEl.addEventListener('paste', onPaste);
    bodyEl.addEventListener('input', onInput);
    bodyEl.addEventListener('blur', onBlur);
  }

  updateTextStyle(id, patch) {
    const item = this.store.getItem(id);
    if (!item || item.type !== 'text') return;
    const nextStyle = { ...(item.textStyle || DEFAULT_TEXT_STYLE), ...patch };
    nextStyle.fontSize = Math.min(64, Math.max(12, Math.round(nextStyle.fontSize)));
    const updated = this.store.updateItem(id, { textStyle: nextStyle }, true);
    const el = this.elements.get(id);
    if (updated && el) {
      this._applyTextStyle(el, updated);
    }
  }

  _applyTextStyle(el, item) {
    const style = item.textStyle || DEFAULT_TEXT_STYLE;
    const bodyEl = el.querySelector('.board-text-body');
    const contentEl = el.querySelector('.board-item-content');
    if (bodyEl) {
      bodyEl.style.fontSize = `${style.fontSize}px`;
      bodyEl.style.fontWeight = style.fontWeight;
      bodyEl.style.fontStyle = style.fontStyle;
      bodyEl.style.textAlign = style.textAlign;
      bodyEl.style.color = style.color;
    }
    if (contentEl) {
      contentEl.style.background = style.background;
    }

    const sizeEl = el.querySelector('.style-size-value');
    if (sizeEl) sizeEl.textContent = `${style.fontSize}px`;

    el.querySelector('[data-style-action="bold"]')?.classList.toggle(
      'active',
      style.fontWeight === 'bold'
    );
    el.querySelector('[data-style-action="italic"]')?.classList.toggle(
      'active',
      style.fontStyle === 'italic'
    );
    for (const align of ['left', 'center', 'right']) {
      el.querySelector(`[data-style-action="align-${align}"]`)?.classList.toggle(
        'active',
        style.textAlign === align
      );
    }

    el.querySelectorAll('[data-style-kind="color"]').forEach((sw) => {
      sw.classList.toggle('active', sw.dataset.styleValue === style.color);
    });
    el.querySelectorAll('[data-style-kind="background"]').forEach((sw) => {
      sw.classList.toggle('active', sw.dataset.styleValue === style.background);
    });
  }

  _buildTextStyleBar(item) {
    const bar = document.createElement('div');
    bar.className = 'text-style-bar';

    const keepFocus = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    bar.addEventListener('pointerdown', keepFocus);
    bar.addEventListener('mousedown', keepFocus);

    const addStyleBtn = (action, label, titleKey, onClick, extraStyle = null) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'style-btn';
      btn.dataset.styleAction = action;
      btn.textContent = label;
      btn.title = t(titleKey);
      if (extraStyle) Object.assign(btn.style, extraStyle);
      btn.addEventListener('pointerdown', keepFocus);
      btn.addEventListener('mousedown', keepFocus);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      bar.appendChild(btn);
      return btn;
    };

    const addDivider = () => {
      const div = document.createElement('div');
      div.className = 'style-divider';
      bar.appendChild(div);
    };

    addStyleBtn('size-dec', 'A-', 'style.decreaseSize', () => {
      const cur = this.store.getItem(item.id)?.textStyle?.fontSize ?? DEFAULT_TEXT_STYLE.fontSize;
      this.updateTextStyle(item.id, { fontSize: cur - 2 });
    });

    const sizeLabel = document.createElement('span');
    sizeLabel.className = 'style-size-value';
    sizeLabel.textContent = `${item.textStyle?.fontSize ?? DEFAULT_TEXT_STYLE.fontSize}px`;
    bar.appendChild(sizeLabel);

    addStyleBtn('size-inc', 'A+', 'style.increaseSize', () => {
      const cur = this.store.getItem(item.id)?.textStyle?.fontSize ?? DEFAULT_TEXT_STYLE.fontSize;
      this.updateTextStyle(item.id, { fontSize: cur + 2 });
    });

    addDivider();

    addStyleBtn(
      'bold',
      'B',
      'style.bold',
      () => {
        const cur =
          this.store.getItem(item.id)?.textStyle?.fontWeight ?? DEFAULT_TEXT_STYLE.fontWeight;
        this.updateTextStyle(item.id, { fontWeight: cur === 'bold' ? 'normal' : 'bold' });
      },
      { fontWeight: '700' }
    );

    addStyleBtn(
      'italic',
      'I',
      'style.italic',
      () => {
        const cur =
          this.store.getItem(item.id)?.textStyle?.fontStyle ?? DEFAULT_TEXT_STYLE.fontStyle;
        this.updateTextStyle(item.id, { fontStyle: cur === 'italic' ? 'normal' : 'italic' });
      },
      { fontStyle: 'italic' }
    );

    addDivider();

    addStyleBtn('align-left', 'L', 'style.alignLeft', () => {
      this.updateTextStyle(item.id, { textAlign: 'left' });
    });
    addStyleBtn('align-center', 'C', 'style.alignCenter', () => {
      this.updateTextStyle(item.id, { textAlign: 'center' });
    });
    addStyleBtn('align-right', 'R', 'style.alignRight', () => {
      this.updateTextStyle(item.id, { textAlign: 'right' });
    });

    addDivider();

    for (const color of TEXT_COLOR_SWATCHES) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'style-swatch';
      sw.dataset.styleKind = 'color';
      sw.dataset.styleValue = color;
      sw.title = t('style.textColor');
      sw.style.backgroundColor = color;
      sw.addEventListener('pointerdown', keepFocus);
      sw.addEventListener('mousedown', keepFocus);
      sw.addEventListener('click', (e) => {
        e.stopPropagation();
        this.updateTextStyle(item.id, { color });
      });
      bar.appendChild(sw);
    }

    addDivider();

    for (const bg of BG_COLOR_SWATCHES) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `style-swatch${bg === 'transparent' ? ' transparent' : ''}`;
      sw.dataset.styleKind = 'background';
      sw.dataset.styleValue = bg;
      sw.title = t('style.bgColor');
      if (bg !== 'transparent') {
        sw.style.backgroundColor = bg;
      }
      sw.addEventListener('pointerdown', keepFocus);
      sw.addEventListener('mousedown', keepFocus);
      sw.addEventListener('click', (e) => {
        e.stopPropagation();
        this.updateTextStyle(item.id, { background: bg });
      });
      bar.appendChild(sw);
    }

    addDivider();

    addStyleBtn('reset', t('style.reset'), 'style.resetTitle', () => {
      this.updateTextStyle(item.id, { ...DEFAULT_TEXT_STYLE });
    });

    return bar;
  }

  exitTextEditMode(id) {
    const cleanup = this._editCleanups.get(id);
    if (cleanup) cleanup();

    const root = this.elements.get(id);
    const item = this.store.getItem(id);
    if (!root) return;
    const bodyEl = root.querySelector('.board-text-body');
    root.classList.remove('editing');
    if (!bodyEl) return;

    bodyEl.contentEditable = 'false';
    if (!item) return;

    const rawText = extractEditableText(bodyEl);
    const normalized = rawText.trim() ? rawText : '';
    bodyEl.textContent = normalized;
    this._renderTextBodyView(bodyEl, normalized);
    if (normalized !== item.text) {
      this.store.updateItem(id, { text: normalized }, true);
    }
  }

  _showFallback(content, item, { message, thumbUrl, allowRetry = false }) {
    if (content.querySelector('.item-fallback')) return;

    const existingMedia = content.querySelector('img, iframe, video');
    if (existingMedia) existingMedia.style.display = 'none';

    const box = document.createElement('div');
    box.className = 'item-fallback';
    if (thumbUrl) {
      box.classList.add('has-thumb');
      box.style.backgroundImage = `url("${thumbUrl}")`;
    }

    const scrim = document.createElement('div');
    scrim.className = 'item-fallback-scrim';

    const msgEl = document.createElement('div');
    msgEl.textContent = message;
    scrim.appendChild(msgEl);

    const actions = document.createElement('div');
    actions.className = 'item-fallback-actions';

    const openLink = document.createElement('a');
    openLink.href = item.url;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = t('fallback.openOriginal');
    actions.appendChild(openLink);

    if (allowRetry) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.textContent = t('fallback.retry');
      retryBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        box.remove();
        if (existingMedia) {
          existingMedia.style.display = '';
          existingMedia.src = item.url;
        }
      });
      actions.appendChild(retryBtn);
    }

    scrim.appendChild(actions);
    box.appendChild(scrim);
    content.appendChild(box);
  }

  _buildToolbar(item) {
    const bar = document.createElement('div');
    bar.className = 'item-toolbar';

    const addBtn = (action, label, title, onClick, isDanger = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `item-btn${isDanger ? ' danger' : ''}`;
      btn.dataset.action = action;
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick(btn);
      });
      bar.appendChild(btn);
      return btn;
    };

    if (item.type === 'youtube' || item.type === 'video') {
      const muteBtn = addBtn(
        'mute',
        item.muted ? t('item.muted') : t('item.unmuted'),
        t('item.muteTitle'),
        () => this.toggleMute(item.id)
      );
      if (!item.muted) muteBtn.classList.add('active');

      addBtn(
        'play',
        item.paused ? t('item.play') : t('item.pause'),
        t('item.playTitle'),
        () => this.togglePlayPause(item.id)
      );
    }

    if (item.type === 'youtube') {
      addBtn('interactive', t('item.interactive'), t('item.interactiveTitle'), (btn) => {
        const root = this.elements.get(item.id);
        if (!root) return;
        const active = root.classList.toggle('interactive');
        btn.classList.toggle('active', active);
      });
    }

    if (item.type === 'image') {
      addBtn('natural', t('item.natural'), t('item.naturalTitle'), () => {
        const current = this.store.getItem(item.id);
        if (!current || !current.naturalWidth || !current.naturalHeight) {
          this.onNotify(t('toast.naturalUnavailable'));
          return;
        }
        const updated = this.store.updateItem(
          item.id,
          { width: current.naturalWidth, height: current.naturalHeight },
          true
        );
        if (updated) this.updateElementGeometry(updated);
      });
    }

    if (item.type === 'text') {
      addBtn('edit', t('item.edit'), t('item.editTitle'), () => {
        this.enterTextEditMode(item.id);
      });
      addBtn('copy', t('item.copy'), t('item.copyTitle'), async () => {
        const current = this.store.getItem(item.id);
        if (!current?.text) return;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(current.text);
            this.onNotify(t('toast.copied'));
          } else {
            this.onNotify(t('toast.copyUnavailable'), true);
          }
        } catch (_) {
          this.onNotify(t('toast.copyUnavailable'), true);
        }
      });
    }

    const lockBtn = addBtn(
      'lock',
      item.locked ? t('item.unlock') : t('item.lock'),
      t('item.lockTitle'),
      () => {
        const current = this.store.getItem(item.id);
        if (!current) return;
        const updated = this.store.updateItem(item.id, { locked: !current.locked }, true);
        if (updated) this.updateElementGeometry(updated);
      }
    );
    if (item.locked) lockBtn.classList.add('active');

    if (item.type !== 'text' || item.sourcePageUrl) {
      addBtn('open', t('item.open'), t('item.openTitle'), () => {
        const current = this.store.getItem(item.id);
        const targetUrl = current?.sourcePageUrl || current?.url;
        if (targetUrl) window.open(targetUrl, '_blank', 'noopener,noreferrer');
      });
    }

    addBtn(
      'delete',
      t('item.delete'),
      t('item.deleteTitle'),
      () => {
        this.store.removeItem(item.id);
        this.removeElement(item.id);
      },
      true
    );

    if (item.type === 'text') {
      addBtn(
        'delete-all-text',
        t('item.deleteAllText'),
        t('item.deleteAllTextTitle'),
        () => {
          const targets = this.store
            .getItems()
            .filter((it) => it.type === 'text' && !it.locked);
          if (targets.length === 0) {
            this.onNotify(t('toast.deleteAllTextNone'));
            return;
          }
          if (!window.confirm(t('confirm.deleteAllText', { count: targets.length }))) {
            return;
          }
          this.clearInteractiveModes();
          const removedIds = this.store.removeTextItems({ preserveLocked: true });
          for (const rid of removedIds) {
            this.removeElement(rid);
          }
          this.onNotify(t('toast.deletedAllText', { count: removedIds.length }));
        },
        true
      );
    }

    return bar;
  }

  toggleMute(id) {
    const item = this.store.getItem(id);
    const el = this.elements.get(id);
    if (!item || !el) return;

    const nextMuted = !item.muted;
    this.store.updateItem(id, { muted: nextMuted }, true);

    const btn = el.querySelector('[data-action="mute"]');
    if (btn) {
      btn.textContent = nextMuted ? t('item.muted') : t('item.unmuted');
      btn.classList.toggle('active', !nextMuted);
    }

    if (item.type === 'video') {
      const video = el.querySelector('video');
      if (video) video.muted = nextMuted;
    } else if (item.type === 'youtube') {
      const iframe = el.querySelector('iframe');
      sendYouTubeCommand(iframe, nextMuted ? 'mute' : 'unMute');
    }
  }

  togglePlayPause(id) {
    const item = this.store.getItem(id);
    const el = this.elements.get(id);
    if (!item || !el) return;

    const nextPaused = !item.paused;
    this.store.updateItem(id, { paused: nextPaused }, true);

    const btn = el.querySelector('[data-action="play"]');
    if (btn) {
      btn.textContent = nextPaused ? t('item.play') : t('item.pause');
    }

    if (item.type === 'video') {
      const video = el.querySelector('video');
      if (video) {
        if (nextPaused) video.pause();
        else video.play().catch(() => {});
      }
    } else if (item.type === 'youtube') {
      const iframe = el.querySelector('iframe');
      sendYouTubeCommand(iframe, nextPaused ? 'pauseVideo' : 'playVideo');
    }
  }

  _bindYouTubeMessageListener() {
    window.addEventListener('message', (e) => {
      if (
        e.origin !== 'https://www.youtube.com' &&
        e.origin !== 'https://www.youtube-nocookie.com'
      ) {
        return;
      }
      if (typeof e.data !== 'string') return;
      let data = null;
      try {
        data = JSON.parse(e.data);
      } catch (_) {
        return;
      }
      if (!data || !data.id || !this.elements.has(data.id)) return;

      const item = this.store.getItem(data.id);
      const el = this.elements.get(data.id);
      if (!item || !el) return;

      if (data.event === 'onReady') {
        const iframe = el.querySelector('iframe');
        if (!item.muted) sendYouTubeCommand(iframe, 'unMute');
        if (item.paused) sendYouTubeCommand(iframe, 'pauseVideo');
      }

      if (data.event === 'onError' && (data.info === 101 || data.info === 150 || data.info === 153)) {
        const content = el.querySelector('.board-item-content');
        if (content) {
          this._showFallback(content, item, {
            message: t('fallback.embedRestricted'),
            thumbUrl: `https://i.ytimg.com/vi/${item.embedId}/hqdefault.jpg`,
          });
        }
      }
    });
  }
}
