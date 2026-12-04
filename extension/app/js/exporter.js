import { DEFAULT_TEXT_STYLE, EXPORT_CREDIT } from './state.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str) {
  return escapeHtml(str);
}

function sanitizeCssValue(value, fallback) {
  const str = String(value ?? '').trim();
  if (!str || /[;{}<>]/.test(str)) return fallback;
  return str;
}

function sanitizeUrl(url) {
  const str = String(url ?? '').trim();
  if (!str) return '';
  if (str.startsWith('data:image/') || str.startsWith('data:video/')) return str;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch (_) {}
  return '';
}

function renderItemHtml(item, offsetX, offsetY) {
  const left = Math.round(item.x - offsetX);
  const top = Math.round(item.y - offsetY);
  const width = Math.max(20, Math.round(item.width));
  const height = Math.max(20, Math.round(item.height));
  const zIndex = Math.max(1, Math.round(item.zIndex || 1));

  const boxStyle = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;z-index:${zIndex};`;

  if (item.type === 'text') {
    const style = item.textStyle || DEFAULT_TEXT_STYLE;
    const fontSize = Math.min(64, Math.max(12, Math.round(Number(style.fontSize) || 16)));
    const fontWeight = style.fontWeight === 'bold' ? 'bold' : 'normal';
    const fontStyle = style.fontStyle === 'italic' ? 'italic' : 'normal';
    const textAlign =
      style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left';
    const color = sanitizeCssValue(style.color, DEFAULT_TEXT_STYLE.color);
    const background = sanitizeCssValue(style.background, DEFAULT_TEXT_STYLE.background);
    const normalizedText = String(item.text || '').replace(/\r\n?/g, '\n');

    return `<div class="board-item" data-type="text" style="${boxStyle}">
  <div class="board-item-content" style="border-radius:10px;background:${escapeAttr(background)};">
    <div class="board-text-body" style="font-size:${fontSize}px;font-weight:${fontWeight};font-style:${fontStyle};text-align:${textAlign};color:${escapeAttr(color)};">${escapeHtml(normalizedText)}</div>
  </div>
</div>`;
  }

  if (item.type === 'youtube' && item.embedId) {
    const safeId = escapeAttr(item.embedId);
    const startParam = item.startSeconds > 0 ? `&amp;start=${Math.floor(item.startSeconds)}` : '';
    const embedSrc = `https://www.youtube.com/embed/${safeId}?rel=0&amp;modestbranding=1&amp;playsinline=1&amp;controls=1${startParam}`;
    const openUrl = escapeAttr(sanitizeUrl(item.url) || `https://www.youtube.com/watch?v=${safeId}`);

    return `<div class="board-item" data-type="youtube" style="${boxStyle}">
  <div class="board-item-content">
    <iframe src="${embedSrc}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
    <a class="item-open-chip" href="${openUrl}" target="_blank" rel="noopener noreferrer">YouTube</a>
  </div>
</div>`;
  }

  if (item.type === 'video') {
    const safeSrc = escapeAttr(sanitizeUrl(item.url));
    return `<div class="board-item" data-type="video" style="${boxStyle}">
  <div class="board-item-content">
    <video src="${safeSrc}" controls loop muted playsinline></video>
  </div>
</div>`;
  }

  const safeImgSrc = escapeAttr(sanitizeUrl(item.url));
  const safeSourcePage = sanitizeUrl(item.sourcePageUrl);
  const chipHtml = safeSourcePage
    ? `\n    <a class="item-open-chip" href="${escapeAttr(safeSourcePage)}" target="_blank" rel="noopener noreferrer">Source</a>`
    : '';

  return `<div class="board-item" data-type="image" style="${boxStyle}">
  <div class="board-item-content">
    <img src="${safeImgSrc}" alt="" referrerpolicy="no-referrer" loading="lazy" />${chipHtml}
  </div>
</div>`;
}

/**
 * Serialize the current Pinboard state and credit into a standalone HTML document.
 */
export function exportBoardAsHtml(state, options = {}) {
  const exportedAt = options.exportedAt || new Date().toISOString();
  const title = options.title || `${EXPORT_CREDIT.app} Export (${exportedAt.slice(0, 10)})`;
  const lang = options.lang || 'en';
  const items = Array.isArray(state?.items) ? [...state.items] : [];
  items.sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  const padding = 40;
  let minX = 0;
  let minY = 0;
  let stageW = 720;
  let stageH = 420;

  if (items.length > 0) {
    minX = Infinity;
    minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of items) {
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + item.width);
      maxY = Math.max(maxY, item.y + item.height);
    }
    stageW = Math.max(360, Math.round(maxX - minX + padding * 2));
    stageH = Math.max(240, Math.round(maxY - minY + padding * 2));
  }

  const offsetX = minX - padding;
  const offsetY = minY - padding;
  const itemsHtml = items.map((item) => renderItemHtml(item, offsetX, offsetY)).join('\n');

  const creditPayload = {
    ...EXPORT_CREDIT,
    exportedAt,
  };
  const embeddedJson = JSON.stringify({ credit: creditPayload, ...state }, null, 2).replace(
    /<\/script/gi,
    '<\\/script'
  );

  return `<!doctype html>
<html lang="${escapeAttr(lang)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="generator" content="${escapeAttr(EXPORT_CREDIT.app)} (${escapeAttr(EXPORT_CREDIT.poweredBy)})" />
    <meta name="author" content="${escapeAttr(EXPORT_CREDIT.author)}" />
    <title>${escapeHtml(title)}</title>
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        min-height: 100%;
        background-color: #111215;
        background-image: radial-gradient(circle, rgba(255, 255, 255, 0.09) 1.1px, transparent 1.1px);
        background-size: 30px 30px;
        color: #f3f4f6;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
      }
      body {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: space-between;
      }
      .pinboard-stage {
        position: relative;
        width: ${stageW}px;
        height: ${stageH}px;
        flex-shrink: 0;
      }
      .board-item {
        position: absolute;
        margin: 0;
        padding: 0;
        overflow: hidden;
      }
      .board-item-content {
        position: relative;
        width: 100%;
        height: 100%;
        overflow: hidden;
      }
      .board-item-content > img,
      .board-item-content > video,
      .board-item-content > iframe {
        display: block;
        width: 100%;
        height: 100%;
        border: 0;
        object-fit: fill;
      }
      .board-text-body {
        width: 100%;
        height: 100%;
        padding: 14px 18px;
        overflow: auto;
        overscroll-behavior: contain;
        line-height: 1.6;
        letter-spacing: -0.01em;
        white-space: pre-wrap;
        word-break: break-word;
        overflow-wrap: anywhere;
      }
      .board-text-body::-webkit-scrollbar {
        width: 10px;
        height: 10px;
      }
      .board-text-body::-webkit-scrollbar-track {
        background: transparent;
        margin: 4px 0;
      }
      .board-text-body::-webkit-scrollbar-corner {
        background: transparent;
      }
      .board-text-body::-webkit-scrollbar-button {
        display: none;
        width: 0;
        height: 0;
      }
      .board-text-body::-webkit-scrollbar-thumb {
        background-color: rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        border: 3px solid transparent;
        background-clip: content-box;
        min-height: 28px;
      }
      .board-item:hover .board-text-body::-webkit-scrollbar-thumb {
        background-color: rgba(255, 255, 255, 0.28);
      }
      .board-text-body::-webkit-scrollbar-thumb:hover {
        background-color: rgba(255, 255, 255, 0.46);
        border-width: 2px;
      }
      .board-text-body::-webkit-scrollbar-thumb:active {
        background-color: rgba(96, 165, 250, 0.72);
        border-width: 2px;
      }
      @supports not selector(::-webkit-scrollbar) {
        .board-text-body {
          scrollbar-width: thin;
          scrollbar-color: rgba(255, 255, 255, 0.26) transparent;
        }
      }
      .item-open-chip {
        position: absolute;
        top: 8px;
        right: 8px;
        padding: 3px 8px;
        border-radius: 6px;
        background: rgba(17, 18, 21, 0.82);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f3f4f6;
        font-size: 11px;
        text-decoration: none;
        opacity: 0;
        transition: opacity 0.15s ease;
      }
      .board-item:hover .item-open-chip {
        opacity: 1;
      }
      .pinboard-credit {
        position: fixed;
        right: 14px;
        bottom: 12px;
        padding: 6px 10px;
        border-radius: 8px;
        background: rgba(24, 26, 32, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #9ca3af;
        font-size: 11px;
        backdrop-filter: blur(8px);
      }
      .pinboard-credit strong {
        color: #f3f4f6;
      }
    </style>
  </head>
  <body>
    <main class="pinboard-stage">
${itemsHtml}
    </main>
    <footer class="pinboard-credit">
      <strong>${escapeHtml(EXPORT_CREDIT.app)}</strong> · ${escapeHtml(EXPORT_CREDIT.description)} · ${escapeHtml(EXPORT_CREDIT.author)} (${escapeHtml(EXPORT_CREDIT.license)}) · ${escapeHtml(exportedAt.slice(0, 10))}
    </footer>
    <script type="application/json" id="pinboard-data">
${embeddedJson}
    </script>
  </body>
</html>
`;
}
