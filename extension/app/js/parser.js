import { hasMarkdownTable, rowsToMarkdownTable, tsvToMarkdownTable } from './markdown.js';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.bmp']);

function parseTimeStringToSeconds(raw) {
  if (!raw) return 0;
  const trimmed = String(raw).trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  const match = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
  if (!match) return 0;
  const hours = Number.parseInt(match[1] || '0', 10);
  const mins = Number.parseInt(match[2] || '0', 10);
  const secs = Number.parseInt(match[3] || '0', 10);
  return hours * 3600 + mins * 60 + secs;
}

function safeUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed);
  } catch (_) {
    return null;
  }
}

function getPathExtension(urlStr) {
  const parsed = safeUrl(urlStr);
  if (!parsed) return '';
  const pathname = parsed.pathname.toLowerCase();
  const dotIdx = pathname.lastIndexOf('.');
  if (dotIdx === -1) return '';
  return pathname.slice(dotIdx);
}

function parsePixelSize(value) {
  if (value === null || value === undefined) return null;
  const match = String(value).trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
  if (!match) return null;
  const num = Number.parseFloat(match[1]);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

/**
 * Parse a YouTube URL into embed ID, Shorts flag, and start timestamp.
 */
export function parseYouTubeUrl(url) {
  const parsed = safeUrl(url);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const parts = parsed.pathname.split('/').filter(Boolean);
  let embedId = null;
  let isShorts = false;

  if (host === 'youtu.be') {
    embedId = parts[0] || null;
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    if (parts[0] === 'watch' || parsed.pathname === '/watch') {
      embedId = parsed.searchParams.get('v');
    } else if (parts[0] === 'shorts' && parts[1]) {
      embedId = parts[1];
      isShorts = true;
    } else if ((parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') && parts[1]) {
      embedId = parts[1];
    }
  }

  if (!embedId || !/^[a-zA-Z0-9_-]{6,20}$/.test(embedId)) {
    return null;
  }

  const startRaw = parsed.searchParams.get('t') || parsed.searchParams.get('start');
  const startSeconds = parseTimeStringToSeconds(startRaw);
  const canonicalUrl = isShorts
    ? `https://www.youtube.com/shorts/${embedId}`
    : `https://www.youtube.com/watch?v=${embedId}${startSeconds > 0 ? `&t=${startSeconds}s` : ''}`;

  return {
    embedId,
    isShorts,
    startSeconds,
    canonicalUrl,
  };
}

/**
 * Parse absolute YouTube URLs or YouTube relative paths (/watch, /shorts, /live, /embed).
 */
export function parseYouTubeHref(rawHref) {
  if (!rawHref || typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  const direct = parseYouTubeUrl(trimmed);
  if (direct) return direct;
  if (trimmed.startsWith('/')) {
    return parseYouTubeUrl(`https://www.youtube.com${trimmed}`);
  }
  return null;
}

export function isDirectVideoUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('data:video/')) return true;
  return VIDEO_EXTENSIONS.has(getPathExtension(url));
}

export function isLikelyImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('data:image/')) return true;
  if (IMAGE_EXTENSIONS.has(getPathExtension(url))) return true;
  const parsed = safeUrl(url);
  return Boolean(parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:'));
}

export function isSingleUrlText(str) {
  if (!str || typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  const parsed = safeUrl(trimmed);
  return Boolean(
    parsed &&
      (parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'data:' ||
        parsed.protocol === 'blob:')
  );
}

export const SMALL_IMAGE_MIN_PX = 100;
export const BATCH_MODAL_THRESHOLD = 10;
export const MAX_BATCH_PASTE_ITEMS = 120;
const MAX_RAW_EXTRACT_ITEMS = 1000;

/**
 * Cap a descriptor batch to maxItems to prevent memory exhaustion on massive pastes/drops.
 */
export function capBatchDescriptors(descriptors, maxItems = MAX_BATCH_PASTE_ITEMS) {
  const list = Array.isArray(descriptors) ? descriptors : [];
  const limit = Math.max(1, Math.round(Number(maxItems) || MAX_BATCH_PASTE_ITEMS));
  const totalCount = list.length;
  if (totalCount <= limit) {
    return { items: list, totalCount, truncatedCount: 0 };
  }
  return {
    items: list.slice(0, limit),
    totalCount,
    truncatedCount: totalCount - limit,
  };
}

export function mediaDedupKey(url) {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('data:') && url.length > 256) {
    return `data:${url.length}:${url.slice(0, 64)}:${url.slice(-64)}`;
  }
  return url;
}

/**
 * Filter a batch of descriptors by deduplicating images (against existing board + batch) and optionally dropping text cards.
 */
export function applyBatchPasteOptions(
  descriptors,
  { dedupeImages = true, removeText = false, existingItems = [] } = {}
) {
  const list = Array.isArray(descriptors) ? descriptors : [];
  const existingImageKeys = new Set();
  const existingYouTubeKeys = new Set();
  if (dedupeImages && Array.isArray(existingItems)) {
    for (const item of existingItems) {
      if (!item) continue;
      if (item.type === 'image' && item.url) {
        const key = mediaDedupKey(item.url);
        if (key) existingImageKeys.add(key);
      } else if (item.type === 'youtube') {
        const ytId = item.embedId || parseYouTubeHref(item.url)?.embedId || '';
        if (ytId) existingYouTubeKeys.add(`yt:${ytId}`);
      }
    }
  }

  const seenImageKeys = new Set(existingImageKeys);
  const seenYouTubeKeys = new Set(existingYouTubeKeys);
  const items = [];
  let removedTextCount = 0;
  let removedDupImageCount = 0;
  let imageCount = 0;
  let textCount = 0;
  let videoCount = 0;
  let otherMediaCount = 0;

  for (const descriptor of list) {
    if (!descriptor) continue;
    if (descriptor.type === 'text') {
      if (removeText) {
        removedTextCount += 1;
        continue;
      }
      textCount += 1;
      items.push(descriptor);
      continue;
    }

    if (descriptor.type === 'image' && !descriptor.error) {
      const key = mediaDedupKey(descriptor.url);
      if (dedupeImages && key && seenImageKeys.has(key)) {
        removedDupImageCount += 1;
        continue;
      }
      if (key) seenImageKeys.add(key);
      imageCount += 1;
      items.push(descriptor);
      continue;
    }

    if (descriptor.type === 'youtube' && !descriptor.error) {
      const ytId = descriptor.embedId || parseYouTubeHref(descriptor.url)?.embedId || '';
      const key = ytId ? `yt:${ytId}` : mediaDedupKey(descriptor.url);
      if (dedupeImages && key && seenYouTubeKeys.has(key)) {
        removedDupImageCount += 1;
        continue;
      }
      if (key) seenYouTubeKeys.add(key);
      videoCount += 1;
      otherMediaCount += 1;
      items.push(descriptor);
      continue;
    }

    if (descriptor.type === 'video' && !descriptor.error) {
      videoCount += 1;
    }
    otherMediaCount += 1;
    items.push(descriptor);
  }

  return {
    items,
    removedTextCount,
    removedDupImageCount,
    imageCount,
    textCount,
    videoCount,
    otherMediaCount,
  };
}

function nonDataCandidateUrls(urls) {
  return urls.filter((u) => typeof u === 'string' && u.length > 0 && !u.startsWith('data:'));
}

/**
 * Return true only when both positive dimensions are strictly smaller than minPx (e.g. <100x100 icons).
 */
export function isSmallImageDimensions(width, height, minPx = SMALL_IMAGE_MIN_PX) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false;
  return w < minPx && h < minPx;
}

/**
 * Detect favicon / site-icon URLs by data MIME type, .ico extension, icon filename, or favicon proxy endpoints.
 */
export function isFaviconUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/x-icon') || lower.startsWith('data:image/vnd.microsoft.icon')) {
    return true;
  }

  const parsed = safeUrl(trimmed);
  if (!parsed) return false;

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const basename = pathname.split('/').filter(Boolean).pop() || '';

  if (pathname.endsWith('.ico')) return true;
  if (basename.startsWith('favicon') || basename.startsWith('apple-touch-icon')) return true;
  if ((host === 'google.com' || host.endsWith('.google.com')) && pathname.startsWith('/s2/favicons')) {
    return true;
  }
  if (host.endsWith('.gstatic.com') && pathname.includes('favicon')) return true;
  if (host === 'icons.duckduckgo.com' && pathname.startsWith('/ip3/')) return true;
  if (host === 'favicon.yandex.net') return true;

  return false;
}

/**
 * Return true when an image descriptor in a multi-item batch is a favicon or <100x100 icon.
 */
export function shouldFilterBatchImage(descriptor, minPx = SMALL_IMAGE_MIN_PX) {
  if (!descriptor || descriptor.error || descriptor.type !== 'image') return false;
  if (isFaviconUrl(descriptor.url)) return true;
  if (isSmallImageDimensions(descriptor.width, descriptor.height, minPx)) return true;
  if (isSmallImageDimensions(descriptor.naturalWidth, descriptor.naturalHeight, minPx)) return true;
  return false;
}

function firstUriLine(uriList) {
  if (!uriList || typeof uriList !== 'string') return '';
  const lines = uriList
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  return lines[0] || '';
}

const SKIP_HTML_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'CANVAS',
  'AUDIO',
  'SOURCE',
  'HEAD',
  'META',
  'LINK',
  'BUTTON',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'KBD',
  'DIALOG',
]);

const BLOCK_HTML_TAGS = new Set([
  'DIV',
  'P',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FOOTER',
  'MAIN',
  'ASIDE',
  'NAV',
  'FIGURE',
  'FIGCAPTION',
  'BLOCKQUOTE',
  'PRE',
  'TR',
  'UL',
  'OL',
  'HR',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
]);

const DOUBLE_BREAK_TAGS = new Set(['P', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'PRE']);
const HEADING_HTML_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const SPLIT_HEADING_STYLES = {
  H1: { fontSize: 28, fontWeight: 'bold' },
  H2: { fontSize: 22, fontWeight: 'bold' },
  H3: { fontSize: 18, fontWeight: 'bold' },
};
const KNOWN_HTML_TAGS = new Set([
  'html',
  'head',
  'body',
  'div',
  'span',
  'p',
  'a',
  'img',
  'video',
  'audio',
  'source',
  'iframe',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'nav',
  'aside',
  'figure',
  'figcaption',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'blockquote',
  'pre',
  'code',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'br',
  'hr',
  'picture',
  'svg',
]);

export function looksLikeHtmlSource(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed || !trimmed.includes('<') || !trimmed.includes('>')) return false;
  if (/<!doctype\s+html/i.test(trimmed)) return true;
  if (/<(?:img|video|source|iframe)\b[^>]*\b(?:src|data-src|srcset)\s*=/i.test(trimmed)) {
    return true;
  }

  let hasOpenTag = false;
  const openRe = /<([a-z][a-z0-9]*)(?:\s[^<>]*?)?>/gi;
  let match;
  while ((match = openRe.exec(trimmed)) !== null) {
    if (KNOWN_HTML_TAGS.has(match[1].toLowerCase())) {
      hasOpenTag = true;
      break;
    }
  }
  if (!hasOpenTag) return false;

  const closeRe = /<\/([a-z][a-z0-9]*)\s*>/gi;
  while ((match = closeRe.exec(trimmed)) !== null) {
    if (KNOWN_HTML_TAGS.has(match[1].toLowerCase())) {
      return true;
    }
  }
  return false;
}

function normalizeMediaSrc(rawSrc) {
  if (!rawSrc || typeof rawSrc !== 'string') return '';
  let src = rawSrc.trim();
  if (!src) return '';
  if (src.startsWith('//')) {
    src = `https:${src}`;
  }
  if (src.startsWith('data:image/') || src.startsWith('data:video/')) {
    return src;
  }
  const parsed = safeUrl(src);
  if (parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return parsed.toString();
  }
  return '';
}

function extractImageSrc(img) {
  const candidates = [
    img.getAttribute?.('src'),
    img.getAttribute?.('data-src'),
    img.getAttribute?.('data-original'),
  ];
  const srcset = img.getAttribute?.('srcset');
  if (srcset) {
    const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
    if (first) candidates.push(first);
  }
  for (const raw of candidates) {
    const normalized = normalizeMediaSrc(raw);
    if (normalized) return normalized;
  }
  return '';
}

const YT_ANCHOR_SELECTOR =
  'a[href*="/watch"], a[href*="/shorts/"], a[href*="/live/"], a[href*="youtu.be/"]';

function hasYouTubeLink(el) {
  if (!el) return false;
  if (el.tagName?.toUpperCase() === 'A' && parseYouTubeHref(el.getAttribute?.('href') || '')) {
    return true;
  }
  return Boolean(el.querySelector?.(YT_ANCHOR_SELECTOR));
}

function isHiddenElement(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  if (el.hasAttribute?.('hidden')) return true;
  const style = el.getAttribute('style') || '';
  if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) return true;
  if (el.getAttribute('aria-hidden') === 'true' && !hasYouTubeLink(el)) return true;
  return false;
}

function cleanBufferedText(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getCellTextAlign(cellEl) {
  const inline = cellEl?.style?.textAlign;
  if (inline === 'center' || inline === 'right' || inline === 'left') return inline;
  const attr = (cellEl?.getAttribute?.('align') || '').toLowerCase();
  if (attr === 'center' || attr === 'right' || attr === 'left') return attr;
  return 'left';
}

function extractTableToMarkdown(tableEl) {
  if (!tableEl || typeof tableEl.querySelectorAll !== 'function') return null;
  if (tableEl.querySelector('img, video, iframe')) return null;

  const isHtmlTable = tableEl.tagName?.toUpperCase() === 'TABLE';
  const rowEls = isHtmlTable
    ? Array.from(tableEl.querySelectorAll('tr')).filter((tr) => tr.closest('table') === tableEl)
    : Array.from(tableEl.querySelectorAll('[role="row"]')).filter(
        (row) => row.closest('[role="table"], [role="grid"]') === tableEl
      );

  if (rowEls.length < 2) return null;

  const rows = [];
  const alignments = [];

  for (const rowEl of rowEls) {
    const cellEls = isHtmlTable
      ? Array.from(rowEl.children || []).filter((child) => {
          const t = child.tagName?.toUpperCase();
          return t === 'TH' || t === 'TD';
        })
      : Array.from(
          rowEl.querySelectorAll('[role="columnheader"], [role="rowheader"], [role="cell"], [role="gridcell"]')
        ).filter((cell) => cell.closest('[role="row"]') === rowEl);

    if (cellEls.length === 0) continue;

    const rowCells = [];
    for (const cellEl of cellEls) {
      const spanRaw = Number.parseInt(cellEl.getAttribute?.('colspan') || '1', 10);
      const span = Number.isFinite(spanRaw) && spanRaw > 1 ? Math.min(20, spanRaw) : 1;
      const cellText = String(cellEl.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      const align = getCellTextAlign(cellEl);
      for (let s = 0; s < span && rowCells.length < 20; s += 1) {
        const colIdx = rowCells.length;
        if (!alignments[colIdx] || alignments[colIdx] === 'left') {
          alignments[colIdx] = align;
        }
        rowCells.push(s === 0 ? cellText : '');
      }
    }

    if (rowCells.length > 0) {
      rows.push(rowCells);
    }
  }

  if (rows.length < 2) return null;
  const maxCols = rows.reduce((max, r) => Math.max(max, r.length), 0);
  if (maxCols < 2) return null;

  const md = rowsToMarkdownTable(rows, alignments);
  return md || null;
}

/**
 * Extract one or more media/text descriptors from HTML clipboard/drop payload
 * in exact document order while stripping interactive chrome (buttons/svg/aria-hidden).
 */
export function extractItemsFromHtml(htmlString) {
  if (!htmlString || typeof htmlString !== 'string') return [];
  const doc = new DOMParser().parseFromString(htmlString, 'text/html');
  if (!doc?.body) return [];

  const hasMediaTag = Boolean(doc.querySelector?.('img, video'));
  let hasYouTubeIframe = false;
  if (doc.querySelectorAll) {
    for (const iframe of doc.querySelectorAll('iframe')) {
      const iframeSrc = normalizeMediaSrc(iframe.getAttribute('src') || iframe.getAttribute('data-src') || '');
      if (iframeSrc && parseYouTubeUrl(iframeSrc)) {
        hasYouTubeIframe = true;
        break;
      }
    }
  }

  if (!hasMediaTag && !hasYouTubeIframe && doc.querySelector) {
    const anchors = doc.querySelectorAll ? Array.from(doc.querySelectorAll('a[href]')) : [];
    if (anchors.length === 1) {
      const anchor = anchors[0];
      const anchorHref = anchor?.getAttribute('href')?.trim() || '';
      const anchorYt = anchorHref ? parseYouTubeHref(anchorHref) : null;
      if (anchorHref) {
        const bodyText = doc.body?.textContent?.trim() || '';
        const anchorText = anchor?.textContent?.trim() || '';
        const isStandaloneLink = Boolean(
          anchorYt || isDirectVideoUrl(anchorHref) || (bodyText && bodyText === anchorText)
        );
        if (isStandaloneLink) {
          const parsed = parsePlainInput(anchorHref);
          if (parsed) return [parsed];
        }
      }
    }
  }

  const items = [];
  const seenMediaKeys = new Set();
  const seenMediaUrls = new Set();
  const listStack = [];
  let textBuffer = '';
  let currentTextStyle = null;

  const appendBreak = (count = 1) => {
    if (!textBuffer.trim()) return;
    textBuffer = textBuffer.replace(/[ \t]+$/, '');
    let trailingNewlines = 0;
    for (let i = textBuffer.length - 1; i >= 0 && textBuffer[i] === '\n'; i -= 1) {
      trailingNewlines += 1;
    }
    const needed = Math.max(0, count - trailingNewlines);
    if (needed > 0) {
      textBuffer += '\n'.repeat(needed);
    }
  };

  const flushText = () => {
    const cleaned = cleanBufferedText(textBuffer);
    textBuffer = '';
    if (!cleaned || seenMediaUrls.has(cleaned)) return;
    const item = {
      type: 'text',
      text: cleaned,
      url: '',
      width: null,
      height: null,
      candidateUrls: [],
    };
    if (currentTextStyle) {
      item.textStyle = { ...currentTextStyle };
    }
    items.push(item);
  };

  const pushMediaItem = (descriptor) => {
    if (!descriptor) return;
    if (descriptor.url) seenMediaUrls.add(mediaDedupKey(descriptor.url));
    for (const c of descriptor.candidateUrls || []) {
      if (c) seenMediaUrls.add(mediaDedupKey(c));
    }
    items.push(descriptor);
  };

  const walkNode = (node, { inPre = false, inHeading = false } = {}) => {
    if (!node || items.length >= MAX_RAW_EXTRACT_ITEMS) return;

    if (node.nodeType === 3) {
      const rawVal = node.nodeValue || '';
      if (inPre) {
        const normalized = rawVal.replace(/\r\n?/g, '\n');
        if (normalized) textBuffer += normalized;
        return;
      }
      let collapsed = rawVal.replace(/\s+/g, ' ');
      if (!collapsed) return;
      if (
        collapsed.startsWith(' ') &&
        (!textBuffer || textBuffer.endsWith('\n') || textBuffer.endsWith(' '))
      ) {
        collapsed = collapsed.slice(1);
      }
      if (!collapsed) return;
      textBuffer += collapsed;
      return;
    }

    if (node.nodeType !== 1) return;
    const tag = node.tagName ? node.tagName.toUpperCase() : '';
    if (SKIP_HTML_TAGS.has(tag) || isHiddenElement(node)) return;

    if (tag === 'IMG') {
      const src = extractImageSrc(node);
      if (!src) return;

      const width = parsePixelSize(node.style?.width) || parsePixelSize(node.getAttribute?.('width'));
      const height = parsePixelSize(node.style?.height) || parsePixelSize(node.getAttribute?.('height'));
      if (width === 1 && height === 1) return;

      const anchor = node.closest?.('a[href]');
      const anchorHref = anchor?.getAttribute?.('href')?.trim() || '';
      const anchorYt = anchorHref ? parseYouTubeHref(anchorHref) : null;

      if (anchorYt) {
        const key = `yt:${anchorYt.embedId}`;
        if (seenMediaKeys.has(key)) return;
        seenMediaKeys.add(key);
        flushText();
        pushMediaItem({
          type: 'youtube',
          url: anchorYt.canonicalUrl,
          embedId: anchorYt.embedId,
          isShorts: anchorYt.isShorts,
          startSeconds: anchorYt.startSeconds,
          width: anchorYt.isShorts ? 270 : 480,
          height: anchorYt.isShorts ? 480 : 270,
          candidateUrls: [anchorHref, anchorYt.canonicalUrl, src].filter(Boolean),
        });
        return;
      }

      const imgKey = mediaDedupKey(src);
      if (seenMediaKeys.has(imgKey)) return;
      seenMediaKeys.add(imgKey);
      flushText();
      pushMediaItem({
        type: 'image',
        url: src,
        width,
        height,
        candidateUrls: nonDataCandidateUrls([src, anchorHref]),
      });
      return;
    }

    if (tag === 'VIDEO') {
      const sourceEl = node.querySelector?.('source[src]');
      const src = normalizeMediaSrc(
        node.getAttribute?.('src') ||
          node.getAttribute?.('data-src') ||
          sourceEl?.getAttribute?.('src') ||
          ''
      );
      const videoKey = mediaDedupKey(src);
      if (!src || seenMediaKeys.has(videoKey)) return;
      seenMediaKeys.add(videoKey);
      flushText();

      const anchor = node.closest?.('a[href]');
      const anchorHref = anchor?.getAttribute?.('href')?.trim() || '';
      const width = parsePixelSize(node.style?.width) || parsePixelSize(node.getAttribute?.('width'));
      const height = parsePixelSize(node.style?.height) || parsePixelSize(node.getAttribute?.('height'));
      pushMediaItem({
        type: 'video',
        url: src,
        width,
        height,
        candidateUrls: nonDataCandidateUrls([src, anchorHref]),
      });
      return;
    }

    if (tag === 'IFRAME') {
      const src = normalizeMediaSrc(node.getAttribute?.('src') || node.getAttribute?.('data-src') || '');
      const yt = src ? parseYouTubeUrl(src) : null;
      if (!yt) return;
      const key = `yt:${yt.embedId}`;
      if (seenMediaKeys.has(key)) return;
      seenMediaKeys.add(key);
      flushText();
      pushMediaItem({
        type: 'youtube',
        url: yt.canonicalUrl,
        embedId: yt.embedId,
        isShorts: yt.isShorts,
        startSeconds: yt.startSeconds,
        width: yt.isShorts ? 270 : 480,
        height: yt.isShorts ? 480 : 270,
        candidateUrls: [src, yt.canonicalUrl].filter(Boolean),
      });
      return;
    }

    if (tag === 'A') {
      const href = node.getAttribute?.('href')?.trim() || '';
      const yt = href ? parseYouTubeHref(href) : null;
      if (yt) {
        const key = `yt:${yt.embedId}`;
        if (!seenMediaKeys.has(key)) {
          seenMediaKeys.add(key);
          flushText();
          pushMediaItem({
            type: 'youtube',
            url: yt.canonicalUrl,
            embedId: yt.embedId,
            isShorts: yt.isShorts,
            startSeconds: yt.startSeconds,
            width: yt.isShorts ? 270 : 480,
            height: yt.isShorts ? 480 : 270,
            candidateUrls: [href, yt.canonicalUrl].filter(Boolean),
          });
        }
        if (node.querySelector?.('img, video, picture, yt-image')) {
          return;
        }
      }
    }

    const role = (node.getAttribute?.('role') || '').toLowerCase();
    if (tag === 'TABLE' || role === 'table' || role === 'grid') {
      const mdTable = extractTableToMarkdown(node);
      if (mdTable) {
        flushText();
        items.push({
          type: 'text',
          text: mdTable,
          url: '',
          width: null,
          height: null,
          candidateUrls: [],
        });
        return;
      }
    }

    if (tag === 'BR') {
      appendBreak(1);
      return;
    }

    if (tag === 'HR') {
      appendBreak(2);
      return;
    }

    if (tag === 'OL' || tag === 'UL') {
      appendBreak(1);
      listStack.push({ ordered: tag === 'OL', count: 0 });
      for (const child of Array.from(node.childNodes || [])) {
        walkNode(child, { inPre, inHeading });
      }
      listStack.pop();
      appendBreak(1);
      return;
    }

    if (tag === 'LI') {
      appendBreak(1);
      const depth = Math.max(0, listStack.length - 1);
      const indent = '  '.repeat(depth);
      const top = listStack[listStack.length - 1];
      const marker = top ? (top.ordered ? `${++top.count}. ` : '• ') : '• ';
      textBuffer += `${indent}${marker}`;
      for (const child of Array.from(node.childNodes || [])) {
        walkNode(child, { inPre, inHeading });
      }
      appendBreak(1);
      return;
    }

    if (SPLIT_HEADING_STYLES[tag]) {
      flushText();
      const prevStyle = currentTextStyle;
      currentTextStyle = SPLIT_HEADING_STYLES[tag];
      for (const child of Array.from(node.childNodes || [])) {
        walkNode(child, { inPre, inHeading: true });
      }
      flushText();
      currentTextStyle = prevStyle;
      return;
    }

    if (HEADING_HTML_TAGS.has(tag)) {
      if (textBuffer.trim() && !/(?:^|\n)[ \t]*(?:\d+\.|•)[ \t]*$/.test(textBuffer)) {
        appendBreak(2);
      }
      for (const child of Array.from(node.childNodes || [])) {
        walkNode(child, { inPre, inHeading: true });
      }
      appendBreak(1);
      return;
    }

    if (BLOCK_HTML_TAGS.has(tag)) {
      const gap = DOUBLE_BREAK_TAGS.has(tag) ? 2 : 1;
      if (textBuffer.trim() && !/(?:^|\n)[ \t]*(?:\d+\.|•)[ \t]*$/.test(textBuffer)) {
        appendBreak(gap);
      }
      const childInPre = inPre || tag === 'PRE';
      for (const child of Array.from(node.childNodes || [])) {
        walkNode(child, { inPre: childInPre, inHeading });
      }
      appendBreak(gap);
      return;
    }

    const beforeLen = textBuffer.length;
    for (const child of Array.from(node.childNodes || [])) {
      walkNode(child, { inPre, inHeading });
    }
    if (!inPre && textBuffer.length > beforeLen && tag === 'SPAN') {
      const cls = node.getAttribute?.('class') || '';
      const isBadge =
        node.hasAttribute?.('data-heading-num') ||
        (inHeading && /\b(?:flex|inline-flex|block)\b/.test(cls));
      if (isBadge && !/\s$/.test(textBuffer)) {
        textBuffer += ' ';
      }
    }
  };

  for (const child of Array.from(doc.body.childNodes || [])) {
    if (items.length >= MAX_RAW_EXTRACT_ITEMS) break;
    walkNode(child);
  }
  flushText();

  return items;
}

/**
 * Extract first image, video, or anchor metadata from HTML clipboard/drop payload.
 */
export function extractFromHtml(htmlString) {
  return extractItemsFromHtml(htmlString)[0] || null;
}

export function parsePlainInput(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (isSingleUrlText(trimmed)) {
    if (trimmed.startsWith('blob:')) {
      return { error: 'BLOB_URL_UNSUPPORTED', url: trimmed, candidateUrls: [trimmed] };
    }

    const yt = parseYouTubeUrl(trimmed);
    if (yt) {
      return {
        type: 'youtube',
        url: yt.canonicalUrl,
        embedId: yt.embedId,
        isShorts: yt.isShorts,
        startSeconds: yt.startSeconds,
        width: yt.isShorts ? 270 : 480,
        height: yt.isShorts ? 480 : 270,
        candidateUrls: [trimmed, yt.canonicalUrl],
      };
    }

    if (isDirectVideoUrl(trimmed)) {
      return {
        type: 'video',
        url: trimmed,
        width: null,
        height: null,
        candidateUrls: [trimmed],
      };
    }

    if (isLikelyImageUrl(trimmed)) {
      return {
        type: 'image',
        url: trimmed,
        width: null,
        height: null,
        candidateUrls: [trimmed],
      };
    }
  }

  const finalText = hasMarkdownTable(trimmed) ? trimmed : tsvToMarkdownTable(trimmed) || trimmed;

  return {
    type: 'text',
    text: finalText,
    url: '',
    width: null,
    height: null,
    candidateUrls: [],
  };
}

export function splitDelimitedUrls(text) {
  if (!text || typeof text !== 'string') return [];
  const trimmed = text.trim();
  if (!trimmed) return [];

  const rawParts = trimmed.split(/(?:[,\s]*\r?\n\s*|,[,\s]*)(?=(?:https?|data|blob):)/i);
  if (rawParts.length < 2) return [];

  const urls = rawParts
    .map((part) => part.trim().replace(/[,\s]+$/, ''))
    .filter(Boolean);

  if (urls.length < 2) return [];
  return urls.every((url) => isSingleUrlText(url)) ? urls : [];
}

export function parsePlainInputs(text) {
  if (!text || typeof text !== 'string') return [];
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (looksLikeHtmlSource(trimmed)) {
    const extracted = extractItemsFromHtml(trimmed);
    if (extracted.length > 0) return extracted;
  }
  const multiUrls = splitDelimitedUrls(trimmed);
  if (multiUrls.length > 1) {
    return multiUrls.map((url) => parsePlainInput(url)).filter(Boolean);
  }
  const single = parsePlainInput(text);
  return single ? [single] : [];
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('파일을 읽을 수 없습니다.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Parse Drag & Drop or Clipboard DataTransfer into one or more descriptors.
 * Mixed image + text selections are split into separate media and text items.
 */
export async function parseDataTransferItems(dataTransfer) {
  if (!dataTransfer) return [];

  let customMeta = null;
  try {
    const rawMeta = dataTransfer.getData('application/x-pinboard-meta');
    if (rawMeta) {
      customMeta = JSON.parse(rawMeta);
    }
  } catch (_) {}

  const html = dataTransfer.getData('text/html');
  const uriList = dataTransfer.getData('text/uri-list');
  const plain = dataTransfer.getData('text/plain');
  const plainTrimmed = (plain || '').trim();

  const candidates = [];
  if (customMeta?.url) candidates.push(customMeta.url);

  let results = [];
  if (html) {
    let htmlItems = extractItemsFromHtml(html);
    if (
      htmlItems.length === 1 &&
      htmlItems[0].type === 'text' &&
      looksLikeHtmlSource(htmlItems[0].text)
    ) {
      const innerItems = extractItemsFromHtml(htmlItems[0].text);
      if (innerItems.length > 0) {
        htmlItems = innerItems;
      }
    }

    const mediaItems = htmlItems.filter((item) => item.type !== 'text');
    const hasTextItems = htmlItems.some((item) => item.type === 'text');
    const htmlTextItem = htmlItems.find((item) => item.type === 'text') || null;

    if (mediaItems.length > 0) {
      if (hasTextItems) {
        results = htmlItems;
      } else {
        results = [...mediaItems];
        const mediaUrlSet = new Set(
          mediaItems.flatMap((it) => [it.url, ...(it.candidateUrls || [])]).filter(Boolean)
        );
        if (
          plainTrimmed &&
          !mediaUrlSet.has(plainTrimmed) &&
          !isSingleUrlText(plainTrimmed) &&
          !looksLikeHtmlSource(plainTrimmed)
        ) {
          results.push({
            type: 'text',
            text: plainTrimmed,
            url: '',
            width: null,
            height: null,
            candidateUrls: [],
          });
        }
      }
    } else if (htmlTextItem && !uriList) {
      const hasStructuredText =
        htmlItems.length > 1 ||
        htmlItems.some((it) => Boolean(it.textStyle) || hasMarkdownTable(it.text));
      if (looksLikeHtmlSource(plainTrimmed)) {
        const extractedPlain = extractItemsFromHtml(plainTrimmed);
        results = extractedPlain.length > 0 ? extractedPlain : htmlItems;
      } else if (hasStructuredText) {
        results = htmlItems;
      } else if (plainTrimmed && !isSingleUrlText(plainTrimmed)) {
        results = [
          {
            type: 'text',
            text: plainTrimmed,
            url: '',
            width: null,
            height: null,
            candidateUrls: [],
          },
        ];
      } else {
        results = [htmlTextItem];
      }
    } else if (htmlItems.length > 0) {
      results = htmlItems;
    }
  }

  const uriCandidate = firstUriLine(uriList);
  if (results.length === 0 && uriCandidate && (!plainTrimmed || plainTrimmed === uriCandidate)) {
    const parsedUri = parsePlainInput(uriCandidate);
    if (parsedUri) results = [parsedUri];
  }

  if (results.length === 0 && dataTransfer.files && dataTransfer.files.length > 0) {
    const fileItems = [];
    for (const file of Array.from(dataTransfer.files).slice(0, MAX_BATCH_PASTE_ITEMS)) {
      if (file.type.startsWith('image/')) {
        const dataUrl = await readFileAsDataUrl(file);
        fileItems.push({
          type: 'image',
          url: dataUrl,
          width: null,
          height: null,
          candidateUrls: [],
        });
      } else if (file.type.startsWith('video/')) {
        const dataUrl = await readFileAsDataUrl(file);
        fileItems.push({
          type: 'video',
          url: dataUrl,
          width: null,
          height: null,
          candidateUrls: [],
        });
      }
    }
    if (fileItems.length > 0) {
      results = fileItems;
      if (plainTrimmed && !isSingleUrlText(plainTrimmed)) {
        results.push({
          type: 'text',
          text: plainTrimmed,
          url: '',
          width: null,
          height: null,
          candidateUrls: [],
        });
      }
    }
  }

  if (results.length === 0 && plainTrimmed) {
    results = parsePlainInputs(plain);
  }

  if (results.length === 0 && customMeta?.url) {
    const parsedMeta = parsePlainInput(customMeta.url);
    if (parsedMeta) results = [parsedMeta];
  }

  if (results.length === 0) return [];

  const mediaCount = results.filter((item) => item.type !== 'text').length;

  return results.map((parsed) => {
    if (parsed.error) return parsed;
    if (parsed.url?.startsWith('blob:')) {
      return { error: 'BLOB_URL_UNSUPPORTED', url: parsed.url, candidateUrls: [parsed.url] };
    }
    if (parsed.type === 'text') {
      return parsed;
    }

    const candidateUrls = nonDataCandidateUrls(
      Array.from(new Set([...(parsed.candidateUrls || []), ...candidates, parsed.url].filter(Boolean)))
    );

    const matchesMeta =
      customMeta &&
      customMeta.width > 0 &&
      customMeta.height > 0 &&
      (mediaCount === 1 || candidateUrls.includes(customMeta.url));

    if (matchesMeta) {
      return {
        ...parsed,
        width: customMeta.width,
        height: customMeta.height,
        naturalWidth: customMeta.naturalWidth || parsed.naturalWidth || 0,
        naturalHeight: customMeta.naturalHeight || parsed.naturalHeight || 0,
        sourcePageUrl: customMeta.sourcePageUrl || parsed.sourcePageUrl || '',
        candidateUrls,
      };
    }

    return {
      ...parsed,
      candidateUrls,
    };
  });
}

/**
 * Parse Drag & Drop or Clipboard DataTransfer into the primary descriptor.
 */
export async function parseDataTransfer(dataTransfer) {
  const items = await parseDataTransferItems(dataTransfer);
  return items[0] || null;
}
